/**
 * S7-B2 PostgreSQL implementation of `AiNativeContextStore`: the context
 * reads over migration 145 (`checkpoints`, `turn_attempts`, `turns`,
 * `tasks`), composed with the session, profile and experiments statement sets
 * on one client (the S7-B1 memory composite pattern, `unit-of-work.ts`).
 *
 * The 145 / 147 / 151 statements are not re-written here: a unit borrows the
 * private `tx(client)` builders of the sibling repositories. The COMPACTION
 * page uses the migration 154 partial index
 * `ai_native_checkpoints_compaction_idx (task_id, created_at DESC)`.
 *
 * What this repository never does: update or delete a row, take SQL or a
 * relation name from a caller, read `research.*`, hold a transaction across a
 * network call, or put database text into a public error.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { BoundedResearchReadAdmission } from "../../research/bounded-read";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeExperimentsRepository } from "../experiments/experiments.repository";
import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import { AiNativeProfileRepository, type AiNativeProfileTx } from "../profile/profile.repository";
import { AiNativeSessionRepository } from "../session.repository";
import type { AiNativeTx, CheckpointRow } from "../session.store";
import { exposureFromDb } from "../session.repository"; // S10-B2
import type { AiNativeContextStore, AiNativeContextTx, AiNativeContextUnit, AttemptPlanRow } from "./context.store";
import { runAiNativeUnit, type StatementSource } from "./unit-of-work";

export const AI_NATIVE_CONTEXT_DB_BUDGET = Object.freeze({
  maximumConcurrent: 3,
  maximumQueued: 24,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 3_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 4_000,
});

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function checkpointFromDb(row: Record<string, unknown>): CheckpointRow {
  const created = row.created_at;
  return {
    checkpoint_id: String(row.checkpoint_id),
    task_id: String(row.task_id),
    turn_id: String(row.turn_id),
    attempt_id: row.attempt_id === null || row.attempt_id === undefined ? null : String(row.attempt_id),
    kind: String(row.kind) as CheckpointRow["kind"],
    tool_call_id: row.tool_call_id === null || row.tool_call_id === undefined ? null : String(row.tool_call_id),
    payload: json<Record<string, unknown>>(row.payload),
    created_at: created instanceof Date ? created.getTime() : Number(created),
  };
}

/** The context reads of migration 145 tables, bound to one client. */
export function contextStatements(client: PoolClient): AiNativeContextTx {
  const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];
  const COMPACTIONS = `SELECT c.* FROM ai_native.checkpoints c JOIN ai_native.tasks t ON t.task_id = c.task_id
    WHERE t.session_id = $1 AND c.kind = 'COMPACTION'`;
  return {
    marketCutoffs: async (workspaceId, bindingRefs) => (bindingRefs.length === 0 ? [] : await many(
      `SELECT binding_ref, body->>'cutoff_utc_ms' AS cutoff_utc_ms FROM ai_native.market_bindings WHERE workspace_id = $1 AND binding_ref = ANY($2::text[])`,
      [workspaceId, [...bindingRefs]])).map((row) => ({ binding_ref: String(row.binding_ref), cutoff_utc_ms: row.cutoff_utc_ms === null ? null : Number(row.cutoff_utc_ms) })),
    latestCompaction: async (sessionId) => {
      const [row] = await many(`${COMPACTIONS} ORDER BY c.created_at DESC, c.checkpoint_id DESC LIMIT 1`, [sessionId]);
      return row ? checkpointFromDb(row) : null;
    },
    compactionsOf: async (sessionId, before, limit) => (before
      ? await many(`${COMPACTIONS} AND (c.created_at, c.checkpoint_id) < ($2::timestamptz, $3) ORDER BY c.created_at DESC, c.checkpoint_id DESC LIMIT $4`,
        [sessionId, new Date(before.createdAt), before.checkpointId, limit])
      : await many(`${COMPACTIONS} ORDER BY c.created_at DESC, c.checkpoint_id DESC LIMIT $2`, [sessionId, limit])).map(checkpointFromDb),
    turnToolCheckpoints: async (turnIds) => {
      if (turnIds.length === 0) return [];
      return (await many(`SELECT * FROM ai_native.checkpoints WHERE turn_id = ANY($1::text[]) AND kind IN ('TOOL_REQUEST', 'TOOL_RESULT')
        ORDER BY created_at ASC, checkpoint_id ASC LIMIT 4000`, [[...turnIds]])).map(checkpointFromDb);
    },
    attemptPlans: async (sessionId, limit) => (await many(`SELECT a.attempt_id, a.context_plan FROM ai_native.turn_attempts a
        JOIN ai_native.turns tr ON tr.turn_id = a.turn_id
       WHERE tr.session_id = $1 ORDER BY a.attempt_id ASC LIMIT $2`, [sessionId, limit]))
      .map((row): AttemptPlanRow => ({ attempt_id: String(row.attempt_id), context_plan: row.context_plan === null ? null : json<Record<string, unknown>>(row.context_plan) })),
    // S10-B2 (BR-30): bounded by the migration 158 partial unique index (one row per turn and source).
    promptExposuresOfTurn: async (turnId) => (await many(`SELECT * FROM ai_native.exposure_events WHERE turn_id = $1 AND channel = 'PROMPT'
        ORDER BY exposure_id ASC LIMIT 256`, [turnId])).map(exposureFromDb),
  };
}

@Injectable()
export class AiNativeContextRepository implements AiNativeContextStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_CONTEXT_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_CONTEXT_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_CONTEXT_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native context storage is saturated; retry shortly."),
  });

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(AiNativeSessionRepository) private readonly sessions: AiNativeSessionRepository,
    @Inject(AiNativeProfileRepository) private readonly profiles: AiNativeProfileRepository,
    @Inject(AiNativeExperimentsRepository) private readonly experiments: AiNativeExperimentsRepository,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId?: string }, mode: "read" | "write", work: (unit: AiNativeContextUnit) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404));
    return runAiNativeUnit(this.pool, this.admission, AI_NATIVE_CONTEXT_DB_BUDGET, mode, (client) => this.unit(client), async (unit) => {
      if (scope.workspaceId !== undefined && !(await unit.session.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return work(unit);
    }, undefined, "context"); // S11-E1 (C3 leftover): db_write_rate store
  }

  private unit(client: PoolClient): AiNativeContextUnit {
    return {
      session: (this.sessions as unknown as StatementSource<AiNativeTx>).tx(client),
      profile: (this.profiles as unknown as StatementSource<AiNativeProfileTx>).tx(client),
      experiments: (this.experiments as unknown as StatementSource<AiNativeExperimentsTx>).tx(client),
      context: contextStatements(client),
    };
  }
}
