/**
 * S7-B1 PostgreSQL implementation of `AiNativeMemoryStore` over migration
 * 153 (`ai_native.review_attempts`, `review_outputs`), composed with the
 * session, profile and experiments statement sets on one client.
 *
 * The 145 / 147 / 151 statements are not re-written here: a unit borrows the
 * private `tx(client)` builders of `AiNativeSessionRepository`,
 * `AiNativeProfileRepository` and `AiNativeExperimentsRepository` (the
 * S4-B2 authoring pattern) and binds them to this unit's client, so one
 * transaction covers every table a memory operation touches. Each unit is
 * admitted through its own `BoundedResearchReadAdmission`, runs as the
 * least-privilege `portal_research_runtime` role with statement / lock /
 * idle budgets, and re-checks workspace membership before the work runs.
 *
 * What this repository never does: update or delete a row (the append-only
 * triggers would refuse), take a relation name or SQL from a caller, read
 * `research.*`, hold a transaction across a network call, or put database
 * text into a public error.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeExperimentsRepository } from "../experiments/experiments.repository";
import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import { AiNativeProfileConcurrentWrite, AiNativeProfileRepository, type AiNativeProfileTx } from "../profile/profile.repository";
import { AiNativeSessionRepository } from "../session.repository";
import type { AiNativeTx } from "../session.store";
import type { AiNativeReviewEvidenceRead, AiNativeReviewOutput, AiNativeReviewScope } from "./memory.contract";
import { contextStatements } from "../context/context.repository"; // S10-B2 (F10-04)
import type { AiNativeMemoryStore, AiNativeMemoryTx, AiNativeMemoryUnit, ReviewAttemptRow, ReviewOutputRow } from "./memory.store";
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";

export const AI_NATIVE_MEMORY_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 3_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 4_000,
});

const M = {
  attempts: "ai_native.review_attempts",
  outputs: "ai_native.review_outputs",
} as const;

/** The private statement builder of a sibling repository (reached through a cast; it only binds SQL to the client). */
type StatementSource<X> = { tx(client: PoolClient): X };

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function attemptFromDb(row: Record<string, unknown>): ReviewAttemptRow {
  return {
    review_id: String(row.review_id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    task_id: String(row.task_id),
    turn_id: String(row.turn_id),
    scope: json<AiNativeReviewScope>(row.scope),
    scope_key: String(row.scope_key),
    ordinal: Number(row.ordinal),
    evidence_read: json<AiNativeReviewEvidenceRead[]>(row.evidence_read),
    actor_user_id: String(row.actor_user_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function outputFromDb(row: Record<string, unknown>): ReviewOutputRow {
  return {
    review_id: String(row.review_id),
    workspace_id: String(row.workspace_id),
    body: json<AiNativeReviewOutput>(row.body),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/** The migration 153 statements of the memory tables, bound to one client. */
export function memoryStatements(client: PoolClient): AiNativeMemoryTx {
  const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];
  return {
    insertReviewAttempt: async (row) => {
      await client.query(
        `INSERT INTO ${M.attempts} (review_id, workspace_id, session_id, task_id, turn_id, scope, scope_key, ordinal, evidence_read, actor_user_id, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10, $11)`,
        [row.review_id, row.workspace_id, row.session_id, row.task_id, row.turn_id, JSON.stringify(row.scope), row.scope_key, row.ordinal,
          JSON.stringify(row.evidence_read), row.actor_user_id, row.created_at_utc_ms],
      );
    },
    getReviewAttempt: async (reviewId) => {
      const [row] = await many(`SELECT * FROM ${M.attempts} WHERE review_id = $1`, [reviewId]);
      return row ? attemptFromDb(row) : null;
    },
    reviewAttemptOfTurn: async (turnId) => {
      const [row] = await many(`SELECT * FROM ${M.attempts} WHERE turn_id = $1`, [turnId]);
      return row ? attemptFromDb(row) : null;
    },
    reviewAttemptsOfScope: async (sessionId, scopeKey) =>
      (await many(`SELECT * FROM ${M.attempts} WHERE session_id = $1 AND scope_key = $2 ORDER BY ordinal ASC LIMIT 1000`, [sessionId, scopeKey])).map(attemptFromDb),
    reviewAttemptsOfSession: async (sessionId, limit) =>
      (await many(`SELECT * FROM ${M.attempts} WHERE session_id = $1 ORDER BY created_at_utc_ms DESC, review_id DESC LIMIT $2`, [sessionId, limit])).map(attemptFromDb),
    insertReviewOutput: async (row) => {
      await client.query(
        `INSERT INTO ${M.outputs} (review_id, workspace_id, body, created_at_utc_ms) VALUES ($1, $2, $3::jsonb, $4)`,
        [row.review_id, row.workspace_id, JSON.stringify(row.body), row.created_at_utc_ms],
      );
    },
    reviewOutputsOf: async (reviewIds) => {
      if (reviewIds.length === 0) return [];
      return (await many(`SELECT * FROM ${M.outputs} WHERE review_id = ANY($1::text[])`, [[...reviewIds]])).map(outputFromDb);
    },
  };
}

@Injectable()
export class AiNativeMemoryRepository implements AiNativeMemoryStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_MEMORY_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_MEMORY_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_MEMORY_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native memory storage is saturated; retry shortly."),
  });

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(AiNativeSessionRepository) private readonly sessions: AiNativeSessionRepository,
    @Inject(AiNativeProfileRepository) private readonly profiles: AiNativeProfileRepository,
    @Inject(AiNativeExperimentsRepository) private readonly experiments: AiNativeExperimentsRepository,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeMemoryUnit) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404));
    return this.run(mode, async (unit) => {
      if (!(await unit.session.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return work(unit);
    });
  }

  private async run<T>(mode: "read" | "write", work: (unit: AiNativeMemoryUnit) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_MEMORY_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_MEMORY_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_MEMORY_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_MEMORY_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.unit(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("memory", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const code = pgCode(error);
      // 23505: a unique key (attempt ordinal per scope, one output per attempt, one retraction per record, one relation per edge).
      const typed = code === "23505"
        ? new AiNativeProfileConcurrentWrite()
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

  private unit(client: PoolClient): AiNativeMemoryUnit {
    // The 145 / 147 / 151 statement builders are private to their repositories; reached through a cast, they only bind SQL to this client.
    return {
      session: (this.sessions as unknown as StatementSource<AiNativeTx>).tx(client),
      profile: (this.profiles as unknown as StatementSource<AiNativeProfileTx>).tx(client),
      experiments: (this.experiments as unknown as StatementSource<AiNativeExperimentsTx>).tx(client),
      memory: memoryStatements(client),
      context: contextStatements(client), // S10-B2 (F10-04)
    };
  }
}
