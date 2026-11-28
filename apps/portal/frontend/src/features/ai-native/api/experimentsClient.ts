/**
 * AI Native Loop — experiments, plan revisions, approvals and dispatch
 * commands of screen 04 Verify with QuantBT (S5-A1; S5_COMMON frozen
 * contract routes 1–9, DX-142…DX-150; spec 04 §7 rows prepare / compile,
 * approve, reconcile, experiment read).
 *
 * The same rules as `draftsClient.ts` and `authoringClient.ts`: same-origin,
 * every shape an alias into the generated contract, revalidatable reads go
 * out with `If-None-Match` and a `304` answers `NOT_MODIFIED` (the copy in
 * hand is still exact), every write carries the CSRF header and the
 * idempotency key the caller minted for one user intent.
 *
 * What this file adds: an experiments refusal keeps its typed `details`
 * (current head of `PLAN_HEAD_CONFLICT`, `flags` of
 * `DISPATCH_DEPENDENCY_REQUIRED`, `retry_after_seconds` of `RETRY_NOT_YET`,
 * `native_code` of `PLAN_SETUP_UNAVAILABLE`) on an `ExperimentsApiError`, so
 * the screen can print them verbatim without reading the server's sentence.
 *
 * What it never does: mint a run id, read a run id from anywhere but a
 * server answer, retry a write on its own, poll (the hooks own the poll),
 * build a URL from model text, or hold any authority in browser storage.
 */

import { CSRF_HEADER, csrfTokenFromCookie } from "../../../auth/authApi";
import { PortalApiError } from "../../../lib/api";
import { AI_NATIVE_API, NOT_MODIFIED, type Fresh } from "./aiNativeClient";
import type {
  AiNativeApprovalCreateRequest,
  AiNativeApprovalReceipt,
  AiNativeCommandRead,
  AiNativeCommandReconcileRequest,
  AiNativeCommandReconcileResult,
  AiNativeCommandRetryDispatchRequest,
  AiNativeCommandRetryDispatchResult,
  AiNativeExperimentCreateRequest,
  AiNativeExperimentCreateResult,
  AiNativeExperimentDetail,
  AiNativeExperimentListPage,
  AiNativeExperimentsErrorBody,
  AiNativeExperimentsErrorDetails,
  AiNativePlanCompileRequest,
  AiNativePlanRevision,
  // S6-A1
  AiNativeApprovalRevokeRequest,
  AiNativeCommandRunCancelRequest,
  AiNativeControlReceipt,
  AiNativeDispatchRemainingRequest,
  AiNativeDispatchRemainingResult,
  AiNativeExperimentControlRequest,
  AiNativePlanSteerRequest,
  AiNativeRemainingPlanRequest,
  AiNativeRevokeReceipt,
  AiNativeRunCancelReceipt,
  SessionSnapshot,
  // end S6-A1
  /* S11-B5 */ AiNativeBatchContinuationReceipt,
  /* A3 W2D */ AiNativeFullVerificationReceipt,
  AiNativeFullVerificationRecordRequest,
  AiNativeBatchContinuationRequest,
  /* S12-P4B */ AiNativeBatchRunnerStatus,
} from "./types";

/** A refusal of an experiments route with its typed details (never parsed from the message). */
export class ExperimentsApiError extends PortalApiError {
  readonly details: AiNativeExperimentsErrorDetails | null;
  readonly retryAfterSeconds: string | null;

  constructor(message: string, status: number, code: string | null, requestId: string | null, details: AiNativeExperimentsErrorDetails | null, retryAfterSeconds: string | null) {
    super(message, status, code, requestId);
    this.name = "ExperimentsApiError";
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The typed details of a refusal, when it is an experiments refusal that carried them. */
export function experimentsDetails(error: unknown): AiNativeExperimentsErrorDetails | null {
  return error instanceof ExperimentsApiError ? error.details : null;
}

/** A write answer: the server's document and whether it replayed an earlier effect (`200`). */
export interface ExperimentWritten<T> {
  body: T;
  replayed: boolean;
  status: number;
}

async function failure(response: Response): Promise<ExperimentsApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | null = null;
  let requestId: string | null = response.headers.get("x-request-id");
  let details: AiNativeExperimentsErrorDetails | null = null;
  try {
    const problem = (await response.json()) as Partial<AiNativeExperimentsErrorBody>;
    if (problem?.error?.message) message = problem.error.message;
    code = problem?.error?.code ?? null;
    requestId = problem?.request_id ?? requestId;
    details = problem?.details ?? null;
  } catch {
    /* non-JSON error body: keep the status line the server gave */
  }
  return new ExperimentsApiError(message, response.status, code, requestId, details, response.headers.get("Retry-After"));
}

async function read<T>(path: string, etag: string | null | undefined, signal?: AbortSignal): Promise<Fresh<T>> {
  const headers: Record<string, string> = {};
  if (etag) headers["If-None-Match"] = etag;
  const response = await fetch(path, { method: "GET", credentials: "same-origin", signal, headers });
  if (response.status === 304) return NOT_MODIFIED;
  if (!response.ok) throw await failure(response);
  return { body: (await response.json()) as T, etag: response.headers.get("ETag") };
}

async function write<T>(path: string, body: unknown, signal?: AbortSignal): Promise<ExperimentWritten<T>> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const csrf = csrfTokenFromCookie();
  if (csrf) headers[CSRF_HEADER] = csrf;
  const response = await fetch(path, { method: "POST", credentials: "same-origin", signal, headers, body: JSON.stringify(body) });
  if (!response.ok) throw await failure(response);
  return { body: (await response.json()) as T, replayed: response.status === 200, status: response.status };
}

function query(params: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, value);
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : "";
}

const seg = encodeURIComponent;

export const experimentsApi = {
  /** Route 1 `aiNativeExperimentCreateV1` (`experiments.prepare`) — 201 new (+ revision 1 compiled when `spec` is given) / 200 replay. */
  create: (body: AiNativeExperimentCreateRequest, signal?: AbortSignal) =>
    write<AiNativeExperimentCreateResult>(`${AI_NATIVE_API}/experiments`, body, signal),

  /** Route 2 `aiNativeExperimentListV1` — the experiments of a session (or the workspace), newest first. */
  list: (options: { sessionId?: string | null; cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeExperimentListPage>(`${AI_NATIVE_API}/experiments${query({ session_id: options.sessionId, cursor: options.cursor })}`, options.etag, options.signal),

  /** Route 3 `aiNativeExperimentGetV1` — revision headers, approvals, command summaries, probe allowance. */
  get: (experimentId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeExperimentDetail>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}`, options.etag, options.signal),

  /** Route 4 `aiNativePlanCompileV1` (`Check plan`) — a new immutable revision; CAS on the head (409 `PLAN_HEAD_CONFLICT`). */
  compile: (experimentId: string, body: AiNativePlanCompileRequest, signal?: AbortSignal) =>
    write<AiNativePlanRevision>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/plans`, body, signal),

  /** Route 5 `aiNativePlanGetV1` — one plan revision. */
  plan: (planRevisionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativePlanRevision>(`${AI_NATIVE_API}/plans/${seg(planRevisionId)}`, options.etag, options.signal),

  /**
   * Route 6 `aiNativeExperimentApproveV1` (`experiments.approve`) — 202
   * `202 · dispatch intent · not a run`, the command carrying the outcome of
   * the synchronous dispatch so far (Q-02); 200 replay or natural dedupe.
   * `run` is always null: a run id comes only from the command.
   */
  approve: (experimentId: string, body: AiNativeApprovalCreateRequest, signal?: AbortSignal) =>
    write<AiNativeApprovalReceipt>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/approvals`, body, signal),

  /** Route 7 `aiNativeCommandGetV1` — the command with approval, attempts, reconcile receipts and the live observation. */
  command: (commandId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeCommandRead>(`${AI_NATIVE_API}/commands/${seg(commandId)}`, options.etag, options.signal),

  /** Route 8 `aiNativeCommandReconcileV1` (`commands.reconcile`) — a lookup, never a new intent. */
  reconcile: (commandId: string, body: AiNativeCommandReconcileRequest, signal?: AbortSignal) =>
    write<AiNativeCommandReconcileResult>(`${AI_NATIVE_API}/commands/${seg(commandId)}/reconcile`, body, signal),

  /** Route 9 `aiNativeCommandRetryDispatchV1` (`commands.retry_dispatch`) — the same command and client intent, after `retry_after` only. */
  retryDispatch: (commandId: string, body: AiNativeCommandRetryDispatchRequest, signal?: AbortSignal) =>
    write<AiNativeCommandRetryDispatchResult>(`${AI_NATIVE_API}/commands/${seg(commandId)}/dispatch`, body, signal),

  // S6-A1 · routes 10…15 and the explicit selection (S6_COMMON §Routes; routes 3 / 4 / 6 widen through the contract types above)
  /** Route 10 `aiNativeRemainingPlanV1` (`experiments.review_remaining`) — a new revision for the not-started nodes; carried keys unchanged. */
  remainingPlan: (experimentId: string, body: AiNativeRemainingPlanRequest, signal?: AbortSignal) =>
    write<AiNativePlanRevision>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/remaining-plan`, body, signal),

  /** Route 11 `aiNativePlanSteerV1` (`experiments.steer`) — `Cheapest check only` / `first`: a new revision that asks a new approval. */
  steer: (experimentId: string, body: AiNativePlanSteerRequest, signal?: AbortSignal) =>
    write<AiNativePlanRevision>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/steer`, body, signal),

  /** Route 12 `aiNativeExperimentDispatchRemainingV1` (`experiments.dispatch_remaining`) — one node per request, `202 · dispatch intent · not a run`. */
  dispatchRemaining: (experimentId: string, body: AiNativeDispatchRemainingRequest, signal?: AbortSignal) =>
    write<AiNativeDispatchRemainingResult>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/dispatch`, body, signal),

  /** Route 13 `aiNativeExperimentControlV1` (`experiments.pause_dispatch` / `resume_dispatch`) — the acknowledgment receipt; never cancels a run. */
  control: (experimentId: string, body: AiNativeExperimentControlRequest, signal?: AbortSignal) =>
    write<AiNativeControlReceipt>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/controls`, body, signal),

  /** Route 14 `aiNativeApprovalRevokeV1` (`approvals.revoke`) — undispatched nodes stop; admitted runs continue. Revoke is not cancel. */
  revoke: (approvalId: string, body: AiNativeApprovalRevokeRequest, signal?: AbortSignal) =>
    write<AiNativeRevokeReceipt>(`${AI_NATIVE_API}/approvals/${seg(approvalId)}/revoke`, body, signal),

  /** Route 15 `aiNativeCommandRunCancelV1` (`research.cancel_run`) — the upstream cancel answer verbatim; the command state never changes. */
  cancelRun: (commandId: string, body: AiNativeCommandRunCancelRequest, signal?: AbortSignal) =>
    write<AiNativeRunCancelReceipt>(`${AI_NATIVE_API}/commands/${seg(commandId)}/cancel-run`, body, signal),

  /** Snapshot with an explicit selection (DX-184): `experiment_id` + `node_id` query, checked by the server, never persisted (BR-78). */
  selectionSnapshot: (sessionId: string, options: { viewContextId: string; experimentId: string; nodeId: string | null; etag?: string | null; signal?: AbortSignal }) =>
    read<SessionSnapshot>(
      `${AI_NATIVE_API}/sessions/${seg(sessionId)}/snapshot${query({ view_context_id: options.viewContextId, experiment_id: options.experimentId, node_id: options.nodeId })}`,
      options.etag,
      options.signal,
    ),
  // end S6-A1

  // S11-B5 (BR-76) · the consented continuation; each step is route 12 above with `continuation_id` (no new dispatch route)
  /** `aiNativeExperimentContinuationV1` (`experiments.start_continuation` / `stop_continuation`) — START / STOP against the expected seq; never dispatches by itself. */
  continuation: (experimentId: string, body: AiNativeBatchContinuationRequest, signal?: AbortSignal) =>
    write<AiNativeBatchContinuationReceipt>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/continuation`, body, signal),
  /** A3 W2D `aiNativeExperimentFullVerificationRecordV1` — the run made from `Send to full verification`, recorded on the probe's experiment once the server read its CLONE_OF lineage; never starts a run. */
  recordFullVerification: (experimentId: string, body: AiNativeFullVerificationRecordRequest, signal?: AbortSignal) =>
    write<AiNativeFullVerificationReceipt>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/full-verifications`, body, signal),
  // end S11-B5

  // S12-P4B (QF-04-14)
  /**
   * `aiNativeExperimentContinuationRunnerGetV1` — consent / execution / runner presence and the driver the page follows
   * (BACKEND_RUNNER: the page must not step; PAGE_FALLBACK: only an open page steps). Revalidatable (ETag, `private, no-cache`).
   */
  runnerStatus: (experimentId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeBatchRunnerStatus>(`${AI_NATIVE_API}/experiments/${seg(experimentId)}/continuation/runner`, options.etag, options.signal),
  // end S12-P4B
} as const;
