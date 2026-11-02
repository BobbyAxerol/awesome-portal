/**
 * AI Native Loop — 02 analysis artifact card and its Expand (spec 02 §3 Path
 * B, §5 analysis rows, §6, §9; hi-fi `an_0006` / `an_0007` / `an_0008` cards,
 * layout and copy only).
 *
 * One card per analysis of the session: the analysis it names is read (and
 * polled while its newest attempt is QUEUED or RUNNING), so the card always
 * shows the server's current status, never the status a receipt had when the
 * tool returned. Rows: question, definition, selection (UTC range +
 * snapshot), coverage, the formula's result (S12-P30A), episode counts per
 * method, estimate vs usage, the `code` row (digest + image + definitions version + cutoff), artifacts,
 * exposure, source, level, authority, attempt. `analysis timed out` and
 * `output truncated` are two chips, never one.
 *
 * Actions (spec 02 §5): `Rerun · same binding` (a new attempt; the old
 * output is kept), `Next page` (only on a persisted cursor; otherwise the
 * inline `no cursor · every match is already returned`), `Find
 * counterexamples` (`market.find_episodes` with the predicate negated, same
 * binding), `Open code` (the Expand view: rendered code + digest, limits,
 * tables, plot),
 * `Test this claim` (`conversation.send` citing the analysis), `Save lesson`
 * (`POST observations` citing the analysis; needs an alpha profile).
 *
 * The approval card (an `approval` interaction, effect `GRANT_ONE_ANALYSIS`)
 * shows the estimate and the allowance; its options are the server's, sent by
 * id; nothing is marked granted before the server's answer.
 *
 * What this file never does: compute a statistic, round a value, print a 0
 * for a missing one, show a forward return whose label is not available, or
 * reuse an earlier attempt's artifacts as the current ones.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { analysisApi, analysisDetails } from "../api/analysisClient";
import { aiNativeApi, newClientKey, NOT_MODIFIED } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  ActionAffordance,
  AiNativeAnalysis,
  AiNativeAnalysisAttempt,
  AiNativeAnalysisErrorDetails,
  AiNativeArtifactManifest,
  AiNativeArtifactRow,
  AiNativeArtifactRowsPage,
  AiNativeExposure,
  AiNativeMarketBinding,
  EvidenceSourceKind,
  Interaction,
  InteractionAnswer,
} from "../api/types";
import { ActionRow, blocked, type RowControl } from "../shell/ActionButton";
import { reasonKindOf } from "../state/disabledReason"; // S12-P4B
import { useExpandOpener } from "../shell/AiNativeShell";
import { StateNotice } from "../shell/StateNotice";
import { asPolled, useAnalysisRead } from "../state/useAnalysis";
import {
  ACTION_TITLES,
  analysisRows,
  CANCEL_ANALYSIS_IDLE,
  CANCEL_ANALYSIS_LABEL,
  CANCEL_ANALYSIS_TITLE,
  cancelOutcomeText,
  attemptChips,
  buildAnalysisLesson,
  cellText,
  CODE_RENDERED_ABSENT,
  currentArtifacts,
  DRAFT_FROM_ANALYSIS, // S11-B1
  DRAFT_FROM_ANALYSIS_UNWIRED, // S11-B1
  draftFromAnalysisNotCitable, // S11-B1
  draftFromAnalysisTitle, // S11-B1
  ENFORCEMENT_TITLE,
  enforcementOf,
  forwardText,
  INTRABAR_UNKNOWN,
  isActive,
  latestAttempt,
  negatePredicate,
  NO_CURSOR,
  plotOf,
  plotRuns,
  PLOT_FIXTURE_CAPTION,
  PLOT_GAP_TEXT,
  PLOT_SHOW_PLOT,
  PLOT_SHOW_TABLE,
  type PlotState,
  predicateOf,
  RERUN_LABEL,
  rowsCursorOf,
  STATUS_TONE,
  utcText,
} from "../state/writeIndicator";
import { LESSON_NO_ALPHA } from "../state/readResults";
import { CancelConfirm, CancelRefusalLine, closedReason, isExpired } from "./InteractionCard"; // S11-K2: isExpired · S12-P4B: cancel
import { CANCEL_QUESTION_DOES } from "../state/taskControls"; // S12-P4B (QF-SH-13)
import { Kv } from "./StartResearch";
import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S9-F12
import { reasonText } from "../state/axes"; // S11-B1
// S11-K4 (F2 leftover): `Find counterexamples` on a card reads the server's per-analysis affordance.
import { findAffordance } from "../api/actionDispatcher";
import { actionState } from "../shell/ActionButton";
import { COUNTER_ACTION_ID } from "../state/counterexamples";

/** S11-K4: the typed absence when the analysis read publishes no `analysis.find_counterexamples` row for this card. */
export const COUNTER_CARD_NOT_OFFERED = "analysis.find_counterexamples is not published for this analysis";

/** Rows of a table shown in one view; the rest stay in the artifact (and the page cursor). */
export const TABLE_VIEW_ROWS = 200;

export interface AnalysisCardContext {
  actor: string;
  workspaceKey: string;
  sessionId: string | null;
  binding: AiNativeMarketBinding | null;
  exposures: readonly AiNativeExposure[] | null;
  sourcePinned: string | null;
  alphaId: string | null;
  /** Expand view (focus chat): code, tables and plot are drawn under the rows. */
  expanded: boolean;
  /** PV7 F-04: `Open code` expands only its own card; null = every card (header `Expand conversation`). */
  codeFor: string | null;
  onOpenCode: (analysisId: string) => void;
  onTestClaim: (analysis: AiNativeAnalysis) => Promise<void>;
  /** S12-P29: why `Test this claim` waits while a send is being read, or null. */
  sendWait: string | null;
  /** A new analysis this card started (rerun, counterexamples): the screen re-reads the session list. */
  onStarted: () => void;
  /** The analysis the Actions popover asked to save a lesson on (its card opens the form). */
  lessonFor: string | null;
  /** `Continue analysis`: the analysis kept in this focus (drawn with the accent frame). */
  focusId: string | null;
  // S11-B1 (BR-115)
  /** Path B: `drafts.create` with an ANALYSIS origin; resolves null when created, else the refusal line. Absent = not offered on this view. */
  onDraftFromAnalysis?: (analysisId: string, attemptOrdinal: number) => Promise<string | null>;
  /** The snapshot's `drafts.create` affordance (server truth); null = not offered. */
  draftAffordance?: ActionAffordance | null;
}

/**
 * `Find counterexamples` (spec 02 §5, `market.find_episodes`): the analysis's
 * predicate negated, on the same binding and scan, persisted as a new
 * EPISODES analysis of the session. Null when there is nothing to negate.
 */
export async function startCounterexamples(analysis: AiNativeAnalysis, sessionId: string): Promise<boolean> {
  const predicate = predicateOf(analysis.spec);
  const counter = predicate ? negatePredicate(predicate) : null;
  const binding = analysis.spec.inputs.binding_ref;
  if (!counter || !binding) return false;
  await analysisApi.episodes(binding, {
    predicate: counter,
    scan: {
      binding_ref: binding,
      ...(analysis.spec.inputs.cursor_from ? { cursor_from: analysis.spec.inputs.cursor_from } : {}),
      ...(analysis.spec.inputs.max_bars !== null ? { max_bars: analysis.spec.inputs.max_bars } : {}),
    },
    overlap_policy: "NON_OVERLAPPING_FIRST_WINS",
    labels_allowed: false,
    session_id: sessionId,
    idempotency_key: newClientKey(),
    counter_of_analysis_id: analysis.analysis_id, // S11-F2 (A 3.4): the server re-checks `analysis.find_counterexamples` on this analysis
  });
  return true;
}

function detailLine(details: AiNativeAnalysisErrorDetails | null): string | null {
  if (!details) return null;
  const parts = [
    details.queue_position !== undefined ? `queue position ${details.queue_position}` : null,
    details.retry_after_ms !== undefined ? `retry after ${details.retry_after_ms} ms` : null,
    details.interaction_id ? `approval ${details.interaction_id}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function AnalysisCard({ analysisId, context, receiptReadAt }: { analysisId: string; context: AnalysisCardContext; receiptReadAt: number | null }) {
  const client = useQueryClient();
  const read = useAnalysisRead(context.actor, context.workspaceKey, analysisId);
  const analysis = read.data?.body ?? null;
  const [refusal, setRefusal] = useState<{ action: string; refusal: AiNativeRefusal; details: string | null } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [pages, setPages] = useState<AiNativeArtifactRowsPage[]>([]);
  const [lessonOpen, setLessonOpen] = useState(false);
  const [lessonNote, setLessonNote] = useState<string | null>(null);
  const [cancelNote, setCancelNote] = useState<string | null>(null); // S10-A1
  const [draftNote, setDraftNote] = useState<string | null>(null); // S11-B1
  const rememberOpener = useExpandOpener();
  const lessonFor = context.lessonFor;
  useEffect(() => {
    if (lessonFor === analysisId) setLessonOpen(true);
  }, [lessonFor, analysisId]);

  if (read.error && !analysis) {
    return (
      <div className="an-acard" data-analysis-card={analysisId}>
        <StateNotice title={`Analysis ${analysisId}`} state={aiNativeRefusalState(toAiNativeRefusal(read.error))} />
      </div>
    );
  }
  if (!analysis) {
    return (
      <div className="an-acard" data-analysis-card={analysisId}>
        <div className="ah">
          <span className="an-chip">Analysis artifact</span>
          <span className="t mono" title={analysisId}>
          {analysisId}
        </span>
        </div>
        <div className="ab mono an-note">reading the analysis…</div>
      </div>
    );
  }

  const attempt = latestAttempt(analysis);
  const status = attempt?.status ?? analysis.status;
  const active = isActive(analysis);
  const rows = analysisRows({ analysis, binding: context.binding, exposures: context.exposures, sourcePinned: context.sourcePinned });
  const chips = attemptChips(analysis);
  const lastPage = pages.length > 0 ? pages[pages.length - 1] : null;
  const cursor = lastPage ? lastPage.next_cursor : rowsCursorOf(analysis);
  const predicate = predicateOf(analysis.spec);
  const counter = predicate ? negatePredicate(predicate) : null;
  const sessionId = context.sessionId;
  const key = aiNativeKeys.analysis(context.actor, context.workspaceKey, analysisId);

  const run = async (action: string, work: () => Promise<void>) => {
    setRefusal(null);
    setPending(action);
    try {
      await work();
    } catch (error) {
      setRefusal({ action, refusal: toAiNativeRefusal(error), details: detailLine(analysisDetails(error)) });
    } finally {
      setPending(null);
    }
  };

  const rerun = () =>
    run(RERUN_LABEL, async () => {
      const answer = await analysisApi.rerun(analysisId, newClientKey());
      /* The server's own document: the new attempt is QUEUED until the runner reports RUNNING. */
      client.setQueryData(key, asPolled(answer));
      setPages([]);
      context.onStarted();
    });

  // S10-A1 (BR-43): one POST per click; the answer carries the server's document (a queued attempt is CANCELLED, a running one stays RUNNING until the worker ends it).
  const cancel = () =>
    run(CANCEL_ANALYSIS_LABEL, async () => {
      if (attempt === null) return;
      setCancelNote(null);
      const answer = await analysisApi.cancel(analysisId, attempt.ordinal);
      /* The document's own validator is the GET's ETag (analysis.controller.ts sends `analysis.etag`), so the event that follows revalidates it (304) instead of reading it again. */
      client.setQueryData(key, { ...asPolled(answer.analysis), etag: answer.analysis.etag ?? null });
      setCancelNote(cancelOutcomeText(answer));
    });
  // end S10-A1

  const nextPage = () =>
    run("Next page", async () => {
      if (!cursor) return;
      const answer = await client.fetchQuery({
        queryKey: aiNativeKeys.analysisRows(context.actor, context.workspaceKey, analysisId, cursor),
        queryFn: async ({ signal }) => {
          const page = await analysisApi.rows(analysisId, cursor, { signal });
          if (page === NOT_MODIFIED) throw new Error("The rows read answered 304 with no copy held.");
          return page.body;
        },
        staleTime: Infinity,
      });
      setPages((current) => [...current, answer]);
    });

  // S11-K4 (F2 leftover, DX-304): the server's row for THIS analysis (enabled + typed reason); the scan re-checks it.
  const counterAffordance = findAffordance(analysis.available_actions, COUNTER_ACTION_ID, analysis.analysis_id);
  const counterState = actionState(counterAffordance, COUNTER_CARD_NOT_OFFERED, sessionId === null ? "no session" : null);
  const findCounter = () =>
    run("Find counterexamples", async () => {
      if (sessionId === null || !counterState.enabled) return; // S11-K4
      if (await startCounterexamples(analysis, sessionId)) context.onStarted();
    });

  const busy = (name: string) => pending === name;
  const off = (reason: string) => ({ enabled: false, reason, detail: null });
  const on = { enabled: true, reason: null, detail: null };
  // S11-B1 (BR-115): Path B from the server's affordance and the attempt status; a refusal is printed as the server said it.
  const draftAffordance = context.draftAffordance ?? null;
  const draftState =
    context.onDraftFromAnalysis === undefined || draftAffordance === null
      ? off(DRAFT_FROM_ANALYSIS_UNWIRED)
      : !draftAffordance.enabled
        ? off(reasonText(draftAffordance.reason_code))
        : attempt === null
          ? off("no attempt to cite yet")
          : attempt.status !== "SUCCEEDED" && attempt.status !== "PARTIAL"
            ? off(draftFromAnalysisNotCitable(attempt.ordinal, attempt.status))
            : on;
  const draftFrom = async () => {
    if (attempt === null || context.onDraftFromAnalysis === undefined) return;
    setDraftNote(null);
    setPending(DRAFT_FROM_ANALYSIS);
    try {
      const refused = await context.onDraftFromAnalysis(analysisId, attempt.ordinal);
      setDraftNote(refused);
    } finally {
      setPending(null);
    }
  };
  // end S11-B1
  const controls: RowControl[] = [
    {
      name: RERUN_LABEL,
      label: RERUN_LABEL,
      variant: "accent",
      state: sessionId === null ? off("no session") : active ? off("an attempt is queued or running · wait for it") : on,
      pending: busy(RERUN_LABEL),
      does: `reruns ${analysisId} on the same bars, cutoff and code digest · new revision, old output kept`,
      onClick: () => void rerun(),
    },
    // S10-A1 (BR-43 / DX-294): offered while the server's newest attempt is QUEUED or RUNNING; the server decides (409 terminal / not available).
    {
      name: CANCEL_ANALYSIS_LABEL,
      label: CANCEL_ANALYSIS_LABEL,
      variant: "quiet",
      state: sessionId === null ? off("no session") : !active ? off(CANCEL_ANALYSIS_IDLE) : on,
      pending: busy(CANCEL_ANALYSIS_LABEL),
      does: `${CANCEL_ANALYSIS_TITLE} · ${analysisId}${attempt ? ` attempt ${attempt.ordinal}` : ""}`,
      onClick: () => void cancel(),
    },
    // end S10-A1
    {
      name: "Next page",
      label: "Next page",
      variant: "quiet",
      state: cursor ? on : off(NO_CURSOR),
      pending: busy("Next page"),
      does: cursor ? `returns the next rows from cursor ${cursor} · same output, no recompute` : NO_CURSOR,
      onClick: () => void nextPage(),
    },
    {
      name: "Find counterexamples",
      label: "Find counterexamples",
      variant: "quiet",
      state: counterState, // S11-K4: was enabled locally (predicate negatable + session)
      actionId: COUNTER_ACTION_ID, // S11-K4
      pending: busy("Find counterexamples"),
      does: counter ? `${ACTION_TITLES.counter} · ${counter.feature} ${counter.op} ${counter.value} · same binding` : ACTION_TITLES.counter,
      onClick: () => void findCounter(),
    },
    {
      name: "Open code",
      label: "Open code",
      variant: "quiet",
      state: on,
      does: "opens the expanded conversation with the analysis code",
      onClick: (event) => {
        rememberOpener?.(event.currentTarget);
        context.onOpenCode(analysisId);
      },
    },
    /* DX-99: drawn with its reason, never hidden. S11-B1 (BR-115): a draft cites the newest attempt when it SUCCEEDED or PARTIAL; the server re-checks. */
    {
      name: DRAFT_FROM_ANALYSIS,
      label: DRAFT_FROM_ANALYSIS,
      variant: "quiet",
      state: draftState,
      pending: busy(DRAFT_FROM_ANALYSIS),
      does: attempt ? draftFromAnalysisTitle(analysisId, attempt.ordinal) : "no attempt to cite yet",
      actionId: "drafts.create",
      onClick: () => void draftFrom(),
    },
    {
      name: "Test this claim",
      label: "Test this claim",
      variant: "quiet",
      state: sessionId === null ? off("no session") : context.sendWait ? off(context.sendWait) : on,
      pending: busy("Test this claim"),
      does: `${ACTION_TITLES.test} · cites ${analysisId}`,
      onClick: () => void run("Test this claim", () => context.onTestClaim(analysis)),
    },
    {
      name: "Save lesson",
      label: "Save lesson",
      variant: "quiet",
      state: context.alphaId === null ? off(LESSON_NO_ALPHA) : on,
      does: ACTION_TITLES.lesson,
      onClick: () => {
        setLessonNote(null);
        setLessonOpen((open) => !open);
      },
    },
  ];

  return (
    <div className={`an-acard ${context.focusId === analysisId ? "an-focus" : ""}`.trim()} data-analysis-card={analysisId} data-analysis-status={status}>
      <div className="ah">
        <span className="an-chip">Analysis artifact</span>
        <span className="t mono" title={analysisId}>
          {analysisId}
        </span>
        <span className={`an-chip ${STATUS_TONE[status]}`} title={`status as the server reported it · ${analysis.source_kind}`} data-status-chip>
          {status}
        </span>
      </div>
      {chips.length > 0 ? (
        <div className="an-card-chips">
          {chips.map((chip) => (
            <span key={chip.label} className={`an-chip ${chip.tone}`} title={chip.title} data-attempt-chip={chip.label}>
              {chip.label}
            </span>
          ))}
        </div>
      ) : null}
      <div className="ab">
        {rows.map((row) => (
          /* PV7 F-04 (hi-fi): the collapsed card keeps the ellipsis; the title carries the full value verbatim. */
          <Kv key={row.k} k={row.k} v={row.v} absent={row.absent} title={row.title ? `${row.v} · ${row.title}` : row.v} width={104} />
        ))}
      </div>
      <ActionRow className="af" label={`Actions of ${analysisId}`} trail={controls} reasonClassName="an-card-reason" />
      {refusal ? (
        <div className="an-reason mono an-card-refusal" role="alert" data-analysis-refusal={refusal.refusal.code ?? ""}>
          {refusal.action} · not done · {refusal.refusal.message}
          {refusal.details ? ` · ${refusal.details}` : ""}
        </div>
      ) : null}
      {cancelNote ? (
        <div className="mono an-note" data-analysis-cancel-note>
          {cancelNote}
        </div>
      ) : null}
      {draftNote ? (
        <div className="an-reason mono an-card-refusal" role="alert" data-analysis-draft-note>
          {draftNote}
        </div>
      ) : null}
      {lessonOpen ? (
        <AnalysisLessonForm
          analysis={analysis}
          alphaId={context.alphaId}
          sessionId={sessionId}
          receiptReadAt={receiptReadAt}
          onSaved={(recordId) => {
            setLessonOpen(false);
            setLessonNote(`Lesson saved as ${recordId} · nothing on this screen is a verdict`);
          }}
        />
      ) : null}
      {lessonNote ? (
        <div className="mono an-note an-card-note" role="status" data-lesson-saved>
          {lessonNote}
        </div>
      ) : null}
      {pages.map((page) => (
        <RowsPageView key={`${page.artifact_id}-${page.offset}`} page={page} source={analysis.source_kind} />
      ))}
      {context.expanded && (context.codeFor === null || context.codeFor === analysisId) ? <ExpandView analysis={analysis} /> : null}
    </div>
  );
}

/** A persisted rows page (`Next page`): the rows as sent, the offset and whether more remain. */
function RowsPageView({ page, source }: { page: AiNativeArtifactRowsPage; source: EvidenceSourceKind }) {
  const columns = page.rows.length > 0 ? Object.keys(page.rows[0]) : [];
  return (
    <div className="an-expand-block" data-rows-page={page.offset}>
      <div className="mono an-note">
        page · rows from offset {page.offset} · {page.rows.length} of {page.rows_count} · {page.next_cursor ? `next cursor ${page.next_cursor}` : NO_CURSOR}
      </div>
      <ArtifactTable columns={columns} rows={page.rows} source={source} />
    </div>
  );
}

function ArtifactTable({ columns, rows, source }: { columns: readonly string[]; rows: readonly AiNativeArtifactRow[]; source: EvidenceSourceKind }) {
  const shown = rows.slice(0, TABLE_VIEW_ROWS);
  return (
    <div role="group" aria-label="artifact table" className="an-artifact-table">
      {/* S9-F12 (F12-A1-3): the box scrolls (280 px cap); its open disclosure's summary is the native control inside it (keyboard scroll, axe scrollable-region-focusable), never a tab-order attribute. */}
      <details open className="an-artifact-details">
        <summary className="mono an-note">artifact table</summary>
        <table className="an-table mono">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={index}>
                {columns.map((column) => {
                  const cell = /forward|return/.test(column) ? forwardText(row, column, source) : column === "t_utc_ms" && typeof row[column] === "number" ? { text: `${row[column]} · ${utcText(row[column] as number)}`, absent: false } : cellText(row[column]);
                  return (
                    <td key={column} className={cell.absent ? "an-absent" : undefined} title={column === "intrabar_order" && row[column] === INTRABAR_UNKNOWN ? "intrabar order unknown · not assumed" : undefined}>
                      {cell.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {rows.length > shown.length ? (
        <span className="mono an-note">
          {shown.length} of {rows.length} rows shown here · the rest stay in the artifact
        </span>
      ) : null}
    </div>
  );
}

/** Expand: the rendered code as the job carried it (DX-91, S3-B1-F1), the limits of the attempt, the tables and the plot. */
function ExpandView({ analysis }: { analysis: AiNativeAnalysis }) {
  const artifacts = currentArtifacts(analysis);
  const attempt = latestAttempt(analysis);
  return (
    <div className="an-expand-block" data-analysis-expand={analysis.analysis_id}>
      <RenderedCode analysis={analysis} />
      {attempt ? <EnforcementList attempt={attempt} /> : null}
      {artifacts.length === 0 ? (
        <span className="mono an-absent">{attempt && (attempt.status === "TIMED_OUT" || attempt.status === "FAILED") ? `no artifact · ${attempt.status} · NOT_PERSISTED` : "no artifact yet"}</span>
      ) : null}
      {artifacts.map((artifact) => (
        <ArtifactView key={artifact.artifact_id} artifact={artifact} siblings={analysis.artifacts} source={analysis.source_kind} />
      ))}
    </div>
  );
}

/** `code.rendered` verbatim (pre-wrapped, never re-indented) beside its digest; the typed absence keeps the digest. */
function RenderedCode({ analysis }: { analysis: AiNativeAnalysis }) {
  const rendered = analysis.code.rendered;
  const [copy, setCopy] = useState<string | null>(null);
  const copyCode = async () => {
    if (!rendered) return;
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      setCopy("copy not available in this browser");
      return;
    }
    try {
      await navigator.clipboard.writeText(rendered);
      setCopy("copied");
    } catch {
      setCopy("copy refused by the browser");
    }
  };
  return (
    <div data-analysis-code-block>
      <div className="an-lbl">code · rendered definition</div>
      <span className="mono an-note" data-analysis-code-digest>
        {analysis.code.definition_version} · {analysis.code.digest} · image {analysis.code.image} · a declared operation, not free code
      </span>
      {rendered ? (
        <>
          <pre className="an-code wrap mono" data-analysis-code>
            {rendered}
          </pre>
          <span className="an-row-actions">
            <button type="button" className="an-btn quiet mono" title="copies the rendered code exactly as the server sent it" onClick={() => void copyCode()}>
              Copy code
            </button>
            {copy ? (
              <span className="mono an-note" role="status">
                {copy}
              </span>
            ) : null}
          </span>
        </>
      ) : (
        <span className="mono an-absent" data-analysis-code-absent>
          {CODE_RENDERED_ABSENT}
        </span>
      )}
    </div>
  );
}

/** The attempt's limit enforcement (S3-B1-F1): key and state verbatim, or the typed absence saying why. */
export function EnforcementList({ attempt, label }: { attempt: AiNativeAnalysisAttempt; label?: string }) {
  const enforcement = enforcementOf(attempt);
  return (
    <div className="an-enforcement" data-enforcement={attempt.attempt_id} title={ENFORCEMENT_TITLE}>
      <span className="mono an-note">{label ?? `limits · attempt ${attempt.ordinal} · ${attempt.runner}`}</span>
      {enforcement.kind === "absent" ? (
        <span className="mono an-absent" data-enforcement-absent>
          {enforcement.reason}
        </span>
      ) : (
        <ul className="an-enforcement-list">
          {enforcement.rows.map((row) => (
            <li key={row.key} data-limit={row.key}>
              <span className="mono">{row.key}</span>
              <span className={`an-chip ${row.tone}`}>{row.state}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * S11-B3 (F14-01): the truncation note of a persisted artifact — how many
 * rows the output cap cut when the server published the count
 * (`rows_dropped`, migration 160), else that the count was not published.
 * Null when the artifact is not truncated or not persisted (its reason says
 * enough). Typed absence: never `0` / `-` for a count the server did not give.
 */
export function artifactTruncationNote(artifact: AiNativeArtifactManifest): string | null {
  if (!artifact.truncated || artifact.state === "NOT_PERSISTED") return null;
  const dropped = (artifact as AiNativeArtifactManifest & { rows_dropped?: number | null }).rows_dropped;
  return typeof dropped === "number"
    ? `truncated · ${dropped} rows past the output cap not kept`
    : "truncated · rows past the output cap not kept · count not published";
}

function ArtifactView({ artifact, siblings, source }: { artifact: AiNativeArtifactManifest; siblings: readonly AiNativeArtifactManifest[]; source: EvidenceSourceKind }) {
  /* PV7 F-04: the head is its own row, never run together with the state or absence under it. */
  const head = (
    <div className="mono an-note an-artifact-head" data-artifact-head>
      {artifact.kind} · {artifact.title} · {artifact.state}
      {artifact.rows_count !== null ? ` · ${artifact.rows_count} rows` : ""} · coverage {artifact.coverage}
      {artifact.truncated ? " · truncated" : ""}
      {artifact.digest ? ` · ${artifact.digest}` : ""}
    </div>
  );
  if (artifact.kind === "PLOT_SPEC") {
    return (
      <div data-artifact={artifact.artifact_id}>
        {head}
        <PlotView plot={plotOf(artifact, siblings)} source={source} />
      </div>
    );
  }
  if (artifact.state === "NOT_PERSISTED") {
    return (
      <div data-artifact={artifact.artifact_id}>
        {head}
        <span className="mono an-absent">not persisted · {artifact.not_persisted_reason ?? "reason not published"}</span>
      </div>
    );
  }
  const rows = artifact.inline_rows;
  const truncation = artifactTruncationNote(artifact); // S11-B3 (F14-01)
  return (
    <div data-artifact={artifact.artifact_id}>
      {head}
      {truncation ? <div className="mono an-note" data-artifact-truncation>{truncation}</div> : null}
      {rows === null ? (
        <span className="mono an-absent">rows stored · read them with Next page</span>
      ) : rows.length === 0 ? (
        <span className="mono an-absent">no rows · the analysis matched nothing in its scope</span>
      ) : (
        <ArtifactTable columns={artifact.columns ?? Object.keys(rows[0])} rows={rows} source={source} />
      )}
    </div>
  );
}

/** One PLOT_SPEC: every refusal typed; when drawable, the line and its text alternative (a table toggle). */
function PlotView({ plot, source }: { plot: PlotState; source: EvidenceSourceKind }) {
  const [asTable, setAsTable] = useState(false);
  switch (plot.kind) {
    case "spec-not-persisted":
      return <div className="mono an-absent" data-plot-state={plot.kind}>plot spec not persisted · {plot.reason}</div>;
    case "spec-unreadable":
      return <div className="mono an-absent" data-plot-state={plot.kind}>plot spec · not drawable here · {plot.reason}</div>;
    case "data-not-persisted":
      return <div className="mono an-absent" data-plot-state={plot.kind}>plot data not persisted · {plot.reason}</div>;
    case "data-not-inline":
      return <div className="mono an-absent" data-plot-state={plot.kind}>plot data stored · rows of {plot.spec.data_ref} not inline · read them with Next page</div>;
    case "field-absent":
      return (
        <div className="mono an-refusal" data-plot-state={plot.kind}>
          plot refused · {plot.missing.join(" · ")} not in the columns of {plot.spec.data_ref}
        </div>
      );
    case "drawable":
      return (
        <div className="an-plot-block" data-plot-state={plot.kind}>
          <span className="mono an-note">{source === "FIXTURE" ? `${PLOT_FIXTURE_CAPTION} · ${plot.spec.title}` : `plot · ${plot.spec.title}`}</span>
          {asTable ? null : (
            <div className="mono an-note an-plot-ytitle" data-plot-y-title>
              {plot.spec.y_title}
            </div>
          )}
          {asTable ? <PlotTable plot={plot} /> : <PlotLine plot={plot} />}
          <span className="an-row-actions">
            <button type="button" className="an-btn quiet mono" aria-pressed={asTable} title="the same points as text · values as the server sent them" onClick={() => setAsTable(!asTable)}>
              {asTable ? PLOT_SHOW_PLOT : PLOT_SHOW_TABLE}
            </button>
            {plot.spec.rule_x !== null && plot.spec.rule_x !== undefined && plot.ruleX === null ? (
              <span className="mono an-note">
                rule at {plot.spec.x_field} {plot.spec.rule_x} · outside the data
              </span>
            ) : null}
          </span>
        </div>
      );
  }
}

const PLOT_W = 480;
const PLOT_H = 170;
/* PV7 F-04: the y title sits above the plot (HTML, wraps), so the left pad only holds the y end labels. */
const PLOT_PAD = { left: 60, right: 14, top: 12, bottom: 32 };
/* Inner inset so the first and last points never sit on the axes. */
const PLOT_INSET = { x: 14, y: 8 };

/** The line of y over x (tokens only): runs split at every gap, a rule at `rule_x`, axis titles and the end labels as sent. */
function PlotLine({ plot }: { plot: Extract<PlotState, { kind: "drawable" }> }) {
  const xs = plot.points.map((point) => point.x);
  const ys = plot.points.map((point) => point.y).filter((y): y is number => y !== null);
  const xMin = Math.min(...xs, plot.ruleX ?? Infinity);
  const xMax = Math.max(...xs, plot.ruleX ?? -Infinity);
  const yMin = ys.length > 0 ? Math.min(...ys) : 0;
  const yMax = ys.length > 0 ? Math.max(...ys) : 1;
  const innerW = PLOT_W - PLOT_PAD.left - PLOT_PAD.right;
  const innerH = PLOT_H - PLOT_PAD.top - PLOT_PAD.bottom;
  const spanW = innerW - 2 * PLOT_INSET.x;
  const spanH = innerH - 2 * PLOT_INSET.y;
  const px = (x: number) => PLOT_PAD.left + PLOT_INSET.x + (xMax === xMin ? spanW / 2 : ((x - xMin) / (xMax - xMin)) * spanW);
  const py = (y: number) => PLOT_PAD.top + PLOT_INSET.y + (yMax === yMin ? spanH / 2 : (1 - (y - yMin) / (yMax - yMin)) * spanH);
  const runs = plotRuns(plot.points);
  const top = plot.points.find((point) => point.y === yMax);
  const bottom = plot.points.find((point) => point.y === yMin);
  const baseline = PLOT_H - PLOT_PAD.bottom;
  return (
    <svg className="an-plot an-plot-line" viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} role="img" aria-label={plot.alt} data-plot>
      <title>{plot.alt}</title>
      <line className="an-plot-axis" x1={PLOT_PAD.left} y1={baseline} x2={PLOT_W - PLOT_PAD.right} y2={baseline} />
      <line className="an-plot-axis" x1={PLOT_PAD.left} y1={PLOT_PAD.top} x2={PLOT_PAD.left} y2={baseline} />
      {plot.ruleX !== null ? (
        <line className="an-plot-rule" x1={px(plot.ruleX)} y1={PLOT_PAD.top} x2={px(plot.ruleX)} y2={baseline} data-plot-rule={String(plot.spec.rule_x)}>
          <title>{`rule at ${plot.spec.x_field} ${plot.spec.rule_x}`}</title>
        </line>
      ) : null}
      {runs.map((run, index) =>
        run.length > 1 ? (
          <path key={index} className="an-plot-path" d={run.map((point, at) => `${at === 0 ? "M" : "L"}${px(point.x)} ${py(point.y as number)}`).join(" ")} data-plot-run={index} />
        ) : null,
      )}
      {plot.points.map((point, index) =>
        point.y === null ? (
          <line key={index} className="an-plot-gap" x1={px(point.x)} y1={baseline - 4} x2={px(point.x)} y2={baseline} data-plot-gap={point.xText}>
            <title>{`${plot.spec.x_title} ${point.xText} · ${PLOT_GAP_TEXT}`}</title>
          </line>
        ) : (
          <circle key={index} className="an-plot-point" cx={px(point.x)} cy={py(point.y)} r={2} data-plot-point={point.xText}>
            <title>{`${plot.spec.x_title} ${point.xText} · ${plot.spec.y_title} ${point.yText}`}</title>
          </circle>
        ),
      )}
      <text className="an-plot-text" x={px(plot.points[0]?.x ?? xMin)} y={PLOT_H - 18} textAnchor="middle">
        {plot.points[0]?.xText}
      </text>
      <text className="an-plot-text" x={px(plot.points[plot.points.length - 1]?.x ?? xMax)} y={PLOT_H - 18} textAnchor="middle">
        {plot.points[plot.points.length - 1]?.xText}
      </text>
      <text className="an-plot-text" x={PLOT_PAD.left + innerW / 2} y={PLOT_H - 4} textAnchor="middle" data-plot-x-title>
        {plot.spec.x_title}
      </text>
      {top ? (
        <text className="an-plot-text" x={PLOT_PAD.left - 4} y={py(yMax) + 3} textAnchor="end">
          {top.yText}
        </text>
      ) : null}
      {bottom && bottom !== top ? (
        <text className="an-plot-text" x={PLOT_PAD.left - 4} y={py(yMin) + 3} textAnchor="end">
          {bottom.yText}
        </text>
      ) : null}
    </svg>
  );
}

/** The plot's text alternative: every point, x and y as the server sent them, a gap named as one. */
function PlotTable({ plot }: { plot: Extract<PlotState, { kind: "drawable" }> }) {
  return (
    <div className="an-artifact-table" data-plot-table>
      <table className="an-table mono">
        <caption className="an-note">{plot.alt}</caption>
        <thead>
          <tr>
            <th scope="col" title={plot.spec.x_title}>{plot.spec.x_field}</th>
            <th scope="col" title={plot.spec.y_title}>{plot.spec.y_field}</th>
          </tr>
        </thead>
        <tbody>
          {plot.points.map((point, index) => (
            <tr key={index}>
              <td>{point.xText}</td>
              <td className={point.y === null ? "an-absent" : undefined}>{point.yText}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `Save lesson` on an analysis: assertion and method; the ref is the analysis (and its binding). */
function AnalysisLessonForm({
  analysis,
  alphaId,
  sessionId,
  receiptReadAt,
  onSaved,
}: {
  analysis: AiNativeAnalysis;
  alphaId: string | null;
  sessionId: string | null;
  receiptReadAt: number | null;
  onSaved: (recordId: string) => void;
}) {
  const [assertion, setAssertion] = useState("");
  const [method, setMethod] = useState("");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const [saving, setSaving] = useState(false);
  const [idempotencyKey] = useState(newClientKey);

  const save = async () => {
    setRefusal(null);
    const built = buildAnalysisLesson({ alphaId, sessionId, analysis, assertion, method, receiptReadAt });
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
        <textarea rows={2} value={assertion} onChange={(event) => setAssertion(event.target.value)} />
      </label>
      <label className="an-lesson-field">
        <span className="an-lbl">method</span>
        <input value={method} onChange={(event) => setMethod(event.target.value)} />
      </label>
      <span className="mono an-note">cites {analysis.analysis_id} · no value recorded · artifact numbers are not evidence metrics · POST /observations</span>
      {blocked ? (
        <div className="an-reason mono" role="alert" data-lesson-blocked>
          {blocked}
        </div>
      ) : null}
      {refusal ? (
        <div className="an-reason mono" role="alert" data-lesson-refusal>
          not saved · {refusal.message}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="submit" className="an-btn primary" disabled={saving} title={saving ? LOCAL_DISABLED_REASON.pending : undefined} aria-busy={saving || undefined}>
          Record observation
        </button>
      </div>
    </form>
  );
}

/**
 * The `approval` interaction (DX-97): the analysis it would run, the estimate
 * and the allowance, verbatim. Each option is sent by its id; the card keeps
 * its state after the answer and never shows a grant before the server's.
 */
export function ApprovalCard({
  interaction,
  affordance,
  onReply,
  onCancel,
  cancelRefusal = null,
  cancelPending = false,
}: {
  interaction: Interaction;
  affordance: ActionAffordance | null;
  onReply: (answers: InteractionAnswer[] | null) => Promise<unknown>;
  /** S12-P4B (QF-SH-13): cancel the open approval card (grants no analysis); offered exactly when the reply is. */
  onCancel?: () => Promise<unknown>;
  cancelRefusal?: AiNativeRefusal | null;
  cancelPending?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false); // S12-P4B
  const [chosen, setChosen] = useState<string[]>([]);
  const open = interaction.status === "AWAITING_USER";
  const approval = interaction.approval;
  const question = interaction.questions[0] ?? null;
  const reason = affordance === null ? "not offered in this session" : affordance.enabled ? null : "this approval can no longer be answered here";
  const closed = open ? null : closedReason(interaction, question ? { [question.id]: chosen } : {});

  const answer = async (optionId: string) => {
    if (!question) return;
    setChosen([optionId]);
    setPending(true);
    try {
      await onReply([{ question_id: question.id, option_ids: [optionId], free_text: null }]);
    } finally {
      setPending(false);
    }
  };

  const controls: RowControl[] = (question?.options ?? []).map((option) => ({
    name: option.label,
    label: option.label,
    variant: option.id === "approve" ? "accent" : "quiet",
    state: !open ? { enabled: false, reason: closed ?? "answered", detail: null } : reason ? { enabled: false, reason, detail: null } : { enabled: true, reason: null, detail: null },
    pending,
    does: option.description ?? option.label,
    actionId: "interactions.reply",
    onClick: () => void answer(option.id),
  }));
  /* S12-P4B (QF-SH-13): Cancel question beside the options, same gate; a cancel grants no analysis. */
  if (onCancel && open) {
    controls.push({
      name: "Cancel question",
      label: "Cancel question",
      variant: "quiet",
      state: reason ? blocked(reason, affordance === null ? "NOT_ENABLED" : reasonKindOf(affordance.reason_code)) : { enabled: true, reason: null, detail: null },
      pending: pending || cancelPending,
      does: CANCEL_QUESTION_DOES,
      actionId: "interactions.reply",
      onClick: () => setConfirmingCancel(true),
    });
  }

  return (
    <div className="an-acard" data-approval={interaction.interaction_id} data-interaction={interaction.interaction_id}>
      <div className="ah">
        <span className="an-chip gold">approval</span>
        <span className="t" title={interaction.title}>
          {interaction.title}
        </span>
        <span className={`an-chip ${open ? "gold" : ""}`.trim()}>{interaction.status}</span>
      </div>
      <div className="ab">
        {question?.prompt ? <span style={{ color: "var(--ink)" }}>{question.prompt}</span> : null}
        {approval ? (
          <>
            <Kv k="analysis" v={`${approval.analysis_kind} · ${approval.request_summary}`} width={104} />
            <Kv
              k="estimate"
              v={`cpu_ms ${approval.estimate.cpu_ms} · wall_ms ${approval.estimate.wall_ms} · memory_bytes ${approval.estimate.memory_bytes} · output_bytes ${approval.estimate.output_bytes}${approval.estimate.bars !== null ? ` · bars ${approval.estimate.bars}` : ""} · before run`}
              title="estimate · from the resource governor · not a receipt"
              width={104}
            />
            <Kv
              k="allowance"
              v={`${approval.allowance.analyses_used} of ${approval.allowance.analyses_limit} analyses used · cpu_ms ${approval.allowance.cpu_ms_used} of ${approval.allowance.cpu_ms_limit}`}
              title="this session's analysis allowance · the server counts it"
              width={104}
            />
          </>
        ) : (
          <Kv k="estimate" v="not published with this approval" absent width={104} />
        )}
        <span className="mono an-note">effect {interaction.effect} · approving runs exactly the analysis described · nothing else</span>
      </div>
      {isExpired(interaction) /* S11-K2 (A: 5.5): an expired approval has no reply controls; it granted nothing */ ? (
        <span className="an-reason mono an-card-reason" data-reason data-closed-reason>
          {closed}
        </span>
      ) : (
        <ActionRow className="af" label={`Answer ${interaction.title}`} trail={controls} reasonClassName="an-card-reason" />
      )}
      {open && onCancel && confirmingCancel ? <CancelConfirm affordance={affordance} pending={cancelPending} onCancel={onCancel} onKeep={() => setConfirmingCancel(false)} /> : null}
      <CancelRefusalLine refusal={cancelRefusal} />
      {!open && interaction.status !== "SUPERSEDED" && interaction.status !== "CANCELLED" && !isExpired(interaction) /* S11-K2 · S12-P4B */ ? <span className="mono an-note an-card-note">recorded · revision {interaction.revision}</span> : null}
    </div>
  );
}
