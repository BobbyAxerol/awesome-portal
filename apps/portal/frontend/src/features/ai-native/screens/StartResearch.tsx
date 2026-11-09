/**
 * AI Native Loop — 01 Start research (spec 01; hi-fi `AI Native 01 Start
 * Research.dc.html`).
 *
 * Composer first: no alpha, data or run is needed to ask (I01). The first
 * Send creates the session and then posts the message (API_AND_TOOL §3);
 * opening this page creates nothing. Product states, not fixture views:
 *
 *  - `empty`   — no session yet: the agent invites a question; the Choose
 *                data card reads the dataset catalog;
 *  - `agent`   — a live turn: partial text from `text.delta`, Activity rows,
 *                Context rows from the snapshot manifest;
 *  - `recover` — a failed attempt (`provider unavailable`…) keeps the turn and
 *                the input and offers `Retry turn`, a new attempt of the same
 *                agent turn (DX-30); a dropped stream shows a reconnect banner
 *                with its cursor;
 *  - `template` is ANX-04 (drafts). S12-P24 (QF-01-07): the Start entries are
 *                `drafts.create` on the click and open 02 on that draft;
 *                `Open existing alpha` is a picker on this screen
 *                (`state/startDraft.ts`).
 *
 * Every chip belongs to one axis (01_IA §17.5); every number and id is mono;
 * a missing value is a typed absence (`UNBOUND`, `NOT_CHECKED`,
 * `NOT_REQUESTED`), never `0`, `-` or `N/A`.
 *
 * F2 (QA B1–B7, DX-39…DX-50): the conversation is drawn in sequence order
 * with continuation segments; the Choose data card stays in the centre with
 * the range bar under it (presets wait for a dataset, DX-40); compact control
 * rows carry one reason line each (Activity DX-43, composer DX-45); the
 * Context tab shows the hi-fi's curated rows, a usage drill-down on `model`
 * (F2-08) and the full manifest behind a disclosure (DX-46).
 *
 * NA-05 slice: a Choose run card under Choose data pins one QuantBT run as a
 * `RUN` ref (the agent's evidence tool reads only a pinned run); the
 * evidence card a tool result carries is drawn in sequence order; a session
 * whose evidence comes from fixtures says so in one persistent notice at the
 * top of the conversation.
 *
 * What this screen never does: build an action from model text, show a
 * performance value, call a run, or mark anything approved or registered.
 */

import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom"; // S11-A1: useNavigate · S12-P4A: useLocation

import { catalogFailureState, readDatasetCatalog } from "../../../research/datasetClient";
import { researchState } from "../../../research/state";
import { iso } from "../../../research/utcMinute";
import { findAffordance, type DispatchOutcome } from "../api/actionDispatcher";
import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S12-P4A
import { aiNativeApi, NOT_MODIFIED, type Revalidated } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeDraftOriginRequest, ContextRef, UsageSummary, UsageSummaryLine } from "../api/types"; // S12-P24: AiNativeDraftOriginRequest
import { AiNativeShell, PanelReturn, useExpandClose } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, blocked, reasonWords, type RowControl } from "../shell/ActionButton";
import { reasonKindOf, type DisabledKind } from "../state/disabledReason"; // S12-P4A
import { navigationState, useResolveNavigation } from "../state/navigation"; // S12-P4A
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
// S8-A1
import { ProviderContext, RecoverRetry } from "../shell/ProviderPanel"; // S9-F12: RecoverRetry
// end S8-A1
// S8-A-F1
import { PROVIDER_TEXT, providerOwnsFailure, runtimeWords } from "../state/provider";
// end S8-A-F1
import {
  contextRows,
  countersLine,
  curatedContextRows,
  failureLabel,
  headerActivity,
  reasonText,
  selectedWork,
  selectionLabel,
  snapshotAxisChips,
  START_RESEARCH_AXES,
  usageLine,
  type DataSelection,
} from "../state/axes";
import { ATTACHMENT_LIMIT, useConversation } from "../state/ConversationStore";
import { conversationEntries, stoppedByLine, type ConversationTurn, type RefusedCall } from "../state/conversation";
import { selectionRefsOf, useWorkspace } from "../state/WorkspaceStore";
import { ChooseDataCard } from "./ChooseDataCard";
import { ChooseRunCard, pinnedRunOf, RUN_PIN_NO_SESSION, runPinPatch } from "./ChooseRunCard";
import { pinnedAlphaOf } from "../state/readResults"; // S12-P19
import { EvidenceCard, EvidenceSourceNotice } from "./EvidenceCard";
import { SessionAnalyses } from "./SessionAnalyses"; // S12-P30A
import { SessionInteractionCard } from "./InteractionCard";
import type { DiscussRunState } from "./LoopMap"; // S12-P4A (QF-00-03)
import { FORMULA_DOES, FormulaAnalyzeForm } from "./FormulaAnalyze"; // S12-P4A (QF-01-09)
// S11-A1 (sweep)
import { LibraryButton, OpenFocusButton } from "../shell/LibraryDialog";
import { ACTION_TITLES, marketPinView, pinnedMarketOf } from "../state/writeIndicator"; // S12-P7 (DX-335): marketPinView, pinnedMarketOf
import { useMarketBinding } from "../state/useAnalysis"; // S12-P7 (DX-335)
// end S11-A1
// S11-F1 (01 Edit brief, Context brief / level rows)
import { briefContextRow, levelContextRow, useSessionBrief } from "../state/brief";
import { BriefCard } from "./BriefCard";
import { chipPinPlan, chipRefWords, PIN_CANDIDATES_EMPTY, PIN_TO_SESSION, pinCandidateDoes, pinCandidates, pinPatch, type PinCandidate } from "../state/pinToSession"; // S12-A3I (QF-SH-16, QF-01-05)
// end S11-F1
// S11-F2 (C-M2): the 01 Actions rows from the server's affordances
import type { ActionId } from "../api/types";
import { experimentsApi } from "../api/experimentsClient";
import { type VerifyEntryState } from "../routes";
import { COUNTER_DOES, useCounterexamples } from "../state/counterexamples";
import { draftPickHead, draftPickIds, isTransit, lockedByRegistration, NOT_OFFERED, TEMPLATE_ID, useAuthoringSources, useIntentKeys } from "../state/drafts"; // S12-P24: the Start entries and picker
import { BLANK_FILE, OPEN_EXISTING, START_BLANK, START_TEMPLATE, USE_TEMPLATE, useStartDraft, type StartDraft } from "../state/startDraft"; // S12-P24
import { COLD_TITLES } from "../state/writeIndicator"; // S12-P24
import { probeQuestion } from "../state/verify";
import { useTaskControls } from "./TaskControls"; // S12-P4B (QF-SH-06…08)
// end S11-F2

/* S11-A1 (sweep): drafts exist (02 Write cold entry, `drafts.create` under its server affordance).
   `DRAFTS_REASON` stays exported for older imports only; no control on 01 shows it. */
export const DRAFTS_REASON = "drafts are created on 02 Write · drafts.create";
/** S12-P24 (QF-01-07): what the Start entries do: the click is `drafts.create`, 02 opens on that draft. */
export const START_DOES = {
  template: `drafts.create · ${COLD_TITLES.template} · opens 02 Write on it`,
  blank: `drafts.create · ${COLD_TITLES.blank} · opens 02 Write on it`,
} as const;
/** Range bar presets; a pick pins a RANGE ref through `context.update` (DX-32). No bar is read. */
const RANGES = ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "All"] as const;
/** DX-40: the presets' inline reason until a DATASET ref is bound. */
export const RANGE_REASON = "no bars read · pin a dataset first";
/** S12-P4A (QF-SH-09): what Branch does on every screen but 06. */
export const BRANCH_OPENS = "opens 06 Next on this session · branches.create runs there from a settled turn · nothing is created here";
export const BRANCH_NO_SESSION = "no session yet · a branch starts from a session";
/** S11-A1 (sweep, spec 01 §8.4): the visible reasons of the 01 Actions rows. */
export const START_ACTION_REASONS = {
  test: "no claim yet · ask first",
  analyze: "no session or data yet · send a first message for a formula, or pick data for candles", // S12-P4A (QF-01-09)
  probe: "needs a registered version",
  counter: "no analysis yet · Analyze this runs on 02 Write",
  compare: "no run to compare · run UNBOUND",
  keep: "nothing to keep yet",
  batch: "no plan · approval lives on 04",
  verify: "needs a registered version",
  lesson: "nothing to save · draft only",
} as const;
/**
 * S11-F2 (C-M2): the fixed reasons above are kept only for an action the server publishes no row for. A published disabled row says the
 * server's reason; a published enabled row says the 01 precondition below (a fact of the session context) or runs.
 */
export const START_PRECONDITIONS = {
  test: "no claim on 01 · a claim comes from an analysis on 02 or a readout on 05",
  lesson: "nothing to cite on 01 · pin a run first",
  compare: "no run to compare · pin a run first",
  keep: "nothing to keep yet · no draft or version on this session",
} as const;
/** What the enabled 01 rows open: the screen where the action runs (the action itself is that screen's server-gated control). */
export const START_OPENS = {
  compare: "opens 05 Read on this session · Compare with baseline reads the comparability there",
  keep: "opens 06 Next on this session · the child draft or branch is created there",
  batch: "opens 04 Verify on this session · Run the rest sends one node per click there",
  lesson: "opens 05 Read on this session · Save lesson records an observation with its refs there",
} as const;
/** S12-P4A (QF-SH-17): the pinned ref kinds a message may attach (the contract's ContextRef kinds a reader pins). */
export const ATTACHABLE_KINDS: readonly ContextRef["ref_kind"][] = ["RUN", "DATASET", "ALPHA", "ALPHA_VERSION", "DRAFT", "ARTIFACT", "EVIDENCE", "EXPERIMENT"];
/** S12-P4A (QF-SH-17): no file/OCR attachment contract exists in core; refs only. */
export const ATTACH_FILES_NOT_ENABLED = "files · NOT_ENABLED · refs only";
/** DX-52: `Retry turn` when the snapshot offers no `turns.retry` (yet). */
export const RETRY_ABSENT = "the session has not offered a retry for this turn yet";
/** S12-P22B (F39): why `Retry turn` stays disabled on a failed turn although the session may offer it, or null (one wording on every screen). */
export function retryBlockedReason(retryTurnId: string | null, failure: { payload: { retryable: boolean } } | null): string | null {
  if (retryTurnId === null) return "the turn to retry is not named in this view · reload the session";
  return failure && !failure.payload.retryable ? PROVIDER_TEXT.retryNotRetryable : null;
}

function time(at: number | null): string | null {
  return at === null ? null : iso(at).slice(11);
}

function sameRef(a: ContextRef, b: ContextRef): boolean {
  return a.ref_kind === b.ref_kind && a.ref === b.ref;
}

/** S12-P4A: the words of a context change the server (or the browser's affordance check) did not take. */
function contextRefusalLine(outcome: DispatchOutcome<unknown>): string {
  if (outcome.kind === "refused" || outcome.kind === "conflict") return `context not changed · ${outcome.refusal.message}`;
  if (outcome.kind === "rejected") return `context not changed · ${outcome.reasonCode ? reasonText(outcome.reasonCode) : "context.update is not offered here"}`;
  if (outcome.kind === "locked") return `context not changed · ${LOCAL_DISABLED_REASON.pending}`;
  return "context not changed";
}
export const TEST_CLAIM_NO_SESSION = "no session yet · a claim comes from an analysis or a readout of a session";
/** S12-P4A (QF-01-11): Test this claim on 01 opens the screen where a claim exists. */
export const TEST_CLAIM_OPENS = "opens 02 Write on this session · a claim comes from an analysis card there (or a readout on 05) · experiments.prepare runs there";
/** S12-P4A (QF-01-14): the 01 dock toolbar opens the screen where each one works. */
export const START_DOCK_OPENS = {
  check: "opens 03 Refine on this session · Check candidate runs on a draft there",
  update: "opens 02 Write on this session · Update chart previews a draft there",
  review: "opens 02 Write on this session · Review changes shows a proposal diff there",
  run: "opens 04 Verify on this session · Run with QuantBT approves a plan there",
} as const;

/**
 * S12-A3I (F63): what the 01 dock holds, read from the snapshot: the session's draft, or where one is made.
 * A4-B (QA-04): with no draft the tools are disabled with the server's reason, so the line says so instead of offering them.
 */
export function startDockStatus(sessionId: string | null, draft: { draft_id: string; head_seq: number } | null): string {
  if (sessionId === null) return "no session yet · the tools open from a session";
  if (draft === null) return "no draft on this session yet · nothing to check · start a draft below or pick a source";
  return `draft ${draft.draft_id} · rev ${draft.head_seq} · each tool opens the screen where it works`;
}

// S12-P24 (QF-01-07)
const TEMPLATE_ORIGIN: AiNativeDraftOriginRequest = { kind: "TEMPLATE", template_id: TEMPLATE_ID };
const BLANK_ORIGIN: AiNativeDraftOriginRequest = { kind: "BLANK" };

/** `Open existing alpha`: the workspace's drafts and registered versions (`GET authoring/sources`), as 02's picker lists them. */
function StartSourcePicker({ start }: { start: StartDraft }) {
  const { actor, workspaceKey } = useWorkspace();
  const query = useAuthoringSources(actor, workspaceKey, true);
  const sources = query.data?.body ?? null;
  const createState = actionState(start.affordance, NOT_OFFERED.create, start.loadingReason ?? (start.busy !== null ? LOCAL_DISABLED_REASON.pending : null)); // F91: the picker's child-draft rows wait for the session's row too
  return (
    <div className="an-picker" role="group" aria-label="Source picker" data-source-picker>
      <div className="an-lbl">{OPEN_EXISTING}</div>
      {query.error ? (
        <span className="mono an-reason" role="alert">
          sources not read · {toAiNativeRefusal(query.error).message}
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
                disabled={start.busy !== null}
                title={`opens ${entry.draft_id} on 02 Write · nothing is written to the draft`}
                onClick={() => void start.openDraft(entry)}
              >
                <span data-pick-head>{`${draftPickHead(entry)} · ${lockedByRegistration(entry.registration, entry.origin) ? "opens read-only" : "editable"}`}</span>
                <span className="an-note" data-pick-ids>{` · ${draftPickIds(entry)}`}</span>
              </button>
            ))}
          </div>
          <div className="an-picker-section" data-picker-section="registered">
            <span className="mono an-note">registered · read-only · opens a child draft</span>
            {createState.reason ? (
              <span className="mono an-reason" data-reason data-reason-kind={createState.kind ?? "NOT_ENABLED"}>
                opens a child draft · {createState.reason}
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
                return versionId ? (
                  <button
                    key={versionId}
                    type="button"
                    className="an-btn quiet mono an-picker-row"
                    disabled={!createState.enabled}
                    title={createState.reason ? `opens a child draft · ${createState.reason}` : "opens a child draft · registered bytes stay immutable"}
                    onClick={() => void start.create({ kind: "REGISTERED_VERSION", alpha_version_id: versionId }, OPEN_EXISTING)}
                  >
                    {`${label || versionId} · registered · read-only`}
                  </button>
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
    </div>
  );
}
// end S12-P24

export function StartResearch() {
  const workspace = useWorkspace();
  const conversation = useConversation();
  const taskControls = useTaskControls(); // S12-P4B (QF-SH-06…08)
  const { snapshot, sessionId, selection } = workspace;
  const { projection } = conversation;
  const rangeReasonId = useId();
  const [runPinPending, setRunPinPending] = useState(false);
  // S12-P4A (QF-01-01, QF-01-05): a context change waits for the server; a refusal is said in the card, never swallowed.
  const [contextPending, setContextPending] = useState(false);
  const [contextRefusal, setContextRefusal] = useState<string | null>(null);
  useEffect(() => setContextRefusal(null), [workspace.conflictReloads]); // S12-P19: Reload session answered it
  // S12-P4A (QF-00-03): a run picked on 00 `Discuss a run` rides on the first Send (request input, the server checks it).
  const location = useLocation();
  const carriedRun = (location.state as Partial<DiscussRunState> | null)?.discuss_run_ref ?? null;
  const setPendingRunRef = workspace.setPendingRunRef;
  useEffect(() => {
    if (sessionId === null && typeof carriedRun === "string" && carriedRun.length > 0 && carriedRun.length <= 256) setPendingRunRef(carriedRun);
  }, [carriedRun, sessionId, setPendingRunRef]);
  const dataCardRef = useRef<HTMLDivElement | null>(null);
  const [formulaOpen, setFormulaOpen] = useState(false);
  // S10-A1 (F13-01, DX-296): one always-mounted polite region on 01, fed by new Activity rows and provider receipts.
  const [liveText, setLiveText] = useState("");
  useActivityAnnouncement(projection.activity, sessionId, conversation.activityState.state, setLiveText);
  // end S10-A1
  const briefRead = useSessionBrief(workspace.actor, workspace.workspaceKey, sessionId); // S11-F1
  // S12-P24 (QF-01-07, F32): one hook for the five Start entries, so the card and the dock are one request at a time.
  const startDraft = useStartDraft();
  const [pickerOpen, setPickerOpen] = useState(false);
  const startEntry = (label: string, does: string, origin: AiNativeDraftOriginRequest, variant: "accent" | "quiet" | "default" = "default") => (
    <ActionButton
      affordance={startDraft.affordance}
      label={label}
      reasonLabel={label}
      absentReason={NOT_OFFERED.create}
      does={does}
      variant={variant}
      pending={startDraft.busy === label}
      localReason={startDraft.loadingReason ?? (startDraft.busy !== null && startDraft.busy !== label ? LOCAL_DISABLED_REASON.pending : null)}
      onClick={() => void startDraft.create(origin, label)}
    />
  );
  // S12-P7 (DX-335, walk-through #19): the pinned MARKET ref is read once; the header, the source bar and Layers all say this one state.
  const marketRef = pinnedMarketOf(snapshot?.context.pinned_refs);
  const marketQuery = useMarketBinding(workspace.actor, workspace.workspaceKey, marketRef);
  const market = marketPinView(marketRef, marketQuery.data?.body ?? null, marketQuery.error ? toAiNativeRefusal(marketQuery.error) : null);

  const catalogQuery = useQuery({
    queryKey: aiNativeKeys.capability(workspace.actor, workspace.workspaceKey, "datasets"),
    queryFn: ({ signal }) => readDatasetCatalog(undefined, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  /* S12-P19: a failed refetch keeps the rows it holds; the refusal is for a catalog never read. */
  const catalogState = catalogQuery.error && !catalogQuery.data
    ? catalogFailureState(catalogQuery.error)
    : catalogQuery.data
      ? researchState({ kind: "ok", rowCount: Math.max(catalogQuery.data.datasets.length, 1) })
      : researchState({ kind: "in-flight", hasAcceptedResponse: false });

  /* A pick before the session is a request input; with a session it is a
     context revision (`context.update`), and the old pick is unpinned. */
  const select = useCallback(
    async (next: DataSelection | null) => {
      const previous = workspace.selection;
      /* S12-P4A (QF-01-01): before a session the pick is a request input; with a session it shows only once the server accepted it. */
      if (sessionId === null) {
        workspace.setSelection(next);
        return;
      }
      /* S12-P20: a session whose snapshot has not arrived cannot take a context revision; nothing is drawn as picked that the server did not accept. */
      if (snapshot === null) {
        setContextRefusal("the session is still loading · nothing was picked · pick again");
        return;
      }
      setContextRefusal(null);
      const pin = selectionRefsOf(next);
      const unpin = selectionRefsOf(previous).filter((ref) => !pin.some((other) => sameRef(ref, other)));
      const fresh = pin.filter((ref) => !selectionRefsOf(previous).some((other) => sameRef(ref, other)));
      if (fresh.length === 0 && unpin.length === 0) return;
      setContextPending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          ...(fresh.length > 0 ? { pin: fresh } : {}),
          ...(unpin.length > 0 ? { unpin } : {}),
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "ok") {
          if (outcome.applied) workspace.setSelection(next);
          void workspace.refetchSnapshot();
          return;
        }
        setContextRefusal(contextRefusalLine(outcome));
      } finally {
        setContextPending(false);
      }
    },
    [sessionId, snapshot, workspace],
  );

  // S12-P4A (QF-01-05): unpin any context ref the session holds; the manifest redraws from the snapshot read only.
  const unpinRef = useCallback(
    async (ref: ContextRef) => {
      if (sessionId === null || snapshot === null) return;
      setContextRefusal(null);
      setContextPending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          unpin: [{ ref_kind: ref.ref_kind, ref: ref.ref }],
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "ok") {
          /* A data pin the reader had picked in this view stops speaking: the session's pins do. */
          if (["DATASET", "SYMBOL", "CLOCK", "RANGE"].includes(ref.ref_kind)) workspace.setSelection(null);
          void workspace.refetchSnapshot();
          return;
        }
        setContextRefusal(contextRefusalLine(outcome));
      } finally {
        setContextPending(false);
      }
    },
    [sessionId, snapshot, workspace],
  );

  // S12-A3I (QF-01-05): the generic Pin to session — any ref this screen holds, whatever its kind; a one-of kind replaces its pin.
  const pinRef = useCallback(
    async (ref: ContextRef) => {
      if (sessionId === null || snapshot === null) return;
      const patch = pinPatch(snapshot.context.pinned_refs, [ref]);
      if (patch === null) return;
      setContextRefusal(null);
      setContextPending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          pin: patch.pin,
          ...(patch.unpin.length > 0 ? { unpin: patch.unpin } : {}),
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "ok") {
          void workspace.refetchSnapshot();
          return;
        }
        setContextRefusal(contextRefusalLine(outcome));
      } finally {
        setContextPending(false);
      }
    },
    [sessionId, snapshot, workspace],
  );

  /* One pinned run at a time: the new RUN ref is pinned and the previous one unpinned in one context revision. */
  const pinRun = useCallback(
    async (runId: string) => {
      if (sessionId === null || snapshot === null) return;
      const patch = runPinPatch(snapshot.context.pinned_refs, runId);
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

  // S11-F2 (C-M2): Find counterexamples, Quick QuantBT probe and Send to full verification run from the server's affordances.
  const counter = useCounterexamples({ actor: workspace.actor, workspaceKey: workspace.workspaceKey, sessionId, snapshot, onDone: () => void workspace.refetchSnapshot() });
  const counterNote = counter.note?.line ?? null;
  useEffect(() => {
    if (counterNote) setLiveText(counterNote);
  }, [counterNote]);
  const probeKeys = useIntentKeys();
  const [probing, setProbing] = useState(false);
  const [startNote, setStartNote] = useState<string | null>(null);
  const registeredSource = snapshot?.axes.plan?.registered_source ?? null;
  const go = useResolveNavigation(); // S12-P4A: every navigation of 01 goes through navigation.resolve
  const quickProbe = useCallback(async () => {
    if (registeredSource === null || sessionId === null || probing) return;
    const intent = `probe:${registeredSource.alpha_version_id}:${snapshot?.axes.plan?.plan_revision_id ?? "no-plan"}`;
    setProbing(true);
    setStartNote(null);
    try {
      const answer = await experimentsApi.create({
        session_id: sessionId,
        question: probeQuestion(registeredSource.alpha_version_id),
        spec: { source: { kind: registeredSource.kind, alpha_id: registeredSource.alpha_id, alpha_version_id: registeredSource.alpha_version_id, digest: registeredSource.digest },
          data: null, windows: null, random_seed: null, baseline_run_id: null, pins: {} },
        idempotency_key: probeKeys.keyFor(intent),
      });
      probeKeys.settle(intent);
      const state: VerifyEntryState = { experiment_id: answer.body.experiment.experiment_id };
      void go("ai_native_verify", sessionId, { state }); // S12-P4A: through navigation.resolve
    } catch (error) {
      if (!isTransit(error)) probeKeys.settle(intent);
      setStartNote(`Quick QuantBT probe · not done · ${toAiNativeRefusal(error).message}`);
    } finally {
      setProbing(false);
    }
  }, [go, probeKeys, probing, registeredSource, sessionId, snapshot]);
  // S12-P4A (VD-F04-1): New Run opens bound to the registered version the plan axis names (New Run's `?alpha=&av=` prefill); it submits nothing.
  const goVerify = useResolveNavigation();
  const sendToVerification = useCallback(async () => {
    setStartNote(null);
    const binding = registeredSource ? { alpha_id: registeredSource.alpha_id, alpha_version_id: registeredSource.alpha_version_id } : null;
    const outcome = await goVerify("new_run", null, { binding });
    if (outcome.kind === "refused") setStartNote(`Send to full verification · not opened · ${outcome.reason}`);
  }, [goVerify, registeredSource]);
  // end S11-F2
  // S12-P4A
  const openBranch = useCallback(async () => {
    if (sessionId === null) return;
    const outcome = await go("ai_native_next", sessionId);
    if (outcome.kind === "refused") setStartNote(`Branch · not opened · ${outcome.reason}`);
  }, [go, sessionId]);
  // end S12-P4A

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  const axes = snapshot ? snapshotAxisChips(snapshot.axes).filter((chip) => START_RESEARCH_AXES.includes(chip.axis)) : [];
  // S12-P7 (DX-335, walk-through #18): an existing session whose snapshot or history is still being read is loading — typed, never the empty / new-alpha copy.
  const snapshotLoading = sessionId !== null && snapshot === null && workspace.snapshotState.state === "loading";
  const historyLoading = sessionId !== null && conversation.activityState.state === "loading";
  const activity =
    snapshotLoading || historyLoading
      ? { label: "loading session", tone: "grey" as const, title: "reading the session snapshot and history · nothing is shown as empty until they answer" }
      : headerActivity(projection.activity, snapshot?.axes.task ?? null);
  const dataLabel = selectionLabel(selection);
  /* S12-P7 (DX-335, walk-through #19): the local pick speaks first (it is what the next pin sends); otherwise the pinned MARKET state. */
  const dataText = dataLabel ?? (market.state !== "NONE" ? market.text : null);
  /* S12-P19 (DX-388): what the session pins speaks; the "new alpha" words are for a session without an alpha or a draft. */
  const pins = snapshot?.context.pinned_refs ?? [];
  const pinnedAlpha = pinnedAlphaOf(pins);
  const pinnedRun = pinnedRunOf(pins);
  const pinnedSource = pinnedAlpha ?? pins.find((pin) => pin.ref_kind === "DRAFT")?.ref ?? null;
  const identityHead = snapshotLoading ? "loading · session identity not read yet" : pinnedSource !== null ? `${pinnedAlpha !== null ? "alpha" : "draft"} ${pinnedSource}` : "new alpha · no draft · no version";
  const identityRest = snapshotLoading ? "· reading the session snapshot" : `· source ${pinnedSource ?? "UNBOUND"} · ${dataText ?? "data not selected"} · inputs none declared`;
  const headerSelected = snapshotLoading
    ? "selected · loading the session snapshot"
    : selection === null && market.state !== "NONE"
      ? `selected · ${market.text} · data only`
      : selectedWork(selection, snapshot?.context.manifest ?? null);
  // end S12-P7
  const selectedTask = snapshot?.selected.task_id ?? null;
  const controlAffordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", selectedTask) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;

  /* ---------------------------------------------------------------- left */
  const layers = (
    <>
      <LayerGroup name="Market">
        <div data-market-layer>
          {selection ? (
            <LayerRow name={`${selection.symbol ?? selection.datasetId}${selection.clock ? ` ${selection.clock}` : ""} candles`} meta="dataset · no bars read" />
          ) : market.state !== "NONE" ? (
            /* S12-P7 (DX-335): the same pinned-MARKET words as the header and the source bar. */
            <LayerRow none={market.state !== "RESOLVED"} name={market.text} meta={market.state === "RESOLVED" ? "market · no bars read on 01" : "market"} />
          ) : (
            <LayerRow none name="none" meta="dataset" />
          )}
        </div>
      </LayerGroup>
      <LayerGroup name="Study">
        <LayerRow none name="none" meta="source" />
      </LayerGroup>
      <LayerGroup name="Target preview">
        <LayerRow none name="none" meta="alpha" />
      </LayerGroup>
      <LayerGroup name="QuantBT">
        {pinnedRun !== null ? <LayerRow name={pinnedRun} meta="run · pinned" /> : <LayerRow none name="none" meta="run · NOT_APPLICABLE" />}
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow name={identityHead} meta={pinnedSource !== null ? "pinned" : "UNBOUND"} />
      </LayerGroup>
    </>
  );
  const tools = (
    <>
      <LayerGroup name="Library">
        <span className="mono an-note">no source · no helpers</span>
        <LayerRow none name="portal library" meta="NOT_AVAILABLE" />
      </LayerGroup>
      {/* S12-P4A (QF-SH-28): no drawing rail — no context/selection contract carries a sketch; a range selection is the chart brush on 02–06. */}
    </>
  );
  const inspector = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
        <span className="an-lbl">Bar inspector</span>
        <span className="an-chip grey">UNBOUND</span>
      </div>
      <Kv k="bar" v="UNBOUND" absent title="no bars read" width={60} />
      <Kv k="trace" v="no source" absent title="no source pinned" width={60} />
      <Kv k="execution" v="UNBOUND" absent title="UNBOUND · no run selected" width={60} />
    </>
  );

  /* ------------------------------------------------------------- centre */
  const clocks = catalogQuery.data?.datasets.find((dataset) => dataset.dataset_id === selection?.datasetId)?.timeframes ?? [];
  const toolbar = (
    <>
      {/* S12-P4A (QF-01-02): the toolbar's data label moves focus into the Choose data card (its first pick). */}
      <button
        type="button"
        className="an-btn quiet mono"
        style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 8px" }}
        title="Choose data · moves focus to the data card · a pick pins the dataset to the context"
        data-choose-data
        onClick={() => dataCardRef.current?.querySelector<HTMLElement>('input, button:not([disabled])')?.focus()}
      >
        {selection?.symbol ?? (selection ? selection.datasetId : "choose data")}
      </button>
      <span className="an-sep" />
      {clocks.length > 0 && selection ? (
        clocks.map((clock) => (
          <button
            key={clock}
            type="button"
            className="an-btn quiet mono"
            style={{ padding: "3px 6px" }}
            aria-pressed={selection.clock === clock}
            onClick={() => void select({ ...selection, clock })}
          >
            {clock}
          </button>
        ))
      ) : (
        <span className="mono an-note" style={{ padding: "0 6px" }}>
          pick a dataset first
        </span>
      )}
      <span className="an-sep" />
      {/* S11-A1 (sweep, F5-22 picker): one `Indicators, helpers and alphas` dialog for both buttons. */}
      <LibraryButton label="Indicators" pins={snapshot?.context.pinned_refs ?? []} sessionId={sessionId} />
      <LibraryButton label="Alphas" pins={snapshot?.context.pinned_refs ?? []} sessionId={sessionId} />
      {/* S12-P4A (QF-01-15): Focus (chart-only mode) is removed on 01 — 01 draws no chart; 02–06 keep their chart focus. */}
    </>
  );
  /* B5: the card stays — the pick is drawn inside it and its pickers stay usable. */
  const datasetBound = selection !== null;
  const contextAffordance = snapshot ? findAffordance(snapshot.available_actions, "context.update") : null;
  const runPinReason =
    sessionId === null || snapshot === null
      ? RUN_PIN_NO_SESSION
      : contextAffordance !== null && !contextAffordance.enabled
        ? reasonText(contextAffordance.reason_code)
        : null;
  // S12-A3I (QF-01-05): what this screen holds and the session does not pin; the brief card's Pin to session is the working draft's (hi-fi 01 `template`).
  const pinned = snapshot?.context.pinned_refs ?? [];
  const candidates = pinCandidates(snapshot, workspace.selectionRefs);
  const workingDraft = snapshot?.axes.draft?.draft_id ?? null;
  const draftCandidate = candidates.find((item) => item.ref.ref_kind === "DRAFT") ?? null;
  const pinControl = (candidate: PinCandidate) => (
    <ActionButton
      affordance={contextAffordance}
      label={PIN_TO_SESSION}
      reasonLabel={`${PIN_TO_SESSION} · ${candidate.ref.ref_kind.toLowerCase()}`}
      absentReason="context.update not offered in this session"
      does={pinCandidateDoes(candidate, pinned)}
      variant="quiet"
      pending={contextPending}
      onClick={() => void pinRef(candidate.ref)}
    />
  );
  const briefPin =
    sessionId === null ? null : draftCandidate ? (
      pinControl(draftCandidate)
    ) : workingDraft !== null && pinned.some((ref) => ref.ref_kind === "DRAFT" && ref.ref === workingDraft) ? (
      <ActionButton
        affordance={contextAffordance}
        label="Unpin"
        reasonLabel="Unpin draft"
        absentReason="context.update not offered in this session"
        does={`context.update · unpins DRAFT ${workingDraft} · chat continues · the next turn no longer reads it`}
        variant="quiet"
        pending={contextPending}
        onClick={() => void unpinRef({ ref_kind: "DRAFT", ref: workingDraft })}
      />
    ) : (
      <AbsentAction kind="SOURCE_INVALID" label={PIN_TO_SESSION} reason="no working draft yet · Use template or Start blank creates one" variant="quiet" does="context.update · pins the session's working draft" />
    );
  const centre = (
    <>
      {/* N2: the typed chart chip sits on its own strip under the toolbar, so the toolbar keeps Indicators · Alphas · Focus. */}
      {selection ? (
        <div className="an-chart-status mono" data-chart-status>
          <span className="an-chip grey" title="01 reads no bars · candles are read through market-context on 02 Write and 04 Verify" /* S11-A1 */>
            chart UNBOUND · no bars read
          </span>
        </div>
      ) : null}
      {workspace.pendingRunRef && sessionId === null ? (
        <div className="an-banner" role="status" data-discuss-run-pending>
          <span className="an-chip teal">discuss run</span>
          <span className="mono" style={{ fontSize: 10.5 }}>
            {workspace.pendingRunRef} · pinned to the session your first Send creates · the server checks access then
          </span>
          <button type="button" className="an-btn quiet" onClick={() => workspace.setPendingRunRef(null)}>
            Clear
          </button>
        </div>
      ) : null}
      {contextRefusal ? (
        <div className="an-reason mono" role="alert" data-context-refusal>
          {contextRefusal}
        </div>
      ) : null}
      <div className="an-data-card-wrap" ref={dataCardRef} aria-busy={contextPending || undefined}>
        <ChooseDataCard
          catalog={catalogQuery.data ?? null}
          state={catalogState}
          selection={selection}
          onSelect={(next) => void select(next)}
          onRetry={() => void catalogQuery.refetch()}
        />
        {/* With a session the run list waits for the snapshot, so it is read once, in the session's workspace. */}
        {sessionId === null || snapshot !== null ? (
          <ChooseRunCard
            workspaceId={snapshot?.workspace_id ?? null}
            pinnedRunId={pinnedRunOf(snapshot?.context.pinned_refs)}
            pinBlockedReason={runPinReason}
            pending={runPinPending}
            onPin={(runId) => void pinRun(runId)}
          />
        ) : null}
      </div>
      <div className="an-range" data-range-bar>
        {RANGES.map((range) => (
          <button
            key={range}
            type="button"
            className="an-btn quiet mono"
            style={{ padding: "1px 6px", fontSize: 10.5 }}
            disabled={!datasetBound}
            aria-pressed={selection?.range === range}
            aria-describedby={datasetBound ? undefined : rangeReasonId}
            title={datasetBound ? "pins this range to the context the next turn reads · no bars read" : RANGE_REASON}
            onClick={() => (selection ? void select({ ...selection, range: selection.range === range ? null : range }) : undefined)}
          >
            {range}
          </button>
        ))}
        {datasetBound ? null : (
          <span id={rangeReasonId} className="mono an-note" style={{ padding: "0 6px" }} title={RANGE_REASON /* S9-F12 (F6-22) */} data-reason>
            {RANGE_REASON}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <span className="mono an-note" style={{ padding: "0 6px" }} title="timezone fixed to UTC · research convention">
          UTC
        </span>
      </div>
    </>
  );

  // S11-A1 (sweep, spec 01 §8.4): the nine Actions rows; `Analyze this` opens 02 Write once data is picked, the others say their precondition.
  const startRow = (label: string, does: string, reason: string | null, onClick?: () => void, detail: string | null = null, kind: DisabledKind = "PRECONDITION") =>
    reason ? (
      <AbsentAction kind={kind} key={label} label={label} reason={reason} does={`${reason} · ${does}`} variant="quiet" detail={detail} />
    ) : (
      <button key={label} type="button" className="an-btn quiet" title={does} onClick={onClick}>
        {label}
      </button>
    );
  // S11-F2 (C-M2): each row reads the server's row for its action: none published → the fixed reason; disabled → the server's reason;
  // enabled → the 01 precondition (a context fact) or the row runs / opens the screen where it runs.
  const serverReason = (actionId: ActionId, fixed: string, precondition: string | null): string | null => {
    const row = snapshot ? findAffordance(snapshot.available_actions, actionId) : null;
    if (row === null) return fixed;
    if (!row.enabled) return reasonText(row.reason_code);
    return precondition;
  };
  /* S12-P29: the server's detail of a closed row, for its disclosure. */
  const serverDetail = (actionId: ActionId): string | null => {
    const row = snapshot ? findAffordance(snapshot.available_actions, actionId) : null;
    return row !== null && !row.enabled ? row.reason_detail ?? null : null;
  };
  const runPinned = pinnedRunOf(pins) !== null;
  const sourcePinned = pins.some((ref) => ref.ref_kind === "DRAFT" || ref.ref_kind === "ALPHA_VERSION");
  const noRegistered = reasonText("AI_NATIVE_REASON_NO_REGISTERED_VERSION");
  // S12-P4A: every row that opens another focus goes through navigation.resolve; a refusal is said above the composer.
  const openOn = (target: "ai_native_read" | "ai_native_next" | "ai_native_verify" | "ai_native_write" | "ai_native_refine") => () => {
    void go(target, sessionId).then((outcome) => {
      if (outcome.kind === "refused") setStartNote(`not opened · ${outcome.reason}`);
    });
  };
  const probeReason = probing ? "preparing the probe · one request per click" : serverReason("experiments.prepare", START_ACTION_REASONS.probe, registeredSource === null ? noRegistered : null);
  // S12-P4A: the row reads the server's `new_run` navigation row only (another target's row never gates it).
  const verifyReason = registeredSource === null ? noRegistered : navigationState(snapshot?.available_actions, "new_run").reason;
  const counterReason = counter.state.enabled ? null : counter.affordance === null ? START_ACTION_REASONS.counter : counter.state.reason;
  const startActions = (
    <>
      {/* S12-P4A (QF-01-11): routes to 02 Write on this session (claims come from an analysis card there); a disabled server row keeps its reason. */}
      {startRow("Test this claim", `${TEST_CLAIM_OPENS} · experiments.prepare`, sessionId === null ? TEST_CLAIM_NO_SESSION : serverReason("experiments.prepare", START_ACTION_REASONS.test, null), openOn("ai_native_write"), serverDetail("experiments.prepare"))}
      {/* S12-P4A (QF-01-09): with a session it opens the formula form here (no data needed); before one, picked data opens 02 Write for candles. */}
      {startRow(
        "Analyze this",
        sessionId !== null ? FORMULA_DOES : `opens 02 Write with this data · ${ACTION_TITLES.analyze}`,
        sessionId === null && selection === null ? START_ACTION_REASONS.analyze : null,
        () => (sessionId !== null ? setFormulaOpen(true) : void go("ai_native_write", null)),
      )}
      {startRow("Quick QuantBT probe", `${ACTION_TITLES.probe} · experiments.prepare${registeredSource ? ` · ${registeredSource.alpha_version_id}` : ""}`, probeReason, () => void quickProbe(), serverDetail("experiments.prepare"))}
      {startRow("Find counterexamples", `${counter.state.detail ? `${counter.state.detail} · ` : ""}${COUNTER_DOES}`, counterReason, () => void counter.run(), counter.state.detail)}
      {startRow("Compare with baseline", `${START_OPENS.compare} · experiments.prepare`, serverReason("experiments.prepare", START_ACTION_REASONS.compare, runPinned ? null : START_PRECONDITIONS.compare), openOn("ai_native_read"), serverDetail("experiments.prepare"))}
      {startRow("Keep this, try another direction", `${START_OPENS.keep} · drafts.create`, serverReason("drafts.create", START_ACTION_REASONS.keep, sourcePinned ? null : START_PRECONDITIONS.keep), openOn("ai_native_next"), serverDetail("drafts.create"))}
      {startRow("Run this batch", `${START_OPENS.batch} · experiments.dispatch_remaining`, serverReason("experiments.dispatch_remaining", START_ACTION_REASONS.batch, null), openOn("ai_native_verify"), serverDetail("experiments.dispatch_remaining"))}
      {startRow("Send to full verification", `${ACTION_TITLES.verify} · navigation.resolve · new_run`, verifyReason, () => void sendToVerification(), registeredSource === null ? null : navigationState(snapshot?.available_actions, "new_run").detail)}
      {startRow("Save lesson", `${START_OPENS.lesson} · observations.create`, serverReason("observations.create", START_ACTION_REASONS.lesson, runPinned ? null : START_PRECONDITIONS.lesson), openOn("ai_native_read"), serverDetail("observations.create"))}
    </>
  );
  /* A picked action closes the popover, so its answer is drawn above the composer (and announced). */
  const actionNotes =
    counter.note || startNote ? (
      <div className="an-composer-notes" data-action-notes>
        {counter.note ? (
          <span className="an-reason mono" role={counter.note.refused ? "alert" : "status"} data-counter-note>
            {counter.note.line}
          </span>
        ) : null}
        {startNote ? (
          <span className="an-reason mono" role="alert" data-start-note>
            {startNote}
          </span>
        ) : null}
      </div>
    ) : null;
  // end S11-F2
  // end S11-A1

  const dock = {
    source: (
      <>
      {/* S12-P4A (QF-01-14): the dock toolbar opens the focus where each control works (no draft lives on 01). */}
      <div className="an-dock-tools" role="group" aria-label="Dock tools" data-start-dock-tools style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        <PanelReturn label="Dock" />
        {/* S12-A3I (F63): each tool also reads the action its target performs. A4-B (QA-04): enabled exactly when that row is; else its reason. */}
        <OpenFocusButton label="Check" target="ai_native_refine" sessionRef={sessionId} does={START_DOCK_OPENS.check} requires="authoring.validate" />
        <OpenFocusButton label="Update chart" target="ai_native_write" sessionRef={sessionId} does={START_DOCK_OPENS.update} requires="preview.request" />
        <OpenFocusButton label="Review changes" target="ai_native_write" sessionRef={sessionId} does={START_DOCK_OPENS.review} requires="proposal.apply" />
        <OpenFocusButton label="Run with QuantBT" target="ai_native_verify" sessionRef={sessionId} does={START_DOCK_OPENS.run} requires="experiments.approve" />
      </div>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, width: 260 }}>
          <span className="an-lbl">Start a draft</span>
          {/* S12-P24 (QF-01-07): the click is the server-gated `drafts.create`; 02 opens on that draft. `Open existing alpha` is a picker here. */}
          {startEntry(START_TEMPLATE, START_DOES.template, TEMPLATE_ORIGIN, "accent")}
          {startEntry(BLANK_FILE, START_DOES.blank, BLANK_ORIGIN)}
          <button type="button" className="an-btn" title={COLD_TITLES.pick} aria-expanded={pickerOpen} onClick={() => setPickerOpen((open) => !open)}>
            {OPEN_EXISTING}
          </button>
          {startDraft.refusal ? (
            <span className="mono an-reason" role="alert" data-start-draft-refusal>
              {startDraft.refusal}
            </span>
          ) : null}
        </div>
        {pickerOpen ? <StartSourcePicker start={startDraft} /> : null}
        <div style={{ flex: 1, minWidth: 0 }}>
          <span className="an-lbl">Source</span>
          <div className="mono an-absent" style={{ fontSize: 10.5 }}>
            no source · nothing to show
          </div>
        </div>
      </div>
      </>
    ),
    inputs: <Kv k="parameter_space" v="no source · nothing declared" absent width={120} />,
    problems: <Kv k="draft validation" v="NOT_CHECKED · no workspace draft" absent width={120} />,
    plots: <Kv k="plots" v="none · nothing bound" absent width={120} />,
    console:
      projection.activity.length > 0 ? (
        <>
          {projection.activity.map((row) => (
            <div key={row.sequence} className="mono" style={{ fontSize: 10.5 }}>
              <span className="an-faint">{row.sequence}</span> · task · {row.label} · {row.detail}
            </div>
          ))}
        </>
      ) : (
        <span className="mono an-absent" style={{ fontSize: 10.5 }}>
          no task log yet
        </span>
      ),
  };

  /* -------------------------------------------------------- conversation */
  const failure = projection.lastFailure;
  const stopped = failure === null ? projection.lastCancelled : null;
  const entries = conversationEntries(projection);
  const nextLine = failure && !failure.payload.retryable /* S12-P24 (F49): this turn has no retry to name */
    ? "Next: pin an alpha to open its profile · or discuss generally"
    : failure || stopped
    ? "Next: retry the turn · pin an alpha to open its profile · or discuss generally"
    : selection
      ? "Next: ask about the data · Analyze this · start a draft → 02 Write"
      : "Next: ask · pick data to analyse candles · start a draft → 02 Write";
  const retryLocalReason = retryBlockedReason(conversation.retryTurnId, failure);

  const conversationPanel = (
    <>
      <EvidenceSourceNotice source={conversation.evidenceSource} />
      {workspace.conflict ? <ReloadNotice refusal={workspace.conflict} onReload={workspace.reloadAfterConflict} /> : null}
      {sessionId !== null && (conversation.transport === "reconnecting" || conversation.transport === "closed") ? (
        <div className="an-banner" role="status" data-reconnect>
          <span className="an-chip gold">{conversation.transport === "reconnecting" ? "reconnecting" : "stream closed"}</span>
          <span className="mono" style={{ fontSize: 10.5 }}>
            events after cursor {projection.lastSeq} · the stream replays them · no action is re-run · the snapshot is read again
          </span>
          <button type="button" className="an-btn accent" onClick={conversation.reconnect}>
            Reconnect
          </button>
        </div>
      ) : null}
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

      {snapshotLoading || historyLoading ? (
        /* S12-P7 (DX-335, walk-through #18): the history of an existing session is being read — loading, not an empty welcome. */
        <div className="an-msg" data-history-loading>
          <div className="who">
            <span className="an-chip grey">loading</span>
          </div>
          <div className="txt an-absent">reading the session history · nothing is shown as empty until it answers</div>
        </div>
      ) : (
        <div className="an-msg">
          <div className="who">
            <span className="agent">agent</span>
          </div>
          <div className="txt">
            Ask anything: no alpha, data or run is needed to start. Pick data only when you want candles analysed; start a draft when you want to write.
          </div>
          {/* S11-F1: the card reads the server's brief; after the first turn it stays while the brief is readable (Edit brief writes a revision on the session). */}
          {projection.turns.length === 0 || briefRead.brief !== null ? (
            <BriefCard
              dataLabel={dataLabel}
              sessionId={sessionId}
              read={briefRead}
              announce={setLiveText}
              Row={Kv}
              draftEntries={{ template: startEntry(USE_TEMPLATE, START_DOES.template, TEMPLATE_ORIGIN, "accent"), blank: startEntry(START_BLANK, START_DOES.blank, BLANK_ORIGIN, "quiet") }}
              pin={briefPin /* S12-A3I (QF-01-05) */}
            />
          ) : null}
        </div>
      )}

      {/* B1: user messages, agent segments, question cards and the recover card in sequence order. */}
      {entries.map((entry) => {
        if (entry.kind === "turn") {
          return <TurnMessage key={entry.turn.key} turn={entry.turn} runtimeLabel={projection.runtimeLabel} />;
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
        if (entry.kind === "interaction") {
          const interaction = entry.interaction;
          return (
            <div key={interaction.interaction_id} className="an-msg" data-entry="interaction">
              <div className="who">
                <span className="agent">agent</span>
                <span>{time(interaction.created_at_utc_ms)}</span>
              </div>
              <SessionInteractionCard interaction={interaction} /* S12-P4B (QF-SH-13): reply and cancel */ />
            </div>
          );
        }
        if (entry.recover === "FAILED" && failure && !providerOwnsFailure(snapshot?.axes.provider, failure.payload) /* S8-A-F1: the provider card draws it */) {
          return (
            <div key="recover" className="an-msg" data-recover="failed">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip red">{failureLabel(failure.payload.code)}</span>
              </div>
              <div className="txt">{failure.payload.message_safe}</div>
              <span className="mono an-note">
                what ran · your message was stored · what did not · the model turn
                {failure.payload.retry_after_seconds !== null ? ` · retry after ${failure.payload.retry_after_seconds} s` : ""}
              </span>
              {/* S9-F12 (F11-01): one Retry per failure; with the consent card drawn it owns the Retry and this card keeps the reason only. */}
              <RecoverRetry>
                <ActionButton
                  affordance={conversation.retryAffordance}
                  label="Retry turn"
                  reasonLabel="Retry turn"
                  absentReason={RETRY_ABSENT}
                  does="new attempt of the same turn · your message is not sent again · tool results already received are reused"
                  variant="accent"
                  pending={conversation.sending}
                  localReason={retryLocalReason}
                  onClick={() => void conversation.retryTurn()}
                />
              </RecoverRetry>
            </div>
          );
        }
        if (entry.recover === "STOPPED" && stopped) {
          /* DX-39: a stopped turn offers Retry too; the detail says who stopped it. */
          return (
            <div key="recover" className="an-msg" data-recover="stopped">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip">agent stopped</span>
              </div>
              <span className="mono an-note">what ran · your message was stored · what did not · the rest of the model turn · no QuantBT run was touched</span>
              <ActionButton
                affordance={conversation.retryAffordance}
                label="Retry turn"
                reasonLabel="Retry turn"
                absentReason={RETRY_ABSENT}
                does="new attempt of the same turn · your message is not sent again · tool results already received are reused"
                variant="accent"
                pending={conversation.sending}
                localReason={retryLocalReason}
                onClick={() => void conversation.retryTurn()}
              />
              <details className="an-reason-detail mono" data-reason-detail>
                <summary>details</summary>
                {stoppedByLine(stopped.requestedBy)}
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
      <SessionAnalyses actor={workspace.actor} workspaceKey={workspace.workspaceKey} sessionId={sessionId} revision={snapshot?.snapshot_revision ?? null} /* S12-P30A (walk-through #6) */ />
      <div className="an-line rule">changes · none · checkpoint · none</div>
      <div className="an-line">{nextLine}</div>
    </>
  );

  /* ------------------------------------------------------------ activity */
  /* DX-43: one compact row, one combined reason line, one details disclosure. */
  const stopState = actionState(
    controlAffordance,
    sessionId === null ? reasonText("AI_NATIVE_REASON_NO_SESSION") : reasonText("AI_NATIVE_REASON_NO_TASK"),
    null,
    { absentKind: "PRECONDITION" },
  );
  // S12-P4A (QF-SH-09): Branch opens 06 Next on this session through navigation.resolve; branches.create runs there (QF-06-20).
  const branchGate = navigationState(snapshot?.available_actions, "ai_native_next");
  const branchState = sessionId === null ? blocked(BRANCH_NO_SESSION, "PRECONDITION") : branchGate.enabled ? { enabled: true, reason: null, detail: null } : blocked(branchGate.reason ?? "not offered", reasonKindOf(branchGate.reasonCode));
  const controls: RowControl[] = [
    {
      name: "Stop agent",
      label: "Stop agent",
      state: stopState,
      variant: "quiet",
      actionId: "tasks.control",
      does: "tasks.control STOP · stops the model turn · never cancels a QuantBT run",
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
      onClick: () => void openBranch(),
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
      </div>
      {conversation.activityState.state !== "available" && conversation.activityState.state !== "empty" ? (
        <StateNotice title="Activity" state={conversation.activityState} />
      ) : null}
      {conversation.activityTruncated ? <span className="mono an-note">older activity not loaded · the stream continues from here</span> : null}
      {/* S10-A1 (F13-01, DX-296): the screen's one always-mounted region below says each new Activity row on every tab; the list itself is no region (was: PV12 r2 / S1). */}
      <div data-activity-list>
        {projection.activity.map((row) => (
          <div key={row.sequence} className="an-activity-row" data-activity-seq={row.sequence} /* S12-A3 W3E (F76): the real burst spec compares these rows with the server's Activity */>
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
        {projection.activity.length === 0 && !historyLoading /* S12-P7 (DX-335): loading is said by the Activity notice above, never as waiting */ ? (
          <div className="an-activity-row">
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="an-chip gold">waiting for input</span>
            </div>
            <span className="mono" style={{ fontSize: 10.5 }}>
              composer ready · {selection ? "data selected" : "nothing bound"}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );

  /* ------------------------------------------------------------- context */
  /* DX-46: the hi-fi's curated rows first; the manifest, axis chips and runtime behind `manifest`. */
  const onChips = CHIPS.filter((chip) => chip.on(dataLabel, snapshot?.context.pinned_refs ?? [])).map((chip) => chip.label);
  const curated = curatedContextRows({
    manifest: snapshot?.context.manifest ?? null,
    dataLabel,
    chips: onChips,
    runtimeLabel: projection.runtimeLabel,
    hasSession: snapshot !== null,
    provider: snapshot?.axes.provider /* S8-A1 */,
    // S11-F1: the brief row from the brief read (with a session) and the level row from the snapshot's effort level (context v1 on).
    ...(sessionId !== null ? { brief: briefContextRow({ sessionId, brief: briefRead.brief, refusal: briefRead.refusal }) } : {}),
    ...(snapshot?.axes.effort_level ? { level: levelContextRow(snapshot.axes.effort_level) } : {}),
  });
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      {curated.map((row) => (
        <Kv key={row.key} k={row.key} v={row.value} absent={row.absent} title={row.title} state={row.state} width={60} />
      ))}
      {/* S12-P4A (QF-01-05): every pinned ref of the session with its Unpin (context.update); the list redraws from the snapshot read only. */}
      {snapshot ? (
        <div data-pinned-refs>
          <span className="an-lbl">pinned</span>
          {snapshot.context.pinned_refs.length === 0 ? (
            <div className="mono an-absent">none · pick data or a run to pin one</div>
          ) : (
            snapshot.context.pinned_refs.map((ref) => (
              <div key={`${ref.ref_kind}:${ref.ref}`} className="an-kv" data-pinned-ref={`${ref.ref_kind}:${ref.ref}`}>
                <span className="k mono" style={{ width: 60 }}>
                  {ref.ref_kind.toLowerCase()}
                </span>
                <span className="v mono">{ref.ref}</span>
                <ActionButton
                  affordance={contextAffordance}
                  label="Unpin"
                  reasonLabel={`Unpin ${ref.ref_kind.toLowerCase()}`}
                  absentReason="context.update not offered in this session"
                  does={`context.update · unpins ${ref.ref_kind} ${ref.ref} · the next turn no longer reads it`}
                  variant="quiet"
                  pending={contextPending}
                  onClick={() => void unpinRef(ref)}
                />
              </div>
            ))
          )}
          {/* S12-A3I (QF-01-05): one Pin to session for every ref this screen holds and the session does not pin, whatever its kind. */}
          <span className="an-lbl">can pin</span>
          {candidates.length === 0 ? (
            <div className="mono an-absent" data-pin-candidates-empty>
              {PIN_CANDIDATES_EMPTY}
            </div>
          ) : (
            candidates.map((candidate) => (
              <div key={`${candidate.ref.ref_kind}:${candidate.ref.ref}`} className="an-kv" data-pin-candidate={`${candidate.ref.ref_kind}:${candidate.ref.ref}`}>
                <span className="k mono" style={{ width: 60 }}>
                  {candidate.ref.ref_kind.toLowerCase()}
                </span>
                <span className="v mono" title={candidate.from}>
                  {candidate.ref.ref}
                </span>
                {pinControl(candidate)}
              </div>
            ))
          )}
        </div>
      ) : null}
      <ProviderContext width={60} rows="none" /* S8-A1: the curated rows read the axis; this adds the Provider details and the switch */ />
      {snapshot && sessionId ? (
        <ModelUsage
          actor={workspace.actor}
          workspaceKey={workspace.workspaceKey}
          sessionId={sessionId}
          summary={snapshot.usage_summary}
          revision={snapshot.snapshot_revision}
        />
      ) : (
        <Kv k="model" v="UNKNOWN · no session yet" absent width={60} />
      )}
      {snapshot ? (
        <details className="an-manifest" data-manifest>
          <summary className="mono">manifest · context rev {snapshot.context.revision} · ten components</summary>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "6px 0" }}>
            {axes.map((chip) => (
              <span key={chip.axis} className={`an-chip ${chip.tone}`} title={chip.title} data-axis={chip.axis}>
                {chip.label} {chip.value}
              </span>
            ))}
          </div>
          {/* S9-F12 (F12-A1-6): the raw value of an axis this client does not know, here in the details only. */}
          {axes.some((chip) => chip.raw) ? (
            <div data-axis-raw>
              {axes.filter((chip) => chip.raw).map((chip) => (
                <Kv key={chip.axis} k={`${chip.label} raw`} v={chip.raw ?? ""} title="the server's value · not supported by this client" width={80} />
              ))}
            </div>
          ) : null}
          <Kv k="context rev" v={`${snapshot.context.revision}`} width={80} />
          <Kv k="mode" v={snapshot.context.mode} width={80} />
          {contextRows(snapshot.context.manifest).map((row) => (
            <Kv key={row.key} k={row.key} v={row.value} absent={row.absent} title={row.title} state={row.state} width={80} />
          ))}
          <Kv
            k="pinned"
            v={snapshot.context.pinned_refs.length > 0 ? snapshot.context.pinned_refs.map((ref) => `${ref.ref_kind} ${ref.ref}`).join(" · ") : "none"}
            absent={snapshot.context.pinned_refs.length === 0}
            width={80}
          />
          <Kv k="runtime" v={projection.runtimeLabel ?? "not reported"} absent={projection.runtimeLabel === null} width={80} />
        </details>
      ) : null}
    </div>
  );

  return (
    <AiNativeShell
      screenTitle="Start research"
      currentStep="01"
      activity={activity}
      selectedWork={headerSelected /* S12-P7 (DX-335) */}
      identityHead={identityHead}
      identityRest={identityRest}
      routeChip={
        <ResolveLink target="ai_native_capability" targetRef={null} className="an-chip grey" style={{ flex: "none" }} title="capability view: AI Native 00 Loop Map">
          {pinnedAlpha !== null ? "route · not read on 01" : "route · UNBOUND · no alpha pinned"}
        </ResolveLink>
      }
      layers={layers}
      tools={tools}
      inspector={inspector}
      toolbar={toolbar}
      centre={centre}
      dockStatus={startDockStatus(sessionId, snapshot?.axes.draft ?? null) /* S12-A3I (F63): never "nothing to check" beside an enabled Check */}
      dock={dock}
      conversation={conversationPanel}
      activityPanel={activityPanel}
      contextPanel={contextPanel}
      composer={
        <>
          {actionNotes /* S11-F2 */}
          {formulaOpen ? <FormulaAnalyzeForm sessionId={sessionId} draft={conversation.draft} onClose={() => setFormulaOpen(false)} announce={setLiveText} /> : null}
          <Composer controlAffordance={controlAffordance} actions={startActions} /* S11-A1 */ />
        </>
      }
      footerLeft={
        snapshot
          ? `snapshot ${snapshot.snapshot_revision} · cursor ${snapshot.event_cursor} · as_of ${iso(snapshot.observed_at_utc_ms)}`
          : sessionId
            ? `session ${sessionId} · snapshot not read yet`
            : "no session yet · nothing is created until you send"
      }
      footerRight={`runtime · ${projection.runtimeLabel ?? "not reported"}`}
      announce={setLiveText} /* S10-A1 (F13-01): the provider receipts share this screen's one region */
      overlay={
        <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region data-activity-live>
          {liveText}
        </div>
      }
    />
  );
}

// S10-A1 (F13-01, DX-296)
/**
 * The words the 01 live region says for the Activity rows that arrived after
 * the history read: the newest row's label and detail, once per sequence.
 * Rows read with the history are never announced.
 */
export function useActivityAnnouncement(
  rows: readonly { sequence: number; label: string; detail: string }[],
  sessionId: string | null,
  activityState: string,
  announce: (line: string) => void,
): void {
  /* Per session: the history read must have started (loading) and ended before a row counts as new; no session has no history. */
  const scope = useRef<{ sessionId: string | null; sawRead: boolean; baseline: number | null }>({ sessionId, sawRead: sessionId === null, baseline: sessionId === null ? 0 : null });
  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  useEffect(() => {
    const current = scope.current;
    if (current.sessionId !== sessionId) {
      scope.current = { sessionId, sawRead: sessionId === null, baseline: sessionId === null ? 0 : null };
    }
    const at = scope.current;
    if (activityState === "loading") {
      at.sawRead = true;
      return;
    }
    if (!at.sawRead) return;
    if (at.baseline === null) {
      at.baseline = last?.sequence ?? 0;
      return;
    }
    if (last === null || last.sequence <= at.baseline) return;
    at.baseline = last.sequence;
    announce(`${last.label} · ${last.detail}`);
  }, [activityState, announce, last, sessionId]);
}
// end S10-A1

/* ---------------------------------------------------------------- parts */

const TURN_CHIP: Partial<Record<ConversationTurn["status"], { label: string; tone: string }>> = {
  SENDING: { label: "sending", tone: "grey" },
  PENDING: { label: "accepted", tone: "" },
  STREAMING: { label: "answering", tone: "teal" },
  FAILED: { label: "not produced", tone: "red" },
  CANCELLED: { label: "stopped", tone: "" },
};

/**
 * S12-A3I (A3 §13.2): what the person can do about a refused call, by its code. Generic on purpose: a record the reader cannot
 * read is never said to exist, belong to someone, or sit elsewhere.
 */
export const CALL_REMEDY: Readonly<Record<string, string>> = {
  TOOL_REF_NOT_PINNED: "pin what the question names in Context (Choose run, the Library, a data pick), then ask again",
  AI_NATIVE_NOT_READABLE: "nothing readable for you here under that id · pin one you can open, or open it from its own screen",
  TOOL_NOT_IN_TASK_KIND: "this tool runs in another kind of task · a review is submitted from Request review on 05, a source change from 02's authoring request",
  TOOL_NOT_IN_TASK_SUBSET: "this tool runs in another kind of task · a review is submitted from Request review on 05, a source change from 02's authoring request",
  BUILD_MODE_REQUIRED: "switch the session to Build, then ask again",
};

/** S12-A3I: `reviews.submit · DENIED TOOL_NOT_IN_TASK_KIND · not done · <server words> · next · <remedy> · the reply's words do not change this`. */
export function refusedCallLine(call: RefusedCall): string {
  const remedy = call.failureCode ? CALL_REMEDY[call.failureCode] ?? null : null;
  return `${call.name} · ${call.outcome}${call.failureCode ? ` ${call.failureCode}` : ""} · not done${call.summary ? ` · ${call.summary}` : ""}${remedy ? ` · next · ${remedy}` : ""} · the reply's words do not change this`;
}

/** S12-P30A (walk-through #20). */
export const SCRIPTED_REPLY = "scripted reply · test adapter · no AI model wrote this";

export function TurnMessage({ turn, runtimeLabel }: { turn: ConversationTurn; runtimeLabel: string | null }) {
  const chip = TURN_CHIP[turn.status];
  const user = turn.role === "USER";
  return (
    // S12-P11 w5 (QE-T047, walk-through #21): each message is its own named item, so the history is not one text node to assistive tech.
    <div
      className={`an-msg ${turn.continuation ? "an-cont" : ""}`.trim()}
      role="article"
      aria-label={`${user ? "you" : turn.continuation ? "agent · continued" : "agent"}${turn.atUtcMs !== null ? ` · ${time(turn.atUtcMs)}` : ""}`}
      data-turn={turn.key}
      data-role={turn.role}
    >
      {turn.continuation ? <div className="an-cont-rule" role="separator" aria-label="continued after your answer" /> : null}
      <div className="who">
        <span className={user ? undefined : "agent"}>{user ? "you" : turn.continuation ? "agent · continued" : "agent"}</span>
        {turn.atUtcMs !== null ? <span>{time(turn.atUtcMs)}</span> : null}
        {!user && runtimeLabel && !turn.continuation ? <span className="an-chip" title={runtimeWords(runtimeLabel)}>{runtimeLabel}</span> : null}
        {!user && turn.attemptIndex > 1 && !turn.continuation ? (
          <span className="an-chip mono" title="a new attempt of the same turn · earlier tool results reused">
            attempt {turn.attemptIndex}
          </span>
        ) : null}
        {chip && (!user || turn.status === "SENDING") ? <span className={`an-chip ${chip.tone}`.trim()}>{chip.label}</span> : null}
      </div>
      {turn.text !== null && turn.text.length > 0 ? (
        <div className="txt">{turn.text}</div>
      ) : (
        <div className="txt an-absent">
          {user ? "message not in the loaded history" : turn.status === "STREAMING" ? "no text yet" : "no text produced"}
        </div>
      )}
      {!user
        ? (turn.refusedCalls ?? []).map((call) => (
            /* S12-A3I (owner's demo): the server's outcome of a call, beside the model's words about it; a refused call is never a result. */
            <div key={call.key} className="mono an-reason" role="note" data-refused-call={call.name}>
              {refusedCallLine(call)}
            </div>
          ))
        : null}
      {!user && runtimeLabel === "TEST_ADAPTER" && !turn.continuation ? (
        /* S12-P30A (walk-through #20): the chip names the runtime; this line says what that means for the reply. */
        <span className="mono an-note" data-scripted-note>
          {SCRIPTED_REPLY}
        </span>
      ) : null}
    </div>
  );
}

/** One composer context chip (`@run`, `@window`…): teal when it resolves, grey when not applicable. */
export interface ComposerChip {
  label: string;
  title: (data: string | null, pins: readonly ContextRef[]) => string;
  on: (data: string | null, pins: readonly ContextRef[]) => boolean;
  /** S10-A1 (F5-23): false → the chip is drawn disabled, its title is the reason; absent → always pressable (the S1 chips). */
  offered?: (data: string | null) => boolean;
  /**
   * S12-A3I (QF-SH-16): the refs the chip names when it resolves (`selection` = this view's data pick). A message that mentions it
   * pins those the session does not hold before it is sent; absent or empty = the chip stays a word.
   */
  resolve?: (data: string | null, pins: readonly ContextRef[], selection: readonly ContextRef[]) => readonly ContextRef[];
}

/** S12-P19 (DX-388): what `@source` names: the pinned alpha, else the pinned draft. */
const chipSource = (pins: readonly ContextRef[]): string | null => pinnedAlphaOf(pins) ?? pins.find((pin) => pin.ref_kind === "DRAFT")?.ref ?? null;
/** S12-A3I (QF-SH-16): the pinned ref a chip names on 01 (already pinned: Send writes nothing for it). */
const pinOf = (pins: readonly ContextRef[], ref: string | null): ContextRef[] => (ref === null ? [] : pins.filter((pin) => pin.ref === ref).slice(0, 1));
const DATA_KINDS: readonly ContextRef["ref_kind"][] = ["DATASET", "SYMBOL", "CLOCK", "RANGE"];

const CHIPS: ComposerChip[] = [
  { label: "@chart", title: (data) => (data ? `@chart → ${data} · adds the word · the data pick travels as its pin` : "@chart · UNBOUND · no data picked · optional, chat works without it"), on: (data) => data !== null,
    resolve: (data, _pins, selection) => (data === null ? [] : selection.filter((ref) => DATA_KINDS.includes(ref.ref_kind))) },
  { label: "@source", title: (_data, pins) => { const source = chipSource(pins); return source ? `@source → ${source} · adds the word · the pin is what the server reads` : "@source · UNBOUND · no source pinned"; }, on: (_data, pins) => chipSource(pins) !== null,
    resolve: (_data, pins) => pinOf(pins, chipSource(pins)) },
  { label: "@indicator", title: () => "@indicator · UNBOUND · no indicator selected", on: () => false },
  { label: "@selected-range", title: () => "@selected-range · UNBOUND · no chart selection", on: () => false },
  { label: "@run", title: (_data, pins) => { const run = pinnedRunOf(pins); return run ? `@run → ${run} · adds the word · the pin is what the server reads` : "@run · UNBOUND · no run selected"; }, on: (_data, pins) => pinnedRunOf(pins) !== null,
    resolve: (_data, pins) => pinOf(pins, pinnedRunOf(pins)) },
  { label: "@window", title: () => "@window · UNBOUND · no evaluation window selected", on: () => false },
];

/**
 * The composer (DX-45): one row `+` · Ask/Build · note · (Back to layout) ·
 * Stop · Send, a reason line under it naming every disabled control (two
 * lines at most, never squeezed, N1), and the server's details below that —
 * reasons never wrap the row.
 */
export function Composer({
  controlAffordance,
  chips = CHIPS,
  placeholder = "Ask a question: no alpha, data or run needed…",
  actions,
}: {
  controlAffordance: ReturnType<typeof findAffordance>;
  /** The context chips this screen offers (01's six when omitted). */
  chips?: readonly ComposerChip[];
  placeholder?: string;
  /** The Actions popover (05): when given, `+` opens it; 01 keeps `+` disabled with its reason. */
  actions?: ReactNode;
}) {
  const workspace = useWorkspace();
  const conversation = useConversation();
  const closeExpand = useExpandClose();
  const [actionsOpen, setActionsOpen] = useState(false);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const dataLabel = selectionLabel(workspace.selection);
  const sendAffordance = workspace.snapshot ? findAffordance(workspace.snapshot.available_actions, "conversation.send") : null;

  /* Before a session there is no affordance yet: the first Send creates the session. */
  const sendState =
    workspace.sessionId === null
      ? { enabled: conversation.sendBlockedReason === null, reason: conversation.sendBlockedReason, detail: null }
      : actionState(sendAffordance, "the session snapshot has not offered Send yet");

  // S12-P4A (QF-SH-17): the session's own pins may ride on the next message as attachments (refs only; the server checks ACL, trust, cutoff and size).
  const composerPins = workspace.snapshot?.context.pinned_refs ?? [];
  /* S12-A3I (QF-SH-16): a mentioned chip that resolves to a ref the session does not pin is pinned (context.update) before the
     message goes; the send then starts from the revision that write answered (DX-411). A refused pin sends nothing; the text stays. */
  const resolvedChips = chips.map((chip) => ({ label: chip.label, refs: chip.resolve?.(dataLabel, composerPins, workspace.selectionRefs) ?? [] }));
  const [chipPending, setChipPending] = useState(false);
  const [chipRefusal, setChipRefusal] = useState<string | null>(null);
  const sendWithChips = async () => {
    if (chipPending) return;
    setChipRefusal(null);
    const snapshot = workspace.snapshot;
    const plan = workspace.sessionId !== null && snapshot !== null ? chipPinPlan(conversation.draft, resolvedChips, composerPins) : null;
    if (plan !== null && snapshot !== null && workspace.sessionId !== null) {
      setChipPending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId: workspace.sessionId,
          pin: plan.pin,
          ...(plan.unpin.length > 0 ? { unpin: plan.unpin } : {}),
        });
        if (outcome.kind !== "ok") {
          if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
          setChipRefusal(`not sent · ${plan.chips.join(" ")} not pinned · ${contextRefusalLine(outcome).replace(/^context not changed · /, "")} · your text is kept`);
          return;
        }
        void workspace.refetchSnapshot();
      } finally {
        setChipPending(false);
      }
    }
    await conversation.send();
  };
  /* S12-P4A (QF-SH-03): Cmd/Ctrl+Enter is the Send button's own action — it does nothing while Send is disabled or a send is in flight. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!sendState.enabled || conversation.sending || chipPending) return;
      void sendWithChips();
    }
  };
  const attachable = workspace.sessionId !== null ? composerPins.filter((ref) => ATTACHABLE_KINDS.includes(ref.ref_kind)) : [];
  const attached = (ref: ContextRef) => conversation.attachments.some((item) => item.ref_kind === ref.ref_kind && item.ref === ref.ref);
  /* S12-P4A: `+` exists only where the screen passes an Actions list (all of 01–06 do); never an always-disabled `+`. */
  const lead: RowControl[] = actions
    ? [
        {
          name: "Actions",
          label: "+",
          ariaLabel: "Actions",
          state: { enabled: true, reason: null, detail: null },
          variant: "quiet",
          does: "Actions · shortcuts for the conversation",
          onClick: () => setActionsOpen((open) => !open),
        },
      ]
    : [];
  const trail: RowControl[] = [
    ...(closeExpand
      ? [
          {
            name: "Back to layout",
            label: "Back to layout",
            state: { enabled: true, reason: null, detail: null },
            variant: "quiet" as const,
            does: "closes the expanded view · the draft text stays",
            onClick: closeExpand,
          },
        ]
      : []),
    {
      name: "Stop",
      label: "Stop",
      state: actionState(controlAffordance, "agent idle"),
      variant: "quiet",
      actionId: "tasks.control",
      does: "Stops the agent task. Stopping the agent does not cancel a QuantBT run.",
      onClick: () => void conversation.control("STOP"),
    },
    {
      name: "Send",
      label: "Send",
      state: sendState,
      variant: "primary",
      pending: conversation.sending || chipPending,
      actionId: "conversation.send",
      does: workspace.sessionId === null ? "conversation.send · the session is created at the first send" : "conversation.send · one turn per click · a mentioned chip's ref is pinned first",
      onClick: () => void sendWithChips(),
    },
  ];

  return (
    <div className="an-composer" data-composer ref={composerRef}>
      {actions && actionsOpen ? (
        <div
          className="an-actions-pop"
          role="group"
          aria-label="Actions list"
          data-actions-popover
          onClick={(event) => {
            /*
             * PV7 F-04: picking an enabled action closes the popover (it never
             * covers the form or card it opens) and focus goes back to `+`
             * Actions; a pick that opens a form moves focus into it after.
             */
            const picked = (event.target as HTMLElement).closest("button");
            if (!picked || picked.disabled) return;
            setActionsOpen(false);
            composerRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Actions"]')?.focus();
          }}
        >
          {actions}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {/* Composer chips are buttons (spec 05 §8.5, VD-V43-X-5): a click adds the mention to the draft; S12-A3I (QF-SH-16): Send pins its ref first. */}
        {chips.map((chip, index) => (
          <button
            key={chip.label}
            type="button"
            className={`an-chip an-chip-btn ${chip.on(dataLabel, composerPins) ? "teal" : "grey"}`}
            title={[chip.title(dataLabel, composerPins), chipRefWords(resolvedChips[index]!.refs, composerPins)].filter(Boolean).join(" · ")}
            data-chip-refs={resolvedChips[index]!.refs.map((ref) => `${ref.ref_kind}:${ref.ref}`).join(" ") || undefined}
            disabled={chip.offered ? !chip.offered(dataLabel) : undefined /* S10-A1 (F5-23) */}
            onClick={() => conversation.setDraft(conversation.draft.length > 0 ? `${conversation.draft.replace(/\s+$/, "")} ${chip.label} ` : `${chip.label} `)}
          >
            {chip.label}
          </button>
        ))}
      </div>
      {attachable.length > 0 ? (
        <div className="an-attach" role="group" aria-label="Attach to the next message" data-attachments>
          <span className="mono an-note">attach</span>
          {attachable.map((ref) => (
            <button
              key={`${ref.ref_kind}:${ref.ref}`}
              type="button"
              className={`an-chip an-chip-btn ${attached(ref) ? "teal" : "grey"}`}
              aria-pressed={attached(ref)}
              disabled={!attached(ref) && conversation.attachments.length >= ATTACHMENT_LIMIT}
              title={`${ref.ref_kind} ${ref.ref} · rides on the next message as a ref · the server checks access, trust, cutoff and size`}
              data-attach-ref={`${ref.ref_kind}:${ref.ref}`}
              onClick={() => conversation.toggleAttachment(ref)}
            >
              {ref.ref_kind.toLowerCase()} {ref.ref}
            </button>
          ))}
          <span className="mono an-note" data-attach-count>
            {conversation.attachments.length}/{ATTACHMENT_LIMIT} refs · {ATTACH_FILES_NOT_ENABLED}
          </span>
        </div>
      ) : null}
      {chipRefusal ? (
        <div className="an-reason mono" role="alert" data-chip-refusal>
          {chipRefusal}
        </div>
      ) : null}
      {conversation.sendRefusal ? (
        <div className="an-reason mono" role="alert" data-send-refusal>
          not sent · {conversation.sendRefusal.message} · your text is kept
        </div>
      ) : null}
      {conversation.modeRefusal ? (
        <div className="an-reason mono" role="alert" data-mode-refusal>
          mode not saved · {conversation.modeRefusal.message}
        </div>
      ) : null}
      <textarea
        rows={closeExpand ? 3 : 2}
        aria-label="Message"
        placeholder={placeholder}
        value={conversation.draft}
        onChange={(event) => conversation.setDraft(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <ActionRow
        className="an-composer-row"
        lead={lead}
        trail={trail}
        reasonClassName="an-composer-reason"
        extra={
          <>
            <span className="an-seg" role="group" aria-label="Mode">
              {/* S12-P4A (QF-SH-04): pressed = the server's mode; a switch in flight is busy until the snapshot read answers. */}
              <button type="button" className="an-btn quiet" aria-pressed={conversation.mode === "ASK"} aria-busy={conversation.modePending === "ASK" || undefined} onClick={() => conversation.setMode("ASK")}>
                Ask
              </button>
              <button type="button" className="an-btn quiet" aria-pressed={conversation.mode === "BUILD"} aria-busy={conversation.modePending === "BUILD" || undefined} onClick={() => conversation.setMode("BUILD")}>
                Build
              </button>
            </span>
            <span className="mono an-composer-note" title={conversation.unsaved ? "Build does not run QuantBT by itself · Unsaved · kept in this tab only" : "Build does not run QuantBT by itself"}>
              Build does not run QuantBT by itself
              {conversation.unsaved ? <span data-unsaved> · Unsaved · kept in this tab only</span> : null}
            </span>
          </>
        }
      />
    </div>
  );
}

/** A chart-toolbar control with no affordance in ANX-01 (DX-48): its reason is read out, not only hovered. */
export function ToolbarAbsent({ label, reason, kind, actionId }: { label: string; reason: string; /** S12-P4A (A2 §2.1) */ kind: DisabledKind; /** S12-P30A: the action the control runs when enabled. */ actionId?: string }) {
  const reasonId = useId();
  const words = reasonWords(reason, kind);
  return (
    <>
      <button type="button" className="an-btn quiet" disabled aria-describedby={reasonId} title={words} data-action-id={actionId}>
        {label}
      </button>
      <span id={reasonId} className="an-sr" data-reason-kind={kind}>
        {label} · {words}
      </span>
    </>
  );
}

/**
 * The Context `model` row (F2-08): the snapshot's usage line, opening a
 * Details-style list of the usage read (`aiNativeUsageGetV1`) per task and
 * attempt — counters as reported with their availability, never a 0 for a
 * missing one. The read happens only while the disclosure is open.
 */
export function ModelUsage({
  actor,
  workspaceKey,
  sessionId,
  summary,
  revision,
}: {
  actor: string;
  workspaceKey: string;
  sessionId: string;
  summary: UsageSummaryLine;
  revision: number;
}) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const key = aiNativeKeys.usage(actor, workspaceKey, sessionId);
  const usageQuery = useQuery({
    queryKey: key,
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Revalidated<UsageSummary>> => {
      const held = client.getQueryData<Revalidated<UsageSummary>>(key);
      const answer = await aiNativeApi.usage(sessionId, { etag: held?.etag ?? null, signal });
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await aiNativeApi.usage(sessionId, { signal });
      if (again === NOT_MODIFIED) throw new Error("The usage read answered 304 with no copy held.");
      return again;
    },
  });
  const { refetch } = usageQuery;
  /* A new snapshot revision may carry new receipts: read again while open. */
  useEffect(() => {
    if (open) void refetch();
  }, [open, revision, refetch]);
  const line = usageLine(summary);
  const body = usageQuery.data?.body ?? null;
  return (
    <details className="an-usage" data-usage onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="an-kv">
        <span className="k" style={{ width: 60 }}>
          model
        </span>
        <span className={`v ${line.absent ? "absent" : ""}`.trim()} title="usage as the provider reported it · example values are never shown">
          {line.value}
        </span>
      </summary>
      <div className="an-usage-body">
        {usageQuery.error ? (
          <StateNotice title="Usage" state={aiNativeRefusalState(toAiNativeRefusal(usageQuery.error))} />
        ) : body === null ? (
          <span className="mono an-note">reading usage…</span>
        ) : body.tasks.length === 0 ? (
          <span className="mono an-note">no attempt yet · nothing reported</span>
        ) : (
          body.tasks.map((task) => (
            <div key={task.task_id} className="an-usage-task">
              <div className="mono an-usage-line" title={`task ${task.task_id}`}>
                task {task.task_id} · {countersLine(task.counters, task.availability)}
              </div>
              {task.attempts.map((attempt, index) => (
                <div key={attempt.attempt_id} className="mono an-usage-line an-usage-attempt" title={`attempt ${attempt.attempt_id} · turn ${attempt.turn_id}`}>
                  attempt {index + 1} · receipts {attempt.receipts} · {attempt.final ? "final" : "not final"} · {countersLine(attempt.counters, attempt.availability)}
                </div>
              ))}
            </div>
          ))
        )}
        {body ? <span className="mono an-note">session · {countersLine(body.counters, body.availability)}</span> : null}
      </div>
    </details>
  );
}

export function LayerGroup({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <div className="an-lbl" style={{ marginBottom: 2 }}>
        {name}
      </div>
      {children}
    </div>
  );
}

export function LayerRow({ name, meta, none = false }: { name: string; meta: string; none?: boolean }) {
  return (
    <div className={`an-layer-row ${none ? "none" : ""}`.trim()} title={`${name} · ${meta}`}>
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
      <span className="meta">{meta}</span>
    </div>
  );
}

export function Kv({
  k,
  v,
  absent = false,
  title,
  width,
  state,
}: {
  k: string;
  v: string;
  absent?: boolean;
  title?: string;
  width?: number;
  /** A context component state: STALE and DENIED are drawn with their own tone (F2-07). */
  state?: string;
}) {
  return (
    <div className="an-kv">
      <span className="k" style={width ? { width } : undefined}>
        {k}
      </span>
      <span className={`v ${absent ? "absent" : ""}`.trim()} title={title || undefined} data-state={state === "STALE" || state === "DENIED" ? state : undefined}>
        {v}
      </span>
    </div>
  );
}
