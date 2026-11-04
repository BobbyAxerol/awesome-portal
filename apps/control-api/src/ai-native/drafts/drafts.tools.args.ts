/**
 * S4-B1 · strict v1 argument schemas of the two draft tools (DX-126; catalog
 * in `gateway/policy.ts`, executors in `drafts.tools.ts`). Arguments never
 * carry a workspace, an actor, a session, an idempotency key, a seq, a digest
 * the server computes, or an author: the gateway supplies scope from the live
 * attempt and the service computes every digest from the exact base bytes.
 *
 * This file imports only the contracts so `policy.ts` can load it without the
 * services (no import cycle).
 */

import { z } from "zod";

import { AiNativeDraftIdSchema, AiNativeDraftRevisionIdSchema, AiNativeProposalIdSchema } from "../session.contract";
import { AiNativePlotBindingInputSchema, AiNativeProposalEditSchema, AiNativeProposalSummarySchema } from "./drafts.contract";

/** Inline output bound of every AI Native tool. */
export const DRAFT_TOOL_MAX_CHARS = 8_192;

/** `ai_native.tool.draft_read.args.v1`: one revision (the head when absent) of a pinned draft, from `line_from`. */
export const DraftReadArgumentsSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema.optional(),
  line_from: z.number().int().min(1).max(262_145).optional(),
  max_chars: z.number().int().min(256).max(DRAFT_TOOL_MAX_CHARS).optional(),
}).strict();

/**
 * `ai_native.tool.draft_propose_change.args.v1`: line edits on the exact bytes
 * of `base_revision_id`, an optional whole replacement binding, a summary and
 * the proposal it supersedes. Nothing is applied: the user reviews and clicks.
 */
export const DraftProposeChangeArgumentsSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  base_revision_id: AiNativeDraftRevisionIdSchema,
  edits: z.array(AiNativeProposalEditSchema).min(1).max(64),
  plot_binding_patch: AiNativePlotBindingInputSchema.optional(),
  summary: AiNativeProposalSummarySchema,
  supersedes_proposal_id: AiNativeProposalIdSchema.optional(),
}).strict();

export type DraftReadArguments = z.infer<typeof DraftReadArgumentsSchema>;
export type DraftProposeChangeArguments = z.infer<typeof DraftProposeChangeArgumentsSchema>;
