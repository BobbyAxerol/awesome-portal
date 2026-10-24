/**
 * S10-C1 (BR-27) · argument schema of `research.read_run_progress`: one
 * view of one pinned run, never a workspace, an actor or a path.
 */

import { z } from "zod";

import { ResearchRunIdSchema } from "../../research/run-library.contract";
import { RUN_PROGRESS_VIEWS } from "../context/readers/run-progress";
import { MAXIMUM_CONTINUATION_CHARS } from "../context/readers/paging";

/** `research.read_run_progress`: CONSOLE lines after a sequence, or the Run Library SPARKLINE of a pinned run. */
export const ReadRunProgressArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  view: z.enum(RUN_PROGRESS_VIEWS),
  after_seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  continuation: z.string().min(6).max(MAXIMUM_CONTINUATION_CHARS).optional(),
}).strict().superRefine((value, context) => {
  if (value.view === "SPARKLINE" && (value.after_seq !== undefined || value.limit !== undefined || value.continuation !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["view"], message: "the sparkline is one document: no after_seq, limit or continuation" });
  }
  if (value.continuation !== undefined && value.after_seq !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["continuation"], message: "continuation excludes after_seq" });
  }
});
export type ReadRunProgressArguments = z.infer<typeof ReadRunProgressArgumentsSchema>;
