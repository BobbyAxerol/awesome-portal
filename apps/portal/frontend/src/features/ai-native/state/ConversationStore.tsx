/**
 * AI Native Loop — ConversationStore (01_IA §19.1, §19.2).
 *
 * Owns turns, the streaming partial text and the unsent composer. It loads
 * the session's Activity once, then follows the event stream from that
 * cursor; a gap is answered by reading the snapshot and the Activity after the
 * cursor again — never by replaying a command.
 *
 * The composer draft is local to this tab (`sessionStorage`, keyed by actor
 * and session) and is shown as `Unsaved`: it is never treated as persisted and
 * never sent anywhere until the reader presses Send.
 *
 * `Retry turn` asks for a new attempt of the failed or stopped agent turn
 * through its own action `turns.retry` (`aiNativeTurnRetryV1`, DX-30, DX-39,
 * DX-52); it never sends the text again as a new message. While the agent is
 * answering, Send carries the server's `TASK_BUSY` reason and Stop stays
 * offered (DX-37).
 *
 * S12-P29A (F26): the snapshot says what Send may do, so a write that changed
 * the task is not over until a read that starts after it has answered: an
 * accepted Send stays `sending` for that read, whatever the stream's timing. A
 * `409 TASK_BUSY` that still gets through (another view holds the task) keeps
 * the text and reads the snapshot, and its line goes once Send is offered.
 *
 * Ask / Build is the session's mode (F2-05): with a session, a switch is a
 * `context.update { mode }` and the snapshot's `context.mode` is what the
 * composer shows, so a reload restores it; before a session it is the mode
 * the first Send creates the session with. The snapshot is read again on
 * `snapshot.invalidated` (F2-04), which the server appends with every context,
 * interaction, task or attempt change. A question card does not wait for that
 * read: `interaction.requested` / `interaction.answered` update it at once and
 * its reply affordance follows the event until the snapshot catches up (F3 N3).
 *
 * Evidence cards (NA-05) come from the same fold: a `tool.call.completed`
 * event that carries a `card` becomes a conversation entry, so the Activity
 * read after a reload draws the same cards in the same places. This store
 * keeps no copy of a card anywhere else (no storage, no cache). Whether the
 * session's evidence is a QuantBT read or a fixture is the snapshot's
 * `evidence_source`, passed through as it is, never inferred from the cards.
 *
 * S11-B2 (BR-114): on 02 / 03 / 04 a Send carries the screen's send kind
 * (`analysis.request`, `authoring.request`, `experiment.request`) as its
 * `action_id` only while the snapshot offers that affordance enabled; the
 * server re-checks it on send.
 *
 * What this store never owns: dispatch permission (the snapshot's affordances
 * and the server decide), approval validity, or a turn status the server did
 * not send. The reader's own message is shown as `SENDING` until its receipt.
 */

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { researchState, type ResearchState } from "../../../research/state";
import { findAffordance, type DispatchOutcome } from "../api/actionDispatcher";
import { ACTIVITY_PAGE_LIMIT, aiNativeApi, newClientKey, NOT_MODIFIED } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { useEventStream, type TransportState } from "../api/eventStream";
import type {
  ActionAffordance,
  AiNativeEvent,
  ContextRef,
  EventType,
  EvidenceSourceKind,
  Interaction,
  InteractionAnswer,
  SessionMode,
  TaskControl,
  TaskControlResult,
} from "../api/types";
import { sessionPath } from "../routes";
import { offeredSendAction, screenSendAction, type ScreenSendAction } from "./sendAction"; // S11-B2 (BR-114)
import {
  adoptInteraction,
  adoptReceipt,
  addLocalUserTurn,
  applyActivityItem,
  applyEvent,
  applyUnknown,
  dropLocalTurn,
  EMPTY_PROJECTION,
  failedTurnText,
  replyAffordanceFor,
  retryTarget,
  type ConversationProjection,
  sessionTitleOf, // S12-P30A
} from "./conversation";
import { reasonText } from "./axes";
import { applyLiveEvent, noteLive } from "./live"; // S10-A1
import { returnContextOf } from "./returnContext"; // S12-P29
import { controlAnswerLine } from "./taskControls"; // S12-P4B (QF-SH-06…08)
import { useWorkspace } from "./WorkspaceStore";

/** S12-P23 (F46): the words of a refused Retry: the server's code and the screen's sentence for it. */
function retryRefusal(refusal: AiNativeRefusal): AiNativeRefusal {
  const answer = refusal.code ?? (refusal.status > 0 ? `HTTP ${refusal.status}` : "no answer from the server");
  return { ...refusal, message: `retry refused · ${answer} · ${refusal.message}` };
}

// S12-P4A (QF-SH-03, NOTES §7): a dispatch the browser refused before any request is a typed refusal on the page, never dropped.
/** The refusal a locally rejected dispatch shows (no request was sent; the reason is the affordance's typed code). */
export function rejectedRefusal(outcome: { reason: string; reasonCode: string | null }): AiNativeRefusal {
  const message =
    outcome.reason === "AFFORDANCE_DISABLED"
      ? reasonText(outcome.reasonCode)
      : outcome.reason === "NOT_ALLOWLISTED" || outcome.reason === "TARGET_NOT_ALLOWLISTED"
        ? "this action is not one the browser may send"
        : "the session offers this action for another target";
  return {
    code: outcome.reasonCode ?? outcome.reason,
    message: `${message} · nothing was sent`,
    detail: null,
    status: 0,
    requestId: null,
    state: "unavailable",
    mayRetry: false,
    sessionExpired: false,
    notFound: false,
    notEnabled: false,
    conflict: null,
  };
}
/**
 * S12-P29: how long the composer waits for the read after a receipt. A hung or offline-paused GET has no answer of its
 * own, and no timing constant here fits (`VERIFY_TIMING` paces polls). Past the bound the composer is free and the
 * server decides the next send: nothing is claimed, and a send too early is the typed 409.
 */
export const READ_AFTER_RECEIPT = { boundMs: 10_000 };
/** S12-P29: why a control that sends a message waits, while a send or reply is still being read. */
export const SEND_WAIT_REASON = "the last send is still being read · wait for the server's answer";
const SEND_IN_FLIGHT: AiNativeRefusal = { ...rejectedRefusal({ reason: "SEND_IN_FLIGHT", reasonCode: null }), code: "SEND_IN_FLIGHT", message: "the last send is still being read · nothing new went out · send again when it ends" };

/** S12-P4A (QF-SH-17): at most this many refs ride on one message (the server's limit, `attachments` ≤ 8). */
export const ATTACHMENT_LIMIT = 8;

/** At most this many Activity pages are read on load; the stream covers the rest. */
export const MAX_ACTIVITY_PAGES = 20;

/**
 * Events after which the snapshot projection is read again: the server's
 * `snapshot.invalidated` (F2-04), appended in the same write as every context
 * patch, interaction change (F3 N3), Task move and attempt end — one read per
 * change, not one per event.
 */
export const SNAPSHOT_EVENTS: ReadonlySet<EventType> = new Set<EventType>(["snapshot.invalidated"]);

export function draftStorageKey(actor: string, sessionId: string | null): string {
  return `ai-native:draft:${actor}:${sessionId ?? "new"}`;
}

export function readDraft(actor: string, sessionId: string | null): string {
  try {
    return window.sessionStorage.getItem(draftStorageKey(actor, sessionId)) ?? "";
  } catch {
    return "";
  }
}

export function writeDraft(actor: string, sessionId: string | null, text: string): void {
  try {
    if (text) window.sessionStorage.setItem(draftStorageKey(actor, sessionId), text);
    else window.sessionStorage.removeItem(draftStorageKey(actor, sessionId));
  } catch {
    /* storage unavailable: the draft lives in this page only */
  }
}

/** Reads the Activity pages after `afterSeq`, bounded by MAX_ACTIVITY_PAGES. */
export async function readActivityAfter(
  sessionId: string,
  afterSeq: number,
  signal?: AbortSignal,
): Promise<{ items: AiNativeEvent[]; truncated: boolean }> {
  const items: AiNativeEvent[] = [];
  let cursor = afterSeq;
  for (let page = 0; page < MAX_ACTIVITY_PAGES; page += 1) {
    const answer = await aiNativeApi.activity(sessionId, { afterSeq: cursor, limit: ACTIVITY_PAGE_LIMIT, signal });
    if (answer === NOT_MODIFIED) break;
    items.push(...answer.body.items);
    if (!answer.body.has_more || answer.body.next_after_seq === null) return { items, truncated: false };
    cursor = answer.body.next_after_seq;
  }
  return { items, truncated: true };
}

export interface ConversationValue {
  projection: ConversationProjection;
  activityState: ResearchState;
  activityTruncated: boolean;
  transport: TransportState;
  reconnect: () => void;
  draft: string;
  setDraft: (text: string) => void;
  unsaved: boolean;
  mode: SessionMode;
  setMode: (mode: SessionMode) => void;
  /** Why the last mode switch was not saved (the composer keeps the previous mode). */
  modeRefusal: AiNativeRefusal | null;
  sending: boolean;
  /** Why the last Send was not accepted; the composer kept the text. */
  sendRefusal: AiNativeRefusal | null;
  /** Why Send cannot be pressed right now, in words; null when it can. */
  sendBlockedReason: string | null;
  send: () => Promise<boolean>;
  /**
   * S3-A1 · 02 `Test this claim`: one message the reader asked for by a click,
   * with the refs it cites as attachments (an analysis artifact). Same path as
   * Send (one turn per click, `SENDING` until the receipt, refusals kept);
   * the composer draft is left as it is.
   */
  /** `kind` names the request when the control knows it better than the screen does (S12-P20: Regenerate on 02 is authoring, not analysis). */
  /** Resolves false when nothing was started (empty text, or a send still being read: the composer's refusal line says so). */
  sendMessage: (text: string, attachments: ContextRef[], kind?: ScreenSendAction) => Promise<boolean>;
  /** The failed or stopped agent turn `Retry turn` asks a new attempt of (DX-30, DX-39), or null. */
  retryTurnId: string | null;
  /** The snapshot's `turns.retry` affordance (DX-52), or null when it offers none. */
  retryAffordance: ActionAffordance | null;
  /** The user's text of the failed turn when this view holds it (shown, never re-sent). */
  retryText: string | null;
  retryTurn: () => Promise<void>;
  /** S12-P4B: STOP / PAUSE / RESUME / STEER (`note` only with STEER); the state shown afterwards is the server's answer. */
  control: (control: TaskControl, note?: string) => Promise<DispatchOutcome<unknown> | null>;
  /** S12-P4B: the control waiting for the server (one per click; the buttons show `aria-busy`). */
  controlPending: TaskControl | null;
  /** S12-P4B (QF-SH-13): cancel an open question card at the revision read; gated by the card's reply affordance. */
  cancelInteraction: (interaction: Interaction) => Promise<void>;
  /** S12-P4B (QF-SH-13): a cancel the server refused (expired, superseded) or the browser could not send, per card. */
  cancelRefusal: (interactionId: string) => AiNativeRefusal | null;
  /** S12-P4B (QF-SH-13): a cancel in flight for this card. */
  cancelPending: (interactionId: string) => boolean;
  reply: (interaction: Interaction, answers: InteractionAnswer[] | null) => Promise<DispatchOutcome<unknown> | null>;
  /** The reply affordance of one question card (F3 N3): the event's word until the snapshot has read past it. */
  replyAffordance: (interaction: Interaction) => ActionAffordance | null;
  /** The last refusal of a control or reply (shown beside the controls). */
  actionRefusal: AiNativeRefusal | null;
  /** A control the server answered but did not apply, with its typed reason. */
  controlNote: string | null;
  /** The snapshot's `evidence_source` (NA-05): REAL, FIXTURE, or null when the snapshot does not say. */
  evidenceSource: EvidenceSourceKind | null;
  /** S12-P4A (QF-SH-04): a mode switch waiting for the server (the composer keeps showing the confirmed mode). */
  modePending: SessionMode | null;
  /** S12-P4A (QF-SH-17): the refs the next Send attaches (the session's own pins the reader ticked; the server re-checks ACL, trust, cutoff, size). */
  attachments: ContextRef[];
  toggleAttachment: (ref: ContextRef) => void;
}

const ConversationContext = createContext<ConversationValue | null>(null);

export function ConversationProvider({
  children,
  EventSourceImpl,
  sessionRoute = sessionPath,
}: {
  children: ReactNode;
  EventSourceImpl?: typeof EventSource;
  /** Where the first Send moves the new session: 01's route by default, 05's when the reader is on 05. */
  sessionRoute?: (sessionId: string) => string;
}) {
  const workspace = useWorkspace();
  const { actor, sessionId, snapshot, dispatcher } = workspace;
  const navigate = useNavigate();
  // S11-B2 (BR-114): the send kind of the screen this composer sits on (02 / 03 / 04), carried only while the snapshot offers it enabled.
  const location = useLocation();
  const screenAction = screenSendAction(location.pathname);
  /* S12-P29: the origin the entry accepted outlives the first Send, which replaces the route the state sat on. Only that context: the rest of the state belonged to the cold screen. */
  const returnContext = returnContextOf(location.state);
  const returnContextRef = useRef(returnContext);
  returnContextRef.current = returnContext;
  // S10-A1 (DX-293): the subject of an invalidation re-reads the reads it names, with their ETag.
  const queryClient = useQueryClient();
  const workspaceKey = workspace.workspaceKey;
  // end S10-A1

  const [projection, setProjection] = useState<ConversationProjection>(EMPTY_PROJECTION);
  const projectionRef = useRef(projection);
  projectionRef.current = projection;
  const [activityState, setActivityState] = useState<ResearchState>(researchState({ kind: "ok", rowCount: 0 }));
  const [activityTruncated, setActivityTruncated] = useState(false);
  /* S12-P11 (w4, QE-T043): the stream cursor belongs to one session; another session's cursor is never used (in-place switch, e.g. Branch). */
  const [cursorAt, setCursorAt] = useState<{ sessionId: string; seq: number } | null>(null);
  const cursor = cursorAt !== null && cursorAt.sessionId === sessionId ? cursorAt.seq : null;
  const [draft, setDraftState] = useState(() => readDraft(actor, sessionId));
  /* Before a session: the mode the first Send creates it with. With a session: a switch in flight. */
  const [draftMode, setDraftMode] = useState<SessionMode>("ASK");
  const [pendingMode, setPendingMode] = useState<SessionMode | null>(null);
  const [modeRefusal, setModeRefusal] = useState<AiNativeRefusal | null>(null);
  useEffect(() => setModeRefusal(null), [workspace.conflictReloads]); // S12-P19: Reload session answered it
  /* S12-P4A (QF-SH-04): never optimistic — with a session the composer shows the snapshot's mode; a switch in flight only marks itself busy. */
  const mode: SessionMode = snapshot?.context.mode ?? draftMode;
  const [attachments, setAttachments] = useState<ContextRef[]>([]); // S12-P4A (QF-SH-17)
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [sendRefusal, setSendRefusal] = useState<AiNativeRefusal | null>(null);
  const [actionRefusal, setActionRefusal] = useState<AiNativeRefusal | null>(null);
  const [controlNote, setControlNote] = useState<string | null>(null);
  const [controlPending, setControlPending] = useState<TaskControl | null>(null); // S12-P4B
  // S12-P4B (QF-SH-13): per card, the refusal of its cancel, the cancel in flight, and the key of that one intent (a retry reuses it).
  const [cancelRefusals, setCancelRefusals] = useState<Record<string, AiNativeRefusal | null>>({});
  const [cancelsPending, setCancelsPending] = useState<ReadonlySet<string>>(() => new Set());
  const cancelKeys = useRef<Map<string, string>>(new Map());
  /** A session this store just created: arriving on its route is not a new session. */
  const adopted = useRef<string | null>(null);
  /* S12-P29A (F26): the newest invalidation read through the Activity, not the stream; the stream opens after it and will not repeat it. */
  const [invalidatedAt, setInvalidatedAt] = useState<{ sessionId: string; seq: number } | null>(null);
  const noteInvalidation = useCallback((session: string, items: readonly AiNativeEvent[]) => {
    const seen = items.filter((item) => SNAPSHOT_EVENTS.has(item.type));
    if (seen.length > 0) setInvalidatedAt({ sessionId: session, seq: seen[seen.length - 1].sequence });
  }, []);

  const refetchRef = useRef(workspace.refetchSnapshot);
  refetchRef.current = workspace.refetchSnapshot;
  const readAfterEventRef = useRef(workspace.readAfterEvent);
  readAfterEventRef.current = workspace.readAfterEvent;
  /* S12-P29H: the first Send's receipt can come before the render that carries the new session, and a cold view reads nothing. Set in an effect, not
     in the render: `refetch` reads the query's options, and those move in the WorkspaceProvider's effect of that same commit. */
  const sessionSettled = useRef(sessionId !== null);
  const onSessionSettled = useRef<(() => void) | null>(null);
  useEffect(() => {
    sessionSettled.current = sessionId !== null;
    if (sessionId === null) return;
    onSessionSettled.current?.();
    onSessionSettled.current = null;
  }, [sessionId]);

  /* A new session (not the one this store just created) starts from nothing. */
  useEffect(() => {
    /* The session this store just created keeps the composer as it is: the
       message in flight came from it, and a refused send must not lose it. */
    if (sessionId !== null && sessionId === adopted.current) return;
    setDraftState(readDraft(actor, sessionId));
    setProjection(EMPTY_PROJECTION);
    /* S12-P11 (w4): the Activity read below runs in this same commit; it must start from this session's nothing, not the last one's sequence. */
    projectionRef.current = EMPTY_PROJECTION;
    setCursorAt(null);
    setSendRefusal(null);
    setActionRefusal(null);
    setPendingMode(null);
    setModeRefusal(null);
    setAttachments([]); // S12-P4A
  }, [actor, sessionId]);

  /* S12-P29A (F26): a snapshot older than that invalidation is read again, once per cursor. */
  const snapshotSession = snapshot?.session_id ?? null;
  const snapshotCursor = snapshot?.event_cursor ?? null;
  useEffect(() => {
    if (invalidatedAt === null || snapshotCursor === null || snapshotSession !== invalidatedAt.sessionId || snapshotCursor >= invalidatedAt.seq) return;
    readAfterEventRef.current(); // S12-A3 W3E (F76): one read after the one in flight, never a cancel (was: refetchSnapshot)
  }, [invalidatedAt, snapshotCursor, snapshotSession]);

  /* A switch is settled once the snapshot carries it. */
  const snapshotMode = snapshot?.context.mode ?? null;
  useEffect(() => {
    if (pendingMode !== null && snapshotMode === pendingMode) setPendingMode(null);
  }, [pendingMode, snapshotMode]);

  /* Load the Activity once per session, then open the stream at its cursor. */
  useEffect(() => {
    if (sessionId === null) {
      setActivityState(researchState({ kind: "ok", rowCount: 0 }));
      return;
    }
    const controller = new AbortController();
    setActivityState(researchState({ kind: "in-flight", hasAcceptedResponse: false }));
    readActivityAfter(sessionId, projectionRef.current.lastSeq, controller.signal)
      .then(({ items, truncated }) => {
        if (controller.signal.aborted) return;
        setProjection((current) => items.reduce(applyActivityItem, current));
        /* S10-A1: a subject in the history proves the server announces its kind (the poll may stop); nothing is re-read for it. */
        for (const item of items) applyLiveEvent(queryClient, actor, workspaceKey, sessionId, item, { reread: false });
        noteInvalidation(sessionId, items); // S12-P29A (F26)
        setActivityTruncated(truncated);
        setActivityState(researchState({ kind: "ok", rowCount: Math.max(items.length, 1) }));
        setCursorAt({ sessionId, seq: items.length > 0 ? items[items.length - 1].sequence : projectionRef.current.lastSeq });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setActivityState(aiNativeRefusalState(toAiNativeRefusal(error)));
        /* The conversation still works without the history: follow from now. */
        setCursorAt({ sessionId, seq: projectionRef.current.lastSeq });
      });
    return () => controller.abort();
    // S10-A1: the live state is keyed by actor and workspace too; the Activity is still read once per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  /* S12-A3 W3E (F76): the session being recovered after a gap, and the session shown now; a recovery answers into its own session only. */
  const recovering = useRef<string | null>(null);
  const shownSession = useRef(sessionId);
  shownSession.current = sessionId;
  const stream = useEventStream(
    sessionId,
    cursor,
    {
      onEvent: (event) => {
        setProjection((current) => applyEvent(current, event));
        if (SNAPSHOT_EVENTS.has(event.type)) readAfterEventRef.current();
        if (sessionId !== null) applyLiveEvent(queryClient, actor, workspaceKey, sessionId, event, { reread: true }); // S10-A1
      },
      onUnknown: (sequence, type) => setProjection((current) => applyUnknown(current, sequence, type)),
      onGap: () => {
        /* Read, never replay: the snapshot and the Activity after our cursor. */
        if (sessionId === null || recovering.current === sessionId) return;
        const recovered = sessionId;
        recovering.current = recovered;
        /* S12-A3 W3E (F76): a gap asks for the snapshot as an event does, one read after the one in flight (was: a cancelling re-read). */
        readAfterEventRef.current();
        let reached = projectionRef.current.lastSeq;
        readActivityAfter(recovered, reached)
          .then(({ items, truncated }) => {
            if (shownSession.current !== recovered) return; // S12-A3 W3E (F76): answered after a switch; the new session's Activity is not this one's
            setProjection((current) => items.reduce(applyActivityItem, current));
            noteInvalidation(recovered, items); // S12-P29A (F26)
            if (truncated) setActivityTruncated(true);
            /* S12-P19: the ref follows the render, so the cursor comes from the items just read. */
            if (items.length > 0) reached = items[items.length - 1].sequence;
          })
          .catch(() => undefined)
          .finally(() => {
            if (recovering.current === recovered) recovering.current = null;
            if (shownSession.current !== recovered) return;
            setCursorAt({ sessionId: recovered, seq: reached });
            stream.reconnect();
          });
      },
    },
    EventSourceImpl,
  );

  // S10-A1: the transport says whether an event can replace a poll right now (a closed stream puts the polls back).
  const transport = stream.transport;
  useEffect(() => {
    if (sessionId !== null) noteLive(queryClient, actor, workspaceKey, sessionId, { transport });
  }, [actor, queryClient, sessionId, transport, workspaceKey]);
  useEffect(
    () => () => {
      if (sessionId !== null) noteLive(queryClient, actor, workspaceKey, sessionId, { transport: "closed" });
    },
    [actor, queryClient, sessionId, workspaceKey],
  );
  // end S10-A1

  const setDraft = useCallback(
    (text: string) => {
      setDraftState(text);
      writeDraft(actor, sessionId, text);
    },
    [actor, sessionId],
  );

  /* Before a session exists the first Send creates it in the server's default
     workspace (DX-28): nothing blocks it here. */
  const sendBlockedReason = useMemo(() => {
    const affordance = snapshot ? findAffordance(snapshot.available_actions, "conversation.send") : null;
    if (affordance && !affordance.enabled) return reasonText(affordance.reason_code);
    return null;
  }, [snapshot]);

  /* S12-P29A (F26): the task that refused a send has ended once the server offers Send again; the line no longer describes anything. */
  const sendOffered = snapshot ? findAffordance(snapshot.available_actions, "conversation.send")?.enabled ?? null : null;
  const { snapshotReadAt } = workspace;
  useEffect(() => {
    if (sendOffered) setSendRefusal((current) => (current?.code === "AI_NATIVE_TASK_BUSY" ? null : current));
  }, [sendOffered, snapshotReadAt]); // S12-P29: every answer counts; a view that already offered Send sees no change in `sendOffered`

  /* S12-P29: a read after a receipt, bounded. It never throws: the receipt stands whatever this read does. S12-P29H: `afterArrival`, a Send that
     created the session waits for that session's render first; without it the cold view's no-op would free Send with nothing read. */
  const readBounded = useCallback(async (afterArrival = false) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, READ_AFTER_RECEIPT.boundMs);
    });
    const read = async () => {
      if (afterArrival && !sessionSettled.current) {
        await new Promise<void>((resolve) => {
          onSessionSettled.current = resolve;
        });
      }
      await refetchRef.current();
    };
    try {
      await Promise.race([read().catch(() => undefined), bound]);
    } finally {
      clearTimeout(timer);
    }
  }, []);

  const sendText = useCallback(
    async (text: string, fromDraft: boolean, attachments: ContextRef[] = [], kind?: ScreenSendAction) => {
      const body = text.trim();
      if (!body) return false;
      if (sendingRef.current) {
        setSendRefusal(SEND_IN_FLIGHT); // S12-P29: controls wait on `sending`; one that did not still hears why nothing went out
        return false;
      }
      sendingRef.current = true;
      setSending(true);
      setSendRefusal(null);
      const clientMessageId = newClientKey();
      setProjection((current) => addLocalUserTurn(current, clientMessageId, body));
      let targetSession = sessionId;
      /* A refused send keeps the text under the session it was meant for. */
      const keepDraft = () => {
        if (fromDraft && targetSession !== sessionId) writeDraft(actor, targetSession, text);
      };
      try {
        let revision = snapshot?.context.revision ?? null;
        if (targetSession === null) {
          const workspaceId = workspace.knownWorkspaceId;
          const created = await aiNativeApi.createSession({
            ...(workspaceId !== null ? { workspace_id: workspaceId } : {}),
            title: sessionTitleOf(body), // S12-P30A (walk-through #23): the Resume row's name, in the person's own words
            mode,
            idempotency_key: newClientKey(),
            ...(workspace.selectionRefs.length > 0 ? { initial_context: { refs: workspace.selectionRefs } } : {}),
          });
          targetSession = created.session.session_id;
          revision = created.session.context_revision;
          adopted.current = targetSession;
          navigate(sessionRoute(targetSession), { replace: true, state: returnContextRef.current ? { return_context: returnContextRef.current } : null });
        }
        const affordance = snapshot ? findAffordance(snapshot.available_actions, "conversation.send") : null;
        // S11-B2 (BR-114): a session created by this Send has no snapshot yet, so its first message is a plain one.
        const sendAction = offeredSendAction(snapshot?.available_actions, kind ?? screenAction);
        const outcome = await dispatcher.dispatch(
          affordance,
          {
            action_id: "conversation.send",
            sessionId: targetSession,
            text: body,
            mode,
            clientMessageId,
            ...(attachments.length > 0 ? { attachments } : {}),
            ...(sendAction ? { sendAction } : {}),
          },
          revision,
        );
        if (outcome.kind === "ok") {
          setProjection((current) => adoptReceipt(current, clientMessageId, outcome.value));
          if (fromDraft) {
            writeDraft(actor, sessionId, "");
            writeDraft(actor, targetSession, "");
            setDraftState("");
            setAttachments([]); // S12-P4A: attached refs belong to the message the server accepted
          }
          await readBounded(sessionId === null); // S12-P29A (F26): `sending` until a read after the receipt answers; was: only on `applied: false`
          return true;
        }
        setProjection((current) => dropLocalTurn(current, clientMessageId));
        keepDraft();
        if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
        if (outcome.kind === "refused" || outcome.kind === "conflict") setSendRefusal(outcome.refusal);
        if (outcome.kind === "rejected") setSendRefusal(rejectedRefusal(outcome)); // S12-P4A (QF-SH-03): never dropped
        if (outcome.kind === "refused" && outcome.refusal.code === "AI_NATIVE_TASK_BUSY") await readBounded(); // S12-P29A (F26): this view's copy was behind
      } catch (error) {
        setProjection((current) => dropLocalTurn(current, clientMessageId));
        keepDraft();
        setSendRefusal(toAiNativeRefusal(error));
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
      return true;
    },
    [actor, dispatcher, mode, navigate, readBounded, screenAction, sessionId, sessionRoute, snapshot, workspace],
  );

  const setMode = useCallback(
    async (next: SessionMode) => {
      setModeRefusal(null);
      if (sessionId === null || snapshot === null) {
        setDraftMode(next);
        return;
      }
      if (next === mode || pendingMode !== null) return;
      setPendingMode(next);
      const outcome = await dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
        action_id: "context.update",
        sessionId,
        mode: next,
      });
      if (outcome.kind === "ok") {
        /* The snapshot read decides what the composer shows; the busy mark ends with that read either way. */
        void readBounded().finally(() => setPendingMode(null));
        return;
      }
      setPendingMode(null);
      if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
      if (outcome.kind === "refused" || outcome.kind === "conflict") setModeRefusal(outcome.refusal);
      if (outcome.kind === "rejected") setModeRefusal(rejectedRefusal(outcome)); // S12-P4A
    },
    [dispatcher, mode, pendingMode, readBounded, sessionId, snapshot, workspace],
  );

  const send = useCallback(() => sendText(draft, true, attachments), [attachments, draft, sendText]);
  const toggleAttachment = useCallback((ref: ContextRef) => {
    setAttachments((current) =>
      current.some((item) => item.ref_kind === ref.ref_kind && item.ref === ref.ref)
        ? current.filter((item) => !(item.ref_kind === ref.ref_kind && item.ref === ref.ref))
        : current.length >= ATTACHMENT_LIMIT
          ? current
          : [...current, { ref_kind: ref.ref_kind, ref: ref.ref }],
    );
  }, []);
  const sendMessage = useCallback((text: string, attachments: ContextRef[], kind?: ScreenSendAction) => sendText(text, false, attachments, kind), [sendText]);
  const retryText = failedTurnText(projection);
  /* The view's own failed / stopped attempt first; else the turn the server names (history cut). */
  const listedRetry = snapshot ? findAffordance(snapshot.available_actions, "turns.retry") : null;
  const retryTurnId = retryTarget(projection) ?? listedRetry?.target_ref ?? null;
  const retryAffordance = snapshot
    ? (retryTurnId !== null ? findAffordance(snapshot.available_actions, "turns.retry", retryTurnId) : null) ?? listedRetry
    : null;
  const retryTurn = useCallback(async () => {
    if (retryTurnId === null || sessionId === null || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setSendRefusal(null);
    setActionRefusal(null);
    try {
      /* DX-52: its own action gates it; the server answers with a new attempt of the same turn. */
      const outcome = await dispatcher.dispatch(retryAffordance, { action_id: "turns.retry", turnId: retryTurnId });
      if (outcome.kind === "ok") {
        await readBounded(); // S12-P29A (F26): as an accepted Send
        return;
      }
      if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
      /* S12-P23 (F46): a retry carries no text, so the composer's `your text is kept` line is not its line; the action banner says what the server answered. */
      if (outcome.kind === "refused" || outcome.kind === "conflict") setActionRefusal(retryRefusal(outcome.refusal));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [dispatcher, readBounded, retryAffordance, retryTurnId, sessionId, workspace]);

  const control = useCallback(
    async (kind: TaskControl, note?: string) => {
      /* S12-P4A (QF-SH-05): the selected task, else the task the server's tasks.control row names; with neither, say so (never a silent no-op). */
      const listed = snapshot ? findAffordance(snapshot.available_actions, "tasks.control") : null;
      const taskId = snapshot?.selected.task_id ?? listed?.target_ref ?? null;
      if (!snapshot || taskId === null) {
        setControlNote(`${kind} not sent · ${snapshot ? "no task is selected in this session" : "the session snapshot is not read yet"}`);
        return null;
      }
      const affordance = findAffordance(snapshot.available_actions, "tasks.control", taskId) ?? listed;
      /* S12-P4B: nothing optimistic — the controls only mark themselves busy until the server answers. */
      setControlPending(kind);
      let outcome: DispatchOutcome<TaskControlResult>;
      try {
        outcome = await dispatcher.dispatch(affordance, { action_id: "tasks.control", taskId, control: kind, ...(kind === "STEER" && note !== undefined ? { note } : {}) });
      } finally {
        setControlPending(null);
      }
      if (outcome.kind === "refused") setActionRefusal(outcome.refusal);
      else if (outcome.kind === "rejected") setActionRefusal(rejectedRefusal(outcome)); // S12-P4A
      else setActionRefusal(null);
      /* S12-P4B (QF-SH-06…08): applied → the server's task state; applied:false → its reason code verbatim, with words. */
      setControlNote(outcome.kind === "ok" ? controlAnswerLine(kind, outcome.value) : null);
      if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
      if (outcome.kind === "ok") void refetchRef.current();
      return outcome;
    },
    [dispatcher, snapshot, workspace],
  );

  // S12-P4B (QF-SH-13): cancel a question card — gated by the same reply affordance (no new action id), one request per card,
  // the CSRF header and an idempotency key per intent (a transit retry reuses it); the card shows what the server answered.
  const cancelInteraction = useCallback(
    async (interaction: Interaction) => {
      const id = interaction.interaction_id;
      if (cancelsPending.has(id)) return;
      const affordance = replyAffordanceFor(snapshot?.available_actions ?? null, snapshot?.event_cursor ?? null, interaction, projection.interactionAt[id] ?? null);
      if (affordance === null || !affordance.enabled) {
        setCancelRefusals((current) => ({
          ...current,
          [id]: rejectedRefusal({ reason: affordance === null ? "ACTION_MISMATCH" : "AFFORDANCE_DISABLED", reasonCode: affordance?.reason_code ?? null }),
        }));
        return;
      }
      const intent = `${id}@${interaction.revision}`;
      const key = cancelKeys.current.get(intent) ?? newClientKey();
      cancelKeys.current.set(intent, key);
      setCancelsPending((current) => new Set(current).add(id));
      setCancelRefusals((current) => ({ ...current, [id]: null }));
      try {
        const answer = await aiNativeApi.cancelInteraction(id, { revision: interaction.revision, idempotency_key: key });
        cancelKeys.current.delete(intent);
        setProjection((current) => adoptInteraction(current, answer.interaction));
        void refetchRef.current();
      } catch (error) {
        const refusal = toAiNativeRefusal(error);
        /* A typed answer (expired, superseded, not found) ends this intent; a transport failure keeps the key for a retry. */
        if (refusal.status !== 0) cancelKeys.current.delete(intent);
        setCancelRefusals((current) => ({ ...current, [id]: refusal }));
        if (refusal.conflict !== null) void refetchRef.current();
      } finally {
        setCancelsPending((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    },
    [cancelsPending, projection.interactionAt, snapshot],
  );

  /* S12-P29 (F26): a reply moves the task like a send does, so the composer waits for a read after its receipt too. A send in flight ends on its own read. */
  const readAfterReceipt = useCallback(async () => {
    if (sendingRef.current) {
      void refetchRef.current();
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      await readBounded();
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [readBounded]);

  const replyAffordance = useCallback(
    (interaction: Interaction) =>
      replyAffordanceFor(
        snapshot?.available_actions ?? null,
        snapshot?.event_cursor ?? null,
        interaction,
        projection.interactionAt[interaction.interaction_id] ?? null,
      ),
    [projection.interactionAt, snapshot],
  );

  const reply = useCallback(
    async (interaction: Interaction, answers: InteractionAnswer[] | null) => {
      const affordance = replyAffordance(interaction);
      const outcome = await dispatcher.dispatch(
        affordance,
        {
          action_id: "interactions.reply",
          interactionId: interaction.interaction_id,
          revision: interaction.revision,
          ...(answers === null ? { skipped: true } : { answers }),
        },
        interaction.context_revision,
      );
      if (outcome.kind === "refused") setActionRefusal(outcome.refusal);
      else setActionRefusal(null);
      if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
      if (outcome.kind === "ok") {
        /* The server's copy carries the recorded answer (B7); the card keeps it in place. */
        setProjection((current) => adoptInteraction(current, outcome.value.interaction));
        void readAfterReceipt();
      }
      return outcome;
    },
    [dispatcher, readAfterReceipt, replyAffordance, workspace],
  );

  const value: ConversationValue = {
    projection,
    activityState,
    activityTruncated,
    transport: stream.transport,
    reconnect: stream.reconnect,
    draft,
    setDraft,
    unsaved: draft.trim().length > 0,
    mode,
    setMode: (next) => void setMode(next),
    modeRefusal,
    sending,
    sendRefusal,
    sendBlockedReason,
    send,
    sendMessage,
    retryTurnId,
    retryAffordance,
    retryText,
    retryTurn,
    control,
    controlPending, // S12-P4B
    cancelInteraction,
    cancelRefusal: (interactionId) => cancelRefusals[interactionId] ?? null,
    cancelPending: (interactionId) => cancelsPending.has(interactionId),
    reply,
    replyAffordance,
    actionRefusal,
    controlNote,
    evidenceSource: snapshot?.evidence_source ?? null,
    modePending: pendingMode,
    attachments,
    toggleAttachment,
  };
  return <ConversationContext.Provider value={value}>{children}</ConversationContext.Provider>;
}

export function useConversation(): ConversationValue {
  const value = useContext(ConversationContext);
  if (!value) throw new Error("useConversation must be used inside ConversationProvider");
  return value;
}
