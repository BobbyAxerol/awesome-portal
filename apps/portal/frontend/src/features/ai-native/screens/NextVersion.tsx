/**
 * AI Native Loop — 06 Next version (S7-A1; spec
 * `docs/screens/06_next_version.md` all, §8.4 verbatim; hi-fi `AI Native 06
 * Next Version.dc.html`, layout and copy only; S7_COMMON DX-207…DX-213,
 * DX-220; guide `G:479-499`).
 *
 * The same workspace shell as 01…05, focused on turning what was learned
 * into the next source and a recorded decision, two independent strands:
 *
 * Source strand. The lineage dock (S7-6: research relations by kind, the
 * registry lifecycle apart), `Create child draft` from the exact parent (a
 * registered version; it carries the decision 05 handed over as
 * `research_context`), the agent `Source change` card, the diff of the child
 * head against its origin bytes (`NOT_COMPUTED` when not both read), the
 * preview panes (`Preview — not a QuantBT result`), one `Register <version>`
 * handler for header and card opening one confirmation dialog, the native
 * refusal verbatim when a gate fails, and the `registered` card from the
 * Import receipt with `Create next draft` and `Prepare next experiment`
 * (S5's prepare wiring: one POST experiments, then 04 bound to the new
 * version).
 *
 * Decision strand. The decision in focus (the one 05 handed over, else the
 * newest proposal, else the newest accepted one) with the rows `kind`
 * `proposal` `observation` `assessment` `rivals` `effects` `supersedes`
 * `profile`; `Accept decision` against the profile revision on screen (user
 * route, nothing optimistic), the accepted state from the receipt, the CAS
 * conflict as a merge view with no second accept before a reload; `Reject`
 * with an optional reason; the `source` card when no run is bound (only
 * note-based DEPRIORITIZE / PAUSE, created PROPOSED then accepted on their
 * card); `Export capsule` (refs only, workspace download, provider egress
 * none) and `Retract` through the profile records.
 *
 * Product states, not fixture views: cold (no session: picker + chat, no run
 * required), no source, child draft, registered, decision proposed /
 * accepted / rejected / conflict, note-based, memory flag off (every memory
 * action disabled with its reason). One always-mounted polite live region
 * says each receipt once.
 *
 * What this screen never does: read "the latest run", give the child a run,
 * evidence or claim of its parent, call registry `supersedes` a research
 * parent, mark DRAFT or an `av_…` before the receipt, accept or upgrade
 * anything optimistically, reject a hypothesis, start a QuantBT run, format a
 * number, or build a route from a string it was sent.
 */

import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { findAffordance } from "../api/actionDispatcher";
import { aiNativeApi, memoryApi, MemoryApiError, memoryDetails, NOT_MODIFIED, type Fresh, type Revalidated } from "../api/aiNativeClient";
import { authoringApi, authoringDetails } from "../api/authoringClient";
import { draftsApi, draftsDetails } from "../api/draftsClient";
import { experimentsApi } from "../api/experimentsClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  ActionAffordance,
  AiNativeAlphaProfile,
  AiNativeCapsuleExportReceipt,
  AiNativeCapsuleManifest,
  AiNativeCompactionPage,
  AiNativeDecision,
  AiNativeDecisionKind,
  AiNativeAuthoringSources,
  AiNativeDraft,
  AiNativeDraftRevisionListPage,
  AiNativePreview,
  AiNativeRegistrationReceipt,
  AiNativeResearchLineage,
  // S11-B4
  AiNativeBranchList,
  AiNativeCapsuleImportReceipt,
  AiNativeCapsuleList,
  AiNativeCapsuleSelection,
  AiNativeEvaluationScope,
  // end S11-B4
} from "../api/types";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import type { ChartLegendAction, ChartPresentationPatch, ChartSelection } from "../chart/chartScene";
import { applyPresentation, buildScene, inspectAt, withCursor, type PreviewLayerInput } from "../chart/scene";
import { ALPHA_IMPORT_PATH, type NextEntryState, type VerifyEntryState } from "../routes";
import type { NextBranchEntryState } from "../routes"; // S11-F2 (C-L4)
import { AiNativeShell, trapTab } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, type ActionState, type RowControl } from "../shell/ActionButton";
import { Drawer, DrawerSection } from "../shell/Drawer";
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
// S8-A1
import { ProviderContext, RecoverRetry } from "../shell/ProviderPanel"; // S12-P22B: RecoverRetry
// end S8-A1
import { providerOwnsFailure } from "../state/provider"; // S12-P22B
import { failureLabel, headerActivity, reasonText, type ActivityRow, type ChipTone } from "../state/axes";
import { useConversation } from "../state/ConversationStore";
import { conversationEntries, stoppedByLine } from "../state/conversation";
import { digestHead, draftKeys, draftPickHead, draftPickIds /* S12-P7 (DX-335) */, isTransit, lockedByRegistration, previewFacts, useAlphaSources, useAuthoringSources, useDraft, useIntentKeys, usePreview, usePreviewList, useProposal, useRegisteredPages, useRevision } from "../state/drafts";
import { coreIdeaText, invariantTexts, useProfileWrites } from "../state/profileWrites"; // S10-A1
import {
  acceptedRows,
  acceptReceiptLine,
  acceptTitle,
  ACCEPT,
  ACTIONS_HEAD,
  ALLOWED,
  ASSESSMENT_NONE,
  BRANCH_REASON,
  BYTES_ROW,
  CANCEL,
  CANCEL_RUN_NOTE,
  CAPSULE_ACL,
  CAPSULE_EGRESS,
  capsuleReceiptLine,
  capsuleRefsLine,
  capsuleSelection,
  CAPSULE_TARGET,
  CAPSULES_OFF,
  compactionLine,
  CONFLICT_BLOCK,
  CONFLICT_HEAD,
  CORE_IDEA_ABSENT,
  CREATE_CHILD,
  CREATE_NEXT,
  createChildTitle,
  createNextTitle,
  decisionRows,
  DEPRIORITIZE,
  DEPRIORITIZE_TITLE,
  dockNote,
  evidenceNotRequired,
  expectedRevisionText,
  EXPORT_CAPSULE,
  exportTitle,
  focusDecision,
  fullVerificationTitle,
  IDENTITY_TITLE,
  inheritedText,
  KEEP_PROPOSAL,
  KEEP_TITLE,
  LIFECYCLE_ROW,
  MEMORY_OFF,
  NEEDS_REGISTERED,
  NEXT_REGISTERED,
  NO_ALPHA_DECISION,
  NO_EVIDENCE_YET,
  NOT_ALLOWED,
  NOTE_REASON_BLOCK,
  NOTE_RECORDED,
  parentOf,
  PREPARED_IN_04,
  PREPARE_NEXT,
  PREPARING,
  prepareNextTitle,
  PREVIEW_LABEL,
  RECEIPT_ROW,
  REGISTER_CARD_TITLE,
  REGISTER_CTA_TITLE,
  REGISTER_GO,
  REGISTER_GO_TITLE,
  REGISTER_LEAD,
  REGISTER_RESULT,
  REGISTER_STEPS,
  registeredMessage,
  registerLabel,
  registeredBytesReason, // S12-A3I
  checkedElsewhereReason, // S12-A3I
  registrationLine,
  REJECT,
  rejectReceiptLine,
  rejectTitle,
  RELOAD_REVIEW,
  RELOAD_REVIEW_TITLE,
  SCREEN_TITLE,
  STOP_HERE,
  STOP_HERE_TITLE,
  strengthLines,
  testClaimTitle,
  utcTime,
  type CardRow,
  // S11-B4
  allPicked,
  BRANCH,
  BRANCH_GO,
  BRANCH_HISTORY, // S12-A3I (QF-06-13)
  BRANCH_LEAD,
  BRANCH_PINS, // S12-A3I (QF-06-13)
  BRANCH_REASON_LABEL,
  BRANCH_TITLE,
  branchedFromLine,
  capsuleHistoryLine,
  capsuleManifestLine, // S12-P24 (QF-06-11)
  CAPSULE_SELECT_TITLE,
  CAPSULES_MORE,
  egressGateLine,
  IMPORT_CAPSULE,
  IMPORT_LEAD,
  IMPORT_PARSE_BLOCK,
  importReceiptLine,
  scopeLine,
  SELECTION_SERVER,
  serverSelectionLine,
  SWITCH_REASON_BLOCK,
  SWITCH_RETRO,
  SWITCH_RETRO_LEAD,
  SWITCH_RETRO_TITLE,
  type ServerPick,
  // end S11-B4
} from "../state/nextVersion";
import { memoryFlags, exposureUnitText } from "../state/readout";
import { pinnedAlphaOf } from "../state/readResults";
import { usePinWorkingDraft, WORKING_DRAFT_NOT_PINNED } from "../state/workingDraft"; // S12-A3I
import { declaredVersion, heldCopy, parityForHead, refineKeys, registeredEntries, RECEIPT_READING, useParityList, useRegistrationReceipt, useValidationRecord, type RegisteredEntry } from "../state/refine";
import { entryAlphaOf } from "../state/returnContext"; // S12-P29 (R3)
import { useBarsPage, useMarketBinding } from "../state/useAnalysis";
import { probeQuestion, probeSpecFrom } from "../state/verify";
import { useViewState } from "../state/ViewStateStore";
import { useWorkspace } from "../state/WorkspaceStore";
import { barsReadable, datasetOnlyText, pinnedMarketOf } from "../state/writeIndicator";
import { CheckCandidateRow } from "./CheckCandidate"; // S11-A1 (F10-05)
import { UnsavedBufferNotice } from "./UnsavedBufferNotice"; // S12-P7 (DX-335)
import { FullVerificationLine } from "../shell/FullVerificationLine"; // A3 W2D
import { SessionInteractionCard } from "./InteractionCard";
import { DockHead, LineageList, SourceDiff } from "./LineageDock";
import { ProfileRecords, RecordFoot, type ProfileRecord, type RecordActions } from "./ProfileRecords";
import { ReceiptCard } from "./ReceiptCard";
import { Composer, Kv, LayerGroup, LayerRow, ModelUsage, RETRY_ABSENT, retryBlockedReason, TurnMessage, type ComposerChip } from "./StartResearch";
import { useTaskControls } from "./TaskControls"; // S12-P4B (QF-SH-06…08)
// S12-P4A
import { LibraryButton } from "../shell/LibraryDialog";
import { reasonKindOf, type DisabledKind } from "../state/disabledReason";
import { useResolveNavigation } from "../state/navigation";
import type { ChartSelection as S12ChartSelection } from "../chart/chartScene";
import { ANALYZE_OPENS, BATCH_OPENS, CAPSULES_NEWER, COMPARE_OPENS, COUNTER_OPENS, DRAFTS_NOT_OFFERED, LESSON_OPENS, NO_SESSION_ROUTE, PROBE_TITLE } from "../state/nextVersion";
// end S12-P4A

const FIXTURE_FOOTER = "FIXTURE BARS · synthetic · not crypto-binance-1m";
/** S12-P11 w5 (walk-through #25): a draft with no alpha id (a template draft) is refused 422 REGISTRATION_ALPHA_ID_INVALID without one. */
const REGISTER_NEEDS_ALPHA_ID = "alpha id required · this draft has none · Register DRAFT on 03 Refine names it";

/** One read revalidated with its ETag (the module pattern); a 304 keeps the copy in hand. */
function useRevalidated<T>(key: readonly unknown[], enabled: boolean, read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>) {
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

function previewInput(preview: AiNativePreview): PreviewLayerInput["preview"] {
  return {
    ...preview,
    series: preview.series.map((series) => ({
      ...series,
      points_page: { ...series.points_page, points: series.points_page.points.map((point) => ({ ...point, history_spans_gap: point.history_spans_gap === true })) },
    })),
  };
}

/** A refusal line: what did not happen, the native code verbatim when the server named one, the screen copy. */
function refusalLine(action: string, error: unknown): string {
  const refusal = toAiNativeRefusal(error);
  const details = authoringDetails(error) ?? draftsDetails(error);
  const native = details?.native_code ? `${details.native_status ?? refusal.status} ${details.native_code} · ` : "";
  return `${action} · not done · ${native}${refusal.code ? `${refusal.code} · ` : ""}${refusal.message}`;
}

function Card({ kind, chip, title, status, children, foot, data }: {
  kind: string;
  chip: ChipTone;
  title: string;
  status: { label: string; tone: ChipTone } | null;
  children: ReactNode;
  foot?: ReactNode;
  data: string;
}) {
  return (
    <div className="an-acard an-next-card" data-next-card={data}>
      <div className="ah">
        <span className={`an-chip ${chip}`}>{kind}</span>
        <span className="t mono">{title}</span>
        {status ? (
          <span className={`an-chip ${status.tone}`} data-card-status>
            {status.label}
          </span>
        ) : null}
      </div>
      <div className="ab">{children}</div>
      {foot ? <div className="af an-next-card-foot">{foot}</div> : null}
    </div>
  );
}

function Rows({ rows, width = 92 }: { rows: readonly CardRow[]; width?: number }) {
  return (
    <>
      {rows.map((item) => (
        <div key={item.k} data-card-row={item.k}>
          <Kv k={item.k} v={item.v} absent={item.absent} title={item.title} width={width} />
        </div>
      ))}
    </>
  );
}

/** One button with its reason on the page (VD-V50-X-2), for controls whose state this screen composes. */
function Control({ label, state, does, onClick, variant = "quiet", pending = false, actionId, data }: {
  label: string;
  state: ActionState;
  does: string;
  onClick: () => void;
  variant?: "quiet" | "accent" | "primary";
  pending?: boolean;
  actionId: string;
  data?: string;
}) {
  if (!state.enabled) return <AbsentAction kind={state.kind ?? "NOT_ENABLED"} label={label} reason={state.reason ?? "not offered in this session"} does={does} variant={variant} detail={state.detail} />;
  return (
    <span className="an-action" data-action-id={actionId}>
      <button type="button" className={`an-btn ${variant}`} disabled={pending} aria-busy={pending || undefined} title={does} onClick={onClick} data-control={data ?? label}>
        {label}
      </button>
    </span>
  );
}

const ENABLED: ActionState = { enabled: true, reason: null, detail: null };
/* S12-P4A (A2 §2.1): every hard-coded disabled state names its kind (default PRECONDITION: a state of this session). */
const blocked = (reason: string, kind: DisabledKind = "PRECONDITION"): ActionState => ({ enabled: false, reason, detail: null, kind });

/** A sources page without its two sections (never the contract shape) reads as nothing listed, never a crash. */
function shapedSources(body: AiNativeAuthoringSources | undefined): AiNativeAuthoringSources | null {
  return body && body.registered && body.drafts ? body : null;
}

/** S12-P29 (R3): what the alpha an entry selected reached, from the route's `alpha_id` read. A count with a next page says so; the workspace named is the one the server read, the session's, whatever address the link came from. */
function selectionLine(alpha: string, selected: readonly RegisteredEntry[], sources: AiNativeAuthoringSources | null, refusal: AiNativeRefusal | null): string {
  if (sources === null) return refusal ? `${alpha} · NOT_READ · ${refusal.message}` : `${alpha} · reading the sources…`;
  const { registered } = sources;
  if (registered.availability !== "AVAILABLE") return [alpha, "NOT_READ", registered.absence?.code ?? "UNAVAILABLE", registered.absence?.native_code].filter(Boolean).join(" · ");
  const versions = selected.filter((item) => !item.builtIn).length;
  if (versions > 0) {
    const count = registered.next_cursor ? `${versions} of ${registered.total ?? "an unpublished number of"} registered versions read` : `${versions} registered version${versions === 1 ? "" : "s"}`;
    return `${alpha} · selected · ${count} · pick the version to start from · nothing is created until you do`;
  }
  if (selected.length > 0) return `${alpha} · selected · built-in · not editable in this loop · pick another parent`;
  if (registered.next_cursor) return `${alpha} · not on the pages read · 0 of ${registered.total ?? "an unpublished number of"} registered versions read`;
  return `${alpha} · NOT_FOUND · no registered version of this alpha in workspace ${sources.workspace_id}, the one AI Native read`;
}

/**
 * The confirmation dialog of this screen (`Register <v>`, `Export capsule`,
 * `Reject decision`): `aria-modal`, focus on the safe button, Tab trapped,
 * Esc closes, focus returns to the opener.
 */
function ConfirmDialog({ label, title, safe, go, goTitle, onGo, onClose, pending, refusal, children }: {
  label: string;
  title: string;
  safe: string;
  go: string;
  goTitle: string;
  onGo: () => void;
  onClose: () => void;
  pending: boolean;
  refusal: string | null;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const safeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    safeRef.current?.focus();
    return () => {
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTab(event, panel.current);
  };
  return (
    <div className="an-expand an-confirm" data-confirm={label}>
      <div className="an-expand-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="an-confirm-panel an-next-confirm" role="dialog" aria-modal="true" aria-label={label} onKeyDown={onKeyDown}>
        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
          <span className="an-confirm-title mono">{title}</span>
          <span style={{ flex: 1 }} />
          <span className="mono an-note">Esc</span>
        </div>
        {children}
        {refusal ? (
          <div className="an-reason mono" role="alert" data-confirm-refusal>
            {refusal}
          </div>
        ) : null}
        <div className="an-verify-actions">
          <button ref={safeRef} type="button" className="an-btn primary" onClick={onClose} data-confirm-safe>
            {safe}
          </button>
          <button type="button" className="an-btn quiet" title={goTitle} disabled={pending} aria-busy={pending || undefined} onClick={onGo} data-confirm-go>
            {go}
          </button>
        </div>
      </div>
    </div>
  );
}

interface Accepted {
  decision: AiNativeDecision;
  profileRevision: string;
  superseded: string | null;
}

interface Conflict {
  decisionId: string;
  current: string | null;
  acceptedSince: AiNativeDecision[];
}

interface LocalRow {
  key: string;
  at: number | null;
  label: string;
  tone: ChipTone;
  detail: string;
}

export function NextVersion() {
  const workspace = useWorkspace();
  const conversation = useConversation();
  const taskControls = useTaskControls(); // S12-P4B
  const { view: viewState, update } = useViewState();
  const client = useQueryClient();
  const location = useLocation();
  const keys = useIntentKeys();
  const goTo = useResolveNavigation(); // S12-P4A
  const [navNote, setNavNote] = useState<string | null>(null); // S12-P4A
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const { projection } = conversation;
  const entryDecision = (location.state as NextEntryState | null)?.decision_id ?? null;
  const entryAlpha = entryAlphaOf(location.state); // S12-P29 (R3): a selection on the cold picker, never a pin
  const actions = useMemo(() => snapshot?.available_actions ?? [], [snapshot]);
  const flags = memoryFlags(actions);
  const memory = flags.readout && sessionId !== null;
  const pins = useMemo(() => snapshot?.context.pinned_refs ?? [], [snapshot]);
  const runPinned = pins.some((ref) => ref.ref_kind === "RUN");

  /* -------------------------------------------------------------- source */
  const axisDraft = snapshot?.axes.draft ?? null;
  const [pickedDraftId, setPickedDraftId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const draftId = pickedDraftId ?? axisDraft?.draft_id ?? null;
  const draftQuery = useDraft(actor, workspaceKey, draftId);
  const draft: AiNativeDraft | null = draftQuery.data?.body ?? null;
  const dr = draft?.head.revision_id ?? null;
  const headQuery = useRevision(actor, workspaceKey, draftId, dr);
  const head = headQuery.data?.body ?? null;
  const revisionsKey = [...draftKeys.root(actor, workspaceKey), "revisions", draftId ?? "@none", dr ?? "@none"] as const;
  const revisionsQuery = useRevalidated<AiNativeDraftRevisionListPage>(revisionsKey, draftId !== null && dr !== null, (etag, signal) => draftsApi.revisions(draftId as string, { etag, signal }));
  const originHeader = revisionsQuery.data?.body.items.find((item) => item.seq === 1) ?? null;
  const originId = originHeader && originHeader.revision_id !== dr ? originHeader.revision_id : null;
  const originQuery = useRevision(actor, workspaceKey, draftId, originId);
  const origin = originQuery.data?.body ?? null;
  const parent = parentOf(draft);
  const parentLabel = parent?.id ?? null;
  const sessionDraft = draft !== null && axisDraft?.draft_id === draft.draft_id;
  const registerAffordance = sessionDraft ? findAffordance(actions, "alpha.register_draft") : null;
  const validationId = registerAffordance?.enabled ? registerAffordance.target_ref : null;
  const validationQuery = useValidationRecord(actor, workspaceKey, validationId);
  const heldValidation = validationQuery.data?.body ?? null;
  const validation = heldValidation && draft && heldValidation.draft_id === draft.draft_id && heldValidation.source_digest === draft.head.source_digest ? heldValidation : null;
  const version = declaredVersion(validation);
  /* S12-A3I (owner's demo): the check record on these bytes may be another draft's (the axis is per digest, a re-check reuses it),
     and registering it registers that draft; an unedited child's bytes are its parent's version already. Both say so, never wait. */
  const checkedElsewhere = heldValidation && draft && heldValidation.draft_id !== draft.draft_id && heldValidation.source_digest === draft.head.source_digest ? heldValidation.draft_id : null;
  const bytesRegisteredAs = draft !== null && draft.registration.state === "DRAFT" && !lockedByRegistration(draft.registration, draft.origin) ? draft.registration.alpha_version_id : null;
  const [registrationByDraft, setRegistrationByDraft] = useState<Record<string, string>>({});
  const registrationId = (draftId ? registrationByDraft[draftId] : undefined) ?? draft?.registration.registration_id ?? null;
  const receiptQuery = useRegistrationReceipt(actor, workspaceKey, registrationId);
  const heldReceipt = receiptQuery.data?.body ?? null;
  const receipt: AiNativeRegistrationReceipt | null = heldReceipt && draft && heldReceipt.draft_id === draft.draft_id ? heldReceipt : null;
  const registeredState = draft !== null && (lockedByRegistration(draft.registration, draft.origin) || receipt !== null); // S12-P7 (DX-334): an unedited child is the child
  const proposalId = snapshot?.axes.proposal?.proposal_id ?? null;
  const proposalQuery = useProposal(actor, workspaceKey, proposalId);
  const proposal = proposalQuery.data?.body ?? null;

  const { refetch: refetchDraft } = draftQuery;
  const snapshotRevision = snapshot?.snapshot_revision ?? null;
  const seenRevision = useRef<number | null>(null);
  useEffect(() => {
    if (draftId === null || snapshotRevision === null) return;
    if (seenRevision.current !== null && seenRevision.current !== snapshotRevision) void refetchDraft();
    seenRevision.current = snapshotRevision;
  }, [draftId, refetchDraft, snapshotRevision]);

  /* ------------------------------------------------------- alpha memory */
  const alphaId = pinnedAlphaOf(pins) ?? draft?.alpha_id ?? null;
  const profileKey = aiNativeKeys.profile(actor, workspaceKey, alphaId ?? "@none");
  const profileQuery = useRevalidated<AiNativeAlphaProfile>(profileKey, sessionId !== null && alphaId !== null, (etag, signal) => aiNativeApi.profile(alphaId as string, { etag, signal }));
  const heldProfile = profileQuery.data?.body ?? null;
  /* UXB-T009: a profile held for another alpha is never painted here. */
  const profile = heldProfile && heldProfile.alpha_id === alphaId ? heldProfile : null;
  const lineageKey = aiNativeKeys.lineage(actor, workspaceKey, alphaId ?? "@none");
  const lineageQuery = useRevalidated<AiNativeResearchLineage>(lineageKey, memory && alphaId !== null, (etag, signal) => memoryApi.lineage(alphaId as string, { etag, signal }));
  const heldLineage = lineageQuery.data?.body ?? null;
  const lineage = heldLineage && heldLineage.schema_version === "ai_native.research_lineage.v1" && heldLineage.alpha_id === alphaId ? heldLineage : null;
  const runtime = lineage?.source_kind ?? conversation.evidenceSource ?? null;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const compactionsKey = aiNativeKeys.compactions(actor, workspaceKey, sessionId ?? "@none");
  const compactionsQuery = useRevalidated<AiNativeCompactionPage>(compactionsKey, memory && (viewState.agentTab === "context" || detailsOpen), (etag, signal) =>
    memoryApi.compactions(sessionId as string, { etag, signal }),
  );
  // S11-B4 (BR-85, BR-112): this session's branches and evaluation scope, read when Activity shows them; a body that is not theirs is no answer (the S10 text stays).
  const activityShown = viewState.agentTab === "activity";
  const branchesKey = aiNativeKeys.branches(actor, workspaceKey, sessionId ?? "@none");
  const branchesQuery = useRevalidated<AiNativeBranchList>(branchesKey, sessionId !== null && activityShown, (etag, signal) => memoryApi.branches(sessionId as string, { etag, signal }));
  const heldBranches = branchesQuery.data?.body ?? null;
  const branchList = heldBranches && heldBranches.schema_version === "ai_native.branch_list.v1" && heldBranches.session_id === sessionId ? heldBranches : null;
  const scopeKey = aiNativeKeys.evaluationScope(actor, workspaceKey, sessionId ?? "@none");
  const scopeQuery = useRevalidated<AiNativeEvaluationScope>(scopeKey, sessionId !== null && activityShown, (etag, signal) => memoryApi.evaluationScope(sessionId as string, { etag, signal }));
  const heldScope = scopeQuery.data?.body ?? null;
  const evaluationScope = heldScope && heldScope.schema_version === "ai_native.evaluation_scope.v1" && heldScope.session_id === sessionId ? heldScope : null;
  // S11-B4 (BR-116): the server's bounded selection and the capsule history, read only while capsule export is offered.
  const capsulesOffered = memory && alphaId !== null && (findAffordance(actions, "capsules.prepare_export")?.reason_code ?? "AI_NATIVE_REASON_FLAG_OFF") !== "AI_NATIVE_REASON_FLAG_OFF";
  const selectionKey = aiNativeKeys.capsuleSelection(actor, workspaceKey, sessionId ?? "@none", alphaId ?? "@none");
  const selectionQuery = useRevalidated<AiNativeCapsuleSelection>(selectionKey, capsulesOffered, (etag, signal) => memoryApi.capsuleSelection(sessionId as string, alphaId as string, { etag, signal }));
  const heldSelection = selectionQuery.data?.body ?? null;
  const serverSelection = heldSelection && heldSelection.schema_version === "ai_native.capsule_selection.v1" && heldSelection.session_id === sessionId && heldSelection.alpha_id === alphaId ? heldSelection : null;
  const [capsuleCursors, setCapsuleCursors] = useState<string[]>([]);
  const capsulePage = capsuleCursors[capsuleCursors.length - 1] ?? null;
  const capsulesKey = aiNativeKeys.capsules(actor, workspaceKey, sessionId ?? "@none", capsulePage);
  const capsulesQuery = useRevalidated<AiNativeCapsuleList>(capsulesKey, capsulesOffered && detailsOpen, (etag, signal) => memoryApi.capsules(sessionId as string, { cursor: capsulePage, etag, signal }));
  const heldCapsules = capsulesQuery.data?.body ?? null;
  const capsuleList = heldCapsules && heldCapsules.schema_version === "ai_native.capsule_list.v1" && heldCapsules.session_id === sessionId ? heldCapsules : null;
  // end S11-B4

  /* --------------------------------------------------------- live region */
  const [liveText, setLiveText] = useState("");
  const liveSeen = useRef(new Set<string>());
  const announce = useCallback((line: string, key: string) => {
    if (liveSeen.current.has(key)) return;
    liveSeen.current.add(key);
    setLiveText(line);
  }, []);
  const [localRows, setLocalRows] = useState<LocalRow[]>([]);
  const pushRow = useCallback((item: LocalRow) => setLocalRows((prev) => (prev.some((row) => row.key === item.key) ? prev : [...prev, item])), []);
  // S11-F2 (C-L4): a branch created on the parent's 06 is announced once on the child's (the receipt the server returned there).
  const carriedBranch = (location.state as Partial<NextBranchEntryState> | null)?.branch ?? null;
  useEffect(() => {
    if (carriedBranch === null) return;
    announce(carriedBranch.line, `branch:${carriedBranch.branch_id}`);
    pushRow({ key: `brn-${carriedBranch.branch_id}`, at: carriedBranch.at_utc_ms, label: "branch created", tone: "teal", detail: carriedBranch.line });
  }, [announce, carriedBranch, pushRow]);

  /* ------------------------------------------------------------- chart */
  const bindingRef = pinnedMarketOf(pins);
  const bindingQuery = useMarketBinding(actor, workspaceKey, bindingRef);
  const binding = bindingQuery.data?.body ?? null;
  const barsQuery = useBarsPage(actor, workspaceKey, binding, null);
  const page = barsQuery.data?.body ?? null;
  const fixture = binding?.source_kind === "FIXTURE";
  const previewList = usePreviewList(actor, workspaceKey, binding ? draftId : null);
  const facts = previewFacts(previewList.data?.body ?? null);
  const targetQuery = usePreview(actor, workspaceKey, facts.lastGoodId);
  const target = targetQuery.data?.body ?? null;
  const parityList = useParityList(actor, workspaceKey, binding ? draftId : null);
  const parityId = parityForHead(parityList.data?.body ?? null, dr);
  const parityQuery = usePreview(actor, workspaceKey, parityId);
  const parity = parityQuery.data?.body ?? null;
  const chartPreview = parity ?? target;
  const [patches, setPatches] = useState<ChartPresentationPatch[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [chartSelection, setChartSelection] = useState<S12ChartSelection | null>(null); // S12-P4A: a brush draws a display-only band
  const scene = useMemo(() => {
    let built = buildScene({
      market: page && binding ? { page, snapshot: { ref: binding.snapshot.ref, digest: binding.snapshot.digest ?? null } } : null,
      previews: chartPreview ? [{ preview: previewInput(chartPreview), stale_reason: chartPreview.source_digest !== draft?.head.source_digest && chartPreview === target ? `source changed · the preview ran on an older revision` : null }] : [],
      binding: head?.plot_binding ?? null,
      max_display_rows: 600,
    });
    // S10-A1 (F10-07): 06 draws the parity parent solid and the child dashed, as its layer rows and chip say (the shared scene draws 03's dotted baseline).
    if (parity) {
      for (const layer of built.layers) {
        if (layer.kind !== "TARGET_PREVIEW") continue;
        built = applyPresentation(built, { op: "SET_STROKE", layer_id: layer.layer_id, stroke: layer.role === "BASELINE" ? "SOLID" : "DASHED" });
      }
    }
    // end S10-A1
    for (const patch of patches) built = applyPresentation(built, patch);
    if (chartSelection) built = { ...built, selection: chartSelection };
    return withCursor(built, cursor);
  }, [page, binding, chartPreview, target, draft, head, patches, cursor, parity, chartSelection]);

  /* ----------------------------------------------------- write plumbing */
  const inFlight = useRef<Set<string>>(new Set());
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  const setRefusal = (action: string, line: string | null) =>
    setRefusals((prev) => {
      const next = { ...prev };
      if (line === null) delete next[action];
      else next[action] = line;
      return next;
    });
  const run = useCallback(async (action: string, intent: string, body: (key: string) => Promise<void>, onError: (error: unknown) => void) => {
    if (inFlight.current.has(intent)) return;
    inFlight.current.add(intent);
    setPending((prev) => ({ ...prev, [action]: true }));
    try {
      await body(keys.keyFor(intent));
      keys.settle(intent);
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      onError(error);
    } finally {
      inFlight.current.delete(intent);
      setPending((prev) => ({ ...prev, [action]: false }));
    }
  }, [keys]);

  /* ------------------------------------------------- source strand writes */
  /* A decision accepted or rejected in this view stays in focus after the profile moves. */
  const [stickyDecision, setStickyDecision] = useState<string | null>(null);
  useEffect(() => setStickyDecision(null), [alphaId]);
  const focus = focusDecision(profile, stickyDecision ?? entryDecision); // S12-P19 (D1): what this view just did outranks the decision it was opened on
  const focused = focus.decision;
  const [accepted, setAccepted] = useState<Accepted | null>(null);
  const motivating = (entryDecision !== null && !focus.entryMissing ? entryDecision : null) ?? accepted?.decision.record_id ?? null;
  const draftsAffordance = findAffordance(actions, "drafts.create");
  const childParent = receipt?.alpha_version_id ?? (draftsAffordance?.enabled ? draftsAffordance.target_ref : null) ?? (parent?.kind === "REGISTERED_VERSION" ? parent.id : null);

  /* S12-A3I (owner's demo): the draft 06 works on is pinned as the session's DRAFT; a refused pin says so (`workingDraft.ts`). */
  const pinWorkingDraft = usePinWorkingDraft();
  const pinChosen = useCallback(
    async (chosen: string) => {
      const refused = await pinWorkingDraft(chosen);
      setRefusals((prev) => {
        const next = { ...prev };
        if (refused === null) delete next["context.update"];
        else next["context.update"] = `${chosen} · ${WORKING_DRAFT_NOT_PINNED} · ${refused}`;
        return next;
      });
    },
    [pinWorkingDraft],
  );

  const createChild = useCallback(
    (parentVersion: string) =>
      run(
        "drafts.create",
        `child:${parentVersion}:${motivating ?? "none"}`,
        async (key) => {
          const written = await draftsApi.create({
            origin: { kind: "REGISTERED_VERSION", alpha_version_id: parentVersion },
            ...(sessionId ? { session_id: sessionId } : {}),
            ...(memory && motivating ? { research_context: { decision_id: motivating } } : {}),
            idempotency_key: key,
          });
          setRefusal("drafts.create", null);
          setPickedDraftId(written.body.draft_id);
          setPickerOpen(false);
          await pinChosen(written.body.draft_id); // S12-A3I: the child is the session's draft, so the agent reads it
          const line = `child draft ${written.body.draft_id} · head ${written.body.head.revision_id} · from ${parentVersion} · no run · no evidence carried`;
          announce(line, `draft:${written.body.draft_id}`);
          pushRow({ key: `draft-${written.body.draft_id}`, at: written.body.created_at_utc_ms, label: "child draft", tone: "teal", detail: line });
          if (sessionId) void workspace.refetchSnapshot();
          if (alphaId) void client.invalidateQueries({ queryKey: lineageKey });
        },
        (error) => setRefusal("drafts.create", refusalLine("drafts.create", error)),
      ),
    [alphaId, announce, client, lineageKey, memory, motivating, pinChosen, pushRow, run, sessionId, workspace],
  );

  const [registerOpen, setRegisterOpen] = useState(false);
  const register = useCallback(() => {
    if (validation === null || draft === null) return;
    const acknowledged = validation.source_digest;
    void run(
      "alpha.register_draft",
      `register:${validation.validation_id}:${acknowledged}`,
      async (key) => {
        const written = await authoringApi.createRegistration({ validation_id: validation.validation_id, acknowledged_source_digest: acknowledged, idempotency_key: key });
        client.setQueryData(refineKeys.registration(actor, workspaceKey, written.registration_id), heldCopy(written));
        setRegistrationByDraft((prev) => ({ ...prev, [draft.draft_id]: written.registration_id }));
        setRefusal("alpha.register_draft", null);
        setRegisterOpen(false);
        announce(`registered · ${written.registration_id} · ${registrationLine(written)} · replayed ${written.replayed ? "true" : "false"}`, `register:${written.registration_id}`);
        pushRow({ key: `reg-${written.registration_id}`, at: written.registered_at_utc_ms, label: "registered", tone: "green", detail: registrationLine(written) });
        void refetchDraft();
        void workspace.refetchSnapshot();
        if (alphaId) void client.invalidateQueries({ queryKey: lineageKey });
      },
      (error) => {
        const details = authoringDetails(error);
        const refusal = toAiNativeRefusal(error);
        setRefusal(
          "alpha.register_draft",
          `not registered · ${details?.native_code ? `${details.native_status ?? refusal.status} ${details.native_code} · ` : ""}${refusal.code ? `${refusal.code} · ` : ""}${refusal.message} · nothing registered`,
        );
      },
    );
  }, [actor, alphaId, announce, client, draft, lineageKey, pushRow, refetchDraft, run, validation, workspace, workspaceKey]);

  const prepareAffordance = findAffordance(actions, "experiments.prepare");
  const prepareState: ActionState = pending["experiments.prepare"]
    ? blocked(PREPARING)
    : receipt === null
      ? blocked(NEEDS_REGISTERED)
      : sessionId === null
        ? blocked(reasonText("AI_NATIVE_REASON_NO_SESSION"))
        : actionState(prepareAffordance, "experiments.prepare is not offered in this session");
  const prepare = useCallback(() => {
    if (receipt === null || sessionId === null) return;
    void run(
      "experiments.prepare",
      `prepare:${receipt.registration_id}:${receipt.alpha_version_id}`,
      async (key) => {
        const answer = await experimentsApi.create({
          session_id: sessionId,
          question: probeQuestion(receipt.alpha_version_id),
          spec: probeSpecFrom({ receipt, binding, pins: target?.spec.pins ?? null }),
          idempotency_key: key,
        });
        setRefusal("experiments.prepare", null);
        const state: VerifyEntryState = { experiment_id: answer.body.experiment.experiment_id };
        void goTo("ai_native_verify", sessionId, { state }); // S12-P4A: the hand-off goes through navigation.resolve
      },
      (error) => setRefusal("experiments.prepare", refusalLine("experiments.prepare", error)),
    );
  }, [binding, goTo, receipt, run, sessionId, target]);

  /* ----------------------------------------------- decision strand writes */
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [rejecting, setRejecting] = useState<AiNativeDecision | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [noteKind, setNoteKind] = useState<AiNativeDecisionKind | null>(null);
  const [noteReason, setNoteReason] = useState("");
  const [noteBlocked, setNoteBlocked] = useState<string | null>(null);
  const [noteDone, setNoteDone] = useState<string | null>(null);
  const [capsuleOpen, setCapsuleOpen] = useState(false);
  const [capsule, setCapsule] = useState<AiNativeCapsuleExportReceipt | null>(null);

  const refreshMemory = useCallback(() => {
    void client.invalidateQueries({ queryKey: profileKey });
    if (alphaId) void client.invalidateQueries({ queryKey: lineageKey });
    if (sessionId) void workspace.refetchSnapshot();
  }, [alphaId, client, lineageKey, profileKey, sessionId, workspace]);

  const accept = useCallback(
    (decision: AiNativeDecision) => {
      if (profile === null) return;
      const expected = profile.profile_revision;
      void run(
        "decisions.accept",
        `accept:${decision.record_id}:${expected ?? "none"}`,
        async (key) => {
          const result = await memoryApi.acceptDecision(decision.record_id, { expected_profile_revision: expected, idempotency_key: key });
          setRefusal("decisions.accept", null);
          setStickyDecision(decision.record_id);
          setAccepted({ decision: result.decision, profileRevision: result.profile_revision, superseded: decision.would_supersede_decision_id ?? null });
          const line = acceptReceiptLine(result.decision, result.profile_revision);
          announce(line, `accept:${decision.record_id}`);
          pushRow({ key: `acc-${decision.record_id}`, at: result.decision.accepted_at_utc_ms, label: "decision accepted", tone: "green", detail: line });
          refreshMemory();
        },
        (error) => {
          if (error instanceof MemoryApiError && error.code === "PROFILE_REVISION_CONFLICT") {
            setConflict({ decisionId: decision.record_id, current: error.profileConflict?.current_profile_revision ?? null, acceptedSince: error.profileConflict?.merge_view?.accepted_since ?? [] });
            setRefusal("decisions.accept", null);
            return;
          }
          setRefusal("decisions.accept", refusalLine("decisions.accept", error));
        },
      );
    },
    [announce, profile, pushRow, refreshMemory, run],
  );

  const reloadAfterConflict = useCallback(async () => {
    await profileQuery.refetch();
    setConflict(null);
    if (sessionId) void workspace.refetchSnapshot();
  }, [profileQuery, sessionId, workspace]);

  const reject = useCallback(() => {
    if (rejecting === null) return;
    const decision = rejecting;
    const reason = rejectReason.trim();
    void run(
      "decisions.reject",
      `reject:${decision.record_id}`,
      async (key) => {
        const answer = await memoryApi.rejectDecision(decision.record_id, { ...(reason ? { reason } : {}), idempotency_key: key });
        setRefusal("decisions.reject", null);
        setStickyDecision(decision.record_id);
        setRejecting(null);
        setRejectReason("");
        const line = rejectReceiptLine(answer);
        announce(line, `reject:${decision.record_id}`);
        pushRow({ key: `rej-${decision.record_id}`, at: answer.rejected?.at_utc_ms ?? null, label: "decision rejected", tone: "grey", detail: line });
        refreshMemory();
      },
      (error) => setRefusal("decisions.reject", refusalLine("decisions.reject", error)),
    );
  }, [announce, pushRow, refreshMemory, rejectReason, rejecting, run]);

  const recordNote = useCallback(() => {
    if (noteKind === null || alphaId === null) return;
    const reason = noteReason.trim();
    if (reason.length === 0) {
      setNoteBlocked(NOTE_REASON_BLOCK);
      return;
    }
    setNoteBlocked(null);
    const kind = noteKind;
    void run(
      "decisions.create",
      `note:${alphaId}:${kind}:${reason}`,
      async (key) => {
        const record = await memoryApi.createDecision({ alpha_id: alphaId, decision: kind, rationale: reason, refs: [], assessment_ids: [], idempotency_key: key });
        setRefusal("decisions.create", null);
        setStickyDecision(record.record_id); // S12-P19 (D1): the proposal just recorded gets its card, not the decision rejected a moment ago
        setNoteKind(null);
        setNoteReason("");
        const line = `decision ${record.record_id} · ${record.decision} · ${record.state} · ${NOTE_RECORDED}`;
        setNoteDone(line);
        announce(line, `note:${record.record_id}`);
        refreshMemory();
      },
      (error) => setRefusal("decisions.create", refusalLine("decisions.create", error)),
    );
  }, [alphaId, announce, noteKind, noteReason, refreshMemory, run]);

  const selection = capsuleSelection(profile);
  // S11-B4 (BR-116): with the server's selection the user unticks refs (decisions go together: include_decisions adds every one); never adds one.
  const [unpicked, setUnpicked] = useState<ReadonlySet<string>>(() => new Set());
  const [decisionsPicked, setDecisionsPicked] = useState(true);
  const serverPick: ServerPick | null = useMemo(() => {
    if (!serverSelection) return null;
    const all = allPicked(serverSelection);
    const decisions = new Set(serverSelection.records.filter((row) => row.kind === "DECISION").map((row) => row.record_id));
    return {
      record_ids: all.record_ids.filter((id) => (decisions.has(id) ? decisionsPicked : !unpicked.has(id))),
      run_ids: all.run_ids.filter((id) => !unpicked.has(id)),
      experiment_ids: all.experiment_ids.filter((id) => !unpicked.has(id)),
    };
  }, [decisionsPicked, serverSelection, unpicked]);
  const togglePick = useCallback((id: string) => setUnpicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }), []);
  // end S11-B4
  const exportCapsule = useCallback(() => {
    if (sessionId === null || alphaId === null) return;
    const picked = serverPick ?? { ...selection, experiment_ids: [] as string[] }; // S11-B4: the server's selection when it answered
    const includeDecisions = serverPick ? decisionsPicked : true; // S11-B4
    void run(
      "capsules.prepare_export",
      `capsule:${alphaId}:${picked.record_ids.join(",")}:${picked.run_ids.join(",")}${serverPick ? `:${picked.experiment_ids.join(",")}:${includeDecisions ? "d" : "-"}` : ""}`,
      async (key) => {
        const answer = await memoryApi.createCapsuleExport({
          session_id: sessionId,
          selection: { alpha_id: alphaId, experiment_ids: picked.experiment_ids, run_ids: picked.run_ids, record_ids: picked.record_ids, include_decisions: includeDecisions },
          target: "WORKSPACE_DOWNLOAD",
          idempotency_key: key,
        });
        setRefusal("capsules.prepare_export", null);
        setCapsuleOpen(false);
        setCapsule(answer);
        const line = capsuleReceiptLine(answer, actor);
        announce(`capsule exported · ${line}`, `capsule:${answer.capsule_id}`);
        pushRow({ key: `cap-${answer.capsule_id}`, at: answer.created_at_utc_ms, label: "capsule exported", tone: "plain", detail: `${answer.capsule_id} · refs only · ${answer.redacted_count} refs redacted · actor ${answer.actor_user_id === actor ? "you" : answer.actor_user_id}` });
        void client.invalidateQueries({ queryKey: aiNativeKeys.capsules(actor, workspaceKey, sessionId, null).slice(0, -1) }); // S11-B4: the history shows it
      },
      (error) => {
        // S11-B4 (BR-83): a provider / external target names the gate it stopped at.
        const gate = egressGateLine(memoryDetails(error));
        setRefusal("capsules.prepare_export", `${refusalLine("capsules.prepare_export", error)}${gate ? ` · ${gate}` : ""}`);
      },
    );
  }, [actor, alphaId, announce, client, decisionsPicked, pushRow, run, selection, serverPick, sessionId, workspaceKey]);

  /* ------------------------------------------- S11-B4 · import, branch, evaluation scope */
  const [importText, setImportText] = useState("");
  const [importDone, setImportDone] = useState<AiNativeCapsuleImportReceipt | null>(null);
  const importCapsule = useCallback(() => {
    if (sessionId === null) return;
    let manifest: unknown = null;
    try {
      manifest = JSON.parse(importText);
    } catch {
      manifest = null;
    }
    if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
      setRefusal("capsules.import", IMPORT_PARSE_BLOCK);
      return;
    }
    const body = manifest as Record<string, unknown>;
    void run(
      "capsules.import",
      `import:${sessionId}:${typeof body.manifest_digest === "string" ? body.manifest_digest : importText.length}`,
      async (key) => {
        const answer = await memoryApi.createCapsuleImport({ session_id: sessionId, manifest: body, idempotency_key: key });
        setRefusal("capsules.import", null);
        setImportDone(answer);
        setImportText("");
        const line = importReceiptLine(answer);
        announce(line, `import:${answer.import_id}`);
        pushRow({ key: `imp-${answer.import_id}`, at: answer.created_at_utc_ms, label: "capsule imported", tone: "plain", detail: line });
      },
      (error) => setRefusal("capsules.import", refusalLine("capsules.import", error)),
    );
  }, [announce, importText, pushRow, run, sessionId]);

  const [branchOpen, setBranchOpen] = useState(false);
  const [branchReason, setBranchReason] = useState("");
  const branchAffordance = branchList ? findAffordance(branchList.available_actions, "branches.create") : null;
  const createBranch = useCallback(() => {
    if (sessionId === null || branchAffordance === null) return;
    const turnId = branchAffordance.target_ref;
    const reason = branchReason.trim();
    void run(
      "branches.create",
      `branch:${sessionId}:${turnId ?? "latest"}:${reason}`,
      async (key) => {
        const answer = await memoryApi.createBranch(sessionId, { ...(turnId ? { parent_turn_id: turnId } : {}), ...(reason ? { reason } : {}), idempotency_key: key });
        setRefusal("branches.create", null);
        setBranchOpen(false);
        setBranchReason("");
        const line = `branch ${answer.branch.branch_id} · session ${answer.child_session.session_id} · from turn ${answer.branch.parent_turn_id} · depth ${answer.branch.depth} · exposure carried, never reset`;
        announce(line, `branch:${answer.branch.branch_id}`);
        pushRow({ key: `brn-${answer.branch.branch_id}`, at: answer.branch.created_at_utc_ms, label: "branch created", tone: "teal", detail: line });
        void client.invalidateQueries({ queryKey: branchesKey });
        // S11-F2 (C-L4): the child's 06 mounts fresh (keyed by session); the receipt line travels with the navigation.
        const carried: NextBranchEntryState = { branch: { branch_id: answer.branch.branch_id, line, at_utc_ms: answer.branch.created_at_utc_ms } };
        void goTo("ai_native_next", answer.child_session.session_id, { state: carried }); // S12-P4A: through navigation.resolve
      },
      (error) => setRefusal("branches.create", refusalLine("branches.create", error)),
    );
  }, [announce, branchAffordance, branchReason, branchesKey, client, goTo, pushRow, run, sessionId]);

  const [scopeOpen, setScopeOpen] = useState(false);
  const [scopeReason, setScopeReason] = useState("");
  const switchScope = useCallback(() => {
    if (sessionId === null || evaluationScope === null) return;
    const reason = scopeReason.trim();
    if (reason.length === 0) {
      setRefusal("evaluation_scope.switch_retrospective", SWITCH_REASON_BLOCK);
      return;
    }
    void run(
      "evaluation_scope.switch_retrospective",
      `scope:${sessionId}:${evaluationScope.seq}`,
      async (key) => {
        const answer = await memoryApi.switchRetrospective(sessionId, { expected_seq: evaluationScope.seq, reason, idempotency_key: key });
        setRefusal("evaluation_scope.switch_retrospective", null);
        setScopeOpen(false);
        setScopeReason("");
        const line = `evaluation scope · RETROSPECTIVE · revision ${answer.revision.seq} · exposure kept`;
        announce(line, `scope:${answer.revision.scope_id}`);
        pushRow({ key: `esc-${answer.revision.scope_id}`, at: answer.revision.created_at_utc_ms, label: "scope switched", tone: "grey", detail: line });
        void client.invalidateQueries({ queryKey: scopeKey });
      },
      (error) => {
        setRefusal("evaluation_scope.switch_retrospective", refusalLine("evaluation_scope.switch_retrospective", error));
        if (error instanceof MemoryApiError && error.code === "AI_NATIVE_SCOPE_REVISION_CONFLICT") void client.invalidateQueries({ queryKey: scopeKey });
      },
    );
  }, [announce, client, evaluationScope, pushRow, run, scopeKey, scopeReason, sessionId]);
  // end S11-B4
  const capsuleKey = aiNativeKeys.capsule(actor, workspaceKey, capsule?.capsule_id ?? "@none");
  const capsuleQuery = useRevalidated<AiNativeCapsuleManifest>(capsuleKey, detailsOpen && capsule !== null, (etag, signal) => memoryApi.capsuleExport(capsule?.capsule_id as string, { etag, signal }));
  // S12-P24 (QF-06-11): the capsule selected in the Details list, read by its id; view state only, the manifest is the server's.
  const [pickedCapsule, setPickedCapsule] = useState<string | null>(null);
  const pickedQuery = useRevalidated<AiNativeCapsuleManifest>(aiNativeKeys.capsule(actor, workspaceKey, pickedCapsule ?? "@none"), detailsOpen && pickedCapsule !== null, (etag, signal) => memoryApi.capsuleExport(pickedCapsule as string, { etag, signal }));
  const heldPicked = pickedQuery.data?.body ?? null;
  const pickedManifest = heldPicked && heldPicked.capsule_id === pickedCapsule ? heldPicked : null;

  const retractRecord = useCallback(
    async (record: ProfileRecord, reason: string) => {
      const intent = `retract:${record.record_id}`;
      try {
        const answer = await memoryApi.retractRecord(record.record_id, { reason, idempotency_key: keys.keyFor(intent) });
        keys.settle(intent);
        announce(`retracted · ${answer.retraction_id} · ${record.record_id} · the model sees a tombstone`, `retract:${record.record_id}`);
        void client.invalidateQueries({ queryKey: profileKey });
        return null;
      } catch (error) {
        if (!isTransit(error)) keys.settle(intent);
        return toAiNativeRefusal(error);
      }
    },
    [announce, client, keys, profileKey],
  );

  // S7-A-F1 B3: the sources are read only while the picker is shown (cold entry without a session, or Switch), never on a session load.
  const pickerShown = (sessionId === null && draftId === null) || pickerOpen;
  const sourcesQuery = useAuthoringSources(actor, workspaceKey, pickerShown);
  /* S12-P29 (R3): the alpha an entry selected is read under the route's own filter, so a first page never decides it is absent. */
  const alphaQuery = useAlphaSources(actor, workspaceKey, entryAlpha, pickerShown);
  const alphaPages = useRegisteredPages(shapedSources(alphaQuery.data?.body), entryAlpha);
  const selectedRows = registeredEntries(alphaPages.sources).filter((item) => item.alphaId === entryAlpha);
  const entryFound = pickerShown && selectedRows.some((item) => !item.builtIn); // a built-in row is listed but offers no version to start from
  // S10-A1 (DX-295): accept an agent proposal, draft and approve the core idea / invariants (user routes).
  const profileWrites = useProfileWrites({ actor, workspaceKey, alphaId, sessionId, announce });
  // end S10-A1

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* ------------------------------------------------------ derived facts */
  const label = registerLabel(version);
  const versionWord = version ?? dr ?? "the draft";
  const registerState: ActionState = registeredState
    ? blocked(receipt ? `registered · ${receipt.alpha_version_id}` : RECEIPT_READING)
    : sessionId === null
      ? blocked(reasonText("AI_NATIVE_REASON_NO_SESSION"))
      : draft === null
        ? blocked("no child draft yet · create one from the exact parent")
        : !sessionDraft
          ? blocked("this draft is not the session's · register it on 03 Refine")
          : draft.alpha_id === null
            ? blocked(REGISTER_NEEDS_ALPHA_ID, "PRECONDITION") // S12-P11 w5 (walk-through #25): 06 sends no alpha id; 03 asks for one
          : bytesRegisteredAs !== null
            ? blocked(registeredBytesReason(bytesRegisteredAs), "PRECONDITION") // S12-A3I: an unedited child holds its parent's registered bytes
          : registerAffordance === null
            ? blocked("registration is not offered in this session", "NOT_ENABLED")
            : !registerAffordance.enabled
              ? { enabled: false, reason: reasonText(registerAffordance.reason_code), detail: registerAffordance.reason_detail ?? null, kind: reasonKindOf(registerAffordance.reason_code) }
              : validation === null
                ? blocked(validationQuery.error ? toAiNativeRefusal(validationQuery.error).message : checkedElsewhere !== null ? checkedElsewhereReason(checkedElsewhere) : RECEIPT_READING)
                : ENABLED;
  const openRegister = () => {
    setRefusal("alpha.register_draft", null);
    setRegisterOpen(true);
  };
  /* S12-P4A (QF-06-03): an absent drafts.create row is not an offer; a row disabled for any reason but "no registered version"
     (which names the session's own target, not an explicitly picked parent) blocks every child-draft control with its reason. */
  const draftsBlock: ActionState | null =
    draftsAffordance === null
      ? blocked(DRAFTS_NOT_OFFERED, "NOT_ENABLED")
      : !draftsAffordance.enabled && draftsAffordance.reason_code !== "AI_NATIVE_REASON_NO_REGISTERED_VERSION"
        ? { ...blocked(reasonText(draftsAffordance.reason_code), reasonKindOf(draftsAffordance.reason_code)), detail: draftsAffordance.reason_detail ?? null }
        : null;
  const pickChildState: ActionState = pending["drafts.create"] ? blocked("creating · one draft per click") : draftsBlock ?? ENABLED;
  const childState: ActionState = pending["drafts.create"]
    ? blocked("creating · one draft per click")
    : draftsBlock !== null
      ? draftsBlock
      : childParent === null
      ? { ...blocked(draftsAffordance && !draftsAffordance.enabled ? reasonText(draftsAffordance.reason_code) : NEEDS_REGISTERED, "SOURCE_INVALID"), detail: draftsAffordance && !draftsAffordance.enabled ? draftsAffordance.reason_detail ?? null : null }
      : conversation.mode === "ASK" && sessionId !== null
        ? blocked("Ask never edits · switch to Build")
        : ENABLED;

  const decisionAffordance = (actionId: "decisions.accept" | "decisions.reject", decision: AiNativeDecision): ActionState => {
    if (!memory) return blocked(MEMORY_OFF);
    if (actionId === "decisions.accept" && conflict?.decisionId === decision.record_id) return blocked(CONFLICT_BLOCK);
    if (pending[actionId]) return blocked("waiting for the receipt · one command per click");
    const row = findAffordance(actions, actionId);
    if (row === null) return blocked("not offered in this session");
    // S10-A1 (F10-01): the affordance says a proposal can be accepted / rejected (it names the newest); every decision the profile read shows PROPOSED is reachable, and the route re-checks it (409 DECISION_NOT_PROPOSED / NOT_REJECTABLE).
    if (row.target_ref !== decision.record_id) {
      if (!row.enabled) return { ...blocked(reasonText(row.reason_code)), detail: row.reason_detail ?? null };
      if (decision.state !== "PROPOSED" || decision.retracted) return blocked(`${decision.state}${decision.retracted ? " · retracted" : ""} · not a proposal`);
      return ENABLED;
    }
    // end S10-A1
    return actionState(row, "not offered in this session");
  };
  const noteState: ActionState = !memory ? blocked(MEMORY_OFF) : alphaId === null ? blocked(NO_ALPHA_DECISION) : actionState(findAffordance(actions, "decisions.create"), "decisions.create is not offered in this session");
  const capsuleAffordance: ActionAffordance | null = findAffordance(actions, "capsules.prepare_export");
  const capsuleState: ActionState = !memory
    ? blocked(MEMORY_OFF)
    : alphaId === null
      ? blocked(NO_ALPHA_DECISION)
      : capsuleAffordance !== null && capsuleAffordance.reason_code === "AI_NATIVE_REASON_FLAG_OFF"
        ? blocked(capsuleAffordance.reason_detail ?? CAPSULES_OFF) // S7-A-F1 B5: the server's detail, else `[SUY RA]` CAPSULES_OFF
        : actionState(capsuleAffordance, "capsule export is not offered in this session");

  const registered = receipt !== null;
  const note = dockNote({ registered: receipt, dr, parent: parentLabel });
  const identityHead = draft ? `${draft.alpha_id ?? alphaId ?? draft.draft_id} · ${registered && receipt ? `${receipt.alpha_version_id} · ${receipt.lifecycle_state}` : `${dr} · ${version ?? "version not parsed"}`}` : alphaId ?? (entryFound && entryAlpha !== null ? entryAlpha : "source UNBOUND");
  const dataText = binding ? `${binding.symbol} ${binding.timeframe}` : "data UNBOUND";
  const identityRest = draft
    ? registered && receipt
      ? ` · ${receipt.version_label ?? "version not published"} · registered from ${receipt.revision_id} · bytes read-only · ${dataText} · no run yet`
      : ` · workspace draft · ${parentLabel ? `child of ${parentLabel}` : `origin ${draft.origin.kind}`} · ${dataText}`
    : sessionId === null
      ? entryFound
        ? " · selected · pick its version or ask · nothing pinned · chat stays usable"
        : " · no source · pick a parent or ask · no run required · chat stays usable"
      : " · no child draft yet · create one from the exact parent · chat stays usable";

  /* ------------------------------------------------------------ header */
  const headerCta = registered && receipt ? (
    <span className="an-header-cta" data-header-cta>
      <Control label={PREPARE_NEXT} state={prepareState} does={prepareNextTitle(receipt.alpha_version_id)} onClick={prepare} variant="accent" pending={pending["experiments.prepare"]} actionId="experiments.prepare" data="header-prepare" />
    </span>
  ) : (
    <span className="an-header-cta" data-header-cta>
      <Control label={label} state={registerState} does={REGISTER_CTA_TITLE} onClick={openRegister} variant="accent" actionId="alpha.register_draft" data="header-register" />
    </span>
  );

  /* -------------------------------------------------------------- left */
  const layers = (
    <>
      <LayerGroup name="Market">
        {binding ? <LayerRow name={`${binding.symbol} ${binding.timeframe} candles`} meta={fixture ? "dataset · fixture" : binding.source_kind.toLowerCase()} /> : <LayerRow none name="none" meta="data UNBOUND · no market context" />}
      </LayerGroup>
      <LayerGroup name="Target preview">
        {parity ? (
          <>
            <LayerRow name="signal_notional" meta={`alpha · parent solid · ${parity.spec.baseline?.revision_id ?? "baseline"}`} />
            <LayerRow name="signal_notional" meta={`alpha · child dashed · ${dr}`} />
          </>
        ) : target ? (
          <LayerRow name="signal_notional" meta={`alpha · child dashed · ${dr}`} />
        ) : (
          <LayerRow none name="none" meta="NOT_COMPUTED · no preview on these bytes" />
        )}
      </LayerGroup>
      <LayerGroup name="QuantBT">
        <LayerRow none name={`${registered && receipt ? receipt.version_label ?? receipt.alpha_version_id : dr ?? "no source"} · no run`} meta="run · NOT_APPLICABLE" />
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow none={draft === null} name={draft ? identityHead : "none"} meta={draft ? (registered && receipt ? `${receipt.lifecycle_state} · registered · read-only` : `workspace draft${parentLabel ? ` · child of ${parentLabel}` : ""}`) : "no source"} />
      </LayerGroup>
    </>
  );
  const tools = (
    <LayerGroup name="Library">
      <LayerRow none name="portal library" meta="NOT_AVAILABLE" />
    </LayerGroup>
  );
  const inspectRows = inspectAt(scene, cursor);
  const inspector = (
    <>
      <span className="an-lbl">Bar inspector</span>
      {inspectRows.length > 0 ? (
        inspectRows.map((item, index) => <Kv key={`${item.layer_id ?? "axis"}-${item.key}-${index}`} k={item.key} v={item.text} absent={item.absent} width={60} />)
      ) : (
        <Kv k="bar" v="hover a bar" absent width={60} />
      )}
      <Kv k="trace" v="NOT_PUBLISHED" absent width={60} />
      <Kv k="execution" v="UNBOUND" absent title={`UNBOUND · nothing bound · ${dr ?? "the child"} has no run`} width={60} />
    </>
  );

  /* ------------------------------------------------------------ centre */
  const toolbar = (
    <>
      <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 8px" }}>
        {binding ? `${binding.symbol} · ${binding.timeframe}` : "no data"}
      </span>
      <span className="an-sep" />
      {/* S12-P4A (QF-06-16): the same Indicators, helpers and alphas picker as 01 / 05 (helpers stay the typed NOT_COMPUTED of BR-51). */}
      <LibraryButton label="Indicators" pins={pins} sessionId={sessionId} />
      <span className="an-sep" />
      <button type="button" className="an-btn quiet" title={IDENTITY_TITLE} onClick={() => setPickerOpen((open) => !open)} aria-pressed={pickerOpen}>
        Switch
      </button>
      <span style={{ flex: 1 }} />
      <span className="mono an-note">{PREVIEW_LABEL}</span>
    </>
  );
  const sourcesBody = shapedSources(sourcesQuery.data?.body);
  /* S12-P29 (R3): the selected alpha's versions lead, in the server's order; the rest keep theirs. */
  const registeredRows = [...selectedRows, ...registeredEntries(sourcesBody).filter((item) => item.alphaId !== entryAlpha)];
  const entrySelection = entryAlpha === null ? null : selectionLine(entryAlpha, selectedRows, alphaPages.sources, alphaQuery.error ? toAiNativeRefusal(alphaQuery.error) : null);
  const picker = (
    <div className="an-data-card-wrap" data-next-picker>
      <div className="an-card an-refine-picker">
        <div className="an-card-head">
          <span className="an-card-title">Pick a parent</span>
          <span className="mono an-note">this workspace · no run required</span>
        </div>
        <div className="an-refine-picker-body">
          {sourcesQuery.error ? <StateNotice title="Sources" state={aiNativeRefusalState(toAiNativeRefusal(sourcesQuery.error))} /> : null}
          {sourcesQuery.data || sourcesQuery.error ? null : <span className="mono an-note">reading the sources…</span>}
          {entrySelection ? (
            <span className="mono an-note" role="status" data-next-entry-alpha={entryAlpha ?? undefined}>
              {entrySelection}
            </span>
          ) : null}
          {entryAlpha !== null && alphaPages.sources?.registered.next_cursor ? (
            <span className="an-refine-pick-links">
              <button type="button" className="an-btn quiet" disabled={alphaPages.pending} aria-busy={alphaPages.pending || undefined} title={`reads the next page of the registered versions of ${entryAlpha} · nothing is written`} onClick={() => void alphaPages.next()}>
                Next page
              </button>
            </span>
          ) : null}
          {entryAlpha !== null && alphaPages.refusal ? (
            <span className="an-reason mono" role="alert" data-next-entry-page-refusal>
              {alphaPages.refusal}
            </span>
          ) : null}
          {registeredRows.map((item) =>
            item.builtIn || item.versionId === null ? (
              <div key={item.key} className="an-refine-pick-row" data-pick-selected={item.alphaId === entryAlpha || undefined}>
                <span className="mono">{item.alphaId} · built-in · not editable in this loop</span>
                {item.alphaId === entryAlpha ? <span className="an-chip teal">selected</span> : null}
              </div>
            ) : (
              <div key={item.key} className="an-refine-pick-row" data-pick-version={item.versionId} data-pick-selected={item.alphaId === entryAlpha || undefined}>
                <span className="mono">
                  {item.alphaId} · {item.label} · {item.lifecycle} · registered · read-only
                </span>
                {item.alphaId === entryAlpha ? <span className="an-chip teal">selected</span> : null}
                <Control
                  label={CREATE_CHILD}
                  state={pickChildState}
                  does={createChildTitle(item.versionId, memory ? motivating : null)}
                  onClick={() => void createChild(item.versionId as string)}
                  actionId="drafts.create"
                  data={`pick-${item.versionId}`}
                />
              </div>
            ),
          )}
          {(sourcesBody?.drafts.entries ?? []).map((item) => (
            <div key={item.draft_id} className="an-refine-pick-row" data-pick-draft={item.draft_id}>
              {/* S12-P7 (DX-335, walk-through #10): words first, ids secondary. */}
              <span className="an-pick-text">
                <span className="mono" data-pick-head>{draftPickHead(item)}</span>
                <span className="mono an-note" data-pick-ids>{draftPickIds(item)}</span>
              </span>
              <button
                type="button"
                className="an-btn quiet"
                title={`opens ${item.head.revision_id} here · nothing runs`}
                onClick={() => {
                  setPickedDraftId(item.draft_id);
                  setPickerOpen(false);
                  void pinChosen(item.draft_id); // S12-A3I: switching drafts re-pins
                }}
              >
                Open
              </button>
            </div>
          ))}
          {sourcesBody && sourcesBody.drafts.entries.length === 0 && registeredRows.length === 0 ? <span className="mono an-absent">no registered version and no workspace draft yet</span> : null}
          <span className="an-refine-pick-links">
            <ResolveLink target="alpha_import" targetRef={null} className="an-btn quiet" title={ALPHA_IMPORT_PATH}>
              Open Alpha Import
            </ResolveLink>
          </span>
        </div>
      </div>
    </div>
  );
  const handlers = {
    onCursor: (index: number | null) => setCursor(index),
    onBrush: (range: ChartSelection) => setChartSelection(range),
    onLegendAction: (layerId: string, action: ChartLegendAction) => {
      if (action === "inputs") return;
      const patch: ChartPresentationPatch = action === "remove" ? { op: "REMOVE_LAYER", layer_id: layerId } : { op: "SET_HIDDEN", layer_id: layerId, hidden: action === "hide" };
      setPatches((prev) => [...prev, patch]);
    },
  };
  const draftRefusal = draftQuery.error ? toAiNativeRefusal(draftQuery.error) : null;
  let chartBody: ReactNode;
  if (pickerShown) chartBody = picker;
  else if (draftId === null) chartBody = <div className="an-chart-empty" data-next-no-draft>no child draft yet · Create child draft from the exact parent, or Switch to pick one</div>; // S7-A-F1 B3 [SUY RA]
  else if (draftRefusal) chartBody = <div className="an-data-card-wrap"><StateNotice title="Draft" state={aiNativeRefusalState(draftRefusal)} /></div>;
  else if (bindingRef === null) chartBody = <div className="an-chart-empty">data UNBOUND · pin a market context on 02 to draw previews · registering needs no data</div>;
  else if (binding && !barsReadable(binding)) chartBody = <div className="an-chart-empty" data-dataset-binding>{datasetOnlyText(binding.dataset_id)}</div>; // S12-P19 (D2)
  else if (page === null && !barsQuery.error) chartBody = <div className="an-chart-empty">reading bars…</div>;
  else chartBody = <div className="an-chart" data-next-chart>{svgChartAdapter.render(scene, handlers)}</div>;
  const centre = (
    <>
      <div className="an-chart-status mono" data-chart-status>
        {binding ? fixture ? <span className="an-chip grey">FIXTURE BARS · synthetic</span> : <span className="an-chip">{binding.source_kind}</span> : <span className="an-chip grey">data UNBOUND</span>}
        {chartPreview ? <span className="an-chip teal" title={`${chartPreview.preview_id} · ${chartPreview.status} · ${PREVIEW_LABEL}`}>{chartPreview.preview_id} · {parity ? "parent solid · child dashed" : chartPreview.status}</span> : null}
      </div>
      {/* S12-P7 (DX-335, walk-through #7): 06 reads the saved head; an unsaved 02 buffer of this draft is said, never read. */}
      <UnsavedBufferNotice actor={actor} draftId={draft !== null ? draft.draft_id : null} headRevisionId={dr} reads="Check candidate" sessionId={sessionId} />
      {/* A3 W2D (A3 §7.6): the parent's experiment verification, as the experiment axis names it (its evidence typed until read). */}
      {snapshot?.axes.experiment ? <FullVerificationLine axis={snapshot.axes.experiment.full_verification} none={`full verification · none recorded on experiment ${snapshot.axes.experiment.experiment_id}`} /> : null}
      {chartBody}
    </>
  );

  /* -------------------------------------------------------------- dock */
  const lineageAbsence = !memory
    ? sessionId === null
      ? "lineage · UNBOUND · no session · pick a parent"
      : MEMORY_OFF
    : alphaId === null
      ? "lineage · UNBOUND · no alpha pinned"
      : lineageQuery.error
        ? toAiNativeRefusal(lineageQuery.error).message
        : "reading the lineage…";
  const diffBefore = origin?.source_text ?? (originHeader && originHeader.revision_id === dr ? head?.source_text ?? null : null);
  const diffAbsence =
    draft === null
      ? "no child draft yet"
      : revisionsQuery.error
        ? toAiNativeRefusal(revisionsQuery.error).message
        : revisionsQuery.data && originHeader === null
          ? "origin revision not on the first page"
          : originHeader && originHeader.revision_id === dr
            ? `${dr} equals its origin bytes · no change yet`
            : null;
  const diffBeforeLabel = parentLabel ?? originHeader?.revision_id ?? "origin";
  const diffPanel = <SourceDiff before={diffBefore} after={head?.source_text ?? null} beforeLabel={diffBeforeLabel} afterLabel={dr ?? "child"} absence={diffAbsence} />;
  const dock = {
    results: (
      <div data-next-dock="lineage">
        <DockHead note={note.text} noteTitle={note.title} />
        <LineageList lineage={lineage} absence={lineageAbsence} childDraftId={draft?.draft_id ?? null} runtime={runtime} alphaId={alphaId} />
      </div>
    ),
    source: (
      <div data-next-dock="diff">
        <DockHead note={note.text} noteTitle={note.title} />
        {diffPanel}
      </div>
    ),
  };

  /* ------------------------------------------------------ conversation */
  const entries = conversationEntries(projection);
  const failure = projection.lastFailure; // S12-P22B (F39)
  const openDiff = () => update({ dockTab: "source" });
  const sourceChangeCard = proposal ? (
    <Card kind="Source change" chip="teal" title={proposal.summary.title} status={{ label: proposal.state, tone: proposal.state === "PROPOSED" ? "gold" : "teal" }} data="source-change">
      <Kv k="change" v={proposal.summary.adds.length > 0 ? proposal.summary.adds.join(" · ") : "no addition named"} absent={proposal.summary.adds.length === 0} width={72} />
      <Kv k="keeps" v={proposal.summary.keeps.length > 0 ? proposal.summary.keeps.join(" · ") : "nothing named"} absent={proposal.summary.keeps.length === 0} width={72} />
      <Kv k="base" v={`${proposal.base_revision_id} · ${digestHead(proposal.base_digest, 16)}`} title={`${proposal.base_revision_id} · ${digestHead(proposal.base_digest, 16)} · ${proposal.base_digest}`} width={72} />
      <div className="an-line">
        <button type="button" className="an-btn quiet" title={`diff of ${dr ?? "the child"} against ${diffBeforeLabel}`} onClick={openDiff} data-open-diff>
          {viewState.dockTab === "source" ? "Diff open" : "Open diff"}
        </button>
      </div>
      <div className="mono an-note" data-ledger>
        changes · {proposal.state.toLowerCase()} · checkpoint · {proposal.resulting_revision_id ?? dr ?? "not applied"}
      </div>
    </Card>
  ) : null;

  const sourceCard =
    draft === null ? (
      <Card kind="Source" chip="grey" title="no child draft yet" status={{ label: "UNBOUND", tone: "grey" }} data="no-source">
        <Kv k="parent" v={childParent ? `${childParent} · exact revision · read-only` : "no registered parent offered · pick one"} absent={childParent === null} width={72} />
        <Kv k="run" v="UNBOUND · no run required" absent width={72} />
        <div className="an-line">
          <Control label={CREATE_CHILD} state={childState} does={createChildTitle(childParent ?? "the parent", memory ? motivating : null)} onClick={() => childParent && void createChild(childParent)} actionId="drafts.create" data="create-child" />
        </div>
      </Card>
    ) : registeredState ? (
      receipt ? (
        <div className="an-msg" data-entry="registered">
          <div className="who">
            <span className="agent">registry</span>
            <span>{utcTime(receipt.registered_at_utc_ms)}</span>
          </div>
          <div className="txt">{registeredMessage(receipt.version_label ?? receipt.alpha_version_id, parentLabel)}</div>
          <Card
            kind="Registration"
            chip="green"
            title={receipt.alpha_version_id}
            status={{ label: receipt.lifecycle_state, tone: receipt.lifecycle_state === "DRAFT" ? "green" : "gold" }}
            data="registered"
            foot={
              <>
                <Control label={PREPARE_NEXT} state={prepareState} does={prepareNextTitle(receipt.alpha_version_id)} onClick={prepare} pending={pending["experiments.prepare"]} actionId="experiments.prepare" data="card-prepare" />
                <Control label={CREATE_NEXT} state={pickChildState} does={createNextTitle(receipt.alpha_version_id)} onClick={() => void createChild(receipt.alpha_version_id)} actionId="drafts.create" data="create-next" />
                <AbsentAction kind="PRECONDITION" label={registerLabel(receipt.version_label)} reason={`registered · ${receipt.alpha_version_id}`} variant="quiet" />
              </>
            }
          >
            <Kv k="version" v={`${receipt.version_label ?? "version not published"} · registry ${receipt.lifecycle_state}`} width={72} />
            <ResolveLink target="attempt_lineage" targetRef={null} binding={{ alpha_id: receipt.alpha_id, alpha_version_id: receipt.alpha_version_id }} className="an-btn quiet mono an-drawer-link" aria-label={`open ${receipt.alpha_version_id} in Attempt Lineage`} title={`opens ${receipt.alpha_version_id} in QuantBT Attempt Lineage · read-only`} data-registered-open>
              open ›
            </ResolveLink>
            <Kv k="from" v={`${receipt.revision_id} · ${digestHead(receipt.source_digest, 16)}`} title={`${receipt.revision_id} · ${digestHead(receipt.source_digest, 16)} · ${receipt.source_digest}`} width={72} />
            <Kv k="receipt" v={RECEIPT_ROW} title={`${RECEIPT_ROW} · ${receipt.registration_id} · ${receipt.mode} · replayed ${receipt.replayed ? "true" : "false"}`} width={72} />
            <Kv k="parent" v={parentLabel ? `${parentLabel} · unchanged · its run stays with ${parentLabel}` : `no research parent · origin ${draft.origin.kind}`} absent={parentLabel === null} width={72} />
            <Kv k="relation" v={parentLabel ? `derived_from_source ${parentLabel}` : "no research relation"} absent={parentLabel === null} width={72} />
            <Kv k="run" v={`UNBOUND · no run of ${receipt.version_label ?? receipt.alpha_version_id} yet`} absent width={72} />
            <Kv k="bytes" v={BYTES_ROW} width={72} />
            <Kv k="lifecycle" v={LIFECYCLE_ROW} title={`${LIFECYCLE_ROW} · activation ${receipt.activation}`} width={72} />
          </Card>
          <div className="mono an-note" data-ledger>
            changes · {receipt.revision_id} registered as {receipt.version_label ?? receipt.alpha_version_id} · bytes read-only
          </div>
        </div>
      ) : (
        <div className="an-msg" data-entry="registered-pending">
          <div className="txt mono">registration {registrationId ?? "not named"} · reading the receipt · nothing is shown as registered before it is read</div>
        </div>
      )
    ) : (
      <Card
        kind="Child draft"
        chip="teal"
        title={`${dr} · ${version ?? "version not parsed"} · workspace draft`}
        status={{ label: "unregistered", tone: "grey" }}
        data="child"
        foot={
          <>
            <button type="button" className="an-btn quiet" title={`diff of ${dr} against ${diffBeforeLabel}`} onClick={openDiff} data-open-diff>
              {viewState.dockTab === "source" ? "Diff open" : "Open diff"}
            </button>
            <Control label={label} state={registerState} does={REGISTER_CARD_TITLE} onClick={openRegister} actionId="alpha.register_draft" data="card-register" />
          </>
        }
      >
        <Kv k="bytes" v={`${dr} · ${digestHead(draft.head.source_digest, 16)}`} title={`${dr} · ${digestHead(draft.head.source_digest, 16)} · ${draft.head.source_digest}`} width={72} />
        <Kv k="parent" v={parentLabel ? `${parentLabel} · exact revision · read-only` : `no research parent · origin ${draft.origin.kind}`} absent={parentLabel === null} width={72} />
        <Kv k="relation" v={parentLabel ? `derived_from_source ${parentLabel}` : "no research relation"} absent={parentLabel === null} title={`${parentLabel ? `derived_from_source ${parentLabel}` : "no research relation"} · ${LINEAGE_TITLE}`} width={72} />
        <Kv k="run" v={`UNBOUND · ${dr} has no run`} absent title={`UNBOUND · ${dr} has no run · the parent run is not inherited`} width={72} />
        <Kv k="evidence" v="none claimed · the child inherits no run, evidence or claim" width={72} />
        {/* S11-A1 (F10-05): Check on 06 — the 03 request and intent, the B1 latest record of these bytes; Register follows the server's affordance. */}
        <CheckCandidateRow
          actor={actor}
          workspaceKey={workspaceKey}
          draft={draft}
          sessionId={sessionId}
          sessionDraft={sessionDraft}
          checkAffordance={sessionDraft ? findAffordance(actions, "authoring.validate") : null}
          onChecked={() => void workspace.refetchSnapshot()}
          announce={announce}
        />
      </Card>
    );

  const decisionCard = (decision: AiNativeDecision) => {
    const acceptedHere = accepted && accepted.decision.record_id === decision.record_id ? accepted : null;
    const isAccepted = acceptedHere !== null || decision.state === "ACCEPTED";
    const rows = isAccepted
      ? acceptedRows({
          decision: acceptedHere?.decision ?? decision,
          profileRevision: acceptedHere?.profileRevision ?? decision.profile_revision ?? "revision not published",
          superseded: acceptedHere ? acceptedHere.superseded : undefined,
          profile,
          actor,
        })
      : decisionRows(decision, profile, runtime);
    const state = acceptedHere ? "ACCEPTED" : decision.state;
    const acceptState = decisionAffordance("decisions.accept", decision);
    const rejectState = decisionAffordance("decisions.reject", decision);
    const recordActions: RecordActions | undefined = memory ? { actor, retractAffordance: findAffordance(actions, "records.retract"), onRetract: retractRecord } : undefined; // decisions: no Accept proposal (decisions.accept above)
    return (
      <div key={decision.record_id} className="an-acard an-next-card" data-record={decision.record_id} data-record-kind="DECISION" data-next-card="decision">
        <div className="ah">
          <span className="an-chip gold">Decision proposal</span>
          <span className="t mono">{decision.record_id}</span>
          <span className="an-chip" data-card-status title={`${state} · decision state · a decision changes direction only`}>
            {state}
          </span>
        </div>
        <div className="ab">
          {isAccepted ? <Kv k="kind" v={decision.decision} width={92} /> : null}
          <Rows rows={rows} />
        </div>
        {state === "PROPOSED" && !decision.retracted ? (
          <div className="af an-next-card-foot">
            <Control label={ACCEPT} state={acceptState} does={acceptTitle(decision, profile)} onClick={() => accept(decision)} variant="accent" actionId="decisions.accept" data="accept" />
            <Control
              label={REJECT}
              state={rejectState}
              does={rejectTitle(decision, profile)}
              onClick={() => {
                setRefusal("decisions.reject", null);
                setRejecting(decision);
              }}
              actionId="decisions.reject"
              data="reject"
            />
            <Control label={EXPORT_CAPSULE} state={capsuleState} does={exportTitle(alphaId ?? "this alpha")} onClick={() => setCapsuleOpen(true)} actionId="capsules.prepare_export" data="card-export" />
          </div>
        ) : null}
        <RecordFoot record={decision} actions={recordActions} />
      </div>
    );
  };

  const conflictView =
    conflict && focused && conflict.decisionId === focused.record_id ? (
      <div className="an-acard an-next-card" role="group" aria-label="Profile conflict" data-next-card="conflict">
        <div className="ah">
          <span className="an-chip gold">Profile conflict</span>
          <span className="t mono">{CONFLICT_HEAD}</span>
        </div>
        <div className="ab">
          <Kv k="read" v={expectedRevisionText(profile?.profile_revision ?? null)} width={92} />
          <Kv k="now" v={conflict.current ? `revision ${conflict.current}` : "revision not published"} absent={conflict.current === null} width={92} />
          {conflict.acceptedSince.length > 0 ? (
            conflict.acceptedSince.map((item) => (
              <div key={item.record_id} data-accepted-since={item.record_id}>
                <Kv k="accepted since" v={`${item.record_id} · ${item.decision} · ${item.rationale} · ACCEPTED at ${item.profile_revision ?? "revision not published"}`} width={92} />
              </div>
            ))
          ) : (
            <Kv k="accepted since" v="none listed by the server" absent width={92} />
          )}
        </div>
        <div className="af an-next-card-foot">
          <button type="button" className="an-btn accent" title={RELOAD_REVIEW_TITLE} onClick={() => void reloadAfterConflict()} data-reload-review>
            {RELOAD_REVIEW}
          </button>
        </div>
      </div>
    ) : null;

  const noEvidenceCard =
    alphaId !== null && !runPinned && (focused === null || focused.state !== "PROPOSED") ? (
      <Card kind="Decision" chip="gold" title={NO_EVIDENCE_YET} status={{ label: "UNBOUND", tone: "grey" }} data="no-evidence">
        <Kv k="evidence" v={`UNBOUND · no run selected · ${dr ?? "the child"} has no run`} absent title={`UNBOUND · no run selected · ${dr ?? "the child"} has no run · the parent run ${parentLabel ? `of ${parentLabel} ` : ""}is not inherited`} width={92} />
        <Kv k="assessment" v={ASSESSMENT_NONE} absent width={92} />
        <Kv k="allowed" v={ALLOWED} width={92} />
        <Kv k="not allowed" v={NOT_ALLOWED} width={92} />
        <div className="an-line">
          <Control label={DEPRIORITIZE} state={noteState} does={DEPRIORITIZE_TITLE} onClick={() => setNoteKind("DEPRIORITIZE")} actionId="decisions.create" data="note-deprioritize" />
          <Control label={STOP_HERE} state={noteState} does={STOP_HERE_TITLE} onClick={() => setNoteKind("PAUSE")} actionId="decisions.create" data="note-pause" />
        </div>
        {noteKind ? (
          <form
            className="an-next-note"
            aria-label={noteKind === "DEPRIORITIZE" ? DEPRIORITIZE : STOP_HERE}
            onSubmit={(event) => {
              event.preventDefault();
              recordNote();
            }}
          >
            <label className="an-lesson-field">
              <span className="an-lbl">reason</span>
              <textarea rows={2} maxLength={2000} value={noteReason} onChange={(event) => setNoteReason(event.target.value)} />
            </label>
            {noteBlocked ? (
              <div className="an-reason mono" role="alert" data-note-blocked>
                {noteBlocked}
              </div>
            ) : null}
            <div className="an-line">
              <button type="submit" className="an-btn accent" disabled={pending["decisions.create"]} aria-busy={pending["decisions.create"] || undefined} title={noteKind === "DEPRIORITIZE" ? DEPRIORITIZE_TITLE : STOP_HERE_TITLE}>
                Record {noteKind}
              </button>
              <button type="button" className="an-btn quiet" onClick={() => setNoteKind(null)}>
                {CANCEL}
              </button>
            </div>
          </form>
        ) : null}
        {noteDone ? (
          <div className="mono an-note" role="status" data-note-done>
            {noteDone}
          </div>
        ) : null}
      </Card>
    ) : null;

  const decisionStrand =
    sessionId === null ? null : alphaId === null ? (
      <div className="an-line mono an-absent" data-decision-absent>
        {NO_ALPHA_DECISION}
      </div>
    ) : (
      <>
        {!memory ? (
          <div className="an-line mono an-absent" data-memory-off>
            {MEMORY_OFF}
          </div>
        ) : null}
        {focus.entryMissing && entryDecision !== null && stickyDecision === null ? (
          <div className="an-line mono an-absent" data-entry-missing>
            decision {entryDecision} is not in this alpha&apos;s profile · showing {focused?.record_id ?? "nothing"}
          </div>
        ) : null}
        {profileQuery.error ? <StateNotice title="Profile" state={aiNativeRefusalState(toAiNativeRefusal(profileQuery.error))} /> : null}
        {focused ? decisionCard(focused) : null}
        {conflictView}
        {noEvidenceCard}
      </>
    );

  const memoryList = profile ? (
    <ProfileRecords
      runtime={runtime}
      profile={{ ...profile, decisions: [] }}
      actions={
        memory
          ? {
              actor,
              retractAffordance: findAffordance(actions, "records.retract"),
              onRetract: retractRecord,
              // S10-A1 (DX-295)
              acceptAffordance: findAffordance(actions, "records.accept"),
              onAccept: profileWrites.accept,
              coreAffordance: findAffordance(actions, "profile_core.approve"),
              coreWrites: profileWrites,
              // end S10-A1
            }
          : undefined
      }
    />
  ) : null;

  const nextText = registered
    ? NEXT_REGISTERED
    : focused && focused.state === "PROPOSED"
      ? `Next: review ${focused.record_id}${draft ? ` · register ${versionWord}` : ""} → 04 Verify`
      : draft
        ? runPinned
          ? `Next: register ${versionWord} → 04 Verify`
          : `Next: register ${versionWord} when ready → 04 Verify`
        : "Next: create a child draft from the exact parent";

  const refusalLines = Object.entries(refusals).filter(([action]) => action !== "alpha.register_draft" || !registerOpen);
  const conversationPanel = (
    <>
      {workspace.conflict ? <ReloadNotice refusal={workspace.conflict} onReload={workspace.reloadAfterConflict} /> : null}
      {sessionId !== null && workspace.snapshotState.state !== "available" && workspace.snapshotState.state !== "stale" ? (
        <div style={{ padding: "8px 12px" }}>
          <StateNotice title="Session snapshot" state={workspace.snapshotState} />
        </div>
      ) : null}
      {sessionId === null && draft === null ? (
        <div className="an-msg">
          <div className="who">
            <span className="agent">agent</span>
          </div>
          <div className="txt">{entryFound ? `${entryAlpha} is selected. Pick the version to start from, or ask a question: the chat works without a source or a run.` : "No source is open. Pick a parent in this workspace, or ask a question: the chat works without a source or a run."}</div>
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
      {sourceChangeCard ? <div className="an-msg" data-entry="source-change">{sourceChangeCard}</div> : null}
      {sessionId !== null || draft !== null ? <div className="an-msg" data-entry="source">{sourceCard}</div> : null}
      <div className="an-msg" data-entry="decision">
        {decisionStrand}
      </div>
      {capsule ? (
        <div className="mono an-note" role="status" data-capsule-receipt>
          capsule exported · {capsuleReceiptLine(capsule, actor)} · refs {capsule.ref_count} · manifest {digestHead(capsule.manifest_digest, 16)}
        </div>
      ) : null}
      {memoryList}
      {refusalLines.length > 0 ? (
        <div className="an-banner" role="alert" data-next-refusal>
          {refusalLines.map(([action, line]) => (
            <span key={action} className="mono">
              {line}
            </span>
          ))}
        </div>
      ) : null}
      <div className="an-line">
        <span className="mono" data-next-line>
          {nextText}
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" className="an-btn quiet" title="binding, receipts, audit and compactions of this view · nothing runs" onClick={() => setDetailsOpen(true)} data-open-details>
          Details ›
        </button>
      </div>
    </>
  );

  /* ---------------------------------------------------------- activity */
  const selectedTask = snapshot?.selected.task_id ?? null;
  const controlAffordance = snapshot ? findAffordance(snapshot.available_actions, "tasks.control", selectedTask) ?? findAffordance(snapshot.available_actions, "tasks.control") : null;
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
    // S11-B4 (BR-85): the server's branches.create affordance when the branch read answered; else the S10 sentence.
    branchList
      ? { name: "Branch", label: BRANCH, state: actionState(branchAffordance, "branch is not offered in this session"), variant: "quiet", actionId: "branches.create", does: BRANCH_TITLE,
        pending: pending["branches.create"] === true, onClick: () => setBranchOpen(true) }
      : { name: "Branch", label: "Branch", state: blocked(BRANCH_REASON, "NOT_ENABLED"), variant: "quiet", does: "exposure is carried on a branch, never reset" },
  ];
  // S11-B4 (BR-112): the evaluation scope and its explicit, versioned switch.
  const scopeAffordance = evaluationScope ? findAffordance(evaluationScope.available_actions, "evaluation_scope.switch_retrospective") : null;
  const scopeControls: RowControl[] = evaluationScope
    ? [{ name: SWITCH_RETRO, label: SWITCH_RETRO, state: actionState(scopeAffordance, "the scope switch is not offered in this session"), variant: "quiet",
      actionId: "evaluation_scope.switch_retrospective", does: SWITCH_RETRO_TITLE, pending: pending["evaluation_scope.switch_retrospective"] === true, onClick: () => setScopeOpen(true) }]
    : [];
  const branchedFrom = branchedFromLine(branchList);
  const activityRows: ActivityRow[] = [
    ...projection.activity,
    ...[...localRows].sort((left, right) => (left.at ?? 0) - (right.at ?? 0)).map((item, index) => ({ sequence: 1_000_000 + index, type: "local", atUtcMs: item.at, label: item.label, tone: item.tone, detail: item.detail, title: item.detail })),
  ];
  const chip = headerActivity(activityRows, snapshot?.axes.task ?? null);
  const activityPanel = (
    <div className="an-activity">
      <div className="an-controls">
        <ActionRow className="row" label="Agent controls" trail={controls} reasonClassName="an-controls-reason" />
        {taskControls.steerForm /* S12-P4B (QF-SH-07) */}
        {conversation.controlNote ? <span className="mono an-note" role="status">{conversation.controlNote}</span> : null}
        <span className="mono an-note" style={{ fontStyle: "italic" }}>
          {CANCEL_RUN_NOTE}
        </span>
        {/* S11-B4 (BR-85, BR-112) */}
        {branchedFrom ? (
          <span className="mono an-note" data-branched-from>
            {branchedFrom}
          </span>
        ) : null}
        {evaluationScope ? (
          <div data-evaluation-scope>
            <span className="mono an-note">{scopeLine(evaluationScope)}</span>
            <ActionRow className="row" label="Evaluation scope" trail={scopeControls} reasonClassName="an-controls-reason" />
          </div>
        ) : null}
        {/* end S11-B4 */}
      </div>
      <div data-activity-list>
        {activityRows.map((item, index) => (
          <div key={`${item.type}-${item.sequence}-${index}`} className="an-activity-row" data-activity-row={item.type}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="mono an-note">{utcTime(item.atUtcMs) ?? `seq ${item.sequence}`}</span>
              <span className={`an-chip ${item.tone}`} title={item.title}>
                {item.label}
              </span>
            </div>
            <span className="mono" style={{ fontSize: 10.5 }}>
              {item.detail}
            </span>
          </div>
        ))}
        <div className="an-activity-row" data-activity-row="now">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="mono an-note">now</span>
            <span className={`an-chip ${chip.tone}`}>{chip.label}</span>
          </div>
          <span className="mono" style={{ fontSize: 10.5 }} data-activity-scope>
            {registered && receipt ? `${receipt.alpha_version_id} · ${receipt.lifecycle_state}` : dr ? `${dr} · ${registerLabel(version)}` : "no child draft"}
          </span>
        </div>
      </div>
    </div>
  );

  /* ----------------------------------------------------------- context */
  const strengths = strengthLines(profile);
  const units = profile?.exposure_units ?? [];
  const inherited = profile?.inherited_exposures ?? [];
  const compactions = compactionsQuery.data?.body ?? null;
  const compaction = compactions ? compactionLine(compactions) : null;
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      <Kv k="brief" v="not pinned" absent width={72} />
      <div data-context-row="source">
        <Kv
          k="source"
          v={draft ? (registered && receipt ? `${receipt.alpha_version_id} · ${receipt.version_label ?? "version not published"} · ${receipt.lifecycle_state} · ${digestHead(receipt.source_digest, 16)}` : `${dr} · ${version ?? "version not parsed"} · ${digestHead(draft.head.source_digest, 16)}`) : "UNBOUND"}
          absent={draft === null}
          width={72}
        />
      </div>
      <Kv k="run" v="UNBOUND" absent title={registered && receipt ? `UNBOUND · no run of ${receipt.version_label ?? receipt.alpha_version_id} yet · the parent run is not inherited` : "UNBOUND · no run selected · the parent run is not inherited"} width={72} />
      <Kv k="profile" v={profile ? (profile.profile_revision ? `revision ${profile.profile_revision} · ${profile.decisions.length} decisions on this page` : `NOT_RECORDED · no accepted decision yet · ${profile.decisions.length} decisions on this page`) : alphaId ? "not read" : "UNBOUND · no alpha pinned"} absent={profile === null || profile.profile_revision === null} width={72} />
      {profile && profile.decisions.length > 0 ? (
        profile.decisions.map((item) => (
          <div key={item.record_id} data-context-decision={item.record_id}>
            <Kv
              k="decisions"
              v={`${item.record_id} · ${item.decision} · ${item.state}${item.state === "PROPOSED" && item.would_supersede_decision_id ? ` · supersedes ${item.would_supersede_decision_id} on accept` : " · nothing rejected"}`}
              width={72}
            />
          </div>
        ))
      ) : (
        <Kv k="decisions" v="NOT_RECORDED · no decision yet" absent width={72} />
      )}
      {strengths.length > 0 ? strengths.map((line) => <Kv key={line} k="strengths" v={line} width={72} />) : <Kv k="strengths" v="NOT_RECORDED · no strength observation" absent width={72} />}
      {/* S10-A1 (BR-84): the approved core when the profile publishes `core`; the S7 absence otherwise. */}
      {profile?.core !== undefined ? (
        <>
          <Kv k="core idea" v={coreIdeaText(profile.core).v} absent={coreIdeaText(profile.core).absent} width={72} />
          {invariantTexts(profile.core).map((row, index) => (
            <Kv key={`inv-${index}`} k="invariants" v={row.v} absent={row.absent} width={72} />
          ))}
        </>
      ) : (
        <>
          <Kv k="core idea" v={CORE_IDEA_ABSENT} absent width={72} />
          <Kv k="invariants" v={CORE_IDEA_ABSENT} absent width={72} />
        </>
      )}
      {units.map((unit, index) => (
        <div key={`unit-${unit.run_id}-${index}`} data-exposure-unit>
          <Kv k="exposure" v={exposureUnitText(unit, runtime)} title={`${exposureUnitText(unit, runtime)} · exposure ledger · per evaluation unit`} width={72} />
        </div>
      ))}
      {inherited.map((unit, index) => (
        <div key={`inh-${unit.run_id}-${index}`} data-exposure-inherited>
          <Kv k="exposure" v={inheritedText(unit, runtime)} title={`${inheritedText(unit, runtime)} · carried on branch, never reset`} width={72} />
        </div>
      ))}
      {units.length === 0 && inherited.length === 0 ? <Kv k="exposure" v={memory ? "nothing delivered to the model · holdout · NOT_TRACKED" : MEMORY_OFF} absent width={72} /> : null}
      <Kv k="compute" v={`${snapshot?.usage_summary.availability ?? "UNKNOWN"} · no compute figure published`} absent title="resource governor · never a 0 for an unknown" width={72} />
      {sessionId && snapshot ? <ModelUsage actor={actor} workspaceKey={workspaceKey} sessionId={sessionId} summary={snapshot.usage_summary} revision={snapshot.snapshot_revision} /> : <Kv k="model" v="UNKNOWN · no session yet" absent width={72} />}
      <Kv
        k="context"
        v={!memory ? MEMORY_OFF : compactionsQuery.error ? `NOT_AVAILABLE · ${toAiNativeRefusal(compactionsQuery.error).message}` : compaction ? compaction.text : "reading compactions…"}
        absent={!memory || compactionsQuery.error !== null || compaction === null || compaction.absent}
        width={72}
      />
      <ProviderContext width={72} absentNote /* S8-A1: the drawn note with the flag off; the provider block with it on */ />
    </div>
  );

  /* ---------------------------------------------------------- composer */
  const composerChips: ComposerChip[] = [
    { label: "@chart", title: () => (binding ? `@chart → ${binding.symbol} ${binding.timeframe} · ${binding.binding_ref}` : "@chart · UNBOUND · no market context"), on: () => binding !== null,
      resolve: () => (binding ? [{ ref_kind: "MARKET", ref: binding.binding_ref }] : []) }, // S12-A3I (QF-SH-16)
    { label: "@source", title: () => (draft ? `@source → ${registered && receipt ? `${receipt.alpha_version_id} · ${receipt.lifecycle_state}` : `${dr} · ${version ?? "version not parsed"}`} · ${digestHead(draft.head.source_digest, 16)}` : "@source · UNBOUND · no source"), on: () => draft !== null,
      resolve: () => (draft ? [{ ref_kind: "DRAFT", ref: draft.draft_id }] : []) }, // S12-A3I (QF-SH-16): the draft on screen becomes the session's on Send
    { label: "@indicator", title: () => "@indicator · not offered on 06", on: () => false },
    { label: "@selected-range", title: () => "@selected-range · no selection", on: () => false },
    { label: "@run", title: () => "@run · UNBOUND · no run selected", on: () => false },
    { label: "@window", title: () => "@window · no window selected", on: () => false },
  ];
  const keepState = childState;
  const versionId = receipt?.alpha_version_id ?? null;
  // S12-P4A (QF-06-16, QF-06-15): every row runs here or opens the focus where it runs (navigation.resolve, the session carried); none is decorative.
  const routeState: ActionState = sessionId === null ? blocked(NO_SESSION_ROUTE) : ENABLED;
  const openOn = (target: "ai_native_write" | "ai_native_read" | "ai_native_verify") => () => {
    if (sessionId === null) return;
    void goTo(target, sessionId).then((outcome) => setNavNote(outcome.kind === "refused" ? `not opened · ${outcome.reason}` : null));
  };
  const verifyState: ActionState = versionId === null || receipt === null ? blocked(NEEDS_REGISTERED, "SOURCE_INVALID") : ENABLED;
  const sendToFullVerification = () => {
    if (receipt === null) return;
    void goTo("new_run", null, { binding: { alpha_id: receipt.alpha_id, alpha_version_id: receipt.alpha_version_id } }).then((outcome) =>
      setNavNote(outcome.kind === "refused" ? `not opened · ${outcome.reason}` : null),
    );
  };
  const actionRows: { label: string; state: ActionState; does: string; onClick?: () => void }[] = [
    { label: "Test this claim", state: versionId ? prepareState : blocked(PREPARED_IN_04, "SOURCE_INVALID"), does: testClaimTitle(versionId ?? "the registered version"), onClick: prepare },
    { label: "Analyze this", state: routeState, does: ANALYZE_OPENS, onClick: openOn("ai_native_write") },
    { label: "Quick QuantBT probe", state: versionId ? prepareState : blocked(NEEDS_REGISTERED, "SOURCE_INVALID"), does: PROBE_TITLE, onClick: prepare },
    { label: "Find counterexamples", state: routeState, does: COUNTER_OPENS, onClick: openOn("ai_native_write") },
    { label: "Compare with baseline", state: routeState, does: COMPARE_OPENS, onClick: openOn("ai_native_read") },
    { label: "Keep this, try another direction", state: keepState, does: `${KEEP_TITLE} · ${createChildTitle(childParent ?? "the parent", memory ? motivating : null)}`, onClick: () => childParent && void createChild(childParent) },
    { label: "Run this batch", state: routeState, does: BATCH_OPENS, onClick: openOn("ai_native_verify") },
    { label: "Send to full verification", state: verifyState, does: fullVerificationTitle(versionId ?? "the registered version"), onClick: sendToFullVerification },
    { label: "Save lesson", state: routeState, does: LESSON_OPENS, onClick: openOn("ai_native_read") },
  ];
  const composerActions = (
    <>
      <span className="mono an-note">Actions · {ACTIONS_HEAD}</span>
      {navNote ? (
        <span className="an-reason mono" role="alert" data-next-nav-note>
          {navNote}
        </span>
      ) : null}
      {actionRows.map((item) => (
        <div key={item.label} className="an-next-action-row" data-action-row={item.label}>
          {item.state.enabled && item.onClick ? (
            <button type="button" className="an-btn quiet" title={item.does} onClick={item.onClick}>
              {item.label}
            </button>
          ) : (
            <AbsentAction kind={item.state.kind ?? "NOT_ENABLED"} label={item.label} reason={item.state.reason ?? "not offered"} does={item.does} variant="quiet" detail={item.state.detail} />
          )}
        </div>
      ))}
    </>
  );

  /* ---------------------------------------------------------- overlays */
  const manifest = capsuleQuery.data?.body ?? null;
  const overlay = (
    <>
      <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region>
        {liveText}
      </div>
      {registerOpen && draft && validation ? (
        <ConfirmDialog
          label={label}
          title={label}
          safe={CANCEL}
          go={REGISTER_GO}
          goTitle={REGISTER_GO_TITLE}
          onGo={register}
          onClose={() => setRegisterOpen(false)}
          pending={pending["alpha.register_draft"] === true}
          refusal={refusals["alpha.register_draft"] ?? null}
        >
          <div className="an-confirm-line mono">{REGISTER_LEAD}</div>
          <Kv k="source" v={`${dr} · ${version ?? "version not parsed"} · workspace draft · ${digestHead(validation.source_digest, 16)}`} title={`${dr} · ${version ?? "version not parsed"} · workspace draft · ${digestHead(validation.source_digest, 16)} · ${validation.source_digest}`} width={72} />
          <Kv k="parent" v={parentLabel ? `${parentLabel} · stays read-only` : `no research parent · origin ${draft.origin.kind}`} absent={parentLabel === null} width={72} />
          <Kv k="relation" v={parentLabel ? `derived_from_source ${parentLabel} · research parent` : "no research relation"} absent={parentLabel === null} width={72} />
          <Kv k="evidence" v={evidenceNotRequired(dr ?? "the draft")} width={72} />
          <Kv k="result" v={REGISTER_RESULT} width={72} />
          <div className="an-confirm-line mono">diff · {dr} against {diffBeforeLabel}</div>
          <div className="an-next-confirm-diff">{diffPanel}</div>
          <div className="an-confirm-line mono">{REGISTER_STEPS}</div>
        </ConfirmDialog>
      ) : null}
      {rejecting ? (
        <ConfirmDialog
          label="Reject decision"
          title={`${REJECT} ${rejecting.record_id} · ${rejecting.decision}`}
          safe={KEEP_PROPOSAL}
          go={REJECT}
          goTitle={rejectTitle(rejecting, profile)}
          onGo={reject}
          onClose={() => setRejecting(null)}
          pending={pending["decisions.reject"] === true}
          refusal={refusals["decisions.reject"] ?? null}
        >
          <div className="an-confirm-line mono">{rejectTitle(rejecting, profile)}</div>
          <label className="an-lesson-field">
            <span className="an-lbl">reason · optional</span>
            <textarea rows={2} maxLength={500} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} />
          </label>
        </ConfirmDialog>
      ) : null}
      {capsuleOpen && alphaId ? (
        <ConfirmDialog
          label={EXPORT_CAPSULE}
          title={`${EXPORT_CAPSULE} · ${alphaId}`}
          safe={CANCEL}
          go={EXPORT_CAPSULE}
          goTitle={exportTitle(alphaId)}
          onGo={exportCapsule}
          onClose={() => setCapsuleOpen(false)}
          pending={pending["capsules.prepare_export"] === true}
          refusal={refusals["capsules.prepare_export"] ?? null}
        >
          {serverSelection && serverPick ? (
            <>
              {/* S11-B4 (BR-116): the server's bounded selection; the user unticks, never adds. */}
              <div className="an-confirm-line mono" data-capsule-refs data-capsule-selection="server">
                {serverSelectionLine(serverSelection, serverPick)}
              </div>
              <div className="an-confirm-line mono">{SELECTION_SERVER}</div>
              <fieldset className="an-lesson-field" data-capsule-picker>
                <legend className="an-lbl">refs</legend>
                {serverSelection.records.some((row) => row.kind === "DECISION") ? (
                  <label className="mono">
                    <input type="checkbox" checked={decisionsPicked} onChange={() => setDecisionsPicked((prev) => !prev)} /> decisions · {serverSelection.records.filter((row) => row.kind === "DECISION").length} · included together
                  </label>
                ) : null}
                {serverSelection.records.filter((row) => row.kind !== "DECISION").map((row) => (
                  <label key={row.record_id} className="mono">
                    <input type="checkbox" checked={!unpicked.has(row.record_id)} onChange={() => togglePick(row.record_id)} /> {row.kind.toLowerCase()} · {row.record_id}
                  </label>
                ))}
                {serverSelection.runs.map((row) => (
                  <label key={row.run_id} className="mono">
                    <input type="checkbox" checked={!unpicked.has(row.run_id)} onChange={() => togglePick(row.run_id)} /> run · {row.run_id} · linked by {row.linked_by.toLowerCase()}
                  </label>
                ))}
                {serverSelection.experiments.map((row) => (
                  <label key={row.experiment_id} className="mono">
                    <input type="checkbox" checked={!unpicked.has(row.experiment_id)} onChange={() => togglePick(row.experiment_id)} /> experiment · {row.experiment_id}
                  </label>
                ))}
              </fieldset>
            </>
          ) : (
            <div className="an-confirm-line mono" data-capsule-refs>
              {capsuleRefsLine(selection)}
            </div>
          )}
          <div className="an-confirm-line mono">{CAPSULE_ACL}</div>
          <div className="an-confirm-line mono">{CAPSULE_TARGET}</div>
          <div className="an-confirm-line mono">{CAPSULE_EGRESS}</div>
        </ConfirmDialog>
      ) : null}
      {/* S11-B4 (BR-85) */}
      {branchOpen && sessionId ? (
        <ConfirmDialog
          label={BRANCH}
          title={`${BRANCH} · ${sessionId}`}
          safe={CANCEL}
          go={BRANCH_GO}
          goTitle={BRANCH_TITLE}
          onGo={createBranch}
          onClose={() => setBranchOpen(false)}
          pending={pending["branches.create"] === true}
          refusal={refusals["branches.create"] ?? null}
        >
          <div className="an-confirm-line mono">{BRANCH_LEAD}</div>
          <Kv k="from turn" v={branchAffordance?.target_ref ?? "the last settled turn"} width={72} />
          <Kv k="pins" v={BRANCH_PINS} width={72} />
          <Kv k="history" v={BRANCH_HISTORY} width={72} />
          <Kv k="exposure" v="carried from the parent up to that turn · never reset · holdout stays under review" width={72} />
          <label className="an-lesson-field">
            <span className="an-lbl">{BRANCH_REASON_LABEL}</span>
            <textarea rows={2} maxLength={2000} value={branchReason} onChange={(event) => setBranchReason(event.target.value)} />
          </label>
        </ConfirmDialog>
      ) : null}
      {/* S11-B4 (BR-112) */}
      {scopeOpen && evaluationScope ? (
        <ConfirmDialog
          label={SWITCH_RETRO}
          title={`${SWITCH_RETRO} · revision ${evaluationScope.seq + 1}`}
          safe={CANCEL}
          go={SWITCH_RETRO}
          goTitle={SWITCH_RETRO_TITLE}
          onGo={switchScope}
          onClose={() => setScopeOpen(false)}
          pending={pending["evaluation_scope.switch_retrospective"] === true}
          refusal={refusals["evaluation_scope.switch_retrospective"] ?? null}
        >
          <div className="an-confirm-line mono">{scopeLine(evaluationScope)}</div>
          <div className="an-confirm-line mono">{SWITCH_RETRO_LEAD}</div>
          <label className="an-lesson-field">
            <span className="an-lbl">reason · required</span>
            <textarea rows={2} maxLength={2000} value={scopeReason} onChange={(event) => setScopeReason(event.target.value)} />
          </label>
        </ConfirmDialog>
      ) : null}
      {/* end S11-B4 */}
      {detailsOpen ? (
        <Drawer label="Details" title={`Details · ${sessionId ?? "no session"}`} onClose={() => setDetailsOpen(false)}>
          <DrawerSection title="binding">
            <Kv k="session" v={sessionId ?? "UNBOUND"} absent={sessionId === null} width={72} />
            <Kv k="alpha" v={alphaId ?? "UNBOUND · no alpha pinned"} absent={alphaId === null} width={72} />
            <Kv k="draft" v={draft ? `${draft.draft_id} · head ${dr}` : "UNBOUND"} absent={draft === null} width={72} />
            <Kv k="parent" v={parentLabel ?? "no research parent"} absent={parentLabel === null} width={72} />
            <Kv k="run" v="UNBOUND · the parent run is not inherited" absent width={72} />
            <Kv k="profile" v={profile?.profile_revision ?? "NOT_RECORDED"} absent={!profile?.profile_revision} width={72} />
          </DrawerSection>
          <DrawerSection title="receipts">
            {receipt ? <Kv k="registration" v={`${receipt.registration_id} · ${registrationLine(receipt)}`} width={72} /> : <Kv k="registration" v="none in this view" absent width={72} />}
            {localRows.filter((item) => item.key.startsWith("acc-") || item.key.startsWith("rej-")).map((item) => <Kv key={item.key} k="decision" v={item.detail} width={72} />)}
            {capsule ? <Kv k="capsule" v={`${capsuleReceiptLine(capsule, actor)} · refs ${capsule.ref_count} · target ${capsule.target}`} width={72} /> : <Kv k="capsule" v="none in this view" absent width={72} />}
            {manifest ? (
              <Kv
                k="manifest"
                v={capsuleManifestLine(manifest) /* S12-P24: one line, also for a capsule selected below */}
                width={72}
              />
            ) : capsuleQuery.error ? (
              <Kv k="manifest" v={toAiNativeRefusal(capsuleQuery.error).message} absent width={72} />
            ) : null}
          </DrawerSection>
          {/* S11-B4 (BR-116, BR-83): this session's capsules and an import of an exported manifest. */}
          {capsulesOffered ? (
            <DrawerSection title="capsules">
              {capsuleList ? (
                capsuleList.items.length > 0 ? (
                  capsuleList.items.map((item) => (
                    /* S12-P24 (QF-06-11): selecting a row reads its manifest; a second click clears the selection. */
                    <div key={item.capsule_id} data-capsule-row={item.capsule_id} aria-current={pickedCapsule === item.capsule_id ? "true" : undefined} data-focused={pickedCapsule === item.capsule_id ? "" : undefined} style={{ display: "flex", gap: 6, alignItems: "baseline" }}>
                      <Kv k={item.capsule_id} v={capsuleHistoryLine(item)} width={92} />
                      <button
                        type="button"
                        className="an-btn quiet mono an-drawer-link"
                        aria-label={`select ${item.capsule_id}`}
                        aria-pressed={pickedCapsule === item.capsule_id}
                        title={CAPSULE_SELECT_TITLE}
                        onClick={() => setPickedCapsule((prev) => (prev === item.capsule_id ? null : item.capsule_id))}
                        data-capsule-select={item.capsule_id}
                      >
                        select
                      </button>
                    </div>
                  ))
                ) : (
                  <Kv k="capsules" v="no capsule of this session yet" absent width={92} />
                )
              ) : capsulesQuery.error ? (
                <Kv k="capsules" v={`NOT_AVAILABLE · ${toAiNativeRefusal(capsulesQuery.error).message}`} absent width={92} />
              ) : (
                <Kv k="capsules" v="reading capsules…" absent width={92} />
              )}
              {/* S12-P24 (QF-06-11): the selected capsule as `GET capsules/exports/{id}` answered it; it stays while paging, a refusal stays typed. */}
              {pickedCapsule !== null ? (
                <div data-capsule-selected={pickedCapsule}>
                  {pickedManifest ? (
                    <>
                      <Kv k="selected" v={pickedManifest.capsule_id} width={92} />
                      <Kv k="manifest" v={capsuleManifestLine(pickedManifest)} width={92} />
                      <Kv k="refs" v={pickedManifest.refs.length > 0 ? pickedManifest.refs.map((ref) => `${ref.kind} ${ref.id}`).join(" · ") : "no ref · every ref was redacted"} absent={pickedManifest.refs.length === 0} width={92} />
                      <Kv k="digest" v={`manifest digest ${pickedManifest.manifest_digest}`} width={92} />
                    </>
                  ) : pickedQuery.error ? (
                    <Kv k="selected" v={`${pickedCapsule} · NOT_AVAILABLE · ${toAiNativeRefusal(pickedQuery.error).message}`} absent width={92} />
                  ) : (
                    <Kv k="selected" v={`${pickedCapsule} · reading the manifest…`} absent width={92} />
                  )}
                </div>
              ) : null}
              {/* S12-P4A (QF-06-11): back to the newer page (the cursor stack); each page drawn is the server's answer, nothing kept locally. */}
              {capsuleCursors.length > 0 ? (
                <button type="button" className="an-btn quiet" onClick={() => setCapsuleCursors((prev) => prev.slice(0, -1))} data-capsules-newer>
                  {CAPSULES_NEWER}
                </button>
              ) : null}
              {capsuleList?.next_cursor ? (
                <button type="button" className="an-btn quiet" onClick={() => setCapsuleCursors((prev) => [...prev, capsuleList.next_cursor as string])}>
                  {CAPSULES_MORE}
                </button>
              ) : null}
              {capsuleList ? (
                <div data-capsule-import>
                  <div className="an-confirm-line mono">{IMPORT_LEAD}</div>
                  <label className="an-lesson-field">
                    <span className="an-lbl">manifest · JSON</span>
                    <textarea rows={3} value={importText} onChange={(event) => setImportText(event.target.value)} />
                  </label>
                  <ActionRow
                    className="row"
                    label="Capsule import"
                    trail={[{
                      name: IMPORT_CAPSULE,
                      label: IMPORT_CAPSULE,
                      state: actionState(findAffordance(capsuleList.available_actions, "capsules.import"), "capsule import is not offered here",
                        importText.trim().length === 0 ? "paste a manifest first" : null),
                      variant: "quiet",
                      actionId: "capsules.import",
                      pending: pending["capsules.import"] === true,
                      onClick: importCapsule,
                    }]}
                  />
                  {refusals["capsules.import"] ? <div className="an-reason mono" role="alert">{refusals["capsules.import"]}</div> : null}
                  {importDone ? <Kv k="import" v={importReceiptLine(importDone)} width={92} /> : null}
                </div>
              ) : null}
            </DrawerSection>
          ) : null}
          {/* end S11-B4 */}
          <DrawerSection title="audit">
            {activityRows.length > 0 ? activityRows.map((item, index) => <Kv key={`${item.sequence}-${index}`} k={item.label} v={item.detail} width={92} />) : <Kv k="audit" v="no Activity row yet" absent width={72} />}
          </DrawerSection>
          <DrawerSection title="compactions">
            {compactions ? (
              compactions.items.length > 0 ? (
                compactions.items.map((item) => (
                  <Kv key={item.checkpoint_id} k={item.checkpoint_id} v={`${item.covers.turn_count} turns · ${item.covers.from_turn_id} → ${item.covers.through_turn_id} · exposure ${item.exposure_closure.policy}${item.exposure_closure.truncated ? " · truncated" : ""}`} width={92} />
                ))
              ) : (
                <Kv k="compactions" v="no turns compacted yet" absent width={92} />
              )
            ) : compactionsQuery.error ? (
              <Kv k="compactions" v={`NOT_AVAILABLE · ${toAiNativeRefusal(compactionsQuery.error).message}`} absent width={92} />
            ) : (
              <Kv k="compactions" v={memory ? "reading compactions…" : MEMORY_OFF} absent width={92} />
            )}
          </DrawerSection>
        </Drawer>
      ) : null}
    </>
  );

  return (
    <AiNativeShell
      screenTitle={SCREEN_TITLE}
      screenId="06 Next Version"
      currentStep="06"
      activity={chip}
      selectedWork={`selected · ${dr ?? "nothing"} · ${focused?.record_id ?? "no decision in focus"}`}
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
      dockStatus={`${dr ?? "no child draft"} · ${registered ? "registered" : draft ? "workspace draft" : "UNBOUND"}`}
      dockTabs={[
        { id: "results", label: "Lineage" },
        { id: "source", label: "Diff" },
      ]}
      dockLead={null}
      initialDockTab="results"
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={<Composer controlAffordance={controlAffordance} chips={composerChips} placeholder="Ask about the next version, or describe a controlled change…" actions={composerActions} />}
      footerLeft={`${PREVIEW_LABEL}${fixture ? ` · ${FIXTURE_FOOTER}` : ""}`}
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      announce={setLiveText} /* S8-A-F1 */
      overlay={overlay}
    />
  );
}

const LINEAGE_TITLE = "derived_from_source · research relation · separate from registry supersedes";
