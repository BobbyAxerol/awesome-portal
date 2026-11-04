/**
 * S3-B1 · market context, analysis jobs, governor, dispatch and the analysis
 * tools without a database (S3_COMMON DX-91…DX-97).
 *
 * Proves: the worker job / result JSON Schemas and the zod contract give the
 * same verdict on the published samples; the new OpenAPI components agree
 * with zod key for key; the FIXTURE series is deterministic; the episode scan
 * has known answers (counts, overlap, censoring, cutoff, labels); the bars
 * pager is bounded and lists gaps; the allowance opens an approval and the
 * approve answer runs exactly that analysis; over capacity an attempt stays
 * QUEUED with its position; a rerun keeps earlier artifacts; the ingress
 * accepts only the signed worker principal; the result state machine is
 * fenced and terminal-once; artifacts that do not verify are NOT_PERSISTED;
 * a truncated result is told apart from a timeout; the routes are gated by
 * both flags; and the LocalSubprocessRunner runs the real S3-C1 worker
 * (skipped only when python3 is missing). No network: the venue candle
 * service is a stub.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import { PrincipalService } from "../src/auth/principal";
import type { ControlApiConfig } from "../src/config";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeAnalysisIngressController } from "../src/ai-native/analysis/analysis-ingress.controller";
import {
  AiNativeAnalysisJobSchema,
  AiNativeAnalysisResultIngestSchema,
  type AiNativeAnalysisJob,
  type AiNativeAnalysisResultIngest,
} from "../src/ai-native/analysis/analysis.contract";
import { analysisErrorDetails } from "../src/ai-native/analysis/analysis.controller";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup, stagingDirectory } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport, AiNativeVenueCandlesPort } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService, AnalysisAllowanceExhausted, DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AI_NATIVE_ANALYSIS_TOOL_SERVICES, analysisReceiptOf } from "../src/ai-native/analysis/analysis.tools";
import { firstInvalidBar, InvalidBarsError, scanEpisodes } from "../src/ai-native/analysis/episodes.engine";
import { checkFormula } from "../src/ai-native/analysis/formula";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner, localRunnerCommand } from "../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService, MarketRangeUnavailable } from "../src/ai-native/analysis/market-context.service";
import { FIXTURE_SNAPSHOT_REF, fixtureBars } from "../src/ai-native/analysis/market-fixture";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { FixtureBridge, DEFAULT_FIXTURE_DIR } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall } from "../src/ai-native/gateway/policy";
import { aiNativeToolRegistry, type ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, ToolOutcomeError, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeAnalysisSpec, AiNativeContextRef, AiNativeEvent, AiNativeMarketBinding } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const ANALYSIS_DIR = resolve(contractsRoot, "ai-native/analysis");
const WORKER_DIR = resolve(__dirname, "../../portal/backend/src/portal_api/ai_native");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const WS = "ws_analysis_a";
const USER = "usr_analysis_a";
const OTHER = "usr_analysis_b";
const H = 3_600_000;
const START = Date.UTC(2024, 1, 20); // fixture slot 456
const END = Date.UTC(2024, 1, 24);
const NEUTRAL = contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE;
const PREDICATE = { feature: "body_ratio", op: ">", value: "0.8" } as const;

function sample(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(ANALYSIS_DIR, "samples", name), "utf8")) as Record<string, unknown>;
}

function config(overrides: Partial<Record<string, string>> = {}): ControlApiConfig {
  return testConfig({
    FEATURE_AI_NATIVE: "true",
    FEATURE_AI_NATIVE_ANALYSIS: "true",
    FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true",
    AI_NATIVE_ARTIFACT_ROOT: "",
    ...overrides,
  });
}

/** Records every job and never answers (a worker that has not picked it up yet). */
class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
}

/** Answers RUNNING then a canned terminal result on the next tick (a worker that is fast). */
class InstantTransport extends RecordingTransport {
  ingest: AiNativeAnalysisIngestService | null = null;
  async publish(subject: string, job: AiNativeAnalysisJob): Promise<void> {
    await super.publish(subject, job);
    setImmediate(() => {
      void (async () => {
        await this.ingest!.ingest({ ...runningOf(job) });
        await this.ingest!.ingest(succeededOf(job, [{ value: "1" }]));
      })();
    });
  }
}

/** A venue that answers from a fixed list of candles (no network). */
function venueStub(state: "READY" | "UNAVAILABLE" = "READY"): AiNativeVenueCandlesPort {
  const candles = fixtureBars(H).bars.slice(0, 48).map((bar) => ({ t: bar.t_open_utc_ms, o: bar.open, h: bar.high, l: bar.low, c: bar.close, v: bar.volume, close_t: bar.t_open_utc_ms + H - 1, trades: null }));
  return {
    async candles(query) {
      const inWindow = candles.filter((candle) => (query.fromMs === null || candle.t >= query.fromMs) && (query.toMs === null || candle.t <= query.toMs));
      const picked = query.fromMs === null ? inWindow.slice(-query.limit) : inWindow.slice(0, query.limit);
      return {
        schema_version: "portal.execution.market-candles.v1", logical_operation_id: "executionMarketCandlesV1", record_authority: "PORTAL_CONTROL",
        source_authority: "VENUE_PUBLIC_MARKET_DATA",
        source: { kind: "venue_public", venue: query.venue, market: "SPOT", endpoint: "/api/v3/klines", instrument: query.symbol, note: "stub" },
        symbol: query.symbol, interval: query.interval, interval_ms: H, state, reason_code: state === "READY" ? null : "VENUE_TIMEOUT", retryable: true,
        fetched_at_ms: 1, read_at_ms: 1, coverage: { from_ms: query.fromMs, to_ms: query.toMs, requested_limit: query.limit, returned_count: picked.length, truncated: false, pages: 1 },
        last_candle_closed: true, candles: state === "READY" ? picked : [],
      } as unknown as Awaited<ReturnType<AiNativeVenueCandlesPort["candles"]>>;
    },
  };
}

function harness(options: {
  config?: Partial<Record<string, string>>;
  transport?: AiNativeAnalysisTransport | ((cfg: ControlApiConfig, ingest: AiNativeAnalysisIngestService) => AiNativeAnalysisTransport);
  venue?: AiNativeVenueCandlesPort | null;
} = {}) {
  const cfg = config(options.config);
  const sessions = new AiNativeMemoryStore();
  sessions.addMember(WS, USER);
  sessions.addMember(WS, OTHER);
  const store = new AiNativeAnalysisMemoryStore();
  store.addMember(WS, USER);
  store.addMember(WS, OTHER);
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, options.venue === undefined ? venueStub() : options.venue, null);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup);
  const transport = typeof options.transport === "function" ? options.transport(cfg, ingest) : options.transport ?? new RecordingTransport();
  if (transport instanceof InstantTransport) transport.ingest = ingest;
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const actor = { actorUserId: USER, workspaceId: WS };
  return { cfg, sessions, store, clock, fanout, wakeup, governor, market, ingest, transport, service, outbox, actor };
}

type Harness = ReturnType<typeof harness>;

async function bind(h: Harness, range = { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, extra: Partial<contract.AiNativeMarketResolveRequest> = {}) {
  const { binding } = await h.market.resolve(h.actor, {
    source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range, idempotency_key: `bind-${range.start_inclusive_utc_ms}-${extra.cutoff_utc_ms ?? "x"}`, ...extra,
  }, null);
  return binding;
}

/** A session owned by USER in both stores (the analysis store reads session facts the repository would read from ai_native.sessions). */
async function session(h: Harness, pins: AiNativeContextRef[] = []) {
  const sessions = new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null);
  const created = await sessions.create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: `create-${Math.random().toString(36).slice(2, 12)}` }, WS);
  const sessionId = created.session.session_id;
  h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: pins });
  return sessionId;
}

function episodesSpec(binding: AiNativeMarketBinding, patch: Partial<AiNativeAnalysisSpec> = {}): AiNativeAnalysisSpec {
  return contract.AiNativeAnalysisSpecSchema.parse({
    question: "Full-body candles and what follows within 4 bars",
    kind: "EPISODES",
    definition_version: "episodes.v1",
    inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
    budget: DEFAULT_ANALYSIS_BUDGET,
    seed: null,
    cutoff_utc_ms: null,
    labels_allowed: true,
    parameters: { predicate: PREDICATE, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 },
    ...patch,
  });
}

const FORMULA_SPEC = (sample("job.formula.json") as { spec: AiNativeAnalysisSpec }).spec;

function runningOf(job: { analysis_id: string; attempt_id: string; fencing_token: number }): AiNativeAnalysisResultIngest {
  return {
    schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
    status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null, failure: null,
  };
}

const REPRODUCIBILITY = (sample("result.failed.formula.json") as { reproducibility: AiNativeAnalysisResultIngest["reproducibility"] }).reproducibility;

/** S12-P14 (DX-371): the sample's reproducibility, carrying the code digest of the job it answers (the ingest checks it). */
function reproducibilityOf(job: { code?: { digest: string } }): AiNativeAnalysisResultIngest["reproducibility"] {
  return job.code ? { ...REPRODUCIBILITY!, code_digest: job.code.digest } : REPRODUCIBILITY;
}

function succeededOf(job: { analysis_id: string; attempt_id: string; fencing_token: number; code?: { digest: string } }, rows: Record<string, string>[], patch: Partial<AiNativeAnalysisResultIngest> = {}): AiNativeAnalysisResultIngest {
  const text = canonicalJson(rows);
  return {
    ...runningOf(job),
    status: "SUCCEEDED",
    artifacts: [{
      artifact_key: "spread", kind: "SERIES", schema_version: "ai_native.artifact.series.v1", title: "Spread", storage: "INLINE", columns: Object.keys(rows[0] ?? { value: "" }),
      rows_count: rows.length, inline_rows: rows, staged_ref: null, digest: sha256Digest(text), size_bytes: Buffer.byteLength(text, "utf8"),
      coverage: "COMPLETE", truncated: false, not_persisted_reason: null,
    }],
    usage: { elapsed_ms: 3, cpu_ms: 2, rss_peak_bytes: 18_874_368, io_read_bytes: null, io_write_bytes: null },
    reproducibility: reproducibilityOf(job),
    ...patch,
  };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AiNativeError) return error;
    throw error;
  }
  throw new Error("expected a typed refusal");
}

function objectOf(schema: z.ZodTypeAny): z.AnyZodObject {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  if (!(current instanceof z.ZodObject)) throw new Error("not a zod object");
  return current;
}

// ------------------------------------------------------------------ contract

describe("S3-B1 contract · worker job / result JSON Schemas agree with zod", () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const job = ajv.compile(JSON.parse(readFileSync(join(ANALYSIS_DIR, "job.schema.json"), "utf8")));
  const result = ajv.compile(JSON.parse(readFileSync(join(ANALYSIS_DIR, "result.schema.json"), "utf8")));

  it("accepts every published sample in both (strict Ajv, draft 2020-12)", () => {
    const names = readdirSamples();
    expect(names.length).toBeGreaterThanOrEqual(9);
    for (const name of names) {
      const document = sample(name);
      const isJob = name.startsWith("job.");
      const validate = isJob ? job : result;
      expect(validate(document), `${name}: ${JSON.stringify(validate.errors)}`).toBe(true);
      const parsed = (isJob ? AiNativeAnalysisJobSchema : AiNativeAnalysisResultIngestSchema).safeParse(document);
      expect(parsed.success, `${name}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
    }
  });

  it("refuses the same broken documents in both", () => {
    const candle = sample("job.episodes.json");
    const running = sample("result.running.json");
    const succeeded = sample("result.episodes.succeeded.json");
    const brokenJobs = [
      { ...candle, bars: null },
      { ...candle, spec: { ...(candle.spec as object), parameters: { ...((candle.spec as { parameters: object }).parameters), predicate: { ...PREDICATE, params: { lookback: 3 } } } } },
      { ...candle, workspace_id: undefined },
    ];
    for (const document of brokenJobs) {
      expect(AiNativeAnalysisJobSchema.safeParse(document).success).toBe(false);
      expect(job(JSON.parse(JSON.stringify(document)))).toBe(false);
    }
    const brokenResults = [
      { ...running, usage: (succeeded as { usage: unknown }).usage },
      { ...succeeded, terminal_reason: "OUTPUT_CAP_REACHED" },
      { ...succeeded, enforcement: { rlimit_as: "MAYBE" } },
      { ...succeeded, status: "DONE" },
    ];
    for (const document of brokenResults) {
      expect(AiNativeAnalysisResultIngestSchema.safeParse(document).success).toBe(false);
      expect(result(document)).toBe(false);
    }
    // The optional enforcement record (S3-C1 note) is accepted by both.
    const enforced = { ...succeeded, enforcement: { rlimit_as: "NOT_ENFORCED", rlimit_cpu: "ENFORCED", network: "BEST_EFFORT" } };
    expect(AiNativeAnalysisResultIngestSchema.safeParse(enforced).success).toBe(true);
    expect(result(enforced)).toBe(true);
  });
});

function readdirSamples(): string[] {
  return (require("node:fs") as typeof import("node:fs")).readdirSync(join(ANALYSIS_DIR, "samples")).filter((name) => name.endsWith(".json")).sort();
}

describe("S3-B1 contract · OpenAPI components agree with zod", () => {
  const SHAPES: [string, z.ZodTypeAny][] = [
    ["AiNativeUtcRange", contract.AiNativeUtcRangeSchema], ["AiNativeBar", contract.AiNativeBarSchema],
    ["AiNativeMarketBinding", contract.AiNativeMarketBindingSchema], ["AiNativeMarketResolveRequest", contract.AiNativeMarketResolveRequestSchema],
    ["AiNativeBarsPage", contract.AiNativeBarsPageSchema], ["AiNativeEpisodeRequest", contract.AiNativeEpisodeRequestSchema],
    ["AiNativeEpisodeSet", contract.AiNativeEpisodeSetSchema], ["AiNativeEpisodeCounts", contract.AiNativeEpisodeCountsSchema],
    ["AiNativeAnalysis", contract.AiNativeAnalysisSchema], ["AiNativeAnalysisAttempt", contract.AiNativeAnalysisAttemptSchema],
    ["AiNativeArtifactManifest", contract.AiNativeArtifactManifestSchema], ["AiNativeAnalysisCreateRequest", contract.AiNativeAnalysisCreateRequestSchema],
    ["AiNativeAnalysisListPage", contract.AiNativeAnalysisListPageSchema], ["AiNativeArtifactRowsPage", contract.AiNativeArtifactRowsPageSchema],
    ["AiNativeAnalysisError", contract.AiNativeAnalysisErrorSchema], ["AiNativeAnalysisReceipt", contract.AiNativeAnalysisReceiptSchema],
    ["AiNativeComputeAxis", contract.AiNativeComputeAxisSchema], ["AiNativeInteractionApproval", contract.AiNativeInteractionApprovalSchema],
    ["SnapshotAxes", contract.AiNativeSnapshotAxesSchema], ["Interaction", contract.AiNativeInteractionSchema],
  ];
  const ENUMS: [string, z.ZodEnum<[string, ...string[]]>][] = [
    ["AiNativeMarketSourceKind", contract.AiNativeMarketSourceKindSchema], ["AiNativeMarketTimeframe", contract.AiNativeMarketTimeframeSchema],
    ["AiNativeCandleFeature", contract.AiNativeCandleFeatureSchema], ["AiNativePredicateOp", contract.AiNativePredicateOpSchema],
    ["AiNativeOverlapPolicy", contract.AiNativeOverlapPolicySchema], ["AiNativeAnalysisKind", contract.AiNativeAnalysisKindSchema],
    ["AiNativeAnalysisStatus", contract.AiNativeAnalysisStatusSchema], ["AiNativeArtifactKind", contract.AiNativeArtifactKindSchema],
    ["AiNativeArtifactState", contract.AiNativeArtifactStateSchema], ["AiNativeCoverage", contract.AiNativeCoverageSchema],
    ["ContextRefKind", contract.AiNativeContextRefKindSchema], ["EffectClass", contract.AiNativeEffectClassSchema], ["ReadGroup", contract.AiNativeReadGroupSchema],
  ];

  it("matches key for key, required for required and enum for enum", () => {
    for (const [component, schema] of SHAPES) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(document.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([key]) => key).sort());
    }
    for (const [component, schema] of ENUMS) expect(openapi.components.schemas[component].enum, component).toEqual(schema.options);
  });

  it("publishes the nine operations with Request/Response schema exports, MARKET before CLOCK and ANALYZE_BOUNDED appended", () => {
    const operations = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    for (const id of ["aiNativeMarketContextResolveV1", "aiNativeMarketContextGetV1", "aiNativeMarketContextBarsV1", "aiNativeMarketContextEpisodesV1",
      "aiNativeAnalysisCreateV1", "aiNativeAnalysisGetV1", "aiNativeAnalysisListV1", "aiNativeAnalysisRerunV1", "aiNativeAnalysisRowsV1"]) {
      expect(operations).toContain(id);
      const name = id[0]!.toUpperCase() + id.slice(1);
      expect((contract as unknown as Record<string, unknown>)[`${name}RequestSchema`], name).toBeInstanceOf(z.ZodType);
      expect((contract as unknown as Record<string, unknown>)[`${name}ResponseSchema`], name).toBeInstanceOf(z.ZodType);
    }
    expect(contract.AiNativeContextRefKindSchema.options.slice(-3)).toEqual(["MARKET", "CLOCK", "RANGE"]);
    // S4-B1 appends PREVIEW_CANDIDATE, PROPOSE_CHANGE, REGISTER_DRAFT after ANALYZE_BOUNDED.
    expect(contract.AiNativeEffectClassSchema.options.slice(5, 6)).toEqual(["ANALYZE_BOUNDED"]);
  });

  it("keeps an approval interaction exactly GRANT_ONE_ANALYSIS with its approval block, and nothing else", () => {
    const base = {
      schema_version: "ai_native.user_interaction.v1", interaction_id: "int_abcdefghijklmnopqrst", task_id: "tsk_abcdefghijklmnopqrst", turn_id: "trn_abcdefghijklmnopqrst",
      revision: 1, context_revision: 1, status: "AWAITING_USER", title: "Approve one more analysis?",
      questions: [{ id: "analysis_allowance", type: "single_choice", prompt: "Approve?", options: [{ id: "approve", label: "Approve" }, { id: "deny", label: "Deny" }], allow_free_text: false, required: true }],
      answers: null, answered_at_utc_ms: null, created_at_utc_ms: 1,
    };
    const approval = { subject: "ANALYSIS_ALLOWANCE", analysis_kind: "FORMULA", request_summary: "FORMULA · spread", estimate: { cpu_ms: 50, wall_ms: 100, output_bytes: 1024, bars: null, basis: "DECLARED_BUDGET_AND_BARS" },
      allowance: { analyses_used: 5, analyses_limit: 5, cpu_ms_used: 10, cpu_ms_limit: 300_000 } };
    const ok = { ...base, kind: "approval", effect: "GRANT_ONE_ANALYSIS", approval };
    const parsed = contract.AiNativeInteractionSchema.safeParse(ok);
    if (parsed.success) openApiValidator(DOCUMENT, "Interaction").assert(ok);
    expect(contract.AiNativeInteractionSchema.safeParse({ ...ok, effect: "CONTEXT_ONLY" }).success).toBe(false);
    expect(contract.AiNativeInteractionSchema.safeParse({ ...base, kind: "clarification", effect: "GRANT_ONE_ANALYSIS", approval }).success).toBe(false);
    expect(contract.AiNativeInteractionSchema.safeParse({ ...base, kind: "approval", effect: "GRANT_ONE_ANALYSIS" }).success).toBe(false);
  });
});

// ------------------------------------------------------------------- fixture

describe("S3-B1 · FIXTURE bars are deterministic and verbatim", () => {
  it("returns the same 597 bars and digest every time, with the known 3-slot gap and decimal strings", () => {
    const first = fixtureBars(H);
    const second = fixtureBars(H);
    expect(first.digest).toBe(second.digest);
    expect(first.bars).toHaveLength(597);
    expect(first.bars.every((bar) => typeof bar.open === "string" && /^[0-9]+\.[0-9]{2}$/.test(bar.open))).toBe(true);
    const slots = new Set(first.bars.map((bar) => (bar.t_open_utc_ms - first.bars[0]!.t_open_utc_ms) / H));
    expect([299, 300, 301, 302, 303].map((slot) => slots.has(slot))).toEqual([true, false, false, false, true]);
    expect(firstInvalidBar(first.bars)).toBeNull();
    expect(FIXTURE_SNAPSHOT_REF).toBe("fixture-600 · seed 20261008");
  });

  it("resolves a FIXTURE binding with availability, refuses a range outside the snapshot with the available range, and replays by key", async () => {
    const h = harness();
    const binding = await bind(h);
    expect(contract.AiNativeMarketBindingSchema.safeParse(binding).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeMarketBinding").assert(binding);
    expect(binding).toMatchObject({ source_kind: "FIXTURE", interval_ms: H, clock: "UTC", snapshot: { ref: FIXTURE_SNAPSHOT_REF }, availability: { state: "AVAILABLE", expected_bars: 96 } });
    const again = await h.market.resolve(h.actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: `bind-${START}-x` }, null);
    expect(again).toMatchObject({ replayed: true, binding: { binding_ref: binding.binding_ref } });
    const outside = await rejection(bind(h, { start_inclusive_utc_ms: Date.UTC(2030, 0, 1), end_exclusive_utc_ms: Date.UTC(2030, 0, 2) }));
    expect(outside).toBeInstanceOf(MarketRangeUnavailable);
    expect(outside.status).toBe(409);
    expect(analysisErrorDetails(outside)).toMatchObject({ available_range: { start_inclusive_utc_ms: Date.UTC(2024, 1, 1) } });
    // A foreign member cannot read the binding: one neutral 404.
    expect(await rejection(h.market.binding({ actorUserId: USER, workspaceId: "ws_other" }, binding.binding_ref))).toMatchObject({ status: 404, message: NEUTRAL });
  });

  it("pages bars at most `limit` per call with a t: cursor and lists the gap without filling it", async () => {
    const h = harness();
    const binding = await bind(h, { start_inclusive_utc_ms: Date.UTC(2024, 1, 1), end_exclusive_utc_ms: Date.UTC(2024, 1, 26) });
    expect(binding.availability).toMatchObject({ state: "PARTIAL", gaps_known: true, reason_code: "FIXTURE_KNOWN_GAP" });
    const page = await h.market.barsPage(h.actor, binding.binding_ref, undefined, 50);
    expect(page.bars).toHaveLength(50);
    expect(page).toMatchObject({ coverage: "PARTIAL", next_cursor: `t:${Date.UTC(2024, 1, 1) + 50 * H}`, sampling: "NONE" });
    openApiValidator(DOCUMENT, "AiNativeBarsPage").assert(page);
    const gapped = await h.market.barsPage(h.actor, binding.binding_ref, `t:${Date.UTC(2024, 1, 1) + 290 * H}`, 20);
    expect(gapped.gaps).toEqual([{ start_inclusive_utc_ms: Date.UTC(2024, 1, 1) + 300 * H, end_exclusive_utc_ms: Date.UTC(2024, 1, 1) + 303 * H, missing_bars: 3 }]);
    expect(gapped.bars.map((bar) => bar.t_open_utc_ms)).not.toContain(Date.UTC(2024, 1, 1) + 301 * H);
    expect(await rejection(h.market.barsPage(h.actor, binding.binding_ref, "t:5", 10))).toMatchObject({ code: "AI_NATIVE_ANALYSIS_INVALID", status: 400 });
  });

  it("resolves a VENUE binding through the stub and answers 503 with retry_after_ms when the venue is down (no network)", async () => {
    const h = harness();
    const start = fixtureBars(H).bars[0]!.t_open_utc_ms;
    const { binding } = await h.market.resolve(h.actor, { source_kind: "VENUE", venue: "BINANCE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: start + 24 * H }, idempotency_key: "venue-bind-0001" }, null);
    expect(binding).toMatchObject({ source_kind: "VENUE", venue: "BINANCE", resolver: { operation_ids: ["executionMarketCandlesV1"] } });
    const page = await h.market.barsPage(h.actor, binding.binding_ref, undefined, 10);
    expect(page.bars[0]).toMatchObject({ source_kind: "VENUE", open: fixtureBars(H).bars[0]!.open });
    const down = harness({ venue: venueStub("UNAVAILABLE") });
    const refused = await rejection(down.market.resolve(down.actor, { source_kind: "VENUE", venue: "BINANCE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: start + 24 * H }, idempotency_key: "venue-bind-0002" }, null));
    expect(refused).toMatchObject({ code: "ANALYSIS_RESOURCE_UNAVAILABLE", status: 503 });
    expect(analysisErrorDetails(refused)).toEqual({ retry_after_ms: 5_000 });
  });
});

// ------------------------------------------------------------------ episodes

describe("S3-B1 · the episode scan has known answers", () => {
  it("counts the sample range exactly like the published golden result (candidate 96, matched 8, eligible 6, labeled 6, overlap 2)", async () => {
    const h = harness();
    const binding = await bind(h);
    const set = await h.service.episodes(h.actor, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, labels_allowed: true }), { origin: "USER", taskId: null, taskKind: null });
    expect(set.counts).toEqual({ candidate: 96, matched: 8, eligible: 6, labeled: 6, censored: 0, overlap_dropped: 2 });
    expect(set).toMatchObject({ coverage: "COMPLETE", next_cursor: null, analysis_id: null, scanned_range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END, bars_scanned: 96 } });
    const golden = sample("result.episodes.succeeded.json") as { episode_set: contract.AiNativeEpisodeSet };
    expect(canonicalJson(set.events)).toBe(canonicalJson(golden.episode_set.events));
    openApiValidator(DOCUMENT, "AiNativeEpisodeSet").assert(set);
  });

  it("keeps overlaps under ALLOW_OVERLAP, censors at the range end, and never labels past the cutoff or for a causal authoring task", async () => {
    const h = harness();
    const binding = await bind(h);
    const request = (patch: object) => contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, labels_allowed: true, ...patch });
    const user = { origin: "USER" as const, taskId: null, taskKind: null };
    const overlap = await h.service.episodes(h.actor, binding.binding_ref, request({ overlap_policy: "ALLOW_OVERLAP" }), user);
    expect(overlap.counts).toMatchObject({ matched: 8, eligible: 8, overlap_dropped: 0 });
    const long = await h.service.episodes(h.actor, binding.binding_ref, request({ horizon_bars: 60 }), user);
    expect(long.counts.censored).toBeGreaterThan(0);
    expect(long.counts.labeled + long.counts.censored).toBe(long.counts.eligible);
    for (const event of long.events.filter((item) => item.forward && !item.forward.label_available)) expect(event.forward!.return).toBeNull();
    // Cutoff one day in: a forward bar is labeled only when it has closed by the cutoff (t_open + interval <= cutoff).
    const cutoff = START + 24 * H;
    const capped = await bind(h, { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, { cutoff_utc_ms: cutoff });
    const before = await h.service.episodes(h.actor, capped.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: capped.binding_ref }, horizon_bars: 4, labels_allowed: true }), user);
    for (const event of before.events) {
      const forwardOpen = event.t_utc_ms + 4 * H;
      expect(event.forward!.label_available, String(event.t_utc_ms)).toBe(forwardOpen + H <= cutoff);
    }
    expect(before.counts.labeled).toBeLessThan(6);
    const authoring = await h.service.episodes(h.actor, binding.binding_ref, request({}), { origin: "AGENT", taskId: null, taskKind: "AUTHORING" });
    expect(authoring.labels_allowed).toBe(false);
    expect(authoring.events.every((event) => event.forward?.return === null && event.forward?.label_available === false)).toBe(true);
    const unlabeled = await h.service.episodes(h.actor, binding.binding_ref, request({ labels_allowed: false }), user);
    expect(unlabeled.counts.labeled).toBe(0);
  });

  it("stops at 8192 bars with a cursor, and refuses an inconsistent bar typed (INPUT_BARS_INVALID, S3-C1 parity)", () => {
    const bars = fixtureBars(60_000).bars;
    const result = scanEpisodes({ bars, intervalMs: 60_000, rangeStartUtcMs: bars[0]!.t_open_utc_ms, predicate: PREDICATE, window: 20, overlapPolicy: "NON_OVERLAPPING_FIRST_WINS",
      horizonBars: 4, labelsAllowed: true, cutoffUtcMs: null, eventsMax: 2_048 });
    expect(result.barsScanned).toBe(bars.length);
    const broken = bars.slice(0, 10).map((bar, index) => (index === 4 ? { ...bar, high: "1.00" } : bar));
    expect(firstInvalidBar(broken)).toMatchObject({ t_open_utc_ms: bars[4]!.t_open_utc_ms });
    expect(() => scanEpisodes({ bars: broken, intervalMs: 60_000, rangeStartUtcMs: bars[0]!.t_open_utc_ms, predicate: PREDICATE, window: 20, overlapPolicy: "NON_OVERLAPPING_FIRST_WINS",
      horizonBars: 4, labelsAllowed: true, cutoffUtcMs: null, eventsMax: 2_048 })).toThrow(InvalidBarsError);
  });

  it("validates the DX-91 formula grammar: allowed functions and declared names only", () => {
    expect(checkFormula("rolling_mean(a, 3) * k - b", ["a", "b", "k"]).ok).toBe(true);
    for (const bad of ["__import__('os')", "a.real", "open(a)", "c + 1", "a; b", "lambda: 1"]) {
      expect(checkFormula(bad, ["a", "b", "k"]).ok, bad).toBe(false);
    }
  });
});

// ----------------------------------------------------------------- allowance

describe("S3-B1 · allowance and approval (DX-97)", () => {
  it("persists an in-session scan as an IN_PROCESS_TS EPISODES analysis (QUEUED → RUNNING → SUCCEEDED) that counts toward the allowance", async () => {
    const h = harness({ config: { AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: "1" } });
    const binding = await bind(h);
    const sessionId = await session(h);
    const request = (key: string) => contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, labels_allowed: true, session_id: sessionId, idempotency_key: key });
    const set = await h.service.episodes(h.actor, binding.binding_ref, request("scan-00000001"), { origin: "USER", taskId: null, taskKind: null });
    const analysis = await h.service.get(h.actor, set.analysis_id!);
    expect(analysis.attempts[0]).toMatchObject({ runner: "IN_PROCESS_TS", status: "SUCCEEDED" });
    expect(analysis.attempts[0]!.transitions.map((item) => item.status)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(analysis.artifacts[0]).toMatchObject({ artifact_key: "events", state: "READY", rows_count: 6 });
    openApiValidator(DOCUMENT, "AiNativeAnalysis").assert(analysis);
    // The session has no task yet, so no approval can be attached: 409 without an interaction, nothing scanned.
    const refused = await rejection(h.service.episodes(h.actor, binding.binding_ref, request("scan-00000002"), { origin: "USER", taskId: null, taskKind: null }));
    expect(refused).toBeInstanceOf(AnalysisAllowanceExhausted);
    expect(analysisErrorDetails(refused)).toMatchObject({ interaction_id: null, next_action_id: "conversation.send" });
    expect(h.store.state.analyses).toHaveLength(1);
  });

  it("opens an approval on the live agent attempt, ends the turn WAITING_INPUT, and the approve answer runs exactly that analysis outside the allowance", async () => {
    const h = harness({ config: { AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: "0" }, transport: new InstantTransport() });
    const { sessionId, messages, events, user } = await agentRun(h, "analysis.execute", { spec: FORMULA_SPEC }, []);
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({ outcome: "FAILED", failure_code: "ANALYSIS_ALLOWANCE_EXHAUSTED" });
    const requested = events.find((event) => event.type === "interaction.requested");
    expect(requested).toBeDefined();
    const interaction = (requested!.payload as { interaction: contract.AiNativeInteraction }).interaction;
    expect(interaction).toMatchObject({ kind: "approval", effect: "GRANT_ONE_ANALYSIS", approval: { subject: "ANALYSIS_ALLOWANCE", analysis_kind: "FORMULA", allowance: { analyses_used: 0, analyses_limit: 0 } } });
    openApiValidator(DOCUMENT, "Interaction").assert(interaction);
    const task = await h.sessions.withSystem((tx) => tx.latestTask(sessionId));
    expect(task).toMatchObject({ state: "WAITING_INPUT", state_reason: "AWAITING_ANALYSIS_APPROVAL" });
    expect(h.store.state.analyses).toHaveLength(0);

    await messages.reply(user, interaction.interaction_id, { revision: 1, answers: [{ question_id: "analysis_allowance", option_ids: ["approve"], free_text: null }], skipped: false, idempotency_key: "approve-00000001" });
    expect(h.store.state.analyses).toHaveLength(1);
    expect(h.store.state.analyses[0]).toMatchObject({ origin: "APPROVAL", allowance_grant_ref: interaction.interaction_id, kind: "FORMULA", spec_digest: sha256Digest(FORMULA_SPEC) });
    const after = await h.sessions.withSystem((tx) => tx.latestTask(sessionId));
    expect(after).toMatchObject({ state: "COMPLETED", state_reason: "ANALYSIS_APPROVAL_ANSWERED" });
    const settled = await h.service.awaitSettled(h.actor, h.store.state.analyses[0]!.analysis_id, 5_000);
    expect(settled.status).toBe("SUCCEEDED");
  });

  it("persists an ANALYSIS_RECEIPT card through the gateway for a pinned scan and ledgers its exposure (analysis_results)", async () => {
    const h = harness();
    const binding = await bind(h);
    const { events } = await agentRun(h, "market.find_episodes", { binding_ref: binding.binding_ref, predicate: PREDICATE, horizon_bars: 4, labels_allowed: true },
      [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const requested = events.find((event) => event.type === "tool.call.requested");
    expect(requested?.payload).toMatchObject({ name: "market.find_episodes", effect_class: "ANALYZE_BOUNDED" });
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({ outcome: "SUCCEEDED", card: { kind: "ANALYSIS_RECEIPT", status: "SUCCEEDED", analysis_kind: "EPISODES", binding_ref: binding.binding_ref } });
    expect(contract.AiNativeEventSchema.safeParse(completed).success).toBe(true);
    const card = (completed!.payload as { card: contract.AiNativeAnalysisReceipt }).card;
    expect(h.store.state.analyses[0]).toMatchObject({ origin: "AGENT", analysis_id: card.analysis_id, task_id: completed!.task_id });
    expect(h.sessions.state.exposures ?? []).toEqual([expect.objectContaining({ operation_id: "aiNativeAnalysisGetV1", group: "analysis_results", ref: expect.objectContaining({ analysis_id: card.analysis_id }) })]);
  });

  it("records a deny answer and creates nothing", async () => {
    const h = harness({ config: { AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: "0" } });
    const { messages, events, user } = await agentRun(h, "analysis.execute", { spec: FORMULA_SPEC }, []);
    const interaction = (events.find((event) => event.type === "interaction.requested")!.payload as { interaction: contract.AiNativeInteraction }).interaction;
    await messages.reply(user, interaction.interaction_id, { revision: 1, answers: [{ question_id: "analysis_allowance", option_ids: ["deny"], free_text: null }], skipped: false, idempotency_key: "deny-000000001" });
    expect(h.store.state.analyses).toHaveLength(0);
    expect(h.store.state.audit.at(-1)).toMatchObject({ outcome: "NOT_APPLIED", reason_code: "ANALYSIS_APPROVAL_DENIED" });
  });
});

async function agentRun(h: Harness, name: string, args: Record<string, unknown>, pins: AiNativeContextRef[]) {
  const transcript = (JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "transcript_read_evidence.json"), "utf8")) as Record<string, unknown>[])
    .map((item) => item.type === "tool.call.completed" ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name, arguments: args } } : item);
  const resolverOf: ToolReaderResolver = { get: <T>(token: symbol) => (token === AI_NATIVE_ANALYSIS_TOOL_SERVICES ? ({ market: h.market, analyses: h.service } as T) : null) };
  const tools = new AiNativeToolExecutor(null, resolverOf);
  const gateway = new AgentGateway(h.sessions, new FixtureBridge({ transcripts: { read_evidence: transcript } }), h.fanout, h.clock, tools);
  const worker = new AiNativeTurnWorker(h.sessions, gateway, h.clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null);
  const messages = new AiNativeMessageService(h.sessions, h.fanout, h.clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" }, h.service);
  const user = { actorUserId: USER };
  const created = await sessions.create(user, { workspace_id: WS, mode: "ASK", idempotency_key: "create-agent-0001" }, WS);
  const sessionId = created.session.session_id;
  let revision = 1;
  if (pins.length > 0) {
    await sessions.patchContext(user, sessionId, { expected_revision: 1, pin: pins });
    revision = 2;
  }
  h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: pins });
  await messages.send(user, sessionId, { client_message_id: "msg-agent-0001", idempotency_key: "send-agent-0001", text: "fixture:read_evidence", mode: "ASK", context_revision: revision });
  await worker.drain();
  const page = await sessions.activity(user, sessionId, { after_seq: 0, limit: 200 });
  return { sessionId, messages, sessions, events: page.body.items as AiNativeEvent[], user };
}

// ------------------------------------------------------------------ governor

describe("S3-B1 · governor and dispatch (DX-95, DX-96)", () => {
  it("dispatches one job per active slot; the next stays QUEUED with its position until the first terminal result releases the slot", async () => {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const binding = await bind(h);
    const sessionId = await session(h);
    const first = (await h.service.create(h.actor, { session_id: sessionId, spec: episodesSpec(binding), idempotency_key: "create-a-000001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    expect(first.status).toBe("QUEUED");
    await h.outbox.flush();
    expect(transport.jobs).toHaveLength(1);
    const job = transport.jobs[0]!;
    expect(AiNativeAnalysisJobSchema.safeParse(job).success).toBe(true);
    expect(job).toMatchObject({ analysis_id: first.analysis_id, labels_allowed: true, bars: { binding_ref: binding.binding_ref, coverage: "COMPLETE" } });
    expect(job.bars!.bars).toHaveLength(96);
    expect(job.bars!.digest).toBe(sha256Digest(job.bars!.bars));
    // Dispatched is not running: still QUEUED (never optimistic), first in line, with its reservation.
    const dispatched = await h.service.get(h.actor, first.analysis_id);
    expect(dispatched.attempts[0]).toMatchObject({ status: "QUEUED", queue_position: 1 });
    expect(dispatched.attempts[0]!.reservation_ref).toMatch(/^rsv_/);

    const second = (await h.service.create(h.actor, { session_id: sessionId, spec: episodesSpec(binding, { question: "Second" }), idempotency_key: "create-b-000001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    expect(transport.jobs).toHaveLength(1);
    const waiting = await h.service.get(h.actor, second.analysis_id);
    expect(waiting.attempts[0]).toMatchObject({ status: "QUEUED", queue_position: 2, reservation_ref: null });
    expect(await h.service.axis(USER, WS, sessionId)).toMatchObject({ profile: "analysis_v1", active: 1, queued: 1, budget: { analyses_remaining: 3 } });
    expect(analysisReceiptOf(waiting, 1)).toMatchObject({ status: "QUEUED", queue_position: 2 });

    await h.ingest.ingest(runningOf(job));
    expect((await h.service.get(h.actor, first.analysis_id)).status).toBe("RUNNING");
    await h.ingest.ingest(succeededOf(job, [{ value: "1" }]));
    await h.outbox.flush();
    expect(transport.jobs).toHaveLength(2);
    expect(transport.jobs[1]!.analysis_id).toBe(second.analysis_id);
    expect(h.store.state.reservations.filter((row) => row.state === "ACTIVE")).toHaveLength(1);
  });

  it("refuses create with 503 when no runner is configured (UnavailableAnalysisTransport) and queues nothing", async () => {
    const h = harness({ transport: { name: "UNAVAILABLE", available: () => false, publish: async () => undefined } });
    const sessionId = await session(h);
    const refused = await rejection(h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-none-0001" }, { origin: "USER", taskId: null, taskKind: null }));
    expect(refused).toMatchObject({ code: "ANALYSIS_RESOURCE_UNAVAILABLE", status: 503 });
    expect(h.store.state.analyses).toHaveLength(0);
  });

  it("fails an expired lease WORKER_LEASE_EXPIRED and refuses the late result", async () => {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const sessionId = await session(h);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec: { ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, wall_ms: 1 } }, idempotency_key: "create-lease-001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    for (const row of h.store.state.reservations) row.lease_expires_utc_ms = 0;
    expect(await h.governor.sweep()).toEqual([created.attempts[0]!.attempt_id]);
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.attempts[0]).toMatchObject({ status: "FAILED", terminal_reason: "WORKER_LEASE_EXPIRED" });
    expect(await rejection(h.ingest.ingest(succeededOf(transport.jobs[0]!, [{ value: "1" }])))).toMatchObject({ code: "ANALYSIS_RESULT_CONFLICT", status: 409 });
    expect(h.store.state.reservations[0]).toMatchObject({ state: "RELEASED", release_reason: "LEASE_EXPIRED" });
  });

  it("ends a job whose bars cannot be read FAILED (INPUT_BARS_UNAVAILABLE) and releases its slot", async () => {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const binding = await bind(h);
    const sessionId = await session(h);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec: episodesSpec(binding), idempotency_key: "create-bars-001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    (h.market as unknown as { scan: () => Promise<never> }).scan = async () => { throw new Error("source down"); };
    await h.outbox.flush();
    expect(transport.jobs).toHaveLength(0);
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.attempts[0]).toMatchObject({ status: "FAILED", terminal_reason: "INPUT_BARS_UNAVAILABLE" });
    expect(h.store.state.reservations[0]).toMatchObject({ state: "RELEASED", release_reason: "DISPATCH_FAILED" });
  });

  // S12-P7 (DX-331): a reservation is released once and never re-inserted (unique attempt_id), so a retry after a failed publish could never acquire.
  it("ends a job that cannot be handed to a worker FAILED (DISPATCH_FAILED) instead of leaving it QUEUED", async () => {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const sessionId = await session(h);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-publish-01" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    (transport as unknown as { publish: () => Promise<never> }).publish = async () => { throw new Error("EACCES: staging directory"); };
    await h.outbox.flush();
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.attempts[0]).toMatchObject({ status: "FAILED", terminal_reason: "DISPATCH_FAILED" });
    expect(h.store.state.reservations).toHaveLength(1);
    expect(h.store.state.reservations[0]).toMatchObject({ state: "RELEASED", release_reason: "DISPATCH_FAILED" });
    expect(h.store.state.outbox[0]!.acked_at_utc_ms).not.toBeNull();
  });

  it("ends a QUEUED attempt whose reservation was already released FAILED on the next claim, without a second reservation", async () => {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const sessionId = await session(h);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-publish-02" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    const attemptId = created.attempts[0]!.attempt_id;
    // The state a pre-DX-331 replica left behind: slot given back, claim kept, attempt still QUEUED.
    await h.store.withSystem((tx) => tx.releaseReservation(attemptId, "DISPATCH_FAILED", 1));
    for (const row of h.store.state.outbox) { row.acked_at_utc_ms = null; row.claimed_at_utc_ms = null; row.claim_owner = null; }
    await h.outbox.flush();
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.attempts[0]).toMatchObject({ status: "FAILED", terminal_reason: "DISPATCH_FAILED" });
    expect(h.store.state.reservations).toHaveLength(1);
    expect(h.store.state.outbox[0]!.acked_at_utc_ms).not.toBeNull();
  });
});

// ------------------------------------------------------------ ingest / rerun

describe("S3-B1 · result ingestion, artifacts and rerun", () => {
  async function dispatched(options: { root?: string } = {}) {
    const transport = new RecordingTransport();
    const h = harness({ transport, config: options.root ? { AI_NATIVE_ARTIFACT_ROOT: options.root } : {} });
    const sessionId = await session(h);
    const analysis = (await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-ing-0001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    return { h, transport, sessionId, analysis, job: transport.jobs[0]! };
  }

  it("is fenced and terminal-once: RUNNING replays, a second different terminal or a wrong fencing token is 409, an unknown attempt is the neutral 404", async () => {
    const { h, job } = await dispatched();
    expect(await h.ingest.ingest(runningOf(job))).toMatchObject({ status: "RUNNING", replayed: false });
    expect(await h.ingest.ingest(runningOf(job))).toMatchObject({ status: "RUNNING", replayed: true });
    expect(await rejection(h.ingest.ingest({ ...runningOf(job), fencing_token: 2 }))).toMatchObject({ code: "ANALYSIS_RESULT_CONFLICT" });
    expect(await h.ingest.ingest(succeededOf(job, [{ value: "1" }]))).toMatchObject({ status: "SUCCEEDED", replayed: false });
    expect(await h.ingest.ingest(succeededOf(job, [{ value: "1" }]))).toMatchObject({ status: "SUCCEEDED", replayed: true });
    expect(await rejection(h.ingest.ingest({ ...succeededOf(job, []), status: "FAILED", terminal_reason: "X_FAILED", artifacts: [], failure: { code: "X_FAILED", detail: "x" } }))).toMatchObject({ code: "ANALYSIS_RESULT_CONFLICT", status: 409 });
    expect(await rejection(h.ingest.ingest(runningOf(job)))).toMatchObject({ code: "ANALYSIS_RESULT_CONFLICT" });
    expect(await rejection(h.ingest.ingest({ ...runningOf(job), attempt_id: "ana_zzzzzzzzzzzzzzzzzzzz" }))).toMatchObject({ status: 404, message: NEUTRAL });
    // Append-only state log: QUEUED, RUNNING, SUCCEEDED, each once.
    expect(h.store.state.states.map((row) => row.status)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(h.store.state.reservations[0]).toMatchObject({ state: "RELEASED", release_reason: "TERMINAL_RESULT" });
  });

  it("types every artifact that does not verify as NOT_PERSISTED (digest mismatch, no artifact root, missing staged file)", async () => {
    const { h, job, analysis } = await dispatched();
    const good = succeededOf(job, [{ value: "1" }]);
    const result: AiNativeAnalysisResultIngest = {
      ...good,
      artifacts: [
        { ...good.artifacts[0]!, artifact_key: "bad_digest", digest: `sha256:${"0".repeat(64)}` },
        { ...good.artifacts[0]!, artifact_key: "staged", storage: "STAGED", inline_rows: null, staged_ref: "staged.jsonl" },
        good.artifacts[0]!,
      ],
    };
    await h.ingest.ingest(result);
    const view = await h.service.get(h.actor, analysis.analysis_id);
    const byKey = Object.fromEntries(view.artifacts.map((item) => [item.artifact_key, item]));
    expect(byKey.bad_digest).toMatchObject({ state: "NOT_PERSISTED", not_persisted_reason: "ARTIFACT_DIGEST_MISMATCH", digest: null, inline_rows: null });
    expect(byKey.staged).toMatchObject({ state: "NOT_PERSISTED", not_persisted_reason: "ARTIFACT_ROOT_NOT_CONFIGURED" });
    expect(byKey.spread).toMatchObject({ state: "READY", inline_rows: [{ value: "1" }] });
    openApiValidator(DOCUMENT, "AiNativeAnalysis").assert(view);
  });

  // S12-P12 (QE-P12-worker-limits on the d1113d4a cell): the file transport keeps a result whose ingest failed for the next
  // poll; the first try had already moved the staged file, so the retry recorded STAGED_FILE_MISSING and the rows were orphaned.
  it("keeps a staged artifact when the first ingest of the result fails after the move and the next poll ingests it again", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-artifacts-"));
    const { h, job, analysis } = await dispatched({ root });
    const lines = Array.from({ length: 2_500 }, (_, index) => JSON.stringify({ index, value: `${index}.5` })).join("\n") + "\n";
    const { artifactDir } = stagingDirectory(root, job.analysis_id, job.attempt_id);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(join(artifactDir, "features.jsonl"), lines);
    const digest = `sha256:${createHash("sha256").update(lines).digest("hex")}`;
    const partial = sample("result.partial.truncated.json") as unknown as AiNativeAnalysisResultIngest;
    const result: AiNativeAnalysisResultIngest = {
      ...partial, analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
      artifacts: [{ ...partial.artifacts[0]!, rows_count: 2_500, inline_rows: [{ index: 0, value: "0.5" }], digest, size_bytes: Buffer.byteLength(lines) }],
      reproducibility: { ...partial.reproducibility!, code_digest: job.code.digest }, // S12-P14 (DX-371): the job's code digest
    };
    const original = h.store.withSystem.bind(h.store);
    let failNext = true;
    h.store.withSystem = <T>(work: Parameters<typeof original<T>>[0]) => original<T>((tx) => work(!failNext ? tx : new Proxy(tx, {
      get(target, property, receiver) {
        if (property === "insertArtifact") {
          return async () => { failNext = false; throw new AiNativeError("AI_NATIVE_UNAVAILABLE", "AI Native is temporarily unavailable; retry shortly.", 503); };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    })));
    expect(await rejection(h.ingest.ingest(result))).toMatchObject({ status: 503 });
    expect(await h.ingest.ingest(result)).toMatchObject({ status: "PARTIAL", replayed: false });
    const view = await h.service.get(h.actor, analysis.analysis_id);
    expect(view.artifacts).toHaveLength(1);
    expect(view.artifacts[0]).toMatchObject({ state: "READY", rows_count: 2_500, not_persisted_reason: null });
    const page = await h.service.rows(h.actor, analysis.analysis_id, view.cursor!);
    expect(page).toMatchObject({ offset: 1, rows_count: 2_500 });
    expect(page.rows[0]).toEqual({ index: 1, value: "1.5" });
  });

  it("finalizes a staged file (hash, size, move) and serves its rows by cursor; tells a truncated PARTIAL from a TIMED_OUT", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-artifacts-"));
    const { h, job, analysis } = await dispatched({ root });
    const lines = Array.from({ length: 2_500 }, (_, index) => JSON.stringify({ index, value: `${index}.5` })).join("\n") + "\n";
    const { artifactDir } = stagingDirectory(root, job.analysis_id, job.attempt_id);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(join(artifactDir, "features.jsonl"), lines);
    const digest = `sha256:${createHash("sha256").update(lines).digest("hex")}`;
    const partial = sample("result.partial.truncated.json") as unknown as AiNativeAnalysisResultIngest;
    await h.ingest.ingest({
      ...partial, analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
      artifacts: [{ ...partial.artifacts[0]!, rows_count: 2_500, inline_rows: [{ index: 0, value: "0.5" }], digest, size_bytes: Buffer.byteLength(lines) }],
      reproducibility: { ...partial.reproducibility!, code_digest: job.code.digest }, // S12-P14 (DX-371): the job's code digest
    });
    const view = await h.service.get(h.actor, analysis.analysis_id);
    expect(view.status).toBe("PARTIAL");
    expect(view.attempts[0]).toMatchObject({ terminal_reason: "OUTPUT_CAP_REACHED" });
    expect(view.artifacts[0]).toMatchObject({ state: "READY", truncated: true, coverage: "PARTIAL", rows_count: 2_500 });
    expect(existsSync(join(artifactDir, "features.jsonl"))).toBe(false);
    expect(view.cursor).not.toBeNull();
    const page = await h.service.rows(h.actor, analysis.analysis_id, view.cursor!);
    // The cursor starts after the inline preview row; pages hold at most 2 000 rows.
    expect(page).toMatchObject({ offset: 1, rows_count: 2_500 });
    expect(page.rows[0]).toEqual({ index: 1, value: "1.5" });
    expect(page.rows.length).toBe(2_000);
    expect(page.coverage).toBe("PARTIAL");
    openApiValidator(DOCUMENT, "AiNativeArtifactRowsPage").assert(page);
    const rest = await h.service.rows(h.actor, analysis.analysis_id, page.next_cursor!);
    expect(rest).toMatchObject({ offset: 2_001, next_cursor: null, coverage: "PARTIAL" });
    expect(rest.rows).toHaveLength(499);
    expect(analysisReceiptOf(view, 1)).toMatchObject({ status: "PARTIAL", truncated: true, coverage: "PARTIAL" });

    // A timeout is its own terminal status, never "truncated".
    const timedOut = await dispatched();
    const sampleTimedOut = sample("result.timed_out.json") as unknown as AiNativeAnalysisResultIngest;
    await timedOut.h.ingest.ingest({ ...sampleTimedOut, analysis_id: timedOut.job.analysis_id, attempt_id: timedOut.job.attempt_id, fencing_token: timedOut.job.fencing_token,
      reproducibility: { ...sampleTimedOut.reproducibility!, code_digest: timedOut.job.code.digest } }); // S12-P14 (DX-371)
    const late = await timedOut.h.service.get(timedOut.h.actor, timedOut.analysis.analysis_id);
    expect(late.attempts[0]).toMatchObject({ status: "TIMED_OUT", terminal_reason: "WALL_TIME_LIMIT" });
    expect(analysisReceiptOf(late, 1)).toMatchObject({ status: "TIMED_OUT", truncated: false });
  });

  it("keeps earlier attempts and artifacts on Rerun · same binding, and replays by idempotency key", async () => {
    const { h, job, analysis, transport } = await dispatched();
    await h.ingest.ingest(succeededOf(job, [{ value: "1" }]));
    const rerun = await h.service.rerun(h.actor, analysis.analysis_id, "rerun-00000001", { origin: "USER", taskId: null, taskKind: null });
    expect(rerun.replayed).toBe(false);
    expect(rerun.analysis.attempts.map((item) => [item.ordinal, item.status])).toEqual([[1, "SUCCEEDED"], [2, "QUEUED"]]);
    expect(rerun.analysis.artifacts.map((item) => item.attempt_id)).toEqual([job.attempt_id]);
    expect((await h.service.rerun(h.actor, analysis.analysis_id, "rerun-00000001", { origin: "USER", taskId: null, taskKind: null })).replayed).toBe(true);
    await h.outbox.flush();
    expect(transport.jobs.at(-1)).toMatchObject({ attempt_ordinal: 2, fencing_token: 2 });
    // The old attempt's token no longer writes.
    expect(await rejection(h.ingest.ingest({ ...runningOf(job), attempt_id: transport.jobs.at(-1)!.attempt_id }))).toMatchObject({ code: "ANALYSIS_RESULT_CONFLICT" });
  });

  it("answers missing and foreign analyses with one neutral 404", async () => {
    const { h, analysis } = await dispatched();
    expect(await rejection(h.service.get({ actorUserId: OTHER, workspaceId: WS }, analysis.analysis_id))).toMatchObject({ code: "ANALYSIS_NOT_READABLE", status: 404, message: NEUTRAL });
    expect(await rejection(h.service.get(h.actor, "an_zzzzzzzzzzzzzzzzzzzz"))).toMatchObject({ status: 404, message: NEUTRAL });
  });
});

// ------------------------------------------------------------------- ingress

describe("S3-B1 · worker ingress accepts only the signed analysis worker principal", () => {
  const SECRET = "test-principal-secret-0123456789";
  function token(principalId: string, authn: string[] = ["ai_native_analysis_writer"]) {
    return new PrincipalService(SECRET).sign({ principalId, username: principalId, accessSubject: null, accessEmail: null, role: "ADMIN", authnMethods: authn,
      sessionId: "worker", mustChangePassword: false, issuedAt: "" } as never);
  }

  it("503 without the secret, 403 for a missing or foreign principal, 400 when the path and body ids differ, 200 for the worker", async () => {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const sessionId = await session(h);
    await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-ingress-01" }, { origin: "USER", taskId: null, taskKind: null });
    await h.outbox.flush();
    const job = transport.jobs[0]!;
    const body = runningOf(job);
    const request = (header?: string) => ({ headers: header ? { "x-portal-principal": header } : {} }) as never;
    const unconfigured = new AiNativeAnalysisIngressController(h.ingest, { ...h.cfg, INTERNAL_PRINCIPAL_SECRET: undefined } as never);
    expect(await rejection(unconfigured.result(request(token("ai-native-analysis-worker")), job.analysis_id, job.attempt_id, body))).toMatchObject({ code: "ANALYSIS_INGRESS_UNAVAILABLE", status: 503 });
    const controller = new AiNativeAnalysisIngressController(h.ingest, h.cfg);
    expect(await rejection(controller.result(request(), job.analysis_id, job.attempt_id, body))).toMatchObject({ code: "ANALYSIS_INGRESS_FORBIDDEN", status: 403, message: NEUTRAL });
    expect(await rejection(controller.result(request(token("research-progress-worker", ["research_progress_writer"])), job.analysis_id, job.attempt_id, body))).toMatchObject({ code: "ANALYSIS_INGRESS_FORBIDDEN" });
    expect(await rejection(controller.result(request(token("ai-native-analysis-worker", ["password"])), job.analysis_id, job.attempt_id, body))).toMatchObject({ code: "ANALYSIS_INGRESS_FORBIDDEN" });
    expect(await rejection(controller.result(request(token("ai-native-analysis-worker")), job.analysis_id, "ana_zzzzzzzzzzzzzzzzzzzz", body))).toMatchObject({ code: "ANALYSIS_RESULT_INVALID", status: 400 });
    expect(await rejection(controller.result(request(token("ai-native-analysis-worker")), job.analysis_id, job.attempt_id, { ...body, status: "DONE" }))).toMatchObject({ code: "ANALYSIS_RESULT_INVALID" });
    expect(await controller.result(request(token("ai-native-analysis-worker")), job.analysis_id, job.attempt_id, body)).toMatchObject({ status: "RUNNING", replayed: false });
    const off = new AiNativeAnalysisIngressController(h.ingest, { ...h.cfg, FEATURE_AI_NATIVE_ANALYSIS: "false" });
    expect(await rejection(off.result(request(token("ai-native-analysis-worker")), job.analysis_id, job.attempt_id, body))).toMatchObject({ code: "AI_NATIVE_ANALYSIS_NOT_ENABLED", status: 404 });
  });
});

// --------------------------------------------------------------------- tools

describe("S3-B1 · analysis tools", () => {
  function context(h: Harness, sessionId: string | undefined, pins: AiNativeContextRef[]): ToolExecutionContext {
    return { contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS, nowUtcMs: Date.now(), sessionId, attemptId: "att_abcdefghijklmnopqrst", toolCallId: `tc_${Math.random().toString(36).slice(2, 10)}` };
  }
  function executor(h: Harness) {
    return new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_ANALYSIS_TOOL_SERVICES ? ({ market: h.market, analyses: h.service } as T) : null) });
  }

  it("appends four catalog rows with strict v1 arguments and registry entries", () => {
    const expected = [["market.resolve_context", "READ_AUTHORIZED"], ["market.read_bars", "READ_AUTHORIZED"], ["market.find_episodes", "ANALYZE_BOUNDED"], ["analysis.execute", "ANALYZE_BOUNDED"]];
    // S4-B1 appends the draft tools after these four rows.
    const start = AI_NATIVE_TOOL_CATALOG.findIndex((tool) => tool.name === "market.resolve_context");
    expect(AI_NATIVE_TOOL_CATALOG.slice(start, start + 4).map((tool) => [tool.name, tool.effect_class])).toEqual(expected);
    for (const [name] of expected) {
      expect(aiNativeToolRegistry()[name!], name).toBeDefined();
      expect(checkToolCall({ name, arguments: { workspace_id: WS }, arguments_complete: true }, "ASK")).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    }
    expect(checkToolCall({ name: "analysis.execute", arguments: { spec: FORMULA_SPEC }, arguments_complete: true }, "BUILD")).toMatchObject({ ok: true });
  });

  it("resolves, refuses an unpinned MARKET read, reads a pinned page with a continuation, and scans episodes into an ANALYSIS_RECEIPT", async () => {
    const h = harness();
    const tools = executor(h);
    const sessionId = await session(h);
    const resolved = await tools.execute("market.resolve_context", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END } }, context(h, sessionId, []));
    expect(resolved.card).toMatchObject({ kind: "READ_RECEIPT", operation_id: "aiNativeMarketContextResolveV1", group: "market_context", source_kind: "FIXTURE", complete: true });
    const ref = (resolved.card as contract.AiNativeReadReceipt).ref.binding_ref!;
    await expect(tools.execute("market.read_bars", { binding_ref: ref }, context(h, sessionId, []))).rejects.toMatchObject({ outcome: "DENIED", failureCode: "TOOL_REF_NOT_PINNED" });
    const pins = [{ ref_kind: "MARKET" as const, ref }];
    const bars = await tools.execute("market.read_bars", { binding_ref: ref, limit: 96 }, context(h, sessionId, pins));
    expect(bars.content.length).toBeLessThanOrEqual(8_192);
    const card = bars.card as contract.AiNativeReadReceipt;
    expect(card).toMatchObject({ operation_id: "aiNativeMarketContextBarsV1", truncated: true, complete: false });
    expect(card.continuation).toMatch(/^t:[0-9]+$/);
    expect(JSON.parse(bars.content).next_cursor).toBe(card.continuation);
    expect(contract.AiNativeReadReceiptSchema.safeParse(card).success).toBe(true);
    const episodes = await tools.execute("market.find_episodes", { binding_ref: ref, predicate: PREDICATE, horizon_bars: 4, labels_allowed: true }, context(h, sessionId, pins));
    expect(episodes.card).toMatchObject({ kind: "ANALYSIS_RECEIPT", analysis_kind: "EPISODES", status: "SUCCEEDED", binding_ref: ref, queue_position: null });
    openApiValidator(DOCUMENT, "AiNativeAnalysisReceipt").assert(episodes.card);
    expect(episodes.summary).toContain("8 matched of 96 candidates");
  });

  it("fails typed while the analysis flag is off and refuses DATASET in process", async () => {
    const off = harness({ config: { FEATURE_AI_NATIVE_ANALYSIS: "false" } });
    await expect(executor(off).execute("market.resolve_context", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END } }, context(off, undefined, [])))
      .rejects.toMatchObject({ outcome: "FAILED", failureCode: "AI_NATIVE_ANALYSIS_NOT_ENABLED" });
    const h = harness();
    const refused = await executor(h).execute("market.resolve_context", { source_kind: "DATASET", dataset_id: "binance_spot_1h", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END } }, context(h, undefined, [])).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ToolOutcomeError);
    expect(refused).toMatchObject({ outcome: "FAILED", failureCode: "MARKET_BINDING_NOT_RESOLVABLE" });
  });

  it("runs analysis.execute to its terminal result and reports QUEUED honestly when nothing picks the job up", async () => {
    const fast = harness({ transport: new InstantTransport() });
    const sessionId = await session(fast);
    const done = await executor(fast).execute("analysis.execute", { spec: FORMULA_SPEC }, context(fast, sessionId, []));
    expect(done.card).toMatchObject({ kind: "ANALYSIS_RECEIPT", status: "SUCCEEDED", analysis_kind: "FORMULA", binding_ref: null });
    const slow = harness();
    const slowSession = await session(slow);
    const spec = { ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, wall_ms: 1 } };
    const signal = AbortSignal.timeout(300);
    const queued = await executor(slow).execute("analysis.execute", { spec }, { ...context(slow, slowSession, []), signal });
    expect(queued.card).toMatchObject({ status: "QUEUED", queue_position: 1 });
    expect(queued.summary).toContain("queued at position 1");
  });

  it("adds the compute axis to the session snapshot without changing anything else", async () => {
    const h = harness();
    const sessionId = await session(h);
    const sessions = new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null, h.service);
    const { body } = await sessions.snapshot({ actorUserId: USER }, sessionId, null);
    expect(body.axes.compute).toEqual({ profile: "analysis_v1", active: 0, queued: 0, budget: { analyses_remaining: 5, cpu_ms_remaining: 300_000 } });
    expect(contract.AiNativeSessionSnapshotSchema.safeParse(body).success).toBe(true);
    openApiValidator(DOCUMENT, "SessionSnapshot").assert(body);
    const plain = await new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null).snapshot({ actorUserId: USER }, sessionId, null);
    expect(plain.body.axes.compute).toBeUndefined();
  });
});

// ------------------------------------------------------- S3-B1-F1 read model

/** The PLOT_SPEC row the worker writes for EVENT_STUDY (`run_job.py`, `mean_path_plot`), verbatim. */
const WORKER_PLOT_ROW = {
  spec_version: "ai_native.plot.v1", mark: "line", data_ref: "mean_path", x_field: "k",
  x_title: "bars from event", y_field: "mean_rel_close", y_title: "mean close / event close - 1",
  rule_x: 0, null_policy: "gap", title: "Mean close path around matched events",
};

describe("S3-B1-F1 · enforcement, rendered code and the PLOT_SPEC row on the public analysis", () => {
  async function dispatchedFormula() {
    const transport = new RecordingTransport();
    const h = harness({ transport });
    const sessionId = await session(h);
    const analysis = (await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-f1-00001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    return { h, analysis, job: transport.jobs[0]! };
  }

  it("persists the worker's enforcement record on the terminal attempt and exposes it; null when the worker did not report it", async () => {
    const { h, analysis, job } = await dispatchedFormula();
    const enforcement = { rlimit_as: "NOT_ENFORCED", rlimit_cpu: "ENFORCED", wall_alarm: "ENFORCED", network: "BEST_EFFORT", container: "NOT_ENFORCED" } as const;
    const queued = await h.service.get(h.actor, analysis.analysis_id);
    expect(queued.attempts[0]!.enforcement).toBeNull();
    await h.ingest.ingest(succeededOf(job, [{ value: "1" }], { enforcement }));
    const view = await h.service.get(h.actor, analysis.analysis_id);
    expect(view.attempts[0]!.enforcement).toEqual(enforcement);
    expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeAnalysis").assert(view);
    // A rerun whose worker reports nothing, and a control-side terminal, carry null; the first attempt keeps its record.
    const rerun = await h.service.rerun(h.actor, analysis.analysis_id, "rerun-f1-000001", { origin: "USER", taskId: null, taskKind: null });
    await h.ingest.failByControl(rerun.analysis.attempts[1]!.attempt_id, "FAILED", "WORKER_RESULT_MISSING", "no result");
    const after = await h.service.get(h.actor, analysis.analysis_id);
    expect(after.attempts.map((item) => item.enforcement)).toEqual([enforcement, null]);
    // An attempt document from before B1-F1 (no key) still parses.
    const { enforcement: _omit, ...legacy } = after.attempts[0]!;
    expect(contract.AiNativeAnalysisAttemptSchema.safeParse(legacy).success).toBe(true);
    expect(contract.AiNativeAnalysisAttemptSchema.safeParse({ ...legacy, enforcement: { rlimit_as: "MAYBE" } }).success).toBe(false);
  });

  it("returns code.rendered: exactly the string the job carried, whose sha256 is code.digest", async () => {
    const { h, analysis, job } = await dispatchedFormula();
    const view = await h.service.get(h.actor, analysis.analysis_id);
    expect(view.code.rendered).toBe(job.code.rendered);
    expect(sha256Digest(view.code.rendered!)).toBe(view.code.digest);
    expect(JSON.parse(view.code.rendered!)).toEqual({ kind: "FORMULA", definition_version: "formula.v1", parameters: FORMULA_SPEC.parameters });
    openApiValidator(DOCUMENT, "AiNativeAnalysis").assert(view);
    // The in-process episode analysis renders its code the same way.
    const binding = await bind(h);
    const sessionId = view.session_id;
    const set = await h.service.episodes(h.actor, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, session_id: sessionId, idempotency_key: "scan-f1-000001" }), { origin: "USER", taskId: null, taskKind: null });
    const scanned = await h.service.get(h.actor, set.analysis_id!);
    expect(sha256Digest(scanned.code.rendered!)).toBe(scanned.code.digest);
  });

  it("types the worker's PLOT_SPEC row in zod and OpenAPI, and stores a PLOT_SPEC of any other shape NOT_PERSISTED (PLOT_SPEC_INVALID)", async () => {
    expect(contract.AiNativePlotSpecRowSchema.safeParse(WORKER_PLOT_ROW).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativePlotSpecRow").assert(WORKER_PLOT_ROW);
    for (const bad of [{ bucket: "0.4", count: 3 }, { ...WORKER_PLOT_ROW, mark: "area" }, { ...WORKER_PLOT_ROW, script: "x" }, { ...WORKER_PLOT_ROW, null_policy: "zero" }]) {
      expect(contract.AiNativePlotSpecRowSchema.safeParse(bad).success).toBe(false);
      expect(openApiValidator(DOCUMENT, "AiNativePlotSpecRow").check(bad)).toBe(false);
    }
    const { h, analysis, job } = await dispatchedFormula();
    const inline = (key: string, rows: Record<string, string | number | null>[]) => {
      const text = canonicalJson(rows);
      return { artifact_key: key, kind: "PLOT_SPEC" as const, schema_version: "ai_native.artifact.plot_spec.v1", title: key, storage: "INLINE" as const,
        columns: Object.keys(rows[0]!), rows_count: rows.length, inline_rows: rows, staged_ref: null, digest: sha256Digest(text), size_bytes: Buffer.byteLength(text, "utf8"),
        coverage: "COMPLETE" as const, truncated: false, not_persisted_reason: null };
    };
    const result = succeededOf(job, [{ value: "1" }]);
    result.artifacts.push(inline("good_plot", [WORKER_PLOT_ROW]), inline("loose_plot", [{ bucket: "0.4", count: 3 }]));
    await h.ingest.ingest(result);
    const view = await h.service.get(h.actor, analysis.analysis_id);
    const byKey = Object.fromEntries(view.artifacts.map((item) => [item.artifact_key, item]));
    expect(byKey.good_plot).toMatchObject({ kind: "PLOT_SPEC", state: "READY", inline_rows: [WORKER_PLOT_ROW] });
    expect(byKey.loose_plot).toMatchObject({ kind: "PLOT_SPEC", state: "NOT_PERSISTED", not_persisted_reason: "PLOT_SPEC_INVALID", inline_rows: null });
    expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
    // The public manifest never carries a READY PLOT_SPEC with loose rows.
    expect(contract.AiNativeArtifactManifestSchema.safeParse({ ...byKey.good_plot, inline_rows: [{ bucket: "0.4", count: 3 }] }).success).toBe(false);
  });
});

// -------------------------------------------------------------------- routes

const ROUTES: Array<[method: "GET" | "POST", url: string]> = [
  ["POST", "/api/v1/quantbt/ai-native/market-context/resolve"],
  ["GET", "/api/v1/quantbt/ai-native/market-context/mkt_aaaaaaaaaaaaaaaaaaaa"],
  ["GET", "/api/v1/quantbt/ai-native/market-context/mkt_aaaaaaaaaaaaaaaaaaaa/bars"],
  ["POST", "/api/v1/quantbt/ai-native/market-context/mkt_aaaaaaaaaaaaaaaaaaaa/episodes"],
  ["POST", "/api/v1/quantbt/ai-native/analyses"],
  ["GET", "/api/v1/quantbt/ai-native/analyses?session_id=ses_aaaaaaaaaaaaaaaaaaaa"],
  ["GET", "/api/v1/quantbt/ai-native/analyses/an_aaaaaaaaaaaaaaaaaaaa"],
  ["POST", "/api/v1/quantbt/ai-native/analyses/an_aaaaaaaaaaaaaaaaaaaa/attempts"],
  ["GET", "/api/v1/quantbt/ai-native/analyses/an_aaaaaaaaaaaaaaaaaaaa/rows?cursor=x"],
];

async function boot(flags: { ai: "true" | "false"; analysis: "true" | "false" }) {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: flags.ai, FEATURE_AI_NATIVE_ANALYSIS: flags.analysis });
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  pool.on("error", () => undefined);
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

describe("S3-B1 · the nine routes and the ingress are gated by both flags", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let analysisOff: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot({ ai: "false", analysis: "true" });
    analysisOff = await boot({ ai: "true", analysis: "false" });
    on = await boot({ ai: "true", analysis: "true" });
  });

  afterAll(async () => {
    for (const item of [off, analysisOff, on]) {
      await item?.app.close();
      await item?.pool.end().catch(() => undefined);
    }
  });

  it("answers 404 AI_NATIVE_NOT_ENABLED, then 404 AI_NATIVE_ANALYSIS_NOT_ENABLED, then 401 without a Portal session", async () => {
    for (const [method, url] of ROUTES) {
      const payload = method === "GET" ? undefined : {};
      const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-s3-1" }, payload });
      expect(gated.statusCode, `${method} ${url}`).toBe(404);
      expect(gated.json()).toEqual({ error: { code: "AI_NATIVE_NOT_ENABLED", message: NEUTRAL }, request_id: "req-s3-1" });
      const dark = await analysisOff.app.inject({ method, url, headers: { "x-request-id": "req-s3-2" }, payload });
      expect(dark.statusCode, `${method} ${url}`).toBe(404);
      expect(dark.json()).toEqual({ error: { code: "AI_NATIVE_ANALYSIS_NOT_ENABLED", message: NEUTRAL }, request_id: "req-s3-2" });
      const anonymous = await on.app.inject({ method, url, payload });
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
    }
    const url = "/internal/ai-native/analysis/an_aaaaaaaaaaaaaaaaaaaa/attempts/ana_aaaaaaaaaaaaaaaaaaaa";
    expect((await analysisOff.app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(404);
    const forbidden = await on.app.inject({ method: "POST", url, payload: {} });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error).toEqual({ code: "ANALYSIS_INGRESS_FORBIDDEN", message: NEUTRAL });
  });
});

// ------------------------------------------------------------- local runner

const PYTHON = (() => {
  try {
    execFileSync("python3", ["-c", "import sys; assert sys.version_info >= (3, 10)"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!PYTHON)("S3-B1 · LocalSubprocessRunner runs the real S3-C1 worker (skipped only without python3 ≥ 3.10)", () => {
  function runnerHarness(root: string, python = "python3") {
    const h = harness({ config: { AI_NATIVE_ARTIFACT_ROOT: root, AI_NATIVE_ANALYSIS_PYTHON: python }, transport: (cfg, ingest) => new LocalSubprocessRunner(cfg, ingest) });
    return { h, runner: h.transport as LocalSubprocessRunner };
  }

  it("launches python3 -I -B <worker>/worker.py --job --out --artifact-dir with the documented argv", () => {
    const command = localRunnerCommand({ AI_NATIVE_ANALYSIS_WORKER_DIR: "apps/portal/backend/src/portal_api/ai_native", AI_NATIVE_ANALYSIS_PYTHON: "python3", AI_NATIVE_ARTIFACT_ROOT: "" },
      { job: "/s/job.json", out: "/s/result.json", artifactDir: "/s/artifacts" });
    expect(command).toEqual({ command: "python3", args: ["-I", "-B", join(WORKER_DIR, "worker.py"), "--job", "/s/job.json", "--out", "/s/result.json", "--artifact-dir", "/s/artifacts"], cwd: WORKER_DIR });
    expect(existsSync(join(WORKER_DIR, "worker.py"))).toBe(true);
  });

  it("runs an EPISODES job through dispatch, observes RUNNING, and ingests the worker's result with the same counts and events as the TypeScript scan", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-runner-"));
    const { h, runner } = runnerHarness(root);
    const binding = await bind(h);
    const sessionId = await session(h);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec: episodesSpec(binding), idempotency_key: "create-run-00001" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    await runner.whenIdle();
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.attempts[0]!.transitions.map((item) => item.status)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    expect(view.attempts[0]!.reproducibility).toMatchObject({ worker_package: "ai_native_analysis", definitions_version: "episodes.v1" });
    expect(view.attempts[0]!.stderr_tail).toContain("limits:");
    const ts = await h.service.episodes(h.actor, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({ predicate: PREDICATE, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, labels_allowed: true }), { origin: "USER", taskId: null, taskKind: null });
    expect(view.episode_set!.counts).toEqual(ts.counts);
    expect(canonicalJson(view.episode_set!.events)).toBe(canonicalJson(ts.events));
    expect(view.artifacts.every((item) => item.state === "READY")).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeAnalysis").assert(view);
    expect(h.store.state.reservations[0]).toMatchObject({ state: "RELEASED", release_reason: "TERMINAL_RESULT" });
  }, 60_000);

  it("runs an EVENT_STUDY job and persists the worker's PLOT_SPEC row READY with its data artifact (S3-B1-F1)", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-runner-"));
    const { h, runner } = runnerHarness(root);
    const binding = await bind(h);
    const sessionId = await session(h);
    const spec = episodesSpec(binding, { kind: "EVENT_STUDY", definition_version: "event_study.v1", labels_allowed: false,
      parameters: { predicate: PREDICATE, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4, pre_bars: 2, price_definition: "CLOSE_TO_CLOSE" } } as Partial<AiNativeAnalysisSpec>);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec, idempotency_key: "create-run-study1" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    await runner.whenIdle();
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.status).toBe("SUCCEEDED");
    const plot = view.artifacts.find((item) => item.kind === "PLOT_SPEC")!;
    expect(plot).toMatchObject({ state: "READY", schema_version: contract.AI_NATIVE_PLOT_SPEC_SCHEMA_VERSION });
    expect(plot.inline_rows).toEqual([WORKER_PLOT_ROW]);
    const data = view.artifacts.find((item) => item.artifact_key === (plot.inline_rows![0] as typeof WORKER_PLOT_ROW).data_ref)!;
    expect(data).toMatchObject({ kind: "SERIES", state: "READY" });
    expect(data.columns).toEqual(expect.arrayContaining(["k", "mean_rel_close"]));
    expect(view.code.rendered).toBe(JSON.stringify(JSON.parse(view.code.rendered!)));
    openApiValidator(DOCUMENT, "AiNativeAnalysis").assert(view);
  }, 60_000);

  it("runs a FORMULA job (no binding) and returns the output series verbatim", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-runner-"));
    const { h, runner } = runnerHarness(root);
    const sessionId = await session(h);
    const created = (await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: "create-run-00002" }, { origin: "USER", taskId: null, taskKind: null })).analysis;
    await h.outbox.flush();
    await runner.whenIdle();
    const view = await h.service.get(h.actor, created.analysis_id);
    expect(view.status).toBe("SUCCEEDED");
    expect(view.artifacts[0]).toMatchObject({ artifact_key: "spread", state: "READY" });
    expect(view.artifacts[0]!.inline_rows!.every((row) => Object.values(row).every((cell) => typeof cell !== "number" || Number.isInteger(cell)))).toBe(true);
  }, 60_000);

  it("ends FAILED WORKER_RESULT_MISSING when the process exits without a result and RUNNER_SPAWN_FAILED when it cannot start", async () => {
    const root = mkdtempSync(join(tmpdir(), "ai-native-runner-"));
    for (const [python, reason] of [["false", "WORKER_RESULT_MISSING"], ["/nonexistent/python3", "RUNNER_SPAWN_FAILED"]] as const) {
      const { h, runner } = runnerHarness(root, python);
      const sessionId = await session(h);
      const created = (await h.service.create(h.actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: `create-fail-${reason.length}` }, { origin: "USER", taskId: null, taskKind: null })).analysis;
      await h.outbox.flush();
      await runner.whenIdle();
      const view = await h.service.get(h.actor, created.analysis_id);
      expect(view.attempts[0], python).toMatchObject({ status: "FAILED", terminal_reason: reason });
      expect(h.store.state.reservations[0]).toMatchObject({ state: "RELEASED" });
    }
  }, 60_000);
});
