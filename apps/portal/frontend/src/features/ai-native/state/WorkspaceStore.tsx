/**
 * AI Native Loop — WorkspaceStore (01_IA §19.1 `ResearchWorkspaceStore`).
 *
 * Owns the session snapshot and the selected scope. Header rows, the
 * conversation cards, Activity and Context all read the same snapshot
 * revision from here (RV45-01): one projection, never two copies that drift.
 *
 * The snapshot is read through react-query under a key scoped by actor,
 * workspace, session and view context, and revalidated with its ETag: a `304`
 * keeps the copy in hand. A late answer for another session lands under that
 * session's key and never paints this one (UXB-T009).
 *
 * Workspace: every read leaves `workspace_id` to the server's session default,
 * so the key's workspace segment is `SESSION_WORKSPACE`. Session create names
 * the workspace the server published (the snapshot, else the session list
 * page's `workspace_id`) and otherwise leaves it out: the server then uses the
 * Portal session's workspace (DX-28), so Send works in an empty workspace.
 *
 * What this store never owns: the canonical run lifecycle, a permission, or a
 * local guess at a server state. A data selection made before the session
 * exists is a request input, held here until the first Send sends it.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { researchState, type ResearchState } from "../../../research/state";
import { aiNativeApi, newClientKey, NOT_MODIFIED, SESSION_LIST_LIMIT, type Revalidated } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { createActionDispatcher, type ActionDispatcher } from "../api/actionDispatcher";
import { aiNativeKeys, SESSION_WORKSPACE } from "../api/queryKeys";
import type { ContextRef, SessionListPage, SessionSnapshot } from "../api/types";
import type { DataSelection } from "./axes";

export interface WorkspaceValue {
  actor: string;
  workspaceKey: string;
  /** A workspace id the server published to this reader (snapshot or list page), if any. */
  knownWorkspaceId: string | null;
  sessionId: string | null;
  viewContextId: string;
  snapshot: SessionSnapshot | null;
  snapshotState: ResearchState;
  snapshotRefusal: AiNativeRefusal | null;
  refetchSnapshot: () => Promise<unknown>;
  /** S12-P30 (F72): what a stream event asks: one read, never replacing the one in flight. */
  readAfterEvent: () => void;
  /** S12-P29: when the snapshot last answered (a read that changed nothing moves it too); 0 before the first answer. */
  snapshotReadAt: number;
  /** A lost compare-and-set, waiting for the reader to reload (01-A08, HF-V1-08). */
  conflict: AiNativeRefusal | null;
  reportConflict: (refusal: AiNativeRefusal) => void;
  reloadAfterConflict: () => void;
  /** S12-P19: counts Reload session; the refusal lines of the conflict it answered clear on it. */
  conflictReloads: number;
  selection: DataSelection | null;
  setSelection: (selection: DataSelection | null) => void;
  /**
   * The refs the selection pins: DATASET, SYMBOL, CLOCK, RANGE (DX-32), plus
   * the MARKET binding 02 resolved before a session existed (S3-A1).
   */
  selectionRefs: ContextRef[];
  /**
   * S3-A1 · 02: a market context (`mkt_…`) resolved before the session exists.
   * Like the data selection it is a request input only: it travels as the
   * session's initial context at the first Send, then the session's pins speak.
   */
  pendingMarketRef: string | null;
  setPendingMarketRef: (bindingRef: string | null) => void;
  /**
   * S12-P4A (QF-00-03): a run the reader picked on 00 `Discuss a run` (from the server's ACL-filtered run list), before a
   * session exists. A request input only: it travels as a `RUN` ref of the first Send's initial context, the server checks it.
   */
  pendingRunRef: string | null;
  setPendingRunRef: (runId: string | null) => void;
  dispatcher: ActionDispatcher;
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

/** The session list read 00 and the module gate share (one key, one request). */
export function useSessionList(actor: string, options: { enabled?: boolean } = {}) {
  const client = useQueryClient();
  const key = aiNativeKeys.sessions(actor, SESSION_WORKSPACE);
  return useQuery({
    queryKey: key,
    enabled: options.enabled ?? true,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Revalidated<SessionListPage>> => {
      const held = client.getQueryData<Revalidated<SessionListPage>>(key);
      const answer = await aiNativeApi.listSessions({ limit: SESSION_LIST_LIMIT, etag: held?.etag ?? held?.body.etag ?? null, signal });
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await aiNativeApi.listSessions({ limit: SESSION_LIST_LIMIT, signal });
      if (again === NOT_MODIFIED) throw new Error("The session list answered 304 with no copy held.");
      return again;
    },
  });
}

/**
 * The selection a session already pins (DATASET, SYMBOL, CLOCK, RANGE refs),
 * so a reload shows and edits what the server holds instead of an empty card.
 * Null when no DATASET is pinned. The refs are the values the reader pinned;
 * nothing is parsed out of them.
 */
export function selectionFromPins(pins: readonly ContextRef[] | null | undefined): DataSelection | null {
  if (!pins) return null;
  const first = (kind: ContextRef["ref_kind"]) => pins.find((ref) => ref.ref_kind === kind)?.ref ?? null;
  const datasetId = first("DATASET");
  if (datasetId === null) return null;
  return { datasetId, symbol: first("SYMBOL"), clock: first("CLOCK"), range: first("RANGE") };
}

export function selectionRefsOf(selection: DataSelection | null): ContextRef[] {
  if (!selection) return [];
  const refs: ContextRef[] = [{ ref_kind: "DATASET", ref: selection.datasetId }];
  if (selection.symbol) refs.push({ ref_kind: "SYMBOL", ref: selection.symbol });
  if (selection.clock) refs.push({ ref_kind: "CLOCK", ref: selection.clock });
  if (selection.range) refs.push({ ref_kind: "RANGE", ref: selection.range });
  return refs;
}

// S12-P4A (QF-00-05): one view context per tab and session, kept across a reload and a Resume from 00 (the server keys the
// persisted 04 selection by it). sessionStorage is per tab, so a second tab or layout still gets its own view context.
const VIEW_ID = /^view-[A-Za-z0-9_.:-]{1,120}$/;
export function viewContextStorageKey(actor: string, sessionId: string | null): string {
  return `ai-native:view:${actor}:${sessionId ?? "new"}`;
}
/** The view context this tab already uses for a session, if any (00 Resume carries it). */
export function storedViewContext(actor: string, sessionId: string): string | null {
  try {
    const value = window.sessionStorage.getItem(viewContextStorageKey(actor, sessionId));
    return value !== null && VIEW_ID.test(value) ? value : null;
  } catch {
    return null;
  }
}
function adoptViewContext(actor: string, sessionId: string | null, carried: unknown): string {
  const fromState = typeof carried === "string" && VIEW_ID.test(carried) ? carried : null;
  const stored = sessionId === null ? null : storedViewContext(actor, sessionId);
  const id = fromState ?? stored ?? `view-${newClientKey()}`;
  if (sessionId !== null) {
    try {
      window.sessionStorage.setItem(viewContextStorageKey(actor, sessionId), id);
    } catch {
      /* storage unavailable: the view context lives in this page only */
    }
  }
  return id;
}

export function WorkspaceProvider({
  actor,
  sessionId,
  children,
}: {
  actor: string;
  sessionId: string | null;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const workspaceKey = SESSION_WORKSPACE;
  /* S12-P4A (QF-00-05): one view context per tab and session (was: per mount). No authority. */
  const location = useLocation();
  const carriedView = (location.state as { view_context_id?: unknown } | null)?.view_context_id;
  const [views, setViews] = useState<Record<string, string>>({});
  const viewKey = `${actor}|${sessionId ?? "new"}`;
  const viewContextId = views[viewKey] ?? adoptViewContext(actor, sessionId, carriedView);
  useEffect(() => {
    if (views[viewKey] === undefined) setViews((current) => ({ ...current, [viewKey]: viewContextId }));
  }, [viewContextId, viewKey, views]);
  const [conflict, setConflict] = useState<AiNativeRefusal | null>(null);
  /* `undefined` = the reader has not picked in this view: the session's pins speak. */
  const [localSelection, setSelection] = useState<DataSelection | null | undefined>(undefined);
  const [pendingMarketRef, setPendingMarketRef] = useState<string | null>(null);
  const [pendingRunRef, setPendingRunRef] = useState<string | null>(null); // S12-P4A (QF-00-03)

  /* A selection belongs to the session it was made for. Arriving at a session
     from `/start` (the first Send) keeps it — it travelled as the initial
     context; moving to any other session, or back to `/start`, clears it. */
  const previousSession = useRef<string | null>(sessionId);
  useEffect(() => {
    const previous = previousSession.current;
    previousSession.current = sessionId;
    if (previous === sessionId || (previous === null && sessionId !== null)) return;
    setSelection(undefined);
    setPendingMarketRef(null);
    setPendingRunRef(null);
    setConflict(null);
  }, [sessionId]);

  const snapshotKey = aiNativeKeys.snapshot(actor, workspaceKey, sessionId ?? "@none", viewContextId);
  const snapshotQuery = useQuery({
    queryKey: snapshotKey,
    enabled: sessionId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Revalidated<SessionSnapshot>> => {
      const id = sessionId as string;
      const held = client.getQueryData<Revalidated<SessionSnapshot>>(snapshotKey);
      const answer = await aiNativeApi.snapshot(id, { viewContextId, etag: held?.etag ?? null, signal });
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await aiNativeApi.snapshot(id, { viewContextId, signal });
      if (again === NOT_MODIFIED) throw new Error("The snapshot answered 304 with no copy held.");
      return again;
    },
  });

  const list = useSessionList(actor, { enabled: false });
  const snapshot = snapshotQuery.data?.body ?? null;
  const selection = localSelection === undefined ? selectionFromPins(snapshot?.context.pinned_refs) : localSelection;
  const knownWorkspaceId = snapshot?.workspace_id ?? list.data?.body.workspace_id ?? null;

  const snapshotRefusal = snapshotQuery.error ? toAiNativeRefusal(snapshotQuery.error) : null;
  const snapshotState: ResearchState = snapshotRefusal
    ? aiNativeRefusalState(snapshotRefusal, snapshot !== null && !snapshotRefusal.notFound)
    : sessionId === null
      ? researchState({ kind: "ok", rowCount: 0 })
      : snapshot === null
        ? researchState({ kind: "in-flight", hasAcceptedResponse: false })
        : snapshotQuery.isFetching
          ? researchState({ kind: "in-flight", hasAcceptedResponse: true })
          : researchState({ kind: "ok", rowCount: 1 });

  const revisionRef = useRef<number | null>(null);
  revisionRef.current = snapshot?.context.revision ?? null;

  const dispatcher = useMemo(
    () =>
      createActionDispatcher({
        navigate: (path, state) => (state === undefined ? navigate(path) : navigate(path, { state })),
        currentContextRevision: () => revisionRef.current,
      }),
    [navigate],
  );

  /* S12-P6 (QE-J03 finding): a write's re-read must start after the write. TanStack cancels an in-flight read only when data is held;
     the first read of a fresh session is joined instead, so its pre-write answer (e.g. "no draft yet") would stand until the next
     invalidation. Wait for that read, then read again. */
  const refetchSnapshot = useCallback(async () => {
    if (sessionId === null) return; // S12-P29H: `refetch` ignores `enabled`; a cold view has no session to read (was: GET sessions/null/snapshot, 400)
    const state = client.getQueryState(snapshotKey);
    if (state?.fetchStatus === "fetching" && state.data === undefined) await snapshotQuery.refetch();
    let read = await snapshotQuery.refetch();
    /* S12-P29: a replaced read follows the next one only; replaced twice it ends at that cancel with no answer. Stay with the read in flight (was: returned there, freeing Send early). */
    while (client.getQueryState(snapshotKey)?.fetchStatus === "fetching") read = await snapshotQuery.refetch({ cancelRefetch: false });
    return read;
  }, [client, sessionId, snapshotKey, snapshotQuery]);
  /* S12-P30 (F72): a stream event never replaces a read: under a burst each event cancelled the read before it could answer, and the screen stood still for the whole burst (809 reads
     aborted in 42 s, no answer). An event during a read asks for one read after it, so the last event is still read, and a burst costs one read at a time. A write's re-read above still replaces. */
  const readAfterRead = useRef(false);
  const readAfterEvent = useCallback(() => {
    if (sessionId === null) return;
    if (client.getQueryState(snapshotKey)?.fetchStatus === "fetching") readAfterRead.current = true;
    else void snapshotQuery.refetch();
  }, [client, sessionId, snapshotKey, snapshotQuery]);
  const { isFetching: snapshotFetching, dataUpdatedAt: snapshotAnsweredAt, errorUpdatedAt: snapshotRefusedAt } = snapshotQuery;
  useEffect(() => {
    if (!readAfterRead.current || client.getQueryState(snapshotKey)?.fetchStatus === "fetching") return;
    readAfterRead.current = false;
    void snapshotQuery.refetch();
  }, [client, snapshotKey, snapshotQuery, snapshotFetching, snapshotAnsweredAt, snapshotRefusedAt]);
  useEffect(() => {
    readAfterRead.current = false;
  }, [snapshotKey]);

  const [conflictReloads, setConflictReloads] = useState(0);
  const reloadAfterConflict = useCallback(() => {
    setConflict(null);
    setConflictReloads((count) => count + 1);
    if (sessionId !== null) void snapshotQuery.refetch(); // S12-P29H
  }, [sessionId, snapshotQuery]);

  const value: WorkspaceValue = {
    actor,
    workspaceKey,
    knownWorkspaceId,
    sessionId,
    viewContextId,
    snapshot,
    snapshotState,
    snapshotRefusal,
    refetchSnapshot,
    readAfterEvent,
    snapshotReadAt: snapshotQuery.dataUpdatedAt,
    conflict,
    reportConflict: setConflict,
    reloadAfterConflict,
    conflictReloads,
    selection,
    setSelection,
    selectionRefs: [
      ...selectionRefsOf(selection),
      ...(sessionId === null && pendingMarketRef !== null ? [{ ref_kind: "MARKET" as const, ref: pendingMarketRef }] : []),
      ...(sessionId === null && pendingRunRef !== null ? [{ ref_kind: "RUN" as const, ref: pendingRunRef }] : []),
    ],
    pendingMarketRef,
    setPendingMarketRef,
    pendingRunRef,
    setPendingRunRef,
    dispatcher,
  };
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** S12-P4A: the workspace when one is mounted, else null (a card rendered on its own, outside the module). */
export function useOptionalWorkspace(): WorkspaceValue | null {
  return useContext(WorkspaceContext);
}

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return value;
}
