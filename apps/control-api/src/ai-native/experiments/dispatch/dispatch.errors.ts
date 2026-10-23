/**
 * S5-B2 typed refusals of routes 7–9 (S5_COMMON §Error codes) and their
 * `details`: the current command seq on `COMMAND_SEQ_CONFLICT`, the seconds
 * left on `RETRY_NOT_YET` (from the upstream `retry_after_seconds` the
 * command stored). B1's `experimentsErrorDetails` keeps the experiments
 * refusals (`DISPATCH_DEPENDENCY_REQUIRED` flags, …); `commandsErrorDetails`
 * adds these two and falls back to it. Never a database text, an upstream
 * message or a Portal user.
 */

import { AiNativeError } from "../../ai-native.error";
import { experimentsErrorDetails } from "../experiments.errors";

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
  return experimentsErrorDetails(exception);
}
