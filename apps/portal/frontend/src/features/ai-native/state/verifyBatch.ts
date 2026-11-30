/**
 * AI Native Loop — screen 04 Verify with QuantBT, batch half (S6-A1; spec
 * `docs/screens/04_verify_with_quantbt.md` §3 A2, A3, A6, A7, §4, §5 rows
 * `Cheapest check only / first`, `Review remaining work`, `Run the rest`,
 * §8.3 views `agent` / `recover`, §8.4 verbatim, §9; S6_COMMON DX-166…DX-187;
 * lead answers Q-01, Q-05, Q-06, Q-07).
 *
 * The selectors extend `verify.ts`, they do not fork it: a batch head picks
 * one business state for the header, the CTA, the chip and the Next line
 * (`batchView`), and the selected node picks one for the stage chips and
 * QuantBT Results (`nodeView`, which falls back to the S5 command views).
 * Every fact comes from the experiment read (head nodes, counts, approvals,
 * pacing, revocations, cancels), the plan, the snapshot (selection,
 * affordances) and the command reads. One node is dispatched per user
 * request (Q-01): nothing here schedules, retries or continues a batch.
 *
 * What this file never does: add the counts, the run budget and the approval
 * allowance into one number; show a queue position (`NOT_PUBLISHED · BR-12`);
 * call the AI-side pacing fair; say that a batch continues by itself; mint a
 * run id or read one from anywhere but a server answer; format a number.
 */

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import { NOT_MODIFIED, type Revalidated } from "../api/aiNativeClient";
import { experimentsApi } from "../api/experimentsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  AiNativeApproval,
  AiNativeApprovalRevocation,
  AiNativeBatchSpec,
  AiNativeCommandRead,
  AiNativeCommandState,
  AiNativeCommandSummary,
  AiNativeControlReceipt,
  AiNativeDispatchRemainingResult,
  AiNativeExperimentCounts,
  AiNativeExperimentDetail,
  AiNativeNodeView,
  AiNativePlanRevision,
  AiNativePreviewPins,
  AiNativeReconcileReceipt,
  AiNativeRevokeReceipt,
  AiNativeRunCancelReceipt,
  SessionSnapshot,
} from "../api/types";
import type { ChipTone } from "./axes";
import { pinsText } from "./drafts";
import {
  COUNTS_TITLE,
  commandView,
  COMPUTE_WAIT_REASONS, // W2A
  INTENT_LABEL,
  isBatchSpec,
  keepPolling,
  nativeField,
  NEXT,
  planRefused, // S12-P7 (DX-335)
  refusedReason, // S12-P7 (DX-335)
  readOptions,
  resultRows,
  runLabel,
  runStatus,
  UNSUPPORTED_COMMAND, // S10-A1 (F13-02)
  utcTime,
  type ResultRow,
  type VerifyView,
} from "./verify";

/* ------------------------------------------------------------------ copy */

export const CTA_APPROVE_BATCH = "Approve batch";
export const CTA_BATCH_APPROVED = "Batch approved";
export const CTA_REVIEW_REMAINING = "Review remaining work";
export const CTA_RUN_REST = "Run the rest";
export const STEER_ONLY = "Cheapest check only";
export const STEER_FIRST = "Cheapest check first";
/** Hi-fi `recover` rev 2 title, verbatim. */
export const APPROVE_BATCH_TITLE = "one approval · bound to the plan digest and budget · returns a dispatch intent, not a run";
/** D-5 [SUY RA]: the hi-fi names a parity node; S6 has none, so the cheapest compute node runs. */
export const STEER_ONLY_TITLE = "runs the cheapest node only · the rest waits · a new revision asks a new approval";
/** [SUY RA]: the hi-fi names `A on w1`; the cheapest node comes from the server (CHEAPEST_BY_WINDOW_SPAN). */
export const STEER_FIRST_TITLE = "reorders the batch · the cheapest node dispatches first, the other new runs wait · a new revision with its own digest, not an edit after approval";
/** [SUY RA]: `Run the rest` dispatches one node per click (Q-01); the title says so. */
export const RUN_REST_TITLE = "experiments.dispatch_remaining · one node per click · needs a valid approval on this revision · returns a dispatch intent, not a run";
export const NEXT_WAIT_WORKER = "Next: wait for a worker → 05 Read";
export const NEXT_REVIEW_REMAINING = "Next: Review remaining work → new approval → 05 Read";
/** [SUY RA]: an approved batch with nodes not started and nothing deferred. */
export const NEXT_RUN_REST = "Next: Run the rest · one node per click → 05 Read";
/** [SUY RA]: dispatch paused by the reader. */
export const NEXT_PAUSED = "Next: Resume dispatch, then Run the rest → 05 Read";
export const STAGE_WAITING = "run · approved · waiting for a worker · nothing submitted";
export const STAGE_INTENT = "run · 202 · dispatch intent · not a run · admission next";
export const WAITING_NOTHING = "waiting for resource · nothing submitted";
export const RESULTS_WAITING = "approved · waiting for a worker";
export const QUEUE_NOT_PUBLISHED = "NOT_PUBLISHED · BR-12";
export const REVOKE_LABEL = "Revoke approval"; // [SUY RA] Q-06
export const PIN_LABEL = "Pin Results"; // [SUY RA]
export const UNPIN_LABEL = "Unpin"; // [SUY RA]
/** [SUY RA] Q-05: the reason the upstream cancel receives from 04. */
export const CANCEL_REASON = "cancelled from 04 Verify with QuantBT";

/** S11-F2 (A 3.9): a count the experiment read did not publish (`counts` is optional in the contract) — never printed as 0. */
export const COUNT_NOT_PUBLISHED = "count not published";

/** `the <n> <noun>` from a published count, `the <noun> (count not published)` from none. */
export function countedPhrase(count: number | null, noun: string): string {
  return count === null ? `the ${noun} (${COUNT_NOT_PUBLISHED})` : `the ${count} ${noun}`;
}

/** `<n> not started` from a published count, `not started · count not published` from none. */
export function notStartedText(count: number | null): string {
  return count === null ? `not started · ${COUNT_NOT_PUBLISHED}` : `${count} not started`;
}

export function reviewRemainingTitle(notStarted: number | null): string {
  return `new plan revision for ${countedPhrase(notStarted, "not-started runs")} · asks a new approval · reused and admitted nodes keep their keys`;
}

export function blockedLine(notStarted: number | null): string {
  return notStarted === null ? `not-started runs are blocked · ${COUNT_NOT_PUBLISHED}` : `${notStarted} not started are blocked`;
}

/**
 * `serial on 1 heavy slot · <run_id> still active` [SUY RA]: the AI-side pacing
 * limit and what it observed, each already labelled (`runLabel`, or the node
 * and its state while no run is named yet).
 */
export function pacingLine(active: readonly string[], limit: number | null): string {
  return active.length > 0 ? `serial on ${limit ?? 1} heavy slot · ${active.join(" · ")} still active` : `serial on ${limit ?? 1} heavy slot · ${DISPATCH_IN_FLIGHT}`;
}

/** Route 12 409 with `details.active_run_ids: []` (S6-B2 DX 3): a dispatch is in flight before its run is linked [SUY RA]. */
export const DISPATCH_IN_FLIGHT = "a dispatch is still in flight · no run id yet";

/** Route 15 503 (S6-B2 DX 7): no answer from the run authority, nothing written [SUY RA]. */
export const CANCEL_UNKNOWN = "cancel outcome unknown · nothing was changed here · read Run Progress for the run state";

/** `Pinned to run <run_id> · <node label>` (05 spec `:46`). */
export function pinnedLine(runId: string, label: string, runtime: string | null): string {
  return `Pinned to run ${runLabel(runId, runtime)} · ${label}`;
}

/* --------------------------------------------------------------- shapes */

export function batchSpecOf(plan: AiNativePlanRevision | null): AiNativeBatchSpec | null {
  return plan && isBatchSpec(plan.spec) ? plan.spec : null;
}

export function isBatchPlan(plan: AiNativePlanRevision | null): boolean {
  return plan !== null && (plan.protocol.kind === "FIXED_WINDOW_BATCH" || isBatchSpec(plan.spec));
}

type NodeLike = Pick<AiNativeNodeView, "node_id" | "node_key"> & Partial<Pick<AiNativeNodeView, "config_key" | "window_key" | "disposition">>;

/** The node ids an approval names: the revision's EXECUTE nodes (a probe node reads EXECUTE by default). */
export function executeNodeIds(plan: AiNativePlanRevision): string[] {
  return plan.nodes.filter((node) => (node.disposition ?? "EXECUTE") === "EXECUTE").map((node) => node.node_id);
}

/** `a w1` from the node's config and window keys, else the node key verbatim. */
export function nodeLabel(node: NodeLike): string {
  return node.config_key && node.window_key ? `${node.config_key} ${node.window_key}` : node.node_key;
}

/** `a w1 · node 3 of 6` in the server's order. */
export function nodePosition(nodes: readonly NodeLike[], nodeId: string): string {
  const index = nodes.findIndex((node) => node.node_id === nodeId);
  const node = nodes[index];
  return node ? `${nodeLabel(node)} · node ${index + 1} of ${nodes.length}` : "node not in this revision";
}

/** S5 counts line plus the two additive parts, only when non-zero ([SUY RA wording], D-13). */
export function batchCountsLine(counts: Partial<AiNativeExperimentCounts> & Pick<AiNativeExperimentCounts, "planned_nodes" | "reused_nodes" | "admitted_new_runs" | "not_started_nodes" | "skipped_nodes">): string {
  const base = `planned ${counts.planned_nodes} · reused ${counts.reused_nodes} · admitted ${counts.admitted_new_runs} · not started ${counts.not_started_nodes} · skipped ${counts.skipped_nodes}`;
  const extra: string[] = [];
  if (counts.unresolved_nodes) extra.push(`unresolved ${counts.unresolved_nodes}`);
  if (counts.failed_nodes) extra.push(`failed ${counts.failed_nodes}`);
  return extra.length > 0 ? `${base} · ${extra.join(" · ")}` : base;
}

export function countsTitle(line: string): string {
  return `${line} · ${COUNTS_TITLE}`;
}

/** The node the steer made cheapest: the first EXECUTE node of a `STEER_CHEAPEST_*` revision (server order), else null. */
export function cheapestNodeId(plan: AiNativePlanRevision | null): string | null {
  const spec = batchSpecOf(plan);
  if (!plan || !spec?.derive_from || (spec.derive_from.mode !== "STEER_CHEAPEST_ONLY" && spec.derive_from.mode !== "STEER_CHEAPEST_FIRST")) return null;
  const ordered = [...plan.nodes].sort((left, right) => (left.dispatch_order ?? 0) - (right.dispatch_order ?? 0));
  return ordered.find((node) => (node.disposition ?? "EXECUTE") === "EXECUTE")?.node_id ?? null;
}

/* ------------------------------------------------------------ card lines */

/** What the batch keeps and changes, from its own spec (configs, reuse, data, windows). */
export function batchPlanLines(plan: AiNativePlanRevision): { keeps: string; changes: string } {
  const spec = batchSpecOf(plan);
  if (!spec) return { keeps: "not a batch", changes: "not a batch" };
  const baseline = spec.configs.find((config) => config.config_key === spec.baseline_config_key) ?? null;
  const reuseWindows = plan.nodes.filter((node) => node.disposition === "REUSE").map((node) => node.window_key ?? node.node_key);
  const keeps: string[] = [];
  if (baseline) keeps.push(`baseline ${baseline.config_key}${baseline.label ? ` · ${baseline.label}` : ""}`);
  else keeps.push("baseline NOT_DECLARED");
  if (reuseWindows.length > 0) keeps.push(`exact reuse on ${reuseWindows.join(" · ")} · no new run`);
  keeps.push(spec.data ? `${spec.data.dataset_id} · ${spec.data.symbol} ${spec.data.timeframe}` : "data NOT_RESOLVED");
  keeps.push(`fixed windows ${spec.window_sets.map((set) => set.window_key).join(" · ")} · no folds`);
  if (spec.random_seed !== null) keeps.push(`seed ${spec.random_seed}`);
  const candidates = spec.configs.filter((config) => config.config_key !== spec.baseline_config_key);
  const changes = candidates.map((config) => `${config.config_key}${config.label ? ` · ${config.label}` : ""} · ${pinsText(config.pins as AiNativePreviewPins)}`);
  return { keeps: keeps.join(" · "), changes: changes.length > 0 ? changes.join(" · ") : "no candidate config" };
}

function runs(n: number): string {
  return `${n} new ${n === 1 ? "run" : "runs"}`;
}

/** `4 new runs · 2 reused · fixed windows w1 · w2 · w3 · no folds · one trial each` (+ the pacing limit when a receipt published it). */
export function batchWillRun(plan: AiNativePlanRevision, pacingLimit: number | null): string {
  const spec = batchSpecOf(plan);
  const windows = spec ? spec.window_sets.map((set) => set.window_key).join(" · ") : "windows NOT_RESOLVED";
  return `${runs(plan.budget.new_runs)} · ${plan.budget.reused_runs} reused · fixed windows ${windows} · no folds · ${plan.budget.max_trials} trial each${pacingLimit !== null ? ` · serial on ${pacingLimit} heavy slot` : ""}`;
}

/** Plan budget as published: new runs, reused runs, trials (no CPU or memory estimate before preflight, D-15). */
export function planBudgetLine(plan: AiNativePlanRevision): string {
  return `${runs(plan.budget.new_runs)} · ${plan.budget.reused_runs} reused · ${plan.budget.max_trials} trial each`;
}

/** Per-window comparability in one line; CONFOUNDED never blocks approval (DX-169). */
export function comparabilityLine(plan: AiNativePlanRevision): { v: string; absent: boolean; confounded: boolean } {
  const rows = plan.comparisons ?? [];
  if (rows.length === 0) return { v: plan.comparability_absence_reason ?? "NOT_PUBLISHED", absent: true, confounded: false };
  const confounded = rows.some((row) => row.comparability.status === "CONFOUNDED");
  const v = rows.map((row) => `${row.window_key} ${row.comparability.status}`).join(" · ");
  return { v: confounded ? `${v} · approval still allowed · see Details` : v, absent: false, confounded };
}

/** The interpretation limits of the plan and its comparisons, de-duplicated, verbatim. */
export function interpretationLimits(plan: AiNativePlanRevision): string[] {
  const all = [...(plan.interpretation_limits ?? []), ...(plan.comparisons ?? []).flatMap((row) => row.comparability.interpretation_limits)];
  return all.filter((item, index) => all.indexOf(item) === index);
}

/** The plan in the C03 shape (Expand `plan JSON`): ids, protocol, nodes, stop policy, budget, digest. Presentation only. */
export function planJson(plan: AiNativePlanRevision): string {
  return JSON.stringify(
    {
      schema_version: plan.schema_version,
      plan_revision_id: plan.plan_revision_id,
      compilation_status: plan.compilation_status,
      protocol: plan.protocol,
      nodes: plan.nodes.map((node) => ({
        node_key: node.node_key,
        operation: node.operation,
        disposition: node.disposition ?? "EXECUTE",
        dispatch_order: node.dispatch_order ?? null,
        reuse_run_id: node.reuse?.run_id ?? null,
        carried_command_id: node.carried_from?.command_id ?? null,
        skip_reason: node.skip_reason ?? null,
      })),
      stop_policy: plan.stop_policy ?? null,
      budget: plan.budget,
      execution_manifest_digest: plan.execution_manifest_digest,
    },
    null,
    1,
  );
}

/* ------------------------------------------------------------ the views */

/** A node's own state: REUSE / SKIPPED / not started first, else the S5 command views. */
export type NodeView = VerifyView | "reused" | "skipped" | "planned" | "ready" | "waiting";

/* A READY command the server deferred: pacing, or (S6-B2 F1, lead 2026-10-23) an approve while dispatch is paused. Same `agent` waiting view, the reason verbatim; never a failure. */
const PACING = new Set(["PACING_RUN_ACTIVE", "PACING_STATUS_NOT_READABLE", "DISPATCH_PAUSED", /* W2A */ ...COMPUTE_WAIT_REASONS]);

export function nodeView(node: AiNativeNodeView | null, command: Pick<AiNativeCommandSummary, "state" | "reason_code"> | null): NodeView {
  if (node === null) return "cold";
  switch (node.state) {
    case "REUSED":
      return "reused";
    case "SKIPPED":
      return "skipped";
    case "PLANNED":
      return "planned";
    case "READY":
      if (command === null) return "ready";
      if (command.state === "READY" && command.reason_code !== null && PACING.has(command.reason_code)) return "waiting";
      return command.state === "READY" ? "intent" : commandView(command.state);
    case "WAITING_RESOURCE":
      return command && command.state === "WAITING_RESOURCE" ? "quota" : "waiting";
    default:
      return command ? commandView(command.state) : commandView(node.state);
  }
}

export type BatchView = VerifyView | "recover" | "revoked" | "paused" | "waiting" | "approved";

const COMMAND_VIEWS = new Set<NodeView>(["intent", "running", "quota", "unknown", "rejected", "mismatch", "unsupported"]); // S9-F12 (F12-A1-6): an unknown command state keeps its own view in a batch

/** The one business state of a batch head (header chip, CTA, Next line). */
export function batchView(input: {
  plan: AiNativePlanRevision | null;
  approval: Pick<AiNativeApproval, "effective"> | null;
  detail: Pick<AiNativeExperimentDetail, "counts" | "dispatch_control" | "task_state"> | null;
  selected: NodeView;
}): BatchView {
  const { plan, approval, detail } = input;
  if (plan === null) return "cold";
  if (plan.compilation_status === "DRAFT") return "draft";
  if (planRefused(plan)) return "refused"; // S12-P7 (DX-335): a compiled plan with refusals is refused, not incomplete
  if (plan.compilation_status === "INCOMPLETE") return "incomplete";
  if (approval === null) return "review";
  // S11-F2 (A 3.9): an unpublished count is not 0; an expired approval with an unknown remainder still asks a review (the server gates the action).
  const notStarted = detail?.counts?.not_started_nodes ?? null;
  if (approval.effective === "REVOKED") return "revoked";
  if (approval.effective === "EXPIRED" && (notStarted === null || notStarted > 0)) return "recover";
  if (detail?.dispatch_control?.state === "PAUSED") return "paused";
  if (detail?.task_state === "WAITING_RESOURCE" || input.selected === "waiting") return "waiting";
  if (COMMAND_VIEWS.has(input.selected)) return input.selected as BatchView;
  return "approved";
}

const BATCH_CHIP: Record<"recover" | "revoked" | "paused" | "waiting" | "approved", { label: string; tone: ChipTone; title: string }> = {
  recover: { label: "awaiting approval", tone: "gold", title: "last Activity row · approval expired · review remaining work" },
  revoked: { label: "approval revoked", tone: "gold", title: "last Activity row · approval revoked · review remaining work" }, // [SUY RA] label
  paused: { label: "dispatch paused", tone: "gold", title: "last Activity row · dispatch paused · runs already sent keep running" }, // [SUY RA] label
  waiting: { label: "waiting for resource", tone: "gold", title: "last Activity row · approved · nothing submitted" },
  approved: { label: "approved", tone: "teal", title: "last Activity row · batch approved · one node per click" },
};

export function batchChip(view: BatchView, fallback: (view: VerifyView) => { label: string; tone: ChipTone; title: string }): { label: string; tone: ChipTone; title: string } {
  return view in BATCH_CHIP ? BATCH_CHIP[view as keyof typeof BATCH_CHIP] : fallback(view as VerifyView);
}

export function batchNext(view: BatchView, node: NodeView): string {
  switch (view) {
    case "recover":
    case "revoked":
      return NEXT_REVIEW_REMAINING;
    case "waiting":
      return NEXT_WAIT_WORKER;
    case "paused":
      return NEXT_PAUSED;
    case "approved":
      return node === "ready" || node === "planned" ? NEXT_RUN_REST : node === "reused" ? NEXT_RUN_REST : NEXT.running;
    case "review":
      return NEXT.review;
    default:
      return (NEXT as Record<string, string>)[view] ?? NEXT.review;
  }
}

/** The header CTA of a batch head: one primary per selected scope (§8.1). */
export interface BatchCta {
  label: string;
  action: "APPROVE" | "COMPILE" | "REMAINING" | "NONE";
  actionId: "experiments.approve" | "experiments.prepare" | "experiments.review_remaining";
  title: string;
  enabled: boolean;
  reason: string | null;
}

export function batchCtaModel(input: {
  view: BatchView;
  plan: AiNativePlanRevision | null;
  approval: AiNativeApproval | null;
  notStarted: number | null; // S11-F2 (A 3.9)
  approveBlocked: string | null;
  remainingBlocked: string | null;
  compileBlocked: string | null;
  approving: boolean;
  compiling: boolean;
  remaining: boolean;
  incompleteReason: string;
  checkPlanTitle: string;
}): BatchCta {
  const { view, plan, approval } = input;
  switch (view) {
    case "draft": {
      const reason = input.compiling ? "checking the plan · one compile per click" : input.compileBlocked;
      return { label: "Check plan", action: "COMPILE", actionId: "experiments.prepare", title: input.checkPlanTitle, enabled: reason === null, reason };
    }
    case "incomplete":
      return { label: CTA_APPROVE_BATCH, action: "APPROVE", actionId: "experiments.approve", title: APPROVE_BATCH_TITLE, enabled: false, reason: input.incompleteReason };
    case "refused": // S12-P7 (DX-335)
      return { label: CTA_APPROVE_BATCH, action: "APPROVE", actionId: "experiments.approve", title: APPROVE_BATCH_TITLE, enabled: false, reason: plan ? refusedReason(plan) : "refused · nothing will run" };
    case "review": {
      const reason = input.approving ? "approving · one request per click" : input.approveBlocked;
      return { label: CTA_APPROVE_BATCH, action: "APPROVE", actionId: "experiments.approve", title: APPROVE_BATCH_TITLE, enabled: reason === null, reason };
    }
    case "recover":
    case "revoked": {
      const reason = input.remaining ? "preparing the remaining plan · one request per click" : input.remainingBlocked;
      return { label: CTA_REVIEW_REMAINING, action: "REMAINING", actionId: "experiments.review_remaining", title: reviewRemainingTitle(input.notStarted), enabled: reason === null, reason };
    }
    default: {
      const issued = approval ? utcTime(approval.issued_at_utc_ms) : "time not published";
      const until = approval ? utcTime(approval.expires_at_utc_ms) : "time not published";
      return {
        label: CTA_BATCH_APPROVED,
        action: "NONE",
        actionId: "experiments.approve",
        title: `${plan?.plan_revision_id ?? "no plan"} approved ${issued} · bound to the plan digest · effective ${approval?.effective ?? "NONE"} until ${until} · children start through admission`,
        enabled: false,
        reason: `approved ${issued} · ${approval?.effective ?? "NONE"} until ${until}`,
      };
    }
  }
}

/* ------------------------------------------------------- stage + results */

/** The `run` stage detail of a node a S5 view does not cover; null when the S5 chip applies. */
export function batchRunStage(input: {
  view: NodeView;
  node: AiNativeNodeView | null;
  runtime: string | null;
  notStarted: number | null; // S11-F2 (A 3.9)
  reconciled: AiNativeReconcileReceipt | null;
  runId: string | null;
  dispatched: AiNativeDispatchRemainingResult | null;
}): { label: string; tone: ChipTone; detail: string } | null {
  const { view, node, runtime } = input;
  if (node === null) return null;
  const label = nodeLabel(node);
  switch (view) {
    case "reused":
      return { label: "run · reused", tone: "green", detail: `run · ${label} · exact reuse of ${node.reuse ? runLabel(node.reuse.run_id, runtime) : "run id not published"} · no new run` };
    case "skipped":
      return { label: "run · skipped", tone: "grey", detail: `run · ${label} · SKIPPED · ${node.skip_reason ?? "reason not published"} · nothing submitted` };
    case "planned":
      return { label: "run · not started", tone: "grey", detail: `run · ${label} · not started · ${node.reason_code ?? "not approved"} · nothing submitted` };
    case "waiting":
      return { label: "run · intent", tone: "gold", detail: STAGE_WAITING };
    case "ready":
      return input.dispatched
        ? { label: "run · intent", tone: "gold", detail: STAGE_INTENT }
        : { label: "run", tone: "gold", detail: `run · ${label} · approved · not dispatched yet · ${CTA_RUN_REST} takes one node per click` };
    case "running":
      if (input.reconciled && input.reconciled.answer === "FOUND" && input.runId)
        return { label: "run admitted", tone: "teal", detail: `run · ${label} admitted as ${runLabel(input.runId, runtime)} after reconcile · ${notStartedText(input.notStarted)}` }; // S11-F2
      return null;
    default:
      return null;
  }
}

/** QuantBT Results of one batch node: `selected`, the node's rows, the approval record and effective, the counts. */
export function batchResultRows(input: {
  view: NodeView;
  node: AiNativeNodeView | null;
  nodes: readonly AiNativeNodeView[];
  plan: AiNativePlanRevision | null;
  command: AiNativeCommandSummary | AiNativeCommandRead | null;
  lastReconcile: AiNativeReconcileReceipt | null;
  approval: AiNativeApproval | null;
  revocation: AiNativeApprovalRevocation | null;
  counts: AiNativeExperimentCounts | null;
  dispatched: AiNativeDispatchRemainingResult | null;
}): ResultRow[] {
  const { view, node, approval } = input;
  const rows: ResultRow[] = [];
  if (node) rows.push({ k: "selected", v: nodePosition(input.nodes, node.node_id), note: input.plan ? `${input.plan.plan_revision_id} rev ${input.plan.seq}` : "", absent: false, tone: "plain" });
  switch (view) {
    case "reused": {
      const verification = node?.reuse?.verification ?? null;
      rows.push({ k: "run_id", v: node?.reuse?.run_id ?? "run id not published", note: `REUSED · ${verification?.native.status ?? "status not published"}`, absent: false, tone: "accent", labelled: true, title: `${node?.reuse?.run_id ?? ""} · declared exact reuse · no new run` });
      rows.push({ k: "reuse", v: `${verification?.outcome ?? "NOT_VERIFIED"} · ${verification?.basis ?? "REQUESTED_SPEC_DIGEST"}`, note: "reuse basis · requested spec digest · snapshot not re-resolved · BR-72", absent: false });
      break;
    }
    case "skipped":
      rows.push({ k: "node", v: `SKIPPED · ${node?.skip_reason ?? "reason not published"}`, note: "no run · a new revision asks again", absent: false });
      rows.push({ k: "run_id", v: "UNBOUND", note: "nothing submitted", absent: true, title: "UNBOUND · no run selected" });
      break;
    case "planned":
      rows.push({ k: "run_id", v: "UNBOUND", note: `${node?.reason_code ?? "not approved"} · nothing submitted`, absent: true, title: "UNBOUND · no run selected" });
      break;
    case "waiting":
      rows.push({ k: "run_id", v: "UNBOUND", note: WAITING_NOTHING, absent: true, title: "UNBOUND · no run selected" });
      break;
    case "ready":
      rows.push(
        input.dispatched
          ? { k: "dispatch", v: "202 · dispatch intent", note: "not a run · admission comes later", absent: false, tone: "accent" }
          : { k: "run_id", v: "UNBOUND", note: `approved · not dispatched yet · ${CTA_RUN_REST} takes one node per click`, absent: true, title: "UNBOUND · no run selected" },
      );
      break;
    default:
      for (const row of resultRows({ view: view as VerifyView, command: input.command, lastReconcile: input.lastReconcile })) {
        if (row.k === "cancel run") continue;
        rows.push(row.k === "approval" ? { ...row, k: "dispatch" } : row);
      }
  }
  if (approval) {
    const issued = utcTime(approval.issued_at_utc_ms);
    const notStarted = input.counts?.not_started_nodes ?? null; // S11-F2 (A 3.9)
    if (approval.effective === "EXPIRED") {
      rows.push({ k: "approval", v: `approved ${issued} · EXPIRED ${utcTime(approval.expires_at_utc_ms)}`, note: blockedLine(notStarted), absent: false, tone: "plain" });
    } else if (approval.effective === "REVOKED") {
      rows.push({ k: "approval", v: `approved ${issued} · REVOKED ${utcTime(input.revocation?.at_utc_ms ?? null)}`, note: blockedLine(notStarted), absent: false, tone: "plain" });
    } else {
      rows.push({ k: "approval", v: `approved ${issued}`, note: "record · one per batch", absent: false, tone: "plain" });
      rows.push({ k: "effective", v: `${approval.effective} until ${utcTime(approval.expires_at_utc_ms)}`, note: "authorization · undispatched nodes", absent: false, tone: "plain" });
    }
  }
  if (input.counts) {
    const line = batchCountsLine(input.counts);
    rows.push({ k: "counts", v: line, note: "", absent: false, tone: "plain", title: countsTitle(line) });
  }
  return rows;
}

/* ---------------------------------------------------------- revoke scope */

/** Command states whose intent went out (sent or admitted): a revoke or a pause cannot stop them. Keys, never state literals. */
const IN_FLIGHT: Record<AiNativeCommandState, boolean> = {
  READY: false,
  DISPATCHING: true,
  WAITING_RESOURCE: false,
  OUTCOME_UNKNOWN: true,
  ADMITTED: true,
  FAILED_BEFORE_ADMISSION: false,
  RUN_LINK_MISMATCH: true,
};

/** True for a command state whose intent went out (DISPATCHING, OUTCOME_UNKNOWN, ADMITTED, RUN_LINK_MISMATCH). */
export function inFlightState(state: string): boolean {
  return (IN_FLIGHT as Record<string, boolean>)[state] ?? false;
}

const ADMITTED_ONLY: Record<AiNativeCommandState, boolean> = {
  READY: false,
  DISPATCHING: false,
  WAITING_RESOURCE: false,
  OUTCOME_UNKNOWN: false,
  ADMITTED: true,
  FAILED_BEFORE_ADMISSION: false,
  RUN_LINK_MISMATCH: false,
};

/** True for an admitted node or command state (the run authority named a run); read from the server's value, never set. */
export function admittedState(state: string): boolean {
  return (ADMITTED_ONLY as Record<string, boolean>)[state] ?? false;
}

/** What a revoke stops (undispatched EXECUTE nodes) and what it does not (runs already sent or admitted), from the head nodes. */
export function revokeScope(nodes: readonly AiNativeNodeView[]): { stops: AiNativeNodeView[]; continues: AiNativeNodeView[] } {
  const stops = nodes.filter((node) => (node.disposition ?? "EXECUTE") === "EXECUTE" && (node.command === null || node.command.state === "READY" || node.command.state === "WAITING_RESOURCE") && node.state !== "SKIPPED");
  const continues = nodes.filter((node) => node.command !== null && inFlightState(node.command.state));
  return { stops, continues };
}

/* ------------------------------------------------------------ live words */

/** What makes a node transition (state and run), so a reason or sequence change alone is not said again. */
export function nodeTransitionKey(node: AiNativeNodeView, command: Pick<AiNativeCommandSummary, "state" | "run_id"> | null): string {
  return `${node.node_id}:${command?.state ?? node.state}:${command?.run_id ?? node.reuse?.run_id ?? ""}`;
}

// S10-A1 (F13-02): a node or command state this client does not know is said in the typed words, never verbatim (the raw value stays in Details).
const KNOWN_NODE_STATE: Record<AiNativeNodeView["state"], true> = {
  PLANNED: true,
  READY: true,
  WAITING_RESOURCE: true,
  DISPATCHING: true,
  OUTCOME_UNKNOWN: true,
  ADMITTED: true,
  REUSED: true,
  SKIPPED: true,
  FAILED_BEFORE_ADMISSION: true,
  RUN_LINK_MISMATCH: true,
};
const KNOWN_COMMAND_STATE: Record<AiNativeCommandSummary["state"], true> = {
  READY: true,
  DISPATCHING: true,
  WAITING_RESOURCE: true,
  OUTCOME_UNKNOWN: true,
  ADMITTED: true,
  FAILED_BEFORE_ADMISSION: true,
  RUN_LINK_MISMATCH: true,
};

/** The state words of one node announcement: the server's value when this client knows it, else `unknown state · not supported by this client`. */
export function announcedState(state: string, fromCommand: boolean): string {
  const known = fromCommand ? KNOWN_COMMAND_STATE : KNOWN_NODE_STATE;
  return Object.prototype.hasOwnProperty.call(known, state) ? state : UNSUPPORTED_COMMAND;
}
// end S10-A1

export function nodeAnnouncement(node: AiNativeNodeView, command: Pick<AiNativeCommandSummary, "state" | "run_id" | "reason_code"> | null, runtime: string | null): string {
  const state = announcedState(command?.state ?? node.state, command !== null); // S10-A1 (F13-02)
  const run = command?.run_id ?? (node.state === "REUSED" ? node.reuse?.run_id ?? null : null);
  const reason = command?.reason_code ?? node.reason_code;
  return `${nodeLabel(node)} · ${state}${run ? ` · ${runLabel(run, runtime)}` : ""}${reason ? ` · ${reason}` : ""}`;
}

export function batchApprovalAnnouncement(receipt: { approval: AiNativeApproval; command: AiNativeCommandSummary; batch?: { deferred: { node_id: string; reason_code: string }[] } | null }, nodes: readonly NodeLike[], runtime: string | null): string {
  const deferred = (receipt.batch?.deferred ?? []).map((item) => {
    const node = nodes.find((row) => row.node_id === item.node_id);
    return `${node ? nodeLabel(node) : item.node_id} ${item.reason_code}`;
  });
  return `${receipt.approval.approval_id} · ${INTENT_LABEL} · ${receipt.command.command_id} ${receipt.command.state}${receipt.command.run_id ? ` · ${runLabel(receipt.command.run_id, runtime)}` : ""}${deferred.length > 0 ? ` · deferred ${deferred.join(" · ")}` : ""}`;
}

/** The control acknowledgment verbatim [SUY RA wording]: effective state, control id and seq, commands in flight, resume checks. */
export function controlAck(receipt: AiNativeControlReceipt): string {
  /* Route 13 (S6-B2 For A1): a sent attempt with no outcome yet may have been admitted before the pause [SUY RA wording]. */
  const flight = receipt.in_flight.length > 0 ? `in flight ${receipt.in_flight.map((item) => `${item.command_id} ${item.state}`).join(" · ")} · maybe admitted before the pause` : "nothing in flight";
  const checks = receipt.checks
    ? ` · approval ${receipt.checks.approval} · run budget reserved ${receipt.checks.run_budget.reserved} · charged ${receipt.checks.run_budget.charged} · limit ${receipt.checks.run_budget.limit} · unresolved ${receipt.checks.unresolved_command_ids.length > 0 ? receipt.checks.unresolved_command_ids.join(" · ") : "none"} · nothing dispatched`
    : "";
  return `dispatch ${receipt.effective} · ${receipt.control.control_id} · seq ${receipt.control.seq} · ${flight}${checks}${receipt.replayed ? " · replayed" : ""}`;
}

/** The revoke receipt verbatim [SUY RA wording]: what settled, and that admitted runs continue. */
export function revokeAck(receipt: AiNativeRevokeReceipt): string {
  const settled = receipt.settled_command_ids.length > 0 ? receipt.settled_command_ids.join(" · ") : "none";
  return `approval ${receipt.approval.approval_id} ${receipt.approval.effective} · ${receipt.revocation.revocation_id} · settled ${settled} · admitted runs continue · revoke is not cancel${receipt.replayed ? " · replayed" : ""}`;
}

/** The upstream cancel answer verbatim [SUY RA wording]; the command state is read, never changed. */
export function cancelAck(receipt: AiNativeRunCancelReceipt, runtime: string | null): string {
  return `cancel run · ${runLabel(receipt.run_id, runtime)} · ${nativeField(receipt.upstream, ["status"]) ?? "status not published"} · ${receipt.cancel_id} · command ${receipt.command.state}${receipt.replayed ? " · replayed" : ""}`;
}

/* ----------------------------------------------------------------- reads */

/** The snapshot with an explicit selection (DX-184); null while nothing was picked. Keys scoped by actor + workspace + selection. */
export function useSelectionSnapshot(actor: string, workspace: string, sessionId: string | null, viewContextId: string, selection: { experimentId: string; nodeId: string | null } | null) {
  const client = useQueryClient();
  const key = aiNativeKeys.selectionSnapshot(actor, workspace, sessionId ?? "@none", viewContextId, selection?.experimentId ?? "@none", selection?.nodeId ?? null);
  return useQuery({
    queryKey: key,
    enabled: sessionId !== null && selection !== null,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Revalidated<SessionSnapshot>> => {
      const held = client.getQueryData<Revalidated<SessionSnapshot>>(key);
      const options = { viewContextId, experimentId: selection?.experimentId as string, nodeId: selection?.nodeId ?? null, signal };
      const answer = await experimentsApi.selectionSnapshot(sessionId as string, { ...options, etag: held?.etag ?? null });
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await experimentsApi.selectionSnapshot(sessionId as string, options);
      if (again === NOT_MODIFIED) throw new Error("The snapshot answered 304 with no copy held.");
      return again;
    },
  });
}

/** The command reads of every node still moving (≤ 9): ETag, the S5 backoff, stop when settled. */
export function useCommandReads(actor: string, workspace: string, commandIds: readonly string[]): Record<string, AiNativeCommandRead> {
  const client = useQueryClient();
  const results = useQueries({
    queries: commandIds.slice(0, 9).map((id) =>
      readOptions<AiNativeCommandRead>(client, aiNativeKeys.command(actor, workspace, id), true, (etag, signal) => experimentsApi.command(id, { etag, signal }), keepPolling),
    ),
  });
  const reads: Record<string, AiNativeCommandRead> = {};
  for (const result of results) {
    const body = (result.data as { body?: AiNativeCommandRead } | undefined)?.body;
    if (body) reads[body.command_id] = body;
  }
  return reads;
}

/** Node states whose command is still moving (or may still read a live native status). */
const POLL_NODE: Record<AiNativeCommandState, boolean> = {
  READY: false,
  DISPATCHING: true,
  WAITING_RESOURCE: false,
  OUTCOME_UNKNOWN: true,
  ADMITTED: true,
  FAILED_BEFORE_ADMISSION: false,
  RUN_LINK_MISMATCH: false,
};

export function commandsToPoll(nodes: readonly AiNativeNodeView[], selectedCommandId: string | null): string[] {
  const ids = nodes.filter((node) => node.command !== null && POLL_NODE[node.command.state]).map((node) => (node.command as AiNativeCommandSummary).command_id);
  return [...new Set([...(selectedCommandId ? [selectedCommandId] : []), ...ids])].slice(0, 9);
}

/** The native status of a node's run from its command read, verbatim. */
export function nodeRunStatus(read: AiNativeCommandRead | null): string | null {
  return runStatus(read);
}
