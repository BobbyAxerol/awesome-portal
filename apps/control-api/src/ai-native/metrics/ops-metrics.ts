/**
 * S11-C3 (BR-108, H:1094-1098) · in-process operations metrics.
 *
 * The H:1096 measures (queue wait, model latency, time to first text, tool
 * latency, preview latency, sandbox peak RSS, DB write rate, artifact IO, run
 * admission delay, review delay) as integer distributions per label set,
 * bounded in memory (a reservoir of the latest `maxSamples` values per series
 * for p50 / p95, exact count / sum / min / max, at most `maxSeries` series).
 *
 * Export: one `ai_native.ops_metrics.v1` JSON line through the existing Nest
 * logger every `flushEvery` observations and on `flush()`. There is no timer,
 * no metrics library and no external sink (control-api has none, BR-108);
 * a platform pipeline can read `snapshot()` later through the provider the
 * module binds.
 *
 * Honesty rules: every number is labelled lane IN_PROCESS (this process,
 * whatever runtime it serves; never a deployment SLA); a measure never
 * observed reads NOT_OBSERVED with no value (never 0); the DB write rate is
 * NOT_INSTRUMENTED (it needs a counter in every repository, F15 follow-up); a
 * negative, non-finite or unknown observation is refused, never recorded.
 * Observation points live in the services (`// S11-C3` hunks) and only run
 * when their AI Native flag already let the code run, so flag off records
 * nothing.
 */

import { Logger } from "@nestjs/common";

export const AI_NATIVE_OPS_METRICS_SCHEMA = "ai_native.ops_metrics.v1" as const;

/** `AI_NATIVE_PREVIEW_DEFINITION_VERSION` of `authoring.contract.ts`, kept here so the analysis ingest needs no authoring import (pinned by a test). */
export const AI_NATIVE_PREVIEW_DEFINITION = "alpha_preview.v1" as const;

export const AI_NATIVE_OPS_MEASURES = {
  queue_wait_ms: { unit: "ms", instrumented: true, source: "turn outbox row created → claimed (queue TURN, a lease reclaim counts again); analysis attempt QUEUED → RUNNING (queue ANALYSIS)" },
  model_latency_ms: { unit: "ms", instrumented: true, source: "gateway: one bridge step of a fresh turn, startTurn (step FIRST) or the tool results submission (step AFTER_TOOLS) → turn.completed / turn.failed" },
  ttft_ms: { unit: "ms", instrumented: true, source: "gateway: bridge startTurn → first text.delta of a fresh turn (phase START)" },
  tool_latency_ms: { unit: "ms", instrumented: true, source: "gateway: tool executor call, per tool and outcome" },
  preview_latency_ms: { unit: "ms", instrumented: true, source: "analysis ingest: preview attempt first QUEUED row → terminal row" },
  sandbox_peak_rss_bytes: { unit: "bytes", instrumented: true, source: "analysis ingest: the worker's usage.rss_peak_bytes of a terminal result (runtime ANALYSIS or PREVIEW)" },
  db_write_rate: { unit: "writes_per_s", instrumented: false, source: "NOT_INSTRUMENTED: needs a counter in every AI Native repository (F15 follow-up)" },
  artifact_io_bytes: { unit: "bytes", instrumented: true, source: "analysis ingest: bytes of READY artifact manifests finalized by one terminal result" },
  run_admission_delay_ms: { unit: "ms", instrumented: true, source: "dispatcher: D3 attempt sent → the ADMITTED row written, per run authority runtime" },
  review_delay_ms: { unit: "ms", instrumented: true, source: "review attempt created → its finding output committed" },
} as const;

export type AiNativeOpsMeasure = keyof typeof AI_NATIVE_OPS_MEASURES;
export type AiNativeOpsLabels = Readonly<Record<string, string>>;

export interface AiNativeOpsSeries {
  measure: AiNativeOpsMeasure;
  unit: string;
  labels: Record<string, string>;
  count: number;
  sum: number;
  min: number;
  max: number;
  p50: number;
  p95: number;
  retained: number;
}

export type AiNativeOpsMeasureState =
  | { measure: AiNativeOpsMeasure; unit: string; state: "MEASURED" | "NOT_OBSERVED"; count: number }
  | { measure: AiNativeOpsMeasure; unit: string; state: "NOT_INSTRUMENTED"; count: null; reason: string };

export interface AiNativeOpsSnapshot {
  schema_version: typeof AI_NATIVE_OPS_METRICS_SCHEMA;
  lane: "IN_PROCESS";
  observations: number;
  dropped_series: number;
  measures: AiNativeOpsMeasureState[];
  series: AiNativeOpsSeries[];
}

interface SeriesState {
  measure: AiNativeOpsMeasure;
  labels: Record<string, string>;
  count: number;
  sum: number;
  min: number;
  max: number;
  samples: number[];
  next: number;
}

export interface AiNativeOpsMetricsOptions {
  logger?: { log(message: string): void };
  flushEvery?: number;
  maxSamples?: number;
  maxSeries?: number;
}

const LABEL_VALUE = /^[A-Za-z0-9_.:-]{1,64}$/;

function nearestRank(sorted: readonly number[], fraction: number): number {
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1]!;
}

export class AiNativeOpsMetrics {
  private readonly logger: { log(message: string): void };
  private readonly flushEvery: number;
  private readonly maxSamples: number;
  private readonly maxSeries: number;
  private readonly series = new Map<string, SeriesState>();
  private observations = 0;
  private sinceFlush = 0;
  private droppedSeries = 0;

  constructor(options: AiNativeOpsMetricsOptions = {}) {
    this.logger = options.logger ?? new Logger("AiNativeOpsMetrics");
    this.flushEvery = Math.max(1, options.flushEvery ?? 256);
    this.maxSamples = Math.max(1, options.maxSamples ?? 512);
    this.maxSeries = Math.max(1, options.maxSeries ?? 128);
  }

  /** Record one value; false (nothing recorded) for an unknown or NOT_INSTRUMENTED measure, a bad value or a bad label. */
  observe(measure: AiNativeOpsMeasure, value: number, labels: AiNativeOpsLabels = {}): boolean {
    const definition = (AI_NATIVE_OPS_MEASURES as Record<string, { instrumented: boolean } | undefined>)[measure];
    if (!definition || !definition.instrumented) return false;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return false;
    const entries = Object.entries(labels).sort(([left], [right]) => left.localeCompare(right));
    if (entries.some(([name, label]) => !LABEL_VALUE.test(name) || typeof label !== "string" || !LABEL_VALUE.test(label))) return false;
    const rounded = Math.round(value);
    const id = `${measure}|${entries.map(([name, label]) => `${name}=${label}`).join(",")}`;
    let state = this.series.get(id);
    if (!state) {
      if (this.series.size >= this.maxSeries) {
        this.droppedSeries += 1;
        return false;
      }
      state = { measure, labels: Object.fromEntries(entries), count: 0, sum: 0, min: rounded, max: rounded, samples: [], next: 0 };
      this.series.set(id, state);
    }
    state.count += 1;
    state.sum += rounded;
    state.min = Math.min(state.min, rounded);
    state.max = Math.max(state.max, rounded);
    if (state.samples.length < this.maxSamples) state.samples.push(rounded);
    else state.samples[state.next] = rounded;
    state.next = (state.next + 1) % this.maxSamples;
    this.observations += 1;
    this.sinceFlush += 1;
    if (this.sinceFlush >= this.flushEvery) this.flush();
    return true;
  }

  snapshot(): AiNativeOpsSnapshot {
    const series = [...this.series.values()]
      .map((state): AiNativeOpsSeries => {
        const sorted = [...state.samples].sort((left, right) => left - right);
        return {
          measure: state.measure, unit: AI_NATIVE_OPS_MEASURES[state.measure].unit, labels: { ...state.labels }, count: state.count, sum: state.sum,
          min: state.min, max: state.max, p50: nearestRank(sorted, 0.5), p95: nearestRank(sorted, 0.95), retained: sorted.length,
        };
      })
      .sort((left, right) => left.measure.localeCompare(right.measure) || JSON.stringify(left.labels).localeCompare(JSON.stringify(right.labels)));
    const measures = (Object.keys(AI_NATIVE_OPS_MEASURES) as AiNativeOpsMeasure[]).map((measure): AiNativeOpsMeasureState => {
      const definition = AI_NATIVE_OPS_MEASURES[measure];
      if (!definition.instrumented) return { measure, unit: definition.unit, state: "NOT_INSTRUMENTED", count: null, reason: definition.source };
      const count = series.filter((row) => row.measure === measure).reduce((sum, row) => sum + row.count, 0);
      return { measure, unit: definition.unit, state: count > 0 ? "MEASURED" : "NOT_OBSERVED", count };
    });
    return { schema_version: AI_NATIVE_OPS_METRICS_SCHEMA, lane: "IN_PROCESS", observations: this.observations, dropped_series: this.droppedSeries, measures, series };
  }

  /** Log the snapshot as one JSON line (nothing when nothing was observed); returns it. */
  flush(): AiNativeOpsSnapshot {
    const snapshot = this.snapshot();
    this.sinceFlush = 0;
    if (snapshot.observations > 0) this.logger.log(JSON.stringify(snapshot));
    return snapshot;
  }

  reset(): void {
    this.series.clear();
    this.observations = 0;
    this.sinceFlush = 0;
    this.droppedSeries = 0;
  }
}

/**
 * Pure durations inside one process (gateway TTFT, model and tool latency):
 * the monotonic process clock, so an observation never reads the injected
 * AiNativeClock. Measures spanning stored rows (queue wait, admission delay,
 * review delay, preview latency) subtract row timestamps the service already
 * holds, again without an extra clock read.
 */
export function opsMonotonicMs(): number {
  return performance.now();
}

/** The process registry the services observe into; the module binds it as a provider. */
export const AI_NATIVE_OPS_METRICS = new AiNativeOpsMetrics();

/** Analysis ingest, a terminal result written once: preview latency, sandbox peak RSS, artifact IO. */
export function observeAnalysisTerminal(
  registry: AiNativeOpsMetrics,
  analysis: { definition_version: string; kind: string },
  queuedAtUtcMs: number,
  nowUtcMs: number,
  result: { status: string; usage: { rss_peak_bytes: number } | null },
  manifests: ReadonlyArray<{ state: string; size_bytes: number | null }>,
): void {
  const preview = analysis.definition_version === AI_NATIVE_PREVIEW_DEFINITION;
  if (preview && nowUtcMs >= queuedAtUtcMs) registry.observe("preview_latency_ms", nowUtcMs - queuedAtUtcMs, { status: result.status });
  if (result.usage) registry.observe("sandbox_peak_rss_bytes", result.usage.rss_peak_bytes, { runtime: preview ? "PREVIEW" : "ANALYSIS" });
  const ready = manifests.filter((manifest) => manifest.state === "READY" && typeof manifest.size_bytes === "number");
  if (ready.length > 0) registry.observe("artifact_io_bytes", ready.reduce((sum, manifest) => sum + (manifest.size_bytes as number), 0), { direction: "FINALIZED" });
}

/** Review attempt created → its finding output committed. */
export function observeReviewDelay(registry: AiNativeOpsMetrics, createdAtUtcMs: number, committedAtUtcMs: number): void {
  if (committedAtUtcMs >= createdAtUtcMs) registry.observe("review_delay_ms", committedAtUtcMs - createdAtUtcMs);
}
