/**
 * S7-B1 · the readout read model, pure (DX-200, DX-201, DX-202, DX-212):
 * sections of the readout, the deterministic diagnosis checklist, the limit
 * codes, the derived review state of an attempt and of a scope, the newest
 * persisted evidence read per run, and the exposure units of a scope.
 *
 * Inputs are rows already persisted (S6 node views and counts verbatim from
 * `batch.logic`, profile records with their retractions, ledger rows, review
 * attempts / outputs, the session's evidence cards); nothing here reads
 * upstream or a clock other than the `nowUtcMs` it is given.
 *
 * What it never does: invent a count (the S6 counts are copied), count a
 * reused run twice, take a value from a card, a chart or a model text (a
 * sourced value is a stored PRESENT observation with the check that admitted
 * it), turn a typed absence into 0, or call a mechanism, counter-evidence or
 * discriminating test anything but NOT_EVALUATED (they are the review's).
 */

import type { AiNativeBatchComparison, AiNativeComparability, AiNativeNodeView } from "../experiments/experiments.contract";
import type { ProfileRecordRow } from "../profile/profile.repository";
import { exposureUnitsOf, valueCheckOf } from "../profile/profile.service";
import type {
  AiNativeEvidenceValue,
  AiNativeExposureUnit,
  AiNativeProfileRef,
  AiNativeReadLane,
  AiNativeReviewState,
  AiNativeToolCard,
} from "../session.contract";
import type { EventRow, ExposureRow, TurnStatus } from "../session.store";
import {
  AI_NATIVE_MEMORY_LIMITS,
  type AiNativeDiagnosisRow,
  type AiNativeReadout,
  type AiNativeReadoutComparisons,
  type AiNativeReadoutLimit,
  type AiNativeReadoutNode,
  type AiNativeReadoutRan,
  type AiNativeReadoutReview,
  type AiNativeReadoutRun,
  type AiNativeReadoutScope,
  type AiNativeReadoutSourced,
  type AiNativeReviewEvidenceRead,
  type AiNativeReviewOutput,
} from "./memory.contract";
import type { ReviewAttemptRow, ReviewOutputRow } from "./memory.store";

// ---------------------------------------------------------------- evidence

/** The newest persisted evidence read of a run (a session card or a review request's read), with when it was read. */
export interface EvidenceFact extends AiNativeReviewEvidenceRead {
  read_at_utc_ms: number;
  source_kind: "REAL" | "FIXTURE" | null;
  /** A3-C (A3 §8.2): the lane the read was made on, from the card or receipt (an EVIDENCE card and a receipt without a lane are historical). */
  lane: AiNativeReadLane;
}

/**
 * A3-C (A3 §8.2): the one lane a review reads. Its evidence read is the scope-only Hub read (`AiNativeEvidenceFindingCheck`), which
 * publishes the historical lane only, so a review attempt is historical and only historical facts can make it waiting or stale.
 */
export const REVIEW_EVIDENCE_LANE: AiNativeReadLane = "HISTORICAL";

/** A3-C (A3 §8.2): the facts read on one lane; evidence of another lane never counts for it. */
export function factsOfLane(facts: readonly EvidenceFact[], lane: AiNativeReadLane): EvidenceFact[] {
  return facts.filter((fact) => fact.lane === lane);
}

const READINESS = new Set(["COMPLETE", "PARTIAL", "NOT_READY"]);

/** Evidence facts carried by persisted `tool.call.completed` cards (EVIDENCE cards and Hub READ_RECEIPTs). */
export function evidenceFactsOfEvents(events: readonly EventRow[], parseCard: (raw: unknown) => AiNativeToolCard | null): EvidenceFact[] {
  const facts: EvidenceFact[] = [];
  for (const event of events) {
    if (event.type !== "tool.call.completed" || event.payload.card === undefined) continue;
    const card = parseCard(event.payload.card);
    if (!card) continue;
    if (card.kind === "EVIDENCE") {
      facts.push({ run_id: card.run_id, revision: card.revision, readiness: card.readiness, availability_state: card.availability.state,
        read_at_utc_ms: card.read_at_utc_ms, source_kind: card.source_kind, lane: "HISTORICAL" });
    } else if (card.kind === "READ_RECEIPT" && card.group === "evidence_claims" && card.ref.run_id !== undefined) {
      facts.push({
        run_id: card.ref.run_id,
        revision: card.ref.revision ?? null,
        readiness: card.absence ? "NOT_READY" : card.complete ? "COMPLETE" : "PARTIAL",
        availability_state: card.absence ? null : "AVAILABLE",
        read_at_utc_ms: card.read_at_utc_ms,
        source_kind: card.source_kind,
        lane: card.ref.lane ?? "HISTORICAL",
      });
    }
  }
  return facts;
}

/** Evidence facts of review requests (the reads the request made before its transaction). */
export function evidenceFactsOfAttempts(attempts: readonly ReviewAttemptRow[]): EvidenceFact[] {
  return attempts.flatMap((attempt) => attempt.evidence_read.map((read) => ({ ...read, read_at_utc_ms: attempt.created_at_utc_ms, source_kind: null,
    lane: attempt.scope.lane ?? REVIEW_EVIDENCE_LANE })));
}

/** The newest fact per run (ties: the later in input order). */
export function newestEvidence(facts: readonly EvidenceFact[]): Map<string, EvidenceFact> {
  const newest = new Map<string, EvidenceFact>();
  for (const fact of facts) {
    const current = newest.get(fact.run_id);
    if (!current || fact.read_at_utc_ms >= current.read_at_utc_ms) newest.set(fact.run_id, fact);
  }
  return newest;
}

export function isAvailable(fact: Pick<AiNativeReviewEvidenceRead, "availability_state" | "readiness"> | undefined): boolean {
  return fact !== undefined && fact.availability_state === "AVAILABLE" && READINESS.has(fact.readiness);
}

// ---------------------------------------------------------------- review state

export interface AttemptStateInput {
  attempt: ReviewAttemptRow;
  output: ReviewOutputRow | null;
  turnStatus: TurnStatus | null;
  /** Every evidence fact of the session (cards and attempt reads). */
  facts: readonly EvidenceFact[];
}

/**
 * DX-202: GENERATING while the turn is not terminal; READY when it COMPLETED
 * with an output; FAILED_PROVIDER when it FAILED / CANCELLED, or COMPLETED
 * without output (`REVIEW_OUTPUT_MISSING`); STALE when a newer evidence
 * revision of a scoped run was persisted after the attempt read it.
 */
export function attemptState(input: AttemptStateInput): { state: AiNativeReviewState; reason: string | null; stale_reason: "EVIDENCE_REVISION_CHANGED" | null } {
  const { attempt, output, turnStatus } = input;
  if (turnStatus === "FAILED" || turnStatus === "CANCELLED") return { state: "FAILED_PROVIDER", reason: turnStatus === "FAILED" ? "REVIEW_TURN_FAILED" : "REVIEW_TURN_CANCELLED", stale_reason: null };
  if (turnStatus !== "COMPLETED") {
    // A submitted output during a still-streaming turn is shown once the turn completes; until then the attempt is generating.
    return { state: "GENERATING", reason: null, stale_reason: null };
  }
  if (!output) return { state: "FAILED_PROVIDER", reason: "REVIEW_OUTPUT_MISSING", stale_reason: null };
  const moved = attempt.evidence_read.some((read) => read.revision !== null && input.facts.some((fact) =>
    fact.run_id === read.run_id && fact.revision !== null && fact.revision !== read.revision && fact.read_at_utc_ms > attempt.created_at_utc_ms));
  return moved ? { state: "STALE", reason: "EVIDENCE_REVISION_CHANGED", stale_reason: "EVIDENCE_REVISION_CHANGED" } : { state: "READY", reason: null, stale_reason: null };
}

/** DX-202 scope state: the newest attempt's state; without one, WAITING_EVIDENCE while a bound run has no AVAILABLE read, else NOT_REQUESTED. */
export function scopeReview(input: {
  attempts: readonly ReviewAttemptRow[];
  outputs: readonly ReviewOutputRow[];
  turnStatus: ReadonlyMap<string, TurnStatus>;
  facts: readonly EvidenceFact[];
  runIds: readonly string[];
  budgetLimit: number;
}): AiNativeReadoutReview {
  const latest = [...input.attempts].sort((l, r) => r.ordinal - l.ordinal)[0];
  const budget = { used: input.attempts.length, limit: input.budgetLimit };
  if (!latest) {
    const newest = newestEvidence(input.facts);
    const waiting = input.runIds.length > 0 && !input.runIds.some((runId) => isAvailable(newest.get(runId)));
    return { state: waiting ? "WAITING_EVIDENCE" : "NOT_REQUESTED", review_id: null, ordinal: null, state_reason_code: waiting ? "EVIDENCE_PENDING" : null,
      stale_reason: null, budget, output: null };
  }
  const output = input.outputs.find((row) => row.review_id === latest.review_id) ?? null;
  const derived = attemptState({ attempt: latest, output, turnStatus: input.turnStatus.get(latest.turn_id) ?? null, facts: input.facts });
  const shown: AiNativeReviewOutput | null = derived.state === "READY" || derived.state === "STALE" ? output?.body ?? null : null;
  return { state: derived.state, review_id: latest.review_id, ordinal: latest.ordinal, state_reason_code: derived.reason, stale_reason: derived.stale_reason, budget, output: shown };
}

// ---------------------------------------------------------------- sections

export interface ReadoutHead {
  protocol: "FIXED_WINDOW_PROBE" | "FIXED_WINDOW_BATCH";
  views: readonly AiNativeNodeView[];
  /** S6 counts verbatim (DX-181) for a batch; null for a probe (its S5 count model stays on the snapshot). */
  counts: { planned_nodes: number; reused_nodes: number; admitted_new_runs: number; not_started_nodes: number; skipped_nodes: number; unresolved_nodes: number; failed_nodes: number } | null;
  /** Batch comparisons verbatim (DX-169); null for a probe or a batch without a baseline. */
  comparisons: AiNativeBatchComparison[] | null;
  /** The probe's single comparability (DX-144), for the cost check only. */
  comparability: AiNativeComparability | null;
  window_sets: number;
}

export interface ReadoutInput {
  sessionId: string;
  nowUtcMs: number;
  scope: AiNativeReadoutScope;
  selectionSource: AiNativeReadout["selection_source"];
  selectionAbsence: "SELECTION_NOT_READABLE" | null;
  sourceKind: "REAL" | "FIXTURE" | null;
  experiment: { question: string; hypothesis: string | null } | null;
  head: ReadoutHead | null;
  observations: ReadonlyArray<{ row: ProfileRecordRow; retracted: boolean }>;
  exposures: readonly ExposureRow[];
  facts: readonly EvidenceFact[];
  review: AiNativeReadoutReview;
  complete: boolean;
}

/** The run a node uses: its command's linked run, or the verified reused run of a REUSED node. */
export function nodeRun(view: AiNativeNodeView): { run_id: string; link_kind: "NEW" | "REUSE" } | null {
  if (view.command?.run_id) return { run_id: view.command.run_id, link_kind: "NEW" };
  if (view.state === "REUSED" && view.reuse) return { run_id: view.reuse.run_id, link_kind: "REUSE" };
  return null;
}

export function readoutNodes(views: readonly AiNativeNodeView[]): { nodes: AiNativeReadoutNode[]; runs: AiNativeReadoutRun[] } {
  const nodes = views.slice(0, 9).map((view): AiNativeReadoutNode => {
    const run = nodeRun(view);
    return {
      node_id: view.node_id,
      node_key: view.node_key,
      label: view.config_key && view.window_key ? `${view.config_key} · ${view.window_key}` : null,
      disposition: view.disposition ?? "EXECUTE",
      state: view.state,
      run_id: run?.run_id ?? null,
      link_kind: run?.link_kind ?? null,
      skip_reason: view.skip_reason ?? null, // S7-B2-F1
    };
  });
  // UXB-T080: one row per run with every node that uses it.
  const runs = new Map<string, AiNativeReadoutRun>();
  for (const node of nodes) {
    if (node.run_id === null || node.link_kind === null) continue;
    const row = runs.get(node.run_id);
    if (row) {
      row.node_keys.push(node.node_key);
      if (node.link_kind === "REUSE") row.link_kind = "REUSE";
    } else {
      runs.set(node.run_id, { run_id: node.run_id, link_kind: node.link_kind, node_keys: [node.node_key] });
    }
  }
  return { nodes, runs: [...runs.values()] };
}

export function ranSection(input: ReadoutInput): AiNativeReadoutRan {
  if (!input.head) return { absence: "NO_EXPERIMENT", run_ids: [...input.scope.run_ids] };
  const { nodes, runs } = readoutNodes(input.head.views);
  return { counts: input.head.counts ? { ...input.head.counts } : null, nodes, runs };
}

export function sourcedSection(input: ReadoutInput): AiNativeReadoutSourced[] {
  const out: AiNativeReadoutSourced[] = [];
  for (const { row, retracted } of input.observations) {
    if (retracted) continue;
    const value = row.body.value as AiNativeEvidenceValue | null | undefined;
    if (!value || value.state !== "PRESENT") continue;
    const check = valueCheckOf(row.body);
    if (!check) continue;
    out.push({
      record_id: row.record_id,
      run_id: row.run_id,
      value,
      refs: ((row.body.refs as AiNativeProfileRef[] | undefined) ?? []).slice(0, 16),
      check,
      author_source: row.author_source,
      review_status: row.body.review_status === "PROPOSED" ? "PROPOSED" : "RECORDED",
    });
    if (out.length >= AI_NATIVE_MEMORY_LIMITS.sourced) break;
  }
  return out;
}

export function comparisonsSection(input: ReadoutInput): AiNativeReadoutComparisons {
  if (!input.head) return { absence: "NO_EXPERIMENT" };
  if (input.head.protocol === "FIXED_WINDOW_PROBE") return { absence: "SINGLE_NODE_NO_COMPARATOR" };
  return (input.head.comparisons ?? []).slice(0, 6);
}

const COST_AXIS = /cost|fee/i;

function comparisonCounts(head: ReadoutHead): { matched: number; confounded: number; insufficient: number } {
  const statuses = (head.comparisons ?? []).map((row) => row.comparability.status);
  return {
    matched: statuses.filter((status) => status === "COMPARABLE_FOR_QUESTION").length,
    confounded: statuses.filter((status) => status === "CONFOUNDED").length,
    insufficient: statuses.filter((status) => status === "INSUFFICIENT_BINDING" || status === "NOT_COMPARABLE").length,
  };
}

/** DX-201: the seven deterministic rows in the H:914 order. */
export function diagnosis(input: ReadoutInput, units: readonly AiNativeExposureUnit[]): AiNativeDiagnosisRow[] {
  const row = (check: AiNativeDiagnosisRow["check"], status: AiNativeDiagnosisRow["status"], basis: string[], refs: string[] = []): AiNativeDiagnosisRow =>
    ({ check, status, basis: basis.slice(0, 4), refs: refs.slice(0, 8) });
  const head = input.head;
  const rows: AiNativeDiagnosisRow[] = [];

  // EXECUTION: native run status is never read by the readout (Q-18), so an all-admitted batch stays NOT_EVALUATED, never OK.
  if (!head) rows.push(row("EXECUTION", "NOT_APPLICABLE", ["NO_EXPERIMENT"]));
  else {
    const held = head.views.filter((view) => (view.disposition ?? "EXECUTE") === "EXECUTE" || view.disposition === "CARRIED");
    const failed = held.filter((view) => view.state === "FAILED_BEFORE_ADMISSION");
    const unresolved = held.filter((view) => view.state === "OUTCOME_UNKNOWN" || view.state === "DISPATCHING" || view.state === "RUN_LINK_MISMATCH");
    if (failed.length > 0 || unresolved.length > 0) {
      rows.push(row("EXECUTION", "ISSUE", [...(failed.length > 0 ? ["NODE_FAILED_BEFORE_ADMISSION"] : []), ...(unresolved.length > 0 ? ["NODE_OUTCOME_UNRESOLVED"] : [])],
        [...failed, ...unresolved].map((view) => view.node_key)));
    } else if (held.length > 0 && held.every((view) => view.state === "ADMITTED")) {
      rows.push(row("EXECUTION", "NOT_EVALUATED", ["NODES_ADMITTED", "NATIVE_STATUS_NOT_READ"], held.map((view) => view.node_key)));
    } else {
      rows.push(row("EXECUTION", "NOT_EVALUATED", ["NODES_NOT_STARTED"]));
    }
  }

  // EVIDENCE: the newest persisted read per scoped run.
  const newest = newestEvidence(input.facts);
  if (input.scope.run_ids.length === 0) rows.push(row("EVIDENCE", "NOT_APPLICABLE", ["NO_RUN"]));
  else {
    const reads = input.scope.run_ids.map((runId) => newest.get(runId));
    if (reads.every((read) => read === undefined)) rows.push(row("EVIDENCE", "NOT_EVALUATED", ["EVIDENCE_NOT_READ"], [...input.scope.run_ids]));
    else if (reads.every((read) => isAvailable(read) && read?.readiness === "COMPLETE")) rows.push(row("EVIDENCE", "OK", ["EVIDENCE_AVAILABLE"], [...input.scope.run_ids]));
    else {
      const pending = input.scope.run_ids.filter((runId) => !isAvailable(newest.get(runId)));
      rows.push(row("EVIDENCE", "ISSUE", [pending.length > 0 ? "EVIDENCE_PENDING" : "EVIDENCE_PARTIAL"], pending.length > 0 ? pending : [...input.scope.run_ids]));
    }
  }

  // COMPARABILITY: counts of the per-window comparisons.
  if (!head) rows.push(row("COMPARABILITY", "NOT_APPLICABLE", ["NO_EXPERIMENT"]));
  else if (head.protocol === "FIXED_WINDOW_PROBE" || !head.comparisons) rows.push(row("COMPARABILITY", "NOT_APPLICABLE", ["SINGLE_NODE_NO_COMPARATOR"]));
  else {
    const counts = comparisonCounts(head);
    const basis = [`MATCHED_${counts.matched}`, `CONFOUNDED_${counts.confounded}`, `INSUFFICIENT_${counts.insufficient}`];
    rows.push(row("COMPARABILITY", counts.confounded + counts.insufficient > 0 ? "ISSUE" : "OK", basis,
      head.comparisons.filter((item) => item.comparability.status !== "COMPARABLE_FOR_QUESTION").map((item) => `${item.baseline_node_key}~${item.candidate_node_key}`)));
  }

  // REUSE: a reused run is one source however many nodes reuse it (UXB-T080).
  const reused = head ? head.views.filter((view) => view.disposition === "REUSE") : [];
  if (!head || reused.length === 0) rows.push(row("REUSE", "NOT_APPLICABLE", [head ? "NO_REUSE" : "NO_EXPERIMENT"]));
  else rows.push(row("REUSE", "OK", [`REUSED_NODES_${reused.length}`, "REUSED_RUN_NOT_INDEPENDENT", "REUSE_SNAPSHOT_NOT_RE_RESOLVED"], reused.map((view) => view.node_key)));

  // SAMPLE: fixed windows, one trial per node.
  if (!head) rows.push(row("SAMPLE", "NOT_APPLICABLE", ["NO_EXPERIMENT"]));
  else rows.push(row("SAMPLE", head.window_sets > 1 ? "OK" : "ISSUE", [head.protocol, "ONE_TRIAL_PER_NODE", `WINDOW_SETS_${head.window_sets}`]));

  // COST_VARIED [SUY RA path names]: a cost / fee axis among intended (OK) or uncontrolled (ISSUE) differences.
  if (!head) rows.push(row("COST_VARIED", "NOT_APPLICABLE", ["NO_EXPERIMENT"]));
  else {
    const axes = [...(head.comparisons ?? []).map((item) => item.comparability), ...(head.comparability ? [head.comparability] : [])];
    if (axes.some((item) => item.uncontrolled_differences.some((axis) => COST_AXIS.test(axis)))) rows.push(row("COST_VARIED", "ISSUE", ["COST_UNCONTROLLED"]));
    else if (axes.some((item) => item.intended_differences.some((axis) => COST_AXIS.test(axis)))) rows.push(row("COST_VARIED", "OK", ["COST_INTENDED"]));
    else rows.push(row("COST_VARIED", "NOT_EVALUATED", ["COST_NOT_VARIED"]));
  }

  // EXPOSURE: any unit requiring review.
  if (units.length === 0) rows.push(row("EXPOSURE", "NOT_EVALUATED", ["NO_EXPOSURE_ROWS"]));
  else if (units.some((unit) => unit.policy === "EXPOSURE_REQUIRES_REVIEW")) {
    rows.push(row("EXPOSURE", "ISSUE", ["EXPOSURE_REQUIRES_REVIEW", "HOLDOUT_NOT_TRACKED"], units.filter((unit) => unit.policy === "EXPOSURE_REQUIRES_REVIEW").map((unit) => unit.run_id)));
  } else rows.push(row("EXPOSURE", "OK", ["EXPOSED", "HOLDOUT_NOT_TRACKED"]));
  return rows;
}

/** DX-200: deterministic limit codes, in the contract order. */
export function limits(input: ReadoutInput): AiNativeReadoutLimit[] {
  const out = new Set<AiNativeReadoutLimit>();
  const head = input.head;
  if (head) {
    out.add("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM");
    out.add("ONE_TRIAL_PER_NODE");
    if (head.views.some((view) => view.disposition === "REUSE")) {
      out.add("REUSED_RUN_NOT_INDEPENDENT");
      out.add("REUSE_SNAPSHOT_NOT_RE_RESOLVED");
    }
    if ((head.comparisons ?? []).some((item) => item.comparability.status === "CONFOUNDED")) out.add("CONFOUNDED_PAIR");
  }
  const newest = newestEvidence(input.facts);
  if (input.scope.run_ids.some((runId) => !isAvailable(newest.get(runId)))) out.add("EVIDENCE_PENDING");
  if (input.review.output !== null) out.add("REVIEW_PROSE_NOT_MACHINE_CHECKED");
  const order: AiNativeReadoutLimit[] = ["FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM", "ONE_TRIAL_PER_NODE", "REUSED_RUN_NOT_INDEPENDENT", "CONFOUNDED_PAIR",
    "REUSE_SNAPSHOT_NOT_RE_RESOLVED", "EVIDENCE_PENDING", "REVIEW_PROSE_NOT_MACHINE_CHECKED"];
  return order.filter((code) => out.has(code));
}

/** DX-200: the readout without its etag (the service adds it over the same facts). */
export function buildReadout(input: ReadoutInput): Omit<AiNativeReadout, "etag"> {
  const units = exposureUnitsOf(input.exposures, null, AI_NATIVE_MEMORY_LIMITS.exposureUnits);
  const question: AiNativeReadout["question"] = input.experiment
    ? input.experiment.question.trim().length > 0
      ? { text: input.experiment.question.slice(0, 2_000), from: "EXPERIMENT_QUESTION" }
      : input.experiment.hypothesis ? { text: input.experiment.hypothesis.slice(0, 2_000), from: "EXPERIMENT_HYPOTHESIS" } : { absence: "NOT_RECORDED" }
    : { absence: "NOT_RECORDED" };
  return {
    schema_version: "ai_native.readout.v1",
    session_id: input.sessionId,
    scope: input.scope,
    selection_source: input.selectionSource,
    selection_absence: input.selectionAbsence,
    source_kind: input.sourceKind,
    question,
    ran: ranSection(input),
    sourced: sourcedSection(input),
    comparisons: comparisonsSection(input),
    diagnosis: diagnosis(input, units),
    limits: limits(input),
    exposure: units,
    review: input.review,
    as_of_utc_ms: input.nowUtcMs,
    complete: input.complete,
  };
}

/** DX-202 [SUY RA]: the key the attempt cap counts per (session, scope). */
export function reviewScopeKey(scope: { experiment_id: string | null; node_id: string | null; run_ids: readonly string[] }): string {
  if (scope.experiment_id) return `experiment:${scope.experiment_id}${scope.node_id ? `/node:${scope.node_id}` : ""}`;
  return `runs:${[...scope.run_ids].sort().join(",")}`;
}

// ------------------------------------------------------------- S12-P2B (BR-89, BR-81)

/** S12-P2B: live facts of the scope's runs, read after the readout unit from the run authority (scope-only, never a PortalUser). */
export interface NativeRunFacts {
  /** Run Library status per run (durable lifecycle rows only); a run missing here was not readable. */
  statuses: ReadonlyMap<string, string>;
  /**
   * Hub availability per run (`availability.state`, `readiness`); a run missing here was not readable. `refusals` is the
   * Hub's `core.execution_refusals` (S12-A3 W2B, F10b): null when the Hub read did not carry it, undefined when not asked.
   */
  evidence: ReadonlyMap<string, { state: string; readiness: string; refusals?: RunRefusalFacts | null }>;
}

/** S12-A3 W2B (F10b): the engine's order refusals of one run as the Hub publishes them (`core.execution_refusals`). */
export interface RunRefusalFacts {
  state: string;
  rejected_orders: string | null;
  filled_bars: string | null;
  reject_codes: readonly { code: number; name: string | null }[];
}

/**
 * S12-A3 W2B (F10b): what the completed runs' refusal facts add to an EXECUTION OK. A run whose every order the engine
 * refused (refusals > 0, no fill) is ISSUE `EVERY_ORDER_REFUSED` with the first engine code: its computation completed,
 * and it is not a run without a signal. Some refused → OK `SOME_ORDERS_REFUSED`; read but not published → OK
 * `REFUSAL_FACTS_NOT_PUBLISHED` (the typed absence); a run whose Hub was not read adds nothing.
 */
function refusalRefinement(admitted: readonly AiNativeReadoutNodeRef[], facts: NativeRunFacts): AiNativeDiagnosisRow | null {
  const refused: string[] = [];
  let firstCode: string | null = null;
  let some = false;
  let unpublished = false;
  for (const node of admitted) {
    const read = facts.evidence.get(node.run_id as string);
    if (read === undefined || read.refusals === undefined) continue;
    const refusals = read.refusals;
    if (refusals === null || refusals.state !== "PUBLISHED" || refusals.rejected_orders === null) { unpublished = true; continue; }
    if (refusals.rejected_orders === "0") continue;
    if (refusals.filled_bars === "0") {
      refused.push(node.node_key);
      const code = refusals.reject_codes[0];
      firstCode ??= code ? code.name ?? `REJECT_CODE_${code.code}` : null;
    } else some = true;
  }
  const refs = admitted.map((node) => node.node_key).slice(0, 8);
  if (refused.length > 0) {
    return { check: "EXECUTION", status: "ISSUE", basis: ["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", ...(firstCode ? [firstCode] : []), "RUN_LIBRARY_STATUS"], refs: refused.slice(0, 8) };
  }
  if (some) return { check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "SOME_ORDERS_REFUSED", "RUN_LIBRARY_STATUS"], refs };
  if (unpublished) return { check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS", "REFUSAL_FACTS_NOT_PUBLISHED"], refs };
  return null;
}

type AiNativeReadoutNodeRef = { node_key: string; run_id: string | null };

const NATIVE_ISSUE_OF: Readonly<Record<string, string>> = Object.freeze({
  FAILED: "NATIVE_RUN_FAILED",
  CANCELLED: "NATIVE_RUN_CANCELLED",
  RECOVERY_REQUIRED: "NATIVE_RUN_RECOVERY_REQUIRED",
});

/**
 * S12-P2B (BR-89, BR-81): the EXECUTION and EVIDENCE rows with what the run authority says now. The stored-fact rows
 * stay the base; only these refinements are possible:
 * - EXECUTION `NOT_EVALUATED · NODES_ADMITTED`: the admitted new runs' Run Library status → ISSUE for a FAILED /
 *   CANCELLED / RECOVERY_REQUIRED run (even when another run is unreadable), OK only when every admitted run reads
 *   COMPLETED, NOT_EVALUATED `NATIVE_RUNS_IN_PROGRESS` otherwise; an unreadable run without a known failure leaves the row
 *   as it was (`NATIVE_STATUS_NOT_READ`). Reused runs are not execution of this plan and are not read. When every run
 *   COMPLETED, the Hub's refusal facts refine the OK (S12-A3 W2B, `refusalRefinement`).
 * - EVIDENCE `NOT_EVALUATED · EVIDENCE_NOT_READ` or `ISSUE · EVIDENCE_PENDING`: when the Hub reports every scoped run
 *   AVAILABLE and COMPLETE, the basis gains `EVIDENCE_READY_AT_AUTHORITY` (evidence ready → read and review); the status
 *   is unchanged, because the readout's evidence rule counts persisted reads only.
 * Every other row is returned as it was. Nothing here is stored.
 */
export function withNativeRunFacts(readout: AiNativeReadout, facts: NativeRunFacts): AiNativeReadout {
  const nodes = "nodes" in readout.ran ? readout.ran.nodes : [];
  const diagnosis = readout.diagnosis.map((row): AiNativeDiagnosisRow => {
    if (row.check === "EXECUTION" && row.status === "NOT_EVALUATED" && row.basis.includes("NODES_ADMITTED")) {
      const admitted = nodes.filter((node) => row.refs.includes(node.node_key) && node.run_id !== null && node.link_kind === "NEW");
      if (admitted.length === 0) return row;
      const issues = new Map<string, string[]>();
      let unreadable = false;
      let completed = 0;
      for (const node of admitted) {
        const status = facts.statuses.get(node.run_id as string);
        if (status === undefined) { unreadable = true; continue; }
        const issue = NATIVE_ISSUE_OF[status];
        if (issue) issues.set(issue, [...(issues.get(issue) ?? []), node.node_key]);
        else if (status === "COMPLETED") completed += 1;
      }
      if (issues.size > 0) {
        return { check: "EXECUTION", status: "ISSUE", basis: [...issues.keys(), "RUN_LIBRARY_STATUS"].slice(0, 4), refs: [...issues.values()].flat().slice(0, 8) };
      }
      if (unreadable) return row;
      return completed === admitted.length
        ? refusalRefinement(admitted, facts) ?? { check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS"], refs: admitted.map((node) => node.node_key).slice(0, 8) }
        : { check: "EXECUTION", status: "NOT_EVALUATED", basis: ["NATIVE_RUNS_IN_PROGRESS", "RUN_LIBRARY_STATUS"], refs: admitted.map((node) => node.node_key).slice(0, 8) };
    }
    if (row.check === "EVIDENCE" && (row.basis.includes("EVIDENCE_NOT_READ") || row.basis.includes("EVIDENCE_PENDING")) && readout.scope.run_ids.length > 0) {
      const ready = readout.scope.run_ids.every((runId) => {
        const live = facts.evidence.get(runId);
        return live !== undefined && live.state === "AVAILABLE" && live.readiness === "COMPLETE";
      });
      return ready && !row.basis.includes("EVIDENCE_READY_AT_AUTHORITY") ? { ...row, basis: [...row.basis, "EVIDENCE_READY_AT_AUTHORITY"].slice(0, 4) } : row;
    }
    return row;
  });
  return { ...readout, diagnosis };
}
