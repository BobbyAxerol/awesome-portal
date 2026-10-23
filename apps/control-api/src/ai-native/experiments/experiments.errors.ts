/**
 * S5-B1 typed refusals that carry details (S5_COMMON §Error codes): the
 * current head on `PLAN_HEAD_CONFLICT`; the native code and status on
 * `PLAN_SETUP_UNAVAILABLE`; the missing upstream flags on
 * `DISPATCH_DEPENDENCY_REQUIRED`; the refused pin paths on
 * `PROBE_PINS_INVALID`. S5-B2 adds its command refusals here (current seq,
 * retry after). `experimentsErrorDetails` is the only place the controller
 * filter reads them from. Never a database text, a message from upstream or a
 * Portal user.
 */

import { AiNativeError } from "../ai-native.error";

/** DX-142: the expected head is not the current head; no retry on the server. */
export class PlanHeadConflict extends AiNativeError {
  constructor(readonly currentHeadPlanRevisionId: string | null) {
    super("PLAN_HEAD_CONFLICT", "The experiment has a newer plan revision; review it and compile on top of it.", 409);
    this.name = "PlanHeadConflict";
  }
}

/** DX-143: a setup fact could not be read; nothing was compiled (Retry-After only when upstream gave one). */
export class PlanSetupUnavailable extends AiNativeError {
  constructor(message: string, readonly nativeCode: string | null, readonly nativeStatus: number | null, readonly retryAfterSeconds: number | null = null) {
    super("PLAN_SETUP_UNAVAILABLE", message, 503);
    this.name = "PlanSetupUnavailable";
  }
}

/** DX-155: the upstream run producer, imported execution or progress flag is off (REAL runtime); nothing was written. */
export class DispatchDependencyRequired extends AiNativeError {
  constructor(readonly flags: readonly string[]) {
    super("DISPATCH_DEPENDENCY_REQUIRED", "QuantBT run admission is not enabled in this environment; nothing was approved or sent.", 409);
    this.name = "DispatchDependencyRequired";
  }
}

/** DX-143: more than 12 pins, or a pin value that is not a finite number / string the profile can carry. */
export class ProbePinsInvalid extends AiNativeError {
  constructor(readonly fieldPaths: readonly string[][], message = "The probe pins are not valid for the imported profile (at most 12 named values).") {
    super("PROBE_PINS_INVALID", message, 422);
    this.name = "ProbePinsInvalid";
  }
}

/** The typed `details` of an `AiNativeExperimentsError`, or null. */
export function experimentsErrorDetails(exception: AiNativeError): Record<string, unknown> | null {
  if (exception instanceof PlanHeadConflict) return { current_head_plan_revision_id: exception.currentHeadPlanRevisionId };
  if (exception instanceof PlanSetupUnavailable) {
    const details: Record<string, unknown> = {};
    if (exception.nativeCode !== null) details.native_code = exception.nativeCode;
    if (exception.nativeStatus !== null && exception.nativeStatus >= 100 && exception.nativeStatus <= 599) details.native_status = exception.nativeStatus;
    if (exception.retryAfterSeconds !== null) details.retry_after_seconds = exception.retryAfterSeconds;
    return Object.keys(details).length > 0 ? details : null;
  }
  if (exception instanceof DispatchDependencyRequired) return { flags: [...exception.flags] };
  if (exception instanceof ProbePinsInvalid) return exception.fieldPaths.length > 0 ? { field_paths: exception.fieldPaths.slice(0, 16).map((item) => [...item]) } : null;
  return null;
}
