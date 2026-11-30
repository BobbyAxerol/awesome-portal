/**
 * AI Native Loop — S10-A1 · live state from the session event stream
 * (DX-293, S10-B1 BR-40 / BR-68 / BR-78, F11-02).
 *
 * The server now names the entity behind a `snapshot.invalidated`
 * (`subject {kind, id, parent_id, revision, state}`) when an analysis
 * attempt, an experiment or a dispatch command moves. The subject is a set of
 * facts for a re-read, never a copy of the read: this module turns it into
 * the query keys the screens already hold, and the screens read them again
 * with their ETag. Nothing is written into a cached copy from an event.
 *
 * Polling stays the fallback. A screen stops its own poll only where an event
 * exists for what it polls: the session's stream is open and the server has
 * shown, in this session, that it announces that kind of subject (an older
 * server never sends a subject, so its clients keep polling). A transport
 * that closes or reconnects puts the polls back, and an event of a kind this
 * client does not know is ignored (DX-271).
 *
 * Kinds this client does not replace: the dispatch command's live progress
 * after admission is read on `GET commands/{id}` and never stored, so it has
 * no transition to announce (S10-B1 F14-05); 04 keeps its command poll and
 * the command subject only adds an immediate re-read.
 */

import type { QueryClient } from "@tanstack/react-query";

import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeAnalysis, AiNativeEvent, InvalidationReason, InvalidationSubject, PendingAttention } from "../api/types";
import type { TransportState } from "../api/eventStream";
import { UNKNOWN_STATE } from "./axes";
import { readAfterRead } from "./readAfterRead"; // S12-A3 W3E (F76)
import { isActive } from "./writeIndicator";

/** What one invalidation reason makes this client read again, beyond the snapshot every reason re-reads. */
export type LiveRead = "snapshot" | "subject" | "provider";

/**
 * F11-02 · every invalidation reason the contract publishes, each with the
 * reads it causes. Exhaustive by type: a new reason fails the build here
 * instead of being refetched by accident. A reason this client does not know
 * (a newer server) re-reads the snapshot only.
 */
export const INVALIDATION_READS: Record<InvalidationReason, readonly LiveRead[]> = {
  CONTEXT_UPDATED: ["snapshot"],
  INTERACTION_CHANGED: ["snapshot"],
  TASK_STATE_CHANGED: ["snapshot"],
  ATTEMPT_ENDED: ["snapshot"],
  AUTHORING_CHANGED: ["snapshot"],
  EXPERIMENT_CHANGED: ["snapshot", "subject"],
  REVIEW_CHANGED: ["snapshot"],
  PROVIDER_CHANGED: ["snapshot", "provider"],
  CONSENT_CHANGED: ["snapshot", "provider"],
  ANALYSIS_CHANGED: ["snapshot", "subject"],
  SELECTION_CHANGED: ["snapshot"],
  BRANCH_CHANGED: ["snapshot", "subject"], // S11-C2 (B4-F15-05)
};

/** The reads of one reason; an unknown reason reads the snapshot only. */
export function readsOf(reason: string): readonly LiveRead[] {
  return (INVALIDATION_READS as Record<string, readonly LiveRead[] | undefined>)[reason] ?? ["snapshot"];
}

/**
 * F11-02 · every pending-attention kind the snapshot publishes, in words.
 * Exhaustive by type; an unknown kind reads the typed `unknown state` words.
 */
export const ATTENTION_WORDS: Record<PendingAttention["kind"], string> = {
  INTERACTION: "a question waits for your answer",
  PROVIDER_FAILED: "the provider failed the last attempt",
  STOPPED: "the last attempt was stopped",
  EXPERIMENT: "an experiment needs attention",
  EGRESS_CONSENT: "the next attempt needs your egress consent",
};

export function attentionWords(kind: string): string {
  return (ATTENTION_WORDS as Record<string, string | undefined>)[kind] ?? `${UNKNOWN_STATE} · not supported by this client`;
}

/** The subject kinds this client re-reads on (the others are ignored, DX-271). */
export type SubjectKind = InvalidationSubject["kind"];
const KNOWN_SUBJECTS: Record<SubjectKind, true> = { ANALYSIS_ATTEMPT: true, EXPERIMENT: true, COMMAND: true, VIEW_SELECTION: true, PREVIEW: true /* S11-B3 (BR-53) */,
  BRANCH: true /* S11-C2 (B4-F15-05) */ };

/** The subject of a `snapshot.invalidated`, when it names one of a known kind; null otherwise. */
export function subjectOf(event: Pick<AiNativeEvent, "type" | "payload">): InvalidationSubject | null {
  if (event.type !== "snapshot.invalidated") return null;
  const subject = (event.payload as { subject?: InvalidationSubject }).subject;
  if (!subject || typeof subject !== "object" || !(subject.kind in KNOWN_SUBJECTS)) return null;
  return subject;
}

/** The reason of a `snapshot.invalidated`, verbatim (null for any other event). */
export function reasonOf(event: Pick<AiNativeEvent, "type" | "payload">): string | null {
  if (event.type !== "snapshot.invalidated") return null;
  const reason = (event.payload as { reason_code?: unknown }).reason_code;
  return typeof reason === "string" ? reason : null;
}

/**
 * The cached reads one subject names, as query keys of this actor and
 * workspace: the analysis of an attempt (and the session's list, where a new
 * agent analysis first appears), the experiment (detail and list), the
 * command with its experiment. A selection re-reads the snapshot only.
 * S11-B3 (BR-53): a preview re-reads the preview and its draft's list (the
 * `draftKeys` shape of `drafts.ts`, spelled here to keep this module free of
 * the drafts state).
 */
export function subjectKeys(actor: string, workspaceKey: string, sessionId: string, subject: InvalidationSubject): (readonly unknown[])[] {
  switch (subject.kind) {
    case "ANALYSIS_ATTEMPT":
      return subject.parent_id
        ? [aiNativeKeys.analysis(actor, workspaceKey, subject.parent_id), aiNativeKeys.analyses(actor, workspaceKey, sessionId)]
        : [aiNativeKeys.analyses(actor, workspaceKey, sessionId)];
    case "EXPERIMENT":
      return [aiNativeKeys.experiment(actor, workspaceKey, subject.id), aiNativeKeys.experiments(actor, workspaceKey, sessionId)];
    case "COMMAND":
      return [
        aiNativeKeys.command(actor, workspaceKey, subject.id),
        ...(subject.parent_id ? [aiNativeKeys.experiment(actor, workspaceKey, subject.parent_id)] : []),
      ];
    case "VIEW_SELECTION":
      return [];
    case "PREVIEW":
      return [
        [...aiNativeKeys.scope(actor, workspaceKey), "drafts", "preview", subject.id],
        ...(subject.parent_id ? [[...aiNativeKeys.scope(actor, workspaceKey), "drafts", "previews", subject.parent_id]] : []),
      ];
    case "BRANCH":
      // S11-C2 (B4-F15-05): a child was created from the session whose stream carried the event; its branch list re-reads with its ETag.
      return [aiNativeKeys.branches(actor, workspaceKey, sessionId)];
  }
}

/** What the stream of one session proves right now: is it open, and which subject kinds has the server announced. */
export interface LiveState {
  sessionId: string;
  open: boolean;
  announces: readonly SubjectKind[];
}

/** The cache entry that holds the live state of one session (never sent anywhere). */
export function liveKey(actor: string, workspaceKey: string, sessionId: string) {
  return [...aiNativeKeys.scope(actor, workspaceKey), "live", sessionId] as const;
}

export function readLive(client: QueryClient, actor: string, workspaceKey: string, sessionId: string | null): LiveState | null {
  if (sessionId === null) return null;
  return client.getQueryData<LiveState>(liveKey(actor, workspaceKey, sessionId)) ?? null;
}

/**
 * True when an event replaces the poll of this kind for this session: the
 * stream is open and the server announced this kind in this session.
 */
export function eventCovers(live: LiveState | null, kind: SubjectKind): boolean {
  return live !== null && live.open && live.announces.includes(kind);
}

/** True when the cached live state of the session covers this kind (see `eventCovers`). */
export function liveCovers(client: QueryClient, actor: string, workspaceKey: string, sessionId: string | null, kind: SubjectKind): boolean {
  return eventCovers(readLive(client, actor, workspaceKey, sessionId), kind);
}

/** The next live state after the transport or a subject moved; the same object when nothing changed. */
export function nextLive(current: LiveState | null, sessionId: string, change: { transport?: TransportState; subject?: SubjectKind }): LiveState {
  const base: LiveState = current && current.sessionId === sessionId ? current : { sessionId, open: false, announces: [] };
  const open = change.transport === undefined ? base.open : change.transport === "open";
  const announces = change.subject && !base.announces.includes(change.subject) ? [...base.announces, change.subject] : base.announces;
  return open === base.open && announces === base.announces ? base : { sessionId, open, announces };
}

/**
 * Records a transport or subject change of one session. When an event stops
 * covering a kind (the stream closed or is reconnecting), the reads that
 * stopped polling are read again, which puts their poll back.
 */
export function noteLive(client: QueryClient, actor: string, workspaceKey: string, sessionId: string, change: { transport?: TransportState; subject?: SubjectKind }): LiveState {
  const key = liveKey(actor, workspaceKey, sessionId);
  const current = client.getQueryData<LiveState>(key) ?? null;
  const next = nextLive(current, sessionId, change);
  if (next === current) return next;
  client.setQueryData(key, next);
  if (current !== null && current.open && !next.open) {
    for (const kind of current.announces) {
      if (kind === "ANALYSIS_ATTEMPT") {
        void client.invalidateQueries({
          queryKey: [...aiNativeKeys.scope(actor, workspaceKey), "analysis"],
          refetchType: "active",
          predicate: (query) => {
            const body = (query.state.data as { body?: AiNativeAnalysis } | undefined)?.body;
            return body !== undefined && body.session_id === sessionId && isActive(body);
          },
        });
      }
    }
  }
  return next;
}

/**
 * One event of the stream (or of the Activity read): a known subject proves
 * the server announces its kind, and its reads are revalidated with ETag.
 * Returns the subject it acted on, or null.
 * S12-A3 W3E (F76): an event's re-read never replaces the read in flight; one read follows it (`readAfterRead`, F72's rule for
 * the snapshot). Under a burst each event cancelled the subject read before it could answer.
 */
export function applyLiveEvent(client: QueryClient, actor: string, workspaceKey: string, sessionId: string, event: AiNativeEvent, options: { reread: boolean }): InvalidationSubject | null {
  const reason = reasonOf(event);
  if (reason === null) return null;
  const reads = readsOf(reason);
  if (options.reread && reads.includes("provider")) readAfterRead(client, aiNativeKeys.provider(actor, workspaceKey), { exact: false });
  const subject = subjectOf(event);
  if (subject === null) return null;
  noteLive(client, actor, workspaceKey, sessionId, { subject: subject.kind });
  if (options.reread) {
    for (const key of subjectKeys(actor, workspaceKey, sessionId, subject)) readAfterRead(client, key);
  }
  return subject;
}
