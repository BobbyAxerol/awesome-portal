/**
 * S6-B1 · pure read model of a batch (S6_COMMON DX-178…DX-184): approval
 * effectiveness with revocation, the experiment dispatch control, node
 * states (derived, never stored), the counts that sum to planned, the
 * session run budget (reserved + charged, derived from rows), the derived
 * experiment task state, the attention list and the default selected node.
 * Shared with S6-B2 (route 12, controls, revoke) and the snapshot axis.
 *
 * What it never does: write, re-map a native run status, report a run that
 * no upstream receipt linked, add a count to another budget, or carry a
 * Portal user.
 */

import type { AiNativeActionId, AiNativeApprovalAxis, AiNativeApprovalEffective, AiNativeNodeState } from "../session.contract";
import { OWN_GATE_REASONS, batchComparisons, batchInterpretationLimits, BATCH_STOP_POLICY, reuseReason } from "./batch-compiler";
import type {
  AiNativeBatchSpec,
  AiNativeCommandSummary,
  AiNativeDispatchControl,
  AiNativeExperimentCounts,
  AiNativeExperimentTaskStateValue,
  AiNativeNodeAttention,
  AiNativeNodeView,
  AiNativePlanNode,
  AiNativePlanRevision,
  AiNativeReuseVerification,
  AiNativeRunBudget,
} from "./experiments.contract";
import type { ApprovalRow, ExperimentControlRow, PlanNodeRow, PlanRevisionRow, ReuseVerificationRow, RunBudgetFacts } from "./experiments.store";

/** DX-179: REVOKED takes precedence over EXPIRED when the revocation came first; otherwise the S5 expiry rule. */
export function approvalEffectiveWithRevocation(row: Pick<ApprovalRow, "expires_at_utc_ms">, nowUtcMs: number, revokedAtUtcMs: number | null): AiNativeApprovalEffective {
  if (revokedAtUtcMs !== null && revokedAtUtcMs < row.expires_at_utc_ms) return "REVOKED";
  return nowUtcMs < row.expires_at_utc_ms ? "VALID" : "EXPIRED";
}

/** DX-178: ACTIVE before any control; otherwise the newest control decides. */
export function dispatchControlOf(controls: readonly Pick<ExperimentControlRow, "seq" | "control">[]): AiNativeDispatchControl {
  const latest = [...controls].sort((l, r) => r.seq - l.seq)[0];
  return latest ? { state: latest.control === "PAUSE_DISPATCH" ? "PAUSED" : "ACTIVE", seq: latest.seq } : { state: "ACTIVE", seq: 0 };
}

export function isBatchSpec(spec: PlanRevisionRow["spec"]): spec is AiNativeBatchSpec {
  return typeof spec === "object" && spec !== null && (spec as { kind?: unknown }).kind === "FIXED_WINDOW_BATCH";
}

export function toReuseVerification(row: ReuseVerificationRow): AiNativeReuseVerification {
  return { verification_id: row.verification_id, run_id: row.run_id, outcome: row.outcome, basis: "REQUESTED_SPEC_DIGEST", native: row.native,
    checked_at_utc_ms: row.checked_at_utc_ms };
}

/** The newest verification of a REUSE node (by reused run and the node's digest), or null. */
export function verificationOf(node: Pick<PlanNodeRow, "reuse_run_id" | "requested_spec_digest">, verifications: readonly ReuseVerificationRow[]): ReuseVerificationRow | null {
  if (node.reuse_run_id === null) return null;
  return [...verifications].filter((row) => row.run_id === node.reuse_run_id && row.expected_requested_spec_digest === node.requested_spec_digest)
    .sort((l, r) => r.checked_at_utc_ms - l.checked_at_utc_ms || (r.verification_id > l.verification_id ? 1 : -1))[0] ?? null;
}

/** The public node: S5 fields, plus the batch fields when the revision is a batch. */
export function toPublicNode(node: PlanNodeRow, batch: boolean, verifications: readonly ReuseVerificationRow[]): AiNativePlanNode {
  const base = {
    node_id: node.node_id, node_key: node.node_key, operation: node.operation, profile_id: node.profile_id as AiNativePlanNode["profile_id"],
    requested_spec: node.requested_spec as AiNativePlanNode["requested_spec"], requested_spec_digest: node.requested_spec_digest, node_manifest_digest: node.node_manifest_digest,
  };
  if (!batch) return base;
  const verification = verificationOf(node, verifications);
  return {
    ...base,
    config_key: node.config_key,
    window_key: node.window_key,
    disposition: node.disposition,
    dispatch_order: node.dispatch_order,
    reuse: node.reuse_run_id !== null && verification ? { run_id: node.reuse_run_id, verification: toReuseVerification(verification) } : null,
    carried_from: node.carried_from_node_id !== null && node.carried_from_plan_revision_id && node.carried_from_command_id
      ? { plan_revision_id: node.carried_from_plan_revision_id, node_id: node.carried_from_node_id, command_id: node.carried_from_command_id } : null,
    skip_reason: node.skip_reason,
    deliberate_rerun_of_run_id: node.deliberate_rerun_of_run_id,
  };
}

/** The batch-only fields of a plan revision, derived from its stored nodes on read (DX-169). */
export function batchRevisionExtras(row: PlanRevisionRow, nodes: readonly PlanNodeRow[]): Pick<AiNativePlanRevision, "comparisons" | "stop_policy" | "interpretation_limits"> | null {
  if (!isBatchSpec(row.spec)) return null;
  const own = nodes.filter((node) => node.plan_revision_id === row.plan_revision_id);
  return {
    comparisons: row.compilation_status === "DRAFT" ? null : batchComparisons(row.spec, own.map((node) => ({ node_key: node.node_key, requested_spec: node.requested_spec as never }))),
    stop_policy: BATCH_STOP_POLICY,
    interpretation_limits: batchInterpretationLimits(own),
  };
}

const PLANNED_REASON: Record<string, string> = {
  APPROVAL_EXPIRED: "REMAINING_SCOPE_APPROVAL_EXPIRED",
  APPROVAL_REVOKED: "REMAINING_SCOPE_APPROVAL_REVOKED",
  DISPATCH_PAUSED: "DISPATCH_PAUSED",
  PLAN_SUPERSEDED: "PLAN_SUPERSEDED",
};

export interface NodeStateInput {
  node: Pick<PlanNodeRow, "disposition" | "skip_reason" | "reuse_run_id" | "requested_spec_digest">;
  /** The node's own command (EXECUTE) or the command it keeps (CARRIED), as summarised; null when none. */
  command: AiNativeCommandSummary | null;
  /** Whether that command ever sent an attempt. */
  sent: boolean;
  verification: Pick<ReuseVerificationRow, "outcome"> | null;
  approval: AiNativeApprovalAxis;
  paused: boolean;
}

/**
 * DX-181: REUSE → REUSED when VERIFIED, else PLANNED with the verification
 * reason; SKIPPED → SKIPPED; CARRIED → its command's state; EXECUTE without
 * a command → READY while the approval is VALID and dispatch not paused,
 * else PLANNED (`REMAINING_SCOPE_APPROVAL_EXPIRED` / `_REVOKED`, C05); an
 * EXECUTE node settled by our own gate with nothing sent reads PLANNED with
 * that gate's reason (re-plannable); otherwise the command state.
 */
export function nodeStateOfBatch(input: NodeStateInput): { state: AiNativeNodeState; reason_code: string | null } {
  const { node, command } = input;
  if (node.disposition === "REUSE") {
    const reason = reuseReason(input.verification?.outcome ?? null);
    return reason ? { state: "PLANNED", reason_code: reason } : { state: "REUSED", reason_code: null };
  }
  if (node.disposition === "SKIPPED") return { state: "SKIPPED", reason_code: node.skip_reason };
  if (node.disposition === "CARRIED") {
    return command ? { state: command.state, reason_code: command.reason_code ?? "CARRIED_FROM_PARENT" } : { state: "PLANNED", reason_code: "CARRIED_FROM_PARENT" };
  }
  if (command && command.state === "FAILED_BEFORE_ADMISSION" && !input.sent && command.reason_code !== null && OWN_GATE_REASONS.has(command.reason_code)) {
    return { state: "PLANNED", reason_code: PLANNED_REASON[command.reason_code] ?? command.reason_code };
  }
  if (command) return { state: command.state, reason_code: command.reason_code };
  if (input.approval === "VALID") return input.paused ? { state: "PLANNED", reason_code: "DISPATCH_PAUSED" } : { state: "READY", reason_code: null };
  if (input.approval === "EXPIRED") return { state: "PLANNED", reason_code: "REMAINING_SCOPE_APPROVAL_EXPIRED" };
  if (input.approval === "REVOKED") return { state: "PLANNED", reason_code: "REMAINING_SCOPE_APPROVAL_REVOKED" };
  return { state: "PLANNED", reason_code: null };
}

export function toNodeView(publicNode: AiNativePlanNode, state: { state: AiNativeNodeState; reason_code: string | null }, command: AiNativeCommandSummary | null): AiNativeNodeView {
  return { ...publicNode, state: state.state, reason_code: state.reason_code, command };
}

/** DX-181: the seven parts sum to planned (D-13). */
export function countsOfNodes(states: readonly AiNativeNodeState[]): AiNativeExperimentCounts {
  const count = (...names: AiNativeNodeState[]) => states.filter((state) => names.includes(state)).length;
  return {
    planned_nodes: states.length,
    reused_nodes: count("REUSED"),
    admitted_new_runs: count("ADMITTED"),
    not_started_nodes: count("PLANNED", "READY", "WAITING_RESOURCE"),
    skipped_nodes: count("SKIPPED"),
    unresolved_nodes: count("DISPATCHING", "OUTCOME_UNKNOWN", "RUN_LINK_MISMATCH"),
    failed_nodes: count("FAILED_BEFORE_ADMISSION"),
  };
}

const TERMINAL_NODE: ReadonlySet<AiNativeNodeState> = new Set(["ADMITTED", "FAILED_BEFORE_ADMISSION", "RUN_LINK_MISMATCH", "REUSED", "SKIPPED"]);

/** DX-183: RUNNING, PAUSED, WAITING_APPROVAL, WAITING_RESOURCE, COMPLETED, else null (first that applies). Never written to the agent task. */
export function experimentTaskState(input: { compilation_status: PlanRevisionRow["compilation_status"] | null; approval: AiNativeApprovalAxis; paused: boolean;
  nodes: ReadonlyArray<{ state: AiNativeNodeState; reason_code: string | null }> }): { task_state: AiNativeExperimentTaskStateValue | null; task_reason_code: string | null } {
  const { nodes } = input;
  if (input.compilation_status === null || input.compilation_status === "DRAFT") return { task_state: null, task_reason_code: null };
  if (nodes.some((node) => node.state === "DISPATCHING")) return { task_state: "RUNNING", task_reason_code: null };
  if (input.paused && input.approval !== "NONE") return { task_state: "PAUSED", task_reason_code: "DISPATCH_PAUSED" };
  if (input.compilation_status === "READY_TO_APPROVE" && input.approval === "NONE") return { task_state: "WAITING_APPROVAL", task_reason_code: null };
  const remaining = nodes.find((node) => node.state === "PLANNED" && (node.reason_code === "REMAINING_SCOPE_APPROVAL_EXPIRED" || node.reason_code === "REMAINING_SCOPE_APPROVAL_REVOKED"));
  if (remaining) return { task_state: "WAITING_APPROVAL", task_reason_code: remaining.reason_code };
  const waiting = nodes.find((node) => node.state === "WAITING_RESOURCE" || (node.state === "READY" && node.reason_code !== null && node.reason_code.startsWith("PACING_")));
  if (waiting) return { task_state: "WAITING_RESOURCE", task_reason_code: waiting.reason_code };
  if (input.approval !== "NONE" && nodes.length > 0 && nodes.every((node) => TERMINAL_NODE.has(node.state))) return { task_state: "COMPLETED", task_reason_code: null };
  return { task_state: null, task_reason_code: null };
}

/** DX-184: nodes needing attention and the actions that answer them (hints only). */
export function attentionOfNodes(views: readonly AiNativeNodeView[]): AiNativeNodeAttention[] {
  const out: AiNativeNodeAttention[] = [];
  for (const view of [...views].sort((l, r) => (l.dispatch_order ?? 1) - (r.dispatch_order ?? 1))) {
    let next: AiNativeActionId[] | null = null;
    switch (view.state) {
      case "OUTCOME_UNKNOWN": next = ["commands.reconcile", "navigation.resolve"]; break;
      case "RUN_LINK_MISMATCH": next = ["navigation.resolve"]; break;
      case "WAITING_RESOURCE": next = ["commands.retry_dispatch"]; break;
      case "FAILED_BEFORE_ADMISSION": next = view.command?.next_action_ids ?? ["experiments.prepare"]; break;
      case "READY": if (view.reason_code?.startsWith("PACING_")) next = ["experiments.dispatch_remaining"]; break;
      case "PLANNED":
        if (view.reason_code === "DISPATCH_PAUSED" && view.command === null) next = ["experiments.resume_dispatch"];
        else if (view.reason_code !== null && /^(REMAINING_SCOPE_|PLAN_SUPERSEDED|DISPATCH_PAUSED)/.test(view.reason_code)) next = ["experiments.review_remaining"];
        else if (view.reason_code !== null && (view.reason_code.startsWith("REUSE_") || view.reason_code === "NOT_VERIFIED_FIXTURE")) next = ["experiments.steer", "experiments.prepare"];
        break;
      default: break;
    }
    if (next) out.push({ node_id: view.node_id, reason_code: view.reason_code ?? view.state, next_action_ids: next.slice(0, 8) });
  }
  return out.slice(0, 9);
}

/** DX-184 [SUY RA]: the first node needing attention, else the first EXECUTE node in dispatch order, else the first node. */
export function defaultSelectedNode(views: readonly AiNativeNodeView[]): AiNativeNodeView | null {
  const ordered = [...views].sort((l, r) => (l.dispatch_order ?? 1) - (r.dispatch_order ?? 1));
  const attention = attentionOfNodes(ordered)[0];
  if (attention) return ordered.find((view) => view.node_id === attention.node_id) ?? null;
  return ordered.find((view) => (view.disposition ?? "EXECUTE") === "EXECUTE") ?? ordered[0] ?? null;
}

/**
 * DX-182 (c): reserved = EXECUTE nodes of VALID head approvals with nothing
 * sent (no command, or a READY / WAITING_RESOURCE command never sent);
 * charged = commands with a sent attempt except FAILED_BEFORE_ADMISSION.
 * Both derived from rows, so a release is idempotent (UXB-T091).
 */
export function runBudgetOf(facts: RunBudgetFacts, nowUtcMs: number, limit: number): AiNativeRunBudget {
  let reserved = 0;
  for (const approval of facts.approvals) {
    if (!approval.is_head || approvalEffectiveWithRevocation(approval, nowUtcMs, approval.revoked_at_utc_ms) !== "VALID") continue;
    for (const nodeId of approval.executable_node_ids) {
      const command = facts.commands.find((row) => row.node_id === nodeId);
      if (!command || (!command.sent && (command.latest_state === "READY" || command.latest_state === "WAITING_RESOURCE"))) reserved += 1;
    }
  }
  const charged = facts.commands.filter((row) => row.sent && row.latest_state !== "FAILED_BEFORE_ADMISSION").length;
  return { reserved: Math.min(reserved, 1_000), charged: Math.min(charged, 1_000), limit };
}

/**
 * DX-170: the alpha version a REUSE node's run must carry: the config's
 * registered AlphaVersion, else the requested spec's alpha binding, else the
 * literal `WORKSPACE_REVISION` (a workspace revision is never an exact
 * registered run, so the check reads NOT_EXACT).
 */
export function alphaVersionOfNode(spec: Pick<AiNativeBatchSpec, "configs">, node: { config_key: string | null; requested_spec: unknown }): string {
  const config = spec.configs.find((row) => row.config_key === node.config_key);
  if (config?.source.kind === "REGISTERED_ALPHA_VERSION") return config.source.alpha_version_id;
  const binding = (node.requested_spec as { alpha_binding?: { alpha_version_id?: unknown } | null } | null)?.alpha_binding;
  return typeof binding?.alpha_version_id === "string" && binding.alpha_version_id.length > 0 ? binding.alpha_version_id.slice(0, 191) : "WORKSPACE_REVISION";
}
