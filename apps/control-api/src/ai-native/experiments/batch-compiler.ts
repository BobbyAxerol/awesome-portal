/**
 * S6-B1 · the batch compiler as pure functions (S6_COMMON DX-166…DX-170,
 * DX-175, DX-176; guide G:887-905). The compile service reads the upstream
 * facts once per distinct source and checks declared reuse on the user's
 * route; everything here is pure and tested.
 *
 * Full compile: nodes = configs × window sets (config-major), each node one
 * p17 run of one trial whose requested spec comes from the S5 builder
 * (`compileProbePlan` over the config's source facts, the shared data and
 * seed, the config's pins and the window set) → digests → declared reuse
 * (REUSE nodes are VERIFIED or the plan stays INCOMPLETE; a near match is
 * never reuse) → deliberate reruns (a node whose digest equals a run already
 * linked in this experiment) → READY iff every source is registered and
 * enabled, every node parses, every REUSE node is VERIFIED, no comparison is
 * INSUFFICIENT_BINDING and at least one node is EXECUTE.
 *
 * Copy path (steer, remaining): the new revision copies the parent's
 * compiled nodes, no upstream read. A node whose command was sent (or
 * natively refused) is CARRIED with the same command key and never executed
 * again (G:962, UXB-T049); REUSE is copied; not-started nodes are the
 * candidates the steer or remaining selection works on. Cheapest = the
 * smallest total window span of the node's requested spec, ties by order
 * (`CHEAPEST_BY_WINDOW_SPAN`, [SUY RA]).
 *
 * Digest (DX-168): `ai_native.experiment-plan.v2` over experiment, plan
 * revision, protocol, nodes (key, disposition, operation, requested spec
 * digest, profile, order, reused run, carried command), stop policy and
 * budget; labels and presentation never enter it (UXB-T033).
 *
 * What it never does: preflight, invent a window, fee or seed, call a
 * CONFOUNDED comparison comparable, turn a near-match into reuse, give a
 * CARRIED node a new command, or read a Portal user.
 */

import type { ResearchRequestedSpec } from "../../research/preflight.contract";
import { sha256Digest } from "../context/canonical";
import type { AiNativeSourceRef } from "../drafts/drafts.contract";
import type { AiNativeCommandState } from "../session.contract";
import { compareToBaseline, compileProbePlan, pinValue, probeWindowIssues, type CompileFacts } from "./compiler"; // S11-C4: probeWindowIssues
import {
  AI_NATIVE_PROBE_PROFILE_ID,
  type AiNativeBatchComparison,
  type AiNativeBatchDeriveMode,
  type AiNativeBatchSpec,
  type AiNativeNodeDisposition,
  type AiNativePlanBudget,
  type AiNativePlanMissing,
  type AiNativePlanNodeOperation,
  type AiNativePlanRefusal,
  type AiNativeProbeSpec,
  type AiNativeReuseOutcome,
  type AiNativeStopPolicy,
} from "./experiments.contract";

export const BATCH_STOP_POLICY: AiNativeStopPolicy = Object.freeze({
  kind: "FINITE_NODE_SET",
  stop_new_dispatch_on: "GRANT_EXPIRED_REVOKED_OR_BUDGET_EXHAUSTED",
  on_node_failure: "PAUSE_FOR_REVIEW",
  on_reuse_unavailable: "PAUSE_FOR_REVIEW",
  automatic_new_experiment: false,
});

/** Interpretation limits (wording [SUY RA]; D-8, UXB-T050). */
export const REUSE_INTERPRETATION_LIMIT = "reuse basis · requested spec digest · snapshot not re-resolved";
export const DELIBERATE_RERUN_LIMIT = "deliberate rerun · not an independent sample";
export const ONE_TRIAL_LIMIT = "one trial per node: no fold or seed variance is measured";

/** Our own gates (nothing sent): a node settled by one of these is re-plannable (DX-176, Q-15). */
export const OWN_GATE_REASONS: ReadonlySet<string> = new Set(["APPROVAL_EXPIRED", "APPROVAL_REVOKED", "DISPATCH_PAUSED", "PLAN_SUPERSEDED"]);

/** One node of a compiled (or derived) batch revision, before ids. */
export interface BatchNode {
  node_key: string;
  config_key: string;
  window_key: string;
  disposition: AiNativeNodeDisposition;
  operation: AiNativePlanNodeOperation;
  dispatch_order: number;
  requested_spec: ResearchRequestedSpec;
  requested_spec_digest: string;
  node_manifest_digest: string;
  reuse_run_id: string | null;
  carried_from_node_id: string | null;
  /** The command a CARRIED node keeps (in the digest; never a new command). */
  carried_command_id: string | null;
  skip_reason: string | null;
  deliberate_rerun_of_run_id: string | null;
}

/** A declared reuse check result (the compile service performs it, DX-170). */
export interface ReuseCheck {
  node_key: string;
  run_id: string;
  outcome: AiNativeReuseOutcome;
}

export interface CompiledBatch {
  compilation_status: "INCOMPLETE" | "READY_TO_APPROVE";
  nodes: BatchNode[];
  missing: AiNativePlanMissing[];
  refusals: AiNativePlanRefusal[];
  budget: AiNativePlanBudget;
  manifest: Record<string, unknown> | null;
  execution_manifest_digest: string | null;
}

const path = (...segments: Array<string | number>) => segments.map(String).map((item) => item.slice(0, 64)).slice(0, 12);

function dedupe<T>(rows: readonly T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const value = key(row);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

/** One key per distinct source (the compile service reads facts once per key). */
export function sourceKey(source: AiNativeSourceRef): string {
  return source.kind === "REGISTERED_ALPHA_VERSION"
    ? `A|${source.alpha_id}|${source.alpha_version_id}|${source.digest}`
    : `W|${source.draft_id}|${source.revision_id}|${source.digest}`;
}

/** DX-166: configs × window sets, config-major, with the spec's dispatch order first (then the rest in that order). */
export function batchNodeKeys(spec: Pick<AiNativeBatchSpec, "configs" | "window_sets" | "dispatch_order">): Array<{ node_key: string; config_key: string; window_key: string; order: number }> {
  const all = spec.configs.flatMap((config) => spec.window_sets.map((window) => ({ node_key: `${config.config_key}.${window.window_key}`, config_key: config.config_key,
    window_key: window.window_key })));
  const first = (spec.dispatch_order ?? []).filter((key) => all.some((node) => node.node_key === key));
  const ordered = [...first.map((key) => all.find((node) => node.node_key === key)!), ...all.filter((node) => !first.includes(node.node_key))];
  return ordered.map((node, index) => ({ ...node, order: index + 1 }));
}

/** The probe spec the S5 builder compiles for one node (shared data and seed; the config's source and pins; the window set). */
export function nodeProbeSpec(spec: AiNativeBatchSpec, configKey: string, windowKey: string): AiNativeProbeSpec {
  const config = spec.configs.find((row) => row.config_key === configKey)!;
  const window = spec.window_sets.find((row) => row.window_key === windowKey)!;
  return { source: config.source, data: spec.data, windows: window.windows, pins: config.pins, random_seed: spec.random_seed, baseline_run_id: null };
}

/** DX-167: the node's compute identity (the S5 probe node keeps its exact S5 digest). */
export function batchNodeManifestDigest(nodeKey: string, operation: AiNativePlanNodeOperation, requestedSpecDigest: string): string {
  return sha256Digest({ schema_version: "ai_native.experiment-node.v1", node_key: nodeKey, operation, profile_id: AI_NATIVE_PROBE_PROFILE_ID, requested_spec_digest: requestedSpecDigest });
}

/** DX-168: the canonical object the v2 execution manifest digest covers (nodes in dispatch order; never a label). */
export function batchExecutionManifest(input: { experimentId: string; planRevisionId: string; nodes: readonly BatchNode[]; budget: AiNativePlanBudget }): Record<string, unknown> {
  return {
    schema_version: "ai_native.experiment-plan.v2",
    experiment_id: input.experimentId,
    plan_revision_id: input.planRevisionId,
    protocol: { kind: "FIXED_WINDOW_BATCH" },
    nodes: [...input.nodes].sort((l, r) => l.dispatch_order - r.dispatch_order).map((node) => ({
      node_key: node.node_key,
      disposition: node.disposition,
      operation: node.operation,
      requested_spec_digest: node.requested_spec_digest,
      profile_id: AI_NATIVE_PROBE_PROFILE_ID,
      dispatch_order: node.dispatch_order,
      reuse_run_id: node.reuse_run_id,
      carried_command_id: node.carried_command_id,
    })),
    stop_policy: BATCH_STOP_POLICY,
    budget: input.budget,
  };
}

export function batchBudget(nodes: readonly Pick<BatchNode, "disposition">[]): AiNativePlanBudget {
  return {
    new_runs: nodes.filter((node) => node.disposition === "EXECUTE").length,
    reused_runs: nodes.filter((node) => node.disposition === "REUSE").length,
    max_trials: 1,
    profile_id: AI_NATIVE_PROBE_PROFILE_ID,
  };
}

/** Where a probe-level missing path belongs in a batch: shared input, the config, or the node. */
/** S11-C4 (B5-F15-01): a BR-71 window issue of the node's probe (its window set already carries it). */
function isWindowIssue(row: AiNativePlanMissing): boolean {
  return row.field_path[0] === "windows" && row.reason_code.startsWith("PROBE_WINDOW");
}

function batchPath(field: string[], configKey: string, nodeKey: string): string[] {
  const head = field[0] ?? "requested_spec";
  if (head === "data" || head === "random_seed" || head === "client") return path(...field);
  if (head === "source" || head === "parameter_space_overrides" || head === "profile_id" || head === "alpha_binding") return path("configs", configKey, ...field);
  return path("nodes", nodeKey, ...field);
}

/**
 * Step 1 of a full compile (DX-168): one requested spec per node through the
 * S5 builder over the facts of its config's source. Nodes that do not build
 * are absent (their issues are in `missing` with the node path).
 */
export function buildBatchNodes(input: { spec: AiNativeBatchSpec; factsBySource: ReadonlyMap<string, CompileFacts>; experimentId: string; planRevisionId: string })
  : { nodes: BatchNode[]; missing: AiNativePlanMissing[]; refusals: AiNativePlanRefusal[] } {
  const missing: AiNativePlanMissing[] = [];
  const refusals: AiNativePlanRefusal[] = [];
  const nodes: BatchNode[] = [];
  const reused = new Map(input.spec.reuse.map((row) => [row.node_key, row.run_id]));
  // S11-C4 (B5-F15-01, BR-71 for batches): each window set once, under its own path, whether or not the source facts were read.
  for (const windowSet of input.spec.window_sets) {
    for (const row of probeWindowIssues(windowSet.windows)) missing.push({ field_path: path("window_sets", windowSet.window_key, ...row.field_path), reason_code: row.reason_code });
  }
  for (const key of batchNodeKeys(input.spec)) {
    const config = input.spec.configs.find((row) => row.config_key === key.config_key)!;
    const facts = input.factsBySource.get(sourceKey(config.source));
    if (!facts) {
      missing.push({ field_path: path("configs", key.config_key, "source"), reason_code: "SOURCE_FACTS_NOT_READ" });
      continue;
    }
    const compiled = compileProbePlan({ experimentId: input.experimentId, planRevisionId: input.planRevisionId, spec: nodeProbeSpec(input.spec, key.config_key, key.window_key), facts });
    for (const row of compiled.missing) {
      if (isWindowIssue(row)) continue; // S11-C4 (B5-F15-01): already named once under window_sets.<key>
      missing.push({ field_path: batchPath(row.field_path, key.config_key, key.node_key), reason_code: row.reason_code });
    }
    for (const row of compiled.refusals) refusals.push({ reason_code: row.reason_code, field_path: path("configs", key.config_key, ...row.field_path) });
    if (!compiled.requested_spec || !compiled.requested_spec_digest) continue;
    const runId = reused.get(key.node_key) ?? null;
    const operation: AiNativePlanNodeOperation = runId ? "REUSE_RUN" : "NEW_QUANTBT_RUN";
    nodes.push({
      node_key: key.node_key, config_key: key.config_key, window_key: key.window_key, disposition: runId ? "REUSE" : "EXECUTE", operation, dispatch_order: key.order,
      requested_spec: compiled.requested_spec, requested_spec_digest: compiled.requested_spec_digest,
      node_manifest_digest: batchNodeManifestDigest(key.node_key, operation, compiled.requested_spec_digest),
      reuse_run_id: runId, carried_from_node_id: null, carried_command_id: null, skip_reason: null, deliberate_rerun_of_run_id: null,
    });
  }
  return { nodes, missing, refusals };
}

const REUSE_REASON: Record<Exclude<AiNativeReuseOutcome, "VERIFIED">, string> = {
  NOT_EXACT: "REUSE_NOT_EXACT",
  NOT_COMPLETED: "REUSE_RUN_NOT_COMPLETED",
  NOT_READABLE: "REUSE_RUN_NOT_READABLE",
  NOT_VERIFIED_FIXTURE: "NOT_VERIFIED_FIXTURE",
};

export function reuseReason(outcome: AiNativeReuseOutcome | null): string | null {
  if (outcome === null) return "REUSE_RUN_NOT_READABLE";
  return outcome === "VERIFIED" ? null : REUSE_REASON[outcome];
}

/**
 * Step 2 (full compile and copy path): reuse outcomes, deliberate reruns,
 * comparisons, status, budget and the v2 manifest. `expectedNodeCount` is the
 * size of configs × window sets (a node that did not build keeps the plan
 * INCOMPLETE through its missing paths).
 */
export function finalizeBatchPlan(input: {
  experimentId: string;
  planRevisionId: string;
  spec: AiNativeBatchSpec;
  nodes: BatchNode[];
  missing: AiNativePlanMissing[];
  refusals: AiNativePlanRefusal[];
  reuse: readonly ReuseCheck[];
  linkedRuns: ReadonlyArray<{ requested_spec_digest: string; run_id: string }>;
}): CompiledBatch {
  const missing = [...input.missing];
  const nodes = input.nodes.map((node) => {
    if (node.disposition !== "EXECUTE") return node;
    const rerun = input.linkedRuns.find((row) => row.requested_spec_digest === node.requested_spec_digest);
    return rerun ? { ...node, deliberate_rerun_of_run_id: rerun.run_id } : node;
  });
  for (const node of nodes.filter((row) => row.disposition === "REUSE")) {
    const check = input.reuse.find((row) => row.node_key === node.node_key && row.run_id === node.reuse_run_id) ?? null;
    const reason = reuseReason(check?.outcome ?? null);
    if (reason) missing.push({ field_path: path("nodes", node.node_key, "reuse"), reason_code: reason });
  }
  if (!nodes.some((node) => node.disposition === "EXECUTE")) missing.push({ field_path: path("nodes"), reason_code: "BATCH_NO_EXECUTE_NODE" });
  for (const comparison of batchComparisons(input.spec, nodes) ?? []) {
    if (comparison.comparability.status === "INSUFFICIENT_BINDING") {
      missing.push({ field_path: path("comparisons", comparison.window_key, comparison.candidate_node_key), reason_code: "COMPARISON_INSUFFICIENT_BINDING" });
    }
  }
  const budget = batchBudget(nodes);
  const cleanMissing = dedupe(missing, (row) => `${row.field_path.join(".")}|${row.reason_code}`).slice(0, 32);
  const cleanRefusals = dedupe(input.refusals, (row) => `${row.field_path.join(".")}|${row.reason_code}`).slice(0, 32);
  const ready = cleanMissing.length === 0 && cleanRefusals.length === 0 && nodes.length > 0;
  const manifest = ready ? batchExecutionManifest({ experimentId: input.experimentId, planRevisionId: input.planRevisionId, nodes, budget }) : null;
  return {
    compilation_status: ready ? "READY_TO_APPROVE" : "INCOMPLETE",
    nodes,
    missing: cleanMissing,
    refusals: cleanRefusals,
    budget,
    manifest,
    execution_manifest_digest: manifest ? sha256Digest(manifest) : null,
  };
}

/**
 * DX-169: per window set, each candidate config's node against the baseline
 * config's node, field by field; the source and the candidate's declared
 * pins are the intended differences, anything else is CONFOUNDED; a node
 * that is absent is INSUFFICIENT_BINDING. Null without a baseline or with a
 * single config.
 */
export function batchComparisons(spec: Pick<AiNativeBatchSpec, "configs" | "window_sets" | "baseline_config_key">,
  nodes: ReadonlyArray<Pick<BatchNode, "node_key" | "requested_spec">>): AiNativeBatchComparison[] | null {
  const baseline = spec.baseline_config_key;
  if (baseline === null || spec.configs.length < 2) return null;
  const out: AiNativeBatchComparison[] = [];
  for (const window of spec.window_sets) {
    const baseKey = `${baseline}.${window.window_key}`;
    const base = nodes.find((node) => node.node_key === baseKey) ?? null;
    for (const config of spec.configs.filter((row) => row.config_key !== baseline)) {
      const candidateKey = `${config.config_key}.${window.window_key}`;
      const candidate = nodes.find((node) => node.node_key === candidateKey) ?? null;
      const probe = { source: config.source, data: null, windows: null, pins: config.pins, random_seed: null, baseline_run_id: baseKey } as unknown as AiNativeProbeSpec;
      const compared = compareToBaseline(candidate ? candidate.requested_spec as unknown as Record<string, unknown> : null, probe,
        base ? { kind: "READ", run_id: baseKey, requested_spec: base.requested_spec as unknown as Record<string, unknown>, requested_spec_digest: "", alpha_version_id: null }
          : { kind: "NOT_READABLE", run_id: baseKey, reason_code: "BASELINE_NODE_NOT_COMPILED" });
      const { baseline_run_id: _ignored, ...comparability } = compared;
      out.push({ window_key: window.window_key, baseline_node_key: baseKey, candidate_node_key: candidateKey,
        comparability: { ...comparability, interpretation_limits: [ONE_TRIAL_LIMIT, ...comparability.interpretation_limits.slice(1)].slice(0, 8) } });
    }
  }
  return out.slice(0, 6);
}

/** The interpretation limits a batch revision states (presentation, never in a digest). */
export function batchInterpretationLimits(nodes: ReadonlyArray<Pick<BatchNode, "disposition" | "deliberate_rerun_of_run_id">>): string[] {
  const limits = [ONE_TRIAL_LIMIT];
  if (nodes.some((node) => node.disposition === "REUSE")) limits.push(REUSE_INTERPRETATION_LIMIT);
  if (nodes.some((node) => node.deliberate_rerun_of_run_id !== null)) limits.push(DELIBERATE_RERUN_LIMIT);
  return limits;
}

// ----------------------------------------------------------------- copy path (DX-175, DX-176)

/** A compiled parent node and its command (effective state, sent flag), as the service read them. */
export interface ParentNodeFacts {
  node: {
    node_id: string; node_key: string; config_key: string | null; window_key: string | null; disposition: AiNativeNodeDisposition; operation: AiNativePlanNodeOperation;
    dispatch_order: number; requested_spec: Record<string, unknown>; requested_spec_digest: string; node_manifest_digest: string; reuse_run_id: string | null;
    carried_from_node_id: string | null; carried_from_command_id?: string | null; skip_reason: string | null; deliberate_rerun_of_run_id: string | null;
  };
  command: { command_id: string; state: AiNativeCommandState; reason_code: string | null; sent: boolean } | null;
}

export type DeriveRefusal = { refusal: "NOT_APPLICABLE" | "SELECTION_INVALID"; detail: string };

type Classified = { facts: ParentNodeFacts; kind: "REUSE" | "CARRIED" | "CANDIDATE" | "SKIPPED"; origin: { node_id: string; command_id: string } | null };

/** DX-176, Q-15: sent or natively refused → CARRIED; never sent (or settled by our own gate with nothing sent) → a candidate. */
export function classifyParentNode(facts: ParentNodeFacts): Classified {
  const { node, command } = facts;
  if (node.disposition === "REUSE") return { facts, kind: "REUSE", origin: null };
  if (node.disposition === "CARRIED") {
    return node.carried_from_node_id && node.carried_from_command_id
      ? { facts, kind: "CARRIED", origin: { node_id: node.carried_from_node_id, command_id: node.carried_from_command_id } }
      : { facts, kind: "SKIPPED", origin: null };
  }
  if (node.disposition === "SKIPPED") return { facts, kind: node.skip_reason === "STEER_DEFERRED" ? "CANDIDATE" : "SKIPPED", origin: null };
  if (!command) return { facts, kind: "CANDIDATE", origin: null };
  const notStarted = !command.sent && (command.state === "READY" || command.state === "WAITING_RESOURCE"
    || (command.state === "FAILED_BEFORE_ADMISSION" && command.reason_code !== null && OWN_GATE_REASONS.has(command.reason_code)));
  return notStarted ? { facts, kind: "CANDIDATE", origin: null } : { facts, kind: "CARRIED", origin: { node_id: node.node_id, command_id: command.command_id } };
}

/** DX-175 [SUY RA]: total window span (ms) of a requested spec, or null when a window does not parse. */
export function windowSpanMs(requestedSpec: Record<string, unknown>): number | null {
  const windows = requestedSpec.windows as Record<string, { start?: unknown; end_exclusive?: unknown }> | undefined;
  if (!windows || typeof windows !== "object") return null;
  let total = 0;
  for (const name of ["is", "oos", "holdout"]) {
    const window = windows[name];
    const start = typeof window?.start === "string" ? Date.parse(window.start) : Number.NaN;
    const end = typeof window?.end_exclusive === "string" ? Date.parse(window.end_exclusive) : Number.NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    total += end - start;
  }
  return total;
}

/**
 * DX-175 / DX-176: the nodes of a derived revision. Candidates are the
 * parent's not-started nodes; ONLY / CHEAPEST_ONLY / REMAINING-with-keys keep
 * the selection EXECUTE and skip the other candidates (`STEER_DEFERRED`);
 * FIRST / CHEAPEST_FIRST reorder. Order: EXECUTE nodes (selection first),
 * then everything else in the parent's order.
 */
export function deriveBatchNodes(parent: readonly ParentNodeFacts[], derive: { mode: AiNativeBatchDeriveMode; node_keys: string[] | null })
  : { nodes: BatchNode[]; selected: string[] } | DeriveRefusal {
  const classified = [...parent].sort((l, r) => l.node.dispatch_order - r.node.dispatch_order).map(classifyParentNode);
  const candidates = classified.filter((row) => row.kind === "CANDIDATE");
  const candidateKeys = candidates.map((row) => row.facts.node.node_key);
  if (candidates.length === 0) {
    return { refusal: "NOT_APPLICABLE", detail: derive.mode === "REMAINING" ? "nothing is left to run in this plan" : "no node of this plan is still to run" };
  }
  let selected: string[];
  let skipOthers: boolean;
  switch (derive.mode) {
    case "STEER_CHEAPEST_ONLY":
    case "STEER_CHEAPEST_FIRST": {
      const spans = candidates.map((row) => ({ key: row.facts.node.node_key, span: windowSpanMs(row.facts.node.requested_spec) }));
      if (spans.some((row) => row.span === null)) return { refusal: "SELECTION_INVALID", detail: "the cheapest node cannot be determined from the window spans; pick node keys" };
      const cheapest = spans.reduce((best, row) => (row.span! < best.span! ? row : best));
      selected = [cheapest.key];
      skipOthers = derive.mode === "STEER_CHEAPEST_ONLY";
      break;
    }
    case "STEER_ONLY":
    case "STEER_FIRST":
    case "REMAINING": {
      const keys = derive.node_keys;
      if (keys === null) {
        if (derive.mode !== "REMAINING") return { refusal: "SELECTION_INVALID", detail: "name the node keys to steer" };
        selected = candidateKeys;
        skipOthers = false;
      } else {
        const bad = keys.filter((key) => !candidateKeys.includes(key));
        if (bad.length > 0 || new Set(keys).size !== keys.length) {
          return { refusal: "SELECTION_INVALID", detail: `not a node still to run: ${bad.join(", ").slice(0, 160) || "a key repeats"}` };
        }
        selected = keys;
        skipOthers = derive.mode !== "STEER_FIRST";
      }
      break;
    }
  }
  const executeKeys = skipOthers ? selected : [...selected, ...candidateKeys.filter((key) => !selected.includes(key))];
  const executeNodes = executeKeys.map((key) => classified.find((row) => row.facts.node.node_key === key)!);
  const rest = classified.filter((row) => !executeKeys.includes(row.facts.node.node_key));
  const nodes = [...executeNodes, ...rest].map((row, index): BatchNode => {
    const node = row.facts.node;
    const base = {
      node_key: node.node_key, config_key: node.config_key ?? "", window_key: node.window_key ?? "", operation: node.operation, dispatch_order: index + 1,
      requested_spec: node.requested_spec as unknown as ResearchRequestedSpec, requested_spec_digest: node.requested_spec_digest, node_manifest_digest: node.node_manifest_digest,
      reuse_run_id: null as string | null, carried_from_node_id: null as string | null, carried_command_id: null as string | null, skip_reason: null as string | null,
      deliberate_rerun_of_run_id: null as string | null,
    };
    if (executeKeys.includes(node.node_key)) {
      return { ...base, disposition: "EXECUTE", operation: "NEW_QUANTBT_RUN", node_manifest_digest: batchNodeManifestDigest(node.node_key, "NEW_QUANTBT_RUN", node.requested_spec_digest),
        deliberate_rerun_of_run_id: node.deliberate_rerun_of_run_id };
    }
    if (row.kind === "REUSE") return { ...base, disposition: "REUSE", reuse_run_id: node.reuse_run_id };
    if (row.kind === "CARRIED" && row.origin) {
      return { ...base, disposition: "CARRIED", operation: "NEW_QUANTBT_RUN", carried_from_node_id: row.origin.node_id, carried_command_id: row.origin.command_id };
    }
    return { ...base, disposition: "SKIPPED", operation: "NEW_QUANTBT_RUN", skip_reason: row.kind === "SKIPPED" ? (node.skip_reason ?? "STEER_DEFERRED") : "STEER_DEFERRED",
      node_manifest_digest: batchNodeManifestDigest(node.node_key, "NEW_QUANTBT_RUN", node.requested_spec_digest) };
  });
  return { nodes, selected };
}

/** DX-175: the derive mode of a steer request. */
export function steerMode(kind: "CHEAPEST_ONLY" | "CHEAPEST_FIRST" | "ONLY" | "FIRST"): AiNativeBatchDeriveMode {
  return ({ CHEAPEST_ONLY: "STEER_CHEAPEST_ONLY", CHEAPEST_FIRST: "STEER_CHEAPEST_FIRST", ONLY: "STEER_ONLY", FIRST: "STEER_FIRST" } as const)[kind];
}

// ----------------------------------------------------------------- plan card (DX-185)

/**
 * The `EXPERIMENT_PLAN` card lines of a batch revision: what stays fixed
 * (data, seed, sources, window sets), what differs (pins per config,
 * declared reuse, the derivation), and what would run. Presentation only:
 * no metric, no href, never a digest input.
 */
export function batchPlanCardLines(spec: AiNativeBatchSpec, status: "DRAFT" | "INCOMPLETE" | "READY_TO_APPROVE", budget: Pick<AiNativePlanBudget, "new_runs" | "reused_runs">)
  : { keeps: string[]; changes: string[]; will_run: string } {
  const keeps: string[] = [];
  const changes: string[] = [];
  if (spec.data) keeps.push(`data ${spec.data.dataset_id} · ${spec.data.symbol} · ${spec.data.timeframe}`);
  if (spec.random_seed !== null) keeps.push(`seed ${spec.random_seed}`);
  for (const config of spec.configs) {
    const source = config.source.kind === "REGISTERED_ALPHA_VERSION" ? config.source.alpha_version_id : `${config.source.revision_id} · not registered yet`;
    keeps.push(`config ${config.config_key} · source ${source}`.slice(0, 200));
  }
  for (const window of spec.window_sets) keeps.push(`window ${window.window_key} · ${window.windows.is.start} → ${window.windows.holdout.end_exclusive}`.slice(0, 200));
  for (const config of spec.configs) {
    for (const name of Object.keys(config.pins).sort()) changes.push(`config ${config.config_key} · pin ${name} = ${String(pinValue(config.pins[name]))}`.slice(0, 200));
  }
  if (spec.baseline_config_key !== null) changes.push(`compare each config with ${spec.baseline_config_key} per window`);
  for (const row of spec.reuse) changes.push(`reuse ${row.node_key} ← ${row.run_id} · exact requested spec only`.slice(0, 200));
  if (spec.derive_from) changes.push(`${spec.derive_from.mode.toLowerCase().replace(/_/g, " ")} of ${spec.derive_from.plan_revision_id}${spec.derive_from.node_keys ? ` · ${spec.derive_from.node_keys.join(", ")}` : ""}`.slice(0, 200));
  const will_run = status === "DRAFT"
    ? "nothing yet · Check plan compiles it on your session; approval is a separate click"
    : status === "READY_TO_APPROVE"
      ? `${budget.new_runs} new QuantBT run(s), one trial each, after your approval · ${budget.reused_runs} reused`
      : "nothing until the missing bindings are resolved";
  return { keeps: keeps.slice(0, 16), changes: changes.slice(0, 16), will_run };
}
