/**
 * S11-C3 · in-process boots in place of the live-cell rows (no listener, no
 * socket, no port, no service started).
 *
 * - F5-13: the whole control-api AppModule (`createControlApiApp`, Fastify
 *   `inject`, a pool on a closed port) with `FEATURE_AI_NATIVE=true` resolves
 *   every S2 reader token, the lexical source / store / index and the tool
 *   reader resolver to the REAL classes, or to the labelled FIXTURE classes
 *   with `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`; the run authority to the REAL
 *   binding (journey B wiring) or FIXTURE with `FEATURE_AI_NATIVE_FIXTURE_RUNS`;
 *   the analysis transport to the local runner with
 *   `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` (F6-15 boot half); the ops
 *   metrics registry to the process instance (BR-108).
 * - F6-15: one real analysis job end to end over HTTP with a real Portal
 *   session: market context, `POST analyses`, the job built by the real
 *   outbox, the real Python worker run with the local runner's argv, its
 *   RUNNING and terminal documents posted to the real worker ingress with a
 *   signed principal, the read and the rows read back.
 * - F9-04: routes 10-15 over HTTP with a real session (cookie + CSRF +
 *   Origin) on the scripted run authority (S6 double, never QuantBT):
 *   remaining plan, steer, dispatch remaining, pause / resume, revoke, cancel
 *   run; plus 401 without a session and 403 without CSRF.
 * - Flag off: the whole app with `FEATURE_AI_NATIVE=false` answers the same
 *   bytes as a boot that never configured AI Native, and the ops metrics
 *   registry records nothing.
 */

import "reflect-metadata";

import { execFileSync } from "node:child_process";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createControlApiApp } from "../src/app";
import { LocalSubprocessRunner } from "../src/ai-native/analysis/local-runner";
import { AI_NATIVE_ANALYSIS_TRANSPORT } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AI_NATIVE_EVIDENCE_READER, FixtureEvidenceReader, ResearchEvidenceReader } from "../src/ai-native/context/evidence-reader";
import { CachedEvidenceReader } from "../src/ai-native/context/evidence-cache-reader"; // S11-E1
import { AI_NATIVE_ALPHA_READER, FixtureAlphaReader, ResearchAlphaReader } from "../src/ai-native/context/readers/alpha";
import { AI_NATIVE_CAPABILITIES_READER, FixtureCapabilitiesReader, ResearchCapabilitiesReader } from "../src/ai-native/context/readers/capabilities";
import { AI_NATIVE_COMPARE_READER, AI_NATIVE_LINEAGE_READER, FixtureCompareReader, FixtureLineageReader, ResearchCompareReader, ResearchLineageReader }
  from "../src/ai-native/context/readers/compare-lineage";
import { AI_NATIVE_EVIDENCE_BUNDLE_READER, FixtureEvidenceBundleReader, ResearchEvidenceBundleReader } from "../src/ai-native/context/readers/evidence";
import { AI_NATIVE_FREEZE_READER, FixtureFreezeReader, ResearchFreezeReader } from "../src/ai-native/context/readers/freeze";
import {
  AI_NATIVE_LEXICAL_INDEX,
  AI_NATIVE_LEXICAL_SOURCE,
  AI_NATIVE_LEXICAL_STORE,
  AiNativeLexicalIndex,
  AiNativeLexicalIndexRepository,
  AiNativeLexicalMemoryStore,
  FixtureLexicalSource,
  RunLibraryLexicalSource,
} from "../src/ai-native/context/readers/lexical-index";
import { AI_NATIVE_REPLAY_READER, FixtureReplayReader, ResearchReplayReader } from "../src/ai-native/context/readers/replay";
import { AI_NATIVE_RELEASE_CANDIDATE_READER, AI_NATIVE_REPORT_READER, FixtureReleaseCandidateReader, FixtureReportReader, ResearchReleaseCandidateReader,
  ResearchReportReader } from "../src/ai-native/context/readers/reports";
import { AI_NATIVE_RUN_LIBRARY_READER, FixtureRunLibraryReader, ResearchRunLibraryReader } from "../src/ai-native/context/readers/run-library";
import { AI_NATIVE_RUN_PROGRESS_READER, FixtureRunProgressReader, ResearchRunProgressReader } from "../src/ai-native/context/readers/run-progress";
import { AI_NATIVE_RUN_SPEC_READER, FixtureRunSpecReader, ResearchRunSpecReader } from "../src/ai-native/context/readers/run-spec";
import { AI_NATIVE_SEARCH_READER, FixtureSearchReader, ResearchSearchReader } from "../src/ai-native/context/readers/search";
import { AI_NATIVE_SERIES_READER, FixtureSeriesReader, ResearchSeriesReader } from "../src/ai-native/context/readers/series";
import { AI_NATIVE_SPLIT_READER, FixtureSplitReader, ResearchSplitReader } from "../src/ai-native/context/readers/split";
import { FixtureRunAdmission } from "../src/ai-native/experiments/dispatch/fixture-run-admission";
import { RealRunAdmission } from "../src/ai-native/experiments/dispatch/real-run-admission";
import { AI_NATIVE_RUN_ADMISSION } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AI_NATIVE_TOOL_READERS } from "../src/ai-native/gateway/tools";
import { AI_NATIVE_OPS_METRICS, AiNativeOpsMetrics } from "../src/ai-native/metrics/ops-metrics";
import { bootCell, CELL_ALPHA, cellActor, type Cell, type CellActor } from "./ai-native-journeys/cell";
import { testConfig } from "./harness";

const CLOSED_DB = "postgres://nobody:nothing@127.0.0.1:1/none";
let keySeq = 0;
const key = (kind: string) => `c3b-${kind}-${String(++keySeq).padStart(6, "0")}`;

function pythonOk(): boolean {
  try {
    execFileSync("python3", ["-I", "-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 3)"], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function fullApp(extra: Record<string, string>): Promise<{ app: NestFastifyApplication; pool: Pool }> {
  const pool = new Pool({ connectionString: CLOSED_DB, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(testConfig({ DATABASE_URL: CLOSED_DB, ...extra }), pool);
  return { app, pool };
}

const AI_NATIVE_ON = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER: "true", FEATURE_AI_NATIVE_DRAFTS: "true",
  FEATURE_AI_NATIVE_PREVIEW: "true", FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true",
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true",
  FEATURE_AI_NATIVE_CAPSULES: "true", FEATURE_AI_NATIVE_USAGE_V2: "true",
};

/** [token, REAL class, FIXTURE class] of every S2 / S10 reader the module binds through `fixtureOrReal`. */
const READERS: Array<[symbol, unknown, unknown]> = [
  // S11-E1 (C1 leftover): with FEATURE_AI_NATIVE_CONTEXT_V1 on (AI_NATIVE_ON) the REAL evidence reader sits behind the evidence cache.
  [AI_NATIVE_EVIDENCE_READER, CachedEvidenceReader, FixtureEvidenceReader],
  [AI_NATIVE_ALPHA_READER, ResearchAlphaReader, FixtureAlphaReader],
  [AI_NATIVE_CAPABILITIES_READER, ResearchCapabilitiesReader, FixtureCapabilitiesReader],
  [AI_NATIVE_RUN_SPEC_READER, ResearchRunSpecReader, FixtureRunSpecReader],
  [AI_NATIVE_RUN_LIBRARY_READER, ResearchRunLibraryReader, FixtureRunLibraryReader],
  [AI_NATIVE_EVIDENCE_BUNDLE_READER, ResearchEvidenceBundleReader, FixtureEvidenceBundleReader],
  [AI_NATIVE_SPLIT_READER, ResearchSplitReader, FixtureSplitReader],
  [AI_NATIVE_SEARCH_READER, ResearchSearchReader, FixtureSearchReader],
  [AI_NATIVE_FREEZE_READER, ResearchFreezeReader, FixtureFreezeReader],
  [AI_NATIVE_REPLAY_READER, ResearchReplayReader, FixtureReplayReader],
  [AI_NATIVE_SERIES_READER, ResearchSeriesReader, FixtureSeriesReader],
  [AI_NATIVE_COMPARE_READER, ResearchCompareReader, FixtureCompareReader],
  [AI_NATIVE_LINEAGE_READER, ResearchLineageReader, FixtureLineageReader],
  [AI_NATIVE_REPORT_READER, ResearchReportReader, FixtureReportReader],
  [AI_NATIVE_RELEASE_CANDIDATE_READER, ResearchReleaseCandidateReader, FixtureReleaseCandidateReader],
  [AI_NATIVE_RUN_PROGRESS_READER, ResearchRunProgressReader, FixtureRunProgressReader],
  [AI_NATIVE_LEXICAL_SOURCE, RunLibraryLexicalSource, FixtureLexicalSource],
];

beforeEach(() => {
  AI_NATIVE_OPS_METRICS.reset();
});

describe("S11-C3 · F5-13 the whole AppModule with FEATURE_AI_NATIVE=true resolves readers, lexical store and index tokens", () => {
  it("REAL bindings: every reader token, the lexical store / index, the tool reader resolver, the REAL run authority, the local runner, the ops metrics", async () => {
    const { app, pool } = await fullApp(AI_NATIVE_ON);
    try {
      for (const [token, real] of READERS) expect(app.get(token, { strict: false }), String(token.description)).toBeInstanceOf(real as never);
      expect(app.get(AI_NATIVE_LEXICAL_STORE, { strict: false })).toBeInstanceOf(AiNativeLexicalIndexRepository);
      expect(app.get(AI_NATIVE_LEXICAL_INDEX, { strict: false })).toBeInstanceOf(AiNativeLexicalIndex);
      const resolver = app.get(AI_NATIVE_TOOL_READERS, { strict: false }) as { get(token: symbol): unknown };
      expect(resolver.get(AI_NATIVE_ALPHA_READER)).toBe(app.get(AI_NATIVE_ALPHA_READER, { strict: false }));
      expect(resolver.get(AI_NATIVE_LEXICAL_INDEX)).toBe(app.get(AI_NATIVE_LEXICAL_INDEX, { strict: false }));
      const admission = app.get(AI_NATIVE_RUN_ADMISSION, { strict: false }) as { runtime: string };
      expect(admission).toBeInstanceOf(RealRunAdmission);
      expect(admission.runtime).toBe("REAL");
      expect(app.get(AI_NATIVE_ANALYSIS_TRANSPORT, { strict: false })).toBeInstanceOf(LocalSubprocessRunner);
      expect(app.get(AiNativeAnalysisOutboxService, { strict: false })).toBeInstanceOf(AiNativeAnalysisOutboxService);
      expect(app.get(AiNativeOpsMetrics, { strict: false })).toBe(AI_NATIVE_OPS_METRICS);
      // S11-E1 (C1 leftover): the cache decorates the REAL reader (the class the module still registers) and keeps its kind.
      expect((app.get(AI_NATIVE_EVIDENCE_READER, { strict: false }) as CachedEvidenceReader).kind).toBe("REAL");
      expect(app.get(ResearchEvidenceReader, { strict: false })).toBeInstanceOf(ResearchEvidenceReader);
    } finally {
      await app.close();
      await pool.end();
    }
  });

  it("FIXTURE bindings are labelled and never mixed: FIXTURE_EVIDENCE binds every reader and the lexical store to the fixtures; FIXTURE_RUNS binds the fixture authority", async () => {
    const { app, pool } = await fullApp({ ...AI_NATIVE_ON, FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" });
    try {
      for (const [token, , fixture] of READERS) expect(app.get(token, { strict: false }), String(token.description)).toBeInstanceOf(fixture as never);
      expect(app.get(AI_NATIVE_LEXICAL_STORE, { strict: false })).toBeInstanceOf(AiNativeLexicalMemoryStore);
      expect(app.get(AI_NATIVE_RUN_ADMISSION, { strict: false })).toBeInstanceOf(FixtureRunAdmission);
    } finally {
      await app.close();
      await pool.end();
    }
  });
});

describe("S11-C3 · flag off boot", () => {
  it("FEATURE_AI_NATIVE=false answers byte for byte what a never-configured boot answers, and records no ops metric", async () => {
    const off = await fullApp({ FEATURE_AI_NATIVE: "false" });
    const never = await fullApp({});
    try {
      const routes = [
        ["GET", "/api/v1/quantbt/ai-native/sessions"], ["POST", "/api/v1/quantbt/ai-native/sessions"], ["POST", "/api/v1/quantbt/ai-native/analyses"],
        ["GET", "/api/v1/quantbt/ai-native/drafts/cold-entry"], ["POST", "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/dispatch"],
        ["POST", "/internal/ai-native/analysis/an_aaaaaaaaaaaaaaaaaaaa/attempts/ana_aaaaaaaaaaaaaaaaaaaa"], ["GET", "/api/v1/research/journey"],
      ] as const;
      for (const [method, url] of routes) {
        const answers = await Promise.all([off, never].map(({ app }) => app.inject({ method, url, headers: { "x-request-id": "req-c3-flag-off" },
          payload: method === "GET" ? undefined : {} })));
        expect(answers[0]!.statusCode, url).toBe(answers[1]!.statusCode);
        expect(answers[0]!.body, url).toBe(answers[1]!.body);
        if (url.startsWith("/api/v1/quantbt/ai-native")) expect(answers[0]!.statusCode, url).toBe(404);
      }
      expect(AI_NATIVE_OPS_METRICS.snapshot().observations).toBe(0);
    } finally {
      for (const booted of [off, never]) {
        await booted.app.close();
        await booted.pool.end();
      }
    }
  });
});

describe.skipIf(!pythonOk())("S11-C3 · F6-15 one real analysis job end to end through the worker ingress (Python ≥ 3.10)", () => {
  const actor = cellActor("c3b_ingress", "ws_c3b_a");
  let cell: Cell;
  beforeAll(async () => {
    cell = await bootCell({ actors: [actor], runner: "INGRESS_WORKER" });
  });
  afterAll(async () => {
    await cell?.close();
  });

  it("session → market context → POST analyses → outbox job → real worker → RUNNING + SUCCEEDED posted to the ingress (200) → read and rows", async () => {
    const created = await cell.call(actor, "POST", "/sessions", { workspace_id: actor.workspaceId, mode: "ASK", idempotency_key: key("session") });
    expect(created.status).toBe(201);
    const sessionId = created.json<{ session: { session_id: string } }>().session.session_id;
    cell.registerSession(sessionId, actor);
    const bound = await cell.call(actor, "POST", "/market-context/resolve", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: Date.UTC(2024, 1, 20), end_exclusive_utc_ms: Date.UTC(2024, 1, 24) }, idempotency_key: key("bind") });
    expect([200, 201]).toContain(bound.status);
    const binding = bound.json<{ binding_ref: string }>().binding_ref;
    const spec = { question: "Full-body candles and what follows within 4 bars", kind: "EPISODES", definition_version: "episodes.v1",
      inputs: { binding_ref: binding, cursor_from: null, max_bars: null, series: {}, scalars: {} },
      budget: DEFAULT_ANALYSIS_BUDGET, seed: null, cutoff_utc_ms: null, labels_allowed: true,
      parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 } };
    const queued = await cell.call(actor, "POST", "/analyses", { session_id: sessionId, spec, idempotency_key: key("analysis") });
    expect(queued.status, queued.body).toBe(202);
    const analysisId = queued.json<{ analysis_id: string }>().analysis_id;
    await cell.outbox.flush();
    await cell.ingressTransport!.drain();
    expect(cell.ingressTransport!.posted).toEqual([{ status: 200, result_status: "RUNNING" }, { status: 200, result_status: "SUCCEEDED" }]);
    const read = await cell.call(actor, "GET", `/analyses/${analysisId}`);
    expect(read.status).toBe(200);
    const view = read.json<{ status: string; attempts: Array<{ status: string; runner: string }>; artifacts: Array<{ state: string; digest: string | null }>;
      code: { digest: string } }>();
    expect(view.status).toBe("SUCCEEDED");
    expect(view.attempts[0]).toMatchObject({ runner: "WORKER", status: "SUCCEEDED" });
    expect(view.artifacts.length).toBeGreaterThan(0);
    for (const artifact of view.artifacts) expect(artifact).toMatchObject({ state: "READY", digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) });
    expect(view.code.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(AI_NATIVE_OPS_METRICS.snapshot().series.map((row) => row.measure)).toEqual(expect.arrayContaining(["queue_wait_ms", "sandbox_peak_rss_bytes"]));
  });
});

describe("S11-C3 · F9-04 routes 10-15 over HTTP with a real session (scripted run authority)", () => {
  const actor: CellActor = cellActor("c3b_batch", "ws_c3b_b");
  const stranger: CellActor = cellActor("c3b_other", "ws_c3b_b");
  let cell: Cell;
  beforeAll(async () => {
    // The scripted authority answers as the REAL runtime binding would, so the five research dependency flags are set in this process only.
    cell = await bootCell({ actors: [actor, stranger], flags: { FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true",
      FEATURE_RESEARCH_PROGRESS: "true", FEATURE_RESEARCH_RETAINED_ARTIFACTS: "true", FEATURE_RESEARCH_EVIDENCE: "true" } });
  });
  afterAll(async () => {
    await cell?.close();
  });

  const interval = (start: string, end: string) => ({ start, end_exclusive: end });
  const windowSet = (windowKey: string, month: string) => ({ window_key: windowKey, windows: { is: interval(`2026-${month}-01T00:00:00Z`, `2026-${month}-08T00:00:00Z`),
    oos: interval(`2026-${month}-08T00:00:00Z`, `2026-${month}-15T00:00:00Z`), holdout: interval(`2026-${month}-15T00:00:00Z`, `2026-${month}-17T00:00:00Z`) } });
  const source = { kind: "REGISTERED_ALPHA_VERSION", ...CELL_ALPHA, digest: `sha256:${"c".repeat(64)}` };
  const batchSpec = {
    kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
    configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "RSI 9" }],
    window_sets: [windowSet("w1", "06"), windowSet("w2", "04")], baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null,
  };

  it("approve → 13 pause / resume → 12 dispatch remaining → 15 cancel run → 10 remaining plan → 11 steer → 14 revoke, each with the session cookie, CSRF and Origin", async () => {
    const created = await cell.call(actor, "POST", "/sessions", { workspace_id: actor.workspaceId, mode: "BUILD", idempotency_key: key("session") });
    const sessionId = created.json<{ session: { session_id: string } }>().session.session_id;
    cell.registerSession(sessionId, actor);
    const experiment = await cell.call(actor, "POST", "/experiments", { question: "Does RSI 9 beat RSI 14 on two windows?", session_id: sessionId, idempotency_key: key("xpt") });
    expect(experiment.status, experiment.body).toBe(201);
    const experimentId = experiment.json<{ experiment: { experiment_id: string } }>().experiment.experiment_id;
    // Route 4 compiles the batch on the user's session (scripted setup facts; the research reads are upstream).
    const compiled = await cell.call(actor, "POST", `/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: null, spec: batchSpec, idempotency_key: key("plan") });
    expect(compiled.status, compiled.body).toBe(201);
    const plan = compiled.json<{ plan_revision_id: string; execution_manifest_digest: string; compilation_status: string; nodes: Array<{ node_id: string; disposition: string }> }>();
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    const approve = await cell.call(actor, "POST", `/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id,
      execution_manifest_digest: plan.execution_manifest_digest, node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key("approve") });
    expect(approve.status, approve.body).toBe(202);
    const receipt = approve.json<{ approval: { approval_id: string }; command: { command_id: string; state: string; run_id: string | null; seq: number } }>();
    expect(receipt.command.state).toBe("ADMITTED");

    // Route 13: pause then resume (CAS on the control seq).
    const pause = await cell.call(actor, "POST", `/experiments/${experimentId}/controls`, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key("pause") });
    expect(pause.status, pause.body).toBe(200);
    expect(pause.json()).toMatchObject({ control: { control: "PAUSE_DISPATCH", seq: 1 }, effective: "PAUSED" });
    const resume = await cell.call(actor, "POST", `/experiments/${experimentId}/controls`, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key("resume") });
    expect(resume.status, resume.body).toBe(200);
    expect(resume.json()).toMatchObject({ control: { control: "RESUME_DISPATCH", seq: 2 }, effective: "ACTIVE" });

    // Route 12: pacing holds while the first run is active; once it finished, the next node is dispatched.
    const held = await cell.call(actor, "POST", `/experiments/${experimentId}/dispatch`, { plan_revision_id: plan.plan_revision_id, idempotency_key: key("rest") });
    expect([held.status, held.json<{ error: { code: string } }>().error.code]).toEqual([409, "DISPATCH_PACING_ACTIVE"]);
    cell.authority.completed.add(receipt.command.run_id!);
    const rest = await cell.call(actor, "POST", `/experiments/${experimentId}/dispatch`, { plan_revision_id: plan.plan_revision_id, idempotency_key: key("rest") });
    expect(rest.status, rest.body).toBe(202);
    const second = rest.json<{ command: { command_id: string; state: string; seq: number } }>().command;
    expect(second.state).toBe("ADMITTED");

    // Route 15: cancel the second run (upstream receipt verbatim, the command state unchanged).
    const cancel = await cell.call(actor, "POST", `/commands/${second.command_id}/cancel-run`, { expected_command_seq: second.seq, reason: "wrong window", idempotency_key: key("cancel") });
    expect(cancel.status, cancel.body).toBe(202);
    expect(cancel.json()).toMatchObject({ schema_version: "ai_native.run_cancel.v1", command: { state: "ADMITTED" }, upstream: { status: "CANCEL_REQUESTED" } });

    // Route 10: a remaining plan on the approved head (carried nodes keep their keys); route 11: steer that new head.
    const remaining = await cell.call(actor, "POST", `/experiments/${experimentId}/remaining-plan`, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key("remaining") });
    expect(remaining.status, remaining.body).toBe(201);
    const derived = remaining.json<{ plan_revision_id: string; nodes: Array<{ disposition: string }> }>();
    expect(derived.nodes.filter((node) => node.disposition === "CARRIED")).toHaveLength(2);
    const steer = await cell.call(actor, "POST", `/experiments/${experimentId}/steer`, { expected_head_plan_revision_id: derived.plan_revision_id, steer: { kind: "CHEAPEST_FIRST" },
      idempotency_key: key("steer") });
    expect(steer.status, steer.body).toBe(201);
    expect(steer.json<{ plan_revision_id: string }>().plan_revision_id).not.toBe(derived.plan_revision_id);

    // Route 14: another member cannot revoke (neutral answer); the approving actor revokes; admitted runs are untouched.
    const foreign = await cell.call(stranger, "POST", `/approvals/${receipt.approval.approval_id}/revoke`, { reason: "not mine", idempotency_key: key("revoke") });
    expect([403, 404]).toContain(foreign.status);
    const revoke = await cell.call(actor, "POST", `/approvals/${receipt.approval.approval_id}/revoke`, { reason: "done for today", idempotency_key: key("revoke") });
    expect(revoke.status, revoke.body).toBe(200);
    expect(revoke.json()).toMatchObject({ approval: { approval_id: receipt.approval.approval_id, effective: "REVOKED" } });
    expect(cell.authority.count("create")).toBe(2);
    expect(AI_NATIVE_OPS_METRICS.snapshot().series.filter((row) => row.measure === "run_admission_delay_ms").reduce((sum, row) => sum + row.count, 0)).toBe(2);
  });

  it("refuses without a session (401) and without the CSRF header (403); nothing is written", async () => {
    const before = JSON.stringify(cell.experimentsStore.state);
    const anonymous = await cell.app.inject({ method: "POST", url: "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/dispatch",
      payload: { plan_revision_id: "pln_aaaaaaaaaaaaaaaaaaaa", idempotency_key: key("anon") } });
    expect(anonymous.statusCode).toBe(401);
    const noCsrf = await cell.app.inject({ method: "POST", url: "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/controls",
      headers: { cookie: `__Host-portal_session=${actor.token}; __Host-portal_csrf=${actor.csrf}`, origin: "https://portal.primusspark.com" },
      payload: { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key("nocsrf") } });
    expect(noCsrf.statusCode).toBe(403);
    expect(JSON.stringify(cell.experimentsStore.state)).toBe(before);
  });
});
