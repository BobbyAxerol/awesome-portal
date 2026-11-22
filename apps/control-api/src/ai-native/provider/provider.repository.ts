/**
 * S8-B1 · PostgreSQL provider store (migration 155): the statements of
 * `provider_attempt_bindings`, `egress_consents`, `egress_consent_revocations`
 * and `session_provider_preferences`, bound with the session (145) statements
 * to one client, so a consent write, its idempotent receipt, its audit row
 * and the snapshot invalidation commit in one transaction (the S7 unit-of-work
 * pattern: own admission, the `portal_research_runtime` role, budgets).
 *
 * What this repository never does: update or delete a row (append-only
 * triggers), store a `connection_ref` or a secret, take SQL or a relation
 * name from a caller, read `research.*`, or hold a transaction across a
 * bridge call.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { BoundedResearchReadAdmission } from "../../research/bounded-read";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { runAiNativeUnit, type StatementSource } from "../context/unit-of-work";
import { AiNativeSessionRepository } from "../session.repository";
import type { AiNativeEgressClass } from "../session.contract";
import type { AiNativeTx } from "../session.store";
import type {
  AiNativeProviderStore,
  AiNativeProviderTx,
  AiNativeProviderUnit,
  EgressConsentRow,
  EgressRevocationRow,
  ProviderBindingRow,
  ProviderCacheInvalidationRow,
  ProviderPreferenceRow,
  ToolEgressDenial,
} from "./provider.store";

export const AI_NATIVE_PROVIDER_DB_BUDGET = Object.freeze({
  maximumConcurrent: 4,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 3_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 4_000,
});

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function bindingFromDb(row: Record<string, unknown>): ProviderBindingRow {
  return {
    binding_id: String(row.binding_id),
    attempt_id: String(row.attempt_id),
    session_id: String(row.session_id),
    workspace_id: String(row.workspace_id),
    actor_user_id: String(row.actor_user_id),
    connection_owner: String(row.connection_owner) as ProviderBindingRow["connection_owner"],
    model_profile_ref: String(row.model_profile_ref),
    runtime_label: String(row.runtime_label) as ProviderBindingRow["runtime_label"],
    capability_revision: String(row.capability_revision),
    policy_revision: String(row.policy_revision),
    contract_version: String(row.contract_version),
    egress_policy_digest: String(row.egress_policy_digest),
    consent_ids: json<string[]>(row.consent_ids),
    selection_source: String(row.selection_source) as ProviderBindingRow["selection_source"],
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function consentFromDb(row: Record<string, unknown>): EgressConsentRow {
  return {
    consent_id: String(row.consent_id),
    workspace_id: String(row.workspace_id),
    actor_user_id: String(row.actor_user_id),
    model_profile_ref: String(row.model_profile_ref),
    classes: json<AiNativeEgressClass[]>(row.classes),
    egress_policy_digest: String(row.egress_policy_digest),
    idempotency_key: String(row.idempotency_key),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function revocationFromDb(row: Record<string, unknown>): EgressRevocationRow {
  return {
    revocation_id: String(row.revocation_id),
    consent_id: String(row.consent_id),
    workspace_id: String(row.workspace_id),
    actor_user_id: String(row.actor_user_id),
    reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
    idempotency_key: String(row.idempotency_key),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function preferenceFromDb(row: Record<string, unknown>): ProviderPreferenceRow {
  return {
    preference_id: String(row.preference_id),
    session_id: String(row.session_id),
    workspace_id: String(row.workspace_id),
    actor_user_id: String(row.actor_user_id),
    model_profile_ref: String(row.model_profile_ref),
    idempotency_key: String(row.idempotency_key),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** S11-C2 (F11-07, BR-100): a migration 164 row. */
function invalidationFromDb(row: Record<string, unknown>): ProviderCacheInvalidationRow {
  return {
    invalidation_id: String(row.invalidation_id),
    workspace_id: String(row.workspace_id),
    actor_user_id: String(row.actor_user_id),
    reason: String(row.reason) as ProviderCacheInvalidationRow["reason"],
    session_id: row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    attempt_id: row.attempt_id === null || row.attempt_id === undefined ? null : String(row.attempt_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

const DENIAL_CODES = new Set(["EGRESS_CONSENT_REQUIRED", "EGRESS_POLICY_DENIED", "EGRESS_CLASS_UNKNOWN"]);

/** Parse the `egress` fact a refused tool call leaves on its TOOL_RESULT checkpoint; anything else is ignored. */
export function toolEgressDenialOf(toolCallId: string | null, payload: unknown): ToolEgressDenial | null {
  const egress = (payload as { egress?: { data_class?: unknown; code?: unknown; model_profile_ref?: unknown } } | null)?.egress;
  if (!egress || typeof egress.data_class !== "string" || typeof egress.code !== "string" || !DENIAL_CODES.has(egress.code)
    || typeof egress.model_profile_ref !== "string" || toolCallId === null) return null;
  return { tool_call_id: toolCallId, data_class: egress.data_class as AiNativeEgressClass, code: egress.code as ToolEgressDenial["code"], model_profile_ref: egress.model_profile_ref };
}

/** The migration 155 statements, bound to one client. */
export function providerStatements(client: PoolClient): AiNativeProviderTx {
  return {
    insertBinding: async (row) => {
      await client.query(
        `INSERT INTO ai_native.provider_attempt_bindings (binding_id, attempt_id, session_id, workspace_id, actor_user_id, connection_owner, model_profile_ref,
           runtime_label, capability_revision, policy_revision, contract_version, egress_policy_digest, consent_ids, selection_source, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15)`,
        [row.binding_id, row.attempt_id, row.session_id, row.workspace_id, row.actor_user_id, row.connection_owner, row.model_profile_ref, row.runtime_label,
          row.capability_revision, row.policy_revision, row.contract_version, row.egress_policy_digest, JSON.stringify(row.consent_ids), row.selection_source,
          row.created_at_utc_ms],
      );
    },
    bindingOfAttempt: async (attemptId) => {
      const { rows } = await client.query("SELECT * FROM ai_native.provider_attempt_bindings WHERE attempt_id = $1", [attemptId]);
      return rows[0] ? bindingFromDb(rows[0] as Record<string, unknown>) : null;
    },
    getBinding: async (bindingId) => {
      const { rows } = await client.query("SELECT * FROM ai_native.provider_attempt_bindings WHERE binding_id = $1", [bindingId]);
      return rows[0] ? bindingFromDb(rows[0] as Record<string, unknown>) : null;
    },
    latestBinding: async (sessionId) => {
      const { rows } = await client.query(
        "SELECT * FROM ai_native.provider_attempt_bindings WHERE session_id = $1 ORDER BY created_at_utc_ms DESC, binding_id DESC LIMIT 1", [sessionId]);
      return rows[0] ? bindingFromDb(rows[0] as Record<string, unknown>) : null;
    },
    bindingsByAttempts: async (attemptIds) => {
      if (attemptIds.length === 0) return [];
      const { rows } = await client.query("SELECT * FROM ai_native.provider_attempt_bindings WHERE attempt_id = ANY($1::text[]) LIMIT 200", [[...attemptIds].slice(0, 200)]);
      return rows.map((row) => bindingFromDb(row as Record<string, unknown>));
    },
    insertConsent: async (row) => {
      await client.query(
        `INSERT INTO ai_native.egress_consents (consent_id, workspace_id, actor_user_id, model_profile_ref, classes, egress_policy_digest, idempotency_key, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
        [row.consent_id, row.workspace_id, row.actor_user_id, row.model_profile_ref, JSON.stringify(row.classes), row.egress_policy_digest, row.idempotency_key, row.created_at_utc_ms],
      );
    },
    getConsent: async (consentId) => {
      const { rows } = await client.query("SELECT * FROM ai_native.egress_consents WHERE consent_id = $1", [consentId]);
      return rows[0] ? consentFromDb(rows[0] as Record<string, unknown>) : null;
    },
    consentByKey: async (workspaceId, actorUserId, idempotencyKey) => {
      const { rows } = await client.query(
        "SELECT * FROM ai_native.egress_consents WHERE workspace_id = $1 AND actor_user_id = $2 AND idempotency_key = $3", [workspaceId, actorUserId, idempotencyKey]);
      return rows[0] ? consentFromDb(rows[0] as Record<string, unknown>) : null;
    },
    listConsents: async (workspaceId, actorUserId, before, limit) => {
      const { rows } = before
        ? await client.query(
          `SELECT * FROM ai_native.egress_consents WHERE workspace_id = $1 AND actor_user_id = $2
             AND (created_at_utc_ms, consent_id) < ($3::bigint, $4::text)
           ORDER BY created_at_utc_ms DESC, consent_id DESC LIMIT $5`, [workspaceId, actorUserId, before.createdAtUtcMs, before.consentId, limit])
        : await client.query(
          `SELECT * FROM ai_native.egress_consents WHERE workspace_id = $1 AND actor_user_id = $2
           ORDER BY created_at_utc_ms DESC, consent_id DESC LIMIT $3`, [workspaceId, actorUserId, limit]);
      return rows.map((row) => consentFromDb(row as Record<string, unknown>));
    },
    insertRevocation: async (row) => {
      await client.query(
        `INSERT INTO ai_native.egress_consent_revocations (revocation_id, consent_id, workspace_id, actor_user_id, reason, idempotency_key, at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.revocation_id, row.consent_id, row.workspace_id, row.actor_user_id, row.reason, row.idempotency_key, row.at_utc_ms],
      );
    },
    revocationsOf: async (consentIds) => {
      if (consentIds.length === 0) return [];
      const { rows } = await client.query("SELECT * FROM ai_native.egress_consent_revocations WHERE consent_id = ANY($1::text[])", [[...consentIds]]);
      return rows.map((row) => revocationFromDb(row as Record<string, unknown>));
    },
    insertPreference: async (row) => {
      await client.query(
        `INSERT INTO ai_native.session_provider_preferences (preference_id, session_id, workspace_id, actor_user_id, model_profile_ref, idempotency_key, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.preference_id, row.session_id, row.workspace_id, row.actor_user_id, row.model_profile_ref, row.idempotency_key, row.created_at_utc_ms],
      );
    },
    preferenceByKey: async (sessionId, idempotencyKey) => {
      const { rows } = await client.query("SELECT * FROM ai_native.session_provider_preferences WHERE session_id = $1 AND idempotency_key = $2", [sessionId, idempotencyKey]);
      return rows[0] ? preferenceFromDb(rows[0] as Record<string, unknown>) : null;
    },
    latestPreference: async (sessionId) => {
      const { rows } = await client.query(
        "SELECT * FROM ai_native.session_provider_preferences WHERE session_id = $1 ORDER BY created_at_utc_ms DESC, preference_id DESC LIMIT 1", [sessionId]);
      return rows[0] ? preferenceFromDb(rows[0] as Record<string, unknown>) : null;
    },
    toolEgressDenials: async (attemptId) => {
      const { rows } = await client.query(
        `SELECT tool_call_id, payload FROM ai_native.checkpoints
          WHERE attempt_id = $1 AND kind = 'TOOL_RESULT' AND payload ? 'egress' ORDER BY created_at LIMIT 64`, [attemptId]);
      return rows.map((row) => toolEgressDenialOf((row as { tool_call_id: string | null }).tool_call_id, json((row as { payload: unknown }).payload)))
        .filter((denial): denial is ToolEgressDenial => denial !== null);
    },
    // S11-C2 (F11-07, BR-100): migration 164.
    insertCacheInvalidation: async (row) => {
      await client.query(
        `INSERT INTO ai_native.provider_cache_invalidations (invalidation_id, workspace_id, actor_user_id, reason, session_id, attempt_id, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.invalidation_id, row.workspace_id, row.actor_user_id, row.reason, row.session_id, row.attempt_id, row.created_at_utc_ms],
      );
    },
    latestCacheInvalidation: async (workspaceId, actorUserId) => {
      const { rows } = await client.query(
        `SELECT * FROM ai_native.provider_cache_invalidations WHERE workspace_id = $1 AND actor_user_id = $2
         ORDER BY created_at_utc_ms DESC, invalidation_id DESC LIMIT 1`, [workspaceId, actorUserId]);
      return rows[0] ? invalidationFromDb(rows[0] as Record<string, unknown>) : null;
    },
    // S11-K3 (C-L6): order-independent key — the row count of an append-only table (no DELETE grant) and the greatest id.
    // A row from a replica whose clock is behind still changes the count, so every instance re-reads at once.
    cacheInvalidationKey: async (workspaceId, actorUserId) => {
      const { rows } = await client.query(
        `SELECT count(*)::text AS n, max(invalidation_id) AS id FROM ai_native.provider_cache_invalidations WHERE workspace_id = $1 AND actor_user_id = $2`,
        [workspaceId, actorUserId]);
      const row = rows[0] as { n: string; id: string | null } | undefined;
      return !row || row.n === "0" || row.id === null ? null : `${row.n}:${row.id}`;
    },
  };
}

@Injectable()
export class AiNativeProviderRepository implements AiNativeProviderStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_PROVIDER_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_PROVIDER_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_PROVIDER_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native provider storage is saturated; retry shortly."),
  });

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(AiNativeSessionRepository) private readonly sessions: AiNativeSessionRepository,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404));
    return runAiNativeUnit(this.pool, this.admission, AI_NATIVE_PROVIDER_DB_BUDGET, mode, (client) => this.unit(client), async (unit) => {
      if (!(await unit.session.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return work(unit);
    }, undefined, "provider"); // S11-E1 (C3 leftover): db_write_rate store
  }

  withSystem<T>(work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T> {
    return runAiNativeUnit(this.pool, this.admission, AI_NATIVE_PROVIDER_DB_BUDGET, "write", (client) => this.unit(client), work, undefined, "provider"); // S11-E1 (C3 leftover): db_write_rate store
  }

  private unit(client: PoolClient): AiNativeProviderUnit {
    return {
      session: (this.sessions as unknown as StatementSource<AiNativeTx>).tx(client),
      provider: providerStatements(client),
    };
  }
}
