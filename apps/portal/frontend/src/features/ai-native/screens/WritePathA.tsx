/**
 * AI Native Loop — 02 Write indicator, Path A (source) (S4-A1; spec 02 §3
 * Path A, §4, §5, §8.4 Dock / Agent column, §9; S4_COMMON DX-111…DX-122).
 *
 * `usePathA` gives screen 02 everything Path A draws, from the server's read
 * models only: the cold-entry create / pick controls (`drafts.create`,
 * `GET authoring/sources`), the dock (`Source` editor or diff, `Inputs` from
 * the preview contract, `Plots` from the plot binding, `Console`), the header
 * CTA `Apply change`, the proposal card `Source change` with `Review diff`,
 * `Reject`, `Undo to <dr>`, the preview layers handed to the chart scene, the
 * identity line and the Path A Activity rows. One selector (`pathAView`)
 * feeds the header CTA, the card status, the dock status and `Update chart`.
 *
 * Writes: `drafts.create`, `drafts.save_revision` (CAS), `proposal.apply`,
 * `proposal.reject`, `draft.restore`, `preview.request` — each with one
 * idempotency key per click intent, reused on a retry, and nothing shown
 * before the server's receipt (`dr_0002` appears only from the apply
 * receipt). A stale base (409 `PROPOSAL_BASE_STALE`) is said in words and
 * offers a regenerate through `conversation.send`; nothing is forced.
 *
 * What this file never does: register, run QuantBT, edit registered bytes,
 * label a preview as a result, a fill or a position, compute a value, or
 * build a route from a string it was sent.
 */

import { PanelReturn } from "../shell/AiNativeShell";
import { LOCAL_DISABLED_REASON, reasonKindOf, type DisabledKind } from "../state/disabledReason"; // S12-P4A
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom"; // S12-P24

import { draftsApi, draftsDetails } from "../api/draftsClient";
import { toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import type {
  ActionAffordance,
  AiNativeBarsPage,
  AiNativeDraft,
  AiNativeDraftOriginRequest,
  AiNativeMarketBinding,
  AiNativePlotBinding,
  AiNativePlotBindingInput,
  AiNativePreview,
  AiNativePreviewPins,
  AiNativePreviewReceiptCard,
  AiNativeProposalCard,
  AiNativeProposalDetail,
  ContextRef,
  SessionSnapshot,
} from "../api/types";
import type { PreviewLayerInput } from "../chart/scene";
import { PlotHelperForm } from "./PlotHelperForm"; // W3A (QF-02-25)
import { PLOT_HELPER_COPY } from "../state/plotHelper"; // W3A (QF-02-25)
import { findAffordance } from "../api/actionDispatcher";
import { actionState, type ActionState, type RowControl } from "../shell/ActionButton";
import type { ActivityRow } from "../state/axes";
import type { AuthoringCardEntry } from "../state/conversation";
import {
  APPLY_LABEL,
  bindingRows,
  CARD_TITLE,
  cardApplyTitle,
  consoleRows,
  contractOf, // S11-B1
  declaredVersionText, // S11-B1
  draftPickHead, // S12-P7 (DX-335)
  draftPickIds, // S12-P7 (DX-335)
  fetchRevisionContract, // S11-B1
  previewPinsPlan, // S11-B1
  useRevisionContract, // S11-B1
  VERSION_NOT_READ, // S11-B1
  CONSOLE_GATES,
  digestHead,
  draftIdentity,
  draftKeys,
  EXAMPLE_PINS,
  GATES_ROW,
  HELPER_NOT_COMPUTED,
  INPUTS_HEAD,
  DOCK_NO_SOURCE, // S12-P30A
  dockSourceWait, // S12-P30A
  NOT_OFFERED, // S12-P4A
  inputRows,
  isTransit,
  lockedByRegistration, // S12-P9 (DX-337)
  pathAActivityRows,
  pathAView,
  PLOTS_HEAD,
  TEMPLATE_ID, // S12-P24
  PREVIEW_LABEL,
  previewFacts,
  previewLiveSubjects,
  previewTargetRef,
  proposalChip,
  reconcilePreviews,
  proposalRowTitle,
  rejectTitle,
  REVIEW_DIFF_TITLE,
  saveOutcomeOf,
  STALE_TEXT,
  useAuthoringSources,
  useDraft,
  useIntentKeys,
  usePreview,
  usePreviewList,
  useProposal,
  useRevision,
  versionOf,
  type LiveSubject,
  type PathAView,
} from "../state/drafts";
import type { RefineEntryState, WriteEntryState } from "../routes"; // S12-P24: WriteEntryState
import type { ScreenSendAction } from "../state/sendAction"; // S12-P20
import { asPolled } from "../state/useAnalysis";
import { pinPatch } from "../state/pinToSession"; // S12-A3I
import { COLD_TITLES, CONSOLE_HEAD, CONSOLE_PARSE, CONSOLE_PREVIEW, DRAFT_FROM_ANALYSIS, INPUTS_NA, PLOTS_NA } from "../state/writeIndicator";
import { DiffView } from "./DiffView";
import { SourceEditor, type SourceSaveOutcome } from "./SourceEditor";
import { RegisteredSourceView } from "./RegisteredSourceView"; // A3 U-R3 (BR-11)
import { Kv, ToolbarAbsent } from "./StartResearch";
import { OpenFocusButton } from "../shell/LibraryDialog"; // S11-A1 (sweep)

export { TEMPLATE_ID }; // S12-P24: moved to state/drafts.ts
/** Preview window when no earlier preview names one: the binding start, at most one bars page (≤ 2048, G:1340). */
const WINDOW_MAX = 2048;

export interface PathAContext {
  actor: string;
  workspaceKey: string;
  sessionId: string | null;
  snapshot: SessionSnapshot | null;
  binding: AiNativeMarketBinding | null;
  page: AiNativeBarsPage | null;
  interactionPending: boolean;
  /** The dock's Source tab: the diff draws only there, so Review diff brings it into view (QF-02-03). */
  sourceDock?: { open: boolean; show: () => void };
  refetchSnapshot: () => Promise<unknown>;
  sendMessage: (text: string, refs: ContextRef[], kind?: ScreenSendAction) => Promise<boolean>;
  /** S12-P29: why a control that sends a message waits right now, or null. */
  sendWait: string | null;
  patchPins: (patch: { pin: ContextRef[]; unpin: ContextRef[] } | null) => Promise<boolean>;
  pins: readonly ContextRef[];
  /** S12-P4A: without a session, the cold-entry read's session-less affordances (`drafts.create`); the snapshot's otherwise. */
  coldActions?: readonly ActionAffordance[] | null;
}

/** S12-P4A: one write affordance as a button state; absent is disabled with the NOT_OFFERED words (kind NOT_ENABLED), never enabled. */
export function writeState(affordance: ActionAffordance | null, notOffered: string, localReason: string | null = null): ActionState {
  return actionState(affordance, notOffered, localReason);
}

/**
 * S12-P13: right after `Start from template` / `Blank study` the editor shows the new draft while the snapshot read
 * before the create still answers NO_DRAFT (for about one refetch); that sentence would contradict the screen, so the
 * control reads a pending line until the snapshot catches up. Still disabled: nothing is enabled ahead of the server.
 */
export function snapshotBehind(affordance: ActionAffordance | null, draftId: string | null): string | null {
  return affordance !== null && !affordance.enabled && affordance.reason_code === "AI_NATIVE_REASON_NO_DRAFT" && draftId !== null
    ? LOCAL_DISABLED_REASON.snapshotBehind
    : null;
}

export interface PathA {
  view: PathAView;
  draft: AiNativeDraft | null;
  headerCta: ReactNode;
  coldControls: RowControl[];
  picker: ReactNode;
  dockSource: ReactNode | null;
  dockInputs: ReactNode;
  dockPlots: ReactNode;
  dockConsole: ReactNode;
  dockTools: ReactNode;
  scenePreviews: PreviewLayerInput[];
  plotBinding: AiNativePlotBinding | null;
  identity: { head: string; rest: string } | null;
  activityRows: ActivityRow[];
  renderCard: (entry: AuthoringCardEntry) => ReactNode;
  /** The snapshot's proposal when no conversation card carries it (for example a reload past the event window). */
  trailingCard: ReactNode;
  previewLabel: ReactNode;
  // S4-A1 F-05a
  /** The header chip from the proposal axis first (#6a); null falls back to the last Activity row. */
  chip: { label: string; tone: import("../state/axes").ChipTone; title: string } | null;
  /** Preview transitions and write receipts for the screen's one live region (#3). */
  liveSubjects: LiveSubject[];
  /** `Next: … → 03 Refine` with the exact head revision, or why it cannot open (#4); null when the Next line does not point to 03. */
  nextRefine: { state: RefineEntryState } | { reason: string } | null;
  // S11-B1 (BR-115)
  /** Path B `Draft a source from this`: `drafts.create` citing one analysis attempt; resolves null when created, else the refusal line. */
  draftFromAnalysis: (analysisId: string, attemptOrdinal: number) => Promise<string | null>;
}

/** A button with its own state: disabled reasons visible as text next to it (spec 02 §5). */
function StateButton({
  label,
  enabled,
  reason,
  title,
  onClick,
  pending = false,
  variant = "default",
  reasonLabel,
  kind = null,
}: {
  label: string;
  enabled: boolean;
  reason: string | null;
  title: string;
  onClick: () => void;
  pending?: boolean;
  variant?: "default" | "primary" | "quiet" | "accent";
  /** `null` prints the reason alone (spec 02 §5 header CTA: `applied · next: check in 03`). */
  reasonLabel?: string | null;
  /** S12-P4A (A2 §2.1): the kind of the reason. */
  kind?: DisabledKind | null;
}) {
  const reasonId = useId();
  return (
    <span className="an-action" data-path-a-action={label}>
      <button
        type="button"
        className={`an-btn ${variant === "default" ? "" : variant}`.trim()}
        disabled={!enabled || pending}
        aria-busy={pending || undefined}
        aria-describedby={reason ? reasonId : undefined}
        title={title}
        onClick={onClick}
      >
        {label}
      </button>
      {reason ? (
        <span id={reasonId} className="an-reason mono" data-reason data-reason-kind={kind ?? "PRECONDITION"}>
          {reasonLabel === null ? reason : `${reasonLabel ?? label} · ${reason}`}
        </span>
      ) : null}
    </span>
  );
}

/** A dock toolbar button: the reason lives in `title` (chart-shell chrome, spec 02 §5 exception) and in a screen-reader line. */
function DockTool({ label, enabled, title, onClick, pending = false, kind = "PRECONDITION" }: { label: string; enabled: boolean; title: string; onClick: () => void; pending?: boolean; /** S12-P4A */ kind?: DisabledKind }) {
  if (!enabled) return <ToolbarAbsent kind={kind} label={label} reason={title} />;
  return (
    <button type="button" className="an-btn quiet" title={title} disabled={pending} aria-busy={pending || undefined} onClick={onClick}>
      {label}
    </button>
  );
}

interface Receipt {
  revisionId: string;
  replayed: boolean;
}

function refusalLine(prefix: string, refusal: AiNativeRefusal): string {
  return `${prefix} · ${refusal.code ? `${refusal.code} · ` : ""}${refusal.message}`;
}

export function usePathA(ctx: PathAContext): PathA {
  const client = useQueryClient();
  const keys = useIntentKeys();
  const { actor, workspaceKey, snapshot, sessionId, binding, sourceDock } = ctx;
  const axes = snapshot?.axes ?? null;
  // S12-P24 (QF-01-07): a Start entry of 01 opens 02 on its draft; the id is history state, so a reload reads the same draft.
  const carriedDraft = (useLocation().state as Partial<WriteEntryState> | null)?.start_draft_id;
  const [createdDraftId, setCreatedDraftId] = useState<string | null>(typeof carriedDraft === "string" && carriedDraft.length > 0 && carriedDraft.length <= 200 ? carriedDraft : null);
  const draftId = axes?.draft?.draft_id ?? createdDraftId;

  const draftQuery = useDraft(actor, workspaceKey, draftId);
  const draft = draftQuery.data?.body ?? null;
  const headId = axes?.draft?.head_revision_id ?? draft?.head.revision_id ?? null;
  const headQuery = useRevision(actor, workspaceKey, draftId, headId);
  const head = headQuery.data?.body ?? null;
  // S11-B1 (BR-60): the head's static contract read (declared pins, value sources); an answer of another shape is "not read".
  const contractQuery = useRevisionContract(actor, workspaceKey, draft !== null ? draftId : null, draft !== null ? headId : null);
  const headContract = contractOf(contractQuery.data?.body ?? null);

  const axisProposalId = axes?.proposal?.proposal_id ?? null;
  const proposalQuery = useProposal(actor, workspaceKey, axisProposalId);
  const proposal = proposalQuery.data?.body ?? null;
  const baseQuery = useRevision(actor, workspaceKey, proposal ? proposal.draft_id : null, proposal?.base_revision_id ?? null);
  const base = baseQuery.data?.body ?? null;

  const listQuery = usePreviewList(actor, workspaceKey, draftId);
  const list = listQuery.data?.body ?? null;
  const rawFacts = previewFacts(list);
  // S4-A1 F-05a #1: the last preview the chart drew, kept while the list's current document is still read.
  const [lastDrawnId, setLastDrawnId] = useState<string | null>(null);
  const lastGoodQuery = usePreview(actor, workspaceKey, rawFacts.lastGoodId);
  const runningQuery = usePreview(actor, workspaceKey, rawFacts.runningId);
  const newestQuery = usePreview(actor, workspaceKey, rawFacts.newestId !== rawFacts.lastGoodId && rawFacts.newestId !== rawFacts.runningId ? rawFacts.newestId : null);
  const drawnQuery = usePreview(actor, workspaceKey, lastDrawnId !== rawFacts.lastGoodId ? lastDrawnId : null);
  const docs = useMemo(() => {
    const map = new Map<string, AiNativePreview>();
    for (const doc of [drawnQuery.data?.body, lastGoodQuery.data?.body, runningQuery.data?.body, newestQuery.data?.body]) if (doc) map.set(doc.preview_id, doc);
    return map;
  }, [drawnQuery.data, lastGoodQuery.data, runningQuery.data, newestQuery.data]);
  const reconciled = reconcilePreviews(rawFacts, docs, lastDrawnId);
  const facts = reconciled.facts;
  useEffect(() => {
    if (reconciled.shownId !== null) setLastDrawnId(reconciled.shownId);
  }, [reconciled.shownId]);
  /* The list says a preview became current while its cached document is behind: read the document now (no wait for the poll). */
  const { refetch: refetchLastGood } = lastGoodQuery;
  useEffect(() => {
    if (reconciled.refetchId !== null) void refetchLastGood();
  }, [reconciled.refetchId, list?.etag, refetchLastGood]);
  // end S4-A1 F-05a

  const [pickerOpen, setPickerOpen] = useState(false);
  const sourcesQuery = useAuthoringSources(actor, workspaceKey, pickerOpen);
  const [viewingSource, setViewingSource] = useState<{ alphaId: string; alphaVersionId: string } | null>(null); // A3 U-R3

  /* A new snapshot revision may carry a new head, proposal state or preview: read them again (ETag keeps it cheap). */
  const revision = snapshot?.snapshot_revision ?? null;
  const { refetch: refetchDraft } = draftQuery;
  const { refetch: refetchList } = listQuery;
  const { refetch: refetchProposal } = proposalQuery;
  useEffect(() => {
    if (draftId === null) return;
    void refetchDraft();
    void refetchList();
    if (axisProposalId !== null) void refetchProposal();
  }, [revision, draftId, axisProposalId, refetchDraft, refetchList, refetchProposal]);
  /* S11-B1: a new preview changes the user / agent pins of the head's contract read (its ETag names them). */
  const { refetch: refetchContract } = contractQuery;
  useEffect(() => {
    if (draft !== null && headId !== null) void refetchContract();
  }, [revision, list?.etag, draft, headId, refetchContract]);

  const [applying, setApplying] = useState(false);
  /* A second click before the re-render must not send a second request (DX-116 natural dedupe stays the server's backstop). */
  const inFlight = useRef<Set<string>>(new Set());
  const [applyReceipt, setApplyReceipt] = useState<(Receipt & { proposalId: string }) | null>(null);
  const [restoreReceipt, setRestoreReceipt] = useState<Receipt | null>(null);
  const [rejectReceipt, setRejectReceipt] = useState<{ proposalId: string; state: string } | null>(null); // S4-A1 F-05a #3
  const [note, setNote] = useState<{ scope: string; text: string } | null>(null);
  const [staleFromServer, setStaleFromServer] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const reviewDiff = () => {
    setShowDiff(true);
    sourceDock?.show();
  };
  const [busy, setBusy] = useState<string | null>(null);

  const applyAffordance = snapshot ? findAffordance(snapshot.available_actions, "proposal.apply") : null;
  // S12-P4A: every Path A write reads its own published affordance; absent = disabled (NOT_ENABLED), never enabled.
  const writeActions = snapshot ? snapshot.available_actions : ctx.coldActions ?? null;
  const createAffordance = writeActions ? findAffordance(writeActions, "drafts.create") : null;
  const rejectAffordance = snapshot ? findAffordance(snapshot.available_actions, "proposal.reject") : null;
  const restoreAffordance = snapshot ? findAffordance(snapshot.available_actions, "draft.restore") : null;
  const saveAffordance = snapshot ? findAffordance(snapshot.available_actions, "drafts.save_revision") : null;
  const previewAffordance = snapshot ? findAffordance(snapshot.available_actions, "preview.request") : null;
  const marketPinned = ctx.pins.some((pin) => pin.ref_kind === "MARKET");
  /* S11-B1 (BR-60): the pins the head's preview would carry; a declared range with no value disables `Update chart` with its reason. */
  const carriedPins = facts.lastGoodId ? docs.get(facts.lastGoodId)?.spec.pins ?? null : null;
  const headPins = previewPinsPlan(headContract, carriedPins);
  /* The apply receipt is the server's answer: the proposal reads as applied from it even before the snapshot catches up. */
  const appliedByReceipt = applyReceipt !== null && applyReceipt.proposalId === axisProposalId;
  const effectiveAxes = axes
    ? {
        ...axes,
        proposal:
          appliedByReceipt && axes.proposal
            ? { ...axes.proposal, state: "ACCEPTED" as const }
            : staleFromServer !== null && axes.proposal && axes.proposal.proposal_id === staleFromServer
              ? { ...axes.proposal, state: "STALE" as const }
              : axes.proposal,
      }
    : null;
  const view = pathAView({
    axes: effectiveAxes,
    mode: snapshot?.context.mode ?? null,
    draft,
    proposal,
    previews: facts,
    previewDocs: docs,
    interactionPending: ctx.interactionPending,
    applying,
    applyAffordance,
    previewAffordance,
    marketPinned,
    pinsBlocked: headPins.reason, // S11-B1
  });

  const invalidate = useCallback(() => {
    void client.invalidateQueries({ queryKey: draftKeys.root(actor, workspaceKey) });
    void ctx.refetchSnapshot();
  }, [actor, client, ctx, workspaceKey]);

  /* ----------------------------------------------------------- writes */

  const createDraft = useCallback(
    async (origin: AiNativeDraftOriginRequest, label: string) => {
      const intent = `create:${JSON.stringify(origin)}:${sessionId ?? "-"}`;
      setBusy(label);
      setNote(null);
      try {
        const written = await draftsApi.create({ origin, ...(sessionId ? { session_id: sessionId } : {}), idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        client.setQueryData(draftKeys.draft(actor, workspaceKey, written.body.draft_id), asPolled(written.body));
        setCreatedDraftId(written.body.draft_id);
        setPickerOpen(false);
        /* A pinned DRAFT wins the draft axis, so the new draft takes its pin or the screen stays on the old one (QF-02-33);
           S12-A3I: a first draft is pinned too, since the agent reads the pinned draft only. */
        if (sessionId !== null) await ctx.patchPins(pinPatch(ctx.pins, [{ ref_kind: "DRAFT", ref: written.body.draft_id }]));
        void ctx.refetchSnapshot();
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        setNote({ scope: "create", text: refusalLine(`${label} · not created`, toAiNativeRefusal(error)) });
      } finally {
        setBusy(null);
      }
    },
    [actor, client, ctx, keys, sessionId, workspaceKey],
  );

  // S11-B1 (BR-115): Path B `Draft a source from this` — one `drafts.create` citing the attempt; the refusal line goes back to the card.
  const draftFromAnalysis = useCallback(
    async (analysisId: string, attemptOrdinal: number): Promise<string | null> => {
      const origin: AiNativeDraftOriginRequest = { kind: "ANALYSIS", analysis_id: analysisId, attempt_ordinal: attemptOrdinal };
      const intent = `create:${JSON.stringify(origin)}:${sessionId ?? "-"}`;
      try {
        const written = await draftsApi.create({ origin, ...(sessionId ? { session_id: sessionId } : {}), idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        client.setQueryData(draftKeys.draft(actor, workspaceKey, written.body.draft_id), asPolled(written.body));
        setCreatedDraftId(written.body.draft_id);
        if (sessionId !== null) await ctx.patchPins(pinPatch(ctx.pins, [{ ref_kind: "DRAFT", ref: written.body.draft_id }])); // S12-A3I: the working draft
        void ctx.refetchSnapshot();
        return null;
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        return refusalLine(`${DRAFT_FROM_ANALYSIS} · not created`, toAiNativeRefusal(error));
      }
    },
    [actor, client, ctx, keys, sessionId, workspaceKey],
  );
  // end S11-B1

  const pickDraft = useCallback(
    async (picked: AiNativeDraft) => {
      if (sessionId === null) {
        setCreatedDraftId(picked.draft_id);
        setPickerOpen(false);
        return;
      }
      if (await ctx.patchPins(pinPatch(ctx.pins, [{ ref_kind: "DRAFT", ref: picked.draft_id }]))) setPickerOpen(false);
      setCreatedDraftId(picked.draft_id);
    },
    [ctx, sessionId],
  );

  const requestPreview = useCallback(
    async (revisionId: string, intentTail: string) => {
      if (draftId === null || binding === null) return;
      const lastGood = facts.lastGoodId ? docs.get(facts.lastGoodId) ?? null : null;
      const window = lastGood?.spec.window ?? { cursor_from: null, max_bars: Math.min(WINDOW_MAX, ctx.page?.bars.length || WINDOW_MAX), lead_in_bars: 0 };
      const intent = `preview:${draftId}:${revisionId}:${binding.binding_ref}:${intentTail}`;
      setBusy("Update chart");
      setNote(null);
      /* S11-B1 (BR-60): the revision's declared pins from its contract read, never `{}` for a declared range; an unread contract leaves the loader the authority. */
      const contract = await fetchRevisionContract(client, actor, workspaceKey, draftId, revisionId).catch(() => null);
      const plan = previewPinsPlan(contract, lastGood?.spec.pins ?? null);
      if (plan.pins === null) {
        setNote({ scope: "preview", text: `Update chart · not requested · ${plan.reason}` });
        setBusy(null);
        return;
      }
      const pins: AiNativePreviewPins = plan.pins;
      try {
        const written = await draftsApi.createPreview({
          draft_id: draftId,
          ...(sessionId ? { session_id: sessionId } : {}),
          target: { kind: "WORKSPACE_REVISION", revision_id: revisionId },
          mode: "TARGET",
          pins,
          binding_ref: binding.binding_ref,
          window,
          idempotency_key: keys.keyFor(intent),
        });
        keys.settle(intent);
        client.setQueryData(draftKeys.preview(actor, workspaceKey, written.body.preview_id), asPolled(written.body));
        void client.invalidateQueries({ queryKey: draftKeys.previews(actor, workspaceKey, draftId) });
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        setNote({ scope: "preview", text: refusalLine("Update chart · not requested", toAiNativeRefusal(error)) });
      } finally {
        setBusy(null);
      }
    },
    [actor, binding, client, ctx.page, docs, draftId, facts.lastGoodId, keys, sessionId, workspaceKey],
  );

  const apply = useCallback(async () => {
    if (proposal === null || headId === null || !view.apply.enabled) return;
    const intent = `apply:${proposal.proposal_id}:${proposal.payload_digest}:${headId}`;
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setApplying(true);
    setNote(null);
    try {
      const written = await draftsApi.apply(proposal.proposal_id, {
        expected_head_revision_id: headId,
        payload_digest: proposal.payload_digest,
        idempotency_key: keys.keyFor(intent),
      });
      keys.settle(intent);
      const receipt = { revisionId: written.body.revision.revision_id, replayed: written.replayed || written.body.replayed, proposalId: proposal.proposal_id };
      setApplyReceipt(receipt);
      setRestoreReceipt(null);
      invalidate();
      /* Spec 02 §3 step 6: preview on the accepted revision; the chart keeps the last good layer meanwhile. */
      if (binding !== null && marketPinned) void requestPreview(receipt.revisionId, `after-apply:${proposal.proposal_id}`);
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      const refusal = toAiNativeRefusal(error);
      if (refusal.code === "PROPOSAL_BASE_STALE") {
        setStaleFromServer(proposal.proposal_id);
        const details = draftsDetails(error);
        setNote({ scope: "apply", text: `${STALE_TEXT}${details?.current_head_revision_id ? ` · head ${details.current_head_revision_id}` : ""}` });
        invalidate();
      } else {
        setNote({ scope: "apply", text: refusalLine(`${APPLY_LABEL} · not applied`, refusal) });
      }
    } finally {
      inFlight.current.delete(intent);
      setApplying(false);
    }
  }, [binding, headId, invalidate, keys, marketPinned, proposal, requestPreview, view.apply.enabled]);

  const reject = useCallback(async () => {
    if (proposal === null) return;
    const intent = `reject:${proposal.proposal_id}`;
    setBusy("Reject");
    setNote(null);
    try {
      const written = await draftsApi.reject(proposal.proposal_id, { idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      setRejectReceipt({ proposalId: written.body.proposal_id, state: written.body.state });
      invalidate();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      setNote({ scope: "reject", text: refusalLine("Reject · not recorded", toAiNativeRefusal(error)) });
    } finally {
      setBusy(null);
    }
  }, [invalidate, keys, proposal]);

  const undo = useCallback(async () => {
    if (proposal === null || draftId === null || headId === null) return;
    const intent = `restore:${draftId}:${proposal.base_revision_id}:${headId}`;
    setBusy("Undo");
    setNote(null);
    try {
      const written = await draftsApi.restore(draftId, { restore_revision_id: proposal.base_revision_id, expected_head_revision_id: headId, idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      const restored = written.body.revision.revision_id;
      setRestoreReceipt({ revisionId: restored, replayed: written.replayed || written.body.replayed });
      invalidate();
      /* S4-A1 F-05a #6c: like after Apply, a preview of the restored head; the server's reuse answers `<dr> · preview reused`. */
      if (binding !== null && marketPinned) void requestPreview(restored, `after-restore:${restored}`);
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      setNote({ scope: "undo", text: refusalLine("Undo · not restored", toAiNativeRefusal(error)) });
      invalidate();
    } finally {
      setBusy(null);
    }
  }, [binding, draftId, headId, invalidate, keys, marketPinned, proposal, requestPreview]);

  const regenerate = useCallback(async () => {
    if (proposal === null || draftId === null) return;
    await ctx.sendMessage(`Regenerate the source change ${proposal.proposal_id} on the current head ${headId ?? "of the draft"}.`, [{ ref_kind: "DRAFT", ref: draftId }], "authoring.request");
  }, [ctx, draftId, headId, proposal]);

  const save = useCallback(
    async (sourceText: string, expected: string): Promise<SourceSaveOutcome> => {
      if (draftId === null) return { kind: "REFUSED", code: null, message: "no draft" };
      const intent = `save:${draftId}:${expected}:${sourceText}`;
      try {
        const written = await draftsApi.saveRevision(draftId, { expected_head_revision_id: expected, source_text: sourceText, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        invalidate();
        return { kind: "SAVED", revisionId: written.body.revision.revision_id };
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        const refusal = toAiNativeRefusal(error);
        if (refusal.code === "DRAFT_HEAD_CONFLICT") void refetchDraft();
        return saveOutcomeOf(error, refusal.message);
      }
    },
    [draftId, invalidate, keys, refetchDraft],
  );

  /* W3A (QF-02-25): Plot helper saves one revision with the head's bytes and the binding plus a HELPER layer (drafts.save_revision). */
  const saveHelper = useCallback(
    async (next: AiNativePlotBindingInput): Promise<string> => {
      if (draftId === null || head === null) return "helper layer not saved · no draft";
      const intent = `bind:${draftId}:${head.revision_id}:${JSON.stringify(next)}`;
      try {
        const written = await draftsApi.saveRevision(draftId, { expected_head_revision_id: head.revision_id, source_text: head.source_text, plot_binding: next, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        invalidate();
        return `${written.body.revision.revision_id} saved · helper layer bound · the source bytes are unchanged · Update chart previews it`;
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        const refusal = toAiNativeRefusal(error);
        if (refusal.code === "DRAFT_HEAD_CONFLICT") void refetchDraft();
        return refusalLine("helper layer not saved", refusal);
      }
    },
    [draftId, head, invalidate, keys, refetchDraft],
  );

  /* ---------------------------------------------------------- header CTA */
  // S12-P4A: the kind of the Apply reason (absent affordance → NOT_ENABLED; the server's code → its kind; a state of the draft → PRECONDITION).
  const applyKind: DisabledKind = view.apply.reason === NOT_OFFERED.apply ? "NOT_ENABLED" : applyAffordance && !applyAffordance.enabled ? reasonKindOf(applyAffordance.reason_code) : "PRECONDITION";
  const headerCta = (
    <span className="an-header-cta" data-header-cta>
      <StateButton label={APPLY_LABEL} enabled={view.apply.enabled} reason={view.apply.reason} kind={applyKind} reasonLabel={null} title={view.apply.title} variant="accent" pending={applying} onClick={() => void apply()} />
    </span>
  );

  /* ------------------------------------------------------------ cold entry */
  const coldControls: RowControl[] = [
    {
      name: "Blank study",
      label: "Blank study",
      state: writeState(createAffordance, NOT_OFFERED.create, busy !== null && busy !== "Blank study" ? LOCAL_DISABLED_REASON.pending : null),
      does: `drafts.create · ${COLD_TITLES.blank}`,
      actionId: "drafts.create",
      pending: busy === "Blank study",
      onClick: () => void createDraft({ kind: "BLANK" }, "Blank study"),
    },
    {
      name: "Start from template",
      label: "Start from template",
      state: writeState(createAffordance, NOT_OFFERED.create, busy !== null && busy !== "Start from template" ? LOCAL_DISABLED_REASON.pending : null),
      does: `drafts.create · ${COLD_TITLES.template}`,
      actionId: "drafts.create",
      pending: busy === "Start from template",
      onClick: () => void createDraft({ kind: "TEMPLATE", template_id: TEMPLATE_ID }, "Start from template"),
    },
    {
      name: "Pick a source",
      label: "Pick a source",
      state: { enabled: true, reason: null, detail: null },
      does: COLD_TITLES.pick,
      actionId: "authoring.sources",
      onClick: () => setPickerOpen((open) => !open),
    },
  ];

  /* --------------------------------------------------------------- picker */
  const sources = sourcesQuery.data?.body ?? null;
  const pickCreate = writeState(createAffordance, NOT_OFFERED.create); // S12-P4A
  const picker = pickerOpen ? (
    <div className="an-picker" role="group" aria-label="Source picker" data-source-picker>
      <div className="an-lbl">Pick a source</div>
      {sourcesQuery.error ? (
        <span className="mono an-reason" role="alert">
          {refusalLine("sources not read", toAiNativeRefusal(sourcesQuery.error))}
        </span>
      ) : sources === null ? (
        <span className="mono an-note">reading sources…</span>
      ) : (
        <>
          <div className="an-picker-section" data-picker-section="drafts">
            <span className="mono an-note">this workspace · drafts</span>
            {sources.drafts.entries.length === 0 ? <span className="mono an-absent">no workspace draft yet</span> : null}
            {sources.drafts.entries.map((entry) => (
              <button
                key={entry.draft_id}
                type="button"
                className="an-btn quiet mono an-picker-row"
                title={`pins ${entry.draft_id} as the source of this conversation · nothing is written to the draft`}
                onClick={() => void pickDraft(entry)}
              >
                {/* S12-P7 (DX-335, walk-through #10): words first, ids secondary. */}
                <span data-pick-head>{`${draftPickHead(entry)} · ${lockedByRegistration(entry.registration, entry.origin) ? "opens read-only" : "editable"}`}</span>
                <span className="an-note" data-pick-ids>{` · ${draftPickIds(entry)}`}</span>
              </button>
            ))}
          </div>
          <div className="an-picker-section" data-picker-section="registered">
            <span className="mono an-note">registered · read-only · opens a child draft</span>
            {pickCreate.reason ? (
              <span className="mono an-reason" data-reason data-reason-kind={pickCreate.kind ?? "NOT_ENABLED"}>
                opens a child draft · {pickCreate.reason}
              </span>
            ) : null}
            {sources.registered.availability === "UNAVAILABLE" ? (
              <span className="mono an-absent">{`registered versions not read · ${sources.registered.absence?.code ?? "UNAVAILABLE"}`}</span>
            ) : sources.registered.entries.length === 0 ? (
              <span className="mono an-absent">no registered version in this workspace</span>
            ) : (
              sources.registered.entries.map((entry, index) => {
                const versionId = typeof entry.alpha_version_id === "string" ? entry.alpha_version_id : null;
                const label = [entry.alpha_id, entry.version ?? entry.version_label, entry.lifecycle_state].filter((part): part is string => typeof part === "string").join(" · ");
                const alphaOfRow = typeof entry.alpha_id === "string" ? entry.alpha_id : null;
                return versionId ? (
                  <span key={versionId} className="an-picker-pair">
                    <button
                      type="button"
                      className="an-btn quiet mono an-picker-row"
                      disabled={!pickCreate.enabled /* S12-P4A: drafts.create from its own row */}
                      title={pickCreate.reason ? `opens a child draft · ${pickCreate.reason}` : "opens a child draft · registered bytes stay immutable"}
                      onClick={() => void createDraft({ kind: "REGISTERED_VERSION", alpha_version_id: versionId }, "Pick a source")}
                    >
                      {`${label || versionId} · registered · read-only`}
                    </button>
                    {/* A3 U-R3 (BR-11): read the registered bytes without creating anything; also a version imported outside AI Native. */}
                    {alphaOfRow ? (
                      <button type="button" className="an-btn quiet mono" data-view-registered-source={versionId}
                        title="reads the registered bytes read-only · nothing is created"
                        onClick={() => setViewingSource({ alphaId: alphaOfRow, alphaVersionId: versionId })}>
                        View source
                      </button>
                    ) : null}
                  </span>
                ) : (
                  <span key={index} className="mono an-absent">
                    {`${label || "entry"} · no version id published`}
                  </span>
                );
              })
            )}
          </div>
        </>
      )}
      {note?.scope === "create" ? (
        <span className="mono an-reason" role="alert">
          {note.text}
        </span>
      ) : null}
      {viewingSource ? (
        <RegisteredSourceView actor={actor} workspace={workspaceKey} alphaId={viewingSource.alphaId} alphaVersionId={viewingSource.alphaVersionId}
          onBranch={() => void createDraft({ kind: "REGISTERED_VERSION", alpha_version_id: viewingSource.alphaVersionId }, "Pick a source")}
          branchBlockedReason={pickCreate.enabled ? null : pickCreate.reason ?? null} onClose={() => setViewingSource(null)} />
      ) : null}
    </div>
  ) : note?.scope === "create" ? (
    <span className="mono an-reason" role="alert">
      {note.text}
    </span>
  ) : null;

  /* ----------------------------------------------------------------- dock */
  const registered = view.registered;
  const editorRevision = head && head.revision_id === headId ? { revision_id: head.revision_id, source_text: head.source_text, source_digest: head.source_digest } : null;
  const diffOpen = showDiff && proposal !== null && base !== null;
  let dockSource: ReactNode | null = null;
  if (draftId !== null) {
    dockSource = (
      <div className="an-path-a-source" data-path-a-source>
        {diffOpen && proposal && base ? (
          <>
            <DiffView before={base.source_text} after={proposal.candidate_text} beforeLabel={base.revision_id} afterLabel={proposal.proposal_id} />
            <button type="button" className="an-btn quiet" title="back to the head bytes in the editor" onClick={() => setShowDiff(false)}>
              Back to source
            </button>
          </>
        ) : draftQuery.error ? (
          <span className="mono an-reason" role="alert">
            {refusalLine("draft not read", toAiNativeRefusal(draftQuery.error))}
          </span>
        ) : editorRevision === null ? (
          <span className="mono an-note">reading the head revision…</span>
        ) : (
          <SourceEditor
            key={draftId /* S12-P7 (DX-335): one editor per draft, so a kept buffer never moves to another draft */}
            revision={editorRevision}
            mode={registered ? "READ_ONLY" : "EDIT"}
            bufferKey={{ actor, draftId } /* S12-P7 (DX-335): unsaved edits survive a step change */}
            onSave={save}
            onReloadHead={() => void refetchDraft()}
            onBranch={headId ? () => void createDraft({ kind: "PARENT_REVISION", parent_revision_id: headId }, "Branch to edit") : undefined}
            saveBlockedReason={writeState(saveAffordance, NOT_OFFERED.save, snapshotBehind(saveAffordance, draftId)).reason /* S12-P4A, S12-P13 */}
            branchBlockedReason={writeState(createAffordance, NOT_OFFERED.create).reason /* S12-P4A */}
          />
        )}
        {note && note.scope !== "create" ? (
          <span className="mono an-reason" role="alert" data-path-a-note={note.scope}>
            {note.text}
          </span>
        ) : null}
      </div>
    );
  }

  const shown = facts.lastGoodId ? docs.get(facts.lastGoodId) ?? null : facts.runningId ? docs.get(facts.runningId) ?? null : null;
  const inputs = inputRows(shown);
  const dockInputs = (
    <div data-dock-inputs>
      <div className="an-dock-inputs-head">
        <span className="an-lbl">{inputs === null ? "Inputs · NOT_EVALUATED" : INPUTS_HEAD}</span>
        <span className="an-chip gold dash" data-example-pins>
          {EXAMPLE_PINS}
        </span>
      </div>
      {draftId === null ? (
        <span className="mono an-absent">{INPUTS_NA}</span>
      ) : inputs === null ? (
        <span className="mono an-absent">no preview contract read yet · parameter_space comes from a preview of these bytes</span>
      ) : (
        <table className="an-table mono" data-inputs-table>
          <thead>
            <tr>
              <th>name</th>
              <th>kind</th>
              <th>range</th>
              <th className={shown ? "an-th-id mono" : undefined}>{shown ? previewTargetRef(shown) : "pin"}</th>
            </tr>
          </thead>
          <tbody>
            {inputs.map((row) => (
              <tr key={row.name}>
                <td>{row.name}</td>
                <td>{row.kind}</td>
                <td>{row.range}</td>
                <td className={row.pin === null ? "an-absent" : undefined}>{row.pin ?? "NOT_APPLICABLE"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  const plotBinding = head?.plot_binding ?? null;
  const dockPlots = (
    <div data-dock-plots>
      <div className="mono an-note">{PLOTS_HEAD}</div>
      {draftId === null ? (
        <span className="mono an-absent">{PLOTS_NA}</span>
      ) : head === null ? (
        <span className="mono an-note">reading the plot binding…</span>
      ) : (
        <>
          {bindingRows(plotBinding).map((row) => (
            <div key={row} className="mono an-console-line" data-binding-row>
              {row} · bound · {head.revision_id}
            </div>
          ))}
          {proposal?.plot_binding_patch && proposal.state === "PROPOSED"
            ? bindingRows(proposal.plot_binding_patch).map((row) => (
                <div key={`c-${row}`} className="mono an-console-line" data-binding-row="candidate">
                  {row} · candidate · {proposal.proposal_id}
                </div>
              ))
            : null}
          <Kv k="binding" v={digestHead(head.binding_digest)} title={`${head.binding_digest} · covers every field except presentation`} width={64} />
          {plotBinding?.layers.some((layer) => layer.kind === "HELPER") ? (
            <div className="mono an-console-line" data-helper-row>
              helper plots · bound · drawn from the preview of these bytes · the worker proves each call
            </div>
          ) : (
            <div className="mono an-absent" data-helper-row>
              helper plots · {HELPER_NOT_COMPUTED}
            </div>
          )}
          <PlotHelperForm
            contract={headContract}
            binding={plotBinding}
            blocked={registered ? PLOT_HELPER_COPY.readOnly : writeState(saveAffordance, NOT_OFFERED.save, snapshotBehind(saveAffordance, draftId)).reason}
            onSave={saveHelper}
          />
        </>
      )}
    </div>
  );

  const consoleLines = consoleRows({ previews: list, facts, docs, binding });
  const dockConsole = (
    <div data-console>
      <div className="mono an-note">{CONSOLE_HEAD}</div>
      {draftId === null ? <div className="mono an-absent">{CONSOLE_PREVIEW}</div> : null}
      {consoleLines.map((line) => (
        <div key={line} className="mono an-console-line" data-console-preview>
          {line}
        </div>
      ))}
      <div className="mono an-absent">{CONSOLE_PARSE}</div>
      <div className="mono an-absent">{CONSOLE_GATES}</div>
    </div>
  );

  const reviewEnabled = proposal !== null && base !== null;
  /* S12-P4A (QF-02-23): the exact head revision the dock `Check` hands to 03 (never source text). */
  const refineHeadDigest = axes?.draft?.head_digest ?? (draft && draft.head.revision_id === headId ? draft.head.source_digest : null);
  const refineState: RefineEntryState | null =
    draftId !== null && headId !== null && refineHeadDigest !== null ? { source_ref: { kind: "WORKSPACE_REVISION", draft_id: draftId, revision_id: headId, digest: refineHeadDigest } } : null;
  /* S12-P30A (review 6): `draftId` comes from the snapshot axes, so "no source" waits for the snapshot; a draft read keeps its own words. */
  const sourceWait = dockSourceWait({ draftId, draftHeld: draft !== null, sessionId, snapshotHeld: snapshot !== null, draftRefusal: draftQuery.error ? toAiNativeRefusal(draftQuery.error) : null });
  const noSource = draftId === null && sourceWait === null;
  const dockTools = (
    <div className="an-dock-tools mono" role="group" aria-label="Editor toolbar">
        <PanelReturn label="Dock" />
      {/* S11-A1 (sweep): Check and Run open the focus where they run (03 Refine, 04 Verify) on this session. */}
      {/* S12-P4A (QF-02-23): through navigation.resolve, carrying the exact head revision (RefineEntryState) when one is read. */}
      {/* S12-P30A (walk-through #9): no source, nothing to check: the same state and words as 03 (hi-fi 02 draws no enabled Check without a source). */}
      {noSource ? <ToolbarAbsent kind="SOURCE_INVALID" label="Check" reason={DOCK_NO_SOURCE.check} /> : <OpenFocusButton label="Check" target="ai_native_refine" sessionRef={sessionId} state={refineState ?? undefined} does={refineState ? `opens 03 Refine on ${refineState.source_ref.revision_id} · Check candidate runs there on the exact head bytes` : "opens 03 Refine · Check candidate runs there on the exact head bytes"} />}
      <DockTool
        label="Update chart"
        enabled={view.update.enabled}
        title={sourceWait && !view.update.enabled ? sourceWait.reason : view.update.title}
        kind={noSource ? "SOURCE_INVALID" : sourceWait ? sourceWait.kind : view.update.reason === NOT_OFFERED.preview ? "NOT_ENABLED" : "PRECONDITION"}
        pending={busy === "Update chart"}
        onClick={() => {
          if (view.headId) void requestPreview(view.headId, `update:${facts.runningId ?? facts.currentId ?? "none"}`);
        }}
      />
      <DockTool
        label="Review changes"
        enabled={reviewEnabled}
        title={reviewEnabled ? REVIEW_DIFF_TITLE : noSource ? DOCK_NO_SOURCE.review : sourceWait ? sourceWait.reason : "no proposal · no changes"}
        kind={noSource ? "SOURCE_INVALID" : sourceWait ? sourceWait.kind : "PRECONDITION"}
        onClick={() => {
          if (sourceDock?.open === false) reviewDiff();
          else setShowDiff((open) => !open);
        }}
      />
      <OpenFocusButton label="Run with QuantBT" target="ai_native_verify" sessionRef={sessionId} does="opens 04 Verify · runs go through an approved plan there" />
    </div>
  );

  /* -------------------------------------------------------------- chart */
  const scenePreviews: PreviewLayerInput[] = [];
  if (shown) {
    /* S4-A1 F-05a #1: current is the list's word; the head's own preview or the open proposal's preview is never STALE. */
    const target = shown.spec.target;
    const live =
      shown.preview_id === rawFacts.currentId ||
      facts.runningId !== null ||
      (target.kind === "WORKSPACE_REVISION" && target.revision_id === headId) ||
      (target.kind === "PROPOSAL" && target.proposal_id === axisProposalId && (view.proposalWord === "PROPOSED" || view.proposalWord === "STALE"));
    scenePreviews.push({
      preview: shown,
      running_preview_id: facts.runningId,
      stale_reason: live ? null : `${shown.preview_id} ran on ${previewTargetRef(shown)} · head is ${headId ?? "not read"}`,
    });
  } else if (facts.newestId) {
    const newest = docs.get(facts.newestId);
    if (newest) scenePreviews.push({ preview: newest, running_preview_id: facts.runningId });
  }

  /* ------------------------------------------------------------ identity */
  const version = versionOf(shown, head?.source_digest ?? null);
  /* S11-B1 (BR-59): the head header's declared label (`declared 1.0.0`, never a registered version); an older header falls back to the preview contract. */
  const declared = draft ? declaredVersionText(draft.head) : VERSION_NOT_READ;
  const identity =
    draft && headId
      ? draftIdentity({
          draft,
          headId,
          version: declared !== VERSION_NOT_READ ? declared : version,
          proposalId: view.proposalWord === "PROPOSED" || view.proposalWord === "STALE" ? axisProposalId : null,
          restored: view.restoredFrom !== null,
          binding,
          pins: shown?.spec.pins ?? null,
        })
      : null;

  const activityRows = pathAActivityRows({ draft, proposal, previews: list, facts });

  /* --------------------------------------------------------- the card */
  const cardActions: CardActions = {
    view,
    headId,
    applying,
    busy,
    applyReceipt: appliedByReceipt ? applyReceipt : null,
    restoreReceipt,
    previewRow: proposalPreviewRow({ facts, docs, binding }),
    version,
    onApply: () => void apply(),
    onReject: () => void reject(),
    onUndo: () => void undo(),
    applyKind,
    rejectState: writeState(rejectAffordance, NOT_OFFERED.reject, busy !== null ? LOCAL_DISABLED_REASON.pending : null), // S12-P4A
    undoState: writeState(restoreAffordance, NOT_OFFERED.restore, busy !== null ? LOCAL_DISABLED_REASON.pending : null), // S12-P4A
    onReview: reviewDiff,
    onRegenerate: () => void regenerate(),
    regenerateWait: ctx.sendWait,
  };
  const renderCard = (entry: AuthoringCardEntry): ReactNode => {
    if (entry.card.kind === "PROPOSAL") {
      const live = entry.card.proposal_id === axisProposalId;
      return <ProposalCard key={entry.key} card={entry.card} detail={live ? proposal : null} actions={live ? cardActions : null} />;
    }
    return <PreviewReceiptCard key={entry.key} card={entry.card} current={entry.card.preview_id === facts.currentId} running={entry.card.preview_id === facts.runningId} />;
  };
  const trailingCard =
    axisProposalId !== null && proposal !== null ? (
      <ProposalCard
        card={{ kind: "PROPOSAL", proposal_id: proposal.proposal_id, draft_id: proposal.draft_id, base_revision_id: proposal.base_revision_id, payload_digest: proposal.payload_digest, title: proposal.summary.title, adds: proposal.summary.adds, keeps: proposal.summary.keeps, state: proposal.state }}
        detail={proposal}
        actions={cardActions}
      />
    ) : null;

  const previewLabel =
    scenePreviews.length > 0 ? (
      <span className="an-chip grey" data-preview-label title={`${TARGET_PANE_WORD} · never a fill or a position`}>
        {PREVIEW_LABEL}
      </span>
    ) : null;

  /* S4-A1 F-05a #3: receipts (server ids verbatim) and preview transitions, said once each by the screen. */
  const liveSubjects: LiveSubject[] = [
    ...previewLiveSubjects(list, facts, docs),
    ...(applyReceipt ? [{ key: `apply:${applyReceipt.proposalId}`, text: `apply · ${applyReceipt.proposalId} · checkpoint ${applyReceipt.revisionId}${applyReceipt.replayed ? " · replayed" : ""}`, state: `apply · ${applyReceipt.proposalId} · checkpoint ${applyReceipt.revisionId}${applyReceipt.replayed ? " · replayed" : ""}`, news: true }] : []),
    ...(rejectReceipt ? [{ key: `reject:${rejectReceipt.proposalId}`, text: `reject · ${rejectReceipt.proposalId} · ${rejectReceipt.state}`, state: `reject · ${rejectReceipt.proposalId} · ${rejectReceipt.state}`, news: true }] : []),
    ...(restoreReceipt ? [{ key: `restore:${restoreReceipt.revisionId}`, text: `restore · checkpoint ${restoreReceipt.revisionId} · history kept${restoreReceipt.replayed ? " · replayed" : ""}`, state: `restore · checkpoint ${restoreReceipt.revisionId} · history kept${restoreReceipt.replayed ? " · replayed" : ""}`, news: true }] : []),
  ];
  /* S4-A1 F-05a #4: the 02 → 03 handoff carries the exact head revision (never source text). */
  const headDigest = axes?.draft?.head_digest ?? (draft && draft.head.revision_id === headId ? draft.head.source_digest : null);
  const pointsTo03 = view.nextLine !== null && view.proposalWord !== "PROPOSED" && view.proposalWord !== "STALE";
  const nextRefine: PathA["nextRefine"] = !pointsTo03
    ? null
    : sessionId === null
      ? { reason: "no session · 03 opens on this session" }
      : draftId === null || headId === null || headDigest === null
        ? { reason: "no head revision read yet" }
        : { state: { source_ref: { kind: "WORKSPACE_REVISION", draft_id: draftId, revision_id: headId, digest: headDigest } } };
  // end S4-A1 F-05a

  return {
    chip: proposalChip(view.proposalWord, axisProposalId),
    liveSubjects,
    nextRefine,
    view,
    draft,
    headerCta,
    coldControls,
    picker,
    dockSource,
    dockInputs,
    dockPlots,
    dockConsole,
    dockTools,
    scenePreviews,
    plotBinding,
    identity,
    activityRows,
    renderCard,
    trailingCard,
    previewLabel,
    draftFromAnalysis, // S11-B1
  };
}

type AuthoringCard = AiNativeProposalCard | AiNativePreviewReceiptCard;
const TARGET_PANE_WORD = "signal_notional — target preview";

/** The card's `preview` row (spec 02 §8.4 Agent column), from the preview list and reads. */
function proposalPreviewRow(input: { facts: ReturnType<typeof previewFacts>; docs: ReadonlyMap<string, AiNativePreview>; binding: AiNativeMarketBinding | null }): { text: string; absent: boolean } {
  const bars = input.binding?.source_kind === "FIXTURE" ? "fixture bars" : input.binding?.source_kind === "VENUE" ? "venue bars" : "bound bars";
  const { facts, docs } = input;
  const lastGood = facts.lastGoodId ? docs.get(facts.lastGoodId) ?? null : null;
  if (facts.runningId && lastGood && facts.runningId !== lastGood.preview_id) return { text: `${facts.runningId} running · chart keeps ${lastGood.preview_id}`, absent: false };
  if (lastGood?.reused_from_preview_id) return { text: `${previewTargetRef(lastGood)} · preview reused`, absent: false };
  if (lastGood) return { text: `${lastGood.preview_id} · ${lastGood.spec.target.kind === "PROPOSAL" ? "candidate" : "head"} · ${bars}`, absent: false };
  if (facts.runningId) return { text: `${facts.runningId} running · nothing drawn yet`, absent: false };
  return { text: "no preview requested yet", absent: true };
}

interface CardActions {
  view: PathAView;
  headId: string | null;
  applying: boolean;
  busy: string | null;
  applyReceipt: (Receipt & { proposalId: string }) | null;
  restoreReceipt: Receipt | null;
  previewRow: { text: string; absent: boolean };
  version: string | null;
  onApply: () => void;
  onReject: () => void;
  onUndo: () => void;
  /** S12-P4A: `proposal.reject` / `draft.restore` from their own affordances (absent = disabled). */
  applyKind: DisabledKind;
  rejectState: ActionState;
  undoState: ActionState;
  onReview: () => void;
  onRegenerate: () => void;
  regenerateWait: string | null;
}

const CARD_TONE: Record<string, string> = { PROPOSED: "gold", STALE: "red", APPLIED: "green", ACCEPTED: "green", REJECTED: "grey", SUPERSEDED: "grey" };

/**
 * The proposal card `Source change` (spec 02 §8.4 Agent column): rows from
 * the PROPOSAL tool card and the proposal read; `Review diff`, `Reject`,
 * `Undo to <dr>` and the `example` `Apply change` (the same mutation as the
 * header CTA). Only the snapshot's proposal carries actions.
 */
export function ProposalCard({ card, detail, actions }: { card: AuthoringCard; detail: AiNativeProposalDetail | null; actions: CardActions | null }) {
  if (card.kind !== "PROPOSAL") return null;
  const base = detail?.base_revision_id ?? card.base_revision_id;
  const word = actions?.view.proposalWord ?? (card.state === "ACCEPTED" ? "APPLIED" : card.state);
  const resulting = actions?.applyReceipt?.revisionId ?? detail?.resulting_revision_id ?? null;
  const restored = actions?.restoreReceipt?.revisionId ?? (actions?.view.restoredFrom === base ? actions.headId : null);
  const adds = detail?.summary.adds ?? card.adds;
  const keeps = detail?.summary.keeps ?? card.keeps;
  return (
    <div className="an-acard an-proposal" data-proposal-card={card.proposal_id} data-proposal-state={word}>
      <div className="ah">
        <span className="an-chip teal">{CARD_TITLE}</span>
        <span className="t">{detail?.summary.title ?? card.title}</span>
        <span className={`an-chip ${CARD_TONE[word] ?? "grey"}`} data-proposal-chip>
          {word}
        </span>
      </div>
      <div className="ab">
        <Kv k="proposal" v={`${card.proposal_id} · base ${base} · payload ${digestHead(card.payload_digest, 4)}`} title={proposalRowTitle(base)} width={72} />
        <Kv k="adds" v={adds.length > 0 ? adds.join(" · ") : "nothing added"} absent={adds.length === 0} width={72} />
        <Kv k="keeps" v={keeps.length > 0 ? keeps.join(" · ") : "nothing listed"} absent={keeps.length === 0} width={72} />
        {actions ? <Kv k="preview" v={actions.previewRow.text} absent={actions.previewRow.absent} title={`preview receipt · ${PREVIEW_LABEL}`} width={72} /> : null}
        <Kv k="gates" v={GATES_ROW} width={72} />
        {word === "STALE" ? <Kv k="state" v={STALE_TEXT} title="the head moved after this proposal · apply refuses (CAS) · regenerate on the head" width={72} /> : null}
        {resulting ? (
          <Kv
            k="checkpoint"
            v={restored ? `${resulting} · then restore ${restored}` : `${resulting} · ${actions?.version ?? "version not read"} · from the apply receipt`}
            title={actions?.applyReceipt?.replayed ? "apply receipt · replayed · the same checkpoint as the first click" : "apply receipt · one checkpoint for source and plot refs"}
            width={72}
          />
        ) : null}
      </div>
      {actions ? (
        <div className="af" data-proposal-actions>
          <button type="button" className="an-btn quiet" title={REVIEW_DIFF_TITLE} onClick={actions.onReview}>
            Review diff
          </button>
          {word === "PROPOSED" ? (
            <>
              <StateButton
                label="Reject"
                enabled={actions.rejectState.enabled}
                reason={actions.rejectState.reason}
                kind={actions.rejectState.kind}
                title={rejectTitle(base)}
                pending={actions.busy === "Reject"}
                variant="quiet"
                onClick={actions.onReject}
              />
              <StateButton
                label={APPLY_LABEL}
                enabled={actions.view.apply.enabled}
                reason={actions.view.apply.reason}
                kind={actions.applyKind}
                title={cardApplyTitle(card.proposal_id, base)}
                pending={actions.applying}
                variant="primary"
                onClick={actions.onApply}
              />
            </>
          ) : null}
          {word === "STALE" ? (
            <StateButton
              label="Regenerate on the head"
              enabled={actions.regenerateWait === null}
              reason={actions.regenerateWait}
              kind={actions.regenerateWait === null ? null : "PRECONDITION"}
              title={`authoring.request · asks Build for a new proposal on ${actions.headId ?? "the head"} · never forces ${card.proposal_id}`}
              onClick={actions.onRegenerate}
            />
          ) : null}
          {word === "APPLIED" && resulting !== null && restored === null && actions.headId === resulting ? (
            <StateButton
              label={`Undo to ${base}`}
              enabled={actions.undoState.enabled}
              reason={actions.undoState.reason}
              kind={actions.undoState.kind}
              title={`draft.restore · new checkpoint with the ${base} bytes · runs and receipts are never deleted`}
              pending={actions.busy === "Undo"}
              onClick={actions.onUndo}
            />
          ) : null}
          {restored ? (
            <span className="mono an-note" data-restored>
              {`restored · ${restored}`}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The card of a `preview.request` tool call: what was requested, labelled as a preview; the current status is the list's. */
export function PreviewReceiptCard({ card, current, running }: { card: AuthoringCard; current: boolean; running: boolean }) {
  if (card.kind !== "PREVIEW_RECEIPT") return null;
  return (
    <div className="an-acard an-preview-receipt" data-preview-receipt={card.preview_id}>
      <div className="ah">
        <span className="an-chip grey">{PREVIEW_LABEL}</span>
        <span className="t mono">{card.preview_id}</span>
        <span className={`an-chip ${current ? "green" : running ? "teal" : "grey"}`}>{current ? "current" : running ? "running" : `${card.status} at request`}</span>
      </div>
      <div className="ab">
        <Kv k="mode" v={card.mode} width={72} />
        <Kv k="source" v={digestHead(card.source_digest)} title={card.source_digest} width={72} />
        <Kv k="draft" v={card.draft_id} width={72} />
      </div>
    </div>
  );
}
