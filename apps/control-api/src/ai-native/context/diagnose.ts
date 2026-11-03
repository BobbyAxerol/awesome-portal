/**
 * S11-K1 (A: §4.2, A:208, A:212, R1) · the research reasoning pipeline on a
 * real path: the pure assembly behind the `research.diagnose` gateway tool.
 *
 * resolve scope (`resolveScope`: pinned RUN / ALPHA refs only) → structured
 * retrieval plan (`planRetrieval`: always failed runs, rejected candidates
 * and contradicting evidence; each step marked with whether this task's
 * subset offers its tool) → comparability (the readout's compiled
 * comparisons through `comparabilityFromAxes`; absent → typed absence) →
 * evidence packs (`buildEvidencePack` per stored hypothesis: its live
 * assessments' observations with the assessment's stance; a proposal or a
 * pending assessment is PENDING; a retracted record is left out) → verdicts
 * (`classifyHypothesis`: UNTESTED / PENDING never read as false) → the
 * context the tool result carries. A finding, an assessment or a decision is
 * only ever proposed by the model through `observations.propose`,
 * `decisions.propose` or `reviews.submit` and recorded by the user (DX-295):
 * this module writes nothing.
 *
 * Inputs are already-read facts: the profile as `profiles.read` reads it
 * (records with tombstones, the S11-K1 hypotheses projection) and,
 * optionally, the readout of a pinned experiment. Failed nodes, nodes skipped
 * for budget and accepted DEPRIORITIZE / REVISE decisions form the context
 * pack (they are evidence about the alpha, never dropped).
 *
 * What it never does: read a store, a reader or a clock; compute a metric;
 * take a value from prose; or turn a missing comparison into COMPARABLE.
 */

import type { AiNativeContextRef } from "../session.contract";
import type { TaskKind } from "../session.store";
import type { HypothesisProjection } from "../profile/hypotheses";
import { canonicalJson } from "./canonical";
import {
  buildEvidencePack,
  classifyHypothesis,
  comparabilityFromAxes,
  DIAGNOSTIC_QUESTIONS,
  type DiagnosticIntent,
  type EvidenceItem,
  type EvidencePack,
  planRetrieval,
  resolveScope,
} from "./reasoning";

export const DIAGNOSIS_SCHEMA_VERSION = "ai_native.diagnosis.v1";
/** Hypotheses classified per call (the given one first, then the newest open ones). */
export const DIAGNOSIS_MAX_HYPOTHESES = 8;

type Rec = Record<string, unknown>;

export interface DiagnoseReadoutFacts {
  nodes: Array<{ node_id: string; state: string; run_id: string | null; skip_reason?: string | null }>;
  comparisons: Array<{ window_key: string; baseline_node_key: string; candidate_node_key: string;
    comparability: { status: string; intended_differences: string[]; uncontrolled_differences: string[]; missing_axes: string[] } }> | { absence: string };
}

export interface DiagnoseInput {
  intent: DiagnosticIntent;
  alphaId: string;
  runIds: readonly string[];
  baselineRunId: string | null;
  pinnedRefs: readonly AiNativeContextRef[];
  taskKind: TaskKind | null;
  offered: (tool: string) => boolean;
  profile: { records: readonly Rec[]; hypotheses: HypothesisProjection | null; truncated: boolean };
  /** The readout of a pinned experiment; null when none was asked (typed absence NO_EXPERIMENT). */
  readout: DiagnoseReadoutFacts | null;
  hypothesisId: string | null;
  /** A3-H (§8.6): the approved core of the alpha (what a next test keeps unchanged); absent → typed absence NO_APPROVED_CORE. */
  core?: { core_revision: string | null; invariants: readonly unknown[] } | null;
}

/** A3-H (§8.6): how a frame reads its outcome; a model's prose never settles it, only a recorded assessment of this scope. */
export const TEST_FRAME_RULES = Object.freeze({
  supports_if: "a recorded SUPPORTED_IN_SCOPE assessment citing present evidence of this scope",
  refutes_if: "a recorded CONTRADICTED_IN_SCOPE assessment citing present evidence of this scope; a test not run (budget) refutes nothing",
});

/**
 * A3-H (A3 §8.6 "which hypothesis next?"): one bounded frame per classified hypothesis for the next discriminating test: the
 * baseline it keeps (the pinned baseline run, else NO_BASELINE_PINNED), what stays unchanged (the approved core, else
 * NO_APPROVED_CORE), what would support or refute it, and its rivals with their state. A frame is a proposal for the user and
 * the experiment compiler, never a plan, an approval or a run.
 */
export function testFrames(input: DiagnoseInput, baselineRunId: string | null, hypotheses: ReadonlyArray<DiagnosedHypothesis | { hypothesis_id: string; absence: string }>) {
  const rivals = input.profile.hypotheses?.rivals ?? [];
  const core = input.core && input.core.core_revision !== null ? { core_revision: input.core.core_revision, invariants: input.core.invariants.length } : { absence: "NO_APPROVED_CORE" as const };
  return hypotheses.filter((item): item is DiagnosedHypothesis => "verdict" in item).map((item) => ({
    hypothesis_id: item.hypothesis_id,
    verdict: item.verdict,
    baseline: baselineRunId !== null ? { run_id: baselineRunId } : { absence: "NO_BASELINE_PINNED" as const },
    keep_unchanged: core,
    ...TEST_FRAME_RULES,
    rivals: rivals.filter((rival) => rival.of_hypothesis_id === item.hypothesis_id).map((rival) => ({ rival: rival.rival, state: rival.state })),
    status: "PROPOSAL_ONLY" as const,
  }));
}

const scopeRefOf = (scope: unknown): string => {
  const value = (scope ?? {}) as { lane?: unknown; window?: unknown; fold?: unknown };
  return canonicalJson({ lane: value.lane ?? null, window: value.window ?? null, fold: value.fold ?? null });
};
const textKey = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** The stance an assessment gives the observations it cites. */
function stanceOf(status: unknown): EvidenceItem["stance"] {
  return status === "SUPPORTED_IN_SCOPE" ? "SUPPORTS" : status === "CONTRADICTED_IN_SCOPE" ? "CONTRADICTS" : "NEUTRAL";
}

/** The revision a stored PRESENT value was admitted at (Hub revision, else the receipt time), null for a typed absence. */
function revisionOf(observation: Rec): string | null {
  const value = observation.value as { state?: unknown } | null | undefined;
  if (value?.state !== "PRESENT") return null;
  const check = observation.check as { revision?: unknown; checked_at_utc_ms?: unknown } | null | undefined;
  if (check && typeof check.revision === "string") return check.revision;
  if (check && typeof check.checked_at_utc_ms === "number") return `receipt:${check.checked_at_utc_ms}`;
  return null;
}

export interface DiagnosedHypothesis {
  hypothesis_id: string;
  hypothesis: string;
  scope_ref: string;
  verdict: ReturnType<typeof classifyHypothesis>["verdict"];
  basis: string;
  counts: EvidencePack["counts"];
  items: Array<{ ref: string; run_id: string | null; status: EvidenceItem["status"]; stance: EvidenceItem["stance"]; role: string }>;
  excluded: Array<{ ref: string; reason: "RETRACTED" | "NOT_IN_PROFILE_PAGE" }>;
}

/** The pack and verdict of one stored hypothesis: every live assessment of the same text and scope, and the observations each cites. */
export function diagnoseHypothesis(hypothesisId: string, records: readonly Rec[]): DiagnosedHypothesis | null {
  const byId = new Map(records.map((record) => [String(record.record_id), record]));
  const head = byId.get(hypothesisId);
  if (!head || head.kind !== "ASSESSMENT" || head.retracted === true || typeof head.hypothesis !== "string") return null;
  const key = textKey(head.hypothesis);
  const scopeRef = scopeRefOf(head.scope);
  const group = records.filter((record) => record.kind === "ASSESSMENT" && record.retracted !== true && typeof record.hypothesis === "string"
    && textKey(record.hypothesis) === key && scopeRefOf(record.scope) === scopeRef);
  const items: EvidenceItem[] = [];
  const excluded: DiagnosedHypothesis["excluded"] = [];
  for (const assessment of group) {
    const pending = assessment.review_status === "PROPOSED" || assessment.evidence_status === "PENDING";
    const stance = stanceOf(assessment.evidence_status);
    for (const observationId of Array.isArray(assessment.observation_ids) ? assessment.observation_ids as string[] : []) {
      const observation = byId.get(observationId);
      if (!observation) { excluded.push({ ref: observationId, reason: "NOT_IN_PROFILE_PAGE" }); continue; }
      if (observation.retracted === true) { excluded.push({ ref: observationId, reason: "RETRACTED" }); continue; }
      const proposed = observation.review_status === "PROPOSED";
      items.push({
        ref: observationId,
        run_id: typeof observation.run_id === "string" ? observation.run_id : null,
        status: pending || proposed ? "PENDING" : "PRESENT",
        stance,
        scope_ref: scopeRefOf(observation.scope),
        revision: revisionOf(observation),
      });
    }
  }
  const pack = buildEvidencePack(scopeRef, items);
  const verdict = classifyHypothesis(pack);
  return {
    hypothesis_id: hypothesisId,
    hypothesis: head.hypothesis,
    scope_ref: scopeRef,
    verdict: verdict.verdict,
    basis: verdict.basis,
    counts: pack.counts,
    items: pack.items.map((item) => ({ ref: item.ref, run_id: item.run_id, status: item.status, stance: item.stance, role: item.role })),
    excluded,
  };
}

/** Failed runs, nodes not run for budget, rejected (REVISE) and deprioritised (DEPRIORITIZE / PAUSE) candidates: the context pack. */
export function contextEvidence(records: readonly Rec[], readout: DiagnoseReadoutFacts | null): EvidencePack {
  const items: EvidenceItem[] = [];
  for (const node of readout?.nodes ?? []) {
    if (node.state === "FAILED_BEFORE_ADMISSION") items.push({ ref: node.node_id, run_id: node.run_id, status: "FAILED_RUN", stance: "NEUTRAL", scope_ref: "alpha", revision: null });
    else if (node.state === "SKIPPED" && /BUDGET/i.test(node.skip_reason ?? "")) items.push({ ref: node.node_id, run_id: node.run_id, status: "NOT_RUN_BUDGET", stance: "NEUTRAL", scope_ref: "alpha", revision: null });
    else if (!["ADMITTED", "REUSED", "SKIPPED"].includes(node.state)) items.push({ ref: node.node_id, run_id: node.run_id, status: "PENDING", stance: "NEUTRAL", scope_ref: "alpha", revision: null });
  }
  for (const record of records) {
    if (record.kind !== "DECISION" || record.retracted === true || record.state !== "ACCEPTED") continue;
    const status = record.decision === "REVISE" ? "REJECTED_CANDIDATE" : record.decision === "DEPRIORITIZE" || record.decision === "PAUSE" ? "DEPRIORITISED" : null;
    if (status) items.push({ ref: String(record.record_id), run_id: null, status, stance: "NEUTRAL", scope_ref: "alpha", revision: null });
  }
  return buildEvidencePack("alpha", items);
}

/** The whole diagnosis document of one call (deterministic for the same inputs). */
export function diagnose(input: DiagnoseInput) {
  const scope = resolveScope({ alphaId: input.alphaId, runIds: input.runIds, baselineRunId: input.baselineRunId, pinnedRefs: input.pinnedRefs });
  const plan = planRetrieval(scope, input.intent);
  const steps = plan.steps.map((step) => ({ ...step, offered: input.offered(step.tool), ...(input.offered(step.tool) ? {} : { reason: "NOT_IN_TASK_SUBSET" as const }) }));
  const comparability = input.readout === null ? { absence: "NO_EXPERIMENT" as const }
    : Array.isArray(input.readout.comparisons)
      ? { pairs: input.readout.comparisons.map((pair) => ({ window_key: pair.window_key, baseline_node_key: pair.baseline_node_key, candidate_node_key: pair.candidate_node_key,
        status: pair.comparability.status, ...comparabilityFromAxes(pair.comparability) })) }
      : { absence: input.readout.comparisons.absence };
  const targets = [...new Set([...(input.hypothesisId ? [input.hypothesisId] : []), ...(input.profile.hypotheses?.open_hypotheses ?? []).map((item) => item.hypothesis_id)])]
    .slice(0, DIAGNOSIS_MAX_HYPOTHESES);
  const hypotheses = targets.map((id) => diagnoseHypothesis(id, input.profile.records) ?? { hypothesis_id: id, absence: "NOT_A_LIVE_ASSESSMENT" as const });
  const context = contextEvidence(input.profile.records, input.readout);
  return {
    schema_version: DIAGNOSIS_SCHEMA_VERSION,
    intent: input.intent,
    question: DIAGNOSTIC_QUESTIONS[input.intent],
    other_questions: (Object.keys(DIAGNOSTIC_QUESTIONS) as DiagnosticIntent[]).filter((intent) => intent !== input.intent),
    scope,
    retrieval: { steps, include: plan.include, typed_absences: plan.typed_absences, complete_history: plan.complete_history },
    comparability,
    hypotheses,
    rivals: (input.profile.hypotheses?.rivals ?? []).map((rival) => ({ rival: rival.rival, of_hypothesis_id: rival.of_hypothesis_id, state: rival.state,
      assessed_hypothesis_id: rival.assessed_hypothesis_id })),
    context: { counts: context.counts, items: context.items.map((item) => ({ ref: item.ref, run_id: item.run_id, status: item.status, role: item.role })) },
    ...(input.intent === "DISCRIMINATING_NEXT_TEST" ? { test_frames: testFrames(input, scope.baseline_run_id, hypotheses) } : {}), // A3-H (§8.6)
    profile_truncated: input.profile.truncated,
  };
}
