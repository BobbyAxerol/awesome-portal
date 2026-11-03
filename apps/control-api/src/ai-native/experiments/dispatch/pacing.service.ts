/**
 * S6-B2 · `AI_NATIVE_DISPATCH_PACING` (DX-172, lead answer Q-02): AI-side
 * pacing of new dispatches, never the governor.
 *
 * Active AI runs of the actor in the workspace = the actor's AI commands (any
 * experiment, probe or batch) whose latest state is DISPATCHING or
 * OUTCOME_UNKNOWN, READY under a live lease (a dispatch between its commit and
 * its D3, S6-B2-F1 / BR-79), plus ADMITTED commands whose live native run
 * status is not terminal. The status is read with `progress(user, scope, run)` inside the
 * same user request, every read raced against one deadline
 * (`AI_NATIVE_PACING_READ_TIMEOUT_MS`) and the request signal; a refusal, a
 * failure, a timeout, an abort or a command of the other runtime is
 * unreadable and counts as active (`PACING_STATUS_NOT_READABLE`). A new node
 * may be dispatched while active < `AI_NATIVE_BATCH_MAX_ACTIVE` (default 1,
 * `[SUY RA]`). The verdict lists the observed native status verbatim, the
 * observation time and every candidate it looked at, so the caller's
 * transaction can re-read the candidate set and defer when it changed.
 *
 * Terminal native statuses: COMPLETED and FAILED (`RS/progress.contract.ts:804`)
 * and CANCELLED, which the progress read's `current.effective_status` also
 * carries (`RS/progress.service.ts:153`; DX-S6-B2-2).
 *
 * S11-B3 (BR-80 AI side, F14-05): with the run status projector bound, an
 * ADMITTED command whose stored projection is terminal (observed on an
 * earlier command read; terminal statuses never revert) counts inactive
 * without a live read, so the verdict's cost follows the actor's live runs,
 * not their whole history. Any other command is read live as before.
 *
 * W2A U-R4 (A3 §6.2, §11.2; BR-12, BR-74): when the actor's own count
 * allows a dispatch, the verdict also consults the workspace's compute
 * occupancy (`admission.occupancy`, scope-only, the counts the Research HEAVY
 * claim decides on: HEAVY QuantBT jobs of anyone, manual or AI, AI Native
 * analyses, and the places of creates that capacity refused). A new HEAVY
 * job that could not be claimed now, or one that would rank after a waiting
 * create, is DEFER `COMPUTE_CAPACITY_HELD`: the AI side yields instead of
 * queueing behind (or ahead of) a person's create. An occupancy read that is
 * refused, fails or overruns is DEFER `PACING_STATUS_NOT_READABLE`; a binding
 * without it (FIXTURE) is not consulted. Counts only: no other person's run
 * or id is read.
 *
 * What it never does: read a manual run or anything outside the actor's own
 * AI commands (beyond those occupancy counts), hold a slot, write a row
 * (callers append the `pcr_` receipt inside their transaction), keep the
 * PortalUser (an argument of one call; no read starts after the signal
 * aborts), or decide a claim (the Research claim stays the canonical one).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import type { PortalUser } from "../../../domain";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeClock } from "../../clock";
import { nativeRunStatus } from "../compile.service";
import type { AiNativePacingActiveRun } from "../experiments.contract";
import { effectiveCommandState, latestStateOf } from "../experiments.logic";
import type { AiNativeDispatchPacing, AiNativePacingVerdict } from "../experiments.ports";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore } from "../experiments.store";
import { raceDeadline, scopeOf, settledCall, type DispatchActor } from "./dispatcher.service";
import { AI_NATIVE_RUN_ADMISSION, RUN_LIBRARY_IDS_MAX, type AiNativeRunAdmission } from "./run-admission.port";
import { AiNativeRunStatusProjector } from "./run-status.projection"; // S11-B3 (BR-80)
import { AiNativeIntentResolver } from "./intent-resolve"; // A3 U-R1 (F36)

export type PacingConfig = Partial<Pick<ControlApiConfig, "AI_NATIVE_BATCH_MAX_ACTIVE" | "AI_NATIVE_PACING_READ_TIMEOUT_MS">>;

/** Native run statuses after which a run no longer occupies the actor's pacing slot. */
export const PACING_TERMINAL_NATIVE: ReadonlySet<string> = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export const PACING_RUN_ACTIVE = "PACING_RUN_ACTIVE" as const;
export const PACING_STATUS_NOT_READABLE = "PACING_STATUS_NOT_READABLE" as const;
/** W2A U-R4: the workspace's compute total (or a waiting create ranked first) leaves no unit for a new HEAVY job now. */
export const COMPUTE_CAPACITY_HELD = "COMPUTE_CAPACITY_HELD" as const;

/** The pacing limit in force (setting, default 1). */
export function pacingLimitOf(config: PacingConfig): number {
  return config.AI_NATIVE_BATCH_MAX_ACTIVE ?? 1;
}

/**
 * The verdict inside the request, bounded by the read timeout; a binding that
 * throws or overruns is DEFER `PACING_STATUS_NOT_READABLE` (unreadable counts
 * as active). The signal aborts in `finally`, so the binding never uses `user`
 * after this call. Route 12 and route 9 use it; approve keeps B1's own copy.
 */
export async function boundedPacingVerdict(pacing: AiNativeDispatchPacing, user: PortalUser, actor: DispatchActor, config: PacingConfig, clock: AiNativeClock)
  : Promise<AiNativePacingVerdict> {
  const controller = new AbortController();
  const fallback = (): AiNativePacingVerdict => ({ decision: "DEFER", reason_code: PACING_STATUS_NOT_READABLE, active: [], limit: pacingLimitOf(config),
    observed_command_ids: [], observed_at_utc_ms: clock.now() });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<AiNativePacingVerdict>((resolve) => {
    timer = setTimeout(() => resolve(fallback()), config.AI_NATIVE_PACING_READ_TIMEOUT_MS ?? 5_000);
  });
  try {
    return await Promise.race([pacing.verdict(user, actor, controller.signal).catch(fallback), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
}

/** S12-P2B (BR-80): the statuses one Run Library `ids` poll answered (durable lifecycle rows only) and when it was read. */
interface LibraryPoll {
  statuses: Map<string, string>;
  observedAt: number | null;
}

@Injectable()
export class AiNativeDispatchPacingService implements AiNativeDispatchPacing {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: PacingConfig,
    @Inject(AI_NATIVE_RUN_ADMISSION) private readonly admission: AiNativeRunAdmission,
    /* S11-B3 (BR-80): absent → every ADMITTED command is read live (S6 behaviour). */
    @Optional() @Inject(AiNativeRunStatusProjector) private readonly projector: Pick<AiNativeRunStatusProjector, "latestOf"> | null = null,
    /* A3 U-R1 (F36, DX-393): absent → an OUTCOME_UNKNOWN keeps the slot until the user reconciles (S12 behaviour). */
    @Optional() @Inject(AiNativeIntentResolver) private readonly resolver: Pick<AiNativeIntentResolver, "resolveMany"> | null = null,
  ) {}

  /**
   * A3 U-R1 (F36, DX-393): before counting, the actor's unknown outcomes past their preflight window are asked at the
   * producer by intent (`intent-resolve.ts`); only a decisive answer moves one (ADMITTED: its run's status then counts;
   * NOT_ADMITTED: the slot is released on proof). Raced against the verdict deadline; an overrun leaves the rest held.
   */
  private async resolveUnknown(actor: DispatchActor, deadline: number, signal: AbortSignal): Promise<void> {
    if (!this.resolver || signal.aborted) return;
    const resolver = this.resolver;
    const unknown = await this.store.withActor(actor, "read", async (tx) => {
      const rows = await tx.activeAiCommandsOfActor(actor.workspaceId, actor.actorUserId);
      const states = rows.length > 0 ? await tx.commandStates(rows.map((row) => row.command_id)) : [];
      return rows.filter((row) => ["OUTCOME_UNKNOWN", "DISPATCHING"].includes(latestStateOf(row.command_id, states)?.state ?? "")).map((row) => row.command_id);
    });
    if (unknown.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      resolver.resolveMany(actor, unknown),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, deadline - this.clock.now())); }),
    ]).finally(() => timer && clearTimeout(timer));
  }

  async verdict(user: PortalUser, actor: DispatchActor, signal: AbortSignal): Promise<AiNativePacingVerdict> {
    const limit = pacingLimitOf(this.config);
    const deadline = this.clock.now() + (this.config.AI_NATIVE_PACING_READ_TIMEOUT_MS ?? 5_000);
    await this.resolveUnknown(actor, deadline, signal).catch(() => undefined); // A3 U-R1 (F36)
    const now = this.clock.now();
    const facts = await this.store.withActor(actor, "read", async (tx) => {
      // S6-B2-F1 (BR-79): leased READY commands of any experiment of the actor count too.
      const listed = [...await tx.activeAiCommandsOfActor(actor.workspaceId, actor.actorUserId),
        ...await tx.leasedReadyAiCommandsOfActor(actor.workspaceId, actor.actorUserId, now)];
      const commands = listed.filter((row, index) => listed.findIndex((other) => other.command_id === row.command_id) === index);
      return { commands, states: commands.length > 0 ? await tx.commandStates(commands.map((row) => row.command_id)) : [] };
    });
    const scope = scopeOf(actor);
    // S11-B3 (BR-80): stored terminal projections of the actor's commands (one bounded read; an unreadable store reads everything live).
    const stored = this.projector ? await this.projector.latestOf(actor.workspaceId, facts.commands.map((row) => row.command_id)) : new Map<string, never>();
    // S12-P2B (BR-80 consumer): one scope-only Run Library `ids` poll for the ADMITTED commands still to read (no PortalUser);
    // a run it does not answer for (or a legacy recorded status) falls back to the per-run progress read below.
    const library = await this.libraryStatuses(facts, stored, deadline, signal, scope);
    const observations = await Promise.all(facts.commands.map(async (command): Promise<{ run: AiNativePacingActiveRun; active: boolean; unreadable: boolean } | null> => {
      const latest = latestStateOf(command.command_id, facts.states);
      if (!latest) return null;
      const state = effectiveCommandState(command, latest, now);
      const runId = facts.states.find((row) => row.command_id === command.command_id && row.run_id !== null)?.run_id ?? null;
      if (state !== "ADMITTED") {
        // DISPATCHING / OUTCOME_UNKNOWN: an intent may be out; READY under a live lease: a dispatch is on its way (S6-B2-F1). Active without a read.
        const leasedReady = state === "READY" && command.lease_owner !== null && (command.lease_expires_at_utc_ms ?? 0) > now;
        return state === "DISPATCHING" || state === "OUTCOME_UNKNOWN" || leasedReady
          ? { run: { command_id: command.command_id, run_id: runId, state, native_status: null, observed_at_utc_ms: null }, active: true, unreadable: false }
          : null;
      }
      const base = { command_id: command.command_id, run_id: runId, state };
      const projected = stored.get(command.command_id);
      if (projected && projected.terminal && projected.run_id === runId) {
        return { run: { ...base, native_status: projected.native_status, observed_at_utc_ms: projected.observed_at_utc_ms }, active: false, unreadable: false };
      }
      if (runId === null || command.runtime !== this.admission.runtime || signal.aborted) {
        return { run: { ...base, native_status: null, observed_at_utc_ms: null }, active: true, unreadable: true };
      }
      const polled = library.statuses.get(runId);
      if (polled) {
        // RECOVERY_REQUIRED / RUNNING / QUEUED / DRAFT occupy the slot; only COMPLETED / FAILED / CANCELLED release it.
        return { run: { ...base, native_status: polled, observed_at_utc_ms: library.observedAt }, active: !PACING_TERMINAL_NATIVE.has(polled), unreadable: false };
      }
      const read = await raceDeadline(settledCall(() => this.admission.progress(user, scope, runId)), deadline - this.clock.now(), signal);
      const observedAt = this.clock.now();
      if (!read.done || read.result.kind !== "OK") return { run: { ...base, native_status: null, observed_at_utc_ms: null }, active: true, unreadable: true };
      const status = nativeRunStatus(read.result.body).status;
      if (status === null) return { run: { ...base, native_status: null, observed_at_utc_ms: observedAt }, active: true, unreadable: true };
      return { run: { ...base, native_status: status, observed_at_utc_ms: observedAt }, active: !PACING_TERMINAL_NATIVE.has(status), unreadable: false };
    }));
    const seen = observations.filter((row): row is NonNullable<typeof row> => row !== null);
    const active = seen.filter((row) => row.active);
    const readableActive = active.filter((row) => !row.unreadable).length;
    let decision = active.length < limit ? "DISPATCH" as const : "DEFER" as const;
    let reason: string | null = decision === "DISPATCH" ? null : readableActive >= limit ? PACING_RUN_ACTIVE : PACING_STATUS_NOT_READABLE;
    // W2A U-R4: the actor may dispatch; the workspace's one occupancy authority decides whether a unit is there for it.
    if (decision === "DISPATCH") {
      const capacity = await this.capacityRefusal(scope, deadline, signal);
      if (capacity !== null) [decision, reason] = ["DEFER", capacity];
    }
    return {
      decision,
      reason_code: reason,
      active: active.map((row) => row.run).slice(0, 8),
      limit,
      observed_command_ids: facts.commands.map((row) => row.command_id),
      observed_at_utc_ms: this.clock.now(),
    };
  }

  /**
   * W2A U-R4: null when the workspace has a unit for a new HEAVY job of this actor now (or no occupancy binding);
   * `COMPUTE_CAPACITY_HELD` when it has none; `PACING_STATUS_NOT_READABLE` when the read was refused, failed or overran.
   */
  private async capacityRefusal(scope: ReturnType<typeof scopeOf>, deadline: number, signal: AbortSignal): Promise<string | null> {
    if (!this.admission.occupancy) return null;
    const read = await raceDeadline(settledCall(() => this.admission.occupancy!(scope)), deadline - this.clock.now(), signal);
    if (!read.done || read.result.kind === "REFUSED" || read.result.kind === "FAILED") return PACING_STATUS_NOT_READABLE;
    if (read.result.kind === "ABSENT") return null;
    return read.result.body.heavy_eligible ? null : COMPUTE_CAPACITY_HELD;
  }

  /**
   * S12-P2B (BR-80 consumer): the run ids of ADMITTED commands of this runtime without a stored terminal projection, read
   * in one scope-only Run Library `ids` poll (≤ 50), raced against the verdict deadline and the signal. Any refusal,
   * failure, timeout or absent binding answers an empty map (every command is then read live, the S6 path).
   */
  private async libraryStatuses(facts: { commands: Array<{ command_id: string; runtime: string }>; states: Array<{ command_id: string; run_id: string | null }> },
    stored: Map<string, { terminal: boolean; run_id: string }>, deadline: number, signal: AbortSignal, scope: ReturnType<typeof scopeOf>): Promise<LibraryPoll> {
    const empty: LibraryPoll = { statuses: new Map(), observedAt: null };
    if (!this.admission.runStatuses || signal.aborted) return empty;
    const runIds = [...new Set(facts.commands.flatMap((command) => {
      if (command.runtime !== this.admission.runtime) return [];
      const runId = facts.states.find((row) => row.command_id === command.command_id && row.run_id !== null)?.run_id ?? null;
      const projected = stored.get(command.command_id);
      return runId !== null && !(projected?.terminal && projected.run_id === runId) ? [runId] : [];
    }))].slice(0, RUN_LIBRARY_IDS_MAX);
    if (runIds.length === 0) return empty;
    const read = await raceDeadline(settledCall(() => this.admission.runStatuses!(scope, runIds)), deadline - this.clock.now(), signal);
    if (!read.done || read.result.kind !== "OK") return empty;
    const statuses = new Map<string, string>();
    for (const fact of read.result.body) {
      if (fact.status_basis === "DURABLE_LIFECYCLE" && runIds.includes(fact.run_id)) statuses.set(fact.run_id, fact.status);
    }
    return { statuses, observedAt: this.clock.now() };
  }
}
