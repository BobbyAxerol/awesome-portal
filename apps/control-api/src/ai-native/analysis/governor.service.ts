/**
 * S3-B1 · analysis_v1 resource governor and session allowance (DX-96,
 * DX-97; V11 §19.1–§19.4).
 *
 * Physical capacity: at most `AI_NATIVE_ANALYSIS_MAX_ACTIVE` (default 1)
 * ACTIVE reservations per cell, each sized by the attempt budget (≤ 512 MiB,
 * ≤ 30 s CPU, ≤ 60 s wall). A reservation is acquired at dispatch under a
 * serialized governor decision and released exactly once — on the terminal
 * result, on a failed dispatch, or when its lease (wall + grace) expires.
 * Over capacity the attempt stays QUEUED with an honest queue position
 * (dispatched first, then oldest).
 *
 * Accounting: the session allowance (default 5 analyses / 300 000 ms CPU)
 * counts every attempt of analyses created inside the allowance; a finished
 * attempt is charged its measured CPU, an unfinished one its estimate (a
 * provisional charge until reconciled, V11 §19.4). An analysis created by an
 * approved interaction is outside the allowance (it is the one analysis the
 * approval granted).
 *
 * S11-B3 (F7-09, DX-S11-B3-3): the compute axis keeps counting previews in
 * `active` / `queued` — they hold the same physical slot (S4 Q-04), so a
 * preview queued ahead of an analysis really delays it — and, while the
 * preview flag is on, says how many of the queued are previews
 * (`queued_previews`) so screen 02 can name them instead of splitting a
 * count the governor does not split.
 *
 * What this service never does: admit past the cap because "only one user is
 * waiting", release a reservation twice, treat an expired lease as proof that
 * a process ended (the sweep fails the attempt typed; process reconciliation
 * is the deployment's job, BR), or preempt anything.
 */

import { Inject, Injectable } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeClock } from "../clock";
import { newAiNativeId } from "../ids";
import { isPreviewAnalysis } from "./analysis.ports";
import type { AiNativeAnalysisEstimate, AiNativeComputeAxis } from "../session.contract";
import {
  AI_NATIVE_ANALYSIS_STORE,
  TERMINAL_ANALYSIS_STATUSES,
  type AiNativeAnalysisStore,
  type AiNativeAnalysisTx,
  type AnalysisRow,
  type AttemptStateRow,
  type ReservationRow,
} from "./analysis.store";

/** Grace after the wall limit before a lease counts as expired (the worker may need ~10 s to write partial output). */
export const AI_NATIVE_ANALYSIS_LEASE_GRACE_MS = 30_000;

export type GovernorConfig = Pick<ControlApiConfig, "AI_NATIVE_ANALYSIS_MAX_ACTIVE" | "AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES" | "AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS">
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_PREVIEW">>; // S11-B3 (F7-09)

export interface AllowanceUsage {
  analysesUsed: number;
  analysesLimit: number;
  cpuMsUsed: number;
  cpuMsLimit: number;
}

export type AcquireOutcome =
  | { acquired: true; reservation: ReservationRow }
  | { acquired: false; queuePosition: number };

/** Latest state per attempt id, from rows ordered by seq. */
export function latestStates(rows: readonly AttemptStateRow[]): Map<string, AttemptStateRow> {
  const latest = new Map<string, AttemptStateRow>();
  for (const row of rows) {
    const current = latest.get(row.attempt_id);
    if (!current || row.seq > current.seq) latest.set(row.attempt_id, row);
  }
  return latest;
}

@Injectable()
export class AiNativeAnalysisGovernor {
  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: GovernorConfig,
  ) {}

  get maxActive(): number {
    return this.config.AI_NATIVE_ANALYSIS_MAX_ACTIVE;
  }

  /** Serialized: admit when ACTIVE reservations < cap, else report the queue position. */
  async tryAcquire(tx: AiNativeAnalysisTx, analysis: AnalysisRow, attemptId: string, now: number): Promise<AcquireOutcome> {
    await tx.lockGovernor();
    const existing = await tx.reservationOf(attemptId);
    if (existing?.state === "ACTIVE") return { acquired: true, reservation: existing };
    const active = await tx.activeReservations();
    if (active.length >= this.maxActive) {
      return { acquired: false, queuePosition: await this.queuePosition(tx, attemptId) };
    }
    const budget = analysis.spec.budget;
    const reservation: ReservationRow = {
      reservation_id: newAiNativeId("rsv"),
      profile: "analysis_v1",
      workspace_id: analysis.workspace_id,
      analysis_id: analysis.analysis_id,
      attempt_id: attemptId,
      memory_bytes: budget.memory_bytes,
      cpu_ms: budget.cpu_ms,
      wall_ms: budget.wall_ms,
      state: "ACTIVE",
      acquired_at_utc_ms: now,
      lease_expires_utc_ms: now + budget.wall_ms + AI_NATIVE_ANALYSIS_LEASE_GRACE_MS,
      released_at_utc_ms: null,
      release_reason: null,
    };
    await tx.insertReservation(reservation);
    return { acquired: true, reservation };
  }

  /** Idempotent: true only for the call that moved ACTIVE → RELEASED. */
  release(tx: AiNativeAnalysisTx, attemptId: string, reason: NonNullable<ReservationRow["release_reason"]>, now: number): Promise<boolean> {
    return tx.releaseReservation(attemptId, reason, now);
  }

  /** 1-based position among QUEUED attempts of the cell (dispatched first, then oldest); 1 when not found (it is next). */
  async queuePosition(tx: AiNativeAnalysisTx, attemptId: string): Promise<number> {
    const queued = await tx.queuedAttempts(10_000);
    const index = queued.findIndex((item) => item.attempt_id === attemptId);
    return index < 0 ? 1 : index + 1;
  }

  /** Session allowance usage (DX-97); provisional estimate for attempts not finished yet. */
  async allowanceUsage(tx: AiNativeAnalysisTx, sessionId: string): Promise<AllowanceUsage> {
    // S4-B2 (DX-119): previews have their own allowance (AI_NATIVE_PREVIEW_ALLOWANCE); their internal rows never count here.
    const analyses = (await tx.allowanceAnalyses(sessionId, 1_000)).filter((row) => !isPreviewAnalysis(row));
    const states = latestStates(await tx.attemptStates(analyses.map((item) => item.analysis_id)));
    let attempts = 0;
    let cpu = 0;
    for (const state of states.values()) {
      const analysis = analyses.find((item) => item.analysis_id === state.analysis_id);
      if (!analysis) continue;
      attempts += 1;
      if (TERMINAL_ANALYSIS_STATUSES.has(state.status)) {
        const usage = (state.detail?.usage ?? null) as { cpu_ms?: number } | null;
        cpu += typeof usage?.cpu_ms === "number" ? usage.cpu_ms : analysis.estimate.cpu_ms;
      } else {
        cpu += analysis.estimate.cpu_ms;
      }
    }
    return {
      analysesUsed: attempts,
      analysesLimit: this.config.AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES,
      cpuMsUsed: cpu,
      cpuMsLimit: this.config.AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS,
    };
  }

  /** True when one more attempt with this estimate stays inside the allowance. */
  withinAllowance(usage: AllowanceUsage, estimate: AiNativeAnalysisEstimate): boolean {
    return usage.analysesUsed + 1 <= usage.analysesLimit && usage.cpuMsUsed + estimate.cpu_ms <= usage.cpuMsLimit;
  }

  /** The snapshot compute axis of one session (DX-96). */
  async computeAxis(tx: AiNativeAnalysisTx, sessionId: string): Promise<AiNativeComputeAxis> {
    const active = await tx.activeReservations();
    const queued = await tx.queuedAttempts(10_000);
    const usage = await this.allowanceUsage(tx, sessionId);
    const waiting = queued.filter((item) => !item.reserved);
    return {
      profile: "analysis_v1",
      active: Math.min(active.length, 10_000),
      queued: Math.min(waiting.length, 10_000),
      // S11-B3 (F7-09): how many of `queued` are previews; only while previews can run (absent with the preview flag off: S10 bytes).
      ...(this.config.FEATURE_AI_NATIVE_PREVIEW === "true" ? { queued_previews: Math.min(waiting.filter((item) => item.preview === true).length, 10_000) } : {}),
      budget: {
        analyses_remaining: Math.max(0, usage.analysesLimit - usage.analysesUsed),
        cpu_ms_remaining: Math.max(0, usage.cpuMsLimit - usage.cpuMsUsed),
      },
    };
  }

  /**
   * Lease sweep: an ACTIVE reservation past its lease is released
   * (LEASE_EXPIRED) and its attempt, if still not terminal, gets a FAILED
   * row `WORKER_LEASE_EXPIRED`; a late result then carries a stale state and
   * is refused. Returns the attempts it failed.
   */
  async sweep(): Promise<string[]> {
    const now = this.clock.now();
    return this.store.withSystem(async (tx) => {
      await tx.lockGovernor();
      const failed: string[] = [];
      for (const reservation of await tx.activeReservations()) {
        if (reservation.lease_expires_utc_ms > now) continue;
        await tx.releaseReservation(reservation.attempt_id, "LEASE_EXPIRED", now);
        const states = await tx.attemptStatesOf(reservation.attempt_id);
        const current = states.at(-1);
        if (current && !TERMINAL_ANALYSIS_STATUSES.has(current.status)) {
          await tx.insertAttemptState({
            ...current, seq: current.seq + 1, status: "FAILED", reason_code: "WORKER_LEASE_EXPIRED",
            detail: { failure: { code: "WORKER_LEASE_EXPIRED", detail: "No terminal result arrived before the reservation lease expired." } },
            at_utc_ms: now,
          });
          failed.push(reservation.attempt_id);
        }
      }
      return failed;
    });
  }
}
