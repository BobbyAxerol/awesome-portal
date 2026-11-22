/**
 * S12-P2A (QF-04-14; migration 171) · PostgreSQL `AiNativeBatchRunnerStore`.
 *
 * Each call is one short transaction on the shared Control API pool, as the
 * least-privilege `portal_research_runtime` role with the experiments
 * statement / lock / idle budgets (no admission queue of its own: the runner
 * issues one call at a time). A claim is one `INSERT … ON CONFLICT DO UPDATE
 * … WHERE lease expired RETURNING fencing_token`; a settle is one UPDATE
 * under (runner, token). The fence route 12 reads lives in
 * `experiments.repository.ts` (`runnerLeaseHolds`, FOR UPDATE).
 *
 * What it never does: read or write a Portal user, delete a row, take an
 * identifier from a caller, or hold a transaction across a network call.
 */

import { parseAuthorityBinding } from "../../authority/session-authority"; // A3-E (migration 195)
import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient } from "../../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../../research/contracts";
import { CONTROL_API_POOL } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AI_NATIVE_EXPERIMENTS_DB_BUDGET } from "../experiments.repository";
import { RUNNER_RETRY_AFTER_MS } from "../runner.logic"; // S12-P9 (DX-337)
import type { AiNativeBatchRunnerStore, RunnerCandidate, RunnerLeaseRow, RunnerSettle, RunnerStepOutcome } from "./runner.store";

const T = {
  instances: "ai_native.batch_runner_instances",
  leases: "ai_native.batch_runner_leases",
  continuations: "ai_native.batch_continuations",
} as const;

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

function leaseFromDb(row: Record<string, unknown>): RunnerLeaseRow {
  return {
    experiment_id: String(row.experiment_id),
    workspace_id: String(row.workspace_id),
    continuation_id: String(row.continuation_id),
    runner_id: String(row.runner_id),
    fencing_token: Number(row.fencing_token),
    lease_expires_at_utc_ms: Number(row.lease_expires_at_utc_ms),
    last_outcome: text(row.last_outcome) as RunnerStepOutcome | null,
    last_reason_code: text(row.last_reason_code),
    last_node_id: text(row.last_node_id),
    last_step_at_utc_ms: num(row.last_step_at_utc_ms),
    updated_at_utc_ms: Number(row.updated_at_utc_ms),
  };
}

@Injectable()
export class AiNativeBatchRunnerRepository implements AiNativeBatchRunnerStore {
  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  async heartbeat(runnerId: string, nowUtcMs: number): Promise<void> {
    await this.run(async (client) => {
      await client.query(
        `INSERT INTO ${T.instances} (runner_id, started_at_utc_ms, heartbeat_at_utc_ms) VALUES ($1, $2, $2)
         ON CONFLICT (runner_id) DO UPDATE SET heartbeat_at_utc_ms = GREATEST(${T.instances}.heartbeat_at_utc_ms, EXCLUDED.heartbeat_at_utc_ms)`,
        [runnerId, nowUtcMs]);
    });
  }

  async retire(runnerId: string, nowUtcMs: number): Promise<void> {
    await this.run(async (client) => {
      await client.query(`UPDATE ${T.instances} SET stopped_at_utc_ms = GREATEST($2, heartbeat_at_utc_ms) WHERE runner_id = $1 AND stopped_at_utc_ms IS NULL`,
        [runnerId, nowUtcMs]);
    });
  }

  candidates(nowUtcMs: number, limit: number): Promise<RunnerCandidate[]> {
    return this.run(async (client) => (await client.query(
      `SELECT c.experiment_id, c.workspace_id, c.continuation_id, c.actor_user_id, c.authority_binding
         FROM ${T.continuations} c
         LEFT JOIN ${T.leases} l ON l.experiment_id = c.experiment_id
        WHERE c.action = 'START'
          AND c.seq = (SELECT max(c2.seq) FROM ${T.continuations} c2 WHERE c2.experiment_id = c.experiment_id)
          AND (l.experiment_id IS NULL OR (l.lease_expires_at_utc_ms <= $1
               AND NOT (l.continuation_id = c.continuation_id AND l.last_outcome IN ('DONE', 'STOPPED'))
               AND NOT (l.continuation_id = c.continuation_id AND l.last_step_at_utc_ms IS NOT NULL
                        AND ((l.last_outcome = 'HELD' AND l.last_step_at_utc_ms > $1 - $3)
                          OR (l.last_outcome = 'REFUSED' AND l.last_step_at_utc_ms > $1 - $4)
                          OR (l.last_outcome = 'ACTOR_INELIGIBLE' AND l.last_step_at_utc_ms > $1 - $5)))))
        ORDER BY COALESCE(l.last_step_at_utc_ms, 0), c.at_utc_ms, c.experiment_id
        LIMIT $2`, [nowUtcMs, limit, RUNNER_RETRY_AFTER_MS.HELD ?? 0, RUNNER_RETRY_AFTER_MS.REFUSED ?? 0, RUNNER_RETRY_AFTER_MS.ACTOR_INELIGIBLE ?? 0])).rows.map((row: Record<string, unknown>) => ({
      experiment_id: String(row.experiment_id), workspace_id: String(row.workspace_id), continuation_id: String(row.continuation_id),
      actor_user_id: String(row.actor_user_id), authority_binding: parseAuthorityBinding(row.authority_binding), // A3-E
    })), "read");
  }

  claim(input: { candidate: RunnerCandidate; runnerId: string; nowUtcMs: number; leaseMs: number }): Promise<number | null> {
    return this.run(async (client) => {
      const result = await client.query<{ fencing_token: string | number }>(
        `INSERT INTO ${T.leases} (experiment_id, workspace_id, continuation_id, runner_id, fencing_token, lease_expires_at_utc_ms, updated_at_utc_ms)
         VALUES ($1, $2, $3, $4, 1, $5, $6)
         ON CONFLICT (experiment_id) DO UPDATE SET continuation_id = EXCLUDED.continuation_id, runner_id = EXCLUDED.runner_id,
           fencing_token = ${T.leases}.fencing_token + 1, lease_expires_at_utc_ms = EXCLUDED.lease_expires_at_utc_ms, updated_at_utc_ms = EXCLUDED.updated_at_utc_ms
         WHERE ${T.leases}.lease_expires_at_utc_ms <= $6
         RETURNING fencing_token`,
        [input.candidate.experiment_id, input.candidate.workspace_id, input.candidate.continuation_id, input.runnerId, input.nowUtcMs + input.leaseMs,
          input.nowUtcMs]);
      return result.rows[0] ? Number(result.rows[0].fencing_token) : null;
    });
  }

  settle(input: RunnerSettle): Promise<boolean> {
    return this.run(async (client) => {
      const result = await client.query(
        `UPDATE ${T.leases} SET lease_expires_at_utc_ms = $4, last_outcome = $5, last_reason_code = $6, last_node_id = $7, last_step_at_utc_ms = $4,
                updated_at_utc_ms = $4
          WHERE experiment_id = $1 AND runner_id = $2 AND fencing_token = $3`,
        [input.experimentId, input.runnerId, input.token, input.nowUtcMs, input.outcome, input.reasonCode, input.nodeId]);
      return result.rowCount === 1;
    });
  }

  leaseOf(experimentId: string): Promise<RunnerLeaseRow | null> {
    return this.run(async (client) => {
      const row = (await client.query(`SELECT * FROM ${T.leases} WHERE experiment_id = $1`, [experimentId])).rows[0] as Record<string, unknown> | undefined;
      return row ? leaseFromDb(row) : null;
    }, "read");
  }

  newestHeartbeat(): Promise<number | null> {
    return this.run(async (client) => {
      const row = (await client.query(`SELECT max(heartbeat_at_utc_ms) AS newest FROM ${T.instances} WHERE stopped_at_utc_ms IS NULL`)).rows[0] as
        { newest: string | number | null } | undefined;
      return row?.newest === null || row?.newest === undefined ? null : Number(row.newest);
    }, "read");
  }

  private async run<T>(work: (client: PoolClient) => Promise<T>, mode: "read" | "write" = "write"): Promise<T> {
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_EXPERIMENTS_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_EXPERIMENTS_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_EXPERIMENTS_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_EXPERIMENTS_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const result = await work(client);
      await client.query("COMMIT");
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const typed = AiNativeError.unavailable("AI Native runner storage is temporarily unavailable; retry shortly.");
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
    }
  }
}
