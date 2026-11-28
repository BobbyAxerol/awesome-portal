/**
 * S8-B2 · pure rendering of an attempt's stored context plan (DX-244).
 *
 * Each block is rendered from its versioned source and its digest is
 * recomputed exactly as the compiler computed it: a pack is its registry
 * content (`sha256(content)`); the tool catalog, the pinned manifest and the
 * current task are the canonical JSON the compiler hashed; a compaction is
 * the canonical JSON of its checkpoint payload without its `digest` field,
 * whose sha256 is that digest (so every block digest is `sha256(content)`). Any difference is a `CONTEXT_DIGEST_MISMATCH`: the caller
 * returns nothing. Tool messages come from the attempt's TOOL_REQUEST /
 * TOOL_RESULT checkpoints; a result keeps `UNTRUSTED_TOOL_OUTPUT` and stays a
 * message (never a block, never an instruction, UXB-T094).
 *
 * What this module never does: read a store, a clock or a request; compile
 * a plan; resolve a ref the plan does not already hold (BR-29); or relax a
 * class (a tool output without a known tool has no class and is refused).
 */

import type { ContextDeliveryBlockV1, ContextDeliveryPlanV1, ToolResult } from "../../bridge/contract";
import { canonicalJson, sha256Digest } from "../../context/canonical";
import { type CompactionPayload, compactionDigestOf } from "../../context/compaction";
import { MAXIMUM_RETAINED_TURNS, PROMPT_LAYOUT_VERSION_V1 } from "../../context/compiler";
import { packByRef, type InstructionPack } from "../../context/packs/registry";
import { AI_NATIVE_TOOL_CATALOG, recordedToolSubset } from "../../gateway/policy";
import { anx01ToolCandidates } from "../../gateway/policy"; // S11-B2 (F6-06)
import { ALPHA_CONTEXT_REF_PREFIX, alphaContextOfPlan } from "../../context/alpha-context"; // S11-K1 (R3)
import type { AiNativeContextManifest, AiNativeEgressClass, AiNativeSessionMode } from "../../session.contract";
import type { CheckpointRow, SessionContextRow, TaskKind, TurnRow } from "../../session.store";
import { blockEgressClass, toolEgressClass } from "../egress-classes";
import { AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS, type AiNativeMaterializedBlock, type AiNativeMaterializedMessage, type AiNativeMaterializeRefusalCode } from "../materializer.contract";

/** A typed refusal of the port (internal, never HTTP); nothing is returned with it. */
export class AiNativeMaterializeRefusalError extends Error {
  constructor(readonly code: AiNativeMaterializeRefusalCode, readonly messageSafe: string) {
    super(`${code}: ${messageSafe}`);
    this.name = "AiNativeMaterializeRefusalError";
  }

  get refusal(): { code: AiNativeMaterializeRefusalCode; message_safe: string } {
    return { code: this.code, message_safe: this.messageSafe };
  }
}

export const refuse = (code: AiNativeMaterializeRefusalCode, messageSafe: string): never => {
  throw new AiNativeMaterializeRefusalError(code, messageSafe);
};

const mismatch = (what: string): never => refuse("CONTEXT_DIGEST_MISMATCH", `${what} does not match the stored context plan; nothing was returned.`);

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/** The plan blocks as stored (`turn_attempts.context_plan.plan.blocks`), shape-checked; a plan that does not read back is a mismatch. */
export function storedPlan(contextPlan: unknown): ContextDeliveryPlanV1 {
  const plan = (contextPlan as { plan?: ContextDeliveryPlanV1 } | null)?.plan;
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.blocks) || plan.blocks.length === 0 || plan.blocks.length > 32) mismatch("The context plan");
  for (const block of plan!.blocks) {
    if (typeof block?.ref !== "string" || typeof block.kind !== "string" || typeof block.digest !== "string" || typeof block.stability !== "string") mismatch("A context block");
  }
  if (typeof plan!.prompt_layout_version !== "string") mismatch("The prompt layout");
  return plan!;
}

/** Retained turn ids of the plan (oldest first, as the compiler kept them). */
export function retainedTurnIds(contextPlan: unknown): string[] {
  const ids = (contextPlan as { retained_turn_ids?: unknown } | null)?.retained_turn_ids;
  if (!Array.isArray(ids) || ids.length > MAXIMUM_RETAINED_TURNS || !ids.every((id) => typeof id === "string")) return mismatch("The retained turns");
  return ids as string[];
}

/** The class of every plan block (DX-238); a block no rule classes is refused as most restrictive. */
export function blockClasses(plan: ContextDeliveryPlanV1): AiNativeEgressClass[] {
  return plan.blocks.map((block) => blockEgressClass(block) ?? refuse("EGRESS_POLICY_DENIED", `The context block ${block.ref} has no egress class; nothing was returned.`));
}

export interface ToolEntry {
  name: string;
  effect_class: string;
  arguments_schema_ref: string;
}

const byName = (left: { name: string }, right: { name: string }) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
const entryOf = (name: string): ToolEntry | null => {
  const tool = AI_NATIVE_TOOL_CATALOG.find((item) => item.name === name);
  return tool ? { name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref } : null;
};
const toolsJson = (entries: readonly ToolEntry[]) => canonicalJson([...entries].sort(byName));

/**
 * The tools the attempt was offered, in recorded order, and the canonical JSON
 * the tool catalog block digested. A v1 plan names its recorded subset (DX-215);
 * an ANX-01 plan offered `toolsForMode` (with or without the task kind), and the
 * variant whose digest matches the block is the one the compiler used.
 */
export function attemptTools(contextPlan: unknown, block: ContextDeliveryBlockV1, mode: AiNativeSessionMode, taskKind: TaskKind): { names: string[]; content: string } {
  const recorded = recordedToolSubset(contextPlan);
  if (recorded !== null) {
    const entries = recorded.map((name) => entryOf(name) ?? mismatch("The recorded tool subset"));
    const content = toolsJson(entries as ToolEntry[]);
    if (sha256Digest(content) !== block.digest) mismatch("The tool catalog block");
    return { names: [...recorded], content };
  }
  for (const candidate of anx01ToolCandidates(mode, taskKind) /* S11-B2 (F6-06): + the analysis-off ANX-01 lists */) {
    const entries = candidate.map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref }));
    const content = toolsJson(entries);
    if (sha256Digest(content) === block.digest) return { names: candidate.map((tool) => tool.name), content };
  }
  return mismatch("The tool catalog block");
}

export interface RenderSources {
  plan: ContextDeliveryPlanV1;
  contextPlan: unknown;
  mode: AiNativeSessionMode;
  taskKind: TaskKind;
  /** The context row the manifest block names (`context_manifest:r<N>`). */
  context: SessionContextRow | null;
  /** Retained turns in plan order. */
  retained: TurnRow[];
  currentMessage: string;
  /** COMPACTION checkpoints the plan names, by checkpoint id. */
  compactions: ReadonlyMap<string, CheckpointRow>;
  prefixFingerprint: string | null;
}

function packContent(block: ContextDeliveryBlockV1, kind: InstructionPack["kind"]): string {
  const pack = packByRef(block.ref);
  if (!pack || pack.kind !== kind) return mismatch(`The pack ${block.ref}`);
  return pack.content;
}

/** The manifest the compiler hashed: v1 binds the instruction pack into it (context-planner), ANX-01 uses the stored manifest. */
function manifestContent(sources: RenderSources): string {
  const { plan, context } = sources;
  if (!context) return mismatch("The pinned context revision");
  let manifest: AiNativeContextManifest = context.manifest;
  if (plan.prompt_layout_version === PROMPT_LAYOUT_VERSION_V1) {
    const instruction = packByRef(plan.instruction_pack_ref);
    if (!instruction || instruction.kind !== "CORE_POLICY") return mismatch("The instruction pack");
    manifest = { ...context.manifest, instruction: { state: "BOUND", ref: instruction.ref, digest: instruction.digest, summary: `${instruction.name}@${instruction.version}` } };
  }
  return canonicalJson({ manifest, pinned_refs: context.pinned_refs, mode: sources.mode });
}

function compactionContent(block: ContextDeliveryBlockV1, sources: RenderSources): string {
  const row = sources.compactions.get(block.ref.slice("compaction:".length));
  const payload = row?.payload as unknown as CompactionPayload | undefined;
  if (!row || row.kind !== "COMPACTION" || payload?.schema_version !== "ai_native.compaction.v1" || typeof payload.digest !== "string"
    || compactionDigestOf(payload) !== payload.digest) return mismatch(`The compaction ${block.ref}`);
  // The block digest is the payload's own digest (sha256 of the payload without `digest`), so that body is the content.
  const { digest: _digest, ...body } = payload;
  return canonicalJson(body);
}

/** S11-K1 (R3): the alpha / branch context the planner recorded with the plan (`context_plan.alpha_context`), canonical JSON. */
function alphaContextContent(sources: RenderSources): string {
  const payload = alphaContextOfPlan(sources.contextPlan);
  return payload ? canonicalJson(payload) : mismatch("The alpha context block");
}

function currentTaskContent(sources: RenderSources): string {
  // S10-B1 (BR-78): the UI selection the planner recorded with the plan (ids only); absent → the S8 content byte for byte.
  const selection = (sources.contextPlan as { ui_selection?: unknown } | null)?.ui_selection;
  // S11-E1 (C1 leftover, A: §4.4): the admitted context items the planner recorded with the plan (attachments, ids only); absent → as before.
  const items = (sources.contextPlan as { context_items?: unknown } | null)?.context_items;
  // S12-P2A (QF-SH-07): the STEER notes the plan recorded (the person's guidance); absent → as before.
  const steer = (sources.contextPlan as { steer_notes?: unknown } | null)?.steer_notes;
  return canonicalJson({ turns: sources.retained.map((turn) => ({ role: turn.role, text: turn.text })), message: sources.currentMessage,
    ...(selection ? { ui_selection: selection } : {}), ...(Array.isArray(items) && items.length > 0 ? { context_items: items } : {}),
    ...(Array.isArray(steer) && steer.length > 0 ? { steer_notes: steer } : {}) });
}

/**
 * Every block of the plan rendered and re-digested, plan order. The stable
 * prefix fingerprint is recomputed too. Content above the per-block bound is
 * `CONTEXT_TOO_LARGE` (the materialization is never truncated).
 */
export function renderBlocks(sources: RenderSources, classes: readonly AiNativeEgressClass[]): { blocks: AiNativeMaterializedBlock[]; tools: string[] } {
  let tools: string[] | null = null;
  const blocks = sources.plan.blocks.map((block, index): AiNativeMaterializedBlock => {
    let content: string;
    switch (block.kind) {
      case "TRUSTED_POLICY":
        if (block.ref !== sources.plan.instruction_pack_ref) mismatch("The instruction pack");
        content = packContent(block, "CORE_POLICY");
        break;
      case "TRUSTED_RUNTIME_REFERENCE":
        if (block.ref.startsWith("tool_catalog:")) {
          if (tools !== null) mismatch("The tool catalog block");
          const offered = attemptTools(sources.contextPlan, block, sources.mode, sources.taskKind);
          tools = offered.names;
          content = offered.content;
        } else {
          content = packContent(block, "RUNTIME");
        }
        break;
      case "APPROVED_SKILL":
        content = packContent(block, "SKILL");
        break;
      case "UNTRUSTED_REFERENCE_DATA":
        content = block.ref.startsWith("compaction:") ? compactionContent(block, sources)
          : block.ref.startsWith(ALPHA_CONTEXT_REF_PREFIX) ? alphaContextContent(sources) /* S11-K1 (R3) */ : manifestContent(sources);
        break;
      case "CURRENT_TASK_DATA":
        content = currentTaskContent(sources);
        break;
      default:
        return mismatch(`The context block ${String(block.ref)}`);
    }
    if (sha256Digest(content) !== block.digest) mismatch(`The context block ${block.ref}`);
    if (content.length > AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS) refuse("CONTEXT_TOO_LARGE", `The context block ${block.ref} is larger than one block may be; nothing was returned.`);
    return {
      ref: block.ref,
      kind: block.kind,
      stability: block.stability,
      digest: block.digest as string,
      data_class: classes[index],
      content,
      token_estimate: estimateTokens(content),
      estimate: true,
    };
  });
  if (tools === null) return mismatch("The tool catalog block");
  if (sources.prefixFingerprint !== null) {
    const stable = blocks.filter((block) => block.stability === "VERSIONED" || block.stability === "PINNED_REVISION").map((block) => block.digest);
    if (sha256Digest(stable.join("\n")) !== sources.prefixFingerprint) mismatch("The prefix fingerprint");
  }
  return { blocks, tools };
}

// ---------------------------------------------------------------- messages

/** One message before rendering: its class is known from metadata, its content is rendered only after egress passed. */
export interface MessageDraft {
  role: AiNativeMaterializedMessage["role"];
  turn_id: string;
  tool_call_id: string | null;
  data_class: AiNativeEgressClass;
  content_trust: AiNativeMaterializedMessage["content_trust"];
  render: () => string;
}

interface RequestPayload {
  name?: unknown;
  arguments?: unknown;
}

const toolClass = (name: string): AiNativeEgressClass =>
  toolEgressClass(name) ?? refuse("EGRESS_POLICY_DENIED", `The tool ${name} has no egress class; nothing was returned.`);

function requestContent(payload: RequestPayload | null): string {
  if (payload === null) return canonicalJson({ name: null, arguments: null, recorded: false });
  return canonicalJson({ name: payload.name, arguments: payload.arguments ?? null });
}

function resultContent(result: ToolResult): string {
  if (result.outcome === "SUCCEEDED") {
    const output = result.output;
    return canonicalJson({ outcome: result.outcome, output: { kind: output.kind, content: output.content, artifact_ref: output.artifact_ref, truncated: output.truncated,
      content_trust: "UNTRUSTED_TOOL_OUTPUT" } });
  }
  return canonicalJson({ outcome: result.outcome, failure: { code: result.failure.code, message_safe: result.failure.message_safe, retryable: result.failure.retryable } });
}

/**
 * The attempt's tool exchange as messages: per tool call its request (the
 * TOOL_REQUEST checkpoint of this attempt, else of the earlier attempt whose
 * receipt was reused) and its result, in checkpoint order. A call the gateway
 * refused before dispatch has no request checkpoint: its request is rendered
 * as not recorded and both messages carry PLATFORM_INSTRUCTIONS (the content
 * is the gateway's refusal, never tool data); a successful output without a
 * known tool is refused.
 */
export function toolMessages(attemptId: string, checkpoints: readonly CheckpointRow[]): MessageDraft[] {
  const ordered = [...checkpoints]
    .filter((row) => row.kind === "TOOL_REQUEST" || row.kind === "TOOL_RESULT")
    .sort((left, right) => left.created_at - right.created_at || (left.checkpoint_id < right.checkpoint_id ? -1 : left.checkpoint_id > right.checkpoint_id ? 1 : 0));
  const requestOf = (toolCallId: string): CheckpointRow | null =>
    ordered.filter((row) => row.kind === "TOOL_REQUEST" && row.tool_call_id === toolCallId)
      .sort((left, right) => Number(right.attempt_id === attemptId) - Number(left.attempt_id === attemptId))[0] ?? null;
  const drafts: MessageDraft[] = [];
  const requested = new Set<string>();
  const nameOf = new Map<string, string | null>();
  const pushRequest = (row: CheckpointRow | null, toolCallId: string, turnId: string) => {
    const payload = row ? (row.payload as RequestPayload) : null;
    const name = payload && typeof payload.name === "string" ? payload.name : null;
    if (row && name === null) mismatch("A stored tool request");
    nameOf.set(toolCallId, name);
    requested.add(toolCallId);
    drafts.push({
      role: "TOOL_REQUEST", turn_id: turnId, tool_call_id: toolCallId, content_trust: "MODEL_TEXT",
      data_class: name === null ? "PLATFORM_INSTRUCTIONS" : toolClass(name),
      render: () => requestContent(payload),
    });
  };
  for (const row of ordered) {
    if (row.attempt_id !== attemptId || typeof row.tool_call_id !== "string" || row.tool_call_id.length === 0) continue;
    const toolCallId = row.tool_call_id;
    if (row.kind === "TOOL_REQUEST") {
      if (!requested.has(toolCallId)) pushRequest(row, toolCallId, row.turn_id);
      continue;
    }
    if (!requested.has(toolCallId)) pushRequest(requestOf(toolCallId), toolCallId, row.turn_id);
    const result = (row.payload as { result?: ToolResult }).result;
    if (!result || typeof result.outcome !== "string" || (result.outcome === "SUCCEEDED" ? !result.output : !result.failure)) mismatch("A stored tool result");
    const name = nameOf.get(toolCallId) ?? null;
    if (name === null && result!.outcome === "SUCCEEDED") refuse("EGRESS_POLICY_DENIED", "A tool output has no known tool and so no egress class; nothing was returned.");
    drafts.push({
      role: "TOOL_RESULT", turn_id: row.turn_id, tool_call_id: toolCallId, content_trust: "UNTRUSTED_TOOL_OUTPUT",
      data_class: name === null ? "PLATFORM_INSTRUCTIONS" : toolClass(name),
      render: () => resultContent(result!),
    });
  }
  return drafts;
}
