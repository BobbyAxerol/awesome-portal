/**
 * S11-K4 · the last T leftovers of wave 5.
 *
 * 1. (K1 leftover) Ingest of a result from `ai-native-analysis-py` 0.1.0 (the
 *    worker before the S11-C1 label cutoff fix) for a label-gated EPISODES /
 *    EVENT_STUDY job with a cutoff: the attempt ends FAILED
 *    `WORKER_VERSION_UNSUPPORTED`, no artifact is admitted, no episode set
 *    (no label) is stored, a resend replays the refusal; 0.1.1, labels off,
 *    no cutoff and label-free kinds are admitted as before.
 * 2. (K1 leftover) `skill:structured_retrieval:1.1.0` names `research.diagnose`
 *    with when-to-use guidance; the 1.0.0 digest stays registered (retired,
 *    never selected) so a recorded plan still resolves.
 * 3. (F2 leftover) Every analysis read publishes `analysis.find_counterexamples`
 *    for THAT analysis (enabled + typed reason) and the scan naming
 *    `counter_of_analysis_id` enforces exactly what was published (DX-304).
 *
 * Memory stores, FIXTURE bars, no database, no network.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { ControlApiConfig } from "../src/config";
import type { AiNativeAnalysisJob, AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisEvents } from "../src/ai-native/analysis/analysis.events";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { resolvePack } from "../src/ai-native/context/packs/loader";
import { PACK_REGISTRY, packByRef } from "../src/ai-native/context/packs/registry";
import { selectPacks } from "../src/ai-native/context/packs/select";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { toolsForTask } from "../src/ai-native/gateway/policy";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeAnalysisSpec, AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { TaskKind } from "../src/ai-native/session.store";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";

const admission = () => import("../src/ai-native/analysis/worker-admission");

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const EVALS = resolve(contractsRoot, "ai-native/evals");
const SAMPLES = resolve(contractsRoot, "ai-native/analysis/samples");
const LIVE_SAMPLES = resolve(contractsRoot, "ai-native/live/samples");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", "ai-native-session.openapi.json"), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, Record<string, unknown>>; required?: string[] }> };
};
const EPISODES_JOB = JSON.parse(readFileSync(resolve(SAMPLES, "job.episodes.json"), "utf8")) as { spec: AiNativeAnalysisSpec };
const EPISODES_RESULT = JSON.parse(readFileSync(resolve(SAMPLES, "result.episodes.succeeded.json"), "utf8")) as AiNativeAnalysisResultIngest;
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(SAMPLES, "job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;

const WS = "ws_s11k4_a";
const USER = "usr_s11k4_a";
const H = 3_600_000;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
const CUTOFF = END - 6 * H;
const PREDICATE = { feature: "body_ratio", op: ">", value: "0.8" } as const;
const NEGATED = { feature: "body_ratio", op: "<=", value: "0.8" } as const;
const USER_ORIGIN = { origin: "USER" as const, taskId: null, taskKind: null };
const ACTOR = { actorUserId: USER, workspaceId: WS };

let seq = 0;
const key = (prefix = "k") => `${prefix}-s11k4-${(seq += 1).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

class TestTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
}

function harness(over: Partial<Record<string, string>> = {}) {
  const cfg: ControlApiConfig = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "", ...over });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  sessions.addMember(WS, USER);
  store.addMember(WS, USER);
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, null, null);
  const events = new AiNativeAnalysisEvents(store, clock, cfg, sessions, fanout);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup, events);
  const transport = new TestTransport();
  const analyses = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const plain = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
  return { cfg, sessions, store, clock, analyses, market, ingest, transport, outbox, plain };
}

type Harness = ReturnType<typeof harness>;

async function bind(h: Harness, cutoff?: number) {
  const { binding } = await h.market.resolve(ACTOR, {
    source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END },
    ...(cutoff === undefined ? {} : { cutoff_utc_ms: cutoff }), idempotency_key: key("bind"),
  }, null);
  return binding;
}

async function session(h: Harness, pins: AiNativeContextRef[] = [], contextRevision?: number) {
  const created = await h.plain.create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
  const sessionId = created.session.session_id;
  h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: pins, ...(contextRevision === undefined ? {} : { context_revision: contextRevision }) });
  return sessionId;
}

function episodesSpec(bindingRef: string, patch: Partial<AiNativeAnalysisSpec> = {}): AiNativeAnalysisSpec {
  const base = EPISODES_JOB.spec;
  return contract.AiNativeAnalysisSpecSchema.parse({ ...base, inputs: { ...base.inputs, binding_ref: bindingRef, cursor_from: `t:${START}`, max_bars: 96 }, ...patch });
}

/** A queued worker analysis and its published job. */
async function queued(h: Harness, sessionId: string, spec: AiNativeAnalysisSpec) {
  const created = (await h.analyses.create(ACTOR, { session_id: sessionId, spec, idempotency_key: key("an") }, USER_ORIGIN)).analysis;
  await h.outbox.flush();
  const job = h.transport.jobs.find((item) => item.analysis_id === created.analysis_id)!;
  expect(job).toBeTruthy();
  return { analysisId: created.analysis_id, job };
}

const ROWS = [{ t_utc_ms: START, index: 0 }];
const INLINE = {
  artifact_key: "events", kind: "TABLE" as const, schema_version: "ai_native.artifact.table.v1", title: "Matched events", storage: "INLINE" as const,
  columns: ["t_utc_ms", "index"], rows_count: 1, inline_rows: ROWS, staged_ref: null, digest: sha256Digest(canonicalJson(ROWS)), size_bytes: Buffer.byteLength(canonicalJson(ROWS)),
  coverage: "COMPLETE" as const, truncated: false, not_persisted_reason: null,
};

function resultOf(job: AiNativeAnalysisJob, workerVersion: string, patch: Partial<AiNativeAnalysisResultIngest> = {}): AiNativeAnalysisResultIngest {
  return {
    ...EPISODES_RESULT,
    analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
    artifacts: [INLINE],
    reproducibility: { ...EPISODES_RESULT.reproducibility!, worker_package: "ai_native_analysis", worker_version: workerVersion, code_digest: job.code.digest },
    ...patch,
  };
}

// ================================================================ item 1

describe("S11-K4 · item 1 worker version admission at ingest (K1 leftover)", () => {
  it("pure rule: only 0.1.0 of the analysis worker, only label-gated EPISODES / EVENT_STUDY with a cutoff", async () => {
    const { labelCutoffGated, nonconformingWorker, refusedWorkerResult, WORKER_VERSION_UNSUPPORTED } = await admission();
    const repro = EPISODES_RESULT.reproducibility!;
    expect(nonconformingWorker({ ...repro, worker_package: "ai_native_analysis", worker_version: "0.1.0" })).toBe(true);
    expect(nonconformingWorker({ ...repro, worker_package: "ai-native-analysis-py", worker_version: "0.1.0" })).toBe(true);
    expect(nonconformingWorker({ ...repro, worker_package: "ai_native_analysis", worker_version: "0.1.1" })).toBe(false);
    expect(nonconformingWorker({ ...repro, worker_package: "ai_native_preview", worker_version: "0.1.0" })).toBe(false);
    expect(nonconformingWorker(null)).toBe(false);
    expect(labelCutoffGated("EPISODES", true, CUTOFF)).toBe(true);
    expect(labelCutoffGated("EVENT_STUDY", true, CUTOFF)).toBe(true);
    expect(labelCutoffGated("EPISODES", false, CUTOFF)).toBe(false);
    expect(labelCutoffGated("EPISODES", true, null)).toBe(false);
    expect(labelCutoffGated("FORMULA", true, CUTOFF)).toBe(false);
    expect(labelCutoffGated("CANDLE_FEATURES", true, CUTOFF)).toBe(false);
    const refused = refusedWorkerResult(EPISODES_RESULT, "EPISODES");
    expect(refused).toMatchObject({ status: "FAILED", terminal_reason: WORKER_VERSION_UNSUPPORTED, artifacts: [], episode_set: null,
      failure: { code: WORKER_VERSION_UNSUPPORTED }, usage: EPISODES_RESULT.usage, reproducibility: EPISODES_RESULT.reproducibility, coverage: EPISODES_RESULT.coverage });
    expect(refused.failure!.detail).toContain("Reported SUCCEEDED");
    expect(contract.AiNativeReasonCodeSchema.safeParse(WORKER_VERSION_UNSUPPORTED).success).toBe(true);
    const cancelled = refusedWorkerResult({ ...EPISODES_RESULT, status: "CANCELLED", terminal_reason: "USER_CANCELLED", failure: null }, "EPISODES");
    expect(cancelled).toMatchObject({ status: "CANCELLED", terminal_reason: "USER_CANCELLED", artifacts: [], episode_set: null });
  });

  it("a 0.1.0 result for a label-gated EPISODES job with a cutoff ends FAILED WORKER_VERSION_UNSUPPORTED: no artifact, no label, version visible; a resend replays it", async () => {
    const h = harness();
    const binding = await bind(h);
    const sessionId = await session(h);
    const { analysisId, job } = await queued(h, sessionId, episodesSpec(binding.binding_ref, { cutoff_utc_ms: CUTOFF }));
    expect(job.labels_allowed).toBe(true);
    expect(job.cutoff_utc_ms).toBe(CUTOFF);
    const result = resultOf(job, "0.1.0");
    const receipt = await h.ingest.ingest(result);
    expect(receipt).toMatchObject({ status: "FAILED", replayed: false });
    const view = await h.analyses.get(ACTOR, analysisId);
    expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
    expect(view.status).toBe("FAILED");
    expect(view.attempts.at(-1)).toMatchObject({ status: "FAILED", terminal_reason: "WORKER_VERSION_UNSUPPORTED", reproducibility: { worker_version: "0.1.0" } });
    expect(view.artifacts).toEqual([]);
    expect(view.episode_set).toBeNull();
    expect(view.code.image).toBe("ai_native_analysis@0.1.0");
    expect(h.store.state.artifacts.filter((row) => row.analysis_id === analysisId)).toEqual([]);
    const terminal = h.store.state.states.filter((row) => row.attempt_id === job.attempt_id).at(-1)!;
    expect(terminal.detail).toMatchObject({ episode_set: null, failure: { code: "WORKER_VERSION_UNSUPPORTED" } });
    expect(h.store.state.reservations.find((row) => row.attempt_id === job.attempt_id)?.state).not.toBe("ACTIVE");
    expect(h.store.state.outbox.find((row) => row.attempt_id === job.attempt_id)?.acked_at_utc_ms).not.toBeNull();
    // The worker resends the same result: the refusal replays (never a 409, never a second row).
    await expect(h.ingest.ingest(result)).resolves.toMatchObject({ status: "FAILED", replayed: true });
    expect(h.store.state.states.filter((row) => row.attempt_id === job.attempt_id && row.status === "FAILED")).toHaveLength(1);
  });

  it("the binding's cutoff counts (the job's effective cutoff); EVENT_STUDY is gated too", async () => {
    const h = harness();
    const binding = await bind(h, CUTOFF);
    const sessionId = await session(h);
    const episodes = await queued(h, sessionId, episodesSpec(binding.binding_ref));
    expect(episodes.job.cutoff_utc_ms).toBe(CUTOFF);
    await expect(h.ingest.ingest(resultOf(episodes.job, "0.1.0"))).resolves.toMatchObject({ status: "FAILED" });
    const study = JSON.parse(readFileSync(resolve(SAMPLES, "job.event_study.json"), "utf8")) as { spec: AiNativeAnalysisSpec };
    const studySpec = contract.AiNativeAnalysisSpecSchema.parse({ ...study.spec, labels_allowed: true, cutoff_utc_ms: null,
      inputs: { ...study.spec.inputs, binding_ref: binding.binding_ref, cursor_from: `t:${START}`, max_bars: 96 } });
    const eventStudy = await queued(h, sessionId, studySpec);
    await expect(h.ingest.ingest(resultOf(eventStudy.job, "0.1.0", { episode_set: null }))).resolves.toMatchObject({ status: "FAILED" });
  });

  it("unaffected: 0.1.1, labels off, no cutoff, a label-free kind — admitted as reported", async () => {
    const h = harness();
    const binding = await bind(h);
    const sessionId = await session(h);
    const current = await queued(h, sessionId, episodesSpec(binding.binding_ref, { cutoff_utc_ms: CUTOFF }));
    await expect(h.ingest.ingest(resultOf(current.job, "0.1.1"))).resolves.toMatchObject({ status: "SUCCEEDED" });
    expect((await h.analyses.get(ACTOR, current.analysisId)).artifacts.map((item) => item.state)).toEqual(["READY"]);
    const labelsOff = await queued(h, sessionId, episodesSpec(binding.binding_ref, { cutoff_utc_ms: CUTOFF, labels_allowed: false }));
    await expect(h.ingest.ingest(resultOf(labelsOff.job, "0.1.0"))).resolves.toMatchObject({ status: "SUCCEEDED" });
    const noCutoff = await queued(h, sessionId, episodesSpec(binding.binding_ref));
    expect(noCutoff.job.cutoff_utc_ms).toBeNull();
    await expect(h.ingest.ingest(resultOf(noCutoff.job, "0.1.0"))).resolves.toMatchObject({ status: "SUCCEEDED" });
    const formula = await queued(h, sessionId, contract.AiNativeAnalysisSpecSchema.parse({ ...FORMULA_SPEC, labels_allowed: true, cutoff_utc_ms: CUTOFF }));
    await expect(h.ingest.ingest(resultOf(formula.job, "0.1.0", { episode_set: null }))).resolves.toMatchObject({ status: "SUCCEEDED" });
  });
});

// ================================================================ S12-P14 (DX-371, A2 QE-T079)

describe("S12-P14 · the result must be the job's: package, code digest, staged job digest (DX-371)", () => {
  it("pure rule: only a result that admits something is judged; package by subject, code digest for analyses, job digest when staged", async () => {
    const { resultMismatch, mismatchedWorkerResult, WORKER_RESULT_MISMATCH } = await admission();
    const code = `sha256:${"c".repeat(64)}`;
    const jobDigest = `sha256:${"b".repeat(64)}`;
    const base = { ...EPISODES_RESULT, artifacts: [INLINE], episode_set: null,
      reproducibility: { ...EPISODES_RESULT.reproducibility!, worker_package: "ai_native_analysis", code_digest: code, job_digest: jobDigest } };
    const formula = { kind: "FORMULA", codeDigest: code, jobDigest };
    expect(resultMismatch(base, formula)).toBeNull();
    expect(resultMismatch(base, { ...formula, jobDigest: null })).toBeNull();
    expect(resultMismatch({ ...base, reproducibility: { ...base.reproducibility, worker_package: "ai-native-analysis-py" } }, formula)).toBeNull();
    expect(resultMismatch({ ...base, reproducibility: { ...base.reproducibility, worker_package: "other_worker" } }, formula)).toContain("package other_worker");
    expect(resultMismatch({ ...base, reproducibility: { ...base.reproducibility, worker_package: "ai_native_preview" } }, formula)).toContain("not the analysis worker");
    expect(resultMismatch(base, { ...formula, codeDigest: `sha256:${"d".repeat(64)}` })).toContain("code digest");
    expect(resultMismatch(base, { ...formula, jobDigest: `sha256:${"e".repeat(64)}` })).toContain("job digest");
    // Nothing admitted (no artifact, no episode set): judged as reported (a FAILED result without a job keeps its own reason).
    expect(resultMismatch({ ...base, artifacts: [] }, { ...formula, codeDigest: `sha256:${"d".repeat(64)}` })).toBeNull();
    // A preview: its package, its candidate's source digest as code digest (not compared to the row's), the job digest still compared.
    const preview = { ...base, reproducibility: { ...base.reproducibility, worker_package: "ai_native_preview", code_digest: `sha256:${"f".repeat(64)}` } };
    expect(resultMismatch(preview, { kind: "ALPHA_PREVIEW", codeDigest: code, jobDigest })).toBeNull();
    expect(resultMismatch(preview, { kind: "ALPHA_PREVIEW", codeDigest: code, jobDigest: `sha256:${"e".repeat(64)}` })).toContain("job digest");
    expect(resultMismatch(base, { kind: "ALPHA_PREVIEW", codeDigest: code, jobDigest })).toContain("not the preview worker");
    const refused = mismatchedWorkerResult(base, "code digest x is not the analysis's y");
    expect(refused).toMatchObject({ status: "FAILED", terminal_reason: WORKER_RESULT_MISMATCH, artifacts: [], episode_set: null,
      failure: { code: WORKER_RESULT_MISMATCH }, reproducibility: base.reproducibility, usage: base.usage });
    expect(refused.failure!.detail).toContain("not this job's");
    expect(contract.AiNativeReasonCodeSchema.safeParse(WORKER_RESULT_MISMATCH).success).toBe(true);
    expect(mismatchedWorkerResult({ ...base, status: "CANCELLED", terminal_reason: "USER_CANCELLED", failure: null }, "x"))
      .toMatchObject({ status: "CANCELLED", terminal_reason: "USER_CANCELLED", artifacts: [], episode_set: null });
  });

  it("a FORMULA result with another code digest or another package ends FAILED WORKER_RESULT_MISMATCH with nothing stored; a resend replays; the job's own is admitted", async () => {
    const h = harness();
    const sessionId = await session(h);
    for (const [label, patch] of [
      ["code", { code_digest: `sha256:${"d".repeat(64)}` }],
      ["package", { worker_package: "other_worker" }],
    ] as const) {
      const { analysisId, job } = await queued(h, sessionId, FORMULA_SPEC);
      const base = resultOf(job, "0.1.1", { episode_set: null });
      const result = { ...base, reproducibility: { ...base.reproducibility!, ...patch } };
      await expect(h.ingest.ingest(result), label).resolves.toMatchObject({ status: "FAILED", replayed: false });
      const view = await h.analyses.get(ACTOR, analysisId);
      expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
      expect(view.attempts.at(-1)).toMatchObject({ status: "FAILED", terminal_reason: "WORKER_RESULT_MISMATCH", reproducibility: patch });
      expect(view.artifacts).toEqual([]);
      expect(h.store.state.artifacts.filter((row) => row.analysis_id === analysisId)).toEqual([]);
      expect(h.store.state.reservations.find((row) => row.attempt_id === job.attempt_id)?.state).not.toBe("ACTIVE");
      await expect(h.ingest.ingest(result)).resolves.toMatchObject({ status: "FAILED", replayed: true });
    }
    const { analysisId, job } = await queued(h, sessionId, FORMULA_SPEC);
    await expect(h.ingest.ingest(resultOf(job, "0.1.1", { episode_set: null }))).resolves.toMatchObject({ status: "SUCCEEDED" });
    expect((await h.analyses.get(ACTOR, analysisId)).artifacts.map((item) => item.state)).toEqual(["READY"]);
  });

  it("with a staged job document the job digest must be that document's (canonical, as the worker computes it)", async () => {
    const root = mkdtempSync(join(tmpdir(), "s12p14-"));
    const h = harness({ AI_NATIVE_ARTIFACT_ROOT: root });
    const sessionId = await session(h);
    const stage = (job: AiNativeAnalysisJob) => {
      const dir = join(root, "staging", job.analysis_id, job.attempt_id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "job.json"), JSON.stringify(job));
    };
    const staged = await queued(h, sessionId, FORMULA_SPEC);
    stage(staged.job);
    const own = resultOf(staged.job, "0.1.1", { episode_set: null });
    await expect(h.ingest.ingest({ ...own, reproducibility: { ...own.reproducibility!, job_digest: sha256Digest(staged.job) } }))
      .resolves.toMatchObject({ status: "SUCCEEDED" });
    const other = await queued(h, sessionId, FORMULA_SPEC);
    stage(other.job);
    const wrong = resultOf(other.job, "0.1.1", { episode_set: null });
    await expect(h.ingest.ingest({ ...wrong, reproducibility: { ...wrong.reproducibility!, job_digest: sha256Digest(staged.job) } }))
      .resolves.toMatchObject({ status: "FAILED" });
    const view = await h.analyses.get(ACTOR, other.analysisId);
    expect(view.attempts.at(-1)).toMatchObject({ terminal_reason: "WORKER_RESULT_MISMATCH" });
    const terminal = h.store.state.states.filter((row) => row.attempt_id === other.job.attempt_id).at(-1)!;
    expect((terminal.detail as { failure: { detail: string } }).failure.detail).toContain("job digest");
  });
});

// ================================================================ item 2

interface PackEvals {
  tool_guidance_cases: Array<{ id: string; pack: string; tool: string; expected_phrases: string[]; retired: { ref: string; digest: string; selected: boolean } }>;
}

const ALL_FLAGS = {
  FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true", FEATURE_AI_NATIVE_AUTHORING: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true",
  FEATURE_AI_NATIVE_CONTEXT_V1: "true",
} as const;
const KINDS: readonly TaskKind[] = ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"];

describe("S11-K4 · item 2 a skill pack names research.diagnose (K1 leftover)", () => {
  const evals = JSON.parse(readFileSync(resolve(EVALS, "pack-evals.v1.json"), "utf8")) as PackEvals;

  it("research.diagnose guidance: structured_retrieval 1.1.0 names the tool with when-to-use guidance, only where the tool is offered", () => {
    expect(evals.tool_guidance_cases.map((item) => item.id)).toEqual(["PE-T01"]);
    for (const item of evals.tool_guidance_cases) {
      const pack = packByRef(item.pack)!;
      expect(pack, item.id).toBeTruthy();
      expect(pack.required_tools).toContain(item.tool);
      expect(pack.content).toContain(`Tools this work expects (the gateway still decides):`);
      for (const phrase of item.expected_phrases) expect(pack.content, phrase).toContain(phrase);
      expect(pack.changelog.at(-1)).toMatchObject({ version: "1.1.0", note: expect.stringContaining("S11-K4") });
      for (const kind of pack.applies_to.task_kinds) expect(toolsForTask(kind, "BUILD", ALL_FLAGS).map((tool) => tool.name), `${kind}`).toContain(item.tool);
      // Selected wherever its kinds run with context v1, never in CHAT / AUTHORING (where the tool is not offered).
      for (const kind of KINDS) {
        const refs = selectPacks({ contextV1: true, taskKind: kind, route: null, hasOutcomeUnknownCommand: false, evaluationScope: "CAUSAL" }).skills.map((skill) => skill.ref);
        expect(refs.includes(item.pack), `${kind}`).toBe(pack.applies_to.task_kinds.includes(kind));
      }
    }
    // No other pack claims the tool; the content stays free of volatile text (the loader verified the registry at import).
    // S12-P2B (QE-T052): readout_reviewer 1.1.0 names it for REVIEW too (the gateway offers it there); its guidance is checked in ai-native-s12-p2b-packs.spec.ts.
    expect(PACK_REGISTRY.filter((pack) => pack.required_tools.includes("research.diagnose")).map((pack) => pack.ref).sort())
      .toEqual(["skill:readout_reviewer:1.1.0", "skill:readout_reviewer:1.2.0", "skill:structured_retrieval:1.1.0"]); // A3-H: + 1.2.0 (1.1.0 retired, still registered)
  });

  it("retired structured_retrieval 1.0.0 resolves: same digest as published by S11-C1, never selected", () => {
    for (const item of evals.tool_guidance_cases) {
      const retired = packByRef(item.retired.ref)!;
      expect(retired.digest).toBe(item.retired.digest);
      expect(resolvePack(item.retired.ref, item.retired.digest)).toMatchObject({ state: "RESOLVED" });
      expect(retired.applies_to).toEqual({ task_kinds: [], route: null, condition: "NOT_AUTO_SELECTED" });
      expect(retired.required_tools).not.toContain("research.diagnose");
      for (const kind of KINDS) {
        for (const scope of ["CAUSAL", "RETROSPECTIVE"] as const) {
          const refs = selectPacks({ contextV1: true, taskKind: kind, route: null, hasOutcomeUnknownCommand: true, evaluationScope: scope }).skills.map((skill) => skill.ref);
          expect(refs.includes(item.retired.ref)).toBe(item.retired.selected);
        }
      }
      expect(packByRef(item.pack)!.digest).not.toBe(item.retired.digest);
    }
  });
});

// ================================================================ item 3

async function finished(h: Harness, bindingRef: string, sessionId: string, predicate: contract.AiNativeEpisodePredicate = PREDICATE) {
  const set = await h.analyses.episodes(ACTOR, bindingRef, contract.AiNativeEpisodeRequestSchema.parse({
    predicate, scan: { binding_ref: bindingRef }, horizon_bars: 4, labels_allowed: false, session_id: sessionId, idempotency_key: key("scan"),
  }), USER_ORIGIN);
  return set.analysis_id as string;
}

function counterScan(h: Harness, bindingRef: string, sessionId: string, of: string, predicate: contract.AiNativeEpisodePredicate = NEGATED) {
  return h.analyses.episodes(ACTOR, bindingRef, contract.AiNativeEpisodeRequestSchema.parse({
    predicate, scan: { binding_ref: bindingRef }, horizon_bars: 4, labels_allowed: false, session_id: sessionId, idempotency_key: key("counter"), counter_of_analysis_id: of,
  }), USER_ORIGIN);
}

const rowOf = (view: contract.AiNativeAnalysis) => view.available_actions?.find((item) => item.action_id === "analysis.find_counterexamples") ?? null;

describe("S11-K4 · item 3 per-analysis analysis.find_counterexamples (F2 leftover, DX-304)", () => {
  it("each analysis read publishes its own row; the scan enforces exactly what was published", async () => {
    const h = harness();
    const binding = await bind(h);
    const other = await bind(h, CUTOFF);
    const market = (ref: string): AiNativeContextRef => ({ ref_kind: "MARKET", ref });
    const sessionId = await session(h, [market(binding.binding_ref)], 7);
    const older = await finished(h, binding.binding_ref, sessionId);
    const newer = await finished(h, binding.binding_ref, sessionId, { feature: "body_ratio", op: "<", value: "0.2" });
    const equality = await finished(h, binding.binding_ref, sessionId, { feature: "body_ratio", op: "==", value: "1" });

    // Not only the newest (the snapshot's single row): every finished negatable analysis of the session is offered on its own read.
    for (const id of [older, newer]) {
      const view = await h.analyses.get(ACTOR, id);
      expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
      expect(view.available_actions).toHaveLength(1);
      expect(rowOf(view)).toMatchObject({ target_ref: id, enabled: true, reason_code: "AI_NATIVE_REASON_NONE", context_revision: 7, effect_class: "ANALYZE_BOUNDED",
        approval_requirement: "NONE", required_inputs: ["predicate", "scan", "idempotency_key"] });
    }
    expect(rowOf(await h.analyses.get(ACTOR, equality))).toMatchObject({ target_ref: equality, enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS",
      reason_detail: expect.stringContaining("no predicate with a single negation") });
    await expect(counterScan(h, binding.binding_ref, sessionId, older)).resolves.toMatchObject({ analysis_id: expect.stringMatching(/^an_/) });

    // Another market pin: NOT_COMPARABLE on the read, and the scan is refused the same way; the read's ETag moved with the pin.
    const before = await h.analyses.get(ACTOR, older);
    h.store.setPins(sessionId, [market(other.binding_ref)]);
    const moved = await h.analyses.get(ACTOR, older);
    expect(moved.etag).not.toBe(before.etag);
    expect(rowOf(moved)).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE", reason_detail: expect.stringContaining("align the binding first") });
    await expect(counterScan(h, binding.binding_ref, sessionId, older)).rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", status: 409 });

    // No market pin: NO_MARKET_BINDING on both sides.
    h.store.setPins(sessionId, []);
    expect(rowOf(await h.analyses.get(ACTOR, older))).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_MARKET_BINDING" });
    await expect(counterScan(h, binding.binding_ref, sessionId, older)).rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED" });
  });

  it("an unfinished analysis is not offered (typed reason); a label-free kind neither; context revision absent → 0", async () => {
    const h = harness();
    const binding = await bind(h);
    const sessionId = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const { analysisId } = await queued(h, sessionId, episodesSpec(binding.binding_ref));
    expect(rowOf(await h.analyses.get(ACTOR, analysisId))).toMatchObject({ target_ref: analysisId, enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS",
      reason_detail: expect.stringContaining("QUEUED · not finished"), context_revision: 0 });
    await expect(counterScan(h, binding.binding_ref, sessionId, analysisId)).rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED" });
    const formula = (await h.analyses.create(ACTOR, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: key("an") }, USER_ORIGIN)).analysis;
    expect(rowOf(await h.analyses.get(ACTOR, formula.analysis_id))).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS" });
  });

  it("the zod contract and the OpenAPI component carry the optional field; a read without it still parses", async () => {
    const h = harness();
    const binding = await bind(h);
    const sessionId = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }], 3);
    const view = await h.analyses.get(ACTOR, await finished(h, binding.binding_ref, sessionId));
    const { available_actions: _rows, ...older } = view;
    expect(contract.AiNativeAnalysisSchema.safeParse(older).success).toBe(true);
    expect(contract.AiNativeAnalysisSchema.safeParse({ ...view, available_actions: [...view.available_actions!, ...view.available_actions!, ...view.available_actions!,
      ...view.available_actions!, ...view.available_actions!] }).success).toBe(false);
    const component = openapi.components.schemas.AiNativeAnalysis!;
    expect(component.properties!.available_actions).toMatchObject({ type: "array", maxItems: 4, items: { $ref: "#/components/schemas/ActionAffordance" } });
    expect(component.required).not.toContain("available_actions");
    const path = resolve(LIVE_SAMPLES, "analysis.counterexample-affordance.json");
    if (process.env.S11K4_WRITE_SAMPLES === "1") writeFileSync(path, `${JSON.stringify(view, null, 2)}\n`);
    const sample = JSON.parse(readFileSync(path, "utf8")) as contract.AiNativeAnalysis;
    expect(contract.AiNativeAnalysisSchema.safeParse(sample).success).toBe(true);
    openApiValidator("ai-native-session.openapi.json", "AiNativeAnalysis").assert(sample);
    expect(rowOf(sample)).toMatchObject({ enabled: true, target_ref: sample.analysis_id, context_revision: 3 });
  });

  it("analysis flag off: no analysis read at all (the route and the service are off, nothing published)", async () => {
    const h = harness({ FEATURE_AI_NATIVE_ANALYSIS: "false" });
    expect(h.analyses.enabled()).toBe(false);
  });
});
