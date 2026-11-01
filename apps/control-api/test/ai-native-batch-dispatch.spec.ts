/**
 * S6-B2 · pacing, `Run the rest` (route 12), the D3 gate, pause / resume
 * (route 13), revoke (route 14), in-04 cancel (route 15) and the command read
 * additions, unit level on the in-memory store with the scripted authority
 * (DX-172…DX-174, DX-177…DX-180, F8-02, F8-03).
 *
 * Proves: the pacing verdict DISPATCHes with nothing active, DEFERs on an
 * active AI run with its native status verbatim, counts an unreadable status
 * as active, and the dispatch transaction re-reads the candidate set; route
 * 12 picks the dispatch order, dispatches one node per request, and every
 * refusal (nothing to dispatch, pacing, paused, expired, revoked, superseded,
 * budget, dependency) writes nothing; pause, revoke, expiry and a superseded
 * head between D0 and D3 settle FAILED_BEFORE_ADMISSION with no create call
 * and release the budget; a pause after D3 lists the command in flight and
 * the run is admitted (UXB-T048); revoke races both orders (T047); controls
 * CAS, idempotency and applicability; revoke of an EXPIRED approval 409;
 * cancel: flag off 404, no run 409, upstream CANCEL_REQUESTED verbatim,
 * upstream 403 → 409 with the native code and the command unchanged,
 * FIXTURE not available; the reconcile replay refused while paused or
 * revoked; STOP changes nothing (T060); FIXTURE never mixes REAL; no AI
 * Native object keeps a PortalUser.
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { BridgeEvent, TurnHandle } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { batchAffordances, cancelAffordance, experimentAffordances } from "../src/ai-native/experiments/experiments.axis";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import type { AiNativeDispatchPacing, AiNativePacingVerdict } from "../src/ai-native/experiments/experiments.ports";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { FixtureRunAdmission } from "../src/ai-native/experiments/dispatch/fixture-run-admission";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeRunCancelService } from "../src/ai-native/experiments/dispatch/run-cancel.service";
import { UnavailableCommandLookup, type AiNativeRunAdmission } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import type { ResearchRequestedSpec } from "../src/research/preflight.contract";
import { BatchScriptedRunAuthority, Gate, hold, ProcessStore, ScriptedRunAuthority, SECOND_ACTOR } from "./ai-native-faults.scripted-admission";
import { w1Admin } from "./research-w1-wfo.fixture";

const WS = "ws_flt_a";
const USER = "usr_flt_a";
const SESSION = "ses_bdsaaaaaaaaaaaaaaaaa";
const SESSION_B = "ses_bdsbbbbbbbbbbbbbbbbb";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_bds_imported", alpha_version_id: "av_bds_imported_1_0_0" };
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
let keySeq = 0;
const key = () => `bds-key-${String(++keySeq).padStart(6, "0")}`;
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
/** VS-C: 2 configs × 3 windows = a.w1 EXECUTE, a.w2 / a.w3 REUSE, b.w1 / b.w2 / b.w3 EXECUTE. */
const batchSpec = (over: Partial<x.AiNativeBatchSpecInput> = {}): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" }],
  window_sets: [W1, W2, W3], baseline_config_key: "a", reuse: [{ node_key: "a.w2", run_id: RUN_A_W2 }, { node_key: "a.w3", run_id: RUN_A_W3 }],
  dispatch_order: null, derive_from: null, ...over,
});
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

/** Setup facts per source and declared-reuse outcomes per run id (DX-170, BR-72: the AI side never re-resolves the snapshot). */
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

function spawn(w: World, admission: AiNativeRunAdmission, pacingOverride: AiNativeDispatchPacing | null = null) {
  const store = new ProcessStore(w.memory);
  const dispatcher = new AiNativeDispatcherService(store, w.clock, w.config, admission);
  const pacing = pacingOverride ?? new AiNativeDispatchPacingService(store, w.clock, w.config, admission);
  const experiments = new AiNativeExperimentsService(store, w.clock, w.config, w.compiler as never, null, null, dispatcher, pacing);
  const commands = new AiNativeCommandsService(store, w.clock, dispatcher, new UnavailableCommandLookup(), experiments, pacing, w.config);
  const reads = new AiNativeCommandReadService(store, w.clock, admission);
  const remaining = new AiNativeDispatchRemainingService(store, w.clock, w.config, dispatcher, pacing, experiments);
  const controls = new AiNativeExperimentControlsService(store, w.clock, w.config, experiments);
  const revocations = new AiNativeApprovalRevokeService(store, w.clock, experiments);
  const cancels = new AiNativeRunCancelService(store, w.clock, w.config, admission, experiments);
  return { store, dispatcher, pacing, experiments, commands, reads, remaining, controls, revocations, cancels };
}

interface World {
  memory: AiNativeExperimentsMemoryStore;
  clock: ManualClock;
  config: Cfg;
  authority: BatchScriptedRunAuthority;
  admission: AiNativeRunAdmission;
  compiler: FakeCompiler;
  proc: ReturnType<typeof spawn>;
}

function world(options: { config?: Partial<Cfg>; admission?: AiNativeRunAdmission; pacing?: AiNativeDispatchPacing } = {}): World {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addMember(WS, SECOND_ACTOR.actorUserId);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  memory.addSession({ session_id: SESSION_B, workspace_id: WS, owner_user_id: SECOND_ACTOR.actorUserId });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const w = { memory, clock, config: { ...baseConfig, ...options.config } as Cfg, authority, admission: options.admission ?? authority, compiler: new FakeCompiler() } as World;
  w.proc = spawn(w, w.admission, options.pacing ?? null);
  return w;
}

async function readyBatch(w: World, who: { actorUserId: string; workspaceId: string } = actor, session = SESSION, over: Partial<x.AiNativeBatchSpecInput> = {}) {
  const user = req({ userId: who.actorUserId });
  const { result } = await w.proc.experiments.create(user, who, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key(), session_id: session });
  const { plan } = await w.proc.experiments.compile(user, who, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(over), idempotency_key: key() });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  return { experimentId: result.experiment.experiment_id, plan };
}

const executeIds = (plan: x.AiNativePlanRevision) => plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id);
const approveBody = (plan: x.AiNativePlanRevision) => ({
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: executeIds(plan), consent, idempotency_key: key(),
}) as x.AiNativeApprovalCreateRequest;
const nodeOf = (plan: x.AiNativePlanRevision, nodeKey: string) => plan.nodes.find((node) => node.node_key === nodeKey)!;

function approve(w: World, experimentId: string, plan: x.AiNativePlanRevision, who = actor) {
  return w.proc.experiments.approve(req({ userId: who.actorUserId }), who, experimentId, approveBody(plan), `req-${key()}`);
}
function runRest(w: World, experimentId: string, planRevisionId: string, who = actor) {
  return w.proc.remaining.dispatchRemaining(req({ userId: who.actorUserId }), who, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, `req-${key()}`);
}
async function approvedBatch(w: World) {
  const { experimentId, plan } = await readyBatch(w);
  const { receipt } = await approve(w, experimentId, plan);
  return { experimentId, plan, receipt, first: receipt.command.command_id };
}

const commandOfNode = (w: World, nodeId: string) => w.memory.state.commands.find((row) => row.node_id === nodeId) ?? null;
const states = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const latest = (w: World, commandId: string) => states(w, commandId).at(-1)!;
const seqOf = (w: World, commandId: string) => latest(w, commandId).seq;
const runOfCommand = (w: World, commandId: string) => states(w, commandId).find((row) => row.run_id !== null)?.run_id ?? null;
const rows = (w: World) => JSON.stringify(w.memory.state);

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
  for (const [name, object] of Object.entries(w.proc)) expect(holds(object, users), name).toBe(false);
  expect(holds(w.memory.state, users)).toBe(false);
}

async function settle(w: World): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 2));
  await w.memory.withActor(actor, "read", async () => null);
  await w.proc.dispatcher.drainLate();
}

/** The first node's run finished (sealed), so pacing frees the actor's slot. */
function complete(w: World, commandId: string): void {
  const run = runOfCommand(w, commandId);
  expect(run).not.toBeNull();
  w.authority.completed.add(run!);
}

// ======================================================================== pacing

describe("S6-B2 · pacing verdict (DX-172)", () => {
  it("DISPATCH with nothing active; DEFER on an active AI run with the native status verbatim; terminal frees the slot; never reads a manual run", async () => {
    const w = world();
    const empty = await w.proc.pacing.verdict(req(), actor, new AbortController().signal);
    expect(empty).toMatchObject({ decision: "DISPATCH", reason_code: null, active: [], limit: 1, observed_command_ids: [] });
    const { first } = await approvedBatch(w);
    expect(latest(w, first).state).toBe("ADMITTED");
    const run = runOfCommand(w, first)!;
    const manual = await w.authority.manualRun(req(), { workspaceId: WS, actorUserId: USER }, { schema_version: "manual" } as unknown as ResearchRequestedSpec);
    const progressBefore = w.authority.count("progress");
    const busy = await w.proc.pacing.verdict(req(), actor, new AbortController().signal);
    expect(busy).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE", limit: 1, observed_command_ids: [first],
      active: [{ command_id: first, run_id: run, state: "ADMITTED", native_status: "QUEUED" }] });
    expect(busy.active[0]!.observed_at_utc_ms).toBe(w.clock.t);
    expect(w.authority.count("progress")).toBe(progressBefore + 1);
    w.authority.completed.add(run);
    const free = await w.proc.pacing.verdict(req(), actor, new AbortController().signal);
    expect(free).toMatchObject({ decision: "DISPATCH", active: [], observed_command_ids: [first] });
    // The manual run (still QUEUED upstream) was never read by the AI side.
    expect(manual).not.toBe(run);
    expect(w.memory.state.states.some((row) => row.run_id === manual)).toBe(false);
    // Two active slots allowed: the same active run no longer defers.
    const two = world({ config: { AI_NATIVE_BATCH_MAX_ACTIVE: 2 } });
    await approvedBatch(two);
    expect((await two.proc.pacing.verdict(req(), actor, new AbortController().signal)).decision).toBe("DISPATCH");
    expectNoUserKept(w);
  });

  it("an unreadable status counts as active (PACING_STATUS_NOT_READABLE): refusal, timeout, abort, other runtime; DISPATCHING / OUTCOME_UNKNOWN are active without a read", async () => {
    const w = world();
    const { first } = await approvedBatch(w);
    w.authority.progressOverride = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PROGRESS_UNAVAILABLE", message: null, details: null });
    expect(await w.proc.pacing.verdict(req(), actor, new AbortController().signal)).toMatchObject({ decision: "DEFER", reason_code: "PACING_STATUS_NOT_READABLE",
      active: [{ command_id: first, native_status: null, observed_at_utc_ms: null }] });
    w.authority.progressOverride = null;
    const aborted = new AbortController();
    aborted.abort();
    expect((await w.proc.pacing.verdict(req(), actor, aborted.signal)).reason_code).toBe("PACING_STATUS_NOT_READABLE");
    // A read that never answers: the timeout (manual clock at the deadline) makes it unreadable.
    const slow = world({ config: { AI_NATIVE_PACING_READ_TIMEOUT_MS: 0 } as Partial<Cfg> });
    await approvedBatch(slow);
    expect((await slow.proc.pacing.verdict(req(), actor, new AbortController().signal)).reason_code).toBe("PACING_STATUS_NOT_READABLE");
    // OUTCOME_UNKNOWN (claim fails after the intent is durable): active without any progress read.
    const u = world();
    u.authority.script({ claim: "FAIL" });
    const out = await approvedBatch(u);
    expect(latest(u, out.first).state).toBe("OUTCOME_UNKNOWN");
    const reads = u.authority.count("progress");
    expect(await u.proc.pacing.verdict(req(), actor, new AbortController().signal)).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE",
      active: [{ command_id: out.first, state: "OUTCOME_UNKNOWN", native_status: null }] });
    expect(u.authority.count("progress")).toBe(reads);
    expectNoUserKept(w);
  });

  it("the dispatch transaction re-reads the candidate set: a command the verdict never observed → 409 DISPATCH_PACING_ACTIVE, nothing written", async () => {
    const stale: AiNativeDispatchPacing = { verdict: async (): Promise<AiNativePacingVerdict> => ({ decision: "DISPATCH", reason_code: null, active: [], limit: 1,
      observed_command_ids: [], observed_at_utc_ms: 1 }) };
    const w = world({ pacing: stale });
    const { experimentId, plan, first } = await approvedBatch(w);
    expect(latest(w, first).state).toBe("ADMITTED");
    const before = rows(w);
    const refused = await rejection(runRest(w, experimentId, plan.plan_revision_id));
    expect([refused.code, refused.status]).toEqual(["DISPATCH_PACING_ACTIVE", 409]);
    expect(rows(w)).toBe(before);
    expect(w.authority.creates()).toHaveLength(1);
  });
});

// ======================================================================== route 12

describe("S6-B2 · Run the rest (route 12, DX-173)", () => {
  it("dispatches the next EXECUTE node in dispatch order, one per request; REUSE nodes never get a command; then NOTHING_TO_DISPATCH", async () => {
    const w = world();
    const { experimentId, plan, first, receipt } = await approvedBatch(w);
    expect(receipt.batch).toEqual({ executable_nodes: 4, dispatched_node_ids: [nodeOf(plan, "a.w1").node_id], deferred: [] });
    const order: string[] = [];
    let previous = first;
    for (const nodeKey of ["b.w1", "b.w2", "b.w3"]) {
      const busy = await rejection(runRest(w, experimentId, plan.plan_revision_id));
      expect([busy.code, commandsErrorDetails(busy)]).toEqual(["DISPATCH_PACING_ACTIVE", { active_run_ids: [runOfCommand(w, previous)] }]);
      complete(w, previous);
      const { result, replayed } = await runRest(w, experimentId, plan.plan_revision_id);
      expect(replayed).toBe(false);
      expect(result).toMatchObject({ label: "202 · dispatch intent · not a run", dispatch: { outcome: "SETTLED" }, command: { node_id: nodeOf(plan, nodeKey).node_id, state: "ADMITTED" },
        pacing: { decision: "DISPATCH", reason_code: null, limit: 1, node_id: nodeOf(plan, nodeKey).node_id }, approval: { effective: "VALID" } });
      expect(x.AiNativeDispatchRemainingResultSchema.safeParse(result).success).toBe(true);
      order.push(nodeKey);
      previous = result.command.command_id;
    }
    expect(order).toEqual(["b.w1", "b.w2", "b.w3"]);
    complete(w, previous);
    const done = await rejection(runRest(w, experimentId, plan.plan_revision_id));
    expect(done.code).toBe("NOTHING_TO_DISPATCH");
    expect(commandOfNode(w, nodeOf(plan, "a.w2").node_id)).toBeNull();
    expect(commandOfNode(w, nodeOf(plan, "a.w3").node_id)).toBeNull();
    expect(w.memory.state.commands).toHaveLength(4);
    expect(w.authority.runCount()).toBe(4);
    for (const command of w.memory.state.commands) expect(w.authority.runCount(command.client_intent_id)).toBe(1);
    const detail = await w.proc.experiments.get(actor, experimentId);
    expect(detail.counts).toEqual({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 4, not_started_nodes: 0, skipped_nodes: 0, unresolved_nodes: 0, failed_nodes: 0 });
    expect(detail.pacing!.filter((row) => row.decision === "DISPATCH")).toHaveLength(4);
    expectNoUserKept(w);
  });

  it("a pacing-deferred approve leaves the first node READY; Run the rest takes that command (token + 1), never a second command for it", async () => {
    const w = world();
    // Another experiment of the same actor holds the slot.
    const other = await approvedBatch(w);
    const { experimentId, plan } = await readyBatch(w);
    const { receipt } = await approve(w, experimentId, plan);
    expect(receipt.command).toMatchObject({ state: "READY", reason_code: "PACING_RUN_ACTIVE", node_id: nodeOf(plan, "a.w1").node_id });
    expect(receipt.batch).toMatchObject({ dispatched_node_ids: [], deferred: [{ node_id: nodeOf(plan, "a.w1").node_id, reason_code: "PACING_RUN_ACTIVE" }] });
    complete(w, other.first);
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command).toMatchObject({ command_id: receipt.command.command_id, state: "ADMITTED" });
    expect(states(w, receipt.command.command_id).map((row) => `${row.state}:${row.reason_code}:${row.fencing_token}`)).toEqual([
      "READY:PACING_RUN_ACTIVE:1", "READY:null:2", "DISPATCHING:null:2", "ADMITTED:null:2"]);
    expect(w.memory.state.commands.filter((row) => row.node_id === nodeOf(plan, "a.w1").node_id)).toHaveLength(1);
  });

  it("every refusal writes nothing: paused, expired, revoked, superseded, budget, dependency, nothing approved, idempotency conflict; replay answers 200", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    complete(w, first);
    const expectRefusal = async (code: string, call: () => Promise<unknown>) => {
      const before = rows(w);
      const creates = w.authority.creates().length;
      const refused = await rejection(call());
      expect(refused.code, code).toBe(code);
      expect(refused.status).toBe(409);
      expect(rows(w), code).toBe(before);
      expect(w.authority.creates()).toHaveLength(creates);
    };
    // Paused.
    await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    await expectRefusal("DISPATCH_PAUSED", () => runRest(w, experimentId, plan.plan_revision_id));
    await w.proc.controls.control(actor, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() });
    // Budget: the limit lowered below reserved + charged.
    const tight = { ...w, proc: spawn({ ...w, config: { ...w.config, AI_NATIVE_BATCH_RUN_BUDGET: 2 } } as World, w.admission) } as World;
    const budget = await rejection(runRest(tight, experimentId, plan.plan_revision_id));
    expect([budget.code, commandsErrorDetails(budget)]).toEqual(["RUN_BUDGET_EXHAUSTED", { run_budget: { reserved: 3, charged: 1, limit: 2 } }]);
    // Dependency flag off (REAL runtime).
    const off = { ...w, proc: spawn({ ...w, config: { ...w.config, FEATURE_RESEARCH_PROGRESS: "false" } } as World, w.admission) } as World;
    await expectRefusal("DISPATCH_DEPENDENCY_REQUIRED", () => runRest(off, experimentId, plan.plan_revision_id));
    // Idempotency: a replay answers the stored dispatch; the same key with another body is a conflict.
    const k = key();
    const sent = await w.proc.remaining.dispatchRemaining(req(), actor, experimentId, { plan_revision_id: plan.plan_revision_id, idempotency_key: k }, "req-rr-1");
    expect(sent.replayed).toBe(false);
    const again = await w.proc.remaining.dispatchRemaining(req(), actor, experimentId, { plan_revision_id: plan.plan_revision_id, idempotency_key: k }, "req-rr-2");
    expect(again).toMatchObject({ replayed: true, result: { dispatch: { outcome: "SKIPPED_REPLAY" }, command: { command_id: sent.result.command.command_id },
      pacing: { pacing_id: sent.result.pacing.pacing_id } } });
    const steered = await w.proc.experiments.steer(actor, experimentId, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() });
    const conflict = await rejection(w.proc.remaining.dispatchRemaining(req(), actor, experimentId, { plan_revision_id: steered.plan.plan_revision_id, idempotency_key: k }, "r3"));
    expect(conflict.code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    // Superseded head, then a head without an approval.
    complete(w, sent.result.command.command_id);
    await expectRefusal("PLAN_SUPERSEDED", () => runRest(w, experimentId, plan.plan_revision_id));
    await expectRefusal("NOTHING_TO_DISPATCH", () => runRest(w, experimentId, steered.plan.plan_revision_id));
    // Revoked and expired (fresh worlds).
    const r = world();
    const rb = await approvedBatch(r);
    complete(r, rb.first);
    await r.proc.revocations.revoke(actor, rb.receipt.approval.approval_id, { idempotency_key: key() });
    const revokedBefore = rows(r);
    expect((await rejection(runRest(r, rb.experimentId, rb.plan.plan_revision_id))).code).toBe("APPROVAL_REVOKED");
    expect(rows(r)).toBe(revokedBefore);
    const e = world();
    const eb = await approvedBatch(e);
    complete(e, eb.first);
    e.clock.t += 1_800_001;
    const expiredBefore = rows(e);
    expect((await rejection(runRest(e, eb.experimentId, eb.plan.plan_revision_id))).code).toBe("APPROVAL_EXPIRED");
    expect(rows(e)).toBe(expiredBefore);
    // Not the owner: neutral 403; unknown plan: neutral 404.
    const peer = await rejection(runRest(w, experimentId, steered.plan.plan_revision_id, SECOND_ACTOR));
    expect([peer.code, peer.status]).toEqual(["EXPERIMENT_NOT_READABLE", 403]);
    expectNoUserKept(w);
  });
});

// ======================================================================== D3 gate

describe("S6-B2 · the D3 gate (DX-174, UXB-T047, T048)", () => {
  async function parkedInPreflight(options: { config?: Partial<Cfg> } = {}) {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, ...options.config } });
    const gate = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const { experimentId, plan } = await readyBatch(w);
    const approving = approve(w, experimentId, plan);
    await gate.waiting;
    const commandId = w.memory.state.commands[0]!.command_id;
    return { w, gate, experimentId, plan, approving, commandId };
  }

  for (const variant of ["PAUSE", "REVOKE", "EXPIRY", "SUPERSEDED"] as const) {
    it(`${variant} between D0 and D3 → FAILED_BEFORE_ADMISSION, no create call, the budget released`, async () => {
      const p = await parkedInPreflight(variant === "EXPIRY" ? { config: { AI_NATIVE_APPROVAL_TTL_MS: 100 } } : {});
      const { w } = p;
      const reserved = (await w.memory.withActor(actor, "read", (tx) => tx.runBudgetFacts(WS, { sessionId: SESSION }))).approvals[0]!.executable_node_ids.length;
      expect(reserved).toBe(4);
      let expected: string = variant;
      if (variant === "PAUSE") {
        const ack = await w.proc.controls.control(actor, p.experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
        expect(ack.receipt).toMatchObject({ effective: "PAUSED", in_flight: [], checks: null });
        expected = "DISPATCH_PAUSED";
      } else if (variant === "REVOKE") {
        const revoked = await w.proc.revocations.revoke(actor, w.memory.state.approvals[0]!.approval_id, { idempotency_key: key() });
        expect(revoked.receipt.settled_command_ids).toEqual([p.commandId]);
        expected = "APPROVAL_REVOKED";
      } else if (variant === "EXPIRY") {
        w.clock.t += 150;
        expected = "APPROVAL_EXPIRED";
      } else {
        await w.proc.experiments.steer(actor, p.experimentId, { expected_head_plan_revision_id: p.plan.plan_revision_id, steer: { kind: "CHEAPEST_FIRST" }, idempotency_key: key() });
        expected = "PLAN_SUPERSEDED";
      }
      p.gate.open();
      const { receipt } = await p.approving;
      await settle(w);
      expect(w.authority.creates()).toHaveLength(0);
      expect(w.memory.state.attempts).toHaveLength(0);
      expect(latest(w, p.commandId)).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: expected });
      expect(receipt.dispatch.outcome === "SETTLED" || receipt.dispatch.reason_code === "FENCING_TOKEN_LOST").toBe(true);
      // Refund: nothing sent, so nothing charged; the session allowance refunds the gate settlement.
      const facts = await w.memory.withActor(actor, "read", (tx) => tx.runBudgetFacts(WS, { sessionId: SESSION }));
      expect(facts.commands.filter((row) => row.sent)).toHaveLength(0);
      expect(await w.memory.withActor(actor, "read", (tx) => tx.sessionProbeUsage(WS, SESSION))).toBe(0);
      const detail = await w.proc.experiments.get(actor, p.experimentId);
      if (variant !== "SUPERSEDED") {
        expect(detail.run_budget!.charged).toBe(0);
        expect(detail.head_nodes!.find((node) => node.node_id === nodeOf(p.plan, "a.w1").node_id)).toMatchObject({ state: "PLANNED" });
      }
      expectNoUserKept(w);
    });
  }

  it("pause after D3: the run is admitted and the acknowledgment lists the command in flight (UXB-T048); resume re-checks and dispatches nothing", async () => {
    const w = world();
    const gate = new Gate();
    w.authority.script({ beforeCommit: hold(gate) });
    const { experimentId, plan } = await readyBatch(w);
    const approving = approve(w, experimentId, plan);
    await gate.waiting;
    const commandId = w.memory.state.commands[0]!.command_id;
    const ack = await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, reason: "check the first node", idempotency_key: key() });
    expect(ack.receipt).toMatchObject({ applied: true, effective: "PAUSED", control: { seq: 1, control: "PAUSE_DISPATCH", reason: "check the first node" },
      in_flight: [{ command_id: commandId, state: "DISPATCHING" }], checks: null });
    gate.open();
    const { receipt } = await approving;
    expect(receipt.command.state).toBe("ADMITTED");
    const creates = w.authority.creates().length;
    const resumed = await w.proc.controls.control(actor, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() });
    expect(resumed.receipt).toMatchObject({ effective: "ACTIVE", in_flight: [], checks: { approval: "VALID", run_budget: { reserved: 3, charged: 1, limit: 8 }, unresolved_command_ids: [] } });
    expect(w.authority.creates()).toHaveLength(creates);
    expect(x.AiNativeControlReceiptSchema.safeParse(resumed.receipt).success).toBe(true);
  });

  it("revoke race (T047): revoke before D3 → nothing sent; revoke after D3 → the run is admitted, revoke lists nothing settled, the rest reads REMAINING_SCOPE_APPROVAL_REVOKED", async () => {
    const before = world();
    const g1 = new Gate();
    before.authority.preflightScript({ kind: "FAULT", fault: hold(g1) });
    const b = await readyBatch(before);
    const approving1 = approve(before, b.experimentId, b.plan);
    await g1.waiting;
    const first = before.memory.state.commands[0]!.command_id;
    const r1 = await before.proc.revocations.revoke(actor, before.memory.state.approvals[0]!.approval_id, { reason: "wrong window", idempotency_key: key() });
    expect(r1.receipt).toMatchObject({ approval: { effective: "REVOKED" }, revocation: { reason: "wrong window" }, settled_command_ids: [first] });
    g1.open();
    expect((await approving1).receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" });
    expect([before.authority.creates().length, before.authority.runCount()]).toEqual([0, 0]);

    const after = world();
    const g2 = new Gate();
    after.authority.script({ beforeCommit: hold(g2) });
    const a = await readyBatch(after);
    const approving2 = approve(after, a.experimentId, a.plan);
    await g2.waiting;
    const r2 = await after.proc.revocations.revoke(actor, after.memory.state.approvals[0]!.approval_id, { idempotency_key: key() });
    expect(r2.receipt.settled_command_ids).toEqual([]);
    g2.open();
    expect((await approving2).receipt.command.state).toBe("ADMITTED");
    expect(after.authority.runCount()).toBe(1);
    const detail = await after.proc.experiments.get(actor, a.experimentId);
    expect(detail.head_nodes!.filter((node) => node.disposition === "EXECUTE").map((node) => [node.node_key, node.state, node.reason_code])).toEqual([
      ["a.w1", "ADMITTED", null], ["b.w1", "PLANNED", "REMAINING_SCOPE_APPROVAL_REVOKED"], ["b.w2", "PLANNED", "REMAINING_SCOPE_APPROVAL_REVOKED"],
      ["b.w3", "PLANNED", "REMAINING_SCOPE_APPROVAL_REVOKED"]]);
    expect(detail.task_state).toBe("WAITING_APPROVAL");
    expect(detail.run_budget).toEqual({ reserved: 0, charged: 1, limit: 8 });
  });
});

// ======================================================================== controls, revoke

describe("S6-B2 · controls (route 13, DX-178) and revoke (route 14, DX-179)", () => {
  it("controls: seq CAS, idempotent replay, applicability, owner only; never dispatches", async () => {
    const w = world();
    const { experimentId } = await approvedBatch(w);
    const conflict = await rejection(w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 3, idempotency_key: key() }));
    expect([conflict.code, commandsErrorDetails(conflict)]).toEqual(["CONTROL_SEQ_CONFLICT", { current_control_seq: 0 }]);
    expect((await rejection(w.proc.controls.control(actor, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 0, idempotency_key: key() }))).code)
      .toBe("CONTROL_NOT_APPLICABLE");
    const k = key();
    const paused = await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: k });
    const replay = await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: k });
    expect(replay).toMatchObject({ replayed: true, receipt: { control: { control_id: paused.receipt.control.control_id }, replayed: true } });
    expect((await rejection(w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 1, idempotency_key: key() }))).code)
      .toBe("CONTROL_NOT_APPLICABLE");
    const peer = await rejection(w.proc.controls.control(SECOND_ACTOR, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() }));
    expect([peer.code, peer.status]).toEqual(["EXPERIMENT_NOT_READABLE", 403]);
    expect(w.memory.state.controls.map((row) => [row.seq, row.control])).toEqual([[1, "PAUSE_DISPATCH"]]);
    const detail = await w.proc.experiments.get(actor, experimentId);
    expect(detail.dispatch_control).toEqual({ state: "PAUSED", seq: 1 });
    expect(detail.task_state).toBe("PAUSED");
  });

  it("revoke: the approving actor only, VALID only, once; EXPIRED → 409 APPROVAL_NOT_REVOCABLE; replay answers the same revocation", async () => {
    const w = world();
    const { receipt, experimentId } = await approvedBatch(w);
    const approvalId = receipt.approval.approval_id;
    const peer = await rejection(w.proc.revocations.revoke(SECOND_ACTOR, approvalId, { idempotency_key: key() }));
    expect([peer.code, peer.status]).toEqual(["APPROVAL_NOT_READABLE", 403]);
    const missing = await rejection(w.proc.revocations.revoke(actor, "apv_aaaaaaaaaaaaaaaaaaaa", { idempotency_key: key() }));
    expect([missing.code, missing.status]).toEqual(["APPROVAL_NOT_READABLE", 404]);
    const k = key();
    const revoked = await w.proc.revocations.revoke(actor, approvalId, { idempotency_key: k });
    expect(revoked.receipt.settled_command_ids).toEqual([]);
    expect(x.AiNativeRevokeReceiptSchema.safeParse(revoked.receipt).success).toBe(true);
    expect(await w.proc.revocations.revoke(actor, approvalId, { idempotency_key: k })).toMatchObject({ replayed: true,
      receipt: { revocation: { revocation_id: revoked.receipt.revocation.revocation_id } } });
    expect((await rejection(w.proc.revocations.revoke(actor, approvalId, { idempotency_key: key() }))).code).toBe("APPROVAL_NOT_REVOCABLE");
    expect(w.memory.state.revocations).toHaveLength(1);
    expect((await w.proc.experiments.get(actor, experimentId)).approvals[0]!.effective).toBe("REVOKED");
    const e = world();
    const eb = await approvedBatch(e);
    e.clock.t += 1_800_001;
    const expired = await rejection(e.proc.revocations.revoke(actor, eb.receipt.approval.approval_id, { idempotency_key: key() }));
    expect([expired.code, expired.status]).toEqual(["APPROVAL_NOT_REVOCABLE", 409]);
    expect(e.memory.state.revocations).toHaveLength(0);
  });

  it("P29: replay_skipped names why past the expiry too: a revocation that came first reads APPROVAL_REVOKED, a pause alone reads APPROVAL_EXPIRED", async () => {
    for (const variant of ["REVOKE", "PAUSE"] as const) {
      const w = world();
      w.authority.script({ claim: "FAIL" });
      const { experimentId, first, receipt } = await approvedBatch(w);
      expect(latest(w, first).state).toBe("OUTCOME_UNKNOWN");
      if (variant === "PAUSE") await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
      else await w.proc.revocations.revoke(actor, receipt.approval.approval_id, { idempotency_key: key() });
      w.clock.t = receipt.approval.expires_at_utc_ms + 1;
      const creates = w.authority.creates().length;
      await w.proc.commands.reconcile(req(), actor, first, { expected_command_seq: seqOf(w, first), idempotency_key: key() }, "req-rec");
      expect(w.memory.state.reconciles.at(-1)!.upstream_refs, variant).toMatchObject({ replay_skipped: variant === "REVOKE" ? "APPROVAL_REVOKED" : "APPROVAL_EXPIRED" });
      expect(w.authority.creates()).toHaveLength(creates);
      expect(latest(w, first).state).toBe("OUTCOME_UNKNOWN");
    }
  });

  it("the reconcile replay is refused while paused or revoked (an OUTCOME_UNKNOWN stays, Open Run Library); retry dispatch too", async () => {
    for (const variant of ["PAUSE", "REVOKE"] as const) {
      const w = world();
      w.authority.script({ claim: "FAIL" });
      const { experimentId, first, receipt } = await approvedBatch(w);
      expect(latest(w, first).state).toBe("OUTCOME_UNKNOWN");
      if (variant === "PAUSE") await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
      else await w.proc.revocations.revoke(actor, receipt.approval.approval_id, { idempotency_key: key() });
      const creates = w.authority.creates().length;
      const rec = await w.proc.commands.reconcile(req(), actor, first, { expected_command_seq: seqOf(w, first), idempotency_key: key() }, "req-rec");
      expect(rec.reconcile, variant).toMatchObject({ method: "NONE", answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14" });
      expect(w.memory.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ replay_skipped: variant === "PAUSE" ? "DISPATCH_PAUSED" : "APPROVAL_REVOKED" });
      expect(w.authority.creates()).toHaveLength(creates);
      expect(latest(w, first).state).toBe("OUTCOME_UNKNOWN");
    }
    // Retry dispatch of a deferred READY command while paused → 409 DISPATCH_PAUSED, nothing written.
    const w = world();
    const other = await approvedBatch(w);
    const { experimentId, plan } = await readyBatch(w);
    const { receipt } = await approve(w, experimentId, plan);
    expect(receipt.command.state).toBe("READY");
    complete(w, other.first);
    await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    const before = rows(w);
    const refused = await rejection(w.proc.commands.retryDispatch(req(), actor, receipt.command.command_id, { expected_command_seq: 1, idempotency_key: key() }, "r"));
    expect(refused.code).toBe("DISPATCH_PAUSED");
    expect(rows(w)).toBe(before);
  });
});

// ======================================================================== cancel

describe("S6-B2 · in-04 cancel run (route 15, DX-180, Q-05)", () => {
  const on = { FEATURE_AI_NATIVE_RUN_CANCEL: "true" } as Partial<Cfg>;

  it("flag off → 404 and the S5 copy byte for byte; FIXTURE → 404; no linked run → 409 RUN_CANCEL_NOT_APPLICABLE", async () => {
    const w = world();
    const { first } = await approvedBatch(w);
    const off = await rejection(w.proc.cancels.cancel(req(), actor, first, { expected_command_seq: seqOf(w, first), reason: "stop it", idempotency_key: key() }, "r"));
    expect([off.code, off.status]).toEqual(["AI_NATIVE_RUN_CANCEL_NOT_ENABLED", 404]);
    expect(cancelAffordance({ contextRevision: 1, cancelEnabled: false, runtime: "REAL", selectedCommand: null })).toMatchObject({
      enabled: false, reason_code: "AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE", reason_detail: "cancel run · NOT_AVAILABLE · Run Progress only" });
    const fixture = world({ config: { ...on, FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" }, admission: new FixtureRunAdmission() });
    expect(fixture.proc.cancels.enabled()).toBe(false);
    const u = world({ config: on });
    u.authority.preflight503(60);
    const waiting = await approvedBatch(u);
    expect(latest(u, waiting.first).state).toBe("WAITING_RESOURCE");
    const none = await rejection(u.proc.cancels.cancel(req(), actor, waiting.first, { expected_command_seq: seqOf(u, waiting.first), reason: "stop it", idempotency_key: key() }, "r"));
    expect([none.code, none.status]).toEqual(["RUN_CANCEL_NOT_APPLICABLE", 409]);
    expect(u.authority.cancelCalls).toHaveLength(0);
    const stale = await rejection(u.proc.cancels.cancel(req(), actor, waiting.first, { expected_command_seq: 1, reason: "stop it", idempotency_key: key() }, "r"));
    expect([stale.code, commandsErrorDetails(stale)]).toEqual(["COMMAND_SEQ_CONFLICT", { current_command_seq: seqOf(u, waiting.first) }]);
  });

  it("upstream CANCEL_REQUESTED stored verbatim in an rcx_ receipt; replay answers it; the command state never changes", async () => {
    const w = world({ config: on });
    const { first } = await approvedBatch(w);
    const run = runOfCommand(w, first)!;
    const before = JSON.stringify(states(w, first));
    const k = key();
    const { receipt, replayed } = await w.proc.cancels.cancel(req(), actor, first, { expected_command_seq: seqOf(w, first), reason: "wrong window", idempotency_key: k }, "req-c1");
    expect(replayed).toBe(false);
    expect(receipt).toMatchObject({ schema_version: "ai_native.run_cancel.v1", command_id: first, run_id: run, command: { state: "ADMITTED" },
      upstream: { schema_version: "research.progress-cancel.v1", run_id: run, status: "CANCEL_REQUESTED", source_marker: "REQUESTED" } });
    expect(x.AiNativeRunCancelReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(w.authority.cancelCalls).toEqual([expect.objectContaining({ runId: run, reason: "wrong window" })]);
    expect(JSON.stringify(states(w, first))).toBe(before);
    const again = await w.proc.cancels.cancel(req(), actor, first, { expected_command_seq: seqOf(w, first), reason: "wrong window", idempotency_key: k }, "req-c2");
    expect(again).toMatchObject({ replayed: true, receipt: { cancel_id: receipt.cancel_id } });
    expect(w.authority.cancelCalls).toHaveLength(1);
    expectNoUserKept(w);
  });

  it("upstream 403 → 409 RUN_CANCEL_REFUSED with the native status and code; a REFUSED receipt; the command unchanged; no answer → 503, nothing written", async () => {
    const w = world({ config: on });
    const { first, experimentId } = await approvedBatch(w);
    w.authority.cancelScript({ kind: "REFUSED", status: 403, code: "RESEARCH_PROGRESS_FORBIDDEN" }, { kind: "FAULT", fault: { kind: "fail" } });
    const before = JSON.stringify(states(w, first));
    const refused = await rejection(w.proc.cancels.cancel(req(), actor, first, { expected_command_seq: seqOf(w, first), reason: "stop", idempotency_key: key() }, "r"));
    expect([refused.code, refused.status, commandsErrorDetails(refused)]).toEqual(["RUN_CANCEL_REFUSED", 409, { native_code: "RESEARCH_PROGRESS_FORBIDDEN", native_status: 403 }]);
    expect(w.memory.state.cancels).toEqual([expect.objectContaining({ outcome: "REFUSED", native_status: 403, native_code: "RESEARCH_PROGRESS_FORBIDDEN", upstream: null })]);
    expect(JSON.stringify(states(w, first))).toBe(before);
    const cancels = JSON.stringify(w.memory.state.cancels);
    const unknown = await rejection(w.proc.cancels.cancel(req(), actor, first, { expected_command_seq: seqOf(w, first), reason: "stop", idempotency_key: key() }, "r"));
    expect([unknown.code, unknown.status]).toEqual(["AI_NATIVE_SESSION_UNAVAILABLE", 503]);
    expect(JSON.stringify(w.memory.state.cancels)).toBe(cancels);
    expect((await w.proc.experiments.get(actor, experimentId)).cancels).toEqual([expect.objectContaining({ outcome: "REFUSED", native_code: "RESEARCH_PROGRESS_FORBIDDEN" })]);
  });
});

// ======================================================================== command read, STOP, runtime

/** A model turn that hangs until Stop aborts it. */
class HangingBridge extends FixtureBridge {
  opened!: () => void;
  readonly started = new Promise<void>((resolve) => { this.opened = resolve; });
  override async *streamTurn(_handle: TurnHandle, options: { signal?: AbortSignal } = {}): AsyncIterable<BridgeEvent> {
    this.opened();
    await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
  }
}

describe("S6-B2 · command read (F8-02, F8-03), STOP (T060) and runtime (DX-188)", () => {
  it("route 7: progress native_status verbatim; each sent attempt carries the stored preflight expiry and resource estimate verbatim", async () => {
    const w = world();
    const { first } = await approvedBatch(w);
    const token = w.memory.state.attempts[0]!.preflight_token!;
    const preflightGets = w.authority.count("preflightGet");
    const read = await w.proc.reads.read(req(), actor, first);
    expect(read.observation.progress).toMatchObject({ native_status: "QUEUED" });
    expect(read.attempts[0]!.preflight).toEqual({ expires_at_utc_ms: w.authority.preflights.get(token)!.expiresAtUtcMs, resource_estimate: null });
    expect(w.authority.count("preflightGet")).toBe(preflightGets + 1);
    expect(w.authority.count("preflight")).toBe(1);
    w.authority.completed.add(runOfCommand(w, first)!);
    expect((await w.proc.reads.read(req(), actor, first)).observation.progress).toMatchObject({ native_status: "COMPLETED" });
    // A token the authority no longer has → preflight null, never invented.
    w.authority.preflights.clear();
    expect((await w.proc.reads.read(req(), actor, first)).attempts[0]!.preflight).toBeNull();
  });

  it("STOP during a Run the rest dispatch changes no command, control or pacing row; the dispatch finishes (UXB-T060)", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    complete(w, first);
    const gate = new Gate();
    w.authority.script({ beforeCommit: hold(gate) });
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    const fanout = new AiNativeEventsFanout();
    const bridge = new HangingBridge();
    const gateway = new AgentGateway(sessions, bridge, fanout, w.clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessions, gateway, w.clock, { FEATURE_AI_NATIVE: "false" });
    const sessionService = new AiNativeSessionService(sessions, fanout, w.clock, undefined, null);
    const messages = new AiNativeMessageService(sessions, fanout, w.clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
    const session = (await sessionService.create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS)).session;
    const snapshot = await sessionService.snapshot({ actorUserId: USER }, session.session_id, null);
    const sent = await messages.send({ actorUserId: USER }, session.session_id, {
      client_message_id: key(), idempotency_key: key(), text: "run the rest", mode: "ASK", context_revision: snapshot.body.context.revision,
    });
    await bridge.started;
    const dispatching = runRest(w, experimentId, plan.plan_revision_id);
    await gate.waiting;
    const before = rows(w);
    const stop = await messages.control({ actorUserId: USER }, sent.task.task_id, { control: "STOP", idempotency_key: key() });
    expect(stop.task.state).toBe("STOPPED");
    expect(rows(w)).toBe(before);
    gate.open();
    expect((await dispatching).result.command.state).toBe("ADMITTED");
    expect(w.memory.state.controls).toHaveLength(0);
    expectNoUserKept(w);
  });

  it("a FIXTURE session never sends through REAL and never cancels; a REAL command is never read through FIXTURE", async () => {
    const f = world({ config: { FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" }, admission: new FixtureRunAdmission() });
    // FIXTURE REUSE nodes cannot verify (BR-77): a FIXTURE batch without reuse reaches READY and the first node ends FAILED_BEFORE_ADMISSION (canonical may_create_run: false).
    const { experimentId, plan } = await readyBatch(f, actor, SESSION, { reuse: [] });
    const { receipt } = await approve(f, experimentId, plan);
    expect(receipt.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION" });
    expect(f.memory.state.attempts).toHaveLength(0);
    expect(f.proc.cancels.enabled()).toBe(false);
    const r = world();
    const real = await approvedBatch(r);
    const crossed = spawn(r, new FixtureRunAdmission());
    const read = await crossed.reads.read(req(), actor, real.first);
    expect(read.observation.progress).toMatchObject({ absence: "NOT_READABLE" });
    expect(read.attempts[0]!.preflight).toBeNull();
    const verdict = await crossed.pacing.verdict(req(), actor, new AbortController().signal);
    expect(verdict).toMatchObject({ decision: "DEFER", reason_code: "PACING_STATUS_NOT_READABLE" });
  });
});

// ======================================================================== S6-B2-F1

/** Parks the next verdict after it was computed (the old pacing window: verdict read, transaction not yet run). */
class ParkingPacing implements AiNativeDispatchPacing {
  park: Gate | null = null;
  constructor(private readonly inner: AiNativeDispatchPacing) {}
  async verdict(user: PortalUser, who: { actorUserId: string; workspaceId: string }, signal: AbortSignal): Promise<AiNativePacingVerdict> {
    const verdict = await this.inner.verdict(user, who, signal);
    const gate = this.park;
    this.park = null;
    if (gate) await gate.park();
    return verdict;
  }
}

describe("S6-B2-F1 · approve while paused (DX-S6-B2-10) and leased READY commands in pacing (BR-79)", () => {
  it("approve while paused records the approval, sends nothing, keeps the first node READY without a lease; resume → Run the rest dispatches it", async () => {
    const w = world();
    const { experimentId, plan } = await readyBatch(w);
    await w.proc.controls.control(actor, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    const { receipt } = await approve(w, experimentId, plan);
    const commandId = receipt.command.command_id;
    expect(receipt.command).toMatchObject({ state: "READY", reason_code: "DISPATCH_PAUSED", node_id: nodeOf(plan, "a.w1").node_id });
    expect(receipt.batch).toEqual({ executable_nodes: 4, dispatched_node_ids: [], deferred: [{ node_id: nodeOf(plan, "a.w1").node_id, reason_code: "DISPATCH_PAUSED" }] });
    expect(receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "DISPATCH_PAUSED" });
    expect([w.authority.count("preflight"), w.authority.creates().length, w.memory.state.attempts.length, w.memory.state.pacing.length]).toEqual([0, 0, 0, 0]);
    expect(w.memory.state.commands[0]).toMatchObject({ lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: 1 });
    expect((await w.proc.experiments.get(actor, experimentId)).task_state).toBe("PAUSED");
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PAUSED");
    await w.proc.controls.control(actor, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command).toMatchObject({ command_id: commandId, state: "ADMITTED" });
    expect(states(w, commandId).map((row) => `${row.state}:${row.reason_code}:${row.fencing_token}`)).toEqual([
      "READY:DISPATCH_PAUSED:1", "READY:null:2", "DISPATCHING:null:2", "ADMITTED:null:2"]);
    expect(w.authority.runCount()).toBe(1);
    expectNoUserKept(w);
  });

  it("affordances while paused: approve stays enabled and says the first node waits; Run the rest is disabled with the pause reason", () => {
    const rows = experimentAffordances({ contextRevision: 1, dispatchEnabled: true, missingFlags: [], allowance: { used: 0, limit: 3 }, experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa",
      plan: { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", compilation_status: "READY_TO_APPROVE", missing: 0, refusals: 0, superseded: false }, approval: "NONE", command: null,
      batch: { flagOn: true, batchPlan: true, newRuns: 4, reusedRuns: 2, runBudget: { reserved: 0, charged: 0, limit: 8 }, paused: true } } as never);
    const approveRow = rows.find((row) => row.action_id === "experiments.approve")!;
    expect(approveRow).toMatchObject({ enabled: true });
    expect(approveRow.cost_summary).toMatch(/^dispatch paused · approving records the approval; the first node waits until Resume/);
    const batch = batchAffordances({ contextRevision: 1, dispatchEnabled: true, cancelEnabled: false, runtime: "REAL", experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa",
      head: { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", compilation_status: "READY_TO_APPROVE" }, approval: "VALID", approvalId: "apv_aaaaaaaaaaaaaaaaaaaa",
      approvedByReader: true, paused: true, candidates: 4, dispatchable: 4, inFlight: false, runBudget: { reserved: 4, charged: 0, limit: 8 }, selectedCommand: null });
    expect(batch.find((row) => row.action_id === "experiments.dispatch_remaining")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_DISPATCH_PAUSED" });
  });

  it("F34: a head that was never approved reads not approved yet, never APPROVAL_EXPIRED; EXPIRED and REVOKED keep their own reasons", () => {
    const batch = (approval: "NONE" | "EXPIRED" | "REVOKED") => batchAffordances({ contextRevision: 1, dispatchEnabled: true, cancelEnabled: false, runtime: "REAL", experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa",
      head: { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", compilation_status: "READY_TO_APPROVE" }, approval, approvalId: approval === "NONE" ? null : "apv_aaaaaaaaaaaaaaaaaaaa",
      approvedByReader: approval !== "NONE", paused: false, candidates: 4, dispatchable: 4, inFlight: false, runBudget: { reserved: 0, charged: 0, limit: 8 }, selectedCommand: null,
      continuation: { state: "NONE", reason_code: null, seq: 0, approval_id: null } });
    for (const id of ["experiments.dispatch_remaining", "experiments.start_continuation"]) {
      expect(batch("NONE").find((row) => row.action_id === id), id).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "not approved yet" });
      expect(batch("EXPIRED").find((row) => row.action_id === id), id).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED" });
      expect(batch("REVOKED").find((row) => row.action_id === id), id).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED" });
    }
    const retry = (approval: "NONE" | "EXPIRED") => experimentAffordances({ contextRevision: 1, dispatchEnabled: true, missingFlags: [], allowance: { used: 0, limit: 3 }, experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa",
      plan: { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", compilation_status: "READY_TO_APPROVE", missing: 0, refusals: 0, superseded: false }, approval,
      command: { command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", state: "READY", lease_live: false, retry_after_passed: true, run_id: null } } as never).find((row) => row.action_id === "commands.retry_dispatch");
    expect(retry("NONE")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "not approved yet" });
    expect(retry("EXPIRED")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED" });
  });

  it("P29: each approval state reads its own reason on the approve and retry rows; the detail keeps naming the state", () => {
    const rows = (approval: "NONE" | "EXPIRED" | "REVOKED") => experimentAffordances({ contextRevision: 1, dispatchEnabled: true, missingFlags: [], allowance: { used: 0, limit: 3 }, experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa",
      plan: { plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", compilation_status: "READY_TO_APPROVE", missing: 0, refusals: 0, superseded: false }, approval,
      command: { command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", state: "WAITING_RESOURCE", lease_live: false, retry_after_passed: true, run_id: null } } as never);
    const row = (approval: "NONE" | "EXPIRED" | "REVOKED", id: string) => rows(approval).find((item) => item.action_id === id);
    expect(row("REVOKED", "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", reason_detail: "approval REVOKED · recompile to approve again" });
    expect(row("REVOKED", "commands.retry_dispatch")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", reason_detail: "approval REVOKED" });
    expect(row("EXPIRED", "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED", reason_detail: "approval EXPIRED · recompile to approve again" });
    expect(row("EXPIRED", "commands.retry_dispatch")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED", reason_detail: "approval EXPIRED" });
    expect(row("NONE", "experiments.approve")).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" });
    expect(row("NONE", "commands.retry_dispatch")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "not approved yet" });
  });

  it("F34: the routes agree and stay neutral: no approval is 409 NOTHING_TO_DISPATCH, an id nobody holds and another workspace's id answer the same 404", async () => {
    const w = world();
    const never = await readyBatch(w);
    const route = await rejection(runRest(w, never.experimentId, never.plan.plan_revision_id));
    expect([route.code, route.status]).toEqual(["NOTHING_TO_DISPATCH", 409]);
    const { receipt } = await approvedBatch(w);
    w.memory.addMember("ws_batch_outside", USER);
    const body = (error: AiNativeError) => [error.code, error.status, error.message];
    const missing = await rejection(w.proc.revocations.revoke(actor, "apv_aaaaaaaaaaaaaaaaaaaa", { idempotency_key: key() }));
    const foreign = await rejection(w.proc.revocations.revoke({ ...actor, workspaceId: "ws_batch_outside" }, receipt.approval.approval_id, { idempotency_key: key() }));
    expect(body(foreign)).toEqual(body(missing));
    expect(missing.code).toBe("APPROVAL_NOT_READABLE");
  });

  it("BR-79: two experiments of one actor interleaved past the old pacing window → exactly one dispatches; the other waits READY (PACING_RUN_ACTIVE)", async () => {
    const w = world();
    const parking = new ParkingPacing(w.proc.pacing);
    w.proc = spawn(w, w.admission, parking);
    const xb = await readyBatch(w);
    const yb = await readyBatch(w);
    // X reads its verdict (nothing active) and parks before its transaction.
    const gateA = new Gate();
    parking.park = gateA;
    const approvingX = approve(w, xb.experimentId, xb.plan);
    await gateA.waiting;
    // Y reads its verdict (still nothing active), commits its command under a live lease and parks in its JIT preflight (before D3).
    const gateB = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gateB) });
    const approvingY = approve(w, yb.experimentId, yb.plan);
    await gateB.waiting;
    const yCommand = w.memory.state.commands.find((row) => row.node_id === nodeOf(yb.plan, "a.w1").node_id)!;
    expect(latest(w, yCommand.command_id).state).toBe("READY");
    expect(await w.proc.pacing.verdict(req(), actor, new AbortController().signal)).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE",
      active: [{ command_id: yCommand.command_id, state: "READY", native_status: null }] });
    // X's transaction re-reads the candidate set: Y's leased READY command was never observed → X defers, nothing sent.
    gateA.open();
    const x = (await approvingX).receipt;
    expect(x.command).toMatchObject({ state: "READY", reason_code: "PACING_RUN_ACTIVE" });
    expect(x.batch).toMatchObject({ dispatched_node_ids: [], deferred: [{ reason_code: "PACING_RUN_ACTIVE" }] });
    gateB.open();
    expect((await approvingY).receipt.command.state).toBe("ADMITTED");
    expect([w.authority.creates().length, w.authority.runCount()]).toEqual([1, 1]);
    // Route 12 for X while Y's run is active → 409, nothing written.
    const before = rows(w);
    expect((await rejection(runRest(w, xb.experimentId, xb.plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    expect(rows(w)).toBe(before);
    expectNoUserKept(w);
  });
});
