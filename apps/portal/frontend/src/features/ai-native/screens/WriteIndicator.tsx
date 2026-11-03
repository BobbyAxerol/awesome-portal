/**
 * AI Native Loop — 02 Write indicator, Path B (analysis) (spec
 * `docs/screens/02_write_indicator.md` §3 Path B, §5, §6, §9; hi-fi `AI Native
 * 02 Write Indicator.dc.html`, layout and copy only; S3_COMMON DX-91…DX-99).
 *
 * The same workspace shell as 01 and 05, focused on exploring data with no
 * source: the dock opens on the cold-entry panel (`source UNBOUND`: Blank
 * study, Start from template, Pick a source, Import source, Continue
 * analysis), the centre resolves a market context (`market-context/resolve`)
 * and draws its bars (one bounded page, gaps never filled, `FIXTURE BARS ·
 * synthetic` on fixture bars), the rail `Rectangle` picks a range that `Ask
 * this range` pins as stable UTC refs on the binding (`context.update`), and
 * the conversation carries the analysis cards (status, estimate vs usage,
 * coverage, selection, exposure, code digest, artifacts) with Expand (code,
 * tables, plot), Rerun, Next page, Find counterexamples, Test this claim and
 * Save lesson. Over the session allowance the server opens an `approval`
 * card in the conversation; nothing runs until it is answered.
 *
 * Product states, not fixture views: data UNBOUND (resolver), resolved
 * (bars), range asked (pinned), analysis QUEUED / RUNNING (polled, never
 * shown running before the server says so) / SUCCEEDED / PARTIAL (`output
 * truncated`) / TIMED_OUT (`analysis timed out`) / FAILED, approval waiting,
 * resource unavailable (`RESOURCE_UNAVAILABLE · queue or rescope`), range
 * unavailable (the available range offered), analysis flag off (one neutral
 * notice for the analysis pieces; chat keeps working).
 *
 * Path A (S4-A1, `WritePathA.tsx`): cold entry creates or picks a workspace
 * draft, the dock edits it (`Source`, `Inputs`, `Plots`, `Console`), the
 * proposal card and the header CTA apply / reject / undo, and the chart is
 * drawn through the `ChartAdapter` (A3) with the market bars plus the target
 * preview layers. Path B below is unchanged.
 *
 * What this screen never does: compute or round a number, show a 0 for a
 * missing value, require an alpha or a run, write a source, or build a route
 * from a string it was sent.
 */

import { useLocation } from "react-router-dom";

import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { readDatasetCatalog } from "../../../research/datasetClient";
import { iso } from "../../../research/utcMinute";
import { findAffordance } from "../api/actionDispatcher";
import { analysisApi, analysisDetails } from "../api/analysisClient";
import { newClientKey } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeAnalysis, AiNativeMarketBinding, AiNativeMarketTimeframe, AiNativeUtcRange, ContextRef } from "../api/types";
import type { ChartScene, ChartSelection } from "../chart/chartScene"; // S4-A1
import { applyPresentation, buildScene, inspectAt, withCursor, withSelection } from "../chart/scene"; // S4-A1
import { svgChartAdapter } from "../chart/SvgChartRenderer"; // S4-A1
import { reasonKindOf, type DisabledKind } from "../state/disabledReason"; // S12-P4A
import { navigationAffordance as navigationRow, navigationState, useResolveNavigation, withReturnContext } from "../state/navigation"; // S12-P4A
import { useRegistrationReceipt } from "../state/refine"; // S12-P20
import { resolveNavigationTarget } from "../routes";
import { AiNativeShell } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, blocked, type ActionState, type RowControl } from "../shell/ActionButton";
import { Drawer, DrawerSection } from "../shell/Drawer";
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
// S8-A1
import { ProviderContext, RecoverRetry } from "../shell/ProviderPanel"; // S12-P22B: RecoverRetry
// end S8-A1
// S8-A-F1
import { providerOwnsFailure } from "../state/provider";
// end S8-A-F1
import type { ActivityRow } from "../state/axes";
import { failureLabel, headerActivity, reasonText, usageLine } from "../state/axes";
import { SEND_WAIT_REASON, useConversation } from "../state/ConversationStore";
import { conversationEntries, stoppedByLine, type AnalysisReceiptEntry, type AuthoringCardEntry, type ConversationProjection, type ReceiptEntry } from "../state/conversation";
import { exposureSummary, LESSON_NO_ALPHA, pinnedAlphaOf } from "../state/readResults";
import { asPolled, useAnalysesRead, useBarsPage, useMarketBinding, useSessionAnalyses, useSessionExposures } from "../state/useAnalysis";
import { useViewState } from "../state/ViewStateStore";
import { useWorkspace } from "../state/WorkspaceStore";
import {
  ACTION_TITLES,
  analysisActivityRows,
  analysisLiveChanges,
  barsInRange,
  bindingSourceText,
  buildSpec,
  analysisBudgetWord,
  scansWholeBinding,
  chartChipTitle,
  COLD_HEAD,
  COLD_LINES,
  COLD_TITLES,
  computeText,
  EMPTY_FORM,
  formulaHelp, // S12-P7 (DX-335)
  FEATURE_OPTIONS,
  FIXTURE_BADGE,
  identityText,
  KIND_OPTIONS,
  LEVEL_E1,
  marketPinPatch,
  mergeActivity,
  NEXT_AGENT,
  NEXT_PAGE_REST,
  NEXT_STUDY,
  OP_OPTIONS,
  pinnedMarketOf,
  pinnedRangeOf,
  predicateOf,
  PROBE_REASON,
  rangeChipTitle,
  rangePinPatch,
  rangeRef,
  rangeShort,
  rangeText,
  rowsCursorOf,
  SCREEN_TITLE,
  SCREEN_TITLE_RANGE,
  TERMINAL,
  utcText,
  type AnalyzeForm,
} from "../state/writeIndicator";
import { AnalysisBudgetRow, useAnalysisBudget } from "./AnalysisBudget"; // S12-P30B (QF-BE-12)
import { AnalysisCard, ApprovalCard, EnforcementList, startCounterexamples, type AnalysisCardContext } from "./AnalysisCard";
import { EvidenceSourceNotice } from "./EvidenceCard";
import { closedReason, SessionInteractionCard } from "./InteractionCard";
import { MarketResolver, TIMEFRAMES } from "./MarketResolver";
import { ReceiptCard } from "./ReceiptCard";
import { BRANCH_NO_SESSION, BRANCH_OPENS, Composer, Kv, LayerGroup, LayerRow, ModelUsage, RETRY_ABSENT, retryBlockedReason, START_OPENS, START_PRECONDITIONS, TurnMessage, type ComposerChip } from "./StartResearch";
import { useTaskControls } from "./TaskControls"; // S12-P4B (QF-SH-06…08)
import { usePathA } from "./WritePathA"; // S4-A1
import { liveChanges } from "../state/drafts"; // S4-A1 F-05a
import { coldEntryOf, useColdEntry } from "../state/drafts"; // S11-B1
import { EvaluationScopeBanner } from "../shell/ScopeBanner"; // S11-A1 (B4 BR-112)
// S5-A1 · `Quick QuantBT probe` (experiments.prepare → 04 Verify)
import { NOT_MODIFIED } from "../api/aiNativeClient";
import { authoringApi } from "../api/authoringClient";
import { experimentsApi } from "../api/experimentsClient";
import type { VerifyEntryState } from "../routes";
import { isTransit, registeredDraftOf /* S12-P9 (DX-338) */, useIntentKeys } from "../state/drafts";
import { barsReadable /* A3 U-R5 */, PROBE_NOT_OFFERED, PROBE_PREPARING, timeframeResolveRequest /* S12-P10 */ } from "../state/writeIndicator";
import { probeQuestion, probeSpecFrom } from "../state/verify";
// end S5-A1

const DOCK_TABS = [
  { id: "source" as const, label: "Source" },
  { id: "inputs" as const, label: "Inputs" },
  { id: "plots" as const, label: "Plots" },
  { id: "console" as const, label: "Console" },
];
/** S12-P4A (QF-02-30): the 02 composer rows that open the screen where the action runs. */
export const WRITE_OPENS = {
  ...START_OPENS,
  verify: "opens New Run bound to the registered version · you review the protocol there · nothing is submitted here",
} as const;
export const WRITE_PRECONDITIONS = {
  compare: START_PRECONDITIONS.compare,
  keep: START_PRECONDITIONS.keep,
  batch: "no plan yet · Quick QuantBT probe or Prepare experiment on 03 creates one",
  verify: "needs a registered version · register the draft on 03 first",
  verifyNoAlpha: "the registered draft names no alpha id · New Run cannot bind it",
  verifyReading: "reading the registration · New Run waits for its alpha id",
} as const;
const NO_SESSION = reasonText("AI_NATIVE_REASON_NO_SESSION");
export const ANALYSIS_OFF_REASON = "analysis not available here";
export const RANGE_NO_SESSION = "send a first message · a range is pinned to a session";

function time(at: number | null): string | null {
  return at === null ? null : iso(at).slice(11);
}

/** One closed Actions row: the drawn reason, its kind and the server's detail for the disclosure (S12-P29). */
type RowGate = { reason: string; kind: DisabledKind; detail?: string | null };

type Entry =
  | ReturnType<typeof conversationEntries>[number]
  | { kind: "receipt"; order: number; receipt: ReceiptEntry }
  | { kind: "analysis"; order: number; analysis: AnalysisReceiptEntry }
  | { kind: "authoring"; order: number; authoring: AuthoringCardEntry }; // S4-A1

/** The conversation with read receipts and analysis receipts at their sequence. */
function writeEntries(projection: ConversationProjection): Entry[] {
  const entries: Entry[] = [...conversationEntries(projection)];
  for (const receipt of projection.receipts) entries.push({ kind: "receipt", order: receipt.sequence, receipt });
  for (const analysis of projection.analysisReceipts) entries.push({ kind: "analysis", order: analysis.sequence, analysis });
  for (const authoring of projection.authoringCards ?? []) entries.push({ kind: "authoring", order: authoring.sequence, authoring }); // S4-A1
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => left.entry.order - right.entry.order || left.index - right.index)
    .map(({ entry }) => entry);
}

export function WriteIndicator() {
  const location = useLocation();
  const workspace = useWorkspace();
  const conversation = useConversation();
  const taskControls = useTaskControls(); // S12-P4B
  const { view, update } = useViewState();
  const client = useQueryClient();
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const { projection } = conversation;

  const pins = useMemo(() => snapshot?.context.pinned_refs ?? [], [snapshot]);
  const pinnedMarket = pinnedMarketOf(pins);
  const bindingRef = pinnedMarket ?? (sessionId === null ? workspace.pendingMarketRef : null);
  const alphaId = pinnedAlphaOf(pins);
  const sourcePinned = sourceRefOf(pins);

  const bindingQuery = useMarketBinding(actor, workspaceKey, bindingRef);
  const binding = bindingQuery.data?.body ?? null;
  const [barsCursor, setBarsCursor] = useState<string | null>(null);
  const barsQuery = useBarsPage(actor, workspaceKey, binding, barsCursor);
  const page = barsQuery.data?.body ?? null;
  const pinnedRange = pinnedRangeOf(pins, bindingRef);

  const [draftRange, setDraftRange] = useState<AiNativeUtcRange | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [resolverOpen, setResolverOpen] = useState(false);
  const [pinPending, setPinPending] = useState(false);
  const [pinRefusal, setPinRefusal] = useState<AiNativeRefusal | null>(null);
  // S12-P10 (QF-SH-27): the chart's Timeframe switch — its resolve in flight, its refusal, whether its pin was refused.
  const [timeframePending, setTimeframePending] = useState(false);
  const [timeframeRefusal, setTimeframeRefusal] = useState<AiNativeRefusal | null>(null);
  const [timeframePinRefused, setTimeframePinRefused] = useState(false);
  const timeframeKeys = useRef(new Map<string, string>());
  const [formOpen, setFormOpen] = useState(false);
  /* PV7 F-04: the card whose `Open code` opened focus chat (null: every card, the header Expand). */
  const [codeFor, setCodeFor] = useState<string | null>(null);
  useEffect(() => {
    if (!view.focusChat) setCodeFor(null);
  }, [view.focusChat]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [lessonFor, setLessonFor] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const [navRefusal, setNavRefusal] = useState<string | null>(null);

  /* A new binding starts on its first bars page with nothing picked. */
  useEffect(() => {
    setBarsCursor(null);
    setDraftRange(null);
  }, [bindingRef]);

  const catalogQuery = useQuery({
    queryKey: aiNativeKeys.capability(actor, workspaceKey, "datasets"),
    queryFn: ({ signal }) => readDatasetCatalog(undefined, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  /* ------------------------------------------------- analyses of the session */
  const listQuery = useSessionAnalyses(actor, workspaceKey, sessionId);
  const listed = useMemo(() => listQuery.data?.body.items ?? [], [listQuery.data]);
  const receiptKey = projection.analysisReceipts.map((entry) => entry.receipt.analysis_id).join("|");
  const receiptIds = useMemo(() => (receiptKey ? receiptKey.split("|") : []), [receiptKey]);
  const ids = useMemo(() => [...new Set([...listed.map((item) => item.analysis_id), ...receiptIds])], [listed, receiptIds]);
  const analyses = useAnalysesRead(actor, workspaceKey, ids);
  const exposuresQuery = useSessionExposures(actor, workspaceKey, sessionId);
  const exposures = exposuresQuery.data?.body ?? null;

  const { refetch: refetchList } = listQuery;
  const { refetch: refetchExposures } = exposuresQuery;
  const revision = snapshot?.snapshot_revision ?? null;
  const receiptCount = projection.analysisReceipts.length + projection.receipts.length;
  /* An approval answered, a tool result or a context change may add an analysis or an exposure row. */
  useEffect(() => {
    if (sessionId === null) return;
    void refetchList();
    void refetchExposures();
  }, [revision, receiptCount, sessionId, refetchList, refetchExposures]);

  /*
   * PV7 F-04: one always-mounted polite live region (in the overlay slot, not
   * the Activity tab): each card status change and each interaction answer
   * is said once, with the server's values. The status chips stay silent.
   */
  const analysisRefusal = [bindingQuery.error, barsQuery.error, listQuery.error]
    .map((error) => (error ? toAiNativeRefusal(error) : null))
    .find((refusal) => refusal !== null && refusal !== undefined) ?? null;
  const analysisOff = analysisRefusal?.code === "AI_NATIVE_ANALYSIS_NOT_ENABLED";

  /* --------------------------------------------------------------- actions */
  const contextAffordance = snapshot ? findAffordance(snapshot.available_actions, "context.update") : null;
  const pinReason =
    sessionId === null || snapshot === null
      ? RANGE_NO_SESSION
      : contextAffordance !== null && !contextAffordance.enabled
        ? reasonText(contextAffordance.reason_code)
        : null;

  const patchPins = useCallback(
    async (patch: { pin: ContextRef[]; unpin: ContextRef[] } | null) => {
      if (patch === null || sessionId === null || snapshot === null) return false;
      setPinPending(true);
      setPinRefusal(null);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          ...(patch.pin.length > 0 ? { pin: patch.pin } : {}),
          ...(patch.unpin.length > 0 ? { unpin: patch.unpin } : {}),
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "refused") setPinRefusal(outcome.refusal);
        if (outcome.kind === "ok") void workspace.refetchSnapshot();
        return outcome.kind === "ok";
      } finally {
        setPinPending(false);
      }
    },
    [sessionId, snapshot, workspace],
  );

  const onResolved = useCallback(
    async (next: AiNativeMarketBinding) => {
      client.setQueryData(aiNativeKeys.marketBinding(actor, workspaceKey, next.binding_ref), asPolled(next));
      setResolverOpen(false);
      if (sessionId === null) {
        /* No session yet: the binding travels as the first Send's initial context (a request input). */
        workspace.setPendingMarketRef(next.binding_ref);
        return true;
      }
      return patchPins(marketPinPatch(pins, next.binding_ref)); // S12-P10: the Timeframe switch reads whether the pin landed
    },
    [actor, client, patchPins, pins, sessionId, workspace, workspaceKey],
  );

  // S12-P10 (A2 §9.9, QF-SH-27): Timeframe = the pinned binding resolved at another timeframe (`POST market-context/resolve`),
  // then pinned as MARKET through `onResolved` (context.update; the selected range of the old binding is unpinned with it).
  // Gated by the session's context.update affordance; one idempotency key per binding and pick, so a resend replays.
  const timeframeState: ActionState = sessionId === null ? { enabled: true, reason: null, detail: null, kind: null } : actionState(contextAffordance, "context.update is not offered in this session");
  const switchTimeframe = async (timeframe: AiNativeMarketTimeframe) => {
    if (binding === null || !timeframeState.enabled) return;
    const slot = `${binding.binding_ref}|${timeframe}`;
    const key = timeframeKeys.current.get(slot) ?? newClientKey();
    timeframeKeys.current.set(slot, key);
    setTimeframeRefusal(null);
    setTimeframePinRefused(false);
    setTimeframePending(true);
    try {
      const next = await analysisApi.resolve(timeframeResolveRequest(binding, timeframe, key));
      if (!(await onResolved(next))) setTimeframePinRefused(true);
    } catch (error) {
      setTimeframeRefusal(toAiNativeRefusal(error));
    } finally {
      setTimeframePending(false);
    }
  };

  const askRange = async () => {
    if (draftRange === null || bindingRef === null) return;
    if (await patchPins(rangePinPatch(pins, rangeRef(bindingRef, draftRange)))) setDraftRange(null);
  };
  const clearRange = async () => {
    setDraftRange(null);
    await patchPins(rangePinPatch(pins, null));
  };

  // S11-B1 (BR-49): without a session the cold-entry read carries the session-less `navigation.resolve` to alpha_import (server truth).
  const coldEntry = coldEntryOf(useColdEntry(actor, workspaceKey, snapshot === null).data?.body ?? null);
  // S12-P4A: the row published for alpha_import only (another target's row never gates it).
  const importAffordance = navigationRow(snapshot ? snapshot.available_actions : coldEntry?.available_actions ?? null, "alpha_import");
  const importSource = async () => {
    setNavRefusal(null);
    const outcome = await workspace.dispatcher.dispatch(importAffordance, { action_id: "navigation.resolve", targetKey: "alpha_import", ref: null, state: withReturnContext("alpha_import", location.pathname, undefined) });
    if (outcome.kind === "rejected") setNavRefusal(outcome.reasonCode ? reasonText(outcome.reasonCode) : "this target is not offered here");
  };

  const onStarted = useCallback(() => {
    void refetchList();
  }, [refetchList]);

  const sendWait = conversation.sending ? SEND_WAIT_REASON : null; // S12-P29: a card that sends a message waits with the composer
  const testClaim = useCallback(
    async (analysis: AiNativeAnalysis) => {
      await conversation.sendMessage(`Test this claim · ${analysis.analysis_id} · ${analysis.spec.question}`, [{ ref_kind: "ARTIFACT", ref: analysis.analysis_id }]);
    },
    [conversation],
  );

  /* ------------------------------------------------------- S4-A1 · Path A */
  const interactionPending = projection.interactionOrder.some((id) => projection.interactions[id]?.status === "AWAITING_USER");
  const pathA = usePathA({
    actor,
    workspaceKey,
    sessionId,
    snapshot,
    binding,
    page,
    interactionPending,
    sourceDock: { open: view.dockTab === "source", show: () => update({ dockTab: "source" }) },
    refetchSnapshot: workspace.refetchSnapshot,
    sendMessage: conversation.sendMessage,
    sendWait,
    patchPins,
    pins,
    coldActions: coldEntry?.available_actions ?? null, // S12-P4A: drafts.create before a session
  });

  /*
   * PV7 F-04 + S4-A1 F-05a #3: one always-mounted polite live region (in the
   * overlay slot, not the Activity tab): each card status change, each
   * interaction answer, each Path A receipt and preview transition is said
   * once, with the server's values. The status chips stay silent.
   */
  const pathALiveKey = pathA.liveSubjects.map((subject) => `${subject.key}=${subject.text}`).join("|");
  const liveSeen = useRef({ analyses: new Map<string, string>(), interactions: new Map<string, string>(), pathA: new Map<string, string>() });
  const [liveText, setLiveText] = useState("");
  useEffect(() => {
    const lines = analysisLiveChanges(liveSeen.current.analyses, analyses);
    for (const id of projection.interactionOrder) {
      const interaction = projection.interactions[id];
      if (!interaction) continue;
      const key = `${interaction.status}|${interaction.revision}`;
      const before = liveSeen.current.interactions.get(id);
      if (before !== undefined && before !== key && interaction.status !== "AWAITING_USER") {
        lines.push(`${interaction.kind} ${id} · ${interaction.status} · ${closedReason(interaction, {})} · recorded · revision ${interaction.revision}`);
      }
      liveSeen.current.interactions.set(id, key);
    }
    lines.push(...liveChanges(liveSeen.current.pathA, pathA.liveSubjects)); // S4-A1 F-05a #3: apply / reject / undo receipts, preview transitions
    if (lines.length > 0) setLiveText(lines.join(" ; "));
  }, [analyses, projection.interactionOrder, projection.interactions, pathALiveKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* S4-A1 · the chart scene (A3 ChartAdapter): market bars + target preview layers; presentation kept across rebuilds. */
  const [scene, setScene] = useState<ChartScene | null>(null);
  const [removedLayers, setRemovedLayers] = useState<string[]>([]);
  const sceneInputs = useMemo(
    () => ({
      market: page && binding && barsReadable(binding) ? { page, snapshot: { ref: binding.snapshot.ref, digest: binding.snapshot.digest } } : null,
      previews: pathA.scenePreviews,
      binding: pathA.plotBinding,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page, binding, JSON.stringify(pathA.scenePreviews.map((item) => [item.preview.preview_id, item.preview.status, item.preview.current, item.preview.series.map((series) => series.points_page.points.length).join(","), item.running_preview_id, item.stale_reason])), pathA.plotBinding],
  );
  useEffect(() => {
    setScene((previous) => (sceneInputs.market === null && sceneInputs.previews.length === 0 ? null : buildScene({ previous, ...sceneInputs, removed_layer_ids: removedLayers })));
  }, [sceneInputs, removedLayers]);
  /* The asked (or picked) range is the scene selection: `[start, end)` UTC + the binding snapshot. */
  const selectionKey = draftRange ?? pinnedRange;
  const selStart = selectionKey?.start_inclusive_utc_ms ?? null;
  const selEnd = selectionKey?.end_exclusive_utc_ms ?? null;
  const snapshotRef = binding?.snapshot.ref ?? null;
  useEffect(() => {
    setScene((current) => {
      if (current === null) return current;
      const next = selStart !== null && selEnd !== null && snapshotRef !== null ? { start_inclusive_utc_ms: selStart, end_exclusive_utc_ms: selEnd, snapshot_ref: snapshotRef } : null;
      const same =
        (next === null && current.selection === null) ||
        (next !== null && current.selection !== null && next.start_inclusive_utc_ms === current.selection.start_inclusive_utc_ms && next.end_exclusive_utc_ms === current.selection.end_exclusive_utc_ms);
      return same ? current : withSelection(current, next);
    });
  }, [selStart, selEnd, snapshotRef, scene?.scene_revision]);
  const onBrush = useCallback(
    (range: ChartSelection) => {
      setScene((current) => (current ? withSelection(current, range) : current));
      setDraftRange({ start_inclusive_utc_ms: range.start_inclusive_utc_ms, end_exclusive_utc_ms: range.end_exclusive_utc_ms });
      setSelecting(false);
    },
    [],
  );

  // S5-A1 · `Quick QuantBT probe`: a registered version only (the session draft's registration receipt), then POST experiments and open 04.
  const go = useResolveNavigation(); // S12-P4A: every navigation through navigation.resolve
  const probeKeys = useIntentKeys();
  const probeInFlight = useRef(false);
  const [probing, setProbing] = useState(false);
  const probeRegistration = registeredDraftOf(pathA.draft)?.registration.registration_id ?? null; // S12-P9 (DX-338): never the parent's registration
  const probeAffordance = findAffordance(snapshot?.available_actions ?? [], "experiments.prepare");
  const probeReason: string | null =
    probeRegistration === null || sessionId === null
      ? PROBE_REASON
      : probing
        ? PROBE_PREPARING
        : probeAffordance === null
          ? PROBE_NOT_OFFERED
          : !probeAffordance.enabled
            ? reasonText(probeAffordance.reason_code)
            : null;
  const quickProbe = useCallback(async () => {
    if (probeRegistration === null || sessionId === null || probeInFlight.current) return;
    const intent = `probe:${probeRegistration}`;
    probeInFlight.current = true;
    setProbing(true);
    setActionNote(null);
    try {
      const fresh = await authoringApi.registration(probeRegistration);
      if (fresh === NOT_MODIFIED) return;
      const receipt = fresh.body;
      const answer = await experimentsApi.create({
        session_id: sessionId,
        question: probeQuestion(receipt.alpha_version_id),
        spec: probeSpecFrom({ receipt, binding, pins: null }),
        idempotency_key: probeKeys.keyFor(intent),
      });
      probeKeys.settle(intent);
      const state: VerifyEntryState = { experiment_id: answer.body.experiment.experiment_id };
      const opened = await go("ai_native_verify", sessionId, { state });
      if (opened.kind === "refused") setActionNote(`Quick QuantBT probe · prepared · 04 not opened · ${opened.reason}`);
    } catch (error) {
      if (!isTransit(error)) probeKeys.settle(intent);
      setActionNote(`Quick QuantBT probe · not done · ${toAiNativeRefusal(error).message}`);
    } finally {
      probeInFlight.current = false;
      setProbing(false);
    }
  }, [binding, go, probeKeys, probeRegistration, sessionId]);
  // end S5-A1

  /* S12-P20: a first version names its alpha at registration, and the draft row keeps no alpha id: the registration receipt holds it. */
  const registeredDraft = registeredDraftOf(pathA.draft); // S12-P9 (DX-338)
  const registrationOfAlpha = registeredDraft !== null && !registeredDraft.alpha_id ? registeredDraft.registration.registration_id : null;
  const registrationAlphaQuery = useRegistrationReceipt(actor, workspaceKey, registrationOfAlpha);

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* ------------------------------------------------------- derived facts */
  const shownRange = draftRange ?? pinnedRange;
  const rangeBars = page && shownRange ? barsInRange(page.bars, shownRange).length : null;
  const sorted = [...analyses].sort((left, right) => left.created_at_utc_ms - right.created_at_utc_ms);
  const latest = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const activityRows: ActivityRow[] = mergeActivity(mergeActivity(projection.activity, analysisActivityRows(sorted)), pathA.activityRows); // S4-A1
  const activity = pathA.chip ?? headerActivity(activityRows, snapshot?.axes.task ?? null); // S4-A1 F-05a #6a: proposal axis first
  const fixture = binding?.source_kind === "FIXTURE";
  const paged = sorted.some((analysis) => rowsCursorOf(analysis) !== null);
  const nextLine = pathA.view.nextLine ?? (paged ? NEXT_PAGE_REST : sorted.length > 0 && sourcePinned ? NEXT_AGENT : NEXT_STUDY);
  const analyzeReason = analysisOff ? ANALYSIS_OFF_REASON : sessionId === null ? NO_SESSION : null;
  const cardContext: AnalysisCardContext = {
    actor,
    workspaceKey,
    sessionId,
    binding,
    exposures: exposures?.items ?? null,
    sourcePinned,
    alphaId,
    expanded: view.focusChat,
    codeFor,
    onOpenCode: (analysisId) => {
      setCodeFor(analysisId);
      update({ focusChat: true, agentTab: "conversation" });
    },
    onTestClaim: testClaim,
    sendWait,
    onStarted,
    lessonFor,
    focusId,
    onDraftFromAnalysis: pathA.draftFromAnalysis, // S11-B1 (BR-115)
    draftAffordance: snapshot ? findAffordance(snapshot.available_actions, "drafts.create") : null, // S11-B1
  };

  /* ---------------------------------------------------------------- header */
  const headerCta = pathA.headerCta; // S4-A1: one selector for CTA, card, dock status (RV45-01)

  /* ------------------------------------------------------------------ left */
  const layers = (
    <>
      <LayerGroup name="Market">
        {binding ? (
          <LayerRow name={`${binding.symbol} ${binding.timeframe} candles`} meta={`${binding.source_kind.toLowerCase()} · ${bindingSourceText(binding)}`} />
        ) : (
          <LayerRow none name="none" meta="data UNBOUND · no market context" />
        )}
      </LayerGroup>
      <LayerGroup name="Study">
        {pathA.draft ? <LayerRow none name="helper plots" meta="NOT_COMPUTED · BR-51" /> : <LayerRow none name="none" meta="source UNBOUND" />}
      </LayerGroup>
      <LayerGroup name="Target preview">
        {pathA.draft && pathA.view.headId ? (
          <LayerRow name="signal_notional — target preview" meta={`${pathA.view.headId} · ${pathA.scenePreviews[0]?.preview.preview_id ?? "no preview yet"}`} />
        ) : (
          <LayerRow none name="none" meta="UNBOUND · no source" />
        )}
      </LayerGroup>
      <LayerGroup name="QuantBT">
        <LayerRow none name="none" meta="run · UNBOUND" />
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow none={alphaId === null} name={alphaId ?? "none"} meta={alphaId ? "pinned · not required" : "workspace draft · none"} />
      </LayerGroup>
    </>
  );
  const tools = (
    <>
      <LayerGroup name="Library">
        <span className="mono an-note">no source · no helpers</span>
        <LayerRow none name="portal library" meta="NOT_AVAILABLE" />
      </LayerGroup>
    </>
  );
  const cursorRows = scene ? inspectAt(scene, scene.cursor.index) : [];
  const inspectBar = scene && scene.cursor.index !== null && page ? page.bars.find((bar) => cursorRows[0]?.text.endsWith(utcText(bar.t_open_utc_ms))) ?? null : page && page.bars.length > 0 ? page.bars[page.bars.length - 1] : null;
  const inspector = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
        <span className="an-lbl">Bar inspector</span>
        <span className="an-chip grey">{pathA.scenePreviews.length > 0 ? "preview" : "bars only"}</span>
      </div>
      {inspectBar ? (
        <div data-bar-inspector>
          <Kv k="bar" v={utcText(inspectBar.t_open_utc_ms)} title="bar open time · UTC" width={60} />
          <Kv k="ohlc" v={`${inspectBar.open} ${inspectBar.high} ${inspectBar.low} ${inspectBar.close}`} title="as the source published them" width={60} />
          <Kv k="volume" v={inspectBar.volume} width={60} />
        </div>
      ) : (
        <Kv k="bar" v="no bars read" absent width={60} />
      )}
      <Kv k="trace" v="NOT_PUBLISHED" absent width={60} />
      <Kv k="execution" v="UNBOUND" absent title="nothing selected · no run bound · a preview is not a fill" width={60} />
    </>
  );

  /* ---------------------------------------------------------------- centre */
  const toolbar = (
    <>
      <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 8px" }}>
        {binding ? `${binding.symbol} · ${binding.timeframe}` : "no data"}
      </span>
      {/* S12-P4A (QF-02-30): no `Indicators` toolbar — helper plots are NOT_COMPUTED (BR-51), said in Layers and Plots; a disabled decoration is not kept. */}
      <span className="an-sep" />
      <button
        type="button"
        className="an-btn quiet"
        aria-label="Rectangle"
        aria-pressed={selecting}
        title="Rectangle · Ask this range · press on the first bar and release on the last"
        disabled={page === null || page.bars.length === 0}
        onClick={() => {
          setSelecting((on) => !on);
        }}
      >
        ▭
      </button>
      {binding && !analysisOff ? (
        <button type="button" className="an-btn quiet" title="market-context/resolve · a new binding · the old one stays in history" onClick={() => setResolverOpen(true)}>
          Change data
        </button>
      ) : null}
      {/* S12-P4A (QF-02-30): no `Snapshot` — no snapshot export exists in AI Native; the control is removed, not kept disabled. */}
    </>
  );

  const resolver = (
    <div className="an-data-card-wrap">
      <MarketResolver
        catalog={catalogQuery.data ?? null}
        current={binding}
        onResolved={(next) => void onResolved(next)}
        onCancel={binding ? () => setResolverOpen(false) : null}
      />
      {pinRefusal ? (
        <div className="an-reason mono" role="alert">
          not pinned · {pinRefusal.message}
        </div>
      ) : null}
    </div>
  );

  let chartBody: ReactNode;
  if (analysisOff && analysisRefusal) {
    chartBody = (
      <div className="an-data-card-wrap" data-analysis-off>
        <StateNotice title="Analysis" state={aiNativeRefusalState(analysisRefusal)} />
        <span className="mono an-note">chat works without data · ask in the conversation</span>
      </div>
    );
  } else if (bindingRef === null || resolverOpen) {
    chartBody = resolver;
  } else if (bindingQuery.error) {
    chartBody = (
      <div className="an-data-card-wrap">
        <StateNotice title="Market context" state={aiNativeRefusalState(toAiNativeRefusal(bindingQuery.error))} />
        {resolver}
      </div>
    );
  } else if (binding === null) {
    chartBody = <div className="an-chart-empty">reading the market context…</div>;
  } else if (!barsReadable(binding)) {
    chartBody = (
      <div className="an-chart-empty" data-dataset-binding>
        <span>dataset metadata only · {binding.dataset_id ?? "dataset not published"} · bars are not read here</span>
        <span className="an-absent">candle analyses need a VENUE or FIXTURE context · Change data</span>
      </div>
    );
  } else if (barsQuery.error) {
    chartBody = (
      <div className="an-data-card-wrap">
        <StateNotice title="Bars" state={aiNativeRefusalState(toAiNativeRefusal(barsQuery.error))} />
      </div>
    );
  } else if (page === null) {
    chartBody = <div className="an-chart-empty">reading bars…</div>;
  } else {
    chartBody = scene ? (
      <div className="an-chart" data-market-pane>
        {svgChartAdapter.render(scene, {
          onCursor: (index) => setScene((current) => (current ? withCursor(current, index) : current)),
          onBrush,
          timeframe: {
            kind: "SWITCH",
            current: binding.timeframe,
            options: TIMEFRAMES,
            state: timeframeState,
            pending: timeframePending || pinPending,
            refusal: timeframeRefusal ?? (timeframePinRefused ? pinRefusal : null),
            onSwitch: (next) => {
              const pick = TIMEFRAMES.find((option) => option === next);
              if (pick) void switchTimeframe(pick);
            },
          },
          onLegendAction: (layerId, action) => {
            if (action === "remove") setRemovedLayers((ids) => (ids.includes(layerId) ? ids : [...ids, layerId]));
            else if (action === "hide" || action === "show") setScene((current) => (current ? applyPresentation(current, { op: "SET_HIDDEN", layer_id: layerId, hidden: action === "hide" }) : current));
            else update({ dockTab: "inputs" });
          },
        })}
      </div>
    ) : (
      <div className="an-chart-empty">building the chart…</div>
    );
  }

  const centre = (
    <>
      {/* S11-A1 (B4 BR-112): the session's evaluation scope; the switch is the user's explicit, versioned action. */}
      <EvaluationScopeBanner actor={actor} workspaceKey={workspaceKey} sessionId={sessionId} announce={setLiveText} />
      <div className="an-chart-status mono" data-chart-status>
        {binding ? (
          <>
            {fixture ? (
              <span className="an-chip grey" title={`${binding.snapshot.ref} · synthetic bars · not market data`} data-fixture-badge>
                {FIXTURE_BADGE}
              </span>
            ) : (
              <span className="an-chip" title={`snapshot ${binding.snapshot.ref}`}>
                {binding.source_kind} · {bindingSourceText(binding)}
              </span>
            )}
            {page ? (
              <>
                <span className={`an-chip ${page.coverage === "COMPLETE" ? "" : "gold"}`.trim()} title="a page with a next cursor or a gap is PARTIAL">
                  coverage {page.coverage}
                </span>
                <span className="an-note">
                  {page.bars.length} bars · {rangeText(page.range)}
                  {page.gaps.length > 0 ? ` · ${page.gaps.length} gaps · never filled` : " · no gap"} · sampling {page.sampling}
                </span>
              </>
            ) : null}
          </>
        ) : (
          <span className="an-chip grey" title="no market context resolved · chat works without one">
            data UNBOUND · no bars read
          </span>
        )}
        {selecting ? <span className="an-chip teal">press on the first bar, release on the last · or range from / to this bar</span> : null}
        {pathA.previewLabel}
      </div>
      {chartBody}
      <div className="an-range" data-range-bar>
        {shownRange && binding ? (
          <>
            <span className={`an-chip ${draftRange ? "gold" : "teal"}`} title={rangeChipTitle(shownRange, rangeBars, binding)} data-selected-range>
              @selected-range · {rangeShort(shownRange)} · {rangeBars === null ? "bars not read" : `${rangeBars} bars`}
              {draftRange ? " · not pinned" : ""}
            </span>
            {draftRange ? (
              pinReason ? (
                <span className="mono an-reason" data-reason>
                  Ask this range · {pinReason}
                </span>
              ) : (
                <button
                  type="button"
                  className="an-btn accent"
                  disabled={pinPending}
                  title={`context.update · pins ${rangeText(draftRange)} on ${binding.binding_ref} · snapshot ${binding.snapshot.ref} · nothing runs`}
                  onClick={() => void askRange()}
                >
                  Ask this range
                </button>
              )
            ) : null}
            <button type="button" className="an-btn quiet" disabled={pinPending || (draftRange === null && pinReason !== null)} title="clears the selected range · context.update" onClick={() => void clearRange()}>
              Clear range
            </button>
          </>
        ) : (
          <span className="mono an-note" title={`@selected-range · no selection${binding ? " · Rectangle, then the first and the last bar" : ""}`}>
            @selected-range · no selection{binding ? " · Rectangle, then the first and the last bar" : ""}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {page?.next_cursor ? (
          <button type="button" className="an-btn quiet" title={`bars cursor ${page.next_cursor} · ≤ 2048 bars per page`} onClick={() => setBarsCursor(page.next_cursor)}>
            Next bars page
          </button>
        ) : null}
        {barsCursor ? (
          <button type="button" className="an-btn quiet" title="the first bars page of this binding" onClick={() => setBarsCursor(null)}>
            First bars page
          </button>
        ) : null}
        <span className="mono an-note" title="timezone fixed to UTC · bar open time · no offset applied">
          UTC
        </span>
      </div>
    </>
  );

  /* ------------------------------------------------------------------ dock */
  const dockTools = pathA.dockTools; // S4-A1
  const continueId = latest?.analysis_id ?? null;
  const coldControls: RowControl[] = [
    ...pathA.coldControls, // S4-A1: Blank study, Start from template, Pick a source enabled (drafts.create, authoring sources)
    {
      name: "Import source",
      label: "Import source",
      // S12-P20: in a session a target with no row opens through the allowlist, as Open Alpha Import does; the session-less read stays server truth.
      state: snapshot !== null && importAffordance === null ? { enabled: true, reason: null, detail: null, kind: null } : actionState(importAffordance, "navigation.resolve is not offered yet"),
      does: COLD_TITLES.import,
      actionId: "navigation.resolve",
      onClick: () => void importSource(),
    },
    {
      name: "Continue analysis",
      label: "Continue analysis",
      state: continueId ? { enabled: true, reason: null, detail: null } : blocked("no analysis in this session yet", "PRECONDITION"),
      does: continueId ? `keeps ${continueId} in this focus · no source needed` : "no analysis in this session yet",
      onClick: () => {
        setFocusId(continueId);
        update({ agentTab: "conversation" });
      },
    },
  ];
  const dock = {
    source: pathA.dockSource ? (
      <div data-path-a-dock>
        {dockTools}
        {pathA.dockSource}
      </div>
    ) : (
      <div data-cold-entry>
        {dockTools}
        <div className="an-cold">
          <div className="mono an-cold-head">{COLD_HEAD}</div>
          <ActionRow className="an-cold-row" label="Cold entry" trail={coldControls} reasonClassName="an-cold-reason" />
          {COLD_LINES.map((line) => (
            <div key={line} className="mono an-note">
              {line}
            </div>
          ))}
          {navRefusal ? (
            <div className="mono an-reason" role="alert">
              not opened · {navRefusal}
            </div>
          ) : null}
          {pathA.picker}
        </div>
      </div>
    ),
    inputs: (
      <>
        {dockTools}
        {pathA.dockInputs}
      </>
    ),
    plots: (
      <>
        {dockTools}
        {pathA.dockPlots}
      </>
    ),
    console: (
      <div>
        {dockTools}
        {sorted.map((analysis) => (
          <div key={analysis.analysis_id} className="mono an-console-line">
            analysis · {analysis.analysis_id} · scratchpad lane · {analysis.status}
          </div>
        ))}
        {pathA.dockConsole}
      </div>
    ),
  };

  /* ---------------------------------------------------------- conversation */
  const failure = projection.lastFailure;
  const entries = writeEntries(projection);
  const cited = new Set(receiptIds);
  const own = sorted.filter((analysis) => !cited.has(analysis.analysis_id));
  const conversationPanel = (
    <>
      <EvidenceSourceNotice source={conversation.evidenceSource} />
      {workspace.conflict ? <ReloadNotice refusal={workspace.conflict} onReload={workspace.reloadAfterConflict} /> : null}
      {sessionId !== null && workspace.snapshotState.state !== "available" && workspace.snapshotState.state !== "stale" ? (
        <div style={{ padding: "8px 12px" }}>
          <StateNotice
            title="Session snapshot"
            state={workspace.snapshotState}
            recovery={
              <button type="button" className="an-btn" onClick={() => void workspace.refetchSnapshot()}>
                Read again
              </button>
            }
          />
        </div>
      ) : null}
      {sessionId === null ? (
        <div className="an-msg">
          <div className="who">
            <span className="agent">agent</span>
          </div>
          <div className="txt">Ask about the bars. No source is needed: an analysis reads data only. Nothing is created until you send.</div>
        </div>
      ) : null}

      {entries.map((entry) => {
        if (entry.kind === "turn") return <TurnMessage key={entry.turn.key} turn={entry.turn} runtimeLabel={projection.runtimeLabel} />;
        if (entry.kind === "interaction") {
          const interaction = entry.interaction;
          return (
            <div key={interaction.interaction_id} className="an-msg" data-entry="interaction">
              {interaction.kind === "approval" ? (
                <ApprovalCard
                  interaction={interaction}
                  affordance={conversation.replyAffordance(interaction)}
                  onReply={(answers) => conversation.reply(interaction, answers)}
                  onCancel={() => conversation.cancelInteraction(interaction) /* S12-P4B (QF-SH-13) */}
                  cancelRefusal={conversation.cancelRefusal(interaction.interaction_id)}
                  cancelPending={conversation.cancelPending(interaction.interaction_id)}
                />
              ) : (
                <SessionInteractionCard interaction={interaction} /* S12-P4B (QF-SH-13): reply and cancel */ />
              )}
            </div>
          );
        }
        if (entry.kind === "receipt") {
          return (
            <div key={entry.receipt.key} className="an-msg" data-entry="receipt">
              <div className="who">
                <span className="agent">agent · tool</span>
                <span>{time(entry.receipt.atUtcMs)}</span>
                <span className="mono an-note">{entry.receipt.toolName}</span>
              </div>
              <ReceiptCard entry={entry.receipt} />
            </div>
          );
        }
        if (entry.kind === "analysis") {
          return (
            <div key={entry.analysis.key} className="an-msg" data-entry="analysis-receipt">
              <div className="who">
                <span className="agent">agent · tool</span>
                <span>{time(entry.analysis.atUtcMs)}</span>
                <span className="mono an-note">{entry.analysis.toolName}</span>
              </div>
              <AnalysisCard analysisId={entry.analysis.receipt.analysis_id} context={cardContext} receiptReadAt={entry.analysis.receipt.read_at_utc_ms} />
            </div>
          );
        }
        if (entry.kind === "authoring") {
          return (
            <div key={entry.authoring.key} className="an-msg" data-entry="authoring">
              <div className="who">
                <span className="agent">agent · build</span>
                <span>{time(entry.authoring.atUtcMs)}</span>
                <span className="mono an-note">{entry.authoring.toolName}</span>
              </div>
              {pathA.renderCard(entry.authoring)}
            </div>
          );
        }
        if (entry.kind === "recover" && entry.recover === "FAILED" && failure && !providerOwnsFailure(snapshot?.axes.provider, failure.payload) /* S8-A-F1: the provider card draws it */) {
          return (
            <div key="recover" className="an-msg" data-recover="failed">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip red">{failureLabel(failure.payload.code)}</span>
              </div>
              <div className="txt">{failure.payload.message_safe}</div>
              <span className="mono an-note">what ran · the analyses and reads already persisted · what did not · the model turn · nothing rerun</span>
              {/* S12-P22B (F39): the same Retry as 01 and 05; the card had the reason only. */}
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
        if (entry.kind === "recover" && entry.recover === "STOPPED" && projection.lastCancelled) {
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

      {pathA.trailingCard && !(projection.authoringCards ?? []).some((item) => item.card.kind === "PROPOSAL" && item.card.proposal_id === snapshot?.axes.proposal?.proposal_id) ? (
        <div className="an-msg" data-entry="proposal">
          {pathA.trailingCard}
        </div>
      ) : null}
      {own.map((analysis) => (
        <div key={analysis.analysis_id} className="an-msg" data-entry="analysis">
          <div className="who">
            <span>you</span>
            <span>{time(analysis.created_at_utc_ms)}</span>
            <span className="mono an-note">{analysis.origin === "APPROVAL" ? "approved analysis" : "Analyze this"}</span>
          </div>
          <AnalysisCard analysisId={analysis.analysis_id} context={cardContext} receiptReadAt={null} />
        </div>
      ))}

      {listQuery.error && !analysisOff ? (
        <div style={{ padding: "8px 12px" }}>
          <StateNotice title="Analyses" state={aiNativeRefusalState(toAiNativeRefusal(listQuery.error))} />
        </div>
      ) : null}
      {formOpen ? (
        <AnalyzeThis
          binding={binding}
          range={pinnedRange}
          sessionId={sessionId}
          draft={conversation.draft}
          onCreated={(analysis) => {
            client.setQueryData(aiNativeKeys.analysis(actor, workspaceKey, analysis.analysis_id), asPolled(analysis));
            setFormOpen(false);
            void refetchList();
          }}
          onClose={() => setFormOpen(false)}
        />
      ) : null}
      {actionNote ? (
        <div className="mono an-reason" role="alert" data-action-note>
          {actionNote}
        </div>
      ) : null}
      {conversation.actionRefusal ? (
        <div className="an-banner" role="alert">
          <span className="an-chip red">{conversation.actionRefusal.state}</span>
          <span>{conversation.actionRefusal.message}</span>
        </div>
      ) : null}
      <div className="an-line" data-next-line>
        {pathA.nextRefine && "state" in pathA.nextRefine && sessionId ? (
          /* S12-P4A: the link opens through navigation.resolve (allowlisted href for the reader; the click carries the head revision as state). */
          <a
            href={resolveNavigationTarget("ai_native_refine", sessionId) ?? undefined}
            title={`opens 03 Refine on ${pathA.nextRefine.state.source_ref.revision_id} · ${pathA.nextRefine.state.source_ref.digest}`}
            data-next-refine
            onClick={(event) => {
              event.preventDefault();
              const nextState = pathA.nextRefine && "state" in pathA.nextRefine ? pathA.nextRefine.state : undefined;
              void go("ai_native_refine", sessionId, { state: nextState }).then((outcome) => {
                if (outcome.kind === "refused") setActionNote(`03 Refine · not opened · ${outcome.reason}`);
              });
            }}
          >
            {nextLine}
          </a>
        ) : (
          <>
            {nextLine}
            {pathA.nextRefine && "reason" in pathA.nextRefine ? (
              <span className="mono an-reason" data-next-reason>
                {" · "}
                {pathA.nextRefine.reason}
              </span>
            ) : null}
          </>
        )}
      </div>
    </>
  );

  /* -------------------------------------------------------------- activity */
  const selectedTask = snapshot?.selected.task_id ?? null;
  const controlAffordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", selectedTask) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;
  // S12-P4A (QF-SH-09): Branch opens 06 Next on this session through navigation.resolve (branches.create runs there).
  const branchGate = navigationState(snapshot?.available_actions, "ai_native_next");
  const branchState: ActionState =
    sessionId === null ? blocked(BRANCH_NO_SESSION, "PRECONDITION") : branchGate.enabled ? { enabled: true, reason: null, detail: null } : blocked(branchGate.reason ?? "not offered", reasonKindOf(branchGate.reasonCode));
  const controls: RowControl[] = [
    {
      name: "Stop agent",
      label: "Stop agent",
      state: actionState(controlAffordance, sessionId === null ? NO_SESSION : "agent idle", null, { absentKind: "PRECONDITION" }),
      variant: "quiet",
      actionId: "tasks.control",
      does: "stops the next model / tool turn · never cancels a QuantBT run",
      onClick: () => void conversation.control("STOP"),
    },
    ...taskControls.rows, // S12-P4B (QF-SH-06…08): Pause / Steer / Resume through tasks.control
    {
      name: "Branch",
      label: "Branch",
      state: branchState,
      variant: "quiet",
      actionId: "navigation.resolve",
      does: BRANCH_OPENS,
      onClick: () => void openOn("ai_native_next", "Branch"),
    },
  ];
  const activityPanel = (
    <div className="an-activity">
      <div className="an-controls">
        <ActionRow className="row" label="Agent controls" trail={controls} reasonClassName="an-controls-reason" />
        {taskControls.steerForm /* S12-P4B (QF-SH-07) */}
        {conversation.controlNote ? (
          <span className="mono an-note" role="status">
            {conversation.controlNote}
          </span>
        ) : null}
        <span className="mono an-note" style={{ fontStyle: "italic" }}>
          cancel run · NOT_AVAILABLE · Run Progress only
        </span>
        <button type="button" className="an-btn quiet mono" style={{ alignSelf: "flex-start" }} title="receipts and audit · what was called, approved and persisted" onClick={() => setDetailsOpen(true)}>
          Receipts ›
        </button>
      </div>
      {conversation.activityState.state !== "available" && conversation.activityState.state !== "empty" ? <StateNotice title="Activity" state={conversation.activityState} /> : null}
      <div data-activity-list>{/* S4-A1 F-06 (DX-136): one live region per screen; the Activity list is not live. */}
        {activityRows.map((row, index) => (
          <div key={`${row.type}-${row.sequence}-${index}`} className="an-activity-row" data-activity-row={row.type}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="mono an-note">{time(row.atUtcMs) ?? `seq ${row.sequence}`}</span>
              <span className={`an-chip ${row.tone}`} title={row.title}>
                {row.label}
              </span>
            </div>
            <span className="mono" style={{ fontSize: 10.5 }} title={row.title}>
              {row.detail}
            </span>
          </div>
        ))}
        {activityRows.length === 0 ? (
          <div className="an-activity-row">
            <span className="an-chip gold">waiting for input</span>
            <span className="mono" style={{ fontSize: 10.5 }}>
              {binding ? `data binding · ${binding.symbol} ${binding.timeframe} · ${fixture ? "fixture bars" : bindingSourceText(binding)} · source UNBOUND` : "nothing asked yet · source UNBOUND"}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );

  /* --------------------------------------------------------------- context */
  const compute = computeText(snapshot?.axes.compute);
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      {pathA.draft && pathA.view.headId ? (
        <Kv k="source" v={`${pathA.view.headId} · ${pathA.draft.head.source_digest.slice(0, 15)}…${pathA.view.restoredFrom ? ` · restore of ${pathA.view.restoredFrom}` : ""}`} title={`${pathA.draft.draft_id} · workspace draft · ${pathA.draft.head.source_digest}`} width={64} />
      ) : (
        <Kv k="source" v={sourcePinned ?? "UNBOUND"} absent={sourcePinned === null} title={sourcePinned ? "pinned by you · not required for an E1 analysis" : "no source pinned · an E1 analysis needs data only"} width={64} />
      )}
      <Kv k="inputs" v="NOT_APPLICABLE · no source" absent width={64} />
      <Kv
        k="data"
        v={binding ? `${bindingSourceText(binding)} · ${binding.symbol} ${binding.timeframe} · ${rangeText(binding.range)}` : "UNBOUND · no market context"}
        absent={binding === null}
        title={binding ? `binding ${binding.binding_ref} · snapshot ${binding.snapshot.ref}` : undefined}
        width={64}
      />
      <Kv k="range" v={pinnedRange ? rangeText(pinnedRange) : "no selection"} absent={pinnedRange === null} title="the asked range · a UI_SELECTION pin of the session context" width={64} />
      <Kv k="level" v={LEVEL_E1} title="compute ladder · same level as the card" width={64} />
      <Kv k="compute" v={compute.text} absent={compute.absent} title="compute budget · the snapshot's compute axis" width={64} />
      {snapshot && sessionId ? (
        <ModelUsage actor={actor} workspaceKey={workspaceKey} sessionId={sessionId} summary={snapshot.usage_summary} revision={snapshot.snapshot_revision} />
      ) : (
        <Kv k="model" v={usageLine(null).value} absent width={64} />
      )}
      <ProviderContext width={64} /* S8-A1 */ />
      <Kv
        k="exposure"
        v={exposures ? `${exposureSummary(exposures.items, exposures.complete)} · per evaluation unit` : sessionId ? "not read yet" : "no session yet"}
        absent={exposures === null || exposures.items.length === 0}
        title="exposure ledger · what this branch has read"
        width={64}
      />
      <Kv k="run" v="UNBOUND" absent title="nothing selected · no run bound" width={64} />
      <button type="button" className="an-btn quiet mono" style={{ marginTop: 8 }} title="binding details · hashes, cutoff, snapshot, receipts, tools called" onClick={() => setDetailsOpen(true)}>
        Details ›
      </button>
    </div>
  );

  /* -------------------------------------------------------------- composer */
  const chips: ComposerChip[] = [
    { label: "@chart", title: () => chartChipTitle(binding), on: () => binding !== null },
    { label: "@source", title: () => (sourcePinned ? `@source → ${sourcePinned}` : "@source · UNBOUND · no source pinned"), on: () => sourcePinned !== null },
    { label: "@indicator", title: () => "@indicator · UNBOUND · no source, no helpers", on: () => false },
    { label: "@selected-range", title: () => rangeChipTitle(pinnedRange, pinnedRange && page ? barsInRange(page.bars, pinnedRange).length : null, binding), on: () => pinnedRange !== null },
    { label: "@run", title: () => "@run · UNBOUND · nothing selected", on: () => false },
    { label: "@window", title: () => "@window · UNBOUND · no run selected · no windows", on: () => false },
  ];
  // S11-F2 (A 3.4): the server's `analysis.find_counterexamples` row names the analysis and its reason; without the row, the S3 list rule.
  const counterAffordance = findAffordance(snapshot?.available_actions ?? [], "analysis.find_counterexamples");
  const counterTarget =
    (counterAffordance?.enabled ? sorted.find((analysis) => analysis.analysis_id === counterAffordance.target_ref) : undefined) ??
    [...sorted].reverse().find((analysis) => predicateOf(analysis.spec) !== null && TERMINAL.has(analysis.status)) ??
    null;
  const counterReason = analysisOff
    ? ANALYSIS_OFF_REASON
    : counterAffordance !== null && !counterAffordance.enabled
      ? reasonText(counterAffordance.reason_code)
      : counterTarget === null
        ? "no finished episode analysis yet"
        : null;
  // end S11-F2
  const actionRow = (label: string, does: string, reason: string | null, onClick?: () => void, kind: DisabledKind = "PRECONDITION", detail: string | null = null) =>
    reason ? (
      <AbsentAction kind={kind} key={label} label={label} reason={reason} does={`${reason} · ${does}`} variant="quiet" detail={detail} />
    ) : (
      <button key={label} type="button" className="an-btn quiet" title={does} onClick={onClick}>
        {label}
      </button>
    );
  /* S12-P4A (QF-02-30): a routed row's gate — no session first, then the server's disabled row for the action, then the 02 precondition. */
  const pinsNow = snapshot?.context.pinned_refs ?? [];
  const runPinned = pinsNow.some((ref) => ref.ref_kind === "RUN");
  const rowGate = (actionId: Parameters<typeof findAffordance>[1], precondition: string | null): RowGate | null => {
    if (sessionId === null) return { reason: NO_SESSION, kind: "PRECONDITION" };
    const row = snapshot ? findAffordance(snapshot.available_actions, actionId) : null;
    if (row !== null && !row.enabled) return { reason: reasonText(row.reason_code), kind: reasonKindOf(row.reason_code), detail: row.reason_detail ?? null };
    return precondition === null ? null : { reason: precondition, kind: "PRECONDITION" };
  };
  const registeredAlphaId = registeredDraft?.alpha_id || registrationAlphaQuery.data?.body.alpha_id || null;
  const verifyBinding = registeredDraft && registeredAlphaId && registeredDraft.registration.alpha_version_id ? { alpha_id: registeredAlphaId, alpha_version_id: registeredDraft.registration.alpha_version_id } : null;
  const newRunGate = navigationState(snapshot?.available_actions, "new_run");
  const verifyGate: RowGate | null =
    registeredDraft === null
      ? { reason: WRITE_PRECONDITIONS.verify, kind: "SOURCE_INVALID" }
      : verifyBinding === null
        ? { reason: registrationOfAlpha !== null && registrationAlphaQuery.isPending ? WRITE_PRECONDITIONS.verifyReading : WRITE_PRECONDITIONS.verifyNoAlpha, kind: "SOURCE_INVALID" }
        : newRunGate.enabled
          ? null
          : { reason: newRunGate.reason ?? "not offered", kind: reasonKindOf(newRunGate.reasonCode), detail: newRunGate.detail };
  const routeRow = (label: string, does: string, gate: RowGate | null, onClick: () => void) =>
    actionRow(label, does, gate?.reason ?? null, onClick, gate?.kind ?? "PRECONDITION", gate?.detail ?? null);
  const openOn = async (target: "ai_native_read" | "ai_native_next" | "ai_native_verify", label: string) => {
    if (sessionId === null) return;
    setActionNote(null);
    const outcome = await go(target, sessionId);
    if (outcome.kind === "refused") setActionNote(`${label} · not opened · ${outcome.reason}`);
  };
  const sendToVerification = async () => {
    if (verifyBinding === null) return;
    setActionNote(null);
    const outcome = await go("new_run", null, { binding: verifyBinding });
    if (outcome.kind === "refused") setActionNote(`Send to full verification · not opened · ${outcome.reason}`);
  };
  const actions = (
    <>
      {actionRow("Test this claim", ACTION_TITLES.test, latest === null ? "no analysis yet · nothing to test" : sessionId === null ? NO_SESSION : sendWait, () => {
        if (latest) void testClaim(latest);
      })}
      {actionRow("Analyze this", ACTION_TITLES.analyze, analyzeReason, () => setFormOpen(true))}
      {actionRow("Quick QuantBT probe", ACTION_TITLES.probe, probeReason, () => void quickProbe(), undefined, probeRegistration !== null && sessionId !== null && probeAffordance !== null && !probeAffordance.enabled ? probeAffordance.reason_detail ?? null : null) /* S5-A1 */}
      {actionRow("Find counterexamples", ACTION_TITLES.counter, counterReason /* S11-F2 */, () => {
        if (counterTarget && sessionId) {
          setActionNote(null);
          startCounterexamples(counterTarget, sessionId)
            .then(() => void refetchList())
            .catch((error: unknown) => {
              const refusal = toAiNativeRefusal(error);
              const details = analysisDetails(error);
              setActionNote(`Find counterexamples · not done · ${refusal.message}${details?.interaction_id ? ` · approval ${details.interaction_id}` : ""}`);
            });
        }
      }, undefined, !analysisOff && counterAffordance !== null && !counterAffordance.enabled ? counterAffordance.reason_detail ?? null : null)}
      {/* S12-P4A (QF-02-30): each row runs where it works, through navigation.resolve, carrying the session (and the registered version for New Run); a row the server publishes as disabled says the server's reason. */}
      {routeRow("Compare with baseline", `${WRITE_OPENS.compare} · ${ACTION_TITLES.compare}`, rowGate("experiments.prepare", runPinned ? null : WRITE_PRECONDITIONS.compare), () => void openOn("ai_native_read", "Compare with baseline"))}
      {routeRow("Keep this, try another direction", `${WRITE_OPENS.keep} · ${ACTION_TITLES.keep}`, rowGate("drafts.create", pathA.draft !== null || sourcePinned !== null ? null : WRITE_PRECONDITIONS.keep), () => void openOn("ai_native_next", "Keep this, try another direction"))}
      {routeRow("Run this batch", `${WRITE_OPENS.batch} · ${ACTION_TITLES.batch}`, rowGate("experiments.dispatch_remaining", snapshot?.axes.plan ? null : WRITE_PRECONDITIONS.batch), () => void openOn("ai_native_verify", "Run this batch"))}
      {routeRow("Send to full verification", `${WRITE_OPENS.verify} · ${ACTION_TITLES.verify}`, verifyGate, () => void sendToVerification())}
      {actionRow("Save lesson", ACTION_TITLES.lesson, alphaId === null ? LESSON_NO_ALPHA : latest === null ? "no analysis yet · nothing to cite" : null, () => setLessonFor(latest?.analysis_id ?? null))}
    </>
  );

  return (
    <AiNativeShell
      screenTitle={pinnedRange ? SCREEN_TITLE_RANGE : SCREEN_TITLE}
      screenId="02 Write Indicator"
      currentStep="02"
      activity={activity}
      selectedWork={
        pathA.view.headId
          ? `selected · ${pathA.view.headId}${snapshot?.axes.proposal ? ` · ${snapshot.axes.proposal.proposal_id}` : ""}${pinnedRange ? ` · ${rangeShort(pinnedRange)}` : ""} · workspace draft`
          : `selected · ${latest?.analysis_id ?? binding?.binding_ref ?? "nothing"}${pinnedRange ? ` · ${rangeShort(pinnedRange)}` : ""} · analysis only`
      }
      identityHead={pathA.identity?.head ?? "source UNBOUND"}
      identityRest={pathA.identity?.rest ?? identityText(binding)}
      headerCta={headerCta}
      routeChip={
        <ResolveLink target="ai_native_capability" targetRef={null} className="an-chip grey" style={{ flex: "none" }} title="capability view: AI Native 00 Loop Map">
          route · capability on the Loop Map
        </ResolveLink>
      }
      layers={layers}
      tools={tools}
      inspector={inspector}
      toolbar={toolbar}
      centre={centre}
      dockStatus={pathA.view.dockStatus}
      dockTabs={DOCK_TABS}
      initialDockTab="source"
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={<Composer controlAffordance={controlAffordance} chips={chips} placeholder="Ask about the chart, or describe a change to the draft…" actions={actions} />}
      footerLeft={
        fixture && binding
          ? `${FIXTURE_BADGE} · ${binding.snapshot.ref}`
          : snapshot
            ? `snapshot ${snapshot.snapshot_revision} · cursor ${snapshot.event_cursor} · as_of ${iso(snapshot.observed_at_utc_ms)}`
            : "no session yet · source UNBOUND · nothing is created until you send"
      }
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      announce={setLiveText} /* S8-A-F1 */
      overlay={
        <>
          <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region>
            {liveText}
          </div>
          {detailsOpen ? (
          <Drawer label="Details" title={`Details · source UNBOUND · ${binding ? `${binding.symbol} ${binding.timeframe}` : "data UNBOUND"}`} onClose={() => setDetailsOpen(false)}>
            <DetailsBody
              binding={binding}
              alphaId={alphaId}
              analyses={sorted}
              activity={projection.activity}
              interactions={projection.interactionOrder.map((id) => projection.interactions[id]).filter((item) => item !== undefined)}
              exposureLine={exposures ? exposureSummary(exposures.items, exposures.complete) : null}
              onOpen={(id) => {
                setDetailsOpen(false);
                setFocusId(id);
                setCodeFor(id);
                update({ focusChat: true, agentTab: "conversation" });
              }}
            />
          </Drawer>
          ) : null}
        </>
      }
    />
  );
}

/** The pinned source ref, verbatim (ALPHA_VERSION, DRAFT or ALPHA), or null. */
function sourceRefOf(pins: readonly ContextRef[]): string | null {
  for (const kind of ["ALPHA_VERSION", "DRAFT", "ALPHA"] as const) {
    const ref = pins.find((pin) => pin.ref_kind === kind);
    if (ref) return ref.ref;
  }
  return null;
}

/** `Analyze this` (spec 02 §5, `analysis.execute` = `POST analyses`): a declared analysis on the pinned binding and range. */
function AnalyzeThis({
  binding,
  range,
  sessionId,
  draft,
  onCreated,
  onClose,
}: {
  binding: AiNativeMarketBinding | null;
  range: AiNativeUtcRange | null;
  sessionId: string | null;
  draft: string;
  onCreated: (analysis: AiNativeAnalysis) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<AnalyzeForm>({ ...EMPTY_FORM, question: draft.trim() });
  const [blocked, setBlocked] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ refusal: AiNativeRefusal; details: string | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(newClientKey);
  /* S12-P30B (QF-BE-12): the reader's saved budget pre-fills once; an asked range wins over max bars. */
  const budget = useAnalysisBudget(useCallback(() => setIdempotencyKey(newClientKey()), []));
  const scansWhole = scansWholeBinding(binding, range);
  const chosen = budget.choice(scansWhole);
  const maxBars = chosen.kind === "ok" ? chosen.budget.max_bars ?? null : null;
  const set = <K extends keyof AnalyzeForm>(key: K, value: AnalyzeForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setIdempotencyKey(newClientKey());
  };
  const predicateKind = form.kind === "EPISODES" || form.kind === "EVENT_STUDY";
  /* PV7 F-04: opened from Actions, focus lands on the form's first field. */
  const formRef = useRef<HTMLFormElement | null>(null);
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
  }, []);

  const submit = async () => {
    setRefusal(null);
    if (sessionId === null) {
      setBlocked(NO_SESSION);
      return;
    }
    if (chosen.kind === "blocked") {
      setBlocked(chosen.reason);
      return;
    }
    const built = buildSpec(form, binding, range, chosen.budget);
    if (built.kind === "blocked") {
      setBlocked(built.reason);
      return;
    }
    setBlocked(null);
    setPending(true);
    try {
      onCreated(await analysisApi.create({ session_id: sessionId, spec: built.spec, idempotency_key: idempotencyKey }));
    } catch (error) {
      const details = analysisDetails(error);
      const parts = [
        details?.queue_position !== undefined ? `queue position ${details.queue_position}` : null,
        details?.retry_after_ms !== undefined ? `retry after ${details.retry_after_ms} ms` : null,
        details?.interaction_id ? `approval ${details.interaction_id}` : null,
      ].filter(Boolean);
      setRefusal({ refusal: toAiNativeRefusal(error), details: parts.length > 0 ? parts.join(" · ") : null });
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      ref={formRef}
      className="an-acard an-analyze"
      aria-label="Analyze this"
      data-analyze-form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="ah">
        <span className="an-chip teal">Analyze this</span>
        <span className="t">bounded scratchpad analysis · artifact + receipt</span>
        <button type="button" className="an-btn quiet" aria-label="Close Analyze this" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ab">
        <label className="an-lesson-field">
          <span className="an-lbl">question</span>
          <textarea rows={2} value={form.question} onChange={(event) => set("question", event.target.value)} />
        </label>
        <div className="an-analyze-grid">
          <label className="an-lesson-field">
            <span className="an-lbl">kind</span>
            <select className="mono" value={form.kind} onChange={(event) => set("kind", event.target.value as AnalyzeForm["kind"])}>
              {KIND_OPTIONS.map((kind) => (
                <option key={kind} value={kind}>
                  {kind}
                </option>
              ))}
            </select>
          </label>
          {form.kind !== "FORMULA" ? (
            <label className="an-lesson-field">
              <span className="an-lbl">feature</span>
              <select className="mono" value={form.feature} onChange={(event) => set("feature", event.target.value as AnalyzeForm["feature"])}>
                {FEATURE_OPTIONS.map((feature) => (
                  <option key={feature} value={feature}>
                    {feature}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {predicateKind ? (
            <>
              <label className="an-lesson-field">
                <span className="an-lbl">op</span>
                <select className="mono" value={form.op} onChange={(event) => set("op", event.target.value as AnalyzeForm["op"])}>
                  {OP_OPTIONS.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
              </label>
              <label className="an-lesson-field">
                <span className="an-lbl">threshold</span>
                <input className="mono" value={form.value} onChange={(event) => set("value", event.target.value)} />
              </label>
            </>
          ) : null}
          {form.kind !== "FORMULA" ? (
            <label className="an-lesson-field">
              <span className="an-lbl">window</span>
              <input className="mono" value={form.window} placeholder="optional" onChange={(event) => set("window", event.target.value)} />
            </label>
          ) : null}
          {predicateKind ? (
            <label className="an-lesson-field">
              <span className="an-lbl">horizon bars</span>
              <input className="mono" value={form.horizon} placeholder={form.kind === "EVENT_STUDY" ? "required" : "optional"} onChange={(event) => set("horizon", event.target.value)} />
            </label>
          ) : null}
          {form.kind === "EVENT_STUDY" ? (
            <label className="an-lesson-field">
              <span className="an-lbl">pre bars</span>
              <input className="mono" value={form.preBars} onChange={(event) => set("preBars", event.target.value)} />
            </label>
          ) : null}
          {form.kind === "FORMULA" ? (
            <>
              <label className="an-lesson-field">
                <span className="an-lbl">formula</span>
                <input className="mono" value={form.expression} placeholder={formulaHelp(binding).placeholder /* S12-P7 (DX-335) */} onChange={(event) => set("expression", event.target.value)} />
              </label>
              <label className="an-lesson-field">
                <span className="an-lbl">output name</span>
                <input className="mono" value={form.outputName} onChange={(event) => set("outputName", event.target.value)} />
              </label>
            </>
          ) : null}
        </div>
        {form.kind === "FORMULA" ? (
          /* S12-P7 (DX-335, walk-through #3): the names this formula may use — the declared inputs and the contract's function list. */
          <div className="mono an-note" data-formula-help>
            <div>{formulaHelp(binding).inputs}</div>
            <div>{formulaHelp(binding).functions}</div>
          </div>
        ) : null}
        <label className="an-check">
          <input type="checkbox" checked={form.labels} onChange={(event) => set("labels", event.target.checked)} />
          <span className="mono">read forward labels · a wish the server narrows for causal tasks and past the cutoff</span>
        </label>
        <span className="mono an-note">
          scope · {binding ? `${binding.binding_ref} · ${range ? `${rangeText(range)} asked` : `${rangeText(binding.range)} ${maxBars !== null ? `at most ${maxBars} bars from the start` : "whole binding"}`} · snapshot ${binding.snapshot.ref}` : "no market context · formula inputs only"} · budget {analysisBudgetWord(chosen.kind === "ok" ? chosen.budget : {})}
        </span>
        <AnalysisBudgetRow budget={budget} scansWhole={scansWhole} />
        {blocked ? (
          <div className="an-reason mono" role="alert" data-analyze-blocked>
            {blocked}
          </div>
        ) : null}
        {refusal ? (
          <div className="an-reason mono" role="alert" data-analyze-refusal={refusal.refusal.code ?? ""}>
            not queued · {refusal.refusal.message}
            {refusal.details ? ` · ${refusal.details}` : ""}
          </div>
        ) : null}
      </div>
      <div className="af">
        <button type="submit" className="an-btn primary" disabled={pending} aria-busy={pending || undefined} title={ACTION_TITLES.analyze}>
          Analyze this
        </button>
        <span className="mono an-note">runs inside the session allowance · beyond it an approval card asks first</span>
      </div>
    </form>
  );
}

function DetailsBody({
  binding,
  alphaId,
  analyses,
  activity,
  interactions,
  exposureLine,
  onOpen,
}: {
  binding: AiNativeMarketBinding | null;
  alphaId: string | null;
  analyses: readonly AiNativeAnalysis[];
  activity: readonly ActivityRow[];
  interactions: readonly { interaction_id: string; kind: string; status: string; title: string }[];
  exposureLine: string | null;
  onOpen: (analysisId: string) => void;
}): ReactNode {
  const tools = activity.filter((row) => row.type.startsWith("tool.call."));
  const turns = activity.filter((row) => row.type.startsWith("turn."));
  const approvals = interactions.filter((item) => item.kind === "approval");
  const latestCutoff = analyses.find((analysis) => analysis.spec.cutoff_utc_ms !== null) ?? null;
  return (
    <>
      <DrawerSection title="binding">
        <Kv
          k="alpha"
          v={alphaId ? `${alphaId} · not required` : "UNBOUND"}
          absent={alphaId === null}
          title={alphaId ? "pinned by you · not required for an E1 analysis" : "no source pinned · an E1 analysis needs data only"}
          width={112}
        />
        <Kv
          k="data"
          v={binding ? `${bindingSourceText(binding)} · ${binding.symbol} ${binding.timeframe} · ${rangeText(binding.range)}` : "UNBOUND · no market context"}
          absent={binding === null}
          title={binding ? `binding ${binding.binding_ref} · ${binding.source_kind}` : undefined}
          width={112}
        />
        <Kv k="snapshot" v={binding ? `${binding.snapshot.ref}${binding.snapshot.digest ? ` · ${binding.snapshot.digest}` : ""}` : "NOT_RESOLVED"} absent={binding === null} width={112} />
        <Kv
          k="cutoff"
          v={binding?.cutoff_utc_ms != null ? utcText(binding.cutoff_utc_ms) : latestCutoff?.spec.cutoff_utc_ms != null ? `${utcText(latestCutoff.spec.cutoff_utc_ms)} · ${latestCutoff.analysis_id}` : "NOT_RESOLVED"}
          absent={binding?.cutoff_utc_ms == null && latestCutoff === null}
          title="information cutoff of the binding or of the newest analysis that names one"
          width={112}
        />
        <Kv k="clock" v={binding ? `${binding.clock} · bar open time · no offset applied` : "UTC"} title="timestamps never shifted for display" width={112} />
        <Kv k="resolver" v={binding ? binding.resolver.operation_ids.join(" · ") : "not resolved"} absent={binding === null} width={112} />
        <Kv
          k="availability"
          v={binding ? `${binding.availability.state} · ${binding.availability.gaps.length} gaps${binding.availability.gaps_known ? "" : " · gaps not known"}${binding.availability.reason_code ? ` · ${binding.availability.reason_code}` : ""}` : "not resolved"}
          absent={binding === null}
          width={112}
        />
        <Kv k="engine" v={analyses[0] ? `${analyses[0].code.image} · scratchpad` : "no analysis yet"} absent={analyses.length === 0} title="analysis image · scratchpad runtime · not the QuantBT engine" width={112} />
        <Kv k="exposure" v={exposureLine ?? "exposure ledger not read"} absent={exposureLine === null} width={112} />
      </DrawerSection>
      <DrawerSection title="receipts">
        {analyses.length === 0 ? <span className="mono an-absent">no analysis in this session yet</span> : null}
        {analyses.map((analysis) => {
          const persisted = analysis.artifacts.length > 0;
          const timedOut = analysis.status === "TIMED_OUT" && !persisted;
          return (
            <div key={analysis.analysis_id} className="an-kv" data-drawer-analysis={analysis.analysis_id}>
              <span className="k" style={{ width: 112 }}>
                {timedOut ? "timed out" : "analysis"}
              </span>
              <span className={`v ${timedOut ? "absent" : ""}`.trim()} title={`Analysis artifact · ${analysis.status} · scratchpad lane · never an evidence lane`}>
                {analysis.analysis_id} · scratchpad lane · {analysis.status}
                {timedOut ? " · NOT_PERSISTED" : ""}
              </span>
              <button
                type="button"
                className="an-btn quiet mono an-drawer-link"
                disabled={timedOut}
                title={timedOut ? "not persisted · timed out" : "opens the analysis receipt read-only · scratchpad lane · never an evidence lane"}
                onClick={() => onOpen(analysis.analysis_id)}
              >
                open ›
              </button>
            </div>
          );
        })}
      </DrawerSection>
      <DrawerSection title="audit">
        {tools.length === 0 ? <Kv k="tools called" v="no tool called in this session" absent width={112} /> : tools.map((row, index) => <Kv key={`t-${row.sequence}`} k={index === 0 ? "tools called" : ""} v={`${row.sequence} · ${row.detail}`} title={row.title} width={112} />)}
        {approvals.length === 0 ? (
          <Kv k="approvals" v="none · analysis within quota" absent title="E1 analysis runs inside the scratchpad quota · no approval needed" width={112} />
        ) : (
          approvals.map((item, index) => <Kv key={item.interaction_id} k={index === 0 ? "approvals" : ""} v={`${item.interaction_id} · ${item.status} · ${item.title}`} width={112} />)
        )}
        {analyses.length === 0 ? (
          <Kv k="transitions" v="no analysis transition yet" absent width={112} />
        ) : (
          analyses.flatMap((analysis) =>
            analysis.attempts.map((attempt) => (
              <Kv
                key={attempt.attempt_id}
                k="transitions"
                v={`${analysis.analysis_id} · attempt ${attempt.ordinal} · ${attempt.transitions.map((transition) => `${transition.status}${transition.reason_code ? ` ${transition.reason_code}` : ""}`).join(" → ")}`}
                title={attempt.stderr_tail ?? "no stderr published"}
                width={112}
              />
            )),
          )
        )}
        {analyses.flatMap((analysis) =>
          analysis.attempts.map((attempt) => (
            <div key={`limits-${attempt.attempt_id}`} className="an-kv" data-drawer-limits={attempt.attempt_id}>
              <span className="k" style={{ width: 112 }}>
                limits
              </span>
              <span className="v">
                <EnforcementList attempt={attempt} label={`${analysis.analysis_id} · attempt ${attempt.ordinal} · ${attempt.runner}`} />
              </span>
            </div>
          )),
        )}
        <Kv k="model turns" v={turns.length > 0 ? `${turns.length} turns` : "no model turn in this session"} absent={turns.length === 0} width={112} />
      </DrawerSection>
    </>
  );
}
