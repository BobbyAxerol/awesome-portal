/**
 * S11-C4 (B5-F15-03) · published samples of the consented batch continuation
 * (S11-B5 BR-76): the START and STOP receipts of
 * `POST experiments/{id}/continuation`, one continuation step of route 12
 * (the page driver's request with `continuation_id`), and the two typed
 * refusals the page shows (a stale seq, START while one is ACTIVE). Built
 * from the S11-B5 services on the in-memory store with the scripted run
 * authority (no database), so screen 04 tests can read them instead of
 * building the bodies from zod.
 *
 * Proves: the five files under
 * `packages/contracts/ai-native/experiments/samples/continuation/` exist,
 * follow `ai_native.experiment-sample.v1`, every response body passes the zod
 * response schema and the OpenAPI component of its operation, every error
 * body passes `AiNativeExperimentsError` with the status and `details` the
 * commands error filter writes, and the facts screen 04 reads are there.
 * `S11_C4_WRITE_SAMPLES=1` regenerates them from the services.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, ProcessStore } from "./ai-native-faults.scripted-admission";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const DIR = resolve(contractsRoot, "ai-native/experiments/samples/continuation");

const WS = "ws_s11c4_cont_a";
const USER = "usr_s11c4_cont_a";
const SESSION = "ses_contsampleaaaaaaaaaa";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA = { alpha_id: "a_cont_imported", alpha_version_id: "av_cont_imported_1_0_0" };
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
let keySeq = 0;
const key = () => `cont-key-${String(++keySeq).padStart(6, "0")}`;

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as Cfg;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_900_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const windowSet = (window_key: string, is: [string, string], oos: [string, string], holdout: [string, string]) =>
  ({ window_key, windows: { is: interval(...is), oos: interval(...oos), holdout: interval(...holdout) } });
const W1 = windowSet("w1", ["2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"], ["2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"], ["2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z"]);
const W2 = windowSet("w2", ["2026-04-01T00:00:00Z", "2026-04-15T00:00:00Z"], ["2026-04-15T00:00:00Z", "2026-04-29T00:00:00Z"], ["2026-04-29T00:00:00Z", "2026-05-03T00:00:00Z"]);
const W3 = windowSet("w3", ["2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"], ["2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"], ["2026-03-01T00:00:00Z", "2026-03-08T00:00:00Z"]);
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
/** The S6 VS-C batch: 2 configs × 3 windows = a.w1 EXECUTE, a.w2 / a.w3 REUSE, b.w1 / b.w2 / b.w3 EXECUTE. */
const batchSpec = (): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" }],
  window_sets: [W1, W2, W3], baseline_config_key: "a", reuse: [{ node_key: "a.w2", run_id: RUN_A_W2 }, { node_key: "a.w3", run_id: RUN_A_W3 }],
  dispatch_order: null, derive_from: null,
});
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

class FakeCompiler {
  async facts(): Promise<CompileFacts> {
    return { source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null };
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const,
      native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id, status: "COMPLETED", readiness: "SEALED" } }));
  }
}

function world() {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const store = new ProcessStore(memory);
  const dispatcher = new AiNativeDispatcherService(store, clock, baseConfig, authority);
  const pacing = new AiNativeDispatchPacingService(store, clock, baseConfig, authority);
  const experiments = new AiNativeExperimentsService(store, clock, baseConfig, new FakeCompiler() as never, null, null, dispatcher, pacing);
  const remaining = new AiNativeDispatchRemainingService(store, clock, baseConfig, dispatcher, pacing, experiments);
  const controls = new AiNativeExperimentControlsService(store, clock, baseConfig, experiments);
  const continuations = new AiNativeBatchContinuationService(store, clock, baseConfig, experiments);
  return { memory, clock, authority, experiments, remaining, controls, continuations };
}
type World = ReturnType<typeof world>;

async function approvedBatch(w: World) {
  const { result } = await w.experiments.create(user, actor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key(), session_id: SESSION });
  const experimentId = result.experiment.experiment_id;
  const { plan } = await w.experiments.compile(user, actor, experimentId, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  const node_ids = plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id);
  const { receipt } = await w.experiments.approve(user, actor, experimentId,
    { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids, consent, idempotency_key: key() } as x.AiNativeApprovalCreateRequest,
    `req-${key()}`);
  return { experimentId, plan, first: receipt.command.command_id };
}

const states = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const seqOf = (w: World, commandId: string) => states(w, commandId).at(-1)!.seq;
const runOf = (w: World, commandId: string) => states(w, commandId).find((row) => row.run_id !== null)?.run_id ?? null;

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

/** The body `AiNativeCommandsErrorFilter` writes for a refusal (routes 12–15). */
function errorBody(error: AiNativeError, requestId: string) {
  const details = commandsErrorDetails(error);
  return { error: { code: error.code, message: error.message }, request_id: requestId, ...(details ? { details } : {}) };
}

type Sample = { schema_version: "ai_native.experiment-sample.v1"; sample: string; runtime: "REAL"; label: string; responses: Record<string, unknown>;
  error?: { operation: string; status: number; body: unknown } };
const sample = (name: string, label: string, responses: Record<string, unknown>, error?: Sample["error"]): Sample =>
  ({ schema_version: "ai_native.experiment-sample.v1", sample: name, runtime: "REAL", label, responses, ...(error ? { error } : {}) });

async function buildSamples(): Promise<Sample[]> {
  const out: Sample[] = [];
  const w = world();
  const { experimentId, plan, first } = await approvedBatch(w);
  const started = await w.continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: plan.plan_revision_id, expected_continuation_seq: 0,
    idempotency_key: key() });
  out.push(sample("continuation-start-active", "200 continuation acknowledgment of START by the approving person: ACTIVE with the next approved node; it never dispatches by itself (the open page steps it).",
    { aiNativeExperimentContinuationV1: started.receipt }));
  const twice = await rejection(w.continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: plan.plan_revision_id, expected_continuation_seq: 1,
    idempotency_key: key() }));
  out.push(sample("continuation-start-twice", "409 CONTROL_NOT_APPLICABLE: START while a continuation is ACTIVE; `details.continuation` is the continuation as it is; nothing was written.",
    {}, { operation: "aiNativeExperimentContinuationV1", status: twice.status, body: errorBody(twice, "req_sample_continuation_twice") }));
  const stale = await rejection(w.continuations.continuation(actor, experimentId, { action: "STOP", plan_revision_id: plan.plan_revision_id, expected_continuation_seq: 0,
    idempotency_key: key() }));
  out.push(sample("continuation-seq-conflict", "409 CONTROL_SEQ_CONFLICT: the expected continuation seq is stale (another tab moved it); `details.current_control_seq` is the continuation seq; nothing was written.",
    {}, { operation: "aiNativeExperimentContinuationV1", status: stale.status, body: errorBody(stale, "req_sample_continuation_stale") }));
  w.authority.completed.add(runOf(w, first)!);
  w.clock.t += 60_000;
  const c = started.receipt.continuation;
  const { result } = await w.remaining.dispatchRemaining(user, actor, experimentId, { plan_revision_id: plan.plan_revision_id, continuation_id: c.continuation_id!,
    idempotency_key: `continue:${c.continuation_id}:${c.next_node_id}` }, "req_sample_continuation_step");
  out.push(sample("continuation-step-accepted", "202 · dispatch intent · not a run: one step of the open page's driver (route 12 with `continuation_id`, key `continue:<continuation>:<node>`); the continuation after the step names the next node.",
    { aiNativeExperimentDispatchRemainingV1: result }));
  const stopped = await w.continuations.continuation(actor, experimentId, { action: "STOP", plan_revision_id: plan.plan_revision_id,
    expected_continuation_seq: result.continuation!.seq, idempotency_key: key() });
  out.push(sample("continuation-stop-stopped", "200 continuation acknowledgment of STOP: STOPPED (sticky, USER_STOPPED); the dispatched node keeps running; a new START is needed to continue.",
    { aiNativeExperimentContinuationV1: stopped.receipt }));
  return out;
}

const FILES = ["continuation-seq-conflict.json", "continuation-start-active.json", "continuation-start-twice.json", "continuation-step-accepted.json", "continuation-stop-stopped.json"];
const COMPONENTS: Record<string, [string, z.ZodTypeAny]> = {
  aiNativeExperimentContinuationV1: ["AiNativeBatchContinuationReceipt", x.AiNativeExperimentContinuationV1ResponseSchema],
  aiNativeExperimentDispatchRemainingV1: ["AiNativeDispatchRemainingResult", x.AiNativeExperimentDispatchRemainingV1ResponseSchema],
};

describe("S11-C4 · B5-F15-03 continuation samples (BR-76 receipts)", () => {
  it("are published, valid in zod and OpenAPI, and carry the facts screen 04 reads", async () => {
    if (process.env.S11_C4_WRITE_SAMPLES === "1") {
      mkdirSync(DIR, { recursive: true });
      for (const item of await buildSamples()) writeFileSync(resolve(DIR, `${item.sample}.json`), `${JSON.stringify(item, null, 2)}\n`);
    }
    expect(readdirSync(DIR).filter((file) => file.endsWith(".json")).sort()).toEqual(FILES);
    const read = (file: string) => JSON.parse(readFileSync(resolve(DIR, file), "utf8")) as Sample;
    for (const file of FILES) {
      const item = read(file);
      expect(item.schema_version, file).toBe("ai_native.experiment-sample.v1");
      expect(`${item.sample}.json`, file).toBe(file);
      for (const [op, body] of Object.entries(item.responses)) {
        const [name, schema] = COMPONENTS[op]!;
        const parsed = schema.safeParse(body);
        expect(parsed.success, `${file} ${op}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
        openApiValidator(DOCUMENT, name).assert(body);
      }
      if (item.error) {
        expect(COMPONENTS[item.error.operation], file).toBeDefined();
        expect(x.AiNativeExperimentsErrorSchema.safeParse(item.error.body).success, file).toBe(true);
        openApiValidator(DOCUMENT, "AiNativeExperimentsError").assert(item.error.body);
      }
    }
    const started = read("continuation-start-active.json").responses.aiNativeExperimentContinuationV1 as x.AiNativeBatchContinuationReceipt;
    expect(started).toMatchObject({ schema_version: "ai_native.batch_continuation.v1", replayed: false, continuation: { seq: 1, state: "ACTIVE", reason_code: null } });
    expect(started.continuation.next_node_id).toMatch(/^nod_/);
    expect(read("continuation-start-twice.json").error).toMatchObject({ status: 409,
      body: { error: { code: "CONTROL_NOT_APPLICABLE" }, details: { continuation: { state: "ACTIVE", seq: 1 } } } });
    expect(read("continuation-seq-conflict.json").error).toMatchObject({ status: 409, body: { error: { code: "CONTROL_SEQ_CONFLICT" }, details: { current_control_seq: 1 } } });
    const step = read("continuation-step-accepted.json").responses.aiNativeExperimentDispatchRemainingV1 as x.AiNativeDispatchRemainingResult;
    expect(step).toMatchObject({ label: "202 · dispatch intent · not a run", replayed: false, command: { state: "ADMITTED" },
      continuation: { state: "ACTIVE", continuation_id: started.continuation.continuation_id } });
    expect(step.command.node_id).toBe(started.continuation.next_node_id);
    const stopped = read("continuation-stop-stopped.json").responses.aiNativeExperimentContinuationV1 as x.AiNativeBatchContinuationReceipt;
    expect(stopped).toMatchObject({ replayed: false, continuation: { state: "STOPPED", reason_code: "USER_STOPPED", seq: 2, next_node_id: null,
      started_at_utc_ms: started.continuation.started_at_utc_ms } });
    // Observed (recorded as an S11-C4 discrepancy, owner B5 logic): a STOPPED continuation names the STOP row's id, not the START's.
    expect(stopped.continuation.continuation_id).not.toBe(started.continuation.continuation_id);
  });
});
