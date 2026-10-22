/**
 * S3-B1 DI tokens and ports of the analysis slice. Each port names what the
 * slice needs from a provider it does not own, so tests stub it without a
 * network and the module binds it to the existing provider (read-only use):
 *
 * - `AI_NATIVE_VENUE_CANDLES` → `ExecutionMarketCandlesService.candles`
 *   (execution module; public venue klines, bounded, cached, flag-gated).
 * - `AI_NATIVE_DATASET_METADATA` → `ResearchDatasetIndexClient.metadata`
 *   (needs a `PortalUser`; used only on the user-facing resolve route).
 * - `AI_NATIVE_ANALYSIS_TRANSPORT` → the sibling of the research scheduler
 *   transport (DX-95): its port type is sealed to `research.scheduler.v1`
 *   and no deployment adapter is provided by the flat AppModule, so this
 *   slice declares its own subject `ai_native.analysis.v1`; the binding is
 *   the LocalSubprocessRunner (dev/test flag) or the unavailable transport.
 *
 * What these ports never carry: a credential, a URL chosen by a caller, or a
 * result the worker did not produce.
 */

import type { PortalUser } from "../../domain";
import type { MarketCandlesEnvelope, MarketCandlesQuery } from "../../execution/market-candles.service";
import type { AiNativeAnalysisJob } from "./analysis.contract";

export const AI_NATIVE_VENUE_CANDLES = Symbol("AI_NATIVE_VENUE_CANDLES");
export const AI_NATIVE_DATASET_METADATA = Symbol("AI_NATIVE_DATASET_METADATA");
export const AI_NATIVE_ANALYSIS_TRANSPORT = Symbol("AI_NATIVE_ANALYSIS_TRANSPORT");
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

export const AI_NATIVE_ANALYSIS_SUBJECT = "ai_native.analysis.v1" as const;

/** Sibling transport port (DX-95). `available()` false means nothing would run a job: creation refuses typed. */
export interface AiNativeAnalysisTransport {
  readonly name: "LOCAL_SUBPROCESS" | "UNAVAILABLE" | "TEST";
  available(): boolean;
  publish(subject: typeof AI_NATIVE_ANALYSIS_SUBJECT, job: AiNativeAnalysisJob): Promise<void>;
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

export interface AiNativeComputeAxisReader {
  axis(actorUserId: string, workspaceId: string, sessionId: string): Promise<import("../session.contract").AiNativeComputeAxis | null>;
}
