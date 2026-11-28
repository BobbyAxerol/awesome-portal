/**
 * S2-B1 · research readers and READ tools for V11 §12 groups 1–6, without a
 * database: `research.read_alpha`, `research.read_capabilities`,
 * `research.read_run_spec`, `research.list_runs`,
 * `research.read_evidence_bundle`, `research.read_split`, and the S2
 * sections of `research.read_evidence`.
 *
 * REAL readers run over stubbed upstream services (the service is the
 * read-only import; only its one method is stubbed); FIXTURE readers serve
 * `packages/contracts/fixtures/research-*.valid.json`. The gateway path uses
 * the FixtureBridge with an overridden `read_evidence` transcript so the
 * receipt is checked on the persisted `tool.call.completed` and in
 * Activity. Decisions DX-69…DX-72, DX-76 and DX-S2-B1-*.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { FixtureEvidenceReader, ResearchEvidenceReader } from "../src/ai-native/context/evidence-reader";
import { buildManifest, refKey } from "../src/ai-native/context/manifest";
import { ReaderRefAccess } from "../src/ai-native/context/reader-ref-access";
import { AI_NATIVE_REF_ACCESS } from "../src/ai-native/context/ref-access";
import { AI_NATIVE_ALPHA_READER, FixtureAlphaReader, ResearchAlphaReader } from "../src/ai-native/context/readers/alpha";
import { AI_NATIVE_CAPABILITIES_READER, FixtureCapabilitiesReader, ResearchCapabilitiesReader } from "../src/ai-native/context/readers/capabilities";
import {
  AI_NATIVE_EVIDENCE_BUNDLE_READER,
  FixtureEvidenceBundleReader,
  ResearchEvidenceBundleReader,
  hubMetricCells,
} from "../src/ai-native/context/readers/evidence";
import { classifyResearchReadError, makeReadReceipt } from "../src/ai-native/context/readers/receipt";
import { AI_NATIVE_RUN_LIBRARY_READER, FixtureRunLibraryReader, ResearchRunLibraryReader } from "../src/ai-native/context/readers/run-library";
import { AI_NATIVE_RUN_SPEC_READER, FixtureRunSpecReader, ResearchRunSpecReader } from "../src/ai-native/context/readers/run-spec";
import { AI_NATIVE_SPLIT_READER, FixtureSplitReader, ResearchSplitReader } from "../src/ai-native/context/readers/split";
import { moduleRefReaders } from "../src/ai-native/ai-native.module";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { checkToolCall, toolsForMode } from "../src/ai-native/gateway/policy";
import { READ_NOT_READABLE_MESSAGE, READ_TOOLS_1 } from "../src/ai-native/gateway/read-tools-1";
import { aiNativeToolRegistry, writeBoundedRows, writeBoundedSections, type ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import {
  AiNativeToolExecutor,
  MAXIMUM_INLINE_TOOL_OUTPUT_CHARS,
  ToolReadFailure,
  type ToolExecutionContext,
  type ToolExecutionOutput,
} from "../src/ai-native/gateway/tools";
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
import { ResearchAlphaImportError } from "../src/research/alpha-import.error";
import { ResearchCurrentSourceError } from "../src/research/current-source.error";
import { ResearchEvidenceHubResponseSchema, type ResearchEvidenceHubResponse } from "../src/research/evidence.contract";
import { ResearchEvidenceError } from "../src/research/evidence.error";
import { ResearchFoundationError } from "../src/research/foundation.error";
import { ResearchRunLibraryResponseSchema } from "../src/research/run-library.contract";
import { ResearchRunLibraryError } from "../src/research/run-library.error";
import { ResearchSplitResponseSchema } from "../src/research/split.contract";
import { ResearchSplitError } from "../src/research/split.error";
import { openApiValidator } from "./research-rf05-openapi";
import { p14SplitSourceFixture } from "./research-split.fixture";

const MEMBER = { isMember: vi.fn(async () => true) };
const NOT_MEMBER = { isMember: async () => false };
const RUN = "rrun_0a05000000000000000000000000beef";
const OTHER_RUN = "rrun_ffff000000000000000000000000ffff";
const ALPHA = "alpha-demo";
const NOW = 1_790_500_000_000;
const SCOPE = { workspaceId: "ws_a", actorUserId: "usr_a" };
const CONTRACT_FIXTURES = resolve(__dirname, "../../../packages/contracts/fixtures");
const fixture = (name: string) => JSON.parse(readFileSync(resolve(CONTRACT_FIXTURES, name), "utf8")) as Record<string, unknown>;
const HUB_FIXTURE = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "../evidence/research_evidence_hub.fixture.json"), "utf8")) as Record<string, unknown>;

function context(pinnedRefs: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN }, { ref_kind: "ALPHA", ref: ALPHA }]): ToolExecutionContext {
  return {
    contextRevision: 2,
    manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs }),
    pinnedRefs,
    actorUserId: "usr_a",
    workspaceId: "ws_a",
    nowUtcMs: NOW,
  };
}

function resolver(entries: [symbol, unknown][]): ToolReaderResolver {
  const map = new Map(entries);
  return { get: <T>(token: symbol) => (map.get(token) as T | undefined) ?? null };
}

function executor(entries: [symbol, unknown][]) {
  return new AiNativeToolExecutor(null, resolver(entries));
}

function receiptOf(out: ToolExecutionOutput): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse(out.card);
  if (!parsed.success) throw new Error(`not a read receipt: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.data;
}

/** A schema-valid Hub with published decimals, a pending value and an OOS ratio, kept verbatim end to end. */
function realHub(): ResearchEvidenceHubResponse {
  const metrics = (HUB_FIXTURE.metrics as Record<string, unknown>[]).map((metric, index) => index === 0
    ? { ...metric, value: "10000.000000000000000001", availability: { state: "AVAILABLE", reason_code: null } }
    : index === 3
      ? { ...metric, value: null, availability: { state: "PENDING_SOURCE_CALLBACK", reason_code: "P13_SOURCE_CALLBACK_PENDING" } }
      : metric);
  const oos = HUB_FIXTURE.oos_performance as Record<string, unknown> & { metrics: Record<string, unknown>[] };
  const oosMetrics = oos.metrics.map((metric, index) => index === 0
    ? { ...metric, value: "1.2345678901234567890", source_locator: "full_report.sharpe", origin: "ENGINE_DIRECT", availability: { state: "AVAILABLE", reason_code: null } }
    : metric);
  return ResearchEvidenceHubResponseSchema.parse({
    ...HUB_FIXTURE,
    run_id: RUN,
    revision: `p13r1_${"1".repeat(64)}`,
    etag: `W/"p13h1_${"2".repeat(64)}"`,
    metrics,
    oos_performance: { ...oos, metrics: oosMetrics },
  });
}

/** The schema-valid historical split of `research-split.contract.spec.ts`, bound to `RUN`. */
function historicalSplit() {
  const absent = (state: "NOT_PUBLISHED" | "NOT_ASSERTED", reasonCode: string) => ({ state, reason_code: reasonCode, availability: { state: "NOT_PUBLISHED", reason_code: reasonCode } });
  const source = p14SplitSourceFixture();
  return ResearchSplitResponseSchema.parse({
    schema_version: "research.split-detail.v1", read_authority: "PORTAL_PERSISTED_RESEARCH", run_id: RUN,
    revision: "p14r1_" + "a".repeat(64), etag: "\"p14r1_" + "a".repeat(64) + "\"",
    availability: { state: "AVAILABLE", reason_code: null }, readiness: "PARTIAL", as_of_utc_ms: 1, as_of_basis: "P14_PROJECTION_RECEIVED_AT",
    dataset: { state: "AVAILABLE", dataset_id: "binance_spot_1h", symbol: "BTCUSDT", timeframe: "1h", bar_interval_ms: 3_600_000, provenance: "P08_DATASET_BINDING", reason_code: null, availability: { state: "AVAILABLE", reason_code: null } },
    provenance: { source_adapter_id: "p04.delta-rsi.v1", engine_version: "1.1.1", input_scope: "P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY", source_transform_digest: "a".repeat(64), requested_spec_digest: "b".repeat(64), effective_spec_digest: "c".repeat(64), dataset_binding_digest: "d".repeat(64), manifest_digest: "e".repeat(64) },
    timeline: source.timeline,
    protocol: { kind: "THREE_WINDOW_CURRENT", selection: { state: "FIXED_PROFILE_NO_SEARCH", parameter_bundle_digest: "f".repeat(64), strict_outer_oos: absent("NOT_ASSERTED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_STRICT_OUTER_OOS_SELECTION_FACTS") }, fold_plan: absent("NOT_PUBLISHED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_FOLD_PLAN"), inner_folds: absent("NOT_PUBLISHED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_INNER_FOLDS"), purge: absent("NOT_PUBLISHED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_PURGE"), embargo: absent("NOT_PUBLISHED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_EMBARGO"), theta_per_fold: absent("NOT_PUBLISHED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_THETA_PER_FOLD"), gap_scan: absent("NOT_PUBLISHED", "P04_FIXED_PROFILE_DOES_NOT_PUBLISH_GAP_SCAN") },
    windows: {
      warmup: { state: "NOT_APPLICABLE", bars: 0, reason_code: "P08_WARMUP_NOT_REQUESTED", availability: { state: "NOT_APPLICABLE", reason_code: "P08_WARMUP_NOT_REQUESTED" } },
      is: { ...source.windows.is, availability: { state: "AVAILABLE", reason_code: null } },
      outer_oos: { ...source.windows.outer_oos, availability: { state: "AVAILABLE", reason_code: null } },
      holdout: { ...source.windows.holdout, physical_io: { state: "NOT_ATTESTED", reason_code: "P10_ROW_GROUP_PHYSICAL_IO_BOUNDARY_NOT_PUBLISHED" }, source_seal: absent("NOT_PUBLISHED", "P04_SOURCE_DID_NOT_PUBLISH_HOLDOUT_SEAL"), unlock: absent("NOT_PUBLISHED", "DR01_HOLDOUT_UNLOCK_AUTHORITY_NOT_PUBLISHED"), bars_absence: absent("NOT_PUBLISHED", "P10_HOLDOUT_BARS_NOT_COUNTED_OUTSIDE_CHILD_TAPE"), availability: { state: "AVAILABLE", reason_code: null } },
    },
    actions: { holdout_unlock: { state: "NOT_PUBLISHED", href: null, availability: { state: "NOT_PUBLISHED", reason_code: "DR01_HOLDOUT_UNLOCK_AUTHORITY_NOT_PUBLISHED" } } },
    absence_authority: "FIELD_LOCAL",
    absence_index: [{ key: "purge", pointer: "/protocol/purge", state: "NOT_PUBLISHED" }],
    source_absences: {},
  });
}

/** One Run Library row (the RF-05 sample of `research-run-library.contract.spec.ts`), with a verbatim decimal cell. */
function libraryRow(runId: string, padding = 0) {
  const absent = { state: "NOT_PUBLISHED", reason_code: "X_NOT_PUBLISHED" };
  const cell = (role: string) => ({ key: role.toLowerCase(), label: role, role, value: null, tone: "DEFAULT", availability: absent, scope: null, definition_id: null });
  return {
    run_id: runId, display_label: "R-WFO-118", attempt_id: null,
    source_kind: "RESEARCH_DURABLE", row_kind: "LOGICAL_RUN",
    relationship: { kind: "PRIMARY", logical_run_key: null, parent_run_id: null, technical_retry_count: 0 },
    status: "COMPLETED",
    status_basis: { kind: "DURABLE_LIFECYCLE", availability: { state: "AVAILABLE", reason_code: null } },
    mode: { display: "mode_1_decay · global", key: "mode_1_decay", schedule: "global", protocol: "three_window_decay", availability: { state: "AVAILABLE", reason_code: null } },
    strategy_id: { value: null, availability: absent },
    binding: null, binding_availability: absent,
    rc: null, rc_availability: absent,
    instrument: { display: null, availability: absent },
    created_at_utc_ms: 1,
    certificate: { grade: null, availability: absent },
    claim: { state: "NOT_ISSUED", text: padding > 0 ? "x".repeat(Math.min(padding, 1_000)) : "Not issued.", availability: { state: "AVAILABLE", reason_code: null } },
    stages: ["S1", "S2", "S3", "S4", "S5"].map((key) => ({ key, state: "done", tip: null, tooltip_source: "NOT_PUBLISHED", availability: absent })),
    stats: [cell("OOS_SHARPE"), cell("DECAY"), { ...cell("TRADE_COUNT"), value: "45.000000000000000001", scope: "CHILD_TAPE", definition_id: "research.metric.v1.trade_count", availability: { state: "AVAILABLE", reason_code: null } }],
    superseded_note: null,
    comparison: { key: null, availability: absent },
    sparkline: { kind: "oos_equity", availability: { state: "AVAILABLE", reason_code: null } },
    evidence_revision: `p13r1_${"a".repeat(64)}`,
    source_updated_at_utc_ms: 1,
  };
}

function libraryPage(items: unknown[], page: { has_more: boolean; next_cursor: string | null; has_previous?: boolean; prev_cursor?: string | null }) {
  return ResearchRunLibraryResponseSchema.parse({
    schema_version: "research.run-library.v1",
    read_authority: "PORTAL_PERSISTED_RESEARCH",
    items,
    page: { limit: 2, total_rows: 3, filtered_rows: 3, prev_cursor: page.prev_cursor ?? null, has_previous: page.has_previous ?? false, order: "CREATED_AT_DESC_RUN_ID_DESC", ...page },
    counters: { logical_runs: 3, worker_children: 0, technical_retries: 0, legacy_metadata_rows: 0 },
    status_counts: { COMPLETED: 3, RUNNING: 0, FAILED: 0, QUEUED: 0, DRAFT: 0, CANCELLED: 0, RECOVERY_REQUIRED: 0 },
    claim_ledger: { issued: 0, not_issued: 3, pending_source: 0, failed: 0, cancelled_before_source: 0, legacy_metadata_only: 0 },
    filter_catalog: { alphas: [{ alpha_id: ALPHA, alpha_name: "Alpha demo" }], modes: [], scratch_available: false },
    as_of_utc_ms: 1_790_300_000_777,
  });
}

const REQUESTED_SPEC = {
  schema_version: "research.run-requested-spec.v1",
  run_id: RUN,
  requested_spec: { fee_rate: "0.000500000000000000001", slippage_bps: null, symbol: "BTCUSDT", window: { warmup_bars: 0 } },
  requested_spec_digest: "9".repeat(64),
  alpha_id: ALPHA,
  alpha_version_id: "av_alpha_demo_0_3_0",
  execution_profile_id: "p04.delta-rsi.v1",
  created_at_utc_ms: 1_790_000_000_000,
  clone: { intent_kind: "NEW", requires_fresh_preflight: true },
};

const NOT_APPLICABLE_SPLIT = {
  schema_version: "research.current-source-not-applicable.v1",
  read_authority: "PORTAL_RETAINED_CURRENT_SOURCE",
  run_id: RUN,
  revision: `rs02_split_${"3".repeat(64)}`,
  etag: `"rs02_split_${"3".repeat(64)}"`,
  availability: { state: "NOT_APPLICABLE", reason_code: "RS02_FIXED_PROFILE_HAS_NO_RETAINED_LANE" },
  lane: {
    state: "NOT_APPLICABLE", operation: "split", run_profile: "P04_FIXED_QUALIFICATION",
    run_adapter_contract_digest: "4".repeat(64), retainable_profile_id: "rs02.delta-wfo-global.v1",
    reason_code: "RS02_FIXED_PROFILE_HAS_NO_RETAINED_LANE",
  },
};
const TERMINAL_SPLIT = {
  schema_version: "research.current-source-split-terminal-absence.v1",
  read_authority: "PORTAL_RETAINED_CURRENT_SOURCE",
  run_id: RUN,
  revision: `rs02_terminal-split_${"5".repeat(64)}`,
  etag: `"rs02_terminal-split_${"5".repeat(64)}"`,
  availability: { state: "NOT_PUBLISHED", reason_code: "RS02_TERMINAL_SPLIT_NOT_RETAINED" },
  lane: { state: "NOT_RETAINED_TERMINAL", operation: "split", effective_status: "FAILED", execution_profile_id: null, run_adapter_contract_digest: null, reason_code: "RS02_TERMINAL_SPLIT_NOT_RETAINED" },
};

describe("S2-B1 · catalog, receipt contract and registry shape (DX-69, DX-70)", () => {
  it("appends the six B1 tools as strict READ_AUTHORIZED rows after the NA-05 head, each with a registry entry", () => {
    const names = toolsForMode("ASK").map((tool) => tool.name);
    expect(names.slice(0, 2)).toEqual(["research.read_session_context", "research.read_evidence"]);
    const b1 = ["research.read_alpha", "research.read_capabilities", "research.read_run_spec", "research.list_runs", "research.read_evidence_bundle", "research.read_split"];
    expect(names.slice(2, 8)).toEqual(b1);
    for (const name of b1) {
      expect(aiNativeToolRegistry()[name]).toBe(READ_TOOLS_1[name]);
      const tool = toolsForMode("BUILD").find((entry) => entry.name === name);
      expect(tool).toMatchObject({ effect_class: "READ_AUTHORIZED", arguments_schema_ref: `ai_native.tool.${name.split(".")[1]}.args.v1` });
    }
    const check = (name: string, args: unknown) => checkToolCall({ name, arguments: args, arguments_complete: true }, "ASK");
    expect(check("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }).ok).toBe(true);
    expect(check("research.list_runs", {}).ok).toBe(true);
    expect(check("research.read_capabilities", {}).ok).toBe(true);
    for (const [name, bad] of [
      ["research.read_split", { run_id: RUN }],
      ["research.read_split", { run_id: RUN, lane: "BOTH" }],
      ["research.read_alpha", { alpha_id: "Alpha_Demo" }],
      ["research.read_alpha", { alpha_id: ALPHA, workspace_id: "ws_b" }],
      ["research.list_runs", { limit: 51 }],
      ["research.list_runs", { status: ["COMPLETED", "COMPLETED"] }],
      ["research.list_runs", { sql: "select 1" }],
      ["research.read_capabilities", { atlas: true }],
      ["research.read_run_spec", { run_id: "../etc/passwd" }],
      ["research.read_evidence_bundle", { run_id: RUN, lane: "CURRENT_SOURCE", series_kinds: ["EQUITY_OOS"] }],
      ["research.read_evidence", { run_id: RUN, sections: ["metrics", "metrics"] }],
    ] as const) {
      expect(check(name, bad), `${name} ${JSON.stringify(bad)}`).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    }
  });

  it("never lets a receipt say complete while it has a continuation or was truncated, and validates against the openapi component", () => {
    const receipt = makeReadReceipt({ operation_id: "researchRunLibraryListV1", group: "run_library_progress", source_kind: "REAL", read_at_utc_ms: NOW, complete: true, continuation: "next", row_count: 2 });
    expect(receipt).toMatchObject({ complete: false, continuation: "next", truncated: false });
    expect(makeReadReceipt({ operation_id: "researchRunLibraryListV1", group: "run_library_progress", source_kind: "REAL", read_at_utc_ms: NOW, complete: true, truncated: true }).complete).toBe(false);
    expect(openApiValidator("ai-native-session.openapi.json", "AiNativeReadReceipt").check(receipt)).toBe(true);
    expect(openApiValidator("ai-native-session.openapi.json", "AiNativeToolCard").check(receipt)).toBe(true);
    expect(AiNativeToolCardSchema.safeParse({ ...receipt, complete: true }).success).toBe(false);
    expect(() => makeReadReceipt({ operation_id: "GET /runs", group: "run_library_progress", source_kind: "REAL", read_at_utc_ms: NOW, complete: true })).toThrow();
  });

  it("writes bounded sections and rows honestly: whole sections or rows only, truncated exactly when something was left out", () => {
    const small = writeBoundedSections({ a: 1 }, [["b", "0.10"], ["c", null]]);
    expect(small).toEqual({ content: JSON.stringify({ a: 1, b: "0.10", c: null }), truncated: false, omitted: [] });
    const cut = writeBoundedSections({ a: 1 }, [["big", "x".repeat(9_000)], ["tail", "0.000000000000000001"]]);
    expect(cut.truncated).toBe(true);
    expect(JSON.parse(cut.content)).toEqual({ a: 1, tail: "0.000000000000000001", sections_omitted: ["big"] });
    const rows = writeBoundedRows({ h: true }, "items", Array.from({ length: 40 }, (_, index) => ({ index, text: "y".repeat(400) })));
    const parsed = JSON.parse(rows.content);
    expect(rows.truncated).toBe(true);
    expect(parsed.rows_inline).toBe(rows.rowsInline);
    expect(parsed.items.map((row: { index: number }) => row.index)).toEqual(Array.from({ length: rows.rowsInline }, (_, index) => index));
    expect(rows.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
  });

  it("resolves readers through Nest by token and answers null for a token nothing binds", () => {
    const bound = { kind: "REAL" };
    const moduleRef = { get: vi.fn((token: symbol) => { if (token === AI_NATIVE_SPLIT_READER) return bound; throw new Error("unknown"); }) };
    const readers = moduleRefReaders(moduleRef as never);
    expect(readers.get(AI_NATIVE_SPLIT_READER)).toBe(bound);
    expect(readers.get(AI_NATIVE_ALPHA_READER)).toBeNull();
    expect(moduleRef.get).toHaveBeenCalledWith(AI_NATIVE_SPLIT_READER, { strict: false });
  });
});

describe("S2-B1 · pin gates (DX-62 extended)", () => {
  it("refuses run- and alpha-scoped tools before any reader runs; workspace tools need no pin", async () => {
    const read = vi.fn();
    const any = { kind: "REAL", read };
    const tools = executor([
      [AI_NATIVE_ALPHA_READER, any], [AI_NATIVE_RUN_SPEC_READER, any], [AI_NATIVE_EVIDENCE_BUNDLE_READER, any], [AI_NATIVE_SPLIT_READER, any],
    ]);
    const unpinned = context([{ ref_kind: "RUN", ref: OTHER_RUN }, { ref_kind: "RUN", ref: ALPHA }]);
    for (const [name, args, message] of [
      ["research.read_alpha", { alpha_id: ALPHA }, "Pin the alpha in Context before reading it."],
      ["research.read_run_spec", { run_id: RUN }, "Pin the run in Context before reading it."],
      ["research.read_evidence_bundle", { run_id: RUN }, "Pin the run in Context before reading it."],
      ["research.read_split", { run_id: RUN, lane: "HISTORICAL" }, "Pin the run in Context before reading it."],
    ] as const) {
      await expect(tools.execute(name, args, unpinned)).rejects.toMatchObject({ outcome: "DENIED", failureCode: "TOOL_REF_NOT_PINNED", messageSafe: message });
    }
    expect(read).not.toHaveBeenCalled();

    const library = { kind: "REAL", read: vi.fn(async () => ({ receipt: makeReadReceipt({ operation_id: "researchRunLibraryListV1", group: "run_library_progress", source_kind: "REAL", read_at_utc_ms: NOW, complete: true }), data: null })) };
    const out = await executor([[AI_NATIVE_RUN_LIBRARY_READER, library]]).execute("research.list_runs", {}, context([]));
    expect(receiptOf(out).group).toBe("run_library_progress");
  });

  it("answers READ_UNAVAILABLE when no reader is bound for a registry tool", async () => {
    await expect(new AiNativeToolExecutor().execute("research.list_runs", {}, context())).rejects.toMatchObject({ outcome: "FAILED", failureCode: "READ_UNAVAILABLE" });
  });
});

describe("S12-P20 · research.read_alpha asks the ref judge before it answers", () => {
  it("a pinned alpha the judge denies is READ_NOT_READABLE, not a SUCCEEDED card with an empty body; an admitted one reads", async () => {
    const member = { isMember: vi.fn(async () => true) };
    const judge = (denied: string[]) => ({ deniedRefs: async () => new Set(denied) });
    await expect(executor([[AI_NATIVE_ALPHA_READER, new ResearchAlphaReader(member)], [AI_NATIVE_REF_ACCESS, judge([refKey({ ref_kind: "ALPHA", ref: ALPHA })])]]).execute("research.read_alpha", { alpha_id: ALPHA }, context()))
      .rejects.toMatchObject({ outcome: "FAILED", failureCode: "READ_NOT_READABLE" });
    const out = await executor([[AI_NATIVE_ALPHA_READER, new ResearchAlphaReader(member)], [AI_NATIVE_REF_ACCESS, judge([])]]).execute("research.read_alpha", { alpha_id: ALPHA }, context());
    expect(JSON.parse(out.content)).toMatchObject({ alpha_id: ALPHA });
  });
});

describe("S12-P30 (BR-20, BR-11) · the alpha and capabilities readers answer for the person of the turn", () => {
  const PERSON = { userId: "usr_a", username: "person-a", role: "USER", status: "ACTIVE", mustChangePassword: false, archivedAt: null } as never;
  const actors = (person: unknown) => ({ resolve: vi.fn(async () => person as never) });
  const REGISTRY = fixture("research-alpha-import.registry.valid.json") as { entries: Array<Record<string, unknown>>; total: number; next_cursor: string | null };
  const ENTRY = REGISTRY.entries[0]!;
  const page = (over: Record<string, unknown> = {}) => ({ ...REGISTRY, entries: [ENTRY], total: 1, next_cursor: null, ...over });
  const listing = (body: unknown = page()) => ({ listPage: vi.fn(async () => body as never) });
  const SOURCE_DIGEST = `sha256:${String(ENTRY.source_digest)}`;
  const registration = (over: Record<string, unknown> = {}) => ({ alpha_id: ENTRY.alpha_id, alpha_version_id: ENTRY.alpha_version_id, draft_id: `dft_${"a".repeat(20)}`, revision_id: `dr_${"b".repeat(20)}`, source_digest: SOURCE_DIGEST,
    revision_draft_id: `dft_${"a".repeat(20)}`, revision_source_digest: SOURCE_DIGEST, ...over });
  const authoring = (rows: Array<ReturnType<typeof registration>>) => ({
    withActor: vi.fn(async (_scope: unknown, _mode: unknown, work: (tx: never) => Promise<unknown>) =>
      work({ registrationsOfAlpha: async () => rows, registrationOfAlpha: async () => rows[0] ?? null } as never)),
  });
  const alphaOf = (imports: unknown, resolver: unknown = actors(PERSON), store: unknown = null) => new ResearchAlphaReader(MEMBER, imports as never, resolver as never, store as never);
  const readAlpha = (reader: ResearchAlphaReader) => executor([[AI_NATIVE_ALPHA_READER, reader]]).execute("research.read_alpha", { alpha_id: ALPHA }, context());

  it("read_alpha: reads the person's registry page with the session scope, re-reading the person each time and keeping nothing", async () => {
    const imports = listing();
    const resolver = actors(PERSON);
    const reader = alphaOf(imports, resolver);
    const out = await readAlpha(reader);
    await readAlpha(reader);
    expect(resolver.resolve).toHaveBeenCalledTimes(2);
    expect(resolver.resolve).toHaveBeenCalledWith("usr_a");
    expect(imports.listPage).toHaveBeenCalledWith(PERSON, SCOPE, ALPHA);
    expect(receiptOf(out)).toMatchObject({ operation_id: "researchAlphaRegistryListV1", source_kind: "REAL", complete: true, row_count: 1, ref: { alpha_id: ALPHA, revision: String(ENTRY.alpha_revision) } });
    expect(receiptOf(out).absence).toBeUndefined();
    const content = JSON.parse(out.content);
    expect(content.registry_entries[0]).toMatchObject({ alpha_id: ENTRY.alpha_id, alpha_version_id: ENTRY.alpha_version_id, source_digest: ENTRY.source_digest });
    expect(content.registry).toMatchObject({ total: 1, next_cursor: null });
    expect(content.source).toMatchObject({ state: "NOT_PUBLISHED" });
    expect(out.summary).toContain("1 version rows");
    expect(Object.values(reader).filter((value) => value === PERSON)).toHaveLength(0);
  });

  it.each([
    ["gone", null],
    ["disabled", { ...(PERSON as object), status: "DISABLED" }],
    ["archived", { ...(PERSON as object), archivedAt: new Date(0) }],
    ["pending a password change", { ...(PERSON as object), mustChangePassword: true }],
  ])("read_alpha: a person %s reads nothing and the absence stays typed", async (_label, person) => {
    const imports = listing();
    const out = await readAlpha(alphaOf(imports, actors(person)));
    expect(imports.listPage).not.toHaveBeenCalled();
    expect(receiptOf(out)).toMatchObject({ complete: false, absence: { code: "NOT_AVAILABLE_IN_PROCESS" } });
    expect(JSON.parse(out.content).registry_entries).toBeUndefined();
  });

  it("read_alpha: a revoked member is NOT_READABLE before the person or the registry is read", async () => {
    const imports = listing();
    const resolver = actors(PERSON);
    await expect(new ResearchAlphaReader(NOT_MEMBER, imports as never, resolver as never, null).read({ ...SCOPE, alphaId: ALPHA, nowUtcMs: NOW })).rejects.toMatchObject({ reason: "NOT_READABLE" });
    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(imports.listPage).not.toHaveBeenCalled();
  });

  it("read_alpha: another page says so, and rows that do not fit are cut whole, newest kept, never the section dropped", async () => {
    const more = await readAlpha(alphaOf(listing(page({ next_cursor: "anc1.more", total: 201 }))));
    expect(receiptOf(more)).toMatchObject({ complete: false });
    expect(more.summary).toContain("not complete");

    const wide = Array.from({ length: 40 }, (_, index) => ({ ...ENTRY, alpha_version_id: `av_alpha_demo_0_3_${index}` }));
    const out = await readAlpha(alphaOf(listing(page({ entries: wide, total: 40 }))));
    const content = JSON.parse(out.content);
    expect(out.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
    expect(out.truncated).toBe(true);
    expect(content.registry_entries.length).toBeGreaterThan(0);
    expect(content.registry_entries[0].alpha_version_id).toBe("av_alpha_demo_0_3_0");
    expect(content.rows_total).toBe(40);
    expect(receiptOf(out)).toMatchObject({ truncated: true, complete: false });
  });

  it("read_alpha: a refused upstream read fails typed, an incompatible body is unavailable", async () => {
    const refused = { listPage: vi.fn(async () => { throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_ANALYSIS_REJECTED", "no", 502); }) };
    await expect(readAlpha(alphaOf(refused))).rejects.toMatchObject({ failureCode: "READ_UNAVAILABLE" });
    await expect(readAlpha(alphaOf(listing({ schema_version: "other" })))).rejects.toMatchObject({ failureCode: "READ_UNAVAILABLE" });
  });

  it("BR-11: a version registered here is named with its draft revision only while the digests agree; no source text leaves this tool", async () => {
    const out = await readAlpha(alphaOf(listing(), actors(PERSON), authoring([registration()])));
    const content = JSON.parse(out.content);
    expect(content.draft_sources).toEqual([{ alpha_version_id: ENTRY.alpha_version_id, draft_id: `dft_${"a".repeat(20)}`, revision_id: `dr_${"b".repeat(20)}`, source_digest: SOURCE_DIGEST }]);
    expect(content.source).toMatchObject({ state: "NOT_PUBLISHED" });
    expect(out.content).not.toContain("source_text");
    expect(out.summary).toContain("1 readable as a draft revision");

    for (const store of [
      authoring([registration({ source_digest: `sha256:${"f".repeat(64)}` })]), // the registry holds other bytes
      authoring([registration({ alpha_version_id: "av_other" })]), // not a version of this page
      authoring([registration({ revision_draft_id: `dft_${"c".repeat(20)}` })]), // the revision is another draft's
      authoring([registration({ revision_source_digest: `sha256:${"f".repeat(64)}` })]), // the revision holds other bytes
      authoring([registration({ revision_draft_id: null, revision_source_digest: null })]), // the revision is gone
      authoring([]), // imported outside AI Native
    ]) {
      expect(JSON.parse((await readAlpha(alphaOf(listing(), actors(PERSON), store))).content).draft_sources).toEqual([]);
    }
  });

  it("BR-11: a registration read that fails leaves the registry read and says the sources were not looked up, never an empty list", async () => {
    const broken = { withActor: vi.fn(async () => { throw new Error("read failed"); }) };
    const out = await readAlpha(alphaOf(listing(), actors(PERSON), broken));
    const content = JSON.parse(out.content);
    expect(content.draft_sources).toBeNull();
    expect(content.registry_entries).toHaveLength(1);
    expect(out.summary).not.toContain("readable as a draft revision");
    expect(receiptOf(out)).toMatchObject({ complete: false, absence: { code: "DRAFT_SOURCES_NOT_READ" } });
  });

  it("BR-11: a list cut at 12 says so and is never complete, so a 13th version does not read as having no draft; exactly 12, or a 13th that does not match, is whole", async () => {
    const versions = Array.from({ length: 13 }, (_, index) => `av_alpha_demo_1_0_${index}`);
    const entries = versions.map((alpha_version_id) => ({ ...ENTRY, alpha_version_id }));
    const rows = versions.map((alpha_version_id) => registration({ alpha_version_id, revision_id: `dr_${"b".repeat(20)}` }));
    const cut = await readAlpha(alphaOf(listing(page({ entries, total: 13 })), actors(PERSON), authoring(rows)));
    const content = JSON.parse(cut.content);
    expect(content.draft_sources).toHaveLength(12);
    expect(content.draft_sources_cut).toBe(true);
    expect(receiptOf(cut)).toMatchObject({ complete: false, truncated: true, absence: { code: "DRAFT_SOURCES_CUT" } });
    expect(cut.truncated).toBe(true);
    expect(cut.summary).toContain("not complete");

    const twelve = await readAlpha(alphaOf(listing(page({ entries: entries.slice(0, 12), total: 12 })), actors(PERSON), authoring(rows.slice(0, 12))));
    expect(JSON.parse(twelve.content)).toMatchObject({ draft_sources_cut: false });
    expect(JSON.parse(twelve.content).draft_sources).toHaveLength(12);
    expect(receiptOf(twelve).absence).toBeUndefined();

    const stale = [...rows.slice(0, 12), registration({ alpha_version_id: versions[12]!, source_digest: `sha256:${"f".repeat(64)}` })];
    const otherBytes = await readAlpha(alphaOf(listing(page({ entries, total: 13 })), actors(PERSON), authoring(stale)));
    expect(JSON.parse(otherBytes.content)).toMatchObject({ draft_sources_cut: false });
    expect(receiptOf(otherBytes).absence).toBeUndefined();
  });

  it("read_alpha: a person who cannot be read just now is a typed READ_UNAVAILABLE, not an untyped failure, and nothing is read", async () => {
    const imports = listing();
    const broken = { resolve: vi.fn(async () => { throw new Error("pool timeout"); }) };
    await expect(readAlpha(alphaOf(imports, broken))).rejects.toMatchObject({ outcome: "FAILED", failureCode: "READ_UNAVAILABLE" });
    expect(imports.listPage).not.toHaveBeenCalled();
  });

  describe("the existence judge in front of research.read_alpha", () => {
    const pins = (count: number) => Array.from({ length: count }, (_, index): AiNativeContextRef => ({ ref_kind: "ALPHA", ref: index === 0 ? ALPHA : `alpha-pin-${index}` }));
    const library = (items: unknown[] = []) => ({ read: vi.fn(async () => ({ receipt: {} as never, data: { items } })) });
    const judgeOver = (reader: ResearchAlphaReader, runs: { read: unknown }, store: unknown) =>
      new ReaderRefAccess(MEMBER, { now: () => NOW } as never, null, runs as never, reader, null, store as never);
    const tool = (reader: ResearchAlphaReader, judge: ReaderRefAccess) => executor([[AI_NATIVE_ALPHA_READER, reader], [AI_NATIVE_REF_ACCESS, judge]]).execute("research.read_alpha", { alpha_id: ALPHA }, context());

    it("an alpha registered here reads the registry once for one call, and 32 such pins read it not at all", async () => {
      const imports = listing();
      const store = authoring([registration()]);
      const reader = alphaOf(imports, actors(PERSON), store);
      const runs = library();
      await tool(reader, judgeOver(reader, runs, store));
      expect(imports.listPage).toHaveBeenCalledTimes(1);
      expect(runs.read).not.toHaveBeenCalled();

      imports.listPage.mockClear();
      const denied = await judgeOver(reader, runs, store).deniedRefs({ ...SCOPE, refs: pins(32) });
      expect(denied.size).toBe(0);
      expect(imports.listPage).not.toHaveBeenCalled();
    });

    it("an alpha with a run reads the registry once for one call; the Run Library confirms it", async () => {
      const imports = listing();
      const reader = alphaOf(imports, actors(PERSON), null);
      const runs = library([{ run_id: RUN }]);
      await tool(reader, judgeOver(reader, runs, authoring([])));
      expect(imports.listPage).toHaveBeenCalledTimes(1);
      expect(runs.read).toHaveBeenCalledTimes(1);
    });

    it("the registry still decides last: an alpha imported in Research with no run is admitted without the draft lookup, one the workspace does not hold is denied", async () => {
      const store = authoring([]);
      const imports = listing();
      const reader = alphaOf(imports, actors(PERSON), store);
      const lookups = vi.spyOn(reader as unknown as { draftSources: () => unknown }, "draftSources");
      const judge = judgeOver(reader, library(), store);
      expect((await judge.deniedRefs({ ...SCOPE, refs: pins(1) })).size).toBe(0);
      expect(imports.listPage).toHaveBeenCalledTimes(1);
      expect(lookups).not.toHaveBeenCalled();

      const empty = alphaOf(listing(page({ entries: [], total: 0 })), actors(PERSON), store);
      expect((await judgeOver(empty, library(), store).deniedRefs({ ...SCOPE, refs: pins(1) })).size).toBe(1);
    });

    it("a revoked member is denied every pin with nothing read, whatever a registration says", async () => {
      const imports = listing();
      const store = authoring([registration()]);
      const runs = library();
      const reader = alphaOf(imports, actors(PERSON), store);
      const judge = new ReaderRefAccess(NOT_MEMBER, { now: () => NOW } as never, null, runs as never, reader, null, store as never);
      expect((await judge.deniedRefs({ ...SCOPE, refs: pins(2) })).size).toBe(2);
      expect(store.withActor).not.toHaveBeenCalled();
      expect(imports.listPage).not.toHaveBeenCalled();
    });
  });

  const ATLAS = fixture("research-foundation.atlas-presented-current.valid.json") as { atlas: { routes: unknown[]; modes: unknown[]; current_release: { release_id: string } }; etag: string; portal_admission: { profiles: unknown[] } };
  const JOURNEY = fixture("research-foundation.journey-v5.valid.json");
  const capabilities = (foundation: unknown, resolver: unknown = actors(PERSON)) => executor([[AI_NATIVE_CAPABILITIES_READER, new ResearchCapabilitiesReader(foundation as never, MEMBER, resolver as never)]])
    .execute("research.read_capabilities", {}, context([]));

  it("read_capabilities: the engine atlas is read as the person and handed as a bounded summary that says it is one", async () => {
    const foundation = { journey: vi.fn(async () => JOURNEY), atlas: vi.fn(async () => ATLAS) };
    const out = await capabilities(foundation);
    expect(foundation.atlas).toHaveBeenCalledWith(PERSON, {});
    const content = JSON.parse(out.content);
    expect(content.engine_atlas).toMatchObject({ state: "SUMMARY", selected_release_id: ATLAS.atlas.current_release.release_id, etag: ATLAS.etag });
    expect(content.engine_atlas.routes).toHaveLength(ATLAS.atlas.routes.length);
    expect(content.engine_atlas.routes[0]).toEqual({ route_id: expect.any(String), family: expect.any(String), execution_contract: expect.any(String), status_word: expect.any(String), default_for_new_runs: expect.any(Boolean) });
    expect(content.engine_atlas.modes).toHaveLength(ATLAS.atlas.modes.length);
    expect(content.engine_atlas.admission_profiles).toHaveLength(ATLAS.portal_admission.profiles.length);
    expect(content.engine_atlas.not_handed).toContain("modes[].facts");
    expect(out.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
    expect(receiptOf(out)).toMatchObject({ complete: false, absence: { code: "ENGINE_ATLAS_SUMMARY" } });
    expect(out.summary).toContain(`engine atlas ${ATLAS.atlas.current_release.release_id}`);
  });

  it("read_capabilities: a person who cannot be read just now leaves the journey in hand and says the atlas is unavailable", async () => {
    const foundation = { journey: vi.fn(async () => JOURNEY), atlas: vi.fn(async () => ATLAS) };
    const out = await capabilities(foundation, { resolve: vi.fn(async () => { throw new Error("pool timeout"); }) });
    expect(foundation.atlas).not.toHaveBeenCalled();
    expect(JSON.parse(out.content).engine_atlas.state).toBe("UNAVAILABLE");
    expect(receiptOf(out)).toMatchObject({ operation_id: "researchJourneyGetV1", complete: false, absence: { code: "ENGINE_ATLAS_UNAVAILABLE" } });
    expect(out.summary).toContain("engine atlas unavailable");
  });

  it("read_capabilities: no person means the atlas is not asked; a failed or incompatible atlas leaves the journey and says so", async () => {
    const asked = { journey: vi.fn(async () => JOURNEY), atlas: vi.fn(async () => ATLAS) };
    const absent = await capabilities(asked, actors({ ...(PERSON as object), status: "DISABLED" }));
    expect(asked.atlas).not.toHaveBeenCalled();
    expect(JSON.parse(absent.content).engine_atlas.state).toBe("NOT_AVAILABLE_IN_PROCESS");

    const unbound = { journey: vi.fn(async () => JOURNEY), atlas: vi.fn(async () => ATLAS) };
    expect(JSON.parse((await capabilities(unbound, null)).content).engine_atlas.state).toBe("NOT_AVAILABLE_IN_PROCESS");
    expect(unbound.atlas).not.toHaveBeenCalled();

    for (const atlas of [vi.fn(async () => { throw new ResearchFoundationError("RESEARCH_FOUNDATION_UNAVAILABLE", "down", 503); }), vi.fn(async () => ({ schema_version: "other" }))]) {
      const out = await capabilities({ journey: vi.fn(async () => JOURNEY), atlas });
      expect(JSON.parse(out.content).engine_atlas.state).toBe("UNAVAILABLE");
      expect(receiptOf(out)).toMatchObject({ complete: false, absence: { code: "ENGINE_ATLAS_UNAVAILABLE" } });
      expect(out.summary).toContain("engine atlas unavailable");
    }
  });
});

describe("S2-B1 · REAL readers over stubbed upstream services", () => {
  it("read_alpha: re-checks membership and answers NOT_AVAILABLE_IN_PROCESS without fabricating a user (BR-20); source never published", async () => {
    const member = { isMember: vi.fn(async () => true) };
    const out = await executor([[AI_NATIVE_ALPHA_READER, new ResearchAlphaReader(member)]]).execute("research.read_alpha", { alpha_id: ALPHA }, context());
    expect(member.isMember).toHaveBeenCalledWith("ws_a", "usr_a");
    expect(receiptOf(out)).toMatchObject({
      operation_id: "researchAlphaRegistryListV1", group: "alpha_source_version", source_kind: "REAL", ref: { alpha_id: ALPHA },
      complete: false, absence: { code: "NOT_AVAILABLE_IN_PROCESS" },
    });
    expect(JSON.parse(out.content)).toMatchObject({ alpha_id: ALPHA, source: { state: "NOT_PUBLISHED" } });
    expect(out.summary).toContain("not complete");
  });

  it("read_capabilities: calls journey with the session scope and no user, keeps the ETag, says the atlas was not read", async () => {
    const journey = vi.fn(async () => fixture("research-foundation.journey-v5.valid.json"));
    const reader = new ResearchCapabilitiesReader({ journey } as never, MEMBER);
    const out = await executor([[AI_NATIVE_CAPABILITIES_READER, reader]]).execute("research.read_capabilities", {}, context([]));
    expect(journey).toHaveBeenCalledWith(SCOPE, { workspace_id: "ws_a" });
    const receipt = receiptOf(out);
    expect(receipt).toMatchObject({ operation_id: "researchJourneyGetV1", group: "runtime_capabilities", complete: false, absence: { code: "NOT_AVAILABLE_IN_PROCESS" } });
    expect(receipt.ref.etag).toBe(fixture("research-foundation.journey-v5.valid.json").etag);
    const content = JSON.parse(out.content);
    expect(content.engine_atlas.state).toBe("NOT_AVAILABLE_IN_PROCESS");
    expect(out.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
    // Truncation honest: the 12 kB journey does not fit, so a whole section is declared omitted.
    expect(out.truncated).toBe(content.sections_omitted !== undefined);
    expect(receipt.truncated).toBe(out.truncated);
  });

  it("read_run_spec: verbatim decimal strings and nulls, digest as revision, progress typed absent", async () => {
    const requestedSpec = vi.fn(async () => structuredClone(REQUESTED_SPEC));
    const out = await executor([[AI_NATIVE_RUN_SPEC_READER, new ResearchRunSpecReader({ requestedSpec } as never, MEMBER)]])
      .execute("research.read_run_spec", { run_id: RUN }, context());
    expect(requestedSpec).toHaveBeenCalledWith(SCOPE, RUN);
    expect(receiptOf(out)).toMatchObject({ operation_id: "researchRunRequestedSpecGetV1", complete: true, ref: { run_id: RUN, alpha_id: ALPHA, revision: "9".repeat(64) } });
    const content = JSON.parse(out.content);
    expect(content.requested_spec).toEqual(REQUESTED_SPEC.requested_spec);
    expect(out.content).toContain("\"fee_rate\":\"0.000500000000000000001\"");
    expect(content.requested_spec.slippage_bps).toBeNull();
    expect(content.progress.state).toBe("NOT_AVAILABLE_IN_PROCESS");
  });

  it("list_runs: two cursor pages, complete=false with the continuation, then true on the last page (HF-V11-04)", async () => {
    const list = vi.fn()
      .mockResolvedValueOnce(libraryPage([libraryRow("rrun_a"), libraryRow("rrun_b")], { has_more: true, next_cursor: "cur_page_2" }))
      .mockResolvedValueOnce(libraryPage([libraryRow("rrun_c")], { has_more: false, next_cursor: null, has_previous: true, prev_cursor: "cur_page_1" }));
    const tools = executor([[AI_NATIVE_RUN_LIBRARY_READER, new ResearchRunLibraryReader({ list } as never, MEMBER)]]);
    const first = await tools.execute("research.list_runs", { alpha: [ALPHA], limit: 2 }, context([]));
    const firstReceipt = receiptOf(first);
    expect(firstReceipt).toMatchObject({ complete: false, continuation: "cur_page_2", row_count: 2, truncated: false });
    expect(first.summary).toContain("more pages exist");
    expect(first.summary).toContain("not complete");
    expect(list.mock.calls[0][0]).toEqual(SCOPE);
    expect(list.mock.calls[0][1]).toMatchObject({ workspace_id: "ws_a", alpha: [ALPHA], limit: 2, cursor: null });
    const page1 = JSON.parse(first.content);
    expect(page1.as_of_utc_ms).toBe(1_790_300_000_777);
    expect(page1.items[0].stats[2].value).toBe("45.000000000000000001");
    expect(page1.items[0].stats[0].value).toBeNull();

    const second = await tools.execute("research.list_runs", { alpha: [ALPHA], limit: 2, cursor: firstReceipt.continuation! }, context([]));
    expect(receiptOf(second)).toMatchObject({ complete: true, continuation: null, row_count: 1 });
    expect(list.mock.calls[1][1]).toMatchObject({ cursor: "cur_page_2" });
    expect(second.summary).toContain("last page");
  });

  it("list_runs: the default limit is 10, a cut page is never complete, and an invalid query is not read", async () => {
    const list = vi.fn(async () => libraryPage(Array.from({ length: 30 }, (_, index) => libraryRow(`rrun_${index}`, 900)), { has_more: false, next_cursor: null }));
    const tools = executor([[AI_NATIVE_RUN_LIBRARY_READER, new ResearchRunLibraryReader({ list } as never, MEMBER)]]);
    const out = await tools.execute("research.list_runs", {}, context([]));
    expect((list.mock.calls[0] as unknown[])[1]).toMatchObject({ limit: 10 });
    const content = JSON.parse(out.content);
    expect(out.truncated).toBe(true);
    expect(content.rows_inline).toBeLessThan(30);
    expect(receiptOf(out)).toMatchObject({ complete: false, truncated: true, row_count: 30 });
    expect(out.summary).toContain(`Listed ${content.rows_inline} of 30 rows`);

    const refused = vi.fn();
    const strict = executor([[AI_NATIVE_RUN_LIBRARY_READER, new ResearchRunLibraryReader({ list: refused } as never, MEMBER)]]);
    await expect(strict.execute("research.list_runs", { ids: [RUN], cursor: "cur" }, context([]))).rejects.toMatchObject({ failureCode: "READ_UNAVAILABLE" });
    expect(refused).not.toHaveBeenCalled();
  });

  it("read_evidence_bundle HISTORICAL: C06 cells verbatim (decimals, null, PENDING_SOURCE_CALLBACK), series as facts only", async () => {
    const hub = realHub();
    const series = new Map([["EQUITY_OOS", {
      schema_version: "research.evidence-series.v1", run_id: RUN, revision: hub.revision, etag: null, kind: "EQUITY_OOS",
      availability: { state: "NOT_PUBLISHED", reason_code: "P13_SERIES_NOT_PUBLISHED" },
      source_sample: { source_observation_count: null, emitted_point_count: 0, sampling: null }, values: [],
    }]]);
    const bundle = vi.fn(async () => ({ hub, series, candleOverview: { state: "NOT_PUBLISHED" } }));
    const reader = new ResearchEvidenceBundleReader({ bundle } as never, { evidence: vi.fn() } as never, MEMBER);
    const out = await executor([[AI_NATIVE_EVIDENCE_BUNDLE_READER, reader]]).execute("research.read_evidence_bundle", { run_id: RUN, series_kinds: ["EQUITY_OOS"] }, context());
    expect(bundle).toHaveBeenCalledWith(SCOPE, RUN, ["EQUITY_OOS"], undefined);
    expect(receiptOf(out)).toMatchObject({ operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", ref: { run_id: RUN, lane: "HISTORICAL", revision: hub.revision, etag: hub.etag }, complete: false });
    const content = JSON.parse(out.content);
    expect(content.metrics[0]).toEqual({
      metric_id: "INITIAL_EQUITY", value_decimal: "10000.000000000000000001", unit: "CURRENCY", state: "AVAILABLE", native_reason_code: null,
      evidence_ref: `${RUN}@${hub.revision}#HISTORICAL/metrics/INITIAL_EQUITY`,
    });
    expect(content.metrics[3]).toMatchObject({ value_decimal: null, state: "PENDING_SOURCE_CALLBACK", native_reason_code: "P13_SOURCE_CALLBACK_PENDING" });
    expect(content.oos_performance.metrics[0]).toMatchObject({ metric_id: "OOS_SHARPE", value_decimal: "1.2345678901234567890", unit: "RATIO" });
    expect(content.claims.methodology_claims.state).toBe("NOT_AVAILABLE_IN_PROCESS");
    expect(content.series).toEqual([{ kind: "EQUITY_OOS", availability: { state: "NOT_PUBLISHED", reason_code: "P13_SERIES_NOT_PUBLISHED" }, source_sample: { source_observation_count: null, emitted_point_count: 0, sampling: null }, revision: hub.revision, values: "NOT_INLINED_READ_SERIES_TOOL" }]);
    expect(out.content).not.toContain("enriched_analysis");
    expect(hubMetricCells(hub)).toHaveLength(8);
  });

  it("read_evidence_bundle CURRENT_SOURCE: a separate operation; NOT_APPLICABLE is a typed absence, never an empty read", async () => {
    const notApplicable = { ...NOT_APPLICABLE_SPLIT, lane: { ...NOT_APPLICABLE_SPLIT.lane, operation: "evidence" } };
    const evidence = vi.fn(async () => notApplicable);
    const bundle = vi.fn();
    const reader = new ResearchEvidenceBundleReader({ bundle } as never, { evidence } as never, MEMBER);
    const out = await executor([[AI_NATIVE_EVIDENCE_BUNDLE_READER, reader]]).execute("research.read_evidence_bundle", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    expect(bundle).not.toHaveBeenCalled();
    expect(receiptOf(out)).toMatchObject({
      operation_id: "researchCurrentSourceEvidenceGetV1", ref: { lane: "CURRENT_SOURCE" }, complete: true,
      absence: { code: "RS02_FIXED_PROFILE_HAS_NO_RETAINED_LANE" },
    });
  });

  it("read_split: historical and current-source are separate reads; terminal absence keeps NOT_RETAINED_TERMINAL", async () => {
    const detail = vi.fn(async () => historicalSplit());
    const split = vi.fn()
      .mockResolvedValueOnce({ ...fixture("research-current-source.split.valid.json"), run_id: RUN })
      .mockResolvedValueOnce(TERMINAL_SPLIT)
      .mockResolvedValueOnce(NOT_APPLICABLE_SPLIT);
    const tools = executor([[AI_NATIVE_SPLIT_READER, new ResearchSplitReader({ detail } as never, { split } as never, MEMBER)]]);
    const historical = await tools.execute("research.read_split", { run_id: RUN, lane: "HISTORICAL" }, context());
    expect(receiptOf(historical)).toMatchObject({ operation_id: "researchSplitDetailGetV1", ref: { lane: "HISTORICAL", revision: "p14r1_" + "a".repeat(64) }, complete: true });
    expect(JSON.parse(historical.content).windows.holdout.unlock.state).toBe("NOT_PUBLISHED");
    expect(split).not.toHaveBeenCalled();

    const current = await tools.execute("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    expect(receiptOf(current)).toMatchObject({ operation_id: "researchCurrentSourceSplitGetV1", ref: { lane: "CURRENT_SOURCE" } });
    expect(receiptOf(current).absence).toBeUndefined();
    const terminal = await tools.execute("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    expect(receiptOf(terminal).absence).toEqual({ code: "RS02_TERMINAL_SPLIT_NOT_RETAINED", detail: "no sealed split was retained: effective status FAILED", lane_state: "NOT_RETAINED_TERMINAL" });
    const notApplicable = await tools.execute("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    expect(receiptOf(notApplicable).absence?.code).toBe("RS02_FIXED_PROFILE_HAS_NO_RETAINED_LANE");
    expect(detail).toHaveBeenCalledTimes(1);
  });

  it("read_evidence (NA-05 tool) adds the C06 metrics, OOS cells and the run claim as S2 sections, values verbatim", async () => {
    const hub = realHub();
    const tools = new AiNativeToolExecutor(new ResearchEvidenceReader({ hub: async () => hub } as never, MEMBER));
    const out = await tools.execute("research.read_evidence", { run_id: RUN, sections: ["claims", "oos_performance", "metrics"] }, context());
    const content = JSON.parse(out.content);
    expect(Object.keys(content)).toEqual(["source_kind", "run_id", "workspace_id", "revision", "etag", "claims", "metrics", "oos_performance", "claim"]);
    expect(content.claims).toBe("NOT_READ");
    expect(content.metrics.cells[0].value_decimal).toBe("10000.000000000000000001");
    expect(content.oos_performance.metrics[0].value_decimal).toBe("1.2345678901234567890");
    expect(content.claim).toEqual(hub.claim);
    expect(out.card?.kind).toBe("EVIDENCE");
  });
});

describe("S2-B1 · FIXTURE readers (DX-72, DX-75)", () => {
  it("serve validated contracts fixtures labelled FIXTURE, or a typed FIXTURE_NOT_PUBLISHED absence", async () => {
    const tools = executor([
      [AI_NATIVE_ALPHA_READER, new FixtureAlphaReader()],
      [AI_NATIVE_CAPABILITIES_READER, new FixtureCapabilitiesReader()],
      [AI_NATIVE_RUN_SPEC_READER, new FixtureRunSpecReader()],
      [AI_NATIVE_RUN_LIBRARY_READER, new FixtureRunLibraryReader()],
      [AI_NATIVE_EVIDENCE_BUNDLE_READER, new FixtureEvidenceBundleReader(new FixtureEvidenceReader())],
      [AI_NATIVE_SPLIT_READER, new FixtureSplitReader()],
    ]);
    const alpha = await tools.execute("research.read_alpha", { alpha_id: ALPHA }, context());
    expect(receiptOf(alpha)).toMatchObject({ source_kind: "FIXTURE", complete: true, row_count: 1 });
    expect(JSON.parse(alpha.content).registry_entries[0]).toMatchObject({ alpha_id: ALPHA, alpha_version_id: "av_alpha_demo_0_3_0" });

    const capabilities = await tools.execute("research.read_capabilities", {}, context([]));
    expect(receiptOf(capabilities)).toMatchObject({ source_kind: "FIXTURE", complete: false });

    for (const [name, args] of [
      ["research.read_run_spec", { run_id: RUN }],
      ["research.list_runs", {}],
      ["research.read_evidence_bundle", { run_id: RUN, lane: "CURRENT_SOURCE" }],
      ["research.read_split", { run_id: RUN, lane: "HISTORICAL" }],
    ] as const) {
      const out = await tools.execute(name, args, context());
      expect(receiptOf(out), name).toMatchObject({ source_kind: "FIXTURE", complete: false, absence: { code: "FIXTURE_NOT_PUBLISHED" } });
    }

    const bundle = await tools.execute("research.read_evidence_bundle", { run_id: RUN }, context());
    expect(receiptOf(bundle)).toMatchObject({ source_kind: "FIXTURE", complete: true, ref: { run_id: RUN, lane: "HISTORICAL" } });
    const split = await tools.execute("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }, context());
    expect(receiptOf(split)).toMatchObject({ source_kind: "FIXTURE", complete: true, ref: { run_id: RUN, lane: "CURRENT_SOURCE" } });
    await expect(new FixtureAlphaReader("/nonexistent").read({ ...SCOPE, alphaId: ALPHA, nowUtcMs: NOW })).rejects.toMatchObject({ reason: "UNAVAILABLE" });
  });
});

describe("S2-B1 · error mapping (DX-65 generalised) and membership (DX-68)", () => {
  const splitTools = (fail: unknown) => executor([[AI_NATIVE_SPLIT_READER, new ResearchSplitReader(
    { detail: vi.fn(async () => { throw fail; }) } as never,
    { split: vi.fn(async () => { throw fail; }) } as never,
    MEMBER,
  )]]);

  it("404 and 403 share READ_NOT_READABLE and one neutral message; other Research errors are READ_UNAVAILABLE; anything else is rethrown", async () => {
    const answers = [];
    for (const error of [
      new ResearchSplitError("RESEARCH_SPLIT_NOT_FOUND", "Research run was not found.", 404),
      new ResearchSplitError("RESEARCH_SPLIT_FORBIDDEN", "Research run is not visible to this actor.", 403),
    ]) {
      const rejection = await splitTools(error).execute("research.read_split", { run_id: RUN, lane: "HISTORICAL" }, context()).catch((caught: unknown) => caught);
      expect(rejection).toMatchObject({ outcome: "FAILED", failureCode: "READ_NOT_READABLE", messageSafe: READ_NOT_READABLE_MESSAGE });
      expect(JSON.stringify(rejection)).not.toContain(error.message);
      answers.push((rejection as { messageSafe: string }).messageSafe);
    }
    expect(answers[0]).toBe(answers[1]);
    await expect(splitTools(new ResearchSplitError("RESEARCH_SPLIT_UNAVAILABLE", "x", 503)).execute("research.read_split", { run_id: RUN, lane: "HISTORICAL" }, context()))
      .rejects.toMatchObject({ failureCode: "READ_UNAVAILABLE" });
    const crash = new Error("connection reset");
    await expect(splitTools(crash).execute("research.read_split", { run_id: RUN, lane: "HISTORICAL" }, context())).rejects.toBe(crash);
    const library = executor([[AI_NATIVE_RUN_LIBRARY_READER, new ResearchRunLibraryReader({ list: async () => { throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_UNAVAILABLE", "off", 503); } } as never, MEMBER)]]);
    await expect(library.execute("research.list_runs", {}, context([]))).rejects.toMatchObject({ failureCode: "READ_UNAVAILABLE" });
  });

  it("a 409 lane refusal is READ_LANE_CONFLICT whose receipt carries the lane_state as data (HF-V11-05)", async () => {
    const conflict = new ResearchCurrentSourceError("RESEARCH_CURRENT_SOURCE_CONFLICT", "Retention pending.", 409, { lane_state: "PENDING_RETENTION", effective_status: "RUNNING" });
    const rejection = await splitTools(conflict).execute("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }, context()).catch((caught: unknown) => caught);
    expect(rejection).toBeInstanceOf(ToolReadFailure);
    const failure = rejection as ToolReadFailure;
    expect(failure).toMatchObject({ outcome: "FAILED", failureCode: "READ_LANE_CONFLICT" });
    expect(failure.receipt).toMatchObject({
      operation_id: "researchCurrentSourceSplitGetV1", group: "split_folds", ref: { run_id: RUN, lane: "CURRENT_SOURCE" }, complete: false,
      absence: { code: "RESEARCH_CURRENT_SOURCE_CONFLICT", lane_state: "PENDING_RETENTION" },
    });
    expect(classifyResearchReadError(new ResearchCurrentSourceError("RESEARCH_CURRENT_SOURCE_CONFLICT", "x", 409))?.reason).toBe("UNAVAILABLE");
    expect(classifyResearchReadError(new ResearchEvidenceError("RESEARCH_EVIDENCE_FORBIDDEN", "x", 403))?.reason).toBe("NOT_READABLE");
    expect(classifyResearchReadError(new Error("x"))).toBeNull();
  });

  it("a revoked member reads nothing and is answered like a missing resource", async () => {
    const requestedSpec = vi.fn();
    const tools = executor([[AI_NATIVE_RUN_SPEC_READER, new ResearchRunSpecReader({ requestedSpec } as never, NOT_MEMBER)]]);
    await expect(tools.execute("research.read_run_spec", { run_id: RUN }, context())).rejects.toMatchObject({ failureCode: "READ_NOT_READABLE" });
    expect(requestedSpec).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- gateway path

class FakeClock extends AiNativeClock {
  private t = 1_790_400_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

/** The NA-05 transcript with its one tool call renamed: same ids and sequence, another catalog tool. */
function transcriptCalling(name: string, args: Record<string, unknown>): unknown[] {
  const items = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "transcript_read_evidence.json"), "utf8")) as Record<string, unknown>[];
  return items.map((item) => item.type === "tool.call.completed"
    ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name, arguments: args } }
    : item);
}

async function runThroughGateway(name: string, args: Record<string, unknown>, readers: ToolReaderResolver, pin: AiNativeContextRef[]) {
  const store = new AiNativeMemoryStore();
  store.addMember("ws_a", "usr_a");
  const clock = new FakeClock();
  const fanout = new AiNativeEventsFanout();
  const tools = new AiNativeToolExecutor(null, readers);
  const gateway = new AgentGateway(store, new FixtureBridge({ transcripts: { read_evidence: transcriptCalling(name, args) } }), fanout, clock, tools);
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
  const page = await sessions.activity(user, sessionId, { after_seq: 0, limit: 200 });
  const events = page.body.items as AiNativeEvent[];
  for (const event of events) expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
  const completed = events.find((event) => event.type === "tool.call.completed");
  if (!completed || completed.type !== "tool.call.completed") throw new Error("no tool.call.completed");
  return { store, events, completed: completed.payload };
}

describe("S2-B1 · the receipt rides on tool.call.completed and comes back in Activity (DX-70)", () => {
  it("persists a SUCCEEDED list_runs receipt on the event and in its TOOL_RESULT checkpoint", async () => {
    const list = vi.fn(async () => libraryPage([libraryRow("rrun_a"), libraryRow("rrun_b")], { has_more: true, next_cursor: "cur_page_2" }));
    const readers = resolver([[AI_NATIVE_RUN_LIBRARY_READER, new ResearchRunLibraryReader({ list } as never, MEMBER)]]);
    const { store, events, completed } = await runThroughGateway("research.list_runs", { limit: 2 }, readers, []);
    expect(events.find((event) => event.type === "tool.call.requested")?.payload).toMatchObject({ name: "research.list_runs", summary: "List one page of the Run Library; one page is not all runs" });
    expect(completed).toMatchObject({ name: "research.list_runs", outcome: "SUCCEEDED", failure_code: null, truncated: false });
    expect(completed.card).toMatchObject({ kind: "READ_RECEIPT", operation_id: "researchRunLibraryListV1", complete: false, continuation: "cur_page_2", row_count: 2, source_kind: "REAL" });
    expect(openApiValidator("ai-native-session.openapi.json", "AiNativeEvent").check(events.find((event) => event.type === "tool.call.completed"))).toBe(true);
    const checkpoint = store.state.checkpoints.find((row) => row.kind === "TOOL_RESULT" && row.tool_call_id === "tc_evidence_01");
    expect(checkpoint?.payload.card).toEqual(completed.card);
  });

  it("persists the lane-conflict receipt on a FAILED read_split, so the lane state survives a reload", async () => {
    const conflict = new ResearchCurrentSourceError("RESEARCH_CURRENT_SOURCE_CONFLICT", "Retention pending.", 409, { lane_state: "PENDING_SOURCE", effective_status: "RUNNING" });
    const readers = resolver([[AI_NATIVE_SPLIT_READER, new ResearchSplitReader({ detail: vi.fn() } as never, { split: async () => { throw conflict; } } as never, MEMBER)]]);
    const { completed } = await runThroughGateway("research.read_split", { run_id: RUN, lane: "CURRENT_SOURCE" }, readers, [{ ref_kind: "RUN", ref: RUN }]);
    expect(completed).toMatchObject({ outcome: "FAILED", failure_code: "READ_LANE_CONFLICT" });
    expect(completed.card).toMatchObject({ kind: "READ_RECEIPT", complete: false, absence: { lane_state: "PENDING_SOURCE", code: "RESEARCH_CURRENT_SOURCE_CONFLICT" } });
  });

  it("an unpinned run is DENIED through the gateway without a card or a reader call", async () => {
    const read = vi.fn();
    const { completed } = await runThroughGateway("research.read_run_spec", { run_id: RUN }, resolver([[AI_NATIVE_RUN_SPEC_READER, { kind: "REAL", read }]]), []);
    expect(completed).toMatchObject({ outcome: "DENIED", failure_code: "TOOL_REF_NOT_PINNED" });
    expect(completed).not.toHaveProperty("card");
    expect(read).not.toHaveBeenCalled();
  });
});
