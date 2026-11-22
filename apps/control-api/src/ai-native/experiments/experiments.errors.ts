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

// ------------------------------------------------------------------ S6-B1 (S6_COMMON §Error codes)

/** DX-166: a batch spec over the node bound, or a config pin that is not valid (field paths name the config). */
export class BatchSpecInvalid extends AiNativeError {
  constructor(message: string, readonly fieldPaths: readonly string[][] = []) {
    super("BATCH_SPEC_INVALID", message, 422);
    this.name = "BatchSpecInvalid";
  }
}

/** DX-170: a declared reuse did not verify again before approve; nothing was approved and no fresh run replaces it (UXB-T038). */
export class ReuseUnavailable extends AiNativeError {
  constructor(readonly nodeKeys: readonly string[]) {
    super("REUSE_UNAVAILABLE", "A declared reuse is no longer an exact completed run; nothing was approved. Review the plan (no fresh run replaces it).", 409);
    this.name = "ReuseUnavailable";
  }
}

/** DX-182 (c): reserved + charged + this plan's new runs exceed the session run budget; nothing was approved (HF-V11-26). */
export class RunBudgetExhausted extends AiNativeError {
  constructor(readonly runBudget: { reserved: number; charged: number; limit: number }, newRuns: number) {
    super("RUN_BUDGET_EXHAUSTED",
      `The session run budget cannot hold ${newRuns} new run(s) (reserved ${runBudget.reserved}, charged ${runBudget.charged}, limit ${runBudget.limit}); nothing was approved.`, 409);
    this.name = "RunBudgetExhausted";
  }
}

/** DX-173 (S6-B2): another AI run of this actor is active; nothing was sent. */
export class DispatchPacingActive extends AiNativeError {
  constructor(readonly activeRunIds: readonly string[], message = "Another AI run is still active; this node waits (nothing was sent).") {
    super("DISPATCH_PACING_ACTIVE", message, 409);
    this.name = "DispatchPacingActive";
  }
}

/** DX-178 (S6-B2): the expected control seq is not the current one. */
export class ControlSeqConflict extends AiNativeError {
  constructor(readonly currentControlSeq: number) {
    super("CONTROL_SEQ_CONFLICT", "The experiment dispatch control changed; read it again.", 409);
    this.name = "ControlSeqConflict";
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
  // S6-B1
  if (exception instanceof BatchSpecInvalid) return exception.fieldPaths.length > 0 ? { field_paths: exception.fieldPaths.slice(0, 16).map((item) => [...item]) } : null;
  if (exception instanceof ReuseUnavailable) return { node_keys: exception.nodeKeys.slice(0, 9) };
  if (exception instanceof RunBudgetExhausted) return { run_budget: { ...exception.runBudget } };
  if (exception instanceof DispatchPacingActive) return { active_run_ids: exception.activeRunIds.slice(0, 8) };
  if (exception instanceof ControlSeqConflict) return { current_control_seq: exception.currentControlSeq };
  return null;
}
