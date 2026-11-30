/**
 * AI Native Loop — 04 Verify with QuantBT, single probe (S5-A1; spec
 * `docs/screens/04_verify_with_quantbt.md` all, §8.4 verbatim; hi-fi `AI
 * Native 04 Verify with QuantBT.dc.html`, layout and copy only; S5_COMMON
 * DX-139…DX-155; lead answers Q-02, Q-06, Q-08).
 *
 * The same workspace shell as 01–03 and 05: the header CTA follows the plan
 * (`Check plan` on an agent DRAFT, then `Approve & run`), the stage chips and
 * their detail line sit above the chart, the dock opens on QuantBT Results,
 * and the conversation carries the Experiment card and the Budget summary.
 *
 * Product states, never fixture views: cold (no experiment · inline picker of
 * registered versions · chat usable), draft, incomplete, review, intent,
 * running, quota, unknown (automatic reconcile at most three times, then a
 * manual action), rejected, expired and mismatch. One selector
 * (`verifyView`) drives the header chip, the CTA, the stage chips, Results,
 * the cards, Context and the Next line (RV45-01).
 *
 * S6-A1 (batch, DX-166…DX-187): the same screen reads a `FIXED_WINDOW_BATCH`
 * head without a second component tree. `batchView` drives the header, chip,
 * CTA and Next line; the selected node (snapshot query, DX-184) drives the
 * stage chips, Results, Context and `@run`; the Experiment card gains the node
 * table, the attention list and the plan JSON; Details gains comparisons and
 * the grant section (`Revoke approval`). `Run the rest` dispatches one node
 * per click (Q-01); cancel is offered only when the server's affordance
 * enables it, else the S5 line stays byte for byte (Q-05).
 *
 * S11-B5 (BR-76, BR-71, F8-10): once the approving person starts the
 * consented continuation (`Continue the rest`), this page asks route 12 for
 * the next node with the continuation id while the server says ACTIVE and
 * offers route 12, one request at a time, waiting on a pacing deferral; any
 * other refusal or a server STOPPED / HELD / DONE ends it. A single probe
 * that is INCOMPLETE or DRAFT gets the person's plan inputs (data, four
 * window bounds, the pins asked for, the seed) and `Check plan` sends them
 * through `experiments.prepare` with no model. A command the stranded sweep
 * marked is never reconciled automatically.
 *
 * What this screen never does: show a run before the run authority named it,
 * mark an approval before the receipt says so, retry WAITING_RESOURCE on its
 * own, cancel a run unless the server offers it, add budget facts into one
 * number, format a number, continue a batch without the person's START and
 * the server's ACTIVE continuation, or build a route from
 * a string it was sent.
 */

import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom"; // S12-P4A: every in-module navigation goes through navigation.resolve

import { findAffordance } from "../api/actionDispatcher";
import { aiNativeRefusalState, reconcileRefusalLine, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { selectionApi } from "../api/aiNativeClient"; // S10-A1 (BR-78)
import { experimentsApi, experimentsDetails } from "../api/experimentsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  AiNativeExperimentPlanCard, // S10-A1 (F8-06)
  ActionAffordance,
  ActionId,
  AiNativeApprovalReceipt,
  AiNativeCommandSummary,
  AiNativeReconcileReceipt,
  // S6-A1
  AiNativeCommandRead,
  AiNativeControlReceipt,
  AiNativeDispatchRemainingResult,
  AiNativeNodeView,
  AiNativePlanRevision,
  AiNativeRevokeReceipt,
  AiNativeRunCancelReceipt,
  AiNativeSteer,
  // end S6-A1
  /* S11-B5 */ AiNativeBatchContinuation,
  AiNativeProbeSpec,
  AiNativeBatchSpec, // S11-A1
} from "../api/types";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import { applyPresentation, buildScene, inspectAt, withCursor, withSelection } from "../chart/scene";
import type { ChartLegendAction, ChartPresentationPatch, ChartSelection } from "../chart/chartScene";
import { selectedRangeChip, SelectedRangeLine, shownRange } from "../chart/selectedRange"; // W3A (QF-SH-26)
import { NAVIGATION_TARGETS, type NewRunBinding, type RefineEntryState, type VerifyEntryState } from "../routes";
import { AiNativeShell } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, blocked, reasonWords, type ActionState, type RowControl } from "../shell/ActionButton";
// S12-P4A
import { reasonKindOf, type DisabledKind } from "../state/disabledReason";
import { navigationState, useResolveNavigation } from "../state/navigation";
import { COUNTER_DOES, COUNTER_NOT_OFFERED, useCounterexamples } from "../state/counterexamples";
// end S12-P4A
import { Drawer, DrawerSection } from "../shell/Drawer";
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
// S8-A1
import { ProviderContext, RecoverRetry } from "../shell/ProviderPanel"; // S12-P22B: RecoverRetry
// end S8-A1
import { providerOwnsFailure } from "../state/provider"; // S12-P22B
import { failureLabel, reasonText, usageLine } from "../state/axes";
import { useConversation } from "../state/ConversationStore";
import { conversationEntries, stoppedByLine } from "../state/conversation";
import { isTransit, useAuthoringSources, useIntentKeys } from "../state/drafts";
import { contractOf, useRevisionContract } from "../state/drafts"; // S11-A1 (C4 B5-F15-02)
import { recoverDefaultNode } from "../state/verifySelection"; // S11-A1 (F9-07)
import { batchSpecOfWindowSets, windowSetInputsOf, windowSetIssues, type WindowBounds } from "../state/verifyBatchInputs"; // S11-A1 (C4 B5-F15-01)
import {
  approvalAnnouncement,
  approvalOfPlan,
  ASK_TITLE,
  CANCEL_LINE,
  commandAnnouncement,
  commandOfPlan,
  commandTransitionKey,
  COUNTS_TITLE,
  countsLine,
  ctaModel,
  ESTIMATE_TITLE,
  headerChip,
  heldCopy,
  nativeField,
  INTENT_LABEL,
  preflightRefusalLine, // A3-D F41
  reconcileNote, // A3-D U-R1
  newestCommand,
  nextLine,
  NO_RUN_CREATED,
  // S12-P12 (p12b): a probe deferred on pacing
  PACING_WAIT_CHIP,
  PACING_WAIT_REASON,
  pacingActiveOf,
  pacingWaitLine,
  pacingWaitText,
  pacingWaitNext, // W2A
  probePacingReason,
  OPEN_LIBRARY,
  PAST_TITLE,
  planLines,
  PREFLIGHT_NOT_CREATED,
  probeQuestion,
  probeSources,
  probeSpecFrom,
  quotaFacts,
  QUEUE_ABSENT,
  reconcileAnnouncement,
  resultRows,
  resultsStatus,
  REVIEW_SETUP_REASON,
  REVIEW_SETUP_TITLE,
  // S12-P4A
  ACTIVITY_STEER_TITLE,
  DOCK_RUN_LABEL,
  DOCK_RUN_NEEDS_CHECK,
  DOCK_RUN_NEEDS_REVIEW,
  DOCK_RUN_TITLE,
  fullVerificationTitle,
  PLAN_HEAD_CODES,
  PLAN_HEAD_LINE,
  REGISTER_ON_03,
  REGISTER_ON_03_TITLE,
  RELOAD_PLAN_LABEL,
  RELOAD_PLAN_TITLE,
  // end S12-P4A
  runStatus,
  experimentLabel, // S10-A1 (F8-05)
  REASON_REVOKED,
  REASON_COMPILING, // S11-B5 (BR-71)
  CTA_CHECK_PLAN, // S11-B5 (BR-71)
  SCREEN_TITLE,
  planBoundVersion, // S12-P19 (p19c)
  stageChips,
  STOP_DOES,
  STOP_NOTE,
  useCommandRead,
  useExperiment,
  useExperimentList,
  usePlan,
  utcFull,
  utcTime,
  evidenceWords,
  expiredUnsent,
  runLabel,
  attemptFacts,
  VERIFY_TIMING,
  verifyView,
  willRun,
  type ProbeSourceRow,
  type ResultRow,
  type StageChip,
  type VerifyView,
  // S6-A1
  probeSpecOf,
  specSource,
  CHECK_PLAN_TITLE,
  REASON_INCOMPLETE,
  // end S6-A1
} from "../state/verify";
// S6-A1
import {
  batchApprovalAnnouncement,
  batchChip,
  batchCountsLine,
  batchCtaModel,
  batchNext,
  batchPlanLines,
  batchResultRows,
  batchRunStage,
  batchView,
  batchWillRun,
  cancelAck,
  controlAck,
  revokeAck,
  CANCEL_REASON,
  cheapestNodeId,
  commandsToPoll,
  comparabilityLine,
  countsTitle,
  CTA_BATCH_APPROVED,
  CTA_RUN_REST,
  executeNodeIds,
  admittedState,
  inFlightState,
  interpretationLimits,
  isBatchPlan,
  nodeAnnouncement,
  nodeLabel,
  nodePosition,
  nodeTransitionKey,
  nodeView,
  pacingLine,
  CANCEL_UNKNOWN,
  PIN_LABEL,
  pinnedLine,
  planBudgetLine,
  RESULTS_WAITING,
  REVOKE_LABEL,
  reviewRemainingTitle,
  countedPhrase, // S11-F2
  notStartedText, // S11-F2
  RUN_REST_TITLE,
  STEER_FIRST,
  STEER_FIRST_TITLE,
  STEER_ONLY,
  STEER_ONLY_TITLE,
  UNPIN_LABEL,
  useCommandReads,
  useSelectionSnapshot,
  type BatchView,
  type NodeView,
} from "../state/verifyBatch";
import { BatchAttention, BatchNodeTable, BatchPlanJson, ComparisonsSection, ConfirmDialog, GrantSection, revokeBody, type AttentionAction } from "./VerifyBatch";
// S11-B5 (BR-76, BR-71, F8-10)
import {
  autoReconcileAllowed,
  CONTINUE_DOES,
  CONTINUE_TITLE,
  continuationLine,
  continuationStepKey,
  CTA_CONTINUE,
  CTA_STOP_CONTINUE,
  shouldStep,
  stepDelay,
  STOP_CONTINUE_TITLE,
  STRANDED_LINE,
  STRANDED_REASON,
} from "../state/verifyContinuation";
import { FIXED_PIN_WORDS, fixedPinNames, PLAN_INPUTS_TITLE, planInputIssues, planInputsOf, planInputsReason, probeSpecOfInputs, WINDOW_BOUND_LABELS, type PlanInputs } from "../state/verifyInputs";
import { BATCH_COMPOSER_TITLE, batchSpecOfComposer, composerAlphas, composerIssues, composerReuseLines, emptyComposer, type BatchComposerInputs } from "../state/verifyBatchComposer"; // S12-P10
import { useReuseCandidates } from "../state/verifyReuseCandidates"; // S12-P11 (DX-349 draft)
import { BatchComposer, CTA_CHECK_BATCH } from "./BatchComposer"; // S12-P10
import { StageRegister } from "./StageRegister"; // A3-I (QF-04-06)
import { PlanDataFields, useDatasetChoices } from "./PlanDataFields"; // S12-P30A (walk-through #13)
// end S11-B5
// end S6-A1
import { barsReadable, datasetOnlyText, pinnedMarketOf } from "../state/writeIndicator";
import { useBarsPage, useMarketBinding } from "../state/useAnalysis";
import { useViewState } from "../state/ViewStateStore";
import { useWorkspace } from "../state/WorkspaceStore";
import { SessionInteractionCard } from "./InteractionCard";
import { ReceiptCard } from "./ReceiptCard";
import { BRANCH_NO_SESSION, BRANCH_OPENS, Composer, Kv, LayerGroup, LayerRow, RETRY_ABSENT, retryBlockedReason, TurnMessage, type ComposerChip } from "./StartResearch";
import { useTaskControls } from "./TaskControls"; // S12-P4B (QF-SH-06…08)
import { UnsavedBufferNotice } from "./UnsavedBufferNotice"; // S12-P7 (DX-335)
import { pageDriver, RUNNER_BACKEND_COPY, RUNNER_FALLBACK_COPY, runnerChips, runnerLastStepLine, useRunnerStatus } from "../state/verifyRunner"; // S12-P4B (QF-04-14)

type VerifyAction =
  | "experiments.prepare"
  | "experiments.approve"
  | "commands.reconcile"
  | "commands.retry_dispatch"
  // S6-A1
  | "experiments.steer"
  | "experiments.review_remaining"
  | "experiments.dispatch_remaining"
  | "experiments.pause_dispatch"
  | "experiments.resume_dispatch"
  | "approvals.revoke"
  | "research.cancel_run"
  // S11-B5 (BR-76)
  | "experiments.start_continuation"
  | "experiments.stop_continuation";

interface VerifyRefusal {
  action: VerifyAction;
  code: string | null;
  message: string;
  status: number;
  flags: string[] | null;
  retryAfter: number | null;
  /* S6-A1: typed details printed verbatim (run budget, node keys, native code); the plan the refusal was about. */
  facts?: string | null;
  activeRunIds?: string[] | null;
  planId?: string | null;
}

function refusalOf(action: VerifyAction, error: unknown, override: string | null = null, planId: string | null = null): VerifyRefusal {
  const refusal = toAiNativeRefusal(error);
  const details = experimentsDetails(error);
  // S6-A1: the 409 facts verbatim, never a fallback (HF-V11-26).
  const facts: string[] = [];
  if (details?.run_budget) facts.push(`run budget reserved ${details.run_budget.reserved} · charged ${details.run_budget.charged} · limit ${details.run_budget.limit}`);
  if (details?.node_keys && details.node_keys.length > 0) facts.push(`nodes ${details.node_keys.join(" · ")}`);
  if (details?.native_code || details?.native_status !== undefined) facts.push(`native ${details?.native_status ?? "status not published"} ${details?.native_code ?? "code not published"}`);
  if (details?.current_control_seq !== undefined) facts.push(`control seq ${details.current_control_seq}`);
  /* Route 15 503: the cancel outcome is unknown; Run Progress holds the run state (S6-B2 DX 7). */
  const unknownCancel = action === "research.cancel_run" && refusal.status === 503 ? CANCEL_UNKNOWN : null;
  return {
    action,
    code: refusal.code,
    message: override ?? unknownCancel ?? refusal.message,
    status: refusal.status,
    flags: details?.flags ?? null,
    retryAfter: details?.retry_after_seconds ?? null,
    facts: facts.length > 0 ? facts.join(" · ") : null,
    activeRunIds: details?.active_run_ids ?? null,
    planId,
  };
}

/** S6-A1: the inline reason of a batch control, in the §8.4 words (`APPROVAL_EXPIRED`) or the pacing line. */
function batchReason(row: ActionAffordance | null, absent: string, pacing: string): string | null {
  if (row === null) return absent;
  if (row.enabled) return null;
  if (row.reason_code === "AI_NATIVE_REASON_APPROVAL_EXPIRED") return "APPROVAL_EXPIRED";
  if (row.reason_code === "AI_NATIVE_REASON_APPROVAL_REVOKED") return "APPROVAL_REVOKED";
  if (row.reason_code === "AI_NATIVE_REASON_PACING_RUN_ACTIVE") return pacing;
  if (row.reason_code === "AI_NATIVE_REASON_NOT_IN_PHASE" && row.reason_detail) return row.reason_detail; // S12-P29 (F34): the server names the step, `not approved yet`
  return reasonText(row.reason_code);
}

/** S6-A1: a newer copy of a command summary from a read (same id, higher or equal seq), else the summary. */
function newer<T extends AiNativeCommandSummary>(read: AiNativeCommandRead | null | undefined, summary: T | null): AiNativeCommandSummary | AiNativeCommandRead | null {
  if (!summary) return read ?? null;
  return read && read.command_id === summary.command_id && read.seq >= summary.seq ? read : summary;
}

// S10-A1 (F8-06)
/** One EXPERIMENT_PLAN card as the tool returned it (lines verbatim); `on screen` when it is the revision this screen reads. */
function PlanCardView({ card, onScreen }: { card: AiNativeExperimentPlanCard; onScreen: boolean }) {
  return (
    <div className="an-acard" data-plan-card={card.plan_revision_id}>
      <div className="ah">
        <span className="an-chip gold">{card.kind_detail === "BATCH" ? "Experiment plan" : "Experiment"}</span>
        <span className="t mono">{card.plan_revision_id}</span>
        <span className={`an-chip ${onScreen ? "teal" : "grey"}`} title={onScreen ? "the revision this screen reads" : "another revision · the screen reads the head plan"}>
          {onScreen ? "on screen" : "other revision"}
        </span>
      </div>
      <div className="ab">
        <Kv k="question" v={card.question} width={72} />
        <Kv k="status" v={card.compilation_status} width={72} />
        <Kv k="keeps" v={card.keeps.length > 0 ? card.keeps.join(" · ") : "nothing named"} absent={card.keeps.length === 0} width={72} />
        <Kv k="changes" v={card.changes.length > 0 ? card.changes.join(" · ") : "nothing named"} absent={card.changes.length === 0} width={72} />
        <Kv k="will run" v={card.will_run} width={72} />
        <Kv k="counts" v={`planned ${card.counts.planned_nodes} · new runs ${card.counts.new_runs} · reused ${card.counts.reused_runs}`} width={72} />
        <Kv k="runtime" v={card.runtime} width={72} />
        {card.steer ? <Kv k="steer" v={`${card.steer.mode} · from ${card.steer.from_plan_revision_id}`} width={72} /> : null}
      </div>
    </div>
  );
}
// end S10-A1

/** S10-A1 (BR-78) `[SUY RA]`: the receipt words of a stored view selection. */
export const SELECTION_STORED = "selection kept for the next turn";
/** S12-P4A (QF-04-01): Check plan / the cold Prepare experiment when the snapshot publishes no experiments.prepare row. */
export const PREPARE_NOT_OFFERED = "experiments.prepare not offered in this session";
/** S12-P11 (QE-T026): the approve row publishes no cost summary. */
export const APPROVE_COST_ABSENT = "NOT_PUBLISHED · the approve row carries no cost summary";
const COMMAND_VIEWS = new Set<string>(["intent", "running", "quota", "unknown", "rejected", "mismatch", "unsupported"]); // S9-F12 (F12-A1-6): an unknown command state keeps its own view in a batch
// end S6-A1

/** The affordance for an action on this exact target, or the untargeted one; never one aimed at another target. */
function affordanceFor(actions: readonly ActionAffordance[], actionId: ActionId, target: string | null): ActionAffordance | null {
  const row = findAffordance(actions, actionId);
  if (row === null) return null;
  return row.target_ref === null || target === null || row.target_ref === target ? row : null;
}

// S12-P4A
/** The kind of an `actionState`-like value read from one affordance (absent = not offered; local = a precondition). */
function withKind(state: { enabled: boolean; reason: string | null; detail: string | null }, row: ActionAffordance | null, local = false): ActionState {
  if (state.reason === null) return { ...state, kind: null };
  return { ...state, kind: local ? "PRECONDITION" : row === null ? "NOT_ENABLED" : reasonKindOf(row.reason_code) };
}

/**
 * S12-P4A: a 04 control that opens another focus or an allowlisted Research route through `navigation.resolve`
 * (the server's row for that target gates it); a refusal or a typed block is said beside it, never only in a title.
 */
function NavButton({
  label,
  target,
  refId,
  title,
  state,
  binding,
  block = null,
  attrs = {},
  variant = "quiet",
}: {
  label: string;
  target: string;
  refId: string | null;
  title: string;
  state?: unknown;
  binding?: NewRunBinding | null;
  block?: { reason: string; kind: DisabledKind } | null;
  attrs?: Record<string, string>;
  variant?: "quiet" | "primary";
}) {
  const go = useResolveNavigation();
  const workspace = useWorkspace();
  const gate = navigationState(workspace.snapshot?.available_actions, target);
  const [refused, setRefused] = useState<string | null>(null);
  const reasonId = `an-nav-${target}-${label.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}`;
  const reason = block ? reasonWords(block.reason, block.kind) : gate.enabled ? refused : gate.reason;
  const kind: DisabledKind | null = block ? block.kind : gate.enabled ? (refused ? "NOT_ENABLED" : null) : reasonKindOf(gate.reasonCode);
  return (
    <span className="an-action" data-action-id="navigation.resolve">
      <button
        type="button"
        className={`an-btn ${variant}`}
        title={title}
        disabled={block !== null || !gate.enabled}
        aria-describedby={reason ? reasonId : undefined}
        data-nav-target={target}
        {...attrs}
        onClick={() => {
          setRefused(null);
          void go(target, refId, { ...(state === undefined ? {} : { state }), ...(binding ? { binding } : {}) }).then((outcome) => {
            if (outcome.kind === "refused") setRefused(outcome.reason);
          });
        }}
      >
        {label}
      </button>
      {reason ? (
        <span id={reasonId} className="an-reason mono" role={refused && !block && gate.enabled ? "alert" : undefined} data-reason data-reason-kind={kind ?? undefined}>
          {label} · {reason}
        </span>
      ) : null}
    </span>
  );
}
// end S12-P4A

function Card({ kind, chip, title, status, children, foot, data }: {
  kind: string;
  chip: "teal" | "gold" | "green" | "red" | "grey" | "plain";
  title: string;
  status: { label: string; tone: string } | null;
  children: ReactNode;
  foot?: ReactNode;
  data: string;
}) {
  return (
    <div className="an-acard an-refine-card an-verify-card" data-verify-card={data}>
      <div className="ah">
        <span className={`an-chip ${chip}`}>{kind}</span>
        <span className="t mono">{title}</span>
        {status ? <span className={`an-chip ${status.tone}`} data-card-status>{status.label}</span> : null}
      </div>
      <div className="ab">{children}</div>
      {foot ? <div className="an-refine-card-foot">{foot}</div> : null}
    </div>
  );
}

export function VerifyProbe() {
  const workspace = useWorkspace();
  const conversation = useConversation();
  const taskControls = useTaskControls(); // S12-P4B
  const { update } = useViewState();
  const client = useQueryClient();
  const location = useLocation();
  const keys = useIntentKeys();
  const go = useResolveNavigation(); // S12-P4A
  const { snapshot: workspaceSnapshot, sessionId, actor, workspaceKey, viewContextId } = workspace;
  const { projection } = conversation;
  /* S6-A1 (DX-184, Q-07): an explicit node selection reads the snapshot with `experiment_id` / `node_id`; every panel reads that one snapshot. */
  const [selection, setSelection] = useState<{ experimentId: string; nodeId: string | null } | null>(null);
  const selectionQuery = useSelectionSnapshot(actor, workspaceKey, sessionId, viewContextId, selection);
  const selectionBody = selection && selectionQuery.data?.body && selectionQuery.data.body.session_id === sessionId ? selectionQuery.data.body : null;
  const snapshot = selectionBody ?? workspaceSnapshot;
  const { refetch: refetchSelection } = selectionQuery;
  const workspaceRevision = workspaceSnapshot?.snapshot_revision ?? null;
  const selectionOn = selection !== null;
  useEffect(() => {
    if (selectionOn) void refetchSelection();
  }, [workspaceRevision, selectionOn, refetchSelection]);
  const actions = useMemo(() => snapshot?.available_actions ?? [], [snapshot]);

  /* --------------------------------------------------------- experiment */
  const entry = (location.state as VerifyEntryState | null)?.experiment_id ?? null;
  const axisExperiment = snapshot?.axes.experiment?.experiment_id ?? snapshot?.axes.plan?.experiment_id ?? null;
  const [picked, setPicked] = useState<string | null>(null);
  const listQuery = useExperimentList(actor, workspaceKey, sessionId, picked === null && entry === null && axisExperiment === null);
  const experimentId = picked ?? entry ?? axisExperiment ?? listQuery.data?.body.items[0]?.experiment_id ?? null;
  const detailQuery = useExperiment(actor, workspaceKey, experimentId);
  const detail = detailQuery.data?.body && detailQuery.data.body.experiment.experiment_id === experimentId ? detailQuery.data.body : null;
  const headId = detail?.experiment.head_plan_revision_id ?? null;
  const planQuery = usePlan(actor, workspaceKey, headId);
  const plan = planQuery.data?.body && planQuery.data.body.plan_revision_id === headId ? planQuery.data.body : null;

  const { refetch: refetchDetail } = detailQuery;
  const revision = snapshot?.snapshot_revision ?? null;
  useEffect(() => {
    if (experimentId !== null) void refetchDetail();
  }, [revision, experimentId, refetchDetail]);

  /* ------------------------------------------------------- command, run */
  const [receipts, setReceipts] = useState<Record<string, AiNativeApprovalReceipt>>({});
  const [written, setWritten] = useState<Record<string, AiNativeCommandSummary>>({});
  const [localReconciles, setLocalReconciles] = useState<AiNativeReconcileReceipt[]>([]);
  const receipt = plan ? receipts[plan.plan_revision_id] ?? null : null;
  /* S6-A1: a batch head selects one node (snapshot `selected`, else the pending pick, else the server's default rule) and reads its command. */
  const batch = isBatchPlan(plan);
  const headNodes: AiNativeNodeView[] = useMemo(() => (batch && detail?.head_nodes ? detail.head_nodes : []), [batch, detail]);
  const [dispatched, setDispatched] = useState<Record<string, AiNativeDispatchRemainingResult>>({});
  const selectionPending = selection !== null && selectionBody === null;
  const snapNode = snapshot?.selected.experiment_id === experimentId ? snapshot?.selected.node_id ?? null : null;
  const defaultNode = detail?.attention?.[0]?.node_id ?? headNodes.find((node) => (node.disposition ?? "EXECUTE") === "EXECUTE")?.node_id ?? headNodes[0]?.node_id ?? null; // DX-184 rule [SUY RA]
  const pickedNode = selectionPending && selection?.nodeId && headNodes.some((node) => node.node_id === selection.nodeId) ? selection.nodeId : null;
  const selectedNodeId = batch ? pickedNode ?? (snapNode && headNodes.some((node) => node.node_id === snapNode) ? snapNode : defaultNode) : null;
  const selectedNode = headNodes.find((node) => node.node_id === selectedNodeId) ?? null;
  // S11-A1 (F9-07): with the server's default selection, the recover default (spec 04 §3 A3) is read once per head through the selection read; never stored (no BR-78 POST).
  const recoverNode = batch && detail !== null && snapshot?.selected.selection_source !== "EXPLICIT" ? recoverDefaultNode(headNodes, detail.attention) : null;
  const recoverApplied = useRef<string | null>(null);
  useEffect(() => {
    if (recoverNode === null || detail === null || selection !== null || headId === null) return;
    if (recoverApplied.current === headId || recoverNode === selectedNodeId) return;
    recoverApplied.current = headId;
    setSelection({ experimentId: detail.experiment.experiment_id, nodeId: recoverNode });
  }, [recoverNode, detail, selection, headId, selectedNodeId]);
  // end S11-A1
  const receiptCommand = receipt && (!batch || receipt.command.node_id === selectedNodeId) ? receipt.command : null;
  const dispatchedCommand = batch && selectedNodeId ? dispatched[selectedNodeId]?.command ?? null : null;
  const detailCommand = batch ? selectedNode?.command ?? null : commandOfPlan(detail, plan);
  const axisCommand = plan && snapshot?.axes.plan?.plan_revision_id === plan.plan_revision_id && (!batch || snapshot.axes.node?.node_id === selectedNodeId) ? snapshot.axes.node?.command_id ?? null : null;
  const commandId = receiptCommand?.command_id ?? dispatchedCommand?.command_id ?? detailCommand?.command_id ?? axisCommand;
  const readQuery = useCommandRead(actor, workspaceKey, commandId);
  const read = readQuery.data?.body && readQuery.data.body.command_id === commandId ? readQuery.data.body : null;
  const command = newestCommand(read, [receiptCommand, dispatchedCommand, detailCommand, commandId ? written[commandId] ?? null : null]);
  const approval = batch ? approvalOfPlan(detail, plan) ?? receipt?.approval ?? null : read?.approval ?? approvalOfPlan(detail, plan) ?? receipt?.approval ?? null;
  const s5View = verifyView({ plan, approval, command });
  const nodeV: NodeView = batch ? nodeView(selectedNode, command) : s5View;
  const bView: BatchView = batch ? batchView({ plan, approval, detail, selected: nodeV }) : s5View;
  const view: VerifyView = !batch
    ? s5View
    : bView === "draft" || bView === "incomplete" || bView === "refused" /* S12-P7 (DX-335) */ || bView === "review" || bView === "cold"
      ? bView
      : COMMAND_VIEWS.has(nodeV)
        ? (nodeV as VerifyView)
        : "review";
  /* The other moving nodes of the batch (≤ 9 command reads, ETag, S5 backoff). */
  const pollIds = batch ? commandsToPoll(headNodes, null).filter((id) => id !== commandId) : [];
  const otherReads = useCommandReads(actor, workspaceKey, pollIds);
  const reads: Record<string, AiNativeCommandRead> = useMemo(() => (read ? { ...otherReads, [read.command_id]: read } : otherReads), [otherReads, read]);
  // end S6-A1
  const runtime = plan?.runtime ?? command?.runtime ?? snapshot?.axes.experiment?.runtime ?? null;
  const fx = runtime === "FIXTURE" ? " · FIXTURE" : "";
  const reconciles = useMemo(() => {
    const all = [...(read?.reconciles ?? []), ...localReconciles.filter((item) => item.command_id === commandId)];
    const seen = new Set<string>();
    return all.filter((item) => (seen.has(item.reconcile_id) ? false : (seen.add(item.reconcile_id), true))).sort((left, right) => left.at_utc_ms - right.at_utc_ms);
  }, [read, localReconciles, commandId]);
  const lastReconcile = reconciles.length > 0 ? reconciles[reconciles.length - 1] : null;
  /* S6-A1: a REUSED node's run is the reused run (link_kind REUSE); every other run comes from the command. */
  const runId = command?.run_id ?? (selectedNode?.state === "REUSED" ? selectedNode.reuse?.run_id ?? null : null);
  const status = runStatus(read);
  const evidence = read ? evidenceWords(read.observation.evidence.state) : null;
  /* S12-P12 (p12b, A2 §11.4): a probe the server deferred on pacing (READY + its reason, no lease) says so, from the command and the pacing receipt only. */
  const pacingWait = !batch && s5View === "intent" && detail?.dispatch_control?.state !== "PAUSED" ? probePacingReason(command) : null;
  const pacingWaitSays = pacingWait !== null && command !== null ? pacingWaitLine(pacingWait, pacingActiveOf(detail?.pacing, command.node_id, (id) => runLabel(id, runtime))) : null;

  /* ------------------------------------------------------------- writes */
  const [approving, setApproving] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [refusals, setRefusals] = useState<VerifyRefusal[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedStage, setSelectedStage] = useState<StageChip["key"] | null>(null);
  // S12-P4A
  const [branchNote, setBranchNote] = useState<string | null>(null);
  const [reloadingPlan, setReloadingPlan] = useState(false);
  const [verifyNote, setVerifyNote] = useState<string | null>(null);
  const counter = useCounterexamples({ actor, workspaceKey, sessionId, snapshot, onDone: () => void workspace.refetchSnapshot() }); // QF-04-22
  // end S12-P4A
  const inFlight = useRef<Set<string>>(new Set());
  const pushRefusal = (refusal: VerifyRefusal) => setRefusals((prev) => [...prev.filter((item) => item.action !== refusal.action), refusal]);
  const clearRefusal = (action: VerifyAction) => setRefusals((prev) => prev.filter((item) => item.action !== action));

  const approve = useCallback(async () => {
    if (plan === null || detail === null || plan.execution_manifest_digest === null) return;
    const intent = `approve:${plan.plan_revision_id}:${plan.execution_manifest_digest}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setApproving(true);
    try {
      const answer = await experimentsApi.approve(detail.experiment.experiment_id, {
        plan_revision_id: plan.plan_revision_id,
        execution_manifest_digest: plan.execution_manifest_digest,
        node_ids: executeNodeIds(plan), // S6-A1: the EXECUTE nodes, exact set (a probe node reads EXECUTE)
        consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false },
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      setReceipts((prev) => ({ ...prev, [plan.plan_revision_id]: answer.body }));
      clearRefusal("experiments.approve");
      void refetchDetail();
      if (sessionId) void workspace.refetchSnapshot();
      if (selectionOn) void refetchSelection();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("experiments.approve", error, null, plan.plan_revision_id));
    } finally {
      inFlight.current.delete(intent);
      setApproving(false);
    }
  }, [detail, keys, plan, refetchDetail, refetchSelection, selectionOn, sessionId, workspace]);

  /* S11-B5 (BR-71): `spec` = the person's plan inputs (one intent per exact body); absent: the plan as it is (S5). */
  const compile = useCallback(async (spec: AiNativeProbeSpec | AiNativeBatchSpec | null = null /* S11-A1: + a batch spec (window sets) */) => {
    if (plan === null || detail === null) return;
    const intent = spec ? `compile:${plan.plan_revision_id}:${JSON.stringify(spec)}` : `compile:${plan.plan_revision_id}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setCompiling(true);
    try {
      const answer = await experimentsApi.compile(detail.experiment.experiment_id, {
        expected_head_plan_revision_id: plan.plan_revision_id,
        spec: spec ?? plan.spec,
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      client.setQueryData(aiNativeKeys.plan(actor, workspaceKey, answer.body.plan_revision_id), heldCopy(answer.body));
      clearRefusal("experiments.prepare");
      void refetchDetail();
      if (sessionId) void workspace.refetchSnapshot();
      if (selectionOn) void refetchSelection();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("experiments.prepare", error));
    } finally {
      inFlight.current.delete(intent);
      setCompiling(false);
    }
  }, [actor, client, detail, keys, plan, refetchDetail, refetchSelection, selectionOn, sessionId, workspace, workspaceKey]);

  const { refetch: refetchRead } = readQuery;
  const reconcile = useCallback(
    async (attempt: string, target: Pick<AiNativeCommandSummary, "command_id" | "seq" | "state"> | null = null) => {
      /* S6-A1: a batch reconciles each OUTCOME_UNKNOWN node's own command (≤ 3 automatic calls each, Q-08). */
      const subject = target ?? command;
      if (subject === null) return;
      const intent = `reconcile:${subject.command_id}:${attempt}`;
      if (inFlight.current.has(intent)) return;
      inFlight.current.add(intent);
      setReconciling(true);
      try {
        const answer = await experimentsApi.reconcile(subject.command_id, { expected_command_seq: subject.seq, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        setWritten((prev) => ({ ...prev, [answer.body.command.command_id]: answer.body.command }));
        setLocalReconciles((prev) => [...prev, answer.body.reconcile]);
        clearRefusal("commands.reconcile");
        if (command !== null && subject.command_id === command.command_id) void refetchRead();
        else void client.invalidateQueries({ queryKey: aiNativeKeys.command(actor, workspaceKey, subject.command_id) });
        if (batch) void refetchDetail();
        if (sessionId) void workspace.refetchSnapshot();
        if (selectionOn) void refetchSelection();
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        /* S5-A1 F2 #2: a live lease is said as such; the line stays until the next reconcile answer replaces or clears it. */
        pushRefusal(refusalOf("commands.reconcile", error, reconcileRefusalLine(error, subject.state)));
      } finally {
        inFlight.current.delete(intent);
        setReconciling(false);
      }
    },
    [actor, batch, client, command, keys, refetchDetail, refetchRead, refetchSelection, selectionOn, sessionId, workspace, workspaceKey],
  );

  const retry = useCallback(async () => {
    if (command === null) return;
    const intent = `retry:${command.command_id}:${command.seq}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setRetrying(true);
    try {
      const answer = await experimentsApi.retryDispatch(command.command_id, { expected_command_seq: command.seq, idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      setWritten((prev) => ({ ...prev, [answer.body.command.command_id]: answer.body.command }));
      clearRefusal("commands.retry_dispatch");
      void refetchRead();
      if (sessionId) void workspace.refetchSnapshot();
      if (selectionOn) void refetchSelection();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("commands.retry_dispatch", error));
    } finally {
      inFlight.current.delete(intent);
      setRetrying(false);
    }
  }, [command, keys, refetchRead, refetchSelection, selectionOn, sessionId, workspace]);

  /* ------------------------------------------------- S6-A1 batch writes */
  const [batchPending, setBatchPending] = useState<Partial<Record<VerifyAction, boolean>>>({});
  const [revisions, setRevisions] = useState<AiNativePlanRevision[]>([]);
  const [controlReceipt, setControlReceipt] = useState<AiNativeControlReceipt | null>(null);
  const [revokeReceipt, setRevokeReceipt] = useState<AiNativeRevokeReceipt | null>(null);
  const [cancelReceipts, setCancelReceipts] = useState<Record<string, AiNativeRunCancelReceipt>>({});
  const [confirm, setConfirm] = useState<"revoke" | "cancel" | null>(null);
  const [pinnedNodeId, setPinnedNodeId] = useState<string | null>(null);
  /** One write of the batch: one key per intent (reused after a transit failure), locked while pending, nothing shown before the answer. */
  const batchWrite = useCallback(
    async <T,>(action: VerifyAction, intent: string, send: (key: string) => Promise<T>, done: (body: T) => void) => {
      if (inFlight.current.has(intent)) return;
      inFlight.current.add(intent);
      setBatchPending((prev) => ({ ...prev, [action]: true }));
      try {
        const body = await send(keys.keyFor(intent));
        keys.settle(intent);
        clearRefusal(action);
        done(body);
        void refetchDetail();
        if (sessionId) void workspace.refetchSnapshot();
        if (selectionOn) void refetchSelection();
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        pushRefusal(refusalOf(action, error, null, plan?.plan_revision_id ?? null));
      } finally {
        inFlight.current.delete(intent);
        setBatchPending((prev) => ({ ...prev, [action]: false }));
      }
    },
    [keys, plan, refetchDetail, refetchSelection, selectionOn, sessionId, workspace],
  );
  const holdRevision = useCallback(
    (revision: AiNativePlanRevision) => {
      client.setQueryData(aiNativeKeys.plan(actor, workspaceKey, revision.plan_revision_id), heldCopy(revision));
      setRevisions((prev) => [...prev.filter((item) => item.plan_revision_id !== revision.plan_revision_id), revision]);
    },
    [actor, client, workspaceKey],
  );
  const steer = (kind: AiNativeSteer["kind"] & ("CHEAPEST_ONLY" | "CHEAPEST_FIRST")) => {
    if (plan === null || detail === null) return;
    void batchWrite(
      "experiments.steer",
      `steer:${plan.plan_revision_id}:${kind}`,
      (key) => experimentsApi.steer(detail.experiment.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind }, idempotency_key: key }),
      (answer) => holdRevision(answer.body),
    );
  };
  const reviewRemaining = () => {
    if (plan === null || detail === null) return;
    void batchWrite(
      "experiments.review_remaining",
      `remaining:${plan.plan_revision_id}`,
      (key) => experimentsApi.remainingPlan(detail.experiment.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key }),
      (answer) => holdRevision(answer.body),
    );
  };
  /* Q-01: one node per click; a 202 is a dispatch intent for that node, never a run. */
  const runRest = () => {
    if (plan === null || detail === null) return;
    void batchWrite(
      "experiments.dispatch_remaining",
      `dispatch:${plan.plan_revision_id}`,
      (key) => experimentsApi.dispatchRemaining(detail.experiment.experiment_id, { plan_revision_id: plan.plan_revision_id, idempotency_key: key }),
      (answer) => {
        setDispatched((prev) => ({ ...prev, [answer.body.command.node_id]: answer.body }));
        setWritten((prev) => ({ ...prev, [answer.body.command.command_id]: answer.body.command }));
      },
    );
  };
  const controlDispatch = (control: "PAUSE_DISPATCH" | "RESUME_DISPATCH") => {
    if (detail === null) return;
    const seq = detail.dispatch_control?.seq ?? 0;
    void batchWrite(
      control === "PAUSE_DISPATCH" ? "experiments.pause_dispatch" : "experiments.resume_dispatch",
      `control:${detail.experiment.experiment_id}:${control}:${seq}`,
      (key) => experimentsApi.control(detail.experiment.experiment_id, { control, expected_control_seq: seq, idempotency_key: key }),
      (answer) => setControlReceipt(answer.body),
    );
  };
  const revokeApproval = () => {
    if (approval === null) return;
    void batchWrite(
      "approvals.revoke",
      `revoke:${approval.approval_id}`,
      (key) => experimentsApi.revoke(approval.approval_id, { idempotency_key: key }),
      (answer) => {
        setRevokeReceipt(answer.body);
        setConfirm(null);
      },
    );
  };
  const cancelRun = (target: Pick<AiNativeCommandSummary, "command_id" | "seq">) => {
    void batchWrite(
      "research.cancel_run",
      `cancel:${target.command_id}:${target.seq}`,
      (key) => experimentsApi.cancelRun(target.command_id, { expected_command_seq: target.seq, reason: CANCEL_REASON, idempotency_key: key }),
      (answer) => {
        setCancelReceipts((prev) => ({ ...prev, [answer.body.command_id]: answer.body }));
        setConfirm(null);
      },
    );
  };
  // S11-B5 (BR-76): start / stop the consented continuation (server affordances; the receipt is the continuation the server derived).
  const [continuationReceipt, setContinuationReceipt] = useState<AiNativeBatchContinuation | null>(null);
  const continuationWrite = (action: "START" | "STOP") => {
    if (plan === null || detail === null) return;
    const seq = detail.continuation?.seq ?? 0;
    void batchWrite(
      action === "START" ? "experiments.start_continuation" : "experiments.stop_continuation",
      `continuation:${detail.experiment.experiment_id}:${action}:${seq}`,
      (key) => experimentsApi.continuation(detail.experiment.experiment_id, { action, plan_revision_id: plan.plan_revision_id, expected_continuation_seq: seq, idempotency_key: key }),
      (answer) => {
        setContinuationReceipt(answer.body.continuation);
        void client.invalidateQueries({ queryKey: aiNativeKeys.runnerStatus(actor, workspaceKey, detail.experiment.experiment_id) }); // S12-P4B (QF-04-14)
      },
    );
  };
  // end S11-B5
  // S10-A1 (BR-78): the user's node selection is also stored for this view context, so the next turn's context names it
  // (ids only, `UI_SELECTION`); a repeat writes nothing on the server; a flag-off answer stops further calls quietly.
  const [selectionNote, setSelectionNote] = useState<string | null>(null);
  const selectionOff = useRef(false);
  /*
   * S12-P4A (QF-04-18): one selection POST in flight per view context. A click while one is pending is held as the
   * newest wish and sent after the answer (latest wins, never two concurrent writes); a selection equal to the one the
   * server last confirmed is not sent again. The request body has no idempotency key (strict contract): the server
   * dedups by value (`replayed: true`), which this guard keeps from being raced.
   */
  const selectionFlight = useRef<{ sending: string | null; queued: { experimentId: string; nodeId: string } | null; stored: string | null }>({ sending: null, queued: null, stored: null });
  const storeSelection = useCallback(
    async (experimentId: string, nodeId: string): Promise<void> => {
      if (sessionId === null || selectionOff.current) return;
      const flight = selectionFlight.current;
      const key = `${experimentId}|${nodeId}`;
      if (flight.sending !== null) {
        flight.queued = flight.sending === key ? null : { experimentId, nodeId };
        return;
      }
      if (flight.stored === key) return;
      flight.sending = key;
      try {
        const stored = await selectionApi.set(sessionId, viewContextId, { experiment_id: experimentId, node_id: nodeId });
        flight.stored = key;
        setSelectionNote(`${SELECTION_STORED} · ${stored.selection_id ?? "no selection id"} · seq ${stored.seq}${stored.replayed ? " · unchanged" : ""}`);
      } catch (error) {
        const refusal = toAiNativeRefusal(error);
        if (refusal.notEnabled || refusal.code === "AI_NATIVE_CONTEXT_V1_NOT_ENABLED") {
          selectionOff.current = true;
          flight.queued = null;
          setSelectionNote(null);
          return;
        }
        setSelectionNote(`selection not stored · ${refusal.message}`);
      } finally {
        flight.sending = null;
        const next = flight.queued;
        flight.queued = null;
        if (next !== null) void storeSelectionRef.current(next.experimentId, next.nodeId);
      }
    },
    [sessionId, viewContextId],
  );
  const storeSelectionRef = useRef(storeSelection);
  storeSelectionRef.current = storeSelection;
  // end S10-A1
  const selectNode = (nodeId: string) => {
    if (detail === null) return;
    setSelection({ experimentId: detail.experiment.experiment_id, nodeId });
    void storeSelection(detail.experiment.experiment_id, nodeId); // S10-A1 (BR-78)
  };
  // end S6-A1

  /* Q-08: reconcile automatically at most three times (2 s, 5 s, 15 s) while enabled, then a manual action. */
  const reconcileAffordance = command ? affordanceFor(actions, "commands.reconcile", command.command_id) : null;
  const reconcileEnabled = command !== null && view === "unknown" && (reconcileAffordance ? reconcileAffordance.enabled : command.next_action_ids.includes("commands.reconcile"));
  const autoTries = useRef<Record<string, number>>({});
  const [autoCount, setAutoCount] = useState<Record<string, number>>({});
  /* S6-A1: in a batch, every OUTCOME_UNKNOWN node's command is a target (the selected one first); each gets at most three automatic calls. */
  const unknownTargets: (AiNativeCommandSummary | AiNativeCommandRead)[] = [];
  /* PV10 lead fix: a command whose reconcile already answered FOUND is never reconciled again automatically, even while the re-read is still in flight. */
  const foundCommands = new Set(localReconciles.filter((item) => item.answer === "FOUND").map((item) => item.command_id));
  if (view === "unknown" && command && reconcileEnabled && !foundCommands.has(command.command_id) && autoReconcileAllowed(command) /* S11-B5 (F8-10) */) unknownTargets.push(command);
  if (batch) {
    for (const node of headNodes) {
      const target = newer(node.command ? reads[node.command.command_id] : null, node.command);
      if (!target || target.state !== "OUTCOME_UNKNOWN" || foundCommands.has(target.command_id) || unknownTargets.some((item) => item.command_id === target.command_id)) continue;
      if (!autoReconcileAllowed(target)) continue; // S11-B5 (F8-10): the stranded sweep's answer cannot change; the manual action stays
      const row = affordanceFor(actions, "commands.reconcile", target.command_id);
      if (row ? row.enabled : target.next_action_ids.includes("commands.reconcile")) unknownTargets.push(target);
    }
  }
  const autoTarget = unknownTargets.find((item) => (autoCount[item.command_id] ?? 0) < VERIFY_TIMING.reconcileMs.length) ?? null;
  const unknownCommand = autoTarget?.command_id ?? null;
  /* S5-A1 F2 #2: the timer keys on the attempt count, not on the callback identity. A refusal that changes
     nothing else (409 lease-live) still schedules the next try, and a poll re-render does not reset it. */
  const reconcileRef = useRef(reconcile);
  reconcileRef.current = reconcile;
  const autoTargetRef = useRef(autoTarget);
  autoTargetRef.current = autoTarget;
  const autoAttempts = unknownCommand ? autoCount[unknownCommand] ?? 0 : 0;
  useEffect(() => {
    if (unknownCommand === null || reconciling) return;
    const tries = autoTries.current[unknownCommand] ?? 0;
    if (tries >= VERIFY_TIMING.reconcileMs.length) return;
    const timer = window.setTimeout(() => {
      autoTries.current[unknownCommand] = tries + 1;
      setAutoCount((prev) => ({ ...prev, [unknownCommand]: tries + 1 }));
      void reconcileRef.current(`auto-${tries + 1}`, autoTargetRef.current);
    }, VERIFY_TIMING.reconcileMs[tries]);
    return () => window.clearTimeout(timer);
  }, [unknownCommand, reconciling, autoAttempts]);
  const autoDone = view === "unknown" && command ? (autoCount[command.command_id] ?? 0) >= VERIFY_TIMING.reconcileMs.length : false;
  const stranded = view === "unknown" && command !== null && command.reason_code === STRANDED_REASON; // S11-B5 (F8-10)

  /* WAITING_RESOURCE: never retried automatically; the button opens only after retry_after_seconds and the server's affordance. */
  const quota = quotaFacts(command);
  const retryAt = view === "quota" && quota.retryAfter !== null && quota.at !== null ? quota.at + quota.retryAfter * 1000 : null;
  const [now, setNow] = useState(() => Date.now());
  const { refetchSnapshot } = workspace;
  useEffect(() => {
    if (retryAt === null) return;
    const wait = retryAt - Date.now();
    if (wait <= 0) return;
    const timer = window.setTimeout(() => {
      setNow(Date.now());
      if (sessionId) void refetchSnapshot();
    }, wait);
    return () => window.clearTimeout(timer);
  }, [retryAt, sessionId, refetchSnapshot]);
  const retryAffordance = command ? affordanceFor(actions, "commands.retry_dispatch", command.command_id) : null;
  const retryReady = retryAt === null || Math.max(now, Date.now()) >= retryAt;
  const retryState = !retryReady
    ? blocked(reasonText("AI_NATIVE_REASON_RETRY_NOT_YET"), "PRECONDITION")
    : !batch && retryAffordance && !retryAffordance.enabled && retryAffordance.reason_code === "AI_NATIVE_REASON_APPROVAL_REVOKED"
      ? blocked(retryAffordance.reason_detail ?? REASON_REVOKED, "SOURCE_INVALID") // S12-P29: `reasonText` here names a batch control, as on the approve block
      : actionState(retryAffordance, command?.next_action_ids.includes("commands.retry_dispatch") ? "retry not offered in this session" : "nothing to retry", retrying ? "retrying · one request per click" : null);

  /* A command transition read by the poll moves the session axes too (plan, node, run, affordances): read the snapshot again so every panel shows one projection (RV45-01). */
  const transition = command ? commandTransitionKey(command) : null;
  const lastTransition = useRef<string | null>(null);
  const { refetchSnapshot: refetchAxes } = workspace;
  useEffect(() => {
    if (transition === null) return;
    if (lastTransition.current !== null && lastTransition.current !== transition && sessionId) void refetchAxes();
    lastTransition.current = transition;
  }, [transition, sessionId, refetchAxes]);
  /* S6-A1: a transition of another moving node moves the counts and the head nodes: read the experiment and the snapshot again. */
  const othersKey = Object.values(otherReads).map((item) => commandTransitionKey(item)).sort().join("|");
  const lastOthers = useRef<string | null>(null);
  useEffect(() => {
    if (!batch) return;
    if (lastOthers.current !== null && lastOthers.current !== othersKey) {
      void refetchDetail();
      if (sessionId) void refetchAxes();
    }
    lastOthers.current = othersKey;
  }, [batch, othersKey, refetchDetail, sessionId, refetchAxes]);

  /* ----------------------------------------------------------- live region */
  const [liveText, setLiveText] = useState("");
  /* `quiet`: nodes whose moves to READY / PLANNED / DISPATCHING are the effect of a receipt just said (approval, dispatch, pause, revoke): seeded, not said twice; the first other move is said and ends the quiet. */
  const liveSeen = useRef<{ approvals: Set<string>; command: string | null; reconciles: Set<string>; nodes: Map<string, string>; receipts: Set<string>; quiet: Set<string> }>({
    approvals: new Set(),
    command: null,
    reconciles: new Set(),
    nodes: new Map(),
    receipts: new Set(),
    quiet: new Set(),
  });
  /* S6-A1: every node's transition key (state + run) from the head nodes and the newer command reads. */
  const nodeLive = headNodes.map((node) => {
    const current = newer(node.command ? reads[node.command.command_id] : null, node.command);
    const live = current && node.command && written[current.command_id] && written[current.command_id].seq > current.seq ? written[current.command_id] : current;
    return { node, command: live, key: nodeTransitionKey(node, live) };
  });
  const nodeLiveKey = nodeLive.map((item) => item.key).join("|");
  const nodeLiveRef = useRef(nodeLive);
  nodeLiveRef.current = nodeLive;
  const batchReceiptsKey = [
    ...Object.values(dispatched).map((item) => `dsp:${item.command.command_id}:${item.pacing.pacing_id}`),
    ...revisions.map((item) => `rev:${item.plan_revision_id}`),
    controlReceipt ? `ctl:${controlReceipt.control.control_id}` : "",
    revokeReceipt ? `rvk:${revokeReceipt.revocation.revocation_id}` : "",
    ...Object.values(cancelReceipts).map((item) => `rcx:${item.cancel_id}`),
  ].join("|");
  useEffect(() => {
    const seen = liveSeen.current;
    const lines: string[] = [];
    for (const item of Object.values(receipts)) {
      if (!seen.approvals.has(item.approval.approval_id)) {
        seen.approvals.add(item.approval.approval_id);
        lines.push(batch ? batchApprovalAnnouncement(item, headNodes, runtime) : approvalAnnouncement(item.approval, item.command, runtime));
        seen.command = commandTransitionKey(item.command);
        for (const id of item.approval.node_ids) seen.quiet.add(id);
        for (const entry of nodeLiveRef.current) if (entry.node.node_id === item.command.node_id) seen.nodes.set(entry.node.node_id, nodeTransitionKey(entry.node, item.command));
      }
    }
    if (batch) {
      for (const item of Object.values(dispatched)) if (!seen.receipts.has(`dsp:${item.command.command_id}:${item.pacing.pacing_id}`)) seen.quiet.add(item.command.node_id);
      if (controlReceipt && !seen.receipts.has(`ctl:${controlReceipt.control.control_id}`)) for (const entry of nodeLiveRef.current) seen.quiet.add(entry.node.node_id);
      if (revokeReceipt && !seen.receipts.has(`rvk:${revokeReceipt.revocation.revocation_id}`)) for (const entry of nodeLiveRef.current) seen.quiet.add(entry.node.node_id);
      /* Each node transition once; the first read of a node only seeds what was already true. */
      for (const entry of nodeLiveRef.current) {
        const id = entry.node.node_id;
        const before = seen.nodes.get(id);
        const state = entry.command?.state ?? entry.node.state;
        if (before === undefined) seen.nodes.set(id, entry.key);
        else if (before !== entry.key) {
          seen.nodes.set(id, entry.key);
          const consequence = seen.quiet.has(id) && (state === "READY" || state === "PLANNED" || state === "DISPATCHING");
          if (!consequence) {
            seen.quiet.delete(id);
            lines.push(nodeAnnouncement(entry.node, entry.command, runtime));
          }
        }
      }
      for (const item of Object.values(dispatched)) {
        const key = `dsp:${item.command.command_id}:${item.pacing.pacing_id}`;
        if (seen.receipts.has(key)) continue;
        seen.receipts.add(key);
        const node = headNodes.find((row) => row.node_id === item.command.node_id);
        lines.push(`${node ? nodeLabel(node) : item.command.node_id} · ${item.label} · ${item.command.command_id} ${item.command.state} · pacing ${item.pacing.decision}`);
      }
      for (const item of revisions) {
        const key = `rev:${item.plan_revision_id}`;
        if (seen.receipts.has(key)) continue;
        seen.receipts.add(key);
        lines.push(`${item.plan_revision_id} · rev ${item.seq} · ${item.compilation_status} · a new revision asks a new approval`);
      }
      if (controlReceipt && !seen.receipts.has(`ctl:${controlReceipt.control.control_id}`)) {
        seen.receipts.add(`ctl:${controlReceipt.control.control_id}`);
        lines.push(controlAck(controlReceipt));
      }
      if (revokeReceipt && !seen.receipts.has(`rvk:${revokeReceipt.revocation.revocation_id}`)) {
        seen.receipts.add(`rvk:${revokeReceipt.revocation.revocation_id}`);
        lines.push(revokeAck(revokeReceipt));
      }
    } else if (command) {
      const key = commandTransitionKey(command);
      if (key !== seen.command) {
        if (seen.command !== null) lines.push(commandAnnouncement(command, runtime));
        seen.command = key;
      }
    }
    for (const item of Object.values(cancelReceipts)) {
      if (seen.receipts.has(`rcx:${item.cancel_id}`)) continue;
      seen.receipts.add(`rcx:${item.cancel_id}`);
      lines.push(cancelAck(item, runtime));
    }
    for (const item of reconciles) {
      if (!seen.reconciles.has(item.reconcile_id)) {
        seen.reconciles.add(item.reconcile_id);
        lines.push(reconcileAnnouncement(item, runtime));
      }
    }
    for (const item of batch ? localReconciles : []) {
      if (!seen.reconciles.has(item.reconcile_id)) {
        seen.reconciles.add(item.reconcile_id);
        lines.push(reconcileAnnouncement(item, runtime));
      }
    }
    if (lines.length > 0) setLiveText(lines.join(" ; "));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keys stand for the receipts and node facts they name
  }, [receipts, command, reconciles, runtime, batch, nodeLiveKey, batchReceiptsKey]);

  /* --------------------------------------------------------------- chart */
  const pins = useMemo(() => snapshot?.context.pinned_refs ?? [], [snapshot]);
  const bindingRef = pinnedMarketOf(pins);
  const bindingQuery = useMarketBinding(actor, workspaceKey, bindingRef);
  const binding = bindingQuery.data?.body ?? null;
  const barsQuery = useBarsPage(actor, workspaceKey, binding, null);
  const page = barsQuery.data?.body ?? null;
  const fixtureBars = binding?.source_kind === "FIXTURE";
  const [cursor, setCursor] = useState<number | null>(null);
  /* W3A (QF-SH-25, QF-SH-26): legend hide / show / remove are presentation patches and a brush is the reader's selection, as on 03 / 05 / 06; nothing is written. */
  const [patches, setPatches] = useState<ChartPresentationPatch[]>([]);
  const [brushed, setBrushed] = useState<ChartSelection | null>(null);
  const scene = useMemo(() => {
    const built = patches.reduce(applyPresentation, buildScene({ market: page && binding ? { page, snapshot: { ref: binding.snapshot.ref, digest: binding.snapshot.digest ?? null } } : null, previews: [], binding: null, max_display_rows: 600 }));
    const shown = shownRange(brushed, pins, binding)?.range ?? null;
    return withCursor(shown ? withSelection(built, shown) : built, cursor);
  }, [page, binding, cursor, patches, brushed, pins]);

  /* -------------------------------------------------------- cold picker */
  // S12-P10 (A2 §9.6, QE-J06): the batch composer opens on demand; its config sources come from the same sources read.
  const [composerOpen, setComposerOpen] = useState(false);
  const [composer, setComposer] = useState<BatchComposerInputs>(() => emptyComposer());
  const [composerTarget, setComposerTarget] = useState<{ experimentId: string; head: string | null } | null>(null);
  const [composerPlan, setComposerPlan] = useState<AiNativePlanRevision | null>(null);
  const [composerRefusal, setComposerRefusal] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  // end S12-P10
  const sourcesQuery = useAuthoringSources(actor, workspaceKey, (view === "cold" && plan === null) || composerOpen); // PV10: no source picker read once a plan exists (batch); S12-P10: + the open composer
  /* S12-P4A (QF-04-01): with a session snapshot the cold Prepare follows its experiments.prepare row (absent is not enabled);
     without a session there is no snapshot to publish one and the server alone decides (the experiment is created without a session). */
  const coldPrepareRow = affordanceFor(actions, "experiments.prepare", null);
  const coldPrepareBlock: { reason: string; kind: DisabledKind } | null =
    snapshot === null ? null : coldPrepareRow === null ? { reason: PREPARE_NOT_OFFERED, kind: "NOT_ENABLED" } : coldPrepareRow.enabled ? null : { reason: reasonText(coldPrepareRow.reason_code), kind: reasonKindOf(coldPrepareRow.reason_code) };
  const prepareFrom = useCallback(
    async (row: ProbeSourceRow) => {
      if (row.versionId === null || row.digest === null) return;
      const intent = `prepare:${row.versionId}:${row.digest}`;
      if (inFlight.current.has(intent)) return;
      inFlight.current.add(intent);
      setPreparing(true);
      try {
        const answer = await experimentsApi.create({
          ...(sessionId ? { session_id: sessionId } : {}),
          question: probeQuestion(row.versionId),
          spec: probeSpecFrom({ receipt: { alpha_id: row.alphaId, alpha_version_id: row.versionId, source_digest: row.digest }, binding, pins: null }),
          idempotency_key: keys.keyFor(intent),
        });
        keys.settle(intent);
        if (answer.body.plan_revision) client.setQueryData(aiNativeKeys.plan(actor, workspaceKey, answer.body.plan_revision.plan_revision_id), heldCopy(answer.body.plan_revision));
        setPicked(answer.body.experiment.experiment_id);
        clearRefusal("experiments.prepare");
        if (sessionId) void workspace.refetchSnapshot();
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        pushRefusal(refusalOf("experiments.prepare", error));
      } finally {
        inFlight.current.delete(intent);
        setPreparing(false);
      }
    },
    [actor, binding, client, keys, sessionId, workspace, workspaceKey],
  );

  /*
   * S12-P10 (A2 §9.6, QE-J06): `Check batch plan` — route 1 creates this composer's experiment once (session + the
   * person's question, no spec), then route 4 compiles the typed batch on it with the expected head; 04 then reads that
   * experiment (as the cold Prepare does: the session's latest experiment, picked here). One intent per exact body,
   * locked while pending; a refusal is said verbatim in the composer and changes nothing on screen.
   */
  const composerSources = useMemo(() => probeSources(sourcesQuery.data?.body ?? null), [sourcesQuery.data]);
  /* S12-P11 (DX-349 draft): the Run Library's completed runs of each picked alpha, read only while the composer is open. */
  const reuseCandidates = useReuseCandidates(actor, snapshot?.workspace_id ?? null, composerAlphas(composer, composerSources), composerOpen);
  const checkBatch = useCallback(async () => {
    if (sessionId === null || composerIssues(composer, composerSources).length > 0) return;
    const lock = "batch-composer";
    if (inFlight.current.has(lock)) return;
    inFlight.current.add(lock);
    setComposing(true);
    const fail = (error: unknown) => {
      const refusal = toAiNativeRefusal(error);
      setComposerRefusal(`${CTA_CHECK_BATCH} · not done · ${refusal.code ? `${refusal.status} ${refusal.code} · ` : ""}${refusal.detail ?? refusal.message}`);
    };
    try {
      let target = composerTarget;
      if (target === null) {
        const question = composer.question.trim();
        const createIntent = `batch-create:${sessionId}:${question}`;
        try {
          const created = await experimentsApi.create({ session_id: sessionId, question, idempotency_key: keys.keyFor(createIntent) });
          keys.settle(createIntent);
          target = { experimentId: created.body.experiment.experiment_id, head: created.body.experiment.head_plan_revision_id };
          setComposerTarget(target);
        } catch (error) {
          if (!isTransit(error)) keys.settle(createIntent);
          fail(error);
          return;
        }
      }
      /* The head the server last published for this experiment (its read once 04 shows it), else the composer's own answer. */
      const head = detail && detail.experiment.experiment_id === target.experimentId ? detail.experiment.head_plan_revision_id : target.head;
      const spec = batchSpecOfComposer(composer, composerSources);
      const intent = `batch-compile:${target.experimentId}:${head ?? "none"}:${JSON.stringify(spec)}`;
      try {
        const answer = await experimentsApi.compile(target.experimentId, { expected_head_plan_revision_id: head, spec, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        client.setQueryData(aiNativeKeys.plan(actor, workspaceKey, answer.body.plan_revision_id), heldCopy(answer.body));
        void client.invalidateQueries({ queryKey: aiNativeKeys.experiment(actor, workspaceKey, target.experimentId) });
        setComposerTarget({ experimentId: target.experimentId, head: answer.body.plan_revision_id });
        setComposerPlan(answer.body);
        setComposerRefusal(null);
        setSelection(null);
        setPinnedNodeId(null);
        setPicked(target.experimentId);
        void workspace.refetchSnapshot();
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        fail(error);
      }
    } finally {
      inFlight.current.delete(lock);
      setComposing(false);
    }
  }, [actor, client, composer, composerSources, composerTarget, detail, keys, sessionId, workspace, workspaceKey]);
  // end S12-P10

  /* S11-A1: the session refusal returns after the last hook (below); an early return here changed the hook count when the refusal landed (React error 300, flag off). */

  /* ------------------------------------------------------- derived facts */
  const readRefusals = [listQuery.error, detailQuery.error, planQuery.error].filter((item) => item !== null && item !== undefined).map((item) => toAiNativeRefusal(item));
  const flagOff = readRefusals.find((item) => item.notEnabled && item.code === "AI_NATIVE_EXPERIMENTS_NOT_ENABLED") ?? null;
  const readDenied = readRefusals.find((item) => item.notFound) ?? null;
  const dispatchOff = refusals.find((item) => item.code === "AI_NATIVE_DISPATCH_NOT_ENABLED") ?? null;
  const approveAffordance = affordanceFor(actions, "experiments.approve", plan?.plan_revision_id ?? null);
  /* S12-P29: `reasonText` for REVOKED sends the reader to Review remaining work, a batch control; a probe has none, so the probe reads the server's own sentence. */
  const revokedProbe = !batch && approveAffordance && !approveAffordance.enabled && approveAffordance.reason_code === "AI_NATIVE_REASON_APPROVAL_REVOKED" ? approveAffordance.reason_detail ?? null : null;
  const serverApproveBlock = approveAffordance && !approveAffordance.enabled ? revokedProbe ?? reasonText(approveAffordance.reason_code) : null;
  const approveBlocked =
    flagOff
      ? flagOff.message
      : dispatchOff
        ? dispatchOff.message
        : view === "cold"
          ? approveAffordance && !approveAffordance.enabled && (approveAffordance.reason_code === "AI_NATIVE_REASON_DEPENDENCY_REQUIRED" || approveAffordance.reason_code === "AI_NATIVE_REASON_FLAG_OFF")
            ? serverApproveBlock
            : null
          : sessionId === null
            ? reasonText("AI_NATIVE_REASON_NO_SESSION")
            : approveAffordance === null
              ? "experiments.approve not offered in this session"
              : serverApproveBlock ?? (plan?.execution_manifest_digest ? null : "no manifest digest on this plan");
  /* S6-A1: a declared reuse that failed its re-check blocks this revision's approve; no fresh run is offered (UXB-T038). */
  const reuseRefusal = batch ? refusals.find((item) => item.action === "experiments.approve" && item.code === "REUSE_UNAVAILABLE" && item.planId === plan?.plan_revision_id) ?? null : null;
  // S12-P4A (QF-04-01): Check plan compiles only under the server's experiments.prepare row for this experiment (absent is not enabled).
  const compileRow = detail ? affordanceFor(actions, "experiments.prepare", detail.experiment.experiment_id) : null;
  const compileGate = flagOff ? flagOff.message : compileRow === null ? PREPARE_NOT_OFFERED : compileRow.enabled ? null : reasonText(compileRow.reason_code);
  const s5Cta = ctaModel({ view, plan, approveBlocked, compileBlocked: compileGate, approving, compiling, ordinal: detail?.ordinal, revoked: revokedProbe }); // S10-A1 (F8-05): + ordinal; S12-P29: + revoked
  // S11-F2 (A 3.9): the experiment read's count, else the session axis's for this experiment (both server-published); none → null, never 0.
  const axisCounts = snapshot?.axes.experiment && snapshot.axes.experiment.experiment_id === experimentId ? snapshot.axes.experiment.counts : null;
  const notStarted = detail?.counts?.not_started_nodes ?? axisCounts?.not_started_nodes ?? null;
  const remainingAffordance = affordanceFor(actions, "experiments.review_remaining", plan?.plan_revision_id ?? null);
  const remainingState = actionState(remainingAffordance, "experiments.review_remaining not offered in this session");
  const cta = batch
    ? batchCtaModel({
        view: bView,
        plan,
        approval,
        notStarted,
        approveBlocked: reuseRefusal ? `REUSE_UNAVAILABLE · PAUSE_FOR_REVIEW${reuseRefusal.facts ? ` · ${reuseRefusal.facts}` : ""}` : approveBlocked,
        remainingBlocked: remainingState.enabled ? null : remainingState.reason,
        compileBlocked: compileGate, // S12-P4A (QF-04-01)
        approving,
        compiling,
        remaining: batchPending["experiments.review_remaining"] === true,
        incompleteReason: REASON_INCOMPLETE,
        checkPlanTitle: CHECK_PLAN_TITLE,
      })
    : pacingWait !== null
      ? { ...s5Cta, reason: PACING_WAIT_REASON } // S12-P12 (p12b)
      : s5Cta;
  const chip = batch ? batchChip(bView, headerChip) : pacingWait !== null ? PACING_WAIT_CHIP : headerChip(view);
  /* S6-A1: the run stage of a batch node a S5 view does not cover (reused, skipped, not started, waiting, reconciled). */
  const selectedReconcile = reconciles.length > 0 ? reconciles[reconciles.length - 1] : null;
  const batchStage = batch
    ? batchRunStage({ view: nodeV, node: selectedNode, runtime, notStarted, reconciled: selectedReconcile, runId, dispatched: selectedNodeId ? dispatched[selectedNodeId] ?? null : null })
    : null;
  const stages = stageChips({ view, plan, command, registration: null, runtime }).map((item) =>
    item.key === "run" && batchStage
      ? { ...item, label: batchStage.label, tone: batchStage.tone, detail: batchStage.detail }
      : item.key === "run" && pacingWaitSays !== null
        ? { ...item, label: "run · waiting", tone: "gold" as const, detail: `run · ${pacingWaitSays}` } // S12-P12 (p12b)
        : item,
  );
  const currentStage: StageChip["key"] = view === "quota" ? "preflight" : "run";
  const stage = stages.find((item) => item.key === (selectedStage ?? currentStage)) ?? stages[stages.length - 1];
  const counts = snapshot?.axes.experiment && snapshot.axes.experiment.experiment_id === experimentId ? snapshot.axes.experiment : null;
  /* S6-A1: the seven count parts from the experiment read (else the snapshot axis), never added up here. */
  const batchCounts = batch ? detail?.counts ?? (counts ? { unresolved_nodes: 0, failed_nodes: 0, ...counts.counts } : null) : null;
  const countsText = batch ? (batchCounts ? batchCountsLine(batchCounts) : null) : counts ? countsLine(counts.counts) : null;
  const revocation = approval ? detail?.revocations?.find((item) => item.approval_id === approval.approval_id) ?? revokeReceipt?.revocation ?? null : null;
  /* Results may be pinned to another node (UXB-T014); unpinning returns to the selection. */
  const pinnedNode = batch && pinnedNodeId && pinnedNodeId !== selectedNodeId ? headNodes.find((node) => node.node_id === pinnedNodeId) ?? null : null;
  const resultsNode = pinnedNode ?? selectedNode;
  const resultsCommand = pinnedNode ? newer(pinnedNode.command ? reads[pinnedNode.command.command_id] : null, pinnedNode.command) : command;
  const resultsNodeView: NodeView = pinnedNode ? nodeView(pinnedNode, resultsCommand) : nodeV;
  const resultsRun = resultsCommand?.run_id ?? (resultsNode?.state === "REUSED" ? resultsNode.reuse?.run_id ?? null : null);
  const resultsReconciles: AiNativeReconcileReceipt[] = resultsCommand && "reconciles" in resultsCommand ? (resultsCommand as AiNativeCommandRead).reconciles : [];
  const resultsLastReconcile = pinnedNode ? resultsReconciles[resultsReconciles.length - 1] ?? null : lastReconcile;
  const cancelAffordance = resultsCommand ? affordanceFor(actions, "research.cancel_run", resultsCommand.command_id) : null;
  const cancelReceipt = resultsCommand ? cancelReceipts[resultsCommand.command_id] ?? null : null;
  const cancelSummary = resultsCommand ? detail?.cancels?.filter((item) => item.command_id === resultsCommand.command_id).slice(-1)[0] ?? null : null;
  const cancelOpen = cancelAffordance !== null && cancelAffordance.enabled && resultsRun !== null && resultsCommand?.run_id === resultsRun;
  /** The `cancel run` row: the S5 row byte for byte unless the server enables cancel or a cancel answer exists (Q-05). */
  const cancelRow = (row: ResultRow): ResultRow => {
    if (cancelReceipt) return { k: "cancel run", v: nativeField(cancelReceipt.upstream, ["status"]) ?? "status not published", note: `${cancelReceipt.cancel_id} · upstream answer verbatim · the run status is read, never re-mapped`, absent: false };
    if (cancelSummary) return { k: "cancel run", v: `${cancelSummary.outcome} · ${cancelSummary.native_status ?? "status not published"} ${cancelSummary.native_code ?? ""}`.trim(), note: `${cancelSummary.cancel_id} · the run status is read, never re-mapped`, absent: false };
    if (cancelOpen) return { k: "cancel run", v: "available · asks for confirmation", note: STOP_NOTE, absent: false };
    return row;
  };
  const s5Results = resultRows({ view, command, lastReconcile })
    .map((row) => (row.k === "cancel run" ? cancelRow(row) : row))
    /* S12-P12 (p12b): the run cell names the pacing wait instead of `admission pending`. */
    .map((row) => (row.k === "run_id" && pacingWaitSays !== null ? { ...row, note: pacingWaitSays, title: `UNBOUND · ${pacingWaitSays}` } : row));
  const results: ResultRow[] = batch
    ? [
        ...batchResultRows({
          view: resultsNodeView,
          node: resultsNode,
          nodes: headNodes,
          plan,
          command: resultsCommand,
          lastReconcile: resultsLastReconcile,
          approval,
          revocation,
          counts: batchCounts,
          dispatched: resultsNode ? dispatched[resultsNode.node_id] ?? null : null,
        }),
        ...(resultsRun ? [cancelRow({ k: "cancel run", v: "NOT_AVAILABLE", note: STOP_NOTE, absent: true })] : []),
      ]
    : s5Results;
  const allowance = counts?.probe_allowance ?? detail?.probe_allowance ?? null;
  const probeSpec = probeSpecOf(plan);
  const lines = plan ? (probeSpec ? planLines(probeSpec) : batchPlanLines(plan)) : null;
  const source = plan ? specSource(plan.spec) : null;
  const sourceLabel = source ? (source.kind === "REGISTERED_ALPHA_VERSION" ? source.alpha_version_id : `${source.revision_id} · workspace draft`) : null;
  // S12-P4A: New Run binds to the registered version (QF-04-21); a workspace draft opens 03 on its exact revision (QF-04-06).
  // S12-P19 (p19c, QF-04-06): a workspace-draft plan compiled on registered bytes binds that version; its source stays WORKSPACE_REVISION.
  const boundVersion = source && source.kind === "WORKSPACE_REVISION" ? planBoundVersion(plan) : null;
  const newRunBinding: NewRunBinding | null = source && source.kind === "REGISTERED_ALPHA_VERSION" ? { alpha_id: source.alpha_id, alpha_version_id: source.alpha_version_id } : boundVersion;
  const refineEntry: RefineEntryState | null = source && source.kind === "WORKSPACE_REVISION" ? { source_ref: { kind: "WORKSPACE_REVISION", draft_id: source.draft_id, revision_id: source.revision_id, digest: source.digest } } : null;
  const facts = attemptFacts(read?.attempts ?? []);
  const approvedAt = approval ? utcTime(approval.issued_at_utc_ms) : null;
  const usage = usageLine(snapshot?.usage_summary ?? null);
  const registrationMissing = plan?.missing.some((row) => row.field_path.join(".") === "source.registration") ?? false;
  /* S12-P19 (p19c, QF-04-21): the run's own row, by target; `affordanceFor` reads the first navigation row, which on the server is the untargeted `ai_native_loop`. */
  const runProgress = resultsRun ? findAffordance(actions, "navigation.resolve", resultsRun) : runId ? findAffordance(actions, "navigation.resolve", runId) : null;
  const progressRun = resultsRun ?? runId;
  const runProgressPath = progressRun && runProgress?.navigation_target?.target_key === "run_progress" ? NAVIGATION_TARGETS.run_progress(progressRun) : null;
  /* S6-A1: batch controls from their affordances; inline reasons in the §8.4 words. */
  const plId = plan?.plan_revision_id ?? null;
  const inFlightNodes = headNodes.filter((node) => node.command && inFlightState(node.command.state)).map((node) => (node.command?.run_id ? runLabel(node.command.run_id, runtime) : `${nodeLabel(node)} ${node.command?.state ?? node.state}`));
  const lastPacing = detail?.pacing && detail.pacing.length > 0 ? [...detail.pacing].sort((left, right) => left.at_utc_ms - right.at_utc_ms)[detail.pacing.length - 1] : null;
  const pacingActive = inFlightNodes.length > 0 ? inFlightNodes : lastPacing && lastPacing.decision === "DEFER" ? lastPacing.active.map((item) => (item.run_id ? runLabel(item.run_id, runtime) : `${item.command_id} ${item.state}`)) : [];
  const pacingText = pacingLine(pacingActive, lastPacing?.limit ?? null);
  const dispatchAffordance = affordanceFor(actions, "experiments.dispatch_remaining", plId);
  const dispatchPending = batchPending["experiments.dispatch_remaining"] === true;
  const runRestState = { enabled: dispatchAffordance !== null && dispatchAffordance.enabled && !dispatchPending, reason: dispatchPending ? "dispatching · one node per click" : batchReason(dispatchAffordance, "experiments.dispatch_remaining not offered in this session", pacingText), detail: null };
  const steerAffordance = affordanceFor(actions, "experiments.steer", plId);
  const steerPending = batchPending["experiments.steer"] === true;
  const steerState = { enabled: steerAffordance !== null && steerAffordance.enabled && !steerPending, reason: steerPending ? "steering · one revision per click" : batchReason(steerAffordance, "experiments.steer not offered in this session", pacingText), detail: null };
  const pauseAffordance = batch ? findAffordance(actions, "experiments.pause_dispatch") : null;
  const resumeAffordance = batch ? findAffordance(actions, "experiments.resume_dispatch") : null;
  const revokeAffordance = batch && approval ? affordanceFor(actions, "approvals.revoke", approval.approval_id) : null;
  /* S11-B5 (BR-76): the consented continuation, driven by this page only while the server says ACTIVE and offers route 12 enabled.
     One step at a time; the key is one per (continuation, node), so a double tick or a transit retry replays; a pacing deferral waits
     (5 s, 10 s, 20 s, then 30 s) and asks again; any other refusal halts the driver until the server's continuation moves. */
  const continuation: AiNativeBatchContinuation | null = batch && detail?.continuation
    ? continuationReceipt && continuationReceipt.experiment_id === detail.experiment.experiment_id && continuationReceipt.seq > detail.continuation.seq ? continuationReceipt : detail.continuation
    : null;
  const startContinuation = batch ? affordanceFor(actions, "experiments.start_continuation", plId) : null;
  const stopContinuation = batch ? affordanceFor(actions, "experiments.stop_continuation", plId) : null;
  const stepKey = continuation ? continuationStepKey(continuation) : null;
  /* S12-P4B (QF-04-14): the runner status decides who steps — BACKEND_RUNNER: never this page; PAGE_FALLBACK (or a refused read): the
     S11-B5 page path below; while the read is in flight nobody steps from here. Polled with ETag while consent is ACTIVE. */
  const runnerQuery = useRunnerStatus(actor, workspaceKey, batch && detail?.continuation ? detail.experiment.experiment_id : null, true);
  const runnerStatus = runnerQuery.data?.body && runnerQuery.data.body.experiment_id === detail?.experiment.experiment_id ? runnerQuery.data.body : null;
  const runnerRefusal = runnerQuery.error ? toAiNativeRefusal(runnerQuery.error) : null;
  const driver = pageDriver(runnerStatus, runnerRefusal ? "refused" : runnerStatus ? "answered" : "loading");
  const [stepping, setStepping] = useState(false);
  const [deferrals, setDeferrals] = useState<{ key: string | null; count: number }>({ key: null, count: 0 });
  const [spentKeys, setSpentKeys] = useState<ReadonlySet<string>>(() => new Set());
  const deferCount = deferrals.key === stepKey ? deferrals.count : 0;
  const driving = shouldStep(continuation, dispatchAffordance?.enabled === true) && stepKey !== null && !spentKeys.has(stepKey) && driver === "PAGE"; // S12-P4B
  const stepRef = useRef<() => Promise<void>>(async () => undefined);
  stepRef.current = async () => {
    if (continuation === null || stepKey === null || plan === null || detail === null || inFlight.current.has(stepKey)) return;
    inFlight.current.add(stepKey);
    setStepping(true);
    try {
      const answer = await experimentsApi.dispatchRemaining(detail.experiment.experiment_id, {
        plan_revision_id: plan.plan_revision_id,
        continuation_id: continuation.continuation_id ?? undefined,
        idempotency_key: stepKey,
      });
      setSpentKeys((prev) => new Set(prev).add(stepKey));
      setDispatched((prev) => ({ ...prev, [answer.body.command.node_id]: answer.body }));
      setWritten((prev) => ({ ...prev, [answer.body.command.command_id]: answer.body.command }));
      clearRefusal("experiments.dispatch_remaining");
      void refetchDetail();
      void runnerQuery.refetch(); // S12-P4B
      if (sessionId) void workspace.refetchSnapshot();
      if (selectionOn) void refetchSelection();
    } catch (error) {
      if (toAiNativeRefusal(error).code === "DISPATCH_PACING_ACTIVE" || isTransit(error)) {
        setDeferrals((prev) => ({ key: stepKey, count: (prev.key === stepKey ? prev.count : 0) + 1 }));
      } else {
        setSpentKeys((prev) => new Set(prev).add(stepKey));
        pushRefusal(refusalOf("experiments.dispatch_remaining", error, null, plan.plan_revision_id));
        void refetchDetail();
      }
    } finally {
      inFlight.current.delete(stepKey);
      setStepping(false);
    }
  };
  useEffect(() => {
    if (!driving || stepping) return;
    const timer = window.setTimeout(() => void stepRef.current(), stepDelay(deferCount));
    return () => window.clearTimeout(timer);
  }, [driving, stepping, stepKey, deferCount]);
  const continuationText = continuationLine(continuation);
  const continuationWait = driving && deferCount > 0 ? `waiting for the active run · next try in ${stepDelay(deferCount) / 1000} s · ${deferCount} deferred` : null;
  const continuationControls: RowControl[] = [
    {
      name: CTA_CONTINUE,
      label: CTA_CONTINUE,
      actionId: "experiments.start_continuation",
      state: actionState(startContinuation, "experiments.start_continuation not offered in this session", batchPending["experiments.start_continuation"] === true ? "starting · one request per click" : null),
      variant: "quiet",
      does: `${startContinuation?.cost_summary ?? CONTINUE_DOES} · ${CONTINUE_TITLE}`,
      onClick: () => continuationWrite("START"),
    },
    {
      name: CTA_STOP_CONTINUE,
      label: CTA_STOP_CONTINUE,
      actionId: "experiments.stop_continuation",
      state: actionState(stopContinuation, "experiments.stop_continuation not offered in this session", batchPending["experiments.stop_continuation"] === true ? "stopping · one request per click" : null),
      variant: "quiet",
      does: STOP_CONTINUE_TITLE,
      onClick: () => continuationWrite("STOP"),
    },
  ];
  // end S11-B5
  /* S11-B5 (BR-71): the person's plan inputs for an INCOMPLETE or DRAFT single probe; `Check plan` compiles them (experiments.prepare, no model). */
  const inputsOpen = !batch && plan !== null && detail !== null && (plan.compilation_status === "INCOMPLETE" || plan.compilation_status === "DRAFT") && "source" in plan.spec;
  const [inputsDraft, setInputsDraft] = useState<{ planId: string; value: PlanInputs } | null>(null);
  // S11-A1 (C4 B5-F15-02): a WORKSPACE_REVISION source reads its B1 contract; `planInputsOf` keeps it only when it names these bytes and parsed.
  const inputsSource = inputsOpen && plan ? ((plan.spec as { source?: { kind?: string; draft_id?: string; revision_id?: string } }).source ?? null) : null;
  const inputsRevision = inputsSource?.kind === "WORKSPACE_REVISION" && inputsSource.draft_id && inputsSource.revision_id ? inputsSource : null;
  const inputsContract = contractOf(useRevisionContract(actor, workspaceKey, inputsRevision?.draft_id ?? null, inputsRevision?.revision_id ?? null).data?.body ?? null);
  const formInputs: PlanInputs | null = inputsOpen && plan ? (inputsDraft?.planId === plan.plan_revision_id ? inputsDraft.value : planInputsOf(plan, inputsContract)) : null;
  const fixedPins = plan ? fixedPinNames(plan, inputsContract) : new Set<string>(); // S12-A3I
  const datasetChoices = useDatasetChoices(actor, workspaceKey, formInputs !== null || composerOpen); // S12-P30A (walk-through #13)
  // end S11-A1
  const setInputs = (patch: Partial<PlanInputs>) => {
    if (plan !== null && formInputs !== null) setInputsDraft({ planId: plan.plan_revision_id, value: { ...formInputs, ...patch } });
  };
  const inputIssues = formInputs ? planInputIssues(formInputs) : [];
  // S11-A1 (C4 B5-F15-01): an INCOMPLETE / DRAFT batch shows its window sets' bounds; `Check plan` compiles the plan's spec with only those replaced.
  const batchInputsOpen = batch && plan !== null && detail !== null && (plan.compilation_status === "INCOMPLETE" || plan.compilation_status === "DRAFT") && "window_sets" in plan.spec;
  const [setsDraft, setSetsDraft] = useState<{ planId: string; value: Record<string, WindowBounds> } | null>(null);
  const formSets: Record<string, WindowBounds> | null = batchInputsOpen && plan ? (setsDraft?.planId === plan.plan_revision_id ? setsDraft.value : windowSetInputsOf(plan.spec as AiNativeBatchSpec)) : null;
  const setIssues = formSets ? windowSetIssues(formSets) : [];
  // end S11-A1
  const prepareAffordance = detail ? affordanceFor(actions, "experiments.prepare", detail.experiment.experiment_id) : null;
  const inputsState = actionState(prepareAffordance, "experiments.prepare not offered in this session", compiling ? REASON_COMPILING : planInputsReason(inputIssues));
  const setsState = actionState(prepareAffordance, "experiments.prepare not offered in this session", compiling ? REASON_COMPILING : planInputsReason(setIssues)); // S11-A1
  // end S11-B5
  // S12-P10: Check batch plan follows the experiments.prepare row (untargeted, like the cold Prepare: it makes its own experiment); a batch belongs to a session.
  const composerRow = affordanceFor(actions, "experiments.prepare", null);
  const composerState: ActionState =
    sessionId === null
      ? blocked(reasonText("AI_NATIVE_REASON_NO_SESSION"), "PRECONDITION")
      : flagOff
        ? blocked(flagOff.message, "NOT_ENABLED")
        : composerRow === null || !composerRow.enabled
          ? actionState(composerRow, PREPARE_NOT_OFFERED)
          : actionState(composerRow, PREPARE_NOT_OFFERED, composing ? REASON_COMPILING : composerOpen ? planInputsReason(composerIssues(composer, composerSources)) : null);
  /* Runs this screen already lists (the selected / pinned run, the head nodes' runs and declared reuses), offered to a reuse row. */
  const composerRuns = [...new Set([runId, resultsRun, ...headNodes.flatMap((node) => [node.command?.run_id ?? null, node.reuse?.run_id ?? null])].filter((id): id is string => typeof id === "string"))];
  const composerStatus = composerTarget
    ? composerPlan && composerPlan.experiment_id === composerTarget.experimentId
      ? `${composerTarget.experimentId} · compiled ${composerPlan.plan_revision_id} · rev ${composerPlan.seq} · ${composerPlan.compilation_status} · ${planBudgetLine(composerPlan)}${composerPlan.missing.length > 0 ? ` · ${composerPlan.missing.length} missing` : ""}${composerPlan.refusals.length > 0 ? ` · ${composerPlan.refusals.length} refused` : ""} · the plan above is the server's answer`
      : `${composerTarget.experimentId} · experiment created · no plan compiled yet`
    : null;
  const composerSourcesNote = sourcesQuery.error ? (
    <StateNotice title="Sources" state={aiNativeRefusalState(toAiNativeRefusal(sourcesQuery.error))} />
  ) : !sourcesQuery.data ? (
    <span className="mono an-note">reading the registered versions…</span>
  ) : sourcesQuery.data.body.registered.availability === "UNAVAILABLE" ? (
    <span className="mono an-absent">registered versions · {sourcesQuery.data.body.registered.absence?.code ?? "UNAVAILABLE"}</span>
  ) : (
    <span className="mono an-absent">no registered version yet · register one on 03</span>
  );
  // end S12-P10
  // S11-A1: every hook above runs on every render; the session refusal returns only now.
  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* ---------------------------------------------------------------- header */
  const onCta = () => {
    if (cta.action === "APPROVE") void approve();
    else if (cta.action === "COMPILE") void compile();
    else if (cta.action === "REMAINING") reviewRemaining(); // S6-A1
  };
  const headerCta = (
    <span className="an-header-cta" data-header-cta>
      <span className="an-action" data-action-id={cta.actionId}>
        <button
          type="button"
          className="an-btn primary"
          disabled={!cta.enabled}
          aria-describedby={cta.reason ? "an-verify-cta-reason" : undefined}
          aria-busy={approving || compiling || batchPending["experiments.review_remaining"] || undefined}
          title={cta.title}
          onClick={onCta}
          data-cta={cta.label}
        >
          {cta.label}
        </button>
        {cta.reason ? (
          <span id="an-verify-cta-reason" className="an-reason mono" data-reason>
            {cta.reason}
          </span>
        ) : null}
      </span>
    </span>
  );
  const identityHead = source ? (source.kind === "REGISTERED_ALPHA_VERSION" ? source.alpha_id : source.draft_id) : "source UNBOUND";
  const identityRest = plan
    ? [
        sourceLabel,
        source?.kind === "REGISTERED_ALPHA_VERSION" || boundVersion ? "registered version" : "workspace draft · not registered", // S12-P19 (p19c)
        plan.spec.data ? `${plan.spec.data.dataset_id} · ${plan.spec.data.symbol} ${plan.spec.data.timeframe}` : "data NOT_RESOLVED",
        lines?.changes ?? "pins not read",
        `${plan.plan_revision_id} · ${plan.compilation_status}`,
      ].join(" · ") + fx
    : flagOff
      ? `no experiment · ${flagOff.message} · chat stays usable`
      : "no experiment · pick a registered version · chat stays usable";

  /* ------------------------------------------------------------------ left */
  const layers = (
    <>
      <LayerGroup name="Market">
        {binding ? <LayerRow name={`${binding.symbol} ${binding.timeframe} candles`} meta={fixtureBars ? "dataset · fixture" : binding.source_kind.toLowerCase()} /> : <LayerRow none name="none" meta="data UNBOUND · no market context" />}
      </LayerGroup>
      <LayerGroup name="QuantBT">
        <LayerRow none={runId === null} name={runId ? runLabel(runId, runtime) : "NO RUN"} meta={runId ? `run · ${evidence?.v ?? "NOT_OBSERVED"}` : "run · UNBOUND"} />
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow none={source === null} name={identityHead} meta={sourceLabel ?? "no source"} />
      </LayerGroup>
    </>
  );
  const tools = (
    <LayerGroup name="Library">
      <LayerRow none name="portal library" meta="NOT_AVAILABLE" />
    </LayerGroup>
  );
  const inspectRows = inspectAt(scene, cursor); // W3A (QF-SH-25): the cursor a click or hover set, as on 03
  const inspector = (
    <>
      {inspectRows.length > 0 ? (
        <div data-bar-inspector>
          {inspectRows.map((row, index) => (
            <Kv key={`${row.layer_id ?? "axis"}-${row.key}-${index}`} k={row.key} v={row.text} absent={row.absent} width={60} />
          ))}
        </div>
      ) : (
        <Kv k="bar" v="hover a bar" absent width={60} />
      )}
      <Kv k="execution" v={runId ? `${runLabel(runId, runtime)} · ${status ?? "status NOT_PUBLISHED"}` : "UNBOUND"} absent={runId === null} title={runId ? "run named by the run authority receipt · a preview is not a fill" : "no run selected"} width={60} />
    </>
  );

  /* ---------------------------------------------------------------- centre */
  const toolbar = (
    <>
      <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 8px" }}>
        {binding ? `${binding.symbol} · ${binding.timeframe}` : "no data"}
      </span>
      <span style={{ flex: 1 }} />
      <span className="mono an-note">Preview — not a QuantBT result</span>
    </>
  );

  const picker = (
    <div className="an-data-card-wrap" data-verify-picker>
      <div className="an-card an-refine-picker">
        <div className="an-card-head">
          <span className="an-card-title">Pick a registered version</span>
          <span className="mono an-note">this workspace</span>
        </div>
        <div className="an-refine-picker-body">
          {sourcesQuery.error ? <StateNotice title="Sources" state={aiNativeRefusalState(toAiNativeRefusal(sourcesQuery.error))} /> : null}
          {sourcesQuery.data || sourcesQuery.error ? null : <span className="mono an-note">reading the sources…</span>}
          {sourcesQuery.data?.body.registered.availability === "UNAVAILABLE" ? (
            <span className="mono an-absent" data-registered-absent>
              registered versions · {sourcesQuery.data.body.registered.absence?.code ?? "UNAVAILABLE"}
              {sourcesQuery.data.body.registered.absence?.native_code ? ` · ${sourcesQuery.data.body.registered.absence.native_code}` : ""}
            </span>
          ) : null}
          {probeSources(sourcesQuery.data?.body ?? null).map((row) =>
            row.versionId === null ? (
              <div key={row.key} className="an-refine-pick-row">
                <span className="mono">{row.alphaId} · built-in · not editable in this loop</span>
                <AbsentAction kind="UPSTREAM" label="built-in" reason="built-in alphas run in Backtest Loop only" />
              </div>
            ) : (
              <div key={row.key} className="an-refine-pick-row" data-pick-version={row.versionId}>
                <span className="mono">
                  {row.alphaId} · {row.label} · {row.lifecycle} · registered
                </span>
                {row.digest === null ? (
                  <AbsentAction kind="SOURCE_INVALID" label="Prepare experiment" reason="source digest not published · cannot bind these bytes" variant="quiet" />
                ) : (
                  <button
                    type="button"
                    className="an-btn quiet"
                    disabled={preparing || flagOff !== null || coldPrepareBlock !== null}
                    aria-describedby={coldPrepareBlock ? "an-verify-prepare-block" : undefined}
                    title={`experiments.prepare · draft plan for ${row.versionId} · you approve compute on 04`}
                    onClick={() => void prepareFrom(row)}
                  >
                    Prepare experiment
                  </button>
                )}
              </div>
            ),
          )}
          {sourcesQuery.data && sourcesQuery.data.body.registered.availability === "AVAILABLE" && sourcesQuery.data.body.registered.entries.length === 0 ? (
            <span className="mono an-absent">no registered version yet · register one on 03</span>
          ) : null}
          {coldPrepareBlock ? (
            <span id="an-verify-prepare-block" className="an-reason mono" data-reason data-reason-kind={coldPrepareBlock.kind} data-prepare-block>
              Prepare experiment · {coldPrepareBlock.reason}
            </span>
          ) : null /* S12-P4A (QF-04-01) */}
          <span className="mono an-note">drafts are checked and registered on 03 · only registered versions run here</span>
          <span className="an-refine-pick-links">
            <NavButton label="Review registration on 03" target="ai_native_refine" refId={sessionId} title="03 Refine · Check candidate, then Register DRAFT" />
            <NavButton label="Open Alpha Import" target="alpha_import" refId={null} title="opens Alpha Import · nothing is carried" />
          </span>
        </div>
      </div>
    </div>
  );

  const stageStrip = (
    <div className="an-verify-stages" data-stage-strip>
      <div className="an-verify-stage-row" role="group" aria-label="stages">
        {stages.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`an-chip an-chip-btn an-stage-chip ${item.tone}`}
            title={item.endpoint}
            aria-pressed={item.key === stage.key}
            data-stage={item.key}
            onClick={() => setSelectedStage((prev) => (prev === item.key ? null : item.key))}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="mono an-verify-stage-detail" title={stage.detail} data-stage-detail>
        {stage.detail}
      </div>
      {stage.key === "register" && refineEntry && !boundVersion && source?.kind === "WORKSPACE_REVISION" ? (
        /* A3-I (QF-04-06): the inline step registers the plan's exact bytes under the server's row; Register on 03 stays when it cannot. */
        <StageRegister source={source} fallback={<NavButton label={REGISTER_ON_03} target="ai_native_refine" refId={sessionId} state={refineEntry} title={REGISTER_ON_03_TITLE} />} />
      ) : null}
    </div>
  );

  let chartBody: ReactNode;
  if (flagOff)
    chartBody = (
      <div className="an-data-card-wrap" data-flag-off>
        <StateNotice title={SCREEN_TITLE} state={aiNativeRefusalState(flagOff)} />
      </div>
    );
  else if (readDenied) chartBody = <div className="an-data-card-wrap"><StateNotice title="Experiment" state={aiNativeRefusalState(readDenied)} /></div>;
  else if (view === "cold" && (experimentId === null || detail !== null || detailQuery.error)) chartBody = picker;
  else if (bindingRef === null) chartBody = <div className="an-chart-empty">data UNBOUND · no market context pinned · the probe reads its data from the plan</div>;
  else if (binding && !barsReadable(binding)) chartBody = <div className="an-chart-empty" data-dataset-binding>{datasetOnlyText(binding.dataset_id)}</div>; // S12-P19 (D2)
  else if (page === null && !barsQuery.error) chartBody = <div className="an-chart-empty">reading bars…</div>;
  else
    chartBody = (
      <div className="an-chart" data-verify-chart>
        {svgChartAdapter.render(scene, {
          onCursor: (index: number | null) => setCursor(index),
          onBrush: (range: ChartSelection) => setBrushed(range), // W3A (QF-SH-26): the composer's @selected-range; pinned only by a Send that names it
          onLegendAction: (layerId: string, action: ChartLegendAction) => {
            if (action === "inputs") return; // 04 has no Inputs tab: the plan's inputs live in the Experiment card
            setPatches((prev) => [...prev, action === "remove" ? { op: "REMOVE_LAYER", layer_id: layerId } : { op: "SET_HIDDEN", layer_id: layerId, hidden: action === "hide" }]);
          },
        })}
      </div>
    );

  const centre = (
    <>
      {stageStrip}
      <div className="an-chart-status mono" data-chart-status>
        {binding ? fixtureBars ? <span className="an-chip grey" data-fixture-badge>FIXTURE BARS · synthetic</span> : <span className="an-chip">{binding.source_kind}</span> : <span className="an-chip grey">data UNBOUND</span>}
        {runtime === "FIXTURE" ? <span className="an-chip grey" data-runtime-fixture>FIXTURE</span> : null}
        <SelectedRangeLine brushed={brushed} pins={pins} binding={binding} onClear={() => setBrushed(null)} />
      </div>
      {/* S12-P7 (DX-335, walk-through #7): 04 compiles saved bytes only; an unsaved 02 buffer of the session's draft is said, never run. */}
      <UnsavedBufferNotice actor={actor} draftId={snapshot?.axes.draft?.draft_id ?? null} headRevisionId={snapshot?.axes.draft?.head_revision_id ?? null} reads="Check plan" sessionId={sessionId} />
      {chartBody}
    </>
  );

  /* ------------------------------------------------------------------ dock */
  const retryButton =
    view === "quota" || pacingWait !== null /* S12-P12 (p12b): the deferred probe is sent only by this click (route 9 re-checks pacing) */ ? (
      <ActionRow
        className="an-verify-actions"
        label="Retry"
        trail={[{ name: "Retry dispatch", label: "Retry dispatch", actionId: "commands.retry_dispatch", state: retryState, variant: "quiet", does: "commands.retry_dispatch · the same command and client intent · one retry, no loop", onClick: () => void retry() }]}
      />
    ) : null;
  const reconcileRow =
    view === "unknown" ? (
      <div className="an-verify-actions" data-reconcile-actions>
        {autoDone || stranded /* S11-B5 */ || !reconcileEnabled ? (
          <ActionRow
            className="an-verify-actions"
            label="Reconcile"
            trail={[
              {
                name: "Reconcile",
                label: "Reconcile",
                actionId: "commands.reconcile",
                state: reconcileEnabled ? { enabled: !reconciling, reason: reconciling ? "reconciling · one lookup per click" : null, detail: null } : actionState(reconcileAffordance, "reconcile not offered for this command"),
                variant: "quiet",
                does: "commands.reconcile · a lookup at the run source, never a new intent",
                onClick: () => void reconcile(`manual-${reconciles.length + 1}`),
              },
            ]}
          />
        ) : (
          <span className="mono an-note" data-auto-reconcile>
            reconciling automatically · {autoCount[command?.command_id ?? ""] ?? 0} of {VERIFY_TIMING.reconcileMs.length}
          </span>
        )}
        {stranded ? (
          <span className="mono an-reason" data-stranded>
            {STRANDED_REASON} · {STRANDED_LINE}
          </span>
        ) : null /* S11-B5 (F8-10) */}
        {refusals.find((item) => item.action === "commands.reconcile") ? (
          <span className="mono an-reason" data-reconcile-refusal>
            {refusals.find((item) => item.action === "commands.reconcile")?.message}
          </span>
        ) : null}
        {lastReconcile && (lastReconcile.answer === "UNKNOWN" || lastReconcile.reason_code === "LOOKUP_UNAVAILABLE_BR14") ? (
          <>
            <span className="mono an-reason" data-lookup-unavailable>
              {reconcileNote(lastReconcile) /* A3-D U-R1: the typed reason or the deadline of an open lookup */}
            </span>
            <NavButton label={OPEN_LIBRARY} target="run_library" refId={null} title="the run library · find the run by its intent · never linked by time" />
          </>
        ) : null}
      </div>
    ) : null;
  /* S6-A1: `Pinned to run …` when Results reads another node than the selection; pin / unpin are view state only. */
  const pinRow =
    batch && pinnedNode && resultsRun ? (
      <div className="an-verify-actions" data-pinned>
        <span className="mono an-note" data-pinned-line title={pinnedLine(resultsRun, nodeLabel(pinnedNode), runtime)}>
          {pinnedLine(resultsRun, nodeLabel(pinnedNode), runtime)}
        </span>
        <button type="button" className="an-btn quiet" title="Results follows the selected node again" onClick={() => setPinnedNodeId(null)}>
          {UNPIN_LABEL}
        </button>
      </div>
    ) : batch && selectedNode && runId ? (
      <div className="an-verify-actions">
        <button type="button" className="an-btn quiet" title={`keep Results on ${runLabel(runId, runtime)} · ${nodeLabel(selectedNode)} while you select other nodes`} onClick={() => setPinnedNodeId(selectedNode.node_id)} data-pin-results>
          {PIN_LABEL}
        </button>
      </div>
    ) : null;
  /* Q-05: cancel only when the server's affordance enables it (confirm dialog); else the S5 line, byte for byte. */
  const cancelLine = cancelOpen ? (
    <span className="an-action" data-action-id="research.cancel_run">
      <button type="button" className="an-btn quiet" title={`research.cancel_run · ${resultsRun ? runLabel(resultsRun, runtime) : ""} · asks the run authority · the answer is shown verbatim`} onClick={() => setConfirm("cancel")} data-cancel-run>
        cancel run
      </button>
    </span>
  ) : (
    <span className="mono an-note">{CANCEL_LINE}</span>
  );
  const resultsTab = (
    <div data-verify-results>
      {pinRow}
      <div className="an-verify-results">
        {results.map((row) => {
          const fixtureValue = row.labelled ? runLabel(row.v, runtime) : row.v; // S5-A1 F2 #3: one run label helper
          return (
            <div key={row.k} className="an-verify-result mono" data-result={row.k}>
              <span className="k">{row.k}</span>
              <span className={`v${row.absent ? " absent" : ""}${row.tone && row.tone !== "plain" ? ` ${row.tone}` : ""}`} title={row.title !== undefined && row.labelled ? runLabel(row.title, runtime) : row.title ?? fixtureValue}>
                {fixtureValue}
              </span>
              <span className="n">{row.note}</span>
            </div>
          );
        })}
      </div>
      {retryButton}
      {reconcileRow}
      {runProgressPath ? (
        <div className="an-verify-actions">
          <NavButton label="open ›" target="run_progress" refId={progressRun} title={`navigation.resolve · run_progress · ${progressRun ? runLabel(progressRun, runtime) : ""} · cancel lives there`} attrs={{ "data-open-progress": runProgressPath }} />
          {cancelLine}
        </div>
      ) : progressRun ? (
        <>
          <AbsentAction kind="NOT_ENABLED" label="open ›" reason="run_progress not offered for this run" variant="quiet" />
          {cancelOpen ? <div className="an-verify-actions">{cancelLine}</div> : null}
        </>
      ) : null}
    </div>
  );
  const consoleTab = (
    <div data-console>
      <div className="mono an-note">published log only</div>
      <div className={`mono ${facts.preflightToken ? "an-console-line" : "an-absent"}`}>preflight · {view === "quota" ? `JIT · ${quota.status ?? "refused"} · ${quota.gate ?? quota.code ?? "gate not published"}` : facts.preflightToken ? `JIT · ${facts.preflightToken}${fx}` : PREFLIGHT_NOT_CREATED}</div>
      {(read?.attempts ?? []).map((attempt) => (
        <div key={attempt.attempt_id} className="mono an-console-line">
          {attempt.attempt_id} · {attempt.kind} · {attempt.outcome ? `${attempt.outcome.outcome} · ${attempt.outcome.native_status ?? "no status"} ${attempt.outcome.native_code ?? ""}`.trim() : "no outcome yet"}
          {attempt.outcome?.late ? " · late" : ""}
        </div>
      ))}
      <div className="mono an-absent">{runId ? "run log · NOT_PUBLISHED · progress via Run Progress" : view === "quota" || view === "rejected" ? "run log · UNBOUND · no run created" : "run log · UNBOUND · no run admitted"}</div>
    </div>
  );
  const dock = {
    results: resultsTab,
    source: (
      <div data-verify-source>
        <div className="mono an-note">registered bytes are read on 03 · this focus binds the version, never edits it</div>
        <Kv k="source" v={sourceLabel ?? "UNBOUND"} absent={sourceLabel === null} width={64} />
        <Kv k="digest" v={source?.digest ?? "not published"} absent={source === null} width={64} />
      </div>
    ),
    plots: (
      <div data-verify-plots>
        <div className="mono an-note">binding is workspace metadata · source file unchanged</div>
        <div className="mono an-absent">helpers · NOT_COMPUTED on 04</div>
      </div>
    ),
    console: consoleTab,
  };

  /* ---------------------------------------------------------- conversation */
  const entries = conversationEntries(projection);
  const failure = projection.lastFailure; // S12-P22B (F39)
  /* S5-A1 F2 #1: `allowance refunded` only when the server's allowance shows it (fewer counted than this experiment's approvals in the session). */
  const sessionApprovals = sessionId ? detail?.approvals.filter((item) => item.session_id === sessionId).length ?? 0 : 0;
  const refunded = view === "expired" && command !== null && expiredUnsent(command) && allowance !== null && allowance.used < sessionApprovals;
  const approvedStatus =
    batch && approval && approval.effective !== "VALID"
      ? { label: `approval ${approval.effective}${fx}`, tone: "gold" } // S6-A1: EXPIRED / REVOKED read as the server says
      : view === "expired"
        ? { label: `approval expired${refunded ? " · allowance refunded" : ""}${fx}`, tone: "gold" }
        : view === "revoked"
          ? { label: `approval revoked${fx}`, tone: "gold" }
        : approval
          ? { label: `approved${fx}`, tone: "teal" }
          : { label: `proposed${fx}`, tone: "grey" };
  const stopAffordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", snapshot.selected.task_id ?? null) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;
  const stopState = actionState(stopAffordance, sessionId === null ? reasonText("AI_NATIVE_REASON_NO_SESSION") : "agent idle", null, { absentKind: "PRECONDITION" });
  const askFollowUp = () => {
    update({ agentTab: "conversation" });
    (document.querySelector('textarea[aria-label="Message"]') as HTMLTextAreaElement | null)?.focus();
  };
  /* ------------------------------------------------ S6-A1 batch card parts */
  const comparability = batch && plan ? comparabilityLine(plan) : null;
  const effectiveText = approval
    ? approval.effective === "REVOKED"
      ? `REVOKED ${utcTime(revocation?.at_utc_ms ?? null)}`
      : approval.effective === "EXPIRED"
        ? `EXPIRED ${utcTime(approval.expires_at_utc_ms)}`
        : `${approval.effective} until ${utcTime(approval.expires_at_utc_ms)}`
    : "NONE · not approved";
  const admittedNodes = headNodes.filter((node) => admittedState(node.state));
  const notStartedNodes = headNodes.filter((node) => node.state === "PLANNED" || node.state === "READY" || node.state === "WAITING_RESOURCE");
  const reuseRows = headNodes.filter((node) => node.reuse && node.reuse.verification.outcome !== "VERIFIED");
  const actionFor = (actionId: string, nodeId: string): AttentionAction | null => {
    switch (actionId) {
      case "experiments.dispatch_remaining":
        return { label: CTA_RUN_REST, enabled: runRestState.enabled, reason: runRestState.reason, onClick: runRest };
      case "experiments.review_remaining":
        return { label: "Review remaining work", enabled: remainingState.enabled && batchPending["experiments.review_remaining"] !== true, reason: remainingState.reason, onClick: reviewRemaining };
      case "experiments.resume_dispatch":
        return { label: "Resume", enabled: resumeAffordance?.enabled === true, reason: resumeAffordance && !resumeAffordance.enabled ? reasonText(resumeAffordance.reason_code) : null, onClick: () => controlDispatch("RESUME_DISPATCH") };
      case "commands.reconcile": {
        const node = headNodes.find((item) => item.node_id === nodeId) ?? null;
        const target = node ? newer(node.command ? reads[node.command.command_id] : null, node.command) : null;
        if (!target) return null;
        /* A3 closing (QE-P20B-unknown-lookup): the same server affordance as the dock's Reconcile, per command, so the two never disagree. */
        const offered = affordanceFor(actions, "commands.reconcile", target.command_id);
        const allowed = offered ? offered.enabled : target.next_action_ids.includes("commands.reconcile");
        const reason = reconciling ? "reconciling · one lookup per click" : !allowed ? (offered ? reasonText(offered.reason_code) : "reconcile not offered for this command") : null;
        return { label: "Reconcile", enabled: allowed && !reconciling, reason, onClick: () => void reconcile(`manual-${target.command_id}-${reconciles.length + 1}`, target) };
      }
      default:
        return null;
    }
  };
  const batchActions = batch ? (
    <>
      {bView === "review" || bView === "incomplete" || bView === "refused" /* S12-P7 (DX-335): the disabled CTA keeps its refused reason */ ? (
        <span className="an-action" data-action-id="experiments.approve">
          <button type="button" className="an-btn primary" disabled={!cta.enabled} title={cta.title} onClick={() => void approve()} aria-describedby={cta.reason ? "an-batch-approve-reason" : undefined}>
            {cta.label}
          </button>
          {cta.reason ? (
            <span id="an-batch-approve-reason" className="an-reason mono" data-reason>
              {cta.reason}
            </span>
          ) : null}
        </span>
      ) : bView === "recover" || bView === "revoked" ? (
        <span className="an-action" data-action-id="experiments.review_remaining">
          <button type="button" className="an-btn primary" disabled={!cta.enabled} title={reviewRemainingTitle(notStarted)} onClick={reviewRemaining} data-card-remaining>
            Review remaining work
          </button>
          {cta.reason ? <span className="an-reason mono" data-reason>{cta.reason}</span> : null}
        </span>
      ) : bView !== "draft" ? (
        <span className="an-action" data-action-id="experiments.approve">
          <button type="button" className="an-btn quiet" disabled title={cta.title} aria-describedby="an-batch-approved-reason">
            {CTA_BATCH_APPROVED}
          </button>
          <span id="an-batch-approved-reason" className="an-reason mono" data-reason>
            {cta.reason}
          </span>
        </span>
      ) : null}
      {approval ? (
        <span className="an-action" data-action-id="experiments.dispatch_remaining">
          <button type="button" className="an-btn quiet" disabled={!runRestState.enabled} aria-busy={dispatchPending || undefined} title={RUN_REST_TITLE} onClick={runRest} aria-describedby={runRestState.reason ? "an-batch-rest-reason" : undefined} data-run-rest>
            {CTA_RUN_REST}
          </button>
          {runRestState.reason ? (
            <span id="an-batch-rest-reason" className="an-reason mono" data-reason data-run-rest-reason>
              {runRestState.reason}
            </span>
          ) : null}
        </span>
      ) : null}
      {approval && (startContinuation || stopContinuation) ? (
        <ActionRow className="an-verify-actions" label="Continuation" trail={continuationControls} extra={<span className="mono an-note" data-continuation-does>{CONTINUE_DOES}</span>} />
      ) : null /* S11-B5 (BR-76) */}
      {bView === "review" || (approval && approval.effective === "VALID") ? (
        <>
          {bView === "review" ? (
            <button type="button" className="an-btn quiet" disabled={!steerState.enabled} title={STEER_FIRST_TITLE} onClick={() => steer("CHEAPEST_FIRST")} data-steer="CHEAPEST_FIRST">
              {STEER_FIRST}
            </button>
          ) : null}
          <span className="an-action" data-action-id="experiments.steer">
            <button type="button" className="an-btn quiet" disabled={!steerState.enabled} title={STEER_ONLY_TITLE} onClick={() => steer("CHEAPEST_ONLY")} aria-describedby={steerState.reason ? "an-batch-steer-reason" : undefined} data-steer="CHEAPEST_ONLY">
              {STEER_ONLY}
            </button>
            {steerState.reason ? (
              <span id="an-batch-steer-reason" className="an-reason mono" data-reason>
                {steerState.reason}
              </span>
            ) : null}
          </span>
        </>
      ) : null}
    </>
  ) : null;
  const batchRows =
    batch && plan ? (
      <>
        {comparability ? <Kv k="comparability" v={comparability.v} absent={comparability.absent} title={`${comparability.v} · CONFOUNDED never blocks approval · lists in Details`} width={72} /> : null}
        <Kv k="plan" v={`${plan.compilation_status} · ${plan.plan_revision_id} · rev ${plan.seq}`} title={`${plan.compilation_status} · ${plan.plan_revision_id} · rev ${plan.seq} · plan state · digest in Details`} width={72} />
        <Kv k="approval" v={approval ? `approved ${utcTime(approval.issued_at_utc_ms)}` : "NONE · not approved"} absent={approval === null} title={approval ? `approved ${utcTime(approval.issued_at_utc_ms)} · approval record · history · digest in Details` : undefined} width={72} />
        <Kv k="effective" v={effectiveText} absent={approval === null} title={`${effectiveText} · effective authorization · blocks the not-started nodes only`} width={72} />
        {continuation ? <Kv k="continuation" v={continuationText} title={`${continuationText} · derived by the server on every read · never a new approval`} width={72} /> : null /* S11-B5 (BR-76) */}
        {continuationWait ? <Kv k="next step" v={continuationWait} width={72} /> : null}
        {/* S12-P4B (QF-04-14): consent / execution / runner presence and the driver, as the server reports them. */}
        {continuation ? (
          <div className="an-runner-status" role="group" aria-label="Continuation runner" data-runner-status data-runner-driver={runnerStatus?.driver ?? (runnerRefusal ? "READ_REFUSED" : "READING")}>
            {runnerStatus ? (
              <>
                {runnerChips(runnerStatus).map((chip) => (
                  <span key={chip.axis} className={`an-chip ${chip.tone}`} title={chip.title} data-runner-axis={chip.axis}>
                    {chip.axis} {chip.value}
                  </span>
                ))}
                <span className="mono an-note" data-runner-copy>
                  {runnerStatus.driver === "BACKEND_RUNNER" ? RUNNER_BACKEND_COPY : runnerStatus.driver === "PAGE_FALLBACK" ? RUNNER_FALLBACK_COPY : "nobody steps this continuation now"}
                </span>
                {runnerLastStepLine(runnerStatus) ? <span className="mono an-note" data-runner-last-step>{runnerLastStepLine(runnerStatus)}</span> : null}
              </>
            ) : runnerRefusal ? (
              <span className="an-reason mono" data-reason data-reason-kind="UPSTREAM" data-runner-refusal>
                runner status · {runnerRefusal.code ?? "no code"} · {runnerRefusal.message} · {RUNNER_FALLBACK_COPY}
              </span>
            ) : (
              <span className="mono an-note" data-runner-reading>
                reading the runner status · this page does not step until it answers
              </span>
            )}
          </div>
        ) : null}
        {admittedNodes.length > 0 ? (
          <Kv
            k="admitted"
            v={admittedNodes.map((node) => { const current = newer(node.command ? reads[node.command.command_id] : null, node.command); return `${nodeLabel(node)} · ${current?.run_id ? runLabel(current.run_id, runtime) : "run id not published"} · ${runStatus(current && "observation" in current ? current : null) ?? "status NOT_PUBLISHED"}`; }).join(" · ")}
            width={72}
          />
        ) : null}
        {notStartedNodes.length > 0 && approval ? <Kv k="not started" v={notStartedNodes.map(nodeLabel).join(" · ")} width={72} /> : null}
        {reuseRows.map((node) => (
          <Kv key={`reuse-${node.node_id}`} k="reuse" v={`${node.node_key} · ${node.reuse ? runLabel(node.reuse.run_id, runtime) : ""} · ${node.reuse?.verification.outcome ?? "NOT_VERIFIED"}`} absent width={72} />
        ))}
        {interpretationLimits(plan).map((limit) => (
          <Kv key={`limit-${limit}`} k="limit" v={limit} width={72} />
        ))}
      </>
    ) : null;
  const batchTail =
    batch && plan ? (
      <>
        <BatchNodeTable plan={plan} nodes={headNodes} selectedId={selectedNodeId} cheapestId={cheapestNodeId(plan)} reads={reads} dispatched={dispatched} runtime={runtime} onSelect={selectNode} />
        <BatchAttention rows={detail?.attention ?? []} nodes={headNodes} actionFor={actionFor} onSelect={selectNode} />
        {selectionNote ? (
          <div className="mono an-note" data-selection-note>
            {selectionNote}
          </div>
        ) : null}
        <BatchPlanJson plan={plan} />
      </>
    ) : null;
  // end S6-A1
  /* S11-B5 (BR-71): data, four window bounds (IS · OOS · holdout, contiguous), the pins the compiler asked for, the seed; nothing is suggested. S12-P30A: the data fields offer the catalog's values. */
  const planInputsForm = formInputs ? (
    <fieldset className="an-lesson-as" data-plan-inputs>
      <legend className="an-lbl">your plan inputs · no model</legend>
      <PlanDataFields values={formInputs} onEdit={(field, value) => setInputs({ [field]: value })} attribute="data-plan-input" choices={datasetChoices} /* S12-P30A (walk-through #13) */ />
      {WINDOW_BOUND_LABELS.map((label, index) => (
        <label key={label} className="an-lesson-field">
          <span className="an-lbl">{label}</span>
          <input
            className="mono"
            value={formInputs.bounds[index]}
            placeholder="YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ"
            onChange={(event) => {
              const bounds = [...formInputs.bounds] as PlanInputs["bounds"];
              bounds[index] = event.target.value;
              setInputs({ bounds });
            }}
            data-plan-bound={index}
          />
        </label>
      ))}
      {Object.keys(formInputs.pins).map((name) =>
        fixedPins.has(name) ? (
          /* S12-A3I (A3 §13.2): a FIXED parameter is the contract's value, read-only; it still travels in the spec. */
          <div key={name} className="an-lesson-field">
            <span className="an-lbl">pin {name} · fixed</span>
            <output className="mono" data-plan-pin-fixed={name}>
              {formInputs.pins[name]} · {FIXED_PIN_WORDS}
            </output>
          </div>
        ) : (
          <label key={name} className="an-lesson-field">
            <span className="an-lbl">pin {name}</span>
            <input className="mono" value={formInputs.pins[name]} onChange={(event) => setInputs({ pins: { ...formInputs.pins, [name]: event.target.value } })} data-plan-pin={name} />
          </label>
        ),
      )}
      <label className="an-lesson-field">
        <span className="an-lbl">random seed</span>
        <input className="mono" inputMode="numeric" value={formInputs.seed} onChange={(event) => setInputs({ seed: event.target.value })} data-plan-input="seed" />
      </label>
      <ActionRow
        className="an-verify-actions"
        label="Plan inputs"
        trail={[{ name: CTA_CHECK_PLAN, label: CTA_CHECK_PLAN, actionId: "experiments.prepare", state: inputsState, variant: "quiet", does: PLAN_INPUTS_TITLE,
          onClick: () => { if (plan) void compile(probeSpecOfInputs(plan, formInputs)); } }]}
      />
    </fieldset>
  ) : null;
  // end S11-B5
  // S11-A1 (C4 B5-F15-01): the window sets of a batch plan, four contiguous bounds each; nothing suggested.
  const windowSetsForm = formSets && plan ? (
    <fieldset className="an-lesson-as" data-window-sets>
      <legend className="an-lbl">window sets · your bounds · no model</legend>
      {Object.entries(formSets).map(([key, bounds]) => (
        <div key={key} data-window-set={key}>
          <div className="an-lbl mono">window set {key}</div>
          {WINDOW_BOUND_LABELS.map((label, index) => (
            <label key={label} className="an-lesson-field">
              <span className="an-lbl">
                {key} · {label}
              </span>
              <input
                className="mono"
                value={bounds[index]}
                placeholder="YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ"
                onChange={(event) => {
                  const next = [...bounds] as WindowBounds;
                  next[index] = event.target.value;
                  setSetsDraft({ planId: plan.plan_revision_id, value: { ...formSets, [key]: next } });
                }}
                data-window-bound={`${key}.${index}`}
              />
            </label>
          ))}
        </div>
      ))}
      <ActionRow
        className="an-verify-actions"
        label="Window sets"
        trail={[{ name: CTA_CHECK_PLAN, label: CTA_CHECK_PLAN, actionId: "experiments.prepare", state: setsState, variant: "quiet", does: `${PLAN_INPUTS_TITLE} · every window set checked once`,
          onClick: () => void compile(batchSpecOfWindowSets(plan.spec as AiNativeBatchSpec, formSets)) }]}
      />
    </fieldset>
  ) : null;
  // end S11-A1
  const experimentCard = plan && detail ? (
    <Card
      kind={batch ? "Experiment plan" : "Experiment"}
      chip="teal"
      title={batch ? `${plan.plan_revision_id} · rev ${plan.seq}${approvedAt ? ` · approved ${approvedAt}` : ""}` : `#${plan.seq} probe ${plan.budget.profile_id}${approvedAt ? ` · approved ${approvedAt}` : ""}`}
      status={approvedStatus}
      data="experiment"
      foot={
        <div className="an-refine-card-actions" role="group" aria-label="Experiment actions">
          {batchActions}
          {/* S12-P4A (QF-04-21): New Run opens bound to the registered version; a workspace draft says why it cannot. */}
          <NavButton label="Review setup" target="new_run" refId={null} binding={newRunBinding} title={REVIEW_SETUP_TITLE} block={newRunBinding ? null : { reason: REVIEW_SETUP_REASON, kind: "SOURCE_INVALID" }} attrs={{ "data-review-setup": "" }} />
          <button type="button" className="an-btn quiet" title={ASK_TITLE} onClick={askFollowUp} data-ask-follow-up>
            Ask follow-up
          </button>
          <span className="an-action" data-action-id="tasks.control">
            <button
              type="button"
              className="an-btn quiet"
              disabled={!stopState.enabled}
              aria-describedby={stopState.reason ? "an-verify-stop-reason" : undefined}
              title={STOP_DOES}
              onClick={() => void conversation.control("STOP")}
              data-stop-agent
            >
              Stop agent
            </button>
            {stopState.reason ? (
              <span id="an-verify-stop-reason" className="an-reason mono" data-reason>
                {stopState.reason}
              </span>
            ) : null}
          </span>
          <NavButton label="Read past evidence" target="ai_native_read" refId={sessionId} title={PAST_TITLE} />
        </div>
      }
    >
      <Kv k="testing" v={detail.experiment.question} width={72} />
      <Kv k="keeps" v={lines?.keeps ?? "not read"} width={72} />
      <Kv k="changes" v={lines?.changes ?? "not read"} width={72} />
      <Kv k="will run" v={plan.compilation_status === "READY_TO_APPROVE" ? (batch ? batchWillRun(plan, lastPacing?.limit ?? null) : willRun(plan)) : `nothing yet · ${plan.compilation_status}`} absent={plan.compilation_status !== "READY_TO_APPROVE"} width={72} />
      {/* S12-P11 (QE-T026): before Approve, the approve row's own cost summary (allowance, run budget), verbatim; typed absence when the row has none. */}
      {approval === null && plan.compilation_status === "READY_TO_APPROVE" ? (
        <Kv
          k="cost"
          v={approveAffordance?.cost_summary ?? APPROVE_COST_ABSENT}
          absent={!approveAffordance?.cost_summary}
          title={`${approveAffordance?.cost_summary ?? APPROVE_COST_ABSENT} · experiments.approve · from the server's row · no CPU or time estimate before preflight`}
          width={72}
        />
      ) : null}
      <Kv k="counts" v={countsText ?? "NOT_PUBLISHED · no session axis"} absent={countsText === null} title={batch && countsText ? countsTitle(countsText) : `${counts ? countsLine(counts.counts) : "NOT_PUBLISHED · no session axis"} · ${COUNTS_TITLE}`} width={72} />
      {batchRows}
      {plan.compilation_status === "DRAFT" ? <Kv k="plan" v={`${plan.plan_revision_id} · DRAFT · ${plan.author.kind === "AGENT" ? "agent plan" : "your plan"} · Check plan compiles it`} width={72} /> : null}
      {plan.missing.map((row) => (
        <Kv key={`missing-${row.field_path.join(".")}`} k="missing" v={`${row.field_path.join(".")} · ${row.reason_code}`} absent width={72} />
      ))}
      {plan.refusals.map((row) => (
        <Kv key={`refused-${row.reason_code}-${row.field_path.join(".")}`} k="refused" v={`${row.reason_code} · ${row.field_path.join(".")}`} width={72} />
      ))}
      {planInputsForm /* S11-B5 (BR-71) */}
      {windowSetsForm /* S11-A1 (C4 B5-F15-01) */}
      {registrationMissing && sessionId ? (
        <div className="an-verify-actions">
          <NavButton label="Review registration" target="ai_native_refine" refId={sessionId} state={refineEntry ?? undefined} title="03 Refine · Review registration · the plan needs a registered version" />
        </div>
      ) : null}
      {batchTail}
    </Card>
  ) : null;

  const budgetCard = plan ? (
    <Card kind="Budget summary" chip="plain" title={plan.plan_revision_id} status={{ label: `approval ${approval?.effective ?? "NONE"}`, tone: approval?.effective === "VALID" ? "teal" : "grey" }} data="budget">
      <Kv k="approval" v={approval ? `${approval.effective} · expires ${utcTime(approval.expires_at_utc_ms)}` : "NONE · not approved"} absent={approval === null} title={approval ? `${approval.effective} · expires ${utcTime(approval.expires_at_utc_ms)} · issued ${utcFull(approval.issued_at_utc_ms)} · expires ${utcFull(approval.expires_at_utc_ms)}` : undefined} width={72} />
      {batch ? (
        /* S6-A1 (DX-182): plan budget, session run budget and approval allowance side by side, never summed. */
        <Kv
          k="compute"
          v={`${planBudgetLine(plan)}${detail?.run_budget ? ` · run budget reserved ${detail.run_budget.reserved} · charged ${detail.run_budget.charged} · limit ${detail.run_budget.limit}` : " · run budget NOT_PUBLISHED"}${allowance ? ` · approval allowance ${allowance.used} of ${allowance.limit}` : ""}`}
          title={`${planBudgetLine(plan)}${detail?.run_budget ? ` · run budget reserved ${detail.run_budget.reserved} · charged ${detail.run_budget.charged} · limit ${detail.run_budget.limit}` : " · run budget NOT_PUBLISHED"}${allowance ? ` · approval allowance ${allowance.used} of ${allowance.limit}` : ""} · plan budget · ${ESTIMATE_TITLE} · three facts, never added`}
          width={72}
        />
      ) : (
        <Kv
          k="compute"
          v={`${willRun(plan)}${allowance ? ` · probe allowance ${allowance.used} of ${allowance.limit}` : ""}`}
          title={`${willRun(plan)}${allowance ? ` · probe allowance ${allowance.used} of ${allowance.limit}` : ""} · plan budget · ${ESTIMATE_TITLE} · the allowance is counted on approvals`}
          width={72}
        />
      )}
      <Kv k="model" v={usage.value} absent={usage.absent} title={`${usage.value} · model usage · from the usage receipts`} width={72} />
      <Kv k="queue" v={QUEUE_ABSENT} absent title={`${QUEUE_ABSENT} · heavy-slot occupancy is not published`} width={72} />
      <Kv k="preflight" v={facts.preflightToken ? `${facts.preflightToken}${fx}` : view === "quota" ? `${quota.status ?? "refused"} · ${quota.gate ?? quota.code ?? "gate not published"}` : PREFLIGHT_NOT_CREATED} absent={!facts.preflightToken && view !== "quota"} width={72} />
    </Card>
  ) : null;

  const viewText: Partial<Record<typeof view, string>> = {
    intent: "Approved: 202, a dispatch intent, not a run. The dispatcher takes a preflight just in time, then admission; a run shows here only with its receipt.",
    running: "Run admitted. Evidence is readable after sealing; nothing to report yet.",
    quota: `Approved, but at dispatch the preflight was refused: ${quota.gate ?? quota.code ?? "gate not published"}. No automatic retry; reading history does not use quota.`,
    unknown: "The request went out, but its outcome is unknown. Nothing is resent; reconciling with the run source first.",
    rejected: "The run authority refused the request before admission. No run was created; prepare the experiment again for a new revision.",
    expired: "The approval expired before dispatch. Nothing was submitted; prepare the experiment again for a new approval.",
    revoked: "The approval was revoked before an admission. No run is linked; prepare the experiment again for a new approval.", // S12-P29
  };
  /* S6-A1: batch messages composed from receipts and reads only (no sentence about a worker freeing up, Q-01). */
  const foundReconcile = [...reconciles, ...localReconciles].filter((item) => item.answer === "FOUND" && item.run_id !== null).slice(-1)[0] ?? null;
  const foundNode = foundReconcile ? headNodes.find((node) => node.command?.command_id === foundReconcile.command_id) ?? null : null;
  const reusedCount = batchCounts?.reused_nodes ?? null; // S11-F2 (A 3.9)
  const batchText: Partial<Record<BatchView, string>> = {
    waiting: `Approved: ${INTENT_LABEL}. Nothing has been submitted${selectedNode ? `: ${nodeLabel(selectedNode)} waits (${command?.reason_code ?? selectedNode.reason_code ?? "reason not published"})` : ""}. The approval is ${approval?.effective ?? "NONE"} until ${approval ? utcTime(approval.expires_at_utc_ms) : "time not published"}; ${CTA_RUN_REST} sends one node per click.`,
    recover: `${foundReconcile && foundNode ? `Reconciled: ${nodeLabel(foundNode)} was admitted as ${runLabel(foundReconcile.run_id as string, runtime)}. ` : ""}The approval expired at ${approval ? utcTime(approval.expires_at_utc_ms) : "time not published"}, so ${countedPhrase(notStarted, "runs not started")} need a new approval; ${countedPhrase(reusedCount, "reused runs")} are never rerun.`, // S11-F2
    revoked: `The approval was revoked at ${utcTime(revocation?.at_utc_ms ?? null)}${revocation ? ` (${revocation.revocation_id})` : ""}. ${countedPhrase(notStarted, "runs not started").replace(/^the/, "The")} need a new approval; runs already admitted keep running. Revoke is not cancel.`, // S11-F2
    paused: `Dispatch is paused${detail?.dispatch_control ? ` (control seq ${detail.dispatch_control.seq})` : ""}. Runs already sent keep running; nothing new is sent until you resume.`,
  };
  // S10-A1 (F9-02, DX-193): a probe head under the batch flag approved while dispatch is paused reads the same pause text as a batch head (its command stays READY · DISPATCH_PAUSED).
  const probePaused = !batch && command !== null && command.state === "READY" && (command.reason_code === "DISPATCH_PAUSED" || detail?.dispatch_control?.state === "PAUSED");
  const messageText = batch ? batchText[bView] ?? (COMMAND_VIEWS.has(nodeV) ? viewText[view] : undefined) : probePaused ? batchText.paused : pacingWaitSays !== null ? pacingWaitText(pacingWaitSays, pacingWait ?? undefined) : viewText[view];
  const refusalLine =
    refusals.length > 0 ? (
      <div className="an-banner an-verify-refusal" role="alert" data-verify-refusal>
        {refusals.map((item) => (
          <span key={item.action} className="mono">
            {item.action} · not done · {item.code ? `${item.status} ${item.code} · ` : ""}
            {item.message}
            {item.flags && item.flags.length > 0 ? ` · ${item.flags.join(", ")}` : ""}
            {item.retryAfter !== null ? ` · retry_after_seconds ${item.retryAfter}` : ""}
            {item.facts ? ` · ${item.facts}` : ""}
            {item.activeRunIds ? ` · ${pacingLine(item.activeRunIds.map((id) => runLabel(id, runtime)), lastPacing?.limit ?? null)}` : ""}
          </span>
        ))}
      </div>
    ) : null;

  /* S12-P4A (QF-04-19, QE-T027): a compile or approve that lost the plan head offers one re-read, never a retry. */
  const headConflict = refusals.find((item) => (item.action === "experiments.prepare" || item.action === "experiments.approve") && item.code !== null && PLAN_HEAD_CODES.has(item.code)) ?? null;
  const reloadPlan = async () => {
    if (reloadingPlan) return;
    setReloadingPlan(true);
    try {
      const heldHead = headId;
      await refetchDetail();
      if (heldHead) await client.invalidateQueries({ queryKey: aiNativeKeys.plan(actor, workspaceKey, heldHead) });
      if (sessionId) await workspace.refetchSnapshot();
      if (selectionOn) await refetchSelection();
      setRefusals((prev) => prev.filter((item) => !(item.code !== null && PLAN_HEAD_CODES.has(item.code))));
    } finally {
      setReloadingPlan(false);
    }
  };
  const planHeadBlock = headConflict ? (
    <div className="an-banner" role="status" data-plan-head-conflict>
      <span className="an-chip gold">plan moved</span>
      <span className="mono">
        {headConflict.action} · {headConflict.status} {headConflict.code} · {PLAN_HEAD_LINE}
      </span>
      <button type="button" className="an-btn accent" title={RELOAD_PLAN_TITLE} disabled={reloadingPlan} aria-busy={reloadingPlan || undefined} onClick={() => void reloadPlan()} data-reload-plan>
        {RELOAD_PLAN_LABEL}
      </button>
    </div>
  ) : null;

  const conversationPanel = (
    <>
      {workspace.conflict ? <ReloadNotice refusal={workspace.conflict} onReload={workspace.reloadAfterConflict} /> : null}
      {sessionId !== null && workspace.snapshotState.state !== "available" && workspace.snapshotState.state !== "stale" ? (
        <div style={{ padding: "8px 12px" }}>
          <StateNotice title="Session snapshot" state={workspace.snapshotState} />
        </div>
      ) : null}
      {flagOff ? (
        <div className="an-msg" data-entry="flag-off">
          <div className="txt mono">{flagOff.message} · chat stays usable</div>
        </div>
      ) : plan === null ? (
        <div className="an-msg">
          <div className="who">
            <span className="agent">verify</span>
          </div>
          <div className="txt">No experiment is open. Pick a registered version, or ask a question: the chat works without a plan.</div>
        </div>
      ) : null}
      {entries.map((item) => {
        if (item.kind === "turn") return <TurnMessage key={item.turn.key} turn={item.turn} runtimeLabel={projection.runtimeLabel} />;
        if (item.kind === "interaction") {
          const interaction = item.interaction;
          return (
            <div key={interaction.interaction_id} className="an-msg" data-entry="interaction">
              <SessionInteractionCard interaction={interaction} /* S12-P4B (QF-SH-13): reply and cancel */ />
            </div>
          );
        }
        if (item.kind === "recover" && item.recover === "FAILED" && failure && !providerOwnsFailure(snapshot?.axes.provider, failure.payload) /* S12-P22B (F39): the provider card draws its own */) {
          return (
            <div key="recover" className="an-msg" data-recover="failed">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip red">{failureLabel(failure.payload.code)}</span>
              </div>
              <div className="txt">{failure.payload.message_safe}</div>
              <span className="mono an-note">
                what ran · the tool receipts already persisted · what did not · the model turn · nothing rerun
                {failure.payload.retry_after_seconds !== null ? ` · retry after ${failure.payload.retry_after_seconds} s` : ""}
              </span>
              <RecoverRetry>
                <ActionButton
                  affordance={conversation.retryAffordance}
                  label="Retry turn"
                  reasonLabel="Retry turn"
                  absentReason={RETRY_ABSENT}
                  does="new attempt of the same turn · your message is not sent again · tool results already received are reused"
                  variant="accent"
                  pending={conversation.sending}
                  localReason={retryBlockedReason(conversation.retryTurnId, failure)}
                  onClick={() => void conversation.retryTurn()}
                />
              </RecoverRetry>
            </div>
          );
        }
        if (item.kind === "recover" && item.recover === "STOPPED" && projection.lastCancelled) {
          /* S12-P23 (F45): 01's stopped card, with the failed card's Retry slot. */
          return (
            <div key="recover" className="an-msg" data-recover="stopped">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip">agent stopped</span>
              </div>
              <span className="mono an-note">what ran · your message was stored · what did not · the rest of the model turn · no QuantBT run was touched</span>
              <RecoverRetry>
                <ActionButton
                  affordance={conversation.retryAffordance}
                  label="Retry turn"
                  reasonLabel="Retry turn"
                  absentReason={RETRY_ABSENT}
                  does="new attempt of the same turn · your message is not sent again · tool results already received are reused"
                  variant="accent"
                  pending={conversation.sending}
                  localReason={retryBlockedReason(conversation.retryTurnId, failure)}
                  onClick={() => void conversation.retryTurn()}
                />
              </RecoverRetry>
              <details className="an-reason-detail mono" data-reason-detail>
                <summary>details</summary>
                {stoppedByLine(projection.lastCancelled.requestedBy)}
              </details>
            </div>
          );
        }
        return null;
      })}
      {conversation.actionRefusal ? ( // S12-P22: a refused Stop or Pause is drawn here too
        <div className="an-banner" role="alert">
          <span className="an-chip red">{conversation.actionRefusal.state}</span>
          <span>{conversation.actionRefusal.message}</span>
        </div>
      ) : null}
      {projection.receipts.map((item) => (
        <div key={item.key} className="an-msg" data-entry="receipt">
          <div className="who">
            <span className="agent">agent · tool</span>
            <span>{utcTime(item.atUtcMs)}</span>
          </div>
          <ReceiptCard entry={item} />
        </div>
      ))}
      {/* S10-A1 (F8-06): the agent's experiment plan cards from the conversation; the plan on screen is still the API read. */}
      {(projection.planCards ?? []).map((item) => (
        <div key={item.key} className="an-msg" data-entry="plan-card">
          <div className="who">
            <span className="agent">agent · {item.toolName}</span>
            <span>{utcTime(item.atUtcMs)}</span>
          </div>
          <PlanCardView card={item.card} onScreen={plan?.plan_revision_id === item.card.plan_revision_id} />
        </div>
      ))}
      {experimentCard ? (
        <div className="an-msg" data-entry="experiment">
          <div className="who">
            <span className="agent">experiment · receipt</span>
            <span>{utcTime(approval?.issued_at_utc_ms ?? plan?.created_at_utc_ms ?? null)}</span>
          </div>
          {messageText ? <div className="txt">{messageText}</div> : null}
          {experimentCard}
        </div>
      ) : null}
      {budgetCard ? <div className="an-msg" data-entry="budget">{budgetCard}</div> : null}
      {/* S12-P10 (A2 §9.6, QE-J06): the batch composer, typed by hand, no model. */}
      {flagOff ? null : (
        <div className="an-msg" data-entry="batch-composer">
          <div className="an-verify-actions">
            <button type="button" className="an-btn quiet" aria-expanded={composerOpen} aria-controls="an-batch-composer" title={BATCH_COMPOSER_TITLE} onClick={() => setComposerOpen((open) => !open)} data-batch-composer-toggle>
              Compose batch plan
            </button>
          </div>
          {composerOpen ? (
            <div id="an-batch-composer">
              <BatchComposer
                inputs={composer}
                onChange={setComposer}
                sources={composerSources}
                sourcesNote={composerSourcesNote}
                knownRuns={composerRuns}
                reuseCandidates={reuseCandidates}
                state={composerState}
                pending={composing}
                onCheck={() => void checkBatch()}
                status={composerStatus}
                reuseLines={composerPlan && composerTarget && composerPlan.experiment_id === composerTarget.experimentId ? composerReuseLines(composerPlan) : []}
                refusal={composerRefusal}
                dataChoices={datasetChoices} // S12-P30A (walk-through #13)
              />
            </div>
          ) : null}
        </div>
      )}
      {refusalLine}
      {planHeadBlock /* S12-P4A (QF-04-19) */}
      <div className="an-line" data-next-line>
        {flagOff ? `Next: ${flagOff.message}` : batch ? (bView === "draft" || bView === "incomplete" || bView === "refused" || bView === "review" || bView === "cold" ? nextLine(view, plan) : batchNext(bView, nodeV)) : pacingWait !== null ? pacingWaitNext(pacingWait) : nextLine(view, plan)}
      </div>
    </>
  );

  /* -------------------------------------------------------------- activity */
  /* S6-A1 (D-7): on a batch head with the server's pause / resume rows, Pause / Resume act on dispatch (route 13); Stop agent keeps tasks.control STOP only. */
  /* S12-P4A (QF-04-11): a batch head always reads the dispatch controls (an absent pause / resume row says so); the single-probe copy never stands in for a batch. */
  const batchControls = batch;
  const pausePending = batchPending["experiments.pause_dispatch"] === true;
  const resumePending = batchPending["experiments.resume_dispatch"] === true;
  // S11-A1 (sweep): Branch opens 06 Next on this session, where `branches.create` starts a branch from a settled turn (BR-85); a running batch is never retargeted.
  // S12-P4A: through navigation.resolve (the server's ai_native_next row gates it); a refusal is said in the activity notes.
  const branchGate = navigationState(actions, "ai_native_next");
  const branchControl: RowControl = {
    name: "Branch",
    label: "Branch",
    state: sessionId === null ? blocked(BRANCH_NO_SESSION, "PRECONDITION") : branchGate.enabled ? { enabled: true, reason: null, detail: null } : blocked(branchGate.reason ?? "not offered", reasonKindOf(branchGate.reasonCode)),
    variant: "quiet",
    actionId: "navigation.resolve",
    does: `${BRANCH_OPENS} · this plan and its runs are never retargeted`,
    onClick: () => {
      if (sessionId === null) return;
      setBranchNote(null);
      void go("ai_native_next", sessionId).then((outcome) => {
        if (outcome.kind === "refused") setBranchNote(`Branch · not opened · ${outcome.reason}`);
      });
    },
  };
  // end S11-A1
  const controls: RowControl[] = batchControls
    ? [
        { name: "Stop agent", label: "Stop agent", state: stopState, variant: "quiet", actionId: "tasks.control", does: STOP_DOES, onClick: () => void conversation.control("STOP") },
        {
          name: "Pause",
          label: "Pause",
          state: actionState(pauseAffordance, "experiments.pause_dispatch not offered in this session", pausePending ? "pausing · one request per click" : null),
          variant: "quiet",
          actionId: "experiments.pause_dispatch",
          does: "experiments.pause_dispatch · stops new dispatch · runs already sent keep running · never cancels a run",
          onClick: () => controlDispatch("PAUSE_DISPATCH"),
        },
        // S12-P4A (QF-04-22): the batch Steer is the card's Cheapest check only (experiments.steer), same affordance and handler.
        { name: "Steer", label: "Steer", state: withKind(steerState, steerAffordance, steerPending), variant: "quiet", actionId: "experiments.steer", does: ACTIVITY_STEER_TITLE, onClick: () => steer("CHEAPEST_ONLY") },
        {
          name: "Resume",
          label: "Resume",
          state: actionState(resumeAffordance, "experiments.resume_dispatch not offered in this session", resumePending ? "resuming · one request per click" : null),
          variant: "quiet",
          actionId: "experiments.resume_dispatch",
          does: "experiments.resume_dispatch · re-checks approval, run budget and unresolved commands · never dispatches, never approves",
          onClick: () => controlDispatch("RESUME_DISPATCH"),
        },
        branchControl, // S11-A1 (sweep): branches exist (BR-85) and start from 06 Next
      ]
    : [
    { name: "Stop agent", label: "Stop agent", state: stopState, variant: "quiet", actionId: "tasks.control", does: STOP_DOES, onClick: () => void conversation.control("STOP") },
    // S12-P4B (QF-SH-06…08): on a single probe Pause / Steer / Resume are the agent task's tasks.control.
    ...taskControls.rows,
    branchControl, // S11-A1 (sweep)
  ];
  const localRows: { key: string; at: number | null; label: string; tone: string; detail: string }[] = [];
  if (approval) localRows.push({ key: `apv-${approval.approval_id}`, at: approval.issued_at_utc_ms, label: "approved", tone: "teal", detail: `${experimentLabel(detail?.ordinal, plan)} · ${INTENT_LABEL}${fx}` }); // S10-A1 (F8-05)
  for (const attempt of read?.attempts ?? []) {
    const outcome = attempt.outcome;
    if (!outcome) continue;
    const words =
      outcome.outcome === "RETRYABLE_BEFORE_ADMISSION"
        ? { label: "quota limited", tone: "gold", detail: `JIT preflight · ${nativeField(outcome.upstream, ["details", "gate"]) ?? outcome.native_code ?? "refused"} · no automatic retry` }
        : outcome.outcome === "OUTCOME_UNKNOWN"
          ? { label: "submit outcome unknown", tone: "gold", detail: `request sent ${utcTime(attempt.sent_at_utc_ms)} · reconciling` }
          : outcome.outcome === "FAILED_BEFORE_ADMISSION"
            ? { label: "run blocked", tone: "red", detail: `${outcome.native_status ?? "no status"} ${outcome.native_code ?? "no code"} · ${NO_RUN_CREATED}` }
            : { label: "running QuantBT", tone: "teal", detail: `${outcome.run_id ? runLabel(outcome.run_id, runtime) : "run id not published"} · JIT preflight ${attempt.preflight_token ?? "not published"} · ${STOP_NOTE}` };
    localRows.push({ key: `dsa-${attempt.attempt_id}`, at: outcome.at_utc_ms, ...words });
  }
  /* S6-A1: the batch rows of the moving nodes (attempts, admissions), pacing deferrals, expiry, revocation and control receipts. */
  if (batch) {
    for (const node of headNodes) {
      const current = node.command ? reads[node.command.command_id] ?? null : null;
      if (!current || current.command_id === read?.command_id) continue;
      for (const attempt of current.attempts) {
        if (!attempt.outcome) continue;
        localRows.push(
          attempt.outcome.outcome === "OUTCOME_UNKNOWN"
            ? { key: `dsa-${attempt.attempt_id}`, at: attempt.outcome.at_utc_ms, label: "submit outcome unknown", tone: "gold", detail: `${nodeLabel(node)} · request sent ${utcTime(attempt.sent_at_utc_ms)} · reconciling` }
            : attempt.outcome.outcome === "RETRYABLE_BEFORE_ADMISSION" || attempt.outcome.outcome === "FAILED_BEFORE_ADMISSION"
              ? { key: `dsa-${attempt.attempt_id}`, at: attempt.outcome.at_utc_ms, label: attempt.outcome.outcome === "RETRYABLE_BEFORE_ADMISSION" ? "quota limited" : "run blocked", tone: attempt.outcome.outcome === "RETRYABLE_BEFORE_ADMISSION" ? "gold" : "red", detail: `${nodeLabel(node)} · ${attempt.outcome.native_status ?? "no status"} ${attempt.outcome.native_code ?? "no code"}` }
              : { key: `dsa-${attempt.attempt_id}`, at: attempt.outcome.at_utc_ms, label: "running QuantBT", tone: "teal", detail: `${nodeLabel(node)} · ${attempt.outcome.run_id ? runLabel(attempt.outcome.run_id, runtime) : "run id not published"} · admitted ${utcTime(attempt.outcome.at_utc_ms)}` },
        );
      }
      for (const item of current.reconciles) {
        localRows.push({ key: `rcl-${item.reconcile_id}`, at: item.at_utc_ms, label: item.answer === "FOUND" ? "running QuantBT" : "submit outcome unknown", tone: item.answer === "FOUND" ? "teal" : "gold", detail: `${nodeLabel(node)} · reconcile · ${item.answer} · ${item.method}${item.run_id ? ` · ${runLabel(item.run_id, runtime)}` : ""}` });
      }
    }
    for (const item of detail?.pacing ?? []) {
      if (item.decision !== "DEFER") continue;
      const node = headNodes.find((row) => row.node_id === item.node_id);
      localRows.push({ key: `pcr-${item.pacing_id}`, at: item.at_utc_ms, label: "waiting for resource", tone: "gold", detail: `${node ? nodeLabel(node) : item.node_id} · ${item.reason_code ?? "DEFER"} · ${item.active.map((run) => `${run.run_id ? runLabel(run.run_id, runtime) : run.command_id} ${run.native_status ?? run.state}`).join(" · ") || "no active run listed"} · nothing submitted` });
    }
    if (approval && approval.effective === "EXPIRED" && (notStarted === null || notStarted > 0)) { // S11-F2 (A 3.9)
      localRows.push({ key: `exp-${approval.approval_id}`, at: approval.expires_at_utc_ms, label: "awaiting approval", tone: "gold", detail: `${notStartedText(notStarted)} · approval expired ${utcTime(approval.expires_at_utc_ms)} · review remaining work` });
    }
    if (revocation) localRows.push({ key: `rvk-${revocation.revocation_id}`, at: revocation.at_utc_ms, label: "approval revoked", tone: "gold", detail: `${revocation.revocation_id} · ${notStartedText(notStarted)} · review remaining work · revoke is not cancel` }); // S11-F2
    if (controlReceipt) localRows.push({ key: `ctl-${controlReceipt.control.control_id}`, at: controlReceipt.control.at_utc_ms, label: controlReceipt.effective === "PAUSED" ? "dispatch paused" : "approved", tone: "gold", detail: controlAck(controlReceipt) });
  }
  /* S12-P20: a probe's pacing receipts read as a batch's do (the batch rows are drawn above). */
  if (!batch) {
    for (const item of detail?.pacing ?? []) {
      if (item.decision !== "DEFER") continue;
      localRows.push({ key: `pcr-${item.pacing_id}`, at: item.at_utc_ms, label: "waiting for resource", tone: "gold", detail: `${item.reason_code ?? "DEFER"} · ${item.active.map((run) => `${run.run_id ? runLabel(run.run_id, runtime) : run.command_id} ${run.native_status ?? run.state}`).join(" · ") || "no active run listed"} · nothing submitted` });
    }
  }
  for (const item of reconciles) {
    localRows.push({
      key: `rcl-${item.reconcile_id}`,
      at: item.at_utc_ms,
      // A3-D U-R1: a proven non-admission is its own row (no run, slot released), not "outcome unknown".
      label: item.answer === "FOUND" ? "running QuantBT" : item.answer === "CONFIRMED_NOT_ACCEPTED" ? "not admitted" : "submit outcome unknown",
      tone: item.answer === "FOUND" ? "teal" : item.answer === "CONFIRMED_NOT_ACCEPTED" ? "grey" : "gold",
      detail: `reconcile · ${item.answer} · ${item.method}${item.run_id ? ` · ${runLabel(item.run_id, runtime)}` : ""}${item.answer === "UNKNOWN" || item.answer === "CONFIRMED_NOT_ACCEPTED" ? ` · ${reconcileNote(item)}` : ""}`,
    });
  }
  // A3-D F41: every refused preflight of the command keeps its row (a retry adds one; the earlier stays).
  for (const item of read && "preflight_refusals" in read ? read.preflight_refusals ?? [] : []) {
    localRows.push({ key: `pfr-${item.refusal_id}`, at: item.at_utc_ms, label: "preflight refused", tone: item.settled_state === "WAITING_RESOURCE" ? "gold" : "red",
      detail: preflightRefusalLine(item) });
  }
  localRows.sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
  const activityPanel = (
    <div className="an-activity">
      <div className="an-controls">
        <ActionRow className="row" label="Agent controls" trail={controls} reasonClassName="an-controls-reason" />
        {batchControls ? null : taskControls.steerForm /* S12-P4B (QF-SH-07) */}
        {conversation.controlNote ? <span className="mono an-note" role="status">{conversation.controlNote}</span> : null}
        {branchNote ? <span className="mono an-reason" role="alert" data-branch-note>{branchNote}</span> : null /* S12-P4A */}
        {batch && controlReceipt ? (
          <span className="mono an-note" data-control-ack>
            {controlAck(controlReceipt)}
          </span>
        ) : null}
        <span className="mono an-note" style={{ fontStyle: "italic" }}>{cancelOpen ? "cancel run · from QuantBT Results · asks for confirmation" : CANCEL_LINE}</span>
      </div>
      <div data-activity-list>
        {projection.activity.map((row, index) => (
          <div key={`${row.type}-${row.sequence}-${index}`} className="an-activity-row" data-activity-row={row.type}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="mono an-note">{row.atUtcMs === null ? `seq ${row.sequence}` : utcTime(row.atUtcMs)}</span>
              <span className={`an-chip ${row.tone}`} title={row.title}>{row.label}</span>
            </div>
            <span className="mono" style={{ fontSize: 10.5 }}>{row.detail}</span>
          </div>
        ))}
        {localRows.map((row) => (
          <div key={row.key} className="an-activity-row" data-activity-row="verify">
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="mono an-note">{row.at === null ? "now" : utcTime(row.at)}</span>
              <span className={`an-chip ${row.tone}`}>{row.label}</span>
            </div>
            <span className="mono" style={{ fontSize: 10.5 }}>{row.detail}</span>
          </div>
        ))}
        <div className="an-activity-row" data-activity-row="now">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="mono an-note">now</span>
            <span className={`an-chip ${chip.tone}`} title={chip.title}>{chip.label}</span>
          </div>
          <span className="mono" style={{ fontSize: 10.5 }}>{cta.reason ?? cta.label}</span>
        </div>
      </div>
    </div>
  );

  /* --------------------------------------------------------------- context */
  const selectedLabel = selectedNode ? nodeLabel(selectedNode) : null; // S6-A1: the selected node on header, Context and @run
  const runRow = runId
    ? {
        v: `${runLabel(runId, runtime)}${selectedLabel ? ` · ${selectedLabel}` : ""} · ${selectedNode?.state === "REUSED" ? "REUSED" : status ?? "status NOT_PUBLISHED"}${evidence && evidence.v === "PENDING_RUN_EVIDENCE" ? " · PENDING_RUN_EVIDENCE" : ""}`,
        absent: false,
        title: selectedNode?.state === "REUSED" ? "declared exact reuse · no new run" : "run named by the run authority receipt",
      }
    : pacingWaitSays !== null
      ? { v: `UNBOUND · ${pacingWaitSays}`, absent: true, title: `no run yet · ${pacingWaitSays}` } // S12-P12 (p12b)
      : { v: "UNBOUND", absent: true, title: "nothing selected · no run yet" };
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      <Kv k="source" v={sourceLabel ?? "UNBOUND"} absent={sourceLabel === null} width={64} />
      <Kv k="data" v={plan?.spec.data ? `${plan.spec.data.dataset_id} · ${plan.spec.data.symbol} ${plan.spec.data.timeframe}` : "NOT_RESOLVED"} absent={!plan?.spec.data} width={64} />
      <Kv k="plan" v={plan ? `${plan.plan_revision_id} · rev ${plan.seq} · ${plan.compilation_status}` : "NO_PLAN"} absent={plan === null} width={64} />
      <Kv k="approval" v={approval ? `approved ${utcTime(approval.issued_at_utc_ms)} · ${approval.effective}` : "NONE"} absent={approval === null} width={64} />
      <Kv k="run" v={runRow.v} absent={runRow.absent} title={runRow.title} width={64} />
      {batch && selectedNode ? <Kv k="selected" v={nodePosition(headNodes, selectedNode.node_id)} title={`${nodePosition(headNodes, selectedNode.node_id)} · ${snapshot?.selected.selection_source ?? "LATEST_EXPERIMENT"}${snapshot?.selected.selection_absence ? ` · ${snapshot.selected.selection_absence}` : ""}`} width={64} /> : null}
      <Kv k="compute" v={countsText ?? "NOT_PUBLISHED"} absent={countsText === null} title={countsText ? countsTitle(countsText) : COUNTS_TITLE} width={64} />
      <ProviderContext width={64} /* S8-A1 */ />
      <button type="button" className="an-btn quiet mono" style={{ marginTop: 8 }} title="binding details · digests, receipts, tools called · no compute" onClick={() => setDetailsOpen(true)}>
        Details ›
      </button>
    </div>
  );

  /* ------------------------------------------------------------- details */
  const node = (batch ? plan?.nodes.find((item) => item.node_id === selectedNodeId) : null) ?? plan?.nodes[0] ?? null;
  const batchSpecWindows = batch && plan && "window_sets" in plan.spec ? plan.spec.window_sets : null;
  const windowsText = probeSpec?.windows
    ? `is ${probeSpec.windows.is.start} → ${probeSpec.windows.is.end_exclusive} · oos ${probeSpec.windows.oos.start} → ${probeSpec.windows.oos.end_exclusive} · holdout ${probeSpec.windows.holdout.start} → ${probeSpec.windows.holdout.end_exclusive}`
    : batchSpecWindows
      ? batchSpecWindows.map((set) => `${set.window_key} is ${set.windows.is.start} → ${set.windows.is.end_exclusive} · oos ${set.windows.oos.start} → ${set.windows.oos.end_exclusive} · holdout ${set.windows.holdout.start} → ${set.windows.holdout.end_exclusive}`).join(" · ")
      : null;
  const revokeLines = revokeBody(headNodes);
  const revokeButton = batch ? (
    revokeAffordance ? (
      <span className="an-action" data-action-id="approvals.revoke">
        <button type="button" className="an-btn quiet" disabled={!revokeAffordance.enabled || batchPending["approvals.revoke"] === true} title="approvals.revoke · stops undispatched nodes · admitted runs continue · revoke is not cancel" onClick={() => setConfirm("revoke")} data-revoke>
          {REVOKE_LABEL}
        </button>
        {!revokeAffordance.enabled ? <span className="an-reason mono" data-reason>{reasonText(revokeAffordance.reason_code)}</span> : null}
      </span>
    ) : (
      <AbsentAction kind={approval ? "NOT_ENABLED" : "PRECONDITION"} label={REVOKE_LABEL} reason={approval ? "approvals.revoke not offered in this session" : "no approval to revoke"} variant="quiet" />
    )
  ) : null;
  const details = detailsOpen ? (
    <Drawer label="Details" title={`Details · ${plan?.plan_revision_id ?? "no plan"}`} onClose={() => setDetailsOpen(false)}>
      <DrawerSection title="binding">
        <Kv k="alpha" v={sourceLabel ?? "UNBOUND"} absent={sourceLabel === null} width={96} />
        <Kv k="plan" v={plan ? `${plan.plan_revision_id} · ${plan.compilation_status} · ${plan.protocol.kind}` : "NO_PLAN"} absent={plan === null} width={96} />
        <Kv k="data" v={plan?.spec.data ? `${plan.spec.data.dataset_id} · ${plan.spec.data.symbol} ${plan.spec.data.timeframe}` : "NOT_RESOLVED"} absent={!plan?.spec.data} width={96} />
        <Kv k="windows" v={windowsText ? `${windowsText} · fixed windows · no folds` : "NOT_RESOLVED"} absent={windowsText === null} width={96} />
        <Kv k="engine" v={nativeField(node?.requested_spec ?? null, ["client", "engine_release_id"]) ?? "NOT_RESOLVED"} absent={nativeField(node?.requested_spec ?? null, ["client", "engine_release_id"]) === null} width={96} />
        <Kv k="digest" v={plan?.execution_manifest_digest ?? "not compiled"} absent={!plan?.execution_manifest_digest} width={96} />
        <Kv k="spec digest" v={node?.requested_spec_digest ?? "no node"} absent={node === null} width={96} />
      </DrawerSection>
      <DrawerSection title="receipts">
        <Kv k="approval" v={approval ? `${approval.approval_id} · ${INTENT_LABEL}` : "NONE"} absent={approval === null} width={96} />
        <Kv k="command" v={command ? `${command.command_id} · ${command.state} · seq ${command.seq} · ${command.client_intent_id}` : "NONE"} absent={command === null} width={96} />
        <Kv k="preflight" v={facts.preflightToken ?? PREFLIGHT_NOT_CREATED} absent={facts.preflightToken === null} width={96} />
        {(read?.attempts ?? []).map((attempt) => (
          <Kv key={attempt.attempt_id} k={`attempt ${attempt.ordinal}`} v={`${attempt.attempt_id} · ${attempt.kind} · ${attempt.outcome?.outcome ?? "no outcome"}${attempt.outcome?.native_code ? ` · ${attempt.outcome.native_code}` : ""}`} width={96} />
        ))}
        {reconciles.map((item) => (
          <Kv key={item.reconcile_id} k="reconcile" v={`${item.reconcile_id} · ${item.method} · ${item.answer}`} width={96} />
        ))}
      </DrawerSection>
      {batch && plan ? <ComparisonsSection plan={plan} /> : null}
      {batch ? <GrantSection approval={approval} revocation={revocation} revoke={revokeButton} /> : null}
      {batch && revokeReceipt ? (
        <div className="mono an-note" data-revoke-ack>
          {revokeAck(revokeReceipt)}
        </div>
      ) : null}
      <DrawerSection title="audit">
        <Kv k="approvals" v={approval ? `${approval.plan_revision_id} · ${approval.actor_user_id} · approved ${utcTime(approval.issued_at_utc_ms)} · digest ${approval.execution_manifest_digest}` : "none"} absent={approval === null} width={96} />
        <Kv k="effective" v={approval ? `${approval.effective} · until ${utcTime(approval.expires_at_utc_ms)}` : "NONE"} absent={approval === null} width={96} />
        {batch && (detail?.pacing ?? []).length > 0 ? (
          <Kv k="pacing" v={(detail?.pacing ?? []).map((item) => `${item.pacing_id} · ${item.decision}${item.reason_code ? ` ${item.reason_code}` : ""} · limit ${item.limit}`).join(" · ")} title="AI-side pacing receipts · the upstream queue position is NOT_PUBLISHED · BR-12" width={96} />
        ) : null}
        {cancelSummary || cancelReceipt ? (
          <Kv k="cancel run" v={cancelReceipt ? `${cancelReceipt.cancel_id} · ${nativeField(cancelReceipt.upstream, ["status"]) ?? "status not published"}` : `${cancelSummary?.cancel_id} · ${cancelSummary?.outcome}`} width={96} />
        ) : (
          <Kv k="cancel run" v={cancelOpen ? "available from QuantBT Results · asks for confirmation" : "NOT_AVAILABLE · Run Progress only"} absent={!cancelOpen} width={96} />
        )}
      </DrawerSection>
    </Drawer>
  ) : null;

  /* -------------------------------------------------------------- composer */
  const composerChips: ComposerChip[] = [
    { label: "@chart", title: () => (binding ? `@chart → ${binding.binding_ref}` : "@chart · UNBOUND · no market context"), on: () => binding !== null,
      resolve: () => (binding ? [{ ref_kind: "MARKET", ref: binding.binding_ref }] : []) }, // S12-A3I (QF-SH-16)
    { label: "@source", title: () => (sourceLabel ? `@source → ${sourceLabel}` : "@source · UNBOUND · no source"), on: () => sourceLabel !== null },
    selectedRangeChip(brushed, pins, binding), // W3A (QF-SH-26): hi-fi 04 composer chip
    { label: "@run", title: () => (runId ? `@run → ${runLabel(runId, runtime)}${selectedLabel ? ` · ${selectedLabel}` : ""} · ${selectedNode?.state === "REUSED" ? "REUSED" : status ?? "status NOT_PUBLISHED"}${evidence?.v === "PENDING_RUN_EVIDENCE" ? " · PENDING_RUN_EVIDENCE" : ""}` : "@run · UNBOUND · no run selected"), on: () => runId !== null,
      resolve: () => (runId ? [{ ref_kind: "RUN", ref: runId }] : []) }, // S12-A3I (QF-SH-16): the run of the selected node, pinned on Send
    {
      label: "@window",
      title: () =>
        probeSpec?.windows
          ? `@window → ${probeSpec.windows.is.start} → ${probeSpec.windows.holdout.end_exclusive} · fixed windows · no folds`
          : batchSpecWindows
            ? `@window → ${batchSpecWindows.map((set) => `${set.window_key} · ${set.windows.is.start} → ${set.windows.holdout.end_exclusive}`).join(" · ")} · fixed windows · no folds`
            : "@window · NOT_RESOLVED",
      on: () => Boolean(probeSpec?.windows) || batchSpecWindows !== null,
    },
    { label: "@experiment", title: () => (plan ? `@experiment → ${plan.plan_revision_id} · ${approval ? `approved ${approvedAt} · ${approval.effective}` : plan.compilation_status}${batch && countsText ? ` · ${countsText}` : ""}` : "@experiment · NO_PLAN"), on: () => plan !== null },
  ];
  /*
   * S12-P4A (QF-04-22, QE-T048): no decorative placeholder. `Quick QuantBT probe` is removed on 04 (the plan on screen is the
   * probe; the cold picker's Prepare experiment creates one). `Find counterexamples` runs from the server's
   * analysis.find_counterexamples row (same hook as 01 / 03). `Send to full verification` opens New Run bound to the
   * registered version through navigation.resolve; a workspace draft says why it cannot.
   */
  const verifyGate = navigationState(actions, "new_run");
  const sendToVerification = () => {
    if (newRunBinding === null) return;
    setVerifyNote(null);
    void go("new_run", null, { binding: newRunBinding }).then((outcome) => {
      if (outcome.kind === "refused") setVerifyNote(`Send to full verification · not opened · ${outcome.reason}`);
    });
  };
  const composerActions = (
    <>
      {counter.state.enabled ? (
        <button type="button" className="an-btn quiet" aria-busy={counter.pending || undefined} title={COUNTER_DOES} onClick={() => void counter.run()} data-action-id="analysis.find_counterexamples">
          Find counterexamples
        </button>
      ) : (
        <AbsentAction kind={counter.state.kind ?? "NOT_ENABLED"} label="Find counterexamples" reason={counter.state.reason ?? COUNTER_NOT_OFFERED} does={`${counter.state.detail ? `${counter.state.detail} · ` : ""}${COUNTER_DOES}`} variant="quiet" detail={counter.state.detail} />
      )}
      {newRunBinding && verifyGate.enabled ? (
        <button type="button" className="an-btn quiet" title={fullVerificationTitle(newRunBinding.alpha_version_id)} onClick={sendToVerification} data-action-id="navigation.resolve" data-send-verification>
          Send to full verification
        </button>
      ) : (
        <AbsentAction
          kind={newRunBinding ? reasonKindOf(verifyGate.reasonCode) : "SOURCE_INVALID"}
          label="Send to full verification"
          reason={newRunBinding ? verifyGate.reason ?? "not offered" : plan ? REVIEW_SETUP_REASON : reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION")}
          does="navigation.resolve · new_run · opens New Run bound to the registered version"
          variant="quiet"
          detail={newRunBinding ? verifyGate.detail : null}
        />
      )}
    </>
  );
  const composerNotes =
    counter.note || verifyNote ? (
      <div className="an-composer-notes" data-action-notes>
        {counter.note ? (
          <span className="an-reason mono" role={counter.note.refused ? "alert" : "status"} data-counter-note>
            {counter.note.line}
          </span>
        ) : null}
        {verifyNote ? (
          <span className="an-reason mono" role="alert" data-verify-note>
            {verifyNote}
          </span>
        ) : null}
      </div>
    ) : null;

  /* S12-P4A (QF-04-05): the dock's Run with QuantBT is the same experiments.approve as Approve & run (same handler, same affordance, same lock). */
  const dockRunEnabled = cta.action === "APPROVE" && cta.enabled;
  const dockRunReason = dockRunEnabled ? null : cta.action === "COMPILE" ? DOCK_RUN_NEEDS_CHECK : cta.action === "APPROVE" ? cta.reason : cta.reason ?? DOCK_RUN_NEEDS_REVIEW;
  const dockLead = plan ? (
    <span className="an-action an-dock-lead" data-action-id="experiments.approve" data-dock-run>
      <button type="button" className="an-btn quiet" disabled={!dockRunEnabled} aria-busy={approving || undefined} aria-describedby={dockRunReason ? "an-verify-dock-run-reason" : undefined} title={DOCK_RUN_TITLE} onClick={() => void approve()}>
        {DOCK_RUN_LABEL}
      </button>
      {dockRunReason ? (
        <span id="an-verify-dock-run-reason" className="an-sr" data-reason data-reason-kind="PRECONDITION">
          {DOCK_RUN_LABEL} · {dockRunReason}
        </span>
      ) : null}
    </span>
  ) : null;
  const dockTabs = [
    { id: "results" as const, label: "QuantBT Results" },
    { id: "source" as const, label: "Source" },
    { id: "plots" as const, label: "Plots" },
    { id: "console" as const, label: "Console" },
  ];

  return (
    <AiNativeShell
      screenTitle={SCREEN_TITLE}
      screenId="04 Verify with QuantBT"
      currentStep="04"
      activity={chip}
      selectedWork={`selected · ${plan ? plan.plan_revision_id : "nothing"}${selectedLabel ? ` · ${selectedLabel}` : ""} · ${runId ? runLabel(runId, runtime) : "run UNBOUND"}`}
      identityHead={identityHead}
      identityRest={identityRest}
      headerCta={headerCta}
      routeChip={
        <ResolveLink target="ai_native_capability" targetRef={null} className="an-chip grey" style={{ flex: "none" }} title="capability view lives on the Loop Map">
          route · capability on the Loop Map
        </ResolveLink>
      }
      layers={layers}
      tools={tools}
      inspector={inspector}
      toolbar={toolbar}
      centre={centre}
      dockStatus={batch && (bView === "waiting" || nodeV === "waiting") ? RESULTS_WAITING : resultsStatus(view)}
      dockTabs={dockTabs}
      dockLead={dockLead /* S12-P4A (QF-04-05) */}
      initialDockTab="results"
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={
        <>
          {composerNotes /* S12-P4A */}
          <Composer controlAffordance={stopAffordance} chips={composerChips} placeholder="Ask about this plan, or ask the agent to prepare a probe…" actions={composerActions} />
        </>
      }
      footerLeft={`Preview — not a QuantBT result${fixtureBars ? " · FIXTURE BARS · synthetic" : ""}${runtime === "FIXTURE" ? " · runs FIXTURE" : ""}`}
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      announce={setLiveText} /* S8-A-F1 */
      overlay={
        <>
          <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region>
            {liveText}
          </div>
          {details}
          {/* S6-A1 (Q-05, Q-06): confirm dialogs name what stops and what does not; focus goes to the safe button. */}
          {confirm === "revoke" && approval ? (
            <ConfirmDialog
              label="Revoke approval"
              title={`${REVOKE_LABEL} · ${approval.approval_id} · ${approval.effective} until ${utcTime(approval.expires_at_utc_ms)}`}
              lines={[revokeLines.stops, revokeLines.continues, "revoke is not cancel · a new revision asks a new approval"]}
              confirmLabel={REVOKE_LABEL}
              safeLabel="Keep approval"
              pending={batchPending["approvals.revoke"] === true}
              onConfirm={revokeApproval}
              onCancel={() => setConfirm(null)}
            />
          ) : null}
          {confirm === "cancel" && resultsCommand && resultsRun ? (
            <ConfirmDialog
              label="Cancel run"
              title={`cancel run · ${runLabel(resultsRun, runtime)}${resultsNode ? ` · ${nodeLabel(resultsNode)}` : ""}`}
              lines={["asks the run authority to cancel this run · its answer is shown verbatim", "Stop agent does not cancel the run · revoke and pause do not either"]}
              confirmLabel="cancel run"
              safeLabel="Keep running"
              pending={batchPending["research.cancel_run"] === true}
              onConfirm={() => cancelRun(resultsCommand)}
              onCancel={() => setConfirm(null)}
            />
          ) : null}
        </>
      }
    />
  );
}
