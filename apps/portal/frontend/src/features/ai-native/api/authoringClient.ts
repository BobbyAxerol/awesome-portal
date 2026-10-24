/**
 * AI Native Loop — authoring operations of screen 03 Refine candidate (S4-A2;
 * S4_COMMON routes 15–18, DX-124, DX-125; spec 03 §7 rows Check and
 * Register). Drafts, previews and the picker read go through S4-A1's
 * `draftsClient.ts` (one client per route, never two).
 *
 * The same rules as `aiNativeClient.ts` and `analysisClient.ts`: same-origin,
 * every shape an alias into the generated contract, revalidatable reads go
 * out with `If-None-Match` and a `304` answers `NOT_MODIFIED` (the copy in
 * hand is still exact), every write carries the CSRF header and the
 * idempotency key the caller minted for one user intent.
 *
 * What this file adds: an authoring refusal keeps its typed `details`
 * (`native_code` / `native_status` of an upstream Import refusal,
 * `retry_after_ms` of a 503) on an `AuthoringApiError`, so Problems can print
 * the upstream code verbatim (`409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED`)
 * without reading the server's sentence.
 *
 * What it never does: call `register` without the reviewed digest, mint an
 * id, retry a write on its own, poll (the screen owns the one poll loop),
 * build a URL from model text, or hold any authority in browser storage.
 */

import { CSRF_HEADER, csrfTokenFromCookie } from "../../../auth/authApi";
import { PortalApiError } from "../../../lib/api";
import { AI_NATIVE_API, NOT_MODIFIED, type Fresh } from "./aiNativeClient";
import type {
  AiNativeAuthoringErrorBody,
  AiNativeAuthoringErrorDetails,
  AiNativeRegistrationCreateRequest,
  AiNativeRegistrationReceipt,
  AiNativeValidation,
  AiNativeValidationCreateRequest,
  AiNativeValidationLatest,
} from "./types";

/** A refusal of an authoring / preview route with its typed details (never parsed from the message). */
export class AuthoringApiError extends PortalApiError {
  readonly details: AiNativeAuthoringErrorDetails | null;
  readonly retryAfterSeconds: string | null;

  constructor(
    message: string,
    status: number,
    code: string | null,
    requestId: string | null,
    details: AiNativeAuthoringErrorDetails | null,
    retryAfterSeconds: string | null,
  ) {
    super(message, status, code, requestId);
    this.name = "AuthoringApiError";
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The typed details of a refusal, when it is an authoring refusal that carried them. */
export function authoringDetails(error: unknown): AiNativeAuthoringErrorDetails | null {
  return error instanceof AuthoringApiError ? error.details : null;
}

async function failure(response: Response): Promise<AuthoringApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | null = null;
  let requestId: string | null = response.headers.get("x-request-id");
  let details: AiNativeAuthoringErrorDetails | null = null;
  try {
    const problem = (await response.json()) as Partial<AiNativeAuthoringErrorBody>;
    if (problem?.error?.message) message = problem.error.message;
    code = problem?.error?.code ?? null;
    requestId = problem?.request_id ?? requestId;
    details = problem?.details ?? null;
  } catch {
    /* non-JSON error body: keep the status line the server gave */
  }
  return new AuthoringApiError(message, response.status, code, requestId, details, response.headers.get("Retry-After"));
}

async function read<T>(path: string, etag: string | null | undefined, signal?: AbortSignal): Promise<Fresh<T>> {
  const headers: Record<string, string> = {};
  if (etag) headers["If-None-Match"] = etag;
  const response = await fetch(path, { method: "GET", credentials: "same-origin", signal, headers });
  if (response.status === 304) return NOT_MODIFIED;
  if (!response.ok) throw await failure(response);
  return { body: (await response.json()) as T, etag: response.headers.get("ETag") };
}

async function write<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const csrf = csrfTokenFromCookie();
  if (csrf) headers[CSRF_HEADER] = csrf;
  const response = await fetch(path, { method: "POST", credentials: "same-origin", signal, headers, body: JSON.stringify(body) });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

const seg = encodeURIComponent;

export const authoringApi = {
  /**
   * `aiNativeAuthoringValidationCreateV1` — Check candidate on the exact bytes
   * of one revision: 201 new record, 200 replay or reuse of an unexpired
   * record on the same bytes (`already checked`). 409 `VALIDATION_DIGEST_MISMATCH`
   * when the bytes are not the ones the reader saw.
   */
  createValidation: (body: AiNativeValidationCreateRequest, signal?: AbortSignal) =>
    write<AiNativeValidation>(`${AI_NATIVE_API}/authoring/validations`, body, signal),

  /** `aiNativeAuthoringValidationGetV1` — one record, `expired` derived by the server at read time. */
  validation: (validationId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeValidation>(`${AI_NATIVE_API}/authoring/validations/${seg(validationId)}`, options.etag, options.signal),

  /**
   * `aiNativeAuthoringRegistrationCreateV1` — Register DRAFT: 201 NEW, 200 replay
   * or REUSED_EXISTING. `acknowledged_source_digest` is the digest the review
   * card showed (409 `REGISTRATION_ACK_MISMATCH` otherwise). Never activates.
   */
  createRegistration: (body: AiNativeRegistrationCreateRequest, signal?: AbortSignal) =>
    write<AiNativeRegistrationReceipt>(`${AI_NATIVE_API}/authoring/registrations`, body, signal),

  /** `aiNativeAuthoringRegistrationGetV1` — one stored receipt. */
  registration: (registrationId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeRegistrationReceipt>(`${AI_NATIVE_API}/authoring/registrations/${seg(registrationId)}`, options.etag, options.signal),

  // S11-B1
  /**
   * `aiNativeAuthoringValidationLatestGetV1` (BR-61) — the newest record on the
   * revision's exact bytes (head when `revisionId` is absent), FAIL / EXPIRED
   * kept across a reload; a record on other bytes comes only as `other_bytes`.
   */
  latestValidation: (draftId: string, options: { revisionId?: string | null; etag?: string | null; signal?: AbortSignal } = {}) => {
    const search = new URLSearchParams({ draft_id: draftId });
    if (options.revisionId) search.set("revision_id", options.revisionId);
    return read<AiNativeValidationLatest>(`${AI_NATIVE_API}/authoring/validations?${search.toString()}`, options.etag, options.signal);
  },
  // end S11-B1
} as const;
