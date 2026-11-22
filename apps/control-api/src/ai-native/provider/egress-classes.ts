/**
 * S8-B1 · egress data classes of what a model turn may send (DX-238).
 *
 * Context blocks are classed by block kind and ref prefix: trusted policy,
 * runtime references and approved skills are PLATFORM_INSTRUCTIONS; the
 * pinned manifest (`context_manifest:`) and a compaction working state
 * (`compaction:`) are WORKSPACE_REFERENCE; the current task (`current_task`)
 * is CONVERSATION. A block that fits none of these is unknown and refused
 * (most restrictive). Every tool of `AI_NATIVE_TOOL_CATALOG` has exactly one
 * class: the class of the output it returns to the provider (a test fails
 * when a catalog tool has none; an unknown name at runtime is refused
 * `EGRESS_CLASS_UNKNOWN`).
 *
 * What this never does: read content, resolve a ref, or relax a class for a
 * tool (a tool that may return source text is SOURCE whatever its summary).
 */

import type { AiNativeEgressClass } from "../session.contract";

/** Tool → class of the output that would leave for the provider (S8_COMMON DX-238). */
export const TOOL_EGRESS_CLASSES: Readonly<Record<string, AiNativeEgressClass>> = Object.freeze({
  "research.read_session_context": "WORKSPACE_REFERENCE",
  "research.read_evidence": "AGGREGATE_METRICS",
  "research.read_alpha": "WORKSPACE_REFERENCE",
  "research.read_capabilities": "WORKSPACE_REFERENCE",
  "research.read_run_spec": "AGGREGATE_METRICS",
  "research.list_runs": "AGGREGATE_METRICS",
  "research.read_evidence_bundle": "AGGREGATE_METRICS",
  "research.read_split": "AGGREGATE_METRICS",
  "research.read_search": "AGGREGATE_METRICS",
  "research.read_freeze": "AGGREGATE_METRICS",
  "research.read_replay": "BAR_WINDOWS",
  "research.read_series": "AGGREGATE_METRICS",
  "research.read_compare": "AGGREGATE_METRICS",
  "research.read_lineage": "WORKSPACE_REFERENCE",
  "research.read_report": "AGGREGATE_METRICS",
  "research.read_release_candidate": "AGGREGATE_METRICS",
  "research.search_lexical": "WORKSPACE_REFERENCE",
  "market.resolve_context": "WORKSPACE_REFERENCE",
  "market.read_bars": "BAR_WINDOWS",
  "market.find_episodes": "BAR_WINDOWS",
  "analysis.execute": "BAR_WINDOWS",
  "draft.read": "SOURCE",
  "draft.propose_change": "SOURCE",
  "preview.request": "BAR_WINDOWS",
  "authoring.read_validation": "SOURCE",
  "experiments.prepare": "WORKSPACE_REFERENCE",
  "experiments.read": "WORKSPACE_REFERENCE",
  "experiments.steer": "WORKSPACE_REFERENCE",
  "experiments.review_remaining": "WORKSPACE_REFERENCE",
  "reviews.submit": "WORKSPACE_REFERENCE",
  "observations.propose": "WORKSPACE_REFERENCE",
  "decisions.propose": "WORKSPACE_REFERENCE",
  "profiles.read": "PRIVATE_NOTES",
  "readouts.read": "AGGREGATE_METRICS",
  "research.read_run_progress": "AGGREGATE_METRICS", // S10-C1 (BR-27): console lines and a ≤ 24-point card curve, no bars
  "research.diagnose": "PRIVATE_NOTES", // S11-K1 (R1): stored hypothesis and rival texts of the profile (as profiles.read), ids and statuses
  "research.read_alpha_source": "SOURCE", // A3 U-R3 (BR-11): registered source text of a pinned version
});

/** The class of one catalog tool, or null for a name the table does not know. */
export function toolEgressClass(name: string): AiNativeEgressClass | null {
  return Object.prototype.hasOwnProperty.call(TOOL_EGRESS_CLASSES, name) ? TOOL_EGRESS_CLASSES[name] : null;
}

/** The class of one context block (kind + ref prefix), or null when it fits no rule. */
export function blockEgressClass(block: { kind: string; ref: string }): AiNativeEgressClass | null {
  if (block.kind === "TRUSTED_POLICY" || block.kind === "TRUSTED_RUNTIME_REFERENCE" || block.kind === "APPROVED_SKILL") return "PLATFORM_INSTRUCTIONS";
  if (block.kind === "UNTRUSTED_REFERENCE_DATA" && (block.ref.startsWith("context_manifest:") || block.ref.startsWith("compaction:"))) return "WORKSPACE_REFERENCE";
  // S11-K1 (R3): the alpha / branch context carries the owner's brief and the approved core texts: private notes.
  if (block.kind === "UNTRUSTED_REFERENCE_DATA" && block.ref.startsWith("alpha_context:v1:")) return "PRIVATE_NOTES";
  if (block.kind === "CURRENT_TASK_DATA" && block.ref === "current_task") return "CONVERSATION";
  return null;
}

/**
 * The classes of an attempt's stored context plan (`turn_attempts.context_plan`
 * with its `plan.blocks`), plus the refs no rule classes. A plan without
 * blocks yields one unknown entry, so it is refused rather than sent.
 */
export function classesOfPlan(contextPlan: unknown): { classes: AiNativeEgressClass[]; unknown: string[] } {
  const blocks = (contextPlan as { plan?: { blocks?: unknown } } | null)?.plan?.blocks;
  if (!Array.isArray(blocks) || blocks.length === 0) return { classes: [], unknown: ["<no context plan>"] };
  const classes = new Set<AiNativeEgressClass>();
  const unknown: string[] = [];
  for (const block of blocks as Array<{ kind?: unknown; ref?: unknown }>) {
    const kind = typeof block?.kind === "string" ? block.kind : "";
    const ref = typeof block?.ref === "string" ? block.ref : "";
    const name = blockEgressClass({ kind, ref });
    if (name) classes.add(name);
    else unknown.push(ref || "<unnamed block>");
  }
  return { classes: [...classes], unknown };
}
