/**
 * AI Native Loop — workspace drafts, proposals, restore, previews and the
 * source picker read (S4-B1 / S4-B2 as built; S4_COMMON routes 1–14 and 19;
 * spec 02 §7 rows Draft, Preview, Apply / Reject / Undo, Picker).
 *
 * The same rules as `aiNativeClient.ts` and `analysisClient.ts`: same-origin,
 * every shape an alias into the generated contract, revalidatable reads go
 * out with `If-None-Match` and a `304` answers `NOT_MODIFIED` (the copy in
 * hand is still exact), every write carries the CSRF header and the
 * idempotency key the caller minted for that click intent (DX-116).
 *
 * What this file adds: a drafts refusal keeps its typed `details` (the
 * current head of a 409 `DRAFT_HEAD_CONFLICT` / `PROPOSAL_BASE_STALE`, the
 * registered version of `DRAFT_HEAD_REGISTERED`, `retry_after_ms` of a 503)
 * on a `DraftsApiError`, so the editor can name the current head without
 * reading the server's sentence. A write answer says whether it was a
 * replay (`200`) or a new effect (`201` / `202`).
 *
 * What it never does: build a URL from model text, parse an id or a cursor,
 * retry a write on its own, poll (the hooks own the poll), apply an edit in
 * the browser, or hold any authority in browser storage.
 */

import { CSRF_HEADER, csrfTokenFromCookie } from "../../../auth/authApi";
import { PortalApiError } from "../../../lib/api";
import { AI_NATIVE_API, NOT_MODIFIED, type Fresh } from "./aiNativeClient";
import type {
  AiNativeAuthoringSources,
  AiNativeDraft,
  AiNativeDraftColdEntry,
  AiNativeDraftCreateRequest,
  AiNativeDraftListPage,
  AiNativeDraftRestoreRequest,
  AiNativeDraftRevision,
  AiNativeDraftRevisionContract,
  AiNativeDraftRevisionCreateRequest,
  AiNativeDraftRevisionListPage,
  AiNativeDraftWriteReceipt,
  AiNativeDraftsErrorDetails,
  AiNativePreview,
  AiNativePreviewCreateRequest,
  AiNativePreviewListPage,
  AiNativeProposal,
  AiNativeProposalApplyRequest,
  AiNativeProposalDetail,
  AiNativeProposalListPage,
  AiNativeProposalRejectRequest,
  AiNativeRegisteredSource,
} from "./types";

/** The typed details a drafts / authoring refusal may carry (never parsed from the message). */
export type DraftsErrorDetails = AiNativeDraftsErrorDetails & {
  native_code?: string;
  native_status?: number;
  retry_after_ms?: number;
  queue_position?: number;
};

/** A refusal of a drafts, preview or sources route with its typed details. */
export class DraftsApiError extends PortalApiError {
  readonly details: DraftsErrorDetails | null;
  readonly retryAfterSeconds: string | null;

  constructor(message: string, status: number, code: string | null, requestId: string | null, details: DraftsErrorDetails | null, retryAfterSeconds: string | null) {
    super(message, status, code, requestId);
    this.name = "DraftsApiError";
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The typed details of a refusal, when it is a drafts refusal that carried them. */
export function draftsDetails(error: unknown): DraftsErrorDetails | null {
  return error instanceof DraftsApiError ? error.details : null;
}

/** A write answer: the server's document and whether it replayed an earlier effect (`200`). */
export interface Written<T> {
  body: T;
  replayed: boolean;
  status: number;
}

async function failure(response: Response): Promise<DraftsApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | null = null;
  let requestId: string | null = response.headers.get("x-request-id");
  let details: DraftsErrorDetails | null = null;
  try {
    const problem = (await response.json()) as { error?: { code?: string; message?: string }; request_id?: string; details?: DraftsErrorDetails };
    if (problem?.error?.message) message = problem.error.message;
    code = problem?.error?.code ?? null;
    requestId = problem?.request_id ?? requestId;
    details = problem?.details ?? null;
  } catch {
    /* non-JSON error body: keep the status line the server gave */
  }
  return new DraftsApiError(message, response.status, code, requestId, details, response.headers.get("Retry-After"));
}

async function read<T>(path: string, etag: string | null | undefined, signal?: AbortSignal): Promise<Fresh<T>> {
  const headers: Record<string, string> = {};
  if (etag) headers["If-None-Match"] = etag;
  const response = await fetch(path, { method: "GET", credentials: "same-origin", signal, headers });
  if (response.status === 304) return NOT_MODIFIED;
  if (!response.ok) throw await failure(response);
  return { body: (await response.json()) as T, etag: response.headers.get("ETag") };
}

async function write<T>(path: string, body: unknown, signal?: AbortSignal): Promise<Written<T>> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const csrf = csrfTokenFromCookie();
  if (csrf) headers[CSRF_HEADER] = csrf;
  const response = await fetch(path, { method: "POST", credentials: "same-origin", signal, headers, body: JSON.stringify(body) });
  if (!response.ok) throw await failure(response);
  return { body: (await response.json()) as T, replayed: response.status === 200, status: response.status };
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

export const draftsApi = {
  /** Route 1 `aiNativeDraftCreateV1` — 201 new / 200 replay; 422 origin refusals (built-in, not readable, template unknown). */
  create: (body: AiNativeDraftCreateRequest, signal?: AbortSignal) => write<AiNativeDraft>(`${AI_NATIVE_API}/drafts`, body, signal),

  /** Route 2 `aiNativeDraftListV1` — the drafts of a session (or the workspace), one page. */
  list: (options: { sessionId?: string | null; cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeDraftListPage>(`${AI_NATIVE_API}/drafts${query({ session_id: options.sessionId, cursor: options.cursor })}`, options.etag, options.signal),

  /** Route 3 `aiNativeDraftGetV1` — the draft with its head header and registration state. */
  get: (draftId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeDraft>(`${AI_NATIVE_API}/drafts/${seg(draftId)}`, options.etag, options.signal),

  /** Route 4 `aiNativeDraftRevisionListV1` — revision headers, newest first. */
  revisions: (draftId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeDraftRevisionListPage>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/revisions${query({ cursor: options.cursor })}`, options.etag, options.signal),

  /** Route 5 `aiNativeDraftRevisionGetV1` — one immutable revision with its exact source and plot binding. */
  revision: (draftId: string, revisionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeDraftRevision>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/revisions/${seg(revisionId)}`, options.etag, options.signal),

  /** Route 6 `aiNativeDraftRevisionCreateV1` (`drafts.save_revision`) — CAS on `expected_head_revision_id`; 409 `DRAFT_HEAD_CONFLICT` names the head. */
  saveRevision: (draftId: string, body: AiNativeDraftRevisionCreateRequest, signal?: AbortSignal) =>
    write<AiNativeDraftWriteReceipt>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/revisions`, body, signal),

  /** Route 7 `aiNativeDraftRestoreV1` (`draft.restore`) — a new RESTORE checkpoint with the bytes of an earlier revision; nothing deleted. */
  restore: (draftId: string, body: AiNativeDraftRestoreRequest, signal?: AbortSignal) =>
    write<AiNativeDraftWriteReceipt>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/restore`, body, signal),

  /** Route 8 `aiNativeProposalListV1` — proposals of a draft (STALE derived by the server). */
  proposals: (draftId: string, options: { state?: string | null; cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeProposalListPage>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/proposals${query({ state: options.state, cursor: options.cursor })}`, options.etag, options.signal),

  /** Route 9 `aiNativeProposalGetV1` — the proposal plus the candidate text it would apply. */
  proposal: (proposalId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeProposalDetail>(`${AI_NATIVE_API}/proposals/${seg(proposalId)}`, options.etag, options.signal),

  /** Route 10 `aiNativeProposalApplyV1` (`proposal.apply`) — 201 new checkpoint / 200 replay; 409 `PROPOSAL_BASE_STALE` with the current head. */
  apply: (proposalId: string, body: AiNativeProposalApplyRequest, signal?: AbortSignal) =>
    write<AiNativeDraftWriteReceipt>(`${AI_NATIVE_API}/proposals/${seg(proposalId)}/apply`, body, signal),

  /** Route 11 `aiNativeProposalRejectV1` (`proposal.reject`) — the proposal REJECTED; the accepted source untouched. */
  reject: (proposalId: string, body: AiNativeProposalRejectRequest, signal?: AbortSignal) =>
    write<AiNativeProposal>(`${AI_NATIVE_API}/proposals/${seg(proposalId)}/reject`, body, signal),

  /** Route 12 `aiNativePreviewCreateV1` (`preview.request`) — 202 QUEUED / 200 reuse or replay; never applies source. */
  createPreview: (body: AiNativePreviewCreateRequest, signal?: AbortSignal) => write<AiNativePreview>(`${AI_NATIVE_API}/previews`, body, signal),

  /** Route 13 `aiNativePreviewGetV1` — one preview with its first points page (`points_cursor` for the next). */
  preview: (previewId: string, options: { pointsCursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativePreview>(`${AI_NATIVE_API}/previews/${seg(previewId)}${query({ points_cursor: options.pointsCursor })}`, options.etag, options.signal),

  /** Route 14 `aiNativePreviewListV1` — previews of a draft newest first, with the current and running TARGET ids. */
  previews: (draftId: string, options: { mode?: string | null; cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativePreviewListPage>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/previews${query({ mode: options.mode, cursor: options.cursor })}`, options.etag, options.signal),

  /** Route 19 `aiNativeAuthoringSourcesListV1` — the picker: registered versions and workspace drafts, two sections never merged. */
  sources: (options: { registeredCursor?: string | null; draftsCursor?: string | null; alphaId?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeAuthoringSources>(
      `${AI_NATIVE_API}/authoring/sources${query({ registered_cursor: options.registeredCursor, drafts_cursor: options.draftsCursor, alpha_id: options.alphaId })}`,
      options.etag,
      options.signal,
    ),

  // S11-B1
  /** `aiNativeDraftRevisionContractGetV1` (BR-60) — the static `ALPHA_CONTRACT` read of one revision: declarations, value sources, required pins, spans. */
  contract: (draftId: string, revisionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeDraftRevisionContract>(`${AI_NATIVE_API}/drafts/${seg(draftId)}/revisions/${seg(revisionId)}/contract`, options.etag, options.signal),

  /** `aiNativeDraftColdEntryGetV1` (BR-49) — screen 02 without a session: Import source and New draft affordances (server truth). */
  coldEntry: (options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeDraftColdEntry>(`${AI_NATIVE_API}/drafts/cold-entry`, options.etag, options.signal),
  // end S11-B1

  /** A3 U-R3 (BR-11): `aiNativeRegisteredSourceGetV1` — the registered bytes of a version (also one registered outside AI Native), read-only. */
  registeredSource: (alphaVersionId: string, alphaId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeRegisteredSource>(`${AI_NATIVE_API}/alpha-versions/${seg(alphaVersionId)}/source${query({ alpha_id: alphaId })}`, options.etag, options.signal),
} as const;
