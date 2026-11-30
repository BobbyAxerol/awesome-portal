/**
 * S10-C1 (BR-27) executor of `research.read_run_progress` (V11 §12 group
 * `run_library_progress`): CONSOLE (`researchProgressConsoleGetV1`) and
 * SPARKLINE (`researchRunLibrarySparklineV1`) of one pinned run, written as
 * one bounded page by the S2-B2 pager (`writeBoundedRead`): head, `read`
 * block, rows paged by offset inside the upstream page and continued by the
 * upstream `after_seq`. Same error mapping as S2. The tool is offered only
 * to context v1 task subsets and answers the typed absence
 * `AI_NATIVE_CONTEXT_V1_NOT_ENABLED` while that flag is off (`read-gate.ts`).
 *
 * What it never does: it never reads live progress state, never subscribes
 * to a stream, never reconciles, cancels or starts a run, and never says
 * complete while a console line is left.
 */

import { AI_NATIVE_RUN_PROGRESS_READER, type AiNativeRunProgressReader } from "../context/readers/run-progress";
import type { ReaderPage, UpstreamQuery } from "../context/readers/paging";
import { notEnabledRead, readViewsEnabled } from "./read-gate";
import { continuationOf, readerInput, readThrough, writeBoundedRead } from "./read-tools-2";
import type { ReadRunProgressArguments } from "./read-tools-3.args";
import type { ToolReaderResolver, ToolRegistryEntry } from "./tool-registry";
import type { ToolExecutionContext, ToolExecutionOutput } from "./tools";

export { AI_NATIVE_READ_VIEWS_GATE } from "./read-gate";

async function readRunProgress(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadRunProgressArguments;
  const tool = "research.read_run_progress";
  const operation = args.view === "CONSOLE" ? "researchProgressConsoleGetV1" : "researchRunLibrarySparklineV1";
  const fields = { operation_id: operation, group: "run_library_progress" as const, source_kind: "REAL" as const, ref: { run_id: args.run_id } };
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view: args.view });
  const first: UpstreamQuery = args.after_seq !== undefined ? { after_seq: args.after_seq } : {};
  const read = readViewsEnabled(readers)
    ? await readThrough<AiNativeRunProgressReader, ReaderPage>(readers, AI_NATIVE_RUN_PROGRESS_READER, context, fields,
      (reader) => reader.read({ ...readerInput(context), runId: args.run_id, view: args.view, query: state?.query ?? first }))
    : notEnabledRead(readers, AI_NATIVE_RUN_PROGRESS_READER, fields, context);
  return writeBoundedRead({
    tool, ref: args.run_id, view: args.view, state, read,
    headKeys: ["schema_version", "run_id", "after_seq", "source_latest_sequence", "retention_floor_sequence", "availability", "source_revision", "source"],
    priority: args.view === "CONSOLE" ? ["lines"] : ["values", "points"],
    rowLimit: args.limit ?? 50,
    what: args.view === "CONSOLE" ? `console lines of ${args.run_id}` : `run library sparkline of ${args.run_id}`,
  });
}

/** S10-C1 registry entries, spread after the S7-B1 entries in `aiNativeToolRegistry()`. */
export const READ_TOOLS_3: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "research.read_run_progress": { pin: { kind: "RUN", argument: "run_id" }, execute: readRunProgress },
});
