/**
 * S12-P2A (QF-04-14, QE-T036, A2 §9.6; migration 171) · persistence port of
 * the durable batch continuation runner.
 *
 * - `batch_runner_instances`: one row per runner process start (`bri_…`) with
 *   its heartbeat; runner presence is read from the newest live heartbeat.
 * - `batch_runner_leases`: one row per experiment the runner has stepped; a
 *   claim takes the row only when its lease expired (or it never existed) and
 *   bumps the fencing token; a settle frees it under the same token and keeps
 *   the step outcome. Route 12's claim transaction re-reads the row FOR
 *   UPDATE under the experiment lock (`AiNativeExperimentsTx.runnerLeaseHolds`),
 *   so a runner whose lease was taken never mints or leases a command.
 *
 * The PostgreSQL implementation is `runner.repository.ts`; the in-memory one
 * for tests is `runner.memory-store.ts` (it shares the experiments memory
 * store's state and unit queue so the fence is observable).
 *
 * What this port never does: store a Portal user, decide the continuation
 * (that is `continuation.logic.ts`), or dispatch anything.
 */

import type { AiNativeAuthorityBinding } from "../../authority/session-authority"; // A3-E

/** DI token of the runner persistence port. */
export const AI_NATIVE_BATCH_RUNNER_STORE = Symbol("AI_NATIVE_BATCH_RUNNER_STORE");

/** What one runner attempt on an experiment ended with (migration 171 `last_outcome`). */
export const AI_NATIVE_RUNNER_STEP_OUTCOMES = ["STEPPED", "REPLAYED", "DEFERRED", "HELD", "STOPPED", "DONE", "REFUSED", "ACTOR_INELIGIBLE", "LEASE_LOST"] as const;
export type RunnerStepOutcome = (typeof AI_NATIVE_RUNNER_STEP_OUTCOMES)[number];

export interface RunnerInstanceRow {
  runner_id: string;
  started_at_utc_ms: number;
  heartbeat_at_utc_ms: number;
  stopped_at_utc_ms: number | null;
}

export interface RunnerLeaseRow {
  experiment_id: string;
  workspace_id: string;
  /** The continuation START this lease steps. */
  continuation_id: string;
  runner_id: string;
  fencing_token: number;
  lease_expires_at_utc_ms: number;
  last_outcome: RunnerStepOutcome | null;
  last_reason_code: string | null;
  last_node_id: string | null;
  last_step_at_utc_ms: number | null;
  updated_at_utc_ms: number;
}

/** An experiment whose newest continuation row is a START (the runner derives the rest under the actor's unit). */
export interface RunnerCandidate {
  experiment_id: string;
  workspace_id: string;
  continuation_id: string;
  /** The START's person: the only actor the runner may act for. */
  actor_user_id: string;
  /** A3-E (migration 195): the START's durable grant; null = a START written without a Portal session (DX-323 account re-check only). */
  authority_binding?: AiNativeAuthorityBinding | null;
}

export interface RunnerSettle {
  experimentId: string;
  runnerId: string;
  token: number;
  outcome: RunnerStepOutcome;
  reasonCode: string | null;
  nodeId: string | null;
  nowUtcMs: number;
}

/** Outcomes after which the same START is never stepped again (the derived stop rules are sticky; a new START is a new consent). */
export const RUNNER_FINAL_OUTCOMES: ReadonlySet<RunnerStepOutcome> = new Set(["DONE", "STOPPED"]);

export interface AiNativeBatchRunnerStore {
  /** Insert the runner row on its first beat, then move its heartbeat forward (never backwards). */
  heartbeat(runnerId: string, nowUtcMs: number): Promise<void>;
  /** Mark the runner stopped (process shutdown); its leases expire on their own. */
  retire(runnerId: string, nowUtcMs: number): Promise<void>;
  /**
   * Experiments whose newest continuation row is a START, whose lease is free at `nowUtcMs` (absent or expired), and whose last step
   * on that same START was not final (DONE / STOPPED); least recently stepped first, at most `limit`.
   */
  candidates(nowUtcMs: number, limit: number): Promise<RunnerCandidate[]>;
  /** Take the experiment's lease when it is free at `nowUtcMs`; returns the new fencing token, or null when another runner holds it. */
  claim(input: { candidate: RunnerCandidate; runnerId: string; nowUtcMs: number; leaseMs: number }): Promise<number | null>;
  /** Free the lease held under `token` and record the step; false when the lease moved on (another token). */
  settle(input: RunnerSettle): Promise<boolean>;
  leaseOf(experimentId: string): Promise<RunnerLeaseRow | null>;
  /** The newest heartbeat of a runner that has not retired, or null. */
  newestHeartbeat(): Promise<number | null>;
}
