/**
 * S2-B2 argument schemas (`ai_native.tool.<name>.args.v1`, strict) of the
 * research READ tools for V11 §12 groups 7–12 and lexical discovery. Kept
 * apart from the executors so `policy.ts` can list them without importing
 * executor code.
 *
 * What they never accept: a workspace, an actor, a path, a URL, free SQL or
 * a free-form upstream query (the gateway supplies scope from the session;
 * positioning is limited to the upstream's own opaque cursors and the
 * bounded selectors its query publishes). `continuation` is the opaque token
 * a previous page of the same tool, ref and view returned, and excludes
 * every other positioning argument.
 */

import { z } from "zod";

import { ResearchRunIdSchema } from "../../research/run-library.contract";
import { AiNativeReadLaneSchema } from "../session.contract";
import { AiNativeAlphaIdSchema } from "../context/readers/alpha";
import { LEXICAL_KINDS } from "../context/readers/lexical-index";
import { MAXIMUM_CONTINUATION_CHARS } from "../context/readers/paging";
import { REPLAY_VIEWS } from "../context/readers/replay";
import { SERIES_KINDS, seriesKindInLane } from "../context/readers/series";

const distinct = <T>(items: readonly T[]) => new Set(items).size === items.length;

const ContinuationSchema = z.string().min(6).max(MAXIMUM_CONTINUATION_CHARS);
/** An upstream opaque cursor, passed back verbatim (the upstream keyring verifies it). */
const UpstreamCursorSchema = z.string().regex(/^[A-Za-z0-9._~-]{1,4096}$/);
const SourceIdentifierSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const RowLimitSchema = z.number().int().min(1).max(200);

/** Default rows per call; the 8 192-character budget usually cuts earlier and says so. */
export const READ_TOOLS_2_DEFAULT_ROW_LIMIT = 25;

/** `research.read_search`: trial rows of one pinned run in one lane (offset/limit inside the upstream page, continuation across pages). */
export const ReadSearchArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  lane: AiNativeReadLaneSchema,
  fold: SourceIdentifierSchema.optional(),
  limit: RowLimitSchema.optional(),
  continuation: ContinuationSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.lane === "HISTORICAL" && value.fold !== undefined && !/^(?:[1-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-6])$/.test(value.fold)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["fold"], message: "a historical fold is an integer 1–256" });
  }
  if (value.continuation !== undefined && value.fold !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["continuation"], message: "continuation excludes fold" });
  }
});
export type ReadSearchArguments = z.infer<typeof ReadSearchArgumentsSchema>;

/** `research.read_freeze`: the frozen selection of one pinned run in one lane, or its current-source what-if basis. */
export const ReadFreezeArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  lane: AiNativeReadLaneSchema,
  view: z.enum(["FREEZE", "WHAT_IF_BASIS"]).optional(),
  fold: z.number().int().min(1).max(256).optional(),
  limit: RowLimitSchema.optional(),
  continuation: ContinuationSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.view === "WHAT_IF_BASIS" && value.lane !== "CURRENT_SOURCE") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["view"], message: "the what-if basis belongs to the CURRENT_SOURCE lane" });
  }
  if (value.fold !== undefined && (value.lane !== "HISTORICAL" || value.view === "WHAT_IF_BASIS")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["fold"], message: "fold applies to the historical freeze only" });
  }
  if (value.continuation !== undefined && value.fold !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["continuation"], message: "continuation excludes fold" });
  }
});
export type ReadFreezeArguments = z.infer<typeof ReadFreezeArgumentsSchema>;

/** `research.read_replay`: one replay view of one pinned run, positioned by the upstream's own cursors and selectors. */
export const ReadReplayArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  view: z.enum(REPLAY_VIEWS),
  cursor: UpstreamCursorSchema.optional(),
  before: UpstreamCursorSchema.optional(),
  at: UpstreamCursorSchema.optional(),
  at_ordinal: z.number().int().nonnegative().max(2_000_000).optional(),
  at_utc_ms: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  fold: SourceIdentifierSchema.optional(),
  window: z.enum(["IS", "OOS", "HOLDOUT", "FULL_SAMPLE"]).optional(),
  record_kind: z.enum(["ORDER", "FILL", "TRADE", "COMMAND", "ORDER_REPORT", "LIFECYCLE"]).optional(),
  limit: RowLimitSchema.optional(),
  continuation: ContinuationSchema.optional(),
  /* S10-C1 (BR-27): the second pinned run of WINDOW_COMPARE. */
  other_run_id: ResearchRunIdSchema.optional(),
}).strict().superRefine((value, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  // S10-C1 (BR-27, F5-01): the views BR-27 added take only what their upstream query accepts.
  const analytics = value.view === "WINDOW_ANALYTICS" || value.view === "WINDOW_COMPARE";
  const companion = value.view === "CHILD_AUDIT_COMPANION" || value.view === "FIXED_OBSERVATIONS";
  if ((value.view === "WINDOW_COMPARE") !== (value.other_run_id !== undefined) && value.continuation === undefined) {
    issue("other_run_id", "WINDOW_COMPARE names exactly one other pinned run; no other view takes one");
  }
  if (value.other_run_id !== undefined && value.view !== "WINDOW_COMPARE") issue("other_run_id", "other_run_id applies to WINDOW_COMPARE");
  if (value.other_run_id !== undefined && value.other_run_id === value.run_id) issue("other_run_id", "a comparison reads two distinct runs");
  if (analytics && (value.cursor !== undefined || value.at_utc_ms !== undefined || value.record_kind !== undefined || value.before !== undefined || value.at !== undefined)) {
    issue("view", "the analytics views take window and fold only");
  }
  if (companion && (value.window !== undefined || value.at_utc_ms !== undefined || value.record_kind !== undefined || value.before !== undefined || value.at !== undefined)) {
    issue("view", "the companion views take a cursor (and the child audit companion a fold) only");
  }
  if (value.view === "FIXED_OBSERVATIONS" && value.fold !== undefined) issue("fold", "the fixed OOS companion has no fold");
  if (value.view === "WINDOW_COMPARE" && value.continuation !== undefined && value.other_run_id !== undefined) issue("continuation", "continuation excludes every other positioning argument");
  const positioning = [value.cursor, value.before, value.at, value.at_ordinal, value.at_utc_ms].filter((item) => item !== undefined).length;
  if (positioning > 1) issue("cursor", "cursor, before, at, at_ordinal and at_utc_ms are mutually exclusive");
  if (value.continuation !== undefined && (positioning > 0 || value.fold !== undefined || value.window !== undefined || value.record_kind !== undefined)) {
    issue("continuation", "continuation excludes every other positioning argument");
  }
  const window = value.view === "WINDOW_OBSERVATIONS" || value.view === "WINDOW_EXECUTION" || analytics; // S10-C1: analytics views take window / fold
  if (value.at_ordinal !== undefined && value.view !== "HISTORICAL") issue("at_ordinal", "at_ordinal applies to the HISTORICAL view");
  if (value.at !== undefined && !(value.view === "HISTORICAL" || value.view === "CURRENT_SOURCE")) issue("at", "at applies to the HISTORICAL and CURRENT_SOURCE views");
  if (value.before !== undefined && (window || value.view === "CHILD_AUDIT")) issue("before", "before applies to the HISTORICAL, CURRENT_SOURCE and TRANSITIONS views");
  if (value.cursor !== undefined && value.view === "CHILD_AUDIT") issue("cursor", "the child audit has no cursor");
  if (value.at_utc_ms !== undefined && !window) issue("at_utc_ms", "at_utc_ms applies to the window views");
  if (value.window !== undefined && !window) issue("window", "window applies to the window views");
  if (value.record_kind !== undefined && value.view !== "WINDOW_EXECUTION") issue("record_kind", "record_kind applies to WINDOW_EXECUTION");
  if (value.fold !== undefined && !(window || value.view === "CHILD_AUDIT" || value.view === "CHILD_AUDIT_COMPANION")) issue("fold", "fold applies to CHILD_AUDIT and the window views");
  if (value.view === "CHILD_AUDIT" && value.fold === undefined && value.continuation === undefined) issue("fold", "the child audit reads one fold");
});
export type ReadReplayArguments = z.infer<typeof ReadReplayArgumentsSchema>;

/** `research.read_series`: one named series of one pinned run in one lane; points paged, never resampled. */
export const ReadSeriesArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  lane: AiNativeReadLaneSchema,
  kind: z.enum(SERIES_KINDS),
  limit: RowLimitSchema.optional(),
  continuation: ContinuationSchema.optional(),
}).strict().superRefine((value, context) => {
  if (!seriesKindInLane(value.lane, value.kind)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["kind"], message: "this series kind is not published in that lane" });
  }
});
export type ReadSeriesArguments = z.infer<typeof ReadSeriesArgumentsSchema>;

/** `research.read_compare`: one upstream compare mode of a pinned alpha; a pair names two pinned runs. */
export const ReadCompareArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  mode: z.enum(["attempts", "markets", "pair"]),
  run_ids: z.array(ResearchRunIdSchema).length(2).refine(distinct, "run_ids must be distinct").optional(),
  continuation: ContinuationSchema.optional(),
}).strict().superRefine((value, context) => {
  if ((value.mode === "pair") !== (value.run_ids !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["run_ids"], message: "pair mode needs exactly two run_ids; other modes take none" });
  }
});
export type ReadCompareArguments = z.infer<typeof ReadCompareArgumentsSchema>;

/** `research.read_lineage`: attempt lineage of a pinned alpha, newest first; older pages only by continuation. */
export const ReadLineageArgumentsSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  limit: z.number().int().min(1).max(128).optional(),
  continuation: ContinuationSchema.optional(),
}).strict();
export type ReadLineageArguments = z.infer<typeof ReadLineageArgumentsSchema>;

/** `research.read_report`: the sealed report (or its typed absence) of one pinned run. */
export const ReadReportArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  continuation: ContinuationSchema.optional(),
}).strict();
export type ReadReportArguments = z.infer<typeof ReadReportArgumentsSchema>;

/** `research.read_release_candidate`: the composition, or the locally sealed pack, of one pinned run. */
export const ReadReleaseCandidateArgumentsSchema = z.object({
  run_id: ResearchRunIdSchema,
  view: z.enum(["COMPOSE", "PACK"]).optional(),
  continuation: ContinuationSchema.optional(),
}).strict();
export type ReadReleaseCandidateArguments = z.infer<typeof ReadReleaseCandidateArgumentsSchema>;

/** `research.search_lexical`: token/prefix search of the workspace's identifier index, id parts split on `-` included (≤ 50 hits, F31). */
export const SearchLexicalArgumentsSchema = z.object({
  query: z.string().trim().min(2).max(200),
  kinds: z.array(z.enum(LEXICAL_KINDS)).min(1).max(LEXICAL_KINDS.length).refine(distinct, "kinds must be distinct").optional(),
  limit: z.number().int().min(1).max(50).optional(),
}).strict();
export type SearchLexicalArguments = z.infer<typeof SearchLexicalArgumentsSchema>;
