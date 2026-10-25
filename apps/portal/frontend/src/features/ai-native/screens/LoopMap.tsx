/**
 * AI Native Loop — 00 Loop Map (spec 00; hi-fi `AI Native 00 Loop Map.dc.html`).
 *
 * Understand what AI Native can do and get back to work in progress. Opening
 * this page is a GET: it creates no session, task, alpha, run or preflight
 * (00-A02). Product states, not fixture views:
 *
 *  - `landing` — the three entries and Resume rows from
 *                `aiNativeSessionListV1`, ACL-filtered by the server;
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
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { readDatasetCatalog, catalogFailureState } from "../../../research/datasetClient";
import { foundationApi, toFoundationRefusal } from "../../../research/foundationClient";
import { researchState, type ResearchState } from "../../../research/state";
import { iso } from "../../../research/utcMinute";
import { aiNativeApi, NOT_MODIFIED } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { Session } from "../api/types";
import { StateNotice } from "../shell/StateNotice";
import { AI_NATIVE_READ, AI_NATIVE_START, sessionPath } from "../routes"; // S11-A1: AI_NATIVE_READ
import { countsLine, nextStep, taskChip } from "../state/axes";
import { useSessionList } from "../state/WorkspaceStore";

function hhmm(at: number): string {
  return iso(at).slice(11);
}

export function LoopMap({ actor, workspaceKey }: { actor: string; workspaceKey: string }) {
  const location = useLocation();
  const [capabilityOpen, setCapabilityOpen] = useState(location.hash === "#capability");
  useEffect(() => {
    if (location.hash === "#capability") setCapabilityOpen(true);
  }, [location.hash]);

  const list = useSessionList(actor);
  const [extra, setExtra] = useState<Session[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [moreState, setMoreState] = useState<ResearchState | null>(null);
  const page = list.data?.body ?? null;
  useEffect(() => {
    setExtra([]);
    setCursor(page?.next_cursor ?? null);
  }, [page]);

  const loadMore = async () => {
    if (!cursor) return;
    setMoreState(researchState({ kind: "in-flight", hasAcceptedResponse: true }));
    try {
      const answer = await aiNativeApi.listSessions({ cursor });
      if (answer !== NOT_MODIFIED) {
        setExtra((current) => [...current, ...answer.body.items]);
        setCursor(answer.body.next_cursor);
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
  const coverage = cursor ? "PARTIAL" : "COMPLETE";

  return (
    <div className="an-root an-map" data-screen="00 Loop Map">
      <div className="an-map-head">
        <span className="an-map-title">AI Native Loop</span>
      </div>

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
            <Link to={AI_NATIVE_START} className="an-btn primary" title="navigation.resolve · ai_native_start · nothing is created until the first send">
              Start a conversation
            </Link>
            <span className="mono an-note">opens 01 · composer first</span>
          </span>
        </div>
        <div className="an-card an-entry">
          <span className="an-entry-title">Discuss a run</span>
          <span className="an-entry-text">
            Open 05 Read: pick a session, then a run in its Choose run card; the chat reads that run. The latest run is never picked for you.
          </span>
          <span className="an-entry-foot">
            {/* S11-A1 (sweep): 05 has a cold entry with the session picker and the Choose run card (`ai_native_read`). */}
            <Link to={AI_NATIVE_READ} className="an-btn accent" title="navigation.resolve · ai_native_read · cold entry · pick a session, then a run · nothing is pinned for you" data-discuss-run>
              Discuss a run
            </Link>
            <span className="mono an-note">opens 05 · session picker first</span>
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
              {sessions.map((session) => (
                <ResumeRow key={session.session_id} session={session} />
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

function ResumeRow({ session }: { session: Session }) {
  const task = taskChip(session.task_state);
  return (
    <tr data-session={session.session_id}>
      <td>
        <Link to={sessionPath(session.session_id)} className="an-chip teal">
          01 Start
        </Link>
      </td>
      <td>
        <div style={{ fontSize: 12 }}>{session.title ?? <span className="an-absent">untitled · no title set</span>}</div>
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
        <div className="mono an-note" style={{ paddingTop: 3, fontSize: 10 }} title="counts as the session snapshot shows them at this revision · never recomputed here">
          {countsLine(session.counts)} · snapshot {session.snapshot_revision}
        </div>
      </td>
      <td style={{ fontSize: 12, fontWeight: 500 }}>{nextStep(session)}</td>
      <td className="mono an-note" style={{ whiteSpace: "nowrap", fontSize: 10.5 }}>
        {iso(session.last_activity_at_utc_ms)}
      </td>
      <td>
        <Link
          to={sessionPath(session.session_id)}
          className="mono"
          style={{ fontSize: 10.5, fontWeight: 600 }}
          title="session_id + view context · snapshot + event cursor · no new session"
        >
          Resume →
        </Link>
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
