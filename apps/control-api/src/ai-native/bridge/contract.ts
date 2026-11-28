/**
 * AI Native Agent Bridge v1 · TypeScript mirror of the eight bridge schemas in
 * `packages/contracts/ai-native/bridge/*.v1.json` (1.0.0-proposed, PENDING
 * BOBBY BASELINE) plus the in-process `AgentBridgePort` of
 * PROVIDER_BRIDGE_CONTRACT_V1 §4 (DX-25; API_AND_TOOL §6 corrected to match).
 *
 * Types only. This file never implements a bridge, never calls a provider,
 * never holds or names a secret (connection_ref is a handle), and never lets a
 * bridge event grant approval or compute: interactions are CONTEXT_ONLY and a
 * cancelled model turn never cancels a QuantBT run. Provider-native
 * continuation stays inside the bridge and has no type here.
 */

/** Bridge `ref` grammar `^[A-Za-z0-9][A-Za-z0-9_.:\-]{0,199}$`. */
export type BridgeRef = string;
/** ISO-8601 date-time (bridge timestamps); the public API uses `*_utc_ms`. */
export type BridgeDateTime = string;
/** Unknown or unreported quantity: null, never 0. */
export type BridgeCount = number | null;

export const BRIDGE_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

export const BRIDGE_SCHEMA_VERSIONS = {
  capabilities: "ai_native.agent_bridge.capabilities.v1",
  request: "ai_native.agent_bridge.request.v1",
  contextDeliveryPlan: "ai_native.context_delivery_plan.v1",
  event: "ai_native.agent_bridge.event.v1",
  error: "ai_native.agent_bridge.error.v1",
  toolResult: "ai_native.agent_bridge.tool_result.v1",
  interactionResult: "ai_native.agent_bridge.interaction_result.v1",
  usageReceipt: "ai_native.agent_bridge.usage_receipt.v1",
  userInteraction: "ai_native.user_interaction.v1",
} as const;

export const BRIDGE_CONTRACT_VERSION = "1.0.0-proposed";

// ------------------------------------------------------------- capabilities

export type BridgeAuthMode = "SERVER_HELD_API_KEY" | "OFFICIAL_ACCOUNT_CONNECTION" | "TEST_ADAPTER";
export type BridgeBillingMode = "METERED_API" | "SUBSCRIPTION_QUOTA" | "NONE_TEST" | "UNKNOWN";
export type BridgeConnectionOwner = "USER" | "WORKSPACE" | "PLATFORM";
export type BridgeExchangeLoopMode = "SDK_LOOP_WITH_GATEWAY_CALLBACK" | "STEPWISE_CONTINUATION";
export type BridgeRuntimeLabel = "TEST_ADAPTER" | "REAL_PROVIDER" | "NOT_ENABLED";

export interface BridgeConnectionV1 {
  connection_ref: BridgeRef;
  state: "CONNECTED" | "DISCONNECTED" | "REVOKED" | "NOT_ENABLED";
  auth_mode: BridgeAuthMode;
  billing_mode: BridgeBillingMode;
  connection_owner: BridgeConnectionOwner;
}

export interface BridgeModelProfileV1 {
  model_profile_ref: BridgeRef;
  provider: BridgeRef;
  model: BridgeRef;
  transport: BridgeRef;
  auth_mode: BridgeAuthMode;
  billing_mode: BridgeBillingMode;
  connection_owner: BridgeConnectionOwner;
  capability_revision: BridgeRef;
  runtime_label: BridgeRuntimeLabel;
  features: {
    streaming: boolean;
    tool_calling: boolean;
    parallel_tool_calls: boolean;
    images: boolean;
    files: boolean;
    resume: "REPLAY_FROM_SEQUENCE" | "STATUS_ONLY" | "UNSUPPORTED";
    cancel: "SUPPORTED" | "BEST_EFFORT" | "UNSUPPORTED";
    max_suspend_seconds: number | null;
  };
  limits: {
    max_context_tokens: number | null;
    max_output_tokens: number | null;
    max_tool_calls_per_step: number | null;
  };
  cache: {
    support: "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN";
    resolved_for: {
      model: BridgeRef;
      transport: BridgeRef;
      auth_mode: BridgeAuthMode;
      billing_mode: BridgeBillingMode;
      bridge_version: BridgeRef;
    };
    options_resolved_by: "PROVIDER_ADAPTER";
    write_category: "SEPARATE" | "CONFIRMED_ABSENT" | "UNKNOWN";
    usage_reporting: "REPORTED" | "PARTIAL" | "NOT_REPORTED";
    isolation_scope: "PER_USER_CONNECTION" | "PER_WORKSPACE" | "PROVIDER_ORG" | "UNKNOWN";
  };
  usage: {
    usage_schema_ref: BridgeRef;
    mapping_version: BridgeRef;
    cost_reported: boolean;
  };
}

/** `capabilities.v1.json` — get_capabilities result. */
export interface CapabilitiesV1 {
  schema_version: "ai_native.agent_bridge.capabilities.v1";
  bridge_version: BridgeRef;
  contract: {
    contract_version: string;
    supported_schema_versions: BridgeRef[];
    accepts_context_delivery_plan: boolean;
    exchange_loop_mode: BridgeExchangeLoopMode;
    deprecated_schema_versions?: BridgeRef[];
  };
  policy_revision: BridgeRef;
  capability_revision: BridgeRef;
  connections: BridgeConnectionV1[];
  model_profiles: BridgeModelProfileV1[];
  built_in_tools_policy: {
    sdk_shell: "DISABLED" | "SANDBOX_ONLY";
    sdk_file_write: "DISABLED" | "SANDBOX_ONLY";
    sdk_network: "DISABLED" | "ALLOWLIST_ONLY";
    /** Always empty: no SDK tool is auto-approved. */
    auto_approved_tools: [];
    business_tools_via_gateway_only: true;
  };
  generated_at?: BridgeDateTime;
}

// ---------------------------------------------------- context delivery plan

export type ContextBlockKind =
  | "TRUSTED_POLICY"
  | "TRUSTED_RUNTIME_REFERENCE"
  | "APPROVED_SKILL"
  | "UNTRUSTED_REFERENCE_DATA"
  | "CURRENT_TASK_DATA";

/** Stable-first order of the blocks (API_AND_TOOL §7). */
export const CONTEXT_BLOCK_ORDER: readonly ContextBlockKind[] = [
  "TRUSTED_POLICY",
  "TRUSTED_RUNTIME_REFERENCE",
  "APPROVED_SKILL",
  "UNTRUSTED_REFERENCE_DATA",
  "CURRENT_TASK_DATA",
];

export interface ContextDeliveryBlockV1 {
  ref: BridgeRef;
  kind: ContextBlockKind;
  stability: "VERSIONED" | "PINNED_REVISION" | "DYNAMIC";
  /** `sha256:<64 hex>`. */
  digest?: string;
  token_estimate?: number | null;
  sensitivity?: "PUBLIC_IN_WORKSPACE" | "WORKSPACE_PRIVATE" | "USER_PRIVATE" | "RESTRICTED";
  acl_scope_ref?: BridgeRef;
}

/** `context_delivery_plan.v1.json`. */
export interface ContextDeliveryPlanV1 {
  schema_version: "ai_native.context_delivery_plan.v1";
  context_manifest_ref: BridgeRef;
  instruction_pack_ref: BridgeRef;
  prompt_layout_version: BridgeRef;
  cache_policy_ref: BridgeRef;
  security_scope_ref: BridgeRef;
  blocks: [ContextDeliveryBlockV1, ...ContextDeliveryBlockV1[]];
  reuse_intent: "NORMAL_WORKFLOW_ONLY" | "NO_REUSE";
  on_cache_unavailable: "CONTINUE_WITHIN_BUDGET" | "FAIL_TURN";
}

// ------------------------------------------------------------------ request

export interface BridgeResumeV1 {
  after_sequence: number;
  reason: "STREAM_LOST" | "CONSUMER_RESTART";
}

/** `request.v1.json` — start_turn / resume_turn envelope. No secret field exists. */
export interface BridgeRequestV1 {
  schema_version: "ai_native.agent_bridge.request.v1";
  task_id: BridgeRef;
  turn_id: BridgeRef;
  attempt_id: BridgeRef;
  /** `turn_id:attempt_id`; a resume reuses it. */
  request_key: string;
  actor_context_ref: BridgeRef;
  connection_ref: BridgeRef;
  model_profile_ref: BridgeRef;
  instruction_pack_ref: BridgeRef;
  context_manifest_ref: BridgeRef;
  message_bundle_ref: BridgeRef;
  tool_catalog_ref: BridgeRef;
  budget_ref: BridgeRef;
  policy_revision: BridgeRef;
  context_delivery_plan?: ContextDeliveryPlanV1;
  resume?: BridgeResumeV1;
}

// -------------------------------------------------------------------- error

export type BridgeErrorCode =
  | "PROVIDER_UNAVAILABLE"
  | "QUOTA_EXCEEDED"
  | "TIMEOUT"
  | "MALFORMED_TOOL_CALL"
  | "CANCELLED"
  | "CONTEXT_TOO_LARGE"
  | "CAPABILITY_UNSUPPORTED"
  | "AUTH_REVOKED";

export type BridgeConsumerAction =
  | "RETRY_SAME_ATTEMPT"
  | "RECONCILE_RECEIPTS_FIRST"
  | "NEW_ATTEMPT"
  | "WAIT_USER"
  | "SHRINK_CONTEXT"
  | "RECONNECT_CONNECTION"
  | "NONE";

export type BridgeSideEffectState = "NONE_DISPATCHED" | "TOOL_RESULTS_COMMITTED" | "UNKNOWN";

/** `error.v1.json`. */
export interface BridgeErrorV1 {
  schema_version: "ai_native.agent_bridge.error.v1";
  code: BridgeErrorCode;
  retryable: boolean;
  consumer_action: BridgeConsumerAction;
  side_effect_state: BridgeSideEffectState;
  auto_fallback: false;
  retry_after_seconds?: number | null;
  tool_call_id?: BridgeRef | null;
  provider_request_ref?: BridgeRef | null;
  raw_error_ref?: BridgeRef | null;
  message_safe: string;
  occurred_at?: BridgeDateTime;
}

// ------------------------------------------------------------ usage receipt

export type BridgeUsageBasis = "REPORTED" | "DERIVED" | "CONFIRMED_ABSENT" | "UNKNOWN";

/** `usage_receipt.v1.json`. Upsert key = provider_request_ref + usage_revision. */
export interface UsageReceiptV1 {
  schema_version: "ai_native.agent_bridge.usage_receipt.v1";
  receipt_id: BridgeRef;
  turn_id: BridgeRef;
  attempt_id: BridgeRef;
  provider_request_ref: BridgeRef;
  model_profile_ref: BridgeRef;
  usage_revision: number;
  marker: "CUMULATIVE_SNAPSHOT" | "FINAL";
  mapping_version: BridgeRef;
  usage_schema_ref: BridgeRef;
  availability: "REPORTED" | "PARTIAL" | "NOT_REPORTED" | "ESTIMATED";
  cache_outcome:
    | "NO_CACHE_SUPPORT"
    | "USAGE_NOT_REPORTED"
    | "COLD_WRITE"
    | "PARTIAL_READ"
    | "WARM_READ"
    | "CACHE_OPTION_REJECTED"
    | "NO_READ_NO_WRITE"
    | "UNKNOWN";
  quantities: {
    ordinary_input_tokens: BridgeCount;
    cache_read_input_tokens: BridgeCount;
    cache_write_input_tokens: BridgeCount;
    cache_write_buckets: { bucket_ref: BridgeRef; tokens: number }[];
    input_total_tokens: BridgeCount;
    output_tokens: BridgeCount;
    reasoning_tokens_in_output: BridgeCount;
  };
  category_basis: {
    ordinary_input: BridgeUsageBasis;
    cache_read: BridgeUsageBasis;
    cache_write: BridgeUsageBasis;
    output: BridgeUsageBasis;
  };
  cost: {
    state: "UNKNOWN" | "SUBSCRIPTION_QUOTA_NOT_PRICED" | "PRICEABLE_BY_SNAPSHOT";
    pricing_ref: BridgeRef | null;
  };
  raw_usage_ref: BridgeRef | null;
  recorded_at?: BridgeDateTime;
}

// --------------------------------------------------------- user interaction

export interface UserInteractionOptionV1 {
  id: BridgeRef;
  label: string;
  description?: string;
}

export interface UserInteractionQuestionV1 {
  id: BridgeRef;
  type: "single_choice" | "multi_choice" | "free_text";
  prompt?: string;
  options: UserInteractionOptionV1[];
  allow_free_text: boolean;
  required: boolean;
}

/** `ai_native.user_interaction.v1` as emitted over the bridge (always AWAITING_USER, CONTEXT_ONLY). */
export interface UserInteractionV1 {
  schema_version: "ai_native.user_interaction.v1";
  interaction_id: BridgeRef;
  task_id: BridgeRef;
  revision: number;
  kind: "clarification" | "suggestion";
  status: "AWAITING_USER";
  title: string;
  questions: UserInteractionQuestionV1[];
  effect: "CONTEXT_ONLY";
}

// -------------------------------------------------------------------- event

export interface TurnStartedPayloadV1 {
  model_profile_ref: BridgeRef;
  capability_revision: BridgeRef;
  bridge_version: BridgeRef;
  provider_request_ref: BridgeRef | null;
  continuation_of: "NONE" | "TOOL_RESULTS" | "INTERACTION_RESULT";
}

export interface TextDeltaPayloadV1 {
  block_index: number;
  text: string;
}

/** Arguments are always complete; partial arguments are never emitted (HF-V1-06). */
export interface ToolCallCompletedPayloadV1 {
  tool_call_id: BridgeRef;
  name: string;
  arguments: Record<string, unknown>;
  arguments_complete: true;
}

export interface UsageUpdatedPayloadV1 {
  receipt: UsageReceiptV1;
}

export type TurnTerminalReason =
  | "END_TURN"
  | "AWAITING_TOOL_RESULTS"
  | "AWAITING_INTERACTION"
  | "MAX_OUTPUT_TOKENS"
  | "BUDGET_REACHED";

export interface TurnCompletedPayloadV1 {
  terminal_reason: TurnTerminalReason;
  pending_tool_call_ids: BridgeRef[];
  pending_interaction_id: BridgeRef | null;
  final_usage_receipt_id: BridgeRef | null;
  notices: ("CACHE_OPTION_REJECTED" | "CACHE_UNAVAILABLE_CONTINUED" | "USAGE_NOT_REPORTED")[];
}

export interface TurnFailedPayloadV1 {
  error: BridgeErrorV1;
}

export interface TurnCancelledPayloadV1 {
  requested_by: "USER" | "POLICY" | "BUDGET" | "SYSTEM";
  provider_stop: "CONFIRMED" | "BEST_EFFORT" | "UNSUPPORTED";
  /** cancel_model_turn never cancels a QuantBT run. */
  quantbt_effect: "NONE_MODEL_TURN_ONLY";
  partial_usage_receipt_id: BridgeRef | null;
}

export interface BridgeEventPayloadMapV1 {
  "turn.started": TurnStartedPayloadV1;
  "text.delta": TextDeltaPayloadV1;
  "tool.call.completed": ToolCallCompletedPayloadV1;
  "interaction.requested": UserInteractionV1;
  "usage.updated": UsageUpdatedPayloadV1;
  "turn.completed": TurnCompletedPayloadV1;
  "turn.failed": TurnFailedPayloadV1;
  "turn.cancelled": TurnCancelledPayloadV1;
}

export type BridgeEventType = keyof BridgeEventPayloadMapV1;

export const BRIDGE_EVENT_TYPES: readonly BridgeEventType[] = [
  "turn.started",
  "text.delta",
  "tool.call.completed",
  "interaction.requested",
  "usage.updated",
  "turn.completed",
  "turn.failed",
  "turn.cancelled",
];

/** `event.v1.json` — tagged union on `type`. sequence is contiguous per turn_id + attempt_id. */
export type BridgeEventV1 = {
  [K in BridgeEventType]: {
    schema_version: "ai_native.agent_bridge.event.v1";
    event_id: BridgeRef;
    turn_id: BridgeRef;
    attempt_id: BridgeRef;
    sequence: number;
    step_index: number;
    emitted_at?: BridgeDateTime;
    type: K;
    payload: BridgeEventPayloadMapV1[K];
  };
}[BridgeEventType];

// -------------------------------------------------------------- tool result

export type ToolResultOutcome = "SUCCEEDED" | "FAILED" | "DENIED" | "CANCELLED" | "TIMED_OUT";

interface ToolResultBaseV1 {
  schema_version: "ai_native.agent_bridge.tool_result.v1";
  turn_id: BridgeRef;
  attempt_id: BridgeRef;
  tool_call_id: BridgeRef;
  /** `turn_id:attempt_id:tool_call_id`; a retry with the same key never re-runs the tool. */
  request_key: BridgeRef;
  /** Null only when nothing was dispatched. */
  operation_receipt_ref: BridgeRef | null;
  produced_at?: BridgeDateTime;
}

export interface ToolResultOutputV1 {
  kind: "INLINE_BOUNDED" | "ARTIFACT_REF";
  content: string | null;
  artifact_ref: BridgeRef | null;
  truncated: boolean;
  content_trust: "UNTRUSTED_TOOL_OUTPUT";
}

export interface ToolResultFailureV1 {
  code: string;
  message_safe: string;
  retryable: boolean;
}

/** `tool_result.v1.json` — output on success, failure otherwise, never both. */
export type ToolResultV1 =
  | (ToolResultBaseV1 & { outcome: "SUCCEEDED"; output: ToolResultOutputV1; failure?: never })
  | (ToolResultBaseV1 & { outcome: Exclude<ToolResultOutcome, "SUCCEEDED">; failure: ToolResultFailureV1; output?: never });

// ------------------------------------------------------- interaction result

export interface InteractionAnswerV1 {
  question_id: BridgeRef;
  option_ids: BridgeRef[];
  free_text: string | null;
}

/** `interaction_result.v1.json` — CAS on expected_revision is checked before forwarding. */
export interface InteractionResultV1 {
  schema_version: "ai_native.agent_bridge.interaction_result.v1";
  interaction_id: BridgeRef;
  task_id: BridgeRef;
  turn_id: BridgeRef;
  attempt_id: BridgeRef;
  expected_revision: number;
  /** `interaction_id:expected_revision`. */
  request_key: BridgeRef;
  actor_context_ref: BridgeRef;
  response: { kind: "ANSWERED"; answers: [InteractionAnswerV1, ...InteractionAnswerV1[]] } | { kind: "SKIPPED" };
  effect: "CONTEXT_ONLY";
  responded_at?: BridgeDateTime;
}

// --------------------------------------------------------------------- port

/** Handle of one model exchange (PROVIDER_BRIDGE_CONTRACT_V1 §4). */
export interface TurnHandle {
  turnId: string;
  attemptId: string;
  requestKey: string;
}

export type CancelReason = "USER" | "POLICY" | "BUDGET";

/** Result of cancelModelTurn: the turn.cancelled payload, or a typed failure. */
export type CancelOutcome = TurnCancelledPayloadV1 | BridgeErrorV1;

/** get_turn_status result (CI-03: no JSON Schema yet). */
export interface TurnStatus {
  state:
    | "STREAMING"
    | "AWAITING_TOOL_RESULTS"
    | "AWAITING_INTERACTION"
    | "COMPLETED"
    | "FAILED"
    | "CANCELLED"
    | "UNKNOWN";
  last_sequence: number;
  resumable: boolean;
  capability_revision: string;
}

/** Port I/O names as API_AND_TOOL §6 spells them. */
export type Capabilities = CapabilitiesV1;
export type BridgeRequest = BridgeRequestV1;
export type BridgeEvent = BridgeEventV1;
export type ToolResult = ToolResultV1;
export type InteractionResult = InteractionResultV1;

/** get_capabilities query (PROVIDER_BRIDGE_CONTRACT_V1 §4). */
export interface CapabilitiesQuery {
  connectionRef: string;
  actorContextRef: string;
}

/** stream_turn options: replay strictly after a bridge sequence; abort on Stop. */
export interface StreamTurnOptions {
  afterSequence?: number;
  signal?: AbortSignal;
}

/** submit_* acknowledgement; duplicate=true means the same request_key was seen and nothing re-ran. */
export type SubmitAck = { accepted: true; duplicate: boolean } | BridgeErrorV1;

/** resume_turn body: the original request plus `resume` (same request_key). */
export type ResumeTurnRequest = BridgeRequestV1 & { resume: BridgeResumeV1 };

/**
 * In-process AgentBridgePort, shape of PROVIDER_BRIDGE_CONTRACT_V1 §4 (DX-25,
 * STEPWISE_CONTINUATION). `startTurn` opens one model exchange and returns a
 * handle; `streamTurn` yields the normalized events of the current step;
 * after `submitToolResults` / `submitInteractionResult` the consumer calls
 * `streamTurn` again. The consumer persists every event before acting on it.
 * No implementation lives in this file.
 */
export interface AgentBridgePort {
  getCapabilities(query: CapabilitiesQuery): Promise<Capabilities>;
  startTurn(req: BridgeRequest): Promise<TurnHandle>;
  streamTurn(handle: TurnHandle, options?: StreamTurnOptions): AsyncIterable<BridgeEvent>;
  submitToolResults(handle: TurnHandle, results: readonly ToolResult[]): Promise<SubmitAck>;
  submitInteractionResult(handle: TurnHandle, result: InteractionResult): Promise<SubmitAck>;
  cancelModelTurn(handle: TurnHandle, reason: CancelReason): Promise<CancelOutcome>;
  getTurnStatus(handle: TurnHandle): Promise<TurnStatus>;
  resumeTurn(req: ResumeTurnRequest): Promise<TurnHandle>;
}
