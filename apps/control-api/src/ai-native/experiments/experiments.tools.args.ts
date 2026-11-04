/**
 * S5-B1 · strict v1 argument schemas of the two experiment tools (DX-153;
 * catalog rows in `gateway/policy.ts`, executors in `experiments.tools.ts`).
 * Arguments never carry a workspace, an actor, a session, an idempotency key,
 * a digest, a compile status, an approval or a run id of record: the gateway
 * supplies scope from the live attempt and the service resolves every
 * digest server-side (scope-only facts).
 *
 * This file imports only the contracts so `policy.ts` can load it without the
 * services (no import cycle).
 */

import { z } from "zod";

import { AiNativeAlphaVersionIdSchema } from "../drafts/drafts.contract";
import {
  AiNativeAlphaIdSchema,
  AiNativeCommandIdSchema,
  AiNativeDraftIdSchema,
  AiNativeDraftRevisionIdSchema,
  AiNativeExperimentIdSchema,
  AiNativePlanRevisionIdSchema,
  AiNativeQuantbtRunIdSchema,
} from "../session.contract";
import { AI_NATIVE_EXPERIMENT_LIMITS, AiNativeProbeDataSchema, AiNativeProbePinsInputSchema, AiNativeProbeWindowsSchema } from "./experiments.contract";
// S6-B1 (DX-185): batch argument primitives.
import {
  AiNativeBatchKeySchema,
  AiNativeBatchNodeKeySchema,
  AiNativeBatchReuseDeclarationSchema,
  AiNativeBatchWindowSetSchema,
  AiNativeSteerSchema,
} from "./experiments.contract";

/** Inline output bound of every AI Native tool. */
export const EXPERIMENT_TOOL_MAX_CHARS = 8_192;

/**
 * `ai_native.tool.experiments_prepare.args.v1`: a DRAFT plan of one probe on
 * a registered AlphaVersion (a pinned ALPHA) or a workspace draft revision (a
 * pinned DRAFT). A new experiment unless `experiment_id` names a pinned one,
 * then `supersedes_plan_revision_id` must name its head.
 */
const ExperimentSourceArgumentSchema = z.union([
  z.object({ alpha_id: AiNativeAlphaIdSchema, alpha_version_id: AiNativeAlphaVersionIdSchema }).strict(),
  z.object({ draft_id: AiNativeDraftIdSchema, revision_id: AiNativeDraftRevisionIdSchema }).strict(),
]);

/**
 * S6-B1 (DX-166, DX-185): a batch of ≤ 3 configs × ≤ 3 fixed window sets
 * (≤ 9 nodes, one trial each), shared data and seed from the top level; a
 * DRAFT only (the user's `Check plan` compiles it on their session).
 */
export const ExperimentsBatchArgumentsSchema = z.object({
  configs: z.array(z.object({
    config_key: AiNativeBatchKeySchema,
    source: ExperimentSourceArgumentSchema,
    pins: AiNativeProbePinsInputSchema.optional(),
    label: z.string().min(1).max(80).optional(),
  }).strict()).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.configsMax),
  window_sets: z.array(AiNativeBatchWindowSetSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.windowSetsMax),
  baseline_config_key: AiNativeBatchKeySchema.optional(),
  reuse: z.array(AiNativeBatchReuseDeclarationSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
  dispatch_order: z.array(AiNativeBatchNodeKeySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
}).strict();

export const ExperimentsPrepareArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.optional(),
  question: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.questionMax),
  hypothesis: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.hypothesisMax).optional(),
  /* S6-B1 (DX-185): a probe names `source` (with windows / pins / baseline); a batch names `batch` instead (exactly one of the two). */
  source: ExperimentSourceArgumentSchema.optional(),
  batch: ExperimentsBatchArgumentsSchema.optional(),
  data: AiNativeProbeDataSchema.optional(),
  windows: AiNativeProbeWindowsSchema.optional(),
  pins: AiNativeProbePinsInputSchema.optional(),
  random_seed: z.number().int().min(0).max(2_147_483_647).optional(),
  baseline_run_id: AiNativeQuantbtRunIdSchema.optional(),
  supersedes_plan_revision_id: AiNativePlanRevisionIdSchema.optional(),
}).strict().refine((value) => value.experiment_id !== undefined || value.supersedes_plan_revision_id === undefined,
  "supersedes_plan_revision_id needs an experiment_id")
  // S6-B1 (DX-185)
  .refine((value) => (value.source === undefined) !== (value.batch === undefined), "name exactly one of source (a probe) or batch")
  .refine((value) => value.batch === undefined || (value.windows === undefined && value.pins === undefined && value.baseline_run_id === undefined),
    "a batch carries its windows and pins per window set and config");

/** `ai_native.tool.experiments_read.args.v1`: plan / approval / command / run-link facts of a pinned experiment. */
export const ExperimentsReadArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema.optional(),
  command_id: AiNativeCommandIdSchema.optional(),
}).strict();

// ------------------------------------------------------------------ S6-B1 (DX-185)

/** `ai_native.tool.experiments_steer.args.v1`: a DRAFT steer revision over the head the agent read (cheapest only / first, or explicit node keys). */
export const ExperimentsSteerArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema,
  supersedes_plan_revision_id: AiNativePlanRevisionIdSchema,
  steer: AiNativeSteerSchema,
}).strict();

/** `ai_native.tool.experiments_review_remaining.args.v1`: a DRAFT remaining-plan revision (carried nodes keep their commands; optional node keys). */
export const ExperimentsReviewRemainingArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema,
  supersedes_plan_revision_id: AiNativePlanRevisionIdSchema,
  node_keys: z.array(AiNativeBatchNodeKeySchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
}).strict();

export type ExperimentsSteerArguments = z.infer<typeof ExperimentsSteerArgumentsSchema>;
export type ExperimentsReviewRemainingArguments = z.infer<typeof ExperimentsReviewRemainingArgumentsSchema>;
export type ExperimentsPrepareArguments = z.infer<typeof ExperimentsPrepareArgumentsSchema>;
export type ExperimentsReadArguments = z.infer<typeof ExperimentsReadArgumentsSchema>;
