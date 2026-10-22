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
 * What this screen never does: compute or show a metric the session does not
 * carry, read "the latest run", combine two lanes, accept a decision, rerun
 * anything, or build a route from a string it was sent.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { iso } from "../../../research/utcMinute";
import { findAffordance } from "../api/actionDispatcher";
import { aiNativeApi, newClientKey, NOT_MODIFIED, type Revalidated } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { EvidenceHub } from "../../../research/evidenceClient";
import type { AiNativeAlphaProfile, AiNativeExposure, AiNativeExposurePage, ContextRef, ReadLane } from "../api/types";
import type { ActivityRow } from "../state/axes";
import { AI_NATIVE_CAPABILITY, readResultsPath } from "../routes";
import { AiNativeShell } from "../shell/AiNativeShell";
import { AbsentAction, ActionButton, ActionRow, actionState, type RowControl } from "../shell/ActionButton";
import { Drawer, DrawerSection } from "../shell/Drawer";
import { NeutralUnavailable, ReloadNotice, StateNotice } from "../shell/StateNotice";
import { failureLabel, headerActivity, reasonText, usageLine } from "../state/axes";
import { useConversation } from "../state/ConversationStore";
import { conversationEntries, type ConversationProjection, type ReceiptEntry } from "../state/conversation";
import {
  buildLesson,
  c06Text,
  currentLaneRead,
  dockStatusText,
  evidenceView,
  exposureSummary,
  hubLaneRead,
  LANE_WORD,
  LANES,
  lanePatch,
  LESSON_NO_ALPHA,
  LESSON_NO_RECEIPT,
  mergeReadiness,
  pinnedAlphaOf,
  presentCells,
  pinnedLane,
  readinessText,
  receiptLane,
  receiptsOf,
  resultRows,
  type EvidenceView,
  type ResultRow,
} from "../state/readResults";
import { useRunEvidence, type ReadSlot } from "../state/useRunEvidence";
import type { WalkForwardWindow } from "../../../research/retainedLane";
import { useSessionList, useWorkspace } from "../state/WorkspaceStore";
import { ChooseRunCard, pinnedRunOf, RUN_PIN_NO_SESSION, runPinPatch } from "./ChooseRunCard";
import { EvidenceCard, EvidenceSourceNotice, evidenceSourceLabel, timestampText } from "./EvidenceCard";
import { ProfileRecords } from "./ProfileRecords";
import { ReceiptCard } from "./ReceiptCard";
import { Composer, Kv, LayerGroup, LayerRow, ModelUsage, ToolbarAbsent, TurnMessage, type ComposerChip } from "./StartResearch";

/* ---------------------------------------------------------- spec 05 §8.4 */

export const CTA_LABEL = "Open in Evidence Hub";
export const EVIDENCE_PENDING_REASON = "evidence pending · lane not published";
export const NO_RUN_REASON = "UNBOUND · no run selected";
export const COMPARE_REASON = "one run bound · Compare needs two";
export const SAVE_LESSON_TITLE = "records the observation with its evidence ref · no judgement · POST /observations";
export const NEXT_LINE = "Next: open evidence → 06 Next";
export const CANCEL_RUN_NOTE = "cancel run · NOT_AVAILABLE · Run Progress only";
/** DX-86: `Retry review` (`reviews.request`) and `experiments.prepare` are not in wave 2. */
export const NOT_IN_WAVE = "NOT_AVAILABLE_IN_WAVE";
export const RETRY_REVIEW_REASON = `${NOT_IN_WAVE} · retry review arrives with reviews.request · nothing rerun`;
export const PREPARE_REASON = `${NOT_IN_WAVE} · runs go through 04 Verify`;
export const VERIFY_PENDING_REASON = "evidence pending · the run has not published results";
const NO_EXPERIMENT = "no experiment on this branch yet";

/** Dock toolbar on sealed evidence: none of these act on this screen (spec 05 §5). */
const DOCK_TOOLS: readonly { label: string; reason: string }[] = [
  { label: "Check", reason: "sealed evidence · nothing to check" },
  { label: "Update chart", reason: "sealed evidence · chart changes start in 06 Next" },
  { label: "Review changes", reason: "sealed evidence is read-only · no pending change" },
  { label: "Run with QuantBT", reason: "runs go through 04 Verify" },
];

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
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const { projection } = conversation;
  const client = useQueryClient();
  const [lanePending, setLanePending] = useState(false);
  const [runPinPending, setRunPinPending] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [lessonOpen, setLessonOpen] = useState(false);
  const [lessonNote, setLessonNote] = useState<string | null>(null);
  const [navRefusal, setNavRefusal] = useState<string | null>(null);
  /* BUG-2: the lane live region speaks only after the reader switched a lane and the server answered. */
  const [laneSwitched, setLaneSwitched] = useState(false);
  const laneReasonId = useId();
  const sessions = useSessionListItems(actor, sessionId === null);

  const pins = snapshot?.context.pinned_refs ?? [];
  const runId = pinnedRunOf(pins);
  const alphaId = pinnedAlphaOf(pins);
  const lane = pinnedLane(pins);
  /* F-01: the cells' authority is the reader's own Research read of the pinned run (spec 05 §6). */
  const reads = useRunEvidence({ actor, workspaceKey, workspaceId: snapshot?.workspace_id ?? null, runId, lane });
  const hubRead = hubLaneRead(reads.hub, runId);
  const currentRead = currentLaneRead(reads.currentSource, runId);
  const laneRead = lane === "HISTORICAL" ? hubRead : currentRead;
  const historical = mergeReadiness(evidenceView(projection, runId, "HISTORICAL"), hubRead);
  const currentSource = mergeReadiness(evidenceView(projection, runId, "CURRENT_SOURCE"), currentRead);
  const view = lane === "HISTORICAL" ? historical : currentSource;
  const runStatus = reads.hub.state === "ready" ? reads.hub.value.lifecycle?.durable_status ?? null : null;
  const windowFacts = windowText(reads.window, runId);
  const conflict = view.readiness === "UNAVAILABLE_IN_LANE";
  const providerFailed = snapshot?.pending_attention.some((item) => item.kind === "PROVIDER_FAILED") ?? false;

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

  /* --------------------------------------------------------------- actions */
  const navigationAffordance = snapshot ? findAffordance(snapshot.available_actions, "navigation.resolve") : null;
  const navigateTo = useCallback(
    async (targetKey: string, ref: string | null) => {
      setNavRefusal(null);
      const outcome = await workspace.dispatcher.dispatch(navigationAffordance, { action_id: "navigation.resolve", targetKey, ref });
      if (outcome.kind === "rejected") setNavRefusal(outcome.reasonCode ? reasonText(outcome.reasonCode) : "this target is not offered here");
    },
    [navigationAffordance, workspace.dispatcher],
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
      const patch = lanePatch(snapshot.context.pinned_refs, next);
      if (patch === null) return;
      setLanePending(true);
      try {
        const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
          action_id: "context.update",
          sessionId,
          ...(patch.pin.length > 0 ? { pin: patch.pin } : {}),
          ...(patch.unpin.length > 0 ? { unpin: patch.unpin } : {}),
        });
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "ok") {
          setLaneSwitched(true);
          void workspace.refetchSnapshot();
        }
      } finally {
        setLanePending(false);
      }
    },
    [sessionId, snapshot, workspace],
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

  if (workspace.snapshotRefusal?.notFound || workspace.snapshotRefusal?.notEnabled) {
    return <NeutralUnavailable refusal={workspace.snapshotRefusal} title="AI Native session" />;
  }

  /* The receipts of the selected run and lane: the ones a lesson cites (DX-83). */
  const laneReceipts = receiptsOf(projection.receipts, runId, lane);
  const ctaReason = runId === null ? NO_RUN_REASON : view.readiness === "PENDING" || view.readiness === "NOT_READ" ? EVIDENCE_PENDING_REASON : null;
  const ctaTitle = conflict
    ? "Evidence Hub reads the historical lane · current-source is 409"
    : runId
      ? `open the evidence of ${runId} · navigation.resolve`
      : "no run selected";
  const openHub = () => void navigateTo("evidence_hub", runId);
  const openReplay = () => void navigateTo("execute_replay", runId);
  const readable = view.readiness === "AVAILABLE" || view.readiness === "PARTIAL";
  const activity = headerActivity(projection.activity, snapshot?.axes.task ?? null);
  const latestAssessment = profile?.assessments[0] ?? null;

  /* ---------------------------------------------------------------- header */
  const headerCta = (
    <span className="an-header-cta" data-header-cta>
      {ctaReason ? (
        <AbsentAction label={CTA_LABEL} reason={ctaReason} does={ctaTitle} variant="accent" />
      ) : (
        <button type="button" className="an-btn accent" title={ctaTitle} onClick={openHub}>
          {CTA_LABEL}
        </button>
      )}
    </span>
  );
  const identityHead = alphaId ?? "no alpha pinned";
  const identityRest = `· run ${runId ?? "UNBOUND"} · lane ${LANE_WORD[lane]} · evidence ${readinessText(view)}`;

  /* ------------------------------------------------------------------ left */
  const layers = (
    <>
      <LayerGroup name="Market">
        <LayerRow none name="none" meta="dataset · no bars read" />
      </LayerGroup>
      <LayerGroup name="Study">
        <LayerRow none name="none" meta="source" />
      </LayerGroup>
      <LayerGroup name="Target preview">
        <LayerRow none name="none" meta="alpha" />
      </LayerGroup>
      <LayerGroup name="QuantBT">
        {runId === null ? (
          <LayerRow none name="none" meta="run · UNBOUND" />
        ) : conflict ? (
          <LayerRow name={runId} meta="run · hidden · 409" />
        ) : (
          <LayerRow name={runId} meta={`run · ${view.readiness}`} />
        )}
      </LayerGroup>
      <LayerGroup name="Alpha">
        <LayerRow name={identityHead} meta={alphaId ? "pinned" : "UNBOUND"} />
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
        <span className="an-chip grey">UNBOUND</span>
      </div>
      <Kv k="bar" v="hover a bar · no bars read" absent width={60} />
      <Kv k="execution" v={runId ? "replay · when published" : "UNBOUND · no run selected"} absent width={60} />
    </>
  );

  /* ---------------------------------------------------------------- centre */
  const toolbar = (
    <>
      <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 8px" }}>
        {runId ?? "no run selected"}
      </span>
      <span className="an-sep" />
      <ToolbarAbsent label="Indicators" reason="indicators, helpers and alphas · opens the Library · not in this wave" />
      <span className="an-sep" />
      {runId ? (
        <button type="button" className="an-btn quiet" title={`replay ${runId} · navigation.resolve · Execute Replay`} onClick={openReplay}>
          Replay
        </button>
      ) : (
        <ToolbarAbsent label="Replay" reason={NO_RUN_REASON} />
      )}
      <span style={{ flex: 1 }} />
      <ToolbarAbsent label="Snapshot" reason="Snapshot · product only" />
    </>
  );
  const centre = (
    <>
      <div className="an-chart-status mono" data-chart-status>
        <span className="an-chip grey" title="candles are read through market-context, which this wave does not call">
          chart UNBOUND · no bars read
        </span>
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
      <div className="an-data-card-wrap">
        {sessionId === null ? <SessionPicker sessions={sessions} /> : null}
        {sessionId === null || snapshot !== null ? (
          <ChooseRunCard
            workspaceId={snapshot?.workspace_id ?? null}
            pinnedRunId={runId}
            pinBlockedReason={contextReason}
            pending={runPinPending}
            onPin={(next) => void pinRun(next)}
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
  const rows = resultRows({ view, historical, runId, read: laneRead, protocol: reads.window.state === "ready" ? reads.window.value.protocol : null });
  const citable = rows.filter((row) => row.c06 !== undefined);
  const laneLabel = (option: ReadLane) =>
    `lane: ${LANE_WORD[option]}${option === "CURRENT_SOURCE" && currentSource.readiness === "UNAVAILABLE_IN_LANE" ? " · 409 conflict" : ""}`;
  const laneDisabled = contextReason !== null || runId === null || lanePending;
  const dock = {
    results: (
      <div data-results-panel>
        <div className="an-dock-tools mono" role="group" aria-label="Results toolbar">
          {DOCK_TOOLS.map((tool) => (
            <ToolbarAbsent key={tool.label} label={tool.label} reason={tool.reason} />
          ))}
          <span style={{ flex: 1 }} />
          <ToolbarAbsent label="Open in Compare" reason={COMPARE_REASON} />
        </div>
        <div className="an-results-head mono" data-results-head>
          <span data-run-line>{runId ?? "no run selected"}</span>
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
        <div className="an-status-line mono" role="status" data-lane-status>
          {laneSwitched ? `lane: ${LANE_WORD[lane]} · ${readinessText(view)}` : ""}
        </div>
        {laneDisabled && !lanePending ? (
          <div id={laneReasonId} className="an-reason mono" data-reason>
            Evidence lane · {runId === null ? NO_RUN_REASON : contextReason}
          </div>
        ) : null}
        <div className="an-results-grid" data-results-grid>
          {rows.map((row) => (
            <div key={row.key} className="an-kv" data-result-row={row.key}>
              <span className="k">{row.label}</span>
              <span className={`v ${row.absent ? "absent" : ""} ${row.conflict ? "an-bad" : ""}`.trim()} title={row.title}>
                {row.value}
              </span>
              {row.ref ? (
                <span className="an-result-ref mono" title={row.ref} data-result-ref>
                  {row.ref}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    ),
    source: <Kv k="source" v="no source pinned · nothing to show" absent width={120} />,
    plots: <Kv k="plots" v="none · nothing bound" absent width={120} />,
    console: (
      <div data-console>
        <div className="mono an-note">published log only · source has no IO</div>
        <Kv k="run" v={runId ?? "UNBOUND"} absent={runId === null} width={120} />
        <Kv k="evidence" v={readinessText(view)} absent={!readable} width={120} />
        {conflict ? <Kv k="lane" v="current-source · 409 · not readable" width={120} /> : null}
        {projection.receipts.map((entry) => (
          <Kv key={entry.key} k={entry.toolName} v={`${entry.outcome} · ${entry.receipt.operation_id}`} width={120} />
        ))}
      </div>
    ),
  };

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

      {runId !== null ? (
        <div className="an-msg" data-entry="readout">
          <div className="who">
            <span className="agent">evidence analyst</span>
            <span className="mono an-note">from receipts</span>
          </div>
          <div className="an-acard" data-readout-card data-readiness={view.readiness}>
            <div className="ah">
              <span className="an-chip green">Evidence finding</span>
              <span className="t">Readout · {LANE_WORD[lane]} lane</span>
              {/* Not a record: the readout is read from receipts, so it carries their source, not a proposal state. */}
              <span
                className={`an-chip ${view.receipt?.receipt.source_kind === "FIXTURE" ? "gold" : ""}`.trim()}
                title="the readout is read from receipts · nothing here is a verdict"
              >
                {view.receipt ? evidenceSourceLabel(view.receipt.receipt.source_kind) : view.card ? evidenceSourceLabel(view.card.card.source_kind) : "no read yet"}
              </span>
            </div>
            <div className="ab">
              <Kv k="scope" v={`${runId} · ${view.revision ?? "revision not published"} · ${LANE_WORD[lane]}`} width={72} />
              <Kv k="evidence" v={readinessText(view)} absent={!readable} title="evidence readiness of the selected run and lane" width={72} />
              {conflict ? (
                <Kv k="lane" v={`${view.code} · ${view.laneState ?? "lane state not published"}`} title="lanes are never combined" width={72} />
              ) : null}
              <Kv k="sourced" v={sourcedText(rows, profile, runId, lane)} absent={sourcedText(rows, profile, runId, lane) === NO_SOURCED} width={72} />
              <Kv k="pair" v="INSUFFICIENT_BINDING · one run bound" absent title="comparability needs two bound runs and the experiment compiler" width={72} />
              <Kv
                k="review"
                v={`${snapshot?.axes.review ?? "NOT_REQUESTED"}${providerFailed ? " · provider unavailable" : ""}`}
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
                <AbsentAction label={CTA_LABEL} reason={ctaReason} does={ctaTitle} variant="quiet" />
              ) : (
                <button type="button" className="an-btn quiet" title={ctaTitle} onClick={openHub}>
                  {CTA_LABEL}
                </button>
              )}
              <button type="button" className="an-btn quiet" title={`replay ${runId} · modelled events · navigation.resolve`} onClick={openReplay}>
                Open replay
              </button>
              {alphaId === null ? (
                <AbsentAction label="Save lesson" reason={LESSON_NO_ALPHA} does={SAVE_LESSON_TITLE} />
              ) : laneReceipts.length === 0 ? (
                <AbsentAction label="Save lesson" reason={LESSON_NO_RECEIPT} does={SAVE_LESSON_TITLE} />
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
              {providerFailed ? <AbsentAction label="Retry review" reason={RETRY_REVIEW_REASON} does={`disabled · ${NOT_IN_WAVE} · reviews.request`} /> : null}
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
          <ProfileRecords profile={profile} />
        ) : (
          <span className="mono an-note" style={{ padding: "0 12px" }}>
            reading the research memory of {alphaId}…
          </span>
        )
      ) : null}

      {entries.map((entry) => {
        if (entry.kind === "turn") return <TurnMessage key={entry.turn.key} turn={entry.turn} runtimeLabel={projection.runtimeLabel} />;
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
        if (entry.kind === "recover" && entry.recover === "FAILED" && failure) {
          return (
            <div key="recover" className="an-msg" data-recover="failed">
              <div className="who">
                <span className="agent">agent</span>
                <span className="an-chip red">{failureLabel(failure.payload.code)}</span>
              </div>
              <div className="txt">{failure.payload.message_safe}</div>
              <span className="mono an-note">what ran · the evidence reads already persisted · what did not · the model turn · nothing rerun</span>
              <ActionButton
                affordance={conversation.retryAffordance}
                label="Retry turn"
                reasonLabel="Retry turn"
                absentReason="the session has not offered a retry for this turn yet"
                does="new attempt of the same turn · your message is not sent again · tool results already received are reused"
                variant="accent"
                pending={conversation.sending}
                onClick={() => void conversation.retryTurn()}
              />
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
      <div className="an-line">{NEXT_LINE}</div>
    </>
  );

  /* -------------------------------------------------------------- activity */
  const selectedTask = snapshot?.selected.task_id ?? null;
  const controlAffordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", selectedTask) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;
  const paused = snapshot?.axes.task === "PAUSED";
  const controls: RowControl[] = [
    {
      name: "Stop agent",
      label: "Stop agent",
      state: actionState(controlAffordance, sessionId === null ? reasonText("AI_NATIVE_REASON_NO_SESSION") : "agent idle"),
      variant: "quiet",
      actionId: "tasks.control",
      does: "stops the next model / tool turn · never cancels a QuantBT run",
      onClick: () => void conversation.control("STOP"),
    },
    { name: "Pause", label: "Pause", state: { enabled: false, reason: NO_EXPERIMENT, detail: null }, variant: "quiet" },
    { name: "Steer", label: "Steer", state: { enabled: false, reason: NO_EXPERIMENT, detail: null }, variant: "quiet" },
    {
      name: "Resume",
      label: "Resume",
      state: paused ? actionState(controlAffordance, "nothing to resume") : { enabled: false, reason: "nothing to resume", detail: null },
      variant: "quiet",
      actionId: "tasks.control",
      does: "tasks.control RESUME · re-checks before continuing · never auto-approves",
      onClick: () => void conversation.control("RESUME"),
    },
    { name: "Branch", label: "Branch", state: { enabled: false, reason: NO_EXPERIMENT, detail: null }, variant: "quiet" },
  ];
  const activityPanel = (
    <div className="an-activity">
      <div className="an-controls">
        <ActionRow className="row" label="Agent controls" trail={controls} reasonClassName="an-controls-reason" />
        {conversation.controlNote ? (
          <span className="mono an-note" role="status">
            {conversation.controlNote}
          </span>
        ) : null}
        <span className="mono an-note" style={{ fontStyle: "italic" }}>
          {CANCEL_RUN_NOTE}
        </span>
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
      <div aria-live="polite" data-activity-list>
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
              {runId ? `${runId} · ${LANE_WORD[lane]} lane · nothing read yet` : "no run selected"}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );

  /* --------------------------------------------------------------- context */
  const contextPanel = (
    <div style={{ padding: "8px 12px" }} data-context-panel>
      <Kv k="run" v={runId ?? "UNBOUND · no run selected"} absent={runId === null} width={64} />
      <Kv
        k="lane"
        v={conflict ? `current-source · 409 ${view.laneState ?? ""}`.trim() : LANE_WORD[lane]}
        title="the lane this view reads · a UI_SELECTION pin of the session context"
        width={64}
      />
      <Kv k="evidence" v={readinessText(view)} absent={!readable} title="evidence readiness of the selected run and lane" width={64} />
      <Kv k="alpha" v={alphaId ?? "UNBOUND · no alpha pinned"} absent={alphaId === null} width={64} />
      <Kv
        k="profile"
        v={profile ? profile.profile_revision ?? "no accepted decision yet" : alphaId ? "not read yet" : "no alpha pinned"}
        absent={profile?.profile_revision == null}
        title="profile revision · the latest accepted decision's revision"
        width={64}
      />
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
  const chips: ComposerChip[] = [
    {
      label: "@run",
      title: () => (runId ? `@run → ${runId} · lane ${LANE_WORD[lane]} · ${readinessText(view)}` : "@run · UNBOUND · no run selected"),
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
  const actions = (
    <ActionsList
      readable={readable}
      onVerify={() => void navigateTo("new_run", null)}
      onLesson={alphaId !== null && laneReceipts.length > 0 ? () => setLessonOpen(true) : null}
      lessonReason={alphaId === null ? LESSON_NO_ALPHA : laneReceipts.length === 0 ? LESSON_NO_RECEIPT : null}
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
        <Link to={AI_NATIVE_CAPABILITY} className="an-chip grey" style={{ flex: "none" }} title="capability view lives on the Loop Map">
          route · capability on the Loop Map
        </Link>
      }
      layers={layers}
      tools={tools}
      inspector={inspector}
      toolbar={toolbar}
      centre={centre}
      dockStatus={dockStatusText(view, runStatus)}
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
      overlay={
        detailsOpen ? (
          <Drawer label="Details" title={`Details · ${runId ?? "no run selected"}`} onClose={() => setDetailsOpen(false)}>
            <DetailsBody
              runId={runId}
              alphaId={alphaId}
              lane={lane}
              view={view}
              receipts={projection.receipts}
              exposures={exposurePage?.items ?? null}
              onOpenHub={(ref) => void navigateTo("evidence_hub", ref)}
              source={sourceRefOf(pins)}
              data={dataText(reads.hub)}
              clock={windowFacts.known ? windowFacts.band : `window ${windowFacts.chip}`}
              exposureLine={exposurePage ? exposureSummary(exposurePage.items, exposurePage.complete) : null}
              activity={projection.activity}
              usage={snapshot ? usageLine(snapshot.usage_summary) : null}
            />
          </Drawer>
        ) : null
      }
    />
  );
}

/* ------------------------------------------------------------------- parts */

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

/** The window chip and band from the admitted requested spec (`walkForwardOf`), field by field, or a typed absence. */
function windowText(slot: ReadSlot<WalkForwardWindow>, runId: string | null): { chip: string; band: string; known: boolean } {
  if (runId === null) return { chip: "UNBOUND", band: "UNBOUND", known: false };
  if (slot.state === "loading" || slot.state === "idle") return { chip: "reading the requested spec", band: "reading the requested spec", known: false };
  if (slot.state === "refused") return { chip: "requested spec not readable", band: "requested spec not readable", known: false };
  const { windowMode, protocol, start, endExclusive } = slot.value;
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
function SessionPicker({ sessions }: { sessions: ReturnType<typeof useSessionListItems> }) {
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
              <Link className="mono" to={readResultsPath(item.session_id)} title={`read the evidence of session ${item.session_id}`}>
                {item.session_id}
              </Link>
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
}: {
  alphaId: string | null;
  runId: string | null;
  sessionId: string | null;
  lane: ReadLane;
  receipts: readonly ReceiptEntry[];
  /** The dock's metric cells: their C06 value as read, or null when not read. */
  cells: readonly ResultRow[];
  onSaved: (recordId: string) => void;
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

  const save = async () => {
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
      <label className="an-lesson-field">
        <span className="an-lbl">lesson</span>
        <textarea rows={2} value={assertion} onChange={(event) => setAssertion(event.target.value)} aria-describedby={blocked ? blockedId : undefined} />
      </label>
      <label className="an-lesson-field">
        <span className="an-lbl">method</span>
        <input value={method} onChange={(event) => setMethod(event.target.value)} />
      </label>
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
      <span className="mono an-note">
        cites {receipts.length} receipt{receipts.length === 1 ? "" : "s"} of this card · no judgement · POST /observations
      </span>
      {blocked ? (
        <div id={blockedId} className="an-reason mono" role="alert" data-lesson-blocked>
          {blocked}
        </div>
      ) : null}
      {refusal ? (
        <div className="an-reason mono" role="alert" data-lesson-refusal>
          not saved · {refusal.message}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="submit" className="an-btn primary" disabled={saving} aria-busy={saving || undefined}>
          Record observation
        </button>
      </div>
    </form>
  );
}

/** The Actions popover of the composer (spec 05 §8.4): every row labelled, disabled rows say why in text. */
function ActionsList({
  readable,
  onVerify,
  onLesson,
  lessonReason,
}: {
  readable: boolean;
  onVerify: () => void;
  onLesson: (() => void) | null;
  lessonReason: string | null;
}) {
  const absent = (label: string, actionId: string, reason: string) => (
    <AbsentAction key={label} label={label} reason={reason} does={`disabled · ${reason} · ${actionId}`} variant="quiet" />
  );
  return (
    <>
      {absent("Test this claim", "experiments.prepare", PREPARE_REASON)}
      {absent("Analyze this", "analysis.execute", NOT_IN_WAVE)}
      {absent("Quick QuantBT probe", "experiments.prepare", PREPARE_REASON)}
      {absent("Find counterexamples", "market.find_episodes", NOT_IN_WAVE)}
      {absent("Compare with baseline", "comparability read", NOT_IN_WAVE)}
      {absent("Keep this, try another direction", "tasks.control", NOT_IN_WAVE)}
      {absent("Run this batch", "experiments.prepare", PREPARE_REASON)}
      {readable ? (
        <button type="button" className="an-btn quiet" title="opens New Run · protocol reviewed by you · navigation.resolve" onClick={onVerify}>
          Send to full verification
        </button>
      ) : (
        absent("Send to full verification", "navigation.resolve", VERIFY_PENDING_REASON)
      )}
      {onLesson ? (
        <button type="button" className="an-btn quiet" title={SAVE_LESSON_TITLE} onClick={onLesson}>
          Save lesson
        </button>
      ) : (
        absent("Save lesson", "POST /observations", lessonReason ?? LESSON_NO_RECEIPT)
      )}
    </>
  );
}

/** Context exposure rows (V11 §17.6): one row per delivery, its policy chip, never written from the UI. */
function ExposureRows({ rows }: { rows: readonly AiNativeExposure[] }) {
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
  data,
  clock,
  exposureLine,
  activity,
  usage,
}: {
  runId: string | null;
  alphaId: string | null;
  lane: ReadLane;
  view: EvidenceView;
  receipts: readonly ReceiptEntry[];
  exposures: readonly AiNativeExposure[] | null;
  onOpenHub: (runId: string) => void;
  source: string | null;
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
        <Kv k="alpha" v={alphaId ?? "UNBOUND · no alpha pinned"} absent={alphaId === null} width={112} />
        <Kv k="source" v={source ?? "UNBOUND · no source pinned"} absent={source === null} title="the pinned alpha version, draft or alpha ref" width={112} />
        <Kv k="data" v={data.text} absent={data.absent} title="dataset · symbol · timeframe as the Evidence Hub published them" width={112} />
        <Kv k="clock" v={clock} title="window of the admitted requested spec" width={112} />
        <Kv k="exposure" v={exposureLine ?? "exposure ledger not read"} absent={exposureLine === null} title="exposure ledger · what this session delivered to the model" width={112} />
        <Kv k="run" v={runId ?? "UNBOUND · no run selected"} absent={runId === null} width={112} />
        <Kv k="lane" v={LANE_WORD[lane]} width={112} />
        <Kv k="evidence" v={readinessText(view)} width={112} />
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
        {exposures === null ? <span className="mono an-absent">exposure ledger not read</span> : <ExposureRows rows={exposures} />}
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
