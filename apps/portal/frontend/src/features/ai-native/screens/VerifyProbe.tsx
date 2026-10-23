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
 * What this screen never does: show a run before the run authority named it,
 * mark an approval before the receipt says so, retry WAITING_RESOURCE on its
 * own, cancel a run (Run Progress owns cancel), add budget facts into one
 * number, format a number, or build a route from a string it was sent.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

import { findAffordance } from "../api/actionDispatcher";
import { aiNativeRefusalState, reconcileRefusalLine, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { experimentsApi, experimentsDetails } from "../api/experimentsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  ActionAffordance,
  ActionId,
  AiNativeApprovalReceipt,
  AiNativeCommandSummary,
  AiNativeReconcileReceipt,
} from "../api/types";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import { buildScene, withCursor } from "../chart/scene";
import { AI_NATIVE_CAPABILITY, NAVIGATION_TARGETS, refinePath, type VerifyEntryState } from "../routes";
import { AiNativeShell } from "../shell/AiNativeShell";
import { AbsentAction, ActionRow, actionState, type RowControl } from "../shell/ActionButton";
import { Drawer, DrawerSection } from "../shell/Drawer";
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
import { reasonText, usageLine } from "../state/axes";
import { useConversation } from "../state/ConversationStore";
import { conversationEntries } from "../state/conversation";
import { isTransit, useAuthoringSources, useIntentKeys } from "../state/drafts";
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
  LOOKUP_UNAVAILABLE,
  newestCommand,
  nextLine,
  NO_RUN_CREATED,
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
  runStatus,
  SCREEN_TITLE,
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
  type StageChip,
} from "../state/verify";
import { pinnedMarketOf } from "../state/writeIndicator";
import { useBarsPage, useMarketBinding } from "../state/useAnalysis";
import { useViewState } from "../state/ViewStateStore";
import { useWorkspace } from "../state/WorkspaceStore";
import { InteractionCard } from "./InteractionCard";
import { ReceiptCard } from "./ReceiptCard";
import { Composer, Kv, LayerGroup, LayerRow, TurnMessage, type ComposerChip } from "./StartResearch";

type VerifyAction = "experiments.prepare" | "experiments.approve" | "commands.reconcile" | "commands.retry_dispatch";

interface VerifyRefusal {
  action: VerifyAction;
  code: string | null;
  message: string;
  status: number;
  flags: string[] | null;
  retryAfter: number | null;
}

function refusalOf(action: VerifyAction, error: unknown, override: string | null = null): VerifyRefusal {
  const refusal = toAiNativeRefusal(error);
  const details = experimentsDetails(error);
  return { action, code: refusal.code, message: override ?? refusal.message, status: refusal.status, flags: details?.flags ?? null, retryAfter: details?.retry_after_seconds ?? null };
}

/** The affordance for an action on this exact target, or the untargeted one; never one aimed at another target. */
function affordanceFor(actions: readonly ActionAffordance[], actionId: ActionId, target: string | null): ActionAffordance | null {
  const row = findAffordance(actions, actionId);
  if (row === null) return null;
  return row.target_ref === null || target === null || row.target_ref === target ? row : null;
}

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
  const { update } = useViewState();
  const client = useQueryClient();
  const location = useLocation();
  const keys = useIntentKeys();
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const { projection } = conversation;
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
  const detailCommand = commandOfPlan(detail, plan);
  const axisCommand = plan && snapshot?.axes.plan?.plan_revision_id === plan.plan_revision_id ? snapshot.axes.node?.command_id ?? null : null;
  const commandId = receipt?.command.command_id ?? detailCommand?.command_id ?? axisCommand;
  const readQuery = useCommandRead(actor, workspaceKey, commandId);
  const read = readQuery.data?.body && readQuery.data.body.command_id === commandId ? readQuery.data.body : null;
  const command = newestCommand(read, [receipt?.command ?? null, detailCommand, commandId ? written[commandId] ?? null : null]);
  const approval = read?.approval ?? approvalOfPlan(detail, plan) ?? receipt?.approval ?? null;
  const view = verifyView({ plan, approval, command });
  const runtime = plan?.runtime ?? command?.runtime ?? snapshot?.axes.experiment?.runtime ?? null;
  const fx = runtime === "FIXTURE" ? " · FIXTURE" : "";
  const reconciles = useMemo(() => {
    const all = [...(read?.reconciles ?? []), ...localReconciles.filter((item) => item.command_id === commandId)];
    const seen = new Set<string>();
    return all.filter((item) => (seen.has(item.reconcile_id) ? false : (seen.add(item.reconcile_id), true))).sort((left, right) => left.at_utc_ms - right.at_utc_ms);
  }, [read, localReconciles, commandId]);
  const lastReconcile = reconciles.length > 0 ? reconciles[reconciles.length - 1] : null;
  const runId = command?.run_id ?? null;
  const status = runStatus(read);
  const evidence = read ? evidenceWords(read.observation.evidence.state) : null;

  /* ------------------------------------------------------------- writes */
  const [approving, setApproving] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [refusals, setRefusals] = useState<VerifyRefusal[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedStage, setSelectedStage] = useState<StageChip["key"] | null>(null);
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
        node_ids: plan.nodes.map((node) => node.node_id),
        consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false },
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      setReceipts((prev) => ({ ...prev, [plan.plan_revision_id]: answer.body }));
      clearRefusal("experiments.approve");
      void refetchDetail();
      if (sessionId) void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("experiments.approve", error));
    } finally {
      inFlight.current.delete(intent);
      setApproving(false);
    }
  }, [detail, keys, plan, refetchDetail, sessionId, workspace]);

  const compile = useCallback(async () => {
    if (plan === null || detail === null) return;
    const intent = `compile:${plan.plan_revision_id}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setCompiling(true);
    try {
      const answer = await experimentsApi.compile(detail.experiment.experiment_id, {
        expected_head_plan_revision_id: plan.plan_revision_id,
        spec: plan.spec,
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      client.setQueryData(aiNativeKeys.plan(actor, workspaceKey, answer.body.plan_revision_id), heldCopy(answer.body));
      clearRefusal("experiments.prepare");
      void refetchDetail();
      if (sessionId) void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("experiments.prepare", error));
    } finally {
      inFlight.current.delete(intent);
      setCompiling(false);
    }
  }, [actor, client, detail, keys, plan, refetchDetail, sessionId, workspace, workspaceKey]);

  const { refetch: refetchRead } = readQuery;
  const reconcile = useCallback(
    async (attempt: string) => {
      if (command === null) return;
      const intent = `reconcile:${command.command_id}:${attempt}`;
      if (inFlight.current.has(intent)) return;
      inFlight.current.add(intent);
      setReconciling(true);
      try {
        const answer = await experimentsApi.reconcile(command.command_id, { expected_command_seq: command.seq, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        setWritten((prev) => ({ ...prev, [answer.body.command.command_id]: answer.body.command }));
        setLocalReconciles((prev) => [...prev, answer.body.reconcile]);
        clearRefusal("commands.reconcile");
        void refetchRead();
        if (sessionId) void workspace.refetchSnapshot();
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        /* S5-A1 F2 #2: a live lease is said as such; the line stays until the next reconcile answer replaces or clears it. */
        pushRefusal(refusalOf("commands.reconcile", error, reconcileRefusalLine(error, command.state)));
      } finally {
        inFlight.current.delete(intent);
        setReconciling(false);
      }
    },
    [command, keys, refetchRead, sessionId, workspace],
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
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("commands.retry_dispatch", error));
    } finally {
      inFlight.current.delete(intent);
      setRetrying(false);
    }
  }, [command, keys, refetchRead, sessionId, workspace]);

  /* Q-08: reconcile automatically at most three times (2 s, 5 s, 15 s) while enabled, then a manual action. */
  const reconcileAffordance = command ? affordanceFor(actions, "commands.reconcile", command.command_id) : null;
  const reconcileEnabled = command !== null && view === "unknown" && (reconcileAffordance ? reconcileAffordance.enabled : command.next_action_ids.includes("commands.reconcile"));
  const autoTries = useRef<Record<string, number>>({});
  const [autoCount, setAutoCount] = useState<Record<string, number>>({});
  const unknownCommand = view === "unknown" ? command?.command_id ?? null : null;
  /* S5-A1 F2 #2: the timer keys on the attempt count, not on the callback identity. A refusal that changes
     nothing else (409 lease-live) still schedules the next try, and a poll re-render does not reset it. */
  const reconcileRef = useRef(reconcile);
  reconcileRef.current = reconcile;
  const autoAttempts = unknownCommand ? autoCount[unknownCommand] ?? 0 : 0;
  useEffect(() => {
    if (unknownCommand === null || !reconcileEnabled || reconciling) return;
    const tries = autoTries.current[unknownCommand] ?? 0;
    if (tries >= VERIFY_TIMING.reconcileMs.length) return;
    const timer = window.setTimeout(() => {
      autoTries.current[unknownCommand] = tries + 1;
      setAutoCount((prev) => ({ ...prev, [unknownCommand]: tries + 1 }));
      void reconcileRef.current(`auto-${tries + 1}`);
    }, VERIFY_TIMING.reconcileMs[tries]);
    return () => window.clearTimeout(timer);
  }, [unknownCommand, reconcileEnabled, reconciling, autoAttempts]);
  const autoDone = unknownCommand ? (autoCount[unknownCommand] ?? 0) >= VERIFY_TIMING.reconcileMs.length : false;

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
    ? { enabled: false, reason: reasonText("AI_NATIVE_REASON_RETRY_NOT_YET"), detail: null }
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

  /* ----------------------------------------------------------- live region */
  const [liveText, setLiveText] = useState("");
  const liveSeen = useRef<{ approvals: Set<string>; command: string | null; reconciles: Set<string> }>({ approvals: new Set(), command: null, reconciles: new Set() });
  useEffect(() => {
    const seen = liveSeen.current;
    const lines: string[] = [];
    for (const item of Object.values(receipts)) {
      if (!seen.approvals.has(item.approval.approval_id)) {
        seen.approvals.add(item.approval.approval_id);
        lines.push(approvalAnnouncement(item.approval, item.command, runtime));
        seen.command = commandTransitionKey(item.command);
      }
    }
    if (command) {
      const key = commandTransitionKey(command);
      if (key !== seen.command) {
        if (seen.command !== null) lines.push(commandAnnouncement(command, runtime));
        seen.command = key;
      }
    }
    for (const item of reconciles) {
      if (!seen.reconciles.has(item.reconcile_id)) {
        seen.reconciles.add(item.reconcile_id);
        lines.push(reconcileAnnouncement(item, runtime));
      }
    }
    if (lines.length > 0) setLiveText(lines.join(" ; "));
  }, [receipts, command, reconciles, runtime]);

  /* --------------------------------------------------------------- chart */
  const pins = useMemo(() => snapshot?.context.pinned_refs ?? [], [snapshot]);
  const bindingRef = pinnedMarketOf(pins);
  const bindingQuery = useMarketBinding(actor, workspaceKey, bindingRef);
  const binding = bindingQuery.data?.body ?? null;
  const barsQuery = useBarsPage(actor, workspaceKey, binding, null);
  const page = barsQuery.data?.body ?? null;
  const fixtureBars = binding?.source_kind === "FIXTURE";
  const [cursor, setCursor] = useState<number | null>(null);
  const scene = useMemo(
    () => withCursor(buildScene({ market: page && binding ? { page, snapshot: { ref: binding.snapshot.ref, digest: binding.snapshot.digest ?? null } } : null, previews: [], binding: null, max_display_rows: 600 }), cursor),
    [page, binding, cursor],
  );

  /* -------------------------------------------------------- cold picker */
  const sourcesQuery = useAuthoringSources(actor, workspaceKey, view === "cold");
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

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* ------------------------------------------------------- derived facts */
  const readRefusals = [listQuery.error, detailQuery.error, planQuery.error].filter((item) => item !== null && item !== undefined).map((item) => toAiNativeRefusal(item));
  const flagOff = readRefusals.find((item) => item.notEnabled && item.code === "AI_NATIVE_EXPERIMENTS_NOT_ENABLED") ?? null;
  const readDenied = readRefusals.find((item) => item.notFound) ?? null;
  const dispatchOff = refusals.find((item) => item.code === "AI_NATIVE_DISPATCH_NOT_ENABLED") ?? null;
  const approveAffordance = affordanceFor(actions, "experiments.approve", plan?.plan_revision_id ?? null);
  const serverApproveBlock = approveAffordance && !approveAffordance.enabled ? reasonText(approveAffordance.reason_code) : null;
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
  const cta = ctaModel({ view, plan, approveBlocked, compileBlocked: flagOff ? flagOff.message : null, approving, compiling });
  const chip = headerChip(view);
  const stages = stageChips({ view, plan, command, registration: null, runtime });
  const currentStage: StageChip["key"] = view === "quota" ? "preflight" : "run";
  const stage = stages.find((item) => item.key === (selectedStage ?? currentStage)) ?? stages[stages.length - 1];
  const results = resultRows({ view, command, lastReconcile });
  const counts = snapshot?.axes.experiment && snapshot.axes.experiment.experiment_id === experimentId ? snapshot.axes.experiment : null;
  const allowance = counts?.probe_allowance ?? detail?.probe_allowance ?? null;
  const lines = plan ? planLines(plan.spec) : null;
  const source = plan?.spec.source ?? null;
  const sourceLabel = source ? (source.kind === "REGISTERED_ALPHA_VERSION" ? source.alpha_version_id : `${source.revision_id} · workspace draft`) : null;
  const facts = attemptFacts(read?.attempts ?? []);
  const approvedAt = approval ? utcTime(approval.issued_at_utc_ms) : null;
  const usage = usageLine(snapshot?.usage_summary ?? null);
  const registrationMissing = plan?.missing.some((row) => row.field_path.join(".") === "source.registration") ?? false;
  const runProgress = runId ? affordanceFor(actions, "navigation.resolve", runId) : null;
  const runProgressPath = runId && runProgress?.navigation_target?.target_key === "run_progress" ? NAVIGATION_TARGETS.run_progress(runId) : null;

  /* ---------------------------------------------------------------- header */
  const onCta = () => {
    if (cta.action === "APPROVE") void approve();
    else if (cta.action === "COMPILE") void compile();
  };
  const headerCta = (
    <span className="an-header-cta" data-header-cta>
      <span className="an-action" data-action-id={cta.actionId}>
        <button
          type="button"
          className="an-btn primary"
          disabled={!cta.enabled}
          aria-describedby={cta.reason ? "an-verify-cta-reason" : undefined}
          aria-busy={approving || compiling || undefined}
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
        source?.kind === "REGISTERED_ALPHA_VERSION" ? "registered version" : "workspace draft · not registered",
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
  const inspector = (
    <>
      <Kv k="bar" v="hover a bar" absent width={60} />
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
                <AbsentAction label="built-in" reason="built-in alphas run in Backtest Loop only" />
              </div>
            ) : (
              <div key={row.key} className="an-refine-pick-row" data-pick-version={row.versionId}>
                <span className="mono">
                  {row.alphaId} · {row.label} · {row.lifecycle} · registered
                </span>
                {row.digest === null ? (
                  <AbsentAction label="Prepare experiment" reason="source digest not published · cannot bind these bytes" variant="quiet" />
                ) : (
                  <button
                    type="button"
                    className="an-btn quiet"
                    disabled={preparing || flagOff !== null}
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
          <span className="mono an-note">drafts are checked and registered on 03 · only registered versions run here</span>
          <span className="an-refine-pick-links">
            <Link to={NAVIGATION_TARGETS.ai_native_refine(sessionId)} className="an-btn quiet" title="03 Refine · Check candidate, then Register DRAFT">
              Review registration on 03
            </Link>
            <Link to={NAVIGATION_TARGETS.alpha_import()} className="an-btn quiet" title="/research/quantbt/alpha-import">
              Open Alpha Import
            </Link>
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
  else if (page === null && !barsQuery.error) chartBody = <div className="an-chart-empty">reading bars…</div>;
  else chartBody = <div className="an-chart" data-verify-chart>{svgChartAdapter.render(scene, { onCursor: (index: number | null) => setCursor(index), onBrush: () => undefined, onLegendAction: () => undefined })}</div>;

  const centre = (
    <>
      {stageStrip}
      <div className="an-chart-status mono" data-chart-status>
        {binding ? fixtureBars ? <span className="an-chip grey" data-fixture-badge>FIXTURE BARS · synthetic</span> : <span className="an-chip">{binding.source_kind}</span> : <span className="an-chip grey">data UNBOUND</span>}
        {runtime === "FIXTURE" ? <span className="an-chip grey" data-runtime-fixture>FIXTURE</span> : null}
      </div>
      {chartBody}
    </>
  );

  /* ------------------------------------------------------------------ dock */
  const retryButton =
    view === "quota" ? (
      <ActionRow
        className="an-verify-actions"
        label="Retry"
        trail={[{ name: "Retry dispatch", label: "Retry dispatch", actionId: "commands.retry_dispatch", state: retryState, variant: "quiet", does: "commands.retry_dispatch · the same command and client intent · one retry, no loop", onClick: () => void retry() }]}
      />
    ) : null;
  const reconcileRow =
    view === "unknown" ? (
      <div className="an-verify-actions" data-reconcile-actions>
        {autoDone || !reconcileEnabled ? (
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
            reconciling automatically · {autoCount[unknownCommand ?? ""] ?? 0} of {VERIFY_TIMING.reconcileMs.length}
          </span>
        )}
        {refusals.find((item) => item.action === "commands.reconcile") ? (
          <span className="mono an-reason" data-reconcile-refusal>
            {refusals.find((item) => item.action === "commands.reconcile")?.message}
          </span>
        ) : null}
        {lastReconcile && (lastReconcile.answer === "UNKNOWN" || lastReconcile.reason_code === "LOOKUP_UNAVAILABLE_BR14") ? (
          <>
            <span className="mono an-reason" data-lookup-unavailable>
              {LOOKUP_UNAVAILABLE}
            </span>
            <Link to={NAVIGATION_TARGETS.run_library()} className="an-btn quiet" title="the run library · find the run by its intent · never linked by time">
              {OPEN_LIBRARY}
            </Link>
          </>
        ) : null}
      </div>
    ) : null;
  const resultsTab = (
    <div data-verify-results>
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
          <Link to={runProgressPath} className="an-btn quiet" title={`navigation.resolve · run_progress · ${runId ? runLabel(runId, runtime) : ""} · cancel lives there`} data-open-progress>
            open ›
          </Link>
          <span className="mono an-note">{CANCEL_LINE}</span>
        </div>
      ) : runId ? (
        <AbsentAction label="open ›" reason="run_progress not offered for this run" variant="quiet" />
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
  /* S5-A1 F2 #1: `allowance refunded` only when the server's allowance shows it (fewer counted than this experiment's approvals in the session). */
  const sessionApprovals = sessionId ? detail?.approvals.filter((item) => item.session_id === sessionId).length ?? 0 : 0;
  const refunded = view === "expired" && command !== null && expiredUnsent(command) && allowance !== null && allowance.used < sessionApprovals;
  const approvedStatus =
    view === "expired"
      ? { label: `approval expired${refunded ? " · allowance refunded" : ""}${fx}`, tone: "gold" }
      : approval
        ? { label: `approved${fx}`, tone: "teal" }
        : { label: `proposed${fx}`, tone: "grey" };
  const stopAffordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", snapshot.selected.task_id ?? null) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;
  const stopState = actionState(stopAffordance, sessionId === null ? reasonText("AI_NATIVE_REASON_NO_SESSION") : "agent idle");
  const askFollowUp = () => {
    update({ agentTab: "conversation" });
    (document.querySelector('textarea[aria-label="Message"]') as HTMLTextAreaElement | null)?.focus();
  };
  const experimentCard = plan && detail ? (
    <Card
      kind="Experiment"
      chip="teal"
      title={`#${plan.seq} probe ${plan.budget.profile_id}${approvedAt ? ` · approved ${approvedAt}` : ""}`}
      status={approvedStatus}
      data="experiment"
      foot={
        <div className="an-refine-card-actions" role="group" aria-label="Experiment actions">
          <span className="an-action">
            <Link to={NAVIGATION_TARGETS.new_run()} className="an-btn quiet" title={REVIEW_SETUP_TITLE} aria-describedby="an-verify-setup-reason">
              Review setup
            </Link>
            <span id="an-verify-setup-reason" className="an-reason mono" data-reason>
              {REVIEW_SETUP_REASON}
            </span>
          </span>
          <button type="button" className="an-btn quiet" title={ASK_TITLE} onClick={askFollowUp}>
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
          <Link to={NAVIGATION_TARGETS.ai_native_read(sessionId)} className="an-btn quiet" title={PAST_TITLE}>
            Read past evidence
          </Link>
        </div>
      }
    >
      <Kv k="testing" v={detail.experiment.question} width={72} />
      <Kv k="keeps" v={lines?.keeps ?? "not read"} width={72} />
      <Kv k="changes" v={lines?.changes ?? "not read"} width={72} />
      <Kv k="will run" v={plan.compilation_status === "READY_TO_APPROVE" ? willRun(plan) : `nothing yet · ${plan.compilation_status}`} absent={plan.compilation_status !== "READY_TO_APPROVE"} width={72} />
      <Kv k="counts" v={counts ? countsLine(counts.counts) : "NOT_PUBLISHED · no session axis"} absent={counts === null} title={`${counts ? countsLine(counts.counts) : "NOT_PUBLISHED · no session axis"} · ${COUNTS_TITLE}`} width={72} />
      {plan.compilation_status === "DRAFT" ? <Kv k="plan" v={`${plan.plan_revision_id} · DRAFT · ${plan.author.kind === "AGENT" ? "agent plan" : "your plan"} · Check plan compiles it`} width={72} /> : null}
      {plan.missing.map((row) => (
        <Kv key={`missing-${row.field_path.join(".")}`} k="missing" v={`${row.field_path.join(".")} · ${row.reason_code}`} absent width={72} />
      ))}
      {plan.refusals.map((row) => (
        <Kv key={`refused-${row.reason_code}-${row.field_path.join(".")}`} k="refused" v={`${row.reason_code} · ${row.field_path.join(".")}`} width={72} />
      ))}
      {registrationMissing && sessionId ? (
        <div className="an-verify-actions">
          <Link to={refinePath(sessionId)} className="an-btn quiet" title="03 Refine · Review registration · the plan needs a registered version">
            Review registration
          </Link>
        </div>
      ) : null}
    </Card>
  ) : null;

  const budgetCard = plan ? (
    <Card kind="Budget summary" chip="plain" title={plan.plan_revision_id} status={{ label: `approval ${approval?.effective ?? "NONE"}`, tone: approval?.effective === "VALID" ? "teal" : "grey" }} data="budget">
      <Kv k="approval" v={approval ? `${approval.effective} · expires ${utcTime(approval.expires_at_utc_ms)}` : "NONE · not approved"} absent={approval === null} title={approval ? `${approval.effective} · expires ${utcTime(approval.expires_at_utc_ms)} · issued ${utcFull(approval.issued_at_utc_ms)} · expires ${utcFull(approval.expires_at_utc_ms)}` : undefined} width={72} />
      <Kv
        k="compute"
        v={`${willRun(plan)}${allowance ? ` · probe allowance ${allowance.used} of ${allowance.limit}` : ""}`}
        title={`${willRun(plan)}${allowance ? ` · probe allowance ${allowance.used} of ${allowance.limit}` : ""} · plan budget · ${ESTIMATE_TITLE} · the allowance is counted on approvals`}
        width={72}
      />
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
  };
  const refusalLine =
    refusals.length > 0 ? (
      <div className="an-banner an-verify-refusal" role="alert" data-verify-refusal>
        {refusals.map((item) => (
          <span key={item.action} className="mono">
            {item.action} · not done · {item.code ? `${item.status} ${item.code} · ` : ""}
            {item.message}
            {item.flags && item.flags.length > 0 ? ` · ${item.flags.join(", ")}` : ""}
            {item.retryAfter !== null ? ` · retry_after_seconds ${item.retryAfter}` : ""}
          </span>
        ))}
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
              <InteractionCard interaction={interaction} affordance={conversation.replyAffordance(interaction)} onReply={(answers) => conversation.reply(interaction, answers)} />
            </div>
          );
        }
        return null;
      })}
      {projection.receipts.map((item) => (
        <div key={item.key} className="an-msg" data-entry="receipt">
          <div className="who">
            <span className="agent">agent · tool</span>
            <span>{utcTime(item.atUtcMs)}</span>
          </div>
          <ReceiptCard entry={item} />
        </div>
      ))}
      {experimentCard ? (
        <div className="an-msg" data-entry="experiment">
          <div className="who">
            <span className="agent">experiment · receipt</span>
            <span>{utcTime(approval?.issued_at_utc_ms ?? plan?.created_at_utc_ms ?? null)}</span>
          </div>
          {viewText[view] ? <div className="txt">{viewText[view]}</div> : null}
          {experimentCard}
        </div>
      ) : null}
      {budgetCard ? <div className="an-msg" data-entry="budget">{budgetCard}</div> : null}
      {refusalLine}
      <div className="an-line" data-next-line>
        {flagOff ? `Next: ${flagOff.message}` : nextLine(view, plan)}
      </div>
    </>
  );

  /* -------------------------------------------------------------- activity */
  const controls: RowControl[] = [
    { name: "Stop agent", label: "Stop agent", state: stopState, variant: "quiet", actionId: "tasks.control", does: STOP_DOES, onClick: () => void conversation.control("STOP") },
    { name: "Pause", label: "Pause", state: { enabled: false, reason: "single probe · nothing to pause", detail: null }, variant: "quiet" },
    { name: "Steer", label: "Steer", state: { enabled: false, reason: "single probe · nothing to pause", detail: null }, variant: "quiet" },
    { name: "Resume", label: "Resume", state: { enabled: false, reason: "agent idle · nothing to resume", detail: null }, variant: "quiet" },
    { name: "Branch", label: "Branch", state: { enabled: false, reason: "single probe · nothing to pause", detail: null }, variant: "quiet" },
  ];
  const localRows: { key: string; at: number | null; label: string; tone: string; detail: string }[] = [];
  if (approval) localRows.push({ key: `apv-${approval.approval_id}`, at: approval.issued_at_utc_ms, label: "approved", tone: "teal", detail: `Experiment #${plan?.seq ?? "?"} · ${INTENT_LABEL}${fx}` });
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
  for (const item of reconciles) {
    localRows.push({
      key: `rcl-${item.reconcile_id}`,
      at: item.at_utc_ms,
      label: item.answer === "FOUND" ? "running QuantBT" : "submit outcome unknown",
      tone: item.answer === "FOUND" ? "teal" : "gold",
      detail: `reconcile · ${item.answer} · ${item.method}${item.run_id ? ` · ${runLabel(item.run_id, runtime)}` : ""}${item.answer === "UNKNOWN" ? ` · ${LOOKUP_UNAVAILABLE}` : ""}`,
    });
  }
  localRows.sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
  const activityPanel = (
    <div className="an-activity">
      <div className="an-controls">
        <ActionRow className="row" label="Agent controls" trail={controls} reasonClassName="an-controls-reason" />
        {conversation.controlNote ? <span className="mono an-note" role="status">{conversation.controlNote}</span> : null}
        <span className="mono an-note" style={{ fontStyle: "italic" }}>{CANCEL_LINE}</span>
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
  const runRow = runId
    ? { v: `${runLabel(runId, runtime)} · ${status ?? "status NOT_PUBLISHED"}${evidence && evidence.v === "PENDING_RUN_EVIDENCE" ? " · PENDING_RUN_EVIDENCE" : ""}`, absent: false, title: "run named by the run authority receipt" }
    : { v: "UNBOUND", absent: true, title: "nothing selected · no run yet" };
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      <Kv k="source" v={sourceLabel ?? "UNBOUND"} absent={sourceLabel === null} width={64} />
      <Kv k="data" v={plan?.spec.data ? `${plan.spec.data.dataset_id} · ${plan.spec.data.symbol} ${plan.spec.data.timeframe}` : "NOT_RESOLVED"} absent={!plan?.spec.data} width={64} />
      <Kv k="plan" v={plan ? `${plan.plan_revision_id} · rev ${plan.seq} · ${plan.compilation_status}` : "NO_PLAN"} absent={plan === null} width={64} />
      <Kv k="approval" v={approval ? `approved ${utcTime(approval.issued_at_utc_ms)} · ${approval.effective}` : "NONE"} absent={approval === null} width={64} />
      <Kv k="run" v={runRow.v} absent={runRow.absent} title={runRow.title} width={64} />
      <Kv k="compute" v={counts ? countsLine(counts.counts) : "NOT_PUBLISHED"} absent={counts === null} title={COUNTS_TITLE} width={64} />
      <button type="button" className="an-btn quiet mono" style={{ marginTop: 8 }} title="binding details · digests, receipts, tools called · no compute" onClick={() => setDetailsOpen(true)}>
        Details ›
      </button>
    </div>
  );

  /* ------------------------------------------------------------- details */
  const node = plan?.nodes[0] ?? null;
  const details = detailsOpen ? (
    <Drawer label="Details" title={`Details · ${plan?.plan_revision_id ?? "no plan"}`} onClose={() => setDetailsOpen(false)}>
      <DrawerSection title="binding">
        <Kv k="alpha" v={sourceLabel ?? "UNBOUND"} absent={sourceLabel === null} width={96} />
        <Kv k="plan" v={plan ? `${plan.plan_revision_id} · ${plan.compilation_status} · ${plan.protocol.kind}` : "NO_PLAN"} absent={plan === null} width={96} />
        <Kv k="data" v={plan?.spec.data ? `${plan.spec.data.dataset_id} · ${plan.spec.data.symbol} ${plan.spec.data.timeframe}` : "NOT_RESOLVED"} absent={!plan?.spec.data} width={96} />
        <Kv k="windows" v={plan?.spec.windows ? `is ${plan.spec.windows.is.start} → ${plan.spec.windows.is.end_exclusive} · oos ${plan.spec.windows.oos.start} → ${plan.spec.windows.oos.end_exclusive} · holdout ${plan.spec.windows.holdout.start} → ${plan.spec.windows.holdout.end_exclusive}` : "NOT_RESOLVED"} absent={!plan?.spec.windows} width={96} />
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
      <DrawerSection title="audit">
        <Kv k="approvals" v={approval ? `${approval.plan_revision_id} · ${approval.actor_user_id} · approved ${utcTime(approval.issued_at_utc_ms)} · digest ${approval.execution_manifest_digest}` : "none"} absent={approval === null} width={96} />
        <Kv k="effective" v={approval ? `${approval.effective} · until ${utcTime(approval.expires_at_utc_ms)}` : "NONE"} absent={approval === null} width={96} />
        <Kv k="cancel run" v="NOT_AVAILABLE · Run Progress only" absent width={96} />
      </DrawerSection>
    </Drawer>
  ) : null;

  /* -------------------------------------------------------------- composer */
  const composerChips: ComposerChip[] = [
    { label: "@chart", title: () => (binding ? `@chart → ${binding.binding_ref}` : "@chart · UNBOUND · no market context"), on: () => binding !== null },
    { label: "@source", title: () => (sourceLabel ? `@source → ${sourceLabel}` : "@source · UNBOUND · no source"), on: () => sourceLabel !== null },
    { label: "@run", title: () => (runId ? `@run → ${runLabel(runId, runtime)} · ${status ?? "status NOT_PUBLISHED"}${evidence?.v === "PENDING_RUN_EVIDENCE" ? " · PENDING_RUN_EVIDENCE" : ""}` : "@run · UNBOUND · no run selected"), on: () => runId !== null },
    { label: "@window", title: () => (plan?.spec.windows ? `@window → ${plan.spec.windows.is.start} → ${plan.spec.windows.holdout.end_exclusive} · fixed windows · no folds` : "@window · NOT_RESOLVED"), on: () => Boolean(plan?.spec.windows) },
    { label: "@experiment", title: () => (plan ? `@experiment → ${plan.plan_revision_id} · ${approval ? `approved ${approvedAt} · ${approval.effective}` : plan.compilation_status}` : "@experiment · NO_PLAN"), on: () => plan !== null },
  ];
  const composerActions = (
    <>
      <AbsentAction label="Quick QuantBT probe" reason={plan ? `covered by Experiment #${plan.seq}` : "pick a registered version first"} does="experiments.prepare" variant="quiet" />
      <AbsentAction label="Find counterexamples" reason="after the run" variant="quiet" />
      <AbsentAction label="Send to full verification" reason="no evidence yet" variant="quiet" />
    </>
  );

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
      selectedWork={`selected · ${plan ? plan.plan_revision_id : "nothing"} · ${runId ? runLabel(runId, runtime) : "run UNBOUND"}`}
      identityHead={identityHead}
      identityRest={identityRest}
      headerCta={headerCta}
      routeChip={
        <Link to={AI_NATIVE_CAPABILITY} className="an-chip grey" style={{ flex: "none" }} title="capability view lives on the Loop Map">
          route · capability on the Loop Map
        </Link>
      }
      layers={layers}
      tools={tools}
      inspector={inspector}
      toolbar={toolbar}
      centre={centre}
      dockStatus={resultsStatus(view)}
      dockTabs={dockTabs}
      dockLead={null}
      initialDockTab="results"
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={<Composer controlAffordance={stopAffordance} chips={composerChips} placeholder="Ask about this plan, or ask the agent to prepare a probe…" actions={composerActions} />}
      footerLeft={`Preview — not a QuantBT result${fixtureBars ? " · FIXTURE BARS · synthetic" : ""}${runtime === "FIXTURE" ? " · runs FIXTURE" : ""}`}
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      overlay={
        <>
          <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region>
            {liveText}
          </div>
          {details}
        </>
      }
    />
  );
}
