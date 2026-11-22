/**
 * S8-B1 · runtime zod mirror of the eight bridge JSON Schemas in
 * `packages/contracts/ai-native/bridge/*.v1.json` (1.0.0-proposed) plus the
 * TS-only `TurnStatus` (CI-03 has no schema, D-8) and the submit
 * acknowledgement (DX-235). `bridge/contract.ts` stays the frozen type mirror;
 * this file is the validator the boundary runs, kept key for key and pattern
 * for pattern with the JSON documents (an ajv parity test runs every fixture
 * and every negative probe through both).
 *
 * What it never does: accept an extra field (every object is strict, so a
 * raw key, token or provider continuation has nowhere to go), coerce a count
 * (a string "0" is refused), or let an interaction, a capability or an error
 * widen what the consumer allows (CONTEXT_ONLY, no auto-approved tool,
 * `auto_fallback: false` are constants).
 */

import { z } from "zod";

import { BRIDGE_REF_PATTERN } from "../bridge/contract";

export const BridgeRefSchema = z.string().regex(BRIDGE_REF_PATTERN);
const NullableRefSchema = BridgeRefSchema.nullable();
const DateTimeSchema = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/);
const NonNegativeIntSchema = z.number().int().nonnegative();
const CountSchema = NonNegativeIntSchema.nullable();

// ------------------------------------------------------------- capabilities

export const BridgeAuthModeSchema = z.enum(["SERVER_HELD_API_KEY", "OFFICIAL_ACCOUNT_CONNECTION", "TEST_ADAPTER"]);
export const BridgeBillingModeSchema = z.enum(["METERED_API", "SUBSCRIPTION_QUOTA", "NONE_TEST", "UNKNOWN"]);
export const BridgeConnectionOwnerSchema = z.enum(["USER", "WORKSPACE", "PLATFORM"]);
export const BridgeRuntimeLabelSchema = z.enum(["TEST_ADAPTER", "REAL_PROVIDER", "NOT_ENABLED"]);
export const BridgeConnectionStateSchema = z.enum(["CONNECTED", "DISCONNECTED", "REVOKED", "NOT_ENABLED"]);

export const BridgeFeaturesSchema = z.object({
  streaming: z.boolean(),
  tool_calling: z.boolean(),
  parallel_tool_calls: z.boolean(),
  images: z.boolean(),
  files: z.boolean(),
  resume: z.enum(["REPLAY_FROM_SEQUENCE", "STATUS_ONLY", "UNSUPPORTED"]),
  cancel: z.enum(["SUPPORTED", "BEST_EFFORT", "UNSUPPORTED"]),
  max_suspend_seconds: CountSchema,
}).strict();

export const BridgeLimitsSchema = z.object({
  max_context_tokens: CountSchema,
  max_output_tokens: CountSchema,
  max_tool_calls_per_step: CountSchema,
}).strict();

export const BridgeCacheSupportSchema = z.enum(["SUPPORTED", "UNSUPPORTED", "UNKNOWN"]);
export const BridgeCacheWriteCategorySchema = z.enum(["SEPARATE", "CONFIRMED_ABSENT", "UNKNOWN"]);
export const BridgeCacheUsageReportingSchema = z.enum(["REPORTED", "PARTIAL", "NOT_REPORTED"]);
export const BridgeCacheIsolationSchema = z.enum(["PER_USER_CONNECTION", "PER_WORKSPACE", "PROVIDER_ORG", "UNKNOWN"]);

export const BridgeModelProfileSchema = z.object({
  model_profile_ref: BridgeRefSchema,
  provider: BridgeRefSchema,
  model: BridgeRefSchema,
  transport: BridgeRefSchema,
  auth_mode: BridgeAuthModeSchema,
  billing_mode: BridgeBillingModeSchema,
  connection_owner: BridgeConnectionOwnerSchema,
  capability_revision: BridgeRefSchema,
  runtime_label: BridgeRuntimeLabelSchema,
  features: BridgeFeaturesSchema,
  limits: BridgeLimitsSchema,
  cache: z.object({
    support: BridgeCacheSupportSchema,
    resolved_for: z.object({
      model: BridgeRefSchema,
      transport: BridgeRefSchema,
      auth_mode: BridgeAuthModeSchema,
      billing_mode: BridgeBillingModeSchema,
      bridge_version: BridgeRefSchema,
    }).strict(),
    options_resolved_by: z.literal("PROVIDER_ADAPTER"),
    write_category: BridgeCacheWriteCategorySchema,
    usage_reporting: BridgeCacheUsageReportingSchema,
    isolation_scope: BridgeCacheIsolationSchema,
  }).strict(),
  usage: z.object({
    usage_schema_ref: BridgeRefSchema,
    mapping_version: BridgeRefSchema,
    cost_reported: z.boolean(),
  }).strict(),
}).strict();

export const BridgeBuiltInToolsPolicySchema = z.object({
  sdk_shell: z.enum(["DISABLED", "SANDBOX_ONLY"]),
  sdk_file_write: z.enum(["DISABLED", "SANDBOX_ONLY"]),
  sdk_network: z.enum(["DISABLED", "ALLOWLIST_ONLY"]),
  auto_approved_tools: z.array(BridgeRefSchema).max(0),
  business_tools_via_gateway_only: z.literal(true),
}).strict();

export const BridgeCapabilitiesSchema = z.object({
  schema_version: z.literal("ai_native.agent_bridge.capabilities.v1"),
  bridge_version: BridgeRefSchema,
  contract: z.object({
    contract_version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/),
    supported_schema_versions: z.array(BridgeRefSchema).min(1),
    accepts_context_delivery_plan: z.boolean(),
    exchange_loop_mode: z.enum(["SDK_LOOP_WITH_GATEWAY_CALLBACK", "STEPWISE_CONTINUATION"]),
    deprecated_schema_versions: z.array(BridgeRefSchema).optional(),
  }).strict(),
  policy_revision: BridgeRefSchema,
  capability_revision: BridgeRefSchema,
  connections: z.array(z.object({
    connection_ref: BridgeRefSchema,
    state: BridgeConnectionStateSchema,
    auth_mode: BridgeAuthModeSchema,
    billing_mode: BridgeBillingModeSchema,
    connection_owner: BridgeConnectionOwnerSchema,
  }).strict()),
  model_profiles: z.array(BridgeModelProfileSchema),
  built_in_tools_policy: BridgeBuiltInToolsPolicySchema,
  generated_at: DateTimeSchema.optional(),
}).strict();

/**
 * The capability document with the HF-V1-10 constants relaxed to their base
 * types, so the boundary can tell "malformed" apart from "an auto-approved
 * tool / a non-gateway business tool" (refused as a capability, DX-235).
 */
export const BridgeCapabilitiesShapeSchema = BridgeCapabilitiesSchema.extend({
  built_in_tools_policy: BridgeBuiltInToolsPolicySchema.extend({
    auto_approved_tools: z.array(BridgeRefSchema),
    business_tools_via_gateway_only: z.boolean(),
  }).strict(),
}).strict();

// ---------------------------------------------------- context delivery plan

export const BridgeContextBlockSchema = z.object({
  ref: BridgeRefSchema,
  kind: z.enum(["TRUSTED_POLICY", "TRUSTED_RUNTIME_REFERENCE", "APPROVED_SKILL", "UNTRUSTED_REFERENCE_DATA", "CURRENT_TASK_DATA"]),
  stability: z.enum(["VERSIONED", "PINNED_REVISION", "DYNAMIC"]),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
  token_estimate: CountSchema.optional(),
  sensitivity: z.enum(["PUBLIC_IN_WORKSPACE", "WORKSPACE_PRIVATE", "USER_PRIVATE", "RESTRICTED"]).optional(),
  acl_scope_ref: BridgeRefSchema.optional(),
}).strict();

export const BridgeContextDeliveryPlanSchema = z.object({
  schema_version: z.literal("ai_native.context_delivery_plan.v1"),
  context_manifest_ref: BridgeRefSchema,
  instruction_pack_ref: BridgeRefSchema,
  prompt_layout_version: BridgeRefSchema,
  cache_policy_ref: BridgeRefSchema,
  security_scope_ref: BridgeRefSchema,
  blocks: z.array(BridgeContextBlockSchema).min(1),
  reuse_intent: z.enum(["NORMAL_WORKFLOW_ONLY", "NO_REUSE"]),
  on_cache_unavailable: z.enum(["CONTINUE_WITHIN_BUDGET", "FAIL_TURN"]),
}).strict();

// ------------------------------------------------------------------ request

export const BridgeRequestSchema = z.object({
  schema_version: z.literal("ai_native.agent_bridge.request.v1"),
  task_id: BridgeRefSchema,
  turn_id: BridgeRefSchema,
  attempt_id: BridgeRefSchema,
  request_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}:[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/),
  actor_context_ref: BridgeRefSchema,
  connection_ref: BridgeRefSchema,
  model_profile_ref: BridgeRefSchema,
  instruction_pack_ref: BridgeRefSchema,
  context_manifest_ref: BridgeRefSchema,
  message_bundle_ref: BridgeRefSchema,
  tool_catalog_ref: BridgeRefSchema,
  budget_ref: BridgeRefSchema,
  policy_revision: BridgeRefSchema,
  context_delivery_plan: BridgeContextDeliveryPlanSchema.optional(),
  resume: z.object({
    after_sequence: NonNegativeIntSchema,
    reason: z.enum(["STREAM_LOST", "CONSUMER_RESTART"]),
  }).strict().optional(),
}).strict();

// -------------------------------------------------------------------- error

export const BridgeErrorCodeSchema = z.enum([
  "PROVIDER_UNAVAILABLE", "QUOTA_EXCEEDED", "TIMEOUT", "MALFORMED_TOOL_CALL", "CANCELLED", "CONTEXT_TOO_LARGE", "CAPABILITY_UNSUPPORTED", "AUTH_REVOKED",
]);

export const BridgeErrorSchema = z.object({
  schema_version: z.literal("ai_native.agent_bridge.error.v1"),
  code: BridgeErrorCodeSchema,
  retryable: z.boolean(),
  consumer_action: z.enum(["RETRY_SAME_ATTEMPT", "RECONCILE_RECEIPTS_FIRST", "NEW_ATTEMPT", "WAIT_USER", "SHRINK_CONTEXT", "RECONNECT_CONNECTION", "NONE"]),
  side_effect_state: z.enum(["NONE_DISPATCHED", "TOOL_RESULTS_COMMITTED", "UNKNOWN"]),
  auto_fallback: z.literal(false),
  retry_after_seconds: CountSchema.optional(),
  tool_call_id: NullableRefSchema.optional(),
  provider_request_ref: NullableRefSchema.optional(),
  raw_error_ref: NullableRefSchema.optional(),
  message_safe: z.string().min(1).max(500),
  occurred_at: DateTimeSchema.optional(),
}).strict();

// ------------------------------------------------------------ usage receipt

const UsageBasisSchema = z.enum(["REPORTED", "DERIVED", "CONFIRMED_ABSENT", "UNKNOWN"]);

export const BridgeUsageReceiptSchema = z.object({
  schema_version: z.literal("ai_native.agent_bridge.usage_receipt.v1"),
  receipt_id: BridgeRefSchema,
  turn_id: BridgeRefSchema,
  attempt_id: BridgeRefSchema,
  provider_request_ref: BridgeRefSchema,
  model_profile_ref: BridgeRefSchema,
  usage_revision: z.number().int().min(1),
  marker: z.enum(["CUMULATIVE_SNAPSHOT", "FINAL"]),
  mapping_version: BridgeRefSchema,
  usage_schema_ref: BridgeRefSchema,
  availability: z.enum(["REPORTED", "PARTIAL", "NOT_REPORTED", "ESTIMATED"]),
  cache_outcome: z.enum(["NO_CACHE_SUPPORT", "USAGE_NOT_REPORTED", "COLD_WRITE", "PARTIAL_READ", "WARM_READ", "CACHE_OPTION_REJECTED", "NO_READ_NO_WRITE", "UNKNOWN"]),
  quantities: z.object({
    ordinary_input_tokens: CountSchema,
    cache_read_input_tokens: CountSchema,
    cache_write_input_tokens: CountSchema,
    cache_write_buckets: z.array(z.object({ bucket_ref: BridgeRefSchema, tokens: NonNegativeIntSchema }).strict()),
    input_total_tokens: CountSchema,
    output_tokens: CountSchema,
    reasoning_tokens_in_output: CountSchema,
  }).strict(),
  category_basis: z.object({
    ordinary_input: UsageBasisSchema,
    cache_read: UsageBasisSchema,
    cache_write: UsageBasisSchema,
    output: UsageBasisSchema,
  }).strict(),
  cost: z.object({
    state: z.enum(["UNKNOWN", "SUBSCRIPTION_QUOTA_NOT_PRICED", "PRICEABLE_BY_SNAPSHOT"]),
    pricing_ref: NullableRefSchema,
  }).strict(),
  raw_usage_ref: NullableRefSchema,
  recorded_at: DateTimeSchema.optional(),
}).strict();

// --------------------------------------------------------------------- event

const OptionSchema = z.object({
  id: BridgeRefSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(300).optional(),
}).strict();

export const BridgeUserInteractionSchema = z.object({
  schema_version: z.literal("ai_native.user_interaction.v1"),
  interaction_id: BridgeRefSchema,
  task_id: BridgeRefSchema,
  revision: z.number().int().min(1),
  kind: z.enum(["clarification", "suggestion"]),
  status: z.literal("AWAITING_USER"),
  title: z.string().min(1).max(200),
  questions: z.array(z.object({
    id: BridgeRefSchema,
    type: z.enum(["single_choice", "multi_choice", "free_text"]),
    prompt: z.string().max(500).optional(),
    options: z.array(OptionSchema).max(8),
    allow_free_text: z.boolean(),
    required: z.boolean(),
  }).strict()).min(1).max(5),
  effect: z.literal("CONTEXT_ONLY"),
}).strict();

export const BridgeEventPayloadSchemas = {
  "turn.started": z.object({
    model_profile_ref: BridgeRefSchema,
    capability_revision: BridgeRefSchema,
    bridge_version: BridgeRefSchema,
    provider_request_ref: NullableRefSchema,
    continuation_of: z.enum(["NONE", "TOOL_RESULTS", "INTERACTION_RESULT"]),
  }).strict(),
  "text.delta": z.object({ block_index: NonNegativeIntSchema, text: z.string().max(65_536) }).strict(),
  "tool.call.completed": z.object({
    tool_call_id: BridgeRefSchema,
    name: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
    arguments: z.record(z.string(), z.unknown()),
    arguments_complete: z.literal(true),
  }).strict(),
  "interaction.requested": BridgeUserInteractionSchema,
  "usage.updated": z.object({ receipt: BridgeUsageReceiptSchema }).strict(),
  "turn.completed": z.object({
    terminal_reason: z.enum(["END_TURN", "AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION", "MAX_OUTPUT_TOKENS", "BUDGET_REACHED"]),
    pending_tool_call_ids: z.array(BridgeRefSchema),
    pending_interaction_id: NullableRefSchema,
    final_usage_receipt_id: NullableRefSchema,
    notices: z.array(z.enum(["CACHE_OPTION_REJECTED", "CACHE_UNAVAILABLE_CONTINUED", "USAGE_NOT_REPORTED"])),
  }).strict(),
  "turn.failed": z.object({ error: BridgeErrorSchema }).strict(),
  "turn.cancelled": z.object({
    requested_by: z.enum(["USER", "POLICY", "BUDGET", "SYSTEM"]),
    provider_stop: z.enum(["CONFIRMED", "BEST_EFFORT", "UNSUPPORTED"]),
    quantbt_effect: z.literal("NONE_MODEL_TURN_ONLY"),
    partial_usage_receipt_id: NullableRefSchema,
  }).strict(),
} as const;

const EventEnvelopeShape = {
  schema_version: z.literal("ai_native.agent_bridge.event.v1"),
  event_id: BridgeRefSchema,
  turn_id: BridgeRefSchema,
  attempt_id: BridgeRefSchema,
  sequence: z.number().int().min(1),
  step_index: NonNegativeIntSchema,
  emitted_at: DateTimeSchema.optional(),
};

const eventOf = <K extends keyof typeof BridgeEventPayloadSchemas>(type: K) =>
  z.object({ ...EventEnvelopeShape, type: z.literal(type), payload: BridgeEventPayloadSchemas[type] }).strict();

export const BridgeEventSchema = z.discriminatedUnion("type", [
  eventOf("turn.started"),
  eventOf("text.delta"),
  eventOf("tool.call.completed"),
  eventOf("interaction.requested"),
  eventOf("usage.updated"),
  eventOf("turn.completed"),
  eventOf("turn.failed"),
  eventOf("turn.cancelled"),
]);

// -------------------------------------------------------------- tool result

const ToolResultBase = {
  schema_version: z.literal("ai_native.agent_bridge.tool_result.v1"),
  turn_id: BridgeRefSchema,
  attempt_id: BridgeRefSchema,
  tool_call_id: BridgeRefSchema,
  request_key: BridgeRefSchema,
  operation_receipt_ref: NullableRefSchema,
  produced_at: DateTimeSchema.optional(),
};

export const BridgeToolResultSchema = z.union([
  z.object({
    ...ToolResultBase,
    outcome: z.literal("SUCCEEDED"),
    output: z.object({
      kind: z.enum(["INLINE_BOUNDED", "ARTIFACT_REF"]),
      content: z.string().max(32_768).nullable(),
      artifact_ref: NullableRefSchema,
      truncated: z.boolean(),
      content_trust: z.literal("UNTRUSTED_TOOL_OUTPUT"),
    }).strict(),
  }).strict(),
  z.object({
    ...ToolResultBase,
    outcome: z.enum(["FAILED", "DENIED", "CANCELLED", "TIMED_OUT"]),
    failure: z.object({
      code: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/),
      message_safe: z.string().min(1).max(500),
      retryable: z.boolean(),
    }).strict(),
  }).strict(),
]);

// ------------------------------------------------------- interaction result

export const BridgeInteractionResultSchema = z.object({
  schema_version: z.literal("ai_native.agent_bridge.interaction_result.v1"),
  interaction_id: BridgeRefSchema,
  task_id: BridgeRefSchema,
  turn_id: BridgeRefSchema,
  attempt_id: BridgeRefSchema,
  expected_revision: z.number().int().min(1),
  request_key: BridgeRefSchema,
  actor_context_ref: BridgeRefSchema,
  response: z.union([
    z.object({
      kind: z.literal("ANSWERED"),
      answers: z.array(z.object({
        question_id: BridgeRefSchema,
        option_ids: z.array(BridgeRefSchema),
        free_text: z.string().max(4_000).nullable(),
      }).strict()).min(1),
    }).strict(),
    z.object({ kind: z.literal("SKIPPED") }).strict(),
  ]),
  effect: z.literal("CONTEXT_ONLY"),
  responded_at: DateTimeSchema.optional(),
}).strict();

// ------------------------------------------------- TS-only port results (D-8)

export const BridgeTurnStatusSchema = z.object({
  state: z.enum(["STREAMING", "AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION", "COMPLETED", "FAILED", "CANCELLED", "UNKNOWN"]),
  last_sequence: NonNegativeIntSchema,
  resumable: z.boolean(),
  capability_revision: z.string().min(1).max(200),
}).strict();

export const BridgeSubmitAckSchema = z.union([z.object({ accepted: z.literal(true), duplicate: z.boolean() }).strict(), BridgeErrorSchema]);

export const BridgeCancelOutcomeSchema = z.union([BridgeEventPayloadSchemas["turn.cancelled"], BridgeErrorSchema]);

/** schema_version → zod mirror, as `validate_fixtures.py` maps documents to JSON Schemas. */
export const BRIDGE_DOCUMENT_SCHEMAS: Readonly<Record<string, z.ZodTypeAny>> = Object.freeze({
  "ai_native.agent_bridge.request.v1": BridgeRequestSchema,
  "ai_native.agent_bridge.event.v1": BridgeEventSchema,
  "ai_native.agent_bridge.error.v1": BridgeErrorSchema,
  "ai_native.agent_bridge.capabilities.v1": BridgeCapabilitiesSchema,
  "ai_native.context_delivery_plan.v1": BridgeContextDeliveryPlanSchema,
  "ai_native.agent_bridge.usage_receipt.v1": BridgeUsageReceiptSchema,
  "ai_native.agent_bridge.tool_result.v1": BridgeToolResultSchema,
  "ai_native.agent_bridge.interaction_result.v1": BridgeInteractionResultSchema,
});

/** Validate one bridge document by its `schema_version`; an unknown version is refused. */
export function validateBridgeDocument(doc: unknown): { ok: true } | { ok: false; reason: string } {
  const version = typeof doc === "object" && doc !== null ? (doc as { schema_version?: unknown }).schema_version : undefined;
  const schema = typeof version === "string" ? BRIDGE_DOCUMENT_SCHEMAS[version] : undefined;
  if (!schema) return { ok: false, reason: `unknown schema_version ${String(version)}` };
  const parsed = schema.safeParse(doc);
  return parsed.success ? { ok: true } : { ok: false, reason: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).slice(0, 3).join("; ") };
}
