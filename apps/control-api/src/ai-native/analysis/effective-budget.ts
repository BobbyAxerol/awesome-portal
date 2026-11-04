/**
 * A3-E (A3 §11.3; S12 hand-off "budget mặc định", `analysis.service.ts:407`)
 * · one effective analysis budget for the manual form and the agent's tools.
 *
 * Two inputs, one rule, pinned on the request:
 * - the policy ceiling: the analysis_v1 profile caps (`AI_NATIVE_ANALYSIS_LIMITS`,
 *   enforced again by the spec schema and the worker); nothing above it is
 *   ever opened;
 * - the person's saved budget defaults as Settings reports them
 *   (`budget_effective` = min(saved, today's limit), with the revision seq).
 *
 * Per origin:
 * - AGENT (a tool call): each bound is min(what the model asked, the
 *   person's setting); a lower setting always wins, a missing setting leaves
 *   the request (≤ ceiling). `inputs.max_bars` follows `analysis_max_bars`
 *   when the analysis scans a market binding.
 * - USER / APPROVAL (the person's own form, or the exact request the person
 *   approved): the explicit values stand (≤ ceiling); the form pre-fills
 *   from the same setting.
 * - a request without a budget of its own (the episode scan): the setting
 *   where set, else the ceiling.
 *
 * The resolved values ride the spec (so the spec digest, the governor's
 * reservation and the worker's limits all use them) and the basis document
 * is pinned on the analysis row with its ref `abud:v1:<16 hex>`.
 *
 * Mid-task rule: a saved change applies from the next request; a queued or
 * running analysis keeps its pinned budget, and a replay of the same key
 * whose budget would now resolve differently is the typed idempotency
 * conflict, never a silent re-run under the new value. Model token / cost
 * budgets are provider-native and not here (context/budget-ref.ts).
 */

import { AI_NATIVE_ANALYSIS_LIMITS, type AiNativeAnalysisSpec } from "../session.contract";
import { canonicalJson, sha256Digest } from "../context/canonical";

export const AI_NATIVE_BUDGET_PREFERENCES = Symbol("AI_NATIVE_BUDGET_PREFERENCES");

/** The person's saved analysis bounds as Settings reports them now (each null = not set). */
export interface AnalysisBudgetPreference {
  seq: number;
  analysis_cpu_ms: number | null;
  analysis_wall_ms: number | null;
  analysis_max_bars: number | null;
}

export interface AnalysisBudgetPreferenceReader {
  analysisBudgetOf(actorUserId: string): Promise<AnalysisBudgetPreference>;
}

type Budget = AiNativeAnalysisSpec["budget"];

export interface AnalysisBudgetBasis {
  schema_version: "ai_native.analysis_budget_basis.v1";
  origin: "USER" | "AGENT" | "APPROVAL" | "DEFAULT";
  rule: "AGENT_LOWER_OF_REQUEST_AND_SETTING" | "PERSON_EXPLICIT" | "SETTING_ELSE_CEILING";
  ceiling: Budget & { max_bars: number };
  setting: AnalysisBudgetPreference | null;
  requested: { budget: Budget; max_bars: number | null } | null;
  effective: { budget: Budget; max_bars: number | null };
  /** The bounds the setting lowered (agent requests only). */
  lowered: Array<"cpu_ms" | "wall_ms" | "max_bars">;
}

export const ANALYSIS_BUDGET_CEILING = Object.freeze({
  cpu_ms: AI_NATIVE_ANALYSIS_LIMITS.cpuMs,
  wall_ms: AI_NATIVE_ANALYSIS_LIMITS.wallMs,
  memory_bytes: AI_NATIVE_ANALYSIS_LIMITS.memoryBytes,
  output_bytes: AI_NATIVE_ANALYSIS_LIMITS.outputBytes,
  max_bars: AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax,
});

export function analysisBudgetRefOf(basis: AnalysisBudgetBasis): string {
  return `abud:v1:${sha256Digest(canonicalJson(basis)).replace(/^sha256:/, "").slice(0, 16)}`;
}

const lower = (requested: number, setting: number | null) => (setting === null ? requested : Math.min(requested, setting));

/** The spec a create runs under, its basis and ref. A person's request is unchanged; an agent's is lowered to the setting. */
export function effectiveAnalysisSpec(spec: AiNativeAnalysisSpec, origin: "USER" | "AGENT" | "APPROVAL", setting: AnalysisBudgetPreference | null)
  : { spec: AiNativeAnalysisSpec; basis: AnalysisBudgetBasis; ref: string } {
  const requested = { budget: { ...spec.budget }, max_bars: spec.inputs.max_bars };
  let effective = requested;
  const lowered: AnalysisBudgetBasis["lowered"] = [];
  if (origin === "AGENT" && setting) {
    const scans = spec.inputs.binding_ref !== null;
    const maxBars = scans && setting.analysis_max_bars !== null ? lower(spec.inputs.max_bars ?? setting.analysis_max_bars, setting.analysis_max_bars) : spec.inputs.max_bars;
    effective = {
      budget: { ...spec.budget, cpu_ms: lower(spec.budget.cpu_ms, setting.analysis_cpu_ms), wall_ms: lower(spec.budget.wall_ms, setting.analysis_wall_ms) },
      max_bars: maxBars,
    };
    if (effective.budget.cpu_ms < spec.budget.cpu_ms) lowered.push("cpu_ms");
    if (effective.budget.wall_ms < spec.budget.wall_ms) lowered.push("wall_ms");
    if (maxBars !== spec.inputs.max_bars) lowered.push("max_bars");
  }
  const basis: AnalysisBudgetBasis = {
    schema_version: "ai_native.analysis_budget_basis.v1", origin,
    rule: origin === "AGENT" ? "AGENT_LOWER_OF_REQUEST_AND_SETTING" : "PERSON_EXPLICIT",
    ceiling: { ...ANALYSIS_BUDGET_CEILING }, setting, requested, effective, lowered,
  };
  const resolved = lowered.length === 0 ? spec
    : { ...spec, budget: effective.budget, inputs: { ...spec.inputs, max_bars: effective.max_bars } } as AiNativeAnalysisSpec;
  return { spec: resolved, basis, ref: analysisBudgetRefOf(basis) };
}

/** The budget of a request that names none (the episode scan): the person's setting where set, else the ceiling. */
export function defaultAnalysisBudget(setting: AnalysisBudgetPreference | null): { budget: Budget; basis: AnalysisBudgetBasis; ref: string } {
  const budget: Budget = {
    cpu_ms: setting?.analysis_cpu_ms ?? ANALYSIS_BUDGET_CEILING.cpu_ms,
    wall_ms: setting?.analysis_wall_ms ?? ANALYSIS_BUDGET_CEILING.wall_ms,
    memory_bytes: ANALYSIS_BUDGET_CEILING.memory_bytes,
    output_bytes: ANALYSIS_BUDGET_CEILING.output_bytes,
  };
  const basis: AnalysisBudgetBasis = {
    schema_version: "ai_native.analysis_budget_basis.v1", origin: "DEFAULT", rule: "SETTING_ELSE_CEILING",
    ceiling: { ...ANALYSIS_BUDGET_CEILING }, setting, requested: null, effective: { budget, max_bars: null }, lowered: [],
  };
  return { budget, basis, ref: analysisBudgetRefOf(basis) };
}
