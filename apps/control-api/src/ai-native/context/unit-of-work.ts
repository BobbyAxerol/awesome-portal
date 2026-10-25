/**
 * S7-B2 · one PostgreSQL unit of work for the context and capsule
 * composites (the S7-B1 memory repository pattern): admission through its own
 * `BoundedResearchReadAdmission`, the least-privilege `portal_research_runtime`
 * role, statement / lock / idle budgets, REPEATABLE READ READ ONLY for reads
 * and READ COMMITTED for writes, typed errors only.
 *
 * What it never does: hold a transaction across a network call, put database
 * text into a public error, or let a caller choose the role or the SQL of the
 * transaction frame.
 */

import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, type BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { AiNativeError } from "../ai-native.error";
// S11-E1 (C3 leftover): the db_write_rate counter of the composite units.
import { type AiNativeDbStore, countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";

export interface AiNativeUnitBudget {
  acquireTimeoutMs: number;
  statementTimeoutMs: number;
  lockTimeoutMs: number;
  idleTransactionTimeoutMs: number;
}

/** 23505 as the session repository answers it: a concurrent request with the same identity (idempotency key, tool call). */
export const concurrentIdentity = (): AiNativeError =>
  new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "A concurrent request with the same identity is in flight; retry to read its receipt.", 409);

/** The private statement builder of a sibling repository (reached through a cast; it only binds SQL to the client). */
export type StatementSource<X> = { tx(client: PoolClient): X };

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

export async function runAiNativeUnit<U, T>(
  pool: Pool,
  admission: BoundedResearchReadAdmission<AiNativeError>,
  budget: AiNativeUnitBudget,
  mode: "read" | "write",
  build: (client: PoolClient) => U,
  work: (unit: U) => Promise<T>,
  uniqueViolation: () => AiNativeError = concurrentIdentity,
  /* S11-E1 (C3 leftover): the store its committed write statements are counted under; absent → not counted. */
  store?: AiNativeDbStore,
): Promise<T> {
  const release = await admission.acquire();
  let client: PoolClient | undefined;
  let began = false;
  try {
    client = await acquireResearchPoolClient(pool.connect(), budget.acquireTimeoutMs, () => AiNativeError.unavailable());
    await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
    began = true;
    try {
      await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
    } catch {
      throw AiNativeError.unavailable("AI Native storage authority is not configured.");
    }
    await client.query("SELECT set_config('statement_timeout', $1, true)", [`${budget.statementTimeoutMs}ms`]);
    await client.query("SELECT set_config('lock_timeout', $1, true)", [`${budget.lockTimeoutMs}ms`]);
    await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${budget.idleTransactionTimeoutMs}ms`]);
    const counted = countWriteStatements(client); // S11-E1 (C3 leftover)
    const result = await work(build(counted.client));
    await client.query("COMMIT");
    if (store) recordCommittedWrites(store, counted.writes());
    began = false;
    return result;
  } catch (error) {
    if (began && client) await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof AiNativeError) throw error;
    const code = pgCode(error);
    // 23505: a unique key (an idempotency key, one capsule per id, one tool checkpoint per attempt and call).
    const typed = code === "23505"
      ? uniqueViolation()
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
