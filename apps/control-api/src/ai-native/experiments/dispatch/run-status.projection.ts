/**
 * S11-B3 · stored projection of the upstream run status (F14-05; AI side of
 * BR-80 and BR-89; migration 160 `ai_native.run_status_observations`).
 *
 * Route 7 `GET commands/{id}` already reads the linked run's progress live
 * (S5-B2, the request's PortalUser). Its observed native status is now kept:
 * one append-only row per change of status (verbatim, with `observed_at` and
 * `source COMMAND_READ`), at most 64 per command, and each stored change is
 * announced with the existing `snapshot.invalidated` `EXPERIMENT_CHANGED`
 * (subject COMMAND, DX-293), so another tab or client re-reads the command
 * with its ETag instead of waiting for its poll. Polling stays bounded by the
 * reads clients already make: no timer, no read without a user (a projection
 * is never refreshed in the background, S5 Q-02).
 *
 * The projection is never run authority: the command read keeps the live
 * observation beside it, the readout keeps EXECUTION NOT_EVALUATED (Q-18),
 * and the one decision it feeds is AI-side pacing (BR-80): an ADMITTED
 * command whose stored status is terminal (COMPLETED / FAILED / CANCELLED,
 * which never revert, `RS/progress.contract.ts:804`) no longer costs a live
 * progress read per pacing verdict. The producer-side status event remains a
 * proposal (S11-B3 as-built).
 *
 * What it never does: write without a live read that returned a status,
 * write the same status twice in a row, keep the PortalUser, or answer for a
 * command of another workspace.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../../research/contracts";
import { CONTROL_API_POOL } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { newAiNativeId } from "../../ids";
import { RUN_STATUS_OBSERVATIONS_MAX, type AiNativeRunStatusProjection } from "../experiments.contract";
import { AiNativeExperimentEvents } from "../experiments.events";

export const AI_NATIVE_RUN_STATUS_STORE = Symbol("AI_NATIVE_RUN_STATUS_STORE");
export { RUN_STATUS_OBSERVATIONS_MAX };
/** Terminal native statuses (the pacing set, `pacing.service.ts` PACING_TERMINAL_NATIVE; a spec keeps them equal; no import, no cycle). */
export const RUN_STATUS_TERMINAL_NATIVE: ReadonlySet<string> = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export interface RunStatusObservationRow {
  observation_id: string;
  workspace_id: string;
  command_id: string;
  seq: number;
  run_id: string;
  native_status: string;
  terminal: boolean;
  source: "COMMAND_READ";
  observed_at_utc_ms: number;
}

export interface AiNativeRunStatusStore {
  /** The newest observation of each named command of the workspace (bounded by the caller's list). */
  latest(workspaceId: string, commandIds: readonly string[]): Promise<RunStatusObservationRow[]>;
  /** Append one observation; false when its seq was taken meanwhile (a concurrent read stored it) — nothing written. */
  append(row: RunStatusObservationRow): Promise<boolean>;
}

export function toProjection(row: RunStatusObservationRow): AiNativeRunStatusProjection {
  return {
    authority: "PROJECTION", run_id: row.run_id, native_status: row.native_status, terminal: row.terminal, seq: row.seq,
    source: row.source, observed_at_utc_ms: row.observed_at_utc_ms,
  };
}

const STATUS_TEXT = /^[^\u0000-\u001f\u007f]{1,40}$/;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

@Injectable()
export class AiNativeRunStatusProjector {
  constructor(
    @Inject(AI_NATIVE_RUN_STATUS_STORE) private readonly store: AiNativeRunStatusStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AiNativeExperimentEvents) private readonly events: AiNativeExperimentEvents | null = null,
  ) {}

  /**
   * Store the status a live read just returned when it differs from the
   * stored one (or none is stored), then announce the command; returns the
   * projection now stored for the command (null when none). Never throws:
   * the read it follows answers anyway.
   */
  async observe(actor: { actorUserId: string; workspaceId: string }, commandId: string, runId: string, nativeStatus: string | null,
    observedAtUtcMs: number): Promise<AiNativeRunStatusProjection | null> {
    try {
      const [latest] = await this.store.latest(actor.workspaceId, [commandId]);
      if (nativeStatus === null || !STATUS_TEXT.test(nativeStatus) || !RUN_ID.test(runId)) return latest ? toProjection(latest) : null;
      if (latest && latest.native_status === nativeStatus && latest.run_id === runId) return toProjection(latest);
      if (latest && latest.seq >= RUN_STATUS_OBSERVATIONS_MAX) return toProjection(latest);
      const row: RunStatusObservationRow = {
        observation_id: newAiNativeId("rso"), workspace_id: actor.workspaceId, command_id: commandId, seq: (latest?.seq ?? 0) + 1, run_id: runId,
        native_status: nativeStatus, terminal: RUN_STATUS_TERMINAL_NATIVE.has(nativeStatus), source: "COMMAND_READ",
        observed_at_utc_ms: Math.max(observedAtUtcMs, latest?.observed_at_utc_ms ?? 0),
      };
      if (!(await this.store.append(row))) {
        const [now] = await this.store.latest(actor.workspaceId, [commandId]);
        return now ? toProjection(now) : null;
      }
      await this.events?.commandChanged(actor, commandId);
      return toProjection(row);
    } catch {
      return null;
    }
  }

  /** The stored projection of each named command (pacing, BR-80); an unreadable store answers an empty map (every command read live). */
  async latestOf(workspaceId: string, commandIds: readonly string[]): Promise<Map<string, AiNativeRunStatusProjection>> {
    if (commandIds.length === 0) return new Map();
    try {
      return new Map((await this.store.latest(workspaceId, commandIds)).map((row) => [row.command_id, toProjection(row)]));
    } catch {
      return new Map();
    }
  }

  /** Clock of the projector (tests). */
  now(): number {
    return this.clock.now();
  }
}

// ------------------------------------------------------------ memory fake

/** In-memory store with the migration 160 rules (gapless seq per command, at most 64, append-only). */
export class AiNativeRunStatusMemoryStore implements AiNativeRunStatusStore {
  rows: RunStatusObservationRow[] = [];
  /** Workspace of each command (the target guard); a command not registered here is refused like a foreign one. */
  readonly commands = new Map<string, string>();

  async latest(workspaceId: string, commandIds: readonly string[]): Promise<RunStatusObservationRow[]> {
    const out: RunStatusObservationRow[] = [];
    for (const commandId of commandIds) {
      const newest = this.rows.filter((row) => row.command_id === commandId && row.workspace_id === workspaceId).sort((a, b) => b.seq - a.seq)[0];
      if (newest) out.push({ ...newest });
    }
    return out;
  }

  async append(row: RunStatusObservationRow): Promise<boolean> {
    if (this.commands.get(row.command_id) !== row.workspace_id) throw new Error("check violation");
    if (row.seq < 1 || row.seq > RUN_STATUS_OBSERVATIONS_MAX) throw new Error("check violation");
    const own = this.rows.filter((item) => item.command_id === row.command_id);
    if (own.some((item) => item.seq === row.seq) || (row.seq > 1 && !own.some((item) => item.seq === row.seq - 1))) return false;
    this.rows.push({ ...row });
    return true;
  }
}

// ------------------------------------------------------------- PostgreSQL

export const AI_NATIVE_RUN_STATUS_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 5_000,
});

/**
 * PostgreSQL store over migration 160: one short transaction per call on the
 * shared Control API pool, its own bounded admission, the least-privilege
 * `portal_research_runtime` role with statement / lock / idle budgets. A seq
 * taken by a concurrent read (23505) is `false`, never an error.
 */
@Injectable()
export class AiNativeRunStatusRepository implements AiNativeRunStatusStore {
  private readonly admission = new BoundedResearchReadAdmission({
    maximumActive: AI_NATIVE_RUN_STATUS_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_RUN_STATUS_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_RUN_STATUS_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native run status storage is saturated; retry shortly."),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  latest(workspaceId: string, commandIds: readonly string[]): Promise<RunStatusObservationRow[]> {
    if (commandIds.length === 0) return Promise.resolve([]);
    return this.run("read", async (client) => (await client.query(
      `SELECT DISTINCT ON (command_id) * FROM ai_native.run_status_observations
        WHERE workspace_id = $1 AND command_id = ANY($2::text[]) ORDER BY command_id, seq DESC`, [workspaceId, [...commandIds]],
    )).rows.map((row: Record<string, unknown>) => ({
      observation_id: String(row.observation_id), workspace_id: String(row.workspace_id), command_id: String(row.command_id), seq: Number(row.seq),
      run_id: String(row.run_id), native_status: String(row.native_status), terminal: row.terminal === true, source: "COMMAND_READ" as const,
      observed_at_utc_ms: Number(row.observed_at_utc_ms),
    })));
  }

  async append(row: RunStatusObservationRow): Promise<boolean> {
    try {
      return await this.run("write", async (client) => (await client.query(
        `INSERT INTO ai_native.run_status_observations (observation_id, workspace_id, command_id, seq, run_id, native_status, terminal, source, observed_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [row.observation_id, row.workspace_id, row.command_id, row.seq, row.run_id, row.native_status, row.terminal, row.source, row.observed_at_utc_ms],
      )).rowCount === 1);
    } catch (error) {
      if ((error as { cause?: { code?: unknown } }).cause?.code === "23505") return false;
      throw error;
    }
  }

  private async run<T>(mode: "read" | "write", work: (client: PoolClient) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_RUN_STATUS_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_RUN_STATUS_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_RUN_STATUS_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_RUN_STATUS_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const result = await work(client);
      await client.query("COMMIT");
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const typed = AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
      release();
    }
  }
}
