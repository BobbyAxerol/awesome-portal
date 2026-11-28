/**
 * S3-B1 PostgreSQL implementation of `AiNativeAnalysisStore` over migration
 * 148 (`ai_native.market_bindings`, `analyses`, `analysis_attempts`,
 * `artifact_manifests`, `resource_reservations`, `job_outbox`) and, since
 * S11-B3, migration 160 (`artifact_manifests.rows_dropped`,
 * `analysis_cancel_requests`).
 *
 * Every unit of work is one short transaction on the shared Control API pool,
 * admitted through its own `BoundedResearchReadAdmission`, run as the
 * least-privilege `portal_research_runtime` role with statement / lock / idle
 * budgets. Actor units re-check workspace membership first (neutral 404).
 * Governor decisions take a transaction-scoped advisory lock so two
 * dispatchers never both admit past the profile's active cap; outbox claims
 * use `FOR UPDATE SKIP LOCKED` only to claim rows, never to skip a budget.
 *
 * What this repository never does: update or delete an append-only row (the
 * triggers would refuse), take a column or relation name from a caller,
 * read `research.*` (W2A U-R4: except the shared compute occupancy counts,
 * `computeOccupancy`) or `execution.*`, or put database text into a public
 * error.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { COMPUTE_OCCUPANCY_COUNTS_SQL, countsOf, researchSchedulerLockKey, type ComputeOccupancyRow } from "../../research/compute-occupancy"; // W2A U-R4
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import type { AiNativeContextRef } from "../session.contract";
import {
  analysisNotReadable,
  type AiNativeAnalysisStore,
  type AiNativeAnalysisTx,
  type AnalysisRow,
  type ArtifactManifestRow,
  type AttemptStateRow,
  type JobOutboxRow,
  type MarketBindingRow,
  type ReservationRow,
} from "./analysis.store";
import type { WorkerFenceRow } from "./worker-fence"; // A4-D
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";

export const AI_NATIVE_ANALYSIS_DB_BUDGET = Object.freeze({
  maximumConcurrent: 3,
  maximumQueued: 32,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 3_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 5_000,
});

/** Advisory lock key of the analysis_v1 governor (any stable bigint; namespaced by this module). */
const GOVERNOR_LOCK_KEY = 1_723_680_000_148;

const T = {
  bindings: "ai_native.market_bindings",
  analyses: "ai_native.analyses",
  attempts: "ai_native.analysis_attempts",
  artifacts: "ai_native.artifact_manifests",
  reservations: "ai_native.resource_reservations",
  outbox: "ai_native.job_outbox",
  sessions: "ai_native.sessions",
  context: "ai_native.session_context",
  audit: "ai_native.audit_log",
  cancelRequests: "ai_native.analysis_cancel_requests", // S11-B3 (F14-04)
  fences: "ai_native.analysis_worker_fences", // A4-D (migration 205)
} as const;

const TERMINAL_SQL = "('SUCCEEDED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED')";

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

/** A4-D: one `analysis_worker_fences` row (migration 205). */
function fenceFromDb(row: Record<string, unknown>): WorkerFenceRow {
  return {
    attempt_id: String(row.attempt_id), claim_epoch: num(row.claim_epoch), event: String(row.event) as WorkerFenceRow["event"],
    worker_id: String(row.worker_id), reason_code: strOrNull(row.reason_code), at_utc_ms: num(row.at_utc_ms),
  };
}

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

const num = (value: unknown): number => Number(value);
const numOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const strOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

function bindingFromDb(row: Record<string, unknown>): MarketBindingRow {
  return {
    binding_ref: String(row.binding_ref),
    workspace_id: String(row.workspace_id),
    actor_user_id: String(row.actor_user_id),
    source_kind: row.source_kind as MarketBindingRow["source_kind"],
    body: json(row.body),
    idempotency_key: String(row.idempotency_key),
    request_digest: String(row.request_digest),
    created_at_utc_ms: num(row.created_at_utc_ms),
  };
}

function analysisFromDb(row: Record<string, unknown>): AnalysisRow {
  return {
    analysis_id: String(row.analysis_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    task_id: strOrNull(row.task_id),
    actor_user_id: String(row.actor_user_id),
    origin: row.origin as AnalysisRow["origin"],
    kind: row.kind as AnalysisRow["kind"],
    definition_version: String(row.definition_version),
    spec: json(row.spec),
    spec_digest: String(row.spec_digest),
    code_digest: String(row.code_digest),
    binding_ref: strOrNull(row.binding_ref),
    source_kind: row.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
    labels_allowed: row.labels_allowed === true,
    estimate: json(row.estimate),
    allowance_grant_ref: strOrNull(row.allowance_grant_ref),
    idempotency_key: strOrNull(row.idempotency_key),
    created_at_utc_ms: num(row.created_at_utc_ms),
    budget_ref: strOrNull(row.budget_ref), // A3-E (migration 196)
    budget_basis: row.budget_basis === null || row.budget_basis === undefined ? null : json(row.budget_basis),
  };
}

function stateFromDb(row: Record<string, unknown>): AttemptStateRow {
  return {
    attempt_id: String(row.attempt_id),
    seq: num(row.seq),
    analysis_id: String(row.analysis_id),
    ordinal: num(row.ordinal),
    runner: row.runner === "IN_PROCESS_TS" ? "IN_PROCESS_TS" : "WORKER",
    fencing_token: num(row.fencing_token),
    status: row.status as AttemptStateRow["status"],
    reason_code: strOrNull(row.reason_code),
    detail: row.detail === null ? null : json(row.detail),
    at_utc_ms: num(row.at_utc_ms),
  };
}

function artifactFromDb(row: Record<string, unknown>): ArtifactManifestRow {
  return {
    artifact_id: String(row.artifact_id),
    workspace_id: String(row.workspace_id),
    analysis_id: String(row.analysis_id),
    attempt_id: String(row.attempt_id),
    artifact_key: String(row.artifact_key),
    kind: row.kind as ArtifactManifestRow["kind"],
    schema_version: String(row.schema_version),
    title: String(row.title),
    state: row.state as ArtifactManifestRow["state"],
    columns: row.columns === null ? null : json(row.columns),
    rows_count: numOrNull(row.rows_count),
    digest: strOrNull(row.digest),
    size_bytes: numOrNull(row.size_bytes),
    storage_ref: strOrNull(row.storage_ref),
    inline_rows: row.inline_rows === null ? null : json(row.inline_rows),
    coverage: row.coverage === "COMPLETE" ? "COMPLETE" : "PARTIAL",
    truncated: row.truncated === true,
    not_persisted_reason: strOrNull(row.not_persisted_reason),
    created_at_utc_ms: num(row.created_at_utc_ms),
    rows_dropped: numOrNull(row.rows_dropped), // S11-B3 (F14-01)
  };
}

function reservationFromDb(row: Record<string, unknown>): ReservationRow {
  return {
    reservation_id: String(row.reservation_id),
    profile: "analysis_v1",
    workspace_id: String(row.workspace_id),
    analysis_id: String(row.analysis_id),
    attempt_id: String(row.attempt_id),
    memory_bytes: num(row.memory_bytes),
    cpu_ms: num(row.cpu_ms),
    wall_ms: num(row.wall_ms),
    state: row.state === "RELEASED" ? "RELEASED" : "ACTIVE",
    acquired_at_utc_ms: num(row.acquired_at_utc_ms),
    lease_expires_utc_ms: num(row.lease_expires_utc_ms),
    released_at_utc_ms: numOrNull(row.released_at_utc_ms),
    release_reason: (row.release_reason ?? null) as ReservationRow["release_reason"],
  };
}

function outboxFromDb(row: Record<string, unknown>): JobOutboxRow {
  return {
    outbox_id: String(row.outbox_id),
    workspace_id: String(row.workspace_id),
    analysis_id: String(row.analysis_id),
    attempt_id: String(row.attempt_id),
    subject: "ai_native.analysis.v1",
    payload: json(row.payload),
    created_at_utc_ms: num(row.created_at_utc_ms),
    claimed_at_utc_ms: numOrNull(row.claimed_at_utc_ms),
    claim_owner: strOrNull(row.claim_owner),
    acked_at_utc_ms: numOrNull(row.acked_at_utc_ms),
  };
}

/** A unique key or a guard refused a concurrent write; callers answer 409. */
export class AiNativeAnalysisConcurrentWrite extends AiNativeError {
  constructor() {
    super("ANALYSIS_RESULT_CONFLICT", "The analysis changed concurrently; read it again.", 409);
    this.name = "AiNativeAnalysisConcurrentWrite";
  }
}

@Injectable()
export class AiNativeAnalysisRepository implements AiNativeAnalysisStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_ANALYSIS_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_ANALYSIS_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_ANALYSIS_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native analysis storage is saturated; retry shortly."),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(analysisNotReadable());
    return this.run(mode, async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) throw analysisNotReadable();
      return work(tx);
    });
  }

  withSystem<T>(work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T> {
    return this.run("write", work);
  }

  private async run<T>(mode: "read" | "write", work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_ANALYSIS_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_ANALYSIS_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_ANALYSIS_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_ANALYSIS_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.tx(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("analysis", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const code = pgCode(error);
      const typed = code === "23505" || code === "23514"
        ? new AiNativeAnalysisConcurrentWrite()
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

  private tx(client: PoolClient): AiNativeAnalysisTx {
    const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];
    return {
      isMember: async (workspaceId, userId) =>
        (await client.query("SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId])).rowCount === 1,
      sessionFacts: async (sessionId) => {
        const [row] = await many(
          `SELECT s.session_id, s.workspace_id, s.owner_user_id, c.pinned_refs, s.context_revision
             FROM ${T.sessions} s
             LEFT JOIN ${T.context} c ON c.session_id = s.session_id AND c.context_revision = s.context_revision
            WHERE s.session_id = $1`, [sessionId]);
        if (!row) return null;
        return {
          session_id: String(row.session_id),
          workspace_id: String(row.workspace_id),
          owner_user_id: String(row.owner_user_id),
          pinned_refs: row.pinned_refs === null ? [] : json<AiNativeContextRef[]>(row.pinned_refs),
          context_revision: Number(row.context_revision), // S11-K4
        };
      },

      insertBinding: async (row) => {
        await client.query(
          `INSERT INTO ${T.bindings} (binding_ref, workspace_id, actor_user_id, source_kind, body, idempotency_key, request_digest, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
          [row.binding_ref, row.workspace_id, row.actor_user_id, row.source_kind, JSON.stringify(row.body), row.idempotency_key,
            row.request_digest, row.created_at_utc_ms],
        );
      },
      getBinding: async (ref) => {
        const [row] = await many(`SELECT * FROM ${T.bindings} WHERE binding_ref = $1`, [ref]);
        return row ? bindingFromDb(row) : null;
      },
      findBindingByKey: async (workspaceId, actorUserId, key) => {
        const [row] = await many(`SELECT * FROM ${T.bindings} WHERE workspace_id = $1 AND actor_user_id = $2 AND idempotency_key = $3`,
          [workspaceId, actorUserId, key]);
        return row ? bindingFromDb(row) : null;
      },

      insertAnalysis: async (row) => {
        await client.query(
          `INSERT INTO ${T.analyses} (analysis_id, workspace_id, session_id, task_id, actor_user_id, origin, kind, definition_version, spec,
             spec_digest, code_digest, binding_ref, source_kind, labels_allowed, estimate, allowance_grant_ref, idempotency_key, created_at_utc_ms,
             budget_ref, budget_basis)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19, $20::jsonb)`,
          [row.analysis_id, row.workspace_id, row.session_id, row.task_id, row.actor_user_id, row.origin, row.kind, row.definition_version,
            JSON.stringify(row.spec), row.spec_digest, row.code_digest, row.binding_ref, row.source_kind, row.labels_allowed,
            JSON.stringify(row.estimate), row.allowance_grant_ref, row.idempotency_key, row.created_at_utc_ms,
            /* A3-E (migration 196) */ row.budget_ref ?? null, row.budget_basis ? JSON.stringify(row.budget_basis) : null],
        );
      },
      getAnalysis: async (id) => {
        const [row] = await many(`SELECT * FROM ${T.analyses} WHERE analysis_id = $1`, [id]);
        return row ? analysisFromDb(row) : null;
      },
      findAnalysisByKey: async (workspaceId, actorUserId, key) => {
        const [row] = await many(`SELECT * FROM ${T.analyses} WHERE workspace_id = $1 AND actor_user_id = $2 AND idempotency_key = $3`,
          [workspaceId, actorUserId, key]);
        return row ? analysisFromDb(row) : null;
      },
      listAnalyses: async (sessionId, before, limit) => (await many(
        `SELECT * FROM ${T.analyses}
          WHERE session_id = $1 AND ($2::bigint IS NULL OR (created_at_utc_ms, analysis_id) < ($2::bigint, $3::text))
          ORDER BY created_at_utc_ms DESC, analysis_id DESC LIMIT $4`,
        [sessionId, before?.createdAtUtcMs ?? null, before?.analysisId ?? null, limit],
      )).map(analysisFromDb),
      // A3 §9.3 (Resume summary): one statement for a list page; the window count runs before DISTINCT ON keeps the newest row.
      analysisTalliesOfSessions: async (sessionIds, excludedKind) => {
        if (sessionIds.length === 0) return [];
        return (await client.query(
          `SELECT DISTINCT ON (session_id) session_id, analysis_id AS newest_analysis_id, count(*) OVER (PARTITION BY session_id) AS count
             FROM ${T.analyses} WHERE session_id = ANY($1::text[]) AND kind <> $2
            ORDER BY session_id, created_at_utc_ms DESC, analysis_id DESC`,
          [[...sessionIds], excludedKind],
        )).rows.map((row: Record<string, unknown>) => ({ session_id: String(row.session_id), count: Number(row.count), newest_analysis_id: String(row.newest_analysis_id) }));
      },
      allowanceAnalyses: async (sessionId, limit) => (await many(
        `SELECT * FROM ${T.analyses} WHERE session_id = $1 AND allowance_grant_ref IS NULL ORDER BY created_at_utc_ms, analysis_id LIMIT $2`,
        [sessionId, limit],
      )).map(analysisFromDb),

      insertAttemptState: async (row) => {
        await client.query(
          `INSERT INTO ${T.attempts} (attempt_id, seq, analysis_id, ordinal, runner, fencing_token, status, reason_code, detail, at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
          [row.attempt_id, row.seq, row.analysis_id, row.ordinal, row.runner, row.fencing_token, row.status, row.reason_code,
            row.detail === null ? null : JSON.stringify(row.detail), row.at_utc_ms],
        );
      },
      attemptStates: async (ids) => {
        if (ids.length === 0) return [];
        return (await many(`SELECT * FROM ${T.attempts} WHERE analysis_id = ANY($1::text[]) ORDER BY analysis_id, ordinal, seq`, [[...ids]])).map(stateFromDb);
      },
      attemptStatesOf: async (attemptId) => (await many(`SELECT * FROM ${T.attempts} WHERE attempt_id = $1 ORDER BY seq`, [attemptId])).map(stateFromDb),

      insertArtifact: async (row) => {
        await client.query(
          `INSERT INTO ${T.artifacts} (artifact_id, workspace_id, analysis_id, attempt_id, artifact_key, kind, schema_version, title, state, columns,
             rows_count, digest, size_bytes, storage_ref, inline_rows, coverage, truncated, not_persisted_reason, created_at_utc_ms, rows_dropped)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19, $20)`,
          [row.artifact_id, row.workspace_id, row.analysis_id, row.attempt_id, row.artifact_key, row.kind, row.schema_version, row.title, row.state,
            row.columns === null ? null : JSON.stringify(row.columns), row.rows_count, row.digest, row.size_bytes, row.storage_ref,
            row.inline_rows === null ? null : JSON.stringify(row.inline_rows), row.coverage, row.truncated, row.not_persisted_reason, row.created_at_utc_ms,
            /* S11-B3 (F14-01) */ row.rows_dropped ?? null],
        );
      },
      artifacts: async (analysisId) =>
        (await many(`SELECT * FROM ${T.artifacts} WHERE analysis_id = $1 ORDER BY created_at_utc_ms, artifact_id`, [analysisId])).map(artifactFromDb),
      getArtifact: async (artifactId) => {
        const [row] = await many(`SELECT * FROM ${T.artifacts} WHERE artifact_id = $1`, [artifactId]);
        return row ? artifactFromDb(row) : null;
      },

      lockGovernor: async () => {
        await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [GOVERNOR_LOCK_KEY]);
      },
      // W2A U-R4: the shared occupancy authority, under the workspace's Research scheduler lock (after the governor lock).
      computeOccupancy: async (workspaceId, nowUtcMs) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [researchSchedulerLockKey(workspaceId)]);
        const [row] = await many(COMPUTE_OCCUPANCY_COUNTS_SQL, [workspaceId, nowUtcMs, null, null]);
        if (!row) throw new Error("Research occupancy returned no row.");
        return countsOf(row as unknown as ComputeOccupancyRow);
      },
      activeReservations: async () =>
        (await many(`SELECT * FROM ${T.reservations} WHERE state = 'ACTIVE' AND profile = 'analysis_v1' ORDER BY acquired_at_utc_ms`, [])).map(reservationFromDb),
      insertReservation: async (row) => {
        await client.query(
          `INSERT INTO ${T.reservations} (reservation_id, profile, workspace_id, analysis_id, attempt_id, memory_bytes, cpu_ms, wall_ms, state,
             acquired_at_utc_ms, lease_expires_utc_ms, released_at_utc_ms, release_reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [row.reservation_id, row.profile, row.workspace_id, row.analysis_id, row.attempt_id, row.memory_bytes, row.cpu_ms, row.wall_ms, row.state,
            row.acquired_at_utc_ms, row.lease_expires_utc_ms, row.released_at_utc_ms, row.release_reason],
        );
      },
      reservationOf: async (attemptId) => {
        const [row] = await many(`SELECT * FROM ${T.reservations} WHERE attempt_id = $1`, [attemptId]);
        return row ? reservationFromDb(row) : null;
      },
      releaseReservation: async (attemptId, reason, at) => (await client.query(
        `UPDATE ${T.reservations} SET state = 'RELEASED', released_at_utc_ms = $2, release_reason = $3 WHERE attempt_id = $1 AND state = 'ACTIVE'`,
        [attemptId, at, reason],
      )).rowCount === 1,
      queuedAttempts: async (limit) => (await many(
        `SELECT q.attempt_id, q.analysis_id, x.workspace_id, q.at_utc_ms, (r.attempt_id IS NOT NULL) AS reserved, x.kind, x.actor_user_id
           FROM ${T.attempts} q
           JOIN ${T.analyses} x ON x.analysis_id = q.analysis_id
           LEFT JOIN ${T.reservations} r ON r.attempt_id = q.attempt_id AND r.state = 'ACTIVE'
          WHERE q.seq = 1
            AND NOT EXISTS (SELECT 1 FROM ${T.attempts} later WHERE later.attempt_id = q.attempt_id AND later.seq > 1)
          ORDER BY reserved DESC, q.at_utc_ms, q.attempt_id
          LIMIT $1`, [limit],
      )).map((row) => ({
        attempt_id: String(row.attempt_id),
        analysis_id: String(row.analysis_id),
        workspace_id: String(row.workspace_id),
        queued_at_utc_ms: num(row.at_utc_ms),
        reserved: row.reserved === true,
        preview: row.kind === "ALPHA_PREVIEW", // S11-B3 (F7-09)
        actor_user_id: String(row.actor_user_id), // S11-C4 (BR-12)
      })),
      // S11-C4 (BR-12): served by ai_native_resource_reservations_acquired_idx (migration 166).
      recentAcquisitions: async (limit) => (await many(
        `SELECT x.workspace_id, x.actor_user_id, r.acquired_at_utc_ms
           FROM ${T.reservations} r
           JOIN ${T.analyses} x ON x.analysis_id = r.analysis_id
          WHERE r.profile = 'analysis_v1'
          ORDER BY r.acquired_at_utc_ms DESC
          LIMIT $1`, [limit],
      )).map((row) => ({ workspace_id: String(row.workspace_id), actor_user_id: String(row.actor_user_id), acquired_at_utc_ms: num(row.acquired_at_utc_ms) })),

      insertOutbox: async (row) => {
        await client.query(
          `INSERT INTO ${T.outbox} (outbox_id, workspace_id, analysis_id, attempt_id, subject, payload, created_at_utc_ms, claimed_at_utc_ms, claim_owner, acked_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, NULL, NULL, NULL)`,
          [row.outbox_id, row.workspace_id, row.analysis_id, row.attempt_id, row.subject, JSON.stringify(row.payload), row.created_at_utc_ms],
        );
      },
      claimOutbox: async (owner, limit, staleBefore, now) => (await many(
        `UPDATE ${T.outbox} o SET claimed_at_utc_ms = $3, claim_owner = $4
          WHERE o.outbox_id IN (
            SELECT outbox_id FROM ${T.outbox}
             WHERE acked_at_utc_ms IS NULL AND (claimed_at_utc_ms IS NULL OR claimed_at_utc_ms < $2)
             ORDER BY created_at_utc_ms, outbox_id
             LIMIT $1
             FOR UPDATE SKIP LOCKED)
          RETURNING o.*`,
        [limit, staleBefore, now, owner],
      )).map(outboxFromDb).sort((a, b) => a.created_at_utc_ms - b.created_at_utc_ms || (a.outbox_id < b.outbox_id ? -1 : 1)),
      unclaimOutbox: async (outboxId) => {
        await client.query(`UPDATE ${T.outbox} SET claimed_at_utc_ms = NULL, claim_owner = NULL WHERE outbox_id = $1 AND acked_at_utc_ms IS NULL`, [outboxId]);
      },
      ackOutbox: async (outboxId, now) => {
        await client.query(`UPDATE ${T.outbox} SET acked_at_utc_ms = $2 WHERE outbox_id = $1 AND acked_at_utc_ms IS NULL`, [outboxId, now]);
      },
      outboxOf: async (attemptId) => {
        const [row] = await many(`SELECT * FROM ${T.outbox} WHERE attempt_id = $1`, [attemptId]);
        return row ? outboxFromDb(row) : null;
      },

      insertAudit: async (row) => {
        await client.query(
          `INSERT INTO ${T.audit} (audit_id, workspace_id, actor_user_id, operation_id, effect_class, target_ref, outcome, reason_code, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [row.audit_id, row.workspace_id, row.actor_user_id, row.operation_id, row.effect_class, row.target_ref, row.outcome,
            row.reason_code, new Date(row.created_at)],
        );
      },
      // S11-B3 (F14-04): one request per attempt; a second one writes nothing (idempotent).
      insertCancelRequest: async (row) => (await client.query(
        `INSERT INTO ${T.cancelRequests} (attempt_id, analysis_id, workspace_id, actor_user_id, reason_code, requested_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (attempt_id) DO NOTHING`,
        [row.attempt_id, row.analysis_id, row.workspace_id, row.actor_user_id, row.reason_code, row.requested_at_utc_ms],
      )).rowCount === 1,
      cancelRequestsOf: async (attemptIds) => {
        if (attemptIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.cancelRequests} WHERE attempt_id = ANY($1::text[]) ORDER BY requested_at_utc_ms, attempt_id`, [[...attemptIds]]))
          .map((row) => ({
            attempt_id: String(row.attempt_id), analysis_id: String(row.analysis_id), workspace_id: String(row.workspace_id),
            actor_user_id: String(row.actor_user_id), reason_code: String(row.reason_code), requested_at_utc_ms: num(row.requested_at_utc_ms),
          }));
      },
      // A4-D (migration 205): the claim fence ledger; the compare-and-set is the guard trigger, so a refused row is a savepoint rollback, not a failed unit.
      workerFences: async (attemptId) => (await many(
        `SELECT * FROM ${T.fences} WHERE attempt_id = $1 ORDER BY at_utc_ms, claim_epoch, event, worker_id`, [attemptId])).map(fenceFromDb),
      insertWorkerFence: async (row) => {
        await client.query("SAVEPOINT ai_native_worker_fence");
        try {
          await client.query(
            `INSERT INTO ${T.fences} (attempt_id, claim_epoch, event, worker_id, reason_code, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6)`,
            [row.attempt_id, row.claim_epoch, row.event, row.worker_id, row.reason_code, row.at_utc_ms]);
          await client.query("RELEASE SAVEPOINT ai_native_worker_fence");
          return true;
        } catch (error) {
          await client.query("ROLLBACK TO SAVEPOINT ai_native_worker_fence");
          if (pgCode(error) === "23505" || pgCode(error) === "23514") return false;
          throw error;
        }
      },
      recentWorkerFences: async (limit) => (await many(
        `SELECT * FROM ${T.fences} ORDER BY at_utc_ms DESC, attempt_id, claim_epoch DESC, event LIMIT $1`, [limit])).map(fenceFromDb),
      // S12-P2A (QF-00-07): own analysis jobs whose latest attempt's latest state is QUEUED / RUNNING, split by backing a preview.
      loopJobCounts: async (workspaceId, actorUserId) => {
        const row = (await many(
          `WITH latest AS (
             SELECT DISTINCT ON (s.analysis_id) s.analysis_id, s.status
               FROM ${T.attempts} s JOIN ${T.analyses} a ON a.analysis_id = s.analysis_id
              WHERE a.workspace_id = $1 AND a.actor_user_id = $2
              ORDER BY s.analysis_id, s.ordinal DESC, s.seq DESC
           )
           SELECT count(*) FILTER (WHERE p.preview_id IS NULL) AS analyses, count(*) FILTER (WHERE p.preview_id IS NOT NULL) AS previews
             FROM latest l LEFT JOIN ai_native.previews p ON p.analysis_id = l.analysis_id
            WHERE l.status IN ('QUEUED', 'RUNNING')`, [workspaceId, actorUserId]))[0];
        return { analyses: Number(row?.analyses ?? 0), previews: Number(row?.previews ?? 0) };
      },
      findCommandReceipt: async (workspaceId, key) => {
        const [row] = await many(`SELECT * FROM ai_native.command_receipts WHERE workspace_id = $1 AND idempotency_key = $2`, [workspaceId, key]);
        if (!row) return null;
        return {
          workspace_id: String(row.workspace_id), idempotency_key: String(row.idempotency_key), operation_id: String(row.operation_id),
          actor_user_id: String(row.actor_user_id), request_digest: String(row.request_digest), response: json(row.response),
          created_at_utc_ms: new Date(row.created_at as string | Date).getTime(),
        };
      },
      insertCommandReceipt: async (row) => {
        await client.query(
          `INSERT INTO ai_native.command_receipts (workspace_id, idempotency_key, operation_id, actor_user_id, request_digest, response, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
          [row.workspace_id, row.idempotency_key, row.operation_id, row.actor_user_id, row.request_digest, JSON.stringify(row.response), new Date(row.created_at_utc_ms)],
        );
      },
    };
  }
}

/** Exported for the DB spec: the terminal statuses as the SQL guard spells them. */
export const ANALYSIS_TERMINAL_SQL = TERMINAL_SQL;
