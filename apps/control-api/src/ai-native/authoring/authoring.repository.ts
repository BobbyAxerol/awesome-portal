/**
 * S4-B2 PostgreSQL implementation of `AiNativeAuthoringStore` over migration
 * 150 (`ai_native.previews`, `validations`, `registrations`) plus, on the same
 * client and transaction, the S3 analysis statements and the S4-B1 draft
 * reads.
 *
 * The S3 and S4-B1 statements are not re-written here: the unit borrows the
 * statement sets of `AiNativeAnalysisRepository` and `AiNativeDraftsRepository`
 * bound to this unit's client, so a preview's analysis row, QUEUED attempt,
 * outbox row and preview row commit together (DX-119) and the registration
 * insert runs under the same draft advisory lock as a B1 head move (BR-55,
 * `pg_advisory_xact_lock(hashtextextended('ai_native.draft:<id>', 149))`).
 *
 * Every unit is one short transaction on the shared Control API pool,
 * admitted through its own `BoundedResearchReadAdmission`, run as the
 * least-privilege `portal_research_runtime` role with statement / lock / idle
 * budgets; actor units re-check membership first (neutral 404).
 *
 * What this repository never does: update or delete a row, write a draft,
 * revision or proposal, read `research.*`, take a relation or column name
 * from a caller, or put database text into a public error.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeAnalysisRepository } from "../analysis/analysis.repository";
import type { AiNativeAnalysisTx } from "../analysis/analysis.store";
import { AiNativeDraftsRepository } from "../drafts/drafts.repository";
import type { AiNativeDraftsTx } from "../drafts/drafts.store";
import type { AiNativePreviewSpec } from "./authoring.contract";
import {
  AiNativeAuthoringConcurrentWrite,
  authoringNotReadable,
  REGISTRATIONS_OF_ALPHA_LIMIT,
  type AiNativeAuthoringStore,
  type AiNativeAuthoringTx,
  type PreviewRow,
  type RegistrationRow,
  type ValidationRow,
} from "./authoring.store";
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";

export const AI_NATIVE_AUTHORING_DB_BUDGET = Object.freeze({
  maximumConcurrent: 3,
  maximumQueued: 32,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 3_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 5_000,
});

const T = { previews: "ai_native.previews", validations: "ai_native.validations", registrations: "ai_native.registrations", revisions: "ai_native.draft_revisions" } as const;

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const numOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

function previewFromDb(row: Record<string, unknown>): PreviewRow {
  return {
    preview_id: String(row.preview_id),
    workspace_id: String(row.workspace_id),
    draft_id: String(row.draft_id),
    session_id: text(row.session_id),
    actor_user_id: String(row.actor_user_id),
    origin: row.origin as PreviewRow["origin"],
    mode: row.mode as PreviewRow["mode"],
    request_seq: Number(row.request_seq),
    spec: json<AiNativePreviewSpec>(row.spec),
    spec_digest: String(row.spec_digest),
    source_digest: String(row.source_digest),
    baseline_digest: text(row.baseline_digest),
    pins_digest: String(row.pins_digest),
    reuse_key: String(row.reuse_key),
    loader_preferred: row.loader_preferred === "RESEARCH_CHILD" ? "RESEARCH_CHILD" : "DEFINITION_FILE",
    analysis_id: text(row.analysis_id),
    reused_from_preview_id: text(row.reused_from_preview_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function validationFromDb(row: Record<string, unknown>): ValidationRow {
  return {
    validation_id: String(row.validation_id),
    workspace_id: String(row.workspace_id),
    draft_id: String(row.draft_id),
    revision_id: String(row.revision_id),
    actor_user_id: String(row.actor_user_id),
    session_id: text(row.session_id),
    source_digest: String(row.source_digest),
    outcome: row.outcome as ValidationRow["outcome"],
    statement: String(row.statement),
    upstream_parse: row.upstream_parse === null ? null : json(row.upstream_parse),
    upstream_gates: row.upstream_gates === null ? null : json(row.upstream_gates),
    registry_match: row.registry_match === null ? null : json(row.registry_match),
    e2_preview_ids: json<string[]>(row.e2_preview_ids),
    source_file_ref: text(row.source_file_ref),
    gate_receipt_id: text(row.gate_receipt_id),
    expires_at_utc_ms: numOrNull(row.expires_at_utc_ms),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function registrationFromDb(row: Record<string, unknown>): RegistrationRow {
  return {
    registration_id: String(row.registration_id),
    workspace_id: String(row.workspace_id),
    draft_id: String(row.draft_id),
    revision_id: String(row.revision_id),
    validation_id: String(row.validation_id),
    actor_user_id: String(row.actor_user_id),
    mode: row.mode === "REUSED_EXISTING" ? "REUSED_EXISTING" : "NEW",
    recovered: row.recovered === true,
    alpha_id: String(row.alpha_id),
    alpha_version_id: String(row.alpha_version_id),
    version_label: text(row.version_label),
    lifecycle_state: row.lifecycle_state as RegistrationRow["lifecycle_state"],
    source_digest: String(row.source_digest),
    gate_receipt_id: text(row.gate_receipt_id),
    upstream: row.upstream === null ? null : json(row.upstream),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** The statement sets of the S3 and S4-B1 repositories, bound to one client (their `tx` builders; nothing re-written). */
type StatementSource<X> = { tx(client: PoolClient): X };

@Injectable()
export class AiNativeAuthoringRepository implements AiNativeAuthoringStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_AUTHORING_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_AUTHORING_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_AUTHORING_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native authoring storage is saturated; retry shortly."),
  });

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(AiNativeAnalysisRepository) private readonly analyses: AiNativeAnalysisRepository,
    @Inject(AiNativeDraftsRepository) private readonly drafts: AiNativeDraftsRepository,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeAuthoringTx) => Promise<T>,
    notReadable: () => AiNativeError = () => authoringNotReadable()): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(notReadable());
    return this.run(mode, async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) throw notReadable();
      return work(tx);
    });
  }

  withSystem<T>(work: (tx: AiNativeAuthoringTx) => Promise<T>): Promise<T> {
    return this.run("write", work);
  }

  private async run<T>(mode: "read" | "write", work: (tx: AiNativeAuthoringTx) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_AUTHORING_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_AUTHORING_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_AUTHORING_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_AUTHORING_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.tx(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("authoring", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const code = pgCode(error);
      const typed = code === "23505" || code === "23514"
        ? new AiNativeAuthoringConcurrentWrite()
        : AiNativeError.unavailable(code === "40001" || code === "40P01" || code === "55P03"
          ? "AI Native state changed concurrently; retry shortly."
          : "AI Native is temporarily unavailable; retry shortly.");
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
      release();
    }
  }

  private tx(client: PoolClient): AiNativeAuthoringTx {
    const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];
    // The S3 / S4-B1 statement builders are private to their repositories; they are reached through a cast and only bind SQL to this client.
    const analysis = (this.analyses as unknown as StatementSource<AiNativeAnalysisTx>).tx(client);
    const drafts = (this.drafts as unknown as StatementSource<AiNativeDraftsTx>).tx(client);
    return {
      isMember: (workspaceId, userId) => analysis.isMember(workspaceId, userId),
      analysis,
      drafts,

      insertPreview: async (row) => {
        await client.query(
          `INSERT INTO ${T.previews} (preview_id, workspace_id, draft_id, session_id, actor_user_id, origin, mode, request_seq, spec, spec_digest,
             source_digest, baseline_digest, pins_digest, reuse_key, loader_preferred, analysis_id, reused_from_preview_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
          [row.preview_id, row.workspace_id, row.draft_id, row.session_id, row.actor_user_id, row.origin, row.mode, row.request_seq, JSON.stringify(row.spec),
            row.spec_digest, row.source_digest, row.baseline_digest, row.pins_digest, row.reuse_key, row.loader_preferred, row.analysis_id,
            row.reused_from_preview_id, row.created_at_utc_ms],
        );
      },
      getPreview: async (id) => {
        const [row] = await many(`SELECT * FROM ${T.previews} WHERE preview_id = $1`, [id]);
        return row ? previewFromDb(row) : null;
      },
      previewByAnalysis: async (id) => {
        const [row] = await many(`SELECT * FROM ${T.previews} WHERE analysis_id = $1`, [id]);
        return row ? previewFromDb(row) : null;
      },
      listPreviews: async (draftId, mode, beforeSeq, limit) => (await many(
        `SELECT * FROM ${T.previews}
          WHERE draft_id = $1 AND ($2::text IS NULL OR mode = $2) AND ($3::integer IS NULL OR request_seq < $3)
          ORDER BY request_seq DESC LIMIT $4`, [draftId, mode, beforeSeq, limit])).map(previewFromDb),
      maxRequestSeq: async (draftId) => {
        const [row] = await many(`SELECT COALESCE(MAX(request_seq), 0) AS seq FROM ${T.previews} WHERE draft_id = $1`, [draftId]);
        return Number(row?.seq ?? 0);
      },
      reusablePreviews: async (workspaceId, key, limit) => (await many(
        `SELECT * FROM ${T.previews} WHERE workspace_id = $1 AND reuse_key = $2 AND analysis_id IS NOT NULL
          ORDER BY created_at_utc_ms DESC, preview_id DESC LIMIT $3`, [workspaceId, key, limit])).map(previewFromDb),
      sessionJobPreviewCount: async (sessionId) => {
        const [row] = await many(`SELECT count(*)::integer AS n FROM ${T.previews} WHERE session_id = $1 AND analysis_id IS NOT NULL`, [sessionId]);
        return Number(row?.n ?? 0);
      },

      insertValidation: async (row) => {
        await client.query(
          `INSERT INTO ${T.validations} (validation_id, workspace_id, draft_id, revision_id, actor_user_id, session_id, source_digest, outcome, statement,
             upstream_parse, upstream_gates, registry_match, e2_preview_ids, source_file_ref, gate_receipt_id, expires_at_utc_ms, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14, $15, $16, $17)`,
          [row.validation_id, row.workspace_id, row.draft_id, row.revision_id, row.actor_user_id, row.session_id, row.source_digest, row.outcome, row.statement,
            row.upstream_parse === null ? null : JSON.stringify(row.upstream_parse), row.upstream_gates === null ? null : JSON.stringify(row.upstream_gates),
            row.registry_match === null ? null : JSON.stringify(row.registry_match), JSON.stringify(row.e2_preview_ids), row.source_file_ref,
            row.gate_receipt_id, row.expires_at_utc_ms, row.created_at_utc_ms],
        );
      },
      getValidation: async (id) => {
        const [row] = await many(`SELECT * FROM ${T.validations} WHERE validation_id = $1`, [id]);
        return row ? validationFromDb(row) : null;
      },
      validationsByDigest: async (workspaceId, digest, limit) => (await many(
        `SELECT * FROM ${T.validations} WHERE workspace_id = $1 AND source_digest = $2 ORDER BY created_at_utc_ms DESC, validation_id DESC LIMIT $3`,
        [workspaceId, digest, limit])).map(validationFromDb),
      latestValidationOfDraft: async (draftId) => {
        const [row] = await many(`SELECT * FROM ${T.validations} WHERE draft_id = $1 ORDER BY created_at_utc_ms DESC, validation_id DESC LIMIT 1`, [draftId]);
        return row ? validationFromDb(row) : null;
      },
      // A3 §9.3 (Resume summary): the two reads above, one statement each for a list page.
      newestValidationsByDigests: async (workspaceId, digests) => {
        if (digests.length === 0) return [];
        return (await many(`SELECT DISTINCT ON (source_digest) * FROM ${T.validations} WHERE workspace_id = $1 AND source_digest = ANY($2::text[])
          ORDER BY source_digest, created_at_utc_ms DESC, validation_id DESC`, [workspaceId, [...digests]])).map(validationFromDb);
      },
      latestValidationsOfDrafts: async (draftIds) => {
        if (draftIds.length === 0) return [];
        return (await many(`SELECT DISTINCT ON (draft_id) * FROM ${T.validations} WHERE draft_id = ANY($1::text[])
          ORDER BY draft_id, created_at_utc_ms DESC, validation_id DESC`, [[...draftIds]])).map(validationFromDb);
      },

      insertRegistration: async (row) => {
        await client.query(
          `INSERT INTO ${T.registrations} (registration_id, workspace_id, draft_id, revision_id, validation_id, actor_user_id, mode, recovered, alpha_id,
             alpha_version_id, version_label, lifecycle_state, source_digest, gate_receipt_id, upstream, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)`,
          [row.registration_id, row.workspace_id, row.draft_id, row.revision_id, row.validation_id, row.actor_user_id, row.mode, row.recovered, row.alpha_id,
            row.alpha_version_id, row.version_label, row.lifecycle_state, row.source_digest, row.gate_receipt_id,
            row.upstream === null ? null : JSON.stringify(row.upstream), row.created_at_utc_ms],
        );
      },
      getRegistration: async (id) => {
        const [row] = await many(`SELECT * FROM ${T.registrations} WHERE registration_id = $1`, [id]);
        return row ? registrationFromDb(row) : null;
      },
      registrationByDigest: async (workspaceId, digest) => {
        const [row] = await many(`SELECT * FROM ${T.registrations} WHERE workspace_id = $1 AND source_digest = $2`, [workspaceId, digest]);
        return row ? registrationFromDb(row) : null;
      },
      registrationsByDigests: async (workspaceId, digests) => { // A3 §9.3 (Resume summary)
        if (digests.length === 0) return [];
        return (await many(`SELECT * FROM ${T.registrations} WHERE workspace_id = $1 AND source_digest = ANY($2::text[])`, [workspaceId, [...digests]])).map(registrationFromDb);
      },
      registrationByAlphaVersion: async (workspaceId, versionId) => {
        const [row] = await many(`SELECT * FROM ${T.registrations} WHERE workspace_id = $1 AND alpha_version_id = $2 ORDER BY created_at_utc_ms LIMIT 1`,
          [workspaceId, versionId]);
        return row ? registrationFromDb(row) : null;
      },

      registrationOfAlpha: async (workspaceId, alphaId) => {
        const [row] = await many(`SELECT * FROM ${T.registrations} WHERE workspace_id = $1 AND alpha_id = $2 ORDER BY created_at_utc_ms LIMIT 1`,
          [workspaceId, alphaId]);
        return row ? registrationFromDb(row) : null;
      },

      registrationsOfAlpha: async (workspaceId, alphaId) => {
        const rows = await many(`SELECT r.*, v.draft_id AS revision_draft_id, v.source_digest AS revision_source_digest FROM ${T.registrations} r
            LEFT JOIN ${T.revisions} v ON v.revision_id = r.revision_id AND v.workspace_id = r.workspace_id
            WHERE r.workspace_id = $1 AND r.alpha_id = $2 ORDER BY r.created_at_utc_ms DESC, r.registration_id DESC LIMIT $3`,
          [workspaceId, alphaId, REGISTRATIONS_OF_ALPHA_LIMIT]);
        return rows.map((row) => ({ ...registrationFromDb(row),
          revision_draft_id: row.revision_draft_id === null ? null : String(row.revision_draft_id),
          revision_source_digest: row.revision_source_digest === null ? null : String(row.revision_source_digest) }));
      },

      findCommandReceipt: (workspaceId, key) => analysis.findCommandReceipt(workspaceId, key),
      insertCommandReceipt: (row) => analysis.insertCommandReceipt(row),
      insertAudit: (row) => analysis.insertAudit(row),
    };
  }
}
