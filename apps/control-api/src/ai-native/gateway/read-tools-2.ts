/**
 * S2-B2 executors of the research READ tools for V11 §12 groups 7–12 and
 * lexical discovery: `research.read_search`, `research.read_freeze`,
 * `research.read_replay`, `research.read_series`, `research.read_compare`,
 * `research.read_lineage`, `research.read_report`,
 * `research.read_release_candidate` and `research.search_lexical`.
 *
 * Each executor receives arguments the gateway already validated against
 * the strict catalog schema and a context whose pin gate already passed
 * (`tool-registry.assertToolPinned`), resolves its reader through the
 * `ToolReaderResolver`, and writes one bounded page (≤ 8 192 characters):
 * a head of identity facts, a `read` block (complete, continuation,
 * truncated, offsets) and the body's sections in a fixed priority order.
 * An array that does not fit is paged by row; an object that does not fit
 * is split into its fields; a single value that alone exceeds the budget
 * is replaced by a `not_inlined` marker and the page says `truncated`.
 * The continuation names exactly what is left — the rest of this upstream
 * page, then the upstream's next page — so the model can read everything,
 * and `complete` is true only on the last page (V11 §12.7, HF-V11-04).
 *
 * Error mapping (DX-65 generalised, same codes as S2-B1): NOT_READABLE →
 * `READ_NOT_READABLE` (404 and 403 alike, one neutral message);
 * LANE_CONFLICT → `READ_LANE_CONFLICT` with the receipt (lane state) as the
 * card; UNAVAILABLE or no reader bound → `READ_UNAVAILABLE`; a continuation
 * that does not belong to the call → `READ_CONTINUATION_INVALID`; a pair
 * naming an unpinned run → DENIED `TOOL_REF_NOT_PINNED`; anything else is
 * rethrown and the gateway answers `TOOL_EXECUTION_FAILED`.
 *
 * What it never does: it never writes, never retries, never takes scope
 * from arguments, never formats or rounds a number (sections are serialised
 * as the reader returned them), never merges two lanes or two pages, and
 * never says complete while a row or a section is left.
 */

import type { AiNativeReadReceipt } from "../session.contract";
import {
  AI_NATIVE_COMPARE_READER,
  AI_NATIVE_LINEAGE_READER,
  type AiNativeCompareReader,
  type AiNativeLineageReader,
} from "../context/readers/compare-lineage";
import { AI_NATIVE_FREEZE_READER, type AiNativeFreezeReader } from "../context/readers/freeze";
import { AI_NATIVE_LEXICAL_INDEX, type AiNativeLexicalIndex, type ObservedTerm } from "../context/readers/lexical-index";
import {
  ContinuationMismatchError,
  decodeContinuation,
  encodeContinuation,
  rowsAt,
  type ContinuationState,
  type ReaderPage,
  type UpstreamQuery,
} from "../context/readers/paging";
import { AiNativeReadError, classifyResearchReadError, makeReadReceipt, type ReceiptFields, type ReadResult } from "../context/readers/receipt";
import { AI_NATIVE_RELEASE_CANDIDATE_READER, AI_NATIVE_REPORT_READER, type AiNativeReleaseCandidateReader, type AiNativeReportReader } from "../context/readers/reports";
import { AI_NATIVE_REPLAY_READER, REPLAY_OPERATIONS, type AiNativeReplayReader, type ReplayView } from "../context/readers/replay";
// S10-C1 (BR-27, F5-01): the views BR-27 added, their group and lane, and the flag gate.
import { REPLAY_VIEWS_S10, replayGroupOf, replayLaneOf } from "../context/readers/replay";
import { notEnabledRead, readViewsEnabled } from "./read-gate";
import { AI_NATIVE_SEARCH_READER, type AiNativeSearchReader } from "../context/readers/search";
import { AI_NATIVE_SERIES_READER, type AiNativeSeriesReader } from "../context/readers/series";
import { producerRefusedMessage } from "../context/producer-compat"; // A3-C item 2 (C4)
import { READ_LANE_CONFLICT_MESSAGE, READ_NOT_READABLE_MESSAGE, READ_UNAVAILABLE_MESSAGE } from "./read-tools-1";
import {
  READ_TOOLS_2_DEFAULT_ROW_LIMIT,
  type ReadCompareArguments,
  type ReadFreezeArguments,
  type ReadLineageArguments,
  type ReadReleaseCandidateArguments,
  type ReadReplayArguments,
  type ReadReportArguments,
  type ReadSearchArguments,
  type ReadSeriesArguments,
  type SearchLexicalArguments,
} from "./read-tools-2.args";
import type { ToolReaderResolver, ToolRegistryEntry } from "./tool-registry";
import { ToolFailure, ToolReadFailure, ToolRefusal, type ToolExecutionContext, type ToolExecutionOutput } from "./tools";

export const READ_CONTINUATION_INVALID_MESSAGE = "This continuation does not belong to this read; start again without it.";
export const PAIR_NOT_PINNED_MESSAGE = "Pin both runs in Context before comparing them.";

/** Inline budget (same value as `MAXIMUM_INLINE_TOOL_OUTPUT_CHARS`). */
const BUDGET = 8_192;
/** Room kept for the `read` block (a continuation is at most 2 048 characters). */
const READ_BLOCK_RESERVE = 2_600;
const MAXIMUM_EXPANSION_DEPTH = 5;
const SUMMARY_MAX = 500;

// ------------------------------------------------------------------ errors

type FailureReceipt = Omit<ReceiptFields, "complete" | "absence" | "read_at_utc_ms">;

/* S10-C1: exported for read-tools-3.ts (same pager and error mapping). */
export async function readThrough<R, T>(
  readers: ToolReaderResolver,
  token: symbol,
  context: ToolExecutionContext,
  failure: FailureReceipt,
  call: (reader: R) => Promise<ReadResult<T>>,
): Promise<ReadResult<T>> {
  const reader = readers.get<R>(token);
  if (!reader) throw new ToolFailure("READ_UNAVAILABLE", READ_UNAVAILABLE_MESSAGE);
  const kind = (reader as { kind?: unknown }).kind;
  const sourceKind = kind === "FIXTURE" || kind === "REAL" ? kind : failure.source_kind;
  try {
    return await call(reader);
  } catch (error) {
    const typed = error instanceof AiNativeReadError ? error : classifyResearchReadError(error);
    if (!typed) throw error;
    if (typed.reason === "NOT_READABLE") throw new ToolFailure("READ_NOT_READABLE", READ_NOT_READABLE_MESSAGE);
    if (typed.reason === "LANE_CONFLICT" && typed.absence) {
      let receipt: AiNativeReadReceipt;
      try {
        receipt = makeReadReceipt({ ...failure, source_kind: sourceKind, read_at_utc_ms: context.nowUtcMs, complete: false, absence: typed.absence });
      } catch {
        throw new ToolFailure("READ_LANE_CONFLICT", READ_LANE_CONFLICT_MESSAGE);
      }
      throw new ToolReadFailure("READ_LANE_CONFLICT", READ_LANE_CONFLICT_MESSAGE, receipt);
    }
    throw new ToolFailure("READ_UNAVAILABLE", producerRefusedMessage(typed.absence) ?? READ_UNAVAILABLE_MESSAGE);
  }
}

export function continuationOf(token: string | undefined, expected: { tool: string; ref: string; view: string }): ContinuationState | null {
  if (token === undefined) return null;
  try {
    return decodeContinuation(token, expected);
  } catch (error) {
    if (error instanceof ContinuationMismatchError) throw new ToolFailure("READ_CONTINUATION_INVALID", READ_CONTINUATION_INVALID_MESSAGE);
    throw error;
  }
}

// ------------------------------------------------------------------ pager

type Unit = [name: string, value: unknown];

function size(value: unknown): number {
  return JSON.stringify(value)?.length ?? 4;
}

/** A shallow copy of `body` without the array at `path` (parents copied, siblings kept). */
function withoutPath(body: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
  if (path.length === 0) return body;
  const [head, ...rest] = path;
  const copy = { ...body };
  if (rest.length === 0) {
    delete copy[head!];
    return copy;
  }
  const child = copy[head!];
  if (child === null || typeof child !== "object" || Array.isArray(child)) return copy;
  copy[head!] = withoutPath(child as Record<string, unknown>, rest);
  return copy;
}

/**
 * Split a unit while it alone exceeds the room (deterministic for the same
 * body): an object into its fields, and an array whose single elements do
 * not fit into its indexed elements (`name.0`, `name.1`, …). An array whose
 * elements fit stays one unit and is paged by row.
 */
function expand(units: readonly Unit[], room: number, rowsName: string | null, depth = 0): Unit[] {
  const out: Unit[] = [];
  for (const [name, value] of units) {
    const tooBig = size(value) + name.length + 4 > room;
    const canSplit = name !== rowsName && depth < MAXIMUM_EXPANSION_DEPTH && tooBig && value !== null && typeof value === "object";
    if (canSplit && !Array.isArray(value) && Object.keys(value as object).length > 0) {
      const children = Object.entries(value as Record<string, unknown>).map(([key, child]): Unit => [`${name}.${key}`, child]);
      out.push(...expand(children, room, rowsName, depth + 1));
      continue;
    }
    if (canSplit && Array.isArray(value) && value.length <= 256 && value.some((element) => size(element) + name.length + 8 > room)) {
      const children = value.map((element, index): Unit => [`${name}.${index}`, element]);
      out.push(...expand(children, room, rowsName, depth + 1));
      continue;
    }
    out.push([name, value]);
  }
  return out;
}

interface PageSpec {
  head: Record<string, unknown>;
  /** Ordered sections (after expansion and continuation filtering). */
  units: Unit[];
  /** Name of the paged relation of the upstream page, if any. */
  rowsName: string | null;
  /** Maximum rows of the paged relation in this call. */
  rowLimit: number;
  /** Row offset into the first unit when it is an array (continuation). */
  firstOffset: number;
  /** Room kept for the `read` block (`READ_BLOCK_RESERVE`, raised when the written block was larger). */
  reserve: number;
}

interface PageResult {
  doc: Record<string, unknown>;
  /** Units left after this call, in order; the first may be a partially delivered array. */
  remaining: string[];
  /** Offset into `remaining[0]` when it is a partially delivered array. */
  remainingOffset: number;
  /** Something did not fit the budget (rather than a row limit or a page end). */
  budgetCut: boolean;
  /** A value was replaced by a `not_inlined` marker. */
  lossy: boolean;
  rowsEmitted: number;
  rowsStart: number;
  rowsInThisCall: boolean;
}

function fitPage(spec: PageSpec): PageResult {
  const doc: Record<string, unknown> = { ...spec.head };
  const room = () => BUDGET - spec.reserve - size(doc);
  let budgetCut = false;
  let lossy = false;
  let rowsEmitted = 0;
  let rowsStart = 0;
  let rowsInThisCall = false;
  let delivered = 0;
  for (let index = 0; index < spec.units.length; index += 1) {
    const [name, value] = spec.units[index]!;
    const start = index === 0 ? spec.firstOffset : 0;
    const isRows = name === spec.rowsName;
    if (isRows) {
      rowsInThisCall = true;
      rowsStart = start;
    }
    if (Array.isArray(value) && (isRows || start > 0 || size(value) + name.length + 4 > room())) {
      const limit = isRows ? spec.rowLimit : Number.POSITIVE_INFINITY;
      const slice: unknown[] = [];
      let cursor = start;
      let cutHere = false;
      while (cursor < value.length && slice.length < limit) {
        slice.push(value[cursor]);
        if (size(slice) + name.length + 4 > room()) {
          slice.pop();
          cutHere = true;
          break;
        }
        cursor += 1;
      }
      if (slice.length === 0 && cursor < value.length && delivered === 0) {
        // One row larger than the whole budget: mark it, advance, never loop.
        slice.push({ not_inlined: true, row_index: cursor, chars: size(value[cursor]) });
        cursor += 1;
        lossy = true;
        cutHere = false;
      }
      if (slice.length > 0 || value.length === 0) {
        doc[name] = slice;
        delivered += 1;
      }
      if (isRows) rowsEmitted = slice.length;
      if (cursor < value.length) {
        budgetCut = budgetCut || cutHere;
        return { doc, remaining: spec.units.slice(index).map(([unit]) => unit), remainingOffset: cursor, budgetCut, lossy, rowsEmitted, rowsStart, rowsInThisCall };
      }
      continue;
    }
    if (size(value) + name.length + 4 <= room()) {
      doc[name] = value;
      delivered += 1;
      continue;
    }
    if (delivered === 0) {
      doc[name] = { not_inlined: true, chars: size(value) };
      delivered += 1;
      lossy = true;
      continue;
    }
    return { doc, remaining: spec.units.slice(index).map(([unit]) => unit), remainingOffset: 0, budgetCut: true, lossy, rowsEmitted, rowsStart, rowsInThisCall };
  }
  return { doc, remaining: [], remainingOffset: 0, budgetCut, lossy, rowsEmitted, rowsStart, rowsInThisCall };
}

interface BoundedReadSpec {
  tool: string;
  ref: string;
  view: string;
  state: ContinuationState | null;
  read: ReadResult<ReaderPage>;
  /** Body keys written in the head (identity, availability), in order. */
  headKeys: readonly string[];
  /** Section priority; `rowsName` may appear in it to place the paged rows. */
  priority: readonly string[];
  rowLimit: number;
  /** What was read, for the summary (DX-76). */
  what: string;
}

/** Index of the wanted name a unit belongs to (itself or a wanted ancestor), or -1. */
function wantedIndex(name: string, wanted: readonly string[]): number {
  return wanted.findIndex((item) => item === name || name.startsWith(`${item}.`));
}

/**
 * Keep the units a continuation still owes, in its order. A unit that is the
 * parent of a wanted dotted name is split first, so a borderline expansion
 * difference between two calls never drops a section (it may repeat a
 * sibling, never lose one).
 */
function selectWanted(units: readonly Unit[], wanted: readonly string[]): Unit[] {
  const split: Unit[] = [];
  const visit = (unit: Unit, depth: number) => {
    const [name, value] = unit;
    const isParent = wanted.some((item) => item.startsWith(`${name}.`));
    if (isParent && wantedIndex(name, wanted) < 0 && depth < MAXIMUM_EXPANSION_DEPTH + 2 && value !== null && typeof value === "object" && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) visit([`${name}.${key}`, child], depth + 1);
      return;
    }
    split.push(unit);
  };
  for (const unit of units) visit(unit, 0);
  return split
    .map((unit, position) => ({ unit, position, order: wantedIndex(unit[0], wanted) }))
    .filter((item) => item.order >= 0)
    .sort((left, right) => left.order - right.order || left.position - right.position)
    .map((item) => item.unit);
}

/** Order a body into sections: `priority` first (in order), then the rest in upstream order. */
function orderUnits(body: Record<string, unknown>, priority: readonly string[], skip: ReadonlySet<string>): Unit[] {
  const first = priority.filter((key) => key in body && !skip.has(key)).map((key): Unit => [key, body[key]]);
  const rest = Object.keys(body).filter((key) => !priority.includes(key) && !skip.has(key)).map((key): Unit => [key, body[key]]);
  return [...first, ...rest];
}

/**
 * One bounded page of a reader result, with the receipt re-derived from what was actually written.
 * A3 (closing): the `read` block can outgrow its reserve (a continuation of up to 2 048 characters plus up to 24
 * remaining section names); the page is then fitted again with the measured room, so the model is never handed JSON
 * cut in the middle. The final cut stays as the last resort.
 */
export function writeBoundedRead(spec: BoundedReadSpec): ToolExecutionOutput {
  let reserve = READ_BLOCK_RESERVE;
  for (let attempt = 0; ; attempt += 1) {
    const written = writeBoundedReadWith(spec, reserve);
    if (written.overflow === 0 || attempt === 3) return written.output;
    reserve += written.overflow + 64;
  }
}

function writeBoundedReadWith(spec: BoundedReadSpec, reserve: number): { output: ToolExecutionOutput; overflow: number } {
  const page = spec.read.data;
  const body = page.body;
  const rowsName = page.rowsPath ? page.rowsPath.join(".") : null;
  const rows = page.rowsPath ? rowsAt(body, page.rowsPath) : [];
  const rest = page.rowsPath ? withoutPath(body, page.rowsPath) : body;
  const head: Record<string, unknown> = {};
  for (const key of spec.headKeys) if (key in rest) head[key] = rest[key];
  let units = orderUnits(rest, spec.priority, new Set(spec.headKeys));
  if (rowsName) {
    const at = spec.priority.indexOf(rowsName);
    const position = at < 0 ? 0 : units.filter(([name]) => spec.priority.indexOf(name) > -1 && spec.priority.indexOf(name) < at).length;
    units.splice(position, 0, [rowsName, rows]);
  }
  units = expand(units, BUDGET - reserve - size(head), rowsName);
  const wanted = spec.state?.sections;
  if (wanted) units = selectWanted(units, wanted);
  const firstOffset = wanted && units[0]?.[0] === wanted[0] ? spec.state!.offset : 0;
  const fitted = fitPage({ head, units, rowsName, rowLimit: spec.rowLimit, firstOffset, reserve });

  const query = spec.state?.query ?? page.query ?? {};
  const rowsDelivered = rowsName !== null && fitted.rowsInThisCall && !fitted.remaining.includes(rowsName);
  const upstreamNext: UpstreamQuery | null = rowsDelivered ? page.next ?? null : spec.state?.next ?? (rowsName === null || fitted.rowsInThisCall ? null : page.next ?? null);
  let state: ContinuationState | null = null;
  if (fitted.remaining.length > 0) {
    state = { tool: spec.tool, ref: spec.ref, view: spec.view, query, offset: fitted.remainingOffset, sections: fitted.remaining,
      ...(upstreamNext && !fitted.remaining.includes(rowsName ?? "") ? { next: upstreamNext } : {}) };
  } else if (upstreamNext && rowsName) {
    state = { tool: spec.tool, ref: spec.ref, view: spec.view, query: upstreamNext, offset: 0, sections: [rowsName] };
  }
  const continuation = state ? encodeContinuation(state) : null;
  const unencodable = state !== null && continuation === null;
  const truncated = fitted.budgetCut || fitted.lossy;
  const base = spec.read.receipt;
  const absence = base.absence ?? (unencodable ? { code: "CONTINUATION_NOT_ENCODABLE", detail: "the rest of this read cannot be addressed by a continuation; read it again with narrower arguments" } : null);
  const receipt = makeReadReceipt({
    operation_id: base.operation_id,
    group: base.group,
    source_kind: base.source_kind,
    ref: base.ref,
    read_at_utc_ms: base.read_at_utc_ms,
    complete: base.complete && state === null,
    continuation,
    truncated,
    row_count: fitted.rowsEmitted,
    absence,
  });
  const readBlock: Record<string, unknown> = {
    source_kind: receipt.source_kind,
    operation_id: receipt.operation_id,
    ...(receipt.ref.lane ? { lane: receipt.ref.lane } : {}),
    complete: receipt.complete,
    continuation: receipt.continuation,
    truncated: receipt.truncated,
    ...(rowsName ? {
      rows: rowsName,
      row_offset: fitted.rowsInThisCall ? fitted.rowsStart : null,
      rows_returned: fitted.rowsEmitted,
      rows_in_upstream_page: rows.length,
      source_row_count: page.sourceRowCount ?? null,
      upstream_has_next_page: upstreamNext !== null,
    } : {}),
    ...(fitted.remaining.length > 0 ? { sections_remaining: fitted.remaining.slice(0, 24) } : {}),
    ...(receipt.absence ? { absence: receipt.absence } : {}),
  };
  let content = JSON.stringify({ ...fitted.doc, read: readBlock });
  let finalReceipt = receipt;
  const overflow = Math.max(0, content.length - BUDGET);
  if (content.length > BUDGET) {
    content = content.slice(0, BUDGET);
    finalReceipt = { ...receipt, truncated: true, complete: false };
  }
  return { overflow, output: {
    content,
    truncated: finalReceipt.truncated,
    summary: summaryOf(spec.what, finalReceipt, fitted, rowsName, rows.length).slice(0, SUMMARY_MAX),
    card: finalReceipt,
  } };
}

/** DX-76: what was read and, when the read is not complete, why — so one page is never presented as everything. */
function summaryOf(what: string, receipt: AiNativeReadReceipt, fitted: PageResult, rowsName: string | null, rowsInPage: number): string {
  const parts = [`Read ${receipt.source_kind} ${what}`];
  if (rowsName && fitted.rowsInThisCall) {
    parts.push(fitted.rowsEmitted === 0 ? `no ${rowsName} rows` : `${rowsName} rows ${fitted.rowsStart + 1}-${fitted.rowsStart + fitted.rowsEmitted} of ${rowsInPage} in this upstream page`);
  }
  if (receipt.absence) parts.push(`absence ${receipt.absence.code}`);
  if (receipt.complete) {
    parts.push("complete");
  } else {
    const reasons: string[] = [];
    if (fitted.remaining.length > 0) reasons.push(`${fitted.remaining.length} section(s) not yet read`);
    if (receipt.truncated) reasons.push("cut to the inline budget");
    if (receipt.continuation && fitted.remaining.length === 0) reasons.push("more upstream pages");
    if (!receipt.continuation) reasons.push("no continuation");
    parts.push(`NOT complete: ${reasons.join(", ")}`);
  }
  return parts.join("; ");
}

// ------------------------------------------------------------------ observed terms

function parameterNames(value: unknown): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).filter((key) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)).slice(0, 24);
}

/** Feed the lexical index with what a receipt revealed in this workspace (parameter names, absence codes). */
function observe(readers: ToolReaderResolver, context: ToolExecutionContext, receipt: AiNativeReadReceipt, parameters: string[]): void {
  const index = readers.get<AiNativeLexicalIndex>(AI_NATIVE_LEXICAL_INDEX);
  if (!index) return;
  const terms: ObservedTerm[] = parameters.map((term) => ({ kind: "PARAMETER", term, source_operation: receipt.operation_id, run_id: receipt.ref.run_id ?? null }));
  if (receipt.absence) terms.push({ kind: "REASON_CODE", term: receipt.absence.code, source_operation: receipt.operation_id, run_id: receipt.ref.run_id ?? null });
  index.observe(context.workspaceId, terms);
}

const IDENTITY_HEAD = ["schema_version", "read_authority", "run_id", "revision", "etag", "availability", "readiness", "as_of_utc_ms"] as const;

export function readerInput(context: ToolExecutionContext) {
  return { actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal };
}

// ------------------------------------------------------------------ executors

async function readSearch(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadSearchArguments;
  const tool = "research.read_search";
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view: args.lane });
  const first: UpstreamQuery = args.fold === undefined ? {} : args.lane === "HISTORICAL" ? { fold: Number(args.fold) } : { fold: args.fold };
  const operation = args.lane === "HISTORICAL" ? "researchSearchDetailGetV1" : "researchCurrentSourceSearchGetV1";
  const read = await readThrough<AiNativeSearchReader, ReaderPage>(readers, AI_NATIVE_SEARCH_READER, context,
    { operation_id: operation, group: "search_trials", source_kind: "REAL", ref: { run_id: args.run_id, lane: args.lane } },
    (reader) => reader.read({ ...readerInput(context), runId: args.run_id, lane: args.lane, query: state?.query ?? first }));
  const body = read.data.body;
  observe(readers, context, read.receipt, [
    ...parameterNames((body.selection as { parameters?: unknown } | undefined)?.parameters),
  ]);
  return writeBoundedRead({
    tool, ref: args.run_id, view: args.lane, state, read,
    headKeys: [...IDENTITY_HEAD, "as_of_basis"],
    priority: ["selection", "search_contract", "ledger.trials", "native_search.ledger.rows", "ledger", "candidates", "pool", "diagnostics", "source_absences"],
    rowLimit: args.limit ?? READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: `${args.lane} search trials of ${args.run_id}`,
  });
}

async function readFreeze(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadFreezeArguments;
  const tool = "research.read_freeze";
  const view = args.view ?? "FREEZE";
  const viewKey = `${args.lane}:${view}`;
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view: viewKey });
  const read = await readThrough<AiNativeFreezeReader, ReaderPage>(readers, AI_NATIVE_FREEZE_READER, context,
    { operation_id: args.lane === "HISTORICAL" ? "researchFreezeDetailGetV1" : "researchCurrentSourceFreezeGetV1", group: "freeze_selection", source_kind: "REAL", ref: { run_id: args.run_id, lane: args.lane } },
    (reader) => reader.read({ ...readerInput(context), runId: args.run_id, lane: args.lane, view, query: state?.query ?? (args.fold !== undefined ? { fold: args.fold } : {}) }));
  const body = read.data.body;
  observe(readers, context, read.receipt, [
    ...parameterNames((body.frozen_selection as { parameters?: unknown } | undefined)?.parameters),
    ...parameterNames((body.native_freeze as { selected_parameters?: unknown } | undefined)?.selected_parameters),
    ...parameterNames(body.frozen_selection_parameters),
  ]);
  return writeBoundedRead({
    tool, ref: args.run_id, view: viewKey, state, read,
    headKeys: [...IDENTITY_HEAD],
    priority: ["frozen_selection", "frozen_selection_parameters", "native_freeze", "integrity", "selection", "stage4_binding", "parameter_authority", "byte_verification", "trials", "what_if", "fold_ordering", "declared_space"],
    rowLimit: args.limit ?? READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: view === "WHAT_IF_BASIS" ? `what-if basis of ${args.run_id}` : `${args.lane} freeze of ${args.run_id}`,
  });
}

const REPLAY_PRIORITY: Record<ReplayView, readonly string[]> = {
  HISTORICAL: ["route", "equity_replay", "equity_replay.items", "execution", "route_capabilities", "source_absences"],
  CURRENT_SOURCE: ["replay", "replay.rows", "route_capabilities", "execution"],
  TRANSITIONS: ["semantics", "availability_reason", "source_transition_count", "page", "rows"],
  CHILD_AUDIT: ["fold_id", "reason_code", "policy", "truncated", "source_record_count", "records"],
  WINDOW_OBSERVATIONS: ["window", "fold_id", "descriptor", "counts", "rows"],
  WINDOW_EXECUTION: ["window", "fold_id", "descriptor", "counts", "rows"],
  // S10-C1 (BR-27, F5-01)
  WINDOW_ANALYTICS: ["window", "fold_id", "descriptor", "counts", "rows"],
  WINDOW_COMPARE: ["window", "fold_id", "basis", "alignment", "correlation", "runs"],
  CHILD_AUDIT_COMPANION: ["custody", "scope", "counts", "rows", "manifest"],
  FIXED_OBSERVATIONS: ["custody", "scope", "execution_profile", "counts", "rows", "manifest"],
};

async function readReplay(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadReplayArguments;
  const tool = "research.read_replay";
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view: args.view });
  // S10-C1 (BR-27): a comparison reads a second run, which must be a pinned RUN ref too (re-checked on every continuation).
  const otherRunId = args.view === "WINDOW_COMPARE" ? (typeof state?.query.other_run_id === "string" ? state.query.other_run_id : args.other_run_id) : undefined;
  if (otherRunId !== undefined && !context.pinnedRefs.some((ref) => ref.ref_kind === "RUN" && ref.ref === otherRunId)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", PAIR_NOT_PINNED_MESSAGE);
  }
  const first: UpstreamQuery = {};
  if (args.cursor !== undefined) first.cursor = args.cursor;
  if (args.before !== undefined) first.before = args.before;
  if (args.at !== undefined) first.at = args.at;
  if (args.at_ordinal !== undefined) first.at_ordinal = args.at_ordinal;
  if (args.at_utc_ms !== undefined) first.at_utc_ms = args.at_utc_ms;
  if (args.window !== undefined) first.window = args.window;
  if (args.record_kind !== undefined) first.record_kind = args.record_kind;
  if (args.fold !== undefined) first[args.view === "CHILD_AUDIT" ? "fold" : "fold_id"] = args.fold;
  if (otherRunId !== undefined) first.other_run_id = otherRunId; // S10-C1
  const lane = args.view === "HISTORICAL" ? "HISTORICAL" as const : args.view.startsWith("WINDOW_") ? undefined : "CURRENT_SOURCE" as const;
  const s10 = REPLAY_VIEWS_S10.includes(args.view); // S10-C1 (BR-27, F5-01)
  const s10Lane = s10 ? replayLaneOf(args.view) : lane;
  const fields = { operation_id: REPLAY_OPERATIONS[args.view], group: s10 ? replayGroupOf(args.view) : "execution_replay_native" as const, source_kind: "REAL" as const,
    ref: { run_id: args.run_id, ...(s10Lane ? { lane: s10Lane } : {}) } };
  const read = s10 && !readViewsEnabled(readers) ? notEnabledRead(readers, AI_NATIVE_REPLAY_READER, fields, context)
    : await readThrough<AiNativeReplayReader, ReaderPage>(readers, AI_NATIVE_REPLAY_READER, context, fields,
      (reader) => reader.read({ ...readerInput(context), runId: args.run_id, view: args.view, query: state?.query ?? first }));
  return writeBoundedRead({
    tool, ref: args.run_id, view: args.view, state, read,
    headKeys: [...IDENTITY_HEAD, "authority"],
    priority: REPLAY_PRIORITY[args.view],
    rowLimit: args.limit ?? READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: `${args.view} replay of ${args.run_id}`,
  });
}

async function readSeries(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadSeriesArguments;
  const tool = "research.read_series";
  const viewKey = `${args.lane}:${args.kind}`;
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view: viewKey });
  const read = await readThrough<AiNativeSeriesReader, ReaderPage>(readers, AI_NATIVE_SERIES_READER, context,
    { operation_id: args.lane === "HISTORICAL" ? "researchEvidenceSeriesGetV1" : "researchCurrentSourceEvidenceSeriesGetV1", group: "series_episodes", source_kind: "REAL", ref: { run_id: args.run_id, lane: args.lane } },
    (reader) => reader.read({ ...readerInput(context), runId: args.run_id, lane: args.lane, kind: args.kind }));
  return writeBoundedRead({
    tool, ref: args.run_id, view: viewKey, state, read,
    headKeys: [...IDENTITY_HEAD, "kind", "ai_native_sampled", "source_sample"],
    priority: ["values"],
    rowLimit: args.limit ?? 100,
    what: `${args.lane} ${args.kind} series of ${args.run_id}`,
  });
}

async function readCompare(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadCompareArguments;
  const tool = "research.read_compare";
  const runIds = args.run_ids ?? [];
  // A pair reads two runs: both must be pinned RUN refs of this session, like any run-scoped read (DX-62).
  if (!runIds.every((runId) => context.pinnedRefs.some((ref) => ref.ref_kind === "RUN" && ref.ref === runId))) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", PAIR_NOT_PINNED_MESSAGE);
  }
  const viewKey = `${args.mode}:${runIds.join(",")}`;
  const state = continuationOf(args.continuation, { tool, ref: args.alpha_id, view: viewKey });
  const read = await readThrough<AiNativeCompareReader, ReaderPage>(readers, AI_NATIVE_COMPARE_READER, context,
    { operation_id: "researchCompareGetV1", group: "compare_lineage", source_kind: "REAL", ref: { alpha_id: args.alpha_id } },
    (reader) => reader.read({ ...readerInput(context), alphaId: args.alpha_id, mode: args.mode, runIds }));
  return writeBoundedRead({
    tool, ref: args.alpha_id, view: viewKey, state, read,
    headKeys: ["schema_version", "read_authority", "alpha", "revision", "etag", "availability", "as_of_utc_ms"],
    priority: ["result", "source_absences"],
    rowLimit: READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: `${args.mode} compare of alpha ${args.alpha_id}`,
  });
}

async function readLineage(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadLineageArguments;
  const tool = "research.read_lineage";
  const state = continuationOf(args.continuation, { tool, ref: args.alpha_id, view: "LINEAGE" });
  const read = await readThrough<AiNativeLineageReader, ReaderPage>(readers, AI_NATIVE_LINEAGE_READER, context,
    { operation_id: "researchAttemptLineageGetV1", group: "compare_lineage", source_kind: "REAL", ref: { alpha_id: args.alpha_id } },
    (reader) => reader.read({ ...readerInput(context), alphaId: args.alpha_id, query: state?.query ?? {} }));
  return writeBoundedRead({
    tool, ref: args.alpha_id, view: "LINEAGE", state, read,
    headKeys: ["schema_version", "read_authority", "lineage_revision", "etag", "as_of_utc_ms", "coverage", "counts"],
    priority: ["attempts", "alpha", "source_absences", "counts_definitions", "presentation_rule"],
    rowLimit: args.limit ?? READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: `attempt lineage of alpha ${args.alpha_id}`,
  });
}

async function readReport(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadReportArguments;
  const tool = "research.read_report";
  // A3 U-R2 (BR-21 closed): the REAL reader reads the stored report only (`readStored`); a missing one is a typed absence page.
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view: "REPORT" });
  const read = await readThrough<AiNativeReportReader, ReaderPage>(readers, AI_NATIVE_REPORT_READER, context,
    { operation_id: "researchReportDetailGetV1", group: "reports_artifacts_metadata", source_kind: "REAL", ref: { run_id: args.run_id } },
    (reader) => reader.read({ ...readerInput(context), runId: args.run_id }));
  return writeBoundedRead({
    tool, ref: args.run_id, view: "REPORT", state, read,
    headKeys: ["schema_version", "read_authority", "run_id", "display_label", "report_revision", "etag", "sealed_at_utc_ms", "run_state", "availability", "build_action", "repair_failure_code", "as_of_utc_ms"],
    priority: ["frozen_core", "approval_annotation", "linked_final_audit", "exports", "enriched_analysis_availability", "enriched_analysis"],
    rowLimit: READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: `report of ${args.run_id}`,
  });
}

async function readReleaseCandidate(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ReadReleaseCandidateArguments;
  const tool = "research.read_release_candidate";
  const view = args.view ?? "COMPOSE";
  const state = continuationOf(args.continuation, { tool, ref: args.run_id, view });
  const read = await readThrough<AiNativeReleaseCandidateReader, ReaderPage>(readers, AI_NATIVE_RELEASE_CANDIDATE_READER, context,
    { operation_id: view === "PACK" ? "researchReleaseCandidatePackGetV1" : "researchReleaseCandidateComposeGetV1", group: "reports_artifacts_metadata", source_kind: "REAL", ref: { run_id: args.run_id } },
    (reader) => reader.read({ ...readerInput(context), runId: args.run_id, view }));
  return writeBoundedRead({
    tool, ref: args.run_id, view, state, read,
    headKeys: ["schema_version", "read_authority", "run_id", "release_candidate_id", "display_label", "state", "run_status", "report_sealed", "availability", "as_of_utc_ms", "pack_digest", "sealed_at_utc_ms", "source_fingerprint"],
    priority: ["local_seal", "actions", "pack_counts", "gate_verdict", "certification_axes", "fields", "pack", "frozen_core", "delivery", "selected_params", "published_comparison", "source_absences"],
    rowLimit: READ_TOOLS_2_DEFAULT_ROW_LIMIT,
    what: `release candidate ${view === "PACK" ? "pack" : "composition"} of ${args.run_id}`,
  });
}

async function searchLexical(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as SearchLexicalArguments;
  const index = readers.get<AiNativeLexicalIndex>(AI_NATIVE_LEXICAL_INDEX);
  if (!index) throw new ToolFailure("READ_UNAVAILABLE", READ_UNAVAILABLE_MESSAGE);
  let result;
  try {
    result = await index.search({ ...readerInput(context), query: args.query, kinds: args.kinds, limit: args.limit });
  } catch (error) {
    const typed = error instanceof AiNativeReadError ? error : classifyResearchReadError(error);
    if (!typed) throw error;
    throw typed.reason === "NOT_READABLE"
      ? new ToolFailure("READ_NOT_READABLE", READ_NOT_READABLE_MESSAGE)
      : new ToolFailure("READ_UNAVAILABLE", READ_UNAVAILABLE_MESSAGE);
  }
  const page: ReadResult<ReaderPage> = {
    receipt: result.receipt,
    data: { body: { build: result.data.build, matched: result.data.matched, stale: result.data.stale, hits: result.data.hits }, rowsPath: ["hits"], next: null, sourceRowCount: result.data.matched },
  };
  return writeBoundedRead({
    tool: "research.search_lexical", ref: context.workspaceId, view: "LEXICAL", state: null, read: page,
    headKeys: ["build", "matched", "stale"],
    priority: ["hits"],
    rowLimit: 50,
    what: `lexical index hits for ${result.data.hits.length} of ${result.data.matched} matching entries`,
  });
}

/** S2-B2 registry entries, appended after S2-B1's in `aiNativeToolRegistry()`. */
export const READ_TOOLS_2: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "research.read_search": { pin: { kind: "RUN", argument: "run_id" }, execute: readSearch },
  "research.read_freeze": { pin: { kind: "RUN", argument: "run_id" }, execute: readFreeze },
  "research.read_replay": { pin: { kind: "RUN", argument: "run_id" }, execute: readReplay },
  "research.read_series": { pin: { kind: "RUN", argument: "run_id" }, execute: readSeries },
  "research.read_compare": { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: readCompare },
  "research.read_lineage": { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: readLineage },
  "research.read_report": { pin: { kind: "RUN", argument: "run_id" }, execute: readReport },
  "research.read_release_candidate": { pin: { kind: "RUN", argument: "run_id" }, execute: readReleaseCandidate },
  "research.search_lexical": { pin: { kind: "WORKSPACE" }, execute: searchLexical },
});
