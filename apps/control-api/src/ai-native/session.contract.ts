/**
 * AI Native Loop ANX-01 · session / task / turn / event / interaction /
 * context / usage contracts (status PROPOSED, baseline 7818d563 received 2026-10-22).
 *
 * The zod schemas mirror `packages/contracts/openapi/ai-native-session.openapi.json`
 * one to one; `test/ai-native-session.contract.spec.ts` checks both agree.
 *
 * What this contract never does: it never carries a provider payload, provider
 * continuation, raw tool arguments or raw tool output, a secret, a relation
 * name or SQL to the browser; it never lets the browser choose an id (every
 * id is server-generated `xxx_` + 20 base32 characters); it never turns an
 * interaction answer or a task control into an approval, a QuantBT run or a
 * run cancellation; a missing counter is `null` with an availability, never 0.
 */

import { z } from "zod";

// ---------------------------------------------------------------- primitives

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const INT32 = 2_147_483_647;

function aiNativeId<P extends string>(prefix: P) {
  return z.string().length(24).regex(new RegExp(`^${prefix}_[a-z2-7]{20}$`));
}

/** Generic id grammar shared by every AI Native id kind. */
export const AiNativeIdPattern = /^[a-z]{3}_[a-z2-7]{20}$/;

export const AiNativeWorkspaceIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
export const AiNativeSessionIdSchema = aiNativeId("ses");
export const AiNativeTaskIdSchema = aiNativeId("tsk");
export const AiNativeTurnIdSchema = aiNativeId("trn");
export const AiNativeAttemptIdSchema = aiNativeId("att");
export const AiNativeEventIdSchema = aiNativeId("evt");
export const AiNativeInteractionIdSchema = aiNativeId("int");
export const AiNativeContextManifestIdSchema = aiNativeId("ctx");
export const AiNativeCheckpointIdSchema = aiNativeId("chk");
export const AiNativeUsageIdSchema = aiNativeId("usg");

/** Opaque server-resolved reference (bridge `ref` grammar). Never a URL or path. */
export const AiNativeRefSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/);
export const AiNativeViewContextIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
export const AiNativeIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/);
export const AiNativeClientMessageIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/);
export const AiNativeReasonCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/);
export const AiNativeDigestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const SequenceSchema = z.number().int().nonnegative().max(MAX_SAFE);
const RevisionSchema = z.number().int().nonnegative().max(INT32);
const SnapshotRevisionSchema = z.number().int().nonnegative().max(MAX_SAFE);
const PositiveRevisionSchema = z.number().int().min(1).max(INT32);
const TokenCountSchema = z.number().int().nonnegative().max(MAX_SAFE);
const CountSchema = z.number().int().nonnegative();
const ToolNameSchema = z.string().max(128).regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);

// --------------------------------------------------------------------- enums

export const AiNativeSessionModeSchema = z.enum(["ASK", "BUILD"]);
export const AiNativeSessionStatusSchema = z.enum(["ACTIVE", "ARCHIVED"]);
export const AiNativeTaskKindSchema = z.enum(["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"]);
/** Task axis (01_IA §17.1); never merged with run / approval / evidence axes. */
export const AiNativeTaskStateSchema = z.enum([
  "IDLE",
  "RUNNING",
  "WAITING_INPUT",
  "WAITING_APPROVAL",
  "WAITING_RESOURCE",
  "PAUSED",
  "STOPPED",
  "COMPLETED",
  "FAILED",
]);
export const AiNativeTurnRoleSchema = z.enum(["USER", "AGENT"]);
export const AiNativeTurnStatusSchema = z.enum(["PENDING", "STREAMING", "COMPLETED", "FAILED", "CANCELLED"]);
export const AiNativeAttemptStatusSchema = z.enum([
  "PENDING",
  "STREAMING",
  "AWAITING_TOOL_RESULTS",
  "AWAITING_INTERACTION",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);
export const AiNativeTaskControlSchema = z.enum(["STOP", "PAUSE", "RESUME", "BRANCH", "STEER"]);
/** ANX-01 subset of 01_IA §18.1; later phases append. */
export const AiNativeEffectClassSchema = z.enum(["CHAT", "READ_AUTHORIZED", "CONTEXT_ONLY", "TASK_CONTROL", "APPLY_WORKSPACE"]);
export const AiNativeUsageAvailabilitySchema = z.enum(["REPORTED", "PARTIAL", "NOT_REPORTED", "UNKNOWN"]);
export const AiNativeRuntimeLabelSchema = z.enum(["TEST_ADAPTER", "REAL_PROVIDER", "NOT_ENABLED"]);
export const AI_NATIVE_CONTEXT_COMPONENT_KEYS = [
  "actor",
  "intent",
  "source",
  "data",
  "runtime",
  "parameter",
  "evaluation",
  "evidence",
  "ui",
  "instruction",
] as const;
export const AiNativeContextComponentKeySchema = z.enum(AI_NATIVE_CONTEXT_COMPONENT_KEYS);
export const AiNativeContextComponentStateSchema = z.enum(["UNBOUND", "BOUND", "STALE", "DENIED"]);
export const AiNativeContextRefKindSchema = z.enum([
  "DATASET",
  "SYMBOL",
  "RUN",
  "EVIDENCE",
  "ALPHA",
  "ALPHA_VERSION",
  "DRAFT",
  "ARTIFACT",
  "UI_SELECTION",
  "CLOCK",
  "RANGE",
]);
/**
 * Closed affordance reason (DX-31). `AI_NATIVE_REASON_NONE` exactly when the
 * affordance is enabled; a new value is a contract change.
 */
export const AI_NATIVE_ACTION_REASON_CODES = [
  "AI_NATIVE_REASON_NO_SESSION",
  "AI_NATIVE_REASON_NO_WORKSPACE",
  "AI_NATIVE_REASON_NO_TASK",
  "AI_NATIVE_REASON_TASK_BUSY",
  "AI_NATIVE_REASON_TASK_NOT_RUNNING",
  "AI_NATIVE_REASON_INTERACTION_STALE",
  "AI_NATIVE_REASON_FLAG_OFF",
  "AI_NATIVE_REASON_NOT_IN_PHASE",
  "AI_NATIVE_REASON_PERMISSION",
  "AI_NATIVE_REASON_PROVIDER_UNAVAILABLE",
  "AI_NATIVE_REASON_BUDGET",
  "AI_NATIVE_REASON_NONE",
] as const;
export const AiNativeActionReasonCodeSchema = z.enum(AI_NATIVE_ACTION_REASON_CODES);

/**
 * ANX-01 allowlisted action ids (API_AND_TOOL §4); later phases append.
 * `turns.retry` (DX-52, effect CHAT) names in `target_ref` the agent turn a
 * `Retry turn` asks a new attempt of; it is offered only after a FAILED or
 * CANCELLED last attempt.
 */
export const AiNativeActionIdSchema = z.enum([
  "conversation.send",
  "context.update",
  "tasks.control",
  "interactions.reply",
  "navigation.resolve",
  "turns.retry",
]);

export const AI_NATIVE_EVENT_TYPES = [
  "turn.accepted",
  "turn.started",
  "text.delta",
  "tool.call.requested",
  "tool.call.completed",
  "interaction.requested",
  "interaction.answered",
  "usage.updated",
  "turn.completed",
  "turn.failed",
  "turn.cancelled",
  "task.state_changed",
  "context.updated",
  "snapshot.invalidated",
] as const;
export const AiNativeEventTypeSchema = z.enum(AI_NATIVE_EVENT_TYPES);

/** Codes this module emits (`AI_NATIVE_<SURFACE>_<KIND>`). */
export const AI_NATIVE_ERROR_CODES = [
  "AI_NATIVE_NOT_ENABLED",
  "AI_NATIVE_SESSION_INVALID",
  "AI_NATIVE_SESSION_NOT_FOUND",
  "AI_NATIVE_SESSION_UNAVAILABLE",
  "AI_NATIVE_SNAPSHOT_INVALID",
  "AI_NATIVE_EVENTS_INVALID",
  "AI_NATIVE_EVENTS_CAPACITY",
  "AI_NATIVE_CONTEXT_INVALID",
  "AI_NATIVE_MESSAGE_INVALID",
  "AI_NATIVE_TASK_INVALID",
  "AI_NATIVE_TASK_NOT_FOUND",
  "AI_NATIVE_TASK_BUSY",
  "AI_NATIVE_TURN_INVALID",
  "AI_NATIVE_TURN_NOT_FOUND",
  "AI_NATIVE_TURN_NOT_RETRYABLE",
  "AI_NATIVE_INTERACTION_INVALID",
  "AI_NATIVE_INTERACTION_NOT_FOUND",
  "AI_NATIVE_INTERACTION_SUPERSEDED",
  "AI_NATIVE_USAGE_INVALID",
  "AI_NATIVE_ACTIVITY_INVALID",
  "AI_NATIVE_REVISION_CONFLICT",
  "AI_NATIVE_IDEMPOTENCY_CONFLICT",
  "AI_NATIVE_CSRF_REJECTED",
  /* S2-B3 (S2_W2_COMMON frozen contract): profile records, decisions, exposure ledger. */
  "AI_NATIVE_PROFILE_INVALID",
  "AI_NATIVE_NOT_READABLE",
  "PROFILE_REF_NOT_RESOLVABLE",
  "OBSERVATION_VALUE_UNSOURCED",
  "ASSESSMENT_EVIDENCE_INSUFFICIENT",
  "PROFILE_REVISION_CONFLICT",
  "DECISION_NOT_PROPOSED",
] as const;
export const AiNativeErrorCodeSchema = z.enum(AI_NATIVE_ERROR_CODES);
export type AiNativeErrorCode = z.infer<typeof AiNativeErrorCodeSchema>;

/** One neutral message for 403 and 404 (F-04): existence is never disclosed. */
export const AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE = "AI Native resource was not found.";

// ------------------------------------------------------------------- context

export const AiNativeContextRefSchema = z.object({
  ref_kind: AiNativeContextRefKindSchema,
  ref: AiNativeRefSchema,
}).strict();

export const AiNativeContextComponentSchema = z.object({
  state: AiNativeContextComponentStateSchema,
  ref: AiNativeRefSchema.nullable(),
  digest: AiNativeDigestSchema.nullable(),
  summary: z.string().min(1).max(240).nullable(),
}).strict();

export const AiNativeContextManifestSchema = z.object({
  actor: AiNativeContextComponentSchema,
  intent: AiNativeContextComponentSchema,
  source: AiNativeContextComponentSchema,
  data: AiNativeContextComponentSchema,
  runtime: AiNativeContextComponentSchema,
  parameter: AiNativeContextComponentSchema,
  evaluation: AiNativeContextComponentSchema,
  evidence: AiNativeContextComponentSchema,
  ui: AiNativeContextComponentSchema,
  instruction: AiNativeContextComponentSchema,
}).strict();

const PinnedRefsSchema = z.array(AiNativeContextRefSchema).max(32);

export const AiNativeSessionContextSchema = z.object({
  revision: RevisionSchema,
  /** Ask / Build of this context revision (F2-05): the session's persisted mode, restored on reload. */
  mode: AiNativeSessionModeSchema,
  manifest: AiNativeContextManifestSchema,
  pinned_refs: PinnedRefsSchema,
}).strict();

// ------------------------------------------------------------------- session

export const AiNativeSessionCountsSchema = z.object({
  turns: CountSchema,
  tasks_active: CountSchema,
  interactions_awaiting: CountSchema,
}).strict();

export const AiNativeSessionSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  title: z.string().min(1).max(200).nullable(),
  mode: AiNativeSessionModeSchema,
  status: AiNativeSessionStatusSchema,
  context_revision: RevisionSchema,
  snapshot_revision: SnapshotRevisionSchema,
  event_cursor: SequenceSchema,
  task_state: AiNativeTaskStateSchema.nullable(),
  counts: AiNativeSessionCountsSchema,
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  last_activity_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeSessionListPageSchema = z.object({
  schema_version: z.literal("ai_native.session_list.v1"),
  /** The workspace this page lists; the browser names it on the first create (DX-28). */
  workspace_id: AiNativeWorkspaceIdSchema,
  items: z.array(AiNativeSessionSchema).max(50),
  next_cursor: z.string().min(1).max(512).nullable(),
  coverage: z.enum(["COMPLETE", "PARTIAL"]),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict();

/** `workspace_id` absent → the Portal session's workspace (DX-28); membership is checked either way. */
export const AiNativeSessionCreateRequestSchema = z.object({
  workspace_id: AiNativeWorkspaceIdSchema.optional(),
  title: z.string().min(1).max(200).optional(),
  mode: AiNativeSessionModeSchema,
  initial_context: z.object({ refs: PinnedRefsSchema }).strict().optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeSessionCreateResultSchema = z.object({
  schema_version: z.literal("ai_native.session_create.v1"),
  session: AiNativeSessionSchema,
  replayed: z.boolean(),
}).strict();

// ------------------------------------------------------------------ snapshot

export const AiNativeNavigationTargetSchema = z.object({
  target_key: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  ref: AiNativeRefSchema.nullable(),
}).strict();

export const AiNativeActionAffordanceSchema = z.object({
  action_id: AiNativeActionIdSchema,
  target_ref: AiNativeRefSchema.nullable(),
  context_revision: RevisionSchema,
  enabled: z.boolean(),
  reason_code: AiNativeActionReasonCodeSchema,
  reason_detail: z.string().min(1).max(240).optional(),
  required_inputs: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(16),
  approval_requirement: z.enum(["NONE", "CONFIRMATION", "APPROVAL"]),
  effect_class: AiNativeEffectClassSchema,
  cost_summary: z.string().min(1).max(240).nullable(),
  navigation_target: AiNativeNavigationTargetSchema.nullable(),
}).strict().superRefine((value, context) => {
  if (value.enabled !== (value.reason_code === "AI_NATIVE_REASON_NONE")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["reason_code"], message: "AI_NATIVE_REASON_NONE exactly when enabled" });
  }
});

export const AiNativeSelectedSchema = z.object({
  task_id: AiNativeTaskIdSchema.nullable(),
  turn_id: AiNativeTurnIdSchema.nullable(),
  run_ref: AiNativeRefSchema.nullable(),
  lane: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
  revision: z.string().min(1).max(160).nullable(),
}).strict();

/** Nine axes, never one enum. ANX-01 pins every axis except task. */
export const AiNativeSnapshotAxesSchema = z.object({
  task: AiNativeTaskStateSchema,
  approval: z.literal("NONE"),
  plan: z.null(),
  node: z.null(),
  run: z.null(),
  evidence: z.literal("UNBOUND"),
  review: z.literal("NOT_REQUESTED"),
  proposal: z.null(),
  draft_validation: z.literal("NOT_CHECKED"),
}).strict();

export const AiNativePendingAttentionSchema = z.object({
  kind: z.enum(["INTERACTION", "PROVIDER_FAILED", "STOPPED"]),
  ref: AiNativeRefSchema,
}).strict();

// ------------------------------------------------------------------ evidence

/** Where the evidence of a session comes from (NA-05 slice): one QuantBT run read, or a labelled fixture. */
export const AiNativeEvidenceSourceKindSchema = z.enum(["REAL", "FIXTURE"]);
/** The only run id grammar `research.read_evidence` accepts (`rrun_` + 32 lowercase hex). */
export const AiNativeEvidenceRunIdSchema = z.string().regex(/^rrun_[a-f0-9]{32}$/);
export const AiNativeEvidenceAvailabilitySchema = z.object({
  state: z.enum(["AVAILABLE", "NOT_PUBLISHED", "PENDING_SOURCE_CALLBACK", "LEGACY_METADATA_ONLY", "NOT_APPLICABLE"]),
  reason_code: AiNativeReasonCodeSchema.nullable(),
}).strict();
const EvidenceLabelSchema = z.string().min(1).max(191);

/**
 * The evidence card a successful `research.read_evidence` call persists on its
 * `tool.call.completed` event. Values are the Hub's, verbatim: nulls stay
 * null, nothing is rounded, and methodology claims are not read in this slice.
 */
export const AiNativeEvidenceCardSchema = z.object({
  kind: z.literal("EVIDENCE"),
  source_kind: AiNativeEvidenceSourceKindSchema,
  run_id: AiNativeEvidenceRunIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  revision: z.string().regex(/^p13r1_[0-9a-f]{64}$/).nullable(),
  etag: z.string().regex(/^W\/"p13h1_[0-9a-f]{64}"$/).nullable(),
  readiness: z.enum(["COMPLETE", "PARTIAL", "NOT_READY"]),
  availability: AiNativeEvidenceAvailabilitySchema,
  as_of_utc_ms: UtcMsSchema,
  read_at_utc_ms: UtcMsSchema,
  data: z.object({
    dataset_id: EvidenceLabelSchema.nullable(),
    symbol: EvidenceLabelSchema.nullable(),
    timeframe: EvidenceLabelSchema.nullable(),
    oos_observation_count: z.number().int().positive().max(2_000_000).nullable(),
  }).strict(),
  claims: z.literal("NOT_READ"),
  open_path: z.string().regex(/^\/research\/quantbt\/runs\/rrun_[a-f0-9]{32}\/evidence$/),
}).strict();

// ------------------------------------------------------------- read receipt

/**
 * S2 (ANX-02, DX-69/DX-70): the V11 §12 retrieval groups a research reader
 * belongs to. One reader per group; `lexical_discovery` is the bounded
 * per-workspace identifier index (DX-71).
 */
export const AI_NATIVE_READ_GROUPS = [
  "alpha_source_version",
  "runtime_capabilities",
  "data_requested_spec",
  "run_library_progress",
  "evidence_claims",
  "split_folds",
  "search_trials",
  "freeze_selection",
  "execution_replay_native",
  "series_episodes",
  "compare_lineage",
  "reports_artifacts_metadata",
  "lexical_discovery",
] as const;
export const AiNativeReadGroupSchema = z.enum(AI_NATIVE_READ_GROUPS);
/** A historical read and a current-source read are different operations and never merge (HF-V11-05). */
export const AiNativeReadLaneSchema = z.enum(["HISTORICAL", "CURRENT_SOURCE"]);
/** RF-05 CG-P13-09 refusal states of the retained current-source lane, carried verbatim. */
export const AiNativeReadLaneStateSchema = z.enum(["PENDING_SOURCE", "PENDING_RETENTION", "NOT_RETAINED_LEGACY", "NOT_RETAINED_TERMINAL"]);

/**
 * The only envelope of a research read (DX-70). `complete` is false whenever
 * a page, a budget cut or a section drop happened (V11 §12.7): a reader never
 * cuts and says complete. `absence` carries the upstream typed absence
 * verbatim (`PENDING_*`, `NOT_PUBLISHED`, `NOT_APPLICABLE`, a lane conflict
 * with its `lane_state`, or `NOT_AVAILABLE_IN_PROCESS`), never a zero.
 */
export const AiNativeReadReceiptSchema = z.object({
  kind: z.literal("READ_RECEIPT"),
  /** The upstream openapi operationId that was read (for example `researchEvidenceHubGetV1`). */
  operation_id: z.string().regex(/^research[A-Za-z0-9]{2,120}$/),
  group: AiNativeReadGroupSchema,
  source_kind: AiNativeEvidenceSourceKindSchema,
  ref: z.object({
    run_id: AiNativeRefSchema.optional(),
    alpha_id: AiNativeRefSchema.optional(),
    lane: AiNativeReadLaneSchema.optional(),
    revision: z.string().min(1).max(200).optional(),
    etag: z.string().min(1).max(200).optional(),
  }).strict(),
  read_at_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(2_048).nullable(),
  truncated: z.boolean(),
  row_count: z.number().int().nonnegative().max(1_000_000).optional(),
  absence: z.object({
    code: AiNativeReasonCodeSchema,
    detail: z.string().min(1).max(500),
    lane_state: AiNativeReadLaneStateSchema.optional(),
  }).strict().optional(),
}).strict().superRefine((value, context) => {
  if (value.complete && (value.truncated || value.continuation !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a truncated or continued read is never complete" });
  }
});

/** What a `tool.call.completed` event may carry as `card` (additive union on `kind`). */
export const AiNativeToolCardSchema = z.union([AiNativeEvidenceCardSchema, AiNativeReadReceiptSchema]);

export const AiNativeUsageSummaryLineSchema = z.object({
  availability: AiNativeUsageAvailabilitySchema,
  input_total_tokens: TokenCountSchema.nullable(),
  output_tokens: TokenCountSchema.nullable(),
}).strict();

export const AiNativeSessionSnapshotSchema = z.object({
  schema_version: z.literal("ai_native.session_snapshot.v1"),
  session_id: AiNativeSessionIdSchema,
  view_context_id: AiNativeViewContextIdSchema.nullable(),
  snapshot_revision: SnapshotRevisionSchema,
  event_cursor: SequenceSchema,
  server_time_utc_ms: UtcMsSchema,
  observed_at_utc_ms: UtcMsSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  context: AiNativeSessionContextSchema,
  selected: AiNativeSelectedSchema,
  axes: AiNativeSnapshotAxesSchema,
  counts: AiNativeSessionCountsSchema,
  available_actions: z.array(AiNativeActionAffordanceSchema).max(64),
  pending_attention: z.array(AiNativePendingAttentionSchema).max(32),
  artifact_refs: z.array(AiNativeRefSchema).max(64),
  usage_summary: AiNativeUsageSummaryLineSchema,
  /** NA-05: the evidence reader this deployment binds; absent when no reader is bound. */
  evidence_source: AiNativeEvidenceSourceKindSchema.optional(),
}).strict();

// ------------------------------------------------------------- context patch

export const AiNativeContextPatchRequestSchema = z.object({
  expected_revision: RevisionSchema,
  pin: z.array(AiNativeContextRefSchema).min(1).max(32).optional(),
  unpin: z.array(AiNativeContextRefSchema).min(1).max(32).optional(),
  mode: AiNativeSessionModeSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.pin === undefined && value.unpin === undefined && value.mode === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "one of pin, unpin or mode is required" });
  }
  const key = (item: { ref_kind: string; ref: string }) => `${item.ref_kind}\u0000${item.ref}`;
  const pinned = new Set((value.pin ?? []).map(key));
  if ((value.unpin ?? []).some((item) => pinned.has(key(item)))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["unpin"], message: "a ref cannot be pinned and unpinned in one patch" });
  }
});

export const AiNativeContextPatchResultSchema = z.object({
  schema_version: z.literal("ai_native.context_patch.v1"),
  session_id: AiNativeSessionIdSchema,
  context_revision: RevisionSchema,
  manifest: AiNativeContextManifestSchema,
  pinned_refs: PinnedRefsSchema,
}).strict();

// ------------------------------------------------------- task / turn / message

export const AiNativeTaskBindingSchema = z.object({
  context_revision: RevisionSchema,
  context_manifest_id: AiNativeContextManifestIdSchema,
  mode: AiNativeSessionModeSchema,
  pinned_refs: PinnedRefsSchema,
}).strict();

export const AiNativeTaskSchema = z.object({
  task_id: AiNativeTaskIdSchema,
  session_id: AiNativeSessionIdSchema,
  kind: AiNativeTaskKindSchema,
  state: AiNativeTaskStateSchema,
  state_reason: AiNativeReasonCodeSchema.nullable(),
  binding: AiNativeTaskBindingSchema,
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  stopped_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

export const AiNativeTurnSchema = z.object({
  turn_id: AiNativeTurnIdSchema,
  task_id: AiNativeTaskIdSchema,
  session_id: AiNativeSessionIdSchema,
  role: AiNativeTurnRoleSchema,
  client_message_id: AiNativeClientMessageIdSchema.nullable(),
  text: z.string().min(1).max(65_536).nullable(),
  context_manifest_id: AiNativeContextManifestIdSchema,
  status: AiNativeTurnStatusSchema,
  created_at_utc_ms: UtcMsSchema,
  completed_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

export const AiNativeTurnAttemptSchema = z.object({
  attempt_id: AiNativeAttemptIdSchema,
  turn_id: AiNativeTurnIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  bridge_version: AiNativeRefSchema.nullable(),
  status: AiNativeAttemptStatusSchema,
  terminal_reason: AiNativeReasonCodeSchema.nullable(),
  prefix_fingerprint: AiNativeDigestSchema.nullable(),
  started_at_utc_ms: UtcMsSchema.nullable(),
  ended_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

export const AiNativeMessageSendRequestSchema = z.object({
  client_message_id: AiNativeClientMessageIdSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
  text: z.string().min(1).max(16_000),
  mode: AiNativeSessionModeSchema,
  attachments: z.array(AiNativeContextRefSchema).max(8).optional(),
  context_revision: RevisionSchema,
}).strict();

/**
 * One message is two turns (DX-35): `turn` is the USER turn as sent; `attempt`
 * hangs on the AGENT turn, so `attempt.turn_id` is the agent turn id and never
 * equals `turn.turn_id`. After a retry, `attempt` is the new attempt.
 */
export const AiNativeTurnReceiptSchema = z.object({
  schema_version: z.literal("ai_native.turn_receipt.v1"),
  turn: AiNativeTurnSchema,
  task: AiNativeTaskSchema,
  attempt: AiNativeTurnAttemptSchema,
  replayed: z.boolean(),
}).strict();

/** Retry the last attempt of a turn (DX-30): only a key; everything else is already stored. */
export const AiNativeTurnRetryRequestSchema = z.object({
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeTaskControlRequestSchema = z.object({
  control: AiNativeTaskControlSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
  note: z.string().min(1).max(2_000).optional(),
}).strict();

export const AiNativeTaskControlResultSchema = z.object({
  schema_version: z.literal("ai_native.task_control.v1"),
  task: AiNativeTaskSchema,
  applied: z.boolean(),
  reason_code: AiNativeReasonCodeSchema.nullable(),
  replayed: z.boolean(),
}).strict();

// --------------------------------------------------------------- interaction

export const AiNativeInteractionOptionSchema = z.object({
  id: AiNativeRefSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(300).optional(),
}).strict();

export const AiNativeInteractionQuestionSchema = z.object({
  id: AiNativeRefSchema,
  type: z.enum(["single_choice", "multi_choice", "free_text"]),
  prompt: z.string().max(500).optional(),
  options: z.array(AiNativeInteractionOptionSchema).max(8),
  allow_free_text: z.boolean(),
  required: z.boolean(),
}).strict();

export const AiNativeInteractionAnswerSchema = z.object({
  question_id: AiNativeRefSchema,
  option_ids: z.array(AiNativeRefSchema).max(8).refine((ids) => new Set(ids).size === ids.length, "option_ids must not repeat"),
  free_text: z.string().min(1).max(4_000).nullable(),
}).strict();

/** Handoff §10.2 `ai_native.user_interaction.v1` as the Portal persists it. */
export const AiNativeInteractionSchema = z.object({
  schema_version: z.literal("ai_native.user_interaction.v1"),
  interaction_id: AiNativeInteractionIdSchema,
  task_id: AiNativeTaskIdSchema,
  turn_id: AiNativeTurnIdSchema,
  revision: PositiveRevisionSchema,
  context_revision: RevisionSchema,
  kind: z.enum(["clarification", "suggestion"]),
  status: z.enum(["AWAITING_USER", "ANSWERED", "SKIPPED", "SUPERSEDED"]),
  title: z.string().min(1).max(200),
  questions: z.array(AiNativeInteractionQuestionSchema).min(1).max(5),
  effect: z.literal("CONTEXT_ONLY"),
  answers: z.array(AiNativeInteractionAnswerSchema).min(1).max(5).nullable(),
  answered_at_utc_ms: UtcMsSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeInteractionReplyRequestSchema = z.object({
  revision: PositiveRevisionSchema,
  answers: z.array(AiNativeInteractionAnswerSchema).min(1).max(5).optional(),
  skipped: z.boolean().default(false),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict().superRefine((value, context) => {
  if (value.skipped && value.answers !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "a skipped reply carries no answers" });
  }
  if (!value.skipped && value.answers === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "answers are required unless skipped" });
  }
  const ids = (value.answers ?? []).map((answer) => answer.question_id);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "one answer per question id" });
  }
  for (const [index, answer] of (value.answers ?? []).entries()) {
    if (answer.option_ids.length === 0 && answer.free_text === null) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers", index], message: "an answer needs an option or free text" });
    }
  }
});

export const AiNativeInteractionReplyResultSchema = z.object({
  schema_version: z.literal("ai_native.interaction_reply.v1"),
  interaction: AiNativeInteractionSchema,
  turn: AiNativeTurnSchema.nullable(),
  replayed: z.boolean(),
}).strict();

// --------------------------------------------------------------------- usage

export const AiNativeUsageCountersSchema = z.object({
  ordinary_input_tokens: TokenCountSchema.nullable(),
  cache_read_input_tokens: TokenCountSchema.nullable(),
  cache_write_input_tokens: TokenCountSchema.nullable(),
  input_total_tokens: TokenCountSchema.nullable(),
  output_tokens: TokenCountSchema.nullable(),
}).strict();

export const AiNativeAttemptUsageSchema = z.object({
  attempt_id: AiNativeAttemptIdSchema,
  turn_id: AiNativeTurnIdSchema,
  availability: AiNativeUsageAvailabilitySchema,
  final: z.boolean(),
  receipts: CountSchema,
  counters: AiNativeUsageCountersSchema,
}).strict();

export const AiNativeTaskUsageSchema = z.object({
  task_id: AiNativeTaskIdSchema,
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
  attempts: z.array(AiNativeAttemptUsageSchema).max(200),
}).strict();

export const AiNativeUsageSummarySchema = z.object({
  schema_version: z.literal("ai_native.usage_summary.v1"),
  session_id: AiNativeSessionIdSchema,
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
  tasks: z.array(AiNativeTaskUsageSchema).max(200),
  as_of_utc_ms: UtcMsSchema,
}).strict();

// -------------------------------------------------------------------- events

const StepIndexSchema = z.number().int().nonnegative().max(1_000);

/** The USER turn as accepted at send (DX-29); the envelope's turn_id is this turn, attempt_id null. */
export const AiNativeTurnAcceptedPayloadSchema = z.object({
  turn_id: AiNativeTurnIdSchema,
  task_id: AiNativeTaskIdSchema,
  client_message_id: AiNativeClientMessageIdSchema,
  text: z.string().min(1).max(16_000),
  mode: AiNativeSessionModeSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeTurnStartedPayloadSchema = z.object({
  step_index: StepIndexSchema,
  model_profile_ref: AiNativeRefSchema,
  runtime_label: AiNativeRuntimeLabelSchema,
  capability_revision: AiNativeRefSchema,
  bridge_version: AiNativeRefSchema,
  continuation_of: z.enum(["NONE", "TOOL_RESULTS", "INTERACTION_RESULT"]),
}).strict();

export const AiNativeTextDeltaPayloadSchema = z.object({
  step_index: StepIndexSchema,
  block_index: z.number().int().nonnegative().max(1_000),
  text: z.string().min(1).max(65_536),
}).strict();

/** Bridge `tool.call.completed` after validation + checkpoint; never partial (HF-V1-06). */
export const AiNativeToolCallRequestedPayloadSchema = z.object({
  tool_call_id: AiNativeRefSchema,
  name: ToolNameSchema,
  effect_class: AiNativeEffectClassSchema,
  arguments_complete: z.literal(true),
  checkpoint_id: AiNativeCheckpointIdSchema,
  summary: z.string().min(1).max(500).nullable(),
}).strict();

export const AiNativeToolCallCompletedPayloadSchema = z.object({
  tool_call_id: AiNativeRefSchema,
  name: ToolNameSchema,
  outcome: z.enum(["SUCCEEDED", "FAILED", "DENIED", "CANCELLED", "TIMED_OUT"]),
  operation_receipt_ref: AiNativeRefSchema.nullable(),
  truncated: z.boolean(),
  failure_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
  summary: z.string().min(1).max(500).nullable(),
  /** NA-05: present only on a SUCCEEDED `research.read_evidence`; a reload rebuilds the card from this event. S2: or a `READ_RECEIPT` of a research reader (DX-70). */
  card: AiNativeToolCardSchema.optional(),
}).strict();

export const AiNativeInteractionRequestedPayloadSchema = z.object({
  interaction: AiNativeInteractionSchema,
}).strict();

export const AiNativeInteractionAnsweredPayloadSchema = z.object({
  interaction_id: AiNativeInteractionIdSchema,
  revision: PositiveRevisionSchema,
  status: z.enum(["ANSWERED", "SKIPPED"]),
  answered_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeUsageUpdatedPayloadSchema = z.object({
  usage_id: AiNativeUsageIdSchema,
  usage_revision: PositiveRevisionSchema,
  final: z.boolean(),
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
}).strict();

export const AiNativeTurnCompletedPayloadSchema = z.object({
  terminal_reason: z.enum(["END_TURN", "AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION", "MAX_OUTPUT_TOKENS", "BUDGET_REACHED"]),
  pending_interaction_id: AiNativeInteractionIdSchema.nullable(),
  notices: z.array(z.enum(["CACHE_OPTION_REJECTED", "CACHE_UNAVAILABLE_CONTINUED", "USAGE_NOT_REPORTED"]))
    .max(3)
    .refine((items) => new Set(items).size === items.length, "notices must not repeat"),
}).strict();

export const AiNativeTurnFailedPayloadSchema = z.object({
  code: z.enum([
    "PROVIDER_UNAVAILABLE",
    "QUOTA_EXCEEDED",
    "TIMEOUT",
    "MALFORMED_TOOL_CALL",
    "CANCELLED",
    "CONTEXT_TOO_LARGE",
    "CAPABILITY_UNSUPPORTED",
    "AUTH_REVOKED",
  ]),
  retryable: z.boolean(),
  consumer_action: z.enum([
    "RETRY_SAME_ATTEMPT",
    "RECONCILE_RECEIPTS_FIRST",
    "NEW_ATTEMPT",
    "WAIT_USER",
    "SHRINK_CONTEXT",
    "RECONNECT_CONNECTION",
    "NONE",
  ]),
  side_effect_state: z.enum(["NONE_DISPATCHED", "TOOL_RESULTS_COMMITTED", "UNKNOWN"]),
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable(),
  message_safe: z.string().min(1).max(500),
}).strict();

export const AiNativeTurnCancelledPayloadSchema = z.object({
  requested_by: z.enum(["USER", "POLICY", "BUDGET", "SYSTEM"]),
  provider_stop: z.enum(["CONFIRMED", "BEST_EFFORT", "UNSUPPORTED"]),
  quantbt_effect: z.literal("NONE_MODEL_TURN_ONLY"),
}).strict();

export const AiNativeTaskStateChangedPayloadSchema = z.object({
  task_id: AiNativeTaskIdSchema,
  from: AiNativeTaskStateSchema.nullable(),
  to: AiNativeTaskStateSchema,
  reason_code: AiNativeReasonCodeSchema.nullable(),
}).strict();

export const AiNativeContextUpdatedPayloadSchema = z.object({
  context_revision: RevisionSchema,
  changed_components: z.array(AiNativeContextComponentKeySchema)
    .max(10)
    .refine((items) => new Set(items).size === items.length, "changed_components must not repeat"),
}).strict();

/**
 * Why a snapshot went out of date (F2-04, F3 N3): a context patch, an
 * interaction created / answered / superseded, a Task-axis move, the end of a
 * model attempt. Closed; the first that applies in this order names the append.
 */
export const AI_NATIVE_INVALIDATION_REASONS = [
  "CONTEXT_UPDATED",
  "INTERACTION_CHANGED",
  "TASK_STATE_CHANGED",
  "ATTEMPT_ENDED",
] as const;
export const AiNativeInvalidationReasonSchema = z.enum(AI_NATIVE_INVALIDATION_REASONS);

/**
 * F2-04: emitted in the same append as a context patch, an interaction change
 * (F3 N3), a Task-axis move or the end of a model attempt; `components` names
 * the context components a context change touched (absent otherwise).
 */
export const AiNativeSnapshotInvalidatedPayloadSchema = z.object({
  snapshot_revision: SnapshotRevisionSchema,
  reason_code: AiNativeInvalidationReasonSchema,
  components: z.array(AiNativeContextComponentKeySchema)
    .min(1)
    .max(10)
    .refine((items) => new Set(items).size === items.length, "components must not repeat")
    .optional(),
}).strict();

const EventEnvelopeShape = {
  schema_version: z.literal("ai_native.event.v1"),
  event_id: AiNativeEventIdSchema,
  session_id: AiNativeSessionIdSchema,
  sequence: z.number().int().min(1).max(MAX_SAFE),
  task_id: AiNativeTaskIdSchema.nullable(),
  turn_id: AiNativeTurnIdSchema.nullable(),
  attempt_id: AiNativeAttemptIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
};

function eventSchema<T extends (typeof AI_NATIVE_EVENT_TYPES)[number], P extends z.ZodTypeAny>(type: T, payload: P) {
  return z.object({ ...EventEnvelopeShape, type: z.literal(type), payload }).strict();
}

/** Payload schema per event type; the single source for the union below. */
export const AI_NATIVE_EVENT_PAYLOAD_SCHEMAS = {
  "turn.accepted": AiNativeTurnAcceptedPayloadSchema,
  "turn.started": AiNativeTurnStartedPayloadSchema,
  "text.delta": AiNativeTextDeltaPayloadSchema,
  "tool.call.requested": AiNativeToolCallRequestedPayloadSchema,
  "tool.call.completed": AiNativeToolCallCompletedPayloadSchema,
  "interaction.requested": AiNativeInteractionRequestedPayloadSchema,
  "interaction.answered": AiNativeInteractionAnsweredPayloadSchema,
  "usage.updated": AiNativeUsageUpdatedPayloadSchema,
  "turn.completed": AiNativeTurnCompletedPayloadSchema,
  "turn.failed": AiNativeTurnFailedPayloadSchema,
  "turn.cancelled": AiNativeTurnCancelledPayloadSchema,
  "task.state_changed": AiNativeTaskStateChangedPayloadSchema,
  "context.updated": AiNativeContextUpdatedPayloadSchema,
  "snapshot.invalidated": AiNativeSnapshotInvalidatedPayloadSchema,
} as const satisfies Record<(typeof AI_NATIVE_EVENT_TYPES)[number], z.ZodTypeAny>;

export const AiNativeEventSchema = z.discriminatedUnion("type", [
  eventSchema("turn.accepted", AiNativeTurnAcceptedPayloadSchema),
  eventSchema("turn.started", AiNativeTurnStartedPayloadSchema),
  eventSchema("text.delta", AiNativeTextDeltaPayloadSchema),
  eventSchema("tool.call.requested", AiNativeToolCallRequestedPayloadSchema),
  eventSchema("tool.call.completed", AiNativeToolCallCompletedPayloadSchema),
  eventSchema("interaction.requested", AiNativeInteractionRequestedPayloadSchema),
  eventSchema("interaction.answered", AiNativeInteractionAnsweredPayloadSchema),
  eventSchema("usage.updated", AiNativeUsageUpdatedPayloadSchema),
  eventSchema("turn.completed", AiNativeTurnCompletedPayloadSchema),
  eventSchema("turn.failed", AiNativeTurnFailedPayloadSchema),
  eventSchema("turn.cancelled", AiNativeTurnCancelledPayloadSchema),
  eventSchema("task.state_changed", AiNativeTaskStateChangedPayloadSchema),
  eventSchema("context.updated", AiNativeContextUpdatedPayloadSchema),
  eventSchema("snapshot.invalidated", AiNativeSnapshotInvalidatedPayloadSchema),
]);

export const AiNativeStreamTerminalFrameSchema = z.object({
  schema_version: z.literal("ai_native.event_stream.v1"),
  event_type: z.enum(["ai_native.gap", "auth.expired"]),
  terminal: z.literal(true),
  reconnect_required: z.literal(false),
  reason_code: AiNativeReasonCodeSchema,
  last_sequence: SequenceSchema,
}).strict();

export const AiNativeStreamHeartbeatSchema = z.object({
  schema_version: z.literal("ai_native.event_stream.v1"),
  event_type: z.literal("ai_native.heartbeat"),
  terminal: z.literal(false),
}).strict();

/** SSE frame names (`event:` line). */
export const AI_NATIVE_SSE_EVENT_NAMES = ["ai_native.event", "ai_native.heartbeat", "ai_native.gap", "auth.expired"] as const;

export const AiNativeActivityPageSchema = z.object({
  schema_version: z.literal("ai_native.activity_page.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeEventSchema).max(200),
  next_after_seq: SequenceSchema.nullable(),
  has_more: z.boolean(),
  event_cursor: SequenceSchema,
  as_of_utc_ms: UtcMsSchema,
}).strict();

// --------------------------------------------------------------------- error

export const AiNativeErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1).max(160),
    message: z.string().min(1).max(1_024),
  }).strict(),
  request_id: z.string().min(1).max(128),
}).strict();

// ------------------------------------------- per-operation request / response

const AfterSeqSchema = z.coerce.number().int().nonnegative().max(MAX_SAFE).default(0);

/** `GET /sessions` query. */
export const AiNativeSessionListV1RequestSchema = z.object({
  workspace_id: AiNativeWorkspaceIdSchema.optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
export const AiNativeSessionListV1ResponseSchema = AiNativeSessionListPageSchema;

export const AiNativeSessionCreateV1RequestSchema = AiNativeSessionCreateRequestSchema;
export const AiNativeSessionCreateV1ResponseSchema = AiNativeSessionCreateResultSchema;

/** `GET /sessions/{sessionId}/snapshot` query. */
export const AiNativeSessionSnapshotGetV1RequestSchema = z.object({
  view_context_id: AiNativeViewContextIdSchema.optional(),
}).strict();
export const AiNativeSessionSnapshotGetV1ResponseSchema = AiNativeSessionSnapshotSchema;

/** `GET /sessions/{sessionId}/events` query; Last-Event-ID is read from the header only when after_seq is absent. */
export const AiNativeSessionEventsStreamV1RequestSchema = z.object({
  after_seq: z.coerce.number().int().nonnegative().max(MAX_SAFE).optional(),
}).strict();
/** Data of one `ai_native.event` SSE frame. */
export const AiNativeSessionEventsStreamV1ResponseSchema = AiNativeEventSchema;
export const AiNativeLastEventIdSchema = z.string().regex(/^[0-9]{1,16}$/);

export const AiNativeSessionContextPatchV1RequestSchema = AiNativeContextPatchRequestSchema;
export const AiNativeSessionContextPatchV1ResponseSchema = AiNativeContextPatchResultSchema;

export const AiNativeMessageSendV1RequestSchema = AiNativeMessageSendRequestSchema;
export const AiNativeMessageSendV1ResponseSchema = AiNativeTurnReceiptSchema;

export const AiNativeTurnRetryV1RequestSchema = AiNativeTurnRetryRequestSchema;
export const AiNativeTurnRetryV1ResponseSchema = AiNativeTurnReceiptSchema;

export const AiNativeTaskControlV1RequestSchema = AiNativeTaskControlRequestSchema;
export const AiNativeTaskControlV1ResponseSchema = AiNativeTaskControlResultSchema;

export const AiNativeInteractionReplyV1RequestSchema = AiNativeInteractionReplyRequestSchema;
export const AiNativeInteractionReplyV1ResponseSchema = AiNativeInteractionReplyResultSchema;

/** `GET /sessions/{sessionId}/usage` takes no query. */
export const AiNativeUsageGetV1RequestSchema = z.object({}).strict();
export const AiNativeUsageGetV1ResponseSchema = AiNativeUsageSummarySchema;

/** `GET /sessions/{sessionId}/activity` query. */
export const AiNativeActivityListV1RequestSchema = z.object({
  after_seq: AfterSeqSchema,
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();
export const AiNativeActivityListV1ResponseSchema = AiNativeActivityPageSchema;

// --------------------------------------------------------------------- types

export type AiNativeSessionMode = z.infer<typeof AiNativeSessionModeSchema>;
export type AiNativeTaskState = z.infer<typeof AiNativeTaskStateSchema>;
export type AiNativeTaskControl = z.infer<typeof AiNativeTaskControlSchema>;
export type AiNativeEffectClass = z.infer<typeof AiNativeEffectClassSchema>;
export type AiNativeUsageAvailability = z.infer<typeof AiNativeUsageAvailabilitySchema>;
export type AiNativeContextComponentKey = z.infer<typeof AiNativeContextComponentKeySchema>;
export type AiNativeContextRef = z.infer<typeof AiNativeContextRefSchema>;
export type AiNativeContextComponent = z.infer<typeof AiNativeContextComponentSchema>;
export type AiNativeContextManifest = z.infer<typeof AiNativeContextManifestSchema>;
export type AiNativeSessionContext = z.infer<typeof AiNativeSessionContextSchema>;
export type AiNativeSession = z.infer<typeof AiNativeSessionSchema>;
export type AiNativeSessionListPage = z.infer<typeof AiNativeSessionListPageSchema>;
export type AiNativeSessionCreateRequest = z.infer<typeof AiNativeSessionCreateRequestSchema>;
export type AiNativeSessionCreateResult = z.infer<typeof AiNativeSessionCreateResultSchema>;
export type AiNativeActionAffordance = z.infer<typeof AiNativeActionAffordanceSchema>;
export type AiNativeSessionSnapshot = z.infer<typeof AiNativeSessionSnapshotSchema>;
export type AiNativeContextPatchRequest = z.infer<typeof AiNativeContextPatchRequestSchema>;
export type AiNativeContextPatchResult = z.infer<typeof AiNativeContextPatchResultSchema>;
export type AiNativeTask = z.infer<typeof AiNativeTaskSchema>;
export type AiNativeTurn = z.infer<typeof AiNativeTurnSchema>;
export type AiNativeTurnAttempt = z.infer<typeof AiNativeTurnAttemptSchema>;
export type AiNativeMessageSendRequest = z.infer<typeof AiNativeMessageSendRequestSchema>;
export type AiNativeTurnReceipt = z.infer<typeof AiNativeTurnReceiptSchema>;
export type AiNativeTurnRetryRequest = z.infer<typeof AiNativeTurnRetryRequestSchema>;
export type AiNativeActionReasonCode = z.infer<typeof AiNativeActionReasonCodeSchema>;
export type AiNativeInvalidationReason = z.infer<typeof AiNativeInvalidationReasonSchema>;
export type AiNativeTaskControlRequest = z.infer<typeof AiNativeTaskControlRequestSchema>;
export type AiNativeTaskControlResult = z.infer<typeof AiNativeTaskControlResultSchema>;
export type AiNativeInteraction = z.infer<typeof AiNativeInteractionSchema>;
export type AiNativeInteractionAnswer = z.infer<typeof AiNativeInteractionAnswerSchema>;
export type AiNativeInteractionReplyRequest = z.infer<typeof AiNativeInteractionReplyRequestSchema>;
export type AiNativeInteractionReplyResult = z.infer<typeof AiNativeInteractionReplyResultSchema>;
export type AiNativeUsageCounters = z.infer<typeof AiNativeUsageCountersSchema>;
export type AiNativeUsageSummary = z.infer<typeof AiNativeUsageSummarySchema>;
export type AiNativeEvent = z.infer<typeof AiNativeEventSchema>;
export type AiNativeEvidenceSourceKind = z.infer<typeof AiNativeEvidenceSourceKindSchema>;
export type AiNativeEvidenceCard = z.infer<typeof AiNativeEvidenceCardSchema>;
export type AiNativeReadGroup = z.infer<typeof AiNativeReadGroupSchema>;
export type AiNativeReadLane = z.infer<typeof AiNativeReadLaneSchema>;
export type AiNativeReadLaneState = z.infer<typeof AiNativeReadLaneStateSchema>;
export type AiNativeReadReceipt = z.infer<typeof AiNativeReadReceiptSchema>;
export type AiNativeToolCard = z.infer<typeof AiNativeToolCardSchema>;
export type AiNativeEventType = z.infer<typeof AiNativeEventTypeSchema>;
export type AiNativeStreamTerminalFrame = z.infer<typeof AiNativeStreamTerminalFrameSchema>;
export type AiNativeStreamHeartbeat = z.infer<typeof AiNativeStreamHeartbeatSchema>;
export type AiNativeActivityPage = z.infer<typeof AiNativeActivityPageSchema>;
export type AiNativeErrorBody = z.infer<typeof AiNativeErrorSchema>;
export type AiNativeSessionListQuery = z.infer<typeof AiNativeSessionListV1RequestSchema>;
export type AiNativeActivityListQuery = z.infer<typeof AiNativeActivityListV1RequestSchema>;

// ------------------------------------------- S2-B3 · profile records, decisions, exposure ledger

/**
 * S2 wave 2 frozen contract (S2_W2_COMMON, V11 §17.3–§17.6): append-only
 * observation / assessment / decision records of one alpha, the decision state
 * log with an expected profile revision (no last-write-wins), and the exposure
 * ledger written server-side when a persisted `tool.call.completed` carries a
 * card. What these shapes never do: carry a number parsed from a decimal string
 * (`value_decimal` stays the string the source published), let a user
 * acceptance change any evidence or claim state, or let the browser choose an
 * id, an author, a review status or a decision state.
 */
export const AiNativeObservationIdSchema = aiNativeId("obs");
export const AiNativeAssessmentIdSchema = aiNativeId("asm");
export const AiNativeDecisionIdSchema = aiNativeId("dcn");
export const AiNativeProfileRevisionIdSchema = aiNativeId("prv");
export const AiNativeExposureIdSchema = aiNativeId("exp");
/** An alpha id as Research publishes it, kept opaque (the bridge `ref` grammar). */
export const AiNativeAlphaIdSchema = AiNativeRefSchema;
const ProfileReadOperationIdSchema = z.string().regex(/^research[A-Za-z0-9]{2,120}$/);
const ProfileCursorSchema = z.string().min(1).max(2_048);

/** The target a record cites: the same keys as a `READ_RECEIPT` ref, at least one of run_id / alpha_id resolvable on write. */
export const AiNativeProfileRefTargetSchema = z.object({
  run_id: AiNativeRefSchema.optional(),
  alpha_id: AiNativeRefSchema.optional(),
  lane: AiNativeReadLaneSchema.optional(),
  revision: z.string().min(1).max(200).optional(),
  etag: z.string().min(1).max(200).optional(),
}).strict();

/** A ref a record cites; `receipt_read_at_utc_ms` is the `read_at_utc_ms` of the receipt it was copied from, null when it was not. */
export const AiNativeProfileRefSchema = z.object({
  operation_id: ProfileReadOperationIdSchema,
  ref: AiNativeProfileRefTargetSchema,
  receipt_read_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

/** V11 §27.7 C06: a sourced decimal string, never a parsed number; `"0"` is a valid PRESENT value. */
export const AiNativeEvidenceValuePresentSchema = z.object({
  state: z.literal("PRESENT"),
  metric_id: z.string().min(1).max(160),
  value_decimal: z.string().max(96).regex(/^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/),
  unit: z.string().min(1).max(64),
  evidence_ref: z.string().min(1).max(200),
}).strict();
/** V11 §27.7 C06 typed absence: no value field at all (a PENDING value with a number is refused). */
export const AiNativeEvidenceValueAbsentSchema = z.object({
  state: z.enum(["PENDING", "NOT_PUBLISHED", "NOT_APPLICABLE"]),
  metric_id: z.string().min(1).max(160),
  native_reason_code: z.string().min(1).max(160),
  source_ref: z.string().min(1).max(200),
}).strict();
export const AiNativeEvidenceValueSchema = z.union([AiNativeEvidenceValuePresentSchema, AiNativeEvidenceValueAbsentSchema]);

export const AiNativeRecordScopeSchema = z.object({
  lane: AiNativeReadLaneSchema.nullable(),
  window: z.string().min(1).max(120).nullable(),
  fold: z.number().int().nonnegative().max(10_000).nullable(),
}).strict();

export const AiNativeRecordAuthorSchema = z.object({
  actor_user_id: z.string().min(1).max(256),
  source: z.enum(["USER", "AGENT"]),
}).strict();

export const AiNativeRecordReviewStatusSchema = z.enum(["RECORDED", "PROPOSED"]);
export const AiNativeAssessmentEvidenceStatusSchema = z.enum(["PENDING", "INCONCLUSIVE", "SUPPORTED_IN_SCOPE", "CONTRADICTED_IN_SCOPE"]);
export const AiNativeDecisionKindSchema = z.enum(["CONTINUE", "PAUSE", "DEPRIORITIZE", "REVISE", "ACCEPT_FOR_NEXT_TEST"]);
export const AiNativeDecisionStateSchema = z.enum(["PROPOSED", "ACCEPTED", "SUPERSEDED"]);
export const AiNativeExposureChannelSchema = z.enum(["TOOL", "PROMPT", "CARD", "SUMMARY"]);
export const AiNativeExposurePolicySchema = z.enum(["EXPOSED", "EXPOSURE_REQUIRES_REVIEW"]);

const ProfileRefsSchema = z.array(AiNativeProfileRefSchema).max(16);
const ObservationRefsSchema = z.array(AiNativeProfileRefSchema).min(1).max(16);
const uniqueIds = (ids: readonly string[]) => new Set(ids).size === ids.length;

/** V11 §17.4 Observation: assertion + typed value or absence, refs, method, scope. */
export const AiNativeObservationSchema = z.object({
  kind: z.literal("OBSERVATION"),
  record_id: AiNativeObservationIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  run_id: AiNativeRefSchema.nullable(),
  session_id: AiNativeSessionIdSchema.nullable(),
  assertion: z.string().min(1).max(2_000),
  value: AiNativeEvidenceValueSchema.nullable(),
  method: z.string().min(1).max(500).nullable(),
  scope: AiNativeRecordScopeSchema,
  refs: ObservationRefsSchema,
  author: AiNativeRecordAuthorSchema,
  review_status: AiNativeRecordReviewStatusSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

/** V11 §17.4 Assessment: SUPPORTED / CONTRADICTED only with a PRESENT observation (checked on write, 422). */
export const AiNativeAssessmentSchema = z.object({
  kind: z.literal("ASSESSMENT"),
  record_id: AiNativeAssessmentIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  hypothesis: z.string().min(1).max(2_000),
  rivals: z.array(z.string().min(1).max(2_000)).max(8),
  observation_ids: z.array(AiNativeObservationIdSchema).min(1).max(32).refine(uniqueIds, "observation_ids must not repeat"),
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  review_status: AiNativeRecordReviewStatusSchema,
  reasoning_summary: z.string().min(1).max(4_000),
  scope: AiNativeRecordScopeSchema,
  refs: ProfileRefsSchema,
  author: AiNativeRecordAuthorSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

/** V11 §17.4 Decision: a research-direction choice; acceptance never changes an evidence or claim state. */
export const AiNativeDecisionSchema = z.object({
  kind: z.literal("DECISION"),
  record_id: AiNativeDecisionIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  decision: AiNativeDecisionKindSchema,
  rationale: z.string().min(1).max(4_000),
  refs: ProfileRefsSchema,
  assessment_ids: z.array(AiNativeAssessmentIdSchema).max(16).refine(uniqueIds, "assessment_ids must not repeat"),
  state: AiNativeDecisionStateSchema,
  proposed_by: AiNativeRecordAuthorSchema,
  accepted_by: AiNativeRecordAuthorSchema.nullable(),
  accepted_at_utc_ms: UtcMsSchema.nullable(),
  profile_revision: AiNativeProfileRevisionIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  const accepted = value.accepted_by !== null && value.accepted_at_utc_ms !== null && value.profile_revision !== null;
  const proposed = value.accepted_by === null && value.accepted_at_utc_ms === null && value.profile_revision === null;
  if (value.state === "PROPOSED" ? !proposed : !accepted) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "a PROPOSED decision has no acceptance; an ACCEPTED or SUPERSEDED one has all of it" });
  }
});

/** V11 §17.6: one delivery of a read into a model context, written at delivery time, never from the UI. */
export const AiNativeExposureSchema = z.object({
  exposure_id: AiNativeExposureIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  session_id: AiNativeSessionIdSchema,
  task_id: AiNativeTaskIdSchema.nullable(),
  turn_id: AiNativeTurnIdSchema.nullable(),
  tool_call_id: AiNativeRefSchema.nullable(),
  channel: AiNativeExposureChannelSchema,
  operation_id: ProfileReadOperationIdSchema,
  group: AiNativeReadGroupSchema,
  source_kind: AiNativeEvidenceSourceKindSchema,
  ref: AiNativeProfileRefTargetSchema,
  complete: z.boolean(),
  truncated: z.boolean(),
  lane_state: AiNativeReadLaneStateSchema.nullable(),
  delivered_at_utc_ms: UtcMsSchema,
  policy: AiNativeExposurePolicySchema,
}).strict().superRefine((value, context) => {
  if (value.policy === "EXPOSED" && (!value.complete || value.truncated || value.lane_state !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["policy"], message: "an incomplete, truncated or lane-refused delivery requires review" });
  }
});

/** The profile projection of one alpha, newest first, at most 50 per list per page. */
export const AiNativeAlphaProfileSchema = z.object({
  schema_version: z.literal("ai_native.alpha_profile.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  profile_revision: AiNativeProfileRevisionIdSchema.nullable(),
  observations: z.array(AiNativeObservationSchema).max(50),
  assessments: z.array(AiNativeAssessmentSchema).max(50),
  decisions: z.array(AiNativeDecisionSchema).max(50),
  exposures: z.array(AiNativeExposureSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: ProfileCursorSchema.nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/** One page of a session's exposure ledger (same page rules as the profile). */
export const AiNativeExposurePageSchema = z.object({
  schema_version: z.literal("ai_native.exposure_page.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeExposureSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: ProfileCursorSchema.nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/**
 * Write bodies: the record minus the fields the server owns (kind, record_id,
 * workspace_id, author, review_status, state, acceptance, created_at_utc_ms).
 * `idempotency_key` is optional (DX-S2-B3-3): when sent, a replay answers the
 * stored record and a different body under the same key is a 409.
 */
export const AiNativeObservationCreateRequestSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  run_id: AiNativeRefSchema.nullable(),
  session_id: AiNativeSessionIdSchema.nullable(),
  assertion: z.string().min(1).max(2_000),
  value: AiNativeEvidenceValueSchema.nullable(),
  method: z.string().min(1).max(500).nullable(),
  scope: AiNativeRecordScopeSchema,
  refs: ObservationRefsSchema,
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

export const AiNativeAssessmentCreateRequestSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  hypothesis: z.string().min(1).max(2_000),
  rivals: z.array(z.string().min(1).max(2_000)).max(8),
  observation_ids: z.array(AiNativeObservationIdSchema).min(1).max(32).refine(uniqueIds, "observation_ids must not repeat"),
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  reasoning_summary: z.string().min(1).max(4_000),
  scope: AiNativeRecordScopeSchema,
  refs: ProfileRefsSchema,
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

export const AiNativeDecisionCreateRequestSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  decision: AiNativeDecisionKindSchema,
  rationale: z.string().min(1).max(4_000),
  refs: ProfileRefsSchema,
  assessment_ids: z.array(AiNativeAssessmentIdSchema).max(16).refine(uniqueIds, "assessment_ids must not repeat"),
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

/** V11 §17.5: the profile revision the user decided against; null when the alpha has no accepted decision yet. */
export const AiNativeDecisionAcceptRequestSchema = z.object({
  expected_profile_revision: AiNativeProfileRevisionIdSchema.nullable(),
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

export const AiNativeDecisionAcceptResultSchema = z.object({
  schema_version: z.literal("ai_native.decision_accept.v1"),
  decision: AiNativeDecisionSchema,
  profile_revision: AiNativeProfileRevisionIdSchema,
}).strict();

/** 409 of `decisions/{id}/accept`: the merge view rides only on PROFILE_REVISION_CONFLICT, never on DECISION_NOT_PROPOSED. */
export const AiNativeProfileConflictErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1).max(160),
    message: z.string().min(1).max(1_024),
  }).strict(),
  request_id: z.string().min(1).max(128),
  current_profile_revision: AiNativeProfileRevisionIdSchema.nullable().optional(),
  merge_view: z.object({ accepted_since: z.array(AiNativeDecisionSchema).max(50) }).strict().optional(),
}).strict().superRefine((value, context) => {
  const conflict = value.error.code === "PROFILE_REVISION_CONFLICT";
  if (conflict !== (value.merge_view !== undefined) || conflict !== (value.current_profile_revision !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["merge_view"], message: "the merge view rides on PROFILE_REVISION_CONFLICT only" });
  }
});

/** `GET /profiles/{alpha_id}` query. */
export const AiNativeProfileGetV1RequestSchema = z.object({ cursor: ProfileCursorSchema.optional() }).strict();
export const AiNativeProfileGetV1ResponseSchema = AiNativeAlphaProfileSchema;
export const AiNativeObservationCreateV1RequestSchema = AiNativeObservationCreateRequestSchema;
export const AiNativeObservationCreateV1ResponseSchema = AiNativeObservationSchema;
export const AiNativeAssessmentCreateV1RequestSchema = AiNativeAssessmentCreateRequestSchema;
export const AiNativeAssessmentCreateV1ResponseSchema = AiNativeAssessmentSchema;
export const AiNativeDecisionCreateV1RequestSchema = AiNativeDecisionCreateRequestSchema;
export const AiNativeDecisionCreateV1ResponseSchema = AiNativeDecisionSchema;
export const AiNativeDecisionAcceptV1RequestSchema = AiNativeDecisionAcceptRequestSchema;
export const AiNativeDecisionAcceptV1ResponseSchema = AiNativeDecisionAcceptResultSchema;
/** `GET /sessions/{sessionId}/exposures` query. */
export const AiNativeExposureListV1RequestSchema = z.object({ cursor: ProfileCursorSchema.optional() }).strict();
export const AiNativeExposureListV1ResponseSchema = AiNativeExposurePageSchema;

export type AiNativeProfileRefTarget = z.infer<typeof AiNativeProfileRefTargetSchema>;
export type AiNativeProfileRef = z.infer<typeof AiNativeProfileRefSchema>;
export type AiNativeEvidenceValue = z.infer<typeof AiNativeEvidenceValueSchema>;
export type AiNativeRecordScope = z.infer<typeof AiNativeRecordScopeSchema>;
export type AiNativeRecordAuthor = z.infer<typeof AiNativeRecordAuthorSchema>;
export type AiNativeObservation = z.infer<typeof AiNativeObservationSchema>;
export type AiNativeAssessment = z.infer<typeof AiNativeAssessmentSchema>;
export type AiNativeDecision = z.infer<typeof AiNativeDecisionSchema>;
export type AiNativeDecisionState = z.infer<typeof AiNativeDecisionStateSchema>;
export type AiNativeExposure = z.infer<typeof AiNativeExposureSchema>;
export type AiNativeExposurePolicy = z.infer<typeof AiNativeExposurePolicySchema>;
export type AiNativeAlphaProfile = z.infer<typeof AiNativeAlphaProfileSchema>;
export type AiNativeExposurePage = z.infer<typeof AiNativeExposurePageSchema>;
export type AiNativeObservationCreateRequest = z.infer<typeof AiNativeObservationCreateRequestSchema>;
export type AiNativeAssessmentCreateRequest = z.infer<typeof AiNativeAssessmentCreateRequestSchema>;
export type AiNativeDecisionCreateRequest = z.infer<typeof AiNativeDecisionCreateRequestSchema>;
export type AiNativeDecisionAcceptRequest = z.infer<typeof AiNativeDecisionAcceptRequestSchema>;
export type AiNativeDecisionAcceptResult = z.infer<typeof AiNativeDecisionAcceptResultSchema>;
export type AiNativeProfileConflictError = z.infer<typeof AiNativeProfileConflictErrorSchema>;
