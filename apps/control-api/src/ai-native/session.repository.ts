/**
 * PostgreSQL `AiNativeStore` (schema `ai_native`, migration 145).
 *
 * Every unit of work is one short transaction on the shared Control API pool,
 * admitted through an AI Native-owned `BoundedResearchReadAdmission` (not the
 * Research one), run as the least-privilege `portal_research_runtime` role
 * with statement / lock / idle budgets. Event sequences are assigned as
 * `max+1` under `SELECT … FOR UPDATE` on the session row, so a session's
 * stream is gapless and monotonic under concurrent writers.
 *
 * What this repository never does: it never takes a column or relation name
 * from a caller (every identifier below is a code constant), never deletes,
 * never updates `events` or `usage_receipts` (the triggers would refuse),
 * never reads `research.*`, and never puts database text into a public error.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../research/contracts";
import { CONTROL_API_POOL } from "../tokens";
import { AiNativeError } from "./ai-native.error";
import { newAiNativeId } from "./ids";
import { invalidationFor } from "./invalidation";
import {
  ACTIVE_TASK_STATES,
  type AiNativeActorScope,
  type AiNativeStore,
  type AiNativeTx,
  type EventRow,
  type SessionListRow,
} from "./session.store";
import type { ExposureRow } from "./session.store";
// S8-D1 (DX-246, DX-248): usage receipt facts (migration 156) behind FEATURE_AI_NATIVE_USAGE_V2.
import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG as USAGE_V2_CONFIG } from "../tokens";
import { USAGE_V2_READ_LIMITS, type UsageAttemptRow, type UsageReceiptFactsRow, type UsageSessionReceiptRow, type UsageSessionRef } from "./session.store";
// S11-B4 (BR-85, BR-112; migration 161)
import type { BranchRow, EvaluationScopeRow } from "./session.store";
import type { BriefRevisionRow } from "./session.store"; // S11-F1 (migration 167)
import type { SteerNoteRow } from "./session.store"; // S12-P2A (migration 171)
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "./metrics/db-writes";

/** AI Native share of the pool (the global pool stays capped at ten). */
export const AI_NATIVE_DB_BUDGET = Object.freeze({
  maximumConcurrentReads: 3,
  maximumQueuedReads: 12,
  maximumConcurrentWrites: 3,
  maximumQueuedWrites: 24,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 3_000,
});

const T = {
  sessions: "ai_native.sessions",
  context: "ai_native.session_context",
  tasks: "ai_native.tasks",
  turns: "ai_native.turns",
  attempts: "ai_native.turn_attempts",
  events: "ai_native.events",
  interactions: "ai_native.interactions",
  checkpoints: "ai_native.checkpoints",
  usage: "ai_native.usage_receipts",
  outbox: "ai_native.outbox",
  audit: "ai_native.audit_log",
  receipts: "ai_native.command_receipts",
} as const;

const JSON_COLUMNS = new Set(["manifest", "pinned_refs", "binding", "payload", "card", "answer", "context_plan", "response", /* A3-E (migration 195) */ "authority_binding"]);
const NUMERIC_COLUMNS = new Set([
  "snapshot_revision",
  "sequence",
  "bridge_last_sequence",
  "ordinary_input_tokens",
  "cache_read_input_tokens",
  "cache_write_input_tokens",
  "output_tokens",
  "event_cursor",
  "turns",
  "tasks_active",
  "interactions_awaiting",
]);

function toDb(column: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (column.endsWith("_at") && typeof value === "number") return new Date(value);
  if (JSON_COLUMNS.has(column)) return JSON.stringify(value);
  return value;
}

function fromDb<R>(row: Record<string, unknown> | undefined): R | null {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value instanceof Date) out[key] = value.getTime();
    else if (NUMERIC_COLUMNS.has(key) && typeof value === "string") out[key] = Number(value);
    else out[key] = value;
  }
  return out as R;
}

function rows<R>(result: { rows: Record<string, unknown>[] }): R[] {
  return result.rows.map((row) => fromDb<R>(row) as R);
}

async function insert(client: PoolClient, table: string, row: object): Promise<void> {
  const entries = Object.entries(row);
  const columns = entries.map(([key]) => key).join(", ");
  const params = entries.map((_, index) => `$${index + 1}`).join(", ");
  await client.query(`INSERT INTO ${table} (${columns}) VALUES (${params})`, entries.map(([key, value]) => toDb(key, value)));
}

async function update(client: PoolClient, table: string, keyColumn: string, key: string, patch: object): Promise<void> {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return;
  const sets = entries.map(([column], index) => `${column} = $${index + 2}`).join(", ");
  await client.query(`UPDATE ${table} SET ${sets} WHERE ${keyColumn} = $1`, [key, ...entries.map(([column, value]) => toDb(column, value))]);
}

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

@Injectable()
export class AiNativeSessionRepository implements AiNativeStore {
  private readonly reads = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_DB_BUDGET.maximumConcurrentReads,
    maximumQueued: AI_NATIVE_DB_BUDGET.maximumQueuedReads,
    waitTimeoutMs: AI_NATIVE_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native reads are saturated; retry shortly."),
  });

  private readonly writes = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_DB_BUDGET.maximumConcurrentWrites,
    maximumQueued: AI_NATIVE_DB_BUDGET.maximumQueuedWrites,
    waitTimeoutMs: AI_NATIVE_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native writes are saturated; retry shortly."),
  });

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    /* S8-D1 (DX-246): absent, or FEATURE_AI_NATIVE_USAGE_V2 off → no facts row is written (the S7 usage path byte for byte). */
    @Optional() @Inject(USAGE_V2_CONFIG) private readonly usageConfig: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_USAGE_V2"> | null = null,
  ) {}

  withActor<T>(scope: AiNativeActorScope, mode: "read" | "write", work: (tx: AiNativeTx) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(AiNativeError.notFound());
    return this.run(mode, async (tx) => {
      if (scope.workspaceId !== undefined && !(await tx.isMember(scope.workspaceId, scope.actorUserId))) {
        throw AiNativeError.notFound();
      }
      return work(tx);
    });
  }

  withSystem<T>(work: (tx: AiNativeTx) => Promise<T>): Promise<T> {
    return this.run("write", work);
  }

  private async run<T>(mode: "read" | "write", work: (tx: AiNativeTx) => Promise<T>): Promise<T> {
    const release = await (mode === "read" ? this.reads : this.writes).acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(
        this.pool.connect(),
        AI_NATIVE_DB_BUDGET.acquireTimeoutMs,
        () => AiNativeError.unavailable(),
      );
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.tx(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("session", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const code = pgCode(error);
      const typed = code === "23505"
        ? new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "A concurrent request with the same identity is in flight; retry to read its receipt.", 409)
        : AiNativeError.unavailable(code === "40001" || code === "40P01" || code === "55P03"
          ? "AI Native state changed concurrently; retry shortly."
          : "AI Native is temporarily unavailable; retry shortly.");
      // The cause stays server-side for logs and isolated tests; it never reaches the envelope.
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
      release();
    }
  }

  private tx(client: PoolClient): AiNativeTx {
    const one = async <R>(sql: string, params: unknown[]): Promise<R | null> =>
      fromDb<R>((await client.query(sql, params)).rows[0]);
    const many = async <R>(sql: string, params: unknown[]): Promise<R[]> => rows<R>(await client.query(sql, params));
    /* F3 N3: an interaction row written in this transaction invalidates the next append. */
    let interactionChanged = false;

    return {
      isMember: async (workspaceId, userId) =>
        (await client.query("SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId])).rowCount === 1,

      getSession: (id) => one(`SELECT * FROM ${T.sessions} WHERE session_id = $1`, [id]),
      lockSession: (id) => one(`SELECT * FROM ${T.sessions} WHERE session_id = $1 FOR UPDATE`, [id]),
      insertSession: (row) => insert(client, T.sessions, row),
      updateSession: (id, patch) => update(client, T.sessions, "session_id", id, patch),
      listSessions: ({ workspaceId, ownerUserId, before, limit }) => {
        const params: unknown[] = [workspaceId, ownerUserId, [...ACTIVE_TASK_STATES], limit];
        let boundary = "";
        if (before) {
          params.push(new Date(before.lastActivityAt), before.sessionId);
          boundary = " AND (s.last_activity_at < $5 OR (s.last_activity_at = $5 AND s.session_id < $6))";
        }
        return many<SessionListRow>(
          `SELECT s.*,
                  COALESCE((SELECT max(e.sequence) FROM ${T.events} e WHERE e.session_id = s.session_id), 0) AS event_cursor,
                  (SELECT t.state FROM ${T.tasks} t WHERE t.session_id = s.session_id
                    ORDER BY t.created_at DESC, t.task_id DESC LIMIT 1) AS task_state,
                  (SELECT count(*) FROM ${T.turns} tr WHERE tr.session_id = s.session_id) AS turns,
                  (SELECT count(*) FROM ${T.tasks} t WHERE t.session_id = s.session_id AND t.state = ANY($3::text[])) AS tasks_active,
                  (SELECT count(*) FROM ${T.interactions} i WHERE i.session_id = s.session_id AND i.status = 'AWAITING_USER') AS interactions_awaiting,
                  (SELECT c.pinned_refs FROM ${T.context} c WHERE c.session_id = s.session_id AND c.context_revision = s.context_revision) AS pinned_refs
             FROM ${T.sessions} s
            WHERE s.workspace_id = $1 AND s.owner_user_id = $2${boundary}
            ORDER BY s.last_activity_at DESC, s.session_id DESC
            LIMIT $4`,
          params,
        );
      },
      sessionTallies: async (id) => {
        const row = await one<{ turns: number; tasks_active: number; interactions_awaiting: number; event_cursor: number }>(
          `SELECT (SELECT count(*) FROM ${T.turns} WHERE session_id = $1) AS turns,
                  (SELECT count(*) FROM ${T.tasks} WHERE session_id = $1 AND state = ANY($2::text[])) AS tasks_active,
                  (SELECT count(*) FROM ${T.interactions} WHERE session_id = $1 AND status = 'AWAITING_USER') AS interactions_awaiting,
                  COALESCE((SELECT max(sequence) FROM ${T.events} WHERE session_id = $1), 0) AS event_cursor`,
          [id, [...ACTIVE_TASK_STATES]],
        );
        return row ?? { turns: 0, tasks_active: 0, interactions_awaiting: 0, event_cursor: 0 };
      },

      insertContext: (row) => insert(client, T.context, row),
      getContext: (sessionId, revision) =>
        one(`SELECT * FROM ${T.context} WHERE session_id = $1 AND context_revision = $2`, [sessionId, revision]),

      insertTask: (row) => insert(client, T.tasks, row),
      getTask: (id) => one(`SELECT * FROM ${T.tasks} WHERE task_id = $1`, [id]),
      updateTask: (id, patch) => update(client, T.tasks, "task_id", id, patch),
      latestTask: (sessionId) =>
        one(`SELECT * FROM ${T.tasks} WHERE session_id = $1 ORDER BY created_at DESC, task_id DESC LIMIT 1`, [sessionId]),
      activeTasks: (sessionId) =>
        many(`SELECT * FROM ${T.tasks} WHERE session_id = $1 AND state = ANY($2::text[]) ORDER BY created_at DESC, task_id DESC`,
          [sessionId, [...ACTIVE_TASK_STATES]]),

      insertTurn: (row) => insert(client, T.turns, row),
      getTurn: (id) => one(`SELECT * FROM ${T.turns} WHERE turn_id = $1`, [id]),
      updateTurn: (id, patch) => update(client, T.turns, "turn_id", id, patch),
      findTurnByClientMessageId: (sessionId, clientMessageId) =>
        one(`SELECT * FROM ${T.turns} WHERE session_id = $1 AND client_message_id = $2`, [sessionId, clientMessageId]),
      recentTurns: (sessionId, limit) =>
        many(`SELECT * FROM ${T.turns} WHERE session_id = $1 ORDER BY created_at DESC, turn_id DESC LIMIT $2`, [sessionId, limit]),
      agentTurnOfTask: (taskId) =>
        one(`SELECT * FROM ${T.turns} WHERE task_id = $1 AND role = 'AGENT' ORDER BY created_at DESC, turn_id DESC LIMIT 1`, [taskId]),
      userTurnOfTask: (taskId) =>
        one(`SELECT * FROM ${T.turns} WHERE task_id = $1 AND role = 'USER' ORDER BY created_at DESC, turn_id DESC LIMIT 1`, [taskId]),

      insertAttempt: (row) => insert(client, T.attempts, row),
      getAttempt: (id) => one(`SELECT * FROM ${T.attempts} WHERE attempt_id = $1`, [id]),
      updateAttempt: (id, patch) => update(client, T.attempts, "attempt_id", id, patch),
      latestAttemptOfTask: (taskId) =>
        one(`SELECT a.* FROM ${T.attempts} a JOIN ${T.turns} t ON t.turn_id = a.turn_id
              WHERE t.task_id = $1 ORDER BY a.ordinal DESC, a.attempt_id DESC LIMIT 1`, [taskId]),

      appendEvents: async (sessionId, drafts, at) => {
        if (drafts.length === 0) return [];
        const locked = await client.query<{ snapshot_revision: string | number }>(
          `SELECT session_id, snapshot_revision FROM ${T.sessions} WHERE session_id = $1 FOR UPDATE`, [sessionId]);
        if (locked.rowCount !== 1) throw AiNativeError.notFound();
        const invalidation = invalidationFor(drafts, Number(locked.rows[0].snapshot_revision) + 1, interactionChanged);
        interactionChanged = false;
        const all = invalidation ? [...drafts, invalidation] : drafts;
        const head = await one<{ cursor: number }>(
          `SELECT COALESCE(max(sequence), 0)::bigint AS cursor FROM ${T.events} WHERE session_id = $1`, [sessionId]);
        let sequence = Number(head?.cursor ?? 0);
        const out: EventRow[] = [];
        for (const draft of all) {
          const row: EventRow = {
            event_id: newAiNativeId("evt"),
            session_id: sessionId,
            sequence: ++sequence,
            task_id: draft.task_id,
            turn_id: draft.turn_id,
            attempt_id: draft.attempt_id,
            type: draft.type,
            payload: draft.payload,
            schema_version: "ai_native.event.v1",
            created_at: at,
          };
          await insert(client, T.events, row);
          out.push(row);
        }
        await client.query(
          `UPDATE ${T.sessions} SET snapshot_revision = snapshot_revision + 1, updated_at = $2, last_activity_at = $2 WHERE session_id = $1`,
          [sessionId, new Date(at)],
        );
        return out;
      },
      listEvents: (sessionId, afterSequence, limit) =>
        many(`SELECT * FROM ${T.events} WHERE session_id = $1 AND sequence > $2 ORDER BY sequence ASC LIMIT $3`,
          [sessionId, afterSequence, limit]),

      insertInteraction: async (row) => {
        await insert(client, T.interactions, row);
        interactionChanged = true;
      },
      getInteraction: (id) => one(`SELECT * FROM ${T.interactions} WHERE interaction_id = $1`, [id]),
      lockInteraction: (id) => one(`SELECT * FROM ${T.interactions} WHERE interaction_id = $1 FOR UPDATE`, [id]),
      updateInteraction: async (id, patch) => {
        await update(client, T.interactions, "interaction_id", id, patch);
        interactionChanged = true;
      },
      awaitingInteractions: (sessionId) =>
        many(`SELECT * FROM ${T.interactions} WHERE session_id = $1 AND status = 'AWAITING_USER'
               ORDER BY created_at DESC, interaction_id DESC LIMIT 32`, [sessionId]),
      // S11-K2 (A: 5.5): the expiry sweep's candidates (any session), oldest first; migration 169's partial index serves it.
      expirableInteractions: (createdAtOrBefore, limit) =>
        many(`SELECT * FROM ${T.interactions} WHERE status = 'AWAITING_USER' AND created_at <= $1
               ORDER BY created_at, interaction_id LIMIT $2`, [new Date(createdAtOrBefore), limit]),

      insertCheckpoint: (row) => insert(client, T.checkpoints, row),
      findCheckpoint: (attemptId, kind, toolCallId) =>
        one(`SELECT * FROM ${T.checkpoints} WHERE attempt_id = $1 AND kind = $2 AND tool_call_id = $3`, [attemptId, kind, toolCallId]),
      findTurnCheckpoint: (turnId, kind, toolCallId) =>
        one(`SELECT * FROM ${T.checkpoints} WHERE turn_id = $1 AND kind = $2 AND tool_call_id = $3
              ORDER BY created_at DESC, checkpoint_id DESC LIMIT 1`, [turnId, kind, toolCallId]),

      insertUsageReceipt: async (row) => {
        const entries = Object.entries(row);
        const result = await client.query(
          `INSERT INTO ${T.usage} (${entries.map(([key]) => key).join(", ")})
           VALUES (${entries.map((_, index) => `$${index + 1}`).join(", ")})
           ON CONFLICT (attempt_id, provider_request_ref, usage_revision) DO NOTHING`,
          entries.map(([key, value]) => toDb(key, value)),
        );
        return result.rowCount === 1;
      },
      sessionUsage: (sessionId) =>
        many(`SELECT u.*, t.turn_id, t.task_id
                FROM ${T.usage} u
                JOIN ${T.attempts} a ON a.attempt_id = u.attempt_id
                JOIN ${T.turns} t ON t.turn_id = a.turn_id
               WHERE t.session_id = $1
               ORDER BY u.created_at ASC, u.usage_id ASC
               LIMIT 2000`, [sessionId]),

      sessionAttempts: (sessionId) =>
        many(`SELECT a.attempt_id, t.turn_id, t.task_id
                FROM ${T.attempts} a JOIN ${T.turns} t ON t.turn_id = a.turn_id
               WHERE t.session_id = $1
               ORDER BY t.created_at ASC, a.ordinal ASC
               LIMIT 200`, [sessionId]),

      insertOutbox: (row) => insert(client, T.outbox, row),
      claimOutbox: (limit, staleBefore, now) =>
        many(`UPDATE ${T.outbox} SET claimed_at = $3
               WHERE outbox_id IN (
                 SELECT outbox_id FROM ${T.outbox}
                  WHERE acked_at IS NULL AND (claimed_at IS NULL OR claimed_at < $2)
                  ORDER BY created_at ASC, outbox_id ASC
                  LIMIT $1
                  FOR UPDATE SKIP LOCKED)
             RETURNING *`, [limit, new Date(staleBefore), new Date(now)]),
      ackOutbox: async (id, now) => {
        await client.query(`UPDATE ${T.outbox} SET acked_at = $2 WHERE outbox_id = $1`, [id, new Date(now)]);
      },

      insertAudit: (row) => insert(client, T.audit, row),

      findCommandReceipt: (workspaceId, key) =>
        one(`SELECT * FROM ${T.receipts} WHERE workspace_id = $1 AND idempotency_key = $2`, [workspaceId, key]),
      insertCommandReceipt: (row) => insert(client, T.receipts, row),

      // S2-B3 (DX-81): the exposure ledger of migration 147; `ref` is jsonb, timestamps are bigint UTC ms.
      insertExposure: async (row) => {
        // S10-B2 (BR-31, migration 158): a row with facts names the facts column; a row without keeps the S2 statement byte for byte.
        if (row.facts) {
          await client.query(
            `INSERT INTO ${EXPOSURE_TABLE} (exposure_id, workspace_id, session_id, task_id, turn_id, tool_call_id, channel, operation_id,
                                           "group", source_kind, ref, complete, truncated, lane_state, delivered_at_utc_ms, policy, facts)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17::jsonb)`,
            [row.exposure_id, row.workspace_id, row.session_id, row.task_id, row.turn_id, row.tool_call_id, row.channel, row.operation_id,
              row.group, row.source_kind, JSON.stringify(row.ref), row.complete, row.truncated, row.lane_state, row.delivered_at_utc_ms, row.policy,
              JSON.stringify(row.facts)],
          );
          return;
        }
        await client.query(
          `INSERT INTO ${EXPOSURE_TABLE} (exposure_id, workspace_id, session_id, task_id, turn_id, tool_call_id, channel, operation_id,
                                         "group", source_kind, ref, complete, truncated, lane_state, delivered_at_utc_ms, policy)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16)`,
          [row.exposure_id, row.workspace_id, row.session_id, row.task_id, row.turn_id, row.tool_call_id, row.channel, row.operation_id,
            row.group, row.source_kind, JSON.stringify(row.ref), row.complete, row.truncated, row.lane_state, row.delivered_at_utc_ms, row.policy],
        );
      },
      listExposures: async (sessionId, before, limit) => {
        const params: unknown[] = [sessionId, limit];
        let boundary = "";
        if (before) {
          params.push(before.deliveredAtUtcMs, before.exposureId);
          boundary = " AND (delivered_at_utc_ms < $3 OR (delivered_at_utc_ms = $3 AND exposure_id < $4))";
        }
        const result = await client.query(
          `SELECT * FROM ${EXPOSURE_TABLE} WHERE session_id = $1${boundary}
            ORDER BY delivered_at_utc_ms DESC, exposure_id DESC LIMIT $2`, params);
        return result.rows.map((row: Record<string, unknown>) => exposureFromDb(row));
      },

      // S8-D1 (DX-246, DX-248): migration 156 facts and the bounded usage v2 reads (identifiers are code constants).
      usageFactsEnabled: () => this.usageConfig?.FEATURE_AI_NATIVE === "true" && this.usageConfig.FEATURE_AI_NATIVE_USAGE_V2 === "true",
      insertUsageReceiptFacts: async (row) => {
        await client.query(
          `INSERT INTO ${USAGE_FACTS_TABLE} (usage_id, model_profile_ref, mapping_version, usage_schema_ref, receipt_availability, cache_outcome,
                                            category_basis, cache_write_buckets, reasoning_tokens_in_output, cost_state, pricing_ref, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12)`,
          [row.usage_id, row.model_profile_ref, row.mapping_version, row.usage_schema_ref, row.receipt_availability, row.cache_outcome,
            JSON.stringify(row.category_basis), JSON.stringify(row.cache_write_buckets), row.reasoning_tokens_in_output, row.cost_state, row.pricing_ref,
            row.created_at_utc_ms],
        );
      },
      usageFactsByUsageIds: async (usageIds) => {
        const result = await client.query(`SELECT * FROM ${USAGE_FACTS_TABLE} WHERE usage_id = ANY($1::text[]) ORDER BY usage_id LIMIT $2`,
          [[...usageIds], USAGE_V2_READ_LIMITS.receipts]);
        return result.rows.map((row: Record<string, unknown>) => usageFactsFromDb(row));
      },
      usageFactsByAttempts: async (attemptIds) => {
        const result = await client.query(`SELECT f.* FROM ${USAGE_FACTS_TABLE} f JOIN ${T.usage} u ON u.usage_id = f.usage_id
           WHERE u.attempt_id = ANY($1::text[]) ORDER BY u.created_at ASC, u.usage_id ASC LIMIT $2`, [[...attemptIds], USAGE_V2_READ_LIMITS.receipts]);
        return result.rows.map((row: Record<string, unknown>) => usageFactsFromDb(row));
      },
      usageFactsOfSessions: async (sessionIds, fromUtcMs) => {
        const result = await client.query(`SELECT f.* FROM ${USAGE_FACTS_TABLE} f
            JOIN ${T.usage} u ON u.usage_id = f.usage_id
            JOIN ${T.attempts} a ON a.attempt_id = u.attempt_id
            JOIN ${T.turns} t ON t.turn_id = a.turn_id
           WHERE t.session_id = ANY($1::text[]) AND u.created_at >= $2
           ORDER BY u.created_at ASC, u.usage_id ASC LIMIT $3`, [[...sessionIds], new Date(fromUtcMs), USAGE_V2_READ_LIMITS.receipts]);
        return result.rows.map((row: Record<string, unknown>) => usageFactsFromDb(row));
      },
      usageReceiptsOfSessions: (sessionIds, fromUtcMs) =>
        many<UsageSessionReceiptRow>(`SELECT u.*, t.turn_id, t.task_id, t.session_id
                FROM ${T.usage} u
                JOIN ${T.attempts} a ON a.attempt_id = u.attempt_id
                JOIN ${T.turns} t ON t.turn_id = a.turn_id
               WHERE t.session_id = ANY($1::text[]) AND u.created_at >= $2
               ORDER BY u.created_at ASC, u.usage_id ASC
               LIMIT $3`, [[...sessionIds], new Date(fromUtcMs), USAGE_V2_READ_LIMITS.receipts]),
      usageAttemptsOfSessions: (sessionIds) =>
        many<UsageAttemptRow>(`SELECT a.attempt_id, t.turn_id, t.task_id, t.session_id, a.bridge_version, a.started_at
                FROM ${T.attempts} a JOIN ${T.turns} t ON t.turn_id = a.turn_id
               WHERE t.session_id = ANY($1::text[])
               ORDER BY t.created_at ASC, a.ordinal ASC, a.attempt_id ASC
               LIMIT $2`, [[...sessionIds], USAGE_V2_READ_LIMITS.attempts]),
      actorUsageSessions: (workspaceId, ownerUserId, fromUtcMs, limit) =>
        many<UsageSessionRef>(`SELECT session_id, last_activity_at FROM ${T.sessions}
               WHERE workspace_id = $1 AND owner_user_id = $2 AND last_activity_at >= $3
               ORDER BY last_activity_at DESC, session_id DESC
               LIMIT $4`, [workspaceId, ownerUserId, new Date(fromUtcMs), limit]),

      // S11-B4 (BR-85, BR-112, BR-101; migration 161): branches, evaluation scope revisions, the workspace usage read (code-constant tables).
      insertBranch: async (row) => {
        await client.query(
          `INSERT INTO ${BRANCHES_TABLE} (branch_id, workspace_id, parent_session_id, parent_turn_id, parent_checkpoint_id, parent_context_revision,
                                          parent_through_utc_ms, child_session_id, root_session_id, depth, created_by, reason, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [row.branch_id, row.workspace_id, row.parent_session_id, row.parent_turn_id, row.parent_checkpoint_id, row.parent_context_revision,
            row.parent_through_utc_ms, row.child_session_id, row.root_session_id, row.depth, row.created_by, row.reason, row.created_at_utc_ms],
        );
      },
      branchOfSession: async (sessionId) => {
        const result = await client.query(`SELECT * FROM ${BRANCHES_TABLE} WHERE child_session_id = $1`, [sessionId]);
        return result.rows[0] ? branchFromDb(result.rows[0] as Record<string, unknown>) : null;
      },
      branchesOfParent: async (sessionId, limit) => {
        const result = await client.query(
          `SELECT * FROM ${BRANCHES_TABLE} WHERE parent_session_id = $1 ORDER BY created_at_utc_ms DESC, branch_id DESC LIMIT $2`, [sessionId, limit]);
        return result.rows.map((row: Record<string, unknown>) => branchFromDb(row));
      },
      insertEvaluationScope: async (row) => {
        await client.query(
          `INSERT INTO ${SCOPES_TABLE} (scope_id, workspace_id, session_id, seq, mode, inherited_from_branch_id, reason, actor_user_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [row.scope_id, row.workspace_id, row.session_id, row.seq, row.mode, row.inherited_from_branch_id, row.reason, row.actor_user_id, row.created_at_utc_ms],
        );
      },
      evaluationScopes: async (sessionId, limit) => {
        const result = await client.query(`SELECT * FROM ${SCOPES_TABLE} WHERE session_id = $1 ORDER BY seq DESC LIMIT $2`, [sessionId, limit]);
        return result.rows.map((row: Record<string, unknown>) => scopeFromDb(row));
      },
      workspaceUsageSessions: (workspaceId, fromUtcMs, limit) =>
        many<UsageSessionRef & { owner_user_id: string }>(`SELECT session_id, owner_user_id, last_activity_at FROM ${T.sessions}
               WHERE workspace_id = $1 AND last_activity_at >= $2
               ORDER BY last_activity_at DESC, session_id DESC
               LIMIT $3`, [workspaceId, new Date(fromUtcMs), limit]),
      // S11-F1 (migration 167): session brief revisions (a code-constant table; the unique key is the CAS).
      insertBriefRevision: async (row) => {
        await client.query(
          `INSERT INTO ${BRIEFS_TABLE} (brief_revision_id, workspace_id, session_id, seq, question, data, keep_unchanged, scope, author_user_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [row.brief_revision_id, row.workspace_id, row.session_id, row.seq, row.question, row.data, row.keep_unchanged, row.scope, row.author_user_id,
            row.created_at_utc_ms],
        );
      },
      briefRevisions: async (sessionId, limit) => {
        const result = await client.query(`SELECT * FROM ${BRIEFS_TABLE} WHERE session_id = $1 ORDER BY seq DESC LIMIT $2`, [sessionId, limit]);
        return result.rows.map((row: Record<string, unknown>) => briefFromDb(row));
      },

      // S12-P2A (QF-SH-06..08, QF-00-07; migration 171)
      latestControlCheckpoint: (taskId) =>
        one(`SELECT * FROM ${T.checkpoints} WHERE task_id = $1 AND kind = 'CONTROL' ORDER BY created_at DESC, checkpoint_id DESC LIMIT 1`, [taskId]),
      insertSteerNote: async (row) => {
        await client.query(
          `INSERT INTO ${STEER_NOTES_TABLE} (steer_id, session_id, task_id, note, note_digest, actor_user_id, created_at_utc_ms, delivered_attempt_id, delivered_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL)`,
          [row.steer_id, row.session_id, row.task_id, row.note, row.note_digest, row.actor_user_id, row.created_at_utc_ms]);
      },
      pendingSteerNotes: async (sessionId, limit) =>
        (await client.query(`SELECT * FROM ${STEER_NOTES_TABLE} WHERE session_id = $1 AND delivered_attempt_id IS NULL
                              ORDER BY created_at_utc_ms, steer_id LIMIT $2`, [sessionId, limit])).rows.map((row: Record<string, unknown>) => steerFromDb(row)),
      markSteerNotesDelivered: async (steerIds, attemptId, atUtcMs) => {
        if (steerIds.length === 0) return;
        await client.query(`UPDATE ${STEER_NOTES_TABLE} SET delivered_attempt_id = $2, delivered_at_utc_ms = $3 WHERE steer_id = ANY($1::text[]) AND delivered_attempt_id IS NULL`,
          [[...steerIds], attemptId, atUtcMs]);
      },
      loopSessionCounts: async (workspaceId, actorUserId) => {
        const row = await one<Record<string, unknown>>(
          `WITH own AS (SELECT session_id, status FROM ${T.sessions} WHERE workspace_id = $1 AND owner_user_id = $2),
                latest AS (SELECT DISTINCT ON (t.session_id) t.session_id, t.state, t.state_reason
                             FROM ${T.tasks} t JOIN own o ON o.session_id = t.session_id AND o.status = 'ACTIVE'
                            ORDER BY t.session_id, t.created_at DESC, t.task_id DESC)
           SELECT (SELECT count(*) FROM own) AS sessions_total,
                  (SELECT count(*) FROM own WHERE status = 'ACTIVE') AS sessions_active,
                  (SELECT count(*) FROM ${T.interactions} i JOIN own o ON o.session_id = i.session_id
                    WHERE i.status = 'AWAITING_USER' AND i.kind = 'APPROVAL') AS analysis_approvals,
                  (SELECT count(*) FROM ${T.interactions} i JOIN own o ON o.session_id = i.session_id
                    WHERE i.status = 'AWAITING_USER' AND i.kind <> 'APPROVAL') AS needs_action,
                  (SELECT count(*) FROM latest WHERE state = 'FAILED') AS failed,
                  (SELECT count(*) FROM latest WHERE state = 'STOPPED' AND state_reason = 'INTERACTION_EXPIRED') AS expired`,
          [workspaceId, actorUserId]);
        const n = (key: string) => Number(row?.[key] ?? 0);
        return { sessions_total: n("sessions_total"), sessions_active: n("sessions_active"), analysis_approvals: n("analysis_approvals"),
          needs_action: n("needs_action"), failed: n("failed"), expired: n("expired") };
      },
    };
  }
}

/** S12-P2A: migration 171 STEER notes (code constant, never a caller value). */
const STEER_NOTES_TABLE = "ai_native.task_steer_notes";

function steerFromDb(row: Record<string, unknown>): SteerNoteRow {
  return {
    steer_id: String(row.steer_id), session_id: String(row.session_id), task_id: String(row.task_id), note: String(row.note), note_digest: String(row.note_digest),
    actor_user_id: String(row.actor_user_id), created_at_utc_ms: Number(row.created_at_utc_ms),
    delivered_attempt_id: row.delivered_attempt_id === null || row.delivered_attempt_id === undefined ? null : String(row.delivered_attempt_id),
    delivered_at_utc_ms: row.delivered_at_utc_ms === null || row.delivered_at_utc_ms === undefined ? null : Number(row.delivered_at_utc_ms),
  };
}

/** S11-B4: migration 161 tables (code constants, never a caller value). */
const BRANCHES_TABLE = "ai_native.branches";
const SCOPES_TABLE = "ai_native.evaluation_scopes";

/** S11-B4: a migration 161 branch row (bigint columns arrive as strings). */
function branchFromDb(row: Record<string, unknown>): BranchRow {
  return {
    branch_id: String(row.branch_id),
    workspace_id: String(row.workspace_id),
    parent_session_id: String(row.parent_session_id),
    parent_turn_id: String(row.parent_turn_id),
    parent_checkpoint_id: row.parent_checkpoint_id === null ? null : String(row.parent_checkpoint_id),
    parent_context_revision: Number(row.parent_context_revision),
    parent_through_utc_ms: Number(row.parent_through_utc_ms),
    child_session_id: String(row.child_session_id),
    root_session_id: String(row.root_session_id),
    depth: Number(row.depth),
    created_by: String(row.created_by),
    reason: row.reason === null ? null : String(row.reason),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** S11-B4: a migration 161 evaluation scope row. */
function scopeFromDb(row: Record<string, unknown>): EvaluationScopeRow {
  return {
    scope_id: String(row.scope_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    seq: Number(row.seq),
    mode: row.mode === "RETROSPECTIVE" ? "RETROSPECTIVE" : "CAUSAL",
    inherited_from_branch_id: row.inherited_from_branch_id === null ? null : String(row.inherited_from_branch_id),
    reason: String(row.reason),
    actor_user_id: String(row.actor_user_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** S11-F1: migration 167 table (a code constant, never a caller value). */
const BRIEFS_TABLE = "ai_native.session_briefs";

/** S11-F1: a migration 167 brief revision row (bigint columns arrive as strings). */
function briefFromDb(row: Record<string, unknown>): BriefRevisionRow {
  const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
  return {
    brief_revision_id: String(row.brief_revision_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    seq: Number(row.seq),
    question: text(row.question),
    data: text(row.data),
    keep_unchanged: text(row.keep_unchanged),
    scope: text(row.scope),
    author_user_id: String(row.author_user_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** S8-D1: migration 156 facts table (a code constant, never a caller value). */
const USAGE_FACTS_TABLE = "ai_native.usage_receipt_facts";

/** S8-D1: bigint columns arrive as strings from pg; jsonb columns arrive parsed. */
export function usageFactsFromDb(row: Record<string, unknown>): UsageReceiptFactsRow {
  const json = (value: unknown) => (typeof value === "string" ? JSON.parse(value) : value);
  return {
    usage_id: String(row.usage_id),
    model_profile_ref: String(row.model_profile_ref),
    mapping_version: String(row.mapping_version),
    usage_schema_ref: String(row.usage_schema_ref),
    receipt_availability: row.receipt_availability as UsageReceiptFactsRow["receipt_availability"],
    cache_outcome: row.cache_outcome as UsageReceiptFactsRow["cache_outcome"],
    category_basis: json(row.category_basis) as UsageReceiptFactsRow["category_basis"],
    cache_write_buckets: json(row.cache_write_buckets) as UsageReceiptFactsRow["cache_write_buckets"],
    reasoning_tokens_in_output: row.reasoning_tokens_in_output === null ? null : Number(row.reasoning_tokens_in_output),
    cost_state: row.cost_state as UsageReceiptFactsRow["cost_state"],
    pricing_ref: row.pricing_ref === null ? null : String(row.pricing_ref),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** S2-B3: migration 147 exposure ledger (a code constant, never a caller value). */
const EXPOSURE_TABLE = "ai_native.exposure_events";

/** A bigint arrives as a string from pg; the ledger row keeps UTC ms as a number. */
export function exposureFromDb(row: Record<string, unknown>): ExposureRow {
  return {
    exposure_id: String(row.exposure_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    task_id: row.task_id === null ? null : String(row.task_id),
    turn_id: row.turn_id === null ? null : String(row.turn_id),
    tool_call_id: row.tool_call_id === null ? null : String(row.tool_call_id),
    channel: row.channel as ExposureRow["channel"],
    operation_id: String(row.operation_id),
    group: row.group as ExposureRow["group"],
    source_kind: row.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
    ref: (typeof row.ref === "string" ? JSON.parse(row.ref) : row.ref) as ExposureRow["ref"],
    complete: row.complete === true,
    truncated: row.truncated === true,
    lane_state: row.lane_state === null ? null : (row.lane_state as ExposureRow["lane_state"]),
    delivered_at_utc_ms: Number(row.delivered_at_utc_ms),
    policy: row.policy === "EXPOSED" ? "EXPOSED" : "EXPOSURE_REQUIRES_REVIEW",
    // S10-B2 (BR-31, migration 158): the facts column only when the row carries it (an S2…S9 row maps byte for byte).
    ...(row.facts !== null && row.facts !== undefined
      ? { facts: (typeof row.facts === "string" ? JSON.parse(row.facts) : row.facts) as NonNullable<ExposureRow["facts"]> } : {}),
  };
}
