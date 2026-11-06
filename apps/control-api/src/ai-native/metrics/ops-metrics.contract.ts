/**
 * S11-E1 (C3 leftover, BR-108) · `GET ops/metrics` (`aiNativeOpsMetricsGetV1`):
 * the scope-only read of the in-process operations registry.
 *
 * The registry is process wide (every label set of this process), so the
 * read answers its values only to the existing Portal ADMIN role (no new
 * permission); anyone else gets `access.state: NOT_PERMITTED` with
 * `metrics: null`. Typed absence: a measure never observed is NOT_OBSERVED
 * with `count: null` (never 0); a counter whose window is under one second
 * has `rate_milli_per_s: null` with `rate_state: WINDOW_TOO_SHORT`. Every number is
 * lane IN_PROCESS: this process, never a deployment metric or an SLA.
 */

import { z } from "zod";

const Count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Label = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);

export const AI_NATIVE_OPS_MEASURE_NAMES = ["queue_wait_ms", "model_latency_ms", "ttft_ms", "tool_latency_ms", "preview_latency_ms", "sandbox_peak_rss_bytes",
  "db_write_rate", "artifact_io_bytes", "run_admission_delay_ms", "review_delay_ms"] as const;
export const AiNativeOpsMeasureNameSchema = z.enum(AI_NATIVE_OPS_MEASURE_NAMES);

export const AiNativeOpsMeasureStateSchema = z.object({
  measure: AiNativeOpsMeasureNameSchema,
  unit: z.enum(["ms", "bytes", "writes_per_s"]),
  state: z.enum(["MEASURED", "NOT_OBSERVED", "NOT_INSTRUMENTED"]),
  /** Observations (or counted writes) while MEASURED; null otherwise (never 0). */
  count: Count.nullable(),
  /** Why a measure is not instrumented; null otherwise. */
  reason: z.string().min(1).max(400).nullable(),
}).strict();

export const AiNativeOpsSeriesSchema = z.object({
  measure: AiNativeOpsMeasureNameSchema,
  unit: z.enum(["ms", "bytes", "writes_per_s"]),
  labels: z.record(Label, Label),
  count: Count,
  sum: Count,
  min: Count,
  max: Count,
  p50: Count,
  p95: Count,
  retained: Count,
}).strict();

export const AiNativeOpsCounterSchema = z.object({
  measure: z.literal("db_write_rate"),
  unit: z.literal("writes_per_s"),
  labels: z.record(Label, Label),
  writes: Count,
  window_ms: Count,
  /** Writes per second × 1 000 (integer); null under a one-second window. */
  rate_milli_per_s: Count.nullable(),
  rate_state: z.enum(["MEASURED", "WINDOW_TOO_SHORT"]),
}).strict();

export const AiNativeOpsMetricsSchema = z.object({
  observations: Count,
  dropped_series: Count,
  measures: z.array(AiNativeOpsMeasureStateSchema).max(AI_NATIVE_OPS_MEASURE_NAMES.length),
  series: z.array(AiNativeOpsSeriesSchema).max(1_024),
  counters: z.array(AiNativeOpsCounterSchema).max(1_024),
}).strict();

export const AiNativeOpsMetricsAccessSchema = z.object({
  state: z.enum(["PERMITTED", "NOT_PERMITTED"]),
  reason_code: z.literal("PORTAL_ADMIN_REQUIRED").nullable(),
}).strict();

export const AiNativeOpsMetricsReadSchema = z.object({
  schema_version: z.literal("ai_native.ops_metrics_read.v1"),
  lane: z.literal("IN_PROCESS"),
  scope: z.literal("PROCESS"),
  access: AiNativeOpsMetricsAccessSchema,
  metrics: AiNativeOpsMetricsSchema.nullable(),
}).strict();

/** `GET ops/metrics`: no parameters. */
export const AiNativeOpsMetricsGetV1RequestSchema = z.object({}).strict();
export const AiNativeOpsMetricsGetV1ResponseSchema = AiNativeOpsMetricsReadSchema;

export type AiNativeOpsMetricsRead = z.infer<typeof AiNativeOpsMetricsReadSchema>;

/**
 * A4-D (QA-07, QE-J10) · `GET ops/workers[?attempt_id]` (`aiNativeOpsWorkersGetV1`): the separate analysis
 * worker instances the file staging transport sees and the claim fence ledger of migration 1723680000205.
 * The read model is `metrics/worker-fleet.read.ts`; this is its wire contract (the OpenAPI document mirrors it).
 */
export const AiNativeWorkerBeatSchema = z.object({
  worker_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/),
  at_utc_ms: z.number().int(),
  fresh: z.boolean(),
}).strict();

export const AiNativeWorkerFenceRowSchema = z.object({
  attempt_id: z.string(),
  claim_epoch: z.number().int().min(1).max(3),
  event: z.enum(["HELD", "TAKEN_OVER", "SETTLED", "REFUSED"]),
  worker_id: z.string(),
  reason_code: z.string().nullable(),
  at_utc_ms: z.number().int(),
}).strict();

export const AiNativeWorkerFleetReadSchema = z.object({
  schema_version: z.literal("ai_native.worker_fleet_read.v1"),
  access: AiNativeOpsMetricsAccessSchema,
  transport: z.string().nullable(),
  workers: z.array(AiNativeWorkerBeatSchema).nullable(),
  workers_reason: z.literal("TRANSPORT_NOT_FILE_STAGING").nullable(),
  fence: z.object({
    state: z.enum(["ENABLED", "NOT_ENABLED"]),
    reason_code: z.literal("WORKER_TAKEOVER_NOT_ENABLED").nullable(),
  }).strict().nullable(),
  fences: z.array(AiNativeWorkerFenceRowSchema).nullable(),
  holders: z.array(z.object({ attempt_id: z.string(), claim_epoch: z.number().int().min(1).max(3), worker_id: z.string() }).strict()).nullable(),
  fences_reason: z.enum(["WORKER_TAKEOVER_NOT_ENABLED", "TRANSPORT_NOT_FILE_STAGING"]).nullable(),
}).strict();

/** `GET ops/workers`: one optional query parameter, one attempt's ledger rows. */
export const AiNativeOpsWorkersGetV1RequestSchema = z.object({
  attempt_id: z.string().regex(/^ana_[a-z2-7]{20}$/).optional(),
}).strict();
export const AiNativeOpsWorkersGetV1ResponseSchema = AiNativeWorkerFleetReadSchema;

export type AiNativeWorkerFleetReadWire = z.infer<typeof AiNativeWorkerFleetReadSchema>;
