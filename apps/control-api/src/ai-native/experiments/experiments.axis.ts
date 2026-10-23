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
 */

import { Inject, Injectable } from "@nestjs/common";

import { AiNativeClock } from "../clock";
import type { AiNativeActionAffordance, AiNativeApprovalAxis, AiNativeCommandState, AiNativePlanCompilationStatus } from "../session.contract";
import { AI_NATIVE_EXPERIMENT_LIMITS, AI_NATIVE_PROBE_PROFILE_ID } from "./experiments.contract";
import { approvalEffective, latestStateOf, nodeStateOf, planDerived, toCommandSummary } from "./experiments.logic";
import type { AiNativeExperimentAxes, AiNativeExperimentAxisReader } from "./experiments.ports";
import { AiNativeExperimentsService } from "./experiments.service";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore } from "./experiments.store";

export interface ExperimentAffordanceInput {
  contextRevision: number;
  dispatchEnabled: boolean;
  missingFlags: readonly string[];
  experimentId: string | null;
  plan: { plan_revision_id: string; compilation_status: AiNativePlanCompilationStatus; missing: number; refusals: number; superseded: boolean } | null;
  approval: AiNativeApprovalAxis;
  allowance: { used: number; limit: number } | null;
  command: { command_id: string; state: AiNativeCommandState; lease_live: boolean; retry_after_passed: boolean; run_id: string | null } | null;
}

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
  const approveGate = !input.dispatchEnabled ? off("AI_NATIVE_REASON_FLAG_OFF", "dispatch is not enabled in this deployment")
    : input.experimentId === null || plan === null ? off("AI_NATIVE_REASON_NO_EXPERIMENT", "no plan to approve · prepare an experiment first")
      : plan.superseded ? off("AI_NATIVE_REASON_PLAN_SUPERSEDED", "a newer plan revision exists")
        : input.approval === "VALID" ? off("AI_NATIVE_REASON_APPROVAL_VALID", "this exact plan is already approved")
          : input.approval !== "NONE" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED", `approval ${input.approval} · recompile to approve again`)
            : plan.compilation_status !== "READY_TO_APPROVE"
              ? off("AI_NATIVE_REASON_PLAN_INCOMPLETE", plan.compilation_status === "DRAFT"
                ? "DRAFT · Check plan compiles it on your session"
                : `INCOMPLETE · ${plan.missing} missing · ${plan.refusals} refused`)
              : input.missingFlags.length > 0 ? off("AI_NATIVE_REASON_DEPENDENCY_REQUIRED", `QuantBT run admission is off · ${input.missingFlags.join(", ")}`)
                : exhausted ? off("AI_NATIVE_REASON_PROBE_ALLOWANCE_EXHAUSTED", allowanceText)
                  : none;
  rows.push({ ...base, action_id: "experiments.approve", target_ref: plan?.plan_revision_id ?? null, ...approveGate, approval_requirement: "APPROVAL",
    effect_class: "APPROVE_DISPATCH", required_inputs: ["plan_revision_id", "execution_manifest_digest", "node_ids", "consent", "idempotency_key"],
    cost_summary: `1 new QuantBT run · ${AI_NATIVE_PROBE_PROFILE_ID} · ${allowanceText}`.slice(0, 240) });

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
          : input.approval !== "VALID" ? off("AI_NATIVE_REASON_APPROVAL_EXPIRED", `approval ${input.approval}`)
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

const PLACEHOLDER: AiNativeExperimentAxes = { approval: "NONE", plan: null, node: null, run: null, evidence: "UNBOUND" };

@Injectable()
export class AiNativeExperimentAxis implements AiNativeExperimentAxisReader {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService,
      "enabled" | "dispatchEnabled" | "missingDependencyFlags" | "probeAllowanceLimit" | "runtime">,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
  ) {}

  async read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number) {
    if (!this.experiments.enabled()) return null;
    const now = this.clock.now();
    try {
      const facts = await this.store.withActor({ actorUserId, workspaceId }, "read", async (tx) => {
        const experiment = await tx.latestExperimentOfSession(workspaceId, sessionId);
        const used = await tx.sessionProbeUsage(workspaceId, sessionId);
        if (!experiment) return { experiment: null, used } as const;
        const head = await tx.headPlanRevision(experiment.experiment_id);
        const nodes = head ? await tx.planNodes([head.plan_revision_id]) : [];
        const approval = head ? await tx.approvalOfPlanRevision(head.plan_revision_id) : null;
        const command = nodes[0] ? await tx.commandOfNode(nodes[0].node_id) : null;
        const states = command ? await tx.commandStates([command.command_id]) : [];
        const reconciles = command ? await tx.reconcilesOfCommand(command.command_id, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax) : [];
        return { experiment, used, head, nodes, approval, command, states, reconciles } as const;
      });
      const allowance = { used: facts.used, limit: this.experiments.probeAllowanceLimit() };
      const common = { contextRevision, dispatchEnabled: this.experiments.dispatchEnabled(), missingFlags: this.experiments.missingDependencyFlags(), allowance };
      if (!facts.experiment) {
        return { axes: PLACEHOLDER, actions: experimentAffordances({ ...common, experimentId: null, plan: null, approval: "NONE", command: null }) };
      }
      const { experiment, head, nodes, approval, command, states, reconciles } = facts;
      const latest = command ? latestStateOf(command.command_id, states) : null;
      // B1-F1 (FND-1): one rule with routes 7–9 — state, run id and link_verified come from toCommandSummary (reconcile receipts included).
      const summary = command && latest ? toCommandSummary({ command, states, reconciles, nowUtcMs: now }) : null;
      const state = summary?.state ?? null;
      const runId = summary?.run_id ?? null;
      const approvalAxis: AiNativeApprovalAxis = approval ? approvalEffective(approval, now) : "NONE";
      const node = nodes[0] ?? null;
      const axes: AiNativeExperimentAxes = {
        approval: approvalAxis,
        plan: head ? { experiment_id: experiment.experiment_id, plan_revision_id: head.plan_revision_id, seq: head.seq, compilation_status: head.compilation_status,
          derived: planDerived(head, head.seq, state) } : null,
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
      });
      return { axes, actions };
    } catch {
      // The snapshot never fails because the experiments store is unavailable; the placeholders stay.
      return null;
    }
  }
}
