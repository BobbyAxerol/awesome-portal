/**
 * Context compiler v0 (API_AND_TOOL §7, handoff §9.8 / §12.11).
 *
 * Builds the `ContextDeliveryPlan` of one attempt: blocks in the stable-first
 * order TRUSTED_POLICY → TRUSTED_RUNTIME_REFERENCE → APPROVED_SKILL →
 * UNTRUSTED_REFERENCE_DATA → CURRENT_TASK_DATA, a chars/4 token estimate per
 * block (flagged `estimate: true`), and `prefix_fingerprint` = sha256 of the
 * stable blocks' digests in order.
 *
 * What it never does: it never puts `now`, a request id, an attempt id or the
 * user's message into a stable block or the fingerprint; it never reads a
 * provider cache knob; it never drops an unresolved tool call into prose; and
 * the same inputs always give the same plan byte for byte.
 *
 * S7-B2 (DX-214…DX-218): context v1 adds optional inputs only — a task tool
 * catalog ref, a runtime pack block (TRUSTED_RUNTIME_REFERENCE, after the
 * tool block), a COMPACTION block (UNTRUSTED_REFERENCE_DATA, PINNED_REVISION,
 * after the manifest block), the v1 layout version and a cache policy hint.
 * Absent, the plan is the ANX-01 plan byte for byte; the stable-first order
 * and `assertStableFirst` are unchanged.
 */

import type { ContextBlockKind, ContextDeliveryBlockV1, ContextDeliveryPlanV1 } from "../bridge/contract";
import { CONTEXT_BLOCK_ORDER } from "../bridge/contract";
import type { AiNativeContextManifest, AiNativeContextRef, AiNativeEffectClass, AiNativeSessionMode } from "../session.contract";
import { canonicalJson, sha256Digest } from "./canonical";
// S11-E1 (C1 leftover): the context items a task's current block carries.
import type { DeliveredContextItem } from "./context-items";

export const PROMPT_LAYOUT_VERSION = "ai_native.prompt_layout.v0";
/** S7-B2 (DX-214): the layout of a plan compiled while `FEATURE_AI_NATIVE_CONTEXT_V1` is on. */
export const PROMPT_LAYOUT_VERSION_V1 = "ai_native.prompt_layout.v1";
/** History budget for retained turns (estimate, chars/4). */
export const DEFAULT_RETAINED_TURN_BUDGET_TOKENS = 6_000;
export const MAXIMUM_RETAINED_TURNS = 40;

export interface CompileToolEntry {
  name: string;
  effect_class: AiNativeEffectClass;
  arguments_schema_ref: string;
}

export interface CompileTurnEntry {
  turn_id: string;
  role: "USER" | "AGENT";
  text: string;
}

export interface CompileSkillEntry {
  ref: string;
  digest: string;
  chars: number;
}

export interface ContextCompileInput {
  contextManifestRef: string;
  contextRevision: number;
  manifest: AiNativeContextManifest;
  pinnedRefs: readonly AiNativeContextRef[];
  mode: AiNativeSessionMode;
  instructionPack: { ref: string; digest: string; chars: number };
  skills?: readonly CompileSkillEntry[];
  tools: readonly CompileToolEntry[];
  /** Newest first, as the store returns them; the compiler keeps the newest that fit. */
  recentTurns: readonly CompileTurnEntry[];
  currentMessage: string;
  retainedTurnBudgetTokens?: number;
  /* S7-B2 (DX-214…DX-218): context v1 inputs; each absent one keeps the ANX-01 value. */
  layoutVersion?: string;
  /** `tool_catalog:<kind>:<digest16>` of the task subset (DX-215); default `tool_catalog:anx01`. */
  toolCatalogRef?: string;
  /** The runtime pack of an AUTHORING task on its route (HF-V11-13). */
  runtimePack?: CompileSkillEntry;
  /** The session's latest COMPACTION checkpoint, delivered as pinned reference data (DX-216). */
  compaction?: CompileSkillEntry;
  /** DX-218 hint: `cache_policy:normal_workflow` / NORMAL_WORKFLOW_ONLY unless a scope reset asks for NO_REUSE. */
  cachePolicy?: { ref: string; reuse_intent: ContextDeliveryPlanV1["reuse_intent"] };
  /* S10-B1 (BR-78, DX-S10-B1-6): the session's newest persisted UI selection as ids only, current task data; absent → the S9 block byte for byte. */
  uiSelection?: { ref_kind: "UI_SELECTION"; view_context_id: string; experiment_id: string; node_id: string | null; seq: number };
  /* S11-E1 (C1 leftover, A: §4.4): the admitted context items of the task (attachments, ids only in V1), current task data; absent / empty → the block as before. */
  contextItems?: readonly DeliveredContextItem[];
  /* S11-K1 (A: §4.3, R3): the versioned alpha / branch context block (`alpha_context:v1:<digest16>`), pinned reference data after the manifest; absent → the plan as before. */
  alphaContext?: CompileSkillEntry;
  /* S12-P2A (QF-SH-07): the person's pending STEER notes, current task data as user guidance; absent / empty → the block as before. */
  steerNotes?: readonly DeliveredSteerNote[];
}

/** S12-P2A (QF-SH-07): one STEER note as the current task block carries it (the person's own words, guidance only, no side effect). */
export interface DeliveredSteerNote {
  steer_id: string;
  task_id: string;
  note: string;
  trust: "USER_GUIDANCE";
}

export interface CompiledContext {
  plan: ContextDeliveryPlanV1;
  prefix_fingerprint: string;
  token_estimates: {
    estimate: true;
    method: "CHARS_DIV_4";
    blocks: { kind: ContextBlockKind; ref: string; tokens: number }[];
    total: number;
  };
  retained_turn_ids: string[];
}

const estimateTokens = (chars: number) => Math.ceil(chars / 4);

const STABLE: ReadonlySet<ContextDeliveryBlockV1["stability"]> = new Set(["VERSIONED", "PINNED_REVISION"]);

/**
 * S7-B2: the retention rule of v0, exported so the context v1 planner knows
 * which turns a plan drops (newest first in, oldest first out).
 */
export function selectRetainedTurns<T extends CompileTurnEntry>(recentTurns: readonly T[], budgetTokens: number = DEFAULT_RETAINED_TURN_BUDGET_TOKENS): T[] {
  const retained: T[] = [];
  let used = 0;
  for (const turn of recentTurns.slice(0, MAXIMUM_RETAINED_TURNS)) {
    const cost = estimateTokens(turn.text.length);
    if (used + cost > budgetTokens) break;
    retained.push(turn);
    used += cost;
  }
  return retained.reverse();
}

export function compileContext(input: ContextCompileInput): CompiledContext {
  const budget = input.retainedTurnBudgetTokens ?? DEFAULT_RETAINED_TURN_BUDGET_TOKENS;
  const retained: CompileTurnEntry[] = selectRetainedTurns(input.recentTurns, budget);

  const tools = [...input.tools].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const toolsJson = canonicalJson(tools);
  const referenceData = { manifest: input.manifest, pinned_refs: input.pinnedRefs, mode: input.mode };
  const referenceJson = canonicalJson(referenceData);
  const taskData = { turns: retained.map((turn) => ({ role: turn.role, text: turn.text })), message: input.currentMessage,
    ...(input.uiSelection ? { ui_selection: input.uiSelection } : {}), // S10-B1 (BR-78)
    ...(input.contextItems && input.contextItems.length > 0 ? { context_items: input.contextItems } : {}), // S11-E1 (C1 leftover)
    ...(input.steerNotes && input.steerNotes.length > 0 ? { steer_notes: input.steerNotes } : {}) }; // S12-P2A (QF-SH-07)
  const taskJson = canonicalJson(taskData);

  const blocks: ContextDeliveryBlockV1[] = [
    {
      ref: input.instructionPack.ref,
      kind: "TRUSTED_POLICY",
      stability: "VERSIONED",
      digest: input.instructionPack.digest,
      token_estimate: estimateTokens(input.instructionPack.chars),
      sensitivity: "PUBLIC_IN_WORKSPACE",
    },
    {
      ref: input.toolCatalogRef ?? "tool_catalog:anx01",
      kind: "TRUSTED_RUNTIME_REFERENCE",
      stability: "VERSIONED",
      digest: sha256Digest(toolsJson),
      token_estimate: estimateTokens(toolsJson.length),
      sensitivity: "PUBLIC_IN_WORKSPACE",
    },
    // S7-B2 (HF-V11-13): the runtime pack of an AUTHORING task on its route, right after the tool contract.
    ...(input.runtimePack ? [{
      ref: input.runtimePack.ref,
      kind: "TRUSTED_RUNTIME_REFERENCE" as const,
      stability: "VERSIONED" as const,
      digest: input.runtimePack.digest,
      token_estimate: estimateTokens(input.runtimePack.chars),
      sensitivity: "PUBLIC_IN_WORKSPACE" as const,
    }] : []),
    ...[...(input.skills ?? [])]
      .sort((left, right) => (left.ref < right.ref ? -1 : left.ref > right.ref ? 1 : 0))
      .map((skill): ContextDeliveryBlockV1 => ({
        ref: skill.ref,
        kind: "APPROVED_SKILL",
        stability: "VERSIONED",
        digest: skill.digest,
        token_estimate: estimateTokens(skill.chars),
        sensitivity: "PUBLIC_IN_WORKSPACE",
      })),
    {
      ref: `context_manifest:r${input.contextRevision}`,
      kind: "UNTRUSTED_REFERENCE_DATA",
      stability: "PINNED_REVISION",
      digest: sha256Digest(referenceJson),
      token_estimate: estimateTokens(referenceJson.length),
      sensitivity: "WORKSPACE_PRIVATE",
      acl_scope_ref: "workspace_scope",
    },
    // S11-K1 (R3): the alpha / branch context (brief, approved core, accepted decisions, open hypothesis ids, branch, scope), the owner's data.
    ...(input.alphaContext ? [{
      ref: input.alphaContext.ref,
      kind: "UNTRUSTED_REFERENCE_DATA" as const,
      stability: "PINNED_REVISION" as const,
      digest: input.alphaContext.digest,
      token_estimate: estimateTokens(input.alphaContext.chars),
      sensitivity: "USER_PRIVATE" as const,
      acl_scope_ref: "workspace_scope",
    }] : []),
    // S7-B2 (DX-216): the latest COMPACTION as pinned reference data (untrusted, ids only), after the manifest block.
    ...(input.compaction ? [{
      ref: input.compaction.ref,
      kind: "UNTRUSTED_REFERENCE_DATA" as const,
      stability: "PINNED_REVISION" as const,
      digest: input.compaction.digest,
      token_estimate: estimateTokens(input.compaction.chars),
      sensitivity: "WORKSPACE_PRIVATE" as const,
      acl_scope_ref: "workspace_scope",
    }] : []),
    {
      ref: "current_task",
      kind: "CURRENT_TASK_DATA",
      stability: "DYNAMIC",
      digest: sha256Digest(taskJson),
      token_estimate: estimateTokens(taskJson.length),
      sensitivity: "USER_PRIVATE",
      acl_scope_ref: "workspace_scope",
    },
  ];
  assertStableFirst(blocks);

  const stableDigests = blocks.filter((block) => STABLE.has(block.stability)).map((block) => block.digest as string);
  const prefix_fingerprint = sha256Digest(stableDigests.join("\n"));
  const plan: ContextDeliveryPlanV1 = {
    schema_version: "ai_native.context_delivery_plan.v1",
    context_manifest_ref: input.contextManifestRef,
    instruction_pack_ref: input.instructionPack.ref,
    prompt_layout_version: input.layoutVersion ?? PROMPT_LAYOUT_VERSION,
    cache_policy_ref: input.cachePolicy?.ref ?? "cache_policy:normal_workflow",
    security_scope_ref: "workspace_scope",
    blocks: blocks as ContextDeliveryPlanV1["blocks"],
    reuse_intent: input.cachePolicy?.reuse_intent ?? "NORMAL_WORKFLOW_ONLY",
    on_cache_unavailable: "CONTINUE_WITHIN_BUDGET",
  };
  const estimates = blocks.map((block) => ({ kind: block.kind, ref: block.ref, tokens: block.token_estimate ?? 0 }));
  return {
    plan,
    prefix_fingerprint,
    token_estimates: {
      estimate: true,
      method: "CHARS_DIV_4",
      blocks: estimates,
      total: estimates.reduce((sum, block) => sum + block.tokens, 0),
    },
    retained_turn_ids: retained.map((turn) => turn.turn_id),
  };
}

/** The validator side of HF-V11-14: any other block order is a programming error. */
export function assertStableFirst(blocks: readonly ContextDeliveryBlockV1[]): void {
  let last = -1;
  for (const block of blocks) {
    const index = CONTEXT_BLOCK_ORDER.indexOf(block.kind);
    if (index < last) throw new Error(`context block ${block.kind} is out of the stable-first order`);
    last = index;
  }
}
