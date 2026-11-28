/**
 * S8-D1 (DX-248, Q-13, H:1177-1198) · usage metrics with their denominators.
 *
 * A metric is `{ state, numerator, denominator }` with integers only (no
 * percent, no float); the frontend prints it verbatim. Over the provider
 * requests in scope (one per (attempt, provider_request_ref) in the receipts,
 * plus one unobserved request per attempt the bridge started without any
 * receipt):
 *
 *   token_cache_read_rate  = Σ cache_read / Σ input_total over every request;
 *                            UNKNOWN when any request's read or total is
 *                            unknown; NOT_APPLICABLE when Σ input_total = 0.
 *   request_cache_hit_rate = count(cache_read > 0) / count(requests whose
 *                            cache read is known); NOT_APPLICABLE when there
 *                            is no request, UNKNOWN when requests exist but
 *                            none reports its cache read.
 *   usage_observability    = count(requests with every counter known) /
 *                            count(all requests); NOT_APPLICABLE without a
 *                            request.
 *
 * Cohorts for the benchmark (H:1194, defined before any run): WHOLE (every
 * request), CACHE_CAPABLE (requests of a profile whose capability says cache
 * SUPPORTED), WARM_REPEAT (requests of predefined case ids).
 *
 * What it never does: report 0 % for a zero denominator, hide a
 * denominator, or pick the good requests after the fact.
 */

import type { AiNativeUsageMetric, AiNativeUsageMetrics } from "../session.contract";

/** One provider request in scope (an unobserved request has every counter null). */
export interface MetricRequest {
  attempt_id: string;
  provider_request_ref: string | null;
  model_profile_ref: string | null;
  cache_read_input_tokens: number | null;
  input_total_tokens: number | null;
  /** Every counter known (ordinary, read, write, output). */
  usable: boolean;
  /** Benchmark only: the workload case the request belongs to. */
  case_id?: string;
}

const measured = (numerator: number, denominator: number): AiNativeUsageMetric =>
  denominator === 0 ? { state: "NOT_APPLICABLE", numerator, denominator } : { state: "MEASURED", numerator, denominator };
const UNKNOWN: AiNativeUsageMetric = Object.freeze({ state: "UNKNOWN", numerator: null, denominator: null });

export function tokenCacheReadRate(requests: readonly MetricRequest[]): AiNativeUsageMetric {
  if (requests.some((request) => request.cache_read_input_tokens === null || request.input_total_tokens === null)) return { ...UNKNOWN };
  return measured(
    requests.reduce((sum, request) => sum + (request.cache_read_input_tokens as number), 0),
    requests.reduce((sum, request) => sum + (request.input_total_tokens as number), 0),
  );
}

export function requestCacheHitRate(requests: readonly MetricRequest[]): AiNativeUsageMetric {
  const reported = requests.filter((request) => request.cache_read_input_tokens !== null);
  if (reported.length === 0 && requests.length > 0) return { ...UNKNOWN };
  return measured(reported.filter((request) => (request.cache_read_input_tokens as number) > 0).length, reported.length);
}

export function usageObservability(requests: readonly MetricRequest[]): AiNativeUsageMetric {
  return measured(requests.filter((request) => request.usable).length, requests.length);
}

export function usageMetrics(requests: readonly MetricRequest[]): AiNativeUsageMetrics {
  return {
    token_cache_read_rate: tokenCacheReadRate(requests),
    request_cache_hit_rate: requestCacheHitRate(requests),
    usage_observability: usageObservability(requests),
  };
}

export type AiNativeUsageCohort = "WHOLE" | "CACHE_CAPABLE" | "WARM_REPEAT";
export const AI_NATIVE_USAGE_COHORTS: readonly AiNativeUsageCohort[] = ["WHOLE", "CACHE_CAPABLE", "WARM_REPEAT"];

export interface CohortDefinition {
  /** Profiles whose capability (bound per attempt) says `cache.support` SUPPORTED. */
  cacheSupportedProfiles: ReadonlySet<string>;
  /** Case ids of the warm-repeat cohort, fixed in the workload before any run. */
  warmRepeatCaseIds: ReadonlySet<string>;
}

/** The request filter of one cohort (the harness applies it before computing metrics). */
export function cohortFilter(cohort: AiNativeUsageCohort, definition: CohortDefinition): (request: MetricRequest) => boolean {
  switch (cohort) {
    case "WHOLE":
      return () => true;
    case "CACHE_CAPABLE":
      return (request) => request.model_profile_ref !== null && definition.cacheSupportedProfiles.has(request.model_profile_ref);
    case "WARM_REPEAT":
      return (request) => request.case_id !== undefined && definition.warmRepeatCaseIds.has(request.case_id);
  }
}
