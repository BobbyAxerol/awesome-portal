/**
 * S11-E1 (C3 leftover, BR-108) · the read model of `GET ops/metrics`: the
 * registry's snapshot with typed absence (NOT_OBSERVED → `count: null`),
 * answered only when the controller says the caller holds the existing
 * Portal ADMIN role (a boolean crosses in; no Portal user does).
 *
 * What it never does: observe, flush or reset the registry, read a store,
 * read the injected AiNativeClock, or turn an absent value into 0.
 */

import { Inject, Injectable } from "@nestjs/common";

import { sha256Digest } from "../context/canonical";
import { AiNativeOpsMetrics } from "./ops-metrics";
import type { AiNativeOpsMetricsRead } from "./ops-metrics.contract";

export const OPS_METRICS_READ_SCHEMA = "ai_native.ops_metrics_read.v1" as const;

@Injectable()
export class AiNativeOpsMetricsReadService {
  constructor(@Inject(AiNativeOpsMetrics) private readonly registry: AiNativeOpsMetrics) {}

  read(mayReadProcessMetrics: boolean): { body: AiNativeOpsMetricsRead; etag: string } {
    const base = { schema_version: OPS_METRICS_READ_SCHEMA, lane: "IN_PROCESS", scope: "PROCESS" } as const;
    const body: AiNativeOpsMetricsRead = mayReadProcessMetrics ? (() => {
      const snapshot = this.registry.snapshot();
      return {
        ...base,
        access: { state: "PERMITTED", reason_code: null },
        metrics: {
          observations: snapshot.observations,
          dropped_series: snapshot.dropped_series,
          measures: snapshot.measures.map((row) => ({ measure: row.measure, unit: row.unit as "ms" | "bytes" | "writes_per_s", state: row.state,
            count: row.state === "MEASURED" ? row.count : null, reason: row.state === "NOT_INSTRUMENTED" ? row.reason : null })),
          series: snapshot.series.map((row) => ({ ...row, unit: row.unit as "ms" | "bytes" | "writes_per_s" })),
          counters: snapshot.counters,
        },
      };
    })() : { ...base, access: { state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" }, metrics: null };
    return { body, etag: `"aiops_${sha256Digest(body).slice(7, 39)}"` };
  }
}
