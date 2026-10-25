/**
 * S7-B2 capsule persistence (migration 154 `ai_native.capsule_exports`): the
 * port, its row and the PostgreSQL composite that binds the capsule
 * statements to the session (145), profile (147 + 153) and experiments
 * (151 / 152) statement sets on one client, so an export resolves its refs,
 * stores its manifest, its idempotent receipt and its audit row in one
 * transaction.
 *
 * What this repository never does: update or delete a capsule (append-only
 * trigger), store a text body, a metric value, source bytes or bars (the
 * manifest is refs, ids, states and digests only), take SQL or a relation
 * name from a caller, read `research.*`, or hold a transaction across a
 * network call.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { BoundedResearchReadAdmission } from "../../research/bounded-read";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { runAiNativeUnit, type StatementSource } from "../context/unit-of-work";
import { AiNativeExperimentsRepository } from "../experiments/experiments.repository";
import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import { AiNativeProfileRepository, type AiNativeProfileTx } from "../profile/profile.repository";
import { AiNativeSessionRepository } from "../session.repository";
import type { AiNativeTx } from "../session.store";
import type { AiNativeCapsuleExportRequest, AiNativeCapsuleImport, AiNativeCapsuleManifest } from "./capsules.contract";

/** DI token of the capsule unit-of-work port. */
export const AI_NATIVE_CAPSULES_STORE = Symbol("AI_NATIVE_CAPSULES_STORE");

/** One stored export (DX-220); the manifest is the refs-only body the creator reads back. */
export interface CapsuleExportRow {
  capsule_id: string;
  workspace_id: string;
  session_id: string;
  actor_user_id: string;
  target: "WORKSPACE_DOWNLOAD";
  selection: AiNativeCapsuleExportRequest["selection"];
  manifest: AiNativeCapsuleManifest;
  manifest_digest: string;
  ref_count: number;
  redacted_count: number;
  created_at_utc_ms: number;
}

/** S11-B4 (BR-83, migration 161): one stored import (refs only, UNTRUSTED_REFERENCE_DATA). */
export interface CapsuleImportRow {
  import_id: string;
  workspace_id: string;
  session_id: string;
  actor_user_id: string;
  source_capsule_id: string;
  source_manifest_digest: string;
  alpha_id: string;
  trust: "UNTRUSTED_REFERENCE_DATA";
  refs: AiNativeCapsuleImport["refs"];
  ref_count: number;
  redacted_count: number;
  redactions: AiNativeCapsuleImport["redactions"]["by_reason"];
  created_at_utc_ms: number;
}

/** S11-B4 (BR-116): keyset boundary of the capsule list (newest first). */
export interface CapsuleListBoundary {
  createdAtUtcMs: number;
  capsuleId: string;
}

export interface AiNativeCapsulesTx {
  insertCapsule(row: CapsuleExportRow): Promise<void>;
  getCapsule(capsuleId: string): Promise<CapsuleExportRow | null>;
  /** S11-B4 (BR-116): the actor's capsules of one session, newest first, strictly after `before`. */
  listCapsules(sessionId: string, actorUserId: string, before: CapsuleListBoundary | null, limit: number): Promise<CapsuleExportRow[]>;
  /** S11-B4 (BR-83): append-only imports (migration 161). */
  insertImport(row: CapsuleImportRow): Promise<void>;
  getImport(importId: string): Promise<CapsuleImportRow | null>;
}

export interface AiNativeCapsulesUnit {
  session: AiNativeTx;
  profile: AiNativeProfileTx;
  experiments: AiNativeExperimentsTx;
  capsules: AiNativeCapsulesTx;
}

export interface AiNativeCapsulesStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeCapsulesUnit) => Promise<T>): Promise<T>;
}

export const AI_NATIVE_CAPSULES_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 8,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 3_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 4_000,
});

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function capsuleFromDb(row: Record<string, unknown>): CapsuleExportRow {
  return {
    capsule_id: String(row.capsule_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    actor_user_id: String(row.actor_user_id),
    target: "WORKSPACE_DOWNLOAD",
    selection: json<CapsuleExportRow["selection"]>(row.selection),
    manifest: json<AiNativeCapsuleManifest>(row.manifest),
    manifest_digest: String(row.manifest_digest),
    ref_count: Number(row.ref_count),
    redacted_count: Number(row.redacted_count),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** S11-B4: a migration 161 import row. */
function importFromDb(row: Record<string, unknown>): CapsuleImportRow {
  return {
    import_id: String(row.import_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    actor_user_id: String(row.actor_user_id),
    source_capsule_id: String(row.source_capsule_id),
    source_manifest_digest: String(row.source_manifest_digest),
    alpha_id: String(row.alpha_id),
    trust: "UNTRUSTED_REFERENCE_DATA",
    refs: json<CapsuleImportRow["refs"]>(row.refs),
    ref_count: Number(row.ref_count),
    redacted_count: Number(row.redacted_count),
    redactions: json<CapsuleImportRow["redactions"]>(row.redactions),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** The migration 154 statements of `capsule_exports` (S11-B4: and the migration 161 imports), bound to one client. */
export function capsuleStatements(client: PoolClient): AiNativeCapsulesTx {
  return {
    insertCapsule: async (row) => {
      await client.query(
        `INSERT INTO ai_native.capsule_exports (capsule_id, workspace_id, session_id, actor_user_id, target, selection, manifest, manifest_digest,
           ref_count, redacted_count, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11)`,
        [row.capsule_id, row.workspace_id, row.session_id, row.actor_user_id, row.target, JSON.stringify(row.selection), JSON.stringify(row.manifest),
          row.manifest_digest, row.ref_count, row.redacted_count, row.created_at_utc_ms],
      );
    },
    getCapsule: async (capsuleId) => {
      const { rows } = await client.query("SELECT * FROM ai_native.capsule_exports WHERE capsule_id = $1", [capsuleId]);
      return rows[0] ? capsuleFromDb(rows[0] as Record<string, unknown>) : null;
    },
    // S11-B4 (BR-116, BR-83): the scope-only list (index ai_native_capsule_exports_session_idx) and the imports of migration 161.
    listCapsules: async (sessionId, actorUserId, before, limit) => {
      const params: unknown[] = [sessionId, actorUserId, limit];
      let boundary = "";
      if (before) {
        params.push(before.createdAtUtcMs, before.capsuleId);
        boundary = " AND (created_at_utc_ms < $4 OR (created_at_utc_ms = $4 AND capsule_id < $5))";
      }
      const { rows } = await client.query(
        `SELECT * FROM ai_native.capsule_exports WHERE session_id = $1 AND actor_user_id = $2${boundary}
          ORDER BY created_at_utc_ms DESC, capsule_id DESC LIMIT $3`, params);
      return rows.map((row: Record<string, unknown>) => capsuleFromDb(row));
    },
    insertImport: async (row) => {
      await client.query(
        `INSERT INTO ai_native.capsule_imports (import_id, workspace_id, session_id, actor_user_id, source_capsule_id, source_manifest_digest, alpha_id, trust,
           refs, ref_count, redacted_count, redactions, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb, $13)`,
        [row.import_id, row.workspace_id, row.session_id, row.actor_user_id, row.source_capsule_id, row.source_manifest_digest, row.alpha_id, row.trust,
          JSON.stringify(row.refs), row.ref_count, row.redacted_count, JSON.stringify(row.redactions), row.created_at_utc_ms],
      );
    },
    getImport: async (importId) => {
      const { rows } = await client.query("SELECT * FROM ai_native.capsule_imports WHERE import_id = $1", [importId]);
      return rows[0] ? importFromDb(rows[0] as Record<string, unknown>) : null;
    },
  };
}

@Injectable()
export class AiNativeCapsulesRepository implements AiNativeCapsulesStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_CAPSULES_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_CAPSULES_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_CAPSULES_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native capsule storage is saturated; retry shortly."),
  });

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(AiNativeSessionRepository) private readonly sessions: AiNativeSessionRepository,
    @Inject(AiNativeProfileRepository) private readonly profiles: AiNativeProfileRepository,
    @Inject(AiNativeExperimentsRepository) private readonly experiments: AiNativeExperimentsRepository,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeCapsulesUnit) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404));
    return runAiNativeUnit(this.pool, this.admission, AI_NATIVE_CAPSULES_DB_BUDGET, mode, (client) => this.unit(client), async (unit) => {
      if (!(await unit.session.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return work(unit);
    }, undefined, "capsules"); // S11-E1 (C3 leftover): db_write_rate store
  }

  private unit(client: PoolClient): AiNativeCapsulesUnit {
    return {
      session: (this.sessions as unknown as StatementSource<AiNativeTx>).tx(client),
      profile: (this.profiles as unknown as StatementSource<AiNativeProfileTx>).tx(client),
      experiments: (this.experiments as unknown as StatementSource<AiNativeExperimentsTx>).tx(client),
      capsules: capsuleStatements(client),
    };
  }
}
