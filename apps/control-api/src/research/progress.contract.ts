/**
 * P11 durable Research Progress contracts.
 *
 * These contracts intentionally describe the worker's small structured
 * journal, not a parsed process console.  A browser gets neither a source
 * path, lease token, HMAC principal, broker handle, nor an artifact-store
 * locator.  All timestamps are UTC epoch milliseconds and exact resource
 * quantities remain decimal strings where the source emits them.
 */

import { z } from "zod";
import {ResearchNativeRouteResultSchema,NativeOptimizationSchema} from './native-route.contract';
import { ResearchEnrichedAnalysisSchema } from "./enriched-analysis.contract";
import { currentSourceExecutionPair, currentSourceRetainedMethod } from "./current-source-profile";
import { executionRecipe } from "./execution-recipes";
import { ResearchRetainedAnalyticsSchema } from "./retained-analytics.contract";
import { ResearchRetainedAnalyticsV2Schema } from "./retained-analytics-v2.contract";
import { sourceTrialOrdinal } from "./selected-trial-presentation";

import { ResearchEvidenceCandleOverviewSchema } from "./evidence-candle-overview.contract";
export { ResearchEvidenceCandleOverviewSchema } from "./evidence-candle-overview.contract";
import {
  ResearchEvidenceCandleOverviewSourceSchema,
  ResearchEvidenceOosAnalyticsSourceSchema,
  ResearchExecutionRefusalsSchema,
} from "./evidence.contract";

const OpaqueIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/);
export const ResearchProgressRunIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/);
const UtcMsSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const DecimalSchema = z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/).max(96);
// Research evidence may legitimately contain a negative return or drawdown.
// Keep it as a decimal string across the private worker boundary: JSON number
// values would silently turn a finite value into `NaN`/scientific notation in
// one of the later projection readers.
const SignedDecimalSchema = z.string().regex(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/).max(96);
const MAX_SNAPSHOT_BYTES = 256 * 1_024;
const MAX_EVIDENCE_BYTES = 28 * 1_024;
// P14's split receipt is deliberately much smaller than P13's evidence
// passport. It carries only time-role/consumption facts, never a market row,
// a fold artifact path, a worker custody value, or a holdout value.
const MAX_SPLIT_BYTES = 16 * 1_024;
const JsonObjectSchema = z.record(z.string(), z.unknown()).superRefine((value, context) => {
  const encoded = JSON.stringify(value);
  if (encoded === undefined || Buffer.byteLength(encoded, "utf8") > 2_048) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "progress event payload exceeds 2 KiB" });
  }
});

const StageKeySchema = z.enum(["S1", "S2", "S3", "S4", "S5"]);
const PositiveIntegerSchema = z.number().int().positive().max(2_147_483_647);
const ConsoleObservationSchema = z.object({
  tone: z.enum(["INFO", "COMPLETE", "WARN", "ERROR"]),
  text: z.string().min(1).max(1_024),
  fold: PositiveIntegerSchema.nullable().optional(),
  trial: PositiveIntegerSchema.nullable().optional(),
}).strict();
// CG-P11-09: every usage key is always present, and `null` means the source
// did not measure it. A zero is a measurement; it is never a placeholder for
// a probe the child does not have (scratch/fd today, RSS when unobservable).
const UsageSchema = z.object({
  peak_rss_bytes: z.number().int().nonnegative().max(4 * 1024 * 1024 * 1024).nullable(),
  // Wire ceiling is the largest installed child limit: the research-preview
  // long WFO's 1800 s (W1 Delta WFO itself: 120 s). The per-profile cap is
  // enforced after lease resolution: a P04 fixed qualification attempt is
  // still refused above 45 s, and a Delta WFO above 120 s unless the preview
  // flag (AUTH_MODE=dev + PORTAL_ENV=local only) is on.
  cpu_seconds: z.number().int().nonnegative().max(1_800).nullable(),
  scratch_bytes: z.number().int().nonnegative().max(4 * 1024 * 1024 * 1024).nullable(),
  fd_peak: z.number().int().nonnegative().max(65_536).nullable(),
}).strict();
/**
 * CG-P11-03: the parameter bundle a fold was evaluated with. `GLOBAL_STUDY`
 * means one optimizer study selected the bundle for every fold (its objective
 * is study-wide, not a per-fold best); `FIXED_PROFILE` means no search ran, so
 * there is no objective at all.
 */
const FoldSelectionFactSchema = z.object({
  scope: z.enum(["GLOBAL_STUDY", "PER_FOLD_STUDY", "FIXED_PROFILE", "IMPORTED_FIXED_PROFILE"]),
  trial: PositiveIntegerSchema,
  objective: SignedDecimalSchema.nullable(),
  params_digest: DigestSchema,
  source_trial_id: z.string().regex(/^(?:0|[1-9][0-9]*)$/).optional(),
  study_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/).optional(),
}).strict().superRefine((value, context) => {
  if (value.scope !== "GLOBAL_STUDY" && value.scope !== "PER_FOLD_STUDY" && value.objective !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "a fixed profile publishes no search objective" });
  }
  if (value.scope === "PER_FOLD_STUDY" && (value.source_trial_id === undefined || value.study_id === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "per-fold selection requires exact study and local source trial identity" });
  }
});
/** CG-P11-03: the structured cursor a finished run hands to Screen 04. */
const HandoffCursorSchema = z.object({
  fold: PositiveIntegerSchema,
  trial: PositiveIntegerSchema,
  params_digest: DigestSchema,
}).strict();
/** Public navigation only. The private journal cursor keeps its original P11 ordinal. */
export const PublicResearchHandoffCursorSchema = HandoffCursorSchema.extend({
  trial_scope: z.enum(["RUN_GLOBAL", "STUDY_LOCAL"]).optional(),
  source_trial_id: z.string().regex(/^(?:0|[1-9][0-9]*)$/).nullable().optional(),
  study_id: z.string().min(1).max(191).nullable().optional(),
  progress_trial_ordinal: PositiveIntegerSchema.optional(),
}).strict();
type HandoffProjectionReason = "CAUSAL_HANDOFF_SELECTION_NOT_RETAINED" | "CAUSAL_HANDOFF_SOURCE_MAPPING_NOT_PUBLISHED"
  | "CAUSAL_HANDOFF_JOURNAL_SELECTION_MISMATCH";
const notPublishedFoldSelection = () => ({
  state: "NOT_PUBLISHED" as const,
  scope: null,
  trial: null,
  objective: null,
  params_digest: null,
  reason_code: "SOURCE_DID_NOT_PUBLISH_FOLD_SELECTION" as const,
});
const SnapshotFoldSelectionSchema = z.object({
  state: z.enum(["AVAILABLE", "NOT_PUBLISHED"]),
  scope: z.enum(["GLOBAL_STUDY", "PER_FOLD_STUDY", "FIXED_PROFILE", "IMPORTED_FIXED_PROFILE"]).nullable(),
  trial: PositiveIntegerSchema.nullable(),
  objective: SignedDecimalSchema.nullable(),
  params_digest: DigestSchema.nullable(),
  reason_code: z.literal("SOURCE_DID_NOT_PUBLISH_FOLD_SELECTION").nullable(),
  source_trial_id: z.string().regex(/^(?:0|[1-9][0-9]*)$/).optional(),
  study_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/).optional(),
  objective_kind: z.enum(["MODE_1_DECAY_J", "INNER_VALIDATION_DECAY_J"]).optional(),
}).strict().superRefine((value, context) => {
  if (value.state === "AVAILABLE") {
    if (value.scope === null || value.trial === null || value.params_digest === null || value.reason_code !== null
      || (value.scope !== "GLOBAL_STUDY" && value.scope !== "PER_FOLD_STUDY" && value.objective !== null)
      || (value.scope === "PER_FOLD_STUDY" && (value.source_trial_id === undefined || value.study_id === undefined))) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "available fold selection is inconsistent" });
    }
  } else if (value.scope !== null || value.trial !== null || value.objective !== null
    || value.params_digest !== null || value.reason_code === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "not-published fold selection is inconsistent" });
  }
  if (value.source_trial_id !== undefined || value.objective_kind !== undefined) {
    const global = value.scope === "GLOBAL_STUDY" && value.trial !== null
      && value.source_trial_id === String(value.trial - 1) && value.objective_kind === "MODE_1_DECAY_J";
    const causal = value.scope === "PER_FOLD_STUDY" && value.study_id !== undefined && value.source_trial_id !== undefined
      && (value.objective_kind === undefined || value.objective_kind === "INNER_VALIDATION_DECAY_J");
    if (value.state !== "AVAILABLE" || (!global && !causal)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "WFO source trial id and selected objective kind are inconsistent" });
    }
  }
});
const FoldSegmentSchema = z.object({
  kind: z.enum(["search", "oos", "freeze_tick"]),
  state: z.enum(["RUNNING", "DONE", "FAILED"]),
  started_at_utc_ms: UtcMsSchema,
  completed_at_utc_ms: UtcMsSchema.nullable(),
}).strict().superRefine((value, context) => {
  if (value.state === "RUNNING" && value.completed_at_utc_ms !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "running fold segment cannot have a completion timestamp" });
  }
  if (value.state !== "RUNNING") {
    if (value.completed_at_utc_ms === null || value.completed_at_utc_ms < value.started_at_utc_ms) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "terminal fold segment has invalid timestamps" });
    }
  }
});
const notPublishedFoldTimeline = () => ({
  state: "NOT_PUBLISHED" as const,
  reason_code: "SOURCE_DID_NOT_PUBLISH_PER_FOLD_SEGMENT_FACTS" as const,
  segments: [],
});
const FoldTimelineSchema = z.object({
  state: z.enum(["NOT_PUBLISHED", "PARTIAL", "COMPLETE"]),
  reason_code: z.enum([
    "SOURCE_DID_NOT_PUBLISH_PER_FOLD_SEGMENT_FACTS",
    "SOURCE_PARTIALLY_PUBLISHED_PER_FOLD_SEGMENT_FACTS",
  ]).nullable(),
  segments: z.array(FoldSegmentSchema).max(3),
}).strict().superRefine((value, context) => {
  const kinds = new Set(value.segments.map((segment) => segment.kind));
  if (kinds.size !== value.segments.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "fold timeline repeats a segment kind" });
  }
  if (value.state === "NOT_PUBLISHED") {
    if (value.segments.length !== 0 || value.reason_code !== "SOURCE_DID_NOT_PUBLISH_PER_FOLD_SEGMENT_FACTS") {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "not-published fold timeline is inconsistent" });
    }
  } else if (value.state === "PARTIAL") {
    if (value.segments.length === 0 || value.reason_code !== "SOURCE_PARTIALLY_PUBLISHED_PER_FOLD_SEGMENT_FACTS") {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "partial fold timeline is inconsistent" });
    }
  } else if (
    kinds.size !== 3
    || value.segments.some((segment) => segment.state !== "DONE")
    || value.reason_code !== null
  ) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "complete fold timeline is inconsistent" });
  }
});
const notPublishedMethodologyCertificate = () => ({
  state: "NOT_PUBLISHED" as const,
  grade: null,
  issued_at_utc_ms: null,
  reason_code: "SOURCE_DID_NOT_PUBLISH_METHODOLOGY_CERTIFICATE" as const,
});
const MethodologyCertificateSchema = z.object({
  state: z.enum(["NOT_PUBLISHED", "NOT_ISSUED", "ISSUED"]),
  grade: z.enum(["A", "B", "C", "D"]).nullable(),
  issued_at_utc_ms: UtcMsSchema.nullable(),
  reason_code: z.enum([
    "SOURCE_DID_NOT_PUBLISH_METHODOLOGY_CERTIFICATE",
    "SOURCE_DECLARED_METHODOLOGY_CERTIFICATE_NOT_ISSUED",
  ]).nullable(),
}).strict().superRefine((value, context) => {
  if (value.state === "NOT_PUBLISHED") {
    if (
      value.grade !== null || value.issued_at_utc_ms !== null
      || value.reason_code !== "SOURCE_DID_NOT_PUBLISH_METHODOLOGY_CERTIFICATE"
    ) context.addIssue({ code: z.ZodIssueCode.custom, message: "not-published certificate is inconsistent" });
  } else if (value.state === "NOT_ISSUED") {
    if (
      value.grade !== null || value.issued_at_utc_ms !== null
      || value.reason_code !== "SOURCE_DECLARED_METHODOLOGY_CERTIFICATE_NOT_ISSUED"
    ) context.addIssue({ code: z.ZodIssueCode.custom, message: "not-issued certificate is inconsistent" });
  } else if (value.grade === null || value.issued_at_utc_ms === null || value.reason_code !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "issued certificate is inconsistent" });
  }
});
const ClaimSchema = z.object({
  state: z.enum(["ISSUED"]),
  text: z.string().min(1).max(1_024),
  cursor: z.string().max(512).nullable(),
  methodology_certificate: MethodologyCertificateSchema.optional(),
}).strict();

/**
 * P13's source receipt is deliberately bounded and terminal-only.  It is not
 * a market-data export: it carries a sampled equity passport plus the exact
 * scalar facts that were calculated while QuantBT still held the full
 * in-memory result.  Portal may derive display projections from it, but it
 * never re-runs the engine or opens a worker/artifact path on a browser read.
 */
const ResearchEvidencePointSchema = z.object({
  at_utc_ms: UtcMsSchema,
  equity: DecimalSchema,
  drawdown_fraction: SignedDecimalSchema,
}).strict();

const ResearchEvidenceMonthlyReturnSchema = z.object({
  month_start_utc_ms: UtcMsSchema,
  return_fraction: SignedDecimalSchema,
}).strict();

const ResearchEvidenceRollingReturnSchema = z.object({
  at_utc_ms: UtcMsSchema,
  return_fraction: SignedDecimalSchema,
}).strict();

const LegacyResearchEvidenceDistributionBucketSchema = z.object({
  lower_inclusive: SignedDecimalSchema,
  upper_exclusive: SignedDecimalSchema,
  count: z.string().regex(/^[0-9]+$/).max(24),
}).strict();

// Historical P13_SOURCE_R1 receipts used an upper-exclusive label even though
// the source placed the maximum value in the final bucket.  Keep them readable
// as immutable history; P13_SOURCE_R2 makes the final boundary explicit.
const CorrectedResearchEvidenceDistributionBucketSchema = z.object({
  lower_inclusive: SignedDecimalSchema,
  upper: SignedDecimalSchema,
  upper_inclusive: z.enum(["true", "false"]),
  count: z.string().regex(/^[0-9]+$/).max(24),
}).strict();

const ResearchEvidenceDistributionBucketSchema = z.union([
  LegacyResearchEvidenceDistributionBucketSchema,
  CorrectedResearchEvidenceDistributionBucketSchema,
]);

const ResearchEvidenceSeriesMetadataSchema = z.object({
  equity_oos: z.object({
    source_observation_count: z.number().int().positive().max(2_000_000),
    emitted_point_count: z.number().int().positive().max(192),
    sampling: z.enum(["FULL", "EXTREMA_BUCKET_V1"]),
  }).strict(),
  monthly_returns: z.object({
    source_observation_count: z.number().int().positive().max(2_000_000),
    emitted_point_count: z.number().int().nonnegative().max(120),
    total_period_count: z.number().int().nonnegative().max(2_000_000),
    omitted_leading_period_count: z.number().int().nonnegative().max(2_000_000),
    omitted_transport_period_count: z.number().int().nonnegative().max(2_000_000),
    sampling: z.enum(["FULL", "TAIL_WINDOW_V1"]),
  }).strict(),
  rolling_returns_20: z.object({
    source_observation_count: z.number().int().nonnegative().max(2_000_000),
    emitted_point_count: z.number().int().nonnegative().max(192),
    sampling: z.enum(["FULL", "EXTREMA_BUCKET_V1", "NOT_APPLICABLE"]),
    window_observations: z.literal(20),
  }).strict(),
  return_distribution: z.object({
    source_observation_count: z.number().int().nonnegative().max(2_000_000),
    emitted_point_count: z.number().int().nonnegative().max(16),
    sampling: z.literal("FULL_RETURN_HISTOGRAM_V2"),
  }).strict(),
}).strict();

const ResearchEvidenceAvailabilitySchema = z.object({
  state: z.enum(["NOT_PUBLISHED", "NOT_APPLICABLE"]),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/),
}).strict();

export const ResearchEvidenceSourceSchema = z.object({
  schema_version: z.literal("research.p13.evidence-source.v1"),
  source: z.object({
    execution_adapter_id: z.enum(["p04.delta-rsi.v1", "p17.imported-signal-notional.v1", "full03.delta-rsi.v1"]),
    engine_version: z.enum(["1.1.0", "1.1.1", "1.3.0"]),
    input_scope: z.literal("P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY"),
    oos_observation_count: z.number().int().positive().max(2_000_000),
    emitted_equity_points: z.number().int().positive().max(192),
    chart_sampling: z.enum(["FULL", "EXTREMA_BUCKET_V1"]),
    source_transform_digest: DigestSchema,
    // Additive correction marker.  Its absence denotes an immutable R1
    // receipt; it is never inferred from values during a read.
    evidence_transform_revision: z.literal("P13_SOURCE_R2").optional(),
    native_execution:ResearchNativeRouteResultSchema.optional(),
    /** R2 makes mixed metric population explicit instead of one broad label. */
    direct_metric_scopes: z.object({
      initial_equity: z.literal("OOS_EQUITY_SERIES"),
      final_equity: z.literal("OOS_EQUITY_SERIES"),
      num_trades: z.literal("FULL_CHILD_TAPE"),
      bars: z.literal("FULL_CHILD_TAPE"),
    }).strict().optional(),
    /** Retained only so sealed R1 receipts remain readable. */
    direct_metrics_scope: z.literal("FULL_CHILD_TAPE").optional(),
    series_metadata: ResearchEvidenceSeriesMetadataSchema.optional(),
  }).strict(),
  direct: z.object({
    initial_equity: DecimalSchema,
    final_equity: DecimalSchema,
    num_trades: z.string().regex(/^[0-9]+$/).max(24),
    bars: z.string().regex(/^[0-9]+$/).max(24),
  }).strict(),
  derived: z.object({
    net_return_fraction: SignedDecimalSchema,
    max_drawdown_fraction: SignedDecimalSchema,
    monthly_returns: z.array(ResearchEvidenceMonthlyReturnSchema).max(120),
    rolling_returns_20_observations: z.array(ResearchEvidenceRollingReturnSchema).max(192),
    return_distribution: z.object({
      state: z.enum(["AVAILABLE", "NOT_APPLICABLE"]),
      reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/).nullable(),
      buckets: z.array(ResearchEvidenceDistributionBucketSchema).max(16),
    }).strict(),
  }).strict(),
  equity_points: z.array(ResearchEvidencePointSchema).min(1).max(192),
  /** E16-R1: bounded source-time OHLC overview; absent on immutable older receipts. */
  candle_overview: z.union([
    ResearchEvidenceCandleOverviewSourceSchema,
    ResearchEvidenceCandleOverviewSchema,
  ]).optional(),
  unavailable: z.object({
    benchmark: ResearchEvidenceAvailabilitySchema,
    funding: ResearchEvidenceAvailabilitySchema,
    audited_fills: ResearchEvidenceAvailabilitySchema,
    per_fold_metrics: ResearchEvidenceAvailabilitySchema,
  }).strict(),
  /** RF-05 (P13 evidence owner): additive engine OOS analytics; see evidence.contract.ts. */
  oos_analytics: ResearchEvidenceOosAnalyticsSourceSchema.optional(),
  /** S12-A3 W2B (F10b): the engine's order refusals over the child tape; see evidence.contract.ts. */
  execution_refusals: ResearchExecutionRefusalsSchema.optional(),
  summary_analytics: ResearchRetainedAnalyticsSchema.optional(),
  summary_analytics_v2: ResearchRetainedAnalyticsV2Schema.optional(),
  enriched_analysis: ResearchEnrichedAnalysisSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.source.emitted_equity_points !== value.equity_points.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence point count is inconsistent" });
  }
  if (value.summary_analytics) {
    const facts = value.summary_analytics;
    if (facts.in_sample_equity.scope !== "DECLARED_IS"
      || facts.oos_observation_count !== value.source.oos_observation_count
      || (facts.total_trade_count.state === "AVAILABLE" && facts.total_trade_count.value !== value.direct.num_trades)
      || (facts.in_sample_equity.state === "AVAILABLE"
        && facts.in_sample_equity.end_exclusive_utc_ms! > value.equity_points[0]!.at_utc_ms)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "fixed-child retained analytics authority disagrees with its source receipt" });
    }
  }
  const isCorrectedR2 = value.source.evidence_transform_revision === "P13_SOURCE_R2";
  if (isCorrectedR2 && (!value.source.direct_metric_scopes || !value.source.series_metadata)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "P13 R2 evidence must declare per-metric scope and series coverage" });
  }
  if (value.source.emitted_equity_points > value.source.oos_observation_count) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence point count exceeds OOS observations" });
  }
  if (
    (value.source.chart_sampling === "FULL" && value.source.emitted_equity_points !== value.source.oos_observation_count)
    || (value.source.chart_sampling === "EXTREMA_BUCKET_V1" && value.source.emitted_equity_points >= value.source.oos_observation_count)
  ) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence sampling declaration is inconsistent" });
  }
  const metadata = value.source.series_metadata;
  if (metadata) {
    if (
      metadata.equity_oos.source_observation_count !== value.source.oos_observation_count
      || metadata.equity_oos.emitted_point_count !== value.equity_points.length
      || metadata.equity_oos.sampling !== value.source.chart_sampling
      || metadata.monthly_returns.emitted_point_count !== value.derived.monthly_returns.length
      || metadata.rolling_returns_20.emitted_point_count !== value.derived.rolling_returns_20_observations.length
      || metadata.return_distribution.emitted_point_count !== value.derived.return_distribution.buckets.length
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence series metadata is inconsistent" });
    }
    if (
      metadata.monthly_returns.total_period_count
        !== metadata.monthly_returns.emitted_point_count + metadata.monthly_returns.omitted_transport_period_count
      || (metadata.monthly_returns.sampling === "FULL" && metadata.monthly_returns.omitted_transport_period_count !== 0)
      || (metadata.monthly_returns.sampling === "TAIL_WINDOW_V1" && metadata.monthly_returns.omitted_transport_period_count === 0)
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "monthly evidence coverage is inconsistent" });
    }
    if (isCorrectedR2 && (
      metadata.equity_oos.emitted_point_count > 32
      || metadata.monthly_returns.emitted_point_count > 32
      || metadata.rolling_returns_20.emitted_point_count > 16
      || metadata.return_distribution.emitted_point_count > 12
    )) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "P13 R2 series exceeds its source byte-budget cap" });
    }
  }
  if (
    value.direct.initial_equity !== value.equity_points[0]?.equity
    || value.direct.final_equity !== value.equity_points[value.equity_points.length - 1]?.equity
  ) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "direct evidence endpoints do not reconcile to the OOS series" });
  }
  // E16-R1: the overview summarises the OOS window, so it must count exactly
  // the bars the receipt already declares -- never a wider, unnamed tape.
  const overview = value.candle_overview;
  if (overview && (!("state" in overview) || overview.state === "AVAILABLE")) {
    if (overview.source_bar_count !== value.source.oos_observation_count) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "candle overview does not cover the declared OOS window" });
    }
    if (overview.emitted_bucket_count > 48) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "P04 candle overview exceeds its source byte-budget cap" });
    }
    const first = value.equity_points[0]?.at_utc_ms;
    const last = value.equity_points[value.equity_points.length - 1]?.at_utc_ms;
    if (first !== undefined && last !== undefined
      && (overview.values[0]!.open_utc_ms !== first || overview.values.at(-1)!.close_utc_ms !== last)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "candle overview does not span the OOS equity endpoints" });
    }
  }
  for (let index = 1; index < value.equity_points.length; index += 1) {
    if (value.equity_points[index]!.at_utc_ms <= value.equity_points[index - 1]!.at_utc_ms) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence points must be strictly chronological" });
      break;
    }
  }
  for (let index = 1; index < value.derived.monthly_returns.length; index += 1) {
    if (value.derived.monthly_returns[index]!.month_start_utc_ms
      <= value.derived.monthly_returns[index - 1]!.month_start_utc_ms) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "monthly evidence must be strictly chronological" });
      break;
    }
  }
  for (let index = 1; index < value.derived.rolling_returns_20_observations.length; index += 1) {
    if (value.derived.rolling_returns_20_observations[index]!.at_utc_ms
      <= value.derived.rolling_returns_20_observations[index - 1]!.at_utc_ms) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "rolling evidence must be strictly chronological" });
      break;
    }
  }
  const distribution = value.derived.return_distribution;
  if (
    (distribution.state === "AVAILABLE"
      && (distribution.reason_code !== null || distribution.buckets.length === 0))
    || (distribution.state === "NOT_APPLICABLE"
      && (distribution.reason_code === null || distribution.buckets.length !== 0))
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "return-distribution availability and payload are inconsistent",
    });
  }
  if (isCorrectedR2 && distribution.state === "AVAILABLE") {
    const corrected = distribution.buckets.map((bucket) => (
      "upper" in bucket && "upper_inclusive" in bucket ? bucket : null
    ));
    if (
      corrected.some((bucket) => bucket === null)
      || corrected.at(-1)?.upper_inclusive !== "true"
      || corrected.slice(0, -1).some((bucket) => bucket?.upper_inclusive !== "false")
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "P13 R2 distribution must publish corrected final-boundary closure",
      });
    }
  }
});

const ResearchSplitRangeShape = z.object({
  start_utc_ms: UtcMsSchema,
  end_exclusive_utc_ms: UtcMsSchema,
}).strict();

function refineSplitRange<T extends z.ZodTypeAny>(schema: T): T {
  return schema.superRefine((value, context) => {
    const range = value as { start_utc_ms: number; end_exclusive_utc_ms: number };
    if (range.end_exclusive_utc_ms <= range.start_utc_ms) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "split range must be half-open and non-empty" });
    }
  }) as unknown as T;
}

const ResearchSplitRangeSchema = refineSplitRange(ResearchSplitRangeShape);

const ResearchWarmupRangeSchema = refineSplitRange(ResearchSplitRangeShape.extend({
  state: z.literal("AVAILABLE"),
  bars: z.number().int().positive().max(2_000_000),
  data_role: z.literal("WARMUP_NOT_SCORED"),
  child_input_state: z.literal("EXPOSED_TO_CHILD_TAPE"),
}).strict());
const ResearchIsRangeSchema = refineSplitRange(ResearchSplitRangeShape.extend({
  bars: z.number().int().positive().max(2_000_000),
  data_role: z.literal("IS_CALIBRATION_HISTORY"),
  child_input_state: z.literal("EXPOSED_TO_CHILD_TAPE"),
}).strict());
const ResearchOuterOosRangeSchema = refineSplitRange(ResearchSplitRangeShape.extend({
  bars: z.number().int().positive().max(2_000_000),
  data_role: z.literal("OUTER_OOS_OBSERVATION"),
  child_input_state: z.literal("EXPOSED_TO_CHILD_TAPE"),
  evaluation_state: z.enum([
    "P04_OBSERVED_AFTER_FIXED_PROFILE",
    "IMPORTED_ALPHA_OBSERVED_AFTER_FIXED_PROFILE",
    "VN_OBSERVED_AFTER_FIXED_PROFILE",
  ]),
}).strict());
const ResearchHoldoutRangeSchema = refineSplitRange(ResearchSplitRangeShape.extend({
  bars: z.null(),
  data_role: z.literal("HOLDOUT"),
  child_input_state: z.literal("NOT_EXPOSED_TO_CHILD_TAPE"),
  evaluation_state: z.literal("NOT_EVALUATED"),
  result_exposure_state: z.literal("NOT_EXPOSED"),
  snapshot_integrity_state: z.literal("P08_METADATA_BOUND"),
}).strict());

const ResearchSplitAbsenceSchema = z.object({
  state: z.literal("NOT_PUBLISHED"),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/),
}).strict();

/**
 * P14 is intentionally a current-adapter receipt, rather than a generic
 * source schema. The installed P04 Delta adapter performs one fixed-profile
 * three-window qualification. It does not publish an advanced fold artifact,
 * a selection trace, a seal/unlock authority, or a physical-I/O proof. Those
 * absences are part of the immutable source fact, not browser inference.
 */
export const ResearchSplitSourceSchema = z.object({
  schema_version: z.literal("research.p14.split-source.v1"),
  source: z.object({
    /** E17 child-verified raw-source SHA; absent on P04/historical receipts. */
    imported_source_digest: DigestSchema.optional(),
    execution_adapter_id: z.enum(["p04.delta-rsi.v1", "p17.imported-signal-notional.v1", "full03.delta-rsi.v1"]),
    engine_version: z.enum(["1.1.0", "1.1.1", "1.3.0"]),
    input_scope: z.literal("P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY"),
    source_transform_digest: DigestSchema,
    manifest_digest: DigestSchema,
    physical_io: z.object({
      state: z.literal("NOT_ATTESTED"),
      reason_code: z.literal("P10_ROW_GROUP_PHYSICAL_IO_BOUNDARY_NOT_PUBLISHED"),
    }).strict(),
  }).strict(),
  protocol: z.object({
    kind: z.literal("THREE_WINDOW_CURRENT"),
    fold_plan: ResearchSplitAbsenceSchema,
    selection: z.object({
      state: z.enum(["FIXED_PROFILE_NO_SEARCH","NATIVE_OPTIMIZATION_SEALED_SEPARATELY"]),
      native_optimization:NativeOptimizationSchema.optional(),
      parameter_bundle_digest: DigestSchema,
      strict_outer_oos: z.object({
        state: z.literal("NOT_ASSERTED"),
        reason_code: z.enum([
          "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_STRICT_OUTER_OOS_SELECTION_FACTS",
          "E17_IMPORTED_FIXED_PROFILE_DOES_NOT_PUBLISH_STRICT_OUTER_OOS_SELECTION_FACTS",
        ]),
      }).strict(),
    }).strict(),
  }).strict(),
  timeline: ResearchSplitRangeSchema,
  windows: z.object({
    // P08 may bind an optional warmup range.  P10 can attest that it was
    // copied into the child tape, but it remains explicitly not scored.  A
    // zero-row warmup is not silently folded into IS history.
    // `ResearchWarmupRangeSchema` carries a semantic refinement, so this is
    // a normal union rather than Zod's object-only discriminated helper.
    warmup: z.union([
      ResearchWarmupRangeSchema,
      z.object({
        state: z.literal("NOT_APPLICABLE"),
        bars: z.literal(0),
        reason_code: z.literal("P08_WARMUP_NOT_REQUESTED"),
      }).strict(),
    ]),
    is: ResearchIsRangeSchema,
    outer_oos: ResearchOuterOosRangeSchema,
    holdout: ResearchHoldoutRangeSchema,
  }).strict(),
  absences: z.object({
    purge: ResearchSplitAbsenceSchema,
    embargo: ResearchSplitAbsenceSchema,
    inner_folds: ResearchSplitAbsenceSchema,
    theta_per_fold: ResearchSplitAbsenceSchema,
    gap_scan: ResearchSplitAbsenceSchema,
    holdout_unlock: ResearchSplitAbsenceSchema,
  }).strict(),
}).strict().superRefine((value, context) => {
  const { is, outer_oos: outerOos, holdout, warmup } = value.windows;
  const expectedTimelineStart = warmup.state === "AVAILABLE" ? warmup.start_utc_ms : is.start_utc_ms;
  if (
    value.timeline.start_utc_ms !== expectedTimelineStart
    || (warmup.state === "AVAILABLE" && warmup.end_exclusive_utc_ms !== is.start_utc_ms)
    || is.end_exclusive_utc_ms !== outerOos.start_utc_ms
    || outerOos.end_exclusive_utc_ms !== holdout.start_utc_ms
    || value.timeline.end_exclusive_utc_ms !== holdout.end_exclusive_utc_ms
  ) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "P14 three-window chronology is not contiguous" });
  }
});

/**
 * P11 deliberately accepts a small, event-specific vocabulary.  The callback
 * principal is private, but it is still not a licence to place source paths,
 * raw market rows, arbitrary stdout or future worker controls in the browser
 * projection.  Later phases extend this table through a new contract version.
 */
function validatePayload(
  eventType: z.infer<typeof ResearchProgressEventTypeSchema>,
  payload: Record<string, unknown>,
  context: z.RefinementCtx,
): void {
  const schemas: Record<z.infer<typeof ResearchProgressEventTypeSchema>, z.ZodType> = {
    run_started: z.object({}).strict(),
    stage_started: z.object({ stage: StageKeySchema }).strict(),
    stage_completed: z.object({ stage: StageKeySchema }).strict(),
    trial_completed: z.object({
      // A fold-bound trial names its fold. A trial of one global study that
      // scores every fold at once names none (`study: "GLOBAL"`): pinning it
      // to fold 1 would draw a running fold the source never started.
      fold: PositiveIntegerSchema.optional(),
      study: z.enum(["GLOBAL", "PER_FOLD_STUDY"]).optional(),
      source_trial_id: z.string().regex(/^(?:0|[1-9][0-9]*)$/).optional(),
      study_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/).optional(),
      trial: PositiveIntegerSchema,
      state: z.enum(["COMPLETE", "PRUNED", "INFEASIBLE", "FAILED"]).optional(),
      /** The trial's own objective; null for a pruned/failed trial. */
      objective: SignedDecimalSchema.nullable().optional(),
      /** The study's best objective after this trial; null before any completes. */
      best_objective: SignedDecimalSchema.nullable().optional(),
      /** Remaining search seconds at the observed trial rate; null when not computable. */
      eta_s: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
      /** Cumulative source study trials / monotonic elapsed seconds; null if not computable. */
      rate_trials_per_s: z.string().regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/).max(24).nullable().optional(),
      overall_pct: z.number().int().min(0).max(100).optional(),
      tqdm_line: z.string().min(1).max(512).optional(),
      console: ConsoleObservationSchema.optional(),
    }).strict().superRefine((value, nestedContext) => {
      if ((value.study !== undefined) === (value.fold !== undefined)) {
        nestedContext.addIssue({ code: z.ZodIssueCode.custom, message: "a trial names exactly one of fold or a global study" });
      }
      if ((value.source_trial_id !== undefined) !== (value.study_id !== undefined) ||
          (value.study === "PER_FOLD_STUDY" && value.study_id === undefined)) {
        nestedContext.addIssue({ code: z.ZodIssueCode.custom, message: "a causal trial requires its exact paired source study/trial identity" });
      }
    }),
    fold_completed: z.object({ fold: PositiveIntegerSchema, selection: FoldSelectionFactSchema.optional() }).strict(),
    fold_segment_observed: z.object({
      fold: PositiveIntegerSchema,
      kind: z.enum(["search", "oos", "freeze_tick"]),
      state: z.enum(["RUNNING", "DONE", "FAILED"]),
      started_at_utc_ms: UtcMsSchema,
      completed_at_utc_ms: UtcMsSchema.nullable(),
    }).strict().superRefine((value, nestedContext) => {
      const parsed = FoldSegmentSchema.safeParse({
        kind: value.kind,
        state: value.state,
        started_at_utc_ms: value.started_at_utc_ms,
        completed_at_utc_ms: value.completed_at_utc_ms,
      });
      if (!parsed.success) {
        nestedContext.addIssue({ code: z.ZodIssueCode.custom, message: "fold segment payload is incompatible" });
      }
    }),
    artifact_writing: z.object({ name: z.string().min(1).max(256) }).strict(),
    artifact_sealed: z.object({
      name: z.string().min(1).max(256),
      size: z.string().regex(/^[0-9]+$/),
      digest: DigestSchema,
      reader_href: z.null(),
    }).strict(),
    budget_tick: z.object({
      used: DecimalSchema,
      cap: DecimalSchema.nullable(),
      pct: z.number().int().min(0).max(100),
    }).strict(),
    heartbeat: z.object({}).strict(),
    seal_started: z.object({}).strict(),
    run_completed: z.object({
      usage: UsageSchema,
      claim: ClaimSchema.optional(),
      // The immutable source document travels at ingress top-level because it
      // is intentionally larger than P11's 2 KiB event budget.  Its digest is
      // nevertheless in the journal event, so a retry cannot attach a new
      // document to an already persisted terminal fact.
      evidence_digest: DigestSchema.optional(),
      // P14 uses the same terminal-only, immutable sidecar pattern. Its
      // document is a bounded chronology/holdout receipt, never an unlock or
      // a raw holdout payload.
      split_digest: DigestSchema.optional(),
      // CG-P11-03: the fold/trial/parameter bundle this run hands to Screen 04,
      // independent of whether a claim was issued.
      handoff_cursor: HandoffCursorSchema.optional(),
    }).strict(),
    run_failed: z.object({
      code: z.string().min(1).max(160),
      message: z.string().max(1_024),
      usage: UsageSchema,
    }).strict(),
  };
  const parsed = schemas[eventType].safeParse(payload);
  if (!parsed.success) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: `progress ${eventType} payload is incompatible`,
    });
  }
}

export const ResearchProgressEventTypeSchema = z.enum([
  "run_started",
  "stage_started",
  "stage_completed",
  "trial_completed",
  "fold_completed",
  "fold_segment_observed",
  "artifact_writing",
  "artifact_sealed",
  "budget_tick",
  "heartbeat",
  "seal_started",
  "run_completed",
  "run_failed",
]);

export const ResearchProgressEventSchema = z.object({
  schema_version: z.literal("research.progress-event.v1"),
  run_id: ResearchProgressRunIdSchema,
  attempt_id: OpaqueIdSchema,
  lease_epoch: z.number().int().positive().max(2_147_483_647),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  event_type: ResearchProgressEventTypeSchema,
  occurred_at_utc_ms: UtcMsSchema,
  payload: JsonObjectSchema,
}).strict().superRefine((value, context) => validatePayload(value.event_type, value.payload, context));

const StageSchema = z.object({
  key: z.enum(["S1", "S2", "S3", "S4", "S5"]),
  state: z.enum(["PENDING", "RUNNING", "DONE"]),
  started_at_utc_ms: UtcMsSchema.nullable(),
  completed_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

const ArtifactSchema = z.object({
  name: z.string().min(1).max(256),
  state: z.enum(["PENDING", "WRITING", "SEALED", "ABORTED"]),
  size: z.string().regex(/^[0-9]+$/).nullable(),
  digest: DigestSchema.nullable(),
  // P11 proves readiness, not artifact download. A string here would give a
  // private worker/source path a route into the browser. P12/P13 may publish
  // a separately authorized named reader contract later.
  reader_href: z.null(),
}).strict();

// Source and Control may be rolled in a bounded order.  A snapshot persisted
// by the immediately preceding P11 source revision has no display-fact keys;
// normalize that exact additive absence at the private ingress instead of
// rejecting recovery or forcing a browser to infer data.  The output type is
// still required, so every Control-persisted/public snapshot is explicit.
const SnapshotFoldSchema = z.object({
  fold: z.number().int().positive(),
  state: z.enum(["RUNNING", "DONE", "FAILED"]),
  started_at_utc_ms: UtcMsSchema.nullable(),
  completed_at_utc_ms: UtcMsSchema.nullable(),
  fold_timeline: FoldTimelineSchema.optional().default(notPublishedFoldTimeline),
  selection: SnapshotFoldSelectionSchema.optional().default(notPublishedFoldSelection),
}).strict();
const SnapshotClaimSchema = z.object({
  state: z.enum(["FORECAST", "NOT_ISSUED", "ISSUED"]),
  text: z.string().max(1_024),
  /** Legacy free-text cursor of an issued claim; the structured one is `handoff_cursor`. */
  cursor: z.string().max(512).nullable(),
  methodology_certificate: MethodologyCertificateSchema.optional().default(notPublishedMethodologyCertificate),
  handoff_cursor: HandoffCursorSchema.nullable().optional().default(null),
}).strict();

export const ResearchProgressSnapshotSchema = z.object({
  schema_version: z.literal("research.progress-snapshot.v1"),
  run_id: ResearchProgressRunIdSchema,
  attempt_id: OpaqueIdSchema,
  lease_epoch: z.number().int().positive().max(2_147_483_647),
  status: z.enum(["QUEUED", "RUNNING", "FINISHING", "COMPLETED", "FAILED"]),
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  latest_sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  retention_floor_sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  stages: z.array(StageSchema).length(5),
  overall: z.object({
    pct: z.number().int().min(0).max(100),
    elapsed_s: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    eta_s: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
    rate_trials_per_s: z.string().regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/).max(24).nullable().optional(),
    trials_done: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    trials_declared: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    tqdm_line: z.string().min(1).max(512),
  }).strict(),
  budget: z.object({
    used: DecimalSchema,
    cap: DecimalSchema.nullable(),
    unit: z.literal("core-min"),
    pct: z.number().int().min(0).max(100),
  }).strict(),
  folds: z.array(SnapshotFoldSchema).max(256),
  artifacts: z.array(ArtifactSchema).max(128),
  claim: SnapshotClaimSchema,
  readiness: z.object({
    mandatory: z.enum(["PENDING", "SEALING", "SEALED", "FAILED"]),
    optional: z.enum(["NOT_APPLICABLE", "PENDING", "READY", "FAILED"]),
  }).strict(),
  failure: z.object({ code: z.string().min(1).max(160), message: z.string().max(1_024) }).strict().nullable(),
  source: z.object({
    kind: z.literal("DURABLE_P10"),
    coverage: z.enum(["ACTUAL_HOOKS", "PENDING_SOURCE_CALLBACK"]),
    partial: z.boolean(),
  }).strict(),
  mandatory_bundle: z.object({ digest: DigestSchema, size: z.string().regex(/^[0-9]+$/) }).strict().optional(),
}).strict().superRefine((value, context) => {
  if (value.retention_floor_sequence > value.latest_sequence) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "retention floor exceeds latest sequence" });
  }
  if (value.overall.trials_done > value.overall.trials_declared) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "completed trials exceed declaration" });
  }
  if (value.status === "COMPLETED" && value.readiness.mandatory !== "SEALED") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "completed progress is missing mandatory seal" });
  }
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_SNAPSHOT_BYTES) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "progress snapshot exceeds its bounded transport budget" });
  }
});

export const ResearchProgressIngressSchema = z.object({
  schema_version: z.literal("research.progress-ingress.v1"),
  workspace_id: OpaqueIdSchema,
  run_id: ResearchProgressRunIdSchema,
  job_id: OpaqueIdSchema,
  worker_attempt_id: OpaqueIdSchema,
  lease_epoch: z.number().int().positive().max(2_147_483_647),
  event: ResearchProgressEventSchema,
  snapshot: ResearchProgressSnapshotSchema,
  evidence: ResearchEvidenceSourceSchema.optional(),
  split: ResearchSplitSourceSchema.optional(),
}).strict().superRefine((value, context) => {
  const event = value.event;
  const snapshot = value.snapshot;
  if (
    event.run_id !== value.run_id || event.attempt_id !== value.worker_attempt_id ||
    event.lease_epoch !== value.lease_epoch || snapshot.run_id !== value.run_id ||
    snapshot.attempt_id !== value.worker_attempt_id || snapshot.lease_epoch !== value.lease_epoch ||
    snapshot.latest_sequence < event.sequence
  ) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "progress ingress identity is inconsistent" });
  }
  const terminalEvidenceDigest = value.event.event_type === "run_completed"
    ? value.event.payload.evidence_digest
    : undefined;
  const terminalSplitDigest = value.event.event_type === "run_completed"
    ? value.event.payload.split_digest
    : undefined;
  if (value.evidence !== undefined && value.event.event_type !== "run_completed") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence is only valid on terminal completion" });
  }
  if ((terminalEvidenceDigest === undefined) !== (value.evidence === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence document and terminal digest must be paired" });
  }
  const evidenceCore = value.evidence && { ...value.evidence, enriched_analysis: undefined };
  if (evidenceCore !== undefined && Buffer.byteLength(JSON.stringify(evidenceCore), "utf8") > MAX_EVIDENCE_BYTES) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence document exceeds its bounded transport budget" });
  }
  if (value.split !== undefined && value.event.event_type !== "run_completed") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "split receipt is only valid on terminal completion" });
  }
  if ((terminalSplitDigest === undefined) !== (value.split === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "split document and terminal digest must be paired" });
  }
  if (value.split !== undefined && Buffer.byteLength(JSON.stringify(value.split), "utf8") > MAX_SPLIT_BYTES) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "split document exceeds its bounded transport budget" });
  }
  if (
    value.evidence !== undefined
    && value.split !== undefined
    && value.evidence.source.source_transform_digest !== value.split.source.source_transform_digest
  ) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "evidence and split receipts bind different source transforms" });
  }
});

export const ResearchProgressReadQuerySchema = z.object({
  workspace_id: OpaqueIdSchema.optional(),
}).strict();

export const ResearchProgressPageQuerySchema = ResearchProgressReadQuerySchema.extend({
  after_seq: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(500),
}).strict();

export const ResearchProgressCancelRequestSchema = z.object({
  workspace_id: OpaqueIdSchema.optional(),
  reason: z.string().trim().min(1).max(256).default("cancelled by portal operator"),
}).strict();

export type ResearchProgressEvent = z.infer<typeof ResearchProgressEventSchema>;
export type ResearchProgressSnapshot = z.infer<typeof ResearchProgressSnapshotSchema>;
export type ResearchProgressIngress = z.infer<typeof ResearchProgressIngressSchema>;
export type ResearchEvidenceSource = z.infer<typeof ResearchEvidenceSourceSchema>;
export type ResearchSplitSource = z.infer<typeof ResearchSplitSourceSchema>;
export type ResearchProgressReadQuery = z.infer<typeof ResearchProgressReadQuerySchema>;
export type ResearchProgressPageQuery = z.infer<typeof ResearchProgressPageQuerySchema>;
export type ResearchProgressCancelRequest = z.infer<typeof ResearchProgressCancelRequestSchema>;

/**
 * The source journal and ingress database need the fenced worker identity to
 * reject stale callbacks.  It is deliberately not part of the browser BFF:
 * knowing a lease epoch or attempt handle would make an opaque server-side
 * fencing mechanism look like a client control input.  Keep this projection
 * here, at the authority boundary, so future controllers cannot accidentally
 * serialize the internal shape.
 */
export type ResearchProgressPublicEvent = Omit<ResearchProgressEvent, "attempt_id" | "lease_epoch">;
export type ResearchProgressPublicSnapshot = Omit<ResearchProgressSnapshot, "attempt_id" | "lease_epoch" | "overall" | "folds" | "claim"> & {
  claim: Omit<ResearchProgressSnapshot["claim"], "handoff_cursor"> & {
    handoff_cursor: z.infer<typeof PublicResearchHandoffCursorSchema> | null;
    handoff_cursor_reason_code?: HandoffProjectionReason | null;
  };
  overall: ResearchProgressSnapshot["overall"] & {
    pct_basis: "SOURCE_STAGE_WEIGHTED_V1";
    /** Journal age at the last event, not CPU time, queue age or a browser timer. */
    elapsed_basis: "SOURCE_JOURNAL_CREATED_TO_LAST_EVENT_V1";
  };
  folds: Array<Omit<ResearchProgressSnapshot["folds"][number], "selection"> & {
    selection: Omit<ResearchProgressSnapshot["folds"][number]["selection"], "objective_kind"> & {
      /** A generic journal must not assert an objective kind it did not publish. */
      objective_kind?: "MODE_1_DECAY_J" | "INNER_VALIDATION_DECAY_J" | "NOT_PUBLISHED";
      display_trial_ordinal: number | null;
      trial_numbering: "P11_ORDINAL_1_BASED";
    };
  }>;
};

function progressObjectiveLabel(executionProfileId?: string | null): "IS Sharpe" | "objective" {
  try {
    const recipe = executionProfileId ? executionRecipe(executionProfileId) : null;
    return recipe?.descriptor.schema_version === "research.full04-delta-profile.v1"
      && recipe.public_profile.optimization_mode !== "mode_1_decay" ? "objective" : "IS Sharpe";
  } catch { return "IS Sharpe"; }
}
export function toPublicResearchProgressEvent(event: ResearchProgressEvent, executionProfileId?: string | null): ResearchProgressPublicEvent {
  const { attempt_id: _attemptId, lease_epoch: _leaseEpoch, ...publicEvent } = event;
  if (publicEvent.event_type === "trial_completed" && publicEvent.payload.study === "GLOBAL") {
    const payload = publicEvent.payload as { study: "GLOBAL"; tqdm_line?: string; console?: { text: string; [key: string]: unknown } };
    const label = progressObjectiveLabel(executionProfileId);
    return {
      ...publicEvent,
      payload: {
        ...payload,
        tqdm_line: payload.tqdm_line?.replace(" · best J₁ ", ` · best ${label} `)
          .replace(" · best IS Sharpe ", ` · best ${label} `),
        console: payload.console ? {
          ...payload.console,
          text: payload.console.text.replace(" J₁=", ` ${label}=`).replace(" IS Sharpe=", ` ${label}=`),
        } : undefined,
      },
    };
  }
  return publicEvent;
}

export function toPublicResearchProgressSnapshot(
  snapshot: ResearchProgressSnapshot,
  executionProfileId?: string | null,
): ResearchProgressPublicSnapshot {
  const { attempt_id: _attemptId, lease_epoch: _leaseEpoch, ...publicSnapshot } = snapshot;
  // Legacy source journals are immutable. Their Mode1 display correction
  // stays intact; other modes' generic callback does not establish IS Sharpe.
  const line = publicSnapshot.overall.tqdm_line;
  let handoff = publicSnapshot.claim.handoff_cursor;
  let handoffReason: HandoffProjectionReason | null = null;
  const recipe = (() => {
    if (!executionProfileId) return null;
    try { return executionRecipe(executionProfileId); } catch { return null; }
  })();
  const pair = recipe && currentSourceExecutionPair(recipe.profile_id,recipe.profile_digest);
  const method = pair && currentSourceRetainedMethod(pair.profile_id,pair.source_adapter_id);
  if (handoff !== null && (method === "CAUSAL_INNER" || method === "CAUSAL_IS_ONLY" || method === "PER_FOLD_DECAY")) {
    const matches = snapshot.folds.filter(fold => fold.fold === handoff!.fold);
    const selection = matches.length === 1 ? matches[0]!.selection : null;
    if (!selection || selection.state !== "AVAILABLE" || selection.scope !== "PER_FOLD_STUDY") {
      handoff = null; handoffReason = "CAUSAL_HANDOFF_SELECTION_NOT_RETAINED";
    } else if (selection.params_digest !== handoff.params_digest || selection.trial !== handoff.trial) {
      handoff = null; handoffReason = "CAUSAL_HANDOFF_JOURNAL_SELECTION_MISMATCH";
    } else {
      const ordinal = sourceTrialOrdinal(selection.source_trial_id);
      if (ordinal === null || !PositiveIntegerSchema.safeParse(ordinal).success || !selection.study_id) {
        handoff = null; handoffReason = "CAUSAL_HANDOFF_SOURCE_MAPPING_NOT_PUBLISHED";
      } else handoff = { ...handoff, trial: ordinal, trial_scope: "STUDY_LOCAL",
        source_trial_id: selection.source_trial_id!, study_id: selection.study_id,
        progress_trial_ordinal: handoff.trial } as z.infer<typeof PublicResearchHandoffCursorSchema>;
    }
  } else if (handoff !== null && (method === "GLOBAL_WFO" || method === "THREE_WINDOW" || method === "FULL_SAMPLE")) {
    handoff = { ...handoff, trial_scope: "RUN_GLOBAL", source_trial_id: String(handoff.trial - 1),
      study_id: null, progress_trial_ordinal: handoff.trial } as z.infer<typeof PublicResearchHandoffCursorSchema>;
  }
  return {
    ...publicSnapshot,
    claim: { ...publicSnapshot.claim, handoff_cursor: handoff, handoff_cursor_reason_code: handoffReason },
    overall: {
      ...publicSnapshot.overall,
      pct_basis: "SOURCE_STAGE_WEIGHTED_V1",
      elapsed_basis: "SOURCE_JOURNAL_CREATED_TO_LAST_EVENT_V1",
      tqdm_line: line.startsWith("global study · trial ")
        ? line.replace(" · best J₁ ", ` · best ${progressObjectiveLabel(executionProfileId)} `)
          .replace(" · best IS Sharpe ", ` · best ${progressObjectiveLabel(executionProfileId)} `)
        : line,
    },
    folds: publicSnapshot.folds.map((fold) => ({
      ...fold,
      selection: {
        ...fold.selection,
        display_trial_ordinal: fold.selection.trial,
        trial_numbering: "P11_ORDINAL_1_BASED" as const,
        ...(method === "CAUSAL_INNER" && fold.selection.state === "AVAILABLE"
          && fold.selection.scope === "PER_FOLD_STUDY" && fold.selection.study_id !== undefined
          && fold.selection.source_trial_id !== undefined ? { objective_kind: "INNER_VALIDATION_DECAY_J" as const } : {}),
        ...(method === "CAUSAL_IS_ONLY" && fold.selection.state === "AVAILABLE"
          ? {objective_kind:"NOT_PUBLISHED" as const} : {}),
        ...((method === "GLOBAL_WFO" || method === "THREE_WINDOW" || method === "FULL_SAMPLE")
          && fold.selection.state === "AVAILABLE"
          && fold.selection.scope === "GLOBAL_STUDY"
          && fold.selection.trial !== null
          ? {
            // The P10 WFO journal uses a 1-based ordinal; Optuna and the
            // retained current-source/Freeze use a 0-based source trial id.
            source_trial_id: String(fold.selection.trial - 1),
            // Other modes' precise native objective is published by their
            // retained Search/Freeze disclosure, not this generic journal.
            objective_kind: recipe?.public_profile.optimization_mode === "mode_1_decay"
              ? "MODE_1_DECAY_J" as const : "NOT_PUBLISHED" as const,
          }
          : {}),
      },
    })),
  };
}
