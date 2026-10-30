/**
 * S11-C3 (BR-108, H:1094-1098) · the in-process operations metrics registry
 * and its observation points.
 *
 * Proves: the registry keeps the H:1096 measures as integer distributions
 * (count, sum, min, max, p50, p95) per label set, bounded in memory; a
 * measure never observed reads NOT_OBSERVED with null values (never 0); the
 * DB write rate reads NOT_INSTRUMENTED; a negative, fractional-garbage or
 * unknown observation is refused, never recorded; the export is one JSON line
 * through the existing Nest logger every `flushEvery` observations (no timer,
 * no external sink). Observation points, each failing before S11-C3: the turn
 * outbox claim (queue wait TURN), the gateway (TTFT, model latency, tool
 * latency), the analysis ingest (queue wait ANALYSIS, sandbox peak RSS,
 * artifact IO, preview latency) and the dispatcher (run admission delay).
 * Every number is labelled IN_PROCESS: it is never a deployment metric.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AI_NATIVE_PREVIEW_DEFINITION_VERSION } from "../src/ai-native/authoring/authoring.contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService } from "../src/ai-native/experiments/experiments.service";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import {
  AI_NATIVE_OPS_MEASURES,
  AI_NATIVE_OPS_METRICS,
  AI_NATIVE_PREVIEW_DEFINITION,
  AiNativeOpsMetrics,
  observeAnalysisTerminal,
  observeReviewDelay,
} from "../src/ai-native/metrics/ops-metrics";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { ScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { testConfig } from "./harness";

const WS = "ws_c3m_a";
const USER = "usr_c3m_a";
let keySeq = 0;
const key = (kind: string) => `c3m-${kind}-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  constructor(public t = 1_795_000_000_000, private readonly step = 5) {
    super();
  }
  override now(): number {
    this.t += this.step;
    return this.t;
  }
}

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sample = (name: string): any => JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples", name), "utf8"));

const series = (registry: AiNativeOpsMetrics, measure: string) => registry.snapshot().series.filter((row) => row.measure === measure);

beforeEach(() => {
  AI_NATIVE_OPS_METRICS.reset();
});

describe("S11-C3 · BR-108 the registry", () => {
  it("names the H:1096 measures; never-observed reads NOT_OBSERVED with nulls; DB write rate NOT_OBSERVED until written (S11-E1 counter); the lane is IN_PROCESS", () => {
    expect(Object.keys(AI_NATIVE_OPS_MEASURES)).toEqual(["queue_wait_ms", "model_latency_ms", "ttft_ms", "tool_latency_ms", "preview_latency_ms",
      "sandbox_peak_rss_bytes", "db_write_rate", "artifact_io_bytes", "run_admission_delay_ms", "review_delay_ms"]);
    const registry = new AiNativeOpsMetrics({ logger: { log: () => undefined } });
    const snapshot = registry.snapshot();
    expect(snapshot).toMatchObject({ schema_version: "ai_native.ops_metrics.v1", lane: "IN_PROCESS", observations: 0, series: [] });
    expect(snapshot.measures.find((row) => row.measure === "ttft_ms")).toEqual({ measure: "ttft_ms", unit: "ms", state: "NOT_OBSERVED", count: 0 });
    // S11-E1 (C3 leftover): the DB write rate is a counter now; never written → NOT_OBSERVED (the read publishes count null).
    expect(snapshot.measures.find((row) => row.measure === "db_write_rate")).toMatchObject({ state: "NOT_OBSERVED", count: 0 });
    expect(snapshot.measures.find((row) => row.measure === "sandbox_peak_rss_bytes")?.unit).toBe("bytes");
    expect(AI_NATIVE_PREVIEW_DEFINITION).toBe(AI_NATIVE_PREVIEW_DEFINITION_VERSION);
  });

  it("keeps integer distributions per label set; refuses negative, non-finite, unknown and NOT_INSTRUMENTED observations", () => {
    const registry = new AiNativeOpsMetrics({ logger: { log: () => undefined } });
    for (const value of [10, 20, 30, 40, 1_000]) expect(registry.observe("tool_latency_ms", value, { tool: "market.read_bars", outcome: "SUCCEEDED" })).toBe(true);
    expect(registry.observe("tool_latency_ms", 7.6, { outcome: "FAILED", tool: "market.read_bars" })).toBe(true);
    expect(registry.observe("tool_latency_ms", -1)).toBe(false);
    expect(registry.observe("tool_latency_ms", Number.NaN)).toBe(false);
    expect(registry.observe("tool_latency_ms", Number.POSITIVE_INFINITY)).toBe(false);
    expect(registry.observe("db_write_rate", 3)).toBe(false);
    expect(registry.observe("nonsense_ms" as never, 3)).toBe(false);
    const rows = series(registry, "tool_latency_ms");
    expect(rows).toEqual([
      { measure: "tool_latency_ms", unit: "ms", labels: { outcome: "FAILED", tool: "market.read_bars" }, count: 1, sum: 8, min: 8, max: 8, p50: 8, p95: 8, retained: 1 },
      { measure: "tool_latency_ms", unit: "ms", labels: { outcome: "SUCCEEDED", tool: "market.read_bars" }, count: 5, sum: 1_100, min: 10, max: 1_000, p50: 30, p95: 1_000, retained: 5 },
    ]);
    expect(registry.snapshot().measures.find((row) => row.measure === "tool_latency_ms")).toEqual({ measure: "tool_latency_ms", unit: "ms", state: "MEASURED", count: 6 });
    expect(registry.snapshot().observations).toBe(6);
  });

  it("stays bounded: at most maxSamples retained per series and maxSeries series; count / sum / min / max stay exact", () => {
    const registry = new AiNativeOpsMetrics({ logger: { log: () => undefined }, maxSamples: 4, maxSeries: 2 });
    for (let i = 1; i <= 10; i += 1) registry.observe("queue_wait_ms", i, { queue: "TURN" });
    expect(series(registry, "queue_wait_ms")[0]).toMatchObject({ count: 10, sum: 55, min: 1, max: 10, retained: 4, p50: 8, p95: 10 });
    expect(registry.observe("queue_wait_ms", 1, { queue: "ANALYSIS" })).toBe(true);
    expect(registry.observe("queue_wait_ms", 1, { queue: "THIRD" })).toBe(false);
    expect(registry.snapshot()).toMatchObject({ dropped_series: 1 });
  });

  it("exports one JSON line through the logger every flushEvery observations and on flush(); never on a timer", () => {
    const lines: string[] = [];
    const registry = new AiNativeOpsMetrics({ logger: { log: (line: string) => lines.push(line) }, flushEvery: 3 });
    registry.observe("ttft_ms", 5);
    registry.observe("ttft_ms", 6);
    expect(lines).toHaveLength(0);
    registry.observe("ttft_ms", 7);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as { schema_version: string; lane: string; series: Array<{ measure: string; count: number }> };
    expect(parsed).toMatchObject({ schema_version: "ai_native.ops_metrics.v1", lane: "IN_PROCESS" });
    expect(parsed.series).toEqual([expect.objectContaining({ measure: "ttft_ms", count: 3 })]);
    registry.flush();
    expect(lines).toHaveLength(2);
    expect(new AiNativeOpsMetrics({ logger: { log: (line: string) => lines.push(line) } }).flush()).toMatchObject({ observations: 0 });
    expect(lines).toHaveLength(2);
  });

  it("the pure helpers: analysis terminal facts and review delay", () => {
    const registry = new AiNativeOpsMetrics({ logger: { log: () => undefined } });
    const usage = { elapsed_ms: 1, cpu_ms: 1, rss_peak_bytes: 4_096, io_read_bytes: null, io_write_bytes: null };
    observeAnalysisTerminal(registry, { definition_version: AI_NATIVE_PREVIEW_DEFINITION_VERSION, kind: "FORMULA" }, 1_000, 1_450,
      { status: "SUCCEEDED", usage },
      [{ state: "READY", size_bytes: 300 }, { state: "NOT_PERSISTED", size_bytes: null }, { state: "READY", size_bytes: 200 }]);
    expect(series(registry, "preview_latency_ms")).toEqual([expect.objectContaining({ labels: { status: "SUCCEEDED" }, count: 1, sum: 450 })]);
    expect(series(registry, "sandbox_peak_rss_bytes")).toEqual([expect.objectContaining({ labels: { runtime: "PREVIEW" }, sum: 4_096 })]);
    expect(series(registry, "artifact_io_bytes")).toEqual([expect.objectContaining({ labels: { direction: "FINALIZED" }, count: 1, sum: 500 })]);
    observeAnalysisTerminal(registry, { definition_version: "episodes.v1", kind: "EPISODES" }, 1_000, 1_450, { status: "FAILED", usage: null }, []);
    expect(series(registry, "preview_latency_ms")).toHaveLength(1);
    expect(series(registry, "sandbox_peak_rss_bytes")).toHaveLength(1);
    expect(series(registry, "artifact_io_bytes")).toHaveLength(1);
    observeReviewDelay(registry, 2_000, 2_750);
    observeReviewDelay(registry, 3_000, 2_000);
    expect(series(registry, "review_delay_ms")).toEqual([expect.objectContaining({ count: 1, sum: 750 })]);
  });
});

describe("S11-C3 · BR-108 observation points", () => {
  it("turn worker + gateway: queue wait TURN, TTFT, model latency and tool latency of a fixture turn with a tool call", async () => {
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    const clock = new StepClock();
    const fanout = new AiNativeEventsFanout();
    const gateway = new AgentGateway(sessions, new FixtureBridge(), fanout, clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessions, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    const service = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
    const messages = new AiNativeMessageService(sessions, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
    const user = { actorUserId: USER };
    const created = await service.create(user, { workspace_id: WS, mode: "ASK", idempotency_key: key("session") }, WS);
    await messages.send(user, created.session.session_id, { client_message_id: key("msg"), idempotency_key: key("send"), text: "fixture:read_evidence", mode: "ASK", context_revision: 1 });
    await worker.drain();
    const registry = AI_NATIVE_OPS_METRICS;
    expect(series(registry, "queue_wait_ms")).toEqual([expect.objectContaining({ labels: { queue: "TURN" }, count: 1 })]);
    expect(series(registry, "ttft_ms")).toEqual([expect.objectContaining({ labels: { phase: "START" }, count: 1 })]);
    // Two bridge steps: the tool call step, then the step after the tool results.
    expect(series(registry, "model_latency_ms")).toEqual([expect.objectContaining({ labels: { outcome: "COMPLETED", step: "AFTER_TOOLS" }, count: 1 }),
      expect.objectContaining({ labels: { outcome: "COMPLETED", step: "FIRST" }, count: 1 })]);
    const tools = series(registry, "tool_latency_ms");
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ labels: { tool: "research.read_evidence" }, count: 1 });
    expect(tools[0]!.min).toBeGreaterThanOrEqual(0);
  });

  it("analysis ingest: queue wait ANALYSIS on RUNNING, then sandbox peak RSS and artifact IO on the terminal result (once, not on a replay)", async () => {
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "" });
    const clock = new StepClock();
    const store = new AiNativeAnalysisMemoryStore();
    store.addMember(WS, USER);
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    const fanout = new AiNativeEventsFanout();
    const service = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
    const created = await service.create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("session") }, WS);
    const sessionId = created.session.session_id;
    store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    const jobs: Array<{ analysis_id: string; attempt_id: string; fencing_token: number }> = [];
    const transport = { name: "RECORDING", available: () => true, publish: async (_subject: string, job: { analysis_id: string; attempt_id: string; fencing_token: number }) => { jobs.push(job); } };
    const wakeup = new AiNativeAnalysisWakeup();
    const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
    const market = new AiNativeMarketContextService(store, clock, cfg, null, null);
    const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup);
    const analyses = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport as never, fanout);
    const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport as never, ingest, clock, cfg, wakeup);
    const spec = sample("job.formula.json").spec;
    const analysis = (await analyses.create({ actorUserId: USER, workspaceId: WS }, { session_id: sessionId, spec, idempotency_key: key("analysis") } as never,
      { origin: "USER", taskId: null, taskKind: null })).analysis;
    await outbox.flush();
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    const base = { schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token };
    await ingest.ingest({ ...base, status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null,
      coverage: null, episode_set: null, failure: null } as never);
    expect(series(AI_NATIVE_OPS_METRICS, "queue_wait_ms")).toEqual([expect.objectContaining({ labels: { queue: "ANALYSIS" }, count: 1 })]);
    const rows = [{ value: "2" }, { value: "3" }, { value: "4" }];
    const text = canonicalJson(rows);
    const succeeded = { ...base, status: "SUCCEEDED", terminal_reason: null, stdout_tail: "", stderr_tail: "", failure: null, coverage: null, episode_set: null,
      usage: { elapsed_ms: 12, cpu_ms: 9, rss_peak_bytes: 33_554_432, io_read_bytes: null, io_write_bytes: null },
      // S12-P14 (DX-371): the sample's reproducibility with the code digest of the job it answers
      reproducibility: { ...sample("result.failed.formula.json").reproducibility, code_digest: (job as unknown as { code: { digest: string } }).code.digest },
      artifacts: [{ artifact_key: "spread", kind: "SERIES", schema_version: "ai_native.artifact.series.v1", title: "Spread", storage: "INLINE", columns: ["value"],
        rows_count: rows.length, inline_rows: rows, staged_ref: null, digest: sha256Digest(text), size_bytes: Buffer.byteLength(text, "utf8"),
        coverage: "COMPLETE", truncated: false, not_persisted_reason: null }] };
    const receipt = await ingest.ingest(succeeded as never).catch((error: unknown) => error);
    expect(receipt).toMatchObject({ status: "SUCCEEDED", replayed: false });
    expect(series(AI_NATIVE_OPS_METRICS, "sandbox_peak_rss_bytes")).toEqual([expect.objectContaining({ labels: { runtime: "ANALYSIS" }, count: 1, sum: 33_554_432 })]);
    expect(series(AI_NATIVE_OPS_METRICS, "artifact_io_bytes")).toEqual([expect.objectContaining({ labels: { direction: "FINALIZED" }, count: 1 })]);
    await ingest.ingest(succeeded as never);
    expect(series(AI_NATIVE_OPS_METRICS, "sandbox_peak_rss_bytes")[0]!.count).toBe(1);
  });

  it("dispatcher: run admission delay from the sent attempt to the ADMITTED row, labelled with the runtime", async () => {
    const memory = new AiNativeExperimentsMemoryStore();
    memory.addMember(WS, USER);
    const sessionId = "ses_c3maaaaaaaaaaaaaaaaa";
    memory.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const clock = new StepClock();
    const config = {
      FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
      FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
      AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
      FEATURE_AI_NATIVE_BATCH: "false", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
      AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000,
    } as never;
    const alpha = { alpha_id: "a_c3m_imported", alpha_version_id: "av_c3m_imported_1_0_0" };
    const authority = new ScriptedRunAuthority(clock, alpha.alpha_version_id);
    const facts: CompileFacts = {
      source: { kind: "REGISTERED", ...alpha, built_in: false },
      setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
        engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
        execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
        protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
    };
    const dispatcher = new AiNativeDispatcherService(memory, clock, config, authority);
    const pacing = new AiNativeDispatchPacingService(memory, clock, config, authority);
    const experiments = new AiNativeExperimentsService(memory, clock, config, { facts: async () => facts } as never, null, null, dispatcher, pacing);
    const user = { userId: USER, role: "ADMIN" } as never;
    const actor = { actorUserId: USER, workspaceId: WS };
    const { result } = await experiments.create(user, actor, { question: "Does RSI 14 hold out of sample?", idempotency_key: key("xpt"), session_id: sessionId,
      spec: { source: { kind: "REGISTERED_ALPHA_VERSION", ...alpha, digest: `sha256:${"c".repeat(64)}` }, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
        windows: { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
          holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } }, pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: null } } as never);
    const plan = (result as { plan_revision: { plan_revision_id: string; execution_manifest_digest: string; nodes: Array<{ node_id: string }> } }).plan_revision;
    const { receipt } = await experiments.approve(user, actor, (result as { experiment: { experiment_id: string } }).experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key("approve") } as never, `req-${key("r")}`);
    expect((receipt as { command: { state: string } }).command.state).toBe("ADMITTED");
    expect(series(AI_NATIVE_OPS_METRICS, "run_admission_delay_ms")).toEqual([expect.objectContaining({ labels: { runtime: authority.runtime }, count: 1 })]);
  });
});
