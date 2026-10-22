/**
 * AI Native Loop — the eleven named operations of API_AND_TOOL §3.
 *
 * Same-origin, session-scoped, and nothing else. Every shape is an alias into
 * the generated `ai-native-session` contract (`./types`).
 *
 * Reads that the contract makes revalidatable (session list, snapshot, usage,
 * activity) go out with `If-None-Match` when a copy is held, and a `304`
 * answers `NOT_MODIFIED` — the `Fresh` pattern of `research/evidenceClient.ts`:
 * the copy in hand is still exact, so the caller keeps it. A 304 is never an
 * empty document.
 *
 * Every write carries the CSRF header (`x-portal-csrf`) and an idempotency key
 * the caller chose; a refusal is a `PortalApiError` built from the published
 * envelope `{ error: { code, message }, request_id }`, never a parsed message.
 *
 * What this module never does: build a URL from a model sentence, parse an id,
 * retry a write on its own, or hold any authority in browser storage.
 */

import { CSRF_HEADER, csrfTokenFromCookie } from "../../../auth/authApi";
import { PortalApiError } from "../../../lib/api";
import type {
  ActivityPage,
  AiNativeAlphaProfile,
  AiNativeErrorBody,
  AiNativeExposurePage,
  AiNativeObservation,
  AiNativeObservationCreateRequest,
  ContextPatchRequest,
  ContextPatchResult,
  InteractionReplyRequest,
  InteractionReplyResult,
  MessageSendRequest,
  SessionCreateRequest,
  SessionCreateResult,
  SessionListPage,
  SessionSnapshot,
  TaskControlRequest,
  TaskControlResult,
  TurnReceipt,
  TurnRetryRequest,
  UsageSummary,
} from "./types";

export const AI_NATIVE_API = "/api/v1/quantbt/ai-native";

/** The contract's ceilings, named once so tests can assert the client honours them. */
export const SESSION_LIST_LIMIT = 50;
export const ACTIVITY_PAGE_LIMIT = 200;

export const NOT_MODIFIED = Symbol("ai-native.not-modified");
/** A revalidatable read: the body with the validator that came with it. */
export interface Revalidated<T> {
  body: T;
  etag: string | null;
}
export type Fresh<T> = Revalidated<T> | typeof NOT_MODIFIED;

interface CallOptions {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  etag?: string | null;
  signal?: AbortSignal;
}

async function failure(response: Response): Promise<PortalApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | null = null;
  let requestId: string | null = response.headers.get("x-request-id");
  try {
    const problem = (await response.json()) as Partial<AiNativeErrorBody>;
    if (problem?.error?.message) message = problem.error.message;
    code = problem?.error?.code ?? null;
    requestId = problem?.request_id ?? requestId;
  } catch {
    /* non-JSON error body: keep the status line the server gave */
  }
  return new PortalApiError(message, response.status, code, requestId);
}

async function send(path: string, options: CallOptions): Promise<Response> {
  const method = options.method ?? "GET";
  const isWrite = method !== "GET";
  const csrf = isWrite ? csrfTokenFromCookie() : null;
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (csrf) headers[CSRF_HEADER] = csrf;
  if (!isWrite && options.etag) headers["If-None-Match"] = options.etag;
  return fetch(path, {
    method,
    credentials: "same-origin",
    signal: options.signal,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function read<T>(path: string, etag: string | null | undefined, signal?: AbortSignal): Promise<Fresh<T>> {
  const response = await send(path, { etag, signal });
  if (response.status === 304) return NOT_MODIFIED;
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as T;
  return { body, etag: response.headers.get("ETag") };
}

async function write<T>(path: string, method: "POST" | "PATCH", body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await send(path, { method, body, signal });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : "";
}

const seg = encodeURIComponent;

export const aiNativeApi = {
  /** `aiNativeSessionListV1` — keyset newest activity first, at most 50 rows. */
  listSessions: (
    options: { workspaceId?: string; cursor?: string | null; limit?: number; etag?: string | null; signal?: AbortSignal } = {},
  ) =>
    read<SessionListPage>(
      `${AI_NATIVE_API}/sessions${query({
        workspace_id: options.workspaceId,
        cursor: options.cursor,
        limit: Math.min(options.limit ?? SESSION_LIST_LIMIT, SESSION_LIST_LIMIT),
      })}`,
      options.etag,
      options.signal,
    ),

  /**
   * `aiNativeSessionCreateV1` — the first Send on 01. `workspace_id` may be
   * left out: the server then uses the Portal session's workspace (DX-28).
   */
  createSession: (body: SessionCreateRequest, signal?: AbortSignal) =>
    write<SessionCreateResult>(`${AI_NATIVE_API}/sessions`, "POST", body, signal),

  /** `aiNativeSessionSnapshotGetV1` — one read model per session + view context. */
  snapshot: (
    sessionId: string,
    options: { viewContextId?: string | null; etag?: string | null; signal?: AbortSignal } = {},
  ) =>
    read<SessionSnapshot>(
      `${AI_NATIVE_API}/sessions/${seg(sessionId)}/snapshot${query({ view_context_id: options.viewContextId })}`,
      options.etag,
      options.signal,
    ),

  /**
   * `aiNativeSessionEventsStreamV1` — the SSE URL. `EventSource` cannot carry
   * a header, so the resume cursor travels as `after_seq`; the browser's own
   * `Last-Event-ID` only matters on a native reconnect, which `eventStream.ts`
   * never lets happen.
   */
  eventsUrl: (sessionId: string, afterSeq: number | null) =>
    `${AI_NATIVE_API}/sessions/${seg(sessionId)}/events${query({ after_seq: afterSeq })}`,

  /** `aiNativeSessionContextPatchV1` — CAS on `expected_revision`; 409 on a miss. */
  patchContext: (sessionId: string, body: ContextPatchRequest, signal?: AbortSignal) =>
    write<ContextPatchResult>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/context`, "PATCH", body, signal),

  /** `aiNativeMessageSendV1` — 202 turn receipt; a replay returns the first receipt. */
  sendMessage: (sessionId: string, body: MessageSendRequest, signal?: AbortSignal) =>
    write<TurnReceipt>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/messages`, "POST", body, signal),

  /**
   * `aiNativeTurnRetryV1` — a new attempt of the same agent turn (DX-30); the
   * text is never sent again as a new message. `turnId` is the agent turn.
   */
  retryTurn: (turnId: string, body: TurnRetryRequest, signal?: AbortSignal) =>
    write<TurnReceipt>(`${AI_NATIVE_API}/turns/${seg(turnId)}/retry`, "POST", body, signal),

  /** `aiNativeTaskControlV1` — STOP cancels the model attempt only, never a run. */
  controlTask: (taskId: string, body: TaskControlRequest, signal?: AbortSignal) =>
    write<TaskControlResult>(`${AI_NATIVE_API}/tasks/${seg(taskId)}/control`, "POST", body, signal),

  /** `aiNativeInteractionReplyV1` — CONTEXT_ONLY; a stale revision is 409 SUPERSEDED. */
  replyInteraction: (interactionId: string, body: InteractionReplyRequest, signal?: AbortSignal) =>
    write<InteractionReplyResult>(
      `${AI_NATIVE_API}/interactions/${seg(interactionId)}/reply`,
      "POST",
      body,
      signal,
    ),

  /** `aiNativeUsageGetV1` — totals with availability; missing counters stay null. */
  usage: (sessionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<UsageSummary>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/usage`, options.etag, options.signal),

  /** `aiNativeActivityListV1` — typed events after a cursor (the Activity tab after reload). */
  activity: (
    sessionId: string,
    options: { afterSeq?: number | null; limit?: number; etag?: string | null; signal?: AbortSignal } = {},
  ) =>
    read<ActivityPage>(
      `${AI_NATIVE_API}/sessions/${seg(sessionId)}/activity${query({
        after_seq: options.afterSeq,
        limit: Math.min(options.limit ?? ACTIVITY_PAGE_LIMIT, ACTIVITY_PAGE_LIMIT),
      })}`,
      options.etag,
      options.signal,
    ),

  /* ---------------------------------------------- S2 wave 2 (S2_W2_COMMON) */

  /**
   * `GET profiles/{alpha_id}` — the alpha research profile projection: newest
   * first, at most 50 records per list, `complete=false` with `continuation`
   * when cut. Revalidatable like the other reads.
   */
  profile: (alphaId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeAlphaProfile>(
      `${AI_NATIVE_API}/profiles/${seg(alphaId)}${query({ cursor: options.cursor })}`,
      options.etag,
      options.signal,
    ),

  /** `POST observations` — 201 with the recorded observation; 422 when a ref does not resolve or a value is unsourced. */
  createObservation: (body: AiNativeObservationCreateRequest, signal?: AbortSignal) =>
    write<AiNativeObservation>(`${AI_NATIVE_API}/observations`, "POST", body, signal),

  /** `GET sessions/{session_id}/exposures` — the exposure ledger of one session (written server-side at delivery, DX-81). */
  exposures: (sessionId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeExposurePage>(
      `${AI_NATIVE_API}/sessions/${seg(sessionId)}/exposures${query({ cursor: options.cursor })}`,
      options.etag,
      options.signal,
    ),
} as const;

/** A fresh client key. Never derived from content, never reused across commands. */
export function newClientKey(): string {
  return crypto.randomUUID();
}
