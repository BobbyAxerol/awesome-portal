/**
 * S5-B1 · the experiment half of the session snapshot (DX-151, DX-154,
 * DX-155; Q-11, Q-14): the widened `approval`, `plan`, `node`, `run` and
 * `evidence` axes plus the optional `experiment` axis of the session's
 * latest experiment, and the affordances `experiments.prepare`,
 * `experiments.approve` (`approval_requirement: "APPROVAL"`),
 * `commands.reconcile`, `commands.retry_dispatch` and, once a run is linked,
 * `navigation.resolve` to Run Progress. Bound to `AI_NATIVE_EXPERIMENT_AXIS`
 * and merged by `session.service.ts` after the authoring axes.
 *
 * Every reason is a closed `AI_NATIVE_REASON_*` value with the hi-fi wording
 * in `reason_detail`. An affordance is a hint, never a licence: each write
 * re-checks everything in its service. The snapshot does no upstream read:
 * with a linked run the evidence axis says `NOT_OBSERVED` (Q-14), never
 * `UNBOUND` beside a run; live readiness comes from `GET commands/{cid}`.
 *
 * What it never does: fail the snapshot (any read error keeps the
 * placeholders), offer the agent an approval, or enable approve while the
 * dispatch flag, an upstream dependency or the probe allowance says no.
 *
 * S6-B1 (DX-181…DX-186): the selection comes from the snapshot query
 * (`experiment_id` must be an experiment of this session, `node_id` a node of
 * its head; anything else falls back to the latest experiment / default node
 * with `selection_absence: SELECTION_NOT_READABLE`, never an error, never a
 * disclosure); a batch head adds node states, counts that sum to planned,
 * the run budget, the dispatch control and the derived task state; the node /
 * run / evidence axes describe the selected node (a REUSE node shows its
 * verified reused run, `link_kind: REUSE`); and, while FEATURE_AI_NATIVE_BATCH
 * is on, the rows `experiments.steer`, `experiments.review_remaining`,
 * `experiments.dispatch_remaining`, `experiments.pause_dispatch` /
 * `resume_dispatch`, `approvals.revoke` and `research.cancel_run`.
 *
 * S11-B5 (BR-76): a batch head with the batch flag on also gets the rows
 * `experiments.start_continuation` / `experiments.stop_continuation`, from
 * the same derived continuation the experiment read publishes.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { AiNativeClock } from "../clock";
import type { AiNativeActionAffordance, AiNativeApprovalAxis, AiNativeCommandState, AiNativePlanCompilationStatus } from "../session.contract";
import { AI_NATIVE_EXPERIMENT_LIMITS, AI_NATIVE_PROBE_PROFILE_ID } from "./experiments.contract";
import { latestStateOf, nodeStateOf, planDerived, toCommandSummary } from "./experiments.logic";
import type { AiNativeExperimentAxes, AiNativeExperimentAxisReader, AiNativePlanSummary } from "./experiments.ports";
import { AiNativeExperimentsService } from "./experiments.service";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore } from "./experiments.store";
import type { ApprovalRow, FullVerificationRow, PlanRevisionRow, ReconcileRow, RunBudgetFacts } from "./experiments.store"; // A3 W2D: FullVerificationRow
import type { AiNativeExperimentFullVerificationAxis } from "../session.contract"; // A3 W2D
// S6-B1 (DX-181…DX-186)
import type { AiNativePendingAttention, AiNativeRunAxis } from "../session.contract";
import { classifyParentNode } from "./batch-compiler";
import { approvalEffectiveWithRevocation, defaultSelectedNode, isBatchSpec, runBudgetOf } from "./batch.logic";
import { approvalWithRevocation, batchPlanDerived, batchViewOf, parentFactsOf, readBatchNodeFacts } from "./batch.read";
import type { AiNativeExperimentSelected, AiNativeExperimentSelection } from "./experiments.ports";
import type { AiNativePlanAxis } from "../session.contract"; // S10-B1 (F10-03)
// S11-B5 (BR-76): the derived continuation and its two rows.
import { CONTINUATION_ROWS_READ, continuationOf } from "./continuation.logic";
import type { AiNativeBatchContinuation } from "./experiments.contract";
import type { BatchContinuationRow } from "./experiments.store";
import { AiNativeRunStatusProjector } from "./dispatch/run-status.projection";

/**
 * S10-B1 (F10-03, DX-S10-B1-7): the head plan's first REGISTERED_ALPHA_VERSION
 * source in config order (the rule of the S7 `drafts.create` affordance),
 * verbatim, or null. 05 Prepare reads it here instead of reading the plan.
 */
export function registeredSourceOf(head: Pick<PlanRevisionRow, "spec">): NonNullable<AiNativePlanAxis["registered_source"]> | null {
  const spec = head.spec as { source?: unknown; configs?: Array<{ source?: unknown }> } | null;
  const sources = Array.isArray(spec?.configs) ? spec.configs.map((config) => config.source) : [spec?.source];
  const found = sources.find((source) => (source as { kind?: unknown } | undefined)?.kind === "REGISTERED_ALPHA_VERSION") as
    { alpha_id: string; alpha_version_id: string; digest: string } | undefined;
  return found ? { kind: "REGISTERED_ALPHA_VERSION", alpha_id: found.alpha_id, alpha_version_id: found.alpha_version_id, digest: found.digest } : null;
}

/**
 * A3 W2D (A3 §7.1, §7.6): the experiment axis names the newest full verification recorded on the experiment. Its evidence is
 * NOT_OBSERVED here (the axis reads the database only); `session.service.ts` derives it from persisted read receipts of (run, lane).
 */
export function fullVerificationAxisOf(row: FullVerificationRow): AiNativeExperimentFullVerificationAxis {
  return { verification_id: row.verification_id, run_id: row.run_id, parent_run_id: row.parent_run_id, relation: row.relation, plan_revision_id: row.plan_revision_id,
    node_id: row.node_id, lane: row.lane, protocol: row.protocol, recorded_at_utc_ms: row.recorded_at_utc_ms, evidence: "NOT_OBSERVED", evidence_revision: null };
}

function withFullVerification<T extends { axes: AiNativeExperimentAxes }>(result: T, row: FullVerificationRow | null): T {
  if (row === null || !result.axes.experiment) return result;
  return { ...result, axes: { ...result.axes, experiment: { ...result.axes.experiment, full_verification: fullVerificationAxisOf(row) } } };
}

export interface ExperimentAffordanceInput {
  contextRevision: number;
  dispatchEnabled: boolean;
  missingFlags: readonly string[];
  experimentId: string | null;
  plan: { plan_revision_id: string; compilation_status: AiNativePlanCompilationStatus; missing: number; refusals: number; superseded: boolean } | null;
  approval: AiNativeApprovalAxis;
  allowance: { used: number; limit: number } | null;
  command: { command_id: string; state: AiNativeCommandState; lease_live: boolean; retry_after_passed: boolean; run_id: string | null } | null;
  /* S6-B1 (DX-182, DX-171): approve gates while the batch flag is on (run budget) and for a batch plan (flag, run counts). */
  batch?: { flagOn: boolean; batchPlan: boolean; newRuns: number; reusedRuns: number; runBudget: { reserved: number; charged: number; limit: number } | null;
    /* S6-B2-F1 (DX-S6-B2-10): dispatch of the experiment is paused: approve stays enabled, the first node waits READY until resume. */
    paused?: boolean };
}

/** F34: the detail of a row that needs an approval the head never had. */
const NOT_APPROVED_YET = "not approved yet";

type Gate = { enabled: true; reason_code: "AI_NATIVE_REASON_NONE" } | { enabled: false; reason_code: AiNativeActionAffordance["reason_code"]; reason_detail?: string };

/** The S5 rows (pure; exported for tests). */
export function experimentAffordances(input: ExperimentAffordanceInput): AiNativeActionAffordance[] {
  const none: Gate = { enabled: true, reason_code: "AI_NATIVE_REASON_NONE" };
  const off = (reason_code: AiNativeActionAffordance["reason_code"], reason_detail?: string): Gate =>
    ({ enabled: false, reason_code, ...(reason_detail ? { reason_detail: reason_detail.slice(0, 240) } : {}) });
  const base = { context_revision: input.contextRevision, cost_summary: null, navigation_target: null };
  const allowanceText = input.allowance ? `probe allowance ${input.allowance.used} of ${input.allowance.limit}` : "probe allowance not counted · no session";
  const rows: AiNativeActionAffordance[] = [];

  rows.push({ ...base, action_id: "experiments.prepare", target_ref: input.experimentId, ...none, approval_requirement: "NONE",
    effect_class: "PREPARE_EXPERIMENT", required_inputs: ["question", "spec", "idempotency_key"] });

  const plan = input.plan;
  const exhausted = input.allowance !== null && input.allowance.used >= input.allowance.limit;
  // P29: an approval that stopped counting reads why; REVOKED is its own state (DX-179), not an expiry.
  const lapsedReason = input.approval === "REVOKED" ? "AI_NATIVE_REASON_APPROVAL_REVOKED" : "AI_NATIVE_REASON_APPROVAL_EXPIRED";
  const approveGate = !input.dispatchEnabled ? off("AI_NATIVE_REASON_FLAG_OFF", "dispatch is not enabled in this deployment")
    : input.experimentId === null || plan === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no plan to approve · prepare an experiment first")
      : plan.superseded ? off("AI_NATIVE_REASON_PLAN_SUPERSEDED", "a newer plan revision exists")
        : input.approval === "VALID" ? off("AI_NATIVE_REASON_APPROVAL_VALID", "this exact plan is already approved")
          : input.approval !== "NONE" ? off(lapsedReason, `approval ${input.approval} · recompile to approve again`)
            : plan.compilation_status !== "READY_TO_APPROVE"
              ? off("AI_NATIVE_REASON_PLAN_INCOMPLETE", plan.compilation_status === "DRAFT"
                ? "DRAFT · Check plan compiles it on your session"
                : `INCOMPLETE · ${plan.missing} missing · ${plan.refusals} refused`)
              : input.missingFlags.length > 0 ? off("AI_NATIVE_REASON_DEPENDENCY_REQUIRED", `QuantBT run admission is off · ${input.missingFlags.join(", ")}`)
                : exhausted ? off("AI_NATIVE_REASON_PROBE_ALLOWANCE_EXHAUSTED", allowanceText)
                  : none;
  // S6-B1 (DX-171, DX-182): a batch plan needs the batch flag; while it is on, the session run budget gates approve too.
  const batch = input.batch;
  const budgetText = batch?.runBudget ? ` · run budget ${batch.runBudget.reserved} reserved + ${batch.runBudget.charged} charged of ${batch.runBudget.limit}` : "";
  const approveBatchGate: Gate = !approveGate.enabled || !batch ? approveGate
    : batch.batchPlan && !batch.flagOn ? off("AI_NATIVE_REASON_FLAG_OFF", "batch experiments are not enabled in this deployment")
      : batch.runBudget && batch.runBudget.reserved + batch.runBudget.charged + batch.newRuns > batch.runBudget.limit
        ? off("AI_NATIVE_REASON_RUN_BUDGET_EXHAUSTED", `${batch.newRuns} new run(s) do not fit${budgetText}`)
        : approveGate;
  // S6-B2-F1: the pause deferral comes first, so a 240-character cut never hides it.
  const pausedText = batch?.paused ? "dispatch paused · approving records the approval; the first node waits until Resume, then Run the rest · " : "";
  const costText = batch?.batchPlan
    ? `${pausedText}${batch.newRuns} new QuantBT run(s) · ${batch.reusedRuns} reused · ${AI_NATIVE_PROBE_PROFILE_ID} · ${allowanceText}${budgetText}`
    : `${pausedText}1 new QuantBT run · ${AI_NATIVE_PROBE_PROFILE_ID} · ${allowanceText}${budgetText}`;
  rows.push({ ...base, action_id: "experiments.approve", target_ref: plan?.plan_revision_id ?? null, ...approveBatchGate, approval_requirement: "APPROVAL",
    effect_class: "APPROVE_DISPATCH", required_inputs: ["plan_revision_id", "execution_manifest_digest", "node_ids", "consent", "idempotency_key"],
    cost_summary: costText.slice(0, 240) });

  const command = input.command;
  const reconcileGate = command === null ? off("AI_NATIVE_REASON_NO_COMMAND")
    : command.state === "OUTCOME_UNKNOWN" ? none
      : off("AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE", `command ${command.state}`);
  rows.push({ ...base, action_id: "commands.reconcile", target_ref: command?.command_id ?? null, ...reconcileGate, approval_requirement: "NONE",
    effect_class: "READ_AUTHORIZED", required_inputs: ["expected_command_seq", "idempotency_key"] });

  const retryable = command !== null && ((command.state === "READY" && !command.lease_live) || (command.state === "WAITING_RESOURCE" && command.retry_after_passed));
  const retryGate = command === null ? off("AI_NATIVE_REASON_NO_COMMAND")
    : !input.dispatchEnabled ? off("AI_NATIVE_REASON_FLAG_OFF", "dispatch is not enabled in this deployment")
      : command.state === "WAITING_RESOURCE" && !command.retry_after_passed ? off("AI_NATIVE_REASON_RETRY_NOT_YET", "JIT 503 · retry after the quota window")
        : !retryable ? off("AI_NATIVE_REASON_NOT_IN_PHASE", `command ${command.state}${command.state === "READY" ? " · dispatch in progress" : ""}`)
          : input.approval === "NONE" ? off("AI_NATIVE_REASON_NOT_IN_PHASE", NOT_APPROVED_YET) // F34
            : input.approval !== "VALID" ? off(lapsedReason, `approval ${input.approval}`)
              : input.missingFlags.length > 0 ? off("AI_NATIVE_REASON_DEPENDENCY_REQUIRED", `QuantBT run admission is off · ${input.missingFlags.join(", ")}`)
                : none;
  rows.push({ ...base, action_id: "commands.retry_dispatch", target_ref: command?.command_id ?? null, ...retryGate, approval_requirement: "NONE",
    effect_class: "APPROVE_DISPATCH", required_inputs: ["expected_command_seq", "idempotency_key"] });

  if (command?.run_id) {
    rows.push({ ...base, action_id: "navigation.resolve", target_ref: command.run_id, ...none, approval_requirement: "NONE", effect_class: "READ_AUTHORIZED",
      required_inputs: [], navigation_target: { target_key: "run_progress", ref: command.run_id } });
  }
  return rows;
}

// ------------------------------------------------------------------ S6-B1 rows (DX-173…DX-180)

export interface BatchAffordanceInput {
  contextRevision: number;
  dispatchEnabled: boolean;
  cancelEnabled: boolean;
  /** FIXTURE runtime: cancel is never available. */
  runtime: "REAL" | "FIXTURE";
  experimentId: string | null;
  /** The head revision when it is a batch; null otherwise (probe head or none). */
  head: { plan_revision_id: string; compilation_status: AiNativePlanCompilationStatus } | null;
  approval: AiNativeApprovalAxis;
  approvalId: string | null;
  /** The approving actor is the reader (revoke is the approving actor only, DX-179). */
  approvedByReader: boolean;
  paused: boolean;
  /** Not-started nodes a steer / remaining plan could take (copy path classification). */
  candidates: number;
  /** EXECUTE nodes of the head with no command or a READY command never sent. */
  dispatchable: number;
  /** An AI command of this experiment is in flight (DISPATCHING / OUTCOME_UNKNOWN): the next node waits (hint; route 12 re-reads pacing). */
  inFlight: boolean;
  runBudget: { reserved: number; charged: number; limit: number } | null;
  /** The selected node's command and its linked run (cancel). */
  selectedCommand: { command_id: string; state: AiNativeCommandState; run_id: string | null } | null;
  /** S11-B5 (BR-76): the derived continuation of a batch head (absent: the two continuation rows are not emitted). */
  continuation?: Pick<AiNativeBatchContinuation, "state" | "reason_code" | "seq" | "approval_id"> | null;
}

/** DX-186 rows (pure; exported for tests). Emitted only while the batch flag (or the cancel flag for the cancel row) is on. */
export function batchAffordances(input: BatchAffordanceInput): AiNativeActionAffordance[] {
  const none: Gate = { enabled: true, reason_code: "AI_NATIVE_REASON_NONE" };
  const off = (reason_code: AiNativeActionAffordance["reason_code"], reason_detail?: string): Gate =>
    ({ enabled: false, reason_code, ...(reason_detail ? { reason_detail: reason_detail.slice(0, 240) } : {}) });
  const base = { context_revision: input.contextRevision, cost_summary: null, navigation_target: null };
  const rows: AiNativeActionAffordance[] = [];
  const head = input.head;
  // F34: no approval is not an expired one; routes 12 and the continuation refuse it as not applicable, never as APPROVAL_EXPIRED.
  const approvalGate = (): Gate | null => input.approval === "REVOKED" ? off("AI_NATIVE_REASON_APPROVAL_REVOKED", "approval revoked · review the remaining plan")
    : input.approval === "NONE" ? off("AI_NATIVE_REASON_NOT_IN_PHASE", NOT_APPROVED_YET)
      : input.approval !== "VALID" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED", `approval ${input.approval} · review the remaining plan`)
        : null;

  const steerGate = input.experimentId === null || head === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no batch plan to steer")
    : head.compilation_status !== "READY_TO_APPROVE" ? off("AI_NATIVE_REASON_STEER_NOT_APPLICABLE", `plan ${head.compilation_status} · Check plan first`)
      : input.candidates === 0 ? off("AI_NATIVE_REASON_STEER_NOT_APPLICABLE", "no node of this plan is still to run")
        : none;
  rows.push({ ...base, action_id: "experiments.steer", target_ref: head?.plan_revision_id ?? null, ...steerGate, approval_requirement: "NONE",
    effect_class: "PREPARE_EXPERIMENT", required_inputs: ["expected_head_plan_revision_id", "steer", "idempotency_key"] });

  const remainingGate = input.experimentId === null || head === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no batch plan")
    : input.approvalId === null ? off("AI_NATIVE_REASON_NOT_IN_PHASE", "not approved yet · approve or steer this plan")
      : input.candidates === 0 ? off("AI_NATIVE_REASON_NOTHING_REMAINING", "nothing is left to run in this plan")
        : none;
  rows.push({ ...base, action_id: "experiments.review_remaining", target_ref: head?.plan_revision_id ?? null, ...remainingGate,
    approval_requirement: "NEW_APPROVAL_BEFORE_DISPATCH", effect_class: "PREPARE_EXPERIMENT", required_inputs: ["expected_head_plan_revision_id", "idempotency_key"] });

  const dispatchGate = !input.dispatchEnabled ? off("AI_NATIVE_REASON_FLAG_OFF", "dispatch is not enabled in this deployment")
    : input.experimentId === null || head === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no batch plan")
      : approvalGate() ?? (input.paused ? off("AI_NATIVE_REASON_DISPATCH_PAUSED", "dispatch paused · resume to run the rest")
        : input.dispatchable === 0 ? off("AI_NATIVE_REASON_NOTHING_REMAINING", "no node is waiting to be dispatched")
          : input.inFlight ? off("AI_NATIVE_REASON_PACING_RUN_ACTIVE", "another run is in flight · one node at a time")
            : none);
  rows.push({ ...base, action_id: "experiments.dispatch_remaining", target_ref: head?.plan_revision_id ?? null, ...dispatchGate, approval_requirement: "NONE",
    effect_class: "APPROVE_DISPATCH", required_inputs: ["plan_revision_id", "idempotency_key"],
    cost_summary: input.dispatchable > 0 ? `${input.dispatchable} node(s) waiting · one new QuantBT run per request · ${AI_NATIVE_PROBE_PROFILE_ID}` : null });

  const pauseGate = input.experimentId === null || head === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no batch plan")
    : input.paused ? off("AI_NATIVE_REASON_DISPATCH_PAUSED", "dispatch is already paused")
      : input.approval !== "VALID" ? off("AI_NATIVE_REASON_NOT_IN_PHASE", "nothing approved is waiting to be dispatched")
        : none;
  rows.push({ ...base, action_id: "experiments.pause_dispatch", target_ref: input.experimentId, ...pauseGate, approval_requirement: "CONFIRMATION",
    effect_class: "TASK_CONTROL", required_inputs: ["control", "expected_control_seq", "idempotency_key"] });
  const resumeGate = input.experimentId === null || head === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no batch plan")
    : !input.paused ? off("AI_NATIVE_REASON_NOT_PAUSED", "dispatch is not paused")
      : none;
  rows.push({ ...base, action_id: "experiments.resume_dispatch", target_ref: input.experimentId, ...resumeGate, approval_requirement: "CONFIRMATION",
    effect_class: "TASK_CONTROL", required_inputs: ["control", "expected_control_seq", "idempotency_key"] });

  const revokeGate = input.approvalId === null ? off("AI_NATIVE_REASON_NOT_IN_PHASE", "no approval to revoke")
    : input.approval === "REVOKED" ? off("AI_NATIVE_REASON_APPROVAL_REVOKED", "already revoked")
      : input.approval !== "VALID" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED", `approval ${input.approval}`)
        : !input.approvedByReader ? off("AI_NATIVE_REASON_PERMISSION", "only the approving person can revoke")
          : none;
  rows.push({ ...base, action_id: "approvals.revoke", target_ref: input.approvalId, ...revokeGate, approval_requirement: "CONFIRMATION",
    effect_class: "APPROVE_DISPATCH", required_inputs: ["idempotency_key"] });

  // S11-B5 (BR-76): start / stop the consented continuation (the approving person; re-checked by the continuation route and route 12).
  if (input.continuation !== undefined) {
    const continuation = input.continuation;
    const running = continuation !== null && (continuation.state === "ACTIVE" || continuation.state === "HELD") && continuation.approval_id === input.approvalId;
    const startGate = !input.dispatchEnabled ? off("AI_NATIVE_REASON_FLAG_OFF", "dispatch is not enabled in this deployment")
      : input.experimentId === null || head === null || continuation === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no batch plan")
        : approvalGate() ?? (input.paused ? off("AI_NATIVE_REASON_DISPATCH_PAUSED", "dispatch paused · resume first")
          : !input.approvedByReader ? off("AI_NATIVE_REASON_PERMISSION", "only the approving person can let the batch continue")
            : running ? off("AI_NATIVE_REASON_NOT_IN_PHASE", `already continuing · ${continuation.state}${continuation.reason_code ? ` · ${continuation.reason_code}` : ""}`)
              : input.dispatchable === 0 ? off("AI_NATIVE_REASON_NOTHING_REMAINING", "no approved node is waiting to be dispatched")
                : input.runBudget && input.runBudget.reserved + input.runBudget.charged > input.runBudget.limit
                  ? off("AI_NATIVE_REASON_RUN_BUDGET_EXHAUSTED", `run budget ${input.runBudget.reserved} reserved + ${input.runBudget.charged} charged of ${input.runBudget.limit}`)
                  : none);
    rows.push({ ...base, action_id: "experiments.start_continuation", target_ref: head?.plan_revision_id ?? null, ...startGate, approval_requirement: "CONFIRMATION",
      effect_class: "APPROVE_DISPATCH", required_inputs: ["action", "plan_revision_id", "expected_continuation_seq", "idempotency_key"],
      cost_summary: input.dispatchable > 0
        ? `the ${input.dispatchable} approved node(s) left run one at a time while this page is open · stops on steer, expiry, revoke, pause, budget or a node that needs review`
        : null });
    const stopGate = running ? none : off("AI_NATIVE_REASON_NOT_IN_PHASE", continuation === null || continuation.state === "NONE" ? "the batch is not continuing"
      : `continuation ${continuation.state}${continuation.reason_code ? ` · ${continuation.reason_code}` : ""}`);
    rows.push({ ...base, action_id: "experiments.stop_continuation", target_ref: head?.plan_revision_id ?? null, ...stopGate, approval_requirement: "NONE",
      effect_class: "TASK_CONTROL", required_inputs: ["action", "plan_revision_id", "expected_continuation_seq", "idempotency_key"] });
  }
  return rows;
}

/**
 * S12-P11: a run the stored projection already reads terminal (COMPLETED / FAILED / CANCELLED never revert, BR-80) is not
 * offered for cancel; the row stays, disabled with the native status. The projection is the command read's own record (route 7),
 * never run authority, so an unobserved or non-terminal run keeps the row as the command state gives it.
 */
export function withTerminalRun(action: AiNativeActionAffordance, projection: { native_status: string; terminal: boolean } | undefined): AiNativeActionAffordance {
  if (action.action_id !== "research.cancel_run" || !action.enabled || !projection?.terminal) return action;
  return { ...action, enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: `run ${projection.native_status} · a finished run cannot be cancelled` };
}

/** DX-180: the cancel row (S5 copy when the flag is off or the runtime is FIXTURE). */
export function cancelAffordance(input: Pick<BatchAffordanceInput, "contextRevision" | "cancelEnabled" | "runtime" | "selectedCommand">): AiNativeActionAffordance {
  const command = input.selectedCommand;
  const gate: Gate = !input.cancelEnabled || input.runtime === "FIXTURE"
    ? { enabled: false, reason_code: "AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE", reason_detail: "cancel run · NOT_AVAILABLE · Run Progress only" }
    : command === null ? { enabled: false, reason_code: "AI_NATIVE_REASON_NO_COMMAND" }
      : command.run_id === null || command.state !== "ADMITTED" ? { enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: `command ${command.state} · no linked run` }
        : { enabled: true, reason_code: "AI_NATIVE_REASON_NONE" };
  return { action_id: "research.cancel_run", target_ref: command?.command_id ?? null, context_revision: input.contextRevision, ...gate, approval_requirement: "CONFIRMATION",
    effect_class: "RUN_CONTROL", required_inputs: ["expected_command_seq", "reason", "idempotency_key"], cost_summary: null, navigation_target: null };
}

const PLACEHOLDER: AiNativeExperimentAxes = { approval: "NONE", plan: null, node: null, run: null, evidence: "UNBOUND" };

@Injectable()
export class AiNativeExperimentAxis implements AiNativeExperimentAxisReader {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService,
      "enabled" | "dispatchEnabled" | "missingDependencyFlags" | "probeAllowanceLimit" | "runtime">
      /* S6-B1 */ & Partial<Pick<AiNativeExperimentsService, "batchEnabled" | "cancelEnabled" | "runBudgetLimit">>,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    /* S12-P11 */ @Optional() @Inject(AiNativeRunStatusProjector) private readonly runStatus?: Pick<AiNativeRunStatusProjector, "latestOf">,
  ) {}

  /** S12-P11: the enabled cancel row of a run whose stored status is terminal is turned off (see `withTerminalRun`). */
  private async finishedRunsOff<T extends { actions: AiNativeActionAffordance[] }>(workspaceId: string, result: T): Promise<T> {
    const cancel = result.actions.find((row) => row.action_id === "research.cancel_run" && row.enabled && row.target_ref !== null);
    if (!cancel || !this.runStatus) return result;
    const projection = (await this.runStatus.latestOf(workspaceId, [cancel.target_ref!])).get(cancel.target_ref!);
    return { ...result, actions: result.actions.map((row) => withTerminalRun(row, projection)) };
  }

  // A3 §9.3 (Resume summary)
  /**
   * The plan axis facts a Resume row draws, for a list page in four reads:
   * newest experiment per session, its head revision, the head's approval and
   * that approval's revocation (the snapshot's approval rule). A head with no
   * approval has no command, so it is CURRENT; with one, `derived` needs the
   * command and is left null here.
   */
  async summaries(actorUserId: string, workspaceId: string, sessionIds: readonly string[]): Promise<ReadonlyMap<string, AiNativePlanSummary | null> | null> {
    if (!this.experiments.enabled()) return null;
    const facts = await this.store.withActor({ actorUserId, workspaceId }, "read", async (tx) => {
      const experiments = await tx.latestExperimentsOfSessions(workspaceId, sessionIds);
      const heads = await tx.headPlanRevisionFacts(experiments.map((row) => row.experiment_id));
      const approvals = await tx.approvalsOfPlanRevisions(heads.map((head) => head.plan_revision_id));
      const revocations = await tx.revocationsOfApprovals(approvals.map((row) => row.approval_id));
      return { experiments, heads, approvals, revocations };
    });
    const now = this.clock.now();
    const out = new Map<string, AiNativePlanSummary | null>(sessionIds.map((id) => [id, null]));
    for (const experiment of facts.experiments) {
      const head = facts.heads.find((row) => row.experiment_id === experiment.experiment_id);
      if (!head || experiment.session_id === null) continue;
      const approval = facts.approvals.find((row) => row.plan_revision_id === head.plan_revision_id) ?? null;
      const revokedAt = approval ? facts.revocations.find((row) => row.approval_id === approval.approval_id)?.at_utc_ms ?? null : null;
      out.set(experiment.session_id, {
        experiment_id: experiment.experiment_id, plan_revision_id: head.plan_revision_id, seq: head.seq, compilation_status: head.compilation_status,
        derived: approval ? null : "CURRENT",
        approval: approval ? approvalEffectiveWithRevocation(approval, now, revokedAt) : "NONE",
      });
    }
    return out;
  }
  // end A3 §9.3

  async read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number, selection: AiNativeExperimentSelection = {}) {
    if (!this.experiments.enabled()) return null;
    const now = this.clock.now();
    const batchOn = this.experiments.batchEnabled?.() ?? false;
    const cancelOn = this.experiments.cancelEnabled?.() ?? false;
    const explicitAsked = selection.experimentId !== undefined || selection.nodeId !== undefined;
    try {
      const facts = await this.store.withActor({ actorUserId, workspaceId }, "read", async (tx) => {
        // S6-B1 (DX-184): an explicit experiment must belong to this session (the route already checked session ownership); else fall back silently.
        let absence: "SELECTION_NOT_READABLE" | null = null;
        let explicit = null as Awaited<ReturnType<typeof tx.getExperiment>>;
        if (selection.experimentId !== undefined) {
          const named = await tx.getExperiment(selection.experimentId);
          if (named && named.workspace_id === workspaceId && named.session_id === sessionId) explicit = named;
          else absence = "SELECTION_NOT_READABLE";
        }
        const experiment = explicit ?? await tx.latestExperimentOfSession(workspaceId, sessionId);
        const used = await tx.sessionProbeUsage(workspaceId, sessionId);
        if (!experiment) return { experiment: null, used, absence: selection.nodeId !== undefined ? "SELECTION_NOT_READABLE" as const : absence } as const;
        const head = await tx.headPlanRevision(experiment.experiment_id);
        const nodes = head ? await tx.planNodes([head.plan_revision_id]) : [];
        const approval = head ? await tx.approvalOfPlanRevision(head.plan_revision_id) : null;
        const batchHead = head !== null && isBatchSpec(head.spec);
        const batch = head && batchHead ? {
          nodeFacts: await readBatchNodeFacts(tx, head),
          revoked: await approvalWithRevocation(tx, head.plan_revision_id),
          controls: await tx.controlsOfExperiment(experiment.experiment_id, 64),
          budget: await tx.runBudgetFacts(workspaceId, { sessionId }),
          /* S11-B5 (BR-76) */ continuations: batchOn ? await tx.continuationsOfExperiment(experiment.experiment_id, CONTINUATION_ROWS_READ) : null,
        } : null;
        const budgetFacts = !batch && batchOn ? await tx.runBudgetFacts(workspaceId, { sessionId }) : null;
        // P29: a probe head's approval can be revoked too; the one approval's revocation, in this read (a batch head has it in `batch.revoked`).
        const revokedAtUtcMs = approval && !batch ? (await tx.revocationsOfApprovals([approval.approval_id]))[0]?.at_utc_ms ?? null : null;
        // The selected node: the named node of the head, else the default (batch) or the one node (probe).
        let nodeId: string | null = null;
        if (selection.nodeId !== undefined) {
          if (nodes.some((row) => row.node_id === selection.nodeId)) nodeId = selection.nodeId;
          else absence = "SELECTION_NOT_READABLE";
        }
        const selectedNode = nodeId ? nodes.find((row) => row.node_id === nodeId) ?? null : null;
        const commandOfSelected = batch
          ? (selectedNode ? batch.nodeFacts.commandOfNode.get(selectedNode.node_id) ?? null : null)
          : (selectedNode ?? nodes[0]) ? await tx.commandOfNode((selectedNode ?? nodes[0])!.node_id) : null;
        const states = commandOfSelected ? await tx.commandStates([commandOfSelected.command_id]) : [];
        const reconciles = commandOfSelected ? await tx.reconcilesOfCommand(commandOfSelected.command_id, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax) : [];
        // A3 W2D (A3 §7.1, §7.6): the newest full verification recorded on this experiment (optional store method; absent = none here).
        const fullVerification = (await tx.fullVerificationsOfExperiments?.([experiment.experiment_id], 1))?.[0] ?? null;
        return { experiment, used, head, nodes, approval, revokedAtUtcMs, batch, budgetFacts, nodeId, command: commandOfSelected, states, reconciles, absence, explicit: explicit !== null,
          fullVerification } as const;
      });
      const allowance = { used: facts.used, limit: this.experiments.probeAllowanceLimit() };
      const common = { contextRevision, dispatchEnabled: this.experiments.dispatchEnabled(), missingFlags: this.experiments.missingDependencyFlags(), allowance };
      const runBudgetLimit = this.experiments.runBudgetLimit?.() ?? 8;
      if (!facts.experiment) {
        const actions = experimentAffordances({ ...common, experimentId: null, plan: null, approval: "NONE", command: null });
        if (batchOn) actions.push(...this.batchRows({ contextRevision, experimentId: null, head: null, approval: "NONE", approvalId: null, approvedByReader: false,
          paused: false, candidates: 0, dispatchable: 0, inFlight: false, runBudget: null, selectedCommand: null }));
        if (batchOn || cancelOn) actions.push(cancelAffordance({ contextRevision, cancelEnabled: cancelOn, runtime: this.experiments.runtime(), selectedCommand: null }));
        return { axes: PLACEHOLDER, actions, ...(batchOn || explicitAsked ? { selected: { selection_absence: facts.absence } } : {}) };
      }
      const { experiment, head, nodes, approval, batch } = facts;
      if (batch && head) return await this.finishedRunsOff(workspaceId, withFullVerification(this.readBatch({ facts: { ...facts, head, batch }, common, allowance, now, batchOn, cancelOn, runBudgetLimit, actorUserId, explicitAsked }), facts.fullVerification));
      const { command, states, reconciles } = facts;
      const latest = command ? latestStateOf(command.command_id, states) : null;
      // B1-F1 (FND-1): one rule with routes 7–9 — state, run id and link_verified come from toCommandSummary (reconcile receipts included).
      const summary = command && latest ? toCommandSummary({ command, states, reconciles, nowUtcMs: now }) : null;
      const state = summary?.state ?? null;
      const runId = summary?.run_id ?? null;
      const approvalAxis: AiNativeApprovalAxis = approval ? approvalEffectiveWithRevocation(approval, now, facts.revokedAtUtcMs) : "NONE";
      const node = nodes[0] ?? null;
      const runBudget = facts.budgetFacts ? runBudgetOf(facts.budgetFacts, now, runBudgetLimit) : null;
      const axes: AiNativeExperimentAxes = {
        approval: approvalAxis,
        plan: head ? { experiment_id: experiment.experiment_id, plan_revision_id: head.plan_revision_id, seq: head.seq, compilation_status: head.compilation_status,
          derived: planDerived(head, head.seq, state), registered_source: registeredSourceOf(head) /* S10-B1 (F10-03) */ } : null,
        node: node ? { node_id: node.node_id, state: nodeStateOf(state), command_id: command?.command_id ?? null } : null,
        run: runId && summary ? { run_id: runId, link_verified: summary.link_verified } : null,
        evidence: runId ? "NOT_OBSERVED" : "UNBOUND",
        experiment: {
          experiment_id: experiment.experiment_id,
          counts: {
            planned_nodes: nodes.length,
            reused_nodes: 0,
            admitted_new_runs: runId ? 1 : 0,
            not_started_nodes: nodes.filter(() => state === null || state === "READY" || state === "WAITING_RESOURCE" || state === "FAILED_BEFORE_ADMISSION").length,
            skipped_nodes: 0,
          },
          probe_allowance: allowance,
          runtime: head?.runtime ?? this.experiments.runtime(),
          ...(runBudget ? { run_budget: runBudget } : {}),
        },
      };
      const retryAfter = latest?.retry_after_seconds ?? null;
      const actions = experimentAffordances({
        ...common,
        experimentId: experiment.experiment_id,
        plan: head ? { plan_revision_id: head.plan_revision_id, compilation_status: head.compilation_status, missing: head.missing.length,
          refusals: head.refusals.length, superseded: false } : null,
        approval: approvalAxis,
        command: command && state ? {
          command_id: command.command_id,
          state,
          lease_live: command.lease_owner !== null && (command.lease_expires_at_utc_ms ?? 0) > now,
          retry_after_passed: latest !== null && (retryAfter === null || latest.at_utc_ms + retryAfter * 1000 <= now),
          run_id: runId,
        } : null,
        ...(batchOn ? { batch: { flagOn: true, batchPlan: false, newRuns: head?.budget.new_runs ?? 1, reusedRuns: 0, runBudget } } : {}),
      });
      if (batchOn) {
        actions.push(...this.batchRows({ contextRevision, experimentId: experiment.experiment_id, head: null, approval: approvalAxis, approvalId: approval?.approval_id ?? null,
          approvedByReader: approval?.actor_user_id === actorUserId, paused: false, candidates: 0, dispatchable: 0, inFlight: false, runBudget, selectedCommand: null }));
      }
      if (batchOn || cancelOn) {
        actions.push(cancelAffordance({ contextRevision, cancelEnabled: cancelOn, runtime: this.experiments.runtime(),
          selectedCommand: command && state ? { command_id: command.command_id, state, run_id: runId } : null }));
      }
      const selected: AiNativeExperimentSelected | undefined = batchOn || explicitAsked ? {
        experiment_id: experiment.experiment_id, ...(head ? { plan_revision_id: head.plan_revision_id } : {}), ...(node ? { node_id: node.node_id } : {}),
        selection_source: facts.explicit ? "EXPLICIT" : "LATEST_EXPERIMENT", selection_absence: facts.absence,
      } : undefined;
      return await this.finishedRunsOff(workspaceId, withFullVerification({ axes, actions, ...(selected ? { selected } : {}) }, facts.fullVerification));
    } catch {
      // The snapshot never fails because the experiments store is unavailable; the placeholders stay.
      return null;
    }
  }

  private batchRows(input: Omit<BatchAffordanceInput, "dispatchEnabled" | "cancelEnabled" | "runtime">): AiNativeActionAffordance[] {
    return batchAffordances({ ...input, dispatchEnabled: this.experiments.dispatchEnabled(), cancelEnabled: this.experiments.cancelEnabled?.() ?? false,
      runtime: this.experiments.runtime() });
  }

  /** S6-B1 (DX-181…DX-186): the axes, rows, selection and attention of a batch head. */
  private readBatch(input: {
    facts: {
      experiment: { experiment_id: string }; head: PlanRevisionRow;
      approval: ApprovalRow | null;
      batch: { nodeFacts: Awaited<ReturnType<typeof readBatchNodeFacts>>; revoked: Awaited<ReturnType<typeof approvalWithRevocation>>;
        controls: Array<{ seq: number; control: "PAUSE_DISPATCH" | "RESUME_DISPATCH"; at_utc_ms: number }>; budget: RunBudgetFacts;
        /* S11-B5 */ continuations: BatchContinuationRow[] | null };
      nodeId: string | null; reconciles: ReconcileRow[]; absence: "SELECTION_NOT_READABLE" | null; explicit: boolean;
    };
    common: { contextRevision: number; dispatchEnabled: boolean; missingFlags: readonly string[]; allowance: { used: number; limit: number } };
    allowance: { used: number; limit: number }; now: number; batchOn: boolean; cancelOn: boolean; runBudgetLimit: number; actorUserId: string; explicitAsked: boolean;
  }) {
    const { facts, now, common } = input;
    const { experiment, head, batch } = facts;
    const view = batchViewOf({ plan: head, facts: batch.nodeFacts, approval: batch.revoked.approval, revokedAtUtcMs: batch.revoked.revokedAtUtcMs, controls: batch.controls, nowUtcMs: now });
    const selectedView = (facts.nodeId ? view.views.find((row) => row.node_id === facts.nodeId) : null) ?? defaultSelectedNode(view.views);
    const runBudget = runBudgetOf(batch.budget, now, input.runBudgetLimit);
    const reuseRun: AiNativeRunAxis | null = selectedView && selectedView.state === "REUSED" && selectedView.reuse
      ? { run_id: selectedView.reuse.run_id, link_verified: true, link_kind: "REUSE" } : null;
    const commandRun: AiNativeRunAxis | null = selectedView?.command?.run_id
      ? { run_id: selectedView.command.run_id, link_verified: selectedView.command.link_verified, link_kind: "COMMAND" } : null;
    const run = reuseRun ?? commandRun;
    const axes: AiNativeExperimentAxes = {
      approval: view.approval,
      plan: { experiment_id: experiment.experiment_id, plan_revision_id: head.plan_revision_id, seq: head.seq, compilation_status: head.compilation_status,
        derived: batchPlanDerived(head, head.seq, batch.nodeFacts, now), registered_source: registeredSourceOf(head) /* S10-B1 (F10-03) */ },
      node: selectedView ? { node_id: selectedView.node_id, state: selectedView.state, command_id: selectedView.command?.command_id ?? null } : null,
      run,
      evidence: run ? "NOT_OBSERVED" : "UNBOUND",
      experiment: {
        experiment_id: experiment.experiment_id,
        counts: view.counts,
        probe_allowance: input.allowance,
        runtime: head.runtime,
        run_budget: runBudget,
        dispatch_control: view.dispatch_control,
        task_state: view.task_state,
        task_reason_code: view.task_reason_code,
      },
    };
    const selectedRow = selectedView ? batch.nodeFacts.commandOfNode.get(selectedView.node_id) ?? null : null;
    const latest = selectedRow ? latestStateOf(selectedRow.command_id, batch.nodeFacts.states) : null;
    const retryAfter = latest?.retry_after_seconds ?? null;
    const actions = experimentAffordances({
      ...common,
      experimentId: experiment.experiment_id,
      plan: { plan_revision_id: head.plan_revision_id, compilation_status: head.compilation_status, missing: head.missing.length, refusals: head.refusals.length, superseded: false },
      approval: view.approval,
      command: selectedRow && selectedView?.command ? {
        command_id: selectedRow.command_id,
        state: selectedView.command.state,
        lease_live: selectedRow.lease_owner !== null && (selectedRow.lease_expires_at_utc_ms ?? 0) > now,
        retry_after_passed: latest !== null && (retryAfter === null || latest.at_utc_ms + retryAfter * 1000 <= now),
        run_id: selectedView.command.run_id,
      } : null,
      batch: { flagOn: input.batchOn, batchPlan: true, newRuns: head.budget.new_runs, reusedRuns: head.budget.reused_runs, runBudget: input.batchOn ? runBudget : null,
        /* S6-B2-F1 */ paused: view.dispatch_control.state === "PAUSED" },
    });
    const parent = parentFactsOf(batch.nodeFacts, now);
    const candidates = parent.map(classifyParentNode).filter((row) => row.kind === "CANDIDATE").length;
    const dispatchable = parent.filter((row) => row.node.disposition === "EXECUTE" && (row.command === null || (!row.command.sent && row.command.state === "READY"))).length;
    const inFlight = view.views.some((row) => row.state === "DISPATCHING" || row.state === "OUTCOME_UNKNOWN");
    // S11-B5 (BR-76): the derived continuation (one rule with the experiment read, the continuation route and route 12).
    const continuation = batch.continuations ? continuationOf({ experimentId: experiment.experiment_id, rows: batch.continuations,
      headPlanRevisionId: head.plan_revision_id, headApproval: batch.revoked.approval, revokedAtUtcMs: batch.revoked.revokedAtUtcMs, controls: batch.controls,
      views: view.views, runBudget, nowUtcMs: now }) : null;
    if (input.batchOn) {
      actions.push(...this.batchRows({ contextRevision: common.contextRevision, experimentId: experiment.experiment_id,
        head: { plan_revision_id: head.plan_revision_id, compilation_status: head.compilation_status }, approval: view.approval,
        approvalId: batch.revoked.approval?.approval_id ?? null, approvedByReader: batch.revoked.approval?.actor_user_id === input.actorUserId,
        paused: view.dispatch_control.state === "PAUSED", candidates, dispatchable, inFlight, runBudget, selectedCommand: null,
        ...(continuation ? { continuation } : {}) }));
    }
    if (input.batchOn || input.cancelOn) {
      actions.push(cancelAffordance({ contextRevision: common.contextRevision, cancelEnabled: input.cancelOn, runtime: head.runtime,
        selectedCommand: selectedView?.command ? { command_id: selectedView.command.command_id, state: selectedView.command.state, run_id: selectedView.command.run_id } : null }));
    }
    const selected: AiNativeExperimentSelected = {
      experiment_id: experiment.experiment_id, plan_revision_id: head.plan_revision_id, ...(selectedView ? { node_id: selectedView.node_id } : {}),
      selection_source: facts.explicit ? "EXPLICIT" : "LATEST_EXPERIMENT", selection_absence: facts.absence,
    };
    const attention: AiNativePendingAttention[] = view.attention.length > 0 ? [{ kind: "EXPERIMENT", ref: experiment.experiment_id }] : [];
    return { axes, actions, selected, attention };
  }
}
