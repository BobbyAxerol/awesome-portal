/**
 * S11-F1 · the baseline comparability of 05 `Compare with baseline`, pure.
 *
 * Inputs are stored facts only: the head plan's compiled comparison (the
 * probe's `comparability` against its declared baseline run, or a batch's
 * per-window `comparisons` against the baseline config), the run each node
 * uses as the readout states it, and the newest persisted evidence read per
 * run.
 *
 * Per pair, five facts:
 * - WINDOW (`windows.*`, `walk_forward`, `protocol`), DATA (`data.*`),
 *   COST_MODEL (`execution_route`, `route_params`, any cost / fee axis) and
 *   REVISION (`client.engine_release_id`, `client.config_digest`: the same
 *   version string is not the same build when the digest differs, guide
 *   §12.4) from the compiled comparison: DIFFERENT when an axis of the fact is
 *   an uncontrolled difference, INTENDED when it is the declared variable,
 *   SAME when every axis matched, UNKNOWN when the comparison names none;
 * - LANE from the evidence reads of both runs.
 *
 * Status: NOT_COMPARABLE when a fact is DIFFERENT or any uncontrolled
 * difference exists (CONFOUNDED included); else INSUFFICIENT_BINDING when the
 * plan holds no comparison, a fact is UNKNOWN, a run is not linked or a run's
 * evidence is not read AVAILABLE at a published revision; else COMPARABLE.
 *
 * What it never does: compute or compare a metric, rank, read upstream, or
 * call a near match comparable.
 */

import type { AiNativeComparability } from "../experiments/experiments.contract";
import type { AiNativeReadLane, AiNativeToolCard } from "../session.contract";
import type { EventRow } from "../session.store";
import {
  AI_NATIVE_BASELINE_PAIRS_LIMIT,
  type AiNativeBaselineComparability,
  type AiNativeBaselineFact,
  type AiNativeBaselinePair,
  type AiNativeBaselineSide,
} from "./baseline.contract";

/** The newest persisted evidence read of a run, with the lane it was read on. */
export interface BaselineEvidence {
  run_id: string;
  revision: string | null;
  readiness: "COMPLETE" | "PARTIAL" | "NOT_READY" | "NOT_READABLE" | "UNAVAILABLE";
  availability_state: "AVAILABLE" | "NOT_PUBLISHED" | "PENDING_SOURCE_CALLBACK" | "LEGACY_METADATA_ONLY" | "NOT_APPLICABLE" | null;
  lane: AiNativeReadLane | null;
  read_at_utc_ms: number;
}

/** Evidence reads carried by persisted cards: an EVIDENCE card reads the historical lane; a Hub READ_RECEIPT names its lane (or none). */
export function baselineEvidenceOfEvents(events: readonly EventRow[], parseCard: (raw: unknown) => AiNativeToolCard | null): Map<string, BaselineEvidence> {
  const newest = new Map<string, BaselineEvidence>();
  const keep = (fact: BaselineEvidence) => {
    const current = newest.get(fact.run_id);
    if (!current || fact.read_at_utc_ms >= current.read_at_utc_ms) newest.set(fact.run_id, fact);
  };
  for (const event of events) {
    if (event.type !== "tool.call.completed" || event.payload.card === undefined) continue;
    const card = parseCard(event.payload.card);
    if (!card) continue;
    if (card.kind === "EVIDENCE") {
      keep({ run_id: card.run_id, revision: card.revision, readiness: card.readiness, availability_state: card.availability.state, lane: "HISTORICAL",
        read_at_utc_ms: card.read_at_utc_ms });
    } else if (card.kind === "READ_RECEIPT" && card.group === "evidence_claims" && card.ref.run_id !== undefined) {
      keep({
        run_id: card.ref.run_id,
        revision: card.ref.revision ?? null,
        readiness: card.absence ? "NOT_READY" : card.complete ? "COMPLETE" : "PARTIAL",
        availability_state: card.absence ? null : "AVAILABLE",
        lane: card.ref.lane ?? null,
        read_at_utc_ms: card.read_at_utc_ms,
      });
    }
  }
  return newest;
}

type SpecFact = "WINDOW" | "DATA" | "COST_MODEL" | "REVISION";

/** The fact a compared requested-spec axis belongs to; null for an axis outside the five (alpha binding, parameters, search settings). */
export function factOfAxis(axis: string): SpecFact | null {
  if (axis.startsWith("windows.") || axis === "walk_forward" || axis === "protocol") return "WINDOW";
  if (axis.startsWith("data.")) return "DATA";
  if (axis === "execution_route" || axis === "route_params" || /cost|fee/i.test(axis)) return "COST_MODEL";
  if (axis === "client.engine_release_id" || axis === "client.config_digest") return "REVISION";
  return null;
}

type Comparison = Pick<AiNativeComparability, "status" | "same_axes" | "intended_differences" | "uncontrolled_differences" | "missing_axes" | "interpretation_limits">;

function specFact(fact: SpecFact, comparison: Comparison | null): AiNativeBaselineFact {
  const of = (list: readonly string[]) => list.filter((axis) => factOfAxis(axis) === fact);
  const uncontrolled = comparison ? of(comparison.uncontrolled_differences) : [];
  const intended = comparison ? of(comparison.intended_differences) : [];
  const same = comparison ? of(comparison.same_axes) : [];
  const state = uncontrolled.length > 0 ? "DIFFERENT" : intended.length > 0 ? "INTENDED" : same.length > 0 ? "SAME" : "UNKNOWN";
  return { fact, state, source: "PLAN_COMPARABILITY", axes: [...uncontrolled, ...intended, ...same].slice(0, 16), candidate: null, baseline: null };
}

function laneFact(candidate: BaselineEvidence | null, baseline: BaselineEvidence | null): AiNativeBaselineFact {
  const left = candidate?.lane ?? null;
  const right = baseline?.lane ?? null;
  const state = left === null || right === null ? "UNKNOWN" : left === right ? "SAME" : "DIFFERENT";
  return { fact: "LANE", state, source: "EVIDENCE_READ", axes: ["evidence.lane"], candidate: left, baseline: right };
}

function published(evidence: BaselineEvidence | null): boolean {
  return evidence !== null && evidence.availability_state === "AVAILABLE" && evidence.revision !== null
    && (evidence.readiness === "COMPLETE" || evidence.readiness === "PARTIAL");
}

/** One pair from its comparison and its two sides (the evidence of each side already attached). */
export function baselinePair(input: { windowKey: string | null; comparison: Comparison | null; candidate: AiNativeBaselineSide; baseline: AiNativeBaselineSide }): AiNativeBaselinePair {
  const { comparison, candidate, baseline } = input;
  const facts: AiNativeBaselineFact[] = [
    laneFact(candidate.evidence, baseline.evidence),
    specFact("REVISION", comparison),
    specFact("WINDOW", comparison),
    specFact("DATA", comparison),
    specFact("COST_MODEL", comparison),
  ];
  const differing = facts.filter((fact) => fact.state === "DIFFERENT").map((fact) => fact.fact);
  const uncontrolled = comparison ? [...comparison.uncontrolled_differences].slice(0, 64) : [];
  const missing: string[] = [];
  if (comparison === null) missing.push("plan.comparability");
  else if (comparison.status === "INSUFFICIENT_BINDING") missing.push(...comparison.missing_axes.slice(0, 8));
  for (const fact of facts) if (fact.state === "UNKNOWN") missing.push(`fact.${fact.fact.toLowerCase()}`);
  for (const [side, name] of [[candidate, "candidate"], [baseline, "baseline"]] as const) {
    if (side.run_id === null) missing.push(`${name}.run_id`);
    else if (side.evidence === null) missing.push(`${name}.evidence`);
    else if (!published(side.evidence)) missing.push(`${name}.evidence_revision`);
  }
  const notComparable = differing.length > 0 || uncontrolled.length > 0;
  const status = notComparable ? "NOT_COMPARABLE" : missing.length > 0 ? "INSUFFICIENT_BINDING" : "COMPARABLE";
  return {
    status,
    window_key: input.windowKey,
    candidate,
    baseline,
    plan_comparability_status: comparison?.status ?? null,
    facts,
    differing,
    missing: status === "INSUFFICIENT_BINDING" ? [...new Set(missing)].slice(0, 16) : [],
    intended_differences: comparison ? [...comparison.intended_differences].slice(0, 64) : [],
    uncontrolled_differences: uncontrolled,
    interpretation_limits: comparison ? [...comparison.interpretation_limits].slice(0, 8) : [],
  };
}

/** The head facts the read needs (null without an experiment in scope). */
export interface BaselineHead {
  batch: boolean;
  /** The probe's declared baseline run; null without one (or for a batch). */
  probeBaselineRunId: string | null;
  /** The probe's compiled comparison against that run (null while not compiled). */
  probeComparability: Comparison | null;
  /** The batch per-window comparisons verbatim; null without a baseline config or before compile. */
  comparisons: ReadonlyArray<{ window_key: string; baseline_node_key: string; candidate_node_key: string; comparability: Comparison }> | null;
  /** True when the batch declares a baseline config (comparisons may still be null before compile). */
  baselineDeclared: boolean;
  /** The run each node uses (the readout's `ran.nodes` verbatim: linked run or verified reuse), by node key. */
  nodeRuns: ReadonlyMap<string, string | null>;
  /** The node key of the selected node (scope `node_id`), or null without a node selection. */
  selectedNodeKey: string | null;
}

export function baselineComparability(input: {
  sessionId: string;
  scope: AiNativeBaselineComparability["scope"];
  head: BaselineHead | null;
  evidence: ReadonlyMap<string, BaselineEvidence>;
  complete: boolean;
  nowUtcMs: number;
}): Omit<AiNativeBaselineComparability, "etag"> {
  const base = { schema_version: "ai_native.baseline_comparability.v1" as const, session_id: input.sessionId, scope: input.scope, values: "NOT_COMPUTED" as const,
    as_of_utc_ms: input.nowUtcMs };
  const none = (absence: "NO_EXPERIMENT" | "BASELINE_NOT_DECLARED") => ({ ...base, status: "NO_BASELINE" as const, absence, pairs: [], complete: input.complete });
  const head = input.head;
  if (!head) return none("NO_EXPERIMENT");
  const evidenceOf = (runId: string | null) => {
    const read = runId ? input.evidence.get(runId) : undefined;
    return read ? { run_id: read.run_id, revision: read.revision, readiness: read.readiness, availability_state: read.availability_state, lane: read.lane,
      read_at_utc_ms: read.read_at_utc_ms } : null;
  };
  const sideOf = (nodeKey: string | null, runId: string | null): AiNativeBaselineSide => ({ node_key: nodeKey, run_id: runId, evidence: evidenceOf(runId) });
  const runOfNode = (nodeKey: string) => head.nodeRuns.get(nodeKey) ?? null;
  const selected = head.selectedNodeKey;
  let pairs: AiNativeBaselinePair[] = [];
  let complete = input.complete;
  if (!head.batch) {
    if (head.probeBaselineRunId === null) return none("BASELINE_NOT_DECLARED");
    pairs = [baselinePair({ windowKey: null, comparison: head.probeComparability, candidate: sideOf("probe", runOfNode("probe")),
      baseline: sideOf(null, head.probeBaselineRunId) })];
  } else {
    if (!head.baselineDeclared) return none("BASELINE_NOT_DECLARED");
    const rows = (head.comparisons ?? []).filter((row) => selected === null || row.candidate_node_key === selected || row.baseline_node_key === selected);
    if (rows.length > AI_NATIVE_BASELINE_PAIRS_LIMIT) complete = false;
    pairs = rows.slice(0, AI_NATIVE_BASELINE_PAIRS_LIMIT).map((row) => baselinePair({
      windowKey: row.window_key,
      comparison: row.comparability,
      candidate: sideOf(row.candidate_node_key, runOfNode(row.candidate_node_key)),
      baseline: sideOf(row.baseline_node_key, runOfNode(row.baseline_node_key)),
    }));
    if (pairs.length === 0) {
      // Declared but not compiled yet: one typed pair without a comparison, never a silent NO_BASELINE.
      pairs = [baselinePair({ windowKey: null, comparison: null, candidate: sideOf(selected, selected ? runOfNode(selected) : null), baseline: sideOf(null, null) })];
    }
  }
  const status = pairs.some((pair) => pair.status === "NOT_COMPARABLE") ? "NOT_COMPARABLE"
    : pairs.some((pair) => pair.status === "INSUFFICIENT_BINDING") ? "INSUFFICIENT_BINDING" : "COMPARABLE";
  return { ...base, status, absence: null, pairs, complete };
}
