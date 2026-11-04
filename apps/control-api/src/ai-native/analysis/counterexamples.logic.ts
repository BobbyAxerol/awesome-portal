/**
 * S11-F2 (A 3.4, C-M2) · `analysis.find_counterexamples`: the affordance the
 * session snapshot publishes for `Find counterexamples` (01 / 02 / 03) and the
 * same gate re-checked when the episode scan names the analysis it negates.
 *
 * A counterexample scan is the predicate of a finished analysis of the
 * session with its operator negated, on the same binding, which must be the
 * session's market pin (hi-fi 03: "not comparable · align the binding first").
 * `==` has no single negation in the declared operators, so it offers none.
 *
 * Pure: no store, no clock. What this never does: pick a predicate itself,
 * widen a scan, or treat an unfinished analysis as finished.
 */

import type {
  AiNativeActionAffordance,
  AiNativeActionReasonCode,
  AiNativeAnalysisSpec,
  AiNativeAnalysisStatus,
  AiNativeContextRef,
  AiNativeEpisodePredicate,
} from "../session.contract";

/** The analysis statuses a counterexample scan may start from (the browser's `TERMINAL`). */
export const COUNTEREXAMPLE_FROM: ReadonlySet<AiNativeAnalysisStatus> = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);

const NEGATED: Record<AiNativeEpisodePredicate["op"], AiNativeEpisodePredicate["op"] | null> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">", "==": null };

/** The predicate an analysis scanned (EPISODES, EVENT_STUDY), else null. */
export function predicateOfSpec(spec: AiNativeAnalysisSpec): AiNativeEpisodePredicate | null {
  return spec.kind === "EPISODES" || spec.kind === "EVENT_STUDY" ? spec.parameters.predicate : null;
}

/** The same predicate with its operator negated; null for `==`. */
export function negatePredicate(predicate: AiNativeEpisodePredicate): AiNativeEpisodePredicate | null {
  const op = NEGATED[predicate.op];
  return op === null ? null : { ...predicate, op };
}

/** The market binding the session pins (the last MARKET ref), or null. */
export function pinnedMarketOf(pins: readonly AiNativeContextRef[]): string | null {
  const markets = pins.filter((pin) => pin.ref_kind === "MARKET");
  return markets.length > 0 ? markets[markets.length - 1]!.ref : null;
}

export interface CounterexampleCandidate {
  analysis_id: string;
  binding_ref: string | null;
  status: AiNativeAnalysisStatus;
  spec: AiNativeAnalysisSpec;
}

export type CounterexampleGate =
  | { enabled: true; reason_code: "AI_NATIVE_REASON_NONE"; target_ref: string }
  | { enabled: false; reason_code: AiNativeActionReasonCode; reason_detail: string; target_ref: string | null };

/** True when the analysis can be negated at all (finished, a predicate other than `==`, a binding). */
export function negatable(candidate: CounterexampleCandidate): boolean {
  const predicate = predicateOfSpec(candidate.spec);
  return COUNTEREXAMPLE_FROM.has(candidate.status) && predicate !== null && negatePredicate(predicate) !== null && candidate.binding_ref !== null;
}

/** The newest negatable analysis of a newest-first list, or null. */
export function counterexampleCandidate(newestFirst: readonly CounterexampleCandidate[]): CounterexampleCandidate | null {
  return newestFirst.find(negatable) ?? null;
}

/** The gate on one candidate (null = the session holds none) against the session's market pin. */
export function counterexampleGate(candidate: CounterexampleCandidate | null, pins: readonly AiNativeContextRef[]): CounterexampleGate {
  if (candidate === null || !negatable(candidate)) {
    return {
      enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS", target_ref: candidate?.analysis_id ?? null,
      reason_detail: candidate === null
        ? "no finished episode analysis in this session · Analyze this runs on 02 Write"
        : `${candidate.analysis_id} · ${COUNTEREXAMPLE_FROM.has(candidate.status) ? "no predicate with a single negation" : `${candidate.status} · not finished`}`,
    };
  }
  const pinned = pinnedMarketOf(pins);
  if (pinned === null) {
    return { enabled: false, reason_code: "AI_NATIVE_REASON_NO_MARKET_BINDING", target_ref: candidate.analysis_id, reason_detail: "the session pins no market context" };
  }
  if (pinned !== candidate.binding_ref) {
    return {
      enabled: false, reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE", target_ref: candidate.analysis_id,
      reason_detail: `${candidate.analysis_id} ran on ${candidate.binding_ref} · the session pins ${pinned} · align the binding first`.slice(0, 240),
    };
  }
  return { enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: candidate.analysis_id };
}

/** The published row (effect ANALYZE_BOUNDED: the scan counts toward the session allowance, which may ask an approval). */
export function counterexampleAffordance(gate: CounterexampleGate, contextRevision: number): AiNativeActionAffordance {
  return {
    action_id: "analysis.find_counterexamples",
    target_ref: gate.target_ref,
    context_revision: contextRevision,
    enabled: gate.enabled,
    reason_code: gate.reason_code,
    ...(gate.enabled ? {} : { reason_detail: gate.reason_detail }),
    required_inputs: ["predicate", "scan", "idempotency_key"],
    approval_requirement: "NONE",
    effect_class: "ANALYZE_BOUNDED",
    cost_summary: null,
    navigation_target: null,
  };
}

function samePredicate(left: AiNativeEpisodePredicate, right: AiNativeEpisodePredicate): boolean {
  return left.feature === right.feature && left.op === right.op && left.value === right.value
    && String(left.params?.window ?? "") === String(right.params?.window ?? "");
}

/**
 * The execution re-check of a scan that names `counter_of_analysis_id`: the
 * gate on that analysis, plus the request must be exactly its negation on its
 * binding. Null = admitted; otherwise the refusal sentence.
 */
export function counterexampleRefusal(input: {
  candidate: CounterexampleCandidate;
  pins: readonly AiNativeContextRef[];
  predicate: AiNativeEpisodePredicate;
  bindingRef: string;
}): { reason_code: AiNativeActionReasonCode; message: string } | null {
  const gate = counterexampleGate(input.candidate, input.pins);
  if (!gate.enabled) return { reason_code: gate.reason_code, message: `${gate.reason_code} · ${gate.reason_detail} · nothing was scanned.` };
  const expected = negatePredicate(predicateOfSpec(input.candidate.spec)!)!;
  if (input.bindingRef !== input.candidate.binding_ref || !samePredicate(expected, input.predicate)) {
    return {
      reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE",
      message: `AI_NATIVE_REASON_NOT_COMPARABLE · the scan is not the negation of ${input.candidate.analysis_id} on its binding · nothing was scanned.`,
    };
  }
  return null;
}
