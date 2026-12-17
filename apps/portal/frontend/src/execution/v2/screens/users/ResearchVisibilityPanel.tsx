import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import {
  newIdempotencyKey,
  researchVisibility,
  type ResearchVisibilityAccessLevel,
  type ResearchVisibilityAdminView,
  type ResearchVisibilityClient,
  type ResearchVisibilityGrant,
  type ResearchVisibilityScope,
} from "../../../../features/admin/researchVisibilityApi";
import { PanelSkeleton, PanelState } from "../../../components/states";
import { AbsentValue, SectionPanel } from "../../blocks";
import { CardsTable } from "../../cardsTable";
import { formatInstant } from "../../boundary";
import { Flag } from "../../Flag";

type Load =
  | { phase: "loading" }
  | { phase: "off" }
  | { phase: "denied" }
  | { phase: "error"; reason: string }
  | { phase: "ready"; data: ResearchVisibilityAdminView };

interface Draft {
  mode: "grant" | "edit";
  username: string;
  scope: ResearchVisibilityScope;
  accessLevel: ResearchVisibilityAccessLevel;
  workspaceIds: string[];
  note: string;
}

interface PendingAction {
  key: string;
  label: string;
  run: () => Promise<unknown>;
}

function errorWords(error: unknown): { status: number | null; code: string | null; message: string } {
  const e = (typeof error === "object" && error !== null ? error : {}) as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  return {
    status: typeof e.status === "number" ? e.status : null,
    code: typeof e.code === "string" ? e.code : null,
    message: typeof e.message === "string" && e.message ? e.message : "The research visibility change could not be completed.",
  };
}

export function ResearchVisibilityPanel({ client = researchVisibility }: { client?: ResearchVisibilityClient }) {
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [needPassword, setNeedPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const formId = useId();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const read = useCallback(() => {
    client.list().then(
      (data) => { if (mountedRef.current) setLoad({ phase: "ready", data }); },
      (error: unknown) => {
        if (!mountedRef.current) return;
        const w = errorWords(error);
        if (w.status === 404 || w.code === "RESEARCH_VISIBILITY_MALFORMED") setLoad({ phase: "off" });
        else if (w.status === 401 || w.status === 403) setLoad({ phase: "denied" });
        else {
          setLoad({
            phase: "error",
            reason: `Research visibility grants could not be read${w.code ? ` (${w.code})` : ""}.`,
          });
        }
      },
    );
  }, [client]);

  useEffect(() => {
    read();
  }, [read]);

  const workspaceById = useMemo(() => {
    if (load.phase !== "ready") return new Map<string, string>();
    return new Map(
      load.data.workspaces.map((ws) => [
        ws.workspaceId,
        ws.ownerUsername ? `${ws.name} (@${ws.ownerUsername})` : ws.name,
      ]),
    );
  }, [load]);

  const attempt = async (job: PendingAction) => {
    setBusy(true);
    setFailed(null);
    setNotice(null);
    try {
      await job.run();
      setPending(null);
      setNeedPassword(false);
      setPassword("");
      setDraft(null);
      setConfirmRevoke(null);
      setNotice(`${job.label} applied.`);
      read();
    } catch (error) {
      const w = errorWords(error);
      if (w.code === "STEP_UP_REQUIRED") {
        setPending(job);
        setNeedPassword(true);
      } else {
        setPending(null);
        setFailed(`${w.message}${w.code ? ` (${w.code})` : ""}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const submitDraft = () => {
    if (!draft) return;
    if (!draft.username) {
      setDraftError("Choose an account.");
      return;
    }
    if (draft.scope === "SPECIFIC_WORKSPACES" && draft.workspaceIds.length === 0) {
      setDraftError("Select at least one workspace when scope is specific.");
      return;
    }
    setDraftError(null);
    const key = newIdempotencyKey();
    void attempt({
      key,
      label: draft.mode === "grant" ? `Research visibility grant for ${draft.username}` : `Research visibility update for ${draft.username}`,
      run: () =>
        client.upsert(
          {
            username: draft.username,
            scope: draft.scope,
            accessLevel: draft.accessLevel,
            workspaceIds: draft.scope === "SPECIFIC_WORKSPACES" ? draft.workspaceIds : undefined,
            note: draft.note.trim() ? draft.note.trim() : null,
          },
          key,
        ),
    });
  };

  const submitPassword = async () => {
    if (!pending || password === "") return;
    setBusy(true);
    setFailed(null);
    try {
      await client.confirmPassword(password);
    } catch (error) {
      setBusy(false);
      const w = errorWords(error);
      setFailed(`${w.message}${w.code ? ` (${w.code})` : ""}`);
      return;
    }
    setPassword("");
    setBusy(false);
    await attempt(pending);
  };

  if (load.phase === "off") return null;
  if (load.phase === "loading") return <PanelSkeleton label="Loading research visibility grants" />;
  if (load.phase === "denied") {
    return (
      <PanelState
        status="denied"
        reason="Cross-workspace Research visibility is managed by the owner or delegated manager."
      />
    );
  }
  if (load.phase === "error") {
    return (
      <PanelState
        status="unavailable"
        reason={load.reason}
        actions={
          <button
            type="button"
            className="exec-usr-btn"
            onClick={() => {
              setLoad({ phase: "loading" });
              read();
            }}
          >
            Try again
          </button>
        }
      />
    );
  }

  const { data } = load;
  const activeUsernames = new Set(data.grants.filter((g) => g.state === "ACTIVE").map((g) => g.username));
  const grantableUsers = data.users.filter((u) => !activeUsernames.has(u.username));

  const startEdit = (g: ResearchVisibilityGrant) => {
    setConfirmRevoke(null);
    setNotice(null);
    setFailed(null);
    setDraftError(null);
    setDraft({
      mode: "edit",
      username: g.username,
      scope: g.scope,
      accessLevel: g.accessLevel,
      workspaceIds: [...g.workspaceIds],
      note: g.note ?? "",
    });
  };

  const toggleWorkspace = (workspaceId: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            workspaceIds: prev.workspaceIds.includes(workspaceId)
              ? prev.workspaceIds.filter((id) => id !== workspaceId)
              : [...prev.workspaceIds, workspaceId],
          }
        : null,
    );
  };

  const describeScope = (g: ResearchVisibilityGrant) => {
    if (g.scope === "ALL_WORKSPACES") return "All workspaces";
    if (g.workspaceIds.length === 0) return "Specific workspaces (none)";
    const labels = g.workspaceIds.map((id) => workspaceById.get(id) ?? id);
    return `${g.workspaceIds.length} workspace${g.workspaceIds.length === 1 ? "" : "s"}: ${labels.join(", ")}`;
  };

  return (
    <SectionPanel
      title="Cross-workspace Research access"
      aside={`${data.grants.length} active`}
      data-testid="research-visibility-panel"
    >
      <p className="exec-usr-note">
        Controls which accounts can view alphas, Run Library entries, and run evidence across other users&apos; Research workspaces (read-only or full access). Owner anchors always retain full access across every workspace.
      </p>
      {notice ? <p className="exec-usr-note" role="status" data-testid="rv-notice">{notice}</p> : null}
      {failed ? <p className="exec-usr-note" role="alert" data-testid="rv-error">{failed}</p> : null}

      {data.grants.length === 0 ? (
        <PanelState status="empty" reason="No cross-workspace Research visibility grants are active." />
      ) : (
        <CardsTable
          label="Cross-workspace Research visibility grants"
          rows={data.grants}
          rowKey={(g) => g.grantId}
          columns={[
            {
              key: "account",
              label: "Account",
              render: (g) => (
                <span>
                  {g.displayName && g.displayName !== g.username ? `${g.displayName} (${g.username})` : g.username}
                  {g.isOwnerAnchor ? " · Owner anchor" : ""}
                  {g.userStatus !== "ACTIVE" ? ` · ${g.userStatus}` : ""}
                </span>
              ),
            },
            {
              key: "scope",
              label: "Workspace scope",
              render: (g) => <span title={describeScope(g)}>{describeScope(g)}</span>,
            },
            {
              key: "level",
              label: "Access level",
              render: (g) => (
                <Flag
                  kind={g.accessLevel === "FULL_ACCESS" ? "ok" : "paused"}
                  label={g.accessLevel === "FULL_ACCESS" ? "Full access" : "Read only"}
                  size="sm"
                />
              ),
            },
            {
              key: "updated",
              label: "Updated",
              render: (g) => formatInstant(g.updatedAt),
            },
            {
              key: "note",
              label: "Note",
              render: (g) => (
                <span className="exec-rv-note-cell" title={g.note ?? "No note"}>
                  {g.note ?? <AbsentValue reason="No note" />}
                </span>
              ),
            },
            {
              key: "actions",
              label: "Actions",
              render: (g) =>
                g.isOwnerAnchor ? (
                  <span className="exec-usr-meta exec-rv-locked">Locked to full cross-workspace access</span>
                ) : (
                  <div className="exec-rv-actions">
                    <button
                      type="button"
                      className="exec-usr-btn"
                      onClick={() => startEdit(g)}
                      aria-label={`Edit Research visibility ${g.username}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="exec-usr-btn"
                      onClick={() => {
                        setDraft(null);
                        setNotice(null);
                        setFailed(null);
                        setConfirmRevoke(g.username);
                      }}
                      aria-label={`Revoke Research visibility ${g.username}`}
                    >
                      Revoke
                    </button>
                  </div>
                ),
            },
          ]}
        />
      )}

      {confirmRevoke ? (
        <div role="alertdialog" aria-label={`Confirm revoke Research visibility ${confirmRevoke}`} className="exec-usr-note" data-testid="rv-revoke-confirm">
          <p>Revoke cross-workspace Research visibility for {confirmRevoke}? They will only see their own workspace.</p>
          <button
            type="button"
            className="exec-usr-btn"
            aria-busy={busy}
            onClick={() => {
              const key = newIdempotencyKey();
              void attempt({
                key,
                label: `Revoke Research visibility for ${confirmRevoke}`,
                run: () => client.revoke(confirmRevoke, key),
              });
            }}
          >
            Confirm revoke
          </button>{" "}
          <button type="button" className="exec-usr-btn" onClick={() => setConfirmRevoke(null)}>
            Cancel
          </button>
        </div>
      ) : null}

      {draft ? (
        <form
          id={formId}
          noValidate
          className="exec-rv-form"
          aria-label={draft.mode === "grant" ? "Grant Research visibility" : `Edit Research visibility ${draft.username}`}
          onSubmit={(event) => {
            event.preventDefault();
            submitDraft();
          }}
        >
          <div className="exec-rv-form-head">
            <span className="exec-rv-form-title">
              {draft.mode === "grant" ? "Grant cross-workspace Research access" : `Editing cross-workspace Research access for @${draft.username}`}
            </span>
          </div>
          <div className="exec-rv-form-grid">
            {draft.mode === "grant" ? (
              <label className="exec-rv-field">
                <span className="exec-rv-field-label">Account</span>
                <select
                  className="exec-usr-select"
                  value={draft.username}
                  onChange={(e) => setDraft((prev) => prev && { ...prev, username: e.target.value })}
                >
                  <option value="">Choose an account</option>
                  {grantableUsers.map((u) => (
                    <option key={u.userId} value={u.username}>
                      {u.displayName && u.displayName !== u.username ? `${u.displayName} (${u.username})` : u.username} ({u.status})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="exec-rv-field">
              <span className="exec-rv-field-label">Workspace scope</span>
              <select
                className="exec-usr-select"
                value={draft.scope}
                onChange={(e) =>
                  setDraft(
                    (prev) =>
                      prev && {
                        ...prev,
                        scope: e.target.value === "SPECIFIC_WORKSPACES" ? "SPECIFIC_WORKSPACES" : "ALL_WORKSPACES",
                      },
                  )
                }
              >
                <option value="ALL_WORKSPACES">All Research workspaces</option>
                <option value="SPECIFIC_WORKSPACES">Specific workspaces only</option>
              </select>
            </label>
            <label className="exec-rv-field">
              <span className="exec-rv-field-label">Access level</span>
              <select
                className="exec-usr-select"
                value={draft.accessLevel}
                onChange={(e) =>
                  setDraft(
                    (prev) =>
                      prev && {
                        ...prev,
                        accessLevel: e.target.value === "FULL_ACCESS" ? "FULL_ACCESS" : "READ_ONLY",
                      },
                  )
                }
              >
                <option value="READ_ONLY">Read only (view runs, evidence, reports)</option>
                <option value="FULL_ACCESS">Full access (view, preflight, launch runs)</option>
              </select>
            </label>
            <label className="exec-rv-field">
              <span className="exec-rv-field-label">Audit note</span>
              <input
                className="exec-usr-input"
                type="text"
                maxLength={240}
                placeholder="Optional reason for grant"
                value={draft.note}
                onChange={(e) => setDraft((prev) => prev && { ...prev, note: e.target.value })}
              />
            </label>
          </div>
          {draft.scope === "SPECIFIC_WORKSPACES" ? (
            <fieldset className="exec-rv-ws-fieldset">
              <legend className="exec-rv-field-label">Select accessible Research workspaces</legend>
              <div className="exec-rv-ws-list">
                {data.workspaces.map((ws) => (
                  <label key={ws.workspaceId} className="exec-rv-ws-option">
                    <input
                      type="checkbox"
                      checked={draft.workspaceIds.includes(ws.workspaceId)}
                      onChange={() => toggleWorkspace(ws.workspaceId)}
                    />
                    <span>
                      {ws.name} {ws.ownerUsername ? `(@${ws.ownerUsername})` : ""} · {ws.runCount} runs · {ws.alphaCount} alphas
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {draftError ? (
            <p className="exec-usr-alert" role="alert" data-testid="rv-draft-error">
              {draftError}
            </p>
          ) : null}
          <div className="exec-rv-form-actions">
            <button type="submit" className="exec-usr-btn" data-variant="primary" aria-busy={busy}>
              {draft.mode === "grant" ? "Save grant" : "Save changes"}
            </button>
            <button
              type="button"
              className="exec-usr-btn"
              onClick={() => {
                setDraft(null);
                setDraftError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="exec-usr-btn"
          data-testid="rv-grant-open"
          onClick={() => {
            setConfirmRevoke(null);
            setNotice(null);
            setFailed(null);
            setDraftError(null);
            setDraft({
              mode: "grant",
              username: "",
              scope: "ALL_WORKSPACES",
              accessLevel: "READ_ONLY",
              workspaceIds: [],
              note: "",
            });
          }}
        >
          Grant Research access
        </button>
      )}

      {needPassword ? (
        <form
          className="exec-rv-form"
          aria-label="Confirm Research visibility change with your password"
          onSubmit={(e) => {
            e.preventDefault();
            void submitPassword();
          }}
        >
          <p className="exec-rv-form-title">Step-up authentication required: enter your password to confirm this Research visibility change.</p>
          <div className="exec-rv-form-grid">
            <label className="exec-rv-field">
              <span className="exec-rv-field-label">Password</span>
              <input
                className="exec-usr-input"
                type="password"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>
          <div className="exec-rv-form-actions">
            <button type="submit" className="exec-usr-btn" data-variant="primary" aria-busy={busy}>
              Confirm and apply
            </button>
            <button
              type="button"
              className="exec-usr-btn"
              onClick={() => {
                setNeedPassword(false);
                setPending(null);
                setPassword("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {data.activity.length > 0 ? (
        <details className="exec-usr-how" style={{ marginTop: 10 }}>
          <summary>Recent Research visibility activity ({data.activity.length})</summary>
          <ul>
            {data.activity.slice(0, 12).map((ev) => (
              <li key={ev.eventId}>
                {formatInstant(ev.createdAt)} · <strong>{ev.action}</strong> for {ev.username ?? ev.userId}
                {ev.scope ? ` (${ev.scope}` : ""}
                {ev.accessLevel ? ` · ${ev.accessLevel})` : ev.scope ? ")" : ""}
                {ev.actorUsername ? ` by ${ev.actorUsername}` : ""}
                {ev.note ? ` — "${ev.note}"` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </SectionPanel>
  );
}
