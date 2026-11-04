/**
 * S2-B1 argument schemas (`ai_native.tool.<name>.args.v1`, strict) of the
 * research READ tools for V11 §12 groups 1–6. Kept apart from the executors
 * so `policy.ts` can list them without importing executor code.
 *
 * What they never accept: a workspace, an actor, a path, a URL or free SQL
 * (the gateway supplies scope from the session); run and alpha ids follow
 * the upstream grammars; list filters follow the published Run Library URL
 * grammar and its bounds.
 */

import { z } from "zod";

import { ResearchEvidenceSeriesKindSchema } from "../../research/evidence.contract";
import { ResearchRunIdSchema, ResearchRunLibraryStatusSchema } from "../../research/run-library.contract";
import { AiNativeReadLaneSchema } from "../session.contract";
import { AiNativeAlphaIdSchema } from "../context/readers/alpha";

const distinct = <T>(items: readonly T[]) => new Set(items).size === items.length;

/** `research.read_alpha`: one alpha id, pinned as an ALPHA ref. */
export const ReadAlphaArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
}).strict();
export type ReadAlphaArguments = z.infer<typeof ReadAlphaArgumentsSchema>;

/** `research.read_capabilities`: no argument; workspace-scoped. */
export const ReadCapabilitiesArgumentsSchema = z.object({}).strict();

/** `research.read_run_spec`: one run id, pinned as a RUN ref. */
export const ReadRunSpecArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
}).strict();
export type ReadRunSpecArguments = z.infer<typeof ReadRunSpecArgumentsSchema>;

/** Default page size of `research.list_runs` (the upstream maximum is 50). */
export const LIST_RUNS_DEFAULT_LIMIT = 10;

/** `research.list_runs`: Run Library filters, cursor and limit; workspace-scoped (HF-V11-04). */
export const ListRunsArgumentsSchema = z.object({
  q: z.string().trim().min(1).max(96).optional(),
  status: z.array(ResearchRunLibraryStatusSchema).min(1).max(7).refine(distinct, "status must be distinct").optional(),
  mode: z.array(z.string().regex(/^[A-Za-z0-9_:-]{1,120}$/)).min(1).max(8).refine(distinct, "mode must be distinct").optional(),
  alpha: z.array(z.union([AiNativeAlphaIdSchema, z.literal("scratch")])).min(1).max(32).refine(distinct, "alpha must be distinct").optional(),
  ids: z.array(ResearchRunIdSchema).min(1).max(50).refine(distinct, "ids must be distinct").optional(),
  cursor: z.string().min(1).max(2_048).optional(),
  limit: z.number().int().min(1).max(50).optional(),
}).strict();
export type ListRunsArguments = z.infer<typeof ListRunsArgumentsSchema>;

/** `research.read_evidence_bundle`: one pinned run, one lane, optional series kinds (facts only). */
export const ReadEvidenceBundleArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  lane: AiNativeReadLaneSchema.optional(),
  series_kinds: z.array(ResearchEvidenceSeriesKindSchema).min(1).max(6).refine(distinct, "series_kinds must be distinct").optional(),
}).strict().superRefine((value, context) => {
  if (value.lane === "CURRENT_SOURCE" && value.series_kinds) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["series_kinds"], message: "series kinds belong to the HISTORICAL bundle" });
  }
});
export type ReadEvidenceBundleArguments = z.infer<typeof ReadEvidenceBundleArgumentsSchema>;

/** `research.read_split`: one pinned run and the lane to read; lanes are never merged. */
export const ReadSplitArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  lane: AiNativeReadLaneSchema,
}).strict();
export type ReadSplitArguments = z.infer<typeof ReadSplitArgumentsSchema>;
