/**
 * AI Native Loop — 05 Read results (spec `docs/screens/05_read_results.md`;
 * hi-fi `AI Native 05 Read Results.dc.html`, layout and copy only).
 *
 * The same workspace shell as 01, focused on reading: the dock opens on
 * `QuantBT Results` (run line, `Evidence lane` select, window chip, the C06
 * cells), the conversation carries the evidence readout of the selected run
 * and lane, the alpha's research memory (observations, assessments, decision
 * proposals from `GET profiles/{alpha_id}`) and the chat with its receipt and
 * evidence cards in sequence order; Context lists the exposure ledger of the
 * session (`GET sessions/{id}/exposures`); `Details ›` / `Receipts ›` open
 * one drawer with the binding, every receipt and every exposure row.
 *
 * F-01: the metric cells' authority is the reader's own Research read of the
 * pinned run (spec 05 §6) — the Evidence Hub for the historical lane, the
 * current-source evidence for the retained lane, the admitted requested spec
 * for the window (`state/useRunEvidence.ts`). Receipts still set readiness;
 * that read may upgrade it, never downgrade it.
 *
 * Product states, not fixture views (DX-84): evidence `UNBOUND` (cold entry,
 * no run), `NOT_READ`, `PENDING` (`PENDING_RUN_EVIDENCE`), `AVAILABLE` /
 * `PARTIAL` (C06 cells), `UNAVAILABLE_IN_LANE` (409 with `lane_state`, the
 * QuantBT layer hidden), review from the snapshot axis and the provider
 * failure the snapshot names. Every state is read from the session's own
 * facts at one snapshot revision; nothing is inferred, rounded or defaulted.
 *
 * Actions (spec 05 §5): `Open in Evidence Hub` (header and card, one handler,
 * same refs), `Open replay` / toolbar `Replay`, the lane switch and `Read
 * historical lane` (`context.update`), `Save lesson` (`POST observations`,
 * DX-83: a value without a receipt is blocked inline and never sent), and the
 * composer. `Retry review` and `experiments.prepare` are not in this wave
 * (DX-86): drawn disabled with their reason.
 *
 * S7-A2 (ANX-07, flags `FEATURE_AI_NATIVE_READOUT` / `_REVIEWS`): while the
 * snapshot carries the S7 rows, the readout card is the server's readout of
 * the selected scope (`GET sessions/{sid}/readout`: question, scope, ran /
 * reused / skipped, sourced values with their check, pair, diagnosis, keep,
 * limits, rivals, next, assessment, exposure per evaluation unit, review),
 * every row a value or a typed absence; `Request review` / `Retry review`
 * (`reviews.request`, one POST per click, zero QuantBT runs) and the attempt
 * polled with its ETag while GENERATING, stopping on READY / FAILED_PROVIDER /
 * STALE; `Save lesson` records an observation with a role, a decision
 * draft or (S12-P10, A2 §9.8) the person's assessment (`POST assessments`,
 * gated by `assessments.create`); the actor's records offer `Retract`; a decision card offers `Review
 * decision` (06 Next), never an accept; one always-mounted polite live region
 * says each receipt and each review move once. Flags off: the S2 screen.
 *
 * S12-P24: `Send to full verification` carries the alpha and version the Hub
 * publishes for the run this screen reads (QF-05-16); the readout card adds
 * params, modelled events, fold and sampling from the run's own reads
 * (QF-05-12); a finding opens the run it cites, Back marks it (QF-05-13).
 *
 * S12-P29 (F35): an open read holds the chart's place and says it is reading,
 * and until the snapshot answers nothing says UNBOUND or `no run selected`:
 * those are answers it has not given yet.
 *
 * What this screen never does: compute or show a metric the session does not
 * carry, read "the latest run", combine two lanes, accept a decision, rerun
 * anything, or build a route from a string it was sent.
 */

import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"; // S11-A1: useMemo
import { useLocation, useNavigate } from "react-router-dom";

import { iso } from "../../../research/utcMinute";
import { findAffordance } from "../api/actionDispatcher";
import { aiNativeApi, memoryApi, memoryDetails, newClientKey, NOT_MODIFIED, type Revalidated } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import { reuseCandidateNote, useReuseCandidates } from "../state/verifyReuseCandidates";
import type { EvidenceHub } from "../../../research/evidenceClient";
import type { AiNativeAlphaProfile, AiNativeExposure, AiNativeExposurePage, AiNativeProbeSpecInput, ContextRef, ReadLane } from "../api/types"; // S10-A1: AiNativeProbeSpecInput
import type { ActivityRow } from "../state/axes";
import { readResultsPath, type NewRunBinding, type VerifyEntryState } from "../routes"; // S12-P24: NewRunBinding
import type { NextEntryState } from "../routes"; // S7-A1
import { AiNativeShell, PanelReturn } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, blocked, type RowControl } from "../shell/ActionButton";
import { Drawer, DrawerSection } from "../shell/Drawer";
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
// S8-A1
import { ProviderContext, RecoverRetry } from "../shell/ProviderPanel"; // S9-F12: RecoverRetry
// end S8-A1
// S8-A-F1
import { providerOwnsFailure } from "../state/provider";
// end S8-A-F1
import { failureLabel, headerActivity, reasonText, reviewAxisText, usageLine } from "../state/axes"; // S10-A1: reviewAxisText (F13-03)
import { useConversation } from "../state/ConversationStore";
import { conversationEntries, stoppedByLine, type ConversationProjection, type ReceiptEntry } from "../state/conversation";
import {
  buildLesson,
  c06Text,
  currentLaneRead,
  dockStatusText,
  evidenceViewFor, // S11-A1 (C4 BR-34): the server's derived axis when it read this run and lane
  exposureSummary,
  exposureFactsText, // S10-A1
  hubLaneRead,
  LANE_WORD,
  LANES,
  laneContextPatch, // S11-A1 (C4 BR-34): `{ lane }` when the server names a selected lane
  LESSON_NO_ALPHA,
  LESSON_NO_RECEIPT,
  mergeReadiness,
  newRunBindingOf, // S12-P24 (QF-05-16)
  pinnedAlphaOf,
  presentCells,
  profileRefsOf,
  pinnedLane,
  readinessText,
  receiptLane,
  receiptsOf,
  resultRows,
  type EvidenceView,
  type ResultRow,
} from "../state/readResults";
import { useRunEvidence, type ReadSlot, type RunWindow /* S12-P7 (DX-335): was WalkForwardWindow */ } from "../state/useRunEvidence";
import { useSessionList, useWorkspace } from "../state/WorkspaceStore";
// S7-A2
import { experimentsApi } from "../api/experimentsClient";
import type {
  ActionAffordance,
  AiNativeAssessment, // S12-P10
  AiNativeAssessmentEvidenceStatus, // S12-P10
  AiNativeDecision,
  AiNativeDecisionKind,
  AiNativeObservation,
  AiNativeObservationRole,
  AiNativeReadout,
  AiNativeReviewAttempt,
  AiNativeReviewAttemptReceipt,
  AiNativeReviewState,
} from "../api/types";
import { isTransit, useIntentKeys } from "../state/drafts";
import { coreIdeaText, invariantTexts, useProfileWrites } from "../state/profileWrites"; // S10-A1
import { barsReadable, DATASET_ONLY_CHIP, pinnedMarketOf } from "../state/writeIndicator"; // S10-A1 (F5-23)
import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S10-A1 (F10-02)
import {
  AGENT_TEXT,
  PROSE_UNVERIFIED, // S7-A-F1 (a)
  budgetLine,
  buildDecision,
  DECISION_KINDS,
  evidenceReadLines,
  findingFacts,
  isTerminalReview,
  memoryFlags,
  NOT_A_VERDICT,
  prepareReasons,
  PROPOSED_CHIP,
  PROVIDER_UNAVAILABLE,
  readoutHead,
  readoutRows,
  RECORD_AS_DECISION,
  // S12-P10
  ASSESSMENT_NEEDS,
  ASSESSMENT_RULE,
  ASSESSMENT_STATUSES,
  buildAssessment,
  RECORD_AS_ASSESSMENT,
  // end S12-P10
  recoverText,
  RELOAD_RESTORED,
  REVIEW_CHIP,
  REVIEW_PENDING,
  REVIEW_REQUEST_TITLE,
  RETRY_REVIEW,
  reviewActionLabel,
  reviewMoveLine,
  reviewReceiptLine,
  reviewScopeOf,
  ROLE_WORD,
  ROLES,
  type ReadoutRow,
} from "../state/readout";
import { fullVerificationTitle, probeQuestion, runLabel, VERIFY_TIMING } from "../state/verify"; // S12-P24: fullVerificationTitle
import type { ProfileRecord, RecordActions } from "./ProfileRecords";
// end S7-A2
import { ChooseRunCard, pinnedRunOf, RUN_PIN_NO_SESSION, runOpenTarget, runPinPatch } from "./ChooseRunCard";
import { EvidenceCard, EvidenceSourceNotice, evidenceSourceLabel, timestampText } from "./EvidenceCard";
import { SessionInteractionCard } from "./InteractionCard";
import { ProfileRecords } from "./ProfileRecords";
// S11-A1 (sweep, F5-22): picker dialog, focus buttons, the 05 chart, Source / Plots from data
import { LibraryButton, OpenFocusButton } from "../shell/LibraryDialog";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import { applyPresentation, buildScene, withCursor } from "../chart/scene";
import type { ChartLegendAction, ChartPresentationPatch, ChartSelection } from "../chart/chartScene"; // S12-P4A (QF-05-21)
import { useBarsPage, useMarketBinding } from "../state/useAnalysis";
import { hubSourceRows, readPlotRows, SOURCE_TEXT_ABSENT, type SurfaceRow } from "../state/readSurfaces";
import { entryAlphaOf, NO_METRIC_LOCATOR, parseEvidenceRef, returnedRunOf } from "../state/returnContext"; // S12-P29 (R4); A3 §7.6: returnedRunOf; A3-G F48
import { FullVerificationLine } from "../shell/FullVerificationLine"; // A3 W2D
import { fullVerificationNote, useFullVerificationOffer, verificationTarget } from "../state/fullVerification"; // A3 §7.1 (DX-339); A3 W2D: verificationTarget
// end S11-A1
import { ReceiptCard } from "./ReceiptCard";
import { BRANCH_NO_SESSION, BRANCH_OPENS, Composer, Kv, LayerGroup, LayerRow, ModelUsage, RETRY_ABSENT, retryBlockedReason, ToolbarAbsent, TurnMessage, type ComposerChip } from "./StartResearch";
import { useTaskControls } from "./TaskControls"; // S12-P4B (QF-SH-06…08)
// S12-P4A
import { navigationState, useResolveNavigation, type NavigateOptions } from "../state/navigation";
import { reasonKindOf, type DisabledKind } from "../state/disabledReason";
import type { RunLibraryItem } from "../../../research/runLibraryClient";
// end S12-P4A
import { BaselineDrawer, baselineLine, COMPARE_BASELINE_DOES } from "./BaselineCompare"; // S11-F1
import type { AiNativeBaselineComparability } from "../api/types"; // S11-F1

/* ---------------------------------------------------------- spec 05 §8.4 */

export const CTA_LABEL = "Open in Evidence Hub";
export const EVIDENCE_PENDING_REASON = "evidence pending · lane not published";
export const NO_RUN_REASON = "UNBOUND · no run selected";
export const COMPARE_REASON = "one run bound · Compare needs two";
export const SAVE_LESSON_TITLE = "records the observation with its evidence ref · no judgement · POST /observations";
export const NEXT_LINE = "Next: open evidence → 06 Next";
export const CANCEL_RUN_NOTE = "cancel run · NOT_AVAILABLE · Run Progress only";
/** DX-86 (retired by S11-A1): kept exported for older imports; no 05 row shows it any more. */
export const NOT_IN_WAVE = "NOT_AVAILABLE_IN_WAVE";
/* S11-A1 (sweep): what the former wave rows do now. Analyze / counterexamples run on 02 Write (`analysis.execute`,
   `market.find_episodes` from a finished episode analysis); a new direction is a branch or a child draft on 06 Next. */
export const ANALYZE_ON_WRITE = "opens 02 Write on this session · analysis.execute runs there · no alpha needed";
export const COUNTER_ON_WRITE = "opens 02 Write on this session · market.find_episodes runs from a finished episode analysis there";
export const KEEP_ON_NEXT = "opens 06 Next on this session · branches.create from a settled turn or a child draft · nothing executed";
// S11-F1: the comparability read exists; with the readout not offered (the read rides it) the row says so.
export const COMPARE_BASELINE_REASON = "the readout is not offered in this session · the comparability read rides it";
/** S11-A1 (F5-21 / VD-F05-3, decided): toolbar `Replay` and card `Open replay` are one behaviour: `navigation.resolve` → `execute_replay` with the run the context pins; never Run Progress. */
export function replayTitle(runText: string): string {
  return `replay ${runText} · modelled events · navigation.resolve · execute_replay · the pinned run`;
}
/* S11-B5 (F5-27): `Retry review` (`reviews.request`, S7) and `experiments.prepare` (S5) are wired; with the readout flag off the
   server publishes no `reviews.request` row, so the reason is that fact, never a wave. */
export const RETRY_REVIEW_REASON = "NOT_ENABLED · reviews.request is not offered in this session (readout off) · nothing rerun";
export const PREPARE_REASON = "NOT_ENABLED · needs the readout in this session · runs go through 04 Verify";
export const VERIFY_PENDING_REASON = "evidence pending · the run has not published results";
const NO_EXPERIMENT = "no experiment on this branch yet";
/** S12-P4A: the history state 05 leaves on its own entry before opening a source context (Back marks the row). */
interface ReadFocusState {
  read_focus?: unknown;
}

/**
 * S12-P4A (QF-05-21, DX proposal): the dock toolbar on sealed evidence routes each control to the focus where it works, carrying the
 * session (its draft, market context and pins are the session's): Check → 03 Refine, Update chart / Review changes → 02 Write.
 * `Snapshot` was removed (no capture contract exists; product-only).
 */
/** S12-A3I (F63): `requires` is the session action the target performs for the tool (`OpenFocusButton`). */
export const DOCK_ROUTES: readonly { label: string; target: "ai_native_refine" | "ai_native_write"; does: string; requires: string }[] = [
  { label: "Check", target: "ai_native_refine", does: "opens 03 Refine on this session · authoring.validate runs there on the exact bytes · sealed evidence is not rechecked", requires: "authoring.validate" },
  { label: "Update chart", target: "ai_native_write", does: "opens 02 Write on this session · preview.request runs there · sealed evidence is not redrawn", requires: "preview.request" },
  { label: "Review changes", target: "ai_native_write", does: "opens 02 Write on this session · proposals are reviewed there · sealed evidence has no pending change", requires: "proposal.apply" },
];
/** S12-P4A (QF-05-05): `Open in Compare` picks a second run and opens Research Compare (pair mode) for the pinned alpha; never a number of its own. */
/* S12-P29 (F35) */
const SESSION_READING = "reading the session…";
const SESSION_NOT_READABLE = "session not readable";

export const COMPARE_PICK_DOES = "pick a second run · opens Research Compare in pair mode for the pinned alpha · navigation.resolve · nothing computed here";
export const COMPARE_NO_ALPHA = "no alpha pinned · Compare reads inside one alpha";
export const COMPARE_NO_RUN = "no run pinned · pin a run first";
/** S12-P4A (QF-05-20): cancel lives on Run Progress; 05 opens it for the pinned run. */
export const CANCEL_ON_PROGRESS = "opens Run Progress of the pinned run · cancel run lives there · nothing is cancelled from 05";
/** S12-P4A (QF-05-13): a result row opens its source context. */
/** S12-A3I (A3 §13.2): copies a metric's exact decimal string as the evidence read served it; says when the copy did not happen. */
function CopyExact({ label, exact }: { label: string; exact: string }) {
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");
  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(exact);
      setState("copied");
    } catch {
      setState("refused");
    }
  };
  return (
    <button type="button" className="an-btn quiet mono an-drawer-link" aria-label={`copy exact ${label}`} title={`copies ${exact} · the exact value as served`} onClick={() => void copy()} data-result-copy>
      {state === "copied" ? "copied" : state === "refused" ? "copy not available · select the value" : "copy"}
    </button>
  );
}

export const ROW_OPEN_DOES = "opens the Evidence Hub of the pinned run at this lane · Back returns here with this row marked";
/** S12-P24 (QF-05-13): a finding cites its own run, which need not be the pinned one. */
export const FINDING_OPEN_DOES = "opens the Evidence Hub of the run this finding cites · Back returns here with this finding marked";
/** S12-P4A (QF-05-14): Run Library and lineage. */
/* S12-P30A (walk-through #15): the label names where it goes, because this one leaves AI Native (Lineage stays in it: 06 Next). */
export const RUN_LIBRARY_LABEL = "QuantBT Run Library";
export const RUN_LIBRARY_DOES = "leaves AI Native · opens the QuantBT Run Library · nothing is carried · Back returns to this session";
export const LINEAGE_DOES = "opens 06 Next on this session at the lineage dock · Back to 05 Read returns here";
/** S12-P4A (QF-05-06): the Actions `Save lesson` waits for the readout the form cites. */
export const LESSON_READOUT_PENDING = "the readout is not read yet · the lesson form cites it";
/** S12-P4A (QF-05-07): a decision draft needs the server's decisions.create row. */
export const DECISION_NOT_OFFERED = "decisions.create is not offered in this session";
/** S12-P10 (A2 §9.8): the person's assessment needs the server's assessments.create row. */
export const ASSESSMENT_NOT_OFFERED = "assessments.create is not offered in this session";
/** S11-A1 (sweep): `Run with QuantBT` opens 04 Verify on this session (was a disabled row). */
export const RUN_ON_VERIFY = "opens 04 Verify · runs go through an approved plan there · nothing runs from 05";

const DOCK_TABS = [
  { id: "results" as const, label: "QuantBT Results" },
  { id: "source" as const, label: "Source" },
  { id: "plots" as const, label: "Plots" },
  { id: "console" as const, label: "Console" },
];

function time(at: number | null): string | null {
  return at === null ? null : iso(at).slice(11);
}

/** The session's own reads: profile and exposure ledger, revalidated with their ETag like every module read. */
function useRevalidated<T>(key: readonly unknown[], enabled: boolean, read: (etag: string | null, signal: AbortSignal) => Promise<Revalidated<T> | typeof NOT_MODIFIED>) {
  const client = useQueryClient();
  return useQuery({
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Revalidated<T>> => {
      const held = client.getQueryData<Revalidated<T>>(key);
      const answer = await read(held?.etag ?? null, signal);
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await read(null, signal);
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return again;
    },
  });
}

export function ReadResults() {
  const workspace = useWorkspace();
  const conversation = useConversation();
  const taskControls = useTaskControls(); // S12-P4B
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const { projection } = conversation;
  const client = useQueryClient();
  const [lanePending, setLanePending] = useState(false);
  const [runPinPending, setRunPinPending] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [lessonOpen, setLessonOpen] = useState(false);
  // S11-F1 (05 Compare with baseline): one read per click; the dialog draws the server's answer, never a computed number.
  const [baseline, setBaseline] = useState<AiNativeBaselineComparability | null>(null);
  const [baselinePending, setBaselinePending] = useState(false);
  const [baselineRefusal, setBaselineRefusal] = useState<string | null>(null);
  const [lessonNote, setLessonNote] = useState<string | null>(null);
  const [navRefusal, setNavRefusal] = useState<string | null>(null);
  /* BUG-2: the lane live region speaks only after the reader switched a lane and the server answered. */
  const [laneSwitched, setLaneSwitched] = useState(false);
  /* S7-A2: the lane a switch moved to, said once in the live region when the snapshot pins it. */
  const [lanePendingAnnounce, setLanePendingAnnounce] = useState<ReadLane | null>(null);
  const laneReasonId = useId();
  const sessions = useSessionListItems(actor, sessionId === null);

  /* S12-P29 (F35): the words for "the snapshot has not answered"; null once it has, or with no session to read. */
  const sessionWait = sessionId === null || snapshot !== null ? null : workspace.snapshotRefusal ? SESSION_NOT_READABLE : SESSION_READING;
  const noRunReason = sessionWait ?? NO_RUN_REASON;
  const pins = snapshot?.context.pinned_refs ?? [];
  const runId = pinnedRunOf(pins);
  const alphaId = pinnedAlphaOf(pins);
  const lane = pinnedLane(pins);
  /* F-01: the cells' authority is the reader's own Research read of the pinned run (spec 05 §6). */
  const reads = useRunEvidence({ actor, workspaceKey, workspaceId: snapshot?.workspace_id ?? null, runId, lane, readSample: memoryFlags(snapshot?.available_actions).readout });
  /* A3 §7.1–7.2 (DX-339): what this release admits for the run's own binding, said next to `Send to full verification`. */
  const verificationOffer = useFullVerificationOffer({ actor, workspaceKey, workspaceId: snapshot?.workspace_id ?? null, runId, binding: newRunBindingOf(reads.hub).binding, enabled: runId !== null });
  /* A3 W2D: the admitted search profile the link names (the person picks among several; the first the server listed otherwise). */
  const [verificationProfile, setVerificationProfile] = useState<string | null>(null);
  const hubRead = hubLaneRead(reads.hub, runId);
  const currentRead = currentLaneRead(reads.currentSource, runId);
  const laneRead = lane === "HISTORICAL" ? hubRead : currentRead;
  const historical = mergeReadiness(evidenceViewFor(projection, snapshot, runId, "HISTORICAL"), hubRead); // S11-A1
  const currentSource = mergeReadiness(evidenceViewFor(projection, snapshot, runId, "CURRENT_SOURCE"), currentRead); // S11-A1
  const view = lane === "HISTORICAL" ? historical : currentSource;
  const runStatus = reads.hub.state === "ready" ? reads.hub.value.lifecycle?.durable_status ?? null : null;
  // S11-A1 (F5-22): the session's market context drawn like 04 (candles only, never a result); Source / Plots read from data.
  const bindingRef = pinnedMarketOf(pins);
  const bindingQuery = useMarketBinding(actor, workspaceKey, bindingRef);
  const binding = bindingQuery.data?.body ?? null;
  const barsQuery = useBarsPage(actor, workspaceKey, binding, null);
  const barsPage = barsQuery.data?.body ?? null;
  const [chartCursor, setChartCursor] = useState<number | null>(null);
  // S12-P4A (QF-05-21): legend hide/show is a presentation patch; a brush draws a display-only selection band (no write, no pin).
  const [chartPatches, setChartPatches] = useState<ChartPresentationPatch[]>([]);
  const [chartSelection, setChartSelection] = useState<ChartSelection | null>(null);
  const chartScene = useMemo(() => {
    const built = buildScene({ market: barsPage && binding ? { page: barsPage, snapshot: { ref: binding.snapshot.ref, digest: binding.snapshot.digest ?? null } } : null, previews: [], binding: null, max_display_rows: 600 });
    const patched = chartPatches.reduce(applyPresentation, built);
    return withCursor(chartSelection ? { ...patched, selection: chartSelection } : patched, chartCursor);
  }, [barsPage, binding, chartCursor, chartPatches, chartSelection]);
  const chartHandlers = {
    onCursor: (index: number | null) => setChartCursor(index),
    onBrush: (range: ChartSelection) => setChartSelection(range),
    onLegendAction: (layerId: string, action: ChartLegendAction) => {
      if (action !== "hide" && action !== "show") return;
      setChartPatches((prev) => [...prev, { op: "SET_HIDDEN", layer_id: layerId, hidden: action === "hide" }]);
    },
  };
  // S12-P4A (QF-05-13): the row a source-context click left from, read back from history state when the reader comes Back.
  const location = useLocation();
  const entryAlpha = sessionId === null ? entryAlphaOf(location.state) : null; // S12-P29 (R4): what a QuantBT screen held; a session's own pins win, and nothing here pins it
  const returnedRun = returnedRunOf(location.state); // A3 §7.6: the run New Run / Run Progress / Evidence Hub handed back; offered, never pinned here
  const focusedRow = (() => {
    const carried = (location.state as ReadFocusState | null)?.read_focus;
    return typeof carried === "string" && carried.length <= 200 ? carried : null;
  })();
  const [comparePickOpen, setComparePickOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  // end S11-A1
  const windowFacts = sessionWait ? { chip: sessionWait, band: sessionWait, known: false } : windowText(reads.window, runId); // S12-P29 (F35)
  const conflict = view.readiness === "UNAVAILABLE_IN_LANE";
  /* S8 lead (DX-S8-A1-4): a turn stopped for egress consent also leaves PROVIDER_FAILED; the consent card speaks for it, so 05 does not say provider unavailable. */
  const providerFailed = (snapshot?.pending_attention.some((item) => item.kind === "PROVIDER_FAILED") ?? false)
    && !(snapshot?.pending_attention.some((item) => item.kind === "EGRESS_CONSENT") ?? false);

  /* ------------------------------------------------- profile and exposures */
  const profileKey = aiNativeKeys.profile(actor, workspaceKey, alphaId ?? "@none");
  const profileQuery = useRevalidated<AiNativeAlphaProfile>(profileKey, sessionId !== null && alphaId !== null, (etag, signal) =>
    aiNativeApi.profile(alphaId as string, { etag, signal }),
  );
  const profile = profileQuery.data?.body ?? null;
  const exposuresKey = aiNativeKeys.exposures(actor, workspaceKey, sessionId ?? "@none");
  const exposuresQuery = useRevalidated<AiNativeExposurePage>(exposuresKey, sessionId !== null, (etag, signal) =>
    aiNativeApi.exposures(sessionId as string, { etag, signal }),
  );
  const exposurePage = exposuresQuery.data?.body ?? null;
  /* The ledger is written at delivery (DX-81): a new receipt may have added a row. */
  const receiptCount = projection.receipts.length + projection.evidence.length;
  const { refetch: refetchExposures } = exposuresQuery;
  useEffect(() => {
    if (sessionId !== null && receiptCount > 0) void refetchExposures();
  }, [receiptCount, refetchExposures, sessionId]);

  // S7-A2
  /* ------------------------------------------- readout, review, live region */
  const flags = memoryFlags(snapshot?.available_actions);
  const memory = flags.readout && sessionId !== null;
  const readoutKey = aiNativeKeys.readout(actor, workspaceKey, sessionId ?? "@none", SERVER_SCOPE);
  /* The server's own selection (DX-184 / DX-200): the latest experiment, else the pinned run. */
  const readoutQuery = useRevalidated<AiNativeReadout>(readoutKey, memory, (etag, signal) => memoryApi.readout(sessionId as string, { etag, signal }));
  const readout = memory ? readoutQuery.data?.body ?? null : null;
  const evidenceRuntime = readout?.source_kind ?? conversation.evidenceSource ?? null;
  const { refetch: refetchReadout } = readoutQuery;
  /* A new snapshot revision (REVIEW_CHANGED, a record, a run) revalidates the readout once; the first revision is the query's own read. */
  const snapshotRevision = snapshot?.snapshot_revision ?? null;
  const seenRevision = useRef<number | null>(null);
  useEffect(() => {
    if (!memory || snapshotRevision === null) return;
    if (seenRevision.current !== null && seenRevision.current !== snapshotRevision) void refetchReadout();
    seenRevision.current = snapshotRevision;
  }, [memory, refetchReadout, snapshotRevision]);

  const [liveText, setLiveText] = useState("");
  const liveSeen = useRef(new Set<string>());
  const announce = useCallback((line: string, key?: string) => {
    if (key !== undefined) {
      if (liveSeen.current.has(key)) return;
      liveSeen.current.add(key);
    }
    setLiveText(line);
  }, []);

  const [reviewReceipt, setReviewReceipt] = useState<AiNativeReviewAttemptReceipt | null>(null);
  const watchedReview = reviewReceipt?.review_id ?? (readout?.review.state === "GENERATING" ? readout.review.review_id : null);
  const watch = useReviewWatch(watchedReview, () => {
    void refetchReadout();
    void client.invalidateQueries({ queryKey: profileKey });
  });
  const reviewState: AiNativeReviewState | null =
    readout === null
      ? null
      : watch.attempt !== null && watch.attempt.review_id === (reviewReceipt?.review_id ?? readout.review.review_id)
        ? watch.attempt.state
        : reviewReceipt !== null && readout.review.review_id !== reviewReceipt.review_id
          ? reviewReceipt.state
          : readout.review.state;
  const currentReviewId = reviewReceipt?.review_id ?? readout?.review.review_id ?? null;
  /* Each review state move is said once; the state found on load is seeded quietly. */
  const reviewSeeded = useRef(false);
  useEffect(() => {
    if (reviewState === null) return;
    const key = `review:${currentReviewId ?? "none"}:${reviewState}`;
    if (!reviewSeeded.current) {
      reviewSeeded.current = true;
      liveSeen.current.add(key);
      return;
    }
    if (currentReviewId !== null) announce(reviewMoveLine(currentReviewId, reviewState), key);
  }, [announce, currentReviewId, reviewState]);
  // end S7-A2

  /* --------------------------------------------------------------- actions */
  // S12-P4A (QF-05-22): every 05 navigation goes through navigation.resolve with the server's row for THAT target (never the first row); S12-P29: the snapshot publishes one only for `ai_native_loop` and `run_progress`, the rest open through the local allowlist (DX-P4A-02).
  const go = useResolveNavigation();
  const navigateTo = useCallback(
    async (targetKey: string, ref: string | null, options?: NavigateOptions) => {
      setNavRefusal(null);
      const outcome = await go(targetKey, ref, options);
      if (outcome.kind === "refused") setNavRefusal(outcome.reason);
      return outcome;
    },
    [go],
  );

  const contextAffordance = snapshot ? findAffordance(snapshot.available_actions, "context.update") : null;
  const contextReason =
    sessionId === null || snapshot === null
      ? RUN_PIN_NO_SESSION
      : contextAffordance !== null && !contextAffordance.enabled
        ? reasonText(contextAffordance.reason_code)
        : null;

  /** Lane switch = a view-context change (`context.update`): one UI_SELECTION lane pin, the other unpinned. */
  const switchLane = useCallback(
    async (next: ReadLane) => {
      if (sessionId === null || snapshot === null) return;
      const patch = laneContextPatch(snapshot, next); // S11-A1 (C4 BR-34)
      if (patch === null) return;
      setLanePending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          ...("lane" in patch
            ? { lane: patch.lane }
            : { ...(patch.pin.length > 0 ? { pin: patch.pin } : {}), ...(patch.unpin.length > 0 ? { unpin: patch.unpin } : {}) }),
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "ok") {
          setLaneSwitched(true);
          void workspace.refetchSnapshot();
          if (memory) setLanePendingAnnounce(next);
        }
      } finally {
        setLanePending(false);
      }
    },
    [memory, sessionId, snapshot, workspace],
  );

  const pinRun = useCallback(
    async (next: string) => {
      if (sessionId === null || snapshot === null) return;
      const patch = runPinPatch(snapshot.context.pinned_refs, next);
      if (patch === null) return;
      setRunPinPending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          ...(patch.pin.length > 0 ? { pin: patch.pin } : {}),
          ...(patch.unpin.length > 0 ? { unpin: patch.unpin } : {}),
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "ok") void workspace.refetchSnapshot();
      } finally {
        setRunPinPending(false);
      }
    },
    [sessionId, snapshot, workspace],
  );

  // S7-A2
  /* ------------------------------------------------------------ S7 writes */
  const intentKeys = useIntentKeys();
  const routerNavigate = useNavigate();
  const reviewAffordance = memory ? findAffordance(snapshot?.available_actions, "reviews.request") : null;
  const [reviewPending, setReviewPending] = useState(false);
  const [reviewRefusal, setReviewRefusal] = useState<{ refusal: AiNativeRefusal; lines: string[] } | null>(null);
  /** `reviews.request`: one POST per click, one key per intent reused on a resend; nothing optimistic, the receipt is the server's. */
  // S7-A-F1 (b): a synchronous in-flight guard (S5 `inFlight`): two clicks in one task send one POST, before React state updates.
  const reviewInFlight = useRef(false);
  // end S7-A-F1
  const requestReview = useCallback(async () => {
    if (readout === null || sessionId === null || reviewPending || reviewInFlight.current) return;
    reviewInFlight.current = true; // S7-A-F1 (b)
    const scope = reviewScopeOf(readout);
    const intent = `review:${sessionId}:${JSON.stringify(scope)}:${readout.review.ordinal ?? 0}`;
    setReviewPending(true);
    setReviewRefusal(null);
    try {
      const receipt = await memoryApi.requestReview({ session_id: sessionId, scope, idempotency_key: intentKeys.keyFor(intent) });
      intentKeys.settle(intent);
      liveSeen.current.add(`review:${receipt.review_id}:${receipt.state}`);
      setReviewReceipt(receipt);
      announce(reviewReceiptLine(receipt), `receipt:${receipt.review_id}`);
      /* The snapshot carries REVIEW_CHANGED; its new revision revalidates the readout once. */
      void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) intentKeys.settle(intent);
      const details = memoryDetails(error);
      const budget = budgetLine(details);
      setReviewRefusal({ refusal: toAiNativeRefusal(error), lines: [...evidenceReadLines(details, readout.source_kind), ...(budget ? [budget] : [])] });
    } finally {
      reviewInFlight.current = false; // S7-A-F1 (b)
      setReviewPending(false);
    }
  }, [announce, intentKeys, readout, reviewPending, sessionId, workspace]);

  /** `records.retract` (user route): the reason the dialog asked, once; the tombstone comes with the re-read profile. */
  const retractRecord = useCallback(
    async (record: ProfileRecord, reason: string): Promise<AiNativeRefusal | null> => {
      const intent = `retract:${record.record_id}:${reason}`;
      try {
        const receipt = await memoryApi.retractRecord(record.record_id, { reason, idempotency_key: intentKeys.keyFor(intent) });
        intentKeys.settle(intent);
        announce(`retracted · ${receipt.record_id} · ${receipt.retraction_id} · ${receipt.reason}`, `retract:${receipt.retraction_id}`);
        void client.invalidateQueries({ queryKey: profileKey });
        /* A retracted observation leaves the readout's sourced values. */
        void refetchReadout();
        return null;
      } catch (error) {
        if (!isTransit(error)) intentKeys.settle(intent);
        return toAiNativeRefusal(error);
      }
    },
    [announce, client, intentKeys, profileKey, refetchReadout],
  );

  /* Propose next experiment (S05:112): the S5 prepare wiring, from the registered version the head plan names. */
  const prepareAffordance = memory ? findAffordance(snapshot?.available_actions, "experiments.prepare") : null;
  // S12-P19 (D4): two rows carry this action; the authoring axis's session-wide row (target_ref null) comes first, the memory axis's names the head plan's version.
  const registeredVersion = memory ? snapshot?.available_actions.find((row) => row.action_id === "drafts.create" && row.target_ref !== null) ?? null : null;
  const canPrepare = memory && prepareAffordance?.enabled === true && registeredVersion?.enabled === true && registeredVersion.target_ref !== null && readout?.scope.plan_revision_id != null;
  const [preparing, setPreparing] = useState(false);
  const [prepareRefusal, setPrepareRefusal] = useState<string | null>(null);
  // S12-P19 (D6): the popover closes on the pick, so a refusal kept only in its row went unseen; said once here, the row keeps it for the next open (as Compare does).
  const refusePrepare = useCallback(
    (line: string) => {
      setPrepareRefusal(line);
      announce(`not prepared · ${line}`);
    },
    [announce],
  );
  const prepare = useCallback(
    async (which: "test" | "probe") => {
      if (!canPrepare || readout === null || sessionId === null || preparing || registeredVersion?.target_ref == null || readout.scope.plan_revision_id === null) return;
      const versionId = registeredVersion.target_ref;
      const intent = `prepare:${which}:${readout.scope.plan_revision_id}:${versionId}`;
      setPreparing(true);
      setPrepareRefusal(null);
      try {
        // S10-A1 (F10-03): the plan axis now names the head plan's registered source (S10-B1); the plan is read only when the server does not publish it.
        const axisPlan = snapshot?.axes.plan ?? null;
        const axisSource = axisPlan !== null && axisPlan.plan_revision_id === readout.scope.plan_revision_id ? axisPlan.registered_source : undefined;
        let source: AiNativeProbeSpecInput["source"] | null;
        if (axisSource !== undefined) {
          source = axisSource !== null && axisSource.alpha_version_id === versionId ? { kind: axisSource.kind, alpha_id: axisSource.alpha_id, alpha_version_id: axisSource.alpha_version_id, digest: axisSource.digest } : null;
        } else {
          const plan = await experimentsApi.plan(readout.scope.plan_revision_id);
          if (plan === NOT_MODIFIED) throw new Error("plan answered 304 with no copy held");
          const spec = plan.body.spec;
          const sources = "configs" in spec ? spec.configs.map((config) => config.source) : [spec.source];
          source = sources.find((item) => item.kind === "REGISTERED_ALPHA_VERSION" && item.alpha_version_id === versionId) ?? null;
        }
        // end S10-A1
        if (source === null || source.kind !== "REGISTERED_ALPHA_VERSION") {
          refusePrepare(reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION"));
          return;
        }
        const output = readout.review.output;
        const question =
          which === "test"
            ? output?.next_test?.question ?? ("absence" in readout.question ? probeQuestion(versionId) : readout.question.text)
            : probeQuestion(versionId);
        const answer = await experimentsApi.create({
          session_id: sessionId,
          question,
          spec: { source, data: null, windows: null, random_seed: null, baseline_run_id: null, pins: {} },
          idempotency_key: intentKeys.keyFor(intent),
        });
        intentKeys.settle(intent);
        const state: VerifyEntryState = { experiment_id: answer.body.experiment.experiment_id };
        void navigateTo("ai_native_verify", sessionId, { state }); // S12-P4A
      } catch (error) {
        if (!isTransit(error)) intentKeys.settle(intent);
        refusePrepare(toAiNativeRefusal(error).message);
      } finally {
        setPreparing(false);
      }
    },
    [canPrepare, intentKeys, navigateTo, preparing, readout, refusePrepare, registeredVersion, sessionId, snapshot],
  );
  // end S7-A2
  // S11-B5 (F5-27): with the readout off, `Quick QuantBT probe` still goes through `experiments.prepare` when the snapshot offers it
  // and the plan axis names the head plan's registered source (S10-B1); otherwise the row says the server's reason.
  const plainPrepare = memory ? null : findAffordance(snapshot?.available_actions, "experiments.prepare");
  const plainSource = memory ? null : snapshot?.axes.plan?.registered_source ?? null;
  const plainPrepareReason = plainPrepare === null ? PREPARE_REASON : !plainPrepare.enabled ? reasonText(plainPrepare.reason_code)
    : plainSource === null ? reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION") : sessionId === null ? reasonText("AI_NATIVE_REASON_NO_SESSION") : null;
  const preparePlain = useCallback(async () => {
    if (plainPrepareReason !== null || plainSource === null || sessionId === null || preparing) return;
    const intent = `prepare:probe:${plainSource.alpha_version_id}:${snapshot?.axes.plan?.plan_revision_id ?? "no-plan"}`;
    setPreparing(true);
    setPrepareRefusal(null);
    try {
      const answer = await experimentsApi.create({
        session_id: sessionId,
        question: probeQuestion(plainSource.alpha_version_id),
        spec: { source: { kind: plainSource.kind, alpha_id: plainSource.alpha_id, alpha_version_id: plainSource.alpha_version_id, digest: plainSource.digest },
          data: null, windows: null, random_seed: null, baseline_run_id: null, pins: {} },
        idempotency_key: intentKeys.keyFor(intent),
      });
      intentKeys.settle(intent);
      const state: VerifyEntryState = { experiment_id: answer.body.experiment.experiment_id };
      void navigateTo("ai_native_verify", sessionId, { state }); // S12-P4A
    } catch (error) {
      if (!isTransit(error)) intentKeys.settle(intent);
      refusePrepare(toAiNativeRefusal(error).message);
    } finally {
      setPreparing(false);
    }
  }, [intentKeys, navigateTo, plainPrepareReason, plainSource, preparing, refusePrepare, sessionId, snapshot]);
  // end S11-B5

  // S10-A1 (F10-02): `Run this batch` is the 04 route-12 path, offered only when the snapshot offers it for this scope's plan.
  const batchAffordance = memory ? findAffordance(snapshot?.available_actions, "experiments.dispatch_remaining") : null;
  const batchPlan = snapshot?.axes.plan ?? null;
  const batchOffered =
    batchAffordance !== null && batchAffordance.enabled && batchPlan !== null && batchAffordance.target_ref === batchPlan.plan_revision_id && readout?.scope.plan_revision_id === batchPlan.plan_revision_id;
  // S12-P19 (D7): `batch finished` is true only of a batch with nothing left; any other closed row says the server's reason.
  const batchClosedReason = batchAffordance !== null && !batchAffordance.enabled && batchAffordance.reason_code !== "AI_NATIVE_REASON_NOTHING_REMAINING"
    ? batchAffordance.reason_detail ?? reasonText(batchAffordance.reason_code) : null;
  const [batchRunning, setBatchRunning] = useState(false);
  const runBatch = useCallback(async () => {
    if (!batchOffered || batchPlan === null || sessionId === null || batchRunning) return;
    const intent = `dispatch-remaining:${batchPlan.plan_revision_id}`;
    setBatchRunning(true);
    setPrepareRefusal(null);
    try {
      const answer = await experimentsApi.dispatchRemaining(batchPlan.experiment_id, { plan_revision_id: batchPlan.plan_revision_id, idempotency_key: intentKeys.keyFor(intent) });
      intentKeys.settle(intent);
      announce(`${answer.body.label} · ${answer.body.command.command_id} ${answer.body.command.state}${answer.body.dispatch.reason_code ? ` · ${answer.body.dispatch.reason_code}` : ""}`, `dispatch:${answer.body.command.command_id}`);
      const state: VerifyEntryState = { experiment_id: batchPlan.experiment_id };
      void navigateTo("ai_native_verify", sessionId, { state }); // S12-P4A
    } catch (error) {
      if (!isTransit(error)) intentKeys.settle(intent);
      refusePrepare(toAiNativeRefusal(error).message);
    } finally {
      setBatchRunning(false);
    }
  }, [announce, batchOffered, batchPlan, batchRunning, intentKeys, navigateTo, refusePrepare, sessionId]);
  // end S10-A1

  /* A3 W2D (A3 §7.1, §7.6): the run handed back from full verification, recorded on the experiment whose probe it copies. One POST
     per click, one key per intent; the server reads the link, both requested specs and the Research lineage before it writes, and
     the experiment axis (not this screen) then names it. Nothing optimistic: the line appears when the snapshot says so. */
  const experimentAxis = snapshot?.axes.experiment ?? null;
  const probeRunId = snapshot?.axes.run?.run_id ?? null;
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationRefusal, setVerificationRefusal] = useState<string | null>(null);
  const recordVerification = useCallback(async (run: string) => {
    if (experimentAxis === null || probeRunId === null || verificationPending) return;
    const intent = `full-verification:${experimentAxis.experiment_id}:${run}:${lane}`;
    setVerificationPending(true);
    setVerificationRefusal(null);
    try {
      const answer = await experimentsApi.recordFullVerification(experimentAxis.experiment_id, { run_id: run, parent_run_id: probeRunId, lane, idempotency_key: intentKeys.keyFor(intent) });
      intentKeys.settle(intent);
      announce(`full verification recorded · run ${answer.body.verification.run_id} · CLONE_OF ${answer.body.verification.parent_run_id} · lane ${answer.body.verification.lane}`);
      void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) intentKeys.settle(intent);
      setVerificationRefusal(toAiNativeRefusal(error).message);
    } finally {
      setVerificationPending(false);
    }
  }, [announce, experimentAxis, intentKeys, lane, probeRunId, verificationPending, workspace]);

  // S10-A1 (DX-295): accept an agent proposal, draft and approve the core idea / invariants (user routes; one live region).
  const profileWrites = useProfileWrites({ actor, workspaceKey, alphaId, sessionId, announce });
  // end S10-A1

  // S9-F12 (F12-A1-4): every hook runs before the neutral early return; a hook below it crashed the page (React error 300) on an unknown session and with the flag off.
  useLaneAnnounce(memory, lanePendingAnnounce, lane, `lane: ${LANE_WORD[lane]} · ${readinessText(view)}`, announce, () => setLanePendingAnnounce(null));
  // end S9-F12

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* The receipts of the selected run and lane: the ones a lesson cites (DX-83). */
  const laneReceipts = receiptsOf(projection.receipts, runId, lane);
  const ctaReason = runId === null ? noRunReason : view.readiness === "PENDING" || view.readiness === "NOT_READ" ? EVIDENCE_PENDING_REASON : null;
  const ctaKind: DisabledKind = runId === null ? "PRECONDITION" : "SOURCE_INVALID"; // S12-P4A: evidence not published is a source state, never missing work
  const ctaTitle = conflict
    ? "Evidence Hub reads the historical lane · current-source is 409"
    : runId
      ? `open the evidence of ${runId} · navigation.resolve`
      : sessionWait ?? "no run selected";
  const openHub = () => void navigateTo("evidence_hub", runId);
  // S12-P4A (QF-05-13): a result row opens the run's Evidence Hub; this entry's history state first records the row, so Back marks it.
  const openRowSource = (rowKey: string) => {
    if (runId === null) return;
    routerNavigate(`${location.pathname}${location.search}`, { replace: true, state: { ...((location.state as object | null) ?? {}), read_focus: rowKey } });
    void navigateTo("evidence_hub", runId);
  };
  /* S12-P24 (QF-05-13): a finding opens the run it cites (not always the pinned one); same return as a metric row, its record id is the focus. */
  const openFindingSource = (recordId: string, citedRunId: string, evidenceRef: string | null = null) => {
    routerNavigate(`${location.pathname}${location.search}`, { replace: true, state: { ...((location.state as object | null) ?? {}), read_focus: recordId } });
    /* A3-G F48: the cited locator travels with the entry; with none the Hub opens at the run's head (NO_METRIC_LOCATOR). */
    const cited = parseEvidenceRef(evidenceRef);
    void navigateTo("evidence_hub", citedRunId, cited !== null ? { state: { cited_evidence: cited.evidence_ref } } : {});
  };
  const rowOpenReason = runId === null ? noRunReason : conflict ? "this lane is not readable · 409 · Read historical lane first" : null;
  // S12-P4A (QF-05-20): cancel lives on Run Progress; the button opens it for the pinned run (the server's run_progress row gates it).
  const progressGate = navigationState(snapshot?.available_actions, "run_progress");
  // S12-P4A (QF-05-05): Compare needs a pinned alpha and run.
  /* A4-B (QA-04, F63): the readout tools (Open in Compare, Expand) read the run's published evidence: with no run, or a run whose
     evidence is not read or not published yet, they are disabled with the header CTA's reason and kind. */
  const readoutReason = ctaReason;
  const readoutKind = ctaKind;
  const compareReason = alphaId === null ? COMPARE_NO_ALPHA : runId === null ? COMPARE_NO_RUN : readoutReason;
  const openCompare = (other: string) => {
    if (alphaId === null || runId === null) return;
    setComparePickOpen(false);
    const options: NavigateOptions = { pair: { alpha_id: alphaId, left_run_id: runId, right_run_id: other } };
    void navigateTo("research_compare", null, options);
  };
  const openReplay = () => void navigateTo("execute_replay", runId);
  const readable = view.readiness === "AVAILABLE" || view.readiness === "PARTIAL";
  // S12-P24 (QF-05-16): the run's own alpha and version (F33: New Run does take them); the server's new_run row gates it, as on 02 and 04.
  const newRunBinding = newRunBindingOf(reads.hub);
  const newRunGate = navigationState(snapshot?.available_actions, "new_run");
  /* A3 §7.1 (DX-339): from 05 the binding names the run read, so New Run copies its declaration and opens on Optimization. */
  /* A3 W2D: with an admitted search, the link names it, so New Run opens with that protocol selected over the copy. */
  const verifyTarget = verificationTarget(verificationOffer, verificationProfile);
  const verifyProtocol = verifyTarget ? { protocol: verifyTarget.protocol, mode: verifyTarget.mode, schedule: verifyTarget.schedule, profile_id: verifyTarget.profile_id } : null;
  const verify = { binding: newRunBinding.binding && runId !== null ? { ...newRunBinding.binding, from_run_id: runId, protocol: verifyProtocol } : newRunBinding.binding, reason: newRunBinding.reason ?? (newRunGate.enabled ? null : newRunGate.reason ?? "not offered"), detail: newRunBinding.reason === null ? newRunGate.detail : null, note: fullVerificationNote(verificationOffer, verificationProfile),
    searches: verificationOffer.state === "ready" ? verificationOffer.searches.map((row) => row.profile_id) : [], chosen: verifyTarget?.profile_id ?? null, onChoose: setVerificationProfile };
  const activity = headerActivity(projection.activity, snapshot?.axes.task ?? null);
  const latestAssessment = profile?.assessments[0] ?? null;

  /* ---------------------------------------------------------------- header */
  const headerCta = (
    <span className="an-header-cta" data-header-cta>
      {ctaReason ? (
        <AbsentAction kind={ctaKind} label={CTA_LABEL} reason={ctaReason} does={ctaTitle} variant="accent" />
      ) : (
        <button type="button" className="an-btn accent" title={ctaTitle} onClick={openHub}>
          {CTA_LABEL}
        </button>
      )}
    </span>
  );
  const identityHead = alphaId ?? sessionWait ?? (entryAlpha ? `${entryAlpha} · not pinned` : "no alpha pinned");
  const identityRest = sessionWait ? "" : `· run ${runId ?? "UNBOUND"} · lane ${LANE_WORD[lane]} · evidence ${readinessText(view)}`;

  /* ------------------------------------------------------------------ left */
  const layers = (
    <>
      <LayerGroup name="Market">
        {binding ? (
          <LayerRow name={`${binding.symbol} ${binding.timeframe} candles`} meta={`market-context · ${binding.source_kind.toLowerCase()}`} /* S11-A1 (F5-22) */ />
        ) : (
          <LayerRow none name="none" meta={sessionWait ?? (bindingRef ? "market context · not read yet" : "dataset · no bars read")} />
        )}
      </LayerGroup>
      <LayerGroup name="Study">
        <LayerRow none name="none" meta="source" />
      </LayerGroup>
      <LayerGroup name="Target preview">
        <LayerRow none name="none" meta="alpha" />
      </LayerGroup>
      <LayerGroup name="QuantBT">
        {runId === null ? (
          <LayerRow none name="none" meta={sessionWait ?? "run · UNBOUND"} />
        ) : conflict ? (
          <LayerRow name={runId} meta="run · hidden · 409" />
        ) : (
          <LayerRow name={runId} meta={`run · ${view.readiness}`} />
        )}
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow name={identityHead} meta={alphaId ? "pinned" : sessionWait ? "alpha" : "UNBOUND"} />
      </LayerGroup>
    </>
  );
  const tools = (
    <>
      <LayerGroup name="Library">
        <span className="mono an-note">no source · no helpers</span>
        <LayerRow none name="portal library" meta="NOT_AVAILABLE" />
      </LayerGroup>
      <span className="mono an-note">sketch tools · drawing rail</span>
    </>
  );
  const inspector = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
        <span className="an-lbl">Bar inspector</span>
        <span className="an-chip grey">{sessionWait ?? "UNBOUND"}</span>
      </div>
      {/* S9-F12 (PV13 r1): the truncated values carry their text as the title. */}
      <Kv k="bar" v="hover a bar · no bars read" title="hover a bar · no bars read" absent width={60} />
      <Kv k="execution" v={runId ? "replay · when published" : noRunReason} title={runId ? "replay · when published" : noRunReason} absent width={60} />
    </>
  );

  /* ---------------------------------------------------------------- centre */
  const toolbar = (
    <>
      <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 8px" }}>
        {runId ?? sessionWait ?? "no run selected"}
      </span>
      <span className="an-sep" />
      <LibraryButton label="Indicators" pins={pins} sessionId={sessionId} /* S11-A1 (sweep, F5-22 picker) */ />
      <span className="an-sep" />
      {runId ? (
        <button type="button" className="an-btn quiet" title={replayTitle(runId) /* S11-A1 (F5-21) */} onClick={openReplay} data-replay="toolbar">
          Replay
        </button>
      ) : (
        <ToolbarAbsent kind="PRECONDITION" label="Replay" reason={noRunReason} />
      )}
      {/* S12-P4A (QF-05-14): Run Library and lineage, through navigation.resolve; Back returns here (06 draws Back to 05 Read). */}
      <button type="button" className="an-btn quiet" title={RUN_LIBRARY_DOES} onClick={() => void navigateTo("run_library", null)} data-open-run-library>
        {RUN_LIBRARY_LABEL}
      </button>
      {sessionId !== null ? (
        <button type="button" className="an-btn quiet" title={LINEAGE_DOES} onClick={() => void navigateTo("ai_native_next", sessionId, { state: { return_context: { origin: "ai_native_read", ref: sessionId } } })} data-open-lineage>
          Lineage
        </button>
      ) : null}
      <span style={{ flex: 1 }} />
      {/* S12-P4A (QF-05-21): Snapshot removed · no capture contract exists. */}
    </>
  );
  /* S12-P29 (F35): which read the chart is waiting on, or null when it is drawn or has its answer (UNBOUND, DATASET, refused). */
  const chartFailed = Boolean(barsQuery.error || bindingQuery.error);
  const chartReading = sessionWait === SESSION_READING ? SESSION_READING : sessionWait !== null || bindingRef === null || chartFailed || (binding && barsPage) || (binding && !barsReadable(binding)) ? null : binding === null ? "reading the market context…" : "reading bars…";
  const centre = (
    <>
      <div className="an-chart-status mono" data-chart-status>
        {/* S11-A1 (F5-22): the session's market context is drawn when one is pinned; otherwise the typed absence names why. */}
        {binding && barsPage ? (
          <span className="an-chip teal" title={`market-context · snapshot ${binding.snapshot.ref} · candles only, never a result`} data-chart-bound>
            {binding.symbol} {binding.timeframe} · {barsPage.bars.length} bars · {binding.source_kind.toLowerCase()}
          </span>
        ) : (
          <span className="an-chip grey" title={sessionWait ? "the session snapshot names the market context" : bindingRef ? "market-context read pending or refused" : "no market context pinned in this session · pin data on 01 or 02"}>
            {sessionWait ? `chart · ${sessionWait}` : bindingRef ? (chartFailed ? "chart · market context not readable" : binding && !barsReadable(binding) ? DATASET_ONLY_CHIP /* S12-P19 (D2) */ : "chart · reading bars…") : "chart UNBOUND · no bars read"}
          </span>
        )}
        {conflict ? (
          <span className="an-chip red" title="QuantBT layer · lanes are never combined">
            QuantBT hidden · 409
          </span>
        ) : runId ? (
          <span className="an-chip" title="QuantBT layer · lanes are never combined">
            QuantBT · {LANE_WORD[lane]}
          </span>
        ) : null}
      </div>
      {binding && barsPage ? (
        <div className="an-chart" data-read-chart /* S11-A1 (F5-22) */>
          {svgChartAdapter.render(chartScene, chartHandlers)}
        </div>
      ) : chartReading ? (
        <div className="an-chart" data-read-chart-loading aria-busy="true" /* S12-P29 (F35): the chart keeps its place while a read is open */>
          <div className="an-chart-empty">{chartReading}</div>
        </div>
      ) : null}
      <div className="an-data-card-wrap">
        {sessionId !== null && returnedRun !== null && returnedRun !== runId ? (
          /* A3 §7.6: back from full verification with a run; the session reads it only once the person pins it (`context.update`, the server checks access). */
          <div className="an-note mono" role="status" data-returned-run>
            back from Research with run {returnedRun} · not pinned in this session yet
            {contextReason === null ? (
              <button type="button" className="an-btn quiet" disabled={runPinPending} aria-busy={runPinPending || undefined} title={`context.update · pins ${returnedRun} in this session in place of ${runId ?? "no run"} · the server checks access · nothing runs`} onClick={() => void pinRun(returnedRun)} data-pin-returned-run>
                Pin {returnedRun}
              </button>
            ) : (
              <span className="an-reason"> · {contextReason}</span>
            )}
          </div>
        ) : null}
        {sessionId !== null && returnedRun !== null && experimentAxis !== null && probeRunId !== null && returnedRun !== probeRunId
          && experimentAxis.full_verification?.run_id !== returnedRun ? (
          /* A3 W2D: the returned run can be recorded as this experiment's full verification (the server checks it is a copy of the probe run). */
          <div className="an-note mono" role="status" data-record-full-verification>
            run {returnedRun} · not recorded on experiment {experimentAxis.experiment_id} yet
            <button type="button" className="an-btn quiet" disabled={verificationPending} aria-busy={verificationPending || undefined}
              title={`POST experiments/${experimentAxis.experiment_id}/full-verifications · records ${returnedRun} as the full verification of probe run ${probeRunId} · lane ${lane} · the server reads its Research lineage first · nothing runs`}
              onClick={() => void recordVerification(returnedRun)} data-record-full-verification-button>
              Record as full verification
            </button>
            {verificationRefusal ? <span className="an-reason" role="alert" data-full-verification-refusal> · not recorded · {verificationRefusal}</span> : null}
          </div>
        ) : null}
        {sessionId !== null ? <FullVerificationLine axis={experimentAxis?.full_verification} /> : null}
        {sessionId === null ? <SessionPicker sessions={sessions} /> : null}
        {sessionId === null || snapshot !== null ? (
          <ChooseRunCard
            workspaceId={snapshot?.workspace_id ?? null}
            pinnedRunId={runId}
            pinBlockedReason={contextReason}
            pending={runPinPending}
            onPin={(next) => void pinRun(next)}
            alphaScope={entryAlpha}
            readWorkspace={workspace.knownWorkspaceId}
          />
        ) : null}
      </div>
      <div className="an-range" data-window-band>
        <span className="mono an-note" title="window band · the admitted requested spec · declared, not a fold">
          QuantBT window · {windowFacts.band}
        </span>
        <span style={{ flex: 1 }} />
        <span className="mono an-note" title="timezone fixed to UTC · research convention">
          UTC
        </span>
      </div>
    </>
  );

  /* ------------------------------------------------------------------ dock */
  const rows = sessionWait
    ? [{ key: "run", label: "run", value: sessionWait, absent: true, title: "the session snapshot names the run this panel reads" }]
    : resultRows({ view, historical, runId, read: laneRead, protocol: reads.window.state === "ready" ? reads.window.value.protocol : null });
  const citable = rows.filter((row) => row.c06 !== undefined);
  const laneLabel = (option: ReadLane) =>
    `lane: ${LANE_WORD[option]}${option === "CURRENT_SOURCE" && currentSource.readiness === "UNAVAILABLE_IN_LANE" ? " · 409 conflict" : ""}`;
  const laneDisabled = contextReason !== null || runId === null || lanePending;
  const dock = {
    results: (
      <div data-results-panel>
        <div className="an-dock-tools mono" role="group" aria-label="Results toolbar">
        <PanelReturn label="Dock" />
          {DOCK_ROUTES.map((tool) => (
            <OpenFocusButton key={tool.label} label={tool.label} target={tool.target} sessionRef={sessionId} does={tool.does} requires={tool.requires} /* S12-P4A (QF-05-21) · S12-A3I (F63) */ />
          ))}
          <OpenFocusButton label="Run with QuantBT" target="ai_native_verify" sessionRef={sessionId} does={RUN_ON_VERIFY} requires="experiments.approve" /* S11-A1 · S12-A3I (F63) */ />
          <span style={{ flex: 1 }} />
          {compareReason ? (
            <ToolbarAbsent kind={alphaId === null ? "SOURCE_INVALID" : runId === null ? "PRECONDITION" : readoutKind} label="Open in Compare" reason={compareReason} />
          ) : (
            <button type="button" className="an-btn quiet" title={COMPARE_PICK_DOES} aria-expanded={comparePickOpen} onClick={() => setComparePickOpen((open) => !open)} data-open-compare>
              Open in Compare
            </button>
          )}
          {/* S11-A1 (F5-22): the results table in a dialog, same rows, nothing recomputed. */}
          {readoutReason ? (
            <ToolbarAbsent kind={readoutKind} label="Expand" reason={readoutReason} /* A4-B (QA-04) */ />
          ) : (
            <button type="button" className="an-btn quiet" aria-haspopup="dialog" title="the results table, expanded · same rows and refs" onClick={() => setTableOpen(true)} data-expand-table>
              Expand
            </button>
          )}
        </div>
        {comparePickOpen && runId !== null ? (
          <ComparePicker actor={actor} workspaceId={snapshot?.workspace_id ?? null} alphaId={alphaId} currentRunId={runId} onPick={openCompare} onClose={() => setComparePickOpen(false)} />
        ) : null}
        {navRefusal ? (
          <div className="mono an-reason" role="alert" data-results-nav-refusal>
            not opened · {navRefusal}
          </div>
        ) : null}
        <div className="an-results-head mono" data-results-head>
          <span data-run-line>{runId ?? sessionWait ?? "no run selected"}</span>
          <select
            className={`an-lane-select ${conflict ? "conflict" : ""}`.trim()}
            aria-label="Evidence lane"
            title="lanes are never combined"
            value={lane}
            disabled={laneDisabled}
            aria-describedby={laneDisabled ? laneReasonId : undefined}
            onChange={(event) => void switchLane(event.target.value as ReadLane)}
          >
            {LANES.map((option) => (
              <option key={option} value={option}>
                {laneLabel(option)}
              </option>
            ))}
          </select>
          <span className={`an-chip ${windowFacts.known ? "teal" : "grey"}`} title="window of the admitted requested spec · fixed windows are never folds" data-window-chip>
            window: {windowFacts.chip}
          </span>
          {receiptsOf(projection.receipts, runId, lane, "series_episodes").length > 0 ? <span className="an-note">series ≤ 192 · sampled</span> : null}
        </div>
        {/* BUG-2: announced politely once context.update resolved; the words follow the new lane's readiness (a 409 included). */}
        <div className="an-status-line mono" role={memory ? undefined : "status"} data-lane-status>
          {laneSwitched ? `lane: ${LANE_WORD[lane]} · ${readinessText(view)}` : ""}
        </div>
        {laneDisabled && !lanePending ? (
          <div id={laneReasonId} className="an-reason mono" data-reason>
            Evidence lane · {runId === null ? noRunReason : contextReason}
          </div>
        ) : null}
        <div className="an-results-grid" data-results-grid>
          {rows.map((row) => (
            <div key={row.key} className="an-kv" data-result-row={row.key} data-focused={focusedRow === row.key ? "" : undefined} aria-current={focusedRow === row.key ? "true" : undefined}>
              <span className="k">{row.label}</span>
              <span className={`v ${row.absent ? "absent" : ""} ${row.conflict ? "an-bad" : ""}`.trim()} title={row.title}>
                {row.value}
              </span>
              {/* S12-A3I (A3 §13.2): the unit's reading beside the exact value, and the exact value copied as served (never the formatted one). */}
              {row.display ? (
                <span className="an-note mono" title={`formatted for reading by the published unit · the exact value is ${row.c06?.state === "PRESENT" ? row.c06.value_decimal : row.value}`} data-result-display>
                  reads {row.display}
                </span>
              ) : null}
              {row.c06?.state === "PRESENT" ? <CopyExact label={row.label} exact={row.c06.value_decimal} /> : null}
              {row.ref ? (
                <span className="an-result-ref mono" title={row.ref} data-result-ref>
                  {row.ref}
                </span>
              ) : null}
              {/* S12-P4A (QF-05-13): the metric opens its source context (Evidence Hub of the pinned run); no run / 409 hides it, the row says why. */}
              {rowOpenReason === null ? (
                <button type="button" className="an-btn quiet mono an-drawer-link" aria-label={`open source of ${row.label}`} title={`${row.label} · ${ROW_OPEN_DOES}`} onClick={() => openRowSource(row.key)} data-result-open={row.key}>
                  open ›
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    ),
    // S11-A1 (F5-22): Source from the run's Hub read; Plots are the layers this chart draws.
    source: <SurfaceRows rows={runId === null ? null : hubSourceRows(reads.hub.state === "ready" ? reads.hub.value : null)} empty={runId === null ? sessionWait ?? "no run selected · nothing to show" : reads.hub.state === "refused" ? `Evidence Hub · ${reads.hub.refusal.message}` : "Evidence Hub · reading…"} note={SOURCE_TEXT_ABSENT} data="source" />,
    plots: <SurfaceRows rows={readPlotRows({ binding, bindingRef, runId, lane, conflict, wait: sessionWait })} empty="" note="layers drawn on this chart · lanes are never combined" data="plots" />,
    console: (
      <div data-console>
        <div className="mono an-note">published log only · source has no IO</div>
        <Kv k="run" v={runId ?? sessionWait ?? "UNBOUND"} absent={runId === null} width={120} />
        <Kv k="evidence" v={sessionWait ?? readinessText(view)} absent={!readable} width={120} />
        {conflict ? <Kv k="lane" v="current-source · 409 · not readable" width={120} /> : null}
        {projection.receipts.map((entry) => (
          <Kv key={entry.key} k={entry.toolName} v={`${entry.outcome} · ${entry.receipt.operation_id}`} width={120} />
        ))}
      </div>
    ),
  };

  // S7-A2
  /* ------------------------------------------------- the S7 readout entry */
  /* S9-F12 (F12-A1-4): the lane announce hook moved above the neutral early return (hook order). */
  const observationsAffordance = memory ? findAffordance(snapshot?.available_actions, "observations.create") : null;
  const decisionsAffordance = memory ? findAffordance(snapshot?.available_actions, "decisions.create") : null;
  const assessmentsAffordance = memory ? findAffordance(snapshot?.available_actions, "assessments.create") : null; // S12-P10
  // S7-A1 · `Review decision` → 06 Next bound to this session (target `ai_native_next`, ref = session id), the decision in focus as router state (`NextEntryState`, like `VerifyEntryState`).
  const openNextDecision = (decisionId: string) => {
    // S12-P4A: through navigation.resolve (the server publishes no navigation row for ai_native_next: its row with that target is drafts.create, the local allowlist opens 06); the decision travels as history state.
    if (sessionId === null) {
      setNavRefusal("this target is not offered here");
      return;
    }
    const state: NextEntryState = { decision_id: decisionId };
    void navigateTo("ai_native_next", sessionId, { state });
  };
  // end S7-A1
  const recordActions: RecordActions | undefined = memory
    ? {
        actor,
        retractAffordance: findAffordance(snapshot?.available_actions, "records.retract"),
        onRetract: retractRecord,
        onReviewDecision: openNextDecision, // S7-A1 (was navigateTo("ai_native_next", decisionId): a decision id is not a session route)
        onOpenSource: openFindingSource, // S12-P24 (QF-05-13)
        focusedRecord: focusedRow,
        // S10-A1 (DX-295)
        acceptAffordance: findAffordance(snapshot?.available_actions, "records.accept"),
        onAccept: profileWrites.accept,
        coreAffordance: findAffordance(snapshot?.available_actions, "profile_core.approve"),
        coreWrites: profileWrites,
        // end S10-A1
      }
    : undefined;
  const lessonMemory: LessonMemory | undefined = memory
    ? {
        observationsAffordance,
        decisionsAffordance,
        // S12-P10 (A2 §9.8): the person's assessment cites this alpha's observations from the profile read above.
        assessmentsAffordance,
        observations: profile ? { items: profile.observations, complete: profile.complete } : null,
        onAssessment: (record) => {
          setLessonOpen(false);
          const line = `assessment recorded · ${record.record_id} · ${record.evidence_status} · ${record.review_status} · cites ${record.observation_ids.length} observation${record.observation_ids.length === 1 ? "" : "s"}. ${NOT_A_VERDICT}`;
          setLessonNote(line);
          announce(line, `record:${record.record_id}`);
          void client.invalidateQueries({ queryKey: profileKey });
        },
        // end S12-P10
        assessmentIds: readout?.review.output?.assessment_id ? [readout.review.output.assessment_id] : [],
        runtime: readout?.source_kind ?? null,
        onObservation: (record) => {
          setLessonOpen(false);
          const line = `Lesson saved as ${record.record_id}${record.role ? ` · ${ROLE_WORD[record.role]}` : ""}${record.run_id ? ` · relation tested_by_run → ${runLabel(record.run_id, readout?.source_kind ?? null)}` : ""}. ${NOT_A_VERDICT}`;
          setLessonNote(line);
          announce(line, `record:${record.record_id}`);
          void client.invalidateQueries({ queryKey: profileKey });
          /* A checked value enters the readout's sourced row. */
          void refetchReadout();
        },
        onDecision: (record) => {
          setLessonOpen(false);
          const line = `decision draft recorded · ${record.record_id} · ${record.decision} · ${record.state} · review it on 06 Next. ${NOT_A_VERDICT}`;
          setLessonNote(line);
          announce(line, `record:${record.record_id}`);
          void client.invalidateQueries({ queryKey: profileKey });
          /* S12-P7 (DX-333): the decisions.accept / reject target is the snapshot's newest PROPOSED decision; read it again for 06. */
          void workspace.refetchSnapshot();
        },
      }
    : undefined;
  const lessonGate = alphaId === null ? LESSON_NO_ALPHA : laneReceipts.length === 0 ? LESSON_NO_RECEIPT : observationsAffordance && !observationsAffordance.enabled ? reasonText(observationsAffordance.reason_code) : null;
  const lessonDetail = alphaId !== null && laneReceipts.length > 0 && observationsAffordance && !observationsAffordance.enabled ? observationsAffordance.reason_detail ?? null : null; // S12-P29
  const reviewsOn = flags.reviews;
  const memoryEntry =
    readout === null ? (
      <div className="an-msg" data-entry="readout">
        <div className="who">
          <span className="agent">evidence analyst</span>
          <span className="mono an-note">from the readout</span>
        </div>
        {readoutQuery.error ? (
          <StateNotice title="Readout" state={aiNativeRefusalState(toAiNativeRefusal(readoutQuery.error))} />
        ) : (
          <span className="mono an-note">reading the readout of this session…</span>
        )}
      </div>
    ) : (
      <>
        {reviewState === "FAILED_PROVIDER" ? (
          <div className="an-msg" data-entry="recover-review">
            <div className="who">
              <span className="agent">agent</span>
              <span className="an-chip grey" title={`${PROVIDER_UNAVAILABLE} · engine evidence persisted · review turn not produced · retry review, never rerun compute`}>
                {PROVIDER_UNAVAILABLE}
              </span>
              <span className="an-chip grey" title={`${REVIEW_PENDING} · run evidence persisted · the readout stays readable`}>
                {REVIEW_PENDING}
              </span>
            </div>
            <div className="txt" data-recover-text>
              {recoverText(readout)}
            </div>
          </div>
        ) : null}
        <div className="an-msg" data-entry="readout">
          <div className="who">
            <span className="agent">evidence analyst</span>
            <span className="mono an-note">from the readout</span>
          </div>
          <MemoryReadoutCard
            readout={readout}
            reviewState={reviewState ?? readout.review.state}
            rows={readoutRows(readout, { review: reviewState ?? readout.review.state, profile, run: { runId, lane, hub: reads.hub, window: reads.window, equitySample: reads.equitySample, transitions: reads.transitions } })}
            focused={focusedRow}
            onOpenSource={openFindingSource}
            lead={
              runId !== null ? (
                <>
                  <Kv k="evidence" v={readinessText(view)} absent={!readable} title={`${readinessText(view)} · evidence readiness of the pinned run and lane`} width={88} />
                  {conflict ? <Kv k="lane" v={`${view.code} · ${view.laneState ?? "lane state not published"}`} title={`${view.code} · lanes are never combined`} width={88} /> : null}
                </>
              ) : null
            }
          >
            {conflict ? (
              <button type="button" className="an-btn accent" title="switch to the readable lane · context.update" disabled={lanePending || contextReason !== null} onClick={() => void switchLane("HISTORICAL")}>
                Read historical lane
              </button>
            ) : null}
            {runId === null ? (
              <AbsentAction kind="PRECONDITION" label={CTA_LABEL} reason={noRunReason} does="no run pinned · navigation.resolve" variant="quiet" />
            ) : ctaReason ? (
              <AbsentAction kind={ctaKind} label={CTA_LABEL} reason={ctaReason} does={`${CTA_LABEL} · ${runLabel(runId, readout.source_kind)} · navigation.resolve`} variant="quiet" />
            ) : (
              <button type="button" className="an-btn quiet" title={conflict ? ctaTitle : `open the evidence of ${runLabel(runId, readout.source_kind)} · navigation.resolve`} onClick={openHub}>
                {CTA_LABEL}
              </button>
            )}
            {runId !== null ? (
              <button type="button" className="an-btn quiet" title={replayTitle(runLabel(runId, readout.source_kind)) /* S11-A1 (F5-21) */} onClick={openReplay} data-replay="card">
                Open replay
              </button>
            ) : null}
            {lessonGate ? (
              <AbsentAction kind={alphaId === null || laneReceipts.length === 0 ? "SOURCE_INVALID" : observationsAffordance && !observationsAffordance.enabled ? reasonKindOf(observationsAffordance.reason_code) : "PRECONDITION"} label="Save lesson" reason={lessonGate} does={SAVE_LESSON_TITLE} detail={lessonDetail} />
            ) : (
              <button
                type="button"
                className="an-btn accent"
                title={SAVE_LESSON_TITLE}
                aria-expanded={lessonOpen}
                onClick={() => {
                  setLessonNote(null);
                  setLessonOpen((open) => !open);
                }}
              >
                Save lesson
              </button>
            )}
            {reviewsOn ? (
              <ActionButton
                affordance={reviewAffordance}
                label={reviewReceipt !== null ? RETRY_REVIEW : reviewActionLabel(readout)}
                reasonLabel={reviewReceipt !== null ? RETRY_REVIEW : reviewActionLabel(readout)}
                localReason={reviewState === "GENERATING" ? reasonText("AI_NATIVE_REASON_REVIEW_IN_PROGRESS") : null}
                absentReason={reasonText("AI_NATIVE_REASON_FLAG_OFF")}
                does={REVIEW_REQUEST_TITLE}
                variant={reviewState === "FAILED_PROVIDER" || reviewState === "STALE" ? "primary" : "quiet"}
                pending={reviewPending}
                onClick={() => void requestReview()}
              />
            ) : providerFailed ? (
              <AbsentAction kind="NOT_ENABLED" label="Retry review" reason={RETRY_REVIEW_REASON} does="disabled · reviews.request" /* S11-B5 (F5-27) */ />
            ) : null}
          </MemoryReadoutCard>
          {reviewRefusal ? (
            <div className="an-reason mono" role="alert" data-review-refusal>
              <div>not requested · {reviewRefusal.refusal.message}</div>
              {reviewRefusal.lines.map((line) => (
                <div key={line} data-review-fact>
                  {line}
                </div>
              ))}
            </div>
          ) : null}
          {watch.refusal ? (
            <div className="an-reason mono" data-review-read-refusal>
              review state not read · {watch.refusal.message}
            </div>
          ) : null}
          {lessonOpen ? (
            <LessonForm
              alphaId={alphaId}
              runId={runId}
              sessionId={sessionId}
              lane={lane}
              receipts={laneReceipts}
              cells={citable}
              memory={lessonMemory}
              onSaved={() => undefined}
            />
          ) : null}
          {lessonNote ? (
            <div className="mono an-note" data-lesson-saved>
              {lessonNote}
            </div>
          ) : null}
          {navRefusal ? (
            <div className="mono an-reason" role="alert">
              not opened · {navRefusal}
            </div>
          ) : null}
        </div>
        {reviewState === "FAILED_PROVIDER" ? (
          <div className="an-msg" data-entry="restored">
            <div className="txt">{RELOAD_RESTORED}</div>
          </div>
        ) : null}
      </>
    );
  // end S7-A2

  /* ---------------------------------------------------------- conversation */
  const failure = projection.lastFailure;
  const entries = readEntries(projection);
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
            <span className="agent">evidence analyst</span>
          </div>
          <div className="txt">Pick a session and a run to read its evidence. Nothing reads the latest run by itself.</div>
        </div>
      ) : null}

      {memory ? memoryEntry : null}
      {!memory && runId !== null ? (
        <div className="an-msg" data-entry="readout">
          <div className="who">
            <span className="agent">evidence analyst</span>
            <span className="mono an-note">from receipts</span>
          </div>
          <div className="an-acard" data-readout-card data-readiness={view.readiness}>
            <div className="ah">
              <span className="an-chip green">Evidence finding</span>
              <span className="t">Readout · {LANE_WORD[lane]} lane</span>
              {/* S10-A1 (F5-20, spec §8.4): the chip reads `proposed`; the receipts' source moves to the `receipt` row below. */}
              <span className="an-chip an-chip-hollow" title={`${PROPOSED_CHIP} · the readout is read from receipts · nothing here is a verdict`} data-readout-proposed>
                {PROPOSED_CHIP}
              </span>
            </div>
            <div className="ab">
              <Kv k="scope" v={`${runId} · ${view.revision ?? "revision not published"} · ${LANE_WORD[lane]}`} width={72} />
              {/* S10-A1 (F5-20): the source label of the receipt the readout is read from. */}
              <Kv
                k="receipt"
                v={view.receipt ? evidenceSourceLabel(view.receipt.receipt.source_kind) : view.card ? evidenceSourceLabel(view.card.card.source_kind) : "no read yet"}
                absent={!view.receipt && !view.card}
                title="the source of the receipt this readout is read from"
                width={72}
              />
              <Kv k="evidence" v={readinessText(view)} absent={!readable} title="evidence readiness of the selected run and lane" width={72} />
              {conflict ? (
                <Kv k="lane" v={`${view.code} · ${view.laneState ?? "lane state not published"}`} title="lanes are never combined" width={72} />
              ) : null}
              <Kv k="sourced" v={sourcedText(rows, profile, runId, lane)} absent={sourcedText(rows, profile, runId, lane) === NO_SOURCED} width={72} />
              <Kv k="pair" v="INSUFFICIENT_BINDING · one run bound" absent title="comparability needs two bound runs and the experiment compiler" width={72} />
              <Kv
                k="review"
                v={`${reviewAxisText(snapshot?.axes.review ?? "NOT_REQUESTED").text}${providerFailed ? " · provider unavailable" : ""}`}
                absent
                title="review axis of the snapshot · a review never reruns QuantBT"
                width={72}
              />
              <Kv
                k="assessment"
                v={
                  latestAssessment
                    ? `${latestAssessment.evidence_status} · review ${latestAssessment.review_status}`
                    : alphaId
                      ? "no assessment recorded"
                      : "profile not read · no alpha pinned"
                }
                absent={latestAssessment === null}
                width={72}
              />
              <Kv
                k="exposure"
                v={exposurePage ? exposureSummary(exposurePage.items, exposurePage.complete) : "exposure ledger not read"}
                absent={exposurePage === null}
                title="exposure ledger · what this session delivered to the model"
                width={72}
              />
            </div>
            <div className="af">
              {conflict ? (
                <button type="button" className="an-btn accent" title="switch to the readable lane · context.update" disabled={lanePending || contextReason !== null} onClick={() => void switchLane("HISTORICAL")}>
                  Read historical lane
                </button>
              ) : null}
              {ctaReason ? (
                <AbsentAction kind={ctaKind} label={CTA_LABEL} reason={ctaReason} does={ctaTitle} variant="quiet" />
              ) : (
                <button type="button" className="an-btn quiet" title={ctaTitle} onClick={openHub}>
                  {CTA_LABEL}
                </button>
              )}
              <button type="button" className="an-btn quiet" title={replayTitle(runId) /* S11-A1 (F5-21) */} onClick={openReplay} data-replay="card">
                Open replay
              </button>
              {alphaId === null ? (
                <AbsentAction kind="SOURCE_INVALID" label="Save lesson" reason={LESSON_NO_ALPHA} does={SAVE_LESSON_TITLE} />
              ) : laneReceipts.length === 0 ? (
                <AbsentAction kind="SOURCE_INVALID" label="Save lesson" reason={LESSON_NO_RECEIPT} does={SAVE_LESSON_TITLE} />
              ) : (
                <button
                  type="button"
                  className="an-btn accent"
                  title={SAVE_LESSON_TITLE}
                  aria-expanded={lessonOpen}
                  onClick={() => {
                    setLessonNote(null);
                    setLessonOpen((open) => !open);
                  }}
                >
                  Save lesson
                </button>
              )}
              {providerFailed ? <AbsentAction kind="NOT_ENABLED" label="Retry review" reason={RETRY_REVIEW_REASON} does="disabled · reviews.request" /* S11-B5 (F5-27) */ /> : null}
            </div>
            {lessonOpen ? (
              <LessonForm
                alphaId={alphaId}
                runId={runId}
                sessionId={sessionId}
                lane={lane}
                receipts={laneReceipts}
                cells={citable}
                onSaved={(recordId) => {
                  setLessonOpen(false);
                  setLessonNote(`Lesson saved as ${recordId} · nothing on this screen is a verdict`);
                  void client.invalidateQueries({ queryKey: profileKey });
                }}
              />
            ) : null}
            {lessonNote ? (
              <div className="mono an-note" role="status" data-lesson-saved>
                {lessonNote}
              </div>
            ) : null}
            {navRefusal ? (
              <div className="mono an-reason" role="alert">
                not opened · {navRefusal}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {alphaId !== null ? (
        profileQuery.error ? (
          <div style={{ padding: "8px 12px" }}>
            <StateNotice title="Research memory" state={aiNativeRefusalState(toAiNativeRefusal(profileQuery.error))} />
          </div>
        ) : profile ? (
          <ProfileRecords profile={profile} actions={recordActions} runtime={evidenceRuntime} />
        ) : (
          <span className="mono an-note" style={{ padding: "0 12px" }}>
            reading the research memory of {alphaId}…
          </span>
        )
      ) : null}

      {entries.map((entry) => {
        if (entry.kind === "turn") return <TurnMessage key={entry.turn.key} turn={entry.turn} runtimeLabel={projection.runtimeLabel} />;
        // S12-P7 (DX-332): a question the agent asks in a 05 CHAT task is answered here, as on 01–04 and 06.
        if (entry.kind === "interaction") {
          const interaction = entry.interaction;
          return (
            <div key={interaction.interaction_id} className="an-msg" data-entry="interaction">
              <SessionInteractionCard interaction={interaction} />
            </div>
          );
        }
        if (entry.kind === "evidence") {
          return (
            <div key={entry.evidence.key} className="an-msg" data-entry="evidence">
              <div className="who">
                <span className="agent">agent · tool</span>
                <span>{time(entry.evidence.atUtcMs)}</span>
                <span className="mono an-note">research.read_evidence</span>
              </div>
              <EvidenceCard card={entry.evidence.card} />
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
        if (entry.kind === "recover" && entry.recover === "FAILED" && failure && !providerOwnsFailure(snapshot?.axes.provider, failure.payload) /* S8-A-F1: the provider card draws it */) {
          return (
            <div key="recover" className="an-msg" data-recover="failed">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip red">{failureLabel(failure.payload.code)}</span>
              </div>
              <div className="txt">{failure.payload.message_safe}</div>
              <span className="mono an-note">what ran · the evidence reads already persisted · what did not · the model turn · nothing rerun</span>
              {/* S9-F12 (F11-01): one Retry per failure; with the consent card drawn it owns the Retry and this card keeps the reason only. */}
              <RecoverRetry>
                <ActionButton
                  affordance={conversation.retryAffordance}
                  label="Retry turn"
                  reasonLabel="Retry turn"
                  localReason={retryBlockedReason(conversation.retryTurnId, failure)}
                  absentReason="the session has not offered a retry for this turn yet"
                  does="new attempt of the same turn · your message is not sent again · tool results already received are reused"
                  variant="accent"
                  pending={conversation.sending}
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

      {conversation.actionRefusal ? (
        <div className="an-banner" role="alert">
          <span className="an-chip red">{conversation.actionRefusal.state}</span>
          <span>{conversation.actionRefusal.message}</span>
        </div>
      ) : null}
      {memory ? (
        <div className="an-line">
          <button type="button" className="an-btn quiet" title={`${NEXT_LINE} · navigation.resolve · ai_native_next · nothing reruns`} onClick={() => void navigateTo("ai_native_next", sessionId)} data-next-line>
            {NEXT_LINE}
          </button>
        </div>
      ) : (
        <div className="an-line">{NEXT_LINE}</div>
      )}
    </>
  );

  /* -------------------------------------------------------------- activity */
  const selectedTask = snapshot?.selected.task_id ?? null;
  const controlAffordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", selectedTask) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;
  const branchGate = navigationState(snapshot?.available_actions, "ai_native_next");
  const controls: RowControl[] = [
    {
      name: "Stop agent",
      label: "Stop agent",
      state: actionState(controlAffordance, sessionId === null ? reasonText("AI_NATIVE_REASON_NO_SESSION") : "agent idle", null, { absentKind: "PRECONDITION" }),
      variant: "quiet",
      actionId: "tasks.control",
      does: "stops the next model / tool turn · never cancels a QuantBT run",
      onClick: () => void conversation.control("STOP"),
    },
    ...taskControls.rows, // S12-P4B (QF-SH-06…08): Pause / Steer / Resume through tasks.control
    // S12-P4A (QF-SH-09): Branch opens 06 Next on this session (branches.create runs there) through navigation.resolve.
    {
      name: "Branch",
      label: "Branch",
      state: sessionId === null ? blocked(BRANCH_NO_SESSION, "PRECONDITION") : branchGate.enabled ? { enabled: true, reason: null, detail: null } : blocked(branchGate.reason ?? "not offered", reasonKindOf(branchGate.reasonCode)),
      variant: "quiet",
      actionId: "navigation.resolve",
      does: BRANCH_OPENS,
      onClick: () => void navigateTo("ai_native_next", sessionId),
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
        {/* S12-P4A (QF-05-20): cancel lives on Run Progress; this opens it for the pinned run (the server's run_progress row gates it). */}
        {runId === null ? (
          <AbsentAction kind="PRECONDITION" label="Open Run Progress" reason={`${noRunReason} · cancel run lives on Run Progress`} does={CANCEL_ON_PROGRESS} variant="quiet" />
        ) : !progressGate.enabled ? (
          <AbsentAction kind={reasonKindOf(progressGate.reasonCode)} label="Open Run Progress" reason={progressGate.reason ?? "not offered"} does={CANCEL_ON_PROGRESS} variant="quiet" detail={progressGate.detail} />
        ) : (
          <button type="button" className="an-btn quiet" style={{ alignSelf: "flex-start" }} title={CANCEL_ON_PROGRESS} onClick={() => void navigateTo("run_progress", runId)} data-open-run-progress>
            Open Run Progress
          </button>
        )}
        <button
          type="button"
          className="an-btn quiet mono"
          style={{ alignSelf: "flex-start" }}
          title="receipts and audit · what was called, approved and persisted"
          onClick={() => setDetailsOpen(true)}
        >
          Receipts ›
        </button>
      </div>
      {conversation.activityState.state !== "available" && conversation.activityState.state !== "empty" ? (
        <StateNotice title="Activity" state={conversation.activityState} />
      ) : null}
      {/* S7-A2 (DX-136): with the readout on, the one live region below speaks; the Activity list is not live. */}
      <div aria-live={memory ? undefined : "polite"} data-activity-list>
        {projection.activity.map((row) => (
          <div key={row.sequence} className="an-activity-row">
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
        {projection.activity.length === 0 ? (
          <div className="an-activity-row">
            <span className="an-chip gold">waiting for input</span>
            <span className="mono" style={{ fontSize: 10.5 }}>
              {runId ? `${runId} · ${LANE_WORD[lane]} lane · nothing read yet` : sessionWait ?? "no run selected"}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );

  /* --------------------------------------------------------------- context */
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      <Kv k="run" v={runId ?? noRunReason} absent={runId === null} width={64} />
      <Kv
        k="lane"
        v={conflict ? `current-source · 409 ${view.laneState ?? ""}`.trim() : LANE_WORD[lane]}
        title="the lane this view reads · a UI_SELECTION pin of the session context"
        width={64}
      />
      <Kv k="evidence" v={sessionWait ?? readinessText(view)} absent={!readable} title="evidence readiness of the selected run and lane" width={64} />
      <Kv k="alpha" v={alphaId ?? sessionWait ?? "UNBOUND · no alpha pinned"} absent={alphaId === null} width={64} />
      <Kv
        k="profile"
        v={profile ? profile.profile_revision ?? "no accepted decision yet" : alphaId ? "not read yet" : sessionWait ?? "no alpha pinned"}
        absent={profile?.profile_revision == null}
        title="profile revision · the latest accepted decision's revision"
        width={64}
      />
      {/* S10-A1 (BR-84): the approved core idea and invariants, when the server publishes the profile `core`. */}
      {profile?.core !== undefined ? (
        <>
          <Kv k="core idea" v={coreIdeaText(profile.core).v} absent={coreIdeaText(profile.core).absent} width={64} />
          {invariantTexts(profile.core).map((row, index) => (
            <Kv key={`inv-${index}`} k="invariant" v={row.v} absent={row.absent} width={64} />
          ))}
        </>
      ) : null}
      {snapshot && sessionId ? (
        <ModelUsage actor={actor} workspaceKey={workspaceKey} sessionId={sessionId} summary={snapshot.usage_summary} revision={snapshot.snapshot_revision} />
      ) : (
        <Kv k="model" v={usageLine(null).value} absent width={64} />
      )}
      <Kv
        k="exposure"
        v={exposurePage ? exposureSummary(exposurePage.items, exposurePage.complete) : sessionId ? "not read yet" : "no session yet"}
        absent={exposurePage === null || exposurePage.items.length === 0}
        title="exposure ledger · what this session delivered to the model"
        width={64}
      />
      {exposuresQuery.error ? <StateNotice title="Exposure ledger" state={aiNativeRefusalState(toAiNativeRefusal(exposuresQuery.error))} /> : null}
      {exposurePage ? <ExposureRows rows={exposurePage.items} /> : null}
      <ProviderContext width={64} /* S8-A1 */ />
      <button
        type="button"
        className="an-btn quiet mono"
        style={{ marginTop: 8 }}
        title="binding details · receipts, exposure"
        onClick={() => setDetailsOpen(true)}
      >
        Details ›
      </button>
    </div>
  );

  /* -------------------------------------------------------------- composer */
  // S10-A1 (F5-23): the 01 chips on 05 too; each is offered only when the session pins what it names, else disabled with its reason.
  const marketPin = pinnedMarketOf(pins);
  const sourcePin = sourceRefOf(pins);
  const chips: ComposerChip[] = [
    { label: "@chart", title: () => (marketPin ? `@chart → ${marketPin} · the pinned market context` : `@chart · ${sessionWait ?? "UNBOUND · no market context pinned in this session"}`), on: () => marketPin !== null, offered: () => marketPin !== null },
    { label: "@source", title: () => (sourcePin ? `@source → ${sourcePin} · the pinned source` : `@source · ${sessionWait ?? "UNBOUND · no source pinned in this session"}`), on: () => sourcePin !== null, offered: () => sourcePin !== null },
    { label: "@indicator", title: () => "@indicator · not offered on 05 · indicators are read on 02", on: () => false, offered: () => false },
    { label: "@selected-range", title: () => "@selected-range · no chart selection on 05", on: () => false, offered: () => false },
    // end S10-A1
    {
      label: "@run",
      title: () => (runId ? `@run → ${runId} · lane ${LANE_WORD[lane]} · ${readinessText(view)}` : `@run · ${noRunReason}`),
      on: () => runId !== null,
    },
    { label: "@window", title: () => "@window · not read in this session · fixed windows are never folds", on: () => false },
    {
      label: "@hypothesis",
      title: () => (latestAssessment ? `@hypothesis → ${latestAssessment.record_id} · review · ${latestAssessment.review_status} · assessment ${latestAssessment.evidence_status}` : "@hypothesis · no assessment recorded"),
      on: () => latestAssessment !== null,
    },
    { label: "@experiment", title: () => `@experiment · ${NO_EXPERIMENT}`, on: () => false },
  ];
  // S11-F1 (05 Compare with baseline): the readout's own scope; one GET; the answer opens the dialog and says one line.
  const compareBaseline = async () => {
    if (sessionId === null) return;
    setBaselinePending(true);
    setBaselineRefusal(null);
    try {
      const answer = await memoryApi.baselineComparability(sessionId, { experimentId: readout?.scope.experiment_id ?? null, nodeId: readout?.scope.node_id ?? null });
      if (answer === NOT_MODIFIED) return;
      setBaseline(answer.body);
      announce(baselineLine(answer.body));
    } catch (error) {
      const refused = toAiNativeRefusal(error);
      const line = `${refused.code ? `${refused.code} · ` : ""}${refused.message}`;
      setBaselineRefusal(line);
      announce(`baseline comparability · not read · ${line}`); // the popover closes on the pick; the row keeps the reason for the next open
    } finally {
      setBaselinePending(false);
    }
  };
  const actions = (
    <ActionsList
      sessionId={sessionId} /* S11-A1 */
      compare={memory ? { pending: baselinePending, refusal: baselineRefusal, onCompare: () => void compareBaseline() } : null /* S11-F1 */}
      readable={readable}
      verify={verify /* S12-P24 (QF-05-16) */}
      onVerify={() => void (verify.binding && navigateTo("new_run", null, { binding: verify.binding }))}
      onLesson={(memory ? lessonGate === null && readout !== null /* S12-P4A (QF-05-06): the form lives in the readout card */ : alphaId !== null && laneReceipts.length > 0) ? () => setLessonOpen(true) : null}
      lessonReason={memory ? lessonGate ?? (readout === null ? LESSON_READOUT_PENDING : null) : alphaId === null ? LESSON_NO_ALPHA : laneReceipts.length === 0 ? LESSON_NO_RECEIPT : null}
      lessonDetail={memory ? lessonDetail : null}
      lessonKind={memory && lessonGate === null && readout === null ? "SOURCE_INVALID" : alphaId === null || laneReceipts.length === 0 ? "SOURCE_INVALID" : observationsAffordance && !observationsAffordance.enabled ? reasonKindOf(observationsAffordance.reason_code) : "PRECONDITION"}
      prepare={
        memory
          ? {
              enabled: canPrepare,
              pending: preparing,
              reasons: batchClosedReason === null ? prepareReasons(readout, readable) : { ...prepareReasons(readout, readable), batch: batchClosedReason },
              refusal: prepareRefusal,
              onTest: () => void prepare("test"),
              onProbe: () => void prepare("probe"),
              runBatch: batchOffered ? { pending: batchRunning, onRun: () => void runBatch() } : null, // S10-A1 (F10-02)
            }
          : /* S11-B5 (F5-27): readout off · the probe row only, through experiments.prepare */ {
              enabled: plainPrepareReason === null,
              testEnabled: false,
              pending: preparing,
              reasons: { test: PREPARE_REASON, probe: plainPrepareReason ?? "", batch: PREPARE_REASON },
              probeDetail: plainPrepare && !plainPrepare.enabled ? plainPrepare.reason_detail ?? null : null,
              refusal: prepareRefusal,
              onTest: () => undefined,
              onProbe: () => void preparePlain(),
              runBatch: null,
            }
      }
    />
  );

  return (
    <AiNativeShell
      screenTitle="Read Results"
      screenId="05 Read Results"
      currentStep="05"
      activity={activity}
      selectedWork={runId ? `selected · ${runId} · ${LANE_WORD[lane]}` : "selected · nothing"}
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
      dockStatus={sessionWait ?? dockStatusText(view, runStatus)}
      dockTabs={DOCK_TABS}
      dockLead={null}
      initialDockTab="results"
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={<Composer controlAffordance={controlAffordance} chips={chips} placeholder="Ask about this run's evidence…" actions={actions} />}
      footerLeft={
        snapshot
          ? `snapshot ${snapshot.snapshot_revision} · cursor ${snapshot.event_cursor} · as_of ${iso(snapshot.observed_at_utc_ms)}`
          : sessionId
            ? `session ${sessionId} · snapshot not read yet`
            : "no session yet · evidence UNBOUND · nothing is created until you send"
      }
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      announce={memory ? setLiveText : undefined} /* S8-A-F1: the readout's region when it exists; otherwise the shell's provider region */
      overlay={
        <>
          {/* S7-A2 (DX-136): one always-mounted polite live region while the readout is on. */}
          {memory ? (
            <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region>
              {liveText}
            </div>
          ) : null}
          {detailsOpen ? (
          <Drawer label="Details" title={`Details · ${runId ?? sessionWait ?? "no run selected"}`} onClose={() => setDetailsOpen(false)}>
            <DetailsBody
              runId={runId}
              alphaId={alphaId}
              lane={lane}
              view={view}
              receipts={projection.receipts}
              exposures={exposurePage?.items ?? null}
              onOpenHub={(ref) => void navigateTo("evidence_hub", ref)}
              source={sourceRefOf(pins)}
              versionBinding={verify.binding}
              data={sessionWait ? { text: sessionWait, absent: true } : dataText(reads.hub)}
              sessionWait={sessionWait}
              clock={windowFacts.known ? windowFacts.band : `window ${windowFacts.chip}`}
              exposureLine={exposurePage ? exposureSummary(exposurePage.items, exposurePage.complete) : null}
              activity={projection.activity}
              usage={snapshot ? usageLine(snapshot.usage_summary) : null}
            />
          </Drawer>
          ) : null}
          {/* S11-F1 (05 Compare with baseline): the comparability read's answer. */}
          {baseline ? <BaselineDrawer body={baseline} runtime={evidenceRuntime} onClose={() => setBaseline(null)} /> : null}
          {/* S11-A1 (F5-22): Expand of the results table: the same rows, refs and titles, in a dialog. */}
          {tableOpen ? (
            <Drawer label="Results table" title={`Results · ${runId ?? sessionWait ?? "no run selected"} · ${LANE_WORD[lane]}`} onClose={() => setTableOpen(false)}>
              <table className="an-results-table mono" data-results-table>
                <thead>
                  <tr>
                    <th scope="col">field</th>
                    <th scope="col">value</th>
                    <th scope="col">ref</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key} data-results-table-row={row.key}>
                      <th scope="row">{row.label}</th>
                      <td className={row.absent ? "an-absent" : undefined} title={row.title}>
                        {row.value}
                      </td>
                      <td>{row.ref ?? "no ref"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Drawer>
          ) : null}
        </>
      }
    />
  );
}

/** S11-A1 (F5-22): one dock tab of data-backed rows (05 Source, Plots); `null` rows → the typed reason. */
function SurfaceRows({ rows, empty, note, data }: { rows: readonly SurfaceRow[] | null; empty: string; note: string; data: string }) {
  return (
    <div data-surface={data}>
      <div className="mono an-note">{note}</div>
      {rows === null ? (
        <div className="mono an-absent">{empty}</div>
      ) : (
        rows.map((row) => <Kv key={row.key} k={row.key} v={row.value} absent={row.absent} title={row.title} width={120} />)
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- parts */

// S7-A2
/** The readout is read with the server's own selection: no explicit experiment, node or run. */
const SERVER_SCOPE = { experimentId: null, nodeId: null, runId: null } as const;

/**
 * The latest review attempt, polled with its ETag while GENERATING (S5
 * backoff: 2 s doubling to 10 s); the loop stops on the first terminal
 * answer (READY, FAILED_PROVIDER, STALE) or on a refusal that is not
 * retryable, and calls `onTerminal` once. A 304 keeps the held attempt.
 */
function useReviewWatch(reviewId: string | null, onTerminal: () => void): { attempt: AiNativeReviewAttempt | null; refusal: AiNativeRefusal | null } {
  const [attempt, setAttempt] = useState<AiNativeReviewAttempt | null>(null);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const terminal = useRef(onTerminal);
  terminal.current = onTerminal;
  useEffect(() => {
    if (reviewId === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = VERIFY_TIMING.pollFirstMs;
    let etag: string | null = null;
    let held: AiNativeReviewAttempt | null = null;
    setAttempt(null);
    setRefusal(null);
    const tick = async () => {
      try {
        const answer = await memoryApi.review(reviewId, { etag });
        if (cancelled) return;
        if (answer !== NOT_MODIFIED) {
          held = answer.body;
          etag = answer.etag;
          setAttempt(answer.body);
        }
        if (held !== null && isTerminalReview(held.state)) {
          terminal.current();
          return;
        }
      } catch (error) {
        if (cancelled) return;
        const refused = toAiNativeRefusal(error);
        setRefusal(refused);
        if (!refused.mayRetry) return;
      }
      delay = Math.min(delay * 2, VERIFY_TIMING.pollMaxMs);
      timer = setTimeout(() => void tick(), delay);
    };
    timer = setTimeout(() => void tick(), delay);
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [reviewId]);
  return { attempt, refusal };
}

/** What the S7 `Save lesson` form needs from the screen (readout flag on). */
interface LessonMemory {
  observationsAffordance: ActionAffordance | null;
  decisionsAffordance: ActionAffordance | null;
  /** The assessment the review produced, cited by a decision draft when present. */
  assessmentIds: string[];
  runtime: string | null;
  onObservation: (record: AiNativeObservation) => void;
  onDecision: (record: AiNativeDecision) => void;
  // S12-P10 (A2 §9.8)
  assessmentsAffordance: ActionAffordance | null;
  /** This alpha's observations as the profile answered (null while it is read); an assessment cites them by id. */
  observations: { items: readonly AiNativeObservation[]; complete: boolean } | null;
  onAssessment: (record: AiNativeAssessment) => void;
  // end S12-P10
}

/** The three `experiments.prepare` rows of the Actions popover. */
interface PrepareRows {
  enabled: boolean;
  pending: boolean;
  reasons: { test: string; probe: string; batch: string };
  /** S12-P29: the server's detail when `reasons.probe` is its closed row. */
  probeDetail?: string | null;
  refusal: string | null;
  onTest: () => void;
  onProbe: () => void;
  /** S11-B5 (F5-27): the `Test this claim` row's own gate (absent: `enabled`); it needs the readout's question. */
  testEnabled?: boolean;
  /** S10-A1 (F10-02): `Run this batch` through route 12 when the snapshot offers `experiments.dispatch_remaining` for this scope's plan; null otherwise. */
  runBatch?: { pending: boolean; onRun: () => void } | null;
}

/** `[SUY RA]` S10-A1 (F10-02): the enabled `Run this batch` title. */
const RUN_BATCH_TITLE = "experiments.dispatch_remaining · sends the next node of this batch · 202 · dispatch intent · not a run · opens 04 Verify";

/** `[SUY RA]` the enabled prepare rows' title. */
const PREPARE_TITLE = "experiments.prepare · opens 04 Verify with a new experiment · approval on 04 · nothing runs here";

/** After a lane switch, says the new lane and its readiness once, when the snapshot pins it (S7 live region). */
function useLaneAnnounce(memory: boolean, target: ReadLane | null, lane: ReadLane, line: string, announce: (line: string) => void, done: () => void) {
  useEffect(() => {
    if (!memory || target === null || lane !== target) return;
    announce(line);
    done();
  }, [announce, done, lane, line, memory, target]);
}

/** The S7 readout card (`S05:53-64`): head chips, the pinned run's evidence rows, every readout row, the actions. */
function MemoryReadoutCard({
  readout,
  reviewState,
  rows,
  focused,
  onOpenSource,
  lead,
  children,
}: {
  readout: AiNativeReadout;
  reviewState: AiNativeReviewState;
  rows: readonly ReadoutRow[];
  /** S12-P24 (QF-05-13): the finding a source click left from, marked on Back. */
  focused: string | null;
  onOpenSource: (recordId: string, runId: string, evidenceRef?: string | null) => void;
  lead: ReactNode;
  children: ReactNode;
}) {
  const head = readoutHead(readout);
  const chip = REVIEW_CHIP[reviewState] ?? { label: reviewAxisText(reviewState).text, tone: "grey" as const }; // S10-A1 (F13-03): never the raw value
  return (
    <div className="an-acard" data-readout-card data-memory-readout data-review-state={reviewState}>
      <div className="ah">
        <span className="an-chip green">{head.kind}</span>
        <span className="t mono">{head.title}</span>
        <span className="an-chip an-chip-hollow" title={`${PROPOSED_CHIP} · a readout is derived from persisted rows · nothing here is a verdict`} data-readout-proposed>
          {PROPOSED_CHIP}
        </span>
        {reviewState === "WAITING_EVIDENCE" ? (
          <span className="an-chip gold" title="WAITING_EVIDENCE · the review waits for published evidence">
            WAITING_EVIDENCE
          </span>
        ) : null}
        <span className={`an-chip ${chip.tone}`} title={`${chip.label} · review axis of this scope · a review never reruns QuantBT`} data-review-chip>
          {chip.label}
        </span>
      </div>
      <div className="ab">
        {lead}
        {rows.map((item) => (
          <div key={item.key} className="an-kv" data-readout-row={item.key}>
            <span className="k" style={{ width: 88 }}>
              {item.label}
              {/* S7-A-F1 (a): the contract's `prose: "UNVERIFIED"` verbatim beside the label. */}
              {item.prose ? (
                <span className="an-prose mono" data-prose-unverified>
                  {item.label ? " " : ""}
                  {PROSE_UNVERIFIED}
                </span>
              ) : null}
            </span>
            <span className={`v ${item.absent ? "absent" : ""}`.trim()} title={item.title}>
              {item.value}
              {item.prose ? (
                <span className="an-prose mono" data-prose>
                  {" "}
                  · {AGENT_TEXT}
                </span>
              ) : null}
            </span>
            {/* S12-P24 (QF-05-13): each cited finding opens its run's source context; the value text stays the server's. */}
            {item.sources?.map((source) => (
              <button
                key={source.record_id}
                type="button"
                className="an-btn quiet mono an-drawer-link"
                aria-label={`open source of ${source.record_id}`}
                title={`${source.record_id} · cites ${source.run_id} · ${FINDING_OPEN_DOES}${parseEvidenceRef(source.evidence_ref) ? ` · at ${source.evidence_ref}` : ` · ${NO_METRIC_LOCATOR}`}`}
                data-locator={parseEvidenceRef(source.evidence_ref) ? source.evidence_ref : "NONE"}
                aria-current={focused === source.record_id ? "true" : undefined}
                data-focused={focused === source.record_id ? "" : undefined}
                onClick={() => onOpenSource(source.record_id, source.run_id, source.evidence_ref)}
                data-readout-source={source.record_id}
              >
                open ›
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="af">{children}</div>
    </div>
  );
}
// end S7-A2

const NO_SOURCED = "no sourced value in this session";

/** The binding `source` row: the pinned alpha version, draft or alpha ref, verbatim (D4). */
function sourceRefOf(pins: readonly ContextRef[]): string | null {
  for (const kind of ["ALPHA_VERSION", "DRAFT", "ALPHA"] as const) {
    const ref = pins.find((pin) => pin.ref_kind === kind);
    if (ref) return `${kind} ${ref.ref}`;
  }
  return null;
}

/** The binding `data` row: the Hub's `core.data` fields verbatim, a null as its typed absence (D4). */
function dataText(slot: ReadSlot<EvidenceHub>): { text: string; absent: boolean } {
  if (slot.state === "idle") return { text: "UNBOUND · no run selected", absent: true };
  if (slot.state === "loading") return { text: "reading the Evidence Hub", absent: true };
  if (slot.state === "refused") return { text: "Evidence Hub not readable", absent: true };
  const { dataset_id, symbol, timeframe } = slot.value.core.data;
  return {
    text: `${dataset_id ?? "dataset not published"} · ${symbol ?? "symbol not published"} · ${timeframe ?? "timeframe not published"}`,
    absent: dataset_id === null && symbol === null && timeframe === null,
  };
}

/** The window chip and band from the admitted requested spec (`walkForwardOf`, else the fixed windows), field by field, or a typed absence. */
function windowText(slot: ReadSlot<RunWindow>, runId: string | null): { chip: string; band: string; known: boolean } {
  if (runId === null) return { chip: "UNBOUND", band: "UNBOUND", known: false };
  if (slot.state === "loading" || slot.state === "idle") return { chip: "reading the requested spec", band: "reading the requested spec", known: false };
  if (slot.state === "refused") return { chip: "requested spec not readable", band: "requested spec not readable", known: false };
  const { windowMode, protocol, start, endExclusive, fixed } = slot.value;
  // S12-P7 (DX-335, walk-through #28): no walk_forward block but IS / OOS / holdout published (`three_window_decay`): those windows, verbatim.
  if ((start === null || endExclusive === null) && fixed !== null) {
    const windows = `IS ${fixed.is.start} → ${fixed.is.endExclusive} · OOS ${fixed.oos.start} → ${fixed.oos.endExclusive} · holdout ${fixed.holdout.start} → ${fixed.holdout.endExclusive}`;
    return { chip: `${protocol ?? "fixed windows"} · ${windows} · end exclusive`, band: `${windows} · end exclusive · declared`, known: true };
  }
  if (start === null || endExclusive === null) return { chip: "not published in the requested spec", band: "not published in the requested spec", known: false };
  const kind = windowMode ?? protocol ?? "declared";
  return { chip: `${kind} · ${start} → ${endExclusive} exclusive`, band: `${start} → ${endExclusive} exclusive · declared`, known: true };
}

/** The readout's `sourced` row: the PRESENT C06 cells of the evidence read, else those the profile recorded, verbatim. */
function sourcedText(rows: readonly ResultRow[], profile: AiNativeAlphaProfile | null, runId: string, lane: ReadLane): string {
  const read = presentCells(rows);
  if (read.length > 0) return read.map((row) => `${row.label} · ${row.value}`).join(" | ");
  const present = (profile?.observations ?? []).filter(
    (record) => record.run_id === runId && record.value?.state === "PRESENT" && (record.scope.lane ?? "HISTORICAL") === lane,
  );
  return present.length > 0 ? present.map((record) => (record.value ? c06Text(record.value) : "")).join(" | ") : NO_SOURCED;
}

type ReadEntry = ReturnType<typeof conversationEntries>[number] | { kind: "receipt"; order: number; receipt: ReceiptEntry };

/** The conversation with receipt cards placed at their sequence (01 draws no receipts; 05 does). */
function readEntries(projection: ConversationProjection): ReadEntry[] {
  const entries: ReadEntry[] = [...conversationEntries(projection)];
  for (const receipt of projection.receipts) entries.push({ kind: "receipt", order: receipt.sequence, receipt });
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => left.entry.order - right.entry.order || left.index - right.index)
    .map(({ entry }) => entry);
}

function useSessionListItems(actor: string, enabled: boolean) {
  const list = useSessionList(actor, { enabled });
  return { items: list.data?.body.items ?? null, error: list.error, coverage: list.data?.body.coverage ?? null };
}

/** Cold entry (spec 05 §9): pick the session whose evidence to read. Never the latest by itself. */
/**
 * S12-P4A (QF-05-05): the second run of `Open in Compare`. The list is the Run Library's own page (its ACL is the server's); the
 * pinned run is not offered; a pick opens Research Compare in pair mode. Nothing is computed here.
 * S12-P11: Research Compare is alpha-scoped (a run of another alpha answers 404 RESEARCH_COMPARE_NOT_FOUND), so the page read is the
 * published list filtered to the pinned alpha's completed runs (the 04 reuse read, `reuseCandidateQuery`), not the whole workspace.
 */
export const COMPARE_PICK_LIMIT = 20;
function ComparePicker({ actor, workspaceId, alphaId, currentRunId, onPick, onClose }: { actor: string; workspaceId: string | null; alphaId: string | null;
  currentRunId: string; onPick: (runId: string) => void; onClose: () => void }) {
  const reads = useReuseCandidates(actor, workspaceId, alphaId === null ? [] : [alphaId], alphaId !== null);
  const read = alphaId === null ? null : reads.get(alphaId) ?? null;
  const rows: RunLibraryItem[] = (read?.items ?? []).filter((item) => item.run_id !== currentRunId).slice(0, COMPARE_PICK_LIMIT);
  return (
    <div className="an-card an-run-card" role="group" aria-label="Compare with" data-compare-picker>
      <div className="an-card-head" style={{ alignItems: "center" }}>
        <span className="an-lbl">Compare {currentRunId} with</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="an-btn quiet" onClick={onClose}>
          Close
        </button>
      </div>
      {read !== null && read.state === "answered" ? (
        rows.length > 0 ? (
          <>
          <span className="mono an-note" data-compare-scope>
            completed runs of {alphaId}
            {read.more ? ` · first ${read.items.length} listed` : ""}
          </span>
          <div role="list" aria-label="Runs to compare">
            {rows.map((item) => (
              <div key={item.run_id} role="listitem" className="an-refine-pick-row" data-compare-run={item.run_id}>
                <span className="mono">{item.run_id}</span>
                <ResolveLink target={runOpenTarget(item)} targetRef={item.run_id} className="an-btn quiet mono an-drawer-link" aria-label={`open run ${item.run_id}`} title={`opens ${item.run_id} in QuantBT · pins nothing`} data-compare-open={item.run_id}>
                  open ›
                </ResolveLink>
                {item.display_label ? <span className="mono an-note">{item.display_label}</span> : null}
                <span className="mono an-note">{item.status}</span>
                <button type="button" className="an-btn quiet" title={`${COMPARE_PICK_DOES} · ${currentRunId} vs ${item.run_id}`} onClick={() => onPick(item.run_id)}>
                  Compare with this run
                </button>
              </div>
            ))}
          </div>
          </>
        ) : (
          <span className="mono an-absent" data-compare-empty>
            no other completed run of {alphaId} · Compare needs two runs of one alpha
          </span>
        )
      ) : (
        <span className="mono an-reason" data-compare-read>
          {reuseCandidateNote(read, alphaId)}
        </span>
      )}
    </div>
  );
}

function SessionPicker({ sessions }: { sessions: ReturnType<typeof useSessionListItems> }) {
  const go = useResolveNavigation(); // S12-P4A (QF-05-22): the pick opens 05 on that session through navigation.resolve
  return (
    <div className="an-card an-run-card" data-session-picker>
      <div className="an-card-head">
        <span className="an-card-title">Choose a session</span>
        <span className="an-chip grey">evidence UNBOUND</span>
      </div>
      {sessions.error ? (
        <StateNotice title="Sessions" state={aiNativeRefusalState(toAiNativeRefusal(sessions.error))} />
      ) : sessions.items === null ? (
        <span className="mono an-note">reading your sessions…</span>
      ) : sessions.items.length === 0 ? (
        <span className="mono an-absent">no session yet · ask a question below to start one</span>
      ) : (
        <ul className="an-session-pick">
          {sessions.items.map((item) => (
            <li key={item.session_id}>
              <button type="button" className="an-btn quiet mono" title={`read the evidence of session ${item.session_id} · ${readResultsPath(item.session_id)}`} onClick={() => void go("ai_native_read", item.session_id)} data-session-pick={item.session_id}>
                {item.session_id}
              </button>
              <span className="an-note">{item.title ?? "untitled"}</span>
            </li>
          ))}
        </ul>
      )}
      {sessions.coverage === "PARTIAL" ? <span className="mono an-note">first page only · older sessions on the Loop Map</span> : null}
    </div>
  );
}

/** The `Save lesson` form (DX-83, F-01): assertion, optional method, optionally one dock cell to cite; refs are the card's receipts. */
function LessonForm({
  alphaId,
  runId,
  sessionId,
  lane,
  receipts,
  cells,
  onSaved,
  memory,
}: {
  alphaId: string | null;
  runId: string | null;
  sessionId: string | null;
  lane: ReadLane;
  receipts: readonly ReceiptEntry[];
  /** The dock's metric cells: their C06 value as read, or null when not read. */
  cells: readonly ResultRow[];
  onSaved: (recordId: string) => void;
  /** S7-A2: role, decision draft and the server's value-check refusals (readout flag on). Absent → the S2 form. */
  memory?: LessonMemory;
}) {
  const [assertion, setAssertion] = useState("");
  const [method, setMethod] = useState("");
  const [cellKey, setCellKey] = useState("");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const [saving, setSaving] = useState(false);
  /* One key per form: a resend after a dropped answer replays the stored record, never a second one. */
  const [idempotencyKey] = useState(newClientKey);
  const blockedId = useId();
  const decisionReasonId = useId(); // S12-P4A
  // S7-A2
  const [recordAs, setRecordAs] = useState<"observation" | "decision" | "assessment">("observation"); // S12-P10: + assessment
  const [role, setRole] = useState<AiNativeObservationRole>("FINDING");
  const [decisionKind, setDecisionKind] = useState<AiNativeDecisionKind>("CONTINUE");
  const [refusalFacts, setRefusalFacts] = useState<string | null>(null);
  const intentKeys = useIntentKeys();
  // S12-P10 (A2 §9.8): the assessment fields, all typed or checked by the person (no status, rival or citation is defaulted).
  const [hypothesis, setHypothesis] = useState("");
  const [rivals, setRivals] = useState("");
  const [cited, setCited] = useState<readonly string[]>([]);
  const [evidenceStatus, setEvidenceStatus] = useState<AiNativeAssessmentEvidenceStatus | "">("");
  const [reasoning, setReasoning] = useState("");
  const [assessmentRefusal, setAssessmentRefusal] = useState<string | null>(null);
  const assessmentReasonId = useId();
  const assessmentNeedsId = useId();
  const assessmentRuleId = useId();
  const citeId = useId();
  // end S12-P10

  /* S7 path: one key per body (a resend of the same body replays; a changed body is a new intent); the server's check refusal is shown with its facts. */
  const saveMemory = async (lesson: LessonMemory) => {
    setRefusal(null);
    setRefusalFacts(null);
    setAssessmentRefusal(null); // S12-P10
    // S12-P10 (A2 §9.8, QF-BE-11): one POST assessments per body; the server's refusal is shown verbatim (code + its sentence).
    if (recordAs === "assessment") {
      const built = buildAssessment({ alphaId, hypothesis, rivals, observationIds: cited, status: evidenceStatus, reasoning, lane, refs: profileRefsOf(receipts) });
      if (built.kind === "blocked") {
        setBlocked(built.reason);
        return;
      }
      setBlocked(null);
      const intent = `assessment:${JSON.stringify(built.body)}`;
      setSaving(true);
      try {
        const recorded = await memoryApi.createAssessment({ ...built.body, idempotency_key: intentKeys.keyFor(intent) });
        intentKeys.settle(intent);
        lesson.onAssessment(recorded);
      } catch (error) {
        if (!isTransit(error)) intentKeys.settle(intent);
        const refused = toAiNativeRefusal(error);
        setAssessmentRefusal([refused.code, refused.detail ?? refused.message, refused.requestId ? `request_id ${refused.requestId}` : null].filter(Boolean).join(" · "));
      } finally {
        setSaving(false);
      }
      return;
    }
    if (recordAs === "decision") {
      const built = buildDecision({ alphaId, kind: decisionKind, rationale: assertion, refs: profileRefsOf(receipts), assessmentIds: lesson.assessmentIds });
      if (built.kind === "blocked") {
        setBlocked(built.reason);
        return;
      }
      setBlocked(null);
      const intent = `decision:${JSON.stringify(built.body)}`;
      setSaving(true);
      try {
        const recorded = await memoryApi.createDecision({ ...built.body, idempotency_key: intentKeys.keyFor(intent) });
        intentKeys.settle(intent);
        lesson.onDecision(recorded);
      } catch (error) {
        if (!isTransit(error)) intentKeys.settle(intent);
        setRefusal(toAiNativeRefusal(error));
        setRefusalFacts(findingFacts(memoryDetails(error)));
      } finally {
        setSaving(false);
      }
      return;
    }
    const cell = cells.find((row) => row.key === cellKey) ?? null;
    const built = buildLesson({ alphaId, runId, sessionId, lane, assertion, method, cell: cell ? { label: cell.label, c06: cell.c06 ?? null } : null, receipts });
    if (built.kind === "blocked") {
      setBlocked(built.reason);
      return;
    }
    setBlocked(null);
    const body = { ...built.body, role };
    const intent = `observation:${JSON.stringify(body)}`;
    setSaving(true);
    try {
      const recorded = await memoryApi.createObservation({ ...body, idempotency_key: intentKeys.keyFor(intent) });
      intentKeys.settle(intent);
      lesson.onObservation(recorded);
    } catch (error) {
      if (!isTransit(error)) intentKeys.settle(intent);
      setRefusal(toAiNativeRefusal(error));
      setRefusalFacts(findingFacts(memoryDetails(error)));
    } finally {
      setSaving(false);
    }
  };
  // end S7-A2

  /* S12-P10: Record assessment waits for the typed fields only; citations and the evidence rule are the server's to judge. */
  const assessmentMissing = hypothesis.trim().length === 0 || reasoning.trim().length === 0 || evidenceStatus === "";

  const save = async () => {
    if (memory) return saveMemory(memory);
    setRefusal(null);
    const cell = cells.find((row) => row.key === cellKey) ?? null;
    const built = buildLesson({ alphaId, runId, sessionId, lane, assertion, method, cell: cell ? { label: cell.label, c06: cell.c06 ?? null } : null, receipts });
    if (built.kind === "blocked") {
      setBlocked(built.reason);
      return;
    }
    setBlocked(null);
    setSaving(true);
    try {
      const recorded = await aiNativeApi.createObservation({ ...built.body, idempotency_key: idempotencyKey });
      onSaved(recorded.record_id);
    } catch (error) {
      setRefusal(toAiNativeRefusal(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="an-lesson"
      aria-label="Save lesson"
      data-lesson-form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {/* S7-A2: record as an observation (with its role) or as a decision draft (kind + rationale; refs = this card's receipts). */}
      {memory ? (
        <fieldset className="an-lesson-as">
          <legend className="an-lbl">record as</legend>
          <label>
            <input type="radio" name="record-as" checked={recordAs === "observation"} onChange={() => setRecordAs("observation")} /> observation · POST /observations
          </label>
          <label>
            <input
              type="radio"
              name="record-as"
              checked={recordAs === "decision"}
              /* S12-P4A (QF-05-07): an absent decisions.create row is not an offer; the radio is disabled with the reason. */
              disabled={memory.decisionsAffordance === null || !memory.decisionsAffordance.enabled}
              aria-describedby={memory.decisionsAffordance === null || !memory.decisionsAffordance.enabled ? decisionReasonId : undefined}
              onChange={() => setRecordAs("decision")}
            />{" "}
            {RECORD_AS_DECISION} · POST /decisions
          </label>
          {/* S12-P10 (A2 §9.8): the person's assessment, offered only by the server's assessments.create row. */}
          <label>
            <input
              type="radio"
              name="record-as"
              checked={recordAs === "assessment"}
              disabled={memory.assessmentsAffordance === null || !memory.assessmentsAffordance.enabled}
              aria-describedby={memory.assessmentsAffordance === null || !memory.assessmentsAffordance.enabled ? assessmentReasonId : undefined}
              onChange={() => setRecordAs("assessment")}
            />{" "}
            assessment · POST /assessments
          </label>
          {memory.decisionsAffordance === null || !memory.decisionsAffordance.enabled ? (
            <span
              id={decisionReasonId}
              className="an-reason mono"
              data-reason
              data-reason-kind={memory.decisionsAffordance === null ? "NOT_ENABLED" : reasonKindOf(memory.decisionsAffordance.reason_code)}
            >
              {RECORD_AS_DECISION} · {memory.decisionsAffordance === null ? DECISION_NOT_OFFERED : reasonText(memory.decisionsAffordance.reason_code)}
            </span>
          ) : null}
          {memory.assessmentsAffordance === null || !memory.assessmentsAffordance.enabled ? (
            <span
              id={assessmentReasonId}
              className="an-reason mono"
              data-reason
              data-reason-kind={memory.assessmentsAffordance === null ? "NOT_ENABLED" : reasonKindOf(memory.assessmentsAffordance.reason_code)}
            >
              {RECORD_AS_ASSESSMENT} · {memory.assessmentsAffordance === null ? ASSESSMENT_NOT_OFFERED : reasonText(memory.assessmentsAffordance.reason_code)}
            </span>
          ) : null}
        </fieldset>
      ) : null}
      {memory && recordAs === "assessment" ? (
        <AssessmentFields
          observations={memory.observations}
          hypothesis={hypothesis}
          rivals={rivals}
          cited={cited}
          status={evidenceStatus}
          reasoning={reasoning}
          ruleId={assessmentRuleId}
          citeId={citeId}
          onHypothesis={setHypothesis}
          onRivals={setRivals}
          onCite={(id, on) => setCited((current) => (on ? [...current, id] : current.filter((item) => item !== id)))}
          onStatus={setEvidenceStatus}
          onReasoning={setReasoning}
        />
      ) : null}
      {memory && recordAs === "decision" ? (
        <label className="an-lesson-field">
          <span className="an-lbl">kind</span>
          <select className="mono" value={decisionKind} onChange={(event) => setDecisionKind(event.target.value as AiNativeDecisionKind)}>
            {DECISION_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {memory && recordAs === "assessment" ? null : (
      <label className="an-lesson-field">
        <span className="an-lbl">{memory && recordAs === "decision" ? "rationale" : "lesson"}</span>
        <textarea rows={2} value={assertion} onChange={(event) => setAssertion(event.target.value)} aria-describedby={blocked ? blockedId : undefined} />
      </label>
      )}
      {memory && (recordAs === "decision" || recordAs === "assessment") ? null : (
      <>
      <label className="an-lesson-field">
        <span className="an-lbl">method</span>
        <input value={method} onChange={(event) => setMethod(event.target.value)} />
      </label>
      {memory ? (
        <label className="an-lesson-field">
          <span className="an-lbl">role</span>
          <select className="mono" value={role} onChange={(event) => setRole(event.target.value as AiNativeObservationRole)}>
            {ROLES.map((item) => (
              <option key={item} value={item}>
                {ROLE_WORD[item]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="an-lesson-field">
        <span className="an-lbl">value</span>
        <select className="mono" value={cellKey} onChange={(event) => setCellKey(event.target.value)}>
          <option value="">no value · assertion only</option>
          {cells.map((row) => (
            <option key={row.key} value={row.key}>
              {row.label} · {row.value}
            </option>
          ))}
        </select>
      </label>
      </>
      )}
      <span className="mono an-note">
        cites {receipts.length} receipt{receipts.length === 1 ? "" : "s"} of this card · no judgement ·{" "}
        {memory && recordAs === "decision"
          ? "POST /decisions · stays PROPOSED · accepted on 06 Next"
          : memory && recordAs === "assessment"
            ? `POST /assessments · scope ${lane ? `lane ${lane}` : "lane not scoped"} · window not scoped · no fold · your assessment, not a verdict`
            : "POST /observations"}
      </span>
      {blocked ? (
        <div id={blockedId} className="an-reason mono" role="alert" data-lesson-blocked>
          {blocked}
        </div>
      ) : null}
      {refusal ? (
        <div className="an-reason mono" role="alert" data-lesson-refusal>
          not saved · {refusal.message}
          {refusalFacts ? <div data-lesson-refusal-facts>{refusalFacts}</div> : null}
        </div>
      ) : null}
      {/* S12-P10: the server's own code and sentence, verbatim. */}
      {assessmentRefusal ? (
        <div className="an-reason mono" role="alert" data-lesson-refusal data-lesson-refusal-kind="assessment">
          not saved · {assessmentRefusal}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6 }}>
        {memory && recordAs === "assessment" ? (
          <>
            <button
              type="submit"
              className="an-btn primary"
              disabled={saving || assessmentMissing || memory.assessmentsAffordance === null || !memory.assessmentsAffordance.enabled}
              aria-busy={saving || undefined}
              aria-describedby={assessmentMissing ? assessmentNeedsId : undefined}
              title="assessments.create · POST /assessments · your assessment with its cited observations · RECORDED · not a verdict"
            >
              Record assessment
            </button>
            {assessmentMissing ? (
              <span id={assessmentNeedsId} className="an-reason mono" data-reason data-reason-kind="PRECONDITION">
                {ASSESSMENT_NEEDS}
              </span>
            ) : null}
          </>
        ) : (
          <button type="submit" className="an-btn primary" disabled={saving} aria-busy={saving || undefined}>
            {memory && recordAs === "decision" ? "Record decision draft" : "Record observation"}
          </button>
        )}
      </div>
    </form>
  );
}

// S12-P10 (A2 §9.8, QF-BE-11, QE-J08)
/**
 * The assessment kind of `Save lesson`: hypothesis, rivals (one per line), the observations of this alpha it cites (checkboxes
 * named by record id, the assertion as their description), the evidence status (every contract status, none chosen until the
 * person picks one) and the reasoning. The rule SUPPORTED / CONTRADICTED → a present cited observation is help text only; the
 * server checks it on save (422 ASSESSMENT_EVIDENCE_INSUFFICIENT).
 */
function AssessmentFields({
  observations,
  hypothesis,
  rivals,
  cited,
  status,
  reasoning,
  ruleId,
  citeId,
  onHypothesis,
  onRivals,
  onCite,
  onStatus,
  onReasoning,
}: {
  observations: LessonMemory["observations"];
  hypothesis: string;
  rivals: string;
  cited: readonly string[];
  status: AiNativeAssessmentEvidenceStatus | "";
  reasoning: string;
  ruleId: string;
  citeId: string;
  onHypothesis: (value: string) => void;
  onRivals: (value: string) => void;
  onCite: (recordId: string, on: boolean) => void;
  onStatus: (value: AiNativeAssessmentEvidenceStatus | "") => void;
  onReasoning: (value: string) => void;
}) {
  return (
    <>
      <label className="an-lesson-field">
        <span className="an-lbl">hypothesis</span>
        <textarea rows={2} value={hypothesis} onChange={(event) => onHypothesis(event.target.value)} />
      </label>
      <label className="an-lesson-field">
        <span className="an-lbl">rivals</span>
        <textarea rows={2} value={rivals} onChange={(event) => onRivals(event.target.value)} aria-describedby={`${citeId}-rivals`} />
      </label>
      <span id={`${citeId}-rivals`} className="mono an-note">
        one rival per line · none typed sends none
      </span>
      <fieldset className="an-lesson-cite" data-assessment-cites>
        <legend className="an-lbl">cited observations</legend>
        {observations === null ? (
          <span className="mono an-note">reading the observations of this alpha…</span>
        ) : observations.items.length === 0 ? (
          <span className="mono an-note an-absent">no observation recorded for this alpha · record one first</span>
        ) : (
          observations.items.map((item) => (
            <div key={item.record_id} data-assessment-cite={item.record_id}>
              <label>
                <input
                  type="checkbox"
                  checked={cited.includes(item.record_id)}
                  aria-describedby={`${citeId}-${item.record_id}`}
                  onChange={(event) => onCite(item.record_id, event.target.checked)}
                />{" "}
                <span className="mono">{item.record_id}</span>
              </label>{" "}
              <span id={`${citeId}-${item.record_id}`} className="an-note">
                {item.assertion} · {item.value?.state === "PRESENT" ? "present value" : "no present value"}
                {item.retracted ? " · retracted" : ""}
              </span>
            </div>
          ))
        )}
        {observations !== null && !observations.complete ? <span className="mono an-note">first page only · older observations are not listed</span> : null}
      </fieldset>
      <label className="an-lesson-field">
        <span className="an-lbl">evidence status</span>
        <select className="mono" value={status} onChange={(event) => onStatus(event.target.value as AiNativeAssessmentEvidenceStatus | "")} aria-describedby={ruleId}>
          <option value="">choose a status</option>
          {ASSESSMENT_STATUSES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>
      <span id={ruleId} className="mono an-note">
        {ASSESSMENT_RULE}
      </span>
      <label className="an-lesson-field">
        <span className="an-lbl">reasoning</span>
        <textarea rows={2} value={reasoning} onChange={(event) => onReasoning(event.target.value)} />
      </label>
    </>
  );
}
// end S12-P10

/** The Actions popover of the composer (spec 05 §8.4): every row labelled, disabled rows say why in text. */
function ActionsList({
  sessionId, // S11-A1
  compare, // S11-F1
  readable,
  verify,
  onVerify,
  onLesson,
  lessonReason,
  lessonDetail = null,
  lessonKind = "PRECONDITION",
  prepare,
}: {
  sessionId: string | null;
  /** S11-F1: the baseline comparability read while the readout is offered; null keeps the typed reason. */
  compare?: { pending: boolean; refusal: string | null; onCompare: () => void } | null;
  readable: boolean;
  /** S12-P24 (QF-05-16): what New Run binds to, or why it cannot open. */
  verify: { binding: NewRunBinding | null; reason: string | null; detail?: string | null; /** A3 §7.1: what this release admits for the binding. */ note?: string | null;
    /** A3 W2D: the admitted search profiles, the one the link names, and the pick among them. */ searches?: readonly string[]; chosen?: string | null; onChoose?: (profileId: string) => void };
  onVerify: () => void;
  onLesson: (() => void) | null;
  lessonReason: string | null;
  /** S12-P29: the server's detail when `lessonReason` is its closed row. */
  lessonDetail?: string | null;
  /** S12-P4A: the kind of `lessonReason`. */
  lessonKind?: DisabledKind;
  /** S7-A2: `experiments.prepare` through the S5 wiring when a registered version is named; else the S05:112 reasons. */
  prepare?: PrepareRows;
}) {
  const absent = (label: string, actionId: string, reason: string, kind: DisabledKind = "PRECONDITION", detail: string | null = null) => (
    <AbsentAction kind={kind} key={label} label={label} reason={reason} does={`disabled · ${reason} · ${actionId}`} variant="quiet" detail={detail} />
  );
  const prepareRow = (label: string, reason: string, onClick: () => void, enabled = prepare?.enabled === true /* S11-B5 */, detail: string | null = null) =>
    prepare && enabled ? (
      <button key={label} type="button" className="an-btn quiet" disabled={prepare.pending} aria-busy={prepare.pending || undefined} title={PREPARE_TITLE} onClick={onClick}>
        {label}
      </button>
    ) : (
      absent(label, "experiments.prepare", reason, undefined, detail)
    );
  return (
    <>
      {prepare ? prepareRow("Test this claim", prepare.reasons.test, prepare.onTest, prepare.testEnabled ?? prepare.enabled /* S11-B5 */) : absent("Test this claim", "experiments.prepare", PREPARE_REASON, "NOT_ENABLED")}
      <OpenFocusButton key="Analyze this" label="Analyze this" target="ai_native_write" sessionRef={sessionId} does={ANALYZE_ON_WRITE} /* S11-A1 */ />
      {prepare ? prepareRow("Quick QuantBT probe", prepare.reasons.probe, prepare.onProbe, undefined, prepare.probeDetail ?? null) : absent("Quick QuantBT probe", "experiments.prepare", PREPARE_REASON)}
      <OpenFocusButton key="Find counterexamples" label="Find counterexamples" target="ai_native_write" sessionRef={sessionId} does={COUNTER_ON_WRITE} /* S11-A1 */ />
      {compare ? (
        <button key="Compare with baseline" type="button" className="an-btn quiet" title={COMPARE_BASELINE_DOES} disabled={compare.pending}
          aria-busy={compare.pending || undefined} onClick={compare.onCompare} data-compare-baseline>
          Compare with baseline
        </button>
      ) : (
        absent("Compare with baseline", "comparability read", COMPARE_BASELINE_REASON, "NOT_ENABLED") /* S11-A1; S11-F1 */
      )}
      {compare?.refusal ? (
        <span className="an-reason mono" role="alert" data-compare-refusal>
          not read · {compare.refusal}
        </span>
      ) : null}
      <OpenFocusButton key="Keep this, try another direction" label="Keep this, try another direction" target="ai_native_next" sessionRef={sessionId} does={KEEP_ON_NEXT} /* S11-A1 */ />
      {prepare?.runBatch ? (
        <button type="button" className="an-btn quiet" disabled={prepare.runBatch.pending} aria-busy={prepare.runBatch.pending || undefined} title={prepare.runBatch.pending ? LOCAL_DISABLED_REASON.pending : RUN_BATCH_TITLE} onClick={prepare.runBatch.onRun} data-run-batch>
          Run this batch
        </button>
      ) : (
        absent("Run this batch", "experiments.prepare", prepare ? prepare.reasons.batch : PREPARE_REASON)
      )}
      {prepare?.refusal ? (
        <span className="an-reason mono" role="alert" data-prepare-refusal>
          not prepared · {prepare.refusal}
        </span>
      ) : null}
      {readable && verify.binding && verify.reason === null ? (
        <button type="button" className="an-btn quiet" title={fullVerificationTitle(verify.binding.alpha_version_id, verify.binding.from_run_id ?? null)} onClick={onVerify} data-send-verification>
          Send to full verification
        </button>
      ) : (
        absent("Send to full verification", "navigation.resolve", readable ? verify.reason ?? VERIFY_PENDING_REASON : VERIFY_PENDING_REASON, "SOURCE_INVALID", readable ? verify.detail ?? null : null)
      )}
      {readable && verify.binding && verify.reason === null && verify.note ? (
        <span className="an-reason mono" data-full-verification-offer /* A3 §7.1–7.2 */>
          {verify.note}
        </span>
      ) : null}
      {readable && verify.binding && verify.reason === null && (verify.searches?.length ?? 0) > 1 && verify.onChoose ? (
        /* A3 W2D: several admitted searches: the person names the one New Run opens on (the server's ids, nothing inferred). */
        <label className="an-reason mono" data-full-verification-profile>
          search to open{" "}
          <select value={verify.chosen ?? ""} onChange={(event) => verify.onChoose?.(event.target.value)} aria-label="Search profile to open in New Run">
            {verify.searches!.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
      ) : null}
      {onLesson ? (
        <button type="button" className="an-btn quiet" title={SAVE_LESSON_TITLE} onClick={onLesson}>
          Save lesson
        </button>
      ) : (
        absent("Save lesson", "POST /observations", lessonReason ?? LESSON_NO_RECEIPT, lessonKind, lessonDetail)
      )}
    </>
  );
}

/** Context exposure rows (V11 §17.6): one row per delivery, its policy chip, never written from the UI. */
function ExposureRows({ rows, withFacts = false }: { rows: readonly AiNativeExposure[]; withFacts?: boolean }) {
  return (
    <div data-exposure-rows>
      {rows.map((row) => (
        <div key={row.exposure_id} className="an-exposure-row" data-exposure={row.exposure_id}>
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
            <span className={`an-chip ${row.policy === "EXPOSED" ? "green" : "gold"}`} title="exposure policy · set by the server at delivery">
              {row.policy}
            </span>
            <span className="an-chip">{row.channel}</span>
            <span className={`an-chip ${row.source_kind === "FIXTURE" ? "gold" : "teal"}`}>{row.source_kind}</span>
          </div>
          <span className="mono an-exposure-line" title={`${row.group} · delivered ${timestampText(row.delivered_at_utc_ms)}`}>
            {row.operation_id} · {row.ref.run_id ?? "no run"} · {LANE_WORD[row.ref.lane ?? "HISTORICAL"]}
            {row.complete ? "" : " · complete false"}
            {row.truncated ? " · truncated" : ""}
            {row.lane_state ? ` · ${row.lane_state}` : ""}
          </span>
          {row.source_kind !== "FIXTURE" ? (
            <ResolveLink target="evidence_hub" targetRef={row.ref.run_id ?? null} className="an-btn quiet mono an-drawer-link" style={{ alignSelf: "flex-start" }} aria-label={`open ${row.ref.run_id ?? "run"} in the Evidence Hub`} title={`opens ${row.ref.run_id ?? "the run"} in the QuantBT Evidence Hub · read-only`} data-exposure-open={row.exposure_id}>
              open ›
            </ResolveLink>
          ) : null}
          {/* S10-A1 (BR-31): the row's facts in Details, typed absences verbatim; nothing when the server sends none. */}
          {withFacts && exposureFactsText(row) ? (
            <span className={`mono an-exposure-line ${exposureFactsText(row)?.absent ? "an-absent" : ""}`.trim()} data-exposure-facts={row.exposure_id} title="exposure facts · as the server derived them · unpublished facts stay typed absences">
              {exposureFactsText(row)?.text}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function DetailsBody({
  runId,
  alphaId,
  lane,
  view,
  receipts,
  exposures,
  onOpenHub,
  source,
  versionBinding,
  data,
  clock,
  exposureLine,
  activity,
  usage,
  sessionWait,
}: {
  /** S12-P29 (F35): the words until the snapshot answers; null once it has. */
  sessionWait: string | null;
  runId: string | null;
  alphaId: string | null;
  lane: ReadLane;
  view: EvidenceView;
  receipts: readonly ReceiptEntry[];
  exposures: readonly AiNativeExposure[] | null;
  onOpenHub: (runId: string) => void;
  source: string | null;
  /** The registered version the session pins, when one is. */
  versionBinding: NewRunBinding | null;
  data: { text: string; absent: boolean };
  clock: string;
  exposureLine: string | null;
  activity: readonly ActivityRow[];
  usage: { value: string; absent: boolean } | null;
}): ReactNode {
  /* D4 audit: grouped by the event type each Activity row was read from; the words are the rows' own. */
  const receiptAt = new Map(receipts.map((entry) => [entry.sequence, entry.receipt.operation_id]));
  const tools = activity.filter((row) => row.type.startsWith("tool.call."));
  const approvals = activity.filter((row) => row.type.startsWith("interaction."));
  const transitions = activity.filter((row) => row.type === "task.state_changed");
  const turns = activity.filter((row) => row.type.startsWith("turn."));
  const auditRows = (k: string, rows: readonly ActivityRow[], empty: string, words: (row: ActivityRow) => string) =>
    rows.length === 0 ? (
      <Kv k={k} v={empty} absent width={112} />
    ) : (
      rows.map((row, index) => <Kv key={`${k}-${row.sequence}`} k={index === 0 ? k : ""} v={`${row.sequence} · ${words(row)}`} title={row.title} width={112} />)
    );
  return (
    <>
      <DrawerSection title="binding">
        <Kv k="alpha" v={alphaId ?? sessionWait ?? "UNBOUND · no alpha pinned"} absent={alphaId === null} width={112} />
        <ResolveLink target="attempt_lineage" targetRef={alphaId} className="an-btn quiet mono an-drawer-link" aria-label={`open ${alphaId ?? "alpha"} in Attempt Lineage`} title={`opens ${alphaId ?? "the alpha"} in QuantBT Attempt Lineage · read-only`} data-binding-open="alpha">
          open ›
        </ResolveLink>
        <Kv k="source" v={source ?? sessionWait ?? "UNBOUND · no source pinned"} absent={source === null} title="the pinned alpha version, draft or alpha ref" width={112} />
        {versionBinding ? (
          <ResolveLink target="attempt_lineage" targetRef={null} binding={versionBinding} className="an-btn quiet mono an-drawer-link" aria-label={`open ${versionBinding.alpha_version_id} in Attempt Lineage`} title={`opens ${versionBinding.alpha_version_id} in QuantBT Attempt Lineage · read-only`} data-binding-open="source">
            open ›
          </ResolveLink>
        ) : null}
        <Kv k="data" v={data.text} absent={data.absent} title="dataset · symbol · timeframe as the Evidence Hub published them" width={112} />
        <Kv k="clock" v={clock} title="window of the admitted requested spec" width={112} />
        <Kv k="exposure" v={exposureLine ?? "exposure ledger not read"} absent={exposureLine === null} title="exposure ledger · what this session delivered to the model" width={112} />
        <Kv k="run" v={runId ?? sessionWait ?? "UNBOUND · no run selected"} absent={runId === null} width={112} />
        <ResolveLink target="evidence_hub" targetRef={runId} className="an-btn quiet mono an-drawer-link" aria-label={`open ${runId ?? "run"} in the Evidence Hub`} title={`opens ${runId ?? "the run"} in the QuantBT Evidence Hub · read-only`} data-binding-open="run">
          open ›
        </ResolveLink>
        <Kv k="lane" v={LANE_WORD[lane]} width={112} />
        <Kv k="evidence" v={sessionWait ?? readinessText(view)} width={112} />
        <Kv k="revision" v={view.revision ?? "revision not published"} absent={view.revision === null} width={112} />
        <Kv k="cutoff" v="NOT_RESOLVED" absent title="snapshot cutoff is not carried by this readout" width={112} />
        <Kv k="engine" v="NOT_RESOLVED" absent title="run runtime is not named on this screen" width={112} />
      </DrawerSection>
      <DrawerSection title="receipts">
        {receipts.length === 0 ? <span className="mono an-absent">no research read in this session yet</span> : null}
        {receipts.map((entry) => {
          const run = entry.receipt.ref.run_id;
          const hubReady = entry.receipt.group === "evidence_claims" && run !== undefined && !entry.receipt.absence;
          return (
            <div key={entry.key} className="an-kv" data-drawer-receipt={entry.toolCallId}>
              <span className="k" style={{ width: 112 }}>
                {entry.receipt.group}
              </span>
              <span className={`v ${entry.receipt.absence ? "absent" : ""}`.trim()} title={entry.receipt.absence?.detail}>
                {entry.receipt.operation_id} · {run ?? "no run"} · {LANE_WORD[receiptLane(entry)]}
                {entry.receipt.absence ? ` · ${entry.receipt.absence.code}` : ""}
                {entry.receipt.complete ? "" : " · complete false"}
              </span>
              {hubReady ? (
                <button type="button" className="an-btn quiet mono an-drawer-link" title="opens the evidence read-only · Evidence Hub" onClick={() => onOpenHub(run)}>
                  open ›
                </button>
              ) : (
                <span className="mono an-note" title={EVIDENCE_PENDING_REASON}>
                  {entry.receipt.group === "evidence_claims" ? "evidence pending · lane not published" : ""}
                </span>
              )}
            </div>
          );
        })}
      </DrawerSection>
      <DrawerSection title="exposure">
        {exposures === null ? <span className="mono an-absent">exposure ledger not read</span> : <ExposureRows rows={exposures} withFacts /* S10-A1 */ />}
        {exposures !== null && exposures.length === 0 ? <span className="mono an-absent">nothing delivered to the model yet</span> : null}
      </DrawerSection>
      <DrawerSection title="audit">
        {auditRows("tools called", tools, "no tool called in this session", (row) => {
          const operation = row.type === "tool.call.completed" ? receiptAt.get(row.sequence) : undefined;
          return operation ? `${row.detail} · ${operation}` : row.detail;
        })}
        {auditRows("approvals", approvals, "no question or approval in this session", (row) => row.detail)}
        {auditRows("transitions", transitions, "no task state change in this session", (row) => row.title)}
        {auditRows("model turns", turns, "no model turn in this session", (row) => `${row.label} · ${row.detail}`)}
        <Kv k="model usage" v={usage ? usage.value : "UNKNOWN · no session yet"} absent={usage === null || usage.absent} title="usage as the provider reported it" width={112} />
      </DrawerSection>
    </>
  );
}
