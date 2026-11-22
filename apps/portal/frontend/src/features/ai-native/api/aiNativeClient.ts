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
  // S7-A2
  AiNativeCapsuleExportReceipt,
  // S11-B4
  AiNativeBranchCreateRequest,
  AiNativeBranchCreateResult,
  AiNativeBranchList,
  AiNativeCapsuleImportReceipt,
  AiNativeCapsuleImportRequest,
  AiNativeCapsuleList,
  AiNativeCapsuleSelection,
  AiNativeEvaluationScope,
  AiNativeEvaluationScopeSwitchRequest,
  AiNativeEvaluationScopeSwitchResult,
  // end S11-B4
  // S11-F1
  AiNativeBaselineComparability,
  AiNativeBrief,
  AiNativeBriefSaveRequest,
  AiNativeBriefSaveResult,
  // end S11-F1
  AiNativeAssessment, // S12-P10
  AiNativeAssessmentCreateRequest, // S12-P10
  AiNativeCapsuleExportRequest,
  AiNativeCapsuleManifest,
  AiNativeCompactionPage,
  AiNativeDecision,
  AiNativeDecisionAcceptRequest,
  AiNativeDecisionAcceptResult,
  AiNativeDecisionCreateRequest,
  AiNativeDecisionRejectRequest,
  AiNativeMemoryErrorBody,
  AiNativeMemoryErrorDetails,
  AiNativeProfileConflictErrorBody,
  AiNativeReadout,
  AiNativeRecordRetraction,
  AiNativeRecordRetractRequest,
  // S10-A1
  AiNativeCoreApproveRequest,
  AiNativeCoreApproveResult,
  AiNativeCoreEntry,
  AiNativeCoreEntryCreateRequest,
  AiNativeRecordAcceptance,
  AiNativeViewSelection,
  AiNativeViewSelectionRequest,
  // end S10-A1
  AiNativeResearchLineage,
  AiNativeReviewAttempt,
  AiNativeReviewAttemptReceipt,
  AiNativeReviewRequest,
  // end S7-A2
  // S8-A1
  AiNativeActorUsageSummary,
  AiNativeUsageTotals, // S11-A1
  AiNativeEgressConsent,
  AiNativeEgressConsentPage,
  AiNativeEgressConsentRequest,
  AiNativeEgressConsentRevokeRequest,
  AiNativeProviderCapabilities,
  AiNativeProviderPreference,
  AiNativeProviderPreferenceRequest,
  // end S8-A1
  // S12-P4B
  AiNativeLoopSummary,
  AiNativeUserPreferences,
  AiNativeUserPreferencesSaveRequest,
  AiNativeUserPreferencesSaveResult,
  InteractionCancelRequest,
  InteractionCancelResult,
  // end S12-P4B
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

  /**
   * S12-P4B (QF-SH-13) `aiNativeInteractionCancelV1` — closes an AWAITING_USER card at the revision read: no answer,
   * no default action, nothing granted; the task stops (INTERACTION_CANCELLED). 409 SUPERSEDED / EXPIRED otherwise.
   */
  cancelInteraction: (interactionId: string, body: InteractionCancelRequest, signal?: AbortSignal) =>
    write<InteractionCancelResult>(`${AI_NATIVE_API}/interactions/${seg(interactionId)}/cancel`, "POST", body, signal),

  /**
   * S12-P4B (QF-00-07) `aiNativeLoopSummaryGetV1` — the reader's own counts (scope ACTOR); a part whose flag is off is
   * null and named in `absent`. Revalidatable (ETag, `private, no-cache`); `workspace_id` left out = the Portal session's.
   */
  loopSummary: (options: { workspaceId?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeLoopSummary>(`${AI_NATIVE_API}/loop/summary${query({ workspace_id: options.workspaceId })}`, options.etag, options.signal),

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

// S7-A2
/* ------------------------------------------------- S7 · ANX-07 (S7_COMMON)
 *
 * The nine S7 routes (S7-1…S7-9) and the widened S2 writes, shared by
 * screens 05 and 06. A memory refusal keeps its typed `details` (per-run
 * readiness of `REVIEW_EVIDENCE_NOT_READY`, the budget of
 * `REVIEW_BUDGET_EXHAUSTED`, check / metric / revisions of a finding refusal)
 * and an accept conflict keeps `current_profile_revision` + `merge_view`, so
 * a screen prints them verbatim without reading the server's sentence.
 * Accept, reject and retract are user routes only; nothing here is called
 * from a model answer, and no write is retried by this module.
 */

/** A refusal of an S7 route with its typed details (never parsed from the message). */
export class MemoryApiError extends PortalApiError {
  readonly details: AiNativeMemoryErrorDetails | null;
  /** `PROFILE_REVISION_CONFLICT` of an accept: the revision now current and what was accepted since. */
  readonly profileConflict: Pick<AiNativeProfileConflictErrorBody, "current_profile_revision" | "merge_view"> | null;

  constructor(
    message: string,
    status: number,
    code: string | null,
    requestId: string | null,
    details: AiNativeMemoryErrorDetails | null,
    profileConflict: Pick<AiNativeProfileConflictErrorBody, "current_profile_revision" | "merge_view"> | null,
  ) {
    super(message, status, code, requestId);
    this.name = "MemoryApiError";
    this.details = details;
    this.profileConflict = profileConflict;
  }
}

/** The typed details of a refusal, when it is a memory refusal that carried them. */
export function memoryDetails(error: unknown): AiNativeMemoryErrorDetails | null {
  return error instanceof MemoryApiError ? error.details : null;
}

async function memoryFailure(response: Response): Promise<MemoryApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | null = null;
  let requestId: string | null = response.headers.get("x-request-id");
  let details: AiNativeMemoryErrorDetails | null = null;
  let profileConflict: MemoryApiError["profileConflict"] = null;
  try {
    const problem = (await response.json()) as Partial<AiNativeMemoryErrorBody> & Partial<AiNativeProfileConflictErrorBody>;
    if (problem?.error?.message) message = problem.error.message;
    code = problem?.error?.code ?? null;
    requestId = problem?.request_id ?? requestId;
    details = problem?.details ?? null;
    if (problem?.merge_view !== undefined || problem?.current_profile_revision !== undefined) {
      profileConflict = { current_profile_revision: problem.current_profile_revision ?? null, merge_view: problem.merge_view };
    }
  } catch {
    /* non-JSON error body: keep the status line the server gave */
  }
  return new MemoryApiError(message, response.status, code, requestId, details, profileConflict);
}

async function memoryRead<T>(path: string, etag: string | null | undefined, signal?: AbortSignal): Promise<Fresh<T>> {
  const response = await send(path, { etag, signal });
  if (response.status === 304) return NOT_MODIFIED;
  if (!response.ok) throw await memoryFailure(response);
  return { body: (await response.json()) as T, etag: response.headers.get("ETag") };
}

async function memoryWrite<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await send(path, { method: "POST", body, signal });
  if (!response.ok) throw await memoryFailure(response);
  return (await response.json()) as T;
}

export const memoryApi = {
  /** S7-1 `aiNativeReviewRequestV1` (`reviews.request`) — 202 GENERATING receipt, 200 on a replay; never a QuantBT run. */
  requestReview: (body: AiNativeReviewRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeReviewAttemptReceipt>(`${AI_NATIVE_API}/reviews`, body, signal),

  /** S7-2 `aiNativeReviewGetV1` — one attempt with its derived state (GENERATING / READY / FAILED_PROVIDER / STALE). */
  review: (reviewId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeReviewAttempt>(`${AI_NATIVE_API}/reviews/${seg(reviewId)}`, options.etag, options.signal),

  /** S7-3 `aiNativeReadoutGetV1` — derived from persisted rows; the explicit scope falls back without disclosure. */
  readout: (
    sessionId: string,
    options: { experimentId?: string | null; nodeId?: string | null; runId?: string | null; etag?: string | null; signal?: AbortSignal } = {},
  ) =>
    memoryRead<AiNativeReadout>(
      `${AI_NATIVE_API}/sessions/${seg(sessionId)}/readout${query({ experiment_id: options.experimentId, node_id: options.nodeId, run_id: options.runId })}`,
      options.etag,
      options.signal,
    ),

  /** S7-4 `aiNativeDecisionRejectV1` (`decisions.reject`, user only) — PROPOSED only; no profile revision. */
  rejectDecision: (decisionId: string, body: AiNativeDecisionRejectRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeDecision>(`${AI_NATIVE_API}/decisions/${seg(decisionId)}/reject`, body, signal),

  /** S7-5 `aiNativeProfileRecordRetractV1` (`records.retract`, user only) — once per record; the body stays, a tombstone follows. */
  retractRecord: (recordId: string, body: AiNativeRecordRetractRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeRecordRetraction>(`${AI_NATIVE_API}/profile-records/${seg(recordId)}/retract`, body, signal),

  /** S7-6 `aiNativeResearchLineageGetV1` — research edges derived on read, the registry lifecycle apart. */
  lineage: (alphaId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeResearchLineage>(`${AI_NATIVE_API}/profiles/${seg(alphaId)}/lineage${query({ cursor: options.cursor })}`, options.etag, options.signal),

  /** S7-7 `aiNativeCapsuleExportCreateV1` (`capsules.prepare_export`) — refs-only, WORKSPACE_DOWNLOAD, provider egress NONE. */
  createCapsuleExport: (body: AiNativeCapsuleExportRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeCapsuleExportReceipt>(`${AI_NATIVE_API}/capsules/exports`, body, signal),

  /** S7-8 `aiNativeCapsuleExportGetV1` — the refs-only manifest, creator only. */
  capsuleExport: (capsuleId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeCapsuleManifest>(`${AI_NATIVE_API}/capsules/exports/${seg(capsuleId)}`, options.etag, options.signal),

  /** S7-9 `aiNativeCompactionListV1` — COMPACTION checkpoints of a session (ids only, never turn text). */
  compactions: (sessionId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeCompactionPage>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/compactions${query({ cursor: options.cursor })}`, options.etag, options.signal),

  // S11-B4 (BR-116, BR-83, BR-85, BR-112)
  /** `aiNativeCapsuleExportListV1` — the creator's capsules of one owned session, newest first, 20 per page (retention state; never deleted). */
  capsules: (sessionId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeCapsuleList>(`${AI_NATIVE_API}/capsules/exports${query({ session_id: sessionId, cursor: options.cursor })}`, options.etag, options.signal),

  /** `aiNativeCapsuleSelectionGetV1` — the refs a capsule may name, chosen and bounded by the server (32 records · 9 runs · 4 experiments). */
  capsuleSelection: (sessionId: string, alphaId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeCapsuleSelection>(`${AI_NATIVE_API}/capsules/selection${query({ session_id: sessionId, alpha_id: alphaId })}`, options.etag, options.signal),

  /** `aiNativeCapsuleImportCreateV1` (`capsules.import`) — schema and digest re-checked, refs re-resolved for you; untrusted data, never instructions. */
  createCapsuleImport: (body: AiNativeCapsuleImportRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeCapsuleImportReceipt>(`${AI_NATIVE_API}/capsules/imports`, body, signal),

  /** `aiNativeSessionBranchListV1` — the branch this session is the child of, its lineage, children and the `branches.create` affordance. */
  branches: (sessionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeBranchList>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/branches`, options.etag, options.signal),

  /** `aiNativeSessionBranchCreateV1` (`branches.create`) — a new session from a settled turn; exposure carried, never reset. */
  createBranch: (sessionId: string, body: AiNativeBranchCreateRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeBranchCreateResult>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/branches`, body, signal),

  /** `aiNativeEvaluationScopeGetV1` — CAUSAL until switched; causal task kinds read bars with t_open + interval <= cutoff. */
  evaluationScope: (sessionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeEvaluationScope>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/evaluation-scope`, options.etag, options.signal),

  /** `aiNativeEvaluationScopeSwitchV1` (`evaluation_scope.switch_retrospective`) — a new revision against the one read; exposure kept. */
  switchRetrospective: (sessionId: string, body: AiNativeEvaluationScopeSwitchRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeEvaluationScopeSwitchResult>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/evaluation-scope/retrospective`, body, signal),
  // end S11-B4

  // S11-F1 (01 Edit brief, 05 Compare with baseline)
  /** `aiNativeSessionBriefGetV1` — the head brief revision (seq 0 = none yet), history and the `brief.save` affordance. */
  brief: (sessionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeBrief>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/brief`, options.etag, options.signal),

  /** `aiNativeSessionBriefSaveV1` (`brief.save`) — a new revision of the four fields against the one read (409 AI_NATIVE_BRIEF_REVISION_CONFLICT). */
  saveBrief: (sessionId: string, body: AiNativeBriefSaveRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeBriefSaveResult>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/brief/revisions`, body, signal),

  /** `aiNativeBaselineComparabilityGetV1` — five facts per candidate / baseline pair; never a metric (values NOT_COMPUTED). */
  baselineComparability: (sessionId: string, options: { experimentId?: string | null; nodeId?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeBaselineComparability>(
      `${AI_NATIVE_API}/sessions/${seg(sessionId)}/baseline-comparability${query({ experiment_id: options.experimentId, node_id: options.nodeId })}`,
      options.etag,
      options.signal,
    ),
  // end S11-F1

  /** Widened `POST observations` (role, Hub value check while the readout flag is on); refusals keep their check details. */
  createObservation: (body: AiNativeObservationCreateRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeObservation>(`${AI_NATIVE_API}/observations`, body, signal),

  /** S12-P10 (A2 §9.8, `assessments.create`) `POST assessments` — the person's assessment, RECORDED; 422 ASSESSMENT_EVIDENCE_INSUFFICIENT for SUPPORTED / CONTRADICTED without a present cited observation. */
  createAssessment: (body: AiNativeAssessmentCreateRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeAssessment>(`${AI_NATIVE_API}/assessments`, body, signal),

  /** Widened `POST decisions` (`decisions.create`) — always PROPOSED; 422 DECISION_EVIDENCE_REQUIRED without evidence unless PAUSE / DEPRIORITIZE. */
  createDecision: (body: AiNativeDecisionCreateRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeDecision>(`${AI_NATIVE_API}/decisions`, body, signal),

  /** `POST decisions/{id}/accept` (`decisions.accept`, user only, 06) — CAS on the profile revision; 409 keeps the merge view. */
  acceptDecision: (decisionId: string, body: AiNativeDecisionAcceptRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeDecisionAcceptResult>(`${AI_NATIVE_API}/decisions/${seg(decisionId)}/accept`, body, signal),

  // S10-A1 (S10-B2, DX-295): user routes only, never called from a model answer.
  /** `aiNativeProfileRecordAcceptV1` (`records.accept`) — the owner accepts one AGENT PROPOSED observation or assessment, once; 409 RECORD_NOT_ACCEPTABLE. */
  acceptRecord: (recordId: string, idempotencyKey: string, signal?: AbortSignal) =>
    memoryWrite<AiNativeRecordAcceptance>(`${AI_NATIVE_API}/profile-records/${seg(recordId)}/accept`, { idempotency_key: idempotencyKey }, signal),

  /** `aiNativeProfileCoreEntryCreateV1` — one USER draft core idea or invariant; not a profile fact until an approval names it. */
  createCoreEntry: (alphaId: string, body: AiNativeCoreEntryCreateRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeCoreEntry>(`${AI_NATIVE_API}/profiles/${seg(alphaId)}/core-entries`, body, signal),

  /** `aiNativeProfileCoreApproveV1` (`profile_core.approve`) — the whole set against the core revision read (CAS; 409 CORE_REVISION_CONFLICT). */
  approveCore: (alphaId: string, body: AiNativeCoreApproveRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeCoreApproveResult>(`${AI_NATIVE_API}/profiles/${seg(alphaId)}/core/approve`, body, signal),
  // end S10-A1
} as const;
// end S7-A2

// S10-A1
/**
 * S10-B1 (BR-78) `aiNativeViewSelectionSetV1` — the user's selection of an experiment / node in this view context, stored
 * append-only so the next turn's context names it (`UI_SELECTION`, ids only); a repeat writes nothing (`replayed`).
 */
export const selectionApi = {
  set: (sessionId: string, viewContextId: string, body: AiNativeViewSelectionRequest, signal?: AbortSignal) =>
    write<AiNativeViewSelection>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/view-contexts/${seg(viewContextId)}/selection`, "POST", body, signal),
} as const;
// end S10-A1

// S8-A1
/* ------------------------------------------------- S8 · ANX-08 (S8_COMMON)
 *
 * The six S8 routes (S8-1…S8-6). Capability, consent list and actor usage
 * are revalidatable reads; preference, consent and revoke are user writes
 * with the CSRF header and a caller-chosen idempotency key. Nothing here is
 * called from a model answer, and no write is retried by this module: a 409
 * `EGRESS_POLICY_CHANGED` goes back to the card, which asks again with the
 * digest the new snapshot shows.
 */
export const providerApi = {
  /** S8-1 `aiNativeProviderCapabilitiesGetV1` — typed absence (source NONE), never a connection_ref. */
  capabilities: (sessionId: string, options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeProviderCapabilities>(`${AI_NATIVE_API}/provider/capabilities${query({ session_id: sessionId })}`, options.etag, options.signal),

  /** S8-2 `aiNativeSessionProviderSetV1` (`provider.select`) — an admitted profile, effective at the next attempt; 409 while a task runs. */
  setPreference: (sessionId: string, body: AiNativeProviderPreferenceRequest, signal?: AbortSignal) =>
    write<AiNativeProviderPreference>(`${AI_NATIVE_API}/sessions/${seg(sessionId)}/provider`, "POST", body, signal),

  /** S8-3 `aiNativeEgressConsentCreateV1` (`provider.consent`) — the classes and digest the card showed; 409 when the policy moved. */
  createConsent: (body: AiNativeEgressConsentRequest, signal?: AbortSignal) =>
    write<AiNativeEgressConsent>(`${AI_NATIVE_API}/provider/consents`, "POST", body, signal),

  /** S8-4 `aiNativeEgressConsentRevokeV1` (`provider.consent_revoke`) — one's own consent, future egress only. */
  revokeConsent: (consentId: string, body: AiNativeEgressConsentRevokeRequest, signal?: AbortSignal) =>
    write<AiNativeEgressConsent>(`${AI_NATIVE_API}/provider/consents/${seg(consentId)}/revoke`, "POST", body, signal),

  /** S8-5 `aiNativeEgressConsentListV1` — the actor's consents in the session's workspace, newest first. */
  consents: (sessionId: string, options: { cursor?: string | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeEgressConsentPage>(`${AI_NATIVE_API}/provider/consents${query({ session_id: sessionId, cursor: options.cursor })}`, options.etag, options.signal),

  /** S8-6 `aiNativeActorUsageGetV1` — the actor's own sessions in one workspace within the server's window. */
  actorUsage: (workspaceId: string, options: { fromUtcMs?: number | null; etag?: string | null; signal?: AbortSignal } = {}) =>
    read<AiNativeActorUsageSummary>(`${AI_NATIVE_API}/usage/actor${query({ workspace_id: workspaceId, from_utc_ms: options.fromUtcMs })}`, options.etag, options.signal),
  // S11-A1 (B4 BR-101)
  /** `aiNativeUsageTotalsGetV1` — totals by an existing capability: WORKSPACE answered only to a Portal ADMIN, else own totals + `WORKSPACE_TOTALS_NOT_PERMITTED`. */
  usageTotals: (workspaceId: string, options: { scope: "ACTOR" | "WORKSPACE"; fromUtcMs?: number | null; etag?: string | null; signal?: AbortSignal }) =>
    read<AiNativeUsageTotals>(`${AI_NATIVE_API}/usage/totals${query({ workspace_id: workspaceId, from_utc_ms: options.fromUtcMs, scope: options.scope })}`, options.etag, options.signal),
  // end S11-A1
} as const;
// end S8-A1

// S12-P4B (QF-BE-12)
/**
 * S12-P2B preferences: the reader's own display and defaults, keyed by the authenticated user (never a workspace,
 * a session or a path parameter). A refusal keeps its typed details (`current_preferences_seq` of a CAS conflict,
 * `field_path` + `limit` of an out-of-limit budget), so the dialog prints them without reading the server's
 * sentence. Nothing here grants, widens a limit or selects a provider: the model profile is a pre-fill only.
 */
export const preferencesApi = {
  /** `aiNativeUserPreferencesGetV1` — the head revision (seq 0 = never saved, every value null); `private, no-store` with an ETag. */
  get: (options: { etag?: string | null; signal?: AbortSignal } = {}) =>
    memoryRead<AiNativeUserPreferences>(`${AI_NATIVE_API}/preferences`, options.etag, options.signal),

  /** `aiNativeUserPreferencesSaveV1` — a full replacement against `expected_seq` (CAS); 201 new, 200 replay of the same key and body. */
  save: (body: AiNativeUserPreferencesSaveRequest, signal?: AbortSignal) =>
    memoryWrite<AiNativeUserPreferencesSaveResult>(`${AI_NATIVE_API}/preferences/revisions`, body, signal),
} as const;
// end S12-P4B

// S12-P4B
/** A body whose `schema_version` is not the one the route publishes is refused as an unreadable document, never drawn. */
export class UnexpectedDocumentError extends Error {
  constructor(readonly expected: string) {
    super(`the server answered a document that is not ${expected}`);
    this.name = "UnexpectedDocumentError";
  }
}

/** Keep a revalidated read only when it carries the expected `schema_version` (a 304 passes through). */
export async function expectSchema<T>(answer: Promise<Fresh<T>>, schemaVersion: string): Promise<Fresh<T>> {
  const fresh = await answer;
  if (fresh === NOT_MODIFIED) return fresh;
  const version = (fresh.body as { schema_version?: unknown } | null)?.schema_version;
  if (version !== schemaVersion) throw new UnexpectedDocumentError(schemaVersion);
  return fresh;
}
// end S12-P4B

/** A fresh client key. Never derived from content, never reused across commands. */
export function newClientKey(): string {
  return crypto.randomUUID();
}
