/**
 * S7-B2 (DX-218, Q-12) · cache policy hints and prefix diagnostics, pure.
 *
 * Hints only: `cache_policy:normal_workflow` (NORMAL_WORKFLOW_ONLY) by
 * default, `cache_policy:scope_reset` (NO_REUSE) for the first attempt after
 * the tool subset lost a tool or a manifest component turned DENIED
 * (HF-V11-12, HF-V11-16); `on_cache_unavailable` stays CONTINUE_WITHIN_BUDGET
 * (HF-V11-25). `prefix_change` names the first stable category that differs
 * from the session's previous attempt, read from the stored plans only. The
 * fingerprint is a diagnostic, never a cache-hit claim (H:1139). What this
 * file never does: warm up, ping or call anything, or change the bridge
 * contract (S8 owns it).
 */

import type { ContextDeliveryBlockV1, ContextDeliveryPlanV1 } from "../bridge/contract";
import type { AiNativeAttemptContext, AiNativeContextComponentKey } from "../session.contract";

export const CACHE_POLICY_NORMAL = Object.freeze({ ref: "cache_policy:normal_workflow", reuse_intent: "NORMAL_WORKFLOW_ONLY" as const });
export const CACHE_POLICY_SCOPE_RESET = Object.freeze({ ref: "cache_policy:scope_reset", reuse_intent: "NO_REUSE" as const });

export type PrefixChange = AiNativeAttemptContext["prefix_change"];

type Category = Exclude<PrefixChange, "FIRST_ATTEMPT" | "NONE">;

/** The stable category a block belongs to (stable-first order of the categories below). */
function categoryOf(block: ContextDeliveryBlockV1): Category | null {
  if (block.stability === "DYNAMIC") return null;
  if (block.kind === "TRUSTED_POLICY") return "POLICY_PACK";
  if (block.kind === "TRUSTED_RUNTIME_REFERENCE") return block.ref.startsWith("runtime:") ? "SKILLS" : "TOOL_SUBSET";
  if (block.kind === "APPROVED_SKILL") return "SKILLS";
  if (block.kind === "UNTRUSTED_REFERENCE_DATA") return block.ref.startsWith("compaction:") ? "COMPACTION" : "REFERENCE_DATA";
  return null;
}

const CATEGORY_ORDER: readonly Category[] = ["POLICY_PACK", "TOOL_SUBSET", "SKILLS", "REFERENCE_DATA", "COMPACTION"];

function signature(plan: Pick<ContextDeliveryPlanV1, "blocks">, category: Category): string {
  return plan.blocks.filter((block) => categoryOf(block) === category).map((block) => `${block.ref}\u0000${block.digest ?? ""}`).join("\n");
}

/** DX-218: FIRST_ATTEMPT without a previous plan, NONE for an equal fingerprint, else the first differing category. */
export function prefixChange(
  previous: { plan: Pick<ContextDeliveryPlanV1, "blocks"> | null; fingerprint: string | null } | null,
  current: { plan: Pick<ContextDeliveryPlanV1, "blocks">; fingerprint: string },
): PrefixChange {
  if (!previous || !previous.plan || !Array.isArray(previous.plan.blocks)) return "FIRST_ATTEMPT";
  if (previous.fingerprint === current.fingerprint) return "NONE";
  for (const category of CATEGORY_ORDER) {
    if (signature(previous.plan, category) !== signature(current.plan, category)) return category;
  }
  return "NONE";
}

/** DX-218: NO_REUSE right after a lost tool or a newly DENIED component, otherwise the normal workflow hint. */
export function cachePolicyFor(input: {
  previousToolNames: readonly string[] | null;
  currentToolNames: readonly string[];
  previousDenied: readonly AiNativeContextComponentKey[] | null;
  currentDenied: readonly AiNativeContextComponentKey[];
  hasPreviousAttempt: boolean;
}): { ref: string; reuse_intent: "NORMAL_WORKFLOW_ONLY" | "NO_REUSE"; reason: "NONE" | "TOOL_LOST" | "COMPONENT_DENIED" } {
  if (!input.hasPreviousAttempt) return { ...CACHE_POLICY_NORMAL, reason: "NONE" };
  if (input.previousToolNames !== null && input.previousToolNames.some((name) => !input.currentToolNames.includes(name))) {
    return { ...CACHE_POLICY_SCOPE_RESET, reason: "TOOL_LOST" };
  }
  // A plan without a recorded denied list (ANX-01) counts as having had none: a DENIED component now resets conservatively.
  const before = new Set(input.previousDenied ?? []);
  if (input.currentDenied.some((key) => !before.has(key))) return { ...CACHE_POLICY_SCOPE_RESET, reason: "COMPONENT_DENIED" };
  return { ...CACHE_POLICY_NORMAL, reason: "NONE" };
}
