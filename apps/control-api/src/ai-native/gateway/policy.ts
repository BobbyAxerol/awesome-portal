/**
 * AI Native policy v0: permission by effect class, not by screen
 * (01_IA §18.1, handoff §8.2), the ANX-01 tool catalog (plus the NA-05
 * `research.read_evidence` READ tool), and the
 * `available_actions` affordances of a session snapshot (01_IA §17.3).
 *
 * What it never does: it never lets the model grant itself approval,
 * dispatch, export, activation or a write to the workspace; Build mode never
 * applies anything by itself; an interaction answer never widens what the
 * model may call; and an affordance's `enabled` is a hint for the browser,
 * never a licence — every write is re-checked by the service.
 */

import { z } from "zod";

import type {
  AiNativeActionAffordance,
  AiNativeActionReasonCode,
  AiNativeContextComponentKey,
  AiNativeSessionMode,
  AiNativeTaskState,
} from "../session.contract";
import { AI_NATIVE_CONTEXT_COMPONENT_KEYS, AiNativeEvidenceRunIdSchema } from "../session.contract";

/** 01_IA §18.1 effect classes (the public contract carries the ANX-01 subset). */
export type PolicyEffectClass =
  | "CHAT"
  | "READ_AUTHORIZED"
  | "CONTEXT_ONLY"
  | "TASK_CONTROL"
  | "ANALYZE_BOUNDED"
  | "PREVIEW_CANDIDATE"
  | "PROPOSE_CHANGE"
  | "APPLY_WORKSPACE"
  | "REGISTER_DRAFT"
  | "PREPARE_EXPERIMENT"
  | "APPROVE_DISPATCH"
  | "ACCEPT_DECISION"
  | "EXPORT_NEW_PROVIDER"
  | "ACTIVATE_PUBLISH_BROKER_WRITE";

export type PolicyVerdict = { allowed: true } | { allowed: false; reason_code: string };

const ALLOW: PolicyVerdict = { allowed: true };
const deny = (reason_code: string): PolicyVerdict => ({ allowed: false, reason_code });

/**
 * What the model may invoke as a tool in each mode. Rows marked user-only are
 * Portal actions of a person (an explicit click with its own receipt); the
 * model never reaches them through a tool call.
 */
const MODEL_MATRIX: Record<PolicyEffectClass, Record<AiNativeSessionMode, PolicyVerdict>> = {
  CHAT: { ASK: ALLOW, BUILD: ALLOW },
  READ_AUTHORIZED: { ASK: ALLOW, BUILD: ALLOW },
  CONTEXT_ONLY: { ASK: ALLOW, BUILD: ALLOW },
  TASK_CONTROL: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  ANALYZE_BOUNDED: { ASK: ALLOW, BUILD: ALLOW },
  PREVIEW_CANDIDATE: { ASK: deny("BUILD_MODE_REQUIRED"), BUILD: ALLOW },
  PROPOSE_CHANGE: { ASK: ALLOW, BUILD: ALLOW },
  APPLY_WORKSPACE: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  REGISTER_DRAFT: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  PREPARE_EXPERIMENT: { ASK: ALLOW, BUILD: ALLOW },
  APPROVE_DISPATCH: { ASK: deny("NEVER_SELF_GRANTED"), BUILD: deny("NEVER_SELF_GRANTED") },
  ACCEPT_DECISION: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  EXPORT_NEW_PROVIDER: { ASK: deny("NEVER_AUTOMATIC"), BUILD: deny("NEVER_AUTOMATIC") },
  ACTIVATE_PUBLISH_BROKER_WRITE: { ASK: deny("NOT_IN_AGENT_CATALOG"), BUILD: deny("NOT_IN_AGENT_CATALOG") },
};

export function modelMayInvoke(effect: PolicyEffectClass, mode: AiNativeSessionMode): PolicyVerdict {
  return MODEL_MATRIX[effect][mode];
}

// ------------------------------------------------------------------ catalog

export interface ToolDefinition<A extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  effect_class: Extract<PolicyEffectClass, "READ_AUTHORIZED">;
  arguments: A;
  arguments_schema_ref: string;
  /** The `tool.call.requested` summary the reader sees; never echoes arguments. */
  request_summary: string;
}

const ReadSessionContextArgumentsSchema = z.object({
  components: z.array(z.enum(AI_NATIVE_CONTEXT_COMPONENT_KEYS)).min(1).max(10).optional(),
}).strict();

export type ReadSessionContextArguments = { components?: AiNativeContextComponentKey[] };

/** Sections of one Evidence Hub read the model may ask for (NA-05). */
export const READ_EVIDENCE_SECTIONS = ["core", "availability", "summary"] as const;
export type ReadEvidenceSection = (typeof READ_EVIDENCE_SECTIONS)[number];

/**
 * `ai_native.tool.read_evidence.args.v1`: one run id, never a path, a
 * workspace or an actor (the gateway supplies both from the session). The
 * executor reads it only when it equals a pinned `RUN` ref of the session.
 */
const ReadEvidenceArgumentsSchema = z.object({
  run_id: AiNativeEvidenceRunIdSchema,
  sections: z.array(z.enum(READ_EVIDENCE_SECTIONS)).min(1).max(3)
    .refine((items) => new Set(items).size === items.length, "sections must be distinct")
    .optional(),
}).strict();

export type ReadEvidenceArguments = { run_id: string; sections?: ReadEvidenceSection[] };

/** ANX-01 READ tools; later phases append through this table only (NA-05 adds `research.read_evidence`). */
export const AI_NATIVE_TOOL_CATALOG: readonly ToolDefinition[] = Object.freeze([
  {
    name: "research.read_session_context",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadSessionContextArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_session_context.args.v1",
    request_summary: "Read the session context",
  },
  {
    name: "research.read_evidence",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadEvidenceArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_evidence.args.v1",
    request_summary: "Read the evidence of a pinned run",
  },
]);

export type ToolCheck =
  | { ok: true; tool: ToolDefinition; arguments: Record<string, unknown> }
  | { ok: false; outcome: "DENIED" | "FAILED"; failure_code: string; message_safe: string };

/**
 * Gate of every model tool call before anything runs: complete arguments
 * only (HF-V1-06), catalog membership, effect class allowed for the task's
 * mode, and a strict argument schema. A refusal is never dispatched.
 */
export function checkToolCall(
  call: { name: unknown; arguments: unknown; arguments_complete: unknown },
  mode: AiNativeSessionMode,
): ToolCheck {
  if (call.arguments_complete !== true || call.arguments === null || typeof call.arguments !== "object" || Array.isArray(call.arguments)) {
    return { ok: false, outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INCOMPLETE", message_safe: "Tool arguments were incomplete; nothing was dispatched." };
  }
  const tool = AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === call.name);
  if (!tool) {
    return { ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_CATALOG", message_safe: "This tool is not available in this phase; nothing was dispatched." };
  }
  const verdict = modelMayInvoke(tool.effect_class, mode);
  if (!verdict.allowed) {
    return { ok: false, outcome: "DENIED", failure_code: verdict.reason_code, message_safe: "This tool is not allowed in the current mode; nothing was dispatched." };
  }
  const parsed = tool.arguments.safeParse(call.arguments);
  if (!parsed.success) {
    return { ok: false, outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INVALID", message_safe: "Tool arguments failed validation; nothing was dispatched." };
  }
  return { ok: true, tool, arguments: parsed.data as Record<string, unknown> };
}

/** The tool subset offered to the model for a mode (stable order for the context plan). */
export function toolsForMode(mode: AiNativeSessionMode): ToolDefinition[] {
  return AI_NATIVE_TOOL_CATALOG.filter((tool) => modelMayInvoke(tool.effect_class, mode).allowed);
}

// -------------------------------------------------------------- affordances

export interface AffordanceInput {
  contextRevision: number;
  taskId: string | null;
  taskState: AiNativeTaskState | null;
  awaitingInteractionId: string | null;
  /** The agent turn whose last attempt FAILED or was CANCELLED (DX-30); null when nothing can be retried. */
  retryTurnId?: string | null;
}

const BUSY: ReadonlySet<AiNativeTaskState> = new Set(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
const CONTROLLABLE: ReadonlySet<AiNativeTaskState> = new Set(["RUNNING", "WAITING_INPUT", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
/** Task states `turns.retry` is offered from (DX-52): input awaited after a recoverable failure, or stopped (DX-39). */
const RETRY_FROM: ReadonlySet<AiNativeTaskState> = new Set(["WAITING_INPUT", "STOPPED"]);

type Reason = { reason_code: AiNativeActionReasonCode; reason_detail?: string };
const NONE: Reason = { reason_code: "AI_NATIVE_REASON_NONE" };

/**
 * ANX-01 affordances: conversation.send, context.update, tasks.control,
 * interactions.reply, navigation.resolve, and — only when there is something
 * to retry — turns.retry. Every reason is one value of the closed
 * `AI_NATIVE_REASON_*` enum (DX-31); `NONE` exactly when enabled. While a
 * task is busy Send is refused as `TASK_BUSY` and Stop stays offered (DX-37).
 * `turns.retry` (DX-52, effect CHAT) names in `target_ref` the agent turn a
 * `Retry turn` asks a new attempt of, after a FAILED or CANCELLED last attempt
 * (DX-30, DX-39, DX-47), while the task waits for input after a recoverable
 * failure or is STOPPED after a stop — never from a non-recoverable FAILED
 * task, never while busy. `conversation.send` carries no target.
 * Navigation targets use the browser's allowlisted keys (`ai_native_loop`,
 * `ai_native_start`, `ai_native_session`, F2-06).
 */
export function availableActions(input: AffordanceInput): AiNativeActionAffordance[] {
  const base = {
    context_revision: input.contextRevision,
    approval_requirement: "NONE" as const,
    cost_summary: null,
    navigation_target: null,
  };
  const busy = input.taskState !== null && BUSY.has(input.taskState);
  const controllable = input.taskState !== null && CONTROLLABLE.has(input.taskState);
  const send: Reason = busy
    ? { reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: `task ${input.taskState} · stop it or wait for the reply` }
    : NONE;
  const control: Reason = controllable
    ? NONE
    : input.taskId === null
      ? { reason_code: "AI_NATIVE_REASON_NO_TASK" }
      : { reason_code: "AI_NATIVE_REASON_TASK_NOT_RUNNING", reason_detail: `task ${input.taskState}` };
  const reply: Reason = input.awaitingInteractionId !== null
    ? NONE
    : input.taskId === null
      ? { reason_code: "AI_NATIVE_REASON_NO_TASK" }
      : { reason_code: "AI_NATIVE_REASON_INTERACTION_STALE", reason_detail: "no question is waiting for an answer" };
  const retryTurnId = input.retryTurnId ?? null;
  const actions: AiNativeActionAffordance[] = [
    {
      ...base,
      action_id: "conversation.send",
      target_ref: null,
      enabled: !busy,
      ...send,
      required_inputs: ["text"],
      effect_class: "CHAT",
    },
    {
      ...base,
      action_id: "context.update",
      target_ref: null,
      enabled: true,
      ...NONE,
      required_inputs: ["expected_revision"],
      effect_class: "READ_AUTHORIZED",
    },
    {
      ...base,
      action_id: "tasks.control",
      target_ref: input.taskId,
      enabled: controllable,
      ...control,
      required_inputs: ["control"],
      effect_class: "TASK_CONTROL",
    },
    {
      ...base,
      action_id: "interactions.reply",
      target_ref: input.awaitingInteractionId,
      enabled: input.awaitingInteractionId !== null,
      ...reply,
      required_inputs: ["answers"],
      effect_class: "CONTEXT_ONLY",
    },
    {
      ...base,
      action_id: "navigation.resolve",
      target_ref: null,
      enabled: true,
      ...NONE,
      required_inputs: [],
      effect_class: "READ_AUTHORIZED",
      navigation_target: { target_key: "ai_native_loop", ref: null },
    },
  ];
  if (retryTurnId !== null && input.taskState !== null && RETRY_FROM.has(input.taskState)) {
    actions.push({
      ...base,
      action_id: "turns.retry",
      target_ref: retryTurnId,
      enabled: true,
      ...NONE,
      required_inputs: ["idempotency_key"],
      effect_class: "CHAT",
    });
  }
  return actions;
}
