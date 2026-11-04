/**
 * S5-B2 typed refusals of routes 7–9 (S5_COMMON §Error codes) and their
 * `details`: the current command seq on `COMMAND_SEQ_CONFLICT`, the seconds
 * left on `RETRY_NOT_YET` (from the upstream `retry_after_seconds` the
 * command stored). B1's `experimentsErrorDetails` keeps the experiments
 * refusals (`DISPATCH_DEPENDENCY_REQUIRED` flags, …); `commandsErrorDetails`
 * adds these two and falls back to it. S6-B2 adds the refusals of routes
 * 9 and 12–15 (own gates, nothing to dispatch, pacing, controls, revoke,
 * cancel) and the native fields of a refused cancel. Never a database text,
 * an upstream message or a Portal user.
 */

import { AiNativeError } from "../../ai-native.error";
import { experimentsErrorDetails } from "../experiments.errors";
// S6-B2
import { newAiNativeId } from "../../ids";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE } from "../../session.contract";
import { DispatchPacingActive } from "../experiments.errors";
import type { AiNativePacingVerdict } from "../experiments.ports";
import type { PacingReceiptRow } from "../experiments.store";
import type { OwnGateReason } from "./gates";
import type { AiNativeBatchContinuation } from "../experiments.contract"; // S11-B5

/** The expected seq is not the command's latest seq; the current one rides on the refusal. */
export class CommandSeqConflict extends AiNativeError {
  constructor(readonly currentCommandSeq: number) {
    super("COMMAND_SEQ_CONFLICT", "The command changed; read it again and retry.", 409);
    this.name = "CommandSeqConflict";
  }
}

/** WAITING_RESOURCE before the upstream `retry_after_seconds` elapsed (hi-fi: one retry, no loop). */
export class RetryNotYet extends AiNativeError {
  constructor(readonly retryAfterSeconds: number) {
    super("RETRY_NOT_YET", "The run authority asked to wait before the next dispatch; nothing was sent.", 409);
    this.name = "RetryNotYet";
  }
}

export function commandNotRetryable(state: string): AiNativeError {
  return new AiNativeError("COMMAND_NOT_RETRYABLE", `A ${state} command cannot be dispatched again; nothing was sent.`, 409);
}

export function reconcileNotApplicable(state: string): AiNativeError {
  return new AiNativeError("RECONCILE_NOT_APPLICABLE", `A ${state} command has nothing to reconcile.`, 409);
}

export function approvalExpired(): AiNativeError {
  return new AiNativeError("APPROVAL_EXPIRED", "The approval of this plan expired; approve a new plan revision to dispatch.", 409);
}

export function commandsErrorDetails(exception: AiNativeError): Record<string, unknown> | null {
  if (exception instanceof CommandSeqConflict) return { current_command_seq: exception.currentCommandSeq };
  if (exception instanceof RetryNotYet) return { retry_after_seconds: exception.retryAfterSeconds };
  return batchDispatchErrorDetails(exception) /* S6-B2 */ ?? experimentsErrorDetails(exception);
}

// ------------------------------------------------------------------ S6-B2 (S6_COMMON §Routes 12–15)

/** DX-173, DX-174: the typed 409 of an own gate on route 9 or 12 (nothing written). */
export function gateError(reason: OwnGateReason): AiNativeError {
  switch (reason) {
    case "APPROVAL_EXPIRED":
      return approvalExpired();
    case "APPROVAL_REVOKED":
      return new AiNativeError("APPROVAL_REVOKED", "The approval of this plan was revoked; review the remaining work and approve a new revision to dispatch.", 409);
    case "PLAN_SUPERSEDED":
      return new AiNativeError("PLAN_SUPERSEDED", "A newer plan revision exists; review and approve the current one.", 409);
    case "DISPATCH_PAUSED":
      return new AiNativeError("DISPATCH_PAUSED", "Dispatch of this experiment is paused; resume it to dispatch the next node (nothing was sent).", 409);
    // A3-D (A3 §6.3): the approved binding no longer holds (manifest digest, node or requested spec); nothing was sent.
    case "PLAN_BINDING_CHANGED":
      return new AiNativeError("PLAN_DIGEST_MISMATCH", "The approved plan no longer matches this command; review the plan and approve it again (nothing was sent).", 409);
  }
}

/** DX-173: no EXECUTE node of the head revision is eligible (approved, no command or a READY command never sent, no dispatch in flight). */
export function nothingToDispatch(detail = "No approved node of the current plan is waiting to be dispatched."): AiNativeError {
  return new AiNativeError("NOTHING_TO_DISPATCH", `${detail} Nothing was sent.`, 409);
}

/** DX-172: the pacing verdict deferred (another AI run of this actor is active, or its status is not readable); nothing was written or sent. */
export function pacingDeferred(verdict: Pick<AiNativePacingVerdict, "reason_code" | "active">): DispatchPacingActive {
  const runIds = verdict.active.map((row) => row.run_id).filter((id): id is string => id !== null);
  return new DispatchPacingActive(runIds, verdict.reason_code === "PACING_STATUS_NOT_READABLE"
    ? "The status of an active AI run could not be read, so it counts as active; this node waits (nothing was sent)."
    // W2A U-R4: the workspace's compute is in use (a QuantBT run, an analysis, or a create waiting for its turn).
    : verdict.reason_code === "COMPUTE_CAPACITY_HELD"
      ? "The workspace's compute is in use or another create is waiting for its turn; this node waits (nothing was sent). Try again once it is free."
      : "Another AI run of yours is still active; this node waits (nothing was sent). Run the rest again once it finished.");
}

/** DX-172: the `pcr_` row of a DISPATCH decision, appended by the caller inside its dispatch transaction. */
export function pacingReceiptRow(input: { actor: { actorUserId: string; workspaceId: string }; experimentId: string; planRevisionId: string; nodeId: string;
  verdict: AiNativePacingVerdict; now: number }): PacingReceiptRow {
  return {
    pacing_id: newAiNativeId("pcr"), workspace_id: input.actor.workspaceId, experiment_id: input.experimentId, plan_revision_id: input.planRevisionId,
    node_id: input.nodeId, decision: input.verdict.decision, reason_code: input.verdict.decision === "DEFER" ? input.verdict.reason_code ?? "PACING_RUN_ACTIVE" : null,
    active_limit: Math.min(Math.max(input.verdict.limit, 0), 64), active: input.verdict.active.slice(0, 8), actor_user_id: input.actor.actorUserId, at_utc_ms: input.now,
  };
}

/** DX-178: a pause while paused, or a resume while active. */
export function controlNotApplicable(detail: string): AiNativeError {
  return new AiNativeError("CONTROL_NOT_APPLICABLE", detail, 409);
}

/** DX-179: the neutral 404 / 403 of an approval this actor may not revoke. */
export function approvalNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("APPROVAL_NOT_READABLE", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, status);
}

/** DX-179: only a VALID approval with no revocation can be revoked. */
export function approvalNotRevocable(effective: string): AiNativeError {
  return new AiNativeError("APPROVAL_NOT_REVOCABLE", `A ${effective} approval cannot be revoked; nothing was changed.`, 409);
}

/** DX-180: flag off, FIXTURE runtime or no cancel binding: not available (the S5 copy stays). */
export function runCancelNotEnabled(): AiNativeError {
  return new AiNativeError("AI_NATIVE_RUN_CANCEL_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
}

export function runCancelNotApplicable(detail: string): AiNativeError {
  return new AiNativeError("RUN_CANCEL_NOT_APPLICABLE", detail, 409);
}

/** DX-180: the run authority refused the cancel; its status and code verbatim; the command state is unchanged. */
export class RunCancelRefused extends AiNativeError {
  constructor(readonly nativeStatus: number | null, readonly nativeCode: string | null) {
    super("RUN_CANCEL_REFUSED", "The run authority refused to cancel this run; the command is unchanged. Open Run Progress for the run status.", 409);
    this.name = "RunCancelRefused";
  }
}

/** S6-B2 details: the native fields of a refused cancel (B1's details for the rest). */
export function batchDispatchErrorDetails(exception: AiNativeError): Record<string, unknown> | null {
  if (exception instanceof ContinuationNotApplicable) return { continuation: { ...exception.continuation } }; // S11-B5
  if (exception instanceof RunCancelRefused) {
    const details: Record<string, unknown> = {};
    if (exception.nativeCode !== null) details.native_code = exception.nativeCode.slice(0, 160);
    if (exception.nativeStatus !== null && exception.nativeStatus >= 100 && exception.nativeStatus <= 599) details.native_status = exception.nativeStatus;
    return Object.keys(details).length > 0 ? details : null;
  }
  return null;
}

// ------------------------------------------------------------------ S11-B5 (BR-76)

/**
 * S11-B5 (BR-76): a START while a continuation already runs, a STOP of none,
 * or a route 12 step whose continuation is not ACTIVE (stopped, held, done
 * or another one). Nothing was written or sent; the derived continuation
 * rides on the refusal (`details.continuation`).
 */
export class ContinuationNotApplicable extends AiNativeError {
  constructor(readonly continuation: AiNativeBatchContinuation, detail: string) {
    super("CONTROL_NOT_APPLICABLE", detail, 409);
    this.name = "ContinuationNotApplicable";
  }
}
