/**
 * S7-B1 · strict argument schemas of the agent memory tools (DX-204, DX-206).
 *
 * Kept apart from `memory.tools.ts` so `gateway/policy.ts` can import them
 * without a load-order cycle (the experiments / drafts args pattern). Scope,
 * actor, session, task, turn and the review attempt never come from
 * arguments: the executor takes them from the live turn.
 */

import { z } from "zod";

import {
  AiNativeAlphaIdSchema,
  AiNativeAssessmentEvidenceStatusSchema,
  AiNativeDecisionKindSchema,
  AiNativeEvidenceValueSchema,
  AiNativeObservationIdSchema,
  AiNativeObservationRoleSchema,
  AiNativeAssessmentIdSchema,
  AiNativeProfileRefSchema,
  AiNativeRecordScopeSchema,
  AiNativeRefSchema,
  AiNativeExperimentIdSchema,
  AiNativePlanNodeIdSchema,
} from "../session.contract";
import { AI_NATIVE_MEMORY_LIMITS } from "./memory.contract";

/** Inline output bound of every memory tool (the registry bound). */
export const MEMORY_TOOL_MAX_CHARS = 8_192;

/**
 * A short ref of a keep / limit / next-test line: an existing record id of the
 * alpha, a run id with a persisted receipt in this session, or `new:<index>`
 * naming an observation of the same submission (replaced by its id on write).
 */
export const MemoryLineRefSchema = z.string().min(1).max(200).regex(/^(new:[0-7]|(obs|asm|dcn)_[a-z2-7]{20}|[A-Za-z0-9][A-Za-z0-9._:-]{0,199})$/)
  .describe('Line reference: "new:0" names observations[0] of this submission. This string grammar belongs to keep/limits/next_test refs, NOT assessment.observation_refs or observation_id. Existing refs must resolve in the authorized scope.');

const LineSchema = z.object({ text: z.string().min(1).max(400), refs: z.array(MemoryLineRefSchema).max(8) }).strict();

export const MemoryObservationArgumentSchema = z.object({
  assertion: z.string().min(1).max(2_000),
  value: AiNativeEvidenceValueSchema.nullable(),
  method: z.string().min(1).max(500).nullable(),
  scope: AiNativeRecordScopeSchema.describe("Only lane, window and fold are allowed; all three keys are required and nullable. Do not add run_id, revision or other evidence-ref keys here. Fixed-window protocols require fold:null."),
  run_id: AiNativeRefSchema.nullable(),
  refs: z.array(AiNativeProfileRefSchema).min(1).max(16),
  role: AiNativeObservationRoleSchema.optional(),
  motivated_by_observation_id: AiNativeObservationIdSchema.optional()
    .describe("Optional existing server-issued obs_ id. Omit this key if unused; null and new:i are invalid. Never invent an id."),
}).strict();

const AssessmentObservationRefSchema = z.union([
  z.object({ new_index: z.number().int().min(0).max(AI_NATIVE_MEMORY_LIMITS.observationsPerSubmit - 1)
    .describe("Zero-based index into observations in this SAME submission, e.g. {new_index:0}. The observation must exist at that index.") }).strict(),
  z.object({ observation_id: AiNativeObservationIdSchema
    .describe('Existing authorized server-issued obs_ id only; NOT "new:0". For a new observation use the other union arm {new_index:0}.') }).strict(),
]);

export const MemoryAssessmentArgumentSchema = z.object({
  hypothesis: z.string().min(1).max(2_000),
  rivals: z.array(z.string().min(1).max(2_000)).max(AI_NATIVE_MEMORY_LIMITS.rivals),
  observation_refs: z.array(AssessmentObservationRefSchema).min(1).max(16)
    .describe('Each item is exactly {new_index:0} for this submission or {observation_id:"obs_<server-issued-id>"} for an existing observation. Never {observation_id:"new:0"}; do not mix the two keys.'),
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  reasoning_summary: z.string().min(1).max(4_000),
  scope: AiNativeRecordScopeSchema.describe("Only lane, window and fold are allowed; all three keys are required and nullable. Fixed-window protocols require fold:null."),
}).strict();

export const MemoryDecisionArgumentSchema = z.object({
  decision: AiNativeDecisionKindSchema,
  rationale: z.string().min(1).max(4_000),
  refs: z.array(AiNativeProfileRefSchema).max(16),
}).strict();

/** DX-204 `reviews.submit`: one finding submission of the bound review attempt (REVIEW task only, once). */
export const ReviewsSubmitArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  observations: z.array(MemoryObservationArgumentSchema).max(AI_NATIVE_MEMORY_LIMITS.observationsPerSubmit),
  assessment: MemoryAssessmentArgumentSchema.nullable().describe("Required key: use null when no assessment is proposed, otherwise the complete declared object."),
  keep: z.array(LineSchema).max(AI_NATIVE_MEMORY_LIMITS.keep).describe("Required array; use [] if there are no kept points."),
  limits: z.array(LineSchema).max(AI_NATIVE_MEMORY_LIMITS.limits).describe("Required array; use [] if there are no limit lines."),
  next_test: z.object({ question: z.string().min(1).max(400), reason: z.string().min(1).max(800), refs: z.array(MemoryLineRefSchema).max(8) }).strict().nullable()
    .describe("Required key: use null when absent, otherwise question, reason and refs are all required."),
  decision: MemoryDecisionArgumentSchema.nullable().describe("Required key: use null when no decision is proposed; a proposal never accepts findings or authorizes execution."),
}).strict().describe("Always supply all seven keys: alpha_id, observations, assessment, keep, limits, next_test, decision. Use null for unused nullable fields and [] for unused arrays. Same-submission assessment refs use {new_index:0}, NOT {observation_id:\"new:0\"}. All findings remain proposals subject to source checks.");

/** DX-206 `observations.propose`: one PROPOSED observation (any task kind). */
export const ObservationsProposeArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  observation: MemoryObservationArgumentSchema,
}).strict();

/** DX-206 `decisions.propose`: one PROPOSED decision (acceptance is the user's click, never a tool). */
export const DecisionsProposeArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  decision: AiNativeDecisionKindSchema,
  rationale: z.string().min(1).max(4_000),
  refs: z.array(AiNativeProfileRefSchema).max(16),
  assessment_ids: z.array(AiNativeAssessmentIdSchema).max(16).refine((ids) => new Set(ids).size === ids.length, "assessment_ids must not repeat"),
}).strict();

/** DX-206 `profiles.read`: the profile of a pinned alpha (tombstones for retracted records). */
export const ProfilesReadArgumentsSchema = z.object({ alpha_id: AiNativeAlphaIdSchema }).strict();

/** DX-206 `readouts.read`: the readout of a pinned experiment or a pinned run of this session. */
export const ReadoutsReadArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.optional(),
  node_id: AiNativePlanNodeIdSchema.optional(),
  run_id: AiNativeRefSchema.optional(),
}).strict().refine((value) => value.experiment_id !== undefined || value.run_id !== undefined, "name a pinned experiment or a pinned run");

export type MemoryObservationArgument = z.infer<typeof MemoryObservationArgumentSchema>;
export type MemoryAssessmentArgument = z.infer<typeof MemoryAssessmentArgumentSchema>;
export type MemoryDecisionArgument = z.infer<typeof MemoryDecisionArgumentSchema>;
export type ReviewsSubmitArguments = z.infer<typeof ReviewsSubmitArgumentsSchema>;
export type ObservationsProposeArguments = z.infer<typeof ObservationsProposeArgumentsSchema>;
export type DecisionsProposeArguments = z.infer<typeof DecisionsProposeArgumentsSchema>;
export type ProfilesReadArguments = z.infer<typeof ProfilesReadArgumentsSchema>;
export type ReadoutsReadArguments = z.infer<typeof ReadoutsReadArgumentsSchema>;
