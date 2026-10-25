/**
 * S11-C1 (A: §4.4, §4.5) · the context ledger of one attempt and the causal
 * admission rule of context items, pure.
 *
 * The ledger is the manifest A: §4.4 asks for, recorded with the attempt's
 * plan (`context_plan.context_ledger`, never a rendered block, so no digest
 * moves): every delivered block with its source ref, trust level, scope,
 * cutoff handling, inclusion reason, token estimate and the revisions it
 * depends on; every exclusion with its reason (turns out of the retained
 * budget or covered by a checkpoint, DENIED components, the turns of the task
 * being retried, a runtime pack no admitted route names, the private working
 * state an alpha switch left behind); the pack set digest and the context
 * budget.
 *
 * `causalAdmission` is the one rule for notes, attachments, screenshots,
 * summaries and bars in a causal task (the B4 rule `t_open + interval ≤
 * cutoff` carried as `data_through_utc_ms ≤ cutoff`): past the cutoff or with
 * an unknown time an item is excluded; an ids-only item carries no data value
 * and is admitted; a retrospective scope admits with the label. In V1 the
 * compiled context carries only ids-only items of these kinds (the UI
 * selection, the COMPACTION payload); notes and attachments reach a model only
 * through gateway tools.
 *
 * What it never does: read a store, a clock or a request; include text of a
 * turn; or call an exclusion anything but its reason.
 */

import type { ContextDeliveryPlanV1 } from "../bridge/contract";
import type { AiNativeContextComponentKey, AiNativeContextRef } from "../session.contract";
import type { TaskKind } from "../session.store";
import { AI_NATIVE_CUTOFF_RULE, type EvaluationScopeMode } from "./cutoff";
import type { ComposedPackSet } from "./packs/loader";
import type { AiNativeRuntimeRoute } from "./packs/skills";
// S11-E1 (C1 leftover): the delivered context items (type only; context-items imports the admission rule from here).
import type { DeliveredContextItem } from "./context-items";
// S11-K1 (R3): the alpha / branch context block (type and ref prefix; alpha-context imports the admission rule from here).
import { ALPHA_CONTEXT_REF_PREFIX, type AlphaContextFacts } from "./alpha-context";

export const CONTEXT_LEDGER_SCHEMA_VERSION = "ai_native.context_ledger.v1";
/** The estimate budget of one compiled plan (chars / 4); over it the ledger says so (the compiler already bounds turns). */
export const AI_NATIVE_CONTEXT_BUDGET_TOKENS = 32_000;

export type ContextTrust = "TRUSTED_POLICY" | "TRUSTED_RUNTIME" | "APPROVED_SKILL" | "UNTRUSTED_DATA" | "CURRENT_TASK";
export type ContextInclusion = "CORE_POLICY" | "TASK_TOOL_SUBSET" | "RUNTIME_ROUTE" | "SKILL_SELECTED" | "SCOPE_RULE" | "PINNED_MANIFEST" | "COMPACTION" | "CURRENT_TASK"
  | /* S11-K1 (R3) */ "ALPHA_CONTEXT";
export type ContextExclusion =
  | "OUT_OF_RETAINED_BUDGET"
  | "COVERED_BY_COMPACTION"
  | "DENIED"
  | "CURRENT_TASK_RETRY"
  | "NO_ADMITTED_RUNTIME_ROUTE"
  | "ALPHA_SWITCHED_PRIVATE_STATE"
  | "PAST_CUTOFF"
  | "CUTOFF_UNKNOWN";

export interface ContextLedgerEntry {
  ref: string;
  kind: ContextDeliveryPlanV1["blocks"][number]["kind"];
  trust: ContextTrust;
  scope: "WORKSPACE" | "USER_PRIVATE";
  cutoff: "NOT_TIME_INDEXED" | "IDS_ONLY" | "SCOPE_RULE";
  inclusion: ContextInclusion;
  token_estimate: number;
  depends_on: { context_revision?: number; pack_version?: string; checkpoint_id?: string; scope_seq?: number;
    /* S11-K1 (R3): the revisions the alpha / branch context block was built from. */
    brief_seq?: number | null; core_revisions?: string[]; profile_revisions?: string[]; branch_id?: string | null };
}

export interface ContextLedgerExclusion {
  source: "TURNS" | "COMPONENT" | "RUNTIME_PACK" | "COMPACTION" | "ITEM";
  ref: string | null;
  reason: ContextExclusion;
  count: number;
}

export interface ContextLedger {
  schema_version: typeof CONTEXT_LEDGER_SCHEMA_VERSION;
  pack_set: { refs: string[]; pack_set_digest: string };
  scope: { mode: EvaluationScopeMode; scope_id: string | null; seq: number; causal: boolean; rule: typeof AI_NATIVE_CUTOFF_RULE };
  entries: ContextLedgerEntry[];
  exclusions: ContextLedgerExclusion[];
  budget: { limit_tokens: number; total_tokens: number; over_budget: boolean; method: "CHARS_DIV_4"; estimate: true;
    /* S11-K1 (audit 5.3): the versioned ref naming the budget authorities (`budget-ref.ts`); absent on a ledger built without it. */
    budget_ref?: string };
}

export interface ContextLedgerInput {
  plan: ContextDeliveryPlanV1;
  packSet: ComposedPackSet;
  contextRevision: number;
  scope: { mode: EvaluationScopeMode; scope_id: string | null; seq: number; causal: boolean };
  taskKind: TaskKind;
  route: AiNativeRuntimeRoute | null;
  retainedTurnIds: readonly string[];
  /** Turns the compiler could keep (newer than the latest checkpoint, not of the retried task). */
  candidateTurnIds: readonly string[];
  /** Turns at or before the latest checkpoint (they travel only as the COMPACTION block). */
  compactedTurnCount: number;
  compaction: { state: string; checkpoint_id: string | null; inherited_from: string | null; alpha_switched: boolean };
  deniedComponents: readonly AiNativeContextComponentKey[];
  retryTurnCount: number;
  uiSelection: boolean;
  budgetTokens?: number;
  /* S11-E1 (C1 leftover, A: §4.4): the task's context items after the causal admission rule (delivered in the current task block, refused as exclusions). */
  contextItems?: { delivered: readonly DeliveredContextItem[]; exclusions: readonly ContextLedgerExclusion[] };
  /* S11-K1 (R3, audit 5.3): the alpha / branch context facts and the texts the causal rule refused; the budget ref. */
  alphaContext?: { facts: AlphaContextFacts; exclusions: readonly ContextLedgerExclusion[] };
  budgetRef?: string;
}

/** The version a pack ref ends with (`core-policy:0.2.0`, `skill:<name>:1.0.0`). */
const versionOf = (ref: string): string | undefined => {
  const last = ref.slice(ref.lastIndexOf(":") + 1);
  return /^\d+\.\d+\.\d+$/.test(last) ? last : undefined;
};

function entryOf(block: ContextDeliveryPlanV1["blocks"][number], input: ContextLedgerInput): ContextLedgerEntry {
  const scope = block.sensitivity === "USER_PRIVATE" ? "USER_PRIVATE" : "WORKSPACE";
  const base = { ref: block.ref, kind: block.kind, scope, token_estimate: block.token_estimate ?? 0 } as const;
  switch (block.kind) {
    case "TRUSTED_POLICY":
      return { ...base, trust: "TRUSTED_POLICY", cutoff: "NOT_TIME_INDEXED", inclusion: "CORE_POLICY", depends_on: { pack_version: versionOf(block.ref) } };
    case "TRUSTED_RUNTIME_REFERENCE":
      return block.ref.startsWith("tool_catalog:")
        ? { ...base, trust: "TRUSTED_RUNTIME", cutoff: "NOT_TIME_INDEXED", inclusion: "TASK_TOOL_SUBSET", depends_on: {} }
        : { ...base, trust: "TRUSTED_RUNTIME", cutoff: "NOT_TIME_INDEXED", inclusion: "RUNTIME_ROUTE", depends_on: { pack_version: versionOf(block.ref) } };
    case "APPROVED_SKILL":
      return block.ref.startsWith("skill:evaluation_scope_")
        ? { ...base, trust: "APPROVED_SKILL", cutoff: "SCOPE_RULE", inclusion: "SCOPE_RULE", depends_on: { pack_version: versionOf(block.ref), scope_seq: input.scope.seq } }
        : { ...base, trust: "APPROVED_SKILL", cutoff: "NOT_TIME_INDEXED", inclusion: "SKILL_SELECTED", depends_on: { pack_version: versionOf(block.ref) } };
    case "UNTRUSTED_REFERENCE_DATA":
      // S11-K1 (R3): the alpha / branch context: the owner's notes and ids, under the causal rule, with the revisions it was built from.
      if (block.ref.startsWith(ALPHA_CONTEXT_REF_PREFIX)) {
        const facts = input.alphaContext?.facts;
        return { ...base, trust: "UNTRUSTED_DATA", cutoff: "SCOPE_RULE", inclusion: "ALPHA_CONTEXT", depends_on: { scope_seq: facts?.scope_seq ?? input.scope.seq,
          brief_seq: facts?.brief_seq ?? null, core_revisions: [...(facts?.core_revisions ?? [])], profile_revisions: [...(facts?.profile_revisions ?? [])],
          branch_id: facts?.branch_id ?? null } };
      }
      return block.ref.startsWith("compaction:")
        ? { ...base, trust: "UNTRUSTED_DATA", cutoff: "IDS_ONLY", inclusion: "COMPACTION", depends_on: { checkpoint_id: block.ref.slice("compaction:".length) } }
        : { ...base, trust: "UNTRUSTED_DATA", cutoff: "IDS_ONLY", inclusion: "PINNED_MANIFEST", depends_on: { context_revision: input.contextRevision } };
    default: {
      // S11-E1 (C1 leftover): a delivered content item (not an ids-only attachment) puts the block under the scope rule.
      const items = input.contextItems?.delivered ?? [];
      const cutoff = items.some((item) => item.kind !== "ATTACHMENT") ? "SCOPE_RULE" : input.uiSelection || items.length > 0 ? "IDS_ONLY" : "NOT_TIME_INDEXED";
      return { ...base, trust: "CURRENT_TASK", cutoff, inclusion: "CURRENT_TASK", depends_on: { context_revision: input.contextRevision } };
    }
  }
}

/** The ledger of one compiled plan (deterministic for the same inputs). */
export function contextLedger(input: ContextLedgerInput): ContextLedger {
  const entries = input.plan.blocks.map((block) => entryOf(block, input));
  const exclusions: ContextLedgerExclusion[] = [];
  const retained = new Set(input.retainedTurnIds);
  const outOfBudget = input.candidateTurnIds.filter((turnId) => !retained.has(turnId)).length;
  if (outOfBudget > 0) exclusions.push({ source: "TURNS", ref: input.compaction.state === "WRITTEN" ? input.compaction.checkpoint_id : null, reason: "OUT_OF_RETAINED_BUDGET", count: outOfBudget });
  if (input.compactedTurnCount > 0) exclusions.push({ source: "TURNS", ref: input.compaction.checkpoint_id, reason: "COVERED_BY_COMPACTION", count: input.compactedTurnCount });
  if (input.retryTurnCount > 0) exclusions.push({ source: "TURNS", ref: null, reason: "CURRENT_TASK_RETRY", count: input.retryTurnCount });
  for (const key of input.deniedComponents) exclusions.push({ source: "COMPONENT", ref: key, reason: "DENIED", count: 1 });
  if (input.taskKind === "AUTHORING" && input.route === null) exclusions.push({ source: "RUNTIME_PACK", ref: null, reason: "NO_ADMITTED_RUNTIME_ROUTE", count: 1 });
  if (input.compaction.alpha_switched) exclusions.push({ source: "COMPACTION", ref: input.compaction.checkpoint_id, reason: "ALPHA_SWITCHED_PRIVATE_STATE", count: 1 });
  for (const exclusion of input.contextItems?.exclusions ?? []) exclusions.push({ ...exclusion }); // S11-E1 (C1 leftover): refused context items
  for (const exclusion of input.alphaContext?.exclusions ?? []) exclusions.push({ ...exclusion }); // S11-K1 (R3): alpha context texts the causal rule refused
  const total = entries.reduce((sum, entry) => sum + entry.token_estimate, 0);
  const limit = input.budgetTokens ?? AI_NATIVE_CONTEXT_BUDGET_TOKENS;
  return {
    schema_version: CONTEXT_LEDGER_SCHEMA_VERSION,
    pack_set: { refs: [...input.packSet.refs], pack_set_digest: input.packSet.pack_set_digest },
    scope: { ...input.scope, rule: AI_NATIVE_CUTOFF_RULE },
    entries,
    exclusions,
    budget: { limit_tokens: limit, total_tokens: total, over_budget: total > limit, method: "CHARS_DIV_4", estimate: true,
      ...(input.budgetRef ? { budget_ref: input.budgetRef } : {}) }, // S11-K1 (audit 5.3)
  };
}

const ALPHA_KINDS: ReadonlySet<AiNativeContextRef["ref_kind"]> = new Set(["ALPHA", "ALPHA_VERSION"]);

/**
 * S11-C1 (A: §4.4): the work moved to another alpha when the previous binding named an alpha that the current one no
 * longer names (adding an alpha beside the old one is not a switch; a session without alpha pins never switches).
 */
export function alphaSwitched(previous: readonly AiNativeContextRef[], current: readonly AiNativeContextRef[]): boolean {
  const key = (ref: AiNativeContextRef) => `${ref.ref_kind}\u0000${ref.ref}`;
  const before = previous.filter((ref) => ALPHA_KINDS.has(ref.ref_kind)).map(key);
  if (before.length === 0) return false;
  const now = new Set(current.filter((ref) => ALPHA_KINDS.has(ref.ref_kind)).map(key));
  return before.some((item) => !now.has(item));
}

// ------------------------------------------------------------------ causal admission

export type ContextItemKind = "NOTE" | "ATTACHMENT" | "SCREENSHOT" | "SUMMARY" | "BARS";

export interface ContextItem {
  kind: ContextItemKind;
  ref: string;
  /** The latest market time the item's content depends on (a bar's close, a chart's last bar); null = not known. */
  data_through_utc_ms: number | null;
  /** True when the item carries ids only (no value read from data). */
  ids_only: boolean;
}

export type CausalAdmission =
  | { admitted: true; reason: "NOT_CAUSAL" | "RETROSPECTIVE_LABEL" | "IDS_ONLY" | "NO_CUTOFF" | "WITHIN_CUTOFF" }
  | { admitted: false; reason: "PAST_CUTOFF" | "CUTOFF_UNKNOWN" };

/**
 * One rule for every item kind (A: §4.4): in a causal task of a CAUSAL scope an item is admitted only when its data
 * closed by the cutoff (`data_through_utc_ms ≤ cutoff`, the B4 bar rule); an unknown time is excluded, never assumed.
 */
export function causalAdmission(item: ContextItem, scope: { mode: EvaluationScopeMode; causalTask: boolean; cutoffUtcMs: number | null }): CausalAdmission {
  if (scope.mode === "RETROSPECTIVE") return { admitted: true, reason: "RETROSPECTIVE_LABEL" };
  if (!scope.causalTask) return { admitted: true, reason: "NOT_CAUSAL" };
  if (item.ids_only) return { admitted: true, reason: "IDS_ONLY" };
  if (scope.cutoffUtcMs === null) return { admitted: true, reason: "NO_CUTOFF" };
  if (item.data_through_utc_ms === null) return { admitted: false, reason: "CUTOFF_UNKNOWN" };
  return item.data_through_utc_ms <= scope.cutoffUtcMs ? { admitted: true, reason: "WITHIN_CUTOFF" } : { admitted: false, reason: "PAST_CUTOFF" };
}

/** The admitted items and one exclusion row per refused item (ref + reason), in input order. */
export function admitItems<T extends ContextItem>(items: readonly T[], scope: Parameters<typeof causalAdmission>[1]): { admitted: T[]; exclusions: ContextLedgerExclusion[] } {
  const admitted: T[] = [];
  const exclusions: ContextLedgerExclusion[] = [];
  for (const item of items) {
    const verdict = causalAdmission(item, scope);
    if (verdict.admitted) admitted.push(item);
    else exclusions.push({ source: "ITEM", ref: `${item.kind}:${item.ref}`, reason: verdict.reason, count: 1 });
  }
  return { admitted, exclusions };
}
