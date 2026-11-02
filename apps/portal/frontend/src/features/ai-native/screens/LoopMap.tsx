/**
 * AI Native Loop — 00 Loop Map (spec 00; hi-fi `AI Native 00 Loop Map.dc.html`).
 *
 * Understand what AI Native can do and get back to work in progress. Opening
 * this page is a GET: it creates no session, task, alpha, run or preflight
 * (00-A02). Product states, not fixture views:
 *
 *  - `landing` — the three entries and Resume rows from
 *                `aiNativeSessionListV1`, ACL-filtered by the server; the newest
 *                rows also read their session's snapshot and analyses
 *                (S12-P30A: the hi-fi rows are in the snapshot shape);
 *  - `empty`   — no readable session: `empty · not a failure`;
 *  - `errors`  — a failed read is a typed state in its own card; Start a
 *                conversation stays usable (spec 00 §9).
 *
 * The capability card borrows the existing Research reads (Engine Atlas,
 * dataset catalog) through their exported clients, never a copy of them, and
 * keeps engine / alpha / Portal / data facts in separate columns.
 *
 * What this page never does: recompute a row's counts (they are the
 * snapshot's, verbatim), pick a run for the reader, or show a name from a
 * workspace the reader cannot read.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

import { readDatasetCatalog, catalogFailureState } from "../../../research/datasetClient";
import { foundationApi, toFoundationRefusal } from "../../../research/foundationClient";
import { researchState, type ResearchState } from "../../../research/state";
import { iso } from "../../../research/utcMinute";
import { aiNativeApi, NOT_MODIFIED } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { Session } from "../api/types";
import { StateNotice } from "../shell/StateNotice";
import { countsLine, nextStep, RESUME_ROW_READS, resumeName, resumeRows, taskChip } from "../state/axes";
import { useResumeRead } from "../state/resumeFacts"; // S12-P30A (walk-through #24)
import { storedViewContext, useSessionList } from "../state/WorkspaceStore";
// S12-P4A: every 00 navigation goes through navigation.resolve (ResolveLink); Discuss a run picks a run first (QF-00-03).
import { ResolveLink } from "../shell/LibraryDialog";
import { useResolveNavigation } from "../state/navigation";
import { ChooseRunCard } from "./ChooseRunCard";
// S12-P4B (QF-00-07): the reader's own counts from loop/summary (typed absence, never 0 from null).
import { loopCount, loopCountText, loopSummaryEmpty, useLoopSummary, type LoopCount } from "../state/loopSummary";
import type { AiNativeLoopSummary } from "../api/types";
// S12-P4B (QF-BE-12): Settings, and the landing preference applied once per module entry at the Loop Map.
import { SettingsButton } from "../shell/PreferencesDialog";
import { useOptionalPreferences } from "../state/preferences";

/** S12-P4A (QF-00-03): the state 00 hands to 01 when the reader picked a run to discuss (a request input of the first Send). */
export interface DiscussRunState {
  discuss_run_ref: string;
}
export const DISCUSS_RUN_DOES = "pick a run from the Run Library list (your readable runs only) · it is pinned to the session the first Send creates · nothing is created now";
export const DISCUSS_PICK_LABEL = "Discuss";

function hhmm(at: number): string {
  return iso(at).slice(11);
}

export function LoopMap({ actor, workspaceKey }: { actor: string; workspaceKey: string }) {
  const location = useLocation();
  const go = useResolveNavigation(); // S12-P4A
  const [discussOpen, setDiscussOpen] = useState(false);
  const [discussRefusal, setDiscussRefusal] = useState<string | null>(null);
  const [capabilityOpen, setCapabilityOpen] = useState(location.hash === "#capability");
  useEffect(() => {
    if (location.hash === "#capability") setCapabilityOpen(true);
  }, [location.hash]);

  const list = useSessionList(actor);
  const [extra, setExtra] = useState<Session[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [moreState, setMoreState] = useState<ResearchState | null>(null);
  const page = list.data?.body ?? null;
  const [lastCoverage, setLastCoverage] = useState<"COMPLETE" | "PARTIAL" | null>(null);
  useEffect(() => {
    setExtra([]);
    setCursor(page?.next_cursor ?? null);
    setLastCoverage(page?.coverage ?? null);
  }, [page]);

  const loadMore = async () => {
    if (!cursor) return;
    setMoreState(researchState({ kind: "in-flight", hasAcceptedResponse: true }));
    try {
      const answer = await aiNativeApi.listSessions({ cursor });
      if (answer !== NOT_MODIFIED) {
        setExtra((current) => [...current, ...answer.body.items]);
        setCursor(answer.body.next_cursor);
        setLastCoverage(answer.body.coverage); // S12-P4A (QF-00-06): the server's coverage, not a guess from the cursor
      }
      setMoreState(null);
    } catch (error) {
      setMoreState(aiNativeRefusalState(toAiNativeRefusal(error), true));
    }
  };

  const refusal = list.error ? toAiNativeRefusal(list.error) : null;
  const listState: ResearchState = refusal
    ? aiNativeRefusalState(refusal)
    : page === null
      ? researchState({ kind: "in-flight", hasAcceptedResponse: false })
      : researchState({ kind: "ok", rowCount: page.items.length });
  const sessions = page ? [...page.items, ...extra] : [];
  const coverage = lastCoverage ?? "NOT_PUBLISHED";

  /* S12-P4B (QF-BE-12): `layout.landing = LAST_SESSION` opens the newest readable session once, when this mount began here
     (never on an in-module return to the Loop Map); with no session the Loop Map stays and says so. */
  const preferenceStore = useOptionalPreferences();
  const landingPreference = preferenceStore?.preferences?.values.layout.landing ?? null;
  const [landingNote, setLandingNote] = useState<string | null>(null);
  const landingDecided = useRef(false);
  useEffect(() => {
    if (landingDecided.current || preferenceStore === null) return;
    if (preferenceStore.loading) return;
    if (landingPreference !== "LAST_SESSION") {
      if (preferenceStore.preferences !== null || preferenceStore.refusal !== null) {
        landingDecided.current = true;
        preferenceStore.consumeLanding();
      }
      return;
    }
    if (page === null && !list.error) return;
    landingDecided.current = true;
    if (!preferenceStore.consumeLanding()) return;
    const newest = page?.items[0] ?? null;
    if (newest === null) {
      setLandingNote("landing · last session · no readable session yet · the Loop Map is shown");
      return;
    }
    void go("ai_native_session", newest.session_id).then((outcome) => {
      if (outcome.kind === "refused") setLandingNote(`landing · last session · not opened · ${outcome.reason}`);
    });
  }, [go, landingPreference, list.error, page, preferenceStore]);

  return (
    <div className="an-root an-map" data-screen="00 Loop Map">
      <div className="an-map-head">
        <span className="an-map-title">AI Native Loop</span>
        <span style={{ flex: 1 }} />
        <SettingsButton />
      </div>
      {landingNote ? (
        <span className="mono an-note" role="status" data-landing-note>
          {landingNote}
        </span>
      ) : null}

      <div>
        <div className="an-map-lead">
          Ask first, pick up work in progress, or open a run to discuss. Opening this page creates nothing.
        </div>
        <div className="mono an-note" style={{ marginTop: 4 }}>
          evidence only from QuantBT runs
        </div>
      </div>

      <div className="an-entries">
        <div className="an-card an-entry">
          <span className="an-entry-title">Start a conversation</span>
          <span className="an-entry-text">
            Ask from a question, data, a paper, a source or a run. No alpha, data or run is needed; the session starts when you send.
          </span>
          <span className="an-entry-foot">
            <ResolveLink target="ai_native_start" targetRef={null} className="an-btn primary" title="navigation.resolve · ai_native_start · nothing is created until the first send">
              Start a conversation
            </ResolveLink>
            <span className="mono an-note">opens 01 · composer first</span>
          </span>
        </div>
        <div className="an-card an-entry">
          <span className="an-entry-title">Discuss a run</span>
          <span className="an-entry-text">
            Open 05 Read: pick a session, then a run in its Choose run card; the chat reads that run. The latest run is never picked for you.
          </span>
          <span className="an-entry-foot">
            {/* S12-P4A (QF-00-03): pick a run here (the server's ACL-filtered run list); 01 opens with it as the first Send's RUN ref. */}
            <button type="button" className="an-btn accent" aria-expanded={discussOpen} aria-controls="an-discuss-run" title={DISCUSS_RUN_DOES} data-discuss-run onClick={() => setDiscussOpen((open) => !open)}>
              Discuss a run
            </button>
            {/* S11-A1: 05 cold entry (session picker, then the Choose run card) stays one click away. */}
            <ResolveLink target="ai_native_read" targetRef={null} className="an-btn quiet" title="navigation.resolve · ai_native_read · cold entry · pick a session, then a run · nothing is pinned for you" data-discuss-read>
              Open 05 Read
            </ResolveLink>
            <span className="mono an-note">pick a run · then 01 · or 05 with a session</span>
          </span>
        </div>
        <div className="an-card an-entry">
          <span className="an-entry-title">Explore capabilities</span>
          <span className="an-entry-text">
            What the engine supports, what an alpha may declare, what the Portal admits, and which data can be read for analysis.
          </span>
          <span className="an-entry-foot">
            <button
              type="button"
              className="an-btn accent"
              aria-expanded={capabilityOpen}
              aria-controls="an-capability"
              onClick={() => setCapabilityOpen((open) => !open)}
            >
              Explore capabilities
            </button>
            <span className="mono an-note">read-only</span>
          </span>
        </div>
      </div>

      <LoopSummaryCard actor={actor} workspaceKey={workspaceKey} />

      {discussOpen ? (
        <div id="an-discuss-run" data-discuss-picker>
          <ChooseRunCard
            workspaceId={null}
            pinnedRunId={null}
            pinBlockedReason={null}
            pending={false}
            pinLabel={DISCUSS_PICK_LABEL}
            onPin={(runId) => {
              setDiscussRefusal(null);
              const state: DiscussRunState = { discuss_run_ref: runId };
              void go("ai_native_start", null, { state }).then((outcome) => {
                if (outcome.kind === "refused") setDiscussRefusal(outcome.reason);
              });
            }}
          />
          {discussRefusal ? (
            <span className="an-reason mono" role="alert" data-reason>
              Discuss · not opened · {discussRefusal}
            </span>
          ) : null}
        </div>
      ) : null}

      {capabilityOpen ? <CapabilityCard actor={actor} workspaceKey={workspaceKey} /> : null}

      <div className="an-card" style={{ overflow: "hidden" }} data-resume>
        <div className="an-card-head">
          <span className="an-card-title">Resume</span>
          {page ? (
            <span className="mono an-note" title="readable sessions only · other workspaces never show names">
              {sessions.length > 0 ? `${sessions.length} readable sessions` : "no readable sessions"} · coverage {coverage} · as_of {hhmm(page.as_of_utc_ms)}
            </span>
          ) : null}
        </div>
        {listState.state === "available" ? (
          <table className="an-table">
            <thead>
              <tr>
                <th style={{ width: 96 }}>focus</th>
                <th style={{ width: 250 }}>session</th>
                <th>what runs · what happened</th>
                <th style={{ width: 190 }}>next valid step</th>
                <th style={{ width: 130 }}>as_of</th>
                <th style={{ width: 90 }}>
                  <span className="an-sr">open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((session, index) => (
                <ResumeRow key={session.session_id} session={session} actor={actor} workspaceKey={workspaceKey} readFacts={index < RESUME_ROW_READS} />
              ))}
            </tbody>
          </table>
        ) : listState.state === "empty" ? (
          <div className="an-empty-row">
            <span className="an-chip grey">empty · not a failure</span>
            <span style={{ fontSize: 12 }}>No research in this workspace yet. Start a conversation; nothing is created until you send.</span>
          </div>
        ) : (
          <div style={{ padding: 10 }}>
            <StateNotice
              title="Sessions"
              state={listState}
              recovery={
                <button type="button" className="an-btn" onClick={() => void list.refetch()}>
                  Read again
                </button>
              }
            />
          </div>
        )}
        {cursor && listState.state === "available" ? (
          <div className="an-empty-row">
            <span className="mono an-note">coverage PARTIAL · more sessions exist</span>
            <button type="button" className="an-btn" onClick={() => void loadMore()}>
              Show more
            </button>
            {moreState ? <StateNotice title="More sessions" state={moreState} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// S12-P4B (QF-00-07)
export const LOOP_SCOPE_NOTE = "your own sessions, jobs and cards only · never a workspace total";
/** S12-P30A (walk-through #24): `attention.needs_action` as the server defines it, so its 0 is not read as "nothing to do". */
export const NEEDS_ACTION_NOTE = "needs action · open questions and suggestions, and runs with an unknown outcome · a draft or plan in progress shows on its Resume row";
/** S12-P30A: Resume rows past `RESUME_ROW_READS`. */
export const RESUME_NOT_READ = "draft, plan and analyses not read here · open the session";
export const RESUME_READING = "reading draft, plan and analyses…";
export const RESUME_READING_NAME = "reading the session…";

function CountCell({ label, count, title }: { label: string; count: LoopCount; title?: string }) {
  return (
    <span className="an-loop-count" data-loop-count={label} data-count-kind={count.kind} title={title}>
      <span className="an-lbl">{label}</span>
      <span className={`mono ${count.kind === "absent" ? "an-absent" : ""}`.trim()}>{loopCountText(count)}</span>
    </span>
  );
}

/** Jobs / approvals / attention of the reader's own rows (loop/summary); loading, empty, unavailable and denied are each their own state. */
function LoopSummaryCard({ actor, workspaceKey }: { actor: string; workspaceKey: string }) {
  const query = useLoopSummary(actor, workspaceKey);
  const summary: AiNativeLoopSummary | null = query.data?.body ?? null;
  const refusal = query.error ? toAiNativeRefusal(query.error) : null;
  const state: ResearchState | null = refusal ? aiNativeRefusalState(refusal) : summary === null ? researchState({ kind: "in-flight", hasAcceptedResponse: false }) : null;
  return (
    <div className="an-card" style={{ overflow: "hidden" }} data-loop-summary data-loop-state={refusal ? refusal.state : summary === null ? "loading" : loopSummaryEmpty(summary) ? "empty" : "available"}>
      <div className="an-card-head">
        <span className="an-card-title">Your work</span>
        {summary ? (
          <span className="mono an-note" title={LOOP_SCOPE_NOTE}>
            scope {summary.scope} · {LOOP_SCOPE_NOTE} · as_of {hhmm(summary.as_of_utc_ms)}
          </span>
        ) : null}
      </div>
      {state ? (
        <div style={{ padding: 10 }}>
          <StateNotice
            title="Loop counts"
            state={state}
            recovery={
              refusal && refusal.mayRetry ? (
                <button type="button" className="an-btn" onClick={() => void query.refetch()}>
                  Read again
                </button>
              ) : undefined
            }
          />
        </div>
      ) : summary ? (
        <div className="an-loop-counts">
          <div className="an-loop-group" role="group" aria-label="Sessions">
            <CountCell label="sessions" count={loopCount(summary.sessions.total, null, summary)} title="sessions you own in this workspace" />
            <CountCell label="active" count={loopCount(summary.sessions.active, null, summary)} />
          </div>
          <div className="an-loop-group" role="group" aria-label="Running jobs">
            <CountCell label="analyses running" count={loopCount(summary.jobs.analyses, "jobs.analyses", summary)} />
            <CountCell label="previews running" count={loopCount(summary.jobs.previews, "jobs.previews", summary)} />
            <CountCell label="experiment nodes in flight" count={loopCount(summary.jobs.experiment_nodes, "jobs.experiment_nodes", summary)} />
            <CountCell
              label="of them unobserved"
              count={loopCount(summary.jobs.experiment_nodes_unobserved, "jobs.experiment_nodes", summary)}
              title="admitted with no run-status observation yet · terminality unknown"
            />
          </div>
          <div className="an-loop-group" role="group" aria-label="Approvals">
            <CountCell label="analysis approvals" count={loopCount(summary.approvals.analysis_approvals, null, summary)} title="approval cards waiting for your answer" />
            <CountCell label="plans ready to approve" count={loopCount(summary.approvals.plans_ready, "approvals.plans_ready", summary)} />
          </div>
          <div className="an-loop-group" role="group" aria-label="Attention">
            <CountCell label="failed" count={loopCount(summary.attention.failed, null, summary)} />
            <CountCell label="expired" count={loopCount(summary.attention.expired, null, summary)} />
            <CountCell label="needs action" count={loopCount(summary.attention.needs_action, null, summary)} />
            {summary.absent.some((entry) => entry.part === "attention.experiments") ? (
              <span className="mono an-note" data-loop-absent="attention.experiments">
                experiment items not counted · {summary.absent.find((entry) => entry.part === "attention.experiments")?.reason_code}
              </span>
            ) : null}
            <span className="mono an-note" data-loop-note="needs-action">
              {NEEDS_ACTION_NOTE}
            </span>
          </div>
          {loopSummaryEmpty(summary) ? (
            <div className="an-empty-row" style={{ gridColumn: "1 / -1" }}>
              <span className="an-chip grey">empty · nothing waiting</span>
              <span className="mono an-note">no running job, approval or attention item of yours right now</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
// end S12-P4B

function ResumeRow({ session, actor, workspaceKey, readFacts }: { session: Session; actor: string; workspaceKey: string; /** S12-P30A: within `RESUME_ROW_READS`. */ readFacts: boolean }) {
  const task = taskChip(session.task_state);
  // S12-P30A (walk-through #23, #24): the session's own draft, plan and analyses; a row keeps its list facts whatever these reads answer.
  const read = useResumeRead(actor, workspaceKey, session.session_id, readFacts, session.snapshot_revision);
  const facts = read.kind === "read" ? read.facts : null;
  const name = session.title ?? resumeName(facts?.snapshot ?? null);
  /* S12-P4A (QF-00-05): Resume carries the view context this tab already used for the session (its persisted node / selection), if any. */
  const viewContext = storedViewContext(actor, session.session_id);
  const resumeState = viewContext ? { view_context_id: viewContext } : undefined;
  return (
    <tr data-session={session.session_id}>
      <td>
        <ResolveLink target="ai_native_session" targetRef={session.session_id} state={resumeState} className="an-chip teal">
          01 Start
        </ResolveLink>
      </td>
      <td>
        <div style={{ fontSize: 12 }} data-resume-name>
          {name ?? <span className="an-absent">{read.kind === "reading" ? RESUME_READING_NAME : "untitled · no title set"}</span>}
        </div>
        <div className="mono an-note" style={{ marginTop: 2, fontSize: 10 }}>
          {session.session_id} · {session.mode} · {session.status}
        </div>
      </td>
      <td>
        <div className="an-loop">
          <span className="mono k">{task.label}</span>
          <span className={`an-chip ${task.tone}`} title={task.title}>
            {task.value}
          </span>
        </div>
        {facts
          ? resumeRows(facts).map((row) => (
              <div key={row.k} className="an-loop" data-resume-row={row.k}>
                <span className="mono k">{row.k}</span>
                <span className={`an-chip ${row.tone}`} title={row.title}>
                  {row.value}
                </span>
                {row.note ? <span className="mono an-note">{row.note}</span> : null}
              </div>
            ))
          : null}
        {read.kind === "reading" ? (
          <div className="mono an-note" data-resume-reading>
            {RESUME_READING}
          </div>
        ) : read.kind === "not_read" ? (
          <div className="mono an-note" data-resume-unread>
            {RESUME_NOT_READ}
          </div>
        ) : read.kind === "refused" ? (
          <div className="mono an-note" data-resume-unread>
            draft, plan and analyses not read · {read.reason}
          </div>
        ) : null}
        <div className="mono an-note" style={{ paddingTop: 3, fontSize: 10 }} title="counts as the session snapshot shows them at this revision · never recomputed here">
          {countsLine(session.counts)} · snapshot {session.snapshot_revision}
        </div>
      </td>
      <td style={{ fontSize: 12, fontWeight: 500 }}>{nextStep(session, facts?.snapshot?.axes ?? null)}</td>
      <td className="mono an-note" style={{ whiteSpace: "nowrap", fontSize: 10.5 }}>
        {iso(session.last_activity_at_utc_ms)}
      </td>
      <td>
        <ResolveLink
          target="ai_native_session"
          targetRef={session.session_id}
          state={resumeState}
          className="mono"
          style={{ fontSize: 10.5, fontWeight: 600 }}
          title={`session_id + view context${viewContext ? ` ${viewContext}` : " · a new one for this tab"} · snapshot + event cursor · no new session`}
          data-resume-view={viewContext ?? "new"}
        >
          Resume →
        </ResolveLink>
      </td>
    </tr>
  );
}

function CapabilityCard({ actor, workspaceKey }: { actor: string; workspaceKey: string }) {
  const atlas = useQuery({
    queryKey: aiNativeKeys.capability(actor, workspaceKey, "atlas"),
    queryFn: ({ signal }) => foundationApi.atlas({}, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const datasets = useQuery({
    queryKey: aiNativeKeys.capability(actor, workspaceKey, "datasets"),
    queryFn: ({ signal }) => readDatasetCatalog(undefined, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const atlasRefusal = atlas.error ? toFoundationRefusal(atlas.error) : null;
  const atlasState: ResearchState = atlasRefusal
    ? { state: atlasRefusal.state, reason: atlasRefusal.message, detail: atlasRefusal.detail ?? null, mayRetry: atlasRefusal.mayRetry, retainsContent: false }
    : atlas.data
      ? researchState({ kind: "ok", rowCount: 1 })
      : researchState({ kind: "in-flight", hasAcceptedResponse: false });
  const datasetState: ResearchState = datasets.error
    ? catalogFailureState(datasets.error)
    : datasets.data
      ? researchState({ kind: "ok", rowCount: Math.max(datasets.data.datasets.length, 1) })
      : researchState({ kind: "in-flight", hasAcceptedResponse: false });
  const current = atlas.data && atlas.data.selected_release_kind === "CURRENT" ? atlas.data.atlas : null;

  return (
    <div className="an-card" id="an-capability" data-capability style={{ overflow: "hidden" }}>
      <div className="an-card-head">
        <span className="an-card-title">Engine has · Alpha declares · Portal admits · Data read</span>
      </div>
      <div className="an-capability">
        <div className="an-capability-cell">
          <span className="an-lbl">Engine has</span>
          <ResolveLink target="engine_atlas" targetRef={null} className="an-btn quiet mono an-drawer-link" aria-label="open the Engine Atlas" title="opens the QuantBT Engine Atlas · read-only" style={{ alignSelf: "flex-start" }} data-capability-atlas>
            open ›
          </ResolveLink>
          {current ? (
            <>
              <span className="mono" style={{ fontSize: 11 }}>
                {current.current_release.release_id} · manifest {current.manifest_revision}
              </span>
              <span className={`an-chip ${current.current_release.verified ? "green" : "gold"}`} style={{ alignSelf: "flex-start" }}>
                {current.current_release.verified ? "verified" : "not verified"}
              </span>
              {current.routes.map((route) => (
                <span key={route.route_id} className="mono an-note">
                  {route.route_id}
                  {route.status_word ? ` · ${route.status_word}` : ""}
                </span>
              ))}
            </>
          ) : (
            <StateNotice title="Engine Atlas" state={atlasState} recovery={<button type="button" className="an-btn" onClick={() => void atlas.refetch()}>Read again</button>} />
          )}
        </div>
        <div className="an-capability-cell">
          <span className="an-lbl">Alpha declares</span>
          <span className="mono" style={{ fontSize: 11 }}>
            research.alpha-source.v1
          </span>
          <span className="mono an-absent" style={{ fontSize: 10.5 }}>
            contract limits not read on this page · NOT_PUBLISHED here
          </span>
        </div>
        <div className="an-capability-cell">
          <span className="an-lbl">Portal admits</span>
          <span className="mono an-absent" style={{ fontSize: 10.5 }}>
            admission is answered per run by preflight · PROFILE_NOT_OPENED until an alpha is pinned
          </span>
        </div>
        <div className="an-capability-cell">
          <span className="an-lbl">Data read</span>
          {datasets.data && datasetState.state === "available" ? (
            datasets.data.datasets.map((dataset) => (
              <span key={dataset.dataset_id} className="mono" style={{ fontSize: 10.5 }}>
                {dataset.dataset_id} · {dataset.availability} · {dataset.timeframes.join(" · ")}
              </span>
            ))
          ) : (
            <StateNotice title="Dataset catalog" state={datasetState} />
          )}
          <span className="mono an-note">no alpha and no run needed to read</span>
        </div>
      </div>
      <div className="an-line rule">
        A closed cell means not opened yet; admission answers with a typed reason. Reading data for analysis and running an imported alpha on it are two separate facts.
      </div>
    </div>
  );
}
