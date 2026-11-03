/**
 * S11-C1 (A: §4.2) · the research reasoning pipeline, pure:
 * resolve scope → structured retrieval plan → comparability check → evidence
 * pack → classification of one hypothesis.
 *
 * - `resolveScope`: the runs a question may read are the pinned RUN refs (the
 *   gateway's ACL rule); anything else is listed unresolved with its reason.
 * - `planRetrieval`: per diagnostic intent, the groups, gateway tools,
 *   in-process operations and manifest fields to read, always including the
 *   failed runs, the rejected / deprioritised candidates and contradicting
 *   evidence (never only the best runs), plus the typed absences the answer
 *   must state. Operations come from the coverage registry, so a
 *   PROTECTED_PRODUCER operation is never planned as a read.
 * - `checkComparability`: two requested specs are compared axis by axis; a
 *   difference the comparison did not intend is NOT_COMPARABLE, a missing
 *   axis is UNKNOWN (never assumed equal).
 * - `buildEvidencePack`: supports / contradicts count only with evidence in
 *   scope and present at a read revision; pending evidence stays PENDING; a
 *   test not run for budget is UNTESTED_BUDGET and never refutes anything.
 * - `classifyHypothesis`: SUPPORTED / CONTRADICTED / MIXED / PENDING /
 *   UNTESTED from the pack alone.
 *
 * What it never does: read a store or a tool (the gateway reads; this module
 * plans and judges structured facts), parse prose, compute a metric, or turn
 * an absence into zero.
 */

import type { AiNativeContextRef } from "../session.contract";
import { RAG_OPERATION_STATES, RAG_TOOL_OPERATIONS, type RagGroup } from "./rag-coverage";

// ------------------------------------------------------------------ scope

export interface ResearchScopeInput {
  alphaId: string | null;
  runIds: readonly string[];
  baselineRunId: string | null;
  pinnedRefs: readonly AiNativeContextRef[];
}

export interface ResolvedScope {
  alpha_id: string | null;
  run_ids: string[];
  baseline_run_id: string | null;
  unresolved: { ref: string; reason: "RUN_NOT_PINNED" | "BASELINE_NOT_PINNED" | "ALPHA_NOT_PINNED" }[];
}

export function resolveScope(input: ResearchScopeInput): ResolvedScope {
  const pinned = (kind: AiNativeContextRef["ref_kind"], ref: string) => input.pinnedRefs.some((pin) => pin.ref_kind === kind && pin.ref === ref);
  const unresolved: ResolvedScope["unresolved"] = [];
  const runIds = [...new Set(input.runIds)].sort().filter((runId) => {
    if (pinned("RUN", runId)) return true;
    unresolved.push({ ref: runId, reason: "RUN_NOT_PINNED" });
    return false;
  });
  let baseline = input.baselineRunId;
  if (baseline !== null && !pinned("RUN", baseline)) {
    unresolved.push({ ref: baseline, reason: "BASELINE_NOT_PINNED" });
    baseline = null;
  }
  let alpha = input.alphaId;
  if (alpha !== null && !pinned("ALPHA", alpha)) {
    unresolved.push({ ref: alpha, reason: "ALPHA_NOT_PINNED" });
    alpha = null;
  }
  return { alpha_id: alpha, run_ids: runIds, baseline_run_id: baseline, unresolved };
}

// ------------------------------------------------------------------ retrieval plan

export type DiagnosticIntent = "VERSION_IMPROVEMENT_WHY" | "COST_VS_SIGNAL" | "NO_FILL_CAUSE" | "PARAMETER_SENSITIVITY" | "PRIOR_ATTEMPTS" | "DISCRIMINATING_NEXT_TEST";
export type RetrievalInclude = "FAILED_RUNS" | "REJECTED_CANDIDATES" | "CONTRADICTING_EVIDENCE";

interface IntentStep {
  group: RagGroup;
  tool: string;
  purpose: string;
  fields: readonly string[];
}

/** The plan table: per intent, what to read and why (fields are manifest field ids). */
const INTENT_STEPS: Readonly<Record<DiagnosticIntent, readonly IntentStep[]>> = Object.freeze({
  VERSION_IMPROVEMENT_WHY: [
    { group: "run_library_progress", tool: "research.list_runs", purpose: "every run of the versions, failed ones included", fields: ["run_library_progress.run-library.RunLibraryResponse.items[*].status"] },
    { group: "compare_lineage", tool: "research.read_lineage", purpose: "the versions and attempts, rejected ones included", fields: ["compare_lineage.attempt-lineage.AttemptLineageResponse.attempts"] },
    { group: "compare_lineage", tool: "research.read_compare", purpose: "what changed between the two runs", fields: ["compare_lineage.compare.CompareResponse.result.config_diff"] },
    { group: "data_requested_spec", tool: "research.read_run_spec", purpose: "data, window and costs each run asked for", fields: ["data_requested_spec.progress.RunRequestedSpec.requested_spec"] },
    { group: "evidence_claims", tool: "research.read_evidence", purpose: "the metrics each run published", fields: ["evidence_claims.evidence.EvidenceHub.metrics[*].value"] },
  ],
  COST_VS_SIGNAL: [
    { group: "evidence_claims", tool: "research.read_evidence", purpose: "fees, funding and metrics of the run", fields: ["evidence_claims.evidence.EvidenceHub.core.native_execution.fees",
      "evidence_claims.evidence.EvidenceHub.core.native_execution.funding", "evidence_claims.evidence.EvidenceHub.metrics[*].value"] },
    { group: "evidence_claims", tool: "research.read_evidence_bundle", purpose: "turnover behind the costs", fields: ["evidence_claims.current-source.Evidence|LaneNotApplicable.enriched_analysis.facts.behaviour.turnover_notional"] },
    { group: "data_requested_spec", tool: "research.read_run_spec", purpose: "the cost settings the run asked for", fields: ["data_requested_spec.progress.RunRequestedSpec.requested_spec"] },
    { group: "compare_lineage", tool: "research.read_compare", purpose: "a run of the same signal under other costs, if one exists", fields: ["compare_lineage.compare.CompareResponse.result.config_diff"] },
  ],
  NO_FILL_CAUSE: [
    { group: "evidence_claims", tool: "research.read_evidence", purpose: "orders and fills the engine counted", fields: ["evidence_claims.evidence.EvidenceHub.core.native_execution.fills_count",
      "evidence_claims.evidence.EvidenceHub.core.native_execution.orders_count"] },
    { group: "execution_replay_native", tool: "research.read_replay", purpose: "rejected orders and native records (timing, sizing)", fields: [
      "execution_replay_native.current-source.Replay|LaneNotApplicable.execution.counts.rejected_orders", "evidence_claims.window-execution.WindowExecutionPage.rows[*].payload.record_kind"] },
    { group: "data_requested_spec", tool: "research.read_run_spec", purpose: "sizing and window the run asked for", fields: ["data_requested_spec.progress.RunRequestedSpec.requested_spec"] },
    { group: "run_library_progress", tool: "research.list_runs", purpose: "whether the run executed or failed technically", fields: ["run_library_progress.run-library.RunLibraryResponse.items[*].status"] },
  ],
  PARAMETER_SENSITIVITY: [
    { group: "search_trials", tool: "research.read_search", purpose: "trials, importance and interactions, pruned trials included", fields: ["search_trials.current-source.Search|LaneNotApplicable.ledger.trials[*]",
      "search_trials.current-source.Search|LaneNotApplicable.diagnostics.importance", "search_trials.current-source.Search|LaneNotApplicable.surface.interactions"] },
    { group: "freeze_selection", tool: "research.read_freeze", purpose: "plateau versus peak of the selection", fields: ["freeze_selection.freeze.FreezeDetail.native_freeze.selection_evidence.plateau_score"] },
    { group: "split_folds", tool: "research.read_split", purpose: "the per-fold selections", fields: ["split_folds.current-source.Split|LaneNotApplicable|SplitTerminalAbsence.fold_plan.folds"] },
    { group: "evidence_claims", tool: "research.read_evidence_bundle", purpose: "weak and strong folds", fields: ["evidence_claims.current-source.Evidence|LaneNotApplicable.fold_verdicts"] },
  ],
  // A3-H (§8.6 "have we tried this?"): every attempt and run of every status, and the specs they asked for; the profile's
  // rejected / deprioritised decisions and the failed or budget-skipped nodes travel in the context pack.
  PRIOR_ATTEMPTS: [
    { group: "run_library_progress", tool: "research.list_runs", purpose: "every run already tried, failed and cancelled ones included", fields: ["run_library_progress.run-library.RunLibraryResponse.items[*].status"] },
    { group: "compare_lineage", tool: "research.read_lineage", purpose: "the attempts and versions of the alpha, rejected ones included", fields: ["compare_lineage.attempt-lineage.AttemptLineageResponse.attempts"] },
    { group: "data_requested_spec", tool: "research.read_run_spec", purpose: "what each earlier run asked for (data, window, costs, parameters)", fields: ["data_requested_spec.progress.RunRequestedSpec.requested_spec"] },
  ],
  DISCRIMINATING_NEXT_TEST: [
    { group: "runtime_capabilities", tool: "research.read_capabilities", purpose: "the tests the platform can run", fields: ["runtime_capabilities.foundation.JourneyResponse.descriptor"] },
    { group: "compare_lineage", tool: "research.read_lineage", purpose: "what was already tried, rejected attempts included", fields: ["compare_lineage.attempt-lineage.AttemptLineageResponse.attempts"] },
    { group: "data_requested_spec", tool: "research.read_run_spec", purpose: "the specs a new test would differ from", fields: ["data_requested_spec.progress.RunRequestedSpec.requested_spec"] },
    { group: "split_folds", tool: "research.read_split", purpose: "folds where the hypotheses would disagree", fields: ["split_folds.current-source.Split|LaneNotApplicable|SplitTerminalAbsence.fold_plan.folds"] },
    { group: "run_library_progress", tool: "research.list_runs", purpose: "runs of every status for exact reuse", fields: ["run_library_progress.run-library.RunLibraryResponse.items[*].status"] },
  ],
});

/** The typed absences each intent's answer must state (placeholders or protected producers), never fill in. */
const INTENT_ABSENCES: Readonly<Record<DiagnosticIntent, readonly string[]>> = Object.freeze({
  VERSION_IMPROVEMENT_WHY: ["alpha_source_version.authorized_source_bytes_read.NOT_PUBLISHED"],
  COST_VS_SIGNAL: ["evidence_claims.funding_total.NOT_PUBLISHED"],
  NO_FILL_CAUSE: ["execution_replay_native.audited_fills.NOT_PUBLISHED", "execution_replay_native.route_ledger.NOT_PUBLISHED"],
  PARAMETER_SENSITIVITY: [],
  PRIOR_ATTEMPTS: [],
  DISCRIMINATING_NEXT_TEST: ["operation:researchRunSetupOptionsGetV1"],
});

export interface RetrievalStep {
  group: RagGroup;
  tool: string;
  operations: string[];
  purpose: string;
  fields: string[];
  run_ids: string[];
}

export interface RetrievalPlan {
  intent: DiagnosticIntent;
  scope: ResolvedScope;
  steps: RetrievalStep[];
  include: RetrievalInclude[];
  typed_absences: string[];
  /** A plan over an empty run scope says so; it never pretends to cover history. */
  complete_history: false;
}

/** The structured retrieval plan of one diagnostic question (deterministic; operations only those read in-process). */
export function planRetrieval(scope: ResolvedScope, intent: DiagnosticIntent): RetrievalPlan {
  const runs = scope.baseline_run_id ? [...new Set([scope.baseline_run_id, ...scope.run_ids])].sort() : scope.run_ids;
  const steps = INTENT_STEPS[intent].map((step) => ({
    group: step.group,
    tool: step.tool,
    operations: (RAG_TOOL_OPERATIONS[step.tool] ?? []).filter((operation) => RAG_OPERATION_STATES[operation]?.state !== "PROTECTED_PRODUCER"),
    purpose: step.purpose,
    fields: [...step.fields],
    run_ids: step.tool === "research.list_runs" || step.tool === "research.read_capabilities" ? [] : [...runs],
  }));
  return { intent, scope, steps, include: ["FAILED_RUNS", "REJECTED_CANDIDATES", "CONTRADICTING_EVIDENCE"], typed_absences: [...INTENT_ABSENCES[intent]], complete_history: false };
}

// ------------------------------------------------------------------ comparability

/** The axes two runs must share before a difference reads as an effect (A: §4.2, G:1185). */
export const COMPARABILITY_AXES = Object.freeze(["dataset", "symbols", "timeframe", "window", "costs", "engine_release", "lane", "protocol", "parameters"] as const);
export type ComparabilityAxis = (typeof COMPARABILITY_AXES)[number];

/** One run's requested-spec facts; an axis left undefined is unknown (never assumed equal). */
export type SpecFacts = Partial<Record<ComparabilityAxis, string>>;

export interface ComparabilityVerdict {
  verdict: "COMPARABLE" | "NOT_COMPARABLE" | "UNKNOWN";
  intended: ComparabilityAxis[];
  uncontrolled: ComparabilityAxis[];
  unknown: ComparabilityAxis[];
}

/** `intended` = the axes the comparison set out to change (e.g. parameters between two versions). */
export function checkComparability(left: SpecFacts, right: SpecFacts, intended: readonly ComparabilityAxis[]): ComparabilityVerdict {
  const changed: ComparabilityAxis[] = [];
  const unknown: ComparabilityAxis[] = [];
  for (const axis of COMPARABILITY_AXES) {
    if (left[axis] === undefined || right[axis] === undefined) unknown.push(axis);
    else if (left[axis] !== right[axis]) changed.push(axis);
  }
  const uncontrolled = changed.filter((axis) => !intended.includes(axis));
  const verdict = uncontrolled.length > 0 ? "NOT_COMPARABLE" : unknown.some((axis) => !intended.includes(axis)) ? "UNKNOWN" : "COMPARABLE";
  return { verdict, intended: changed.filter((axis) => intended.includes(axis)), uncontrolled, unknown };
}

// ------------------------------------------------------------------ evidence pack

export type EvidenceStatus = "PRESENT" | "PENDING" | "FAILED_RUN" | "REJECTED_CANDIDATE" | "DEPRIORITISED" | "NOT_RUN_BUDGET";
export type EvidenceStance = "SUPPORTS" | "CONTRADICTS" | "NEUTRAL";

export interface EvidenceItem {
  ref: string;
  run_id: string | null;
  status: EvidenceStatus;
  stance: EvidenceStance;
  /** The scope the evidence belongs to (alpha / question scope id); compared with the pack's scope. */
  scope_ref: string;
  revision: string | null;
}

export type EvidenceRole = "COUNTS" | "PENDING" | "OUT_OF_SCOPE" | "UNTESTED_BUDGET" | "CONTEXT";

export interface PackedEvidence extends EvidenceItem {
  role: EvidenceRole;
  /** The stance the pack counts (an out-of-scope or unread stance counts as NEUTRAL). */
  counted_stance: EvidenceStance;
}

export interface EvidencePack {
  scope_ref: string;
  items: PackedEvidence[];
  /* A3-H (§8.6): a deprioritised candidate ("not prioritised", for budget or otherwise) is counted apart from a rejected one. */
  counts: { supports: number; contradicts: number; pending: number; untested_budget: number; out_of_scope: number; failed_runs: number; rejected_candidates: number;
    deprioritised: number };
}

/**
 * Packs every item (failed runs, rejected / deprioritised candidates and contradicting evidence are kept, never
 * filtered out). Only PRESENT evidence of the pack's scope at a read revision counts toward supports / contradicts.
 */
export function buildEvidencePack(scopeRef: string, items: readonly EvidenceItem[]): EvidencePack {
  const packed = items.map((item): PackedEvidence => {
    if (item.status === "PENDING") return { ...item, role: "PENDING", counted_stance: "NEUTRAL" };
    if (item.status === "NOT_RUN_BUDGET") return { ...item, role: "UNTESTED_BUDGET", counted_stance: "NEUTRAL" };
    if (item.scope_ref !== scopeRef) return { ...item, role: "OUT_OF_SCOPE", counted_stance: "NEUTRAL" };
    if (item.stance === "NEUTRAL") return { ...item, role: "CONTEXT", counted_stance: "NEUTRAL" };
    // A failed run or a rejected candidate can contradict (it is evidence) only through what it published.
    if (item.revision === null) return { ...item, role: "CONTEXT", counted_stance: "NEUTRAL" };
    return { ...item, role: "COUNTS", counted_stance: item.stance };
  });
  return {
    scope_ref: scopeRef,
    items: packed,
    counts: {
      supports: packed.filter((item) => item.counted_stance === "SUPPORTS").length,
      contradicts: packed.filter((item) => item.counted_stance === "CONTRADICTS").length,
      pending: packed.filter((item) => item.role === "PENDING").length,
      untested_budget: packed.filter((item) => item.role === "UNTESTED_BUDGET").length,
      out_of_scope: packed.filter((item) => item.role === "OUT_OF_SCOPE").length,
      failed_runs: packed.filter((item) => item.status === "FAILED_RUN").length,
      rejected_candidates: packed.filter((item) => item.status === "REJECTED_CANDIDATE").length,
      deprioritised: packed.filter((item) => item.status === "DEPRIORITISED").length,
    },
  };
}

export type HypothesisVerdict = "SUPPORTED" | "CONTRADICTED" | "MIXED" | "PENDING" | "UNTESTED";

/**
 * The verdict a pack allows: counted evidence decides; with none counted, pending evidence keeps it PENDING and a
 * budget-skipped test keeps it UNTESTED (never CONTRADICTED, never "false").
 */
export function classifyHypothesis(pack: EvidencePack): { verdict: HypothesisVerdict; basis: string } {
  const { supports, contradicts, pending, untested_budget: untested } = pack.counts;
  if (supports > 0 && contradicts > 0) return { verdict: "MIXED", basis: `${supports} supporting and ${contradicts} contradicting items in scope` };
  if (supports > 0) return { verdict: "SUPPORTED", basis: `${supports} supporting items in scope${pending > 0 ? `, ${pending} still pending` : ""}` };
  if (contradicts > 0) return { verdict: "CONTRADICTED", basis: `${contradicts} contradicting items in scope${pending > 0 ? `, ${pending} still pending` : ""}` };
  if (pending > 0) return { verdict: "PENDING", basis: `${pending} items pending; nothing counted yet` };
  return { verdict: "UNTESTED", basis: untested > 0 ? `${untested} tests not run for budget; the hypothesis is untested, not false` : "no counted evidence in scope" };
}

// ------------------------------------------------------------------ S11-K1 (A: §4.2, R1): the diagnostic question set and axis verdicts

/** The diagnostic questions A: §4.2 asks to prepare (A:212), one per intent; none of them is forced into WFO or tuning. */
export const DIAGNOSTIC_QUESTIONS: Readonly<Record<DiagnosticIntent, string>> = Object.freeze({
  VERSION_IMPROVEMENT_WHY: "Why is the new version better (or not): which controlled difference explains it?",
  COST_VS_SIGNAL: "Is a weak result caused by costs or by the signal?",
  NO_FILL_CAUSE: "Is a missing fill caused by sizing, by timing or by the logic?",
  PARAMETER_SENSITIVITY: "Are the parameters sensitive (plateau or peak)?",
  PRIOR_ATTEMPTS: "Have we tried this direction already, and how did it end (failed, rejected, deprioritised, not run for budget)?",
  DISCRIMINATING_NEXT_TEST: "Which next test would tell the hypotheses apart?",
});

export const DIAGNOSTIC_INTENTS = Object.freeze(Object.keys(DIAGNOSTIC_QUESTIONS) as DiagnosticIntent[]);

/**
 * S11-K1: the comparability verdict of a comparison already made axis by axis (the experiment compiler's same /
 * intended / uncontrolled / missing lists), in this module's vocabulary: an uncontrolled difference is
 * NOT_COMPARABLE, a missing axis is UNKNOWN (never assumed equal).
 */
export function comparabilityFromAxes(axes: { intended_differences: readonly string[]; uncontrolled_differences: readonly string[]; missing_axes: readonly string[] })
  : { verdict: ComparabilityVerdict["verdict"]; intended: string[]; uncontrolled: string[]; unknown: string[] } {
  const verdict = axes.uncontrolled_differences.length > 0 ? "NOT_COMPARABLE" : axes.missing_axes.length > 0 ? "UNKNOWN" : "COMPARABLE";
  return { verdict, intended: [...axes.intended_differences], uncontrolled: [...axes.uncontrolled_differences], unknown: [...axes.missing_axes] };
}
