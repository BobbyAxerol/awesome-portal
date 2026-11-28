/**
 * S11-B4 · research branches (BR-85) and evaluation scopes (BR-112): the
 * branch object, its list read with lineage and affordances, the evaluation
 * scope read and the retrospective switch. The zod schemas mirror the openapi
 * components of `ai-native-session.openapi.json` one to one.
 *
 * Built from `BR-85_BRANCH_PROPOSAL.md` (S10-B2) with the deviations the
 * S11-B4 as-built note records: the branch is a Portal action of a person
 * (`tasks.control BRANCH` stays not applied), routes live under
 * `/api/v1/quantbt/ai-native` like every other route, and the parent turn is
 * optional (default: the session's latest settled AGENT turn).
 *
 * What these shapes never carry: turn text, a source byte, a metric value or
 * a bar; a branch never claims an exposure was reset.
 */

import { z } from "zod";

import {
  AiNativeActionAffordanceSchema,
  AiNativeCheckpointIdSchema,
  AiNativeIdempotencyKeySchema,
  AiNativeSessionIdSchema,
  AiNativeSessionSchema,
  AiNativeTaskKindSchema,
  AiNativeTurnIdSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);

export const AiNativeBranchIdSchema = z.string().length(24).regex(/^brn_[a-z2-7]{20}$/);
export const AiNativeEvaluationScopeIdSchema = z.string().length(24).regex(/^esc_[a-z2-7]{20}$/);
export const AiNativeEvaluationScopeModeSchema = z.enum(["CAUSAL", "RETROSPECTIVE"]);

/** Depth bound of a branch chain (proposal §4: BRANCH_DEPTH_EXCEEDED beyond it). */
export const AI_NATIVE_BRANCH_MAX_DEPTH = 8;
/** Children listed per read (newest first). */
export const AI_NATIVE_BRANCH_LIST_LIMIT = 50;

export const AiNativeBranchSchema = z.object({
  schema_version: z.literal("ai_native.branch.v1"),
  branch_id: AiNativeBranchIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  parent_session_id: AiNativeSessionIdSchema,
  parent_turn_id: AiNativeTurnIdSchema,
  /** The parent's latest COMPACTION at or before the parent turn (null when none was written). */
  parent_checkpoint_id: AiNativeCheckpointIdSchema.nullable(),
  parent_context_revision: z.number().int().min(1).max(2_147_483_647),
  /** Parent exposure delivered at or before this instant is inherited by the child (never copied, never reset). */
  parent_through_utc_ms: UtcMsSchema,
  child_session_id: AiNativeSessionIdSchema,
  root_session_id: AiNativeSessionIdSchema,
  depth: z.number().int().min(1).max(AI_NATIVE_BRANCH_MAX_DEPTH),
  created_by: z.string().min(1).max(256),
  reason: z.string().min(1).max(2_000).nullable(),
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeBranchCreateRequestSchema = z.object({
  /** Absent: the latest AGENT turn of the session whose task is terminal. */
  parent_turn_id: AiNativeTurnIdSchema.optional(),
  reason: z.string().min(1).max(2_000).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeBranchCreateResultSchema = z.object({
  schema_version: z.literal("ai_native.branch_create.v1"),
  branch: AiNativeBranchSchema,
  child_session: AiNativeSessionSchema,
  replayed: z.boolean(),
}).strict();

/** One step of the chain from the session up to its root (self first); `through_utc_ms` null on the session itself. */
export const AiNativeBranchLineageStepSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  branch_id: AiNativeBranchIdSchema.nullable(),
  depth: z.number().int().min(0).max(AI_NATIVE_BRANCH_MAX_DEPTH),
  through_utc_ms: UtcMsSchema.nullable(),
}).strict();

export const AiNativeBranchListSchema = z.object({
  schema_version: z.literal("ai_native.branch_list.v1"),
  session_id: AiNativeSessionIdSchema,
  /** The branch this session is the child of (null for a root session). */
  parent: AiNativeBranchSchema.nullable(),
  lineage: z.array(AiNativeBranchLineageStepSchema).min(1).max(AI_NATIVE_BRANCH_MAX_DEPTH + 1),
  items: z.array(AiNativeBranchSchema).max(AI_NATIVE_BRANCH_LIST_LIMIT),
  complete: z.boolean(),
  /** `exposure` of the inherited chain: never reset by a branch; the holdout touch stays the conservative answer. */
  inherited_exposure: z.object({
    sessions: z.number().int().nonnegative().max(AI_NATIVE_BRANCH_MAX_DEPTH),
    holdout_touch: z.literal("EXPOSURE_REQUIRES_REVIEW"),
  }).strict(),
  available_actions: z.array(AiNativeActionAffordanceSchema).max(4),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeEvaluationScopeRevisionSchema = z.object({
  scope_id: AiNativeEvaluationScopeIdSchema,
  seq: z.number().int().min(1).max(2_147_483_647),
  mode: AiNativeEvaluationScopeModeSchema,
  inherited_from_branch_id: AiNativeBranchIdSchema.nullable(),
  reason: z.string().min(1).max(2_000),
  actor_user_id: z.string().min(1).max(256),
  created_at_utc_ms: UtcMsSchema,
}).strict();

/**
 * The evaluation scope of a session (guide §17.7, VS-G): CAUSAL until a user
 * switches it; causal task kinds read only bars with
 * `t_open + interval ≤ cutoff`; a switch is a new revision and keeps every
 * exposure.
 */
export const AiNativeEvaluationScopeSchema = z.object({
  schema_version: z.literal("ai_native.evaluation_scope.v1"),
  session_id: AiNativeSessionIdSchema,
  mode: AiNativeEvaluationScopeModeSchema,
  scope_id: AiNativeEvaluationScopeIdSchema.nullable(),
  seq: z.number().int().min(0).max(2_147_483_647),
  cutoff_rule: z.literal("T_OPEN_PLUS_INTERVAL_LE_CUTOFF"),
  causal_task_kinds: z.array(AiNativeTaskKindSchema).max(5),
  inherited_from_branch_id: AiNativeBranchIdSchema.nullable(),
  exposure: z.literal("KEPT"),
  history: z.array(AiNativeEvaluationScopeRevisionSchema).max(20),
  available_actions: z.array(AiNativeActionAffordanceSchema).max(4),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeEvaluationScopeSwitchRequestSchema = z.object({
  /** The scope revision the user read (0 = none yet): a moved scope is 409 AI_NATIVE_SCOPE_REVISION_CONFLICT. */
  expected_seq: z.number().int().min(0).max(2_147_483_647),
  reason: z.string().min(1).max(2_000),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeEvaluationScopeSwitchResultSchema = z.object({
  schema_version: z.literal("ai_native.evaluation_scope_switch.v1"),
  revision: AiNativeEvaluationScopeRevisionSchema,
  replayed: z.boolean(),
}).strict();

/** `POST sessions/{sessionId}/branches`. */
export const AiNativeSessionBranchCreateV1RequestSchema = AiNativeBranchCreateRequestSchema;
export const AiNativeSessionBranchCreateV1ResponseSchema = AiNativeBranchCreateResultSchema;
/** `GET sessions/{sessionId}/branches` takes no query. */
export const AiNativeSessionBranchListV1RequestSchema = z.object({}).strict();
export const AiNativeSessionBranchListV1ResponseSchema = AiNativeBranchListSchema;
/** `GET sessions/{sessionId}/evaluation-scope` takes no query. */
export const AiNativeEvaluationScopeGetV1RequestSchema = z.object({}).strict();
export const AiNativeEvaluationScopeGetV1ResponseSchema = AiNativeEvaluationScopeSchema;
/** `POST sessions/{sessionId}/evaluation-scope/retrospective`. */
export const AiNativeEvaluationScopeSwitchV1RequestSchema = AiNativeEvaluationScopeSwitchRequestSchema;
export const AiNativeEvaluationScopeSwitchV1ResponseSchema = AiNativeEvaluationScopeSwitchResultSchema;

export type AiNativeBranch = z.infer<typeof AiNativeBranchSchema>;
export type AiNativeBranchCreateRequest = z.infer<typeof AiNativeBranchCreateRequestSchema>;
export type AiNativeBranchCreateResult = z.infer<typeof AiNativeBranchCreateResultSchema>;
export type AiNativeBranchList = z.infer<typeof AiNativeBranchListSchema>;
export type AiNativeEvaluationScope = z.infer<typeof AiNativeEvaluationScopeSchema>;
export type AiNativeEvaluationScopeRevision = z.infer<typeof AiNativeEvaluationScopeRevisionSchema>;
export type AiNativeEvaluationScopeSwitchRequest = z.infer<typeof AiNativeEvaluationScopeSwitchRequestSchema>;
export type AiNativeEvaluationScopeSwitchResult = z.infer<typeof AiNativeEvaluationScopeSwitchResultSchema>;
