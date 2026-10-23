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

/** Inline output bound of every AI Native tool. */
export const EXPERIMENT_TOOL_MAX_CHARS = 8_192;

/**
 * `ai_native.tool.experiments_prepare.args.v1`: a DRAFT plan of one probe on
 * a registered AlphaVersion (a pinned ALPHA) or a workspace draft revision (a
 * pinned DRAFT). A new experiment unless `experiment_id` names a pinned one,
 * then `supersedes_plan_revision_id` must name its head.
 */
export const ExperimentsPrepareArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.optional(),
  question: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.questionMax),
  hypothesis: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.hypothesisMax).optional(),
  source: z.union([
    z.object({ alpha_id: AiNativeAlphaIdSchema, alpha_version_id: AiNativeAlphaVersionIdSchema }).strict(),
    z.object({ draft_id: AiNativeDraftIdSchema, revision_id: AiNativeDraftRevisionIdSchema }).strict(),
  ]),
  data: AiNativeProbeDataSchema.optional(),
  windows: AiNativeProbeWindowsSchema.optional(),
  pins: AiNativeProbePinsInputSchema.optional(),
  random_seed: z.number().int().min(0).max(2_147_483_647).optional(),
  baseline_run_id: AiNativeQuantbtRunIdSchema.optional(),
  supersedes_plan_revision_id: AiNativePlanRevisionIdSchema.optional(),
}).strict().refine((value) => value.experiment_id !== undefined || value.supersedes_plan_revision_id === undefined,
  "supersedes_plan_revision_id needs an experiment_id");

/** `ai_native.tool.experiments_read.args.v1`: plan / approval / command / run-link facts of a pinned experiment. */
export const ExperimentsReadArgumentsSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema.optional(),
  command_id: AiNativeCommandIdSchema.optional(),
}).strict();

export type ExperimentsPrepareArguments = z.infer<typeof ExperimentsPrepareArgumentsSchema>;
export type ExperimentsReadArguments = z.infer<typeof ExperimentsReadArgumentsSchema>;
