/**
 * S5-B1 ports of the experiments module.
 *
 * `AI_NATIVE_DISPATCHER` (lead answer Q-02): the approve request commits the
 * approval, the command (state READY) and its first lease (fencing token 1)
 * in one short transaction, then AWAITS `start(...)` within the same HTTP
 * request, bounded by `AI_NATIVE_DISPATCH_TIMEOUT_MS`. S5-B2 binds the real
 * dispatcher (JIT preflight → attempt → run create → outcome → link verify,
 * DX-147…DX-150); S5-B1 binds `NotStartedDispatcher`, which sends nothing and
 * leaves the command READY.
 *
 * Contract every binding keeps:
 * - `user` is an argument for this call only: never stored, cached, logged or
 *   used after `context.signal` aborts (it aborts at the deadline and when
 *   the HTTP request ends); no new upstream call is started after the abort.
 * - Every write goes through `AI_NATIVE_EXPERIMENTS_STORE` and CASes on
 *   `context.fencingToken` (`casLease`, `G:707-711`): a duplicate approve or a
 *   reconcile racing this call never double-dispatches.
 * - It resolves (never rejects for an upstream refusal: those are command
 *   states) with `SETTLED` once the command reached any state, or
 *   `NOT_STARTED` when it sent nothing. A late upstream answer after the
 *   deadline is recorded `late: true` under the same token (W3).
 *
 * `AI_NATIVE_EXPERIMENT_AXIS`: the session snapshot's experiment axes and
 * affordances (`experiments.axis.ts`), merged by `session.service.ts`.
 *
 * S6-B1: `AI_NATIVE_DISPATCH_PACING` (DX-172) below; the axis reader takes the
 * snapshot query selection and returns the `selected` fields (DX-184).
 */

import type { AiNativeAuthorityBinding } from "../authority/session-authority"; // W2A
import type { PortalUser } from "../../domain";
import type { AiNativePacingActiveRun, AiNativePacingDecision } from "./experiments.contract";
import type {
  AiNativeActionAffordance,
  AiNativeApprovalAxis,
  AiNativeEvidenceAxis,
  AiNativeExperimentAxis,
  AiNativeNodeAxis,
  AiNativePendingAttention,
  AiNativePlanAxis,
  AiNativeRunAxis,
  AiNativeSelected,
} from "../session.contract";

/** DI token of the synchronous dispatch port (S5-B2 binds the real one; default `NotStartedDispatcher`). */
export const AI_NATIVE_DISPATCHER = Symbol("AI_NATIVE_DISPATCHER");

export interface AiNativeDispatchStartContext {
  /** Scope of the command; the dispatcher re-checks membership through the store. */
  actor: { actorUserId: string; workspaceId: string };
  /** The fencing token of the lease the approval transaction took; every dispatcher write CASes on it. */
  fencingToken: number;
  /** Absolute deadline on the server clock: approve commit time + `AI_NATIVE_DISPATCH_TIMEOUT_MS`. */
  deadlineUtcMs: number;
  /** Aborted at the deadline or when the request ends; after it fires `user` is never used again. */
  signal: AbortSignal;
  /**
   * W2A (A3-E §2): the work's own authority binding when it is not the request's session (the batch runner's
   * DURABLE_GRANT); the permit re-checks it at D0 and D3 with `authorityRefusal`. Absent: a page-driven dispatch, whose
   * Portal session is the guarded request itself.
   */
  authorityBinding?: AiNativeAuthorityBinding;
}

export interface AiNativeDispatchStartResult {
  outcome: "SETTLED" | "NOT_STARTED";
  /** Why nothing was sent (`DISPATCHER_NOT_BOUND`, a lease lost to a newer token, …), or the settled state's reason; null otherwise. */
  reason_code: string | null;
}

export interface AiNativeDispatcher {
  start(commandId: string, user: PortalUser, requestId: string, context: AiNativeDispatchStartContext): Promise<AiNativeDispatchStartResult>;
}

/** S5-B1 default binding: nothing is sent, the command stays READY (its lease expires; `retry_dispatch` is then allowed). */
export class NotStartedDispatcher implements AiNativeDispatcher {
  async start(): Promise<AiNativeDispatchStartResult> {
    return { outcome: "NOT_STARTED", reason_code: "DISPATCHER_NOT_BOUND" };
  }
}

/** DI token of the snapshot's experiment axes reader (`AiNativeExperimentAxis`). */
export const AI_NATIVE_EXPERIMENT_AXIS = Symbol("AI_NATIVE_EXPERIMENT_AXIS");

export interface AiNativeExperimentAxes {
  approval: AiNativeApprovalAxis;
  plan: AiNativePlanAxis | null;
  node: AiNativeNodeAxis | null;
  run: AiNativeRunAxis | null;
  evidence: AiNativeEvidenceAxis;
  experiment?: AiNativeExperimentAxis;
}

export interface AiNativeExperimentAxisReader {
  read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number,
    /* S6-B1 (DX-184): the snapshot query selection (optional; unreadable falls back, never an error). */
    selection?: AiNativeExperimentSelection)
    : Promise<{ axes: AiNativeExperimentAxes; actions: AiNativeActionAffordance[]; selected?: AiNativeExperimentSelected; attention?: AiNativePendingAttention[] } | null>;
  /**
   * A3 §9.3 (Resume summary): the newest experiment's head plan of each listed
   * session in one batch, keyed by session id (null = no experiment). Null
   * when experiments are off.
   */
  summaries?(actorUserId: string, workspaceId: string, sessionIds: readonly string[]): Promise<ReadonlyMap<string, AiNativePlanSummary | null> | null>;
}

/** A3 §9.3: the plan part of a Resume summary. */
export type AiNativePlanSummary = NonNullable<Extract<import("../session.contract").AiNativeSessionSummary["plan"], { state: "READ" }>["plan"]>;

// ------------------------------------------------------------------ S6-B1 (ANX-06)

/** DX-184: what the snapshot query names (both optional, strict-parsed by the controller). */
export interface AiNativeExperimentSelection {
  experimentId?: string;
  nodeId?: string;
}

/** DX-184: the `selected` fields the experiment axis adds to the snapshot. */
export type AiNativeExperimentSelected = Pick<AiNativeSelected, "experiment_id" | "plan_revision_id" | "node_id" | "selection_source" | "selection_absence">;

/**
 * DX-172 · `AI_NATIVE_DISPATCH_PACING` (S6-B1 port, S6-B2 binds the real
 * one). Read inside the user request, before the dispatch transaction:
 * active AI runs of the actor in the workspace (commands of any experiment in
 * DISPATCHING or OUTCOME_UNKNOWN, plus ADMITTED commands whose live native
 * status from `progress.read(user)` is not COMPLETED / FAILED; unreadable
 * counts as active `PACING_STATUS_NOT_READABLE`), against
 * `AI_NATIVE_BATCH_MAX_ACTIVE` (default 1, `[SUY RA]`). It is never the
 * governor and never a fairness claim (BR-74, BR-12).
 *
 * Contract every binding keeps: `user` is an argument of this call only
 * (never stored, never used after `signal` aborts); it reads, never writes;
 * it resolves (an upstream failure is a DEFER with its reason, never a
 * throw). `observed_command_ids` lists every candidate command it looked at,
 * so the dispatch transaction can re-read the candidate set and DEFER if a
 * command it never observed appeared (DX-172).
 */
export const AI_NATIVE_DISPATCH_PACING = Symbol("AI_NATIVE_DISPATCH_PACING");

export interface AiNativePacingVerdict {
  decision: AiNativePacingDecision;
  /** `PACING_RUN_ACTIVE`, `PACING_STATUS_NOT_READABLE`, or null on DISPATCH. */
  reason_code: string | null;
  active: AiNativePacingActiveRun[];
  limit: number;
  observed_command_ids: string[];
  observed_at_utc_ms: number;
}

export interface AiNativeDispatchPacing {
  verdict(user: PortalUser, actor: { actorUserId: string; workspaceId: string }, signal: AbortSignal): Promise<AiNativePacingVerdict>;
}

/** S6-B1 default binding (only consulted while FEATURE_AI_NATIVE_BATCH is on): nothing is readable, so nothing new is dispatched. */
export class UnavailablePacing implements AiNativeDispatchPacing {
  async verdict(): Promise<AiNativePacingVerdict> {
    return { decision: "DEFER", reason_code: "PACING_STATUS_NOT_READABLE", active: [], limit: 1, observed_command_ids: [], observed_at_utc_ms: Date.now() };
  }
}
