/**
 * S10-B1 · live state and control without a database (S10_COMMON DX-291…DX-297).
 *
 * Proves, item by item (each test fails on aa9a9939):
 * - BR-40 / F6-04: every analysis attempt transition (QUEUED, RUNNING, a
 *   terminal state, a control-side failure, a lease-sweep failure, the
 *   in-process scan) appends one `snapshot.invalidated` ANALYSIS_CHANGED with
 *   the attempt as subject and moves `snapshot_revision`; an old client that
 *   only re-reads the snapshot on `snapshot.invalidated` sees the new
 *   compute axis; previews and the analysis flag off announce nothing.
 * - BR-43 / F6-05: the cancel route semantics (QUEUED → CANCELLED by control,
 *   slot released once; RUNNING → CANCEL_REQUESTED through the runner, then
 *   the worker's CANCELLED result; replay; terminal / unreachable refusals;
 *   unknown and foreign are the neutral 404) and the task STOP hook.
 * - F6-12: a stored spec whose definition version this build does not run is
 *   refused ANALYSIS_KIND_UNSUPPORTED before anything is queued.
 * - F6-14: the LocalSubprocessRunner wall-clock kill (SIGTERM at wall +
 *   grace, SIGKILL after the delay, TIMED_OUT WALL_TIME_LIMIT) and its cancel
 *   path, with injected short limits (no 10 s sleep).
 * - BR-68 / F8-14: the dispatch outcome and a late answer announce the
 *   command (EXPERIMENT_CHANGED, subject COMMAND with seq and state).
 * - F9-03: two reuse checks in one millisecond resolve by creation order.
 * - BR-78: the persisted view-context selection (write, replay, refusals,
 *   SELECTION_CHANGED, the snapshot of that view context, the agent's
 *   UI_SELECTION ids re-rendered by the materializer to the same digest).
 * - F10-03: the plan axis carries the registered source.
 * - The new OpenAPI components and the S10-B1 samples agree with zod.
 */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { AiNativeAnalysisJob, AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisEvents } from "../src/ai-native/analysis/analysis.events";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService, assertKindRunnable, DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { LocalSubprocessRunner } from "../src/ai-native/analysis/local-runner";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import type { BridgeEvent, TurnHandle } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { compileContext } from "../src/ai-native/context/compiler";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeExperimentAxis, registeredSourceOf } from "../src/ai-native/experiments/experiments.axis";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentEvents } from "../src/ai-native/experiments/experiments.events";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import type { ReuseVerificationRow } from "../src/ai-native/experiments/experiments.store";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import type { AiNativeRunAdmission, PreflightBody, UpstreamResult } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AiNativeViewSelectionService } from "../src/ai-native/experiments/view-selection.service";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { renderBlocks } from "../src/ai-native/provider/materialize/render";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeAnalysisSpec, AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import type { ResearchRunRequestedSpecResponse } from "../src/research/progress.service";
import type { ResearchRunCreateResponse } from "../src/research/run-create.contract";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const LIVE_SAMPLES = resolve(contractsRoot, "ai-native/live/samples");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;

const WS = "ws_s10b1_a";
const USER = "usr_s10b1_a";
const OTHER = "usr_s10b1_b";
let keySeq = 0;
const key = (prefix = "s10b1") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;

type Invalidation = { snapshot_revision: number; reason_code: string; subject?: contract.AiNativeInvalidationSubject };

async function invalidations(store: AiNativeMemoryStore, fanout: AiNativeEventsFanout, clock: AiNativeClock, sessionId: string, actorUserId = USER): Promise<Invalidation[]> {
  const page = await new AiNativeSessionService(store, fanout, clock).activity({ actorUserId }, sessionId, { after_seq: 0, limit: 200 });
  return (page.body.items as AiNativeEvent[]).filter((event) => event.type === "snapshot.invalidated").map((event) => {
    expect(contract.AiNativeEventSchema.safeParse(event).success).toBe(true);
    return event.payload as Invalidation;
  });
}

// ===================================================================== analysis

/** Records every job; with `cancellable` it also holds a "live process" per published attempt that `cancel` signals. */
class TestTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  readonly cancels: Array<{ attemptId: string; reason: string }> = [];
  constructor(private readonly cancellable: boolean) {}
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
  cancel(attemptId: string, reason: string): boolean {
    if (!this.cancellable || !this.jobs.some((job) => job.attempt_id === attemptId)) return false;
    this.cancels.push({ attemptId, reason });
    return true;
  }
}

/** A bridge whose turn stays open until STOP aborts it (the task is still RUNNING when STOP lands). */
class HangingBridge extends FixtureBridge {
  override async *streamTurn(_handle: TurnHandle, options: { signal?: AbortSignal } = {}): AsyncIterable<BridgeEvent> {
    await new Promise<void>((done) => options.signal?.addEventListener("abort", () => done(), { once: true }));
  }
}

function analysisHarness(options: { flags?: Partial<Record<string, string>>; cancellable?: boolean; events?: boolean } = {}) {
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "",
    ...options.flags });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  for (const user of [USER, OTHER]) {
    sessions.addMember(WS, user);
    store.addMember(WS, user);
  }
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, { candles: async () => { throw new Error("no venue in this test"); } }, null);
  const events = options.events === false ? null : new AiNativeAnalysisEvents(store, clock, cfg, sessions, fanout);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup, events);
  const transport = new TestTransport(options.cancellable ?? false);
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const actor = { actorUserId: USER, workspaceId: WS };
  const session = async () => {
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    return created.session.session_id;
  };
  const create = async (sessionId: string, taskId: string | null = null) =>
    (await service.create(actor, { session_id: sessionId, spec: FORMULA_SPEC, idempotency_key: key("an") }, { origin: taskId ? "AGENT" : "USER", taskId, taskKind: taskId ? "CHAT" : null })).analysis;
  const list = (sessionId: string) => invalidations(sessions, fanout, clock, sessionId);
  return { cfg, sessions, store, clock, fanout, governor, ingest, transport, service, outbox, actor, session, create, list };
}

function resultOf(job: AiNativeAnalysisJob, status: "RUNNING" | "SUCCEEDED" | "CANCELLED"): AiNativeAnalysisResultIngest {
  const base = {
    schema_version: "ai_native.analysis_result.v1" as const, analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
    artifacts: [], stdout_tail: "", stderr_tail: "", coverage: null, episode_set: null,
  };
  if (status === "RUNNING") return { ...base, status, terminal_reason: null, usage: null, reproducibility: null, failure: null };
  const reproducibility = { worker_package: "ai_native_analysis", worker_version: "1.0.0", worker_digest: `sha256:${"a".repeat(64)}`, job_digest: `sha256:${"b".repeat(64)}`,
    code_digest: `sha256:${"c".repeat(64)}`, definitions_version: "v1", seed: null, python_version: "3.12.0", numpy: null };
  const usage = { elapsed_ms: 3, cpu_ms: 2, rss_peak_bytes: 1_000_000, io_read_bytes: null, io_write_bytes: null };
  return status === "SUCCEEDED"
    ? { ...base, status, terminal_reason: null, usage, reproducibility, failure: null }
    : { ...base, status, terminal_reason: "CANCELLED", usage, reproducibility, failure: { code: "CANCELLED", detail: "termination received after compute; artifacts as written" } };
}

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AiNativeError) return error;
    throw error;
  }
  throw new Error("expected a typed refusal");
}

describe("S10-B1 · BR-40 / F6-04 analysis attempt transitions on the session event log", () => {
  it("announces QUEUED, RUNNING and the terminal state with the attempt as subject, and an old client's snapshot re-read sees the compute axis move", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const snapshots = new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null, h.service);
    const before = (await snapshots.snapshot({ actorUserId: USER }, sessionId, null)).body;
    const received: AiNativeEvent[] = [];
    h.fanout.subscribe(sessionId, (event) => received.push(event));
    const analysis = await h.create(sessionId);
    const queued = (await h.list(sessionId)).at(-1)!;
    expect(queued).toMatchObject({ reason_code: "ANALYSIS_CHANGED", subject: { kind: "ANALYSIS_ATTEMPT", id: analysis.attempts[0]!.attempt_id, parent_id: analysis.analysis_id, revision: 1, state: "QUEUED" } });
    expect(queued.snapshot_revision).toBeGreaterThan(before.snapshot_revision);
    // The old client: one snapshot.invalidated → one snapshot GET; its ETag and compute axis moved (no new event type to ignore).
    const after = await snapshots.snapshot({ actorUserId: USER }, sessionId, null);
    expect(after.body.snapshot_revision).toBe(queued.snapshot_revision);
    const load = (axis: typeof after.body.axes.compute) => (axis ? axis.active + axis.queued : null);
    expect([load(before.axes.compute), load(after.body.axes.compute)]).toEqual([0, 1]);
    expect(received.map((event) => event.type)).toEqual(["snapshot.invalidated"]);

    await h.outbox.flush();
    const job = h.transport.jobs[0]!;
    await h.ingest.ingest(resultOf(job, "RUNNING"));
    await h.ingest.ingest(resultOf(job, "RUNNING")); // replay: nothing new
    await h.ingest.ingest(resultOf(job, "SUCCEEDED"));
    await h.ingest.ingest(resultOf(job, "SUCCEEDED")); // replay: nothing new
    const states = (await h.list(sessionId)).filter((item) => item.reason_code === "ANALYSIS_CHANGED").map((item) => [item.subject?.state, item.subject?.revision]);
    expect(states).toEqual([["QUEUED", 1], ["RUNNING", 2], ["SUCCEEDED", 3]]);
    expect(received.filter((event) => event.type === "snapshot.invalidated")).toHaveLength(3);
  });

  it("announces a control-side failure, a lease-sweep failure and the in-process scan; never another actor's session", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const first = await h.create(sessionId);
    await h.ingest.failByControl(first.attempts[0]!.attempt_id, "FAILED", "INPUT_BARS_UNAVAILABLE", "no bars");
    expect((await h.list(sessionId)).at(-1)).toMatchObject({ reason_code: "ANALYSIS_CHANGED", subject: { state: "FAILED", revision: 2 } });
    const second = await h.create(sessionId);
    await h.outbox.flush();
    // The lease expires: the sweep fails the attempt typed and announces it.
    const reservation = h.store.state.reservations.find((row) => row.attempt_id === second.attempts[0]!.attempt_id)!;
    reservation.lease_expires_utc_ms = 0;
    await h.outbox.flush();
    expect((await h.list(sessionId)).at(-1)).toMatchObject({ subject: { id: second.attempts[0]!.attempt_id, state: "FAILED" } });
    expect(h.store.state.states.filter((row) => row.attempt_id === second.attempts[0]!.attempt_id).at(-1)?.reason_code).toBe("WORKER_LEASE_EXPIRED");
    // The analysis of OTHER's session is never announced on USER's session (owner check under the session lock).
    const events = new AiNativeAnalysisEvents(h.store, h.clock, h.cfg, h.sessions, h.fanout);
    h.store.state.analyses[0]!.actor_user_id = OTHER;
    const count = (await h.list(sessionId)).length;
    expect(await events.attemptChanged(first.attempts[0]!.attempt_id)).toBeNull();
    expect(await h.list(sessionId)).toHaveLength(count);
  });

  it("announces nothing with the analysis flag off, for a preview row, or for an unknown attempt", async () => {
    const off = analysisHarness();
    const sessionId = await off.session();
    const analysis = await off.create(sessionId);
    const silent = new AiNativeAnalysisEvents(off.store, off.clock, testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "false" }), off.sessions, off.fanout);
    const count = (await off.list(sessionId)).length;
    expect(await silent.attemptChanged(analysis.attempts[0]!.attempt_id)).toBeNull();
    off.store.state.analyses[0]!.kind = "ALPHA_PREVIEW" as never;
    const events = new AiNativeAnalysisEvents(off.store, off.clock, off.cfg, off.sessions, off.fanout);
    expect(await events.attemptChanged(analysis.attempts[0]!.attempt_id)).toBeNull();
    expect(await events.attemptChanged(newAiNativeId("ana"))).toBeNull();
    expect(await off.list(sessionId)).toHaveLength(count);
  });
});

describe("S10-B1 · BR-43 / F6-05 cancel an analysis attempt and STOP the task's analyses", () => {
  it("cancels a QUEUED attempt by control: CANCELLED USER_CANCELLED, the slot released exactly once, a late worker refused, a replay ALREADY_CANCELLED", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const analysis = await h.create(sessionId);
    await h.outbox.flush(); // published, reservation ACTIVE, still QUEUED (the worker has not reported)
    const attemptId = analysis.attempts[0]!.attempt_id;
    expect(h.store.state.reservations.find((row) => row.attempt_id === attemptId)?.state).toBe("ACTIVE");
    const result = await h.service.cancel(h.actor, analysis.analysis_id, 1);
    expect(contract.AiNativeAnalysisCancelResultSchema.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({ outcome: "CANCELLED", replayed: false, attempt_id: attemptId, analysis: { status: "CANCELLED" } });
    expect(result.analysis.attempts[0]).toMatchObject({ status: "CANCELLED", terminal_reason: "USER_CANCELLED" });
    expect(h.store.state.reservations.filter((row) => row.attempt_id === attemptId)).toEqual([expect.objectContaining({ state: "RELEASED", release_reason: "TERMINAL_RESULT" })]);
    const late = await refusal(h.ingest.ingest(resultOf(h.transport.jobs[0]!, "RUNNING")));
    expect(late.code).toBe("ANALYSIS_RESULT_CONFLICT");
    const again = await h.service.cancel(h.actor, analysis.analysis_id, 1);
    expect(again).toMatchObject({ outcome: "ALREADY_CANCELLED", replayed: true });
    expect(h.store.state.states.filter((row) => row.attempt_id === attemptId && row.status === "CANCELLED")).toHaveLength(1);
    expect((await h.list(sessionId)).at(-1)).toMatchObject({ reason_code: "ANALYSIS_CHANGED", subject: { state: "CANCELLED" } });
    expect(h.store.state.audit.filter((row) => row.operation_id === "aiNativeAnalysisCancelV1").map((row) => row.outcome)).toEqual(["APPLIED", "REPLAYED"]);
  });

  it("asks the runner for a RUNNING attempt (CANCEL_REQUESTED); the worker's CANCELLED result ends it and releases once", async () => {
    const h = analysisHarness({ cancellable: true });
    const sessionId = await h.session();
    const analysis = await h.create(sessionId);
    await h.outbox.flush();
    const job = h.transport.jobs[0]!;
    await h.ingest.ingest(resultOf(job, "RUNNING"));
    const requested = await h.service.cancel(h.actor, analysis.analysis_id, 1);
    expect(requested).toMatchObject({ outcome: "CANCEL_REQUESTED", replayed: false, analysis: { status: "RUNNING" } });
    expect(h.transport.cancels).toEqual([{ attemptId: job.attempt_id, reason: "USER_CANCELLED" }]);
    await h.ingest.ingest(resultOf(job, "CANCELLED"));
    const view = await h.service.get(h.actor, analysis.analysis_id);
    expect(view.attempts[0]!.transitions.map((row) => row.status)).toEqual(["QUEUED", "RUNNING", "CANCELLED"]);
    expect(h.store.state.reservations.filter((row) => row.attempt_id === job.attempt_id && row.state === "RELEASED")).toHaveLength(1);
    expect((await h.service.cancel(h.actor, analysis.analysis_id, 1)).outcome).toBe("ALREADY_CANCELLED");
  });

  it("refuses typed: another terminal state 409 ANALYSIS_ATTEMPT_TERMINAL, RUNNING with no live process 409 ANALYSIS_CANCEL_NOT_AVAILABLE, unknown and foreign the neutral 404", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const done = await h.create(sessionId);
    await h.outbox.flush();
    await h.ingest.ingest(resultOf(h.transport.jobs[0]!, "RUNNING"));
    await h.ingest.ingest(resultOf(h.transport.jobs[0]!, "SUCCEEDED"));
    const terminal = await refusal(h.service.cancel(h.actor, done.analysis_id, 1));
    expect([terminal.code, terminal.status]).toEqual(["ANALYSIS_ATTEMPT_TERMINAL", 409]);
    const running = await h.create(sessionId);
    await h.outbox.flush();
    await h.ingest.ingest(resultOf(h.transport.jobs[1]!, "RUNNING"));
    const unreachable = await refusal(h.service.cancel(h.actor, running.analysis_id, 1));
    expect([unreachable.code, unreachable.status]).toEqual(["ANALYSIS_CANCEL_NOT_AVAILABLE", 409]);
    const unknown = await refusal(h.service.cancel(h.actor, running.analysis_id, 2));
    const foreign = await refusal(h.service.cancel({ actorUserId: OTHER, workspaceId: WS }, running.analysis_id, 1));
    const missing = await refusal(h.service.cancel(h.actor, newAiNativeId("an"), 1));
    for (const error of [unknown, foreign, missing]) expect([error.code, error.status, error.message]).toEqual(["ANALYSIS_NOT_READABLE", 404, contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE]);
  });

  it("task STOP cancels the task's live analyses (TASK_STOPPED), leaves other tasks' and finished ones alone, and keeps the STOP answer unchanged", async () => {
    const h = analysisHarness();
    const sessionId = await h.session();
    const gateway = new AgentGateway(h.sessions, new HangingBridge(), h.fanout, h.clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(h.sessions, gateway, h.clock, { FEATURE_AI_NATIVE: "false" } as never);
    const plain = new AiNativeMessageService(h.sessions, h.fanout, h.clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
    const hooked = new AiNativeMessageService(h.sessions, h.fanout, h.clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" }, null, null, h.service);
    const revision = (await new AiNativeSessionService(h.sessions, h.fanout, h.clock).snapshot({ actorUserId: USER }, sessionId, null)).body.context.revision;
    const receipt = await hooked.send({ actorUserId: USER }, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text: "scan it", mode: "ASK", context_revision: revision });
    const taskId = receipt.task.task_id;
    const live = await h.create(sessionId, taskId);
    const other = await h.create(sessionId, null);
    const finished = await h.create(sessionId, taskId);
    await h.ingest.failByControl(finished.attempts[0]!.attempt_id, "FAILED", "INPUT_BARS_UNAVAILABLE", "no bars");
    const stopped = await hooked.control({ actorUserId: USER }, taskId, { control: "STOP", idempotency_key: key("stop") });
    expect(stopped).toMatchObject({ applied: true, reason_code: null, task: { state: "STOPPED" } });
    const statusOf = async (id: string) => (await h.service.get(h.actor, id)).attempts[0]!;
    expect(await statusOf(live.analysis_id)).toMatchObject({ status: "CANCELLED", terminal_reason: "TASK_STOPPED" });
    expect((await statusOf(other.analysis_id)).status).toBe("QUEUED");
    expect(await statusOf(finished.analysis_id)).toMatchObject({ status: "FAILED", terminal_reason: "INPUT_BARS_UNAVAILABLE" });
    // The same STOP through the S9 wiring (no hook) answers byte for byte the same body shape and cancels nothing.
    const receipt2 = await plain.send({ actorUserId: USER }, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text: "again", mode: "ASK",
      context_revision: revision });
    const untouched = await h.create(sessionId, receipt2.task.task_id);
    const plainStop = await plain.control({ actorUserId: USER }, receipt2.task.task_id, { control: "STOP", idempotency_key: key("stop") });
    expect(Object.keys(plainStop).sort()).toEqual(Object.keys(stopped).sort());
    expect((await statusOf(untouched.analysis_id)).status).toBe("QUEUED");
    // With the analysis flag off the hook does nothing.
    const off = new AiNativeAnalysisService(h.store, h.sessions, null as never, h.governor, h.clock,
      testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "false" }), new AiNativeAnalysisWakeup(), h.transport, h.fanout, h.ingest);
    expect(await off.onTaskStopped({ actorUserId: USER, workspaceId: WS, sessionId, taskId: receipt2.task.task_id })).toEqual([]);
  });
});

describe("S10-B1 · F6-12 ANALYSIS_KIND_UNSUPPORTED for a known kind whose stored definition this build does not run", () => {
  it("refuses a rerun of such a stored spec 422 before anything is queued or charged; a declared definition passes", async () => {
    expect(() => assertKindRunnable({ kind: "FORMULA", definition_version: "formula.v1" })).not.toThrow();
    const h = analysisHarness();
    const sessionId = await h.session();
    const analysis = await h.create(sessionId);
    await h.ingest.failByControl(analysis.attempts[0]!.attempt_id, "FAILED", "INPUT_BARS_UNAVAILABLE", "no bars");
    // A row written by another build: same kind, a definition version this build no longer declares.
    h.store.state.analyses[0]!.spec = { ...h.store.state.analyses[0]!.spec, definition_version: "formula.v0" } as never;
    const states = h.store.state.states.length;
    const outbox = h.store.state.outbox.length;
    const error = await refusal(h.service.rerun(h.actor, analysis.analysis_id, key("rerun"), { origin: "USER", taskId: null, taskKind: null }));
    expect([error.code, error.status]).toEqual(["ANALYSIS_KIND_UNSUPPORTED", 422]);
    expect(h.store.state.states).toHaveLength(states);
    expect(h.store.state.outbox).toHaveLength(outbox);
    expect(contract.AI_NATIVE_ERROR_CODES).toContain("ANALYSIS_KIND_UNSUPPORTED");
  });
});

// ================================================================ local runner

const waitFor = async (check: () => boolean) => {
  for (let i = 0; i < 500 && !check(); i += 1) await new Promise((done) => setTimeout(done, 10));
};

describe("S10-B1 · F6-14 / BR-43 LocalSubprocessRunner kill and cancel paths with injected short limits", () => {
  function runnerFixture(script: string) {
    const root = mkdtempSync(join(tmpdir(), "ai-native-s10b1-runner-"));
    const log = join(root, "signals.log");
    const bin = join(root, "fake-python.sh");
    // The trap is installed before START is logged, so a signal after START always reaches it (a shell can take >300 ms to start here).
    writeFileSync(bin, `#!/bin/sh\n${script.replaceAll("LOG", `'${log}'`)}\n`);
    chmodSync(bin, 0o755);
    const calls: Array<{ attemptId: string; status: string; reason: string }> = [];
    let runningAnswer: () => Promise<unknown> = async () => ({});
    const ingest = {
      ingest: async () => runningAnswer(),
      failByControl: async (attemptId: string, status: string, reason: string) => {
        calls.push({ attemptId, status, reason });
        return true;
      },
    } as unknown as AiNativeAnalysisIngestService;
    const runner = new LocalSubprocessRunner({ AI_NATIVE_ANALYSIS_WORKER_DIR: root, AI_NATIVE_ANALYSIS_PYTHON: bin, AI_NATIVE_ARTIFACT_ROOT: root }, ingest,
      { killGraceMs: 60, sigkillAfterMs: 250 });
    const job = { analysis_id: newAiNativeId("an"), attempt_id: newAiNativeId("ana"), fencing_token: 1, budget: { ...DEFAULT_ANALYSIS_BUDGET, wall_ms: 2_500 } } as unknown as AiNativeAnalysisJob;
    const signals = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
    return { runner, job, calls, signals, setRunningAnswer: (answer: () => Promise<unknown>) => { runningAnswer = answer; } };
  }

  it("overruns wall + grace: SIGTERM first (ignored by the child), SIGKILL after the delay, TIMED_OUT WALL_TIME_LIMIT", async () => {
    const f = runnerFixture("trap 'echo TERM >> LOG' TERM\necho START >> LOG\nwhile :; do sleep 0.02; done");
    const started = Date.now();
    await f.runner.publish("ai_native.analysis.v1", f.job);
    await f.runner.whenIdle();
    const elapsed = Date.now() - started;
    expect(f.signals()).toEqual(["START", "TERM"]);
    expect(f.calls).toEqual([{ attemptId: f.job.attempt_id, status: "TIMED_OUT", reason: "WALL_TIME_LIMIT" }]);
    expect(elapsed).toBeGreaterThanOrEqual(2_500 + 60 + 250 - 30); // killed by the SIGKILL, not by the SIGTERM it ignored
    expect(elapsed).toBeLessThan(8_000); // the injected limits, not the 10 s / 2 s defaults
    expect(f.runner.cancel(f.job.attempt_id, "USER_CANCELLED")).toBe(false); // reaped: nothing live any more
  });

  it("cancel: SIGTERM to the live child; a child that exits without a result ends CANCELLED with the cancel reason", async () => {
    const f = runnerFixture("trap 'echo TERM >> LOG; exit 0' TERM\necho START >> LOG\nwhile :; do sleep 0.02; done");
    const job = { ...f.job, budget: { ...f.job.budget, wall_ms: 60_000 } } as AiNativeAnalysisJob;
    expect(f.runner.cancel(job.attempt_id, "USER_CANCELLED")).toBe(false);
    await f.runner.publish("ai_native.analysis.v1", job);
    await waitFor(() => f.signals().includes("START"));
    expect(f.runner.cancel(job.attempt_id, "TASK_STOPPED")).toBe(true);
    await f.runner.whenIdle();
    expect(f.signals()).toEqual(["START", "TERM"]);
    expect(f.calls).toEqual([{ attemptId: job.attempt_id, status: "CANCELLED", reason: "TASK_STOPPED" }]);
  });

  it("a refused RUNNING report (the attempt was cancelled while the job was published) stops the child too", async () => {
    const f = runnerFixture("trap 'echo TERM >> LOG; exit 0' TERM\necho START >> LOG\nwhile :; do sleep 0.02; done");
    f.setRunningAnswer(async () => {
      await waitFor(() => f.signals().includes("START"));
      throw new AiNativeError("ANALYSIS_RESULT_CONFLICT", "This attempt already has a terminal result.", 409);
    });
    const job = { ...f.job, budget: { ...f.job.budget, wall_ms: 60_000 } } as AiNativeAnalysisJob;
    await f.runner.publish("ai_native.analysis.v1", job);
    await f.runner.whenIdle();
    expect(f.signals()).toEqual(["START", "TERM"]);
    expect(f.calls).toEqual([{ attemptId: job.attempt_id, status: "CANCELLED", reason: "ATTEMPT_NOT_RUNNABLE" }]);
  });
});

// ================================================================= experiments

const XUSER = "usr_s10b1_x";
const xactor = { actorUserId: XUSER, workspaceId: WS };
const portalUser = { ...w1Admin, userId: XUSER } as PortalUser;
const ALPHA = { alpha_id: "a_s10b1_imported", alpha_version_id: "av_s10b1_imported_1_0_0" };
const RUN = `rrun_${"7".repeat(32)}`;
const SOURCE = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const probeSpec = (seed = 7): x.AiNativeProbeSpecInput => ({
  source: SOURCE, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, windows, pins: { rsi_length: 14 }, random_seed: seed, baseline_run_id: null,
});
const compileFacts = (): CompileFacts => ({
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null,
});
const xconfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 400, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as unknown as ExperimentsConfig & DispatchConfig & ControlApiConfig;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_900_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

function deferred<T>() {
  let resolveIt!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolveIt = done; });
  return { promise, resolve: resolveIt };
}

/** The run authority: preflight OK, create scripted per test, requested spec matching the node. */
class Admission implements Partial<AiNativeRunAdmission> {
  readonly runtime = "REAL" as const;
  readonly canCreate = true;
  digest = "";
  createAnswer: () => Promise<UpstreamResult<ResearchRunCreateResponse>> | UpstreamResult<ResearchRunCreateResponse> = () => ({ kind: "OK", status: 202, body: this.created() });
  created(): ResearchRunCreateResponse {
    return { schema_version: "research.run-create.v1", run_id: RUN, status: "QUEUED", replayed: false, requested_spec_digest: "1".repeat(64), effective_spec_digest: "2".repeat(64),
      dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64), legacy: { strategy_id: ALPHA.alpha_id, dataset_id: "crypto-binance-1m", protocol: "three_window_decay" } };
  }
  private preflightBody(): PreflightBody {
    return { schema_version: "research.preflight.v1", preflight_token: "rpft_s10b1_0001", expires_at_utc_ms: Number.MAX_SAFE_INTEGER, may_create_run: true,
      run_admission: { may_create_run: true, code: null, message: null, field_path: [] }, requested_spec_digest: this.digest } as unknown as PreflightBody;
  }
  async preflight() { return { kind: "OK", status: 201, body: this.preflightBody() } as UpstreamResult<PreflightBody>; }
  async preflightGet() { return { kind: "OK", status: 200, body: this.preflightBody() } as UpstreamResult<PreflightBody>; }
  async create() { return this.createAnswer(); }
  async requestedSpec() {
    return { kind: "OK", status: 200, body: { schema_version: "research.run-requested-spec.v1", run_id: RUN, requested_spec: {}, requested_spec_digest: this.digest,
      alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, execution_profile_id: "p17.imported-signal-notional.v1", created_at_utc_ms: 1,
      clone: { intent_kind: "NEW", requires_fresh_preflight: true } } } as UpstreamResult<ResearchRunRequestedSpecResponse>;
  }
}

function experimentsHarness(options: { events?: boolean; contextV1?: boolean } = {}) {
  const sessions = new AiNativeMemoryStore();
  sessions.addMember(WS, XUSER);
  sessions.addMember(WS, OTHER);
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, XUSER);
  store.addMember(WS, OTHER);
  const clock = new ManualClock();
  const fanout = new AiNativeEventsFanout();
  const admission = new Admission();
  const events = options.events === false ? null : new AiNativeExperimentEvents(store, clock, sessions, fanout);
  const cfg = { ...xconfig, FEATURE_AI_NATIVE_CONTEXT_V1: options.contextV1 === false ? "false" : "true" } as typeof xconfig;
  const dispatcher = new AiNativeDispatcherService(store, clock, cfg, admission as unknown as AiNativeRunAdmission, events);
  const experiments = new AiNativeExperimentsService(store, clock, cfg, { facts: async () => compileFacts() } as never, sessions, fanout, dispatcher);
  const selections = new AiNativeViewSelectionService(store, clock, cfg, events);
  const axis = new AiNativeExperimentAxis(store, experiments, clock);
  const snapshots = new AiNativeSessionService(sessions, fanout, clock, undefined, null, null, null, axis, null, null, null, null, selections);
  const session = async (owner = XUSER) => {
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: owner }, { workspace_id: WS, mode: "BUILD", idempotency_key: key("xses") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: owner });
    return created.session.session_id;
  };
  const prepared = async (sessionId: string, seed = 7) => {
    clock.t += 1_000;
    const { result } = await experiments.create(portalUser, xactor, { question: "Does the pinned RSI keep an OOS edge?", spec: probeSpec(seed), idempotency_key: key("xpt"),
      session_id: sessionId });
    return { experimentId: result.experiment.experiment_id, plan: result.plan_revision! };
  };
  const approve = async (experimentId: string, plan: x.AiNativePlanRevision) => {
    admission.digest = plan.nodes[0]!.requested_spec_digest;
    return (await experiments.approve(portalUser, xactor, experimentId, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key("apv"),
    } as x.AiNativeApprovalCreateRequest, "req-s10b1")).receipt;
  };
  const list = (sessionId: string) => invalidations(sessions, fanout, clock, sessionId, XUSER);
  return { sessions, store, clock, fanout, admission, dispatcher, experiments, selections, axis, snapshots, session, prepared, approve, list };
}

describe("S10-B1 · BR-68 / F8-14 command transitions on the session event log", () => {
  it("announces the dispatch outcome of an approve (COMMAND subject, seq and state) after the approve's own EXPERIMENT invalidation", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const { experimentId, plan } = await h.prepared(sessionId);
    const receipt = await h.approve(experimentId, plan);
    expect(receipt.command.state).toBe("ADMITTED");
    const commandId = receipt.command.command_id;
    const all = await h.list(sessionId);
    expect(all.map((item) => item.reason_code).every((reason) => reason === "EXPERIMENT_CHANGED")).toBe(true);
    expect(all[0]).toMatchObject({ subject: { kind: "EXPERIMENT", id: experimentId, parent_id: null, revision: null, state: null } });
    const commandEvents = all.filter((item) => item.subject?.kind === "COMMAND");
    expect(commandEvents.length).toBeGreaterThan(0);
    const last = commandEvents.at(-1)!;
    const latest = h.store.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq).at(-1)!;
    expect(last.subject).toEqual({ kind: "COMMAND", id: commandId, parent_id: experimentId, revision: latest.seq, state: "ADMITTED" });
    for (const item of commandEvents) expect(item.subject?.id).toBe(commandId);
  });

  it("announces OUTCOME_UNKNOWN at the timeout and the late 202's ADMITTED after the request answered", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const late = deferred<UpstreamResult<ResearchRunCreateResponse>>();
    h.admission.createAnswer = () => late.promise;
    const { experimentId, plan } = await h.prepared(sessionId);
    const receipt = await h.approve(experimentId, plan);
    expect(receipt.command.state).toBe("OUTCOME_UNKNOWN");
    expect((await h.list(sessionId)).filter((item) => item.subject?.kind === "COMMAND").at(-1)?.subject?.state).toBe("OUTCOME_UNKNOWN");
    late.resolve({ kind: "OK", status: 202, body: h.admission.created() });
    await h.dispatcher.drainLate();
    expect((await h.list(sessionId)).at(-1)).toMatchObject({ reason_code: "EXPERIMENT_CHANGED", subject: { kind: "COMMAND", parent_id: experimentId, state: "ADMITTED" } });
  });

  it("a dispatcher built without the announcer (the S9 wiring) appends no COMMAND subject", async () => {
    const h = experimentsHarness({ events: false });
    const sessionId = await h.session();
    const { experimentId, plan } = await h.prepared(sessionId);
    await h.approve(experimentId, plan);
    expect((await h.list(sessionId)).some((item) => item.subject?.kind === "COMMAND")).toBe(false);
  });
});

describe("S10-B1 · F9-03 reuse checks in the same millisecond resolve by creation order", () => {
  it("returns the later-created check of a run and digest when two share checked_at, whatever their random ids", async () => {
    const store = new AiNativeExperimentsMemoryStore();
    store.addMember(WS, XUSER);
    const row = (verificationId: string, outcome: ReuseVerificationRow["outcome"], checkedOn: ReuseVerificationRow["checked_on"]): ReuseVerificationRow => ({
      verification_id: verificationId, workspace_id: WS, experiment_id: newAiNativeId("xpt"), plan_revision_id: `pl_${"a".repeat(20)}`, node_key: "a.w1", run_id: RUN,
      expected_requested_spec_digest: "d".repeat(64), expected_alpha_version_id: ALPHA.alpha_version_id, outcome, basis: "REQUESTED_SPEC_DIGEST",
      native: { requested_spec_digest: "d".repeat(64), alpha_version_id: ALPHA.alpha_version_id, status: "COMPLETED", readiness: "SEALED" }, checked_on: checkedOn,
      actor_user_id: XUSER, checked_at_utc_ms: 1_790_000_000_000,
    });
    // Created first with the lexically larger id (the old tie-break would pick it), then the causally later check.
    await store.withActor(xactor, "write", async (tx) => {
      await tx.insertReuseVerification(row(`ruv_${"z".repeat(20)}`, "VERIFIED", "COMPILE"));
      await tx.insertReuseVerification(row(`ruv_${"a".repeat(20)}`, "NOT_COMPLETED", "APPROVE"));
    });
    const latest = await store.withActor(xactor, "read", (tx) => tx.latestReuseVerifications(WS, [{ run_id: RUN, requested_spec_digest: "d".repeat(64) }]));
    expect(latest.map((item) => [item.verification_id, item.outcome])).toEqual([[`ruv_${"a".repeat(20)}`, "NOT_COMPLETED"]]);
    expect(Object.keys(latest[0]!).sort()).toEqual(Object.keys(row("ruv_x", "VERIFIED", "COMPILE")).sort()); // no new field on the row
  });
});

describe("S10-B1 · BR-78 persisted view-context selection", () => {
  it("writes, replays and clears a selection; refuses foreign or mismatched ids with the neutral 404; announces SELECTION_CHANGED", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const a = await h.prepared(sessionId, 7);
    const b = await h.prepared(sessionId, 9);
    const nodeA = a.plan.nodes[0]!.node_id;
    const first = await h.selections.set(xactor, sessionId, "vc_main", { experiment_id: a.experimentId, node_id: nodeA });
    expect(contract.AiNativeViewSelectionSchema.safeParse(first).success).toBe(true);
    expect(first).toMatchObject({ seq: 1, experiment_id: a.experimentId, node_id: nodeA, replayed: false, view_context_id: "vc_main" });
    expect(await h.selections.set(xactor, sessionId, "vc_main", { experiment_id: a.experimentId, node_id: nodeA })).toMatchObject({ seq: 1, replayed: true,
      selection_id: first.selection_id });
    const announced = (await h.list(sessionId)).filter((item) => item.reason_code === "SELECTION_CHANGED");
    expect(announced).toEqual([expect.objectContaining({ subject: { kind: "VIEW_SELECTION", id: first.selection_id, parent_id: a.experimentId, revision: 1, state: null } })]);
    const cleared = await h.selections.set(xactor, sessionId, "vc_main", { experiment_id: null, node_id: null });
    expect(cleared).toMatchObject({ seq: 2, experiment_id: null, node_id: null, replayed: false });
    expect(await h.selections.set(xactor, sessionId, "vc_empty", { experiment_id: null, node_id: null })).toEqual({ schema_version: "ai_native.view_selection.v1",
      selection_id: null, session_id: sessionId, view_context_id: "vc_empty", seq: 0, experiment_id: null, node_id: null, selected_at_utc_ms: null, replayed: true });
    const otherSession = await h.session(OTHER);
    for (const attempt of [
      h.selections.set(xactor, otherSession, "vc_main", { experiment_id: null, node_id: null }),
      h.selections.set(xactor, sessionId, "vc_main", { experiment_id: newAiNativeId("xpt"), node_id: null }),
      h.selections.set(xactor, sessionId, "vc_main", { experiment_id: b.experimentId, node_id: nodeA }),
      h.selections.set({ actorUserId: OTHER, workspaceId: WS }, sessionId, "vc_main", { experiment_id: a.experimentId, node_id: null }),
    ]) {
      const error = await refusal(attempt);
      expect([error.code, error.status, error.message]).toEqual(["AI_NATIVE_SELECTION_NOT_FOUND", 404, contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE]);
    }
    expect(contract.AiNativeViewSelectionRequestSchema.safeParse({ experiment_id: null, node_id: nodeA }).success).toBe(false);
  });

  it("the snapshot of that view context selects the stored experiment; another view context and the flag off keep the latest experiment", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const a = await h.prepared(sessionId, 7);
    const b = await h.prepared(sessionId, 9);
    const before = await h.snapshots.snapshot({ actorUserId: XUSER }, sessionId, "vc_main");
    expect(before.body.axes.plan?.experiment_id).toBe(b.experimentId);
    await h.selections.set(xactor, sessionId, "vc_main", { experiment_id: a.experimentId, node_id: a.plan.nodes[0]!.node_id });
    const main = await h.snapshots.snapshot({ actorUserId: XUSER }, sessionId, "vc_main");
    expect(main.body.axes.plan?.experiment_id).toBe(a.experimentId);
    expect(main.body.selected).toMatchObject({ experiment_id: a.experimentId, node_id: a.plan.nodes[0]!.node_id, selection_source: "EXPLICIT", selection_absence: null });
    expect(main.body.snapshot_revision).toBeGreaterThan(before.body.snapshot_revision);
    expect(main.etag).not.toBe(before.etag);
    expect((await h.snapshots.snapshot({ actorUserId: XUSER }, sessionId, "vc_side")).body.axes.plan?.experiment_id).toBe(b.experimentId);
    // An explicit query still wins over the stored selection.
    expect((await h.snapshots.snapshot({ actorUserId: XUSER }, sessionId, "vc_main", { experimentId: b.experimentId })).body.axes.plan?.experiment_id).toBe(b.experimentId);
    const off = experimentsHarness({ contextV1: false });
    expect(await off.selections.read(XUSER, WS, sessionId, "vc_main")).toBeNull();
    expect(await refusal(off.selections.set(xactor, sessionId, "vc_main", { experiment_id: null, node_id: null }))).toMatchObject({ code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", status: 404 });
  });

  it("the agent compile carries the newest selection as UI_SELECTION ids in the current task block, recorded with the plan; the materializer re-renders it to the same digest", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const a = await h.prepared(sessionId, 7);
    const profiles = new (await import("../src/ai-native/profile/profile.memory-store")).AiNativeProfileMemoryStore();
    profiles.addMember(WS, XUSER);
    const contextStore = new AiNativeContextMemoryStore(h.sessions, profiles, h.store);
    const planner = new AiNativeContextPlanner(contextStore, { FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
      FEATURE_AI_NATIVE_EXPERIMENTS: "true" } as never);
    const prepare = () => contextStore.withActor({ actorUserId: XUSER }, "read", async (unit) => {
      const row = (await unit.session.getSession(sessionId))!;
      const context = (await unit.session.getContext(sessionId, row.context_revision))!;
      return { row, context, prepared: await planner.prepare(unit, { session: row, context, taskKind: "CHAT", mode: "ASK", currentMessage: "which node?", currentTaskId: null, previousAttempt: null }) };
    });
    const plain = await prepare();
    expect(plain.prepared.precompiled.extra).not.toHaveProperty("ui_selection");
    const taskBlock = (p: typeof plain) => p.prepared.precompiled.compiled.plan.blocks.find((block) => block.kind === "CURRENT_TASK_DATA")!;
    expect(taskBlock(plain).digest).toBe(sha256Digest(canonicalJson({ turns: [], message: "which node?" })));
    await h.selections.set(xactor, sessionId, "vc_main", { experiment_id: a.experimentId, node_id: a.plan.nodes[0]!.node_id });
    const selected = await prepare();
    const uiSelection = { ref_kind: "UI_SELECTION", view_context_id: "vc_main", experiment_id: a.experimentId, node_id: a.plan.nodes[0]!.node_id, seq: 1 };
    expect(selected.prepared.precompiled.extra.ui_selection).toEqual(uiSelection);
    expect(taskBlock(selected).digest).toBe(sha256Digest(canonicalJson({ turns: [], message: "which node?", ui_selection: uiSelection })));
    // The stable prefix does not move (the selection is current task data only).
    expect(selected.prepared.precompiled.compiled.prefix_fingerprint).toBe(plain.prepared.precompiled.compiled.prefix_fingerprint);
    // The materializer renders the current task block from the stored plan facts to the compiled digest.
    const contextPlan = { plan: selected.prepared.precompiled.compiled.plan, retained_turn_ids: [], ...selected.prepared.precompiled.extra };
    const catalog = selected.prepared.precompiled.compiled.plan.blocks.find((block) => block.ref.startsWith("tool_catalog:"))!;
    const onlyTask = { ...selected.prepared.precompiled.compiled.plan, blocks: [catalog, taskBlock(selected)] } as typeof selected.prepared.precompiled.compiled.plan;
    const rendered = renderBlocks({ plan: onlyTask, contextPlan, mode: "ASK", taskKind: "CHAT", context: selected.context, retained: [], currentMessage: "which node?",
      compactions: new Map(), prefixFingerprint: null }, ["QUANTBT_RUNTIME" as never, "USER_PRIVATE" as never]);
    expect(rendered.blocks[1]!.digest).toBe(taskBlock(selected).digest);
    expect(JSON.parse(rendered.blocks[1]!.content)).toMatchObject({ ui_selection: uiSelection });
    // Pure compile: absent selection → the S9 block byte for byte.
    const base = { contextManifestRef: "ctx_x", contextRevision: 1, manifest: plain.context.manifest, pinnedRefs: [], mode: "ASK" as const,
      instructionPack: { ref: "core-policy:0.1.0", digest: `sha256:${"e".repeat(64)}`, chars: 10 }, tools: [], recentTurns: [], currentMessage: "m" };
    expect(compileContext(base)).toEqual(compileContext({ ...base, ...({} as { uiSelection?: undefined }) }));
  });
});

describe("S10-B1 · F10-03 the plan axis carries the registered source (05 Prepare reads no plan)", () => {
  it("publishes the head plan's first registered source verbatim on axes.plan, null for a plan that names none", async () => {
    const h = experimentsHarness();
    const sessionId = await h.session();
    const { plan } = await h.prepared(sessionId);
    const snapshot = await h.snapshots.snapshot({ actorUserId: XUSER }, sessionId, null);
    expect(snapshot.body.axes.plan?.plan_revision_id).toBe(plan.plan_revision_id);
    expect(snapshot.body.axes.plan?.registered_source).toEqual(SOURCE);
    expect(contract.AiNativeSessionSnapshotSchema.safeParse(snapshot.body).success).toBe(true);
    expect(registeredSourceOf({ spec: { configs: [{ source: { kind: "WORKSPACE_REVISION" } }, { source: SOURCE }] } as never })).toEqual(SOURCE);
    expect(registeredSourceOf({ spec: { source: { kind: "WORKSPACE_REVISION", draft_id: "d", revision_id: "r", digest: "x" } } as never })).toBeNull();
  });
});

// ==================================================================== contract

const objectOf = (schema: z.ZodTypeAny): z.AnyZodObject => {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  return current as z.AnyZodObject;
};

describe("S10-B1 · contract: zod and the hand-patched OpenAPI document agree; samples validate", () => {
  const SHAPES: [string, z.ZodTypeAny][] = [
    ["InvalidationSubject", contract.AiNativeInvalidationSubjectSchema],
    ["SnapshotInvalidatedPayload", contract.AiNativeSnapshotInvalidatedPayloadSchema],
    ["AiNativePlanAxis", contract.AiNativePlanAxisSchema],
    ["AiNativeAnalysisCancelRequest", contract.AiNativeAnalysisCancelRequestSchema],
    ["AiNativeAnalysisCancelResult", contract.AiNativeAnalysisCancelResultSchema],
    ["AiNativeViewSelectionRequest", contract.AiNativeViewSelectionRequestSchema],
    ["AiNativeViewSelection", contract.AiNativeViewSelectionSchema],
  ];

  it("matches key for key and required for required, with both operations published", () => {
    for (const [component, schema] of SHAPES) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(document.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([name]) => name).sort());
    }
    const operations = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    expect(operations).toEqual(expect.arrayContaining(["aiNativeAnalysisCancelV1", "aiNativeViewSelectionSetV1"]));
    expect(openapi.paths["/api/v1/quantbt/ai-native/analyses/{analysisId}/attempts/{attemptOrdinal}/cancel"]?.post?.operationId).toBe("aiNativeAnalysisCancelV1");
    expect(openapi.paths["/api/v1/quantbt/ai-native/sessions/{sessionId}/view-contexts/{viewContextId}/selection"]?.post?.operationId).toBe("aiNativeViewSelectionSetV1");
    expect(openapi.components.schemas.InvalidationReason.enum).toEqual([...contract.AI_NATIVE_INVALIDATION_REASONS]);
    expect(openapi.components.schemas.AiNativeErrorCode.enum).toEqual([...contract.AI_NATIVE_ERROR_CODES]);
  });

  it("gives the same verdict as the OpenAPI document on the S10-B1 samples and on the refusals", () => {
    const samples: Record<string, [string, z.ZodTypeAny]> = {
      "analysis-cancel.cancel-requested.json": ["AiNativeAnalysisCancelResult", contract.AiNativeAnalysisCancelResultSchema],
      "analysis-cancel.cancelled.json": ["AiNativeAnalysisCancelResult", contract.AiNativeAnalysisCancelResultSchema],
      "view-selection.stored.json": ["AiNativeViewSelection", contract.AiNativeViewSelectionSchema],
      "view-selection.absent.json": ["AiNativeViewSelection", contract.AiNativeViewSelectionSchema],
      "event.snapshot-invalidated.analysis.json": ["AiNativeEvent", contract.AiNativeEventSchema],
      "event.snapshot-invalidated.command.json": ["AiNativeEvent", contract.AiNativeEventSchema],
    };
    for (const [file, [component, schema]] of Object.entries(samples)) {
      const body = JSON.parse(readFileSync(join(LIVE_SAMPLES, file), "utf8")) as unknown;
      const parsed = schema.safeParse(body);
      expect(parsed.success, `${file}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
      openApiValidator(DOCUMENT, component).assert(body);
    }
    const subject = { kind: "COMMAND", id: newAiNativeId("cmd"), parent_id: newAiNativeId("xpt"), revision: 3, state: "ADMITTED" };
    const payload = (extra: object) => ({ snapshot_revision: 4, reason_code: "EXPERIMENT_CHANGED", ...extra });
    for (const bad of [payload({ subject: { ...subject, state: "admitted" } }), payload({ subject: { ...subject, revision: 0 } }), payload({ subject: { ...subject, body: {} } })]) {
      expect(contract.AiNativeSnapshotInvalidatedPayloadSchema.safeParse(bad).success).toBe(false);
      expect(openApiValidator(DOCUMENT, "SnapshotInvalidatedPayload").check(bad)).toBe(false);
    }
    expect(contract.AiNativeSnapshotInvalidatedPayloadSchema.safeParse(payload({ subject })).success).toBe(true);
    expect(contract.AiNativeSnapshotInvalidatedPayloadSchema.safeParse(payload({})).success).toBe(true); // absent subject = the S9 payload
  });
});

// ============================================================ F8-02 … F8-05 pins

describe("S10-B1 · F8-02…F8-05 were delivered by S6 (pins, not new behaviour)", () => {
  it("keeps native_status, the attempt preflight facts, counts and the ordinal in the experiments contract", async () => {
    const xc = await import("../src/ai-native/experiments/experiments.contract");
    const observation = objectOf(xc.AiNativeCommandObservationSchema).shape.progress as z.ZodUnion<[z.AnyZodObject, z.AnyZodObject]>;
    expect(Object.keys(observation.options[0].shape)).toEqual(["native", "native_status"]);
    expect(Object.keys(objectOf(xc.AiNativeDispatchAttemptSchema).shape)).toContain("preflight");
    expect(Object.keys(objectOf(xc.AiNativeExperimentDetailSchema).shape)).toEqual(expect.arrayContaining(["ordinal", "counts"]));
    for (const component of ["AiNativeDispatchAttempt", "AiNativeExperimentDetail"]) expect(openapi.components.schemas[component]).toBeDefined();
  });
});

// ================================================================ sample writer

/** Writes the S10-B1 samples from the real services (run once with S10_B1_WRITE_SAMPLES=1; the default lane only reads them). */
describe.skipIf(process.env.S10_B1_WRITE_SAMPLES !== "1")("S10-B1 · sample writer", () => {
  it("writes analysis cancel results, view selections and two invalidation events", async () => {
    mkdirSync(LIVE_SAMPLES, { recursive: true });
    const write = (name: string, body: unknown) => writeFileSync(join(LIVE_SAMPLES, name), `${JSON.stringify(body, null, 2)}\n`);
    const h = analysisHarness({ cancellable: true });
    const sessionId = await h.session();
    const queued = await h.create(sessionId);
    write("analysis-cancel.cancelled.json", await h.service.cancel(h.actor, queued.analysis_id, 1));
    const running = await h.create(sessionId);
    await h.outbox.flush();
    await h.ingest.ingest(resultOf(h.transport.jobs.at(-1)!, "RUNNING"));
    write("analysis-cancel.cancel-requested.json", await h.service.cancel(h.actor, running.analysis_id, 1));
    const page = await new AiNativeSessionService(h.sessions, h.fanout, h.clock).activity({ actorUserId: USER }, sessionId, { after_seq: 0, limit: 200 });
    write("event.snapshot-invalidated.analysis.json", (page.body.items as AiNativeEvent[]).filter((event) => event.type === "snapshot.invalidated").at(-1));
    const x2 = experimentsHarness();
    const xs = await x2.session();
    const { experimentId, plan } = await x2.prepared(xs);
    await x2.approve(experimentId, plan);
    const xpage = await new AiNativeSessionService(x2.sessions, x2.fanout, x2.clock).activity({ actorUserId: XUSER }, xs, { after_seq: 0, limit: 200 });
    write("event.snapshot-invalidated.command.json", (xpage.body.items as AiNativeEvent[]).filter((event) => event.type === "snapshot.invalidated").at(-1));
    write("view-selection.stored.json", await x2.selections.set(xactor, xs, "vc_main", { experiment_id: experimentId, node_id: plan.nodes[0]!.node_id }));
    write("view-selection.absent.json", await x2.selections.set(xactor, xs, "vc_empty", { experiment_id: null, node_id: null }));
  });
});
