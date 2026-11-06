/**
 * A4-D (QA-07, §7.4; QE-J10 "stale worker fenced") · the claim fence of the
 * separate analysis worker replicas over migration 205
 * (`ai_native.analysis_worker_fences`), used by the file staging transport
 * when `AI_NATIVE_WORKER_TAKEOVER=true`.
 *
 * Identity: each `ai-native-worker` process names itself (`transport.py`:
 * `WORKER_INSTANCE_ID`, else `wk-<hostname>-<boot>`), so two replicas, and
 * one replica before and after a restart, never share an id.
 * Token: the claim epoch of the attempt (1, then one more per takeover, at
 * most `WORKER_FENCE_MAX_EPOCH`), carried by the envelope and by every marker
 * the worker writes for it (`claim_epoch`).
 * Refusal point: `settle()` — a result is handed to the ingest only after the
 * ledger accepted SETTLED for (attempt, epoch, instance); the database guard
 * refuses it when the epoch was taken over or is held by another instance,
 * and the refusal is recorded as REFUSED `WORKER_LEASE_FENCED`.
 *
 * What it never does: change the attempt's own fencing token, state rows,
 * reservation or lease (a takeover keeps the attempt; its reservation lease
 * still ends it `WORKER_LEASE_EXPIRED` when no result arrives in time), take
 * over without another fresh instance, or take a stale instance's word.
 */

import type { AiNativeAnalysisStore, AttemptStateRow } from "./analysis.store";
import { TERMINAL_ANALYSIS_STATUSES } from "./analysis.store";

export const WORKER_FENCE_EVENTS = ["HELD", "TAKEN_OVER", "SETTLED", "REFUSED"] as const;
export type WorkerFenceEvent = (typeof WORKER_FENCE_EVENTS)[number];
/** Claim epochs 1 … 3: at most two takeovers of one attempt, then its reservation lease decides (migration bound: 9). */
export const WORKER_FENCE_MAX_EPOCH = 3;
export const WORKER_LEASE_FENCED = "WORKER_LEASE_FENCED";
export const WORKER_INSTANCE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export interface WorkerFenceRow {
  attempt_id: string;
  claim_epoch: number;
  event: WorkerFenceEvent;
  worker_id: string;
  reason_code: string | null;
  at_utc_ms: number;
}

/**
 * The migration 205 guard as a pure rule (the in-memory store applies it; the database applies the trigger):
 * the reason a row is refused, or null when it may be written.
 */
export function workerFenceRefusal(rows: readonly WorkerFenceRow[], row: WorkerFenceRow, states: readonly AttemptStateRow[]): string | null {
  if (!states.some((state) => state.attempt_id === row.attempt_id && state.seq === 1)) return "ATTEMPT_NOT_FOUND";
  const own = rows.filter((item) => item.attempt_id === row.attempt_id);
  if (row.event === "REFUSED") {
    return own.some((item) => item.event === "REFUSED" && item.claim_epoch === row.claim_epoch && item.worker_id === row.worker_id) ? "DUPLICATE" : null;
  }
  if (own.some((item) => item.claim_epoch === row.claim_epoch && item.event === row.event)) return "DUPLICATE";
  const holder = own.find((item) => item.claim_epoch === row.claim_epoch && item.event === "HELD")?.worker_id ?? null;
  if (row.event === "HELD") {
    if (own.some((item) => item.claim_epoch > row.claim_epoch)) return "EPOCH_NOT_NEXT";
    if (row.claim_epoch > 1 && !own.some((item) => item.claim_epoch === row.claim_epoch - 1 && item.event === "TAKEN_OVER")) return "EPOCH_NOT_NEXT";
    return null;
  }
  if (holder === null || holder !== row.worker_id) return "NOT_HOLDER";
  if (own.some((item) => item.claim_epoch === row.claim_epoch && (item.event === "TAKEN_OVER" || item.event === "SETTLED"))) return "EPOCH_CLOSED";
  if (row.event === "TAKEN_OVER" && states.some((state) => state.attempt_id === row.attempt_id && TERMINAL_ANALYSIS_STATUSES.has(state.status))) return "ATTEMPT_TERMINAL";
  return null;
}

export type WorkerFenceHold = "HELD" | "FENCED";
export type WorkerFenceTakeover = "TAKEN" | "ALREADY" | "REFUSED";

/** The ledger units of the file staging transport; each call is one short system unit of work. */
export class AiNativeWorkerFence {
  constructor(private readonly store: AiNativeAnalysisStore) {}

  private rows(attemptId: string): Promise<WorkerFenceRow[]> {
    return this.store.withSystem(async (tx) => (tx.workerFences ? tx.workerFences(attemptId) : []));
  }

  /** The instance's RUNNING report for the epoch: HELD when it is (or becomes) the epoch's holder, FENCED otherwise. */
  async hold(attemptId: string, epoch: number, workerId: string, now: number): Promise<WorkerFenceHold> {
    return this.store.withSystem(async (tx) => {
      if (!tx.workerFences || !tx.insertWorkerFence) return "FENCED";
      const rows = await tx.workerFences(attemptId);
      const holder = rows.find((row) => row.claim_epoch === epoch && row.event === "HELD");
      if (holder) return holder.worker_id === workerId && !rows.some((row) => row.claim_epoch === epoch && row.event === "TAKEN_OVER") ? "HELD" : "FENCED";
      return (await tx.insertWorkerFence({ attempt_id: attemptId, claim_epoch: epoch, event: "HELD", worker_id: workerId, reason_code: null, at_utc_ms: now }))
        ? "HELD" : "FENCED";
    });
  }

  /** Supersede the stale holder of `epoch` (compare-and-set: only that holder, only an open epoch of a live attempt). */
  async takeOver(attemptId: string, epoch: number, staleWorkerId: string, now: number): Promise<WorkerFenceTakeover> {
    if (epoch >= WORKER_FENCE_MAX_EPOCH) return "REFUSED";
    return this.store.withSystem(async (tx) => {
      if (!tx.workerFences || !tx.insertWorkerFence) return "REFUSED";
      if (await tx.insertWorkerFence({ attempt_id: attemptId, claim_epoch: epoch, event: "TAKEN_OVER", worker_id: staleWorkerId, reason_code: null, at_utc_ms: now })) {
        return "TAKEN";
      }
      const rows = await tx.workerFences(attemptId);
      return rows.some((row) => row.claim_epoch === epoch && row.event === "TAKEN_OVER" && row.worker_id === staleWorkerId) ? "ALREADY" : "REFUSED";
    });
  }

  /**
   * The refusal point: true when the result of (attempt, epoch, instance) may reach the ingest (SETTLED now or before by the
   * same instance; a result with no RUNNING report holds the epoch first); false when the epoch is no longer the
   * instance's — then REFUSED `WORKER_LEASE_FENCED` is recorded once and nothing else is written.
   */
  async settle(attemptId: string, epoch: number, workerId: string, now: number): Promise<boolean> {
    return this.store.withSystem(async (tx) => {
      if (!tx.workerFences || !tx.insertWorkerFence) return false;
      const rows = await tx.workerFences(attemptId);
      if (rows.some((row) => row.claim_epoch === epoch && row.event === "SETTLED" && row.worker_id === workerId)) return true;
      const base = { attempt_id: attemptId, claim_epoch: epoch, worker_id: workerId, at_utc_ms: now };
      if (!rows.some((row) => row.claim_epoch === epoch && row.event === "HELD")) await tx.insertWorkerFence({ ...base, event: "HELD", reason_code: null });
      if (await tx.insertWorkerFence({ ...base, event: "SETTLED", reason_code: null })) return true;
      await tx.insertWorkerFence({ ...base, event: "REFUSED", reason_code: WORKER_LEASE_FENCED });
      return false;
    });
  }

  /** The newest open epoch of the attempt (HELD or offered after a takeover), for an idempotent re-offer after a crash. */
  async openEpoch(attemptId: string): Promise<number> {
    const rows = await this.rows(attemptId);
    const taken = rows.filter((row) => row.event === "TAKEN_OVER").map((row) => row.claim_epoch);
    return taken.length === 0 ? 1 : Math.max(...taken) + 1;
  }

  /** The newest rows of every attempt, newest first (the ADMIN workers read). */
  recent(limit: number): Promise<WorkerFenceRow[]> {
    return this.store.withSystem(async (tx) => (tx.recentWorkerFences ? tx.recentWorkerFences(limit) : []));
  }
}
