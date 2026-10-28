/**
 * S7-B1 · memory API contract (S7_COMMON §Frozen contract, DX-199…DX-213):
 * the readout read model, review attempts and their outputs, research
 * relations and the research lineage, record retraction and decision
 * rejection, plus the per-operation request / response schemas of routes
 * S7-1…S7-6. The zod schemas mirror the components of
 * `packages/contracts/openapi/ai-native-session.openapi.json` one to one.
 *
 * What these shapes never do: carry a metric value that a card, a chart or a
 * model text produced (a readout value is a stored PRESENT C06 value with the
 * check that admitted it), turn a typed absence into 0, let the browser choose
 * an id, an author, a review state or a decision state, convert a registry
 * `supersedes` into a research edge, or carry a `supports_hypothesis` edge.
 */

import { z } from "zod";

import {
  AiNativeBatchComparisonSchema,
  AiNativeNodeDispositionSchema,
} from "../experiments/experiments.contract";
import {
  AiNativeAlphaIdSchema,
  AiNativeAssessmentIdSchema,
  AiNativeDecisionIdSchema,
  AiNativeDecisionSchema,
  AiNativeEvidenceSourceKindSchema,
  AiNativeEvidenceValuePresentSchema,
  AiNativeExperimentIdSchema,
  AiNativeExperimentRuntimeSchema,
  AiNativeExposureUnitSchema,
  AiNativeFindingCheckSchema,
  AiNativeIdempotencyKeySchema,
  AiNativeNodeStateSchema,
  AiNativeObservationIdSchema,
  AiNativePlanNodeIdSchema,
  AiNativePlanRevisionIdSchema,
  AiNativeProfileRefSchema,
  AiNativeQuantbtRunIdSchema,
  AiNativeReadLaneSchema,
  AiNativeReadReceiptSchema,
  AiNativeReasonCodeSchema,
  AiNativeRecordRetractedSchema,
  AiNativeResearchRelationIdSchema,
  AiNativeRetractionIdSchema,
  AiNativeReviewIdSchema,
  AiNativeReviewStateSchema,
  AiNativeSessionIdSchema,
  AiNativeTaskIdSchema,
  AiNativeTurnIdSchema,
  AiNativeValueCheckSchema,
} from "../session.contract";
// S10-B2 (DX-295, BR-33, BR-84)
import {
  AiNativeCoreEntryIdSchema,
  AiNativeCoreEntryKindSchema,
  AiNativeCoreEntrySchema,
  AiNativeCoreRevisionIdSchema,
  AiNativeProfileCoreSchema,
  AiNativeRecordAcceptanceIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const EtagSchema = z.string().min(1).max(160);
const CodeSchema = AiNativeReasonCodeSchema;
const ShortTextSchema = z.string().min(1).max(400);
const OpaqueRefSchema = z.string().min(1).max(200);

/** DX-221 [SUY RA]: the bounds every list of the memory API keeps. */
export const AI_NATIVE_MEMORY_LIMITS = Object.freeze({
  reviewRuns: 9,
  observationsPerSubmit: 8,
  rivals: 8,
  keep: 4,
  limits: 6,
  checks: 32,
  sourced: 32,
  readoutLimits: 12,
  exposureUnits: 16,
  lineageNodes: 128,
  lineageEdges: 256,
  researchContextObservations: 8,
});

// ---------------------------------------------------------------- review

/** DX-202: the runs a review covers (1..9) and where they come from. */
export const AiNativeReviewScopeSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.nullable(),
  plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  node_id: AiNativePlanNodeIdSchema.nullable(),
  run_ids: z.array(AiNativeQuantbtRunIdSchema).min(1).max(AI_NATIVE_MEMORY_LIMITS.reviewRuns),
  lane: AiNativeReadLaneSchema.nullable(),
}).strict();

/** `POST /reviews` body: the scope is resolved server-side (membership, session ownership, the experiment's head and links). */
export const AiNativeReviewRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  scope: z.object({
    experiment_id: AiNativeExperimentIdSchema.optional(),
    node_id: AiNativePlanNodeIdSchema.optional(),
    run_ids: z.array(AiNativeQuantbtRunIdSchema).min(1).max(AI_NATIVE_MEMORY_LIMITS.reviewRuns).optional(),
  }).strict(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** One evidence readiness read the request made (through the scope-only evidence reader), verbatim. */
export const AiNativeReviewEvidenceReadSchema = z.object({
  run_id: AiNativeQuantbtRunIdSchema,
  revision: z.string().min(1).max(200).nullable(),
  readiness: z.enum(["COMPLETE", "PARTIAL", "NOT_READY", "NOT_READABLE", "UNAVAILABLE"]),
  availability_state: z.enum(["AVAILABLE", "NOT_PUBLISHED", "PENDING_SOURCE_CALLBACK", "LEGACY_METADATA_ONLY", "NOT_APPLICABLE"]).nullable(),
}).strict();

const RefListSchema = z.array(OpaqueRefSchema).max(8);

/** DX-204: the deterministic outcome of one check of a finding submission. */
export const AiNativeFindingCheckResultSchema = z.object({
  check: AiNativeFindingCheckSchema,
  outcome: z.enum(["PASS", "REFUSED"]),
  code: CodeSchema.nullable(),
}).strict();

/** DX-204: what one accepted submission stored; prose is never machine-checked (G:1204). */
export const AiNativeReviewOutputSchema = z.object({
  observation_ids: z.array(AiNativeObservationIdSchema).max(AI_NATIVE_MEMORY_LIMITS.observationsPerSubmit),
  assessment_id: AiNativeAssessmentIdSchema.nullable(),
  decision_id: AiNativeDecisionIdSchema.nullable(),
  keep: z.array(z.object({ text: ShortTextSchema, refs: RefListSchema }).strict()).max(AI_NATIVE_MEMORY_LIMITS.keep),
  limits: z.array(z.object({ text: ShortTextSchema, refs: RefListSchema }).strict()).max(AI_NATIVE_MEMORY_LIMITS.limits),
  next_test: z.object({ question: ShortTextSchema, reason: z.string().min(1).max(800), refs: RefListSchema }).strict().nullable(),
  checks: z.array(AiNativeFindingCheckResultSchema).max(AI_NATIVE_MEMORY_LIMITS.checks),
  prose: z.literal("UNVERIFIED"),
}).strict();

/** DX-202: one review attempt with its derived state; `output` once a submission was accepted. */
export const AiNativeReviewAttemptSchema = z.object({
  schema_version: z.literal("ai_native.review_attempt_detail.v1"),
  review_id: AiNativeReviewIdSchema,
  session_id: AiNativeSessionIdSchema,
  task_id: AiNativeTaskIdSchema,
  turn_id: AiNativeTurnIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  scope: AiNativeReviewScopeSchema,
  evidence_read: z.array(AiNativeReviewEvidenceReadSchema).max(AI_NATIVE_MEMORY_LIMITS.reviewRuns),
  state: AiNativeReviewStateSchema,
  state_reason_code: CodeSchema.nullable(),
  output: AiNativeReviewOutputSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if (value.state === "NOT_REQUESTED" || value.state === "WAITING_EVIDENCE") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "an attempt exists: its state is never NOT_REQUESTED or WAITING_EVIDENCE" });
  }
  if ((value.state === "READY" || value.state === "STALE") !== (value.output !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["output"], message: "READY and STALE attempts carry their output; others carry none" });
  }
});

/** 202 of `POST /reviews`: the attempt is GENERATING on the turn worker; no QuantBT run was created, ever. */
export const AiNativeReviewAttemptReceiptSchema = z.object({
  schema_version: z.literal("ai_native.review_attempt.v1"),
  review_id: AiNativeReviewIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  task_id: AiNativeTaskIdSchema,
  turn_id: AiNativeTurnIdSchema,
  state: z.literal("GENERATING"),
  quantbt_runs_created: z.literal(0),
  replayed: z.boolean(),
}).strict();

// ---------------------------------------------------------------- readout

/** DX-200, DX-184: the scope a readout describes (0..9 runs: a session without experiment or pinned run has none). */
export const AiNativeReadoutScopeSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.nullable(),
  plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  node_id: AiNativePlanNodeIdSchema.nullable(),
  run_ids: z.array(AiNativeQuantbtRunIdSchema).max(AI_NATIVE_MEMORY_LIMITS.reviewRuns),
  lane: AiNativeReadLaneSchema.nullable(),
}).strict();

export const AiNativeReadoutQuestionSchema = z.union([
  z.object({ text: z.string().min(1).max(2_000), from: z.enum(["EXPERIMENT_QUESTION", "EXPERIMENT_HYPOTHESIS"]) }).strict(),
  z.object({ absence: z.literal("NOT_RECORDED") }).strict(),
]);

export const AiNativeReadoutNodeSchema = z.object({
  node_id: AiNativePlanNodeIdSchema,
  node_key: z.string().regex(/^(probe|[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31})$/),
  label: z.string().min(1).max(160).nullable(),
  disposition: AiNativeNodeDispositionSchema,
  state: AiNativeNodeStateSchema,
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  link_kind: z.enum(["NEW", "REUSE"]).nullable(),
  /** S7-B2-F1 (A2 request): the S6 plan node's `skip_reason` verbatim; null when the node carries none. Additive: absent on older readers. */
  skip_reason: z.string().min(1).max(160).nullable().optional(),
}).strict();

/** UXB-T080: a run appears once with every node that uses it (a reused run is never several independent samples). */
export const AiNativeReadoutRunSchema = z.object({
  run_id: AiNativeQuantbtRunIdSchema,
  link_kind: z.enum(["NEW", "REUSE"]),
  node_keys: z.array(z.string().regex(/^(probe|[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31})$/)).min(1).max(9),
}).strict();

export const AiNativeReadoutCountsSchema = z.object({
  planned_nodes: z.number().int().nonnegative().max(64),
  reused_nodes: z.number().int().nonnegative().max(64),
  admitted_new_runs: z.number().int().nonnegative().max(64),
  not_started_nodes: z.number().int().nonnegative().max(64),
  skipped_nodes: z.number().int().nonnegative().max(64),
  unresolved_nodes: z.number().int().nonnegative().max(64),
  failed_nodes: z.number().int().nonnegative().max(64),
}).strict();

export const AiNativeReadoutRanSchema = z.union([
  z.object({
    counts: AiNativeReadoutCountsSchema.nullable(),
    nodes: z.array(AiNativeReadoutNodeSchema).max(9),
    runs: z.array(AiNativeReadoutRunSchema).max(9),
  }).strict(),
  z.object({ absence: z.literal("NO_EXPERIMENT"), run_ids: z.array(AiNativeQuantbtRunIdSchema).max(9) }).strict(),
]);

/** DX-200: a PRESENT value of a non-retracted observation of the scope's runs, with the check that admitted it. */
export const AiNativeReadoutSourcedSchema = z.object({
  record_id: AiNativeObservationIdSchema,
  run_id: z.string().min(1).max(200).nullable(),
  value: AiNativeEvidenceValuePresentSchema,
  refs: z.array(AiNativeProfileRefSchema).max(16),
  check: AiNativeValueCheckSchema,
  author_source: z.enum(["USER", "AGENT"]),
  review_status: z.enum(["RECORDED", "PROPOSED"]),
}).strict();

export const AiNativeReadoutComparisonsSchema = z.union([
  z.array(AiNativeBatchComparisonSchema).max(6),
  z.object({ absence: z.enum(["SINGLE_NODE_NO_COMPARATOR", "NO_EXPERIMENT"]) }).strict(),
]);

/** DX-201: one deterministic diagnosis row (H:914 order); mechanism and counter-evidence are the review's. */
export const AiNativeDiagnosisRowSchema = z.object({
  check: z.enum(["EXECUTION", "EVIDENCE", "COMPARABILITY", "REUSE", "SAMPLE", "COST_VARIED", "EXPOSURE"]),
  status: z.enum(["OK", "ISSUE", "NOT_EVALUATED", "NOT_APPLICABLE"]),
  basis: z.array(CodeSchema).max(4),
  refs: RefListSchema,
}).strict();

/** DX-200: the deterministic limit codes a readout may state. */
export const AiNativeReadoutLimitSchema = z.enum([
  "FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM",
  "ONE_TRIAL_PER_NODE",
  "REUSED_RUN_NOT_INDEPENDENT",
  "CONFOUNDED_PAIR",
  "REUSE_SNAPSHOT_NOT_RE_RESOLVED",
  "EVIDENCE_PENDING",
  "REVIEW_PROSE_NOT_MACHINE_CHECKED",
]);

export const AiNativeReadoutReviewSchema = z.object({
  state: AiNativeReviewStateSchema,
  review_id: AiNativeReviewIdSchema.nullable(),
  ordinal: z.number().int().min(1).max(1_000).nullable(),
  state_reason_code: CodeSchema.nullable(),
  stale_reason: z.enum(["EVIDENCE_REVISION_CHANGED"]).nullable(),
  budget: z.object({ used: z.number().int().nonnegative().max(1_000), limit: z.number().int().nonnegative().max(1_000) }).strict(),
  output: AiNativeReviewOutputSchema.nullable(),
}).strict();

/** DX-200: derived on every read from persisted rows; never stored, never a fresh upstream call (Q-18). */
export const AiNativeReadoutSchema = z.object({
  schema_version: z.literal("ai_native.readout.v1"),
  session_id: AiNativeSessionIdSchema,
  scope: AiNativeReadoutScopeSchema,
  selection_source: z.enum(["EXPLICIT", "LATEST_EXPERIMENT", "PINNED_RUN", "NONE"]),
  selection_absence: z.enum(["SELECTION_NOT_READABLE"]).nullable(),
  source_kind: AiNativeExperimentRuntimeSchema.nullable(),
  question: AiNativeReadoutQuestionSchema,
  ran: AiNativeReadoutRanSchema,
  sourced: z.array(AiNativeReadoutSourcedSchema).max(AI_NATIVE_MEMORY_LIMITS.sourced),
  comparisons: AiNativeReadoutComparisonsSchema,
  diagnosis: z.array(AiNativeDiagnosisRowSchema).max(7),
  limits: z.array(AiNativeReadoutLimitSchema).max(AI_NATIVE_MEMORY_LIMITS.readoutLimits),
  exposure: z.array(AiNativeExposureUnitSchema).max(AI_NATIVE_MEMORY_LIMITS.exposureUnits),
  review: AiNativeReadoutReviewSchema,
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  etag: EtagSchema,
}).strict();

// ---------------------------------------------------------------- relations and lineage

export const AiNativeResearchRelationKindSchema = z.enum(["MOTIVATED_BY_DECISION", "MOTIVATED_BY_OBSERVATION"]);

/** DX-210: a stated motivation; derived edges (origin, registration, run links) are never stored twice. */
export const AiNativeResearchRelationSchema = z.object({
  relation_id: AiNativeResearchRelationIdSchema,
  kind: AiNativeResearchRelationKindSchema,
  from: z.object({ kind: z.enum(["DRAFT", "OBSERVATION", "ASSESSMENT", "DECISION"]), id: OpaqueRefSchema }).strict(),
  to: z.object({ kind: z.enum(["DECISION", "OBSERVATION"]), id: OpaqueRefSchema }).strict(),
  actor_user_id: z.string().min(1).max(256),
  author_source: z.enum(["USER", "AGENT"]),
  created_at_utc_ms: UtcMsSchema,
}).strict();

const LineageNodeRefSchema = z.object({
  kind: z.enum(["REGISTERED_VERSION", "WORKSPACE_DRAFT", "RUN", "DECISION", "OBSERVATION"]),
  id: OpaqueRefSchema,
}).strict();

export const AiNativeResearchLineageNodeSchema = z.object({
  kind: z.enum(["REGISTERED_VERSION", "WORKSPACE_DRAFT", "RUN"]),
  id: OpaqueRefSchema,
  label: z.string().min(1).max(200).nullable(),
  digest: z.string().min(1).max(200).nullable(),
  registration_state: z.enum(["NOT_REGISTERED", "DRAFT"]).nullable(),
}).strict();

export const AiNativeResearchEdgeSchema = z.object({
  kind: z.enum(["DERIVED_FROM_SOURCE", "REGISTERED_AS", "TESTED_BY_RUN", "MOTIVATED_BY_DECISION", "MOTIVATED_BY_OBSERVATION"]),
  from: LineageNodeRefSchema,
  to: LineageNodeRefSchema,
  basis: z.enum(["DRAFT_ORIGIN", "REGISTRATION_RECEIPT", "COMMAND_RUN_LINK", "OBSERVATION_RUN", "STORED_RELATION"]),
}).strict();

/** UXB-T072: the registry lineage as the S2 reader returned it, its own type, never converted into a research edge. */
export const AiNativeRegistryLifecycleSchema = z.union([
  z.object({ receipt: AiNativeReadReceiptSchema, body: z.record(z.unknown()) }).strict(),
  z.object({ absence: CodeSchema, detail: z.string().min(1).max(500) }).strict(),
]);

export const AiNativeResearchLineageSchema = z.object({
  schema_version: z.literal("ai_native.research_lineage.v1"),
  alpha_id: AiNativeAlphaIdSchema,
  nodes: z.array(AiNativeResearchLineageNodeSchema).max(AI_NATIVE_MEMORY_LIMITS.lineageNodes),
  research_edges: z.array(AiNativeResearchEdgeSchema).max(AI_NATIVE_MEMORY_LIMITS.lineageEdges),
  registry_lifecycle: AiNativeRegistryLifecycleSchema,
  source_kind: AiNativeEvidenceSourceKindSchema.nullable(),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(2_048).nullable(),
  etag: EtagSchema,
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

// ---------------------------------------------------------------- retraction and rejection

export const AiNativeRecordRetractionSchema = z.object({
  schema_version: z.literal("ai_native.record_retraction.v1"),
  retraction_id: AiNativeRetractionIdSchema,
  record_id: z.string().length(24).regex(/^(obs|asm|dcn)_[a-z2-7]{20}$/),
  actor_user_id: z.string().min(1).max(256),
  reason: z.string().min(1).max(500),
  at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeRecordRetractRequestSchema = z.object({
  reason: z.string().min(1).max(500),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeDecisionRejectRequestSchema = z.object({
  reason: z.string().min(1).max(500).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

// ---------------------------------------------------------------- errors

/** The memory refusal envelope: the module envelope plus typed details (never database text, never a value from upstream prose). */
export const AiNativeMemoryErrorSchema = z.object({
  error: z.object({ code: z.string().min(1).max(160), message: z.string().min(1).max(1_024) }).strict(),
  request_id: z.string().min(1).max(128),
  details: z.object({
    evidence_read: z.array(AiNativeReviewEvidenceReadSchema).max(AI_NATIVE_MEMORY_LIMITS.reviewRuns).optional(),
    budget: z.object({ used: z.number().int().nonnegative().max(1_000), limit: z.number().int().nonnegative().max(1_000) }).strict().optional(),
    check: AiNativeFindingCheckSchema.optional(),
    field_path: z.string().min(1).max(160).optional(),
    metric_id: z.string().min(1).max(160).optional(),
    expected_revision: z.string().min(1).max(200).nullable().optional(),
    read_revision: z.string().min(1).max(200).nullable().optional(),
    review_id: AiNativeReviewIdSchema.optional(),
    /* S10-B2 (BR-84): the core revision a CORE_REVISION_CONFLICT found (null when the alpha has none yet). */
    current_core_revision: AiNativeCoreRevisionIdSchema.nullable().optional(),
    /* S11-B4 (BR-112): the evaluation scope revision an AI_NATIVE_SCOPE_REVISION_CONFLICT found (0 = none yet). */
    current_scope_seq: z.number().int().nonnegative().max(2_147_483_647).optional(),
    /* S11-B4 (BR-83): the gate an AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED refusal stopped at, and the egress class it checked. */
    egress_gate: z.enum(["PROVIDER_NOT_ENABLED", "PROVIDER_NOT_CONNECTED", "EGRESS_DENIED", "EGRESS_CONSENT_REQUIRED", "PROVIDER_EXPORT_TRANSPORT_ABSENT",
      "EXTERNAL_RECIPIENT_NOT_SUPPORTED"]).optional(),
    egress_class: z.literal("WORKSPACE_REFERENCE").optional(),
    // S11-F1 (01 Edit brief): the brief revision an AI_NATIVE_BRIEF_REVISION_CONFLICT found (0 = none yet).
    current_brief_seq: z.number().int().nonnegative().max(2_147_483_647).optional(),
    // S12-P2B (DX-P2B-05): the preferences revision an AI_NATIVE_PREFERENCES_REVISION_CONFLICT found (0 = none yet); today's limit of an out-of-limit field.
    current_preferences_seq: z.number().int().nonnegative().max(2_147_483_647).optional(),
    limit: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  }).strict().optional(),
}).strict();

// ---------------------------------------------------------------- per-operation

/** S7-1 `POST /reviews`. */
export const AiNativeReviewRequestV1RequestSchema = AiNativeReviewRequestSchema;
export const AiNativeReviewRequestV1ResponseSchema = AiNativeReviewAttemptReceiptSchema;
/** S7-2 `GET /reviews/{reviewId}` takes no query. */
export const AiNativeReviewGetV1RequestSchema = z.object({}).strict();
export const AiNativeReviewGetV1ResponseSchema = AiNativeReviewAttemptSchema;
/** S7-3 `GET /sessions/{sessionId}/readout` query (DX-184 selection; unreadable falls back without disclosure). */
export const AiNativeReadoutGetV1RequestSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.optional(),
  node_id: AiNativePlanNodeIdSchema.optional(),
  run_id: AiNativeQuantbtRunIdSchema.optional(),
}).strict();
export const AiNativeReadoutGetV1ResponseSchema = AiNativeReadoutSchema;
/** S7-4 `POST /decisions/{decisionId}/reject`. */
export const AiNativeDecisionRejectV1RequestSchema = AiNativeDecisionRejectRequestSchema;
export const AiNativeDecisionRejectV1ResponseSchema = AiNativeDecisionSchema;
/** S7-5 `POST /profile-records/{recordId}/retract`. */
export const AiNativeProfileRecordRetractV1RequestSchema = AiNativeRecordRetractRequestSchema;
export const AiNativeProfileRecordRetractV1ResponseSchema = AiNativeRecordRetractionSchema;
/** S7-6 `GET /profiles/{alphaId}/lineage` query. */
export const AiNativeResearchLineageGetV1RequestSchema = z.object({ cursor: z.string().min(1).max(2_048).optional() }).strict();
export const AiNativeResearchLineageGetV1ResponseSchema = AiNativeResearchLineageSchema;

/** Path id of `profile-records/{recordId}`: an observation, assessment or decision. */
export const AiNativeProfileRecordIdSchema = z.string().length(24).regex(/^(obs|asm|dcn)_[a-z2-7]{20}$/);

// ---------------------------------------------------------------- S10-B2 · acceptance and core idea / invariants (DX-295, BR-33, BR-84)

/** S10-B2 (BR-33): `POST /profile-records/{recordId}/accept` body; the user promotes one AGENT proposal (observation or assessment). */
export const AiNativeRecordAcceptRequestSchema = z.object({
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** S10-B2 (BR-33): the append-only acceptance row as answered (the record then reads review_status RECORDED with `accepted`). */
export const AiNativeRecordAcceptanceSchema = z.object({
  schema_version: z.literal("ai_native.record_acceptance.v1"),
  acceptance_id: AiNativeRecordAcceptanceIdSchema,
  record_id: z.string().length(24).regex(/^(obs|asm)_[a-z2-7]{20}$/),
  actor_user_id: z.string().min(1).max(256),
  at_utc_ms: UtcMsSchema,
}).strict();

/** S10-B2 (BR-84): `POST /profiles/{alphaId}/core-entries` body: one draft core idea or invariant (not in the profile until approved). */
export const AiNativeCoreEntryCreateRequestSchema = z.object({
  kind: AiNativeCoreEntryKindSchema,
  text: z.string().min(1).max(2_000),
  refs: z.array(AiNativeProfileRefSchema).max(16),
  session_id: AiNativeSessionIdSchema.nullable(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/**
 * S10-B2 (BR-84, DX-295): `POST /profiles/{alphaId}/core/approve` body: the
 * whole approved set against the core revision the user read (CAS; null when
 * the alpha has none). An entry left out is superseded, never deleted.
 */
export const AiNativeCoreApproveRequestSchema = z.object({
  expected_core_revision: AiNativeCoreRevisionIdSchema.nullable(),
  core_idea_entry_id: AiNativeCoreEntryIdSchema.nullable(),
  invariant_entry_ids: z.array(AiNativeCoreEntryIdSchema).max(16).refine((ids) => new Set(ids).size === ids.length, "invariant_entry_ids must not repeat"),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeCoreApproveResultSchema = z.object({
  schema_version: z.literal("ai_native.profile_core_approve.v1"),
  core: AiNativeProfileCoreSchema,
}).strict();

/** S10-B2 per-operation names. */
export const AiNativeProfileRecordAcceptV1RequestSchema = AiNativeRecordAcceptRequestSchema;
export const AiNativeProfileRecordAcceptV1ResponseSchema = AiNativeRecordAcceptanceSchema;
export const AiNativeProfileCoreEntryCreateV1RequestSchema = AiNativeCoreEntryCreateRequestSchema;
export const AiNativeProfileCoreEntryCreateV1ResponseSchema = AiNativeCoreEntrySchema;
export const AiNativeProfileCoreApproveV1RequestSchema = AiNativeCoreApproveRequestSchema;
export const AiNativeProfileCoreApproveV1ResponseSchema = AiNativeCoreApproveResultSchema;

// ---------------------------------------------------------------- types

export type AiNativeReviewScope = z.infer<typeof AiNativeReviewScopeSchema>;
export type AiNativeReviewRequest = z.infer<typeof AiNativeReviewRequestSchema>;
export type AiNativeReviewEvidenceRead = z.infer<typeof AiNativeReviewEvidenceReadSchema>;
export type AiNativeFindingCheckResult = z.infer<typeof AiNativeFindingCheckResultSchema>;
export type AiNativeReviewOutput = z.infer<typeof AiNativeReviewOutputSchema>;
export type AiNativeReviewAttempt = z.infer<typeof AiNativeReviewAttemptSchema>;
export type AiNativeReviewAttemptReceipt = z.infer<typeof AiNativeReviewAttemptReceiptSchema>;
export type AiNativeReadoutScope = z.infer<typeof AiNativeReadoutScopeSchema>;
export type AiNativeReadoutQuestion = z.infer<typeof AiNativeReadoutQuestionSchema>;
export type AiNativeReadoutNode = z.infer<typeof AiNativeReadoutNodeSchema>;
export type AiNativeReadoutRun = z.infer<typeof AiNativeReadoutRunSchema>;
export type AiNativeReadoutRan = z.infer<typeof AiNativeReadoutRanSchema>;
export type AiNativeReadoutSourced = z.infer<typeof AiNativeReadoutSourcedSchema>;
export type AiNativeReadoutComparisons = z.infer<typeof AiNativeReadoutComparisonsSchema>;
export type AiNativeDiagnosisRow = z.infer<typeof AiNativeDiagnosisRowSchema>;
export type AiNativeReadoutLimit = z.infer<typeof AiNativeReadoutLimitSchema>;
export type AiNativeReadoutReview = z.infer<typeof AiNativeReadoutReviewSchema>;
export type AiNativeReadout = z.infer<typeof AiNativeReadoutSchema>;
export type AiNativeResearchRelationKind = z.infer<typeof AiNativeResearchRelationKindSchema>;
export type AiNativeResearchRelation = z.infer<typeof AiNativeResearchRelationSchema>;
export type AiNativeResearchLineageNode = z.infer<typeof AiNativeResearchLineageNodeSchema>;
export type AiNativeResearchEdge = z.infer<typeof AiNativeResearchEdgeSchema>;
export type AiNativeRegistryLifecycle = z.infer<typeof AiNativeRegistryLifecycleSchema>;
export type AiNativeResearchLineage = z.infer<typeof AiNativeResearchLineageSchema>;
export type AiNativeRecordRetraction = z.infer<typeof AiNativeRecordRetractionSchema>;
export type AiNativeRecordRetractRequest = z.infer<typeof AiNativeRecordRetractRequestSchema>;
export type AiNativeDecisionRejectRequest = z.infer<typeof AiNativeDecisionRejectRequestSchema>;
export type AiNativeMemoryErrorBody = z.infer<typeof AiNativeMemoryErrorSchema>;
/* S10-B2 */
export type AiNativeRecordAcceptRequest = z.infer<typeof AiNativeRecordAcceptRequestSchema>;
export type AiNativeRecordAcceptance = z.infer<typeof AiNativeRecordAcceptanceSchema>;
export type AiNativeCoreEntryCreateRequest = z.infer<typeof AiNativeCoreEntryCreateRequestSchema>;
export type AiNativeCoreApproveRequest = z.infer<typeof AiNativeCoreApproveRequestSchema>;
export type AiNativeCoreApproveResult = z.infer<typeof AiNativeCoreApproveResultSchema>;
export type { AiNativeRecordRetracted } from "../session.contract";
/* Re-exported for S7 consumers so one import names the whole memory vocabulary. */
export { AiNativeRecordRetractedSchema, AiNativeExposureUnitSchema };
