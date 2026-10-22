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
 */

import type { ContextBlockKind, ContextDeliveryBlockV1, ContextDeliveryPlanV1 } from "../bridge/contract";
import { CONTEXT_BLOCK_ORDER } from "../bridge/contract";
import type { AiNativeContextManifest, AiNativeContextRef, AiNativeEffectClass, AiNativeSessionMode } from "../session.contract";
import { canonicalJson, sha256Digest } from "./canonical";

export const PROMPT_LAYOUT_VERSION = "ai_native.prompt_layout.v0";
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

export function compileContext(input: ContextCompileInput): CompiledContext {
  const budget = input.retainedTurnBudgetTokens ?? DEFAULT_RETAINED_TURN_BUDGET_TOKENS;
  const retained: CompileTurnEntry[] = [];
  let used = 0;
  for (const turn of input.recentTurns.slice(0, MAXIMUM_RETAINED_TURNS)) {
    const cost = estimateTokens(turn.text.length);
    if (used + cost > budget) break;
    retained.push(turn);
    used += cost;
  }
  retained.reverse();

  const tools = [...input.tools].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const toolsJson = canonicalJson(tools);
  const referenceData = { manifest: input.manifest, pinned_refs: input.pinnedRefs, mode: input.mode };
  const referenceJson = canonicalJson(referenceData);
  const taskData = { turns: retained.map((turn) => ({ role: turn.role, text: turn.text })), message: input.currentMessage };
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
      ref: "tool_catalog:anx01",
      kind: "TRUSTED_RUNTIME_REFERENCE",
      stability: "VERSIONED",
      digest: sha256Digest(toolsJson),
      token_estimate: estimateTokens(toolsJson.length),
      sensitivity: "PUBLIC_IN_WORKSPACE",
    },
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
    prompt_layout_version: PROMPT_LAYOUT_VERSION,
    cache_policy_ref: "cache_policy:normal_workflow",
    security_scope_ref: "workspace_scope",
    blocks: blocks as ContextDeliveryPlanV1["blocks"],
    reuse_intent: "NORMAL_WORKFLOW_ONLY",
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
