/**
 * S11-B5 · experiments: the consented continuation of a finite approved
 * batch (BR-76), the stranded intent sweep with its CA-13 fault rows (F8-10,
 * BR-63 AI side) and the person-typed probe windows behind a human-only READY
 * plan (BR-71), on the in-memory store with the scripted run authority (the
 * S6-B2 harness). The PostgreSQL lane of migration 162 is in
 * `ai-native-s11-b5.db.spec.ts` (skips without TEST_DATABASE_URL).
 *
 * Every dispatch row asserts the authority's create calls per intent: a step
 * of the continuation is one route 12 request with the node's own client
 * intent; a held, stopped or done continuation sends nothing; a stranded
 * intent is never re-submitted. Real waits stay ≤ 50 ms; the manual clock
 * moves lease, approval and token time.
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import { compileProbePlan, PROBE_WINDOW_LIMITS, probeWindowIssues, windowBoundMs, type CompileFacts } from "../src/ai-native/experiments/compiler";
import { continuationOf, nextContinuationNode, type ContinuationFacts } from "../src/ai-native/experiments/continuation.logic";
import { batchAffordances, type BatchAffordanceInput } from "../src/ai-native/experiments/experiments.axis";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import type { CommandRow, CommandStateRow, DispatchAttemptRow } from "../src/ai-native/experiments/experiments.store";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { UnavailableCommandLookup } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { STRANDED_REASON, STRANDED_SWEEP_MAX, strandedCandidate } from "../src/ai-native/experiments/stranded";
import { AI_NATIVE_TOOL_CATALOG, toolsForMode } from "../src/ai-native/gateway/policy";
import { AiNativeActionIdSchema } from "../src/ai-native/session.contract";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, crash, Gate, hold, ProcessStore, ScriptedRunAuthority, throwing } from "./ai-native-faults.scripted-admission";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const WS = "ws_s11b5_a";
const USER = "usr_s11b5_a";
const OTHER = "usr_s11b5_b";
const SESSION = "ses_sbfaaaaaaaaaaaaaaaaa";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_s11b5_imported", alpha_version_id: "av_s11b5_imported_1_0_0" };
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
let keySeq = 0;
const key = () => `s11b5-key-${String(++keySeq).padStart(6, "0")}`;
const req = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: USER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as Cfg;
const TTL_MS = 600_000;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_950_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const W1 = { window_key: "w1", windows: { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") } };
const W2 = { window_key: "w2", windows: { is: interval("2026-04-01T00:00:00Z", "2026-04-15T00:00:00Z"), oos: interval("2026-04-15T00:00:00Z", "2026-04-29T00:00:00Z"),
  holdout: interval("2026-04-29T00:00:00Z", "2026-05-03T00:00:00Z") } };
const W3 = { window_key: "w3", windows: { is: interval("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"), oos: interval("2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"),
  holdout: interval("2026-03-01T00:00:00Z", "2026-03-08T00:00:00Z") } };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const data = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const batchSpec = (): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data, random_seed: 7,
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
const compileFacts = (): CompileFacts => ({ source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null });

class FakeCompiler {
  async facts(): Promise<CompileFacts> {
    return compileFacts();
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const, native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id,
      status: "COMPLETED", readiness: "SEALED" } }));
  }
}

interface World {
  memory: AiNativeExperimentsMemoryStore;
  clock: ManualClock;
  config: Cfg;
  authority: BatchScriptedRunAuthority;
  proc: Proc;
  dead: Proc[];
  crash(): void;
}

function spawn(w: World, config: Cfg = w.config) {
  const store = new ProcessStore(w.memory);
  const compiler = new FakeCompiler();
  const dispatcher = new AiNativeDispatcherService(store, w.clock, config, w.authority);
  const pacing = new AiNativeDispatchPacingService(store, w.clock, config, w.authority);
  const experiments = new AiNativeExperimentsService(store, w.clock, config, compiler as never, null, null, dispatcher, pacing);
  const commands = new AiNativeCommandsService(store, w.clock, dispatcher, new UnavailableCommandLookup(), experiments, pacing, config);
  const reads = new AiNativeCommandReadService(store, w.clock, w.authority, null, config);
  const remaining = new AiNativeDispatchRemainingService(store, w.clock, config, dispatcher, pacing, experiments);
  const controls = new AiNativeExperimentControlsService(store, w.clock, config, experiments);
  const revocations = new AiNativeApprovalRevokeService(store, w.clock, experiments);
  const continuations = new AiNativeBatchContinuationService(store, w.clock, config, experiments);
  return { store, dispatcher, pacing, experiments, commands, reads, remaining, controls, revocations, continuations };
}
type Proc = ReturnType<typeof spawn>;

function world(options: { config?: Partial<Cfg> } = {}): World {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addMember(WS, OTHER);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const w = { memory, clock, config: { ...baseConfig, ...options.config } as Cfg, authority, dead: [] } as unknown as World;
  w.proc = spawn(w);
  w.crash = () => {
    w.proc.store.kill();
    w.dead.push(w.proc);
    w.proc = spawn(w);
  };
  authority.onCrash = () => w.crash();
  return w;
}

async function readyBatch(w: World) {
  const { result } = await w.proc.experiments.create(req(), actor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key(), session_id: SESSION });
  const { plan } = await w.proc.experiments.compile(req(), actor, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  return { experimentId: result.experiment.experiment_id, plan };
}
const nodeOf = (plan: x.AiNativePlanRevision, nodeKey: string) => plan.nodes.find((node) => node.node_key === nodeKey)!;
async function approved(w: World) {
  const { experimentId, plan } = await readyBatch(w);
  const { receipt } = await w.proc.experiments.approve(req(), actor, experimentId, {
    plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
    node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent, idempotency_key: key(),
  } as x.AiNativeApprovalCreateRequest, `req-${key()}`);
  expect(receipt.command).toMatchObject({ node_id: nodeOf(plan, "a.w1").node_id, state: "ADMITTED" });
  return { experimentId, plan, approvalId: receipt.approval.approval_id, aw1: receipt.command.command_id };
}
const continuation = (w: World, experimentId: string, planRevisionId: string, action: "START" | "STOP", seq: number, who = actor) =>
  w.proc.continuations.continuation(who, experimentId, { action, plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key() });
/** One step of the page's driver: route 12 with the continuation id and a key per (continuation, node). */
const step = (w: World, experimentId: string, planRevisionId: string, c: x.AiNativeBatchContinuation, idempotencyKey?: string) =>
  w.proc.remaining.dispatchRemaining(req(), actor, experimentId, { plan_revision_id: planRevisionId, continuation_id: c.continuation_id!,
    idempotency_key: idempotencyKey ?? `continue:${c.continuation_id}:${c.next_node_id ?? "none"}` }, `req-${key()}`);
const runRest = (w: World, experimentId: string, planRevisionId: string) =>
  w.proc.remaining.dispatchRemaining(req(), actor, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, `req-${key()}`);
const detailOf = (w: World, experimentId: string) => w.proc.experiments.get(actor, experimentId);

const states = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const latest = (w: World, commandId: string) => states(w, commandId).at(-1)!;
const seqOf = (w: World, commandId: string) => latest(w, commandId).seq;
const runOfCommand = (w: World, commandId: string) => states(w, commandId).find((row) => row.run_id !== null)?.run_id ?? null;
const commandOfNode = (w: World, nodeId: string) => w.memory.state.commands.find((row) => row.node_id === nodeId) ?? null;
const intentOf = (w: World, commandId: string) => w.memory.state.commands.find((row) => row.command_id === commandId)!.client_intent_id;
const reconcile = (w: World, commandId: string) =>
  w.proc.commands.reconcile(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, `req-${key()}`);
const retry = (w: World, commandId: string) =>
  w.proc.commands.retryDispatch(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, `req-${key()}`);
function complete(w: World, commandId: string): void {
  const run = runOfCommand(w, commandId);
  expect(run).not.toBeNull();
  w.authority.completed.add(run!);
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}
async function settle(w: World): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 2));
  await w.memory.withActor(actor, "read", async () => null);
  await w.proc.dispatcher.drainLate();
}
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(condition()).toBe(true);
}
function holds(root: unknown, users: ReadonlySet<unknown>, depth = 0, seen = new Set<unknown>()): boolean {
  if (users.has(root)) return true;
  if (typeof root !== "object" || root === null || depth > 6 || seen.has(root) || root instanceof ScriptedRunAuthority || root instanceof Date) return false;
  seen.add(root);
  const values = root instanceof Map ? [...root.values(), ...root.keys()] : root instanceof Set ? [...root.values()] : Object.values(root as Record<string, unknown>);
  return values.some((value) => holds(value, users, depth + 1, seen));
}
function expectNoUserKept(w: World): void {
  const users = new Set<unknown>(w.authority.usersSeen());
  for (const proc of [w.proc, ...w.dead]) for (const [name, object] of Object.entries(proc)) expect(holds(object, users), name).toBe(false);
  expect(holds(w.memory.state, users)).toBe(false);
}
/** Zero duplicates: every AI intent has at most one run and at most the creates the row names. */
function expectOneRunPerIntent(w: World): void {
  for (const command of w.memory.state.commands) expect(w.authority.runCount(command.client_intent_id), command.client_intent_id).toBeLessThanOrEqual(1);
  const runs = [...w.authority.intents.values()].map((intent) => intent.runId);
  expect(new Set(runs).size).toBe(runs.length);
}

// ======================================================================== BR-76 continuation

describe("S11-B5 · BR-76 consented continuation of a finite approved batch", () => {
  it("START → each step without a click dispatches the next approved node only, pacing defers, DONE after the last; one run per intent", async () => {
    const w = world();
    const { experimentId, plan, approvalId, aw1 } = await approved(w);
    expect((await detailOf(w, experimentId)).continuation).toEqual({ continuation_id: null, experiment_id: experimentId, approval_id: null, plan_revision_id: null, seq: 0,
      state: "NONE", reason_code: null, next_node_id: null, started_at_utc_ms: null, stopped_at_utc_ms: null });
    const started = await continuation(w, experimentId, plan.plan_revision_id, "START", 0);
    expect(started.receipt).toMatchObject({ schema_version: "ai_native.batch_continuation.v1", replayed: false,
      continuation: { approval_id: approvalId, plan_revision_id: plan.plan_revision_id, seq: 1, state: "ACTIVE", next_node_id: nodeOf(plan, "b.w1").node_id } });
    openApiValidator(DOCUMENT, "AiNativeBatchContinuationReceipt").assert(started.receipt);
    // a.w1 is still running: the step defers (pacing), nothing is written, the continuation stays ACTIVE.
    let c = started.receipt.continuation;
    const rows = JSON.stringify(w.memory.state);
    expect((await rejection(step(w, experimentId, plan.plan_revision_id, c))).code).toBe("DISPATCH_PACING_ACTIVE");
    expect(JSON.stringify(w.memory.state)).toBe(rows);
    expect((await detailOf(w, experimentId)).continuation?.state).toBe("ACTIVE");
    let previous = aw1;
    for (const nodeKey of ["b.w1", "b.w2", "b.w3"]) {
      complete(w, previous);
      expect(c.next_node_id).toBe(nodeOf(plan, nodeKey).node_id);
      const { result } = await step(w, experimentId, plan.plan_revision_id, c);
      expect(result.command).toMatchObject({ node_id: nodeOf(plan, nodeKey).node_id, state: "ADMITTED" });
      openApiValidator(DOCUMENT, "AiNativeDispatchRemainingResult").assert(result);
      expect(w.authority.creates(intentOf(w, result.command.command_id))).toHaveLength(1);
      c = result.continuation!;
      previous = result.command.command_id;
    }
    expect(c).toMatchObject({ state: "DONE", reason_code: "NOTHING_REMAINING", next_node_id: null });
    expect(w.memory.state.audit.filter((row) => row.reason_code === "CONTINUATION_STEP")).toHaveLength(3);
    const done = await rejection(step(w, experimentId, plan.plan_revision_id, c, key()));
    expect([done.code, done.status, (commandsErrorDetails(done)?.continuation as x.AiNativeBatchContinuation).state]).toEqual(["CONTROL_NOT_APPLICABLE", 409, "DONE"]);
    expect(w.memory.state.commands).toHaveLength(4);
    expect(w.memory.state.continuations).toHaveLength(1);
    const detail = await detailOf(w, experimentId);
    openApiValidator(DOCUMENT, "AiNativeExperimentDetail").assert(detail);
    expect(detail.continuation).toMatchObject({ state: "DONE" });
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("a double tick with the same key replays the first step; a second key while the run is active defers; never a second create", async () => {
    const w = world();
    const { experimentId, plan, aw1 } = await approved(w);
    const c = (await continuation(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    complete(w, aw1);
    const [first, second] = await Promise.allSettled([step(w, experimentId, plan.plan_revision_id, c), step(w, experimentId, plan.plan_revision_id, c)]);
    const answers = [first, second].filter((item) => item.status === "fulfilled").map((item) => (item as PromiseFulfilledResult<Awaited<ReturnType<typeof step>>>).value);
    expect(answers.length).toBeGreaterThanOrEqual(1);
    const bw1 = commandOfNode(w, nodeOf(plan, "b.w1").node_id)!;
    for (const answer of answers) expect(answer.result.command.command_id).toBe(bw1.command_id);
    const replay = await step(w, experimentId, plan.plan_revision_id, c);
    expect([replay.replayed, replay.result.command.command_id]).toEqual([true, bw1.command_id]);
    expect((await rejection(step(w, experimentId, plan.plan_revision_id, (await detailOf(w, experimentId)).continuation!))).code).toBe("DISPATCH_PACING_ACTIVE");
    expect([w.authority.creates(intentOf(w, bw1.command_id)).length, w.memory.state.commands.length]).toEqual([1, 2]);
    expectOneRunPerIntent(w);
  });

  it("route gates: the expected seq, the head named, a probe or unapproved plan, the approving person only, START twice, STOP of none; a refusal writes nothing", async () => {
    const w = world();
    const { experimentId, plan } = await readyBatch(w);
    const unapproved = await rejection(continuation(w, experimentId, plan.plan_revision_id, "START", 0));
    expect(unapproved.code).toBe("CONTROL_NOT_APPLICABLE");
    const { receipt } = await w.proc.experiments.approve(req(), actor, experimentId, { plan_revision_id: plan.plan_revision_id,
      execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent,
      idempotency_key: key() } as x.AiNativeApprovalCreateRequest, `req-${key()}`);
    expect(receipt.command.state).toBe("ADMITTED");
    const rows = JSON.stringify(w.memory.state);
    const seq = await rejection(continuation(w, experimentId, plan.plan_revision_id, "START", 3));
    expect([seq.code, commandsErrorDetails(seq)]).toEqual(["CONTROL_SEQ_CONFLICT", { current_control_seq: 0 }]);
    const head = await rejection(continuation(w, experimentId, "pl_aaaaaaaaaaaaaaaaaaaa", "START", 0));
    expect(head.code).toBe("PLAN_SUPERSEDED");
    const stopNone = await rejection(continuation(w, experimentId, plan.plan_revision_id, "STOP", 0));
    expect([stopNone.code, (commandsErrorDetails(stopNone)?.continuation as x.AiNativeBatchContinuation).state]).toEqual(["CONTROL_NOT_APPLICABLE", "NONE"]);
    const other = await rejection(continuation(w, experimentId, plan.plan_revision_id, "START", 0, { actorUserId: OTHER, workspaceId: WS }));
    expect(other.status).toBe(403);
    expect(JSON.stringify(w.memory.state)).toBe(rows);
    const startKey = "s11b5-gates-start-0001";
    const started = await w.proc.continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: plan.plan_revision_id,
      expected_continuation_seq: 0, idempotency_key: startKey });
    const twice = await rejection(continuation(w, experimentId, plan.plan_revision_id, "START", 1));
    expect([twice.code, (commandsErrorDetails(twice)?.continuation as x.AiNativeBatchContinuation).state]).toEqual(["CONTROL_NOT_APPLICABLE", "ACTIVE"]);
    // Idempotent replay of the same START; another body under the key is a conflict.
    const again = await w.proc.continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: plan.plan_revision_id, expected_continuation_seq: 0,
      idempotency_key: startKey });
    expect(again.replayed).toBe(true);
    expect(again.receipt.continuation.continuation_id).toBe(started.receipt.continuation.continuation_id);
    const conflict = await rejection(w.proc.continuations.continuation(actor, experimentId, { action: "STOP", plan_revision_id: plan.plan_revision_id,
      expected_continuation_seq: 1, idempotency_key: startKey }));
    expect(conflict.code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    expect(w.memory.state.continuations).toHaveLength(1);
  });

  it("STOP by the person: STOPPED USER_STOPPED, a step sends nothing, a new START takes the next seq", async () => {
    const w = world();
    const { experimentId, plan, aw1 } = await approved(w);
    const c = (await continuation(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    const stopped = await continuation(w, experimentId, plan.plan_revision_id, "STOP", 1);
    expect(stopped.receipt.continuation).toMatchObject({ seq: 2, state: "STOPPED", reason_code: "USER_STOPPED" });
    complete(w, aw1);
    const refused = await rejection(step(w, experimentId, plan.plan_revision_id, c));
    expect([refused.code, (commandsErrorDetails(refused)?.continuation as x.AiNativeBatchContinuation).reason_code]).toEqual(["CONTROL_NOT_APPLICABLE", "USER_STOPPED"]);
    expect(w.memory.state.commands).toHaveLength(1);
    const restarted = (await continuation(w, experimentId, plan.plan_revision_id, "START", 2)).receipt.continuation;
    expect(restarted).toMatchObject({ seq: 3, state: "ACTIVE" });
    expect(restarted.continuation_id).not.toBe(c.continuation_id);
    // The old continuation id no longer steps; the new one does.
    expect((await rejection(step(w, experimentId, plan.plan_revision_id, c, key()))).code).toBe("CONTROL_NOT_APPLICABLE");
    expect((await step(w, experimentId, plan.plan_revision_id, restarted)).result.command.state).toBe("ADMITTED");
  });

  it("stops typed on a steer (PLAN_SUPERSEDED), on expiry and on revoke; a step then sends nothing", async () => {
    for (const change of ["steer", "expiry", "revoke"] as const) {
      const w = world();
      const { experimentId, plan, approvalId, aw1 } = await approved(w);
      const c = (await continuation(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
      complete(w, aw1);
      if (change === "steer") await w.proc.experiments.remainingPlan(actor, experimentId, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key() });
      if (change === "expiry") w.clock.t += 1_800_001;
      if (change === "revoke") await w.proc.revocations.revoke(actor, approvalId, { idempotency_key: key() });
      const reason = { steer: "PLAN_SUPERSEDED", expiry: "APPROVAL_EXPIRED", revoke: "APPROVAL_REVOKED" }[change];
      expect((await detailOf(w, experimentId)).continuation, change).toMatchObject({ state: "STOPPED", reason_code: reason });
      const refused = await rejection(step(w, experimentId, plan.plan_revision_id, c));
      expect([refused.code, refused.status], change).toEqual([reason, 409]);
      expect(w.memory.state.commands, change).toHaveLength(1);
    }
  });

  it("a pause stops it for good (sticky after resume); only a new START continues", async () => {
    const w = world();
    const { experimentId, plan, aw1 } = await approved(w);
    const c = (await continuation(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    expect((await detailOf(w, experimentId)).continuation).toMatchObject({ state: "STOPPED", reason_code: "DISPATCH_PAUSED" });
    const paused = await rejection(continuation(w, experimentId, plan.plan_revision_id, "START", 1));
    expect(paused.code).toBe("DISPATCH_PAUSED");
    w.clock.t += 1;
    await w.proc.controls.control(actor, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() });
    complete(w, aw1);
    expect((await detailOf(w, experimentId)).continuation).toMatchObject({ state: "STOPPED", reason_code: "DISPATCH_PAUSED" });
    expect((await rejection(step(w, experimentId, plan.plan_revision_id, c))).code).toBe("CONTROL_NOT_APPLICABLE");
    const again = (await continuation(w, experimentId, plan.plan_revision_id, "START", 1)).receipt.continuation;
    expect((await step(w, experimentId, plan.plan_revision_id, again)).result.command.state).toBe("ADMITTED");
  });

  it("a node that fails before admission stops it for review (NODE_NEEDS_REVIEW); nothing else is sent", async () => {
    const w = world();
    const { experimentId, plan, aw1 } = await approved(w);
    const c = (await continuation(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    complete(w, aw1);
    w.authority.preflightScript({ kind: "REFUSED", status: 400, code: "RESEARCH_PREFLIGHT_INVALID" });
    const { result } = await step(w, experimentId, plan.plan_revision_id, c);
    expect(result.command).toMatchObject({ node_id: nodeOf(plan, "b.w1").node_id, state: "FAILED_BEFORE_ADMISSION" });
    expect(result.continuation).toMatchObject({ state: "STOPPED", reason_code: "NODE_NEEDS_REVIEW" });
    expect((await rejection(step(w, experimentId, plan.plan_revision_id, result.continuation!, key()))).code).toBe("CONTROL_NOT_APPLICABLE");
    expect(w.authority.creates().length).toBe(1);
  });

  it("HELD on OUTCOME_UNKNOWN: never dispatches the next node before reconcile; resumes once reconcile links the run", async () => {
    const w = world();
    const { experimentId, plan, aw1 } = await approved(w);
    const c = (await continuation(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    complete(w, aw1);
    w.authority.script({ claim: "FAIL" });
    const { result } = await step(w, experimentId, plan.plan_revision_id, c);
    const bw1 = result.command.command_id;
    expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN" });
    expect(result.continuation).toMatchObject({ state: "HELD", reason_code: "RECONCILE_REQUIRED", next_node_id: nodeOf(plan, "b.w2").node_id });
    const held = await rejection(step(w, experimentId, plan.plan_revision_id, result.continuation!));
    expect([held.code, (commandsErrorDetails(held)?.continuation as x.AiNativeBatchContinuation).state]).toEqual(["CONTROL_NOT_APPLICABLE", "HELD"]);
    expect(commandOfNode(w, nodeOf(plan, "b.w2").node_id)).toBeNull();
    // The stop affordance stays on while HELD; START stays off (already continuing).
    const rec = await reconcile(w, bw1);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND" });
    const resumed = (await detailOf(w, experimentId)).continuation!;
    expect(resumed).toMatchObject({ state: "ACTIVE", next_node_id: nodeOf(plan, "b.w2").node_id });
    complete(w, bw1);
    expect((await step(w, experimentId, plan.plan_revision_id, resumed)).result.command).toMatchObject({ node_id: nodeOf(plan, "b.w2").node_id, state: "ADMITTED" });
    expect(w.authority.creates(intentOf(w, bw1))).toHaveLength(2);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("flags: START refuses while an upstream dependency flag is off; the batch flag off keeps the detail without a continuation", async () => {
    const w = world();
    const { experimentId, plan } = await approved(w);
    w.proc = spawn(w, { ...w.config, FEATURE_RESEARCH_PROGRESS: "false" });
    const missing = await rejection(continuation(w, experimentId, plan.plan_revision_id, "START", 0));
    expect(missing.code).toBe("DISPATCH_DEPENDENCY_REQUIRED");
    w.proc = spawn(w);
    await continuation(w, experimentId, plan.plan_revision_id, "START", 0);
    w.proc = spawn(w, { ...w.config, FEATURE_AI_NATIVE_BATCH: "false" });
    expect(Object.keys(await detailOf(w, experimentId))).not.toContain("continuation");
  });
});

describe("S11-B5 · BR-76 continuation rules and affordances (pure)", () => {
  const [N1, N2, N9] = ["nod_aaaaaaaaaaaaaaaaaaaa", "nod_bbbbbbbbbbbbbbbbbbbb", "nod_zzzzzzzzzzzzzzzzzzzz"];
  const start = { continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS, experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", approval_id: "apv_aaaaaaaaaaaaaaaaaaaa",
    plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", seq: 1, action: "START" as const, reason_code: null, actor_user_id: USER, at_utc_ms: 1_000 };
  const view = (nodeId: string, command: { state: string; updated_at_utc_ms: number } | null, state = command ? "DISPATCHED" : "READY") =>
    ({ node_id: nodeId, disposition: "EXECUTE", state, command }) as unknown as x.AiNativeNodeView;
  const facts = (over: Partial<ContinuationFacts> = {}): ContinuationFacts => ({
    experimentId: start.experiment_id, rows: [start], headPlanRevisionId: start.plan_revision_id,
    headApproval: { approval_id: start.approval_id, expires_at_utc_ms: 10_000, node_ids: [N1, N2] }, revokedAtUtcMs: null, controls: [],
    views: [view(N1, { state: "ADMITTED", updated_at_utc_ms: 1_100 }), view(N2, null)], runBudget: { reserved: 1, charged: 1, limit: 8 }, nowUtcMs: 2_000, ...over,
  });

  it("orders the rules: supersede, revoke, expiry, pause, review, budget, held, done, active", () => {
    expect(continuationOf(facts({ rows: [] })).state).toBe("NONE");
    expect(continuationOf(facts())).toMatchObject({ state: "ACTIVE", next_node_id: N2, started_at_utc_ms: 1_000 });
    expect(continuationOf(facts({ headPlanRevisionId: "pl_bbbbbbbbbbbbbbbbbbbb" })).reason_code).toBe("PLAN_SUPERSEDED");
    expect(continuationOf(facts({ revokedAtUtcMs: 1_500 })).reason_code).toBe("APPROVAL_REVOKED");
    expect(continuationOf(facts({ nowUtcMs: 10_000 })).reason_code).toBe("APPROVAL_EXPIRED");
    expect(continuationOf(facts({ controls: [{ seq: 2, control: "RESUME_DISPATCH", at_utc_ms: 1_600 }, { seq: 1, control: "PAUSE_DISPATCH", at_utc_ms: 1_500 }] })).reason_code)
      .toBe("DISPATCH_PAUSED");
    // A pause before the START that was resumed does not stop it.
    expect(continuationOf(facts({ controls: [{ seq: 2, control: "RESUME_DISPATCH", at_utc_ms: 900 }, { seq: 1, control: "PAUSE_DISPATCH", at_utc_ms: 800 }] })).state).toBe("ACTIVE");
    expect(continuationOf(facts({ views: [view(N1, { state: "RUN_LINK_MISMATCH", updated_at_utc_ms: 1_200 }), view(N2, null)] })).reason_code).toBe("NODE_NEEDS_REVIEW");
    // A failure settled before the START (the person started it after reading it) does not stop it.
    expect(continuationOf(facts({ views: [view(N1, { state: "FAILED_BEFORE_ADMISSION", updated_at_utc_ms: 900 }), view(N2, null)] })).state).toBe("ACTIVE");
    expect(continuationOf(facts({ runBudget: { reserved: 5, charged: 4, limit: 8 } })).reason_code).toBe("RUN_BUDGET_EXHAUSTED");
    expect(continuationOf(facts({ views: [view(N1, { state: "OUTCOME_UNKNOWN", updated_at_utc_ms: 1_100 }), view(N2, null)] }))).toMatchObject({ state: "HELD",
      reason_code: "RECONCILE_REQUIRED", next_node_id: N2 });
    expect(continuationOf(facts({ views: [view(N1, { state: "WAITING_RESOURCE", updated_at_utc_ms: 1_100 }), view(N2, null)] })).reason_code).toBe("NODE_WAITING_RESOURCE");
    expect(continuationOf(facts({ views: [view(N1, { state: "ADMITTED", updated_at_utc_ms: 1_100 }), view(N2, { state: "ADMITTED", updated_at_utc_ms: 1_300 })] })))
      .toMatchObject({ state: "DONE", reason_code: "NOTHING_REMAINING" });
    const stop = { ...start, continuation_id: "bcn_bbbbbbbbbbbbbbbbbbbb", seq: 2, action: "STOP" as const, reason_code: "USER_STOPPED", at_utc_ms: 1_700 };
    expect(continuationOf(facts({ rows: [stop, start] }))).toMatchObject({ state: "STOPPED", reason_code: "USER_STOPPED", started_at_utc_ms: 1_000, stopped_at_utc_ms: 1_700 });
    // A node outside the approval (or not EXECUTE) is never the next one.
    expect(nextContinuationNode([view(N9, null), view(N2, null)], [N2])?.node_id).toBe(N2);
    for (const item of [facts(), facts({ rows: [] }), facts({ revokedAtUtcMs: 1_500 })]) expect(x.AiNativeBatchContinuationSchema.safeParse(continuationOf(item)).success).toBe(true);
  });

  const input = (over: Partial<BatchAffordanceInput> = {}): BatchAffordanceInput => ({
    contextRevision: 4, dispatchEnabled: true, cancelEnabled: false, runtime: "REAL", experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa",
    head: { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", compilation_status: "READY_TO_APPROVE" }, approval: "VALID", approvalId: "apv_aaaaaaaaaaaaaaaaaaaa",
    approvedByReader: true, paused: false, candidates: 3, dispatchable: 3, inFlight: false, runBudget: { reserved: 3, charged: 1, limit: 8 }, selectedCommand: null,
    continuation: { state: "NONE", reason_code: null, seq: 0, approval_id: null }, ...over,
  } as BatchAffordanceInput);
  const row = (rows: ReturnType<typeof batchAffordances>, id: string) => rows.find((item) => item.action_id === id);

  it("publishes start / stop with typed reasons, only when the continuation is read (batch flag on)", () => {
    expect(row(batchAffordances(input({ continuation: undefined })), "experiments.start_continuation")).toBeUndefined();
    const on = batchAffordances(input());
    expect(row(on, "experiments.start_continuation")).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE", approval_requirement: "CONFIRMATION",
      effect_class: "APPROVE_DISPATCH", target_ref: "pl_aaaaaaaaaaaaaaaaaaaa", cost_summary: expect.stringMatching(/^the 3 approved node\(s\) left run one at a time/) });
    expect(row(on, "experiments.stop_continuation")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "the batch is not continuing" });
    const cases: Array<[Partial<BatchAffordanceInput>, string]> = [
      [{ dispatchEnabled: false }, "AI_NATIVE_REASON_FLAG_OFF"], [{ approval: "EXPIRED" }, "AI_NATIVE_REASON_APPROVAL_EXPIRED"],
      [{ approval: "NONE", approvalId: null } /* F34 */, "AI_NATIVE_REASON_NOT_IN_PHASE"],
      [{ approval: "REVOKED" }, "AI_NATIVE_REASON_APPROVAL_REVOKED"], [{ paused: true }, "AI_NATIVE_REASON_DISPATCH_PAUSED"],
      [{ approvedByReader: false }, "AI_NATIVE_REASON_PERMISSION"], [{ dispatchable: 0 }, "AI_NATIVE_REASON_NOTHING_REMAINING"],
      [{ runBudget: { reserved: 6, charged: 3, limit: 8 } }, "AI_NATIVE_REASON_RUN_BUDGET_EXHAUSTED"],
      [{ continuation: { state: "HELD", reason_code: "RECONCILE_REQUIRED", seq: 1, approval_id: "apv_aaaaaaaaaaaaaaaaaaaa" } }, "AI_NATIVE_REASON_NOT_IN_PHASE"],
    ];
    for (const [over, reason] of cases) expect(row(batchAffordances(input(over)), "experiments.start_continuation"), reason).toMatchObject({ enabled: false, reason_code: reason });
    const running = batchAffordances(input({ continuation: { state: "ACTIVE", reason_code: null, seq: 1, approval_id: "apv_aaaaaaaaaaaaaaaaaaaa" } }));
    expect(row(running, "experiments.stop_continuation")).toMatchObject({ enabled: true, effect_class: "TASK_CONTROL", approval_requirement: "NONE" });
    expect(row(running, "experiments.start_continuation")?.reason_detail).toBe("already continuing · ACTIVE");
    for (const id of ["experiments.start_continuation", "experiments.stop_continuation"]) expect(AiNativeActionIdSchema.safeParse(id).success, id).toBe(true);
  });

  it("is never a model tool: the gateway catalog and every mode leave both actions out", () => {
    const names = AI_NATIVE_TOOL_CATALOG.map((tool) => tool.name as string);
    for (const mode of ["ASK", "BUILD"] as const) names.push(...toolsForMode(mode).map((tool) => tool.name as string));
    expect(names.filter((name) => name.includes("continuation"))).toEqual([]);
  });

  it("contract: the request is strict and bounded; the step key field is optional on route 12", () => {
    const body = { action: "START", plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", expected_continuation_seq: 0, idempotency_key: "s11b5-contract-0001" };
    expect(x.AiNativeExperimentContinuationV1RequestSchema.safeParse(body).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeBatchContinuationRequest").assert(body);
    for (const bad of [{ ...body, action: "RESUME" }, { ...body, expected_continuation_seq: -1 }, { ...body, continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa" }, { ...body, node_ids: [] }]) {
      expect(x.AiNativeExperimentContinuationV1RequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      expect(openApiValidator(DOCUMENT, "AiNativeBatchContinuationRequest").check(bad), JSON.stringify(bad)).toBe(false);
    }
    const step12 = { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", idempotency_key: "s11b5-contract-0002" };
    expect(x.AiNativeExperimentDispatchRemainingV1RequestSchema.safeParse(step12).success).toBe(true);
    expect(x.AiNativeExperimentDispatchRemainingV1RequestSchema.safeParse({ ...step12, continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa" }).success).toBe(true);
    expect(x.AiNativeExperimentDispatchRemainingV1RequestSchema.safeParse({ ...step12, continuation_id: "bcn_AAAA" }).success).toBe(false);
  });
});

// ======================================================================== F8-10 stranded sweep (CA-13)

describe("S11-B5 · F8-10 stranded intents past the preflight window (CA-13 fault rows)", () => {
  async function secondNode(w: World) {
    const { experimentId, plan, aw1 } = await approved(w);
    complete(w, aw1);
    return { experimentId, plan, bw1: nodeOf(plan, "b.w1").node_id };
  }
  /** After the window: the command read stores the stranded row once; reconcile never re-submits; retry is refused. */
  async function expectStranded(w: World, commandId: string, experimentId: string) {
    const intent = intentOf(w, commandId);
    const creates = w.authority.creates(intent).length;
    w.clock.t += TTL_MS + 60_001;
    const read = await w.proc.reads.read(req(), actor, commandId);
    expect(read).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: STRANDED_REASON, retry_class: "RECONCILE_FIRST" });
    const rows = states(w, commandId).length;
    await w.proc.reads.read(req(), actor, commandId);
    await detailOf(w, experimentId);
    expect(states(w, commandId)).toHaveLength(rows);
    expect(states(w, commandId).filter((row) => row.reason_code === STRANDED_REASON)).toHaveLength(1);
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14", created_on_reconcile: false });
    // Retry is refused (pacing counts the unknown command active first; the state alone is never retryable): nothing is sent.
    expect(["DISPATCH_PACING_ACTIVE", "COMMAND_NOT_RETRYABLE"]).toContain((await rejection(retry(w, commandId))).code);
    expect(w.authority.creates(intent)).toHaveLength(creates);
    expectNoUserKept(w);
  }

  it("503 TRANSPORT_UNKNOWN (intent durable, never claimed): fresh window reads plain OUTCOME_UNKNOWN; past it the stranded row is stored once", async () => {
    const w = world();
    const { experimentId, plan, bw1 } = await secondNode(w);
    w.authority.script({ claim: "FAIL" });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command).toMatchObject({ node_id: bw1, state: "OUTCOME_UNKNOWN" });
    w.clock.t += TTL_MS - 1_000;
    expect((await w.proc.reads.read(req(), actor, result.command.command_id)).reason_code).not.toBe(STRANDED_REASON);
    w.clock.t -= TTL_MS - 1_000;
    await expectStranded(w, result.command.command_id, experimentId);
    expect(w.authority.strandedIntents()).toHaveLength(1);
  });

  it("502 UPSTREAM_REJECTED after the commit → stranded past the window, the run never re-created", async () => {
    const w = world();
    const { experimentId, plan } = await secondNode(w);
    w.authority.script({ afterCommitBeforeReply: throwing(502, "RESEARCH_RUN_UPSTREAM_REJECTED") });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command.state).toBe("OUTCOME_UNKNOWN");
    await expectStranded(w, result.command.command_id, experimentId);
    expect(w.authority.runCount(intentOf(w, result.command.command_id))).toBe(1);
  });

  it("crash in D4 before the commit → DISPATCHING → lease expiry and window → stranded, no create on reconcile", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    w.authority.script({ beforeCommit: crash() });
    void runRest(w, experimentId, plan.plan_revision_id);
    await until(() => w.dead.length === 1);
    const commandId = commandOfNode(w, bw1)!.command_id;
    expect(latest(w, commandId).state).toBe("DISPATCHING");
    await expectStranded(w, commandId, experimentId);
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(0);
  });

  it("timeout after the commit → stranded past the window; the original dispatcher's late answer (same token) still links the run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 50 } });
    const { experimentId, plan } = await secondNode(w);
    const gate = new Gate();
    w.authority.preflightScript({ kind: "OK", advanceClockMs: 30 });
    w.authority.script({ afterCommitBeforeReply: hold(gate) });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    const commandId = result.command.command_id;
    expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT" });
    w.clock.t += TTL_MS + 60_001;
    expect((await w.proc.reads.read(req(), actor, commandId)).reason_code).toBe(STRANDED_REASON);
    const token = w.memory.state.commands.find((row) => row.command_id === commandId)!.fencing_token;
    gate.open();
    await settle(w);
    expect(w.memory.state.commands.find((row) => row.command_id === commandId)!.fencing_token).toBe(token);
    expect(latest(w, commandId)).toMatchObject({ state: "ADMITTED", run_id: w.authority.runOf(intentOf(w, commandId)) });
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(1);
    expectOneRunPerIntent(w);
  });

  it("double click on Run the rest during a fault: one command, one create; a held lease is never swept", async () => {
    const w = world();
    const { experimentId, plan, bw1 } = await secondNode(w);
    w.authority.script({ claim: "FAIL" });
    const both = await Promise.allSettled([runRest(w, experimentId, plan.plan_revision_id), runRest(w, experimentId, plan.plan_revision_id)]);
    expect(both.filter((item) => item.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const item of both) if (item.status === "rejected") expect((item.reason as AiNativeError).code).toBe("DISPATCH_PACING_ACTIVE");
    const commandId = commandOfNode(w, bw1)!.command_id;
    expect([w.memory.state.commands.length, w.authority.creates(intentOf(w, commandId)).length]).toEqual([2, 1]);
    await expectStranded(w, commandId, experimentId);
  });

  it("strandedCandidate (pure): only OUTCOME_UNKNOWN / expired DISPATCHING, a sent attempt at least one TTL old, no live lease; bounded batch size", () => {
    const now = 5_000_000;
    const command = { command_id: "cmd_a", lease_owner: null, lease_expires_at_utc_ms: null } as unknown as CommandRow;
    const state = (stateName: string, reason: string | null = null) => ({ state: stateName, reason_code: reason, seq: 3 }) as unknown as CommandStateRow;
    const sent = [{ ordinal: 1, sent_at_utc_ms: now - TTL_MS }] as unknown as DispatchAttemptRow[];
    expect(strandedCandidate(command, state("OUTCOME_UNKNOWN", "TRANSPORT_UNKNOWN"), sent, now, TTL_MS)).toBe(true);
    expect(strandedCandidate(command, state("DISPATCHING"), sent, now, TTL_MS)).toBe(true);
    expect(strandedCandidate(command, state("OUTCOME_UNKNOWN", STRANDED_REASON), sent, now, TTL_MS)).toBe(false);
    expect(strandedCandidate(command, state("OUTCOME_UNKNOWN"), [{ ordinal: 1, sent_at_utc_ms: now - TTL_MS + 1 }] as never, now, TTL_MS)).toBe(false);
    expect(strandedCandidate(command, state("OUTCOME_UNKNOWN"), [{ ordinal: 1, sent_at_utc_ms: null }] as never, now, TTL_MS)).toBe(false);
    expect(strandedCandidate({ ...command, lease_owner: "reconcile:x", lease_expires_at_utc_ms: now + 1 }, state("OUTCOME_UNKNOWN"), sent, now, TTL_MS)).toBe(false);
    for (const other of ["READY", "ADMITTED", "WAITING_RESOURCE", "FAILED_BEFORE_ADMISSION"]) expect(strandedCandidate(command, state(other), sent, now, TTL_MS), other).toBe(false);
    expect(STRANDED_SWEEP_MAX).toBe(16);
  });
});

// ======================================================================== BR-71 human-only READY

describe("S11-B5 · BR-71 person-typed probe windows and a human-only READY plan", () => {
  const windows = { is: interval("2026-06-01", "2026-06-08"), oos: interval("2026-06-08", "2026-06-15"), holdout: interval("2026-06-15", "2026-06-17") };
  const probe = (over: Partial<x.AiNativeProbeSpecInput> = {}) => x.AiNativeProbeSpecSchema.parse({ source, data, windows, pins: { rsi_length: 14 }, random_seed: 7,
    baseline_run_id: null, ...over });
  const compile = (spec: x.AiNativeProbeSpec) => compileProbePlan({ experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa", planRevisionId: "pl_aaaaaaaaaaaaaaaaaaaa", spec, facts: compileFacts() });

  it("window bounds: an ISO date or a date-time with a zone; the calendar is checked", () => {
    expect(windowBoundMs("2026-06-01")).toBe(Date.UTC(2026, 5, 1));
    expect(windowBoundMs("2026-06-01T00:00:00Z")).toBe(Date.UTC(2026, 5, 1));
    expect(windowBoundMs("2026-06-01T07:00:00+07:00")).toBe(Date.UTC(2026, 5, 1));
    for (const bad of ["2026-06-01T00:00:00", "2026-02-30", "2026-6-1", "01/06/2026", "2026-06-01 00:00Z", "", "2026-13-01"]) expect(windowBoundMs(bad), bad).toBeNull();
  });

  it("typed issues: format, empty, order and span; the requested spec is built only from valid windows", () => {
    const cases: Array<[x.AiNativeProbeSpec["windows"], string[]]> = [
      [{ ...windows, is: interval("2026-06-01T00:00:00", "2026-06-08") }, ["windows.is.start:PROBE_WINDOW_FORMAT_INVALID"]],
      [{ ...windows, oos: interval("2026-06-15", "2026-06-15") }, ["windows.oos:PROBE_WINDOW_EMPTY"]],
      [{ ...windows, oos: interval("2026-06-07", "2026-06-15") }, ["windows.oos.start:PROBE_WINDOWS_ORDER_INVALID"]],
      [{ ...windows, holdout: interval("2026-06-14", "2026-06-17") }, ["windows.holdout.start:PROBE_WINDOWS_ORDER_INVALID"]],
      [{ is: interval("1970-01-01", "2026-06-08"), oos: windows.oos, holdout: interval("2026-06-15", "2026-06-17") }, ["windows:PROBE_WINDOWS_SPAN_EXCEEDED"]],
    ];
    for (const [value, expected] of cases) {
      const issues = probeWindowIssues(value).map((item) => `${item.field_path.join(".")}:${item.reason_code}`);
      expect(issues, JSON.stringify(value)).toEqual(expected);
      const plan = compile(probe({ windows: value }));
      expect(plan.compilation_status, expected[0]).toBe("INCOMPLETE");
      expect(plan.missing.map((item) => item.reason_code)).toEqual(expect.arrayContaining(expected.map((item) => item.split(":")[1])));
      expect(plan.requested_spec).toBeNull();
    }
    expect(PROBE_WINDOW_LIMITS.spanMaxDays).toBe(18_300);
    expect(probeWindowIssues(null)).toEqual([]);
  });

  it("a person's windows, pins and seed reach READY_TO_APPROVE through the compile route alone (no model, no draft)", async () => {
    const w = world();
    const { result } = await w.proc.experiments.create(req(), actor, { question: "Does RSI 14 hold on June 2026?", idempotency_key: key(), session_id: SESSION });
    const experimentId = result.experiment.experiment_id;
    const draft = await w.proc.experiments.compile(req(), actor, experimentId, { expected_head_plan_revision_id: null,
      spec: { source, data, windows: null, pins: {}, random_seed: null, baseline_run_id: null }, idempotency_key: key() });
    expect(draft.plan.compilation_status).toBe("INCOMPLETE");
    const bad = await w.proc.experiments.compile(req(), actor, experimentId, { expected_head_plan_revision_id: draft.plan.plan_revision_id,
      spec: { source, data, windows: { ...windows, oos: interval("2026-06-07", "2026-06-15") }, pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: null },
      idempotency_key: key() });
    expect(bad.plan.missing).toEqual([{ field_path: ["windows", "oos", "start"], reason_code: "PROBE_WINDOWS_ORDER_INVALID" }]);
    const ready = await w.proc.experiments.compile(req(), actor, experimentId, { expected_head_plan_revision_id: bad.plan.plan_revision_id,
      spec: { source, data, windows, pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: null }, idempotency_key: key() });
    expect(ready.plan.compilation_status).toBe("READY_TO_APPROVE");
    expect(ready.plan.nodes[0]!.requested_spec).toMatchObject({ windows, random_seed: 7 });
    expect(w.memory.state.approvals).toHaveLength(0);
    expect(w.authority.creates()).toHaveLength(0);
  });
});
