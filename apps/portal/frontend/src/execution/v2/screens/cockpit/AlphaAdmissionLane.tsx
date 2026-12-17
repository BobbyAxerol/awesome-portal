/**
 * Alpha Admission Letters Lane — mounted inside the Approval Inbox (`?view=alpha-admissions`).
 *
 * Lets Bobby and Stan inspect pending researcher admission letters, review the AST-verified
 * technical checklist + append-only lifecycle audit trail, accept & activate DRAFT profiles,
 * reject profiles with mandatory rationale, and archive or retire declared alpha versions.
 * Non-reviewers see a read-only view of letters visible in their workspace.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  alphaAdmissionApi,
  type AlphaAdmissionLetterDto,
  type AlphaAdmissionLetterStatus,
  type AlphaAdmissionPort,
  type ResearchAlphaAdmissionInboxResponse,
} from "../../../../research/alphaAdmissionClient";
import { PanelSkeleton, PanelState } from "../../../components/states";
import { Flag } from "../../Flag";
import type { FlagKind } from "../../flagKinds";

type StatusFilter = "ALL" | AlphaAdmissionLetterStatus;

const FILTERS: readonly { id: StatusFilter; label: string }[] = [
  { id: "PENDING", label: "Pending" },
  { id: "ACCEPTED", label: "Accepted" },
  { id: "REJECTED", label: "Rejected" },
  { id: "WITHDRAWN", label: "Withdrawn" },
  { id: "ALL", label: "All" },
];

function flagForStatus(status: AlphaAdmissionLetterStatus): { kind: FlagKind; label: string } {
  switch (status) {
    case "PENDING":
      return { kind: "pending", label: "Pending" };
    case "ACCEPTED":
      return { kind: "ok", label: "Accepted" };
    case "REJECTED":
      return { kind: "rejected", label: "Rejected" };
    case "WITHDRAWN":
      return { kind: "neutral", label: "Withdrawn" };
  }
}

function flagForLifecycle(state: AlphaAdmissionLetterDto["version_lifecycle_state"]): FlagKind {
  switch (state) {
    case "ACTIVE":
      return "ok";
    case "DRAFT":
      return "pending";
    case "ARCHIVED":
    case "RETIRED":
      return "paused";
    default:
      return "neutral";
  }
}

function formatTs(utcMs: number | null): string {
  if (utcMs === null || !Number.isFinite(utcMs)) return "Not recorded";
  return new Date(utcMs).toISOString().replace(/\.\d{3}Z$/, "Z").replace("T", " ");
}

export interface AlphaAdmissionLaneProps {
  onBack?: () => void;
  api?: AlphaAdmissionPort;
}

export function AlphaAdmissionLane({ onBack, api = alphaAdmissionApi }: AlphaAdmissionLaneProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inbox, setInbox] = useState<ResearchAlphaAdmissionInboxResponse | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [decisionNote, setDecisionNote] = useState("");
  const [lifecycleNote, setLifecycleNote] = useState("");
  const [busyAction, setBusyAction] = useState<"accept" | "reject" | "archive" | "retire" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setStatus((prev) => (prev === "ready" && inbox !== null ? "ready" : "loading"));
    setErrorMsg(null);
    try {
      const data = await api.listLetters({ limit: 100 });
      setInbox(data);
      setStatus("ready");
      setSelectedId((prev) => {
        if (prev && data.letters.some((l) => l.letter_id === prev)) return prev;
        const firstPending = data.letters.find((l) => l.status === "PENDING");
        return firstPending?.letter_id ?? data.letters[0]?.letter_id ?? null;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load Alpha Admission Letters.");
      setStatus("error");
    }
  }, [api, inbox]);

  useEffect(() => {
    void reload();
    // Load once on mount or when api client reference changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const counts = useMemo(() => {
    const letters = inbox?.letters ?? [];
    return {
      ALL: letters.length,
      PENDING: letters.filter((l) => l.status === "PENDING").length,
      ACCEPTED: letters.filter((l) => l.status === "ACCEPTED").length,
      REJECTED: letters.filter((l) => l.status === "REJECTED").length,
      WITHDRAWN: letters.filter((l) => l.status === "WITHDRAWN").length,
    };
  }, [inbox]);

  const visibleLetters = useMemo(() => {
    const letters = inbox?.letters ?? [];
    if (filter === "ALL") return letters;
    return letters.filter((l) => l.status === filter);
  }, [inbox, filter]);

  const selected = useMemo(() => {
    if (!inbox) return null;
    if (selectedId) {
      const match = visibleLetters.find((l) => l.letter_id === selectedId) ?? inbox.letters.find((l) => l.letter_id === selectedId);
      if (match) return match;
    }
    return visibleLetters[0] ?? null;
  }, [inbox, visibleLetters, selectedId]);

  const versionEvents = useMemo(() => {
    if (!inbox || !selected) return [];
    return inbox.audit_events.filter((ev) => ev.version_id === selected.version_id);
  }, [inbox, selected]);

  const reviewerAuthority = inbox?.reviewer_authority === true;
  const trimmedDecisionNote = decisionNote.trim();
  const trimmedLifecycleNote = lifecycleNote.trim();
  const canReject = trimmedDecisionNote.length >= 4 && busyAction === null;
  const canAccept = (trimmedDecisionNote.length === 0 || trimmedDecisionNote.length >= 4) && busyAction === null;
  const canLifecycleMutate = trimmedLifecycleNote.length >= 4 && busyAction === null;

  async function handleAccept() {
    if (!selected || !canAccept) return;
    setBusyAction("accept");
    setActionError(null);
    setActionFeedback(null);
    try {
      const res = await api.acceptLetter(selected.letter_id, trimmedDecisionNote || undefined);
      setActionFeedback(`Accepted ${res.letter.alpha_id} (${res.letter.version_label}) — lifecycle ${res.letter.version_lifecycle_state}.`);
      setDecisionNote("");
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to accept admission letter.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReject() {
    if (!selected || !canReject) return;
    setBusyAction("reject");
    setActionError(null);
    setActionFeedback(null);
    try {
      const res = await api.rejectLetter(selected.letter_id, trimmedDecisionNote);
      setActionFeedback(`Rejected admission letter ${res.letter.letter_id} with rationale recorded.`);
      setDecisionNote("");
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to reject admission letter.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleLifecycle(kind: "archive" | "retire") {
    if (!selected || !canLifecycleMutate) return;
    setBusyAction(kind);
    setActionError(null);
    setActionFeedback(null);
    try {
      const res =
        kind === "archive"
          ? await api.archiveVersion(selected.version_id, trimmedLifecycleNote)
          : await api.retireVersion(selected.version_id, trimmedLifecycleNote);
      setActionFeedback(`Transitioned ${res.alpha_id} version ${res.alpha_version_id} to ${res.lifecycle_state}.`);
      setLifecycleNote("");
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to ${kind} alpha version.`);
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="exec-ck-adm" data-screen="alpha-admission-lane">
      <div className="exec-ck-panel">
        <div className="exec-ck-adm-bar">
          <div className="exec-ck-adm-headleft">
            <h2 className="exec-ck-h">Alpha Admission Letters</h2>
            <Flag
              kind={reviewerAuthority ? "approval" : "neutral"}
              label={reviewerAuthority ? "Bobby / Stan Reviewer Authority" : "Researcher Read-Only View"}
              size="sm"
            />
            <Flag
              kind={inbox?.approval_gate_enabled ? "ok" : "stale"}
              label={inbox?.approval_gate_enabled ? "Admission Gate Active" : "Gate Standby"}
              size="sm"
            />
          </div>
          <div className="exec-ck-adm-actions">
            <button
              type="button"
              className="exec-ck-btn"
              onClick={() => void reload()}
              disabled={status === "loading" || busyAction !== null}
              title={status === "loading" ? "Refreshing Alpha Admission Letters…" : busyAction !== null ? "Waiting for current decision to finish." : "Refresh Alpha Admission Letters"}
            >
              Refresh
            </button>
            {onBack ? (
              <button type="button" className="exec-ck-btn" onClick={onBack}>
                ← Gate queue
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {status === "loading" && inbox === null ? (
        <PanelSkeleton label="Reading Alpha Admission Letters" />
      ) : status === "error" && inbox === null ? (
        <PanelState status="unavailable" title="Admission letters not read" reason={errorMsg ?? "Read failed."} />
      ) : (
        <div className="exec-ck">
          <section className="exec-ck-panel exec-ck-q" aria-label="Admission Letter Queue">
            <div className="exec-ck-ph">
              <h3 className="exec-ck-pt">Letters queue</h3>
              <span className="exec-ck-pr">{counts.PENDING} pending</span>
            </div>
            <div className="exec-ck-lanes" role="group" aria-label="Filter letters by status">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="exec-ck-chip"
                  aria-pressed={filter === item.id}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label} ({counts[item.id]})
                </button>
              ))}
            </div>
            {visibleLetters.length === 0 ? (
              <div className="exec-ck-pad">
                <p className="exec-ck-note">No alpha admission letters match this filter.</p>
              </div>
            ) : (
              <ul className="exec-ck-list">
                {visibleLetters.map((letter) => {
                  const statusFlag = flagForStatus(letter.status);
                  const current = selected?.letter_id === letter.letter_id;
                  return (
                    <li key={letter.letter_id}>
                      <button
                        type="button"
                        className="exec-ck-qi"
                        aria-current={current ? "true" : undefined}
                        onClick={() => {
                          setSelectedId(letter.letter_id);
                          setActionError(null);
                          setActionFeedback(null);
                        }}
                      >
                        <div className="exec-ck-qt">
                          <b>{letter.alpha_name}</b>
                        </div>
                        <div className="exec-ck-qm">
                          {letter.alpha_id} · {letter.version_label} · @{letter.requested_by_username}
                        </div>
                        <div className="exec-ck-qf">
                          <Flag kind={statusFlag.kind} label={statusFlag.label} size="sm" />
                          <Flag kind={flagForLifecycle(letter.version_lifecycle_state)} label={letter.version_lifecycle_state} size="sm" />
                        </div>
                        <div className="exec-ck-note">
                          {letter.workspace_name ?? letter.workspace_id} · {formatTs(letter.created_at_utc_ms)}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="exec-ck-foot">
              <span>{visibleLetters.length} shown of {inbox?.letters.length ?? 0}</span>
            </div>
          </section>

          <section className="exec-ck-main" aria-label="Technical Review and Audit">
            {selected === null ? (
              <div className="exec-ck-panel exec-ck-pad">
                <p className="exec-ck-note">Select an admission letter to inspect its AST technical checklist and audit trail.</p>
              </div>
            ) : (
              <>
                <div className="exec-ck-panel">
                  <div className="exec-ck-ph">
                    <h3 className="exec-ck-pt">Admission dossier</h3>
                    <span className="exec-ck-pr">{selected.letter_id}</span>
                  </div>
                  <div className="exec-ck-bd">
                    <div className="exec-ck-titleline">
                      <h3 className="exec-ck-h">{selected.alpha_name}</h3>
                      <Flag kind={flagForStatus(selected.status).kind} label={flagForStatus(selected.status).label} />
                      <Flag kind={flagForLifecycle(selected.version_lifecycle_state)} label={selected.version_lifecycle_state} />
                    </div>
                    <div className="exec-ck-meta">
                      <span>alpha: {selected.alpha_id}</span>
                      <span>version: {selected.version_label}</span>
                      <span>requester: @{selected.requested_by_username}</span>
                      <span>workspace: {selected.workspace_name ?? selected.workspace_id}</span>
                    </div>
                    <div className="exec-ck-verdict" data-tone={selected.status === "ACCEPTED" ? "ok" : selected.status === "REJECTED" ? "bad" : "warn"}>
                      <p className="exec-ck-vh">Researcher submission summary</p>
                      <p className="exec-ck-note">{selected.request_summary}</p>
                    </div>
                    {selected.decided_by_username || selected.decision_note ? (
                      <div className="exec-ck-verdict" data-tone={selected.status === "ACCEPTED" ? "ok" : "bad"}>
                        <p className="exec-ck-vh">
                          Reviewer decision {selected.decided_by_username ? `by @${selected.decided_by_username}` : ""} ({formatTs(selected.decided_at_utc_ms)})
                        </p>
                        <p className="exec-ck-note">{selected.decision_note ?? "Approved without additional note."}</p>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="exec-ck-panel">
                  <div className="exec-ck-ph">
                    <h3 className="exec-ck-pt">AST Technical Checklist</h3>
                    <span className="exec-ck-pr">{selected.technical_checklist.source_digest_prefix}</span>
                  </div>
                  <table className="exec-ck-kv">
                    <tbody>
                      <tr>
                        <th scope="row">Entrypoint</th>
                        <td className="exec-ck-id">{selected.technical_checklist.entrypoint}</td>
                      </tr>
                      <tr>
                        <th scope="row">Contract schema</th>
                        <td className="exec-ck-id">{selected.technical_checklist.schema_version}</td>
                      </tr>
                      <tr>
                        <th scope="row">Timeframes</th>
                        <td>{selected.technical_checklist.declared_timeframes.join(", ") || "None declared"}</td>
                      </tr>
                      <tr>
                        <th scope="row">Required columns</th>
                        <td>{selected.technical_checklist.required_columns.join(", ") || "None declared"}</td>
                      </tr>
                      <tr>
                        <th scope="row">Warmup / parameters</th>
                        <td>
                          {selected.technical_checklist.warmup_bars !== null ? `${selected.technical_checklist.warmup_bars} bars` : "Unspecified warmup"} · {selected.technical_checklist.parameter_count} params
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Detected AST classes</th>
                        <td className="exec-ck-id">
                          {selected.technical_checklist.ast_classes.length > 0
                            ? selected.technical_checklist.ast_classes.join(", ")
                            : "None declared (stateless entrypoint)"}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="exec-ck-panel">
                  <div className="exec-ck-ph">
                    <h3 className="exec-ck-pt">Immutable Lifecycle Audit Trail</h3>
                    <span className="exec-ck-pr">{versionEvents.length} events</span>
                  </div>
                  {versionEvents.length === 0 ? (
                    <div className="exec-ck-pad">
                      <p className="exec-ck-note">No audit events recorded for this version yet.</p>
                    </div>
                  ) : (
                    <div className="exec-ck-tw">
                      <table className="exec-ck-table">
                        <thead>
                          <tr>
                            <th scope="col">Action</th>
                            <th scope="col">Actor</th>
                            <th scope="col">Rationale</th>
                            <th scope="col">Timestamp UTC</th>
                          </tr>
                        </thead>
                        <tbody>
                          {versionEvents.map((ev) => (
                            <tr key={ev.event_id}>
                              <td className="exec-ck-id">{ev.action}</td>
                              <td>@{ev.actor_username}</td>
                              <td>{ev.note ?? "No rationale noted"}</td>
                              <td className="exec-ck-num">{formatTs(ev.created_at_utc_ms)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>

          <aside className="exec-ck-rail" aria-label="Alpha Governance Decision">
            <div className="exec-ck-railbody">
              <div className="exec-ck-panel">
                <div className="exec-ck-ph">
                  <h3 className="exec-ck-pt">Admission decision</h3>
                  <span className="exec-ck-pr">{reviewerAuthority ? "Reviewer" : "Read-only"}</span>
                </div>
                <div className="exec-ck-bd">
                  {actionFeedback ? (
                    <div className="exec-ck-verdict" data-tone="ok" role="status">
                      {actionFeedback}
                    </div>
                  ) : null}
                  {actionError ? (
                    <div className="exec-ck-verdict" data-tone="bad" role="alert">
                      {actionError}
                    </div>
                  ) : null}

                  {!selected ? (
                    <p className="exec-ck-note">Select a letter from the queue to act.</p>
                  ) : !reviewerAuthority ? (
                    <div className="exec-ck-verdict" data-tone="mute">
                      <p className="exec-ck-vh">Read-only authority</p>
                      <p className="exec-ck-note">
                        Only Bobby or Stan (PORTAL_OWNER / ALL_WORKSPACES FULL_ACCESS) may accept, reject, archive, or retire Alpha versions.
                      </p>
                    </div>
                  ) : (
                    <>
                      {selected.status === "PENDING" ? (
                        <div className="exec-ck-actions">
                          <label className="exec-ck-label" htmlFor="alpha-admission-decision-note">
                            Review rationale (required to reject; min 4 chars)
                          </label>
                          <textarea
                            id="alpha-admission-decision-note"
                            className="exec-ck-adm-textarea"
                            value={decisionNote}
                            onChange={(e) => setDecisionNote(e.target.value)}
                            placeholder="Verify QuantBT AST structure, parameters, or state reason for rejection..."
                            disabled={busyAction !== null}
                          />
                          <button
                            type="button"
                            className="exec-ck-adm-primary"
                            disabled={!canAccept}
                            title={
                              busyAction !== null
                                ? "Waiting for current decision to finish."
                                : trimmedDecisionNote.length > 0 && trimmedDecisionNote.length < 4
                                  ? "Enter at least 4 characters or leave the note blank."
                                  : "Accept and activate this Alpha version"
                            }
                            onClick={() => void handleAccept()}
                          >
                            {busyAction === "accept" ? "Accepting..." : "Accept & Activate"}
                          </button>
                          <button
                            type="button"
                            className="exec-ck-adm-danger"
                            disabled={!canReject}
                            title={trimmedDecisionNote.length < 4 ? "Enter at least 4 characters explaining rejection." : undefined}
                            onClick={() => void handleReject()}
                          >
                            {busyAction === "reject" ? "Rejecting..." : "Reject Letter"}
                          </button>
                        </div>
                      ) : (
                        <p className="exec-ck-note">
                          Letter status is {selected.status}. Only PENDING letters can be accepted or rejected.
                        </p>
                      )}

                      {selected.version_lifecycle_state !== "ARCHIVED" && selected.version_lifecycle_state !== "RETIRED" ? (
                        <div className="exec-ck-adm-sep">
                          <label className="exec-ck-label" htmlFor="alpha-lifecycle-note">
                            Governance halt rationale (Archive / Retire, min 4 chars)
                          </label>
                          <textarea
                            id="alpha-lifecycle-note"
                            className="exec-ck-adm-textarea"
                            value={lifecycleNote}
                            onChange={(e) => setLifecycleNote(e.target.value)}
                            placeholder="State technical or risk rationale to block execution of this version..."
                            disabled={busyAction !== null}
                          />
                          <div className="exec-ck-adm-row">
                            <button
                              type="button"
                              className="exec-ck-btn"
                              disabled={!canLifecycleMutate}
                              title={trimmedLifecycleNote.length < 4 ? "Rationale (>= 4 chars) is required." : undefined}
                              onClick={() => void handleLifecycle("archive")}
                            >
                              {busyAction === "archive" ? "Archiving..." : "Archive Alpha Version"}
                            </button>
                            <button
                              type="button"
                              className="exec-ck-adm-danger"
                              disabled={!canLifecycleMutate}
                              title={trimmedLifecycleNote.length < 4 ? "Rationale (>= 4 chars) is required." : undefined}
                              onClick={() => void handleLifecycle("retire")}
                            >
                              {busyAction === "retire" ? "Retiring..." : "Retire Alpha Version"}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="exec-ck-verdict" data-tone="mute">
                          This version is {selected.version_lifecycle_state} and permanently blocked from new runs.
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
