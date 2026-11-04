/**
 * S3-B1 DI tokens and ports of the analysis slice. Each port names what the
 * slice needs from a provider it does not own, so tests stub it without a
 * network and the module binds it to the existing provider (read-only use):
 *
 * - `AI_NATIVE_VENUE_CANDLES` → `ExecutionMarketCandlesService.candles`
 *   (execution module; public venue klines, bounded, cached, flag-gated).
 * - `AI_NATIVE_DATASET_METADATA` → `ResearchDatasetIndexClient.metadata`
 *   (needs a `PortalUser`: the request's, or on the agent path the session
 *   owner re-read by id, A3 U-R5).
 * - `AI_NATIVE_DATASET_BARS` → `ResearchDatasetBarsClient.read` (A3 U-R5):
 *   one bounded `research.dataset-bars.v1` read of the approved HMD reader
 *   through the private portal-api adapter, revision-pinned, closed bars only.
 * - `AI_NATIVE_ANALYSIS_TRANSPORT` → the sibling of the research scheduler
 *   transport (DX-95): its port type is sealed to `research.scheduler.v1`
 *   and no deployment adapter is provided by the flat AppModule, so this
 *   slice declares its own subject `ai_native.analysis.v1`; the binding is
 *   the LocalSubprocessRunner (dev/test flag) or the unavailable transport.
 *   S11-B3 (BR-36): or the file staging transport (`file-transport.ts`) when
 *   an artifact root is configured and the local runner is off; it is
 *   available only while a deployed worker's heartbeat is fresh.
 *
 * What these ports never carry: a credential, a URL chosen by a caller, or a
 * result the worker did not produce.
 */

import type { PortalUser } from "../../domain";
import type { MarketCandlesEnvelope, MarketCandlesQuery } from "../../execution/market-candles.service";
import type { ResearchDatasetBars, ResearchDatasetBarsQuery } from "../../research/dataset-bars.contract";
import type { AiNativePreviewJob } from "../authoring/authoring.contract";
import type { AiNativeAnalysisJob } from "./analysis.contract";

export const AI_NATIVE_VENUE_CANDLES = Symbol("AI_NATIVE_VENUE_CANDLES");
export const AI_NATIVE_DATASET_METADATA = Symbol("AI_NATIVE_DATASET_METADATA");
export const AI_NATIVE_ANALYSIS_TRANSPORT = Symbol("AI_NATIVE_ANALYSIS_TRANSPORT");
/** A3 U-R5: bounded dataset bars (`research.dataset-bars.v1`). */
export const AI_NATIVE_DATASET_BARS = Symbol("AI_NATIVE_DATASET_BARS");
/** Optional hook the message service calls after an approval answer commits (DX-97). */
export const AI_NATIVE_APPROVAL_HANDLER = Symbol("AI_NATIVE_APPROVAL_HANDLER");
/** Optional compute-axis reader the session snapshot calls (DX-96). */
export const AI_NATIVE_COMPUTE_AXIS = Symbol("AI_NATIVE_COMPUTE_AXIS");

export interface AiNativeVenueCandlesPort {
  candles(query: MarketCandlesQuery, now?: number): Promise<MarketCandlesEnvelope>;
}

/** The subset of `research.dataset-bar-metadata.v1` the resolver reads. */
export interface AiNativeDatasetBarMetadata {
  dataset_id: string;
  symbol: string;
  timeframe: string;
  start_utc_ms: number;
  end_exclusive_utc_ms: number;
  availability: "AVAILABLE" | "NOT_PUBLISHED";
  reason_code: string | null;
  bars: number | null;
  first_bar_utc_ms: number | null;
  last_bar_utc_ms: number | null;
  catalog_revision: string | null;
  verified_range?: { start_utc_ms: number; end_exclusive_utc_ms: number } | null;
}

export interface AiNativeDatasetMetadataPort {
  metadata(user: PortalUser, query: Record<string, string | number>): Promise<AiNativeDatasetBarMetadata>;
}

/**
 * A3 U-R5: one bounded read (≤ 2 048 viewport bars + ≤ 2 048 warmup bars, one
 * bounded source span); `expected_source_digest` pins the binding's revision.
 * Refusals are `ResearchDatasetBarsError` (status 400/404/409/502/503).
 */
export type AiNativeDatasetBarsQuery = ResearchDatasetBarsQuery;
export type AiNativeDatasetBarsRead = ResearchDatasetBars;

export interface AiNativeDatasetBarsPort {
  read(user: PortalUser, query: AiNativeDatasetBarsQuery, signal?: AbortSignal): Promise<AiNativeDatasetBarsRead>;
}

export const AI_NATIVE_ANALYSIS_SUBJECT = "ai_native.analysis.v1" as const;
/** S4-B2 (DX-119): the preview sandbox subject; same outbox, transport, governor and ingress as the analysis subject. */
export const AI_NATIVE_PREVIEW_SUBJECT = "ai_native.preview.v1" as const;
export type AiNativeJobSubject = typeof AI_NATIVE_ANALYSIS_SUBJECT | typeof AI_NATIVE_PREVIEW_SUBJECT;
/** S4-B2: the internal analysis kind of a preview job; never a public analysis kind (DX-119). */
export const AI_NATIVE_PREVIEW_ANALYSIS_KIND = "ALPHA_PREVIEW" as const;

/** S4-B2: true for the internal preview rows the public analysis API, allowance and receipts never show. */
export function isPreviewAnalysis(row: { kind: string }): boolean {
  return row.kind === AI_NATIVE_PREVIEW_ANALYSIS_KIND;
}

/** Sibling transport port (DX-95). `available()` false means nothing would run a job: creation refuses typed. */
export interface AiNativeAnalysisTransport {
  readonly name: "LOCAL_SUBPROCESS" | "UNAVAILABLE" | "TEST" | /* S11-B3 (BR-36) */ "FILE_STAGING";
  available(): boolean;
  /* S4-B2: a preview job travels on its own subject (the runner picks the preview launcher by subject). */
  publish(subject: AiNativeJobSubject, job: AiNativeAnalysisJob | AiNativePreviewJob): Promise<void>;
  /**
   * S10-B1 (BR-43, DX-294): ask the process that runs `attemptId` to stop
   * (SIGTERM, then SIGKILL 2 s later); true when this transport holds a live
   * process for it. Absent or false: nothing here can stop it.
   */
  cancel?(attemptId: string, reason: string): boolean;
  /**
   * S11-B3 (F14-04): true when every runner of this transport (each
   * replica's local runner, a deployed worker of the file transport) honours
   * a stored cancel request of an attempt it holds, at the dispatcher's
   * existing cadence. A RUNNING attempt no process here holds is then
   * CANCEL_REQUESTED (a durable request), not 409.
   */
  readonly durableCancel?: boolean;
  /** S11-B3 (F14-04): the attempts whose processes this instance holds now; the dispatcher stops those with a stored cancel request. */
  liveAttempts?(): string[];
  /** S11-B3 (BR-36): called by the dispatcher on every flush (its existing cadence); the transport ingests what its runners reported. */
  poll?(): Promise<void>;
}

/**
 * S4-B2 (DX-119): builds the preview job document of an ALPHA_PREVIEW
 * analysis at dispatch (source bytes, bars read now and digested, pins,
 * loader strategy). Bound by the authoring module; when nothing is bound a
 * preview attempt ends FAILED `PREVIEW_JOB_BUILDER_UNAVAILABLE`.
 */
export const AI_NATIVE_PREVIEW_JOB_BUILDER = Symbol("AI_NATIVE_PREVIEW_JOB_BUILDER");

export interface AiNativePreviewJobBuilder {
  build(analysisId: string, attemptId: string, ordinal: number, fencing: number): Promise<AiNativePreviewJob>;
}

/** Bound when neither a deployment adapter (BR) nor the local runner exists: every publish refuses. */
export class UnavailableAnalysisTransport implements AiNativeAnalysisTransport {
  readonly name = "UNAVAILABLE" as const;
  available(): boolean {
    return false;
  }
  async publish(): Promise<void> {
    throw new Error("AI_NATIVE_ANALYSIS_TRANSPORT_NOT_CONFIGURED");
  }
}

export interface AiNativeApprovalHandler {
  onApprovalAnswered(interactionId: string): Promise<void>;
}

/** S10-B1 (BR-43, DX-294): optional hook the message service calls after a task STOP commits; it cancels the task's live analyses. */
export const AI_NATIVE_TASK_STOP_HOOK = Symbol("AI_NATIVE_TASK_STOP_HOOK");

export interface AiNativeTaskStopHook {
  onTaskStopped(input: { actorUserId: string; workspaceId: string; sessionId: string; taskId: string }): Promise<unknown>;
}

export interface AiNativeComputeAxisReader {
  axis(actorUserId: string, workspaceId: string, sessionId: string): Promise<import("../session.contract").AiNativeComputeAxis | null>;
  /**
   * S11-F2 (A 3.4): the `analysis.find_counterexamples` affordance of the session (the newest finished analysis with a negatable predicate,
   * checked against the snapshot's market pin); null when the analysis flag is off or the store is unreadable. Optional: readers without it
   * publish nothing.
   */
  counterexamples?(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number,
    pins: readonly import("../session.contract").AiNativeContextRef[]): Promise<import("../session.contract").AiNativeActionAffordance | null>;
  /**
   * A3 §9.3 (Resume summary): each listed session's analyses count and newest
   * status, in one batch, keyed by session id. Null when analysis is off.
   */
  summaries?(actorUserId: string, workspaceId: string, sessionIds: readonly string[]): Promise<ReadonlyMap<string, AiNativeAnalysesSummary> | null>;
}

/** A3 §9.3: the analyses part of a Resume summary. */
export type AiNativeAnalysesSummary = Omit<Extract<import("../session.contract").AiNativeSessionSummary["analyses"], { state: "READ" }>, "state">;
