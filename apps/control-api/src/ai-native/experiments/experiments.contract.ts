/**
 * S5-B1 · AI Native ANX-05 "Quick QuantBT probe" contract (S5_COMMON frozen
 * contract, DX-139…DX-158; status PROPOSED · BASELINE_RECEIVED 7818d563).
 *
 * One experiment holds immutable plan revisions; a plan revision holds at
 * most one node (`NEW_QUANTBT_RUN`, S5 bound `max 1`, ANX-06 widens the
 * bound, not the shape); an approved node gets exactly one dispatch command
 * whose canonical run comes only from an upstream run-create receipt. The
 * zod schemas mirror `packages/contracts/openapi/ai-native-session.openapi.json`
 * component for component (`test/ai-native-session.contract.spec.ts`,
 * `test/ai-native-experiments.spec.ts`). S5-B2 (dispatch, reconcile, command
 * read) builds on the command, attempt, outcome, reconcile and command-read
 * shapes here; it never forks them.
 *
 * What this contract never does: let the browser or the model choose an id,
 * an approver, an approval state, an expiry beyond the server bound, a run id
 * or a command state; carry a fabricated upstream id (`rpft_…` and `rrun_…`
 * arrive verbatim from the run authority); put a metric or an href in a card;
 * re-map a native run status; report `0` for an absent count; or call a
 * 202 "a run" (`202 · dispatch intent · not a run`).
 */

import { z } from "zod";

import { ResearchRequestedSpecSchema } from "../../research/preflight.contract";
import { AiNativePreviewPinValueSchema } from "../authoring/authoring.contract";
import { AiNativeSourceRefSchema } from "../drafts/drafts.contract";
import {
  AiNativeActionIdSchema,
  AiNativeApprovalEffectiveSchema,
  AiNativeApprovalIdSchema,
  AiNativeCommandIdSchema,
  AiNativeCommandStateSchema,
  AiNativeDigestSchema,
  AiNativeDispatchAttemptIdSchema,
  AiNativeExperimentIdSchema,
  AiNativeExperimentRuntimeSchema,
  AiNativeIdempotencyKeySchema,
  AiNativePlanCompilationStatusSchema,
  AiNativePlanDerivedSchema,
  AiNativePlanNodeIdSchema,
  AiNativePlanRevisionIdSchema,
  AiNativeQuantbtRunIdSchema,
  AiNativeReasonCodeSchema,
  AiNativeReconcileIdSchema,
  AiNativeSessionIdSchema,
  AiNativeTaskIdSchema,
  AiNativeTurnIdSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const INT32 = 2_147_483_647;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);

/** Bounds of the experiments API (DX-139, DX-142, DX-151). */
export const AI_NATIVE_EXPERIMENT_LIMITS = Object.freeze({
  questionMax: 2_000,
  hypothesisMax: 2_000,
  /** `research_child.py:1110` (S4 DX-121): an imported entrypoint takes at most 12 pins. */
  pinsMax: 12,
  /** What a request may name before the service refuses 422 `PROBE_PINS_INVALID` (the grammar is checked here). */
  pinsInputMax: 64,
  /** S5: one node per plan revision; ANX-06 widens this bound only. */
  nodesMax: 1,
  listPageMax: 50,
  revisionHeadersMax: 50,
  missingMax: 32,
  refusalsMax: 32,
  attemptsMax: 32,
  reconcilesMax: 32,
  upstreamBodyBytesMax: 65_536,
});

/** The upstream identifier grammar (`RS/preflight.contract.ts:4`). */
const ResearchIdentifierSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/).max(191);
const PinNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/);
/** One path of a requested-spec or plan field, segment by segment (`["windows", "is", "start"]`); never a free sentence. */
const FieldPathSchema = z.array(z.string().min(1).max(64)).min(1).max(12);
/** The upstream requested-spec digest form: 64 lowercase hex without a prefix (`sha256ResearchJson`). */
export const AiNativeUpstreamDigestSchema = z.string().regex(/^[0-9a-f]{64}$/);
/** A preflight token exactly as upstream mints it (`RS/preflight.contract.ts:477`). */
export const AiNativePreflightTokenSchema = z.string().regex(/^rpft_[A-Za-z0-9_.-]{1,155}$/);
/** DX-140: `ainl.<cmd_id>`, inside the upstream `client_intent_id` grammar (`RS/run-create.contract.ts:15`). */
export const AiNativeClientIntentIdSchema = z.string().regex(/^ainl\.cmd_[a-z2-7]{20}$/);
/** The one fixed probe profile (`RS/imported-alpha.profile.ts:16`); built-in probes are out of scope (Q-13). */
export const AI_NATIVE_PROBE_PROFILE_ID = "p17.imported-signal-notional.v1" as const;
/** 04-A02: the label of every approval receipt; a 202 accepts an intent, never a run. */
export const AI_NATIVE_APPROVAL_RECEIPT_LABEL = "202 · dispatch intent · not a run" as const;

// ------------------------------------------------------------------ probe spec

/** A half-open window as the requested spec publishes it (`RS/preflight.contract.ts:9`). */
export const AiNativeProbeIntervalSchema = z.object({
  start: z.string().min(1).max(64),
  end_exclusive: z.string().min(1).max(64),
}).strict();

/** `research.requested-spec.v1` windows, verbatim shape (three_window_decay). No window is ever suggested (BR-65). */
export const AiNativeProbeWindowsSchema = z.object({
  is: AiNativeProbeIntervalSchema,
  oos: AiNativeProbeIntervalSchema,
  holdout: AiNativeProbeIntervalSchema,
}).strict();

export const AiNativeProbeDataSchema = z.object({
  dataset_id: ResearchIdentifierSchema,
  symbol: z.string().min(1).max(64),
  timeframe: ResearchIdentifierSchema,
}).strict();

/** Stored probe pins: at most 12 (an integer, a string, or a real number carried as `{ decimal }`, DX-S4-B2-5). */
export const AiNativeProbePinsSchema = z.record(PinNameSchema, AiNativePreviewPinValueSchema)
  .refine((value) => Object.keys(value).length <= AI_NATIVE_EXPERIMENT_LIMITS.pinsMax, "at most 12 pins");
/** Request pins: the grammar here, the count of 12 by the service (422 `PROBE_PINS_INVALID`). */
export const AiNativeProbePinsInputSchema = z.record(PinNameSchema, AiNativePreviewPinValueSchema)
  .refine((value) => Object.keys(value).length <= AI_NATIVE_EXPERIMENT_LIMITS.pinsInputMax, "at most 64 names");

const probeSpecShape = {
  source: AiNativeSourceRefSchema,
  data: AiNativeProbeDataSchema.nullable(),
  windows: AiNativeProbeWindowsSchema.nullable(),
  random_seed: z.number().int().min(0).max(INT32).nullable(),
  /** Optional comparator: one existing run, read through its requested spec (DX-144). */
  baseline_run_id: AiNativeQuantbtRunIdSchema.nullable(),
};

/**
 * DX-139, DX-143: the probe input of a plan revision. Nothing here is a
 * default: an absent data binding, window or seed stays `null` and the
 * compiler reports it missing (`G:885`).
 */
export const AiNativeProbeSpecSchema = z.object({ ...probeSpecShape, pins: AiNativeProbePinsSchema }).strict();
export const AiNativeProbeSpecInputSchema = z.object({ ...probeSpecShape, pins: AiNativeProbePinsInputSchema }).strict();

// ------------------------------------------------------------------ experiment

export const AiNativeExperimentOriginSchema = z.enum(["USER", "AGENT"]);

export const AiNativeExperimentSchema = z.object({
  schema_version: z.literal("ai_native.experiment.v1"),
  experiment_id: AiNativeExperimentIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  owner_actor_user_id: z.string().min(1).max(256),
  session_id: AiNativeSessionIdSchema.nullable(),
  question: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.questionMax),
  hypothesis: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.hypothesisMax).nullable(),
  origin: AiNativeExperimentOriginSchema,
  /** The highest-seq plan revision (derived, never stored); null before the first plan. */
  head_plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict();

// ------------------------------------------------------------------ plan revision

export const AiNativePlanAuthorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("USER") }).strict(),
  z.object({ kind: z.literal("AGENT"), task_id: AiNativeTaskIdSchema, turn_id: AiNativeTurnIdSchema }).strict(),
]);

/** A binding the plan still needs (DX-143 step 5: schema issue paths; step 2: `source.registration`). */
export const AiNativePlanMissingSchema = z.object({
  field_path: FieldPathSchema,
  reason_code: AiNativeReasonCodeSchema,
}).strict();

/** A refusal of the upstream setup facts, verbatim (`RS/run-setup.contract.ts` SetupRefusal), or `PROFILE_NOT_IN_SCOPE`. */
export const AiNativePlanRefusalSchema = z.object({
  reason_code: z.string().min(1).max(160),
  field_path: FieldPathSchema,
}).strict();

/** Guide `G:876-883` comparability statuses. */
export const AiNativeComparabilityStatusSchema = z.enum(["COMPARABLE_FOR_QUESTION", "CONFOUNDED", "NOT_COMPARABLE", "INSUFFICIENT_BINDING"]);
const AxisListSchema = z.array(z.string().min(1).max(120)).max(64);

/** DX-144: the field-by-field comparison of the probe against one baseline run's requested spec. */
export const AiNativeComparabilitySchema = z.object({
  status: AiNativeComparabilityStatusSchema,
  baseline_run_id: AiNativeQuantbtRunIdSchema,
  same_axes: AxisListSchema,
  intended_differences: AxisListSchema,
  uncontrolled_differences: AxisListSchema,
  missing_axes: AxisListSchema,
  interpretation_limits: z.array(z.string().min(1).max(240)).max(8),
}).strict();

/** DX-151 (a): the plan budget in the manifest; never added to the allowance or the model usage. */
export const AiNativePlanBudgetSchema = z.object({
  new_runs: z.number().int().nonnegative().max(64),
  reused_runs: z.number().int().nonnegative().max(64),
  max_trials: z.number().int().min(1).max(INT32),
  profile_id: z.literal(AI_NATIVE_PROBE_PROFILE_ID),
}).strict();

/** DX-139, DX-144: the one node of a plan revision; `requested_spec` is `research.requested-spec.v1` verbatim. */
export const AiNativePlanNodeSchema = z.object({
  node_id: AiNativePlanNodeIdSchema,
  node_key: z.literal("probe"),
  operation: z.literal("NEW_QUANTBT_RUN"),
  profile_id: z.literal(AI_NATIVE_PROBE_PROFILE_ID),
  requested_spec: ResearchRequestedSpecSchema,
  requested_spec_digest: AiNativeUpstreamDigestSchema,
  node_manifest_digest: AiNativeDigestSchema,
}).strict();

export const AiNativePlanRevisionSchema = z.object({
  schema_version: z.literal("ai_native.experiment-plan.v1"),
  plan_revision_id: AiNativePlanRevisionIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  seq: z.number().int().min(1).max(INT32),
  parent_plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  author: AiNativePlanAuthorSchema,
  compilation_status: AiNativePlanCompilationStatusSchema,
  derived: AiNativePlanDerivedSchema,
  spec: AiNativeProbeSpecSchema,
  protocol: z.object({ kind: z.literal("FIXED_WINDOW_PROBE"), fold_refs: z.array(z.string()).max(0) }).strict(),
  nodes: z.array(AiNativePlanNodeSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  missing: z.array(AiNativePlanMissingSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.missingMax),
  refusals: z.array(AiNativePlanRefusalSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.refusalsMax),
  comparability: AiNativeComparabilitySchema.nullable(),
  comparability_absence_reason: z.literal("SINGLE_NODE_NO_COMPARATOR").nullable(),
  budget: AiNativePlanBudgetSchema,
  execution_manifest_digest: AiNativeDigestSchema.nullable(),
  runtime: AiNativeExperimentRuntimeSchema,
  created_at_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  const ready = value.compilation_status === "READY_TO_APPROVE";
  if (ready !== (value.execution_manifest_digest !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["execution_manifest_digest"], message: "only a READY_TO_APPROVE plan carries an execution manifest digest" });
  }
  if (ready && (value.nodes.length !== 1 || value.missing.length > 0 || value.refusals.length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["compilation_status"], message: "a READY_TO_APPROVE plan has its node and nothing missing or refused" });
  }
  if (value.compilation_status === "DRAFT" && value.nodes.length > 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["nodes"], message: "a DRAFT plan is not compiled" });
  }
  const single = value.spec.baseline_run_id === null;
  if (single ? value.comparability !== null || value.comparability_absence_reason === null : value.comparability_absence_reason !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["comparability_absence_reason"], message: "no comparator → typed absence SINGLE_NODE_NO_COMPARATOR; a comparator → no absence" });
  }
});

/** A plan revision without spec, nodes or lists (experiment detail). */
export const AiNativePlanRevisionHeaderSchema = z.object({
  plan_revision_id: AiNativePlanRevisionIdSchema,
  seq: z.number().int().min(1).max(INT32),
  compilation_status: AiNativePlanCompilationStatusSchema,
  derived: AiNativePlanDerivedSchema,
  author_kind: z.enum(["USER", "AGENT"]),
  execution_manifest_digest: AiNativeDigestSchema.nullable(),
  runtime: AiNativeExperimentRuntimeSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

// ------------------------------------------------------------------ approval

/** DX-145, C04: the user approves one exact finite plan; nothing else is consented. */
export const AiNativeApprovalConsentSchema = z.object({
  execute_exact_plan: z.literal(true),
  automatic_new_experiment: z.literal(false),
  new_provider_egress: z.literal(false),
}).strict();

export const AiNativeApprovalPolicyVersionSchema = z.literal("ai_native.approval-policy.v1");

/** DX-145: actor, issue time and effective expiry come from the server; `effective` is computed, never stored. */
export const AiNativeApprovalSchema = z.object({
  approval_id: AiNativeApprovalIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  execution_manifest_digest: AiNativeDigestSchema,
  node_ids: z.array(AiNativePlanNodeIdSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  actor_user_id: z.string().min(1).max(256),
  session_id: AiNativeSessionIdSchema.nullable(),
  issued_at_utc_ms: UtcMsSchema,
  expires_at_utc_ms: UtcMsSchema,
  effective: AiNativeApprovalEffectiveSchema,
  consent: AiNativeApprovalConsentSchema,
  budget: AiNativePlanBudgetSchema,
  policy_version: AiNativeApprovalPolicyVersionSchema,
}).strict();

/**
 * DX-145 strict request: no `approved_by`, `state`, `actor`, `issued_at` or
 * `expires_at` (the server sets them); `requested_valid_until_utc_ms` can only
 * shorten the server bound (`min(requested, now + AI_NATIVE_APPROVAL_TTL_MS)`).
 */
export const AiNativeApprovalCreateRequestSchema = z.object({
  plan_revision_id: AiNativePlanRevisionIdSchema,
  execution_manifest_digest: AiNativeDigestSchema,
  node_ids: z.array(AiNativePlanNodeIdSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax)
    .refine((ids) => new Set(ids).size === ids.length, "node_ids must not repeat"),
  requested_valid_until_utc_ms: UtcMsSchema.optional(),
  consent: AiNativeApprovalConsentSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

// ------------------------------------------------------------------ dispatch command

/** C08 retry classes (`G:834-850`); null when nothing is left to retry (ADMITTED). */
export const AiNativeRetryClassSchema = z.enum(["READ_RETRY", "IDEMPOTENT_COMMAND_RETRY", "RECONCILE_FIRST", "RECOMPILE_REQUIRED", "REAUTHORIZE_REQUIRED", "USER_INPUT_REQUIRED"]);

/**
 * DX-140, DX-147: the node execution intent. `client_intent_id` never changes
 * across retries; `state` is the effective state (a DISPATCHING command with
 * an expired lease reads `OUTCOME_UNKNOWN`); `run_id` comes only from an
 * upstream 202 body (DX-150).
 */
const commandSummaryObject = z.object({
  command_id: AiNativeCommandIdSchema,
  node_id: AiNativePlanNodeIdSchema,
  approval_id: AiNativeApprovalIdSchema,
  client_intent_id: AiNativeClientIntentIdSchema,
  state: AiNativeCommandStateSchema,
  seq: z.number().int().min(1).max(INT32),
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  link_verified: z.boolean(),
  retry_class: AiNativeRetryClassSchema.nullable(),
  /** Why the command is in this state: a native upstream code verbatim, or an AI Native reason (`LOOKUP_UNAVAILABLE_BR14`, `PLAN_BINDING_DRIFTED`). */
  reason_code: z.string().min(1).max(160).nullable(),
  /** The upstream `details.retry_after_seconds` verbatim (no Retry-After header is claimed, D-3). */
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable(),
  next_action_ids: z.array(AiNativeActionIdSchema).max(8),
  runtime: AiNativeExperimentRuntimeSchema,
  updated_at_utc_ms: UtcMsSchema,
}).strict();
export const AiNativeCommandSummarySchema = commandSummaryObject.superRefine((value, context) => {
  if ((value.state === "ADMITTED" || value.state === "RUN_LINK_MISMATCH") !== (value.run_id !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["run_id"], message: "a run id exactly on an ADMITTED or RUN_LINK_MISMATCH command" });
  }
  if (value.link_verified && value.run_id === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["link_verified"], message: "only a linked run can be verified" });
  }
});

/** Each outbound upstream call of a command (DX-140); AI Native never sees or stores upstream `ratt_`/`rjob_`/`rcmd_`. */
export const AiNativeDispatchAttemptKindSchema = z.enum(["SUBMIT", "RETRY_SUBMIT", "RECONCILE_REPLAY"]);
/** DX-148 classification of one run-create call. */
export const AiNativeDispatchOutcomeKindSchema = z.enum(["ADMITTED", "FAILED_BEFORE_ADMISSION", "OUTCOME_UNKNOWN", "RETRYABLE_BEFORE_ADMISSION"]);

export const AiNativeDispatchOutcomeSchema = z.object({
  outcome: AiNativeDispatchOutcomeKindSchema,
  native_status: z.number().int().min(100).max(599).nullable(),
  native_code: z.string().min(1).max(160).nullable(),
  native_message: z.string().min(1).max(1_024).nullable(),
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable(),
  /** W3: a late upstream answer after the dispatch timeout, written under the same fencing token. */
  late: z.boolean(),
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  replayed: z.boolean().nullable(),
  /** The upstream body verbatim (≤ 64 KiB), or null. Messages are never parsed for control flow. */
  upstream: z.record(z.unknown()).nullable(),
  at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeDispatchAttemptSchema = z.object({
  attempt_id: AiNativeDispatchAttemptIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  kind: AiNativeDispatchAttemptKindSchema,
  fencing_token: z.number().int().min(1).max(INT32),
  preflight_token: AiNativePreflightTokenSchema.nullable(),
  sent_at_utc_ms: UtcMsSchema.nullable(),
  outcome: AiNativeDispatchOutcomeSchema.nullable(),
}).strict();

/** DX-149: one receipt per reconcile call; `404` from any read is never CONFIRMED_NOT_ACCEPTED (UXB-T045). */
export const AiNativeReconcileMethodSchema = z.enum(["RUN_ID_VERIFY", "COMMAND_LOOKUP", "SAME_INTENT_REPLAY", "NONE"]);
export const AiNativeReconcileAnswerSchema = z.enum(["FOUND", "PROCESSING", "TERMINAL_REJECTED", "CONFIRMED_NOT_ACCEPTED", "UNKNOWN"]);

export const AiNativeReconcileReceiptSchema = z.object({
  reconcile_id: AiNativeReconcileIdSchema,
  command_id: AiNativeCommandIdSchema,
  method: AiNativeReconcileMethodSchema,
  answer: AiNativeReconcileAnswerSchema,
  created_on_reconcile: z.boolean(),
  attempt_id: AiNativeDispatchAttemptIdSchema.nullable(),
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  reason_code: z.string().min(1).max(160).nullable(),
  at_utc_ms: UtcMsSchema,
}).strict();

/** DX-150: evidence readiness of the linked run, derived from the native fields (shown verbatim beside it). */
export const AiNativeCommandEvidenceStateSchema = z.enum(["UNBOUND", "PENDING", "AVAILABLE", "PARTIAL", "UNAVAILABLE_IN_LANE", "NOT_READABLE"]);

/** DX-150: a live read on GET (nothing persisted), each part with its own native fields. */
export const AiNativeCommandObservationSchema = z.object({
  observed_at_utc_ms: UtcMsSchema,
  progress: z.union([
    z.object({ native: z.record(z.unknown()) }).strict(),
    z.object({ absence: z.enum(["NOT_READABLE", "NOT_BOUND"]), reason: z.string().min(1).max(240) }).strict(),
  ]),
  evidence: z.object({
    state: AiNativeCommandEvidenceStateSchema,
    native: z.record(z.unknown()).nullable(),
  }).strict(),
}).strict();

/** S5-B2 route 7 body: the summary plus approval, attempts, reconciles and the live observation. */
export const AiNativeCommandReadSchema = commandSummaryObject.extend({
  schema_version: z.literal("ai_native.command_read.v1"),
  approval: AiNativeApprovalSchema,
  attempts: z.array(AiNativeDispatchAttemptSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.attemptsMax),
  reconciles: z.array(AiNativeReconcileReceiptSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax),
  observation: AiNativeCommandObservationSchema,
  etag: z.string().min(1).max(160),
}).strict();

/** How the synchronous dispatch of an approve request ended (lead answer Q-02). */
export const AiNativeDispatchRequestOutcomeSchema = z.enum(["SETTLED", "TIMED_OUT", "NOT_STARTED", "SKIPPED_REPLAY"]);

/**
 * DX-145 + Q-02: the 202 answer of an approve. `run` is always `null` (an
 * approval receipt is never a run); the command carries whatever state the
 * synchronous dispatch reached, its `run_id` only from an upstream 202.
 */
export const AiNativeApprovalReceiptSchema = z.object({
  schema_version: z.literal("ai_native.approval_receipt.v1"),
  label: z.literal(AI_NATIVE_APPROVAL_RECEIPT_LABEL),
  approval: AiNativeApprovalSchema,
  command: AiNativeCommandSummarySchema,
  run: z.null(),
  dispatch: z.object({
    outcome: AiNativeDispatchRequestOutcomeSchema,
    reason_code: z.string().min(1).max(160).nullable(),
  }).strict(),
  replayed: z.boolean(),
  snapshot_revision: z.number().int().nonnegative().max(MAX_SAFE).optional(),
}).strict();

// ------------------------------------------------------------------ requests and pages

export const AiNativeExperimentCreateRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema.optional(),
  question: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.questionMax),
  hypothesis: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.hypothesisMax).optional(),
  spec: AiNativeProbeSpecInputSchema.optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeExperimentCreateResultSchema = z.object({
  schema_version: z.literal("ai_native.experiment_create.v1"),
  experiment: AiNativeExperimentSchema,
  plan_revision: AiNativePlanRevisionSchema.nullable(),
  replayed: z.boolean(),
}).strict();

export const AiNativeExperimentListPageSchema = z.object({
  schema_version: z.literal("ai_native.experiment_list.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  items: z.array(AiNativeExperimentSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.listPageMax),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(512).nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/** Route 3: the experiment, its plan revision headers (newest first), approvals, command summaries and the allowance. */
export const AiNativeExperimentDetailSchema = z.object({
  schema_version: z.literal("ai_native.experiment_detail.v1"),
  experiment: AiNativeExperimentSchema,
  plan_revisions: z.array(AiNativePlanRevisionHeaderSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax),
  approvals: z.array(AiNativeApprovalSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax),
  commands: z.array(AiNativeCommandSummarySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax),
  probe_allowance: z.object({ used: z.number().int().nonnegative().max(1_000), limit: z.number().int().nonnegative().max(1_000) }).strict(),
  as_of_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict();

/** DX-142: compile a new revision over the expected head (CAS; `null` = no plan yet). */
export const AiNativePlanCompileRequestSchema = z.object({
  expected_head_plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  spec: AiNativeProbeSpecInputSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** S5-B2 route 8: reconcile one command against its current seq. */
export const AiNativeCommandReconcileRequestSchema = z.object({
  expected_command_seq: z.number().int().min(1).max(INT32),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeCommandReconcileResultSchema = z.object({
  schema_version: z.literal("ai_native.command_reconcile.v1"),
  reconcile: AiNativeReconcileReceiptSchema,
  command: AiNativeCommandSummarySchema,
  replayed: z.boolean(),
}).strict();

/** S5-B2 route 9: retry the dispatch of the same command (same `client_intent_id`, new lease). */
export const AiNativeCommandRetryDispatchRequestSchema = z.object({
  expected_command_seq: z.number().int().min(1).max(INT32),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeCommandRetryDispatchResultSchema = z.object({
  schema_version: z.literal("ai_native.command_dispatch.v1"),
  label: z.literal(AI_NATIVE_APPROVAL_RECEIPT_LABEL),
  command: AiNativeCommandSummarySchema,
  dispatch: z.object({
    outcome: AiNativeDispatchRequestOutcomeSchema,
    reason_code: z.string().min(1).max(160).nullable(),
  }).strict(),
  replayed: z.boolean(),
}).strict();

/** The experiments refusal envelope with its typed details (never a database text). */
export const AiNativeExperimentsErrorSchema = z.object({
  error: z.object({ code: z.string().min(1).max(160), message: z.string().min(1).max(1_024) }).strict(),
  request_id: z.string().min(1).max(128),
  details: z.object({
    current_head_plan_revision_id: AiNativePlanRevisionIdSchema.nullable().optional(),
    flags: z.array(z.string().regex(/^FEATURE_[A-Z0-9_]{1,80}$/)).max(8).optional(),
    native_code: z.string().min(1).max(160).optional(),
    native_status: z.number().int().min(100).max(599).optional(),
    retry_after_seconds: z.number().int().nonnegative().max(86_400).optional(),
    field_paths: z.array(FieldPathSchema).max(16).optional(),
    current_command_seq: z.number().int().min(1).max(INT32).optional(),
  }).strict().optional(),
}).strict();

// ------------------------------------------------------------------ per operation

/** Route 1 `POST experiments`. */
export const AiNativeExperimentCreateV1RequestSchema = AiNativeExperimentCreateRequestSchema;
export const AiNativeExperimentCreateV1ResponseSchema = AiNativeExperimentCreateResultSchema;
/** Route 2 `GET experiments?session_id&cursor`. */
export const AiNativeExperimentListV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema.optional(),
  cursor: z.string().min(1).max(512).optional(),
}).strict();
export const AiNativeExperimentListV1ResponseSchema = AiNativeExperimentListPageSchema;
/** Route 3 `GET experiments/{experimentId}` takes no query. */
export const AiNativeExperimentGetV1RequestSchema = z.object({}).strict();
export const AiNativeExperimentGetV1ResponseSchema = AiNativeExperimentDetailSchema;
/** Route 4 `POST experiments/{experimentId}/plans`. */
export const AiNativePlanCompileV1RequestSchema = AiNativePlanCompileRequestSchema;
export const AiNativePlanCompileV1ResponseSchema = AiNativePlanRevisionSchema;
/** Route 5 `GET plans/{planRevisionId}` takes no query. */
export const AiNativePlanGetV1RequestSchema = z.object({}).strict();
export const AiNativePlanGetV1ResponseSchema = AiNativePlanRevisionSchema;
/** Route 6 `POST experiments/{experimentId}/approvals`. */
export const AiNativeExperimentApproveV1RequestSchema = AiNativeApprovalCreateRequestSchema;
export const AiNativeExperimentApproveV1ResponseSchema = AiNativeApprovalReceiptSchema;
/** Route 7 (S5-B2) `GET commands/{commandId}` takes no query. */
export const AiNativeCommandGetV1RequestSchema = z.object({}).strict();
export const AiNativeCommandGetV1ResponseSchema = AiNativeCommandReadSchema;
/** Route 8 (S5-B2) `POST commands/{commandId}/reconcile`. */
export const AiNativeCommandReconcileV1RequestSchema = AiNativeCommandReconcileRequestSchema;
export const AiNativeCommandReconcileV1ResponseSchema = AiNativeCommandReconcileResultSchema;
/** Route 9 (S5-B2) `POST commands/{commandId}/dispatch`. */
export const AiNativeCommandRetryDispatchV1RequestSchema = AiNativeCommandRetryDispatchRequestSchema;
export const AiNativeCommandRetryDispatchV1ResponseSchema = AiNativeCommandRetryDispatchResultSchema;

// ------------------------------------------------------------------ types

export type AiNativeProbeInterval = z.infer<typeof AiNativeProbeIntervalSchema>;
export type AiNativeProbeWindows = z.infer<typeof AiNativeProbeWindowsSchema>;
export type AiNativeProbeData = z.infer<typeof AiNativeProbeDataSchema>;
export type AiNativeProbePins = z.infer<typeof AiNativeProbePinsSchema>;
export type AiNativeProbeSpec = z.infer<typeof AiNativeProbeSpecSchema>;
export type AiNativeProbeSpecInput = z.infer<typeof AiNativeProbeSpecInputSchema>;
export type AiNativeExperimentOrigin = z.infer<typeof AiNativeExperimentOriginSchema>;
export type AiNativeExperiment = z.infer<typeof AiNativeExperimentSchema>;
export type AiNativePlanAuthor = z.infer<typeof AiNativePlanAuthorSchema>;
export type AiNativePlanMissing = z.infer<typeof AiNativePlanMissingSchema>;
export type AiNativePlanRefusal = z.infer<typeof AiNativePlanRefusalSchema>;
export type AiNativeComparabilityStatus = z.infer<typeof AiNativeComparabilityStatusSchema>;
export type AiNativeComparability = z.infer<typeof AiNativeComparabilitySchema>;
export type AiNativePlanBudget = z.infer<typeof AiNativePlanBudgetSchema>;
export type AiNativePlanNode = z.infer<typeof AiNativePlanNodeSchema>;
export type AiNativePlanRevision = z.infer<typeof AiNativePlanRevisionSchema>;
export type AiNativePlanRevisionHeader = z.infer<typeof AiNativePlanRevisionHeaderSchema>;
export type AiNativeApprovalConsent = z.infer<typeof AiNativeApprovalConsentSchema>;
export type AiNativeApproval = z.infer<typeof AiNativeApprovalSchema>;
export type AiNativeApprovalCreateRequest = z.infer<typeof AiNativeApprovalCreateRequestSchema>;
export type AiNativeRetryClass = z.infer<typeof AiNativeRetryClassSchema>;
export type AiNativeCommandSummary = z.infer<typeof AiNativeCommandSummarySchema>;
export type AiNativeDispatchAttemptKind = z.infer<typeof AiNativeDispatchAttemptKindSchema>;
export type AiNativeDispatchOutcomeKind = z.infer<typeof AiNativeDispatchOutcomeKindSchema>;
export type AiNativeDispatchOutcome = z.infer<typeof AiNativeDispatchOutcomeSchema>;
export type AiNativeDispatchAttempt = z.infer<typeof AiNativeDispatchAttemptSchema>;
export type AiNativeReconcileMethod = z.infer<typeof AiNativeReconcileMethodSchema>;
export type AiNativeReconcileAnswer = z.infer<typeof AiNativeReconcileAnswerSchema>;
export type AiNativeReconcileReceipt = z.infer<typeof AiNativeReconcileReceiptSchema>;
export type AiNativeCommandEvidenceState = z.infer<typeof AiNativeCommandEvidenceStateSchema>;
export type AiNativeCommandObservation = z.infer<typeof AiNativeCommandObservationSchema>;
export type AiNativeCommandRead = z.infer<typeof AiNativeCommandReadSchema>;
export type AiNativeDispatchRequestOutcome = z.infer<typeof AiNativeDispatchRequestOutcomeSchema>;
export type AiNativeApprovalReceipt = z.infer<typeof AiNativeApprovalReceiptSchema>;
export type AiNativeExperimentCreateRequest = z.infer<typeof AiNativeExperimentCreateRequestSchema>;
export type AiNativeExperimentCreateResult = z.infer<typeof AiNativeExperimentCreateResultSchema>;
export type AiNativeExperimentListPage = z.infer<typeof AiNativeExperimentListPageSchema>;
export type AiNativeExperimentDetail = z.infer<typeof AiNativeExperimentDetailSchema>;
export type AiNativePlanCompileRequest = z.infer<typeof AiNativePlanCompileRequestSchema>;
export type AiNativeCommandReconcileRequest = z.infer<typeof AiNativeCommandReconcileRequestSchema>;
export type AiNativeCommandReconcileResult = z.infer<typeof AiNativeCommandReconcileResultSchema>;
export type AiNativeCommandRetryDispatchRequest = z.infer<typeof AiNativeCommandRetryDispatchRequestSchema>;
export type AiNativeCommandRetryDispatchResult = z.infer<typeof AiNativeCommandRetryDispatchResultSchema>;
export type AiNativeExperimentsErrorBody = z.infer<typeof AiNativeExperimentsErrorSchema>;
