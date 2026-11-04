/**
 * A3 U-R5 · bounded dataset bars, without a network or a database.
 *
 * Proves: the `research.dataset-bars.v1` client refuses an oversized, drifted,
 * mixed-up or self-inconsistent answer and maps the adapter's refusals to typed
 * statuses (timeout = 503); the AI Native market context resolves DATASET on
 * the agent path through the person resolver and pins the source revision;
 * pages and scans serve the dataset's bars with gaps listed (never filled), the
 * unclosed tail named, warmup apart and a read receipt; candle analysis jobs,
 * episode / counterexample scans and the causal cutoff run on DATASET
 * bindings; and the negative cases (foreign workspace, a reader who left,
 * invalid range, too-large request, changed revision, legacy binding without
 * a pin, stale index, missing bars, worker timeout) are each typed.
 *
 * The series below is SYNTHETIC (unit test only, labelled): hourly bars from
 * 2026-07-01T00:00Z with a known missing slot. The real reader is proven on
 * the cell (real specs in e2e/ai-native/real, A3-A).
 */

import { createHash } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { AiNativeAnalysisJob } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport, AiNativeDatasetBarsPort, AiNativeDatasetMetadataPort } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService, DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import * as contract from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { PortalUser } from "../src/domain";
import { ResearchDatasetBarsClient, ResearchDatasetBarsError } from "../src/research/dataset-bars.client";
import { ResearchDatasetBarsSchema, type ResearchDatasetBars, type ResearchDatasetBarsQuery } from "../src/research/dataset-bars.contract";
import { testConfig } from "./harness";

const WS = "ws_bars_a";
const OTHER_WS = "ws_bars_b";
const USER = "usr_bars_a";
const OUTSIDER = "usr_bars_b";
const H = 3_600_000;
const BASE = Date.UTC(2026, 6, 1);
const START = BASE + 24 * H;
const END = BASE + 72 * H;
const MISSING = new Set([BASE + 30 * H]);
const DIGEST = `sha256:${"a".repeat(64)}`;
const PREDICATE = { feature: "body_ratio", op: ">", value: "0.1" } as const;
let keys = 0;
const key = (prefix: string) => `${prefix}-${(keys += 1).toString(36).padStart(8, "0")}`;

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${sortedJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** SYNTHETIC: the document the portal-api adapter publishes for one query (same rules as research_dataset_bars.py). */
function synthetic(query: ResearchDatasetBarsQuery, options: { digest?: string; asOf?: number; missing?: Set<number> } = {}): ResearchDatasetBars {
  const step = H;
  const asOf = options.asOf ?? BASE + 1_000 * H;
  const missing = options.missing ?? MISSING;
  const warmupStart = query.start_utc_ms - query.warmup_bars * step;
  const viewportEnd = Math.min(query.end_exclusive_utc_ms, query.start_utc_ms + query.max_bars * step);
  const closedEnd = Math.min(viewportEnd, Math.floor(asOf / step) * step);
  const bar = (t: number) => {
    const i = (t - BASE) / step;
    const open = 100 + (i % 7), close = 100 + ((i * 3) % 11);
    return { t_open_utc_ms: t, open: `${open}.5`, high: `${Math.max(open, close) + 1}`, low: `${Math.min(open, close) - 1}`, close: `${close}`, volume: `${i}.25` };
  };
  const section = (from: number, to: number) => {
    const bars = [];
    const gaps: Array<{ start_inclusive_utc_ms: number; end_exclusive_utc_ms: number; missing_bars: number }> = [];
    for (let t = from; t < to; t += step) {
      if (!missing.has(t)) { bars.push(bar(t)); continue; }
      const last = gaps.at(-1);
      if (last && last.end_exclusive_utc_ms === t) { last.end_exclusive_utc_ms += step; last.missing_bars += 1; }
      else gaps.push({ start_inclusive_utc_ms: t, end_exclusive_utc_ms: t + step, missing_bars: 1 });
    }
    return { bars, gaps };
  };
  const warmup = section(warmupStart, Math.min(query.start_utc_ms, closedEnd));
  const viewport = section(query.start_utc_ms, closedEnd);
  const truncated = viewportEnd < query.end_exclusive_utc_ms;
  return ResearchDatasetBarsSchema.parse({
    schema_version: "research.dataset-bars.v1", dataset_id: query.dataset_id, symbol: query.symbol, timeframe: query.timeframe, interval_ms: step,
    clock: { basis: "UTC_FIXED_INTERVAL_OPEN_TIME_V1", interval_convention: "OPEN_TIME_HALF_OPEN_V1", closed_bar_policy: "INTERVAL_END_AT_OR_BEFORE_AS_OF_V1", as_of_utc_ms: asOf },
    source: { source_digest: options.digest ?? DIGEST, dataset_release_id: "binance_perpetual_spot_quarterly", reader_version: "0.1.0rc3" },
    units: { state: "NOT_PUBLISHED", reason_code: "HMD_READER_UNITS_NOT_PUBLISHED", value_encoding: "FLOAT64_SHORTEST_DECIMAL_V1" },
    warmup: { start_utc_ms: warmupStart, end_exclusive_utc_ms: query.start_utc_ms, requested_bars: query.warmup_bars, ...warmup },
    viewport: { start_utc_ms: query.start_utc_ms, end_exclusive_utc_ms: viewportEnd, ...viewport, truncated, next_start_utc_ms: truncated ? viewportEnd : null,
      unclosed_from_utc_ms: closedEnd < viewportEnd ? closedEnd : null },
    reason_code: viewport.bars.length === 0 ? "DATASET_BARS_NONE_IN_WINDOW" : null,
    content_digest: `sha256:${createHash("sha256").update(sortedJson([warmup.bars, viewport.bars])).digest("hex")}`,
  });
}

function person(userId: string, patch: Partial<PortalUser> = {}): PortalUser {
  return { userId, username: userId, displayName: userId, role: "USER", status: "ACTIVE", mustChangePassword: false, failedLoginCount: 0,
    lockedUntil: null, sessionVersion: 1, createdAt: new Date(0), updatedAt: new Date(0), disabledAt: null, ...patch } as PortalUser;
}

class DatasetPort implements AiNativeDatasetBarsPort {
  readonly queries: ResearchDatasetBarsQuery[] = [];
  readonly users: string[] = [];
  digest = DIGEST;
  asOf: number | undefined;
  failure: ResearchDatasetBarsError | null = null;
  async read(user: PortalUser, query: ResearchDatasetBarsQuery): Promise<ResearchDatasetBars> {
    this.queries.push(query);
    this.users.push(user.userId);
    if (this.failure) throw this.failure;
    if (query.expected_source_digest !== null && query.expected_source_digest !== this.digest) {
      throw new ResearchDatasetBarsError("DATASET_BARS_SOURCE_REVISION_CHANGED", 409, "changed");
    }
    return synthetic(query, { digest: this.digest, asOf: this.asOf });
  }
}

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean { return true; }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> { this.jobs.push(job); }
}

function harness(options: { metadata?: Partial<Awaited<ReturnType<AiNativeDatasetMetadataPort["metadata"]>>>; people?: boolean } = {}) {
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_ARTIFACT_ROOT: "" });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  for (const [ws, user] of [[WS, USER], [OTHER_WS, OUTSIDER]] as const) { sessions.addMember(ws, user); store.addMember(ws, user); }
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const port = new DatasetPort();
  const metadataCalls: Array<{ user: string; query: Record<string, string | number> }> = [];
  const metadata: AiNativeDatasetMetadataPort = {
    async metadata(user, query) {
      metadataCalls.push({ user: user.userId, query });
      return { dataset_id: String(query.dataset_id), symbol: String(query.symbol), timeframe: String(query.timeframe), start_utc_ms: Number(query.start_utc_ms),
        end_exclusive_utc_ms: Number(query.end_exclusive_utc_ms), availability: "AVAILABLE", reason_code: null,
        bars: (Number(query.end_exclusive_utc_ms) - Number(query.start_utc_ms)) / H - 1, first_bar_utc_ms: Number(query.start_utc_ms),
        last_bar_utc_ms: Number(query.end_exclusive_utc_ms) - H, catalog_revision: "c".repeat(64), ...options.metadata };
    },
  };
  const gone = new Set<string>();
  const people = options.people === false ? null : { resolve: async (id: string) => gone.has(id) ? person(id, { status: "DISABLED" as never }) : person(id) };
  const venue = { candles: async () => { throw new Error("no venue in this test"); } };
  const market = new AiNativeMarketContextService(store, clock, cfg, venue, metadata, port, people);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup);
  const transport = new RecordingTransport();
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const actor = { actorUserId: USER, workspaceId: WS };
  const bind = async (patch: Partial<contract.AiNativeMarketResolveRequest> = {}, as = actor) => (await market.resolve(as, {
    source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h",
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key("bind"), ...patch }, null)).binding;
  const session = async () => {
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    return created.session.session_id;
  };
  return { cfg, store, market, service, outbox, transport, port, metadataCalls, gone, actor, bind, session };
}

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  try { await promise; } catch (error) { if (error instanceof AiNativeError) return error; throw error; }
  throw new Error("expected a typed refusal");
}

const QUERY: ResearchDatasetBarsQuery = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", start_utc_ms: START,
  end_exclusive_utc_ms: END, warmup_bars: 2, max_bars: 2048, expected_source_digest: DIGEST };

// ------------------------------------------------------------------ client

describe("A3 U-R5 · research.dataset-bars.v1 client", () => {
  afterEach(() => vi.unstubAllGlobals());
  const client = (overrides: Record<string, string> = {}) => new ResearchDatasetBarsClient(testConfig({
    INTERNAL_PRINCIPAL_SECRET: "a3-test-private-principal-secret-0123456789", PORTAL_API_BASE_URL: "http://portal-api:8000", RESEARCH_PREFLIGHT_TIMEOUT_MS: "250", ...overrides }));
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

  it("reads one bounded, signed, fixed-origin document and re-checks it", async () => {
    const fetch = answer(200, synthetic(QUERY));
    vi.stubGlobal("fetch", fetch);
    const read = await client().read(person(USER), QUERY);
    expect(read.viewport.gaps).toEqual([{ start_inclusive_utc_ms: BASE + 30 * H, end_exclusive_utc_ms: BASE + 31 * H, missing_bars: 1 }]);
    expect(read.warmup.bars.map((bar) => bar.t_open_utc_ms)).toEqual([START - 2 * H, START - H]);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.origin).toBe("http://portal-api:8000");
    expect(url.pathname).toBe("/internal/research/dataset-bars");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ start_utc_ms: String(START), max_bars: "2048", expected_source_digest: DIGEST });
    expect((init.headers as Record<string, string>)["x-portal-principal"]).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it("refuses an answer that drifted, was mixed up or is self-inconsistent (502), before anything is shown", async () => {
    const good = synthetic(QUERY);
    const cases: unknown[] = [
      { ...good, content_digest: `sha256:${"0".repeat(64)}` },
      { ...good, symbol: "ETHUSDT" },
      { ...good, source: { ...good.source, source_digest: `sha256:${"b".repeat(64)}` } },
      { ...good, viewport: { ...good.viewport, gaps: [] } },
      { ...good, viewport: { ...good.viewport, bars: [...good.viewport.bars].reverse() } },
      { ...good, clock: { ...good.clock, as_of_utc_ms: START + 2 * H } },
      { ...good, extra: true },
      "not json",
    ];
    for (const body of cases) {
      vi.stubGlobal("fetch", answer(200, body));
      await expect(client().read(person(USER), QUERY)).rejects.toMatchObject({ reasonCode: "DATASET_BARS_REJECTED", status: 502 });
    }
  });

  it("maps refusals: too large before any call, revision 409, busy and auth 503, invalid 400, oversized 502, timeout 503", async () => {
    const fetch = answer(200, synthetic(QUERY));
    vi.stubGlobal("fetch", fetch);
    await expect(client().read(person(USER), { ...QUERY, max_bars: 2049 })).rejects.toMatchObject({ reasonCode: "DATASET_BARS_REQUEST_TOO_LARGE", status: 400 });
    expect(fetch).not.toHaveBeenCalled();
    const refusals: Array<[number, unknown, string, number]> = [
      [409, { detail: { reason_code: "DATASET_BARS_SOURCE_REVISION_CHANGED" } }, "DATASET_BARS_SOURCE_REVISION_CHANGED", 409],
      [503, { detail: { reason_code: "DATASET_BARS_BUSY" } }, "DATASET_BARS_BUSY", 503],
      [401, { detail: "private service authentication failed" }, "DATASET_BARS_SOURCE_UNAVAILABLE", 503],
      [400, { detail: { reason_code: "DATASET_BARS_RANGE_INVALID" } }, "DATASET_BARS_RANGE_INVALID", 400],
      [404, { detail: { reason_code: "DATASET_BARS_DATASET_NOT_FOUND" } }, "DATASET_BARS_DATASET_NOT_FOUND", 404],
      [404, { detail: "Not Found" }, "DATASET_BARS_READ_NOT_DEPLOYED", 503],
      [409, { detail: { reason_code: "DATASET_BARS_CLOCK_NOT_SUPPORTED" } }, "DATASET_BARS_CLOCK_NOT_SUPPORTED", 409],
      [500, "boom", "DATASET_BARS_REJECTED", 502],
    ];
    for (const [status, body, reasonCode, mapped] of refusals) {
      vi.stubGlobal("fetch", answer(status, body));
      await expect(client().read(person(USER), QUERY)).rejects.toMatchObject({ reasonCode, status: mapped });
    }
    vi.stubGlobal("fetch", answer(200, "x".repeat(1_048_577)));
    await expect(client().read(person(USER), QUERY)).rejects.toMatchObject({ reasonCode: "DATASET_BARS_RESPONSE_TOO_LARGE", status: 502 });
    vi.stubGlobal("fetch", vi.fn((_url: URL, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    const started = Date.now();
    await expect(client().read(person(USER), QUERY)).rejects.toMatchObject({ reasonCode: "DATASET_BARS_SOURCE_UNAVAILABLE", status: 503 });
    expect(Date.now() - started).toBeLessThan(2_000);
    const unconfigured = new ResearchDatasetBarsClient({ ...testConfig({ INTERNAL_PRINCIPAL_SECRET: "a3-test-private-principal-secret-0123456789" }), INTERNAL_PRINCIPAL_SECRET: "" } as never);
    await expect(unconfigured.read(person(USER), QUERY)).rejects.toMatchObject({ status: 503 });
  });
});

// ------------------------------------------------------------------ market context

describe("A3 U-R5 · DATASET market contexts read real (here synthetic-labelled) bars", () => {
  it("resolves DATASET on the agent path as the person, pinning the source revision the first-bar read returned", async () => {
    const h = harness();
    const binding = await h.bind();
    expect(binding.snapshot).toEqual({ ref: `dataset crypto-binance-1m binance_perpetual_spot_quarterly · index ${"c".repeat(64)}`, digest: DIGEST });
    expect(binding.resolver.operation_ids).toEqual(["researchDatasetBarMetadataV1", "researchDatasetBarsV1"]);
    expect(h.metadataCalls[0]!.user).toBe(USER);
    expect(h.port.queries[0]).toMatchObject({ start_utc_ms: START, max_bars: 1, warmup_bars: 0, expected_source_digest: null });
    // No resolver bound: still the typed in-process absence (nothing fabricated).
    const without = harness({ people: false });
    await expect(refusal(without.bind())).resolves.toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE", status: 422 });
    expect(without.port.queries).toEqual([]);
  });

  it("serves a page of dataset bars with the gap listed, not filled, and a continuation", async () => {
    const h = harness();
    const binding = await h.bind();
    const page = await h.market.barsPage(h.actor, binding.binding_ref, undefined, 12);
    contract.AiNativeBarsPageSchema.parse(page);
    expect(page.source_kind).toBe("DATASET");
    expect(page.bars.map((bar) => bar.t_open_utc_ms)).toEqual(Array.from({ length: 12 }, (_, i) => START + i * H).filter((t) => !MISSING.has(t)));
    expect(page.bars.every((bar) => bar.source_kind === "DATASET")).toBe(true);
    expect(page.gaps).toEqual([{ start_inclusive_utc_ms: BASE + 30 * H, end_exclusive_utc_ms: BASE + 31 * H, missing_bars: 1 }]);
    expect(page).toMatchObject({ coverage: "PARTIAL", next_cursor: `t:${START + 12 * H}`, reason_code: null });
    expect(h.port.queries.at(-1)).toMatchObject({ start_utc_ms: START, max_bars: 12, expected_source_digest: DIGEST });
    // Pan: the next page and a re-read of the first give the same values on the same timestamps.
    const next = await h.market.barsPage(h.actor, binding.binding_ref, page.next_cursor!, 12);
    const again = await h.market.barsPage(h.actor, binding.binding_ref, `t:${START + 6 * H}`, 12);
    const byT = new Map([...page.bars, ...next.bars].map((bar) => [bar.t_open_utc_ms, bar]));
    for (const bar of again.bars) expect(bar).toEqual(byT.get(bar.t_open_utc_ms));
    // Too large: a page never asks the source for more than 2 048 bars.
    await h.market.barsPage(h.actor, binding.binding_ref, undefined, 5_000);
    expect(h.port.queries.at(-1)!.max_bars).toBe(2_048);
  });

  it("names the unclosed tail instead of calling it missing, and never claims COMPLETE past it", async () => {
    const h = harness();
    const binding = await h.bind();
    h.port.asOf = START + 10 * H + 1_234;
    const page = await h.market.barsPage(h.actor, binding.binding_ref, undefined, 2_048);
    expect(page.bars.at(-1)!.t_open_utc_ms).toBe(START + 9 * H);
    expect(page).toMatchObject({ coverage: "PARTIAL", next_cursor: null, reason_code: "DATASET_BARS_UNCLOSED_AFTER_AS_OF" });
    expect(page.gaps.every((gap) => gap.end_exclusive_utc_ms <= START + 10 * H)).toBe(true);
    const scan = await h.market.scan(binding, null, null, { reader: h.actor });
    expect(scan.coverage).toBe("PARTIAL");
    expect(scan.receipt!.unclosed_from_utc_ms).toBe(START + 10 * H);
  });

  it("scans with warmup kept apart from the viewport and a read receipt", async () => {
    const h = harness();
    const binding = await h.bind();
    const scan = await h.market.scan(binding, null, 30, { reader: h.actor, warmupBars: 3 });
    expect(scan.bars[0]!.t_open_utc_ms).toBe(START);
    expect(scan.warmup!.bars.map((bar) => bar.t_open_utc_ms)).toEqual([START - 3 * H, START - 2 * H, START - H]);
    expect(scan.warmup!.startUtcMs).toBe(START - 3 * H);
    expect(scan.receipt).toMatchObject({ operation_id: "researchDatasetBarsV1", source_digest: DIGEST, clock_basis: "UTC_FIXED_INTERVAL_OPEN_TIME_V1",
      interval_convention: "OPEN_TIME_HALF_OPEN_V1", units: "NOT_PUBLISHED", unclosed_from_utc_ms: null });
    // One content digest per bounded read the scan made (the first-bar read of the resolve is not one of them).
    expect(scan.receipt!.content_digests).toHaveLength(h.port.queries.length - 1);
    expect(scan.gaps).toEqual([{ start_inclusive_utc_ms: BASE + 30 * H, end_exclusive_utc_ms: BASE + 31 * H, missing_bars: 1 }]);
  });

  it("a long scan walks bounded pages through a fully missing chunk without stopping at it", async () => {
    const h = harness();
    const binding = await h.bind({ range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: START + 5_000 * H } });
    const hole = new Set(Array.from({ length: 2_100 }, (_, i) => START + (100 + i) * H));
    h.port.read = async function (this: DatasetPort, user, query) {
      this.queries.push(query);
      return synthetic(query, { missing: hole, asOf: START + 10_000 * H });
    };
    const scan = await h.market.scan(binding, null, 4_000, { reader: h.actor });
    expect(h.port.queries.slice(1).every((query) => query.max_bars <= 2_048)).toBe(true);
    expect(scan.bars.length).toBeGreaterThan(100);
    expect(scan.bars.at(-1)!.t_open_utc_ms).toBeGreaterThan(START + 2_200 * H);
    expect(scan.gaps).toContainEqual({ start_inclusive_utc_ms: START + 100 * H, end_exclusive_utc_ms: START + 2_200 * H, missing_bars: 2_100 });
  });
});

describe("A3 U-R5 · consumers bound to DATASET bars", () => {
  it("a candle analysis job carries the dataset bars read as the analysis actor", async () => {
    const h = harness();
    const binding = await h.bind();
    const sessionId = await h.session();
    const spec = contract.AiNativeAnalysisSpecSchema.parse({ question: "Body ratio episodes on the dataset", kind: "EPISODES", definition_version: "episodes.v1",
      inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: 24, series: {}, scalars: {} }, budget: DEFAULT_ANALYSIS_BUDGET, seed: null,
      cutoff_utc_ms: null, labels_allowed: true, parameters: { predicate: PREDICATE, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 } });
    const { analysis } = await h.service.create(h.actor, { session_id: sessionId, spec, idempotency_key: key("an") }, { origin: "USER", taskId: null, taskKind: null });
    await h.outbox.flush();
    const job = h.transport.jobs.find((item) => item.analysis_id === analysis.analysis_id)!;
    expect(job.bars!.source_kind).toBe("DATASET");
    // max_bars counts bars: 24 bars span 25 slots around the missing one.
    expect(job.bars!.bars).toHaveLength(24);
    expect(job.bars!.gaps).toEqual([{ start_inclusive_utc_ms: BASE + 30 * H, end_exclusive_utc_ms: BASE + 31 * H, missing_bars: 1 }]);
    expect(h.port.users.at(-1)).toBe(USER);
  });

  it("episode scans (the scan a counterexample request runs) read dataset bars with the scanned range and excluded gaps stated", async () => {
    const h = harness();
    const binding = await h.bind();
    const request = contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref, max_bars: 48 }, horizon_bars: 4, labels_allowed: true });
    const set = await h.service.episodes(h.actor, binding.binding_ref, request, { origin: "USER", taskId: null, taskKind: null });
    expect(set.binding_ref).toBe(binding.binding_ref);
    expect(set.events.length).toBeGreaterThan(0);
    expect(set.events.every((event) => event.t_utc_ms >= START && event.t_utc_ms < END && !MISSING.has(event.t_utc_ms))).toBe(true);
    expect(set.scanned_range).toMatchObject({ start_inclusive_utc_ms: START, bars_scanned: 47 });
    expect(set.excluded_gaps).toEqual([{ start_inclusive_utc_ms: BASE + 30 * H, end_exclusive_utc_ms: BASE + 31 * H, missing_bars: 1 }]);
  });

  it("the causal cutoff is enforced on a DATASET binding before any bar past it is read", async () => {
    const h = harness();
    const cutoff = START + 12 * H;
    const binding = await h.bind({ cutoff_utc_ms: cutoff });
    const reads = h.port.queries.length;
    const request = contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, labels_allowed: true });
    const error = await refusal(h.service.episodes(h.actor, binding.binding_ref, request, { origin: "AGENT", taskId: null, taskKind: "AUTHORING" }));
    expect(error).toMatchObject({ code: "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED", status: 409 });
    expect((error as unknown as { facts: Record<string, unknown> }).facts).toMatchObject({ binding_ref: binding.binding_ref, cutoff_utc_ms: cutoff, interval_ms: H });
    expect(h.port.queries.length).toBe(reads);
    // A window that ends at the cutoff reads the dataset bars; labels past it are censored, nothing is deleted.
    const inside = contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref, max_bars: 12 }, horizon_bars: 4, labels_allowed: true });
    const before = h.port.queries.length;
    const set = await h.service.episodes(h.actor, binding.binding_ref, inside, { origin: "AGENT", taskId: null, taskKind: "AUTHORING" });
    // The admitted window holds a gap: the scan stops at the cutoff instead of reading a 13th slot past it (A3 U-R5 fix).
    const scanReads = h.port.queries.slice(before);
    expect(scanReads.length).toBeGreaterThan(0);
    expect(scanReads.every((query) => query.end_exclusive_utc_ms <= cutoff)).toBe(true);
    expect(set.scanned_range.end_exclusive_utc_ms).toBeLessThanOrEqual(cutoff);
    expect(set.scanned_range.bars_scanned).toBe(11);
    expect(set.next_cursor).toBe(`t:${cutoff}`);
    expect(set.events.every((event) => event.t_utc_ms + H <= cutoff)).toBe(true);
    expect(set.labels_allowed).toBe(false);
  });
});

describe("A3 U-R5 · negative cases are typed", () => {
  it("another workspace's actor reads one neutral 404; a reader who left the workspace or is disabled reads nothing", async () => {
    const h = harness();
    const binding = await h.bind();
    await expect(refusal(h.market.barsPage({ actorUserId: OUTSIDER, workspaceId: OTHER_WS }, binding.binding_ref, undefined, 10))).resolves.toMatchObject({ status: 404 });
    await expect(refusal(h.market.scan(binding, null, 10, { reader: { actorUserId: OUTSIDER, workspaceId: OTHER_WS } }))).resolves.toMatchObject({ status: 404 });
    await expect(refusal(h.market.scan(binding, null, 10, { reader: { actorUserId: OUTSIDER, workspaceId: WS } }))).resolves.toMatchObject({ status: 404 });
    h.gone.add(USER);
    await expect(refusal(h.market.barsPage(h.actor, binding.binding_ref, undefined, 10))).resolves.toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE" });
    expect(h.port.users.filter((user) => user === OUTSIDER)).toEqual([]);
  });

  it("an invalid range or cursor is refused before the source is read", async () => {
    const h = harness();
    await expect(refusal(h.bind({ range: { start_inclusive_utc_ms: START + 1, end_exclusive_utc_ms: END } }))).resolves.toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE" });
    await expect(refusal(h.bind({ range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: START + 300_000 * H } }))).resolves.toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE" });
    expect(h.port.queries).toEqual([]);
    const binding = await h.bind();
    await expect(refusal(h.market.barsPage(h.actor, binding.binding_ref, `t:${START + 1}`, 10))).resolves.toMatchObject({ code: "AI_NATIVE_ANALYSIS_INVALID", status: 400 });
    await expect(refusal(h.market.barsPage(h.actor, binding.binding_ref, `t:${END}`, 10))).resolves.toMatchObject({ status: 400 });
  });

  it("a changed source revision refuses the page and asks to resolve again; a legacy binding without a pin is refused", async () => {
    const h = harness();
    const binding = await h.bind();
    h.port.digest = `sha256:${"d".repeat(64)}`;
    const error = await refusal(h.market.barsPage(h.actor, binding.binding_ref, `t:${START + 12 * H}`, 10));
    expect(error).toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE", status: 422 });
    expect(error.message).toContain("DATASET_BARS_SOURCE_REVISION_CHANGED");
    const legacy = { ...binding, snapshot: { ref: binding.snapshot.ref, digest: null }, resolver: { operation_ids: ["researchDatasetBarMetadataV1"] } };
    const reads = h.port.queries.length;
    await expect(refusal(h.market.scan(legacy, null, 10, { reader: h.actor }))).resolves.toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE" });
    expect(h.port.queries.length).toBe(reads);
  });

  it("a stale metadata index refuses the binding with its reason; missing bars are an empty typed read", async () => {
    const stale = harness({ metadata: { availability: "NOT_PUBLISHED", reason_code: "HMD_METADATA_INDEX_SOURCE_REVISION_CHANGED", bars: null, first_bar_utc_ms: null, last_bar_utc_ms: null } });
    const error = await refusal(stale.bind());
    expect(error).toMatchObject({ code: "MARKET_RANGE_UNAVAILABLE", status: 409 });
    expect(error.message).toContain("HMD_METADATA_INDEX_SOURCE_REVISION_CHANGED");
    const h = harness();
    const binding = await h.bind();
    const empty = new Set(Array.from({ length: 48 }, (_, i) => START + i * H));
    h.port.read = async (_user, query) => synthetic(query, { missing: empty });
    const page = await h.market.barsPage(h.actor, binding.binding_ref, undefined, 48);
    expect(page).toMatchObject({ bars: [], coverage: "PARTIAL", reason_code: "DATASET_BARS_NONE_IN_WINDOW" });
    expect(page.gaps).toEqual([{ start_inclusive_utc_ms: START, end_exclusive_utc_ms: END, missing_bars: 48 }]);
  });

  it("a source timeout or saturation is a retryable 503, and a drifted answer is not shown", async () => {
    const h = harness();
    const binding = await h.bind();
    h.port.failure = new ResearchDatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "timeout");
    const timeout = await refusal(h.market.barsPage(h.actor, binding.binding_ref, undefined, 10));
    expect(timeout).toMatchObject({ code: "ANALYSIS_RESOURCE_UNAVAILABLE", status: 503, retryAfterMs: 5_000 });
    h.port.failure = new ResearchDatasetBarsError("DATASET_BARS_BUSY", 503, "busy");
    await expect(refusal(h.market.scan(binding, null, 10, { reader: h.actor }))).resolves.toMatchObject({ status: 503 });
    h.port.failure = new ResearchDatasetBarsError("DATASET_BARS_REJECTED", 502, "drift");
    await expect(refusal(h.market.barsPage(h.actor, binding.binding_ref, undefined, 10))).resolves.toMatchObject({ code: "ANALYSIS_RESOURCE_UNAVAILABLE", status: 503 });
    h.port.failure = new ResearchDatasetBarsError("DATASET_BARS_CLOCK_NOT_SUPPORTED", 409, "clock");
    await expect(refusal(h.market.barsPage(h.actor, binding.binding_ref, undefined, 10))).resolves.toMatchObject({ code: "MARKET_BINDING_NOT_RESOLVABLE" });
  });
});
