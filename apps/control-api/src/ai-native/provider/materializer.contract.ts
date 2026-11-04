/**
 * S8 content materializer contract (DX-244, proposed CI-13; schema owned by
 * S8-B1, the port implementation by S8-B2 in `AN/provider/materialize/**`).
 * Internal only: no route, no openapi path. The JSON Schema
 * `packages/contracts/ai-native/provider/context_materialization.v1.json`
 * mirrors it for Bobby's review.
 *
 * An in-process adapter pulls, with the request key and the binding id it
 * received as `actor_context_ref`, the content of exactly the plan stored on
 * the attempt: blocks re-digested (a mismatch returns nothing), messages,
 * and the attempt's recorded tool subset with JSON schemas. Classes outside
 * the binding's admitted set are never rendered.
 *
 * What these shapes never do: carry `now`, a uuid, a secret, a
 * `connection_ref` or a provider payload; promise a token count (estimates
 * say so); or present tool output as trusted (UXB-T094).
 */

import { z } from "zod";

import { AiNativeAttemptIdSchema, AiNativeDigestSchema, AiNativeEffectClassSchema, AiNativeEgressClassSchema, AiNativeRefSchema, AiNativeTurnIdSchema } from "../session.contract";

export const AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS = 262_144;

export const AiNativeMaterializeRequestSchema = z.object({
  actor_context_ref: AiNativeRefSchema,
  turn_id: AiNativeTurnIdSchema,
  attempt_id: AiNativeAttemptIdSchema,
  request_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}:[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/),
}).strict();

export const AiNativeMaterializedBlockSchema = z.object({
  ref: AiNativeRefSchema,
  kind: z.enum(["TRUSTED_POLICY", "TRUSTED_RUNTIME_REFERENCE", "APPROVED_SKILL", "UNTRUSTED_REFERENCE_DATA", "CURRENT_TASK_DATA"]),
  stability: z.enum(["VERSIONED", "PINNED_REVISION", "DYNAMIC"]),
  digest: AiNativeDigestSchema,
  data_class: AiNativeEgressClassSchema,
  content: z.string().max(AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS),
  token_estimate: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  estimate: z.literal(true),
}).strict();

export const AiNativeMaterializedMessageSchema = z.object({
  seq: z.number().int().min(1).max(10_000),
  role: z.enum(["USER", "AGENT", "TOOL_REQUEST", "TOOL_RESULT"]),
  turn_id: AiNativeTurnIdSchema,
  tool_call_id: AiNativeRefSchema.nullable(),
  data_class: AiNativeEgressClassSchema,
  /** UXB-T094: tool output stays labelled untrusted; user and model text keep their origin. */
  content_trust: z.enum(["USER_TEXT", "MODEL_TEXT", "UNTRUSTED_TOOL_OUTPUT"]),
  content: z.string().max(AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS),
}).strict().superRefine((value, context) => {
  if ((value.role === "TOOL_REQUEST" || value.role === "TOOL_RESULT") !== (value.tool_call_id !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["tool_call_id"], message: "a tool call id exactly on tool messages" });
  }
  if ((value.role === "TOOL_RESULT") !== (value.content_trust === "UNTRUSTED_TOOL_OUTPUT")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["content_trust"], message: "tool results are UNTRUSTED_TOOL_OUTPUT, nothing else is" });
  }
});

export const AiNativeMaterializedToolSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
  description: z.string().min(1).max(500),
  effect_class: AiNativeEffectClassSchema,
  data_class: AiNativeEgressClassSchema,
  /** JSON Schema 2020-12 of the tool's arguments (DX-245 converter output). */
  arguments_json_schema: z.record(z.string(), z.unknown()),
}).strict();

export const AiNativeContextMaterializationSchema = z.object({
  schema_version: z.literal("ai_native.context_materialization.v1"),
  request_key: AiNativeMaterializeRequestSchema.shape.request_key,
  prompt_layout_version: AiNativeRefSchema,
  blocks: z.array(AiNativeMaterializedBlockSchema).min(1).max(32),
  messages: z.array(AiNativeMaterializedMessageSchema).max(200),
  tools: z.array(AiNativeMaterializedToolSchema).max(64),
  truncated: z.literal(false),
  /** sha256 of the canonical JSON of everything above; the same attempt always gives the same digest. */
  digest: AiNativeDigestSchema,
}).strict();

/** Typed refusals of the port (internal, never HTTP). */
export const AiNativeMaterializeRefusalCodeSchema = z.enum([
  "ACTOR_CONTEXT_NOT_LIVE",
  "CONTEXT_DIGEST_MISMATCH",
  "EGRESS_CONSENT_REQUIRED",
  "EGRESS_POLICY_DENIED",
  "CONTEXT_TOO_LARGE",
]);

export const AiNativeMaterializeRefusalSchema = z.object({
  code: AiNativeMaterializeRefusalCodeSchema,
  message_safe: z.string().min(1).max(500),
}).strict();

/** The in-process port bound to `AI_NATIVE_CONTEXT_MATERIALIZER` (B2). */
export interface AiNativeContextMaterializer {
  materialize(request: AiNativeMaterializeRequest, signal?: AbortSignal): Promise<AiNativeContextMaterialization>;
}

export type AiNativeMaterializeRequest = z.infer<typeof AiNativeMaterializeRequestSchema>;
export type AiNativeMaterializedBlock = z.infer<typeof AiNativeMaterializedBlockSchema>;
export type AiNativeMaterializedMessage = z.infer<typeof AiNativeMaterializedMessageSchema>;
export type AiNativeMaterializedTool = z.infer<typeof AiNativeMaterializedToolSchema>;
export type AiNativeContextMaterialization = z.infer<typeof AiNativeContextMaterializationSchema>;
export type AiNativeMaterializeRefusalCode = z.infer<typeof AiNativeMaterializeRefusalCodeSchema>;
export type AiNativeMaterializeRefusal = z.infer<typeof AiNativeMaterializeRefusalSchema>;
