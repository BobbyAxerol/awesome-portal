/**
 * S10-C1 (F9-01) · published samples of route 12 (`Run the rest`, 202 and
 * 409), route 13 (resume) and route 15 (in-04 cancel, 202 / 409 / 503), built
 * from the S6-B2 services on the in-memory store with the scripted authority
 * (no database), so screen 04 tests can read them instead of building the
 * bodies from zod.
 *
 * Proves: the six files under `packages/contracts/ai-native/experiments/samples/dispatch/`
 * exist, follow `ai_native.experiment-sample.v1`, and every response body
 * passes the zod response schema and the OpenAPI component of its operation;
 * every error body passes `AiNativeExperimentsError` with the HTTP status and
 * `details` the commands error filter writes; the facts screen 04 reads are
 * there (one node per request, `active_run_ids`, resume checks, the upstream
 * cancel body verbatim, the native code of a refusal, 503 with nothing
 * written). `S10_WRITE_SAMPLES=1` regenerates them from the services.
 * The directory is a subdirectory so the S5 / S6 sample lists stay exact.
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
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeRunCancelService } from "../src/ai-native/experiments/dispatch/run-cancel.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, ProcessStore } from "./ai-native-faults.scripted-admission";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const DIR = resolve(contractsRoot, "ai-native/experiments/samples/dispatch");

const WS = "ws_dsp_a";
const USER = "usr_dsp_a";
const SESSION = "ses_dspsampleaaaaaaaaaaa";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA = { alpha_id: "a_dsp_imported", alpha_version_id: "av_dsp_imported_1_0_0" };
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
let keySeq = 0;
const key = () => `dsp-key-${String(++keySeq).padStart(6, "0")}`;

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "true", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000,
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
  const cancels = new AiNativeRunCancelService(store, clock, baseConfig, authority, experiments);
  return { memory, clock, authority, experiments, remaining, controls, cancels };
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
  { // route 12: 409 while the first node runs, then 202 for the next node once it finished.
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    const busy = await rejection(w.remaining.dispatchRemaining(user, actor, experimentId, { plan_revision_id: plan.plan_revision_id, idempotency_key: key() }, "req_sample_dispatch_busy"));
    out.push(sample("route12-pacing-active", "409 DISPATCH_PACING_ACTIVE: the first node's run is still active (pacing 1 per actor); `details.active_run_ids` names it; nothing was written or sent. One node per click, never \"continues by itself\".",
      {}, { operation: "aiNativeExperimentDispatchRemainingV1", status: busy.status, body: errorBody(busy, "req_sample_dispatch_busy") }));
    w.authority.completed.add(runOf(w, first)!);
    w.clock.t += 60_000;
    const { result } = await w.remaining.dispatchRemaining(user, actor, experimentId, { plan_revision_id: plan.plan_revision_id, idempotency_key: key() }, "req_sample_dispatch_next");
    out.push(sample("route12-accepted", "202 · dispatch intent · not a run: `Run the rest` dispatched exactly the next EXECUTE node (b.w1) after a.w1 finished; the rest stay READY with the next action.",
      { aiNativeExperimentDispatchRemainingV1: result }));
  }
  { // route 13: pause, then resume (re-checks reported, nothing dispatched).
    const w = world();
    const { experimentId } = await approvedBatch(w);
    await w.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, reason: "check the first node", idempotency_key: key() });
    w.clock.t += 30_000;
    const { receipt } = await w.controls.control(actor, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() });
    out.push(sample("route13-resume", "200 control acknowledgment of RESUME_DISPATCH: effective ACTIVE, `checks` re-read (approval, run budget, unresolved commands); resume never dispatches and never approves.",
      { aiNativeExperimentControlV1: receipt }));
  }
  { // route 15: 202 upstream body verbatim; 409 native refusal; 503 no answer, nothing written.
    const w = world();
    const { first } = await approvedBatch(w);
    const { receipt } = await w.cancels.cancel(user, actor, first, { expected_command_seq: seqOf(w, first), reason: "wrong window", idempotency_key: key() }, "req_sample_cancel_ok");
    out.push(sample("route15-accepted", "202 cancel receipt: the upstream `research.progress-cancel.v1` body stored verbatim (CANCEL_REQUESTED); the command state does not change, the run status is read in Run Progress.",
      { aiNativeCommandRunCancelV1: receipt }));
    const r = world();
    const refusedRun = await approvedBatch(r);
    r.authority.cancelScript({ kind: "REFUSED", status: 403, code: "RESEARCH_PROGRESS_FORBIDDEN" }, { kind: "FAULT", fault: { kind: "fail" } });
    const refused = await rejection(r.cancels.cancel(user, actor, refusedRun.first, { expected_command_seq: seqOf(r, refusedRun.first), reason: "stop", idempotency_key: key() }, "req_sample_cancel_refused"));
    out.push(sample("route15-refused", "409 RUN_CANCEL_REFUSED: the run authority refused; `details.native_status` / `native_code` verbatim; a REFUSED receipt is kept, the command is unchanged.",
      {}, { operation: "aiNativeCommandRunCancelV1", status: refused.status, body: errorBody(refused, "req_sample_cancel_refused") }));
    const unknown = await rejection(r.cancels.cancel(user, actor, refusedRun.first, { expected_command_seq: seqOf(r, refusedRun.first), reason: "stop", idempotency_key: key() }, "req_sample_cancel_unknown"));
    out.push(sample("route15-unavailable", "503 AI_NATIVE_SESSION_UNAVAILABLE: no answer from the run authority, outcome unknown; nothing was written; open Run Progress.",
      {}, { operation: "aiNativeCommandRunCancelV1", status: unknown.status, body: errorBody(unknown, "req_sample_cancel_unknown") }));
  }
  return out;
}

const FILES = ["route12-accepted.json", "route12-pacing-active.json", "route13-resume.json", "route15-accepted.json", "route15-refused.json", "route15-unavailable.json"];
const COMPONENTS: Record<string, [string, z.ZodTypeAny]> = {
  aiNativeExperimentDispatchRemainingV1: ["AiNativeDispatchRemainingResult", x.AiNativeExperimentDispatchRemainingV1ResponseSchema],
  aiNativeExperimentControlV1: ["AiNativeControlReceipt", x.AiNativeExperimentControlV1ResponseSchema],
  aiNativeCommandRunCancelV1: ["AiNativeRunCancelReceipt", x.AiNativeCommandRunCancelV1ResponseSchema],
};

describe("S10-C1 · route 12 / 13 / 15 samples (F9-01)", () => {
  it("are published, valid in zod and OpenAPI, and carry the facts screen 04 reads", async () => {
    if (process.env.S10_WRITE_SAMPLES === "1") {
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
      expect(JSON.stringify(item), file).not.toMatch(/https?:|href|sharpe|open_path/i);
    }
    const accepted = read("route12-accepted.json").responses.aiNativeExperimentDispatchRemainingV1 as x.AiNativeDispatchRemainingResult;
    expect(accepted).toMatchObject({ label: "202 · dispatch intent · not a run", replayed: false, dispatch: { outcome: "SETTLED" }, command: { state: "ADMITTED" },
      pacing: { decision: "DISPATCH", limit: 1, active: [] }, approval: { effective: "VALID" } });
    expect(read("route12-pacing-active.json").error).toMatchObject({ status: 409,
      body: { error: { code: "DISPATCH_PACING_ACTIVE" }, details: { active_run_ids: [expect.stringMatching(/^rrun_/)] } } });
    expect(read("route13-resume.json").responses.aiNativeExperimentControlV1).toMatchObject({ applied: true, effective: "ACTIVE", in_flight: [], replayed: false,
      control: { seq: 2, control: "RESUME_DISPATCH" }, checks: { approval: "VALID", unresolved_command_ids: [] } });
    const cancel = read("route15-accepted.json").responses.aiNativeCommandRunCancelV1 as x.AiNativeRunCancelReceipt;
    expect(cancel).toMatchObject({ schema_version: "ai_native.run_cancel.v1", replayed: false, command: { state: "ADMITTED" },
      upstream: { schema_version: "research.progress-cancel.v1", status: "CANCEL_REQUESTED" } });
    expect(cancel.upstream.run_id).toBe(cancel.run_id);
    expect(read("route15-refused.json").error).toMatchObject({ status: 409,
      body: { error: { code: "RUN_CANCEL_REFUSED" }, details: { native_status: 403, native_code: "RESEARCH_PROGRESS_FORBIDDEN" } } });
    expect(read("route15-unavailable.json").error).toMatchObject({ status: 503, body: { error: { code: "AI_NATIVE_SESSION_UNAVAILABLE" } } });
    expect((read("route15-unavailable.json").error!.body as { details?: unknown }).details).toBeUndefined();
  });
});
