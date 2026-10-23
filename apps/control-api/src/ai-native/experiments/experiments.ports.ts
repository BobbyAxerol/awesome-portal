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
 */

import type { PortalUser } from "../../domain";
import type {
  AiNativeActionAffordance,
  AiNativeApprovalAxis,
  AiNativeEvidenceAxis,
  AiNativeExperimentAxis,
  AiNativeNodeAxis,
  AiNativePlanAxis,
  AiNativeRunAxis,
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
  read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number): Promise<{ axes: AiNativeExperimentAxes; actions: AiNativeActionAffordance[] } | null>;
}
