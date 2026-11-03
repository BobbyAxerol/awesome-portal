/**
 * S2-B2 · research readers and READ tools for V11 §12 groups 7–12 and the
 * lexical index, without a database: `research.read_search`,
 * `research.read_freeze`, `research.read_replay`, `research.read_series`,
 * `research.read_compare`, `research.read_lineage`, `research.read_report`,
 * `research.read_release_candidate`, `research.search_lexical`.
 *
 * REAL readers run over stubbed upstream services (only the called method
 * is stubbed; the service itself is the read-only import); FIXTURE readers
 * serve `packages/contracts/fixtures/research-*.valid.json`. Every tool is
 * checked for its pin refusal, REAL and FIXTURE answers, error mapping and
 * honest truncation/continuation; the index for build, invalidation, search,
 * membership and workspace isolation (HF-V11-04/05/07/09/12/19).
 * Decisions DX-69…DX-72, DX-76 and DX-S2-B2-*.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { buildManifest } from "../src/ai-native/context/manifest";
import {
  AI_NATIVE_COMPARE_READER,
  AI_NATIVE_LINEAGE_READER,
  FixtureCompareReader,
  FixtureLineageReader,
  ResearchCompareReader,
  ResearchLineageReader,
} from "../src/ai-native/context/readers/compare-lineage";
import { AI_NATIVE_FREEZE_READER, FixtureFreezeReader, ResearchFreezeReader } from "../src/ai-native/context/readers/freeze";
import {
  AI_NATIVE_LEXICAL_INDEX,
  AiNativeLexicalIndex,
  AiNativeLexicalMemoryStore,
  FixtureLexicalSource,
  LEXICAL_MAXIMUM_ENTRIES,
  LEXICAL_REBUILD_MIN_INTERVAL_MS,
  LexicalEntryCollector,
  RunLibraryLexicalSource,
  matchScore,
  type LexicalSource,
  type LexicalSourceSnapshot,
} from "../src/ai-native/context/readers/lexical-index";
import { decodeContinuation, encodeContinuation, readResearchFixture } from "../src/ai-native/context/readers/paging";
import {
  AI_NATIVE_RELEASE_CANDIDATE_READER,
  AI_NATIVE_REPORT_READER,
  FixtureReleaseCandidateReader,
  FixtureReportReader,
  ResearchReleaseCandidateReader,
  ResearchReportReader,
} from "../src/ai-native/context/readers/reports";
import { AI_NATIVE_REPLAY_READER, FixtureReplayReader, REPLAY_VIEWS, ResearchReplayReader } from "../src/ai-native/context/readers/replay";
import { AI_NATIVE_SEARCH_READER, FixtureSearchReader, ResearchSearchReader } from "../src/ai-native/context/readers/search";
import { AI_NATIVE_SERIES_READER, FixtureSeriesReader, ResearchSeriesReader, seriesSampled } from "../src/ai-native/context/readers/series";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall } from "../src/ai-native/gateway/policy";
import { READ_NOT_READABLE_MESSAGE } from "../src/ai-native/gateway/read-tools-1";
import { READ_TOOLS_2 } from "../src/ai-native/gateway/read-tools-2";
import { aiNativeToolRegistry, type ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import {
  AiNativeToolExecutor,
  MAXIMUM_INLINE_TOOL_OUTPUT_CHARS,
  ToolFailure,
  ToolReadFailure,
  ToolRefusal,
  type ToolExecutionContext,
  type ToolExecutionOutput,
} from "../src/ai-native/gateway/tools";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import {
  AiNativeEventSchema,
  AiNativeReadReceiptSchema,
  AiNativeToolCardSchema,
  type AiNativeContextRef,
  type AiNativeEvent,
  type AiNativeReadReceipt,
} from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { ResearchCurrentSourceError } from "../src/research/current-source.error";
import { ResearchReportError } from "../src/research/report.error";
import { ResearchRunLibraryResponseSchema } from "../src/research/run-library.contract";
import { ResearchSearchError } from "../src/research/search.error";

const MEMBER = { isMember: vi.fn(async () => true) };
const NOT_MEMBER = { isMember: async () => false };
const RUN = "rrun_0b02000000000000000000000000cafe";
const OTHER_RUN = "rrun_0b02000000000000000000000000dead";
const ALPHA = "alpha-demo";
const NOW = 1_790_600_000_000;
const CONTRACT_FIXTURES = resolve(__dirname, "../../../packages/contracts/fixtures");
const fixture = (name: string) => JSON.parse(readFileSync(resolve(CONTRACT_FIXTURES, name), "utf8")) as Record<string, unknown>;
const CURSOR_2 = "kc1.k1.cGFnZTI.c2ln";

function context(pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN }], patch: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
  return {
    contextRevision: 2,
    manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: pins }),
    pinnedRefs: pins,
    actorUserId: "usr_a",
    workspaceId: "ws_a",
    nowUtcMs: NOW,
    ...patch,
  };
}

function resolver(map: Record<symbol, unknown>): ToolReaderResolver {
  return { get: <T>(token: symbol) => (map[token] as T | undefined) ?? null };
}

function executor(map: Record<symbol, unknown>) {
  return new AiNativeToolExecutor(null, resolver(map));
}

function receiptOf(output: ToolExecutionOutput): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse(output.card);
  if (!parsed.success) throw new Error(`no receipt card: ${JSON.stringify(output.card)}`);
  expect(AiNativeToolCardSchema.safeParse(output.card).success).toBe(true);
  return parsed.data;
}

function contentOf(output: ToolExecutionOutput): Record<string, unknown> {
  expect(output.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
  return JSON.parse(output.content) as Record<string, unknown>;
}

/** Follow continuations until complete; returns every page (bounded so a bug cannot loop). */
async function drain(run: (continuation?: string) => Promise<ToolExecutionOutput>, maxPages = 400): Promise<ToolExecutionOutput[]> {
  const pages: ToolExecutionOutput[] = [];
  let continuation: string | undefined;
  for (let index = 0; index < maxPages; index += 1) {
    const output = await run(continuation);
    pages.push(output);
    const receipt = receiptOf(output);
    if (receipt.complete) {
      expect(receipt.continuation).toBeNull();
      return pages;
    }
    if (receipt.continuation === null) {
      // The only honest dead end: a fixture that holds one upstream page of a longer relation.
      expect(receipt.absence?.code, `page ${index} incomplete without continuation`).toBe("FIXTURE_SINGLE_PAGE");
      return pages;
    }
    continuation = receipt.continuation!;
  }
  throw new Error("continuation did not terminate");
}

function searchFixture(runId = RUN): Record<string, unknown> {
  return { ...fixture("research-current-source.search-surface.valid.json"), run_id: runId };
}

/** Two upstream pages of the current-source ledger: trials [0,1] with a cursor, then [2]. */
function searchPages(): [Record<string, unknown>, Record<string, unknown>] {
  const base = searchFixture();
  const ledger = base.ledger as Record<string, unknown> & { trials: unknown[]; page: Record<string, unknown> };
  const first = { ...base, ledger: { ...ledger, trials: ledger.trials.slice(0, 2), returned_rows: 2, page: { ...ledger.page, next_cursor: CURSOR_2, has_more: true } } };
  const second = { ...base, ledger: { ...ledger, trials: ledger.trials.slice(2), returned_rows: 1, page: { ...ledger.page, prev_cursor: CURSOR_2, has_previous: true } } };
  return [first, second];
}

// ------------------------------------------------------------------ catalog

describe("S2-B2 catalog rows and argument schemas", () => {
  const names = ["research.read_search", "research.read_freeze", "research.read_replay", "research.read_series", "research.read_compare",
    "research.read_lineage", "research.read_report", "research.read_release_candidate", "research.search_lexical"];

  it("appends nine READ_AUTHORIZED tools with strict v1 argument schemas and registry entries", () => {
    for (const name of names) {
      const tool = AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === name);
      expect(tool, name).toMatchObject({ effect_class: "READ_AUTHORIZED", arguments_schema_ref: `ai_native.tool.${name.slice("research.".length)}.args.v1` });
      expect(aiNativeToolRegistry()[name], name).toBeDefined();
      expect(READ_TOOLS_2[name], name).toBeDefined();
      // Strict: an extra key, a workspace or an actor never passes.
      expect(checkToolCall({ name, arguments: { workspace_id: "ws_b" }, arguments_complete: true }, "ASK")).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    }
    const first = AI_NATIVE_TOOL_CATALOG.findIndex((tool) => tool.name === "research.read_search");
    // S3-B1 appends its analysis tools after this block, so the nine are compared as one contiguous run.
    expect(AI_NATIVE_TOOL_CATALOG.slice(first, first + names.length).map((tool) => tool.name)).toEqual(names);
  });

  it("validates lanes, kinds, views and positioning before anything is dispatched", () => {
    const ok = (name: string, args: unknown) => checkToolCall({ name, arguments: args, arguments_complete: true }, "ASK").ok;
    expect(ok("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE", limit: 200 })).toBe(true);
    expect(ok("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE", limit: 201 })).toBe(false);
    expect(ok("research.read_search", { run_id: RUN, lane: "HISTORICAL", fold: "fold_0" })).toBe(false);
    expect(ok("research.read_search", { run_id: RUN, lane: "HISTORICAL", fold: "3" })).toBe(true);
    expect(ok("research.read_freeze", { run_id: RUN, lane: "HISTORICAL", view: "WHAT_IF_BASIS" })).toBe(false);
    expect(ok("research.read_series", { run_id: RUN, lane: "HISTORICAL", kind: "EQUITY" })).toBe(false);
    expect(ok("research.read_series", { run_id: RUN, lane: "CURRENT_SOURCE", kind: "EQUITY" })).toBe(true);
    expect(ok("research.read_replay", { run_id: RUN, view: "CHILD_AUDIT" })).toBe(false);
    expect(ok("research.read_replay", { run_id: RUN, view: "CHILD_AUDIT", fold: "fold_0" })).toBe(true);
    expect(ok("research.read_replay", { run_id: RUN, view: "HISTORICAL", cursor: "kc1.a.b.c", at_ordinal: 3 })).toBe(false);
    expect(ok("research.read_replay", { run_id: RUN, view: "TRANSITIONS", continuation: "anc1.xx", cursor: "kc1.a.b.c" })).toBe(false);
    expect(ok("research.read_compare", { alpha_id: ALPHA, mode: "pair" })).toBe(false);
    expect(ok("research.read_compare", { alpha_id: ALPHA, mode: "pair", run_ids: [RUN, OTHER_RUN] })).toBe(true);
    expect(ok("research.read_compare", { alpha_id: ALPHA, mode: "attempts", run_ids: [RUN, OTHER_RUN] })).toBe(false);
    expect(ok("research.search_lexical", { query: "x" })).toBe(false);
    expect(ok("research.search_lexical", { query: "rsi", kinds: ["PARAMETER"], limit: 50 })).toBe(true);
    expect(ok("research.search_lexical", { query: "rsi", limit: 51 })).toBe(false);
  });
});

// ------------------------------------------------------------------ pin gate

describe("S2-B2 pin gate (DX-62 extended)", () => {
  const anyReader = { kind: "REAL", read: vi.fn() };
  const tools = executor({
    [AI_NATIVE_SEARCH_READER]: anyReader, [AI_NATIVE_FREEZE_READER]: anyReader, [AI_NATIVE_REPLAY_READER]: anyReader,
    [AI_NATIVE_SERIES_READER]: anyReader, [AI_NATIVE_COMPARE_READER]: anyReader, [AI_NATIVE_LINEAGE_READER]: anyReader,
    [AI_NATIVE_REPORT_READER]: anyReader, [AI_NATIVE_RELEASE_CANDIDATE_READER]: anyReader,
  });

  it("refuses run-scoped tools for an unpinned run and alpha-scoped tools for an unpinned alpha; nothing is read", async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["research.read_search", { run_id: OTHER_RUN, lane: "CURRENT_SOURCE" }],
      ["research.read_freeze", { run_id: OTHER_RUN, lane: "CURRENT_SOURCE" }],
      ["research.read_replay", { run_id: OTHER_RUN, view: "HISTORICAL" }],
      ["research.read_series", { run_id: OTHER_RUN, lane: "HISTORICAL", kind: "EQUITY_OOS" }],
      ["research.read_report", { run_id: OTHER_RUN }],
      ["research.read_release_candidate", { run_id: OTHER_RUN }],
      ["research.read_compare", { alpha_id: ALPHA, mode: "attempts" }],
      ["research.read_lineage", { alpha_id: ALPHA }],
    ];
    for (const [name, args] of cases) {
      const error = await tools.execute(name, args, context()).catch((caught: unknown) => caught);
      expect(error, name).toBeInstanceOf(ToolRefusal);
      expect((error as ToolRefusal).failureCode).toBe("TOOL_REF_NOT_PINNED");
    }
    // A RUN pin does not open an alpha, and an ALPHA pin does not open a run.
    const alphaPinned = context([{ ref_kind: "ALPHA", ref: ALPHA }]);
    await expect(tools.execute("research.read_report", { run_id: ALPHA }, alphaPinned)).rejects.toBeInstanceOf(ToolRefusal);
    expect(anyReader.read).not.toHaveBeenCalled();
  });

  it("refuses a compare pair unless both runs are pinned RUN refs", async () => {
    const reader = { kind: "FIXTURE", read: vi.fn() };
    const compare = executor({ [AI_NATIVE_COMPARE_READER]: reader });
    const pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }];
    const error = await compare.execute("research.read_compare", { alpha_id: ALPHA, mode: "pair", run_ids: [RUN, OTHER_RUN] }, context(pins)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ToolRefusal);
    expect(reader.read).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ search

describe("research.read_search (search_trials)", () => {
  it("REAL current-source: trials verbatim, paged inside the upstream page and across upstream pages until complete", async () => {
    const [first, second] = searchPages();
    const search = vi.fn(async (_scope: unknown, _runId: string, query: { cursor?: string; limit?: number }) => (query.cursor === CURSOR_2 ? second : first));
    const reader = new ResearchSearchReader({ detail: vi.fn() } as never, { search } as never, MEMBER);
    const tools = executor({ [AI_NATIVE_SEARCH_READER]: reader });
    const pages = await drain((continuation) => tools.execute("research.read_search",
      { run_id: RUN, lane: "CURRENT_SOURCE", limit: 1, ...(continuation ? { continuation } : {}) }, context()));
    const trials = pages.flatMap((page) => ((contentOf(page)["ledger.trials"] as unknown[] | undefined) ?? []));
    const expected = (searchFixture().ledger as { trials: Array<{ trial_id: string; objective: string | null }> }).trials;
    expect(trials.map((trial) => (trial as { trial_id: string }).trial_id)).toEqual(expected.map((trial) => trial.trial_id));
    // Decimal strings are passed through untouched (HF-V11-09).
    expect(trials.map((trial) => (trial as { objective: string | null }).objective)).toEqual(expected.map((trial) => trial.objective));
    expect(search).toHaveBeenCalledWith({ workspaceId: "ws_a", actorUserId: "usr_a" }, RUN, expect.objectContaining({ limit: 200 }), undefined);
    expect(search.mock.calls.some((call) => (call[2] as { cursor?: string }).cursor === CURSOR_2)).toBe(true);
    const receipts = pages.map(receiptOf);
    expect(receipts.slice(0, -1).every((receipt) => !receipt.complete && receipt.continuation !== null)).toBe(true);
    expect(receipts.at(-1)).toMatchObject({ complete: true, continuation: null, source_kind: "REAL", group: "search_trials",
      operation_id: "researchCurrentSourceSearchGetV1", ref: { run_id: RUN, lane: "CURRENT_SOURCE" } });
    expect(pages[0]!.summary).toMatch(/NOT complete/);
    expect(pages.at(-1)!.summary).toMatch(/complete/);
  });

  it("REAL current-source NOT_APPLICABLE is a typed absence; HISTORICAL without a native ledger names its absence", async () => {
    const notApplicable = {
      schema_version: "research.current-source-not-applicable.v1", read_authority: "PORTAL_RETAINED_CURRENT_SOURCE", run_id: RUN,
      revision: `rs02_search_${"a".repeat(64)}`, etag: `"rs02_search_${"a".repeat(64)}"`,
      availability: { state: "NOT_APPLICABLE", reason_code: "RS02_P04_FIXED_PROFILE_NOT_RETAINABLE" },
      lane: { state: "NOT_APPLICABLE", operation: "search", run_profile: "P04_FIXED_QUALIFICATION", run_adapter_contract_digest: "b".repeat(64),
        retainable_profile_id: "rs02.delta-wfo-global.v1", reason_code: "RS02_P04_FIXED_PROFILE_NOT_RETAINABLE" },
    };
    const reader = new ResearchSearchReader({ detail: vi.fn() } as never, { search: vi.fn(async () => notApplicable) } as never, MEMBER);
    const output = await executor({ [AI_NATIVE_SEARCH_READER]: reader }).execute("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    expect(receiptOf(output)).toMatchObject({ complete: true, absence: { code: "RS02_P04_FIXED_PROFILE_NOT_RETAINABLE" }, row_count: 0 });
    expect((contentOf(output).read as { absence: { code: string } }).absence.code).toBe("RS02_P04_FIXED_PROFILE_NOT_RETAINABLE");
  });

  it("maps 404 and 403 to one neutral READ_NOT_READABLE, a lane 409 to READ_LANE_CONFLICT with its receipt, 503 to READ_UNAVAILABLE", async () => {
    const run = async (error: Error, lane: "HISTORICAL" | "CURRENT_SOURCE" = "HISTORICAL") => {
      const fail = vi.fn(async () => { throw error; });
      const reader = new ResearchSearchReader({ detail: fail } as never, { search: fail } as never, MEMBER);
      return executor({ [AI_NATIVE_SEARCH_READER]: reader }).execute("research.read_search", { run_id: RUN, lane }, context()).catch((caught: unknown) => caught);
    };
    const missing = await run(new ResearchSearchError("RESEARCH_SEARCH_NOT_FOUND", "Research run was not found.", 404));
    const forbidden = await run(new ResearchSearchError("RESEARCH_SEARCH_FORBIDDEN", "Access denied.", 403));
    for (const error of [missing, forbidden]) {
      expect(error).toBeInstanceOf(ToolFailure);
      expect(error).toMatchObject({ failureCode: "READ_NOT_READABLE", messageSafe: READ_NOT_READABLE_MESSAGE });
    }
    const conflict = await run(new ResearchCurrentSourceError("RESEARCH_CURRENT_SOURCE_CONFLICT", "pending", 409,
      { lane_state: "PENDING_RETENTION", effective_status: "COMPLETED" }), "CURRENT_SOURCE");
    expect(conflict).toBeInstanceOf(ToolReadFailure);
    expect((conflict as ToolReadFailure).receipt).toMatchObject({ complete: false, absence: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", lane_state: "PENDING_RETENTION" },
      ref: { run_id: RUN, lane: "CURRENT_SOURCE" }, operation_id: "researchCurrentSourceSearchGetV1" });
    expect(await run(new ResearchSearchError("RESEARCH_SEARCH_UNAVAILABLE", "off", 503))).toMatchObject({ failureCode: "READ_UNAVAILABLE" });
    // Not a Research error: rethrown untouched (the gateway answers TOOL_EXECUTION_FAILED).
    const plain = await run(new Error("boom"));
    expect(plain).not.toBeInstanceOf(ToolFailure);
  });

  it("re-checks membership before reading: a revoked member reads nothing", async () => {
    const search = vi.fn();
    const reader = new ResearchSearchReader({ detail: search } as never, { search } as never, NOT_MEMBER);
    const error = await executor({ [AI_NATIVE_SEARCH_READER]: reader }).execute("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE" }, context()).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ failureCode: "READ_NOT_READABLE" });
    expect(search).not.toHaveBeenCalled();
  });

  it("FIXTURE current-source is labelled and validates; FIXTURE historical is a typed absence", async () => {
    const tools = executor({ [AI_NATIVE_SEARCH_READER]: new FixtureSearchReader() });
    const pages = await drain((continuation) => tools.execute("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE", ...(continuation ? { continuation } : {}) }, context()));
    expect(pages.map(receiptOf).every((receipt) => receipt.source_kind === "FIXTURE")).toBe(true);
    const historical = await tools.execute("research.read_search", { run_id: RUN, lane: "HISTORICAL" }, context());
    expect(receiptOf(historical)).toMatchObject({ source_kind: "FIXTURE", absence: { code: "NOT_AVAILABLE_IN_FIXTURE" } });
  });

  it("refuses a continuation minted for another tool, run or lane", async () => {
    const tools = executor({ [AI_NATIVE_SEARCH_READER]: new FixtureSearchReader(), [AI_NATIVE_FREEZE_READER]: new FixtureFreezeReader() });
    const foreign = encodeContinuation({ tool: "research.read_freeze", ref: RUN, view: "CURRENT_SOURCE:FREEZE", query: {}, offset: 1 })!;
    const otherRun = encodeContinuation({ tool: "research.read_search", ref: OTHER_RUN, view: "CURRENT_SOURCE", query: {}, offset: 1 })!;
    for (const continuation of [foreign, otherRun, "anc1.%%%", "nope-token"]) {
      const error = await tools.execute("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE", continuation }, context()).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ failureCode: "READ_CONTINUATION_INVALID" });
    }
    expect(decodeContinuation(otherRun, { tool: "research.read_search", ref: OTHER_RUN, view: "CURRENT_SOURCE" }).offset).toBe(1);
  });
});

// ------------------------------------------------------------------ freeze

describe("research.read_freeze (freeze_selection)", () => {
  it("FIXTURE current-source freeze: frozen selection verbatim, sections paged until complete", async () => {
    const tools = executor({ [AI_NATIVE_FREEZE_READER]: new FixtureFreezeReader() });
    const pages = await drain((continuation) => tools.execute("research.read_freeze", { run_id: RUN, lane: "CURRENT_SOURCE", ...(continuation ? { continuation } : {}) }, context()));
    const first = contentOf(pages[0]!);
    const source = fixture("research-current-source.freeze-binding.valid.json");
    expect(first.frozen_selection).toEqual(source.frozen_selection);
    expect(receiptOf(pages[0]!)).toMatchObject({ source_kind: "FIXTURE", group: "freeze_selection", ref: { lane: "CURRENT_SOURCE", run_id: RUN } });
    // Every top-level section of the upstream body was delivered on some page.
    const delivered = new Set(pages.flatMap((page) => Object.keys(contentOf(page)).map((key) => key.split(".")[0]!)));
    for (const key of Object.keys(source)) expect(delivered.has(key), key).toBe(true);
  });

  it("REAL what-if basis pages its trials and keeps exact decimals; the historical lane calls detail with the fold", async () => {
    const basis = {
      runId: RUN,
      frozen: { rsi_l: "30", rvol: "1.20" },
      trials: Array.from({ length: 60 }, (_, index) => ({ trialId: String(index), state: "COMPLETE", objective: index === 3 ? null : `0.${index}000`, parameters: { rsi_l: String(20 + index), rvol: "1.20" } })),
      bytes: fixture("research-current-source.freeze-binding.valid.json").byte_verification,
    };
    const detail = vi.fn(async () => { throw new ResearchSearchError("RESEARCH_SEARCH_NOT_FOUND", "x", 404); });
    const reader = new ResearchFreezeReader({ detail } as never, { freeze: vi.fn(), whatIfBasis: vi.fn(async () => basis) } as never, MEMBER);
    const tools = executor({ [AI_NATIVE_FREEZE_READER]: reader });
    const pages = await drain((continuation) => tools.execute("research.read_freeze",
      { run_id: RUN, lane: "CURRENT_SOURCE", view: "WHAT_IF_BASIS", limit: 25, ...(continuation ? { continuation } : {}) }, context()));
    const trials = pages.flatMap((page) => (contentOf(page).trials as unknown[] | undefined) ?? []);
    expect(trials).toEqual(basis.trials);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    const error = await tools.execute("research.read_freeze", { run_id: RUN, lane: "HISTORICAL", fold: 2 }, context()).catch((caught: unknown) => caught);
    expect(detail).toHaveBeenCalledWith({ workspaceId: "ws_a", actorUserId: "usr_a" }, RUN, { fold: 2 });
    expect(error).toMatchObject({ failureCode: "READ_NOT_READABLE" });
  });
});

// ------------------------------------------------------------------ replay

describe("research.read_replay (execution_replay_native)", () => {
  it("serves every FIXTURE view labelled, with typed absences where no fixture exists", async () => {
    const tools = executor({ [AI_NATIVE_REPLAY_READER]: new FixtureReplayReader() });
    for (const view of REPLAY_VIEWS) {
      const args = view === "CHILD_AUDIT" ? { run_id: RUN, view, fold: "fold_0" } : { run_id: RUN, view };
      const output = await tools.execute("research.read_replay", args, context());
      const receipt = receiptOf(output);
      expect(receipt.source_kind, view).toBe("FIXTURE");
      if (view === "WINDOW_EXECUTION") expect(receipt.absence?.code).toBe("NOT_AVAILABLE_IN_FIXTURE");
      if (view === "HISTORICAL") expect(receipt.ref.lane).toBe("HISTORICAL");
      if (view === "TRANSITIONS") expect(receipt.ref.lane).toBe("CURRENT_SOURCE");
    }
  });

  it("current-source replay rows are paged by row and the 253 KB fixture is never inlined whole", async () => {
    const tools = executor({ [AI_NATIVE_REPLAY_READER]: new FixtureReplayReader() });
    const pages = await drain((continuation) => tools.execute("research.read_replay",
      { run_id: RUN, view: "CURRENT_SOURCE", limit: 200, ...(continuation ? { continuation } : {}) }, context()));
    const rows = pages.flatMap((page) => (contentOf(page)["replay.rows"] as unknown[] | undefined) ?? []);
    const source = (fixture("research-current-source.replay.fold0.valid.json").replay as { rows: unknown[] }).rows;
    expect(rows).toEqual(source);
    expect(pages.some((page) => receiptOf(page).truncated)).toBe(true);
  });

  it("REAL historical replay forwards the upstream window arguments and follows next_cursor", async () => {
    const body: Record<string, unknown> = { ...fixture("research-replay.p04-real.first-window.valid.json"), run_id: RUN };
    const detail = vi.fn(async () => body);
    const reader = new ResearchReplayReader({ detail } as never, {} as never, {} as never, MEMBER);
    const output = await executor({ [AI_NATIVE_REPLAY_READER]: reader }).execute("research.read_replay", { run_id: RUN, view: "HISTORICAL", at_ordinal: 7 }, context());
    expect(detail).toHaveBeenCalledWith({ workspaceId: "ws_a", actorUserId: "usr_a" }, RUN, expect.objectContaining({ at_ordinal: 7, limit: 100 }), undefined);
    const receipt = receiptOf(output);
    expect(receipt).toMatchObject({ source_kind: "REAL", operation_id: "researchReplayDetailGetV1", ref: { lane: "HISTORICAL" } });
    const window = body.equity_replay as { page: { next_cursor: string | null } };
    if (window.page.next_cursor) expect(receipt.complete).toBe(false);
  });
});

// ------------------------------------------------------------------ series

describe("research.read_series (series_episodes)", () => {
  const sampledSeries = {
    schema_version: "research.evidence-series.v1", run_id: RUN, revision: `p13r1_${"c".repeat(64)}`, etag: `"p13r1_${"c".repeat(64)}"`,
    kind: "EQUITY_OOS", availability: { state: "AVAILABLE", reason_code: null },
    source_sample: { source_observation_count: 5000, emitted_point_count: 3, sampling: "EXTREMA_BUCKET_V1" },
    values: [] as unknown[],
  };

  it("flags a sampled series as sampled and never resamples it", () => {
    expect(seriesSampled({ source_observation_count: 5000, emitted_point_count: 192, sampling: "EXTREMA_BUCKET_V1" })).toBe(true);
    expect(seriesSampled({ source_observation_count: 20, emitted_point_count: 20, sampling: "FULL" })).toBe(false);
    expect(seriesSampled({ source_observation_count: 30, emitted_point_count: 20, sampling: "FULL" })).toBe(true);
    expect(seriesSampled({ source_observation_count: null, emitted_point_count: 0, sampling: null })).toBeNull();
  });

  it("REAL historical: an unavailable series keeps its typed absence (no empty AVAILABLE chart); a wrong kind is UNAVAILABLE", async () => {
    const unavailable = { ...sampledSeries, availability: { state: "NOT_PUBLISHED", reason_code: "P13_SERIES_NOT_PUBLISHED" },
      source_sample: { source_observation_count: null, emitted_point_count: 0, sampling: null } };
    const series = vi.fn(async () => unavailable);
    const reader = new ResearchSeriesReader({ series } as never, { evidenceSeries: vi.fn() } as never, MEMBER);
    const output = await executor({ [AI_NATIVE_SERIES_READER]: reader }).execute("research.read_series", { run_id: RUN, lane: "HISTORICAL", kind: "EQUITY_OOS" }, context());
    expect(receiptOf(output)).toMatchObject({ absence: { code: "P13_SERIES_NOT_PUBLISHED" }, row_count: 0, ref: { lane: "HISTORICAL" } });
    expect(contentOf(output).ai_native_sampled).toBeNull();
    const wrong = new ResearchSeriesReader({ series: vi.fn(async () => ({ ...unavailable, kind: "MONTHLY_RETURNS" })) } as never, {} as never, MEMBER);
    const error = await executor({ [AI_NATIVE_SERIES_READER]: wrong }).execute("research.read_series", { run_id: RUN, lane: "HISTORICAL", kind: "EQUITY_OOS" }, context()).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ failureCode: "READ_UNAVAILABLE" });
  });

  it("FIXTURE series is a typed absence (no validating fixture)", async () => {
    const output = await executor({ [AI_NATIVE_SERIES_READER]: new FixtureSeriesReader() }).execute("research.read_series", { run_id: RUN, lane: "CURRENT_SOURCE", kind: "EQUITY" }, context());
    expect(receiptOf(output)).toMatchObject({ source_kind: "FIXTURE", absence: { code: "NOT_AVAILABLE_IN_FIXTURE" } });
  });
});

// ------------------------------------------------------------------ compare / lineage

describe("research.read_compare / research.read_lineage (compare_lineage)", () => {
  const alphaPins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }, { ref_kind: "RUN", ref: OTHER_RUN }];

  it("FIXTURE compare modes validate, are bound to the pinned alpha and deliver every section", async () => {
    const tools = executor({ [AI_NATIVE_COMPARE_READER]: new FixtureCompareReader() });
    for (const [mode, extra] of [["attempts", {}], ["markets", {}], ["pair", { run_ids: [RUN, OTHER_RUN] }]] as const) {
      const pages = await drain((continuation) => tools.execute("research.read_compare", { alpha_id: ALPHA, mode, ...extra, ...(continuation ? { continuation } : {}) }, context(alphaPins)));
      expect(receiptOf(pages[0]!)).toMatchObject({ source_kind: "FIXTURE", ref: { alpha_id: ALPHA }, operation_id: "researchCompareGetV1" });
      expect((contentOf(pages[0]!).alpha as { alpha_id: string }).alpha_id).toBe(ALPHA);
      // Large cards are split into their fields, never replaced by a marker; the last page is complete.
      expect(pages.some((page) => page.content.includes("not_inlined")), mode).toBe(false);
      expect(receiptOf(pages.at(-1)!).complete, mode).toBe(true);
    }
  });

  it("REAL compare passes the normalized upstream query; a refused pair is carried as its refusal code", async () => {
    const body = { ...fixture("research-compare.pair-ok.valid.json") };
    const detail = vi.fn(async () => ({ ...body, alpha: { ...(body.alpha as object), alpha_id: ALPHA } }));
    const reader = new ResearchCompareReader({ detail } as never, MEMBER);
    const output = await executor({ [AI_NATIVE_COMPARE_READER]: reader }).execute("research.read_compare", { alpha_id: ALPHA, mode: "pair", run_ids: [RUN, OTHER_RUN] }, context(alphaPins));
    expect(detail).toHaveBeenCalledWith({ workspaceId: "ws_a", actorUserId: "usr_a" }, ALPHA, { workspace_id: undefined, mode: "pair", run_ids: [RUN, OTHER_RUN] });
    expect(receiptOf(output).source_kind).toBe("REAL");
  });

  it("REAL lineage pages attempts and follows the upstream older_cursor; no PortalUser is passed", async () => {
    const base = { ...fixture("research-attempt-lineage.healthy.valid.json") };
    const alpha = { ...(base.alpha as object), alpha_id: ALPHA };
    const coverage = base.coverage as Record<string, unknown>;
    const firstPage = { ...base, alpha, coverage: { ...coverage, state: "PARTIAL", reason_code: "BOUNDED", older_cursor: "older-1" } };
    const secondPage = { ...base, alpha };
    const read = vi.fn(async (_scope: unknown, _alpha: string, query: { cursor?: string }) => (query.cursor === "older-1" ? secondPage : firstPage));
    const reader = new ResearchLineageReader({ read } as never, MEMBER);
    const tools = executor({ [AI_NATIVE_LINEAGE_READER]: reader });
    const pages = await drain((continuation) => tools.execute("research.read_lineage", { alpha_id: ALPHA, ...(continuation ? { continuation } : {}) }, context(alphaPins)));
    const attempts = pages.flatMap((page) => (contentOf(page).attempts as unknown[] | undefined) ?? []);
    expect(attempts.length).toBe((base.attempts as unknown[]).length * 2);
    expect(read.mock.calls.every((call) => call.length === 3)).toBe(true);
    expect(read.mock.calls.some((call) => (call[2] as { cursor?: string }).cursor === "older-1")).toBe(true);
  });

  it("FIXTURE lineage validates and is labelled", async () => {
    const output = await executor({ [AI_NATIVE_LINEAGE_READER]: new FixtureLineageReader() }).execute("research.read_lineage", { alpha_id: ALPHA }, context(alphaPins));
    expect(receiptOf(output)).toMatchObject({ source_kind: "FIXTURE", operation_id: "researchAttemptLineageGetV1", ref: { alpha_id: ALPHA } });
  });
});

// ------------------------------------------------------------------ reports

describe("research.read_report / research.read_release_candidate (reports_artifacts_metadata)", () => {
  it("FIXTURE report (82 KB): every equity point arrives across honest pages, each ≤ 8 192 characters", async () => {
    const tools = executor({ [AI_NATIVE_REPORT_READER]: new FixtureReportReader() });
    const pages = await drain((continuation) => tools.execute("research.read_report", { run_id: RUN, ...(continuation ? { continuation } : {}) }, context()));
    expect(pages.length).toBeGreaterThan(5);
    expect(receiptOf(pages[0]!)).toMatchObject({ truncated: true, complete: false, source_kind: "FIXTURE" });
    const points = pages.flatMap((page) => (contentOf(page)["frozen_core.equity.points"] as unknown[] | undefined) ?? []);
    const source = ((fixture("research-report.wfo-retained.valid.json").frozen_core as { equity: { points: unknown[] } }).equity.points);
    expect(points).toEqual(source);
    expect(pages.some((page) => page.content.includes("not_inlined"))).toBe(false);
    expect(receiptOf(pages.at(-1)!).complete).toBe(true);
  });

  // A3 U-R2 (BR-21 closed): the REAL reader reads `readStored`; the tool pages its answer (no refusal), a missing report is typed data.
  it("REAL report: no stored report is a typed absence naming the build action, read through the tool; a 404 is NOT_READABLE", async () => {
    const absence = { state: "NOT_STORED", run_id: RUN, run_state: "READY", reason_code: "REPORT_NOT_STORED",
      build_action: { kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true } };
    const readStored = vi.fn(async () => absence);
    const real = new ResearchReportReader({ readStored } as never, MEMBER);
    const page = await executor({ [AI_NATIVE_REPORT_READER]: real }).execute("research.read_report", { run_id: RUN }, context());
    expect(readStored).toHaveBeenCalledWith({ workspaceId: "ws_a", actorUserId: "usr_a" }, RUN);
    expect(receiptOf(page)).toMatchObject({ absence: { code: "REPORT_NOT_STORED" }, source_kind: "REAL", complete: true });
    expect(contentOf(page)).toMatchObject({ schema_version: "ai_native.stored_report_absence.v1", run_state: "READY",
      availability: { state: "NOT_STORED", reason_code: "REPORT_NOT_STORED" }, build_action: absence.build_action });
    expect(contentOf(page)).not.toHaveProperty("frozen_core");
    const input = { actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, runId: RUN };
    const missing = new ResearchReportReader({ readStored: vi.fn(async () => { throw new ResearchReportError("RESEARCH_REPORT_NOT_FOUND", "x", 404); }) } as never, MEMBER);
    expect(await missing.read(input).catch((caught: unknown) => caught)).toMatchObject({ reason: "NOT_READABLE" });
    const other = new ResearchReportReader({ readStored: vi.fn(async () => ({ ...absence, run_id: "rrun_other" })) } as never, MEMBER);
    expect(await other.read(input).catch((caught: unknown) => caught)).toMatchObject({ reason: "UNAVAILABLE" });
  });

  it("REAL stored report is carried verbatim and validated (reader read directly)", async () => {
    const body = { ...fixture("research-report.wfo-retained.valid.json"), run_id: RUN };
    const reader = new ResearchReportReader({ readStored: vi.fn(async () => ({ state: "STORED", report: body })) } as never, MEMBER);
    const read = await reader.read({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, runId: RUN });
    expect(read.receipt).toMatchObject({ complete: true, source_kind: "REAL" });
    expect(read.receipt.absence ?? null).toBeNull();
    expect(read.data.body).toMatchObject({ schema_version: "research.report-detail.v1", run_id: RUN });
    const broken = new ResearchReportReader({ readStored: vi.fn(async () => ({ state: "STORED", report: { ...body, frozen_core: "x" } })) } as never, MEMBER);
    expect(await broken.read({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, runId: RUN }).catch((caught: unknown) => caught)).toMatchObject({ reason: "UNAVAILABLE" });
  });

  it("release candidate: FIXTURE compose validates; PACK of an unsealed candidate is an absence and never reads a pack", async () => {
    const fixtureTools = executor({ [AI_NATIVE_RELEASE_CANDIDATE_READER]: new FixtureReleaseCandidateReader() });
    const compose = await drain((continuation) => fixtureTools.execute("research.read_release_candidate", { run_id: RUN, ...(continuation ? { continuation } : {}) }, context()));
    expect(receiptOf(compose[0]!)).toMatchObject({ source_kind: "FIXTURE", operation_id: "researchReleaseCandidateComposeGetV1" });
    const fixturePack = await fixtureTools.execute("research.read_release_candidate", { run_id: RUN, view: "PACK" }, context());
    expect(receiptOf(fixturePack).absence?.code).toBe("NOT_AVAILABLE_IN_FIXTURE");

    const source: Record<string, unknown> = { ...fixture("research-release-candidate.wfo-retained.valid.json"), run_id: RUN };
    const run = source.run as Record<string, unknown>;
    const pack = vi.fn();
    const reader = new ResearchReleaseCandidateReader({ detail: vi.fn(async () => ({ ...source, run: { ...run, id: RUN } })), pack } as never, MEMBER);
    const output = await executor({ [AI_NATIVE_RELEASE_CANDIDATE_READER]: reader }).execute("research.read_release_candidate", { run_id: RUN, view: "PACK" }, context());
    const sealed = (source.local_seal as { state: string }).state === "SEALED_LOCAL";
    if (!sealed) {
      expect(receiptOf(output).absence?.code).toBe("RELEASE_CANDIDATE_NOT_SEALED_LOCAL");
      expect(pack).not.toHaveBeenCalled();
    }
  });
});

// ------------------------------------------------------------------ fixtures

describe("S2-B2 fixture loader", () => {
  it("reads dotted research-*.valid.json fixtures only", () => {
    expect(readResearchFixture("research-compare.attempts.valid.json")).toMatchObject({ schema_version: "research.compare.v1" });
    for (const bad of ["../package.json", "research-compare.attempts.invalid.json", "research-../x.valid.json", "evidence.json"]) {
      expect(() => readResearchFixture(bad), bad).toThrow();
    }
  });
});

// ------------------------------------------------------------------ lexical index

class FakeClock {
  t = NOW;
  now(): number {
    return this.t;
  }
}

function fakeSource(entries: Array<[string, string]>, revision = { value: 1 }): LexicalSource & { snapshots: number; probes: number } {
  const source = {
    kind: "REAL" as const,
    operationId: "researchRunLibraryListV1",
    snapshots: 0,
    probes: 0,
    async probe() {
      source.probes += 1;
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: revision.value } };
    },
    async snapshot(): Promise<LexicalSourceSnapshot> {
      source.snapshots += 1;
      const collector = new LexicalEntryCollector();
      for (const [runId, label] of entries) collector.add("RUN", runId, [runId, label], "researchRunLibraryListV1", { run_id: runId });
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: revision.value }, entries: collector.list(), complete: true };
    },
  };
  return source;
}

describe("research.search_lexical · bounded per-workspace index (DX-71, HF-V11-12/19)", () => {
  it("builds once, searches by case-insensitive token prefix, and returns ≤ 50 hits with source operation and ref", async () => {
    const store = new AiNativeLexicalMemoryStore();
    const source = fakeSource([[RUN, "R-WFO-118 rsi_breakout"], [OTHER_RUN, "R-WFO-119 momentum"]]);
    const index = new AiNativeLexicalIndex(store, source, MEMBER, new FakeClock());
    const result = await index.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "r-wfo-11 RSI" });
    expect(result.data.hits.map((hit) => hit.ref.run_id)).toEqual([RUN]);
    expect(result.data.hits[0]).toMatchObject({ kind: "RUN", source_operation: "researchRunLibraryListV1" });
    expect(result.receipt).toMatchObject({ group: "lexical_discovery", complete: true, source_kind: "REAL", row_count: 1 });
    await index.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "momentum" });
    expect(source.snapshots).toBe(1);
    expect(store.builds).toHaveLength(1);
    expect(matchScore({ entry_key: "run:x", kind: "RUN", text: "alpha-demo rsi_l", source_operation: "researchRunLibraryListV1", ref_run_id: null, ref_alpha_id: null }, ["si"])).toBe(-1);
  });

  it("F31: reaches the hyphen-separated parts of an id; whole-id and prefix matches keep working and stay ahead of a part-only match", async () => {
    const id = "delta-rsi-polynomial-alpha";
    const index = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), fakeSource([[RUN, id], [OTHER_RUN, "rsi_breakout"]]), MEMBER, new FakeClock());
    const runs = async (query: string) => (await index.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query })).data.hits.map((hit) => hit.ref.run_id);
    // A part, a prefix of a part, several parts in a row, any case, and the tokens of a two-word query.
    for (const query of ["polynomial", "poly", "alpha", "RSI-poly", "rsi-polynomial-alpha", "delta rsi"]) expect(await runs(query), query).toEqual([RUN]);
    // The whole id and a prefix of it, as before; "rsi" keeps its token-prefix hit first and adds the part hit.
    for (const query of [id, "delta-r", "delta"]) expect(await runs(query), query).toEqual([RUN]);
    expect(await runs("rsi")).toEqual([OTHER_RUN, RUN]);
    // Only `-` opens a part: the middle of a part and the tail of an `_` word stay out.
    for (const query of ["elta", "olynomial", "breakout"]) expect(await runs(query), query).toEqual([]);

    const entry = (text: string) => ({ entry_key: "run:x", kind: "RUN" as const, text, source_operation: "researchRunLibraryListV1", ref_run_id: null, ref_alpha_id: null });
    const score = (text: string, ...tokens: string[]) => matchScore(entry(text), tokens);
    expect(score("rsi", "rsi")).toBeGreaterThan(score("rsi_breakout", "rsi"));
    expect(score("rsi_breakout", "rsi")).toBeGreaterThan(score("delta-rsi-x", "rsi"));
    expect(score("delta-rsi-x", "rsi")).toBeGreaterThan(score("delta-rsi2-x", "rsi"));
    expect(score("delta-rsi2-x", "rsi")).toBeGreaterThanOrEqual(0);
    // A word of the query that needs a part makes the whole entry part-only, whatever its other word matched.
    expect(score("alpha_one rsi_two", "alpha", "rsi")).toBeGreaterThan(score("alpha delta-rsi", "alpha", "rsi"));
  });

  it("F31: the same bounds and receipt shape: part hits rank deterministically, at most 50, and a capped list says so", async () => {
    const many = Array.from({ length: 60 }, (_, index): [string, string] => [`run_${String(index).padStart(2, "0")}`, `delta-rsi-${index}`]);
    const search = (query: string, limit?: number) => new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), fakeSource(many), MEMBER, new FakeClock())
      .search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query, ...(limit ? { limit } : {}) });
    const capped = await search("rsi");
    expect(capped.data.hits.map((hit) => hit.ref.run_id)).toEqual(many.slice(0, 50).map(([runId]) => runId));
    expect(capped.data.matched).toBe(60);
    expect(capped.receipt).toMatchObject({ group: "lexical_discovery", complete: false, row_count: 50, absence: { code: "LEXICAL_HITS_CAPPED" } });
    expect((await search("rsi")).data.hits).toEqual(capped.data.hits);
    expect((await search("rsi", 5)).data.hits).toEqual(capped.data.hits.slice(0, 5));
    expect(Object.keys(capped.data).sort()).toEqual(["build", "hits", "matched", "stale"]);
    expect(Object.keys(capped.data.hits[0]!).sort()).toEqual(["entry_key", "kind", "ref", "source_operation", "text"]);
  });

  it("rebuilds when the source fingerprint moves (at most once a minute) and says STALE in between", async () => {
    const store = new AiNativeLexicalMemoryStore();
    const revision = { value: 1 };
    const clock = new FakeClock();
    const source = fakeSource([[RUN, "R-WFO-118"]], revision);
    const index = new AiNativeLexicalIndex(store, source, MEMBER, clock);
    const input = { actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "R-WFO" };
    await index.search(input);
    revision.value = 2;
    clock.t += 1_000;
    const stale = await index.search(input);
    expect(stale.receipt).toMatchObject({ complete: false, absence: { code: "LEXICAL_INDEX_STALE" } });
    expect(source.snapshots).toBe(1);
    clock.t += LEXICAL_REBUILD_MIN_INTERVAL_MS;
    const fresh = await index.search(input);
    expect(source.snapshots).toBe(2);
    expect(fresh.receipt.complete).toBe(true);
    expect(store.builds).toHaveLength(2);
    expect(fresh.receipt.ref.revision).not.toBe(stale.receipt.ref.revision);
  });

  it("checks membership before the build and before the search; a non-member probes nothing", async () => {
    const source = fakeSource([[RUN, "R-WFO-118"]]);
    const index = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), source, NOT_MEMBER, new FakeClock());
    await expect(index.search({ actorUserId: "usr_x", workspaceId: "ws_a", nowUtcMs: NOW, query: "wfo" })).rejects.toMatchObject({ reason: "NOT_READABLE" });
    expect(source.probes).toBe(0);
    // Revoked between the build and the search: the search is refused.
    let calls = 0;
    const flaky = { isMember: async () => (calls += 1) <= 2 };
    const revoked = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), fakeSource([[RUN, "x"]]), flaky, new FakeClock());
    await expect(revoked.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: RUN })).rejects.toMatchObject({ reason: "NOT_READABLE" });
  });

  it("never leaks entries across workspaces sharing one store", async () => {
    const store = new AiNativeLexicalMemoryStore();
    const a = new AiNativeLexicalIndex(store, fakeSource([[RUN, "secret-alpha-label"]]), MEMBER, new FakeClock());
    await a.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "secret" });
    const b = new AiNativeLexicalIndex(store, fakeSource([[OTHER_RUN, "other"]]), MEMBER, new FakeClock());
    const result = await b.search({ actorUserId: "usr_b", workspaceId: "ws_b", nowUtcMs: NOW, query: "secret" });
    expect(result.data.hits).toEqual([]);
    expect(await store.candidates("ws_b", store.builds[0]!.build_id, ["secret"], 10)).toEqual([]);
  });

  it("caps a build at 5 000 entries and never says complete for it", async () => {
    const many = Array.from({ length: LEXICAL_MAXIMUM_ENTRIES + 10 }, (_, index): [string, string] => [`run_${index}`, "bulk"]);
    const source = fakeSource(many);
    const snapshot = source.snapshot.bind(source);
    source.snapshot = async (scope) => {
      const value = await snapshot(scope);
      return { ...value, complete: value.entries.length < many.length ? false : value.complete };
    };
    const index = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), source, MEMBER, new FakeClock());
    const result = await index.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "run_1" });
    expect(result.data.build.entry_count).toBe(LEXICAL_MAXIMUM_ENTRIES);
    expect(result.receipt.complete).toBe(false);
    expect(result.data.hits.length).toBeLessThanOrEqual(50);
  });

  it("joins parameter names and absence codes seen in receipts at the next build", async () => {
    const clock = new FakeClock();
    const index = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), fakeSource([[RUN, "R-WFO-118"]]), MEMBER, clock);
    const tools = executor({ [AI_NATIVE_SEARCH_READER]: new FixtureSearchReader(), [AI_NATIVE_LEXICAL_INDEX]: index });
    await tools.execute("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    const output = await tools.execute("research.search_lexical", { query: "signalLength", kinds: ["PARAMETER"] }, context());
    const receipt = receiptOf(output);
    expect(receipt).toMatchObject({ group: "lexical_discovery", operation_id: "researchRunLibraryListV1" });
    const hits = contentOf(output).hits as Array<{ kind: string; text: string; ref: { run_id?: string } }>;
    expect(hits).toEqual([expect.objectContaining({ kind: "PARAMETER", text: "signalLength", ref: { run_id: RUN } })]);
  });

  it("REAL source reads run-library pages in-process; FIXTURE source builds from labelled fixtures", async () => {
    const page = ResearchRunLibraryResponseSchema.parse({
      schema_version: "research.run-library.v1", read_authority: "PORTAL_PERSISTED_RESEARCH", items: [],
      page: { limit: 50, total_rows: 0, filtered_rows: 0, next_cursor: null, prev_cursor: null, has_more: false, has_previous: false, order: "CREATED_AT_DESC_RUN_ID_DESC" },
      counters: { logical_runs: 0, worker_children: 0, technical_retries: 0, legacy_metadata_rows: 0 },
      status_counts: { COMPLETED: 0, RUNNING: 0, FAILED: 0, QUEUED: 0, DRAFT: 0, CANCELLED: 0, RECOVERY_REQUIRED: 0 },
      claim_ledger: { issued: 0, not_issued: 0, pending_source: 0, failed: 0, cancelled_before_source: 0, legacy_metadata_only: 0 },
      filter_catalog: { alphas: [{ alpha_id: ALPHA, alpha_name: "Delta RSI Polynomial" }], modes: [{ key: "WFO", display: "WFO · rolling" }], scratch_available: false },
      as_of_utc_ms: NOW,
    });
    const list = vi.fn(async () => page);
    const real = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), new RunLibraryLexicalSource({ list } as never), MEMBER, new FakeClock());
    const result = await real.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "polynomial" });
    expect(result.data.hits).toEqual([expect.objectContaining({ kind: "ALPHA", ref: { alpha_id: ALPHA } })]);
    expect(list).toHaveBeenCalledWith({ workspaceId: "ws_a", actorUserId: "usr_a" }, expect.objectContaining({ limit: 50 }));

    const fixtureIndex = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), new FixtureLexicalSource(), MEMBER, new FakeClock());
    const found = await fixtureIndex.search({ actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW, query: "alpha-p19" });
    expect(found.receipt.source_kind).toBe("FIXTURE");
    expect(found.data.hits.some((hit) => hit.kind === "ALPHA")).toBe(true);
  });

  it("maps a missing index to READ_UNAVAILABLE and a non-member to READ_NOT_READABLE at the tool", async () => {
    await expect(executor({}).execute("research.search_lexical", { query: "wfo" }, context())).rejects.toMatchObject({ failureCode: "READ_UNAVAILABLE" });
    const index = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), fakeSource([]), NOT_MEMBER, new FakeClock());
    await expect(executor({ [AI_NATIVE_LEXICAL_INDEX]: index }).execute("research.search_lexical", { query: "wfo" }, context())).rejects.toMatchObject({ failureCode: "READ_NOT_READABLE" });
  });
});

// ------------------------------------------------------------------ gateway

class GatewayClock extends AiNativeClock {
  private t = NOW;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

/** The NA-05 transcript with its one tool call renamed (same ids and sequence), driven end to end over the memory store. */
async function throughGateway(name: string, args: Record<string, unknown>, readers: ToolReaderResolver, pin: AiNativeContextRef[]) {
  const items = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "transcript_read_evidence.json"), "utf8")) as Record<string, unknown>[];
  const transcript = items.map((item) => item.type === "tool.call.completed" ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name, arguments: args } } : item);
  const store = new AiNativeMemoryStore();
  store.addMember("ws_a", "usr_a");
  const clock = new GatewayClock();
  const fanout = new AiNativeEventsFanout();
  const gateway = new AgentGateway(store, new FixtureBridge({ transcripts: { read_evidence: transcript } }), fanout, clock, new AiNativeToolExecutor(null, readers));
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  const user = { actorUserId: "usr_a" };
  const created = await sessions.create(user, { workspace_id: "ws_a", mode: "ASK", idempotency_key: "create-00000001" }, "ws_a");
  const sessionId = created.session.session_id;
  let revision = 1;
  if (pin.length > 0) {
    await sessions.patchContext(user, sessionId, { expected_revision: 1, pin });
    revision = 2;
  }
  await messages.send(user, sessionId, { client_message_id: "msg-00000001", idempotency_key: "send-00000001", text: "fixture:read_evidence", mode: "ASK", context_revision: revision });
  await worker.drain();
  const events = (await sessions.activity(user, sessionId, { after_seq: 0, limit: 200 })).body.items as AiNativeEvent[];
  for (const event of events) expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
  const completed = events.find((event) => event.type === "tool.call.completed");
  if (!completed || completed.type !== "tool.call.completed") throw new Error("no tool.call.completed");
  return { store, events, completed: completed.payload };
}

describe("S2-B2 · receipts ride on tool.call.completed and come back in Activity (DX-70)", () => {
  it("persists a FIXTURE read_search receipt with its continuation on the event and the TOOL_RESULT checkpoint", async () => {
    const readers = resolver({ [AI_NATIVE_SEARCH_READER]: new FixtureSearchReader() });
    const { store, events, completed } = await throughGateway("research.read_search", { run_id: RUN, lane: "CURRENT_SOURCE", limit: 1 }, readers, [{ ref_kind: "RUN", ref: RUN }]);
    expect(events.find((event) => event.type === "tool.call.requested")?.payload).toMatchObject({ name: "research.read_search" });
    expect(completed).toMatchObject({ name: "research.read_search", outcome: "SUCCEEDED", failure_code: null });
    expect(completed.card).toMatchObject({ kind: "READ_RECEIPT", group: "search_trials", source_kind: "FIXTURE", complete: false, row_count: 1 });
    expect((completed.card as AiNativeReadReceipt).continuation).toMatch(/^anc1\./);
    expect(completed.summary).toMatch(/NOT complete/);
    const checkpoint = store.state.checkpoints.find((row) => row.kind === "TOOL_RESULT");
    expect(checkpoint?.payload.card).toEqual(completed.card);
  });

  it("a search_lexical call needs no pin and persists its lexical receipt", async () => {
    const index = new AiNativeLexicalIndex(new AiNativeLexicalMemoryStore(), new FixtureLexicalSource(), MEMBER, new FakeClock());
    const { completed } = await throughGateway("research.search_lexical", { query: "alpha-p19" }, resolver({ [AI_NATIVE_LEXICAL_INDEX]: index }), []);
    expect(completed).toMatchObject({ outcome: "SUCCEEDED" });
    expect(completed.card).toMatchObject({ kind: "READ_RECEIPT", group: "lexical_discovery", source_kind: "FIXTURE" });
  });

  it("a replay of an unpinned run is DENIED through the gateway without a card or a reader call", async () => {
    const read = vi.fn();
    const { completed } = await throughGateway("research.read_replay", { run_id: RUN, view: "HISTORICAL" }, resolver({ [AI_NATIVE_REPLAY_READER]: { kind: "REAL", read } }), []);
    expect(completed).toMatchObject({ outcome: "DENIED", failure_code: "TOOL_REF_NOT_PINNED" });
    expect(completed).not.toHaveProperty("card");
    expect(read).not.toHaveBeenCalled();
  });
});
