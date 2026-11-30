/**
 * AI Native Loop — 03 Refine candidate (S4-A2; spec
 * `docs/screens/03_refine_candidate.md` all, §8.4 verbatim; hi-fi `AI Native
 * 03 Refine Candidate.dc.html`, layout and copy only; S4_COMMON DX-118,
 * DX-123…DX-125, DX-129, DX-130; guide `G:408-430`).
 *
 * The same workspace shell as 01, 02 and 05, focused on making sure a
 * candidate meets the contract before any economic compute: the header CTA
 * follows the missing step (`Check candidate` → `Review registration` →
 * `Prepare experiment`, the last disabled in this wave), the dock carries the
 * gate strip from the native receipt, the gate line, Problems with native
 * codes verbatim, the diff of the head against its parent and the shared
 * source editor (read-only on registered bytes), and the conversation
 * carries the checkpoint card, the E2 parity receipt, the registration
 * review card and the registered card.
 *
 * Product states, not fixture views: no source (inline picker; chat usable),
 * clean, checking, checked, problems, recover (STALE after the head moved),
 * expired (re-check the same bytes), bytes already registered, registered.
 * One selector (`refineView`) drives the header chip, the CTA, the gate line,
 * Problems, the cards and the Next line (RV45-01).
 *
 * What this screen never does: show a gate pass without a native receipt on
 * these bytes, mark DRAFT or an `av_…` before the registration receipt says
 * so, register without the reviewed digest, activate, read evidence, format
 * a number, or build a route from a string it was sent.
 */

import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { iso } from "../../../research/utcMinute";
import { findAffordance } from "../api/actionDispatcher";
import { authoringApi, authoringDetails } from "../api/authoringClient";
import { draftsApi, draftsDetails } from "../api/draftsClient";
import { usePinWorkingDraft, WORKING_DRAFT_NOT_PINNED } from "../state/workingDraft"; // S12-A3I
import { aiNativeRefusalState, retryHint, toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { AiNativeDraft, AiNativePreview, AiNativeRegistrationReceipt, AiNativeValidation } from "../api/types";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import type { ChartLegendAction, ChartPresentationPatch, ChartSelection } from "../chart/chartScene";
import { applyPresentation, buildScene, inspectAt, withCursor, withSelection, type PreviewLayerInput } from "../chart/scene";
import { selectedRangeChip, SelectedRangeLine, shownRange } from "../chart/selectedRange"; // W3A (QF-SH-26)
import { ALPHA_IMPORT_PATH, type RefineEntryState } from "../routes";
import { AiNativeShell, PanelReturn } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, blocked, type ActionState, type RowControl } from "../shell/ActionButton";
import { OpenFocusButton } from "../shell/LibraryDialog"; // S12-P4A: navigations through navigation.resolve
import { reasonKindOf } from "../state/disabledReason"; // S12-P4A
import { navigationState, useResolveNavigation } from "../state/navigation"; // S12-P4A
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
// S8-A1
import { ProviderContext, RecoverRetry } from "../shell/ProviderPanel"; // S12-P22B: RecoverRetry
// end S8-A1
import { providerOwnsFailure } from "../state/provider"; // S12-P22B
import { failureLabel, reasonText } from "../state/axes";
import { SEND_WAIT_REASON, useConversation } from "../state/ConversationStore";
import { MatchedPlanCard, useConfoundedPlan } from "./MatchedPlanCard"; // A3-I (QF-03-16)
import { conversationEntries, stoppedByLine } from "../state/conversation";
import {
  bindingRows,
  contractInputRows, // S11-B1
  contractOf, // S11-B1
  EXAMPLE_PINS,
  HELPER_NOT_COMPUTED,
  INPUTS_HEAD,
  inputRows,
  isTransit,
  DOCK_DRAFT_READING, // S12-P30A
  DOCK_NO_SOURCE, // S12-P30A
  dockSourceWait, // S12-P30A
  NOT_OFFERED, // S12-P4A
  pinsText,
  PLOTS_HEAD,
  previewFacts,
  saveOutcomeOf,
  useAuthoringSources,
  useDraft,
  useIntentKeys,
  usePreview,
  usePreviewList,
  useProposal, // S12-P4A (QF-03-13)
  useRevision,
  useRevisionContract, // S11-B1
  versionOf,
  draftPickHead, // S12-P7 (DX-335)
  draftPickIds, // S12-P7 (DX-335)
  registeredDraftOf, // S12-P9 (DX-338)
} from "../state/drafts";
import {
  ACTIVATION_TEXT,
  BRANCH_LABEL,
  BRANCH_TITLE,
  BYTES_MOVED_CODES, // S12-P4A
  refusalsAfterCheck, // S12-P22B
  BYTES_MOVED_NEXT, // S12-P4A
  fixMessage, // S12-P4A
  smallerQuestion, // S12-P4A
  VERSION_CONFLICT_CODES, // S12-P4A
  VERSION_CONFLICT_NEXT, // S12-P4A
  CANCEL_LABEL,
  CANCEL_TITLE,
  CONSOLE_HEAD,
  ctaModel,
  declaredVersion,
  digest8,
  EVIDENCE_NONE,
  EXPIRED_NOTE,
  gateChips,
  gateCounts,
  gateLine,
  headerChip,
  heldCopy,
  INPUTS_DECLARED_HEAD, // S11-B1
  latestRecordOf, // S11-B1
  nextLine,
  parityAnnouncement,
  parityForHead,
  parityModel,
  parityRow,
  PREPARE_REASON,
  prepareTitle,
  PREVIEW_LABEL,
  problemRows,
  refineKeys,
  refineView,
  registeredMessage,
  registrationAnnouncement,
  REGISTER_LABEL,
  REGISTER_TITLE,
  alphaIdRefusal,
  REUSED_SHORT,
  receiptOfDraft, // S12-P9 (DX-337)
  reviewMessage,
  RUN_LOG,
  runtimePack,
  SCOPE_REGISTRATION,
  SCREEN_TITLE,
  SPAN_LOCATED_BY, // S11-B1
  useLatestValidation, // S11-B1
  useParityList,
  useRegistrationReceipt,
  useValidationRecord,
  utcFull,
  utcTime,
  validationAnnouncement,
  type RefineRefusal,
  type RefineView,
} from "../state/refine";
import { barsReadable, datasetOnlyText, pinnedMarketOf } from "../state/writeIndicator";
import { useBarsPage, useMarketBinding } from "../state/useAnalysis";
import { useViewState } from "../state/ViewStateStore";
import { useWorkspace } from "../state/WorkspaceStore";
import { checkIntent, checkRequest } from "./CheckCandidate"; // S11-A1 (F10-05)
import { UnsavedBufferNotice } from "./UnsavedBufferNotice"; // S12-P7 (DX-335)
import { DiffView } from "./DiffView";
import { SessionInteractionCard } from "./InteractionCard";
import { ReceiptCard } from "./ReceiptCard";
import { SourceEditor } from "./SourceEditor";
import { RegisteredSourceView } from "./RegisteredSourceView"; // A3 U-R3 (BR-11)
import { RegisteredVersionList } from "./RegisteredVersionList"; // F86: bounded 50-row picker
import { PreviewReceiptCard } from "./WritePathA"; // S10-A1 (F7-19)
import { BRANCH_NO_SESSION, BRANCH_OPENS, Composer, Kv, LayerGroup, LayerRow, RETRY_ABSENT, retryBlockedReason, ToolbarAbsent, TurnMessage, type ComposerChip } from "./StartResearch";
import { useTaskControls } from "./TaskControls"; // S12-P4B (QF-SH-06…08)
// S5-A1 · `Prepare experiment` (experiments.prepare → 04 Verify)
import { experimentsApi } from "../api/experimentsClient";
import type { VerifyEntryState } from "../routes";
import { ctaReasonKind, PREPARING_REASON } from "../state/refine";
import { probeQuestion, probeSpecFrom } from "../state/verify";
// S11-F2 (A 3.4 / CA-10): Find counterexamples and Send to full verification from the server's affordances
import { COUNTER_DOES, COUNTER_NOT_OFFERED, useCounterexamples } from "../state/counterexamples";
/** The 03 title of `Send to full verification` (hi-fi 03: `navigation.resolve`, enabled in `registered`). */
export function fullVerificationDoes(versionId: string): string {
  return `opens New Run with ${versionId} to review · protocol reviewed by you · navigation.resolve · new_run`;
}
// end S11-F2
// end S5-A1

/** S12-P4A (QF-03-16/17): the recover card of 03 (the head moved since the last check). */
export const RECOVER_TITLE = "Source changed since the last check";
export const ALIGN_LABEL = "Align and re-check";
export const ALIGN_DOES = "reads the draft head again and runs authoring.validate on those exact bytes · the old receipt never carries over";
export const SMALLER_LABEL = "Ask a smaller question";
export const SMALLER_DOES = "puts a smaller question in the composer · nothing is sent until you press Send";
/** S12-P4A (QF-03-19): 03 reads previews; a new one is requested on 02 Write. */
export const UPDATE_CHART_DOES = "opens 02 Write on this session · preview.request runs there on the head";
const FIXTURE_FOOTER = "FIXTURE BARS · synthetic · not crypto-binance-1m";

function time(at: number | null): string | null {
  return at === null ? null : iso(at).slice(11);
}

/** The preview as the scene builders read it (warmup and gap facts kept, nothing recomputed). */
function previewInput(preview: AiNativePreview): PreviewLayerInput["preview"] {
  return {
    ...preview,
    series: preview.series.map((series) => ({
      ...series,
      points_page: { ...series.points_page, points: series.points_page.points.map((point) => ({ ...point, history_spans_gap: point.history_spans_gap === true })) },
    })),
  };
}

function refusalOf(action: RefineRefusal["action"], error: unknown): RefineRefusal {
  const refusal = toAiNativeRefusal(error);
  const details = authoringDetails(error) ?? draftsDetails(error);
  return { action, code: refusal.code, message: refusal.message, status: refusal.status, details: details ?? null, retryHint: retryHint(error) };
}

/** A small conversation card in the module's card vocabulary (`an-acard`). */
function Card({ kind, chip, title, status, children, foot, data }: {
  kind: string;
  chip: "teal" | "gold" | "green" | "red" | "grey";
  title: string;
  status: { label: string; tone: string } | null;
  children: ReactNode;
  foot?: ReactNode;
  data: string;
}) {
  return (
    <div className="an-acard an-refine-card" data-refine-card={data}>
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

/**
 * A3 closing 3 (QF-03-14, `qe-w3c-refine-03`): the server has one `preview.request` gate for every preview mode, and it closes with
 * NOT_IN_PHASE · CHART_CURRENT when the chart already shows the head's target preview — "nothing to redraw" for 02's Update chart
 * (authoring.affordances.ts). For Test parity that chart is the precondition: its pins and window are what parity runs with. So that one closed
 * reason reads as met here; any other closed reason, and an absent row, still block.
 */
const parityOfferedByChartCurrent = (affordance: ReturnType<typeof findAffordance>): boolean =>
  affordance !== null && !affordance.enabled && affordance.reason_code === "AI_NATIVE_REASON_NOT_IN_PHASE" && (affordance.reason_detail ?? "").startsWith("CHART_CURRENT");

export function RefineCandidate() {
  const workspace = useWorkspace();
  const conversation = useConversation();
  const taskControls = useTaskControls(); // S12-P4B
  const { update } = useViewState();
  const client = useQueryClient();
  const location = useLocation();
  const keys = useIntentKeys();
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const [viewingSource, setViewingSource] = useState<{ alphaId: string; alphaVersionId: string } | null>(null); // A3 U-R3
  const { projection } = conversation;

  /* ------------------------------------------------------------- source */
  const entry = (location.state as RefineEntryState | null)?.source_ref ?? null;
  const axisDraft = snapshot?.axes.draft ?? null;
  const [pickedDraftId, setPickedDraftId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const draftId = pickedDraftId ?? axisDraft?.draft_id ?? entry?.draft_id ?? null;
  const draftQuery = useDraft(actor, workspaceKey, draftId);
  const draft: AiNativeDraft | null = draftQuery.data?.body ?? null;
  const headId = draft?.head.revision_id ?? null;
  const parentId = draft?.head.parent_revision_id ?? null;
  const headQuery = useRevision(actor, workspaceKey, draftId, headId);
  const parentQuery = useRevision(actor, workspaceKey, draftId, parentId);
  const head = headQuery.data?.body ?? null;
  const parent = parentQuery.data?.body ?? null;

  const sessionDraft = draft !== null && axisDraft?.draft_id === draft.draft_id;
  const actions = useMemo(() => (sessionDraft ? snapshot?.available_actions ?? [] : []), [sessionDraft, snapshot]);
  const checkAffordance = findAffordance(actions, "authoring.validate");
  const registerAffordance = findAffordance(actions, "alpha.register_draft");
  const saveAffordance = findAffordance(actions, "drafts.save_revision");
  // S12-P4A: writes read their own published affordance (absent = disabled · NOT_ENABLED). drafts.create is not draft-scoped: the snapshot's row.
  const createAffordance = snapshot ? findAffordance(snapshot.available_actions, "drafts.create") : null;
  const parityAffordance = findAffordance(actions, "preview.request");
  const fixApplyAffordance = findAffordance(actions, "proposal.apply");
  const fixRejectAffordance = findAffordance(actions, "proposal.reject");
  const go = useResolveNavigation();
  const axis = sessionDraft && snapshot ? snapshot.axes.draft_validation : null;

  const { refetch: refetchDraft } = draftQuery;
  const revision = snapshot?.snapshot_revision ?? null;
  useEffect(() => {
    if (draftId !== null) void refetchDraft();
  }, [revision, draftId, refetchDraft]);

  /* ------------------------------------------------- validation, receipt */
  const [checkByDraft, setCheckByDraft] = useState<Record<string, string>>({});
  const [registrationByDraft, setRegistrationByDraft] = useState<Record<string, string>>({});
  const snapValidationId = axis === "PASS" ? registerAffordance?.target_ref ?? null : null;
  const validationId = (draftId ? checkByDraft[draftId] : undefined) ?? snapValidationId;
  const validationQuery = useValidationRecord(actor, workspaceKey, validationId);
  const held = validationQuery.data?.body ?? null;
  /* S12-P11 (w1, QE-T023 on the cell): the snapshot may name a record of another draft on the same bytes (the axis is per digest);
   * that record is never shown as this draft's, so the head's latest read decides instead of an endless "reading the gate receipt". */
  const heldElsewhere = held !== null && draft !== null && held.draft_id !== draft.draft_id;
  const readLatest = validationId === null || heldElsewhere;
  // S11-B1 (BR-61): no id in hand (a reload, a FAIL / EXPIRED the snapshot names no record for) → the server's newest record on the head bytes.
  const latestQuery = useLatestValidation(actor, workspaceKey, draftId, headId, readLatest && draft !== null);
  const latestRecord = readLatest ? latestRecordOf(latestQuery.data?.body ?? null, draft) : null;
  const { refetch: refetchLatest } = latestQuery;
  useEffect(() => {
    if (readLatest && draft !== null && headId !== null) void refetchLatest();
  }, [revision, readLatest, draft, headId, refetchLatest]);
  /* S11-B1 (BR-60, F7-18): the head's static contract read — Inputs with provenance and the lines of a FAIL gate. */
  const contractQuery = useRevisionContract(actor, workspaceKey, draft !== null ? draftId : null, draft !== null ? headId : null);
  const contract = contractOf(contractQuery.data?.body ?? null);
  // end S11-B1
  const validation: AiNativeValidation | null = (held && draft && held.draft_id === draft.draft_id ? held : null) ?? latestRecord;
  const registrationId = (draftId ? registrationByDraft[draftId] : undefined) ?? draft?.registration.registration_id ?? null;
  const receiptQuery = useRegistrationReceipt(actor, workspaceKey, registrationId);
  const receipt: AiNativeRegistrationReceipt | null = receiptOfDraft(receiptQuery.data?.body ?? null, draft); // S12-P9 (DX-337): never the parent's receipt

  const [checking, setChecking] = useState(false);
  const [registering, setRegistering] = useState(false);
  /* S12-P6 (QE-J03): a Blank / template draft carries no alpha id; the person names it at review (the server rule, `registration.service.ts`). */
  const [alphaIdText, setAlphaIdText] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [selectedGate, setSelectedGate] = useState<number | null>(null);
  const [refusals, setRefusals] = useState<RefineRefusal[]>([]);
  const [branched, setBranched] = useState<AiNativeDraft | null>(null);
  const inFlight = useRef<Set<string>>(new Set());
  const ctaRef = useRef<HTMLSpanElement | null>(null);
  const registerRef = useRef<HTMLButtonElement | null>(null);

  const view: RefineView = refineView({
    draft,
    entryRevisionId: entry && draft && entry.draft_id === draft.draft_id ? entry.revision_id : null,
    validation,
    axis,
    checking,
    registration: receipt,
  });
  /* S4-A2 F-05b: null when no revision is read; never composed into a `<dr>` phrase then. */
  const dr = draft?.head.revision_id ?? null;

  /* A new head or another draft closes the review: the card bound the old digest. */
  useEffect(() => {
    setReviewOpen(false);
    setSelectedGate(null);
  }, [draftId, headId]);
  useEffect(() => {
    if (reviewOpen) registerRef.current?.focus();
  }, [reviewOpen]);
  /* S4-A2 F-05b: Cancel returns focus to the CTA once it is enabled again (it is disabled while the card is open). */
  const focusCtaOnClose = useRef(false);
  useEffect(() => {
    if (reviewOpen || !focusCtaOnClose.current) return;
    const button = ctaRef.current?.querySelector("button");
    if (button && !button.disabled) {
      focusCtaOnClose.current = false;
      button.focus();
    }
  });

  /* --------------------------------------------------------- previews */
  const previewList = usePreviewList(actor, workspaceKey, draftId);
  const facts = previewFacts(previewList.data?.body ?? null);
  const targetQuery = usePreview(actor, workspaceKey, facts.lastGoodId);
  const target = targetQuery.data?.body ?? null;
  const parityList = useParityList(actor, workspaceKey, draftId);
  const [localParityId, setLocalParityId] = useState<string | null>(null);
  const parityId = parityForHead(parityList.data?.body ?? null, headId) ?? localParityId;
  const parityQuery = usePreview(actor, workspaceKey, parityId);
  const parity = parityQuery.data?.body ?? null;
  const parityOnHead = parity && parity.spec.target.kind === "WORKSPACE_REVISION" && parity.spec.target.revision_id === headId ? parity : null;

  /*
   * S4-A2 F-05b: the one always-mounted polite live region of 03 (screen
   * 02's `an-sr` pattern). Each transition is said once with the server's
   * values: Check started, the validation outcome, the registration receipt,
   * E2 parity status changes. Nothing is said from a guess.
   */
  const [liveText, setLiveText] = useState("");
  const liveSeen = useRef<{ checking: boolean; validation: string | null; registration: string | null; parity: string | null }>({ checking: false, validation: null, registration: null, parity: null });
  const headDigest = draft?.head.source_digest ?? null;
  useEffect(() => {
    const seen = liveSeen.current;
    const lines: string[] = [];
    if (checking && !seen.checking && dr !== null) lines.push(`authoring.validate · checking ${dr} · parse + gates on the exact bytes`);
    seen.checking = checking;
    if (validation) {
      const said = validationAnnouncement(validation, headDigest);
      if (said !== seen.validation) {
        if (seen.validation !== null || !checking) lines.push(said);
        seen.validation = said;
      }
    }
    if (receipt) {
      const said = registrationAnnouncement(receipt);
      if (said !== seen.registration) lines.push(said);
      seen.registration = said;
    }
    if (parityOnHead) {
      const said = parityAnnouncement(parityOnHead);
      if (said !== seen.parity) lines.push(said);
      seen.parity = said;
    }
    if (lines.length > 0) setLiveText(lines.join(" ; "));
  }, [checking, validation, receipt, parityOnHead, headDigest, dr]);

  /* ------------------------------------------------------------- chart */
  const pins = useMemo(() => snapshot?.context.pinned_refs ?? [], [snapshot]);
  const bindingRef = pinnedMarketOf(pins);
  const bindingQuery = useMarketBinding(actor, workspaceKey, bindingRef);
  const binding = bindingQuery.data?.body ?? null;
  const barsQuery = useBarsPage(actor, workspaceKey, binding, null);
  const page = barsQuery.data?.body ?? null;
  const fixture = binding?.source_kind === "FIXTURE";
  const chartPreview = parityOnHead ?? target;
  const [patches, setPatches] = useState<ChartPresentationPatch[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [brushed, setBrushed] = useState<ChartSelection | null>(null); // W3A (QF-SH-26): the reader's brush, pinned only by a Send that names @selected-range
  const scene = useMemo(() => {
    let built = buildScene({
      market: page && binding ? { page, snapshot: { ref: binding.snapshot.ref, digest: binding.snapshot.digest ?? null } } : null,
      previews: chartPreview
        ? [{ preview: previewInput(chartPreview), stale_reason: chartPreview.source_digest !== draft?.head.source_digest && chartPreview === target ? `source changed · the preview ran on ${chartPreview.spec.target.kind === "WORKSPACE_REVISION" ? chartPreview.spec.target.revision_id : chartPreview.spec.target.proposal_id}` : null }]
        : [],
      binding: head?.plot_binding ?? null,
      max_display_rows: 600,
    });
    for (const patch of patches) built = applyPresentation(built, patch);
    const shown = shownRange(brushed, pins, binding)?.range ?? null;
    return withCursor(shown ? withSelection(built, shown) : built, cursor);
  }, [page, binding, chartPreview, target, draft, head, patches, cursor, brushed, pins]);

  /* ----------------------------------------------------------- actions */
  const pushRefusal = (refusal: RefineRefusal) => setRefusals((prev) => [...prev.filter((item) => item.action !== refusal.action), refusal]);
  const clearRefusal = (action: RefineRefusal["action"]) => setRefusals((prev) => prev.filter((item) => item.action !== action));

  // S12-P4A (QF-03-16): one Check body for a given draft read (the current one, or the head just read again by Align).
  const checkDraft = useCallback(async (draft: AiNativeDraft | null) => {
    if (draft === null) return;
    const sessionDraft = draft.draft_id === axisDraft?.draft_id;
    const intent = checkIntent(draft); // S11-A1 (F10-05): the one Check intent and body, shared with 06
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setChecking(true);
    setReviewOpen(false);
    try {
      const record = await authoringApi.createValidation(checkRequest(draft, sessionId, sessionDraft, keys.keyFor(intent)));
      keys.settle(intent);
      client.setQueryData(refineKeys.validation(actor, workspaceKey, record.validation_id), heldCopy(record));
      setCheckByDraft((prev) => ({ ...prev, [draft.draft_id]: record.validation_id }));
      setSelectedGate(null);
      setRefusals(refusalsAfterCheck); // S12-P22B (F43)
      if (sessionDraft) void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      const refusal = refusalOf("authoring.validate", error);
      pushRefusal(refusal);
      if (refusal.code !== null && BYTES_MOVED_CODES.has(refusal.code)) void refetchDraft(); // S12-P4A (QF-03-07)
    } finally {
      inFlight.current.delete(intent);
      setChecking(false);
    }
  }, [actor, axisDraft, client, keys, refetchDraft, sessionId, workspace, workspaceKey]);
  const check = useCallback(() => checkDraft(draft), [checkDraft, draft]);

  const register = useCallback(async () => {
    if (validation === null || draft === null) return;
    /* The digest the card showed is the one acknowledged (`G:428`). */
    const acknowledged = validation.source_digest;
    const namedAlphaId = draft.alpha_id === null ? alphaIdText.trim() : null;
    if (namedAlphaId !== null && alphaIdRefusal(namedAlphaId) !== null) return;
    const intent = `register:${validation.validation_id}:${acknowledged}${namedAlphaId === null ? "" : `:${namedAlphaId}`}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setRegistering(true);
    try {
      const written = await authoringApi.createRegistration({
        validation_id: validation.validation_id,
        acknowledged_source_digest: acknowledged,
        idempotency_key: keys.keyFor(intent),
        ...(namedAlphaId === null ? {} : { alpha_id: namedAlphaId }),
      });
      keys.settle(intent);
      client.setQueryData(refineKeys.registration(actor, workspaceKey, written.registration_id), heldCopy(written));
      setRegistrationByDraft((prev) => ({ ...prev, [draft.draft_id]: written.registration_id }));
      setReviewOpen(false);
      clearRefusal("alpha.register_draft");
      void refetchDraft();
      if (sessionDraft) void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      const refusal = refusalOf("alpha.register_draft", error);
      pushRefusal(refusal);
      /* S12-P4A (QF-03-07): the reviewed bytes are not the head any more — read the head again and close the review (it bound the old digest). */
      if ((refusal.code !== null && BYTES_MOVED_CODES.has(refusal.code)) || (refusal.details?.native_code && BYTES_MOVED_CODES.has(refusal.details.native_code))) {
        setReviewOpen(false);
        void refetchDraft();
        if (sessionDraft) void workspace.refetchSnapshot();
      }
    } finally {
      inFlight.current.delete(intent);
      setRegistering(false);
    }
  }, [actor, alphaIdText, client, draft, keys, refetchDraft, sessionDraft, validation, workspace, workspaceKey]);

  /* S12-A3I (owner's demo): the draft 03 opens is pinned as the session's DRAFT, so the agent and the snapshot read the same one. */
  const pinWorkingDraft = usePinWorkingDraft();
  const pinChosen = useCallback(
    async (chosen: string) => {
      const refused = await pinWorkingDraft(chosen);
      if (refused !== null) pushRefusal({ action: "drafts.create", code: null, message: `${chosen} · ${WORKING_DRAFT_NOT_PINNED} · ${refused}`, status: 0, details: null });
    },
    [pinWorkingDraft],
  );

  const branch = useCallback(async () => {
    const parentRevision = receipt?.revision_id ?? (draft?.registration.state === "DRAFT" ? draft.head.revision_id : null);
    if (parentRevision === null || draft === null) return;
    const intent = `branch:${parentRevision}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    try {
      const written = await draftsApi.create({
        origin: { kind: "PARENT_REVISION", parent_revision_id: parentRevision },
        ...(draft.alpha_id ? { alpha_id: draft.alpha_id } : {}),
        ...(sessionId ? { session_id: sessionId } : {}),
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      setBranched(written.body);
      clearRefusal("drafts.create");
      await pinChosen(written.body.draft_id); // A3 (closing): the child is the session's draft, as 02's Branch and 03's open version
      if (sessionId) void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("drafts.create", error));
    } finally {
      inFlight.current.delete(intent);
    }
  }, [draft, keys, pinChosen, receipt, sessionId, workspace]);

  const openRegistered = useCallback(
    async (versionId: string) => {
      const intent = `open-version:${versionId}`;
      if (inFlight.current.has(intent)) return;
      inFlight.current.add(intent);
      try {
        const written = await draftsApi.create({
          origin: { kind: "REGISTERED_VERSION", alpha_version_id: versionId },
          ...(sessionId ? { session_id: sessionId } : {}),
          idempotency_key: keys.keyFor(intent),
        });
        keys.settle(intent);
        setPickedDraftId(written.body.draft_id);
        setPickerOpen(false);
        clearRefusal("drafts.create");
        await pinChosen(written.body.draft_id); // S12-A3I: the opened version's draft is the session's draft
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        pushRefusal(refusalOf("drafts.create", error));
      } finally {
        inFlight.current.delete(intent);
      }
    },
    [keys, pinChosen, sessionId],
  );

  const runParity = useCallback(async () => {
    if (draft === null || parentId === null || target === null || bindingRef === null) return;
    const intent = `parity:${draft.head.revision_id}:${parentId}:${target.pins_digest}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    try {
      const written = await draftsApi.createPreview({
        draft_id: draft.draft_id,
        ...(sessionId && sessionDraft ? { session_id: sessionId } : {}),
        target: { kind: "WORKSPACE_REVISION", revision_id: draft.head.revision_id },
        mode: "REFACTOR_PARITY",
        pins: target.spec.pins,
        baseline_revision_id: parentId,
        baseline_pins: target.spec.pins,
        binding_ref: bindingRef,
        window: target.spec.window,
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      setLocalParityId(written.body.preview_id);
      clearRefusal("preview.request");
      void parityList.refetch();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("preview.request", error));
    } finally {
      inFlight.current.delete(intent);
    }
  }, [bindingRef, draft, keys, parentId, parityList, sessionDraft, sessionId, target]);

  const saveSource = useCallback(
    async (sourceText: string, expected: string) => {
      if (draft === null) return { kind: "REFUSED" as const, code: null, message: "no draft" };
      const intent = `save:${draft.draft_id}:${expected}:${sourceText}`; // S12-P9 (DX-338): one key per body, as on 02
      try {
        const written = await draftsApi.saveRevision(draft.draft_id, { expected_head_revision_id: expected, source_text: sourceText, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        void refetchDraft();
        if (sessionDraft) void workspace.refetchSnapshot();
        return { kind: "SAVED" as const, revisionId: written.body.revision.revision_id };
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        return saveOutcomeOf(error, toAiNativeRefusal(error).message);
      }
    },
    [draft, keys, refetchDraft, sessionDraft, workspace],
  );

  const sourcesQuery = useAuthoringSources(actor, workspaceKey, draftId === null || pickerOpen);

  const registeredVersionHint = registeredDraftOf(draft)?.registration.alpha_version_id ?? null; // S5-A1; S12-P9 (DX-338): never the parent's version
  // S5-A1 · `Prepare experiment`: POST experiments with the `reg_` receipt's REGISTERED_ALPHA_VERSION + the session, then open 04 with the experiment the server created.
  const [preparing, setPreparing] = useState(false);
  const prepareAffordance = findAffordance(snapshot?.available_actions ?? [], "experiments.prepare");
  const prepareBlocked: string | null = preparing
    ? PREPARING_REASON
    : prepareAffordance === null
      ? PREPARE_REASON
      : !prepareAffordance.enabled
        ? reasonText(prepareAffordance.reason_code)
        : sessionId === null
          ? reasonText("AI_NATIVE_REASON_NO_SESSION")
          : null;
  const prepare = useCallback(async () => {
    if (receipt === null || sessionId === null) return;
    const intent = `prepare:${receipt.registration_id}:${receipt.alpha_version_id}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setPreparing(true);
    try {
      const answer = await experimentsApi.create({
        session_id: sessionId,
        question: probeQuestion(receipt.alpha_version_id),
        spec: probeSpecFrom({ receipt, binding, pins: target?.spec.pins ?? null }),
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      clearRefusal("experiments.prepare");
      const state: VerifyEntryState = { experiment_id: answer.body.experiment.experiment_id };
      await go("ai_native_verify", sessionId, { state }); // S12-P4A: through navigation.resolve
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("experiments.prepare", error));
    } finally {
      inFlight.current.delete(intent);
      setPreparing(false);
    }
  }, [binding, go, keys, receipt, sessionId, target]);
  const prepareControl = (label: string) =>
    prepareBlocked === null && receipt ? (
      <button type="button" className="an-btn quiet" title={prepareTitle(receipt.alpha_version_id)} onClick={() => void prepare()} data-action-id="experiments.prepare">
        {label}
      </button>
    ) : (
      <AbsentAction kind="SOURCE_INVALID" label={label} reason={prepareBlocked ?? PREPARE_REASON} does={prepareTitle(receipt?.alpha_version_id ?? registeredVersionHint ?? "the registered version")} variant="quiet" />
    );
  // end S5-A1
  // S11-F2 (A 3.4 / CA-10): `analysis.find_counterexamples` (the server names the analysis it negates or says why not) and
  // `navigation.resolve` → new_run for a registered version; both only from the snapshot's affordances, re-checked server side.
  const counter = useCounterexamples({ actor, workspaceKey, sessionId, snapshot, onDone: () => void workspace.refetchSnapshot() });
  const counterNote = counter.note?.line ?? null;
  useEffect(() => {
    if (counterNote) setLiveText(counterNote);
  }, [counterNote]);
  // S12-P4A (QF-03-18, VD-F04-1): New Run opens bound to the registration receipt's exact version (`?alpha=&av=`); New Run submits nothing.
  const newRunGate = navigationState(snapshot?.available_actions, "new_run");
  const [verifyRefusal, setVerifyRefusal] = useState<string | null>(null);
  const sendToVerification = useCallback(async () => {
    if (receipt === null) return;
    setVerifyRefusal(null);
    const outcome = await go("new_run", null, { binding: { alpha_id: receipt.alpha_id, alpha_version_id: receipt.alpha_version_id } });
    if (outcome.kind === "refused") setVerifyRefusal(outcome.reason);
  }, [go, receipt]);
  // S12-P4A (QF-03-13): the agent's fix of the session draft (the proposal axis), applied or rejected here with server-confirmed state.
  const fixProposalId = sessionDraft && snapshot?.axes.proposal && snapshot.axes.proposal.state === "PROPOSED" ? snapshot.axes.proposal.proposal_id : null;
  const fixProposal = useProposal(actor, workspaceKey, fixProposalId).data?.body ?? null;
  const [fixBusy, setFixBusy] = useState<"apply" | "reject" | null>(null);
  const [fixReceipt, setFixReceipt] = useState<string | null>(null);
  const applyFix = useCallback(async () => {
    if (fixProposal === null || draft === null) return;
    const intent = `apply:${fixProposal.proposal_id}:${fixProposal.payload_digest}:${draft.head.revision_id}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setFixBusy("apply");
    try {
      const written = await draftsApi.apply(fixProposal.proposal_id, { expected_head_revision_id: draft.head.revision_id, payload_digest: fixProposal.payload_digest, idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      setFixReceipt(`applied · ${fixProposal.proposal_id} · checkpoint ${written.body.revision.revision_id} · check the new head`);
      clearRefusal("proposal.apply");
      void refetchDraft();
      void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("proposal.apply", error));
      void refetchDraft();
    } finally {
      inFlight.current.delete(intent);
      setFixBusy(null);
    }
  }, [draft, fixProposal, keys, refetchDraft, workspace]);
  const rejectFix = useCallback(async () => {
    if (fixProposalId === null) return;
    const intent = `reject:${fixProposalId}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setFixBusy("reject");
    try {
      const written = await draftsApi.reject(fixProposalId, { idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      setFixReceipt(`rejected · ${written.body.proposal_id} · ${written.body.state} · the source is unchanged`);
      clearRefusal("proposal.reject");
      void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      pushRefusal(refusalOf("proposal.reject", error));
    } finally {
      inFlight.current.delete(intent);
      setFixBusy(null);
    }
  }, [fixProposalId, keys, workspace]);
  /* S12-P4A (QF-03-12): `Fix problems` sends one message to Build citing the draft (the server's send affordance gates it). */
  const [fixing, setFixing] = useState(false);
  const askFix = useCallback(async () => {
    if (draft === null || fixing) return;
    setFixing(true);
    try {
      const failing = validation?.upstream_gates?.gates.find((gate) => gate.state === "FAIL");
      const started = await conversation.sendMessage(fixMessage(draft.head.revision_id, failing ? `gate ${failing.n} ${failing.name}` : null), [{ ref_kind: "DRAFT", ref: draft.draft_id }]);
      if (started) update({ agentTab: "conversation", dockTab: "problems" }); // S12-P29: nothing went out: stay; the composer's line says why
    } finally {
      setFixing(false);
    }
  }, [conversation, draft, fixing, update, validation]);
  /* S12-P4A (QF-03-17): a smaller question in the composer, focused; never sent by itself. */
  const askSmaller = useCallback(() => {
    conversation.setDraft(smallerQuestion(draft?.head.revision_id ?? null));
    update({ agentTab: "conversation" });
    document.querySelector<HTMLTextAreaElement>('[data-composer] textarea[aria-label="Message"]')?.focus();
  }, [conversation, draft, update]);
  /* S12-P4A (QF-03-16): align on the head the server holds (read it again), then check those exact bytes. */
  const [aligning, setAligning] = useState(false);
  const alignAndCheck = useCallback(async () => {
    if (aligning) return;
    setAligning(true);
    try {
      const fresh = await refetchDraft();
      await checkDraft(fresh.data?.body ?? null);
    } finally {
      setAligning(false);
    }
  }, [aligning, checkDraft, refetchDraft]);
  // end S12-P4A
  const confounded = useConfoundedPlan(); // A3-I (QF-03-16): the head plan, when the compiler marked it CONFOUNDED
  // end S11-F2

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* ------------------------------------------------------- derived facts */
  const draftRefusal = draftQuery.error ? toAiNativeRefusal(draftQuery.error) : null;
  /* S4-A2 F-05b: a flag-off answer from any 03 read or write (drafts or authoring off) is one neutral notice, never "no source". */
  const flagOff =
    [draftRefusal, sourcesQuery.error ? toAiNativeRefusal(sourcesQuery.error) : null, validationQuery.error ? toAiNativeRefusal(validationQuery.error) : null].find(
      (item) => item !== null && item.notEnabled,
    ) ?? null;
  const flagOffWrite = refusals.find((item) => item.code === "AI_NATIVE_AUTHORING_NOT_ENABLED" || item.code === "AI_NATIVE_DRAFTS_NOT_ENABLED") ?? null;
  const authoringOff = flagOff !== null || flagOffWrite !== null;
  const failGate = validation?.upstream_gates?.gates.find((gate) => gate.state === "FAIL") ?? null;
  const failDetail = view === "problems" && validation === null ? registerAffordance?.reason_detail ?? null : null;
  const checkBlocked =
    authoringOff
      ? "authoring not available here"
      : checkAffordance !== null && !checkAffordance.enabled && checkAffordance.reason_code !== "AI_NATIVE_REASON_NOT_IN_PHASE"
        ? reasonText(checkAffordance.reason_code)
        : null;
  const registerBlocked =
    (view === "checked" || view === "registered_bytes") && registerAffordance === null && !authoringOff
      ? NOT_OFFERED.register // S12-P4A: an absent register affordance never reads as enabled
      : registerAffordance !== null && !registerAffordance.enabled && view === "checked" && registerAffordance.reason_code !== "AI_NATIVE_REASON_VALIDATION_REQUIRED"
        ? registerAffordance.reason_code === "AI_NATIVE_REASON_HEAD_REGISTERED" && registerAffordance.reason_detail
          ? `${reasonText(registerAffordance.reason_code)} · ${registerAffordance.reason_detail}` // A3 (DX-456): where these bytes are registered, as the server says
          : reasonText(registerAffordance.reason_code)
        : null;
  // S12-P4A (QF-03-12): Fix problems needs a session draft and the server's Send.
  const fixBlocked = !sessionDraft || sessionId === null ? "fix requests go through the session's draft · open it from 02 on this session" : conversation.sendBlockedReason ?? (fixing ? "sent · waiting for the server's answer" : conversation.sending ? SEND_WAIT_REASON : null);
  const registeredVersion = receipt?.alpha_version_id ?? null;
  const modelCta = ctaModel({ view, draft, validation, reviewOpen, checkBlocked, registerBlocked, failDetail, registeredVersion, prepareBlocked, fixBlocked }); // S5-A1: + prepareBlocked · S12-P4A: + fixBlocked
  const flagOffReason = flagOff?.message ?? flagOffWrite?.message ?? null;
  // S12-P30A (review 5): `no_source` is also what a draft still reading or refused selects; those keep their own words and kind.
  const sourceWait = dockSourceWait({ draftId, draftHeld: draft !== null, sessionId, snapshotHeld: snapshot !== null, draftRefusal });
  const cta = flagOffReason ? { ...modelCta, enabled: false, reason: flagOffReason } : sourceWait ? { ...modelCta, enabled: false, reason: sourceWait.reason } : modelCta;
  const ctaKind = sourceWait && !flagOffReason ? sourceWait.kind : ctaReasonKind(cta.reason, { flagOff: flagOffReason !== null || authoringOff, server: [{ reason: checkBlocked, code: checkAffordance?.reason_code ?? null }, { reason: registerBlocked, code: registerAffordance?.reason_code ?? null }] }); // S12-P30A (S12-P13)
  const chip = headerChip(view, reviewOpen);
  const chips = gateChips(validation, dr, view);
  const line = gateLine({ view, validation, dr, selected: selectedGate, checkedRevisionId: validation?.revision_id ?? null });
  const problems = problemRows({ view, validation, dr, refusals, failDetail, contract }); // S11-B1: + contract (F7-18 spans)
  const problemCount = problems.filter((row) => row.chip === "FAIL" || row.chip === "REFUSED").length;
  const pack = runtimePack(validation, target ?? parity);
  const version = draft?.head.version_label ?? versionOf(target, draft?.head.source_digest ?? null) ?? declaredVersion(validation); // S11-B1 (BR-59): the header's declared label first
  const registered = view === "registered";
  const parityText = parityRow(parityOnHead);

  /* ---------------------------------------------------------------- header */
  const onCta = () => {
    if (cta.action === "CHECK") void check();
    else if (cta.action === "PREPARE") void prepare(); // S5-A1
    else if (cta.action === "FIX") void askFix(); // S12-P4A (QF-03-12)
    else if (cta.action === "REVIEW") {
      setReviewOpen(true);
      update({ agentTab: "conversation" });
    }
  };
  const headerCta = (
    <span className="an-header-cta" data-header-cta ref={ctaRef}>
      <span className="an-action" data-action-id={cta.action === "CHECK" ? "authoring.validate" : cta.action === "REVIEW" ? "alpha.register_draft" : cta.action === "FIX" ? "conversation.send" : "experiments.prepare" /* S12-P4A (QF-03-12): the attribute names the action the click sends */}>
        <button
          type="button"
          className="an-btn accent"
          disabled={!cta.enabled}
          aria-describedby={cta.reason ? "an-refine-cta-reason" : undefined}
          aria-busy={checking || undefined}
          title={cta.title}
          onClick={onCta}
          data-cta={cta.label}
        >
          {cta.label}
        </button>
        {cta.reason ? (
          <span id="an-refine-cta-reason" className="an-reason mono" data-reason data-reason-kind={ctaKind /* S12-P30A (S12-P13) */}>
            {cta.reason}
          </span>
        ) : null}
      </span>
    </span>
  );

  const identityHead = draft ? draft.alpha_id ?? draft.draft_id : "source UNBOUND";
  const identityState = registered
    ? receipt
      ? `${receipt.alpha_version_id} · ${receipt.lifecycle_state} · read-only · from ${receipt.revision_id}`
      : "registered · reading the receipt · read-only"
    : view === "problems" && failGate
      ? `BLOCKED · gate ${failGate.n}`
      : "workspace draft";
  const identityRest = draft
    ? [
        dr,
        version ?? "version not parsed",
        identityState,
        binding ? `${binding.symbol} ${binding.timeframe}` : "data UNBOUND",
        target ? pinsText(target.spec.pins) : "pins not read",
        EXAMPLE_PINS,
      ].join(" · ")
    : flagOffReason
      ? `no source · ${flagOffReason} · chat stays usable`
      : "no source · pick a draft or start a candidate · chat stays usable";

  /* ------------------------------------------------------------------ left */
  const layers = (
    <>
      <LayerGroup name="Market">
        {binding ? <LayerRow name={`${binding.symbol} ${binding.timeframe} candles`} meta={fixture ? "dataset · fixture" : binding.source_kind.toLowerCase()} /> : <LayerRow none name="none" meta="data UNBOUND · no market context" />}
      </LayerGroup>
      <LayerGroup name="Study">
        <LayerRow none name="helpers" meta={HELPER_NOT_COMPUTED} />
      </LayerGroup>
      <LayerGroup name="Target preview">
        {parityOnHead ? (
          <>
            <LayerRow name="signal_notional" meta={`alpha · baseline · ${parentId ?? "no parent"}`} />
            <LayerRow name="signal_notional" meta={`alpha · candidate · ${dr}`} />
          </>
        ) : target ? (
          <LayerRow name="signal_notional" meta={`alpha · ${target.spec.target.kind === "WORKSPACE_REVISION" ? target.spec.target.revision_id : target.spec.target.proposal_id}`} />
        ) : (
          <LayerRow none name="none" meta="NOT_EVALUATED · no preview on these bytes" />
        )}
      </LayerGroup>
      <LayerGroup name="QuantBT">
        <LayerRow none name="none" meta="run · UNBOUND" />
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow none={draft === null} name={draft ? identityHead : "none"} meta={draft ? (registered && receipt ? `${receipt.lifecycle_state} · ${receipt.alpha_version_id}` : "workspace draft") : "no source"} />
      </LayerGroup>
    </>
  );
  const tools = (
    <LayerGroup name="Library">
      <span className="mono an-note">from source · helpers {HELPER_NOT_COMPUTED}</span>
      <LayerRow none name="portal library" meta="NOT_AVAILABLE" />
    </LayerGroup>
  );
  const inspectRows = inspectAt(scene, cursor);
  const inspector = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
        <span className="an-lbl">Bar inspector</span>
        <span className="an-chip grey">{chartPreview ? "preview" : "bars only"}</span>
      </div>
      {inspectRows.length > 0 ? (
        <div data-bar-inspector>
          {inspectRows.map((row, index) => (
            <Kv key={`${row.layer_id ?? "axis"}-${row.key}-${index}`} k={row.key} v={row.text} absent={row.absent} width={60} />
          ))}
        </div>
      ) : (
        <Kv k="bar" v="hover a bar" absent width={60} />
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
      {/* S12-P4A (QF-03-20): no `Indicators` toolbar — helper plots are NOT_COMPUTED (BR-51), said in Layers and Plots; a disabled decoration is not kept. */}
      <span className="an-sep" />
      {draft ? (
        <button type="button" className="an-btn quiet" title="switch alpha · opens the workspace picker · this conversation stays with this workspace" onClick={() => setPickerOpen((open) => !open)} aria-pressed={pickerOpen}>
          Switch
        </button>
      ) : null}
      <span style={{ flex: 1 }} />
      <span className="mono an-note">{PREVIEW_LABEL}</span>
    </>
  );

  const picker = (
    <div className="an-data-card-wrap" data-refine-picker>
      <div className="an-card an-refine-picker">
        <div className="an-card-head">
          <span className="an-card-title">Pick a source</span>
          <span className="mono an-note">this workspace</span>
        </div>
        <div className="an-refine-picker-body">
          {sourcesQuery.error ? <StateNotice title="Sources" state={aiNativeRefusalState(toAiNativeRefusal(sourcesQuery.error))} /> : null}
          {sourcesQuery.data ? null : sourcesQuery.error ? null : <span className="mono an-note">reading the sources…</span>}
          {(sourcesQuery.data?.body.drafts.entries ?? []).map((item) => (
            <div key={item.draft_id} className="an-refine-pick-row" data-pick-draft={item.draft_id}>
              {/* S12-P7 (DX-335, walk-through #10): words first, ids secondary. */}
              <span className="an-pick-text">
                <span className="mono" data-pick-head>{draftPickHead(item)}</span>
                <span className="mono an-note" data-pick-ids>{draftPickIds(item)}</span>
              </span>
              <button type="button" className="an-btn quiet" title={`opens ${item.head.revision_id} here · nothing runs`} onClick={() => {
                setPickedDraftId(item.draft_id);
                setPickerOpen(false);
                void pinChosen(item.draft_id); // S12-A3I: switching drafts re-pins
              }}>
                Open
              </button>
            </div>
          ))}
          {sourcesQuery.data && sourcesQuery.data.body.drafts.entries.length === 0 ? <span className="mono an-absent">no workspace draft yet</span> : null}
          {sourcesQuery.data?.body.registered.availability === "UNAVAILABLE" ? (
            <span className="mono an-absent" data-registered-absent>
              registered versions · {sourcesQuery.data.body.registered.absence?.code ?? "UNAVAILABLE"}
              {sourcesQuery.data.body.registered.absence?.native_code ? ` · ${sourcesQuery.data.body.registered.absence.native_code}` : ""}
            </span>
          ) : sourcesQuery.data?.body.registered.availability === "AVAILABLE" && sourcesQuery.data.body.registered.entries.length > 0 ? (
            <RegisteredVersionList
              first={sourcesQuery.data.body}
              idPrefix="refine-picker"
              renderRow={(row) =>
                row.versionId === null ? (
                  <div className="an-refine-pick-row">
                    <span className="mono">{row.alphaId ?? "alpha"} · built-in · not editable in this loop</span>
                    <AbsentAction kind="UPSTREAM" label="built-in" reason="built-in alphas run in Backtest Loop only" />
                  </div>
                ) : (
                  <div className="an-refine-pick-row" data-pick-version={row.versionId}>
                    <span className="mono">
                      {row.alphaId ?? "alpha"} · {(typeof row.entry.version_label === "string" && row.entry.version_label) || "version not published"} · {(typeof row.entry.lifecycle_state === "string" && row.entry.lifecycle_state) || "lifecycle not published"} · registered · read-only
                    </span>
                    <button type="button" className="an-btn quiet" title={`drafts.create · origin ${row.versionId} · registered bytes stay immutable`} onClick={() => void openRegistered(row.versionId as string)}>
                      opens a child draft
                    </button>
                    {/* A3 U-R3 (BR-11): the registered bytes read-only, nothing created; also a version imported outside AI Native. */}
                    {row.alphaId ? (
                      <button type="button" className="an-btn quiet" data-view-registered-source={row.versionId} title="reads the registered bytes read-only · nothing is created"
                        onClick={() => setViewingSource({ alphaId: row.alphaId as string, alphaVersionId: row.versionId as string })}>
                        View source
                      </button>
                    ) : null}
                  </div>
                )
              }
            />
          ) : null}
          {viewingSource ? (
            <RegisteredSourceView actor={actor} workspace={workspaceKey} alphaId={viewingSource.alphaId} alphaVersionId={viewingSource.alphaVersionId}
              onBranch={() => void openRegistered(viewingSource.alphaVersionId)} onClose={() => setViewingSource(null)} />
          ) : null}
          <span className="mono an-note">switching opens another workspace · drafts, preview and conversation stay with their alpha</span>
          <span className="an-refine-pick-links">
            <OpenFocusButton label="Start a candidate on 02" target="ai_native_write" sessionRef={sessionId} does="02 Write · Blank study or Start from template creates the draft" />
            <OpenFocusButton label="Open Alpha Import" target="alpha_import" sessionRef={null} does={ALPHA_IMPORT_PATH} />
          </span>
        </div>
      </div>
    </div>
  );

  const handlers = {
    onCursor: (index: number | null) => setCursor(index),
    onBrush: (range: ChartSelection) => setBrushed(range), // W3A (QF-SH-26)
    onLegendAction: (layerId: string, action: ChartLegendAction) => {
      if (action === "inputs") {
        update({ dockTab: "inputs" });
        return;
      }
      const patch: ChartPresentationPatch =
        action === "remove" ? { op: "REMOVE_LAYER", layer_id: layerId } : { op: "SET_HIDDEN", layer_id: layerId, hidden: action === "hide" };
      setPatches((prev) => [...prev, patch]);
    },
  };

  let chartBody: ReactNode;
  if (flagOff || flagOffWrite)
    chartBody = (
      <div className="an-data-card-wrap" data-flag-off>
        <StateNotice
          title="Refine candidate"
          state={flagOff ? aiNativeRefusalState(flagOff) : { state: "unavailable", reason: flagOffWrite?.message ?? "", detail: null, mayRetry: false, retainsContent: false }}
        />
      </div>
    );
  else if (draftId === null || pickerOpen) chartBody = picker;
  else if (draftRefusal) chartBody = <div className="an-data-card-wrap"><StateNotice title="Draft" state={aiNativeRefusalState(draftRefusal)} /></div>;
  else if (bindingRef === null) chartBody = <div className="an-chart-empty">data UNBOUND · pin a market context on 02 to draw previews · checks need no data</div>;
  else if (binding && !barsReadable(binding)) chartBody = <div className="an-chart-empty" data-dataset-binding>{datasetOnlyText(binding.dataset_id)}</div>; // S12-P19 (D2)
  else if (page === null && !barsQuery.error) chartBody = <div className="an-chart-empty">reading bars…</div>;
  else chartBody = <div className="an-chart" data-refine-chart>{svgChartAdapter.render(scene, handlers)}</div>;

  const centre = (
    <>
      <div className="an-chart-status mono" data-chart-status>
        {binding ? (
          fixture ? <span className="an-chip grey" data-fixture-badge>FIXTURE BARS · synthetic</span> : <span className="an-chip">{binding.source_kind}</span>
        ) : (
          <span className="an-chip grey">data UNBOUND</span>
        )}
        {chartPreview ? (
          <span className="an-chip teal" title={`${chartPreview.preview_id} · ${chartPreview.status} · ${PREVIEW_LABEL}`}>
            {chartPreview.preview_id} · {chartPreview.mode === "REFACTOR_PARITY" ? "baseline dotted · candidate dashed" : chartPreview.status}
          </span>
        ) : null}
        <SelectedRangeLine brushed={brushed} pins={pins} binding={binding} onClear={() => setBrushed(null)} />
      </div>
      {/* S12-P7 (DX-335, walk-through #7): Check candidate reads the saved head; an unsaved 02 buffer of this draft is said, never checked. */}
      <UnsavedBufferNotice actor={actor} draftId={draft !== null && !registered ? draft.draft_id : null} headRevisionId={headId} reads="Check candidate" sessionId={sessionId} />
      {chartBody}
    </>
  );

  /* ------------------------------------------------------------------ dock */
  const strip = (
    <div className="an-refine-gates" role="group" aria-label="gates" data-gate-strip>
      <span className="an-lbl">gates</span>
      {chips.map((item) => (
        <button
          key={item.key}
          type="button"
          className={`an-chip an-chip-btn an-gate-chip ${item.tone}`}
          title={item.title}
          aria-label={item.ariaLabel}
          aria-pressed={item.n !== null ? selectedGate === item.n : undefined}
          data-gate={item.n ?? "NOT_RUN"}
          onClick={() => (item.n === null ? undefined : setSelectedGate((prev) => (prev === item.n ? null : item.n)))}
        >
          {item.label}
        </button>
      ))}
      <span className={`mono an-gate-line ${line.tone}`} data-gate-line title={line.text}>
        {line.text}
      </span>
    </div>
  );
  const noSource = draftId === null && sourceWait === null; // S12-P30A (walk-through #9, review 5): the same three tools and words as 02 with no source
  /* S12-P30A (S12-P13): the disabled Check's reason is read out with its kind, not only hovered. */
  const dockCheckReason = noSource
    ? DOCK_NO_SOURCE.check
    : registered
      ? `registered bytes · checked by ${receipt?.gate_receipt_id ?? validation?.upstream_gates?.gate_receipt_id ?? "the receipt"} · read-only`
      : cta.action === "CHECK"
        ? cta.reason ?? cta.title
        : validation?.upstream_gates
          ? `already checked · ${validation.upstream_gates.gate_receipt_id} on these bytes`
          : cta.reason ?? cta.title;
  const dockTools = (
    <div className="an-dock-tools mono" role="group" aria-label="Editor toolbar">
        <PanelReturn label="Dock" />
      {cta.action === "CHECK" && cta.enabled ? (
        <button type="button" className="an-btn" title={cta.title} data-action-id="authoring.validate" onClick={() => void check()}>
          Check
        </button>
      ) : (
        <ToolbarAbsent kind={noSource ? "SOURCE_INVALID" : cta.action === "CHECK" ? ctaKind : "PRECONDITION"} label="Check" reason={dockCheckReason} actionId="authoring.validate" />
      )}
      {/* S12-P4A (QF-03-19): Update chart opens 02 Write (where preview.request runs) unless the head's preview is already drawn. */}
      {noSource ? (
        <ToolbarAbsent kind="SOURCE_INVALID" label="Update chart" reason={DOCK_NO_SOURCE.update} />
      ) : target && target.source_digest === draft?.head.source_digest ? (
        <ToolbarAbsent kind="PRECONDITION" label="Update chart" reason="candidate preview already on chart" />
      ) : (
        <OpenFocusButton label="Update chart" target="ai_native_write" sessionRef={sessionId} does={UPDATE_CHART_DOES} />
      )}
      {noSource ? (
        <ToolbarAbsent kind="SOURCE_INVALID" label="Review changes" reason={DOCK_NO_SOURCE.review} />
      ) : dr === null ? (
        <ToolbarAbsent kind={ctaKind} label="Review changes" reason={cta.reason ?? DOCK_DRAFT_READING} />
      ) : (
        <button type="button" className="an-btn quiet" title={parentId ? `opens the ${parentId} → ${dr} diff in Source` : `opens ${dr} in Source`} onClick={() => update({ dockTab: "source" })}>
          Review changes
        </button>
      )}
      <span className={`an-chip ${pack.resolved ? "plain" : "grey"}`} title={pack.title} data-runtime-pack>
        {pack.label}
      </span>
    </div>
  );

  const editorMode = registered ? "READ_ONLY" : "EDIT";
  // S12-P4A: Branch to edit is drafts.create (absent = disabled · NOT_ENABLED).
  const branchState: ActionState = actionState(createAffordance, NOT_OFFERED.create);
  const saveBlocked = !sessionDraft ? "save through 02 Write · this draft is not the session's" : saveAffordance && !saveAffordance.enabled ? reasonText(saveAffordance.reason_code) : saveAffordance ? null : "save not offered in this session";
  const sourceTab = (
    <div data-refine-source>
      {dockTools}
      {strip}
      {draft === null ? (
        <span className="mono an-absent">source UNBOUND · pick a draft above</span>
      ) : (
        <>
          {head && parent ? (
            <DiffView before={parent.source_text} after={head.source_text} beforeLabel={parent.revision_id} afterLabel={head.revision_id} />
          ) : parentId === null ? (
            <span className="mono an-note">{dr} is the first checkpoint · no parent revision to diff</span>
          ) : parentQuery.error ? (
            /* S12-P19 (p19c-D3): a child's parent revision lives in the parent draft; this draft's read answers 404. */
            <span className="mono an-absent" data-parent-absent>{`parent ${parentId} · not in this draft · no diff here`}</span>
          ) : (
            <span className="mono an-note">reading the parent revision…</span>
          )}
          <SourceEditor
            key={draft.draft_id /* S12-P7 (DX-335) */}
            revision={head ? { revision_id: head.revision_id, source_text: head.source_text, source_digest: head.source_digest } : null}
            mode={editorMode}
            bufferKey={{ actor, draftId: draft.draft_id } /* S12-P7 (DX-335): the same tab buffer 02 keeps */}
            onSave={registered ? undefined : saveSource}
            onReloadHead={() => void refetchDraft()}
            onBranch={registered ? () => void branch() : undefined}
            saveBlockedReason={saveBlocked}
            branchBlockedReason={branchState.reason /* S12-P4A */}
          />
        </>
      )}
    </div>
  );
  const inputs = inputRows(target);
  const declaredInputs = contractInputRows(contract, draft?.head.source_digest ?? null); // S11-B1 (BR-60)
  const dock = {
    source: sourceTab,
    inputs: (
      <div data-refine-inputs>
        {dockTools}
        {/* S11-B1 (BR-60): the declarations of these bytes with fixed / default / user / agent kept apart; the preview contract stays the fallback. */}
        {declaredInputs ? (
          <>
            <div className="mono an-note">{INPUTS_DECLARED_HEAD}</div>
            {declaredInputs.map((row) => (
              <div key={row.name} data-input-declared={row.name}>
                <Kv k={row.name} v={row.declaration} title={row.span ? `${row.span} · ${SPAN_LOCATED_BY}` : SPAN_LOCATED_BY} width={96} />
                <div className="mono an-note" data-input-provenance={row.name}>
                  {row.provenance.join(" · ")}
                </div>
              </div>
            ))}
          </>
        ) : null}
        {declaredInputs ? null : <div className="mono an-note">{INPUTS_HEAD}</div>}
        {declaredInputs ? null : inputs ? (
          inputs.map((row) => <Kv key={row.name} k={row.name} v={`${row.kind} ${row.range} · pin ${row.pin ?? "not pinned"}`} width={96} />)
        ) : (
          <span className="mono an-absent">NOT_EVALUATED · no preview contract on these bytes</span>
        )}
        <div className="mono an-note">{EXAMPLE_PINS}</div>
        <Kv k="selected by" v="QuantBT UNBOUND" absent title="nothing selected · no run bound" width={96} />
      </div>
    ),
    problems: (
      <div data-refine-problems>
        {dockTools}
        {strip}
        {/* S12-P4A (QF-03-13): the agent's fix of this draft (the session's open proposal), applied or rejected here; the state is the server's receipt. */}
        {fixProposalId !== null ? (
          <div className="an-refine-card-actions" role="group" aria-label="Proposed fix" data-fix-proposal={fixProposalId}>
            <span className="mono">
              fix · {fixProposalId} · {fixProposal ? `base ${fixProposal.base_revision_id} · ${fixProposal.summary.title}` : "reading the proposal…"}
            </span>
            <ActionButton
              affordance={fixApplyAffordance}
              label="Apply fix"
              reasonLabel="Apply fix"
              absentReason={NOT_OFFERED.apply}
              localReason={fixProposal === null ? "reading the proposal" : fixBusy !== null ? "sent · waiting for the server's answer" : null}
              does={`proposal.apply · ${fixProposalId} on ${dr ?? "the head"} · a new checkpoint · check it again after`}
              variant="accent"
              pending={fixBusy === "apply"}
              onClick={() => void applyFix()}
            />
            <ActionButton
              affordance={fixRejectAffordance}
              label="Reject"
              reasonLabel="Reject"
              absentReason={NOT_OFFERED.reject}
              localReason={fixBusy !== null ? "sent · waiting for the server's answer" : null}
              does={`proposal.reject · ${fixProposalId} · the source is unchanged`}
              variant="quiet"
              pending={fixBusy === "reject"}
              onClick={() => void rejectFix()}
            />
          </div>
        ) : null}
        {fixReceipt ? (
          <div className="mono an-note" role="status" data-fix-receipt>
            {fixReceipt}
          </div>
        ) : null}
        <ul className="an-refine-problems">
          {problems.map((row) => (
            <li key={row.key} className="an-refine-problem" data-problem={row.chip}>
              <span className={`an-chip ${row.tone}`}>{row.chip}</span>
              <span className="mono" title={row.title}>
                {row.text}
              </span>
              {row.nativeCode ? <span className="an-chip red mono" data-native-code>{row.nativeCode}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    ),
    plots: (
      <div data-refine-plots>
        {dockTools}
        <div className="mono an-note">{PLOTS_HEAD}</div>
        {bindingRows(head?.plot_binding ?? null).map((row) => (
          <div key={row} className="mono an-console-line">
            {row}
          </div>
        ))}
        <div className="mono an-absent">helpers · {HELPER_NOT_COMPUTED}</div>
      </div>
    ),
    console: (
      <div data-console>
        {dockTools}
        <div className="mono an-note">{CONSOLE_HEAD}</div>
        {validation?.upstream_parse ? (
          <div className="mono an-console-line">
            parse · {validation.revision_id} · {validation.upstream_parse.source_file_ref} · {validation.upstream_parse.parse_ok ? "ok" : "parse_ok false"} · expires {utcTime(validation.upstream_parse.expires_at_utc_ms)}
          </div>
        ) : (
          <div className="mono an-absent">{dr === null ? "parse · NOT_RUN · no source selected" : `parse · ${dr} · NOT_RUN`}</div>
        )}
        {validation?.upstream_gates ? (
          <div className="mono an-console-line">gates · {validation.upstream_gates.gate_receipt_id} · {gateCounts(validation.upstream_gates.gates)}</div>
        ) : (
          <div className="mono an-absent">gates · NOT_RUN</div>
        )}
        {parityOnHead?.e2 ? (
          <div className="mono an-console-line">
            E2 parity · {parityOnHead.preview_id} · {parityOnHead.e2.compared_bars} bars · {parityOnHead.e2.differing_bars} differ
          </div>
        ) : null}
        {receipt ? (
          <div className="mono an-console-line">
            register · {receipt.alpha_version_id} · {receipt.lifecycle_state} · Import receipt{receipt.mode === "REUSED_EXISTING" ? " · reused" : ""}
          </div>
        ) : null}
        <div className="mono an-absent">{RUN_LOG}</div>
      </div>
    ),
  };

  /* ---------------------------------------------------------- conversation */
  const entries = conversationEntries(projection);
  const failure = projection.lastFailure; // S12-P22B (F39)
  const receiptEntries = projection.receipts;
  const checkpointCard = draft ? (
    <Card
      kind="Checkpoint"
      chip="teal"
      title={`${dr} · ${version ?? "version not parsed"} · ${registered ? "registered" : "workspace draft"}`}
      status={{ label: draft.head.kind === "APPLY" ? "APPLIED" : draft.head.kind, tone: "teal" }}
      data="checkpoint"
      foot={
        <ActionRow
          className="an-refine-card-actions"
          label="Checkpoint actions"
          trail={[
            {
              name: "Review changes",
              label: "Review changes",
              state: { enabled: true, reason: null, detail: null },
              variant: "quiet",
              does: parentId ? `opens the ${parentId} → ${dr} diff in Source` : `opens ${dr} in Source`,
              onClick: () => update({ dockTab: "source" }),
            },
            {
              name: "Test parity",
              label: "Test parity",
              actionId: "preview.request",
              variant: "quiet",
              does: `preview.request · REFACTOR_PARITY · ${parentId ?? "parent"} against ${dr} · same pins, data, warmup and loader · preview lane · nothing goes to QuantBT`,
              state:
                parentId === null
                  ? blocked(`no parent revision · parity compares the parent with ${dr}`, "SOURCE_INVALID")
                  : bindingRef === null
                    ? blocked(reasonText("AI_NATIVE_REASON_NO_MARKET_BINDING"), "SOURCE_INVALID")
                    : target === null
                      ? blocked("no target preview on the chart · pins and window come from it", "SOURCE_INVALID")
                      : conversation.mode === "ASK"
                        ? blocked("Ask never edits · switch to Build", "PRECONDITION")
                        : parityOfferedByChartCurrent(parityAffordance)
                          ? { enabled: true, reason: null, detail: null, kind: null }
                          : actionState(parityAffordance, NOT_OFFERED.preview) /* S12-P4A: absent preview.request is not enabled */,
              onClick: () => void runParity(),
            },
          ]}
        />
      }
    >
      <Kv k="from" v={draft.head.proposal_id ? `${draft.head.proposal_id} · applied on 02` : `${draft.head.kind.toLowerCase()} · ${draft.head.author.toLowerCase()}`} width={64} />
      <Kv k="bytes" v={`${dr} · ${digest8(draft.head.source_digest)}`} title={draft.head.source_digest} width={64} />
      <Kv k="preview" v={target ? `${target.preview_id} · ${target.status}` : "NOT_EVALUATED"} absent={target === null} width={64} />
      <Kv k="gates" v={validation?.upstream_gates ? `${validation.upstream_gates.gate_receipt_id} · ${gateCounts(validation.upstream_gates.gates)}` : "NOT_RUN · Check candidate"} absent={!validation?.upstream_gates} width={64} />
    </Card>
  ) : null;

  const parityCard = parityOnHead ? (() => {
    const model = parityModel(parityOnHead);
    return (
      <Card kind="E2 parity" chip="gold" title={model.previewId} status={{ label: model.verdict, tone: model.tone }} data="parity">
        {model.rows.map((row) => (
          <Kv key={row.k} k={row.k} v={row.v} absent={row.absent} width={72} />
        ))}
      </Card>
    );
  })() : null;

  const alphaIdReason = draft !== null && draft.alpha_id === null ? alphaIdRefusal(alphaIdText.trim()) : null;

  const reviewCard =
    reviewOpen && validation && draft ? (
      <div className="an-msg" data-entry="review">
        <div className="who">
          <span className="agent">review</span>
          <span>{time(validation.created_at_utc_ms)}</span>
        </div>
        <div className="txt">{reviewMessage(validation.revision_id)}</div>
        <Card
          kind="Registration"
          chip="gold"
          title={`${draft.alpha_id ?? draft.draft_id} · ${version ?? "version not parsed"}`}
          status={{ label: "NOT_REGISTERED", tone: "grey" }}
          data="review"
          foot={
            <div className="an-refine-card-actions" role="group" aria-label="Registration review">
              <button
                ref={registerRef}
                type="button"
                className="an-btn accent"
                title={REGISTER_TITLE}
                disabled={registering || registerAffordance === null /* S12-P4A */ || alphaIdReason !== null /* S12-P6 */}
                aria-busy={registering || undefined}
                aria-describedby={alphaIdReason !== null ? "an-register-alpha-id-reason" : undefined}
                onClick={() => void register()}
                data-action-id="alpha.register_draft"
              >
                {REGISTER_LABEL}
              </button>
              <button
                type="button"
                className="an-btn quiet"
                title={CANCEL_TITLE}
                onClick={() => {
                  focusCtaOnClose.current = true;
                  setReviewOpen(false);
                }}
              >
                {CANCEL_LABEL}
              </button>
            </div>
          }
        >
          {/* S12-P11 (QE-T023 on the cell): a record of another draft on the same bytes (the axis is per digest) is never shown as this
           * draft's revision; the review names this draft's head and says where those bytes were checked. */}
          {validation.draft_id === draft.draft_id ? (
            <Kv k="bytes" v={`${validation.revision_id} · ${digest8(validation.source_digest)}`} title={validation.source_digest} width={64} />
          ) : (
            <>
              <Kv k="bytes" v={`${draft.head.revision_id} · ${digest8(draft.head.source_digest)}`} title={draft.head.source_digest} width={64} />
              <Kv k="checked" v={`${validation.validation_id} · same bytes checked in ${validation.draft_id}`} width={64} />
            </>
          )}
          {draft.alpha_id === null ? (
            <label className="an-lesson-field" data-register-alpha-id>
              <span className="an-lbl">alpha id</span>
              <input className="mono" aria-label="Alpha id" value={alphaIdText} onChange={(event) => setAlphaIdText(event.target.value)} spellCheck={false} autoComplete="off" />
              {alphaIdReason !== null ? (
                <span className="an-lbl" id="an-register-alpha-id-reason" data-register-alpha-id-reason>
                  {alphaIdReason}
                </span>
              ) : null}
            </label>
          ) : null}
          <Kv k="version" v={version ? `${version} · declared in the source` : "version not parsed · read at registration"} absent={version === null} width={64} />
          <Kv
            k="gates"
            v={
              validation.upstream_gates
                ? `${validation.upstream_gates.gate_receipt_id} · ${gateCounts(validation.upstream_gates.gates)} · expires ${utcTime(validation.upstream_gates.expires_at_utc_ms)}`
                : `NOT_RUN · ${validation.statement}`
            }
            title={validation.upstream_gates ? utcFull(validation.upstream_gates.expires_at_utc_ms) : undefined}
            width={64}
          />
          <Kv k="parity" v={parityText.v} absent={parityText.absent} width={64} />
          <Kv k="evidence" v={EVIDENCE_NONE} width={64} />
          <Kv k="scope" v={SCOPE_REGISTRATION} width={64} />
        </Card>
      </div>
    ) : null;

  const reusedLine =
    receipt?.mode === "REUSED_EXISTING"
      ? validation?.outcome === "REGISTERED_BYTES" && validation.source_digest === receipt.source_digest
        ? validation.statement
        : REUSED_SHORT
      : null;
  const registeredCard =
    registered && receipt ? (
      <div className="an-msg" data-entry="registered">
        <div className="who">
          <span className="agent">registry</span>
          <span>{time(receipt.registered_at_utc_ms)}</span>
        </div>
        <div className="txt">{registeredMessage(receipt.alpha_version_id, receipt.lifecycle_state, receipt.revision_id)}</div>
        <Card
          kind="Registration"
          chip="green"
          title={receipt.alpha_version_id}
          status={{ label: receipt.lifecycle_state, tone: receipt.lifecycle_state === "DRAFT" ? "green" : "gold" }}
          data="registered"
          foot={
            <div className="an-refine-card-actions">
              {prepareControl("Prepare experiment") /* S5-A1 */}
              <ActionButton affordance={createAffordance} label={BRANCH_LABEL} reasonLabel={BRANCH_LABEL} absentReason={NOT_OFFERED.create} does={BRANCH_TITLE} variant="quiet" onClick={() => void branch()} />
            </div>
          }
        >
          {reusedLine ? <Kv k="registry" v={reusedLine} width={72} /> : null}
          <Kv k="version" v={`${receipt.version_label ?? "version not published"} · registered`} width={72} />
          <ResolveLink target="attempt_lineage" targetRef={null} binding={{ alpha_id: receipt.alpha_id, alpha_version_id: receipt.alpha_version_id }} className="an-btn quiet mono an-drawer-link" aria-label={`open ${receipt.alpha_version_id} in Attempt Lineage`} title={`opens ${receipt.alpha_version_id} in QuantBT Attempt Lineage · read-only`} data-registered-open>
            open ›
          </ResolveLink>
          <Kv k="from" v={`${receipt.revision_id} · ${digest8(receipt.source_digest)}`} title={receipt.source_digest} width={72} />
          <Kv
            k="gates"
            v={receipt.gate_receipt_id ? `${receipt.gate_receipt_id}${validation?.upstream_gates?.gate_receipt_id === receipt.gate_receipt_id ? ` · ${gateCounts(validation.upstream_gates.gates)}` : ""}` : `NOT_RUN · ${REUSED_SHORT}`}
            absent={receipt.gate_receipt_id === null}
            width={72}
          />
          <Kv k="parity" v={parityText.v} absent={parityText.absent} width={72} />
          <Kv k="receipt" v={`Import receipt · replayed ${receipt.replayed ? "true" : "false"}`} title={`${receipt.registration_id} · ${receipt.mode}${receipt.recovered ? " · recovered" : ""}`} width={72} />
          <Kv k="evidence" v={EVIDENCE_NONE} width={72} />
          <Kv k="activation" v={ACTIVATION_TEXT} title={`activation ${receipt.activation}`} width={72} />
        </Card>
        {branched ? (
          <div className="mono an-note" role="status" data-branched>
            opened · {branched.draft_id} · head {branched.head.revision_id} · edit it on{" "}
            <OpenFocusButton label="02 Write" target="ai_native_write" sessionRef={sessionId} does="opens 02 Write on this session · the child draft is edited there" />
          </div>
        ) : null}
      </div>
    ) : registered ? (
      <div className="an-msg" data-entry="registered-pending">
        <div className="txt mono">registration {registrationId ?? "not named"} · reading the receipt · nothing is shown as registered before it is read</div>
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
      {draft === null ? (
        <div className="an-msg">
          <div className="who">
            <span className="agent">agent</span>
          </div>
          <div className="txt">No candidate is open. Pick a draft in this workspace, or ask a question: the chat works without a source.</div>
        </div>
      ) : null}
      {entries.map((entry) => {
        if (entry.kind === "turn") return <TurnMessage key={entry.turn.key} turn={entry.turn} runtimeLabel={projection.runtimeLabel} />;
        if (entry.kind === "interaction") {
          const interaction = entry.interaction;
          return (
            <div key={interaction.interaction_id} className="an-msg" data-entry="interaction">
              <SessionInteractionCard interaction={interaction} /* S12-P4B (QF-SH-13): reply and cancel */ />
            </div>
          );
        }
        if (entry.kind === "recover" && entry.recover === "FAILED" && failure && !providerOwnsFailure(snapshot?.axes.provider, failure.payload) /* S12-P22B (F39): the provider card draws its own */) {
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
      {/* S10-A1 (F7-19): the agent's preview.request cards of this draft, from the conversation (the status at request; the list says which one is current). */}
      {(projection.authoringCards ?? [])
        .filter((item) => item.card.kind === "PREVIEW_RECEIPT" && (draftId === null || item.card.draft_id === draftId))
        .map((item) => (
          <div key={item.key} className="an-msg" data-entry="preview-receipt">
            <div className="who">
              <span className="agent">agent · {item.toolName}</span>
              <span>{time(item.atUtcMs)}</span>
            </div>
            <PreviewReceiptCard card={item.card} current={item.card.kind === "PREVIEW_RECEIPT" && item.card.preview_id === facts.currentId} running={item.card.kind === "PREVIEW_RECEIPT" && item.card.preview_id === facts.runningId} />
          </div>
        ))}
      {conversation.actionRefusal ? ( // S12-P22: a refused Stop or Pause is drawn here too
        <div className="an-banner" role="alert">
          <span className="an-chip red">{conversation.actionRefusal.state}</span>
          <span>{conversation.actionRefusal.message}</span>
        </div>
      ) : null}
      {receiptEntries.map((item) => (
        <div key={item.key} className="an-msg" data-entry="receipt">
          <div className="who">
            <span className="agent">agent · tool</span>
            <span>{time(item.atUtcMs)}</span>
          </div>
          <ReceiptCard entry={item} />
        </div>
      ))}
      {checkpointCard ? <div className="an-msg" data-entry="checkpoint">{checkpointCard}</div> : null}
      {parityCard ? <div className="an-msg" data-entry="parity">{parityCard}</div> : null}
      {reviewCard}
      {registeredCard}
      {/* S12-P4A (QF-03-16, QF-03-17): the head moved since the last check — align on it and re-check, or ask a smaller question first. */}
      {view === "recover" && draft ? (
        <div className="an-msg" data-entry="recover">
          <Card kind="Recover" chip="gold" title={RECOVER_TITLE} status={{ label: "context stale", tone: "gold" }} data="recover"
            foot={
              <div className="an-refine-card-actions" role="group" aria-label="Recover">
                {confounded ? null /* A3-I (QF-03-16): the not-comparable card's Align re-checks the head, then prepares the matched plan */ : (
                  <button type="button" className="an-btn accent" title={ALIGN_DOES} disabled={aligning || checking || checkBlocked !== null} aria-busy={aligning || undefined} onClick={() => void alignAndCheck()} data-action-id="authoring.validate">
                    {ALIGN_LABEL}
                  </button>
                )}
                <button type="button" className="an-btn quiet" title={SMALLER_DOES} onClick={askSmaller} data-action-id="conversation.send">
                  {SMALLER_LABEL}
                </button>
                {checkBlocked !== null ? <span className="an-reason mono" data-reason data-reason-kind="NOT_ENABLED">{ALIGN_LABEL} · {checkBlocked}</span> : null}
              </div>
            }
          >
            <Kv k="checked" v={validation ? `${validation.revision_id} · ${digest8(validation.source_digest)}` : "no record on these bytes"} absent={validation === null} width={64} />
            <Kv k="head" v={`${draft.head.revision_id} · ${digest8(draft.head.source_digest)}`} title={draft.head.source_digest} width={64} />
          </Card>
        </div>
      ) : null}
      {confounded ? <MatchedPlanCard confounded={confounded} contract={contract} onRecheck={view === "recover" && draft && checkBlocked === null ? alignAndCheck : null} recheckBusy={aligning || checking} /> : null /* A3-I (QF-03-16) */}
      {view === "expired" ? (
        <div className="mono an-reason" role="status" data-expired-note>
          {EXPIRED_NOTE}
        </div>
      ) : null}
      {refusals.length > 0 ? (
        <div className="an-banner" role="alert" data-refine-refusal>
          {refusals.map((item) => {
            const native = item.details?.native_code ?? null;
            /* S12-P4A (QF-03-06): a version label the registry already holds → edit the declared version in Source. */
            const versionConflict = (native !== null && VERSION_CONFLICT_CODES.has(native)) || (item.code !== null && VERSION_CONFLICT_CODES.has(item.code));
            /* S12-P4A (QF-03-07): the checked / reviewed bytes are not the head → the head was read again; check it. */
            const bytesMoved = (item.code !== null && BYTES_MOVED_CODES.has(item.code)) || (native !== null && BYTES_MOVED_CODES.has(native));
            return (
              <span key={item.action} className="mono" data-refusal-action={item.action}>
                {item.action} · not done · {native ? `${item.details?.native_status ?? item.status} ${native} · ` : item.code ? `${item.code} · ` : ""}
                {item.message}
                {item.retryHint ? ` · ${item.retryHint}` : ""}
                {versionConflict ? (
                  <span data-next-action="version-conflict">
                    {" · "}
                    {VERSION_CONFLICT_NEXT}{" "}
                    <button type="button" className="an-btn quiet" title="opens the Source tab · the version is declared in the source" onClick={() => update({ dockTab: "source" })}>
                      Edit the version in Source
                    </button>
                  </span>
                ) : null}
                {bytesMoved ? (
                  <span data-next-action="bytes-moved">
                    {" · "}
                    {BYTES_MOVED_NEXT}{" "}
                    <button type="button" className="an-btn quiet" title={`authoring.validate on ${dr ?? "the head"} · the exact bytes the server holds`} disabled={checking || aligning} aria-busy={checking || undefined} onClick={() => void alignAndCheck()}>
                      Check again
                    </button>
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      ) : null}
      <div className="an-line" data-next-line>
        {flagOffReason ? `Next: ${flagOffReason}` : nextLine(view, reviewOpen)}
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
  const activityBranch: ActionState =
    sessionId === null ? blocked(BRANCH_NO_SESSION, "PRECONDITION") : branchGate.enabled ? { enabled: true, reason: null, detail: null } : blocked(branchGate.reason ?? "not offered", reasonKindOf(branchGate.reasonCode));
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
    {
      name: "Branch",
      label: "Branch",
      state: activityBranch,
      variant: "quiet",
      actionId: "navigation.resolve",
      does: BRANCH_OPENS,
      onClick: () => {
        if (sessionId !== null) void go("ai_native_next", sessionId);
      },
    },
  ];
  const localRows: { key: string; at: number | null; label: string; tone: string; detail: string }[] = [];
  if (validation) {
    localRows.push({
      key: `val-${validation.validation_id}`,
      at: validation.created_at_utc_ms,
      label: validation.outcome === "FAIL" || validation.outcome === "PARSE_FAILED" ? "blocked by contract" : "validating source",
      tone: validation.outcome === "FAIL" || validation.outcome === "PARSE_FAILED" ? "red" : "teal",
      detail: validation.upstream_gates
        ? `parse ${validation.upstream_gates.source_file_ref} · gates ${validation.upstream_gates.gate_receipt_id} · ${gateCounts(validation.upstream_gates.gates)}`
        : validation.statement,
    });
  }
  if (parityOnHead?.e2) {
    localRows.push({ key: `par-${parityOnHead.preview_id}`, at: parityOnHead.updated_at_utc_ms, label: "validating source", tone: "teal", detail: `E2 parity · ${parityOnHead.preview_id} · ${parityOnHead.e2.differing_bars} of ${parityOnHead.e2.compared_bars} bars differ` });
  }
  if (receipt) localRows.push({ key: `reg-${receipt.registration_id}`, at: receipt.registered_at_utc_ms, label: "registered", tone: "green", detail: `${receipt.alpha_version_id} · ${receipt.lifecycle_state}` });
  localRows.sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
  const nowDetail =
    reviewOpen ? `${REGISTER_LABEL} · registration scope` : view === "registered" ? receipt ? `${receipt.alpha_version_id} · ${receipt.lifecycle_state}` : "reading the receipt" : cta.label;
  const activityPanel = (
    <div className="an-activity">
      <div className="an-controls">
        <ActionRow className="row" label="Agent controls" trail={controls} reasonClassName="an-controls-reason" />
        {taskControls.steerForm /* S12-P4B (QF-SH-07) */}
        {conversation.controlNote ? <span className="mono an-note" role="status">{conversation.controlNote}</span> : null}
        <span className="mono an-note" style={{ fontStyle: "italic" }}>cancel run · NOT_AVAILABLE · Run Progress only</span>
      </div>
      <div data-activity-list>
        {projection.activity.map((row, index) => (
          <div key={`${row.type}-${row.sequence}-${index}`} className="an-activity-row" data-activity-row={row.type}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="mono an-note">{time(row.atUtcMs) ?? `seq ${row.sequence}`}</span>
              <span className={`an-chip ${row.tone}`} title={row.title}>{row.label}</span>
            </div>
            <span className="mono" style={{ fontSize: 10.5 }}>{row.detail}</span>
          </div>
        ))}
        {localRows.map((row) => (
          <div key={row.key} className="an-activity-row" data-activity-row="refine">
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="mono an-note">{time(row.at) ?? "now"}</span>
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
          <span className="mono" style={{ fontSize: 10.5 }}>{nowDetail}</span>
        </div>
      </div>
    </div>
  );

  /* --------------------------------------------------------------- context */
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      <Kv
        k="source"
        v={draft ? (registered && receipt ? `${receipt.alpha_version_id} · ${receipt.lifecycle_state} · ${digest8(receipt.source_digest)}` : `${dr} · ${version ?? "version not parsed"} · ${digest8(draft.head.source_digest)}`) : "UNBOUND"}
        absent={draft === null}
        width={64}
      />
      <Kv k="data" v={binding ? `${binding.symbol} ${binding.timeframe} · ${binding.source_kind}` : "UNBOUND · no market context"} absent={binding === null} width={64} />
      <Kv k="run" v="UNBOUND" absent title="nothing selected · no run bound" width={64} />
      <Kv k="pack" v={pack.resolved ? "alpha-source v1 · analyzer current · loader current" : "NOT_RESOLVED"} absent={!pack.resolved} title={pack.title} width={64} />
      <Kv k="gates" v={validation?.upstream_gates ? `${validation.upstream_gates.gate_receipt_id} · ${gateCounts(validation.upstream_gates.gates)}` : "NOT_RUN"} absent={!validation?.upstream_gates} width={64} />
      <Kv k="evidence" v={EVIDENCE_NONE} title="registration reads no evidence (RV45-04)" width={64} />
      <ProviderContext width={64} /* S8-A1 */ />
    </div>
  );

  /* -------------------------------------------------------------- composer */
  const composerChips: ComposerChip[] = [
    { label: "@chart", title: () => (binding ? `@chart → ${binding.binding_ref}` : "@chart · UNBOUND · no market context"), on: () => binding !== null,
      resolve: () => (binding ? [{ ref_kind: "MARKET", ref: binding.binding_ref }] : []) }, // S12-A3I (QF-SH-16)
    { label: "@source", title: () => (draft ? `@source → ${dr} · ${digest8(draft.head.source_digest)}` : "@source · UNBOUND · no source"), on: () => draft !== null,
      resolve: () => (draft ? [{ ref_kind: "DRAFT", ref: draft.draft_id }] : []) }, // S12-A3I (QF-SH-16): the draft on screen becomes the session's on Send
    { label: "@indicator", title: () => `@indicator · ${HELPER_NOT_COMPUTED}`, on: () => false },
    selectedRangeChip(brushed, pins, binding), // W3A (QF-SH-26): hi-fi 03 composer chip
    { label: "@run", title: () => "@run · UNBOUND · nothing selected", on: () => false },
    { label: "@window", title: () => "@window · UNBOUND · no run selected · no windows", on: () => false },
  ];
  // S11-F2: a registered version first (the registration receipt), then the server's navigation affordance.
  const verifyState =
    registered && receipt
      ? newRunGate.enabled
        ? { enabled: true, reason: null, detail: null }
        : { ...blocked(newRunGate.reason ?? "not offered", reasonKindOf(newRunGate.reasonCode)), detail: newRunGate.detail }
      : blocked(reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION"), "SOURCE_INVALID");
  const composerActions = (
    <>
      {registered ? prepareControl("Prepare experiment") : <AbsentAction kind="SOURCE_INVALID" label="Prepare experiment" reason="needs a registered version" does={prepareTitle(registeredVersion ?? "the registered version")} variant="quiet" /> /* S5-A1 */}
      {/* S11-F2 (A 3.4 / CA-10): both rows from the server's affordances; the reason is the server's when it publishes one. */}
      {counter.state.enabled ? (
        <button type="button" className="an-btn quiet" aria-busy={counter.pending || undefined} title={COUNTER_DOES} onClick={() => void counter.run()} data-action-id="analysis.find_counterexamples">
          Find counterexamples
        </button>
      ) : (
        <AbsentAction kind={counter.state.kind ?? "NOT_ENABLED"} label="Find counterexamples" reason={counter.state.reason ?? COUNTER_NOT_OFFERED} does={`${counter.state.detail ? `${counter.state.detail} · ` : ""}${COUNTER_DOES}`} variant="quiet" detail={counter.state.detail} />
      )}
      {verifyState.enabled && receipt ? (
        <button type="button" className="an-btn quiet" title={fullVerificationDoes(receipt.alpha_version_id)} onClick={() => void sendToVerification()} data-action-id="navigation.resolve">
          Send to full verification
        </button>
      ) : (
        <AbsentAction kind={verifyState.kind ?? "SOURCE_INVALID"} label="Send to full verification" reason={verifyState.reason ?? reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION")} does={fullVerificationDoes(registeredVersion ?? "the registered version")} variant="quiet" detail={verifyState.detail} />
      )}
      {/* end S11-F2 */}
    </>
  );
  // S11-F2: a picked action closes the popover, so its answer is drawn above the composer (the counter line is also announced).
  const actionNotes =
    counter.note || verifyRefusal ? (
      <div className="an-composer-notes" data-action-notes>
        {counter.note ? (
          <span className="an-reason mono" role={counter.note.refused ? "alert" : "status"} data-counter-note>
            {counter.note.line}
          </span>
        ) : null}
        {verifyRefusal ? (
          <span className="an-reason mono" role="alert" data-verify-refusal>
            not opened · {verifyRefusal}
          </span>
        ) : null}
      </div>
    ) : null;

  const dockTabs = [
    { id: "source" as const, label: "Source" },
    { id: "inputs" as const, label: "Inputs" },
    { id: "problems" as const, label: problemCount > 0 ? `Problems · ${problemCount}` : "Problems" },
    { id: "plots" as const, label: "Plots" },
    { id: "console" as const, label: "Console" },
  ];

  return (
    <AiNativeShell
      screenTitle={SCREEN_TITLE}
      screenId="03 Refine Candidate"
      currentStep="03"
      activity={chip}
      selectedWork={`selected · ${draft ? dr : "nothing"} · ${validation?.upstream_gates?.gate_receipt_id ?? "no gate receipt"}`}
      identityHead={identityHead}
      identityRest={identityRest}
      headerCta={headerCta}
      routeChip={
        <ResolveLink target="ai_native_capability" targetRef={null} className="an-chip grey" style={{ flex: "none" }} title="capability view lives in 00 Loop Map">
          route · capability on the Loop Map
        </ResolveLink>
      }
      layers={layers}
      tools={tools}
      inspector={inspector}
      toolbar={toolbar}
      centre={centre}
      dockStatus={`${dr ?? "no source"} · ${view.replace("_", " ")}`}
      dockTabs={dockTabs}
      initialDockTab="source"
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={
        <>
          {actionNotes /* S11-F2 */}
          <Composer controlAffordance={controlAffordance} chips={composerChips} placeholder="Ask about the chart, or describe a change to the draft…" actions={composerActions} />
        </>
      }
      footerLeft={`${PREVIEW_LABEL}${fixture ? ` · ${FIXTURE_FOOTER}` : ""}`}
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      announce={setLiveText} /* S8-A-F1 */
      overlay={
        <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region>
          {liveText}
        </div>
      }
    />
  );
}
