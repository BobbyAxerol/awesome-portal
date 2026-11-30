/**
 * S7-B1 · deterministic checks of a finding submission (DX-204, DX-206),
 * pure. The executor runs them all-or-nothing before any write:
 *
 * (1) REF_RESOLVABLE: every ref is a persisted receipt of this session (a run
 *     a card or a review request read) or a record of this alpha, never
 *     another alpha's evidence; line refs `new:<i>` name a submitted
 *     observation.
 * (2) HUB_REVISION_MATCH / VALUE_MATCH: every PRESENT value is re-read from
 *     the Hub through the finding-check port (the only non-pure check; its
 *     verdicts come in as data).
 * (3) SUPPORT_HAS_PRESENT_EVIDENCE: SUPPORTED / CONTRADICTED need ≥ 1 PRESENT
 *     observation that passed (2) (or an existing PRESENT observation).
 * (4) FIXED_WINDOW_NO_FOLD: a fixed-window protocol never carries a fold.
 * (5) REUSE_COUNTED_ONCE: one (run, metric) is one observation source,
 *     however many nodes reuse that run.
 *
 * The first refusal wins (in that order, (2) after (1), (4), (5)); a refusal
 * means zero writes. Prose (keep / limits / next test text) is stored and
 * shown as not machine-checked, never "verified".
 */

import type { AiNativeEvidenceValue, AiNativeProfileRef } from "../session.contract";
import type { AiNativeFindingCheckResult } from "./memory.contract";
import { parseEvidenceRef, type FindingValueVerdict, type PresentValue } from "./memory.ports";
import type { MemoryAssessmentArgument, MemoryDecisionArgument, MemoryObservationArgument } from "./memory.tools.args";

export type FindingRefusalCode =
  | "FINDING_REF_NOT_RESOLVABLE"
  | "FINDING_REVISION_STALE"
  | "FINDING_VALUE_MISMATCH"
  | "FINDING_VALUE_UNSOURCED"
  | "FINDING_SCOPE_INVALID"
  | "ASSESSMENT_EVIDENCE_INSUFFICIENT"
  | "STRENGTH_EVIDENCE_REQUIRED"
  | "DECISION_EVIDENCE_REQUIRED";

export interface FindingRefusal {
  code: FindingRefusalCode;
  check: AiNativeFindingCheckResult["check"];
  field_path: string;
  message: string;
  metric_id?: string;
  expected_revision?: string | null;
  read_revision?: string | null;
}

/** What the submission is checked against (read in one unit before the checks). */
export interface FindingFacts {
  alphaId: string;
  /** Runs with a persisted receipt (EVIDENCE card, READ_RECEIPT ref, review request read) in this session. */
  receiptRunIds: ReadonlySet<string>;
  /** Non-retracted records of the alpha by id, with what (3) / (5) need. */
  records: ReadonlyMap<string, { kind: "OBSERVATION" | "ASSESSMENT" | "DECISION"; present: { run_id: string; metric_id: string } | null }>;
  /** The scope's protocol is FIXED_WINDOW_* (S7 has no other); a run-only scope has none. */
  fixedWindow: boolean;
}

export interface FindingSubmission {
  observations: readonly MemoryObservationArgument[];
  assessment: MemoryAssessmentArgument | null;
  decision: MemoryDecisionArgument | null;
  lineRefs: ReadonlyArray<{ path: string; ref: string }>;
}

const MESSAGES: Record<FindingRefusalCode, string> = {
  FINDING_REF_NOT_RESOLVABLE: "A cited reference is not a receipt of this session or a record of this alpha; nothing was saved.",
  FINDING_REVISION_STALE: "The evidence revision moved since this value was read; read the lane again and cite the new revision.",
  FINDING_VALUE_MISMATCH: "The value or unit differs from the Evidence Hub at the cited revision; nothing was saved.",
  FINDING_VALUE_UNSOURCED: "The Evidence Hub does not publish this value at the cited reference; nothing was saved.",
  FINDING_SCOPE_INVALID: "This scope cannot be claimed here (a fixed-window protocol has no fold; a reused run is one source); nothing was saved.",
  ASSESSMENT_EVIDENCE_INSUFFICIENT: "Supported or contradicted needs at least one observation with a checked present value; nothing was saved.",
  STRENGTH_EVIDENCE_REQUIRED: "A strength needs a present value read from the evidence; nothing was saved.",
  DECISION_EVIDENCE_REQUIRED: "Without evidence a decision can only pause or deprioritize, with a reason; nothing was saved.",
};

export function refusal(code: FindingRefusalCode, check: FindingRefusal["check"], fieldPath: string, extra: Partial<FindingRefusal> = {}): FindingRefusal {
  return { code, check, field_path: fieldPath, message: MESSAGES[code], ...extra };
}

/** A ref of a record (ProfileRef) resolves when its run has a session receipt and its alpha, if named, is this alpha. */
function refResolvable(ref: AiNativeProfileRef, facts: FindingFacts): boolean {
  const { run_id: runId, alpha_id: alphaId } = ref.ref;
  if (runId === undefined && alphaId === undefined) return false;
  if (alphaId !== undefined && alphaId !== facts.alphaId) return false;
  if (runId !== undefined && !facts.receiptRunIds.has(runId)) return false;
  return true;
}

function presentOf(value: AiNativeEvidenceValue | null): PresentValue | null {
  return value && value.state === "PRESENT"
    ? { metric_id: value.metric_id, value_decimal: value.value_decimal, unit: value.unit, evidence_ref: value.evidence_ref }
    : null;
}

export interface PreCheck {
  refusal: FindingRefusal | null;
  /** Each submitted PRESENT value with its observation index (check (2) inputs). */
  values: Array<{ index: number; value: PresentValue }>;
  /** Runs the values may cite (the session's receipts); others are refused REF_RESOLVABLE by the port without a read. */
  citedRunIds: string[];
  checks: AiNativeFindingCheckResult[];
}

/** Checks (1), (4) and (5), and the inputs of (2). */
export function preCheck(submission: FindingSubmission, facts: FindingFacts): PreCheck {
  const checks: AiNativeFindingCheckResult[] = [];
  const done = (result: FindingRefusal | null, values: PreCheck["values"] = []): PreCheck => ({
    refusal: result, values, citedRunIds: [...facts.receiptRunIds].sort(), checks: result ? [...checks, { check: result.check, outcome: "REFUSED", code: result.code }] : checks,
  });

  // (1) every ref resolves.
  for (const [index, observation] of submission.observations.entries()) {
    if (observation.run_id !== null && !facts.receiptRunIds.has(observation.run_id)) return done(refusal("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE", `observations[${index}].run_id`));
    for (const [position, ref] of observation.refs.entries()) {
      if (!refResolvable(ref, facts)) return done(refusal("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE", `observations[${index}].refs[${position}]`));
    }
    const motivated = observation.motivated_by_observation_id;
    if (motivated !== undefined && facts.records.get(motivated)?.kind !== "OBSERVATION") {
      return done(refusal("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE", `observations[${index}].motivated_by_observation_id`));
    }
  }
  if (submission.assessment) {
    for (const [position, ref] of submission.assessment.observation_refs.entries()) {
      const ok = "new_index" in ref ? ref.new_index < submission.observations.length : facts.records.get(ref.observation_id)?.kind === "OBSERVATION";
      if (!ok) return done(refusal("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE", `assessment.observation_refs[${position}]`));
    }
  }
  if (submission.decision) {
    for (const [position, ref] of submission.decision.refs.entries()) {
      if (!refResolvable(ref, facts)) return done(refusal("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE", `decision.refs[${position}]`));
    }
  }
  for (const line of submission.lineRefs) {
    const match = /^new:([0-7])$/.exec(line.ref);
    const ok = match ? Number(match[1]) < submission.observations.length : facts.records.has(line.ref) || facts.receiptRunIds.has(line.ref);
    if (!ok) return done(refusal("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE", line.path));
  }
  checks.push({ check: "REF_RESOLVABLE", outcome: "PASS", code: null });

  // (4) a fixed-window protocol has no fold (UXB-T064).
  if (facts.fixedWindow) {
    const folded = submission.observations.findIndex((item) => item.scope.fold !== null);
    if (folded >= 0) return done(refusal("FINDING_SCOPE_INVALID", "FIXED_WINDOW_NO_FOLD", `observations[${folded}].scope.fold`));
    if (submission.assessment && submission.assessment.scope.fold !== null) return done(refusal("FINDING_SCOPE_INVALID", "FIXED_WINDOW_NO_FOLD", "assessment.scope.fold"));
  }
  checks.push({ check: "FIXED_WINDOW_NO_FOLD", outcome: "PASS", code: null });

  // (5) one (run, metric) is one source (UXB-T080): among the submitted values, and among the assessment's cited observations.
  const sourceOf = (value: PresentValue | null) => {
    const ref = value ? parseEvidenceRef(value.evidence_ref) : null;
    return ref && value ? `${ref.run_id}\u0000${value.metric_id}` : null;
  };
  const seen = new Map<string, number>();
  for (const [index, observation] of submission.observations.entries()) {
    const key = sourceOf(presentOf(observation.value));
    if (key === null) continue;
    if (seen.has(key)) return done(refusal("FINDING_SCOPE_INVALID", "REUSE_COUNTED_ONCE", `observations[${index}].value`));
    seen.set(key, index);
  }
  if (submission.assessment) {
    const cited = new Set<string>();
    for (const [position, ref] of submission.assessment.observation_refs.entries()) {
      const key = "new_index" in ref
        ? sourceOf(presentOf(submission.observations[ref.new_index]?.value ?? null))
        : (() => { const present = facts.records.get(ref.observation_id)?.present; return present ? `${present.run_id}\u0000${present.metric_id}` : null; })();
      if (key === null) continue;
      if (cited.has(key)) return done(refusal("FINDING_SCOPE_INVALID", "REUSE_COUNTED_ONCE", `assessment.observation_refs[${position}]`));
      cited.add(key);
    }
  }
  checks.push({ check: "REUSE_COUNTED_ONCE", outcome: "PASS", code: null });

  // STRENGTH (DX-209): a PRESENT value, or a motivating PRESENT observation.
  for (const [index, observation] of submission.observations.entries()) {
    if (observation.role !== "STRENGTH" || observation.value?.state === "PRESENT") continue;
    const motivated = observation.motivated_by_observation_id ? facts.records.get(observation.motivated_by_observation_id) : undefined;
    if (!motivated?.present) return done(refusal("STRENGTH_EVIDENCE_REQUIRED", "SUPPORT_HAS_PRESENT_EVIDENCE", `observations[${index}].role`));
  }
  const values = submission.observations.flatMap((observation, index) => {
    const value = presentOf(observation.value);
    return value ? [{ index, value }] : [];
  });
  return done(null, values);
}

/** Check (2) verdicts → the first refusal, an UNAVAILABLE flag, and the passed values by observation index. */
export function valueCheck(values: PreCheck["values"], verdicts: readonly FindingValueVerdict[]): {
  refusal: FindingRefusal | null;
  unavailable: boolean;
  passed: Map<number, { revision: string; checked_at_utc_ms: number }>;
} {
  const passed = new Map<number, { revision: string; checked_at_utc_ms: number }>();
  for (const [position, verdict] of verdicts.entries()) {
    const index = values[position]?.index ?? position;
    if (verdict.outcome === "UNAVAILABLE") return { refusal: null, unavailable: true, passed };
    if (verdict.outcome === "REFUSED") {
      return {
        refusal: refusal(verdict.code, verdict.check, `observations[${index}].value`, { metric_id: verdict.metric_id, expected_revision: verdict.expected_revision, read_revision: verdict.read_revision }),
        unavailable: false,
        passed,
      };
    }
    passed.set(index, { revision: verdict.revision, checked_at_utc_ms: verdict.checked_at_utc_ms });
  }
  return { refusal: null, unavailable: false, passed };
}

/** Check (3) and the note-based decision guard (DX-207). */
export function supportCheck(submission: FindingSubmission, facts: FindingFacts, passed: ReadonlyMap<number, unknown>): FindingRefusal | null {
  const assessment = submission.assessment;
  if (assessment && (assessment.evidence_status === "SUPPORTED_IN_SCOPE" || assessment.evidence_status === "CONTRADICTED_IN_SCOPE")) {
    const backed = assessment.observation_refs.some((ref) => "new_index" in ref ? passed.has(ref.new_index) : facts.records.get(ref.observation_id)?.present != null);
    if (!backed) return refusal("ASSESSMENT_EVIDENCE_INSUFFICIENT", "SUPPORT_HAS_PRESENT_EVIDENCE", "assessment.evidence_status");
  }
  const decision = submission.decision;
  if (decision && decision.refs.length === 0 && !assessment && decision.decision !== "PAUSE" && decision.decision !== "DEPRIORITIZE") {
    return refusal("DECISION_EVIDENCE_REQUIRED", "SUPPORT_HAS_PRESENT_EVIDENCE", "decision.decision");
  }
  return null;
}

/** The PASS rows of every check that ran (the stored `checks` of an accepted output). */
export function passedChecks(pre: PreCheck, valuesChecked: boolean, supportChecked: boolean): AiNativeFindingCheckResult[] {
  return [
    ...pre.checks,
    ...(valuesChecked ? [{ check: "HUB_REVISION_MATCH" as const, outcome: "PASS" as const, code: null }, { check: "VALUE_MATCH" as const, outcome: "PASS" as const, code: null }] : []),
    ...(supportChecked ? [{ check: "SUPPORT_HAS_PRESENT_EVIDENCE" as const, outcome: "PASS" as const, code: null }] : []),
  ].slice(0, 32);
}
