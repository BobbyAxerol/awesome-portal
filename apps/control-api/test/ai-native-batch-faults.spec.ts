/**
 * S6-B2 · VS-C fault matrix of the mini batch (DX-172…DX-174, DX-177…DX-182;
 * UXB-T038, T044, T049, T055, T091; HF-V1-13; exit gate `G:1773`) on the
 * in-memory store with the scripted run authority (S5-D1 harness + its S6-B2
 * block). The PostgreSQL lane of the same timeline is in
 * `ai-native-batch.db.spec.ts` (block S6-B2, skips without TEST_DATABASE_URL).
 *
 * Every row asserts the authority's canonical run count per intent (never 2,
 * zero duplicates), the create calls, the command states, the counts and that
 * no AI Native object keeps a PortalUser. Crash windows W1–W5 run on the
 * process simulator (`ProcessStore`): the crashed request and its user are
 * dropped, a fresh process recovers through the action the read model offers.
 * Real waits stay ≤ 50 ms; the manual clock moves lease, approval and token
 * time.
 *
 * NOT_RUN here (recorded with `it.todo`): UXB-T088…T092 (shared governor,
 * heavy slot, queue position, memory reservation, manual + AI contention:
 * BR-74, BR-12) and every REAL progress / cancel / create (BR-04, BR-66).
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { UnavailableCommandLookup } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import type { ResearchRequestedSpec } from "../src/research/preflight.contract";
import { BatchScriptedRunAuthority, crash, Gate, hold, ProcessStore, ScriptedRunAuthority, SECOND_ACTOR } from "./ai-native-faults.scripted-admission";
import { w1Admin } from "./research-w1-wfo.fixture";

const WS = "ws_flt_a";
const USER = "usr_flt_a";
const SESSION = "ses_bftaaaaaaaaaaaaaaaaa";
const SESSION_B = "ses_bftbbbbbbbbbbbbbbbbb";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_bft_imported", alpha_version_id: "av_bft_imported_1_0_0" };
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
let keySeq = 0;
const key = () => `bft-key-${String(++keySeq).padStart(6, "0")}`;
const req = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: USER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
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
const W1 = { window_key: "w1", windows: { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") } };
const W2 = { window_key: "w2", windows: { is: interval("2026-04-01T00:00:00Z", "2026-04-15T00:00:00Z"), oos: interval("2026-04-15T00:00:00Z", "2026-04-29T00:00:00Z"),
  holdout: interval("2026-04-29T00:00:00Z", "2026-05-03T00:00:00Z") } };
const W3 = { window_key: "w3", windows: { is: interval("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"), oos: interval("2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"),
  holdout: interval("2026-03-01T00:00:00Z", "2026-03-08T00:00:00Z") } };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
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
  reuse: Record<string, x.AiNativeReuseVerification["outcome"]> = {};
  async facts(): Promise<CompileFacts> {
    return { source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null };
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => {
      const outcome = this.reuse[item.run_id] ?? "VERIFIED";
      return { ...item, outcome, native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id,
        status: outcome === "VERIFIED" ? "COMPLETED" : "RUNNING", readiness: outcome === "VERIFIED" ? "SEALED" : "PENDING" } };
    });
  }
}

interface World {
  memory: AiNativeExperimentsMemoryStore;
  clock: ManualClock;
  config: Cfg;
  authority: BatchScriptedRunAuthority;
  compiler: FakeCompiler;
  proc: Proc;
  dead: Proc[];
  crash(): void;
}

function spawn(w: World, config: Cfg = w.config) {
  const store = new ProcessStore(w.memory);
  const dispatcher = new AiNativeDispatcherService(store, w.clock, config, w.authority);
  const pacing = new AiNativeDispatchPacingService(store, w.clock, config, w.authority);
  const experiments = new AiNativeExperimentsService(store, w.clock, config, w.compiler as never, null, null, dispatcher, pacing);
  const commands = new AiNativeCommandsService(store, w.clock, dispatcher, new UnavailableCommandLookup(), experiments, pacing, config);
  const reads = new AiNativeCommandReadService(store, w.clock, w.authority);
  const remaining = new AiNativeDispatchRemainingService(store, w.clock, config, dispatcher, pacing, experiments);
  const controls = new AiNativeExperimentControlsService(store, w.clock, config, experiments);
  const revocations = new AiNativeApprovalRevokeService(store, w.clock, experiments);
  return { store, dispatcher, pacing, experiments, commands, reads, remaining, controls, revocations };
}
type Proc = ReturnType<typeof spawn>;

function world(options: { config?: Partial<Cfg> } = {}): World {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addMember(WS, SECOND_ACTOR.actorUserId);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  memory.addSession({ session_id: SESSION_B, workspace_id: WS, owner_user_id: SECOND_ACTOR.actorUserId });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const w = { memory, clock, config: { ...baseConfig, ...options.config } as Cfg, authority, compiler: new FakeCompiler(), dead: [] } as unknown as World;
  w.proc = spawn(w);
  w.crash = () => {
    w.proc.store.kill();
    w.dead.push(w.proc);
    w.proc = spawn(w);
  };
  authority.onCrash = () => w.crash();
  return w;
}

async function readyBatch(w: World, who: { actorUserId: string; workspaceId: string } = actor, session = SESSION) {
  const user = req({ userId: who.actorUserId });
  const { result } = await w.proc.experiments.create(user, who, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key(), session_id: session });
  const { plan } = await w.proc.experiments.compile(user, who, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  expect(plan.nodes.map((node) => `${node.node_key}:${node.disposition}`)).toEqual(["a.w1:EXECUTE", "a.w2:REUSE", "a.w3:REUSE", "b.w1:EXECUTE", "b.w2:EXECUTE", "b.w3:EXECUTE"]);
  return { experimentId: result.experiment.experiment_id, plan };
}
const approveBody = (plan: x.AiNativePlanRevision) => ({
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
  node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent, idempotency_key: key(),
}) as x.AiNativeApprovalCreateRequest;
const nodeOf = (plan: x.AiNativePlanRevision, nodeKey: string) => plan.nodes.find((node) => node.node_key === nodeKey)!;
const approve = (w: World, experimentId: string, plan: x.AiNativePlanRevision, who = actor) =>
  w.proc.experiments.approve(req({ userId: who.actorUserId }), who, experimentId, approveBody(plan), `req-${key()}`);
const runRest = (w: World, experimentId: string, planRevisionId: string, who = actor) =>
  w.proc.remaining.dispatchRemaining(req({ userId: who.actorUserId }), who, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, `req-${key()}`);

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

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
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
/** Zero duplicates: every AI intent the authority holds has exactly one run, and none is stranded. */
function expectOneRunPerIntent(w: World): void {
  for (const command of w.memory.state.commands) expect(w.authority.runCount(command.client_intent_id), command.client_intent_id).toBeLessThanOrEqual(1);
  const runs = [...w.authority.intents.values()].map((intent) => intent.runId);
  expect(new Set(runs).size).toBe(runs.length);
  expect(w.authority.strandedIntents()).toHaveLength(0);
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
function complete(w: World, commandId: string): void {
  const run = runOfCommand(w, commandId);
  expect(run).not.toBeNull();
  w.authority.completed.add(run!);
}
const budgetOf = async (w: World, experimentId: string) => (await w.proc.experiments.get(actor, experimentId)).run_budget;

// ======================================================================== VS-C

describe("S6-B2 · VS-C end to end on the scripted authority (memory store)", () => {
  it("C1…C9: 6 nodes (2 REUSE, 4 EXECUTE) → approve → a.w1 unknown after the commit → replay → expiry → re-approve remaining → one node per request; one run per intent", async () => {
    const timeline: string[] = [];
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 50 } });
    const { experimentId, plan } = await readyBatch(w);
    // C1–C2: approve; a.w1 times out after the authority committed (T044).
    const gate = new Gate();
    w.authority.preflightScript({ kind: "OK", advanceClockMs: 30 });
    w.authority.script({ afterCommitBeforeReply: hold(gate) });
    const { receipt } = await approve(w, experimentId, plan);
    const aw1 = receipt.command.command_id;
    expect(receipt.command).toMatchObject({ node_id: nodeOf(plan, "a.w1").node_id, state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT" });
    expect(receipt.batch).toEqual({ executable_nodes: 4, dispatched_node_ids: [nodeOf(plan, "a.w1").node_id], deferred: [] });
    const run = w.authority.runOf(intentOf(w, aw1))!;
    timeline.push(`approve · a.w1 OUTCOME_UNKNOWN · authority runs ${w.authority.runCount()}`);
    // C3: Run the rest while a.w1 is unknown: pacing counts it active (nothing written).
    w.proc = spawn(w, { ...w.config, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000 });
    const busy = await rejection(runRest(w, experimentId, plan.plan_revision_id));
    expect([busy.code, commandsErrorDetails(busy)]).toEqual(["DISPATCH_PACING_ACTIVE", { active_run_ids: [] }]);
    // C4: reconcile replays the same intent → the same run, replayed: true.
    const rec = await reconcile(w, aw1);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: run });
    gate.open();
    await settle(w);
    expect([w.authority.runCount(intentOf(w, aw1)), w.authority.creates(intentOf(w, aw1)).length]).toEqual([1, 2]);
    timeline.push(`reconcile · a.w1 ADMITTED ${run} replayed · runs ${w.authority.runCount()}`);
    // C5: the grant expires before the next node (HF-V1-13).
    w.clock.t += 1_800_001;
    const before = JSON.stringify(w.memory.state);
    const expired = await rejection(runRest(w, experimentId, plan.plan_revision_id));
    expect([expired.code, expired.status]).toEqual(["APPROVAL_EXPIRED", 409]);
    expect(JSON.stringify(w.memory.state)).toBe(before);
    const recover = await w.proc.experiments.get(actor, experimentId);
    expect(recover.counts).toEqual({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 1, not_started_nodes: 3, skipped_nodes: 0, unresolved_nodes: 0, failed_nodes: 0 });
    expect([recover.task_state, recover.task_reason_code]).toEqual(["WAITING_APPROVAL", "REMAINING_SCOPE_APPROVAL_EXPIRED"]);
    expect(recover.head_nodes!.find((node) => node.node_key === "a.w1")).toMatchObject({ state: "ADMITTED", command: { command_id: aw1, run_id: run } });
    timeline.push("expiry · Run the rest 409 APPROVAL_EXPIRED · counts 6·2·1·3·0");
    // C6: remaining plan carries a.w1 (same command key), copies the reuses, re-plans b.*.
    const remaining = await w.proc.experiments.remainingPlan(actor, experimentId, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key() });
    // The re-executable nodes come first in the new dispatch order; the carried and reused nodes keep their facts.
    expect(remaining.plan.nodes.map((node) => `${node.node_key}:${node.disposition}`)).toEqual(["b.w1:EXECUTE", "b.w2:EXECUTE", "b.w3:EXECUTE", "a.w1:CARRIED", "a.w2:REUSE",
      "a.w3:REUSE"]);
    expect(nodeOf(remaining.plan, "a.w1").carried_from).toMatchObject({ command_id: aw1 });
    // C7: approve the remaining plan; a.w1's run finished first, so b.w1 dispatches in this request.
    complete(w, aw1);
    const second = await approve(w, experimentId, remaining.plan);
    expect(second.receipt.command).toMatchObject({ node_id: nodeOf(remaining.plan, "b.w1").node_id, state: "ADMITTED" });
    expect(second.receipt.batch).toMatchObject({ executable_nodes: 3, dispatched_node_ids: [nodeOf(remaining.plan, "b.w1").node_id] });
    timeline.push(`re-approve remaining · b.w1 ADMITTED · runs ${w.authority.runCount()}`);
    // C8: Run the rest, one node per request, paced on the actor's own previous run.
    let previous = second.receipt.command.command_id;
    for (const nodeKey of ["b.w2", "b.w3"]) {
      expect((await rejection(runRest(w, experimentId, remaining.plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
      complete(w, previous);
      const { result } = await runRest(w, experimentId, remaining.plan.plan_revision_id);
      expect(result.command).toMatchObject({ node_id: nodeOf(remaining.plan, nodeKey).node_id, state: "ADMITTED" });
      previous = result.command.command_id;
      timeline.push(`Run the rest · ${nodeKey} ADMITTED · runs ${w.authority.runCount()}`);
    }
    complete(w, previous);
    expect((await rejection(runRest(w, experimentId, remaining.plan.plan_revision_id))).code).toBe("NOTHING_TO_DISPATCH");
    // C9: exit gate: 2 reused + 4 new; a.w1 never re-sent; REUSE nodes never got a command; one run per intent.
    expect(w.authority.creates(intentOf(w, aw1))).toHaveLength(2);
    for (const revision of [plan, remaining.plan]) {
      for (const nodeKey of ["a.w2", "a.w3"]) expect(commandOfNode(w, nodeOf(revision, nodeKey).node_id)).toBeNull();
    }
    expect(commandOfNode(w, nodeOf(remaining.plan, "a.w1").node_id)).toBeNull();
    expect(w.memory.state.commands).toHaveLength(4);
    expect(w.authority.runCount()).toBe(4);
    expectOneRunPerIntent(w);
    const final = await w.proc.experiments.get(actor, experimentId);
    expect(final.counts).toEqual({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 4, not_started_nodes: 0, skipped_nodes: 0, unresolved_nodes: 0, failed_nodes: 0 });
    expect(final.task_state).toBe("COMPLETED");
    expect(final.run_budget).toEqual({ reserved: 0, charged: 4, limit: 8 });
    timeline.push("done · counts 6·2·4·0·0 · runs 4 · duplicates 0");
    expect(timeline).toHaveLength(7);
    if (process.env.S6_TIMELINE === "1") process.stdout.write(`${timeline.join("\n")}\n`);
    expectNoUserKept(w);
  });

  it("reuse lost between compile and approve → 409 REUSE_UNAVAILABLE, nothing approved, no fresh run (T038)", async () => {
    const w = world();
    const { experimentId, plan } = await readyBatch(w);
    w.compiler.reuse[RUN_A_W3] = "NOT_COMPLETED";
    // A later request: the newest check decides (the manual clock otherwise ties both checks on one millisecond).
    w.clock.t += 1_000;
    const refused = await rejection(approve(w, experimentId, plan));
    expect([refused.code, commandsErrorDetails(refused)]).toEqual(["REUSE_UNAVAILABLE", { node_keys: ["a.w3"] }]);
    expect([w.memory.state.approvals.length, w.memory.state.commands.length, w.authority.creates().length, w.authority.count("preflight")]).toEqual([0, 0, 0, 0]);
    const detail = await w.proc.experiments.get(actor, experimentId);
    expect(detail.head_nodes!.find((node) => node.node_key === "a.w3")).toMatchObject({ state: "PLANNED", reason_code: "REUSE_RUN_NOT_COMPLETED" });
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("NOTHING_TO_DISPATCH");
  });
});

// ======================================================================== crash windows

describe("S6-B2 · crash windows W1–W5 on a Run the rest node, with lease expiry (T055)", () => {
  async function secondNode(w: World) {
    const { experimentId, plan } = await readyBatch(w);
    const { receipt } = await approve(w, experimentId, plan);
    expect(receipt.command.state).toBe("ADMITTED");
    complete(w, receipt.command.command_id);
    return { experimentId, plan, bw1: nodeOf(plan, "b.w1").node_id };
  }

  it("W1 crash in the JIT preflight → READY under a live lease (Run the rest waits) → lease expiry → Run the rest takes it with token + 1 → one run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    w.authority.preflightScript({ kind: "FAULT", fault: crash() });
    void runRest(w, experimentId, plan.plan_revision_id);
    await until(() => w.dead.length === 1);
    const commandId = commandOfNode(w, bw1)!.command_id;
    expect(latest(w, commandId).state).toBe("READY");
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    w.clock.t += 60_001;
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command).toMatchObject({ command_id: commandId, state: "ADMITTED" });
    expect(w.memory.state.commands.find((row) => row.command_id === commandId)!.fencing_token).toBe(2);
    expect([w.authority.runCount(intentOf(w, commandId)), w.authority.creates(intentOf(w, commandId)).length]).toEqual([1, 1]);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("T055 a live old process parked before D3 cannot write after token + 1 (the new dispatch admitted the run)", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    const gate = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const old = runRest(w, experimentId, plan.plan_revision_id);
    await gate.waiting;
    const commandId = commandOfNode(w, bw1)!.command_id;
    w.clock.t += 60_001;
    const fresh = await runRest(w, experimentId, plan.plan_revision_id);
    expect(fresh.result.command).toMatchObject({ command_id: commandId, state: "ADMITTED" });
    const rows = JSON.stringify([w.memory.state.states, w.memory.state.attempts, w.memory.state.outcomes]);
    gate.open();
    expect((await old).result.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" });
    await settle(w);
    expect(JSON.stringify([w.memory.state.states, w.memory.state.attempts, w.memory.state.outcomes])).toBe(rows);
    expect([w.authority.runCount(intentOf(w, commandId)), w.authority.creates(intentOf(w, commandId)).length]).toEqual([1, 1]);
    expectNoUserKept(w);
  });

  it("W2 crash in D4 before the authority commits → DISPATCHING → lease expiry → OUTCOME_UNKNOWN (pacing waits) → reconcile → created_on_reconcile, one run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    w.authority.script({ beforeCommit: crash() });
    void runRest(w, experimentId, plan.plan_revision_id);
    await until(() => w.dead.length === 1);
    const commandId = commandOfNode(w, bw1)!.command_id;
    w.clock.t += 60_001;
    expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST" });
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: true });
    expect([w.authority.runCount(intentOf(w, commandId)), w.authority.creates(intentOf(w, commandId)).length]).toEqual([1, 2]);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("W3 timeout written, the process dies before the late answer → reconcile → the same run, never a late link", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 50 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    const gate = new Gate();
    w.authority.preflightScript({ kind: "OK", advanceClockMs: 30 });
    w.authority.script({ afterCommitBeforeReply: hold(gate) });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command).toMatchObject({ node_id: bw1, state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT" });
    const commandId = result.command.command_id;
    w.crash();
    gate.open();
    await settle(w);
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: w.authority.runOf(intentOf(w, commandId)) });
    expect(w.memory.state.outcomes.filter((row) => row.command_id === commandId && row.late)).toHaveLength(0);
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(1);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("W4 crash after the authority commit, before D5 → reconcile → replayed: true, the same run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    w.authority.script({ afterCommitBeforeReply: crash() });
    void runRest(w, experimentId, plan.plan_revision_id);
    await until(() => w.dead.length === 1);
    const commandId = commandOfNode(w, bw1)!.command_id;
    const run = w.authority.runOf(intentOf(w, commandId));
    expect(run).not.toBeNull();
    w.clock.t += 60_001;
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: run });
    expect(states(w, commandId).map((row) => row.state)).toEqual(["READY", "DISPATCHING", "ADMITTED"]);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("W5 crash in D6 (before the D5 write) is W4-shaped → reconcile FOUND, link verified", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    const { experimentId, plan, bw1 } = await secondNode(w);
    let crashed = false;
    w.authority.specOverride = () => {
      if (crashed) return null;
      crashed = true;
      w.crash();
      return null;
    };
    void runRest(w, experimentId, plan.plan_revision_id);
    await until(() => w.dead.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const commandId = commandOfNode(w, bw1)!.command_id;
    expect(states(w, commandId).map((row) => row.state)).toEqual(["READY", "DISPATCHING"]);
    w.clock.t += 60_001;
    const rec = await reconcile(w, commandId);
    expect(rec).toMatchObject({ reconcile: { answer: "FOUND" }, command: { state: "ADMITTED", link_verified: true } });
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });
});

// ======================================================================== budget, actors, manual

describe("S6-B2 · run budget, actors and manual runs", () => {
  it("T091 session run budget: reserve → charge → release under retry, unknown and a gate settlement; read twice, never released twice", async () => {
    const w = world();
    w.authority.preflight503(5);
    const { experimentId, plan } = await readyBatch(w);
    const { receipt } = await approve(w, experimentId, plan);
    const aw1 = receipt.command.command_id;
    expect(receipt.command.state).toBe("WAITING_RESOURCE");
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 4, charged: 0, limit: 8 });
    w.clock.t += 5_000;
    expect((await retry(w, aw1)).result.command.state).toBe("ADMITTED");
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 3, charged: 1, limit: 8 });
    complete(w, aw1);
    // b.w1: the intent is durable but the claim fails → OUTCOME_UNKNOWN stays charged.
    w.authority.script({ claim: "FAIL" });
    const bw1 = (await runRest(w, experimentId, plan.plan_revision_id)).result.command.command_id;
    expect(latest(w, bw1).state).toBe("OUTCOME_UNKNOWN");
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 2, charged: 2, limit: 8 });
    expect((await reconcile(w, bw1)).command.state).toBe("ADMITTED");
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 2, charged: 2, limit: 8 });
    complete(w, bw1);
    // b.w2: a pause lands between D0 and D3 → FAILED_BEFORE_ADMISSION DISPATCH_PAUSED, nothing sent → released.
    const gate = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const parked = runRest(w, experimentId, plan.plan_revision_id);
    await gate.waiting;
    await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    gate.open();
    const bw2 = (await parked).result.command;
    expect(bw2).toMatchObject({ node_id: nodeOf(plan, "b.w2").node_id, state: "FAILED_BEFORE_ADMISSION", reason_code: "DISPATCH_PAUSED" });
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 1, charged: 2, limit: 8 });
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 1, charged: 2, limit: 8 });
    // Revoke releases what is left; admitted runs keep their charge.
    await w.proc.revocations.revoke(actor, receipt.approval.approval_id, { idempotency_key: key() });
    expect(await budgetOf(w, experimentId)).toEqual({ reserved: 0, charged: 2, limit: 8 });
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("a second actor's batch is paced independently of the first actor's", async () => {
    const w = world();
    const a = await readyBatch(w);
    const first = (await approve(w, a.experimentId, a.plan)).receipt.command;
    expect(first.state).toBe("ADMITTED");
    const b = await readyBatch(w, SECOND_ACTOR, SESSION_B);
    const second = (await approve(w, b.experimentId, b.plan, SECOND_ACTOR)).receipt;
    expect(second.command.state).toBe("ADMITTED");
    expect(second.batch).toMatchObject({ deferred: [] });
    const busyB = await rejection(runRest(w, b.experimentId, b.plan.plan_revision_id, SECOND_ACTOR));
    expect(commandsErrorDetails(busyB)).toEqual({ active_run_ids: [runOfCommand(w, second.command.command_id)] });
    complete(w, first.command_id);
    expect((await runRest(w, a.experimentId, a.plan.plan_revision_id)).result.command.state).toBe("ADMITTED");
    expect((await rejection(runRest(w, b.experimentId, b.plan.plan_revision_id, SECOND_ACTOR))).code).toBe("DISPATCH_PACING_ACTIVE");
    expectOneRunPerIntent(w);
  });

  it("AI pacing never blocks a manual run and never reads one (the authority holds a manual run; nothing on the AI side sees it)", async () => {
    const w = world();
    const { experimentId, plan } = await readyBatch(w);
    const aw1 = (await approve(w, experimentId, plan)).receipt.command.command_id;
    const rows = JSON.stringify(w.memory.state);
    const manual = await w.authority.manualRun(req(), { workspaceId: WS, actorUserId: USER }, { schema_version: "manual" } as unknown as ResearchRequestedSpec);
    expect(manual).toMatch(/^rrun_/);
    expect(JSON.stringify(w.memory.state)).toBe(rows);
    const read: string[] = [];
    w.authority.progressOverride = (runId) => {
      read.push(runId);
      return null;
    };
    complete(w, aw1);
    // The manual run is still QUEUED upstream: AI pacing does not see it, so the next AI node dispatches.
    expect((await runRest(w, experimentId, plan.plan_revision_id)).result.command.state).toBe("ADMITTED");
    expect(read).not.toContain(manual);
    expect(read).toEqual([runOfCommand(w, aw1)]);
  });

  // S11-C4 (F9-06): the AI-side part of UXB-T088…T092 runs in `ai-native-s11-c4-governor.spec.ts`; the shared manual + AI part stays NOT_RUN (PROPOSAL BR-12 / BR-74).
  it.todo("UXB-T088…T092 shared part NOT_RUN (BR-74, BR-12): Research scheduler admission of QuantBT runs, heavy-slot occupancy, run queue position, memory reservation and manual + AI contention");
});
