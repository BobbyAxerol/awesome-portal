/**
 * S2-B1 executors of the research READ tools for V11 §12 groups 1–6:
 * `research.read_alpha`, `research.read_capabilities`,
 * `research.read_run_spec`, `research.list_runs`,
 * `research.read_evidence_bundle` and `research.read_split`
 * (`research.read_evidence` keeps its in-class NA-05 branch in `tools.ts`).
 *
 * Each executor receives arguments the gateway already validated against
 * the strict catalog schema and a context whose pin gate already passed
 * (`tool-registry.assertToolPinned`); it resolves its reader through the
 * `ToolReaderResolver`, writes bounded JSON section by section (most
 * important first, `truncated` honest), returns the `READ_RECEIPT` as the
 * event card and a `request_summary`-style result summary that says what was
 * read and what was not (DX-76).
 *
 * Error mapping (DX-65 generalised): NOT_READABLE → `READ_NOT_READABLE`
 * (404 and 403 alike, one neutral message); LANE_CONFLICT →
 * `READ_LANE_CONFLICT` with the receipt (lane state) persisted as the card;
 * UNAVAILABLE or no reader bound → `READ_UNAVAILABLE`; anything else is
 * rethrown and the gateway answers `TOOL_EXECUTION_FAILED`.
 *
 * What it never does: it never writes, never retries, never takes scope
 * from arguments, never formats or rounds a number (values are serialised
 * as the reader returned them), and never merges two lanes or two pages.
 * `tools.ts` and `tool-registry.ts` are used only inside functions (load
 * order cycle, see `aiNativeToolRegistry`).
 */

import type { ResearchEvidenceHubResponse } from "../../research/evidence.contract";
import type { AiNativeReadReceipt } from "../session.contract";
import { AI_NATIVE_ALPHA_READER, type AiNativeAlphaReader } from "../context/readers/alpha";
import { AI_NATIVE_CAPABILITIES_READER, type AiNativeCapabilitiesReader } from "../context/readers/capabilities";
import {
  AI_NATIVE_EVIDENCE_BUNDLE_READER,
  hubClaims,
  hubMetricCells,
  hubOosPerformance,
  type AiNativeEvidenceBundleReader,
} from "../context/readers/evidence";
import {
  AiNativeReadError,
  classifyResearchReadError,
  makeReadReceipt,
  markReceiptTruncated,
  type ReceiptFields,
  type ReadResult,
} from "../context/readers/receipt";
import { AI_NATIVE_RUN_LIBRARY_READER, type AiNativeRunLibraryReader } from "../context/readers/run-library";
import { AI_NATIVE_RUN_SPEC_READER, type AiNativeRunSpecReader } from "../context/readers/run-spec";
import { AI_NATIVE_SPLIT_READER, type AiNativeSplitReader } from "../context/readers/split";
import {
  LIST_RUNS_DEFAULT_LIMIT,
  type ListRunsArguments,
  type ReadAlphaArguments,
  type ReadEvidenceBundleArguments,
  type ReadRunSpecArguments,
  type ReadSplitArguments,
} from "./read-tools-1.args";
import { refKey } from "../context/manifest"; // S12-P20
import { AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access"; // S12-P20
import { writeBoundedRows, writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "./tool-registry";
import { ToolFailure, ToolReadFailure, type ToolExecutionContext, type ToolExecutionOutput } from "./tools";
import { producerRefusedMessage } from "../context/producer-compat"; // A3-C item 2 (C4)

/** One neutral message for a missing and a forbidden resource (F-04). */
export const READ_NOT_READABLE_MESSAGE = "This research resource is not readable here.";
export const READ_UNAVAILABLE_MESSAGE = "This research read is unavailable right now; nothing was read.";
export const READ_LANE_CONFLICT_MESSAGE = "The current-source lane refused this read; its lane state is recorded.";

/** Largest `filter_catalog` written inline by `research.list_runs`; a larger one is declared not inlined. */
const FILTER_CATALOG_INLINE_CHARS = 1_500;

type FailureReceipt = Omit<ReceiptFields, "complete" | "absence" | "read_at_utc_ms">;

/** Resolve a reader, run it, and map its failure to the tool outcome (DX-65 generalised). */
async function readThrough<R, T>(
  readers: ToolReaderResolver,
  token: symbol,
  context: ToolExecutionContext,
  failure: FailureReceipt,
  call: (reader: R) => Promise<ReadResult<T>>,
): Promise<ReadResult<T>> {
  const reader = readers.get<R>(token);
  if (!reader) throw new ToolFailure("READ_UNAVAILABLE", READ_UNAVAILABLE_MESSAGE);
  try {
    return await call(reader);
  } catch (error) {
    const typed = error instanceof AiNativeReadError ? error : classifyResearchReadError(error);
    if (!typed) throw error;
    if (typed.reason === "NOT_READABLE") throw new ToolFailure("READ_NOT_READABLE", READ_NOT_READABLE_MESSAGE);
    if (typed.reason === "LANE_CONFLICT" && typed.absence) {
      let receipt: AiNativeReadReceipt;
      try {
        receipt = makeReadReceipt({ ...failure, read_at_utc_ms: context.nowUtcMs, complete: false, absence: typed.absence });
      } catch {
        throw new ToolFailure("READ_LANE_CONFLICT", READ_LANE_CONFLICT_MESSAGE);
      }
      throw new ToolReadFailure("READ_LANE_CONFLICT", READ_LANE_CONFLICT_MESSAGE, receipt);
    }
    throw new ToolFailure("READ_UNAVAILABLE", producerRefusedMessage(typed.absence) ?? READ_UNAVAILABLE_MESSAGE);
  }
}

/** The receipt fields the model reads first in every content document. */
function receiptHead(receipt: AiNativeReadReceipt): Record<string, unknown> {
  return {
    source_kind: receipt.source_kind,
    operation_id: receipt.operation_id,
    group: receipt.group,
    ref: receipt.ref,
    complete: receipt.complete,
    continuation: receipt.continuation,
    ...(receipt.row_count !== undefined ? { row_count: receipt.row_count } : {}),
    ...(receipt.absence ? { absence: receipt.absence } : {}),
  };
}

/** Object fields as sections: `priority` keys first (in that order), then the rest in upstream order. */
function orderedSections(value: Record<string, unknown>, priority: readonly string[], skip: readonly string[] = []): Array<[string, unknown]> {
  const skipped = new Set(skip);
  const first = priority.filter((key) => key in value && !skipped.has(key)).map((key): [string, unknown] => [key, value[key]]);
  const rest = Object.keys(value).filter((key) => !priority.includes(key) && !skipped.has(key)).map((key): [string, unknown] => [key, value[key]]);
  return [...first, ...rest];
}

/** Final output: receipt cut-marked, card = receipt, summary bounded to the event limit. */
function output(written: { content: string; truncated: boolean }, receipt: AiNativeReadReceipt, summary: string): ToolExecutionOutput {
  const card = markReceiptTruncated(receipt, written.truncated);
  const notRead = card.complete ? "" : written.truncated ? " · content cut, not complete" : card.continuation ? " · more pages, not complete" : " · not complete";
  return { content: written.content, truncated: written.truncated, summary: `${summary}${notRead}`.slice(0, 500), card };
}

function absenceNote(receipt: AiNativeReadReceipt): string {
  return receipt.absence ? ` · ${receipt.absence.code}` : "";
}

// -------------------------------------------------------------- executors

async function readAlpha(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { alpha_id } = args as ReadAlphaArguments;
  /* S12-P20: a pin is the actor's own act, so it proves nothing about the alpha: the same judge as the context manifest answers first. */
  const ref = { ref_kind: "ALPHA" as const, ref: alpha_id };
  const denied = await readers.get<AiNativeRefAccess>(AI_NATIVE_REF_ACCESS)?.deniedRefs({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, refs: [ref] });
  if (denied?.has(refKey(ref))) throw new ToolFailure("READ_NOT_READABLE", READ_NOT_READABLE_MESSAGE);
  const read = await readThrough<AiNativeAlphaReader, Awaited<ReturnType<AiNativeAlphaReader["read"]>>["data"]>(
    readers, AI_NATIVE_ALPHA_READER, context,
    { operation_id: "researchAlphaRegistryListV1", group: "alpha_source_version", source_kind: "REAL", ref: { alpha_id } },
    (reader) => reader.read({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal, alphaId: alpha_id }),
  );
  const head = { ...receiptHead(read.receipt), alpha_id, source: read.data.source, draft_sources: read.data.draft_sources, draft_sources_cut: read.data.draft_sources_cut };
  const registry = read.data.registry;
  if (!registry) {
    return output(writeBoundedSections(head, []), read.receipt,
      `Read ${read.receipt.source_kind} alpha ${alpha_id}: registry not read; source text not published${absenceNote(read.receipt)}`);
  }
  /* S12-P30: rows, not a section: one version is some 1.5 kB of declaration, so a whole section would vanish at the sixth; newest are kept. */
  const { entries, ...page } = registry;
  const written = writeBoundedRows({ ...head, registry: page }, "registry_entries", entries);
  const readable = read.data.draft_sources?.length ? `, ${read.data.draft_sources_cut ? "at least " : ""}${read.data.draft_sources.length} readable as a draft revision (pin the draft, then draft.read)` : "";
  return output({ content: written.content, truncated: written.truncated || read.receipt.truncated }, read.receipt,
    `Read ${read.receipt.source_kind} alpha ${alpha_id}: ${entries.length} version rows${readable}; source text not published${absenceNote(read.receipt)}`);
}

async function readCapabilities(_args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const read = await readThrough<AiNativeCapabilitiesReader, Awaited<ReturnType<AiNativeCapabilitiesReader["read"]>>["data"]>(
    readers, AI_NATIVE_CAPABILITIES_READER, context,
    { operation_id: "researchJourneyGetV1", group: "runtime_capabilities", source_kind: "REAL", ref: {} },
    (reader) => reader.read({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal }),
  );
  const journey = read.data.journey;
  const { phases, mapping, ...descriptor } = journey.descriptor;
  const head = { ...receiptHead(read.receipt), engine_atlas: read.data.engine_atlas };
  const written = writeBoundedSections(head, [
    ["descriptor", descriptor],
    ["inspection", journey.inspection],
    ["phases", phases],
    ["mapping", mapping],
  ]);
  const atlas = read.data.engine_atlas;
  return output(written, read.receipt,
    `Read ${read.receipt.source_kind} journey r${journey.descriptor.revision} (${phases.length} phases); ${atlas.state === "SUMMARY" ? `engine atlas ${atlas.selected_release_id}, summary` : atlas.state === "UNAVAILABLE" ? "engine atlas unavailable" : "engine atlas not read"}`);
}

async function readRunSpec(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { run_id } = args as ReadRunSpecArguments;
  const read = await readThrough<AiNativeRunSpecReader, Awaited<ReturnType<AiNativeRunSpecReader["read"]>>["data"]>(
    readers, AI_NATIVE_RUN_SPEC_READER, context,
    { operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL", ref: { run_id } },
    (reader) => reader.read({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal, runId: run_id }),
  );
  const spec = read.data.spec;
  const head = { ...receiptHead(read.receipt), progress: read.data.progress };
  const sections: Array<[string, unknown]> = [];
  if (spec) {
    const { requested_spec, ...identity } = spec;
    sections.push(["identity", identity], ["requested_spec", requested_spec]);
  }
  return output(writeBoundedSections(head, sections), read.receipt,
    `Read ${read.receipt.source_kind} requested spec of ${run_id}${spec ? "" : ": not read"}; live progress not read${absenceNote(read.receipt)}`);
}

async function listRuns(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const filters = args as ListRunsArguments;
  const read = await readThrough<AiNativeRunLibraryReader, Awaited<ReturnType<AiNativeRunLibraryReader["read"]>>["data"]>(
    readers, AI_NATIVE_RUN_LIBRARY_READER, context,
    { operation_id: "researchRunLibraryListV1", group: "run_library_progress", source_kind: "REAL", ref: {} },
    (reader) => reader.read({
      actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal,
      filters: { ...filters, limit: filters.limit ?? LIST_RUNS_DEFAULT_LIMIT },
    }),
  );
  const page = read.data;
  if (!page) {
    return output(writeBoundedSections(receiptHead(read.receipt), []), read.receipt,
      `Listed no ${read.receipt.source_kind} runs${absenceNote(read.receipt)}`);
  }
  const catalog = JSON.stringify(page.filter_catalog);
  const catalogInline = catalog.length <= FILTER_CATALOG_INLINE_CHARS;
  const head = {
    ...receiptHead(read.receipt),
    as_of_utc_ms: page.as_of_utc_ms,
    page: page.page,
    counters: page.counters,
    status_counts: page.status_counts,
    claim_ledger: page.claim_ledger,
    filter_catalog: catalogInline
      ? page.filter_catalog
      : { state: "NOT_INLINED", alphas_total: page.filter_catalog.alphas.length, modes_total: page.filter_catalog.modes.length },
  };
  const written = writeBoundedRows(head, "items", page.items);
  const truncated = written.truncated || !catalogInline;
  return output({ content: written.content, truncated }, read.receipt,
    `Listed ${written.rowsInline} of ${page.items.length} rows on this page (filtered ${page.page.filtered_rows} of ${page.page.total_rows}) as of ${page.as_of_utc_ms}${page.page.has_more ? "; more pages exist" : "; last page"}`);
}

/** Hub sections for the HISTORICAL bundle, most important first. */
function hubSections(hub: ResearchEvidenceHubResponse): Array<[string, unknown]> {
  return [
    ["metrics", hubMetricCells(hub)],
    ["oos_performance", hubOosPerformance(hub)],
    ["claims", hubClaims(hub)],
    ["lifecycle", hub.lifecycle ?? { state: "NOT_PUBLISHED", reason_code: "LIFECYCLE_NOT_IN_RESPONSE" }],
    ["stages", hub.stages],
    ["warnings", hub.warnings],
    ["source_absences", hub.source_absences],
    ["core", hub.core],
  ];
}

async function readEvidenceBundle(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const parsed = args as ReadEvidenceBundleArguments;
  const lane = parsed.lane ?? "HISTORICAL";
  const seriesKinds = parsed.series_kinds ?? [];
  const read = await readThrough<AiNativeEvidenceBundleReader, Awaited<ReturnType<AiNativeEvidenceBundleReader["read"]>>["data"]>(
    readers, AI_NATIVE_EVIDENCE_BUNDLE_READER, context,
    {
      operation_id: lane === "CURRENT_SOURCE" ? "researchCurrentSourceEvidenceGetV1" : "researchEvidenceHubGetV1",
      group: "evidence_claims", source_kind: "REAL", ref: { run_id: parsed.run_id, lane },
    },
    (reader) => reader.read({
      actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal,
      runId: parsed.run_id, lane, seriesKinds,
    }),
  );
  const data = read.data;
  if (data.lane === "HISTORICAL") {
    const hub = data.hub;
    const head = {
      ...receiptHead(read.receipt),
      lane: "HISTORICAL",
      readiness: hub.readiness,
      availability: hub.availability,
      as_of_utc_ms: hub.as_of_utc_ms,
      metric_registry_version: hub.metric_registry_version,
    };
    const sections = hubSections(hub);
    sections.splice(3, 0, ["series", data.series.map((item) => ({ ...item, values: "NOT_INLINED_READ_SERIES_TOOL" }))]);
    sections.push(["candle_overview", data.candle_overview]);
    // A3-C item 5 (A3 §13.2): name the kinds asked for and the kinds present, so one missing kind never reads as no evidence.
    const present = data.series.filter((item) => item.availability.state === "AVAILABLE");
    const missing = data.series.filter((item) => item.availability.state !== "AVAILABLE").map((item) => `${item.kind} ${item.availability.state}`);
    const seriesNote = seriesKinds.length === 0 ? "no series kind requested"
      : `series kinds requested ${seriesKinds.length}, present ${present.length}${present.length > 0 ? ` (${present.map((item) => item.kind).join(", ")})` : ""}`
        + `${missing.length > 0 ? `; not present: ${missing.join(", ")}` : ""}; values not inlined`;
    return output(writeBoundedSections(head, sections), read.receipt,
      `Read ${read.receipt.source_kind} HISTORICAL evidence of ${parsed.run_id}: readiness ${hub.readiness}, ${seriesNote}`);
  }
  const head = { ...receiptHead(read.receipt), lane: "CURRENT_SOURCE" };
  const evidence = data.evidence as Record<string, unknown> | null;
  const sections = evidence
    ? orderedSections(evidence, ["schema_version", "availability", "lane", "as_of_utc_ms", "passport", "series", "provenance"], ["run_id", "revision", "etag", "read_authority"])
    : [];
  return output(writeBoundedSections(head, sections), read.receipt,
    `Read ${read.receipt.source_kind} CURRENT_SOURCE evidence of ${parsed.run_id}${evidence ? "" : ": not read"}${absenceNote(read.receipt)}`);
}

async function readSplit(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { run_id, lane } = args as ReadSplitArguments;
  const read = await readThrough<AiNativeSplitReader, Awaited<ReturnType<AiNativeSplitReader["read"]>>["data"]>(
    readers, AI_NATIVE_SPLIT_READER, context,
    {
      operation_id: lane === "CURRENT_SOURCE" ? "researchCurrentSourceSplitGetV1" : "researchSplitDetailGetV1",
      group: "split_folds", source_kind: "REAL", ref: { run_id, lane },
    },
    (reader) => reader.read({ actorUserId: context.actorUserId, workspaceId: context.workspaceId, nowUtcMs: context.nowUtcMs, signal: context.signal, runId: run_id, lane }),
  );
  const head = { ...receiptHead(read.receipt), lane: read.data.lane };
  const split = read.data.split as Record<string, unknown> | null;
  const sections = split
    ? orderedSections(split, [
      "schema_version", "availability", "readiness", "lane", "as_of_utc_ms", "as_of_basis", "windows", "protocol", "timeline",
      "absence_index", "dataset", "provenance",
    ], ["run_id", "revision", "etag", "read_authority"])
    : [];
  return output(writeBoundedSections(head, sections), read.receipt,
    `Read ${read.receipt.source_kind} ${lane} split of ${run_id}${split ? "" : ": not read"}${absenceNote(read.receipt)}`);
}

/** S2-B1 registry entries (spread by `aiNativeToolRegistry`). */
export const READ_TOOLS_1: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "research.read_alpha": { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: readAlpha },
  "research.read_capabilities": { pin: { kind: "WORKSPACE" }, execute: readCapabilities },
  "research.read_run_spec": { pin: { kind: "RUN", argument: "run_id" }, execute: readRunSpec },
  "research.list_runs": { pin: { kind: "WORKSPACE" }, execute: listRuns },
  "research.read_evidence_bundle": { pin: { kind: "RUN", argument: "run_id" }, execute: readEvidenceBundle },
  "research.read_split": { pin: { kind: "RUN", argument: "run_id" }, execute: readSplit },
});
