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
export const MemoryLineRefSchema = z.string().min(1).max(200).regex(/^(new:[0-7]|(obs|asm|dcn)_[a-z2-7]{20}|[A-Za-z0-9][A-Za-z0-9._:-]{0,199})$/);

const LineSchema = z.object({ text: z.string().min(1).max(400), refs: z.array(MemoryLineRefSchema).max(8) }).strict();

export const MemoryObservationArgumentSchema = z.object({
  assertion: z.string().min(1).max(2_000),
  value: AiNativeEvidenceValueSchema.nullable(),
  method: z.string().min(1).max(500).nullable(),
  scope: AiNativeRecordScopeSchema,
  run_id: AiNativeRefSchema.nullable(),
  refs: z.array(AiNativeProfileRefSchema).min(1).max(16),
  role: AiNativeObservationRoleSchema.optional(),
  motivated_by_observation_id: AiNativeObservationIdSchema.optional(),
}).strict();

const AssessmentObservationRefSchema = z.union([
  z.object({ new_index: z.number().int().min(0).max(AI_NATIVE_MEMORY_LIMITS.observationsPerSubmit - 1) }).strict(),
  z.object({ observation_id: AiNativeObservationIdSchema }).strict(),
]);

export const MemoryAssessmentArgumentSchema = z.object({
  hypothesis: z.string().min(1).max(2_000),
  rivals: z.array(z.string().min(1).max(2_000)).max(AI_NATIVE_MEMORY_LIMITS.rivals),
  observation_refs: z.array(AssessmentObservationRefSchema).min(1).max(16),
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  reasoning_summary: z.string().min(1).max(4_000),
  scope: AiNativeRecordScopeSchema,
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
  assessment: MemoryAssessmentArgumentSchema.nullable(),
  keep: z.array(LineSchema).max(AI_NATIVE_MEMORY_LIMITS.keep),
  limits: z.array(LineSchema).max(AI_NATIVE_MEMORY_LIMITS.limits),
  next_test: z.object({ question: z.string().min(1).max(400), reason: z.string().min(1).max(800), refs: z.array(MemoryLineRefSchema).max(8) }).strict().nullable(),
  decision: MemoryDecisionArgumentSchema.nullable(),
}).strict();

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
