/**
 * S11-C4 · QuantBT readers, consumer fixtures and screen 05 inputs (wave 2).
 *
 * Proves, item by item (no database, no network):
 *  - BR-113: the console page and the window comparison are checked with
 *    consumer schemas that agree key for key with the public contract
 *    (`research-progress.openapi.json` ConsolePage / ConsoleLine,
 *    `research-window-execution.openapi.json` WindowCompare); a body that
 *    breaks the contract is a typed absence, never repaired.
 *  - F5-04 / BR-25, BR-69 / F8-07, BR-77: the consumer fixture index
 *    (`packages/contracts/ai-native/fixtures/consumer-fixtures.manifest.json`)
 *    names, for every FIXTURE read, either a canonical contracts fixture
 *    already in the repository (sha256-pinned, validated against its
 *    component, served verbatim and labelled FIXTURE) or the producer fixture
 *    that is missing, and each absence is proven by a scan; the FIXTURE
 *    readers serve exactly the AVAILABLE entries; a live comparison runs only
 *    when a dev cell is configured (else NOT_RUN, owner C3 / lead).
 *  - BR-34 / F5-30: with the readout on, the snapshot's evidence axis is
 *    derived from the persisted receipts of the scope 05 reads (the pinned
 *    RUN, else the run axis; the lane pin, historical by default), named in
 *    `selected.run_ref / lane / revision` with `axes.evidence_detail`; the
 *    review axis stays the S7 derivation; `lane` on a context patch writes
 *    exactly one lane pin; with the readout off nothing changes and a lane
 *    patch is the strict 400 it was.
 *  - B5-F15-01 (BR-71 for batches): each window set of a batch is checked
 *    once with the person-typed window rules, under `window_sets.<key>`,
 *    whether or not the source facts were read; the node paths no longer
 *    repeat the same window issue once per config.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeMemoryAxisReader } from "../src/ai-native/memory/memory.axis";
import { AiNativeContextPatchRequestSchema, type AiNativeContextRef, type AiNativeToolCard } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { PublicConsoleLineSchema, PublicConsolePageSchema, PublicWindowCompareSchema } from "../src/ai-native/context/readers/public-shapes";
import { AiNativeReadError } from "../src/ai-native/context/readers/receipt";
import { FixtureReleaseCandidateReader } from "../src/ai-native/context/readers/reports";
import { FixtureReplayReader, REPLAY_FIXTURES, ResearchReplayReader } from "../src/ai-native/context/readers/replay";
import { buildBatchNodes, sourceKey } from "../src/ai-native/experiments/batch-compiler";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { normalizeBatchSpec } from "../src/ai-native/experiments/experiments.service";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { ResearchCurrentSourceEvidenceResponseSchema } from "../src/research/current-source.contract";
import { ResearchRunProgressReader } from "../src/ai-native/context/readers/run-progress";
import { openApiValidator } from "./research-rf05-openapi";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
type OpenApiSchema = { type?: string; properties?: Record<string, OpenApiSchema>; required?: string[]; enum?: unknown[]; const?: unknown;
  items?: OpenApiSchema; anyOf?: OpenApiSchema[]; $ref?: string; additionalProperties?: boolean; minItems?: number; maxItems?: number };
const openapi = (name: string) => JSON.parse(readFileSync(resolve(contractsRoot, "openapi", name), "utf8")) as { components: { schemas: Record<string, OpenApiSchema> } };

const MEMBER = { isMember: vi.fn(async () => true) };
const RUN = "rrun_0c40000000000000000000000000c4c4";
const OTHER_RUN = "rrun_0c40000000000000000000000000dddd";
const NOW = 1_790_800_000_000;
const INPUT = { actorUserId: "usr_s11c4", workspaceId: "ws_s11c4", nowUtcMs: NOW };

/** Keys, required keys and closed objects of a zod object against an OpenAPI object schema (one level). */
function sameShape(zodObject: z.AnyZodObject, schema: OpenApiSchema, label: string): void {
  expect(Object.keys(zodObject.shape).sort(), `${label} keys`).toEqual(Object.keys(schema.properties ?? {}).sort());
  const required = Object.entries(zodObject.shape as Record<string, z.ZodTypeAny>).filter(([, value]) => !value.isOptional()).map(([name]) => name).sort();
  expect(required, `${label} required`).toEqual([...(schema.required ?? [])].sort());
  expect(schema.additionalProperties, `${label} closed`).toBe(false);
  expect(zodObject._def.unknownKeys, `${label} strict`).toBe("strict");
}

const consoleLine = (sequence: number) => ({ sequence, occurred_at_utc_ms: NOW - 1_000 + sequence, tone: "INFO", text: `trial ${sequence} done`, trial: sequence, fold: null });
const consolePage = (lines: number[], latest: number) => ({ schema_version: "research.progress-console.v1", run_id: RUN, after_seq: 0, source_latest_sequence: latest,
  retention_floor_sequence: 0, lines: lines.map(consoleLine) });
const comparison = () => ({ schema_version: "research.window-compare.v1", window: "OOS", fold_id: null, basis: "ALL_TIME_FULL_RETAINED_WINDOW",
  alignment: "INDEPENDENT_ACCOUNT_WINDOWS_NOT_FORWARD_FILLED", revision: "a".repeat(64),
  runs: [RUN, OTHER_RUN].map((run_id) => ({ run_id, availability: { state: "AVAILABLE", reason_code: null }, revision: null, descriptor: null, analysis: null })),
  correlation: { state: "NOT_PUBLISHED", reason_code: "WINDOW_COMPARE_SOURCE_NOT_RETAINED", value: null, matched_observation_count: null,
    basis: "EXACT_SHARED_UTC_MS_RETURN_FRACTIONS_NO_FORWARD_FILL" } });

// ======================================================================== BR-113

describe("S11-C4 · BR-113 consumer schemas from the public contracts", () => {
  const progress = openapi("research-progress.openapi.json").components.schemas;
  const windows = openapi("research-window-execution.openapi.json").components.schemas;

  it("the console schemas agree with ConsolePage / ConsoleLine key for key, enums and bounds included", () => {
    sameShape(PublicConsolePageSchema, progress.ConsolePage, "ConsolePage");
    sameShape(PublicConsoleLineSchema, progress.ConsoleLine, "ConsoleLine");
    expect(PublicConsoleLineSchema.shape.tone.options).toEqual(progress.ConsoleLine.properties!.tone.enum);
    expect(progress.ConsolePage.properties!.lines.maxItems).toBe(500);
  });

  it("the window comparison schema agrees with WindowCompare key for key (run item and correlation included)", () => {
    const compare = windows.WindowCompare;
    sameShape(PublicWindowCompareSchema, compare, "WindowCompare");
    const runSchema = PublicWindowCompareSchema.shape.runs.element as z.AnyZodObject;
    sameShape(runSchema, compare.properties!.runs.items!, "WindowCompare.runs[]");
    sameShape(PublicWindowCompareSchema.shape.correlation, compare.properties!.correlation, "WindowCompare.correlation");
    expect(PublicWindowCompareSchema.shape.window.options).toEqual(compare.properties!.window.enum);
  });

  it("zod and the OpenAPI document give one verdict on valid bodies and on contract breaks", () => {
    const consoleDoc = openApiValidator("research-progress.openapi.json", "ConsolePage");
    const compareDoc = openApiValidator("research-window-execution.openapi.json", "WindowCompare");
    const cases: Array<[string, unknown, boolean]> = [
      ["console page", consolePage([1, 2], 2), true],
      ["console line without tone", { ...consolePage([1], 1), lines: [{ ...consoleLine(1), tone: undefined }] }, false],
      ["console line with an extra key", { ...consolePage([1], 1), lines: [{ ...consoleLine(1), raw: "x" }] }, false],
      ["console text empty", { ...consolePage([1], 1), lines: [{ ...consoleLine(1), text: "" }] }, false],
    ];
    for (const [label, body, ok] of cases) {
      expect(PublicConsolePageSchema.safeParse(JSON.parse(JSON.stringify(body))).success, label).toBe(ok);
      expect(consoleDoc.check(JSON.parse(JSON.stringify(body))), label).toBe(ok);
    }
    const compareCases: Array<[string, unknown, boolean]> = [
      ["comparison", comparison(), true],
      ["revision with a prefix", { ...comparison(), revision: `sha256:${"a".repeat(64)}` }, false],
      ["one run", { ...comparison(), runs: comparison().runs.slice(0, 1) }, false],
      ["correlation value not a decimal", { ...comparison(), correlation: { ...comparison().correlation, value: "1e3" } }, false],
    ];
    for (const [label, body, ok] of compareCases) {
      expect(PublicWindowCompareSchema.safeParse(body).success, label).toBe(ok);
      expect(compareDoc.check(body), label).toBe(ok);
    }
  });

  it("the readers answer a contract break as a typed absence (UNAVAILABLE) and pass a valid body through verbatim", async () => {
    const consoleRead = vi.fn(async () => consolePage([1, 2, 3], 3));
    const progressReader = new ResearchRunProgressReader({ console: consoleRead } as never, {} as never, MEMBER);
    const read = await progressReader.read({ ...INPUT, runId: RUN, view: "CONSOLE", query: {} });
    expect(read.receipt).toMatchObject({ operation_id: "researchProgressConsoleGetV1", complete: true, row_count: 3 });
    consoleRead.mockResolvedValueOnce({ ...consolePage([1], 1), lines: [{ sequence: 1, text: "no tone, no time" }] } as never);
    await expect(progressReader.read({ ...INPUT, runId: RUN, view: "CONSOLE", query: {} })).rejects.toBeInstanceOf(AiNativeReadError);
    const compare = vi.fn(async () => comparison());
    const replayReader = new ResearchReplayReader({} as never, {} as never, { read: vi.fn(), compare } as never, MEMBER);
    const page = await replayReader.read({ ...INPUT, runId: RUN, view: "WINDOW_COMPARE", query: { other_run_id: OTHER_RUN, window: "OOS" } });
    expect(page.receipt).toMatchObject({ operation_id: "researchWindowCompareGetV1" });
    compare.mockResolvedValueOnce({ ...comparison(), revision: `sha256:${"a".repeat(64)}` });
    await expect(replayReader.read({ ...INPUT, runId: RUN, view: "WINDOW_COMPARE", query: { other_run_id: OTHER_RUN, window: "OOS" } }))
      .rejects.toBeInstanceOf(AiNativeReadError);
  });
});

// ======================================================================== F5-04 / BR-25 / BR-69 / BR-77

interface ManifestEntry {
  id: string;
  gaps: string[];
  state: "AVAILABLE" | "NOT_PUBLISHED";
  consumer: string;
  operation_id: string;
  contract?: { openapi: string; component: string; schema_version: string; row_kind: string | null };
  source?: { path: string; pointer: string; sha256: string; synthetic: boolean; run_binding: "REBOUND_TO_PINNED_RUN" | "OWN_RUN_ONLY"; bound_run_id: string | null };
  missing?: string;
  proof?: { kind: "OPENAPI" | "ZOD" | "ROW_KIND" | "ADMITTING_PREFLIGHT" | "NONE"; openapi?: string; component?: string; schema?: string; row_kind?: string;
    schema_version?: string; reason?: string };
}
const MANIFEST = JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/fixtures/consumer-fixtures.manifest.json"), "utf8")) as {
  schema_version: string; label: string; captured_on: string; entries: ManifestEntry[];
};
const FIXTURE_DIR = resolve(contractsRoot, "fixtures");
const pointerOf = (raw: unknown, pointer: string): unknown => pointer.split("/").slice(1).reduce((value, part) => (value as Record<string, unknown>)[part], raw);
/** Every candidate body of the canonical fixture directory: each file whole, each top-level member, each array element. */
function canonicalCandidates(): Array<{ file: string; body: unknown }> {
  const out: Array<{ file: string; body: unknown }> = [];
  for (const file of readdirSync(FIXTURE_DIR).filter((name) => name.startsWith("research-") && name.endsWith(".json"))) {
    const raw = JSON.parse(readFileSync(resolve(FIXTURE_DIR, file), "utf8")) as unknown;
    out.push({ file, body: raw });
    const members = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw as Record<string, unknown>) : [];
    for (const member of members) if (member && typeof member === "object") out.push({ file, body: member });
  }
  return out;
}
const rowKinds = (body: unknown) => [...new Set(((body as { rows?: Array<{ kind: string }> }).rows ?? []).map((row) => row.kind))];

describe("S11-C4 · F5-04 / BR-25 / BR-69 / BR-77 consumer fixtures with provenance", () => {
  it("the index is labelled FIXTURE, dated, and covers every FIXTURE absence the readers and the FIXTURE runtime name", () => {
    expect([MANIFEST.schema_version, MANIFEST.label, MANIFEST.captured_on]).toEqual(["ai_native.consumer_fixtures.v1", "FIXTURE", "2026-10-25"]);
    const ids = MANIFEST.entries.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const gap of ["BR-25", "F5-04", "BR-69", "F8-07", "BR-77"]) expect(MANIFEST.entries.some((entry) => entry.gaps.includes(gap)), gap).toBe(true);
    for (const entry of MANIFEST.entries) {
      expect(entry.operation_id, entry.id).toMatch(/^research[A-Za-z0-9]+V[0-9]+$/);
      if (entry.state === "AVAILABLE") expect(entry.contract && entry.source, entry.id).toBeTruthy();
      else expect(entry.missing && entry.proof, entry.id).toBeTruthy();
    }
  });

  it("every AVAILABLE source exists, matches its sha256 byte for byte and validates its public component and row kind", () => {
    for (const entry of MANIFEST.entries.filter((row) => row.state === "AVAILABLE")) {
      const bytes = readFileSync(resolve(contractsRoot, entry.source!.path));
      expect(createHash("sha256").update(bytes).digest("hex"), entry.id).toBe(entry.source!.sha256);
      const body = pointerOf(JSON.parse(bytes.toString("utf8")), entry.source!.pointer);
      openApiValidator(entry.contract!.openapi, entry.contract!.component).assert(body);
      expect((body as { schema_version: string }).schema_version, entry.id).toBe(entry.contract!.schema_version);
      if (entry.contract!.row_kind) expect(rowKinds(body), entry.id).toEqual([entry.contract!.row_kind]);
      if (entry.source!.run_binding === "OWN_RUN_ONLY") expect((body as { run_id: string }).run_id, entry.id).toBe(entry.source!.bound_run_id);
    }
  });

  it("every NOT_PUBLISHED absence holds: no canonical fixture validates the missing body (the scan is the proof)", () => {
    const candidates = canonicalCandidates();
    const zods: Record<string, z.ZodTypeAny> = { ResearchCurrentSourceEvidenceResponseSchema };
    for (const entry of MANIFEST.entries.filter((row) => row.state === "NOT_PUBLISHED")) {
      const proof = entry.proof!;
      if (proof.kind === "NONE") {
        expect(proof.reason, entry.id).toBeTruthy();
        continue;
      }
      const validator = proof.kind === "OPENAPI" || proof.kind === "ROW_KIND" ? openApiValidator(proof.openapi!, proof.component!) : null;
      const matches = candidates.filter(({ body }) => {
        if (proof.kind === "ZOD") return zods[proof.schema!]!.safeParse(body).success;
        if (proof.kind === "ADMITTING_PREFLIGHT") {
          const preflight = body as { schema_version?: unknown; may_create_run?: unknown };
          return preflight.schema_version === proof.schema_version && preflight.may_create_run === true;
        }
        if (!validator!.check(body)) return false;
        return proof.kind === "ROW_KIND" ? rowKinds(body).includes(proof.row_kind!) : true;
      });
      expect(matches.map((match) => match.file), entry.id).toEqual([]);
    }
  });

  it("the FIXTURE readers serve exactly the AVAILABLE entries: analytics rows for analytics, observation rows for observations, the pack for its own run only", async () => {
    const entry = (id: string) => MANIFEST.entries.find((row) => row.id === id)!;
    expect(`fixtures/${REPLAY_FIXTURES.WINDOW_ANALYTICS}`).toBe(entry("window-analytics").source!.path);
    expect(`fixtures/${REPLAY_FIXTURES.WINDOW_OBSERVATIONS}`).toBe(entry("window-observations").source!.path);
    expect(REPLAY_FIXTURES.WINDOW_EXECUTION).toBe("");
    const replay = new FixtureReplayReader();
    for (const [view, kind] of [["WINDOW_ANALYTICS", "ANALYTICS"], ["WINDOW_OBSERVATIONS", "OBSERVATION"]] as const) {
      const page = await replay.read({ ...INPUT, runId: RUN, view, query: {} });
      expect(page.receipt, view).toMatchObject({ source_kind: "FIXTURE", ref: { run_id: RUN } });
      expect(page.receipt.absence ?? null, view).toBeNull();
      expect(rowKinds(page.data.body), view).toEqual([kind]);
    }
    const execution = await replay.read({ ...INPUT, runId: RUN, view: "WINDOW_EXECUTION", query: {} });
    expect(execution.receipt.absence?.code).toBe("NOT_AVAILABLE_IN_FIXTURE");
    const candidates = new FixtureReleaseCandidateReader();
    const own = entry("release-candidate-pack").source!.bound_run_id!;
    const pack = await candidates.read({ ...INPUT, runId: own, view: "PACK", query: {} } as never);
    expect(pack.receipt).toMatchObject({ source_kind: "FIXTURE", operation_id: "researchReleaseCandidatePackGetV1" });
    expect(pack.receipt.absence ?? null).toBeNull();
    expect((pack.data.body as { pack_digest: string }).pack_digest)
      .toBe((pointerOf(JSON.parse(readFileSync(resolve(contractsRoot, "fixtures/research-release-candidate.consumer.fixtures.json"), "utf8")), "/pack") as { pack_digest: string }).pack_digest);
    const other = await candidates.read({ ...INPUT, runId: RUN, view: "PACK", query: {} } as never);
    expect(other.receipt.absence?.code).toBe("NOT_AVAILABLE_IN_FIXTURE");
  });

  /*
   * Live comparison (NOT_RUN unless a dev cell is configured; owner C3 / lead on the cell): the same operation read on the cell must
   * validate the same public component and carry the same schema_version and top-level keys as the canonical fixture. Configure with
   * AI_NATIVE_LIVE_CELL_URL (origin), AI_NATIVE_LIVE_CELL_COOKIE (an authenticated Portal session cookie header, supplied by the operator),
   * AI_NATIVE_LIVE_CELL_WORKSPACE_ID and AI_NATIVE_LIVE_CELL_RUN_ID (a completed run of that workspace).
   */
  const cell = process.env.AI_NATIVE_LIVE_CELL_URL && process.env.AI_NATIVE_LIVE_CELL_COOKIE && process.env.AI_NATIVE_LIVE_CELL_WORKSPACE_ID && process.env.AI_NATIVE_LIVE_CELL_RUN_ID
    ? { url: process.env.AI_NATIVE_LIVE_CELL_URL, cookie: process.env.AI_NATIVE_LIVE_CELL_COOKIE, workspace: process.env.AI_NATIVE_LIVE_CELL_WORKSPACE_ID,
      run: process.env.AI_NATIVE_LIVE_CELL_RUN_ID }
    : null;
  it.skipIf(cell === null)("live comparison on a configured dev cell: window analytics and observations match their fixture's shape (NOT_RUN without a cell)", async () => {
    for (const [id, path] of [["window-analytics", "windows/analytics"], ["window-observations", "windows/observations"]] as const) {
      const entry = MANIFEST.entries.find((row) => row.id === id)!;
      const fixture = pointerOf(JSON.parse(readFileSync(resolve(contractsRoot, entry.source!.path), "utf8")), entry.source!.pointer) as Record<string, unknown>;
      const response = await fetch(`${cell!.url}/api/v1/quantbt/runs/${encodeURIComponent(cell!.run)}/${path}?workspace_id=${encodeURIComponent(cell!.workspace)}&window=HOLDOUT`,
        { headers: { cookie: cell!.cookie, accept: "application/json" } });
      expect(response.status, id).toBe(200);
      const live = await response.json() as Record<string, unknown>;
      openApiValidator(entry.contract!.openapi, entry.contract!.component).assert(live);
      expect([live.schema_version, Object.keys(live).sort()], id).toEqual([fixture.schema_version, Object.keys(fixture).sort()]);
    }
  });
});

// ======================================================================== B5-F15-01 batch windows

describe("S11-C4 · B5-F15-01 batch window sets follow the BR-71 rules once per set", () => {
  const ALPHA = { alpha_id: "a_s11c4_imported", alpha_version_id: "av_s11c4_imported_1_0_0" };
  const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
  const interval = (start: string, end: string) => ({ start, end_exclusive: end });
  const good = (key: string, month: string) => ({ window_key: key, windows: { is: interval(`2026-${month}-01T00:00:00Z`, `2026-${month}-08T00:00:00Z`),
    oos: interval(`2026-${month}-08T00:00:00Z`, `2026-${month}-15T00:00:00Z`), holdout: interval(`2026-${month}-15T00:00:00Z`, `2026-${month}-17T00:00:00Z`) } });
  const facts: CompileFacts = {
    source: { kind: "REGISTERED", ...ALPHA, built_in: false },
    setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
      engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
      execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
      protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
    parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
  };
  const spec = (windowSets: unknown[]) => normalizeBatchSpec({
    kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
    configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "RSI 9" }],
    window_sets: windowSets, baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null,
  } as unknown as x.AiNativeBatchSpecInput, 9);
  const build = (windowSets: unknown[], withFacts = true) => buildBatchNodes({ spec: spec(windowSets),
    factsBySource: new Map(withFacts ? [[sourceKey(source), facts]] : []), experimentId: "ex_s11c4", planRevisionId: "pl_s11c4" });

  it("a bad window set is named once under window_sets.<key> with its BR-71 code; its nodes do not build; good sets build", () => {
    const zoneless = { window_key: "w2", windows: { ...good("w2", "04").windows, is: interval("2026-04-01T00:00:00", "2026-04-08T00:00:00Z") } };
    const overlap = { window_key: "w3", windows: { ...good("w3", "02").windows, oos: interval("2026-02-07T00:00:00Z", "2026-02-15T00:00:00Z") } };
    const built = build([good("w1", "06"), zoneless, overlap]);
    const windowRows = built.missing.filter((row) => row.reason_code.startsWith("PROBE_WINDOW"));
    expect(windowRows).toEqual([
      { field_path: ["window_sets", "w2", "windows", "is", "start"], reason_code: "PROBE_WINDOW_FORMAT_INVALID" },
      { field_path: ["window_sets", "w3", "windows", "oos", "start"], reason_code: "PROBE_WINDOWS_ORDER_INVALID" },
    ]);
    expect(built.nodes.map((node) => node.node_key).sort()).toEqual(["a.w1", "b.w1"]);
  });

  it("window sets are checked even when the source facts were not read (the issue is the person's, not the source's)", () => {
    const span = { window_key: "w9", windows: { is: interval("1900-01-01", "1900-02-01"), oos: interval("1900-02-01", "1900-03-01"), holdout: interval("1900-03-01", "2026-01-01") } };
    const built = build([span], false);
    expect(built.missing).toContainEqual({ field_path: ["window_sets", "w9", "windows"], reason_code: "PROBE_WINDOWS_SPAN_EXCEEDED" });
    expect(built.missing).toContainEqual({ field_path: ["configs", "a", "source"], reason_code: "SOURCE_FACTS_NOT_READ" });
  });
});

// ======================================================================== BR-34 / F5-30

describe("S11-C4 · BR-34 / F5-30 screen 05 inputs: evidence axis from the persisted receipts, lane on the context patch", () => {
  const WS5 = "ws_s11c4_05";
  const USER5 = "usr_s11c4_05";
  const REVISION = `p13r1_${"e".repeat(64)}`;
  const memoryAxis = (review = "WAITING_EVIDENCE"): AiNativeMemoryAxisReader => ({ read: async () => ({ axes: { review: review as never }, actions: [] }) });
  const readoutOn = { FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_READOUT: "true" } as never;
  function world(options: { memory?: AiNativeMemoryAxisReader | null; config?: unknown } = {}) {
    const store = new AiNativeMemoryStore();
    store.addMember(WS5, USER5);
    const clock = new AiNativeClock();
    const service = new AiNativeSessionService(store, new AiNativeEventsFanout(), clock, undefined, null, null, null, null,
      options.memory === undefined ? memoryAxis() : options.memory, (options.config ?? readoutOn) as never);
    return { store, clock, service };
  }
  type W = ReturnType<typeof world>;
  const actor = { actorUserId: USER5 };
  async function session(w: W, pins: AiNativeContextRef[] = []) {
    const created = await w.service.create(actor, { workspace_id: WS5, mode: "ASK", idempotency_key: `s11c4-05-${Math.random().toString(36).slice(2, 12)}`,
      ...(pins.length > 0 ? { initial_context: { refs: pins } } : {}) } as never, WS5);
    return created.session.session_id;
  }
  async function persist(w: W, sessionId: string, card: AiNativeToolCard) {
    await w.store.withActor({ actorUserId: USER5 }, "write", (tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
      payload: { tool_call_id: `tc_${newAiNativeId("tsk").slice(4)}`, outcome: "SUCCEEDED", summary: "evidence read", card } }], w.clock.now()));
  }
  const receipt = (lane: "HISTORICAL" | "CURRENT_SOURCE", over: Record<string, unknown> = {}): AiNativeToolCard => ({
    kind: "READ_RECEIPT", operation_id: lane === "HISTORICAL" ? "researchEvidenceHubGetV1" : "researchCurrentSourceEvidenceGetV1", group: "evidence_claims", source_kind: "REAL",
    ref: { run_id: RUN, ...(lane === "CURRENT_SOURCE" ? { lane } : {}), revision: REVISION }, read_at_utc_ms: NOW, complete: true, continuation: null, truncated: false, ...over,
  } as AiNativeToolCard);
  const snap = async (w: W, sessionId: string) => (await w.service.snapshot(actor, sessionId, null)).body;
  const runPin = { ref_kind: "RUN" as const, ref: RUN };

  it("no run in scope: the axis and the selection stay as the experiments axis left them (UNBOUND, nothing selected)", async () => {
    const w = world();
    const body = await snap(w, await session(w));
    expect(body.axes.evidence).toBe("UNBOUND");
    expect(body.selected).toMatchObject({ run_ref: null, lane: null, revision: null });
    expect(body.axes.evidence_detail).toBeUndefined();
  });

  it("a pinned run with nothing read is NOT_OBSERVED for the historical lane, named in selected; the review axis stays the S7 one", async () => {
    const w = world({ memory: memoryAxis("WAITING_EVIDENCE") });
    const body = await snap(w, await session(w, [runPin]));
    expect([body.axes.evidence, body.axes.review]).toEqual(["NOT_OBSERVED", "WAITING_EVIDENCE"]);
    expect(body.selected).toMatchObject({ run_ref: RUN, lane: "HISTORICAL", revision: null });
    expect(body.axes.evidence_detail).toBeUndefined();
  });

  it("a persisted evidence receipt sets the axis for its run and lane only; an absence with a lane state is UNAVAILABLE_IN_LANE", async () => {
    const w = world();
    const sessionId = await session(w, [runPin]);
    await persist(w, sessionId, receipt("HISTORICAL"));
    let body = await snap(w, sessionId);
    expect(body.axes.evidence).toBe("AVAILABLE");
    expect(body.selected).toMatchObject({ run_ref: RUN, lane: "HISTORICAL", revision: REVISION });
    expect(body.axes.evidence_detail).toEqual({ source: "READ_RECEIPT", read_at_utc_ms: NOW, code: null, lane_state: null });
    const rev = body.context.revision;
    await w.service.patchContext(actor, sessionId, { expected_revision: rev, lane: "CURRENT_SOURCE" } as never);
    body = await snap(w, sessionId);
    expect([body.axes.evidence, body.selected.lane]).toEqual(["NOT_OBSERVED", "CURRENT_SOURCE"]);
    await persist(w, sessionId, receipt("CURRENT_SOURCE", { complete: true, absence: { code: "CURRENT_SOURCE_LANE_CONFLICT", detail: "lane refused", lane_state: "PENDING_RETENTION" } }));
    body = await snap(w, sessionId);
    expect(body.axes.evidence).toBe("UNAVAILABLE_IN_LANE");
    expect(body.axes.evidence_detail).toMatchObject({ code: "CURRENT_SOURCE_LANE_CONFLICT", lane_state: "PENDING_RETENTION" });
  });

  it("the later read wins: a newer EVIDENCE card that is pending turns AVAILABLE into PENDING; a cut receipt is PARTIAL", async () => {
    const w = world();
    const sessionId = await session(w, [runPin]);
    await persist(w, sessionId, receipt("HISTORICAL", { complete: false, truncated: true }));
    expect((await snap(w, sessionId)).axes.evidence).toBe("PARTIAL");
    await persist(w, sessionId, { kind: "EVIDENCE", source_kind: "REAL", run_id: RUN, workspace_id: WS5, revision: null, etag: null, readiness: "NOT_READY",
      availability: { state: "PENDING_SOURCE_CALLBACK", reason_code: "PENDING_RUN_EVIDENCE" }, as_of_utc_ms: NOW, read_at_utc_ms: NOW + 1,
      data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null }, claims: "NOT_READ", open_path: `/research/quantbt/runs/${RUN}/evidence` } as never);
    const body = await snap(w, sessionId);
    expect(body.axes.evidence).toBe("PENDING");
    expect(body.axes.evidence_detail).toMatchObject({ source: "EVIDENCE_CARD", code: "PENDING_RUN_EVIDENCE" });
  });

  it("lane on the context patch writes exactly one UI_SELECTION lane pin; historical removes it; the same lane twice is no new revision", async () => {
    const w = world();
    const sessionId = await session(w, [runPin]);
    const start = (await snap(w, sessionId)).context.revision;
    const current = await w.service.patchContext(actor, sessionId, { expected_revision: start, lane: "CURRENT_SOURCE" } as never);
    expect(current.pinned_refs.filter((ref) => ref.ref_kind === "UI_SELECTION")).toEqual([{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }]);
    const again = await w.service.patchContext(actor, sessionId, { expected_revision: current.context_revision, lane: "CURRENT_SOURCE" } as never);
    expect(again.context_revision).toBe(current.context_revision);
    const back = await w.service.patchContext(actor, sessionId, { expected_revision: current.context_revision, lane: "HISTORICAL" } as never);
    expect(back.pinned_refs.some((ref) => ref.ref_kind === "UI_SELECTION")).toBe(false);
    expect(back.pinned_refs).toContainEqual(runPin);
    expect(AiNativeContextPatchRequestSchema.safeParse({ expected_revision: 1, lane: "CURRENT_SOURCE" }).success).toBe(true);
    expect(AiNativeContextPatchRequestSchema.safeParse({ expected_revision: 1, lane: "CURRENT_SOURCE", pin: [{ ref_kind: "UI_SELECTION", ref: "lane:HISTORICAL" }] }).success).toBe(false);
    expect(AiNativeContextPatchRequestSchema.safeParse({ expected_revision: 1, lane: "SOMEWHERE" }).success).toBe(false);
  });

  it("readout off: the snapshot is the S10 one (evidence UNBOUND, nothing selected) and a lane patch is the strict 400", async () => {
    const w = world({ memory: null, config: { FEATURE_AI_NATIVE_CONTEXT_V1: "false", FEATURE_AI_NATIVE_READOUT: "false" } });
    const sessionId = await session(w, [runPin]);
    await persist(w, sessionId, receipt("HISTORICAL"));
    const body = await snap(w, sessionId);
    expect([body.axes.evidence, body.selected.run_ref, body.selected.lane, body.selected.revision]).toEqual(["UNBOUND", null, null, null]);
    expect(body.axes.evidence_detail).toBeUndefined();
    const refused = await w.service.patchContext(actor, sessionId, { expected_revision: body.context.revision, lane: "CURRENT_SOURCE" } as never)
      .then(() => null, (error: unknown) => error) as AiNativeError;
    expect([refused.code, refused.status]).toEqual(["AI_NATIVE_CONTEXT_INVALID", 400]);
  });
});
