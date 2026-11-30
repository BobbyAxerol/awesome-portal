/**
 * A3 U-R3 (BR-11) · argument schema of `research.read_alpha_source`: one
 * pinned registered version of one alpha, a first line and a size, never a
 * workspace, an actor or a path. Kept apart from the executor (the
 * `read-tools-3.args.ts` load-order pattern: policy imports schemas only).
 */

import { z } from "zod";

import { AiNativeAlphaVersionIdSchema, AiNativeDraftAlphaIdSchema } from "../drafts/drafts.contract";

export const READ_ALPHA_SOURCE_MAX_CHARS = 8_192;

export const ReadAlphaSourceArgumentsSchema = z.object({
  alpha_id: AiNativeDraftAlphaIdSchema,
  alpha_version_id: AiNativeAlphaVersionIdSchema,
  line_from: z.number().int().min(1).max(100_000).optional(),
  max_chars: z.number().int().min(256).max(READ_ALPHA_SOURCE_MAX_CHARS).optional(),
}).strict();
export type ReadAlphaSourceArguments = z.infer<typeof ReadAlphaSourceArgumentsSchema>;
