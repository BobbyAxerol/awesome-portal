/**
 * S11-K1 (A: §4.2, R1) · argument schema of `research.diagnose`: one
 * diagnostic question about one pinned alpha, the runs it is about, an
 * optional pinned experiment and an optional stored hypothesis. Never a
 * workspace, an actor, a path or free text.
 */

import { z } from "zod";

import { AiNativeAlphaIdSchema, AiNativeAssessmentIdSchema, AiNativeExperimentIdSchema, AiNativeRefSchema } from "../session.contract";
import { DIAGNOSTIC_INTENTS, type DiagnosticIntent } from "../context/reasoning";

export const RESEARCH_DIAGNOSE_MAX_RUNS = 9;

export const ResearchDiagnoseArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  intent: z.enum(DIAGNOSTIC_INTENTS as unknown as [DiagnosticIntent, ...DiagnosticIntent[]]),
  /** Repeated ids are read once (`resolveScope` dedups), so no refinement: the published JSON Schema is exactly as strict. */
  run_ids: z.array(AiNativeRefSchema).max(RESEARCH_DIAGNOSE_MAX_RUNS).optional(),
  baseline_run_id: AiNativeRefSchema.optional(),
  experiment_id: AiNativeExperimentIdSchema.optional(),
  hypothesis_id: AiNativeAssessmentIdSchema.optional(),
}).strict();

export type ResearchDiagnoseArguments = z.infer<typeof ResearchDiagnoseArgumentsSchema>;
