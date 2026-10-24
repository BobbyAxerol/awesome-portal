/**
 * AI Native Loop — market context and analysis operations (S3-B1 as built;
 * V11 §11.2 `market-context/*`, `analyses/*`; spec 02 §7 rows Data and
 * Analysis).
 *
 * The same rules as `aiNativeClient.ts`, kept for these routes: same-origin,
 * every shape an alias into the generated contract, revalidatable reads go
 * out with `If-None-Match` and a `304` answers `NOT_MODIFIED` (the copy in
 * hand is still exact), every write carries the CSRF header and a key the
 * caller chose.
 *
 * What this file adds: the analysis refusal keeps its typed `details`
 * (`queue_position` / `retry_after_ms` of a 503, `available_range` of a 409
 * range refusal, `interaction_id` of an allowance refusal) on an
 * `AnalysisApiError`, so the screen can say where the approval card is or
 * which range exists without reading the server's sentence.
 *
 * What it never does: build a URL from model text, parse an id or a cursor,
 * retry a write on its own, poll (the screen owns the one poll loop), or
 * hold any authority in browser storage.
 */

import { CSRF_HEADER, csrfTokenFromCookie } from "../../../auth/authApi";
import { PortalApiError } from "../../../lib/api";
import { AI_NATIVE_API, NOT_MODIFIED, type Fresh } from "./aiNativeClient";
import type {
  AiNativeAnalysis,
  AiNativeAnalysisCancelResult,
  AiNativeAnalysisCreateRequest,
  AiNativeAnalysisErrorBody,
  AiNativeAnalysisErrorDetails,
  AiNativeAnalysisListPage,
  AiNativeArtifactRowsPage,
  AiNativeBarsPage,
  AiNativeEpisodeRequest,
  AiNativeEpisodeSet,
  AiNativeMarketBinding,
  AiNativeMarketResolveRequest,
} from "./types";

/** DX-93: the server's page ceiling; the chart asks for one whole page. */
export const BARS_PAGE_MAX = 2048;

/** A refusal of an analysis route with its typed details (never parsed from the message). */
export class AnalysisApiError extends PortalApiError {
  readonly details: AiNativeAnalysisErrorDetails | null;
  /** `Retry-After` in seconds when the server sent one (503). */
  readonly retryAfterSeconds: string | null;

  constructor(
    message: string,
    status: number,
    code: string | null,
    requestId: string | null,
    details: AiNativeAnalysisErrorDetails | null,
    retryAfterSeconds: string | null,
  ) {
    super(message, status, code, requestId);
    this.name = "AnalysisApiError";
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The typed details of a refusal, when it is an analysis refusal that carried them. */
export function analysisDetails(error: unknown): AiNativeAnalysisErrorDetails | null {
  return error instanceof AnalysisApiError ? error.details : null;
}

async function failure(response: Response): Promise<AnalysisApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | null = null;
  let requestId: string | null = response.headers.get("x-request-id");
  let details: AiNativeAnalysisErrorDetails | null = null;
  try {
    const problem = (await response.json()) as Partial<AiNativeAnalysisErrorBody>;
    if (problem?.error?.message) message = problem.error.message;
    code = problem?.error?.code ?? null;
    requestId = problem?.request_id ?? requestId;
    details = problem?.details ?? null;
  } catch {
    /* non-JSON error body: keep the status line the server gave */
  }
  return new AnalysisApiError(message, response.status, code, requestId, details, response.headers.get("Retry-After"));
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

function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : "";
}

const seg = encodeURIComponent;

export const analysisApi = {
  /** `aiNativeMarketContextResolveV1` — 201 new / 200 replay; 409 `MARKET_RANGE_UNAVAILABLE` names the available range. */
  resolve: (body: AiNativeMarketResolveRequest, signal?: AbortSignal) =>
    write<AiNativeMarketBinding>(`${AI_NATIVE_API}/market-context/resolve`, body, signal),

  /** `aiNativeMarketContextGetV1` — the persisted binding, revalidatable. */
  binding: (bindingRef: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeMarketBinding>(`${AI_NATIVE_API}/market-context/${seg(bindingRef)}`, options.etag, options.signal),

  /** `aiNativeMarketContextBarsV1` — one page (≤ 2048 bars), gaps listed, never filled. */
  bars: (bindingRef: string, options: { cursor?: string | null; limit?: number; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeBarsPage>(
      `${AI_NATIVE_API}/market-context/${seg(bindingRef)}/bars${query({
        cursor: options.cursor,
        limit: Math.min(options.limit ?? BARS_PAGE_MAX, BARS_PAGE_MAX),
      })}`,
      options.etag,
      options.signal,
    ),

  /** `aiNativeMarketContextEpisodesV1` — synchronous scan; with `session_id` it is persisted as an EPISODES analysis. */
  episodes: (bindingRef: string, body: AiNativeEpisodeRequest, signal?: AbortSignal) =>
    write<AiNativeEpisodeSet>(`${AI_NATIVE_API}/market-context/${seg(bindingRef)}/episodes`, body, signal),

  /** `aiNativeAnalysisCreateV1` — 202 QUEUED (200 on replay); 503 no runner; 409 allowance spent (approval opened). */
  create: (body: AiNativeAnalysisCreateRequest, signal?: AbortSignal) =>
    write<AiNativeAnalysis>(`${AI_NATIVE_API}/analyses`, body, signal),

  /** `aiNativeAnalysisListV1` — the analyses of one session, one page. */
  list: (sessionId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeAnalysisListPage>(`${AI_NATIVE_API}/analyses${query({ session_id: sessionId, cursor: options.cursor })}`, options.etag, options.signal),

  /** `aiNativeAnalysisGetV1` — attempts, artifacts, usage vs estimate, coverage. */
  get: (analysisId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeAnalysis>(`${AI_NATIVE_API}/analyses/${seg(analysisId)}`, options.etag, options.signal),

  /** `aiNativeAnalysisRerunV1` — `Rerun · same binding`: a new attempt, earlier attempts and artifacts kept. */
  rerun: (analysisId: string, idempotencyKey: string, signal?: AbortSignal) =>
    write<AiNativeAnalysis>(`${AI_NATIVE_API}/analyses/${seg(analysisId)}/attempts`, { idempotency_key: idempotencyKey }, signal),

  // S10-A1
  /**
   * `aiNativeAnalysisCancelV1` (S10-B1, DX-294) — body `{}`, no key (idempotent by itself): 200 CANCELLED (a queued attempt,
   * written by the control side), 202 CANCEL_REQUESTED (SIGTERM sent; the worker ends it), 200 ALREADY_CANCELLED on a replay;
   * 409 ANALYSIS_ATTEMPT_TERMINAL / ANALYSIS_CANCEL_NOT_AVAILABLE; neutral 404.
   */
  cancel: (analysisId: string, attemptOrdinal: number, signal?: AbortSignal) =>
    write<AiNativeAnalysisCancelResult>(`${AI_NATIVE_API}/analyses/${seg(analysisId)}/attempts/${seg(String(attemptOrdinal))}/cancel`, {}, signal),
  // end S10-A1

  /** `aiNativeAnalysisRowsV1` — `Next page`: persisted rows past the inline cap, by the cursor the server published. */
  rows: (analysisId: string, cursor: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeArtifactRowsPage>(`${AI_NATIVE_API}/analyses/${seg(analysisId)}/rows${query({ cursor })}`, options.etag, options.signal),
} as const;
