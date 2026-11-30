/**
 * S6-B1 · the database reads behind a batch view (DX-181…DX-184), shared by
 * the experiment detail (route 3), `experiments.read`, the snapshot axis and
 * S6-B2: a revision's nodes with their own (or carried) commands, the sent
 * flags, the newest reuse checks, the head approval's effectiveness with its
 * revocation, the dispatch control, and the derived node views, counts,
 * task state and attention. One unit of work, scope-only; nothing written.
 *
 * What it never does: call upstream, re-map a native status, count a reused
 * run as a new run, or carry a Portal user.
 */

import type { AiNativeApprovalAxis, AiNativeCommandState, AiNativePlanDerived } from "../session.contract";
import {
  approvalEffectiveWithRevocation,
  attentionOfNodes,
  countsOfNodes,
  dispatchControlOf,
  experimentTaskState,
  isBatchSpec,
  nodeStateOfBatch,
  toNodeView,
  toPublicNode,
  verificationOf,
} from "./batch.logic";
import type { ParentNodeFacts } from "./batch-compiler";
import type { AiNativeCommandSummary, AiNativeDispatchControl, AiNativeExperimentCounts, AiNativeExperimentTaskStateValue, AiNativeNodeAttention, AiNativeNodeView } from "./experiments.contract";
import { effectiveCommandState, isTerminalCommandState, latestStateOf, toCommandSummary } from "./experiments.logic";
import type { AiNativeExperimentsTx, ApprovalRow, CommandRow, CommandStateRow, PlanNodeRow, PlanRevisionRow, ReuseVerificationRow } from "./experiments.store";

export interface BatchNodeFacts {
  nodes: PlanNodeRow[];
  /** The command each node reads (own for EXECUTE, the origin's for CARRIED), by node id. */
  commandOfNode: Map<string, CommandRow>;
  states: CommandStateRow[];
  sent: Set<string>;
  verifications: ReuseVerificationRow[];
}

/** The node id whose command a node reads: its own (EXECUTE) or its origin's (CARRIED); null otherwise. */
export function commandNodeIdOf(node: Pick<PlanNodeRow, "node_id" | "disposition" | "carried_from_node_id">): string | null {
  if (node.disposition === "EXECUTE") return node.node_id;
  if (node.disposition === "CARRIED") return node.carried_from_node_id;
  return null;
}

/** The nodes, commands, states, sent flags and newest reuse checks of one revision. */
export async function readBatchNodeFacts(tx: AiNativeExperimentsTx, plan: PlanRevisionRow): Promise<BatchNodeFacts> {
  const nodes = (await tx.planNodes([plan.plan_revision_id])).sort((l, r) => l.dispatch_order - r.dispatch_order);
  const ids = [...new Set(nodes.map(commandNodeIdOf).filter((id): id is string => id !== null))];
  const commands = ids.length > 0 ? await tx.commandsOfNodes(ids) : [];
  const byOrigin = new Map(commands.map((row) => [row.node_id, row]));
  const commandOfNode = new Map<string, CommandRow>();
  for (const node of nodes) {
    const origin = commandNodeIdOf(node);
    const command = origin ? byOrigin.get(origin) : undefined;
    if (command) commandOfNode.set(node.node_id, command);
  }
  const commandIds = commands.map((row) => row.command_id);
  const states = commandIds.length > 0 ? await tx.commandStates(commandIds) : [];
  const sent = new Set(commandIds.length > 0 ? await tx.sentCommandIds(commandIds) : []);
  const pairs = nodes.filter((node) => node.reuse_run_id !== null).map((node) => ({ run_id: node.reuse_run_id as string, requested_spec_digest: node.requested_spec_digest }));
  const verifications = pairs.length > 0 ? await tx.latestReuseVerifications(plan.workspace_id, pairs) : [];
  return { nodes, commandOfNode, states, sent, verifications };
}

/** The parent facts the copy path (steer / remaining) derives from: effective command states and sent flags. */
export function parentFactsOf(facts: BatchNodeFacts, nowUtcMs: number): ParentNodeFacts[] {
  return facts.nodes.map((node) => {
    const command = facts.commandOfNode.get(node.node_id) ?? null;
    const latest = command ? latestStateOf(command.command_id, facts.states) : null;
    return {
      node: { ...node, carried_from_command_id: node.carried_from_command_id ?? null },
      command: command && latest
        ? { command_id: command.command_id, state: effectiveCommandState(command, latest, nowUtcMs), reason_code: latest.reason_code, sent: facts.sent.has(command.command_id) }
        : null,
    };
  });
}

/** DX-142 widened ([SUY RA]): CLOSED when every EXECUTE / CARRIED node's command is terminal (SKIPPED / REUSE never hold it open). */
export function batchPlanDerived(plan: PlanRevisionRow, headSeq: number, facts: BatchNodeFacts, nowUtcMs: number): AiNativePlanDerived {
  if (plan.seq < headSeq) return "SUPERSEDED";
  const held = facts.nodes.filter((node) => node.disposition === "EXECUTE" || node.disposition === "CARRIED");
  if (held.length === 0) return "CURRENT";
  const terminal = held.every((node) => {
    const command = facts.commandOfNode.get(node.node_id);
    const latest = command ? latestStateOf(command.command_id, facts.states) : null;
    return command && latest ? isTerminalCommandState(effectiveCommandState(command, latest, nowUtcMs) as AiNativeCommandState) : false;
  });
  return terminal ? "CLOSED" : "CURRENT";
}

export interface BatchView {
  views: AiNativeNodeView[];
  counts: AiNativeExperimentCounts;
  approval: AiNativeApprovalAxis;
  dispatch_control: AiNativeDispatchControl;
  task_state: AiNativeExperimentTaskStateValue | null;
  task_reason_code: string | null;
  attention: AiNativeNodeAttention[];
}

/** DX-181…DX-184 over one revision (the head): node views, counts, task state and attention. */
export function batchViewOf(input: {
  plan: PlanRevisionRow;
  facts: BatchNodeFacts;
  approval: ApprovalRow | null;
  revokedAtUtcMs: number | null;
  controls: ReadonlyArray<{ seq: number; control: "PAUSE_DISPATCH" | "RESUME_DISPATCH" }>;
  nowUtcMs: number;
}): BatchView {
  const { plan, facts, nowUtcMs } = input;
  const batch = isBatchSpec(plan.spec);
  const approval: AiNativeApprovalAxis = input.approval ? approvalEffectiveWithRevocation(input.approval, nowUtcMs, input.revokedAtUtcMs) : "NONE";
  const dispatch_control = dispatchControlOf(input.controls);
  const paused = dispatch_control.state === "PAUSED";
  const views = facts.nodes.map((node) => {
    const command = facts.commandOfNode.get(node.node_id) ?? null;
    const summary: AiNativeCommandSummary | null = command ? toCommandSummary({ command, states: facts.states, nowUtcMs }) : null;
    const state = nodeStateOfBatch({ node, command: summary, sent: command ? facts.sent.has(command.command_id) : false,
      verification: verificationOf(node, facts.verifications), approval, paused });
    return toNodeView(toPublicNode(node, batch, facts.verifications), state, summary);
  });
  const task = experimentTaskState({ compilation_status: plan.compilation_status, approval, paused, nodes: views });
  return { views, counts: countsOfNodes(views.map((view) => view.state)), approval, dispatch_control, ...task, attention: attentionOfNodes(views) };
}

/** The head approval of a revision and the time it was revoked (null when not revoked). */
export async function approvalWithRevocation(tx: AiNativeExperimentsTx, planRevisionId: string): Promise<{ approval: ApprovalRow | null; revokedAtUtcMs: number | null }> {
  const approval = await tx.approvalOfPlanRevision(planRevisionId);
  if (!approval) return { approval: null, revokedAtUtcMs: null };
  const revocation = (await tx.revocationsOfApprovals([approval.approval_id]))[0] ?? null;
  return { approval, revokedAtUtcMs: revocation?.at_utc_ms ?? null };
}
