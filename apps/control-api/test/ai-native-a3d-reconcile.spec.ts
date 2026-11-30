/**
 * A3-D · U-R1 reconcile past the preflight TTL, pacing liveness (F36,
 * DX-393), the dispatch permit (A3 §6.3) and F41 preflight refusal receipts
 * (A3 §6.5), on the in-memory store with the scripted run authority and the
 * scripted producer intent lookup (`ScriptedCommandLookup`, the REAL
 * lookup's mapping). The PostgreSQL proof of the producer half (intent lock,
 * freshness re-check, BOUND / NOT_BOUND past TTL, typed intent conflict) is
 * `research-a3d-intent-lookup.db.spec.ts`.
 *
 * Every row asserts the canonical run count per intent (never 2), the create
 * calls, the command states, the receipts / audit it wrote and that no AI
 * Native object keeps a PortalUser. `A3D_RED=1` spawns the S12 wiring (no
 * producer lookup, no resolver): the rows that need the lookup then fail
 * the way S12 behaves (kept as the red log).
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
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService, preflightRefusalFacts, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { DISPATCH_PERMIT_CHECKS, dispatchPermitRefusal, type DispatchGateFacts, type DispatchPermitCheck } from "../src/ai-native/experiments/dispatch/gates";
import { AiNativeIntentResolver, lookupVerdict, sentTokensOf } from "../src/ai-native/experiments/dispatch/intent-resolve";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { RealCommandLookup } from "../src/ai-native/experiments/dispatch/real-command-lookup";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { UnavailableCommandLookup } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { ResearchRunCreateError } from "../src/research/run-create.error";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, crash, Gate, hold, ProcessStore, ScriptedCommandLookup, ScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { w1Admin } from "./research-w1-wfo.fixture";

const RED = process.env.A3D_RED === "1";
const WS = "ws_a3d_a";
const USER = "usr_a3d_a";
const SESSION = "ses_a3daaaaaaaaaaaaaaaaa";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_a3d_imported", alpha_version_id: "av_a3d_imported_1_0_0" };
const TTL_MS = 600_000;
let keySeq = 0;
const key = () => `a3d-key-${String(++keySeq).padStart(6, "0")}`;
const req = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: USER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 3_600_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 300, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000, RESEARCH_PREFLIGHT_TTL_SECONDS: TTL_MS / 1000,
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
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const batchSpec = (): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" }],
  window_sets: [W1, W2], baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null,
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
  async verifyReuse(): Promise<ReuseVerificationResult[]> {
    return [];
  }
}

interface World {
  memory: AiNativeExperimentsMemoryStore;
  clock: ManualClock;
  config: Cfg;
  authority: BatchScriptedRunAuthority;
  lookup: ScriptedCommandLookup;
  proc: Proc;
  dead: Proc[];
  crash(): void;
}

function spawn(w: World, config: Cfg = w.config) {
  const store = new ProcessStore(w.memory);
  const dispatcher = new AiNativeDispatcherService(store, w.clock, config, w.authority);
  const lookup = RED ? new UnavailableCommandLookup() : w.lookup;
  const resolver = RED ? null : new AiNativeIntentResolver(store, w.clock, dispatcher, lookup, config);
  const pacing = new AiNativeDispatchPacingService(store, w.clock, config, w.authority, null, resolver);
  const experiments = new AiNativeExperimentsService(store, w.clock, config, new FakeCompiler() as never, null, null, dispatcher, pacing);
  const commands = new AiNativeCommandsService(store, w.clock, dispatcher, lookup, experiments, pacing, config);
  const reads = new AiNativeCommandReadService(store, w.clock, w.authority, null, config, resolver);
  const remaining = new AiNativeDispatchRemainingService(store, w.clock, config, dispatcher, pacing, experiments);
  return { store, dispatcher, pacing, experiments, commands, reads, remaining, resolver };
}
type Proc = ReturnType<typeof spawn>;

function world(options: { config?: Partial<Cfg> } = {}): World {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const w = { memory, clock, config: { ...baseConfig, ...options.config } as Cfg, authority, lookup: new ScriptedCommandLookup(authority, clock), dead: [] } as unknown as World;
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
  const user = req();
  const { result } = await w.proc.experiments.create(user, actor, { question: "Does RSI 9 beat RSI 14 out of sample on two windows?", idempotency_key: key(), session_id: SESSION });
  const { plan } = await w.proc.experiments.compile(user, actor, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  return { experimentId: result.experiment.experiment_id, plan };
}
const approve = (w: World, experimentId: string, plan: x.AiNativePlanRevision) => w.proc.experiments.approve(req(), actor, experimentId, {
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
  node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent, idempotency_key: key(),
} as x.AiNativeApprovalCreateRequest, `req-${key()}`);
const runRest = (w: World, experimentId: string, planRevisionId: string, requestId = `req-${key()}`) =>
  w.proc.remaining.dispatchRemaining(req(), actor, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, requestId);

const states = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const latest = (w: World, commandId: string) => states(w, commandId).at(-1)!;
const seqOf = (w: World, commandId: string) => latest(w, commandId).seq;
const intentOf = (w: World, commandId: string) => w.memory.state.commands.find((row) => row.command_id === commandId)!.client_intent_id;
const runOfCommand = (w: World, commandId: string) => states(w, commandId).find((row) => row.run_id !== null)?.run_id ?? null;
const reconcile = (w: World, commandId: string) =>
  w.proc.commands.reconcile(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, `req-${key()}`);
const retry = (w: World, commandId: string, requestId = `req-${key()}`) =>
  w.proc.commands.retryDispatch(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, requestId);
const budgetOf = async (w: World, experimentId: string) => (await w.proc.experiments.get(actor, experimentId)).run_budget;
const audits = (w: World, commandId: string) => w.memory.state.audit.filter((row) => row.target_ref === commandId).map((row) => row.reason_code);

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
function expectOneRunPerIntent(w: World): void {
  for (const command of w.memory.state.commands) expect(w.authority.runCount(command.client_intent_id), command.client_intent_id).toBeLessThanOrEqual(1);
  const runs = [...w.authority.intents.values()].map((intent) => intent.runId);
  expect(new Set(runs).size).toBe(runs.length);
}
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(condition()).toBe(true);
}

/** The newest command other than `except` (the one Run the rest just minted). */
const nextCommand = (w: World, except: readonly string[]) =>
  [...w.memory.state.commands].filter((row) => !except.includes(row.command_id)).sort((l, r) => r.created_at_utc_ms - l.created_at_utc_ms)[0] ?? null;

/** The first EXECUTE node admitted on approve and COMPLETED (its slot free); Run the rest takes the next one. */
async function firstDone(w: World) {
  const { experimentId, plan } = await readyBatch(w);
  const { receipt } = await approve(w, experimentId, plan);
  expect(receipt.command.state).toBe("ADMITTED");
  w.authority.completed.add(runOfCommand(w, receipt.command.command_id)!);
  const first = receipt.command.command_id;
  return { experimentId, plan, first, firstNodeId: receipt.command.node_id, minted: () => nextCommand(w, [first])! };
}

/** b.w1 sent, then the process dies (before or after the authority's commit); its lease expires. */
async function strandedB(w: World, where: "beforeCommit" | "afterCommitBeforeReply") {
  const base = await firstDone(w);
  w.authority.script({ [where]: crash() });
  void runRest(w, base.experimentId, base.plan.plan_revision_id);
  await until(() => w.dead.length === 1);
  const commandId = base.minted().command_id;
  expect(latest(w, commandId).state).toBe("DISPATCHING");
  return { ...base, commandId };
}

// ======================================================================== U-R1 · reconcile by intent past the TTL

describe("A3-D U-R1 · reconcile by client intent after the preflight TTL (BR-14, BR-63)", () => {
  it("crash after the authority commit, past the TTL → Reconcile → COMMAND_LOOKUP FOUND, linked and verified, no replay, one run", async () => {
    const w = world();
    const { commandId } = await strandedB(w, "afterCommitBeforeReply");
    const run = w.authority.runOf(intentOf(w, commandId));
    expect(run).not.toBeNull();
    w.clock.t += TTL_MS + 1;
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "COMMAND_LOOKUP", answer: "FOUND", run_id: run, created_on_reconcile: false });
    expect(rec.command).toMatchObject({ state: "ADMITTED", run_id: run, link_verified: true });
    expect(states(w, commandId).map((row) => row.state)).toEqual(["READY", "DISPATCHING", "ADMITTED"]);
    expect(w.lookup.calls.at(-1)?.tokens).toEqual(sentTokensOf(w.memory.state.attempts.filter((row) => row.command_id === commandId)));
    expect([w.authority.runCount(intentOf(w, commandId)), w.authority.creates(intentOf(w, commandId)).length]).toEqual([1, 1]);
    expect(audits(w, commandId)).toContain("COMMAND_LOOKUP:FOUND");
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("crash before the commit, past the TTL → Reconcile → CONFIRMED_NOT_ACCEPTED, FAILED_BEFORE_ADMISSION, budget refunded, the next node dispatches, zero runs", async () => {
    const w = world();
    const { experimentId, plan, commandId } = await strandedB(w, "beforeCommit");
    const chargedBefore = (await budgetOf(w, experimentId))!.charged;
    w.clock.t += TTL_MS + 1;
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "COMMAND_LOOKUP", answer: "CONFIRMED_NOT_ACCEPTED", run_id: null, reason_code: "NOT_ADMITTED_INTENT_CLOSED" });
    expect(latest(w, commandId)).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "NOT_ADMITTED_INTENT_CLOSED", run_id: null });
    expect((await budgetOf(w, experimentId))!.charged).toBe(chargedBefore - 1);
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(0);
    const next = await runRest(w, experimentId, plan.plan_revision_id);
    expect(next.result.command.command_id).not.toBe(commandId);
    expect(next.result.command.state).toBe("ADMITTED");
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(1);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("inside the TTL with the replay closed → UNKNOWN with the deadline; after it → CONFIRMED_NOT_ACCEPTED (never a new intent)", async () => {
    const w = world();
    const { commandId } = await strandedB(w, "beforeCommit");
    w.clock.t += 60_001;
    const token = w.memory.state.attempts.find((row) => row.command_id === commandId)!.preflight_token!;
    const expiry = w.authority.preflights.get(token)!.expiresAtUtcMs;
    w.proc = spawn(w, { ...w.config, FEATURE_AI_NATIVE_DISPATCH: "false" });
    const open = await reconcile(w, commandId);
    expect(open.reconcile).toMatchObject({ method: "COMMAND_LOOKUP", answer: "UNKNOWN", reason_code: "INTENT_OPEN_UNTIL_PREFLIGHT_EXPIRY", next_check_not_before_utc_ms: expiry });
    expect(latest(w, commandId).state).toBe("OUTCOME_UNKNOWN");
    w.clock.t = expiry + 1;
    const closed = await reconcile(w, commandId);
    expect(closed.reconcile).toMatchObject({ answer: "CONFIRMED_NOT_ACCEPTED", reason_code: "NOT_ADMITTED_INTENT_CLOSED" });
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(1);
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(0);
    expectNoUserKept(w);
  });

  it("a PENDING dispatch past the TTL (claim failed, intent durable): the automatic path leaves it; Reconcile re-drives it by a same-intent replay → ADMITTED, one run, dispatched", async () => {
    const w = world();
    const { experimentId, plan } = await firstDone(w);
    w.authority.script({ claim: "FAIL" });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    const commandId = result.command.command_id;
    expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    expect(w.authority.strandedIntents()).toHaveLength(1);
    w.clock.t += TTL_MS + 1;
    expect(await w.proc.resolver!.resolve(actor, commandId)).toEqual({ command_id: commandId, verdict: "ADMITTED", written: false });
    expect(latest(w, commandId).state).toBe("OUTCOME_UNKNOWN");
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: w.authority.runOf(intentOf(w, commandId)) });
    expect(rec.command).toMatchObject({ state: "ADMITTED", link_verified: true });
    expect(w.authority.strandedIntents()).toHaveLength(0);
    expect([w.authority.runCount(intentOf(w, commandId)), w.authority.creates(intentOf(w, commandId)).length]).toEqual([1, 2]);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("a lookup refused (membership lost at the producer, 403) is UNKNOWN LOOKUP_NOT_AUTHORIZED, never not-created: the slot stays held", async () => {
    const w = world();
    const { experimentId, plan, commandId } = await strandedB(w, "beforeCommit");
    w.clock.t += TTL_MS + 1;
    w.lookup.refuseWith = { status: 403, code: "RESEARCH_RUN_CREATE_FORBIDDEN" };
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ answer: "UNKNOWN", reason_code: "LOOKUP_NOT_AUTHORIZED" });
    expect(latest(w, commandId).state).toBe("OUTCOME_UNKNOWN");
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(1);
    expectNoUserKept(w);
  });

  it("same intent, different request (the intent holds another run) → CONFIRMED_NOT_ACCEPTED INTENT_BOUND_ELSEWHERE; that run is never linked", async () => {
    const w = world();
    const { plan, firstNodeId, commandId } = await strandedB(w, "beforeCommit");
    const firstSpec = plan.nodes.find((node) => node.node_id === firstNodeId)!.requested_spec;
    const other = await w.authority.manualRun(req(), actor, firstSpec as never, intentOf(w, commandId));
    w.clock.t += TTL_MS + 1;
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "COMMAND_LOOKUP", answer: "CONFIRMED_NOT_ACCEPTED", reason_code: "NOT_ADMITTED_INTENT_BOUND_ELSEWHERE", run_id: null });
    expect(states(w, commandId).some((row) => row.run_id === other)).toBe(false);
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(1);
    expectNoUserKept(w);
  });
});

// ======================================================================== pacing liveness (F36, DX-393)

describe("A3-D F36 · an unknown outcome past its preflight window does not hold the actor's slot for good", () => {
  it("Run the rest past the TTL: the pacing verdict asks the producer, settles the not-admitted intent on proof and dispatches the next node", async () => {
    const w = world();
    const { experimentId, plan, commandId } = await strandedB(w, "beforeCommit");
    w.clock.t += TTL_MS + 1;
    const next = await runRest(w, experimentId, plan.plan_revision_id);
    expect(next.result.command.command_id).not.toBe(commandId);
    expect(next.result.command.state).toBe("ADMITTED");
    expect(latest(w, commandId)).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "NOT_ADMITTED_INTENT_CLOSED" });
    const receipts = w.memory.state.reconciles.filter((row) => row.command_id === commandId);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ method: "COMMAND_LOOKUP", answer: "CONFIRMED_NOT_ACCEPTED", upstream_refs: { trigger: "AUTO" } });
    expect(audits(w, commandId)).toContain("AUTO:COMMAND_LOOKUP:CONFIRMED_NOT_ACCEPTED");
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(0);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("the owner's command read past the TTL links the run the producer holds (ADMITTED, verified); the slot then follows that run's status", async () => {
    const w = world();
    const { experimentId, plan, commandId } = await strandedB(w, "afterCommitBeforeReply");
    w.clock.t += TTL_MS + 1;
    const read = await w.proc.reads.read(req(), actor, commandId);
    expect(read).toMatchObject({ state: "ADMITTED", run_id: w.authority.runOf(intentOf(w, commandId)), link_verified: true });
    expect(read.reconciles[0]).toMatchObject({ method: "COMMAND_LOOKUP", answer: "FOUND" });
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    w.authority.completed.add(runOfCommand(w, commandId)!);
    const after = (await runRest(w, experimentId, plan.plan_revision_id)).result.command;
    expect([after.command_id === commandId, after.state]).toEqual([false, "ADMITTED"]);
    expectOneRunPerIntent(w);
    expectNoUserKept(w);
  });

  it("inside the TTL nothing is asked: the unknown outcome keeps the slot (a run may exist)", async () => {
    const w = world();
    const { experimentId, plan, commandId } = await strandedB(w, "beforeCommit");
    w.clock.t += 60_001;
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    expect(w.lookup.calls).toHaveLength(0);
    expect(latest(w, commandId).state).toBe("DISPATCHING");
  });

  it("stale fence: a resolver whose token moved writes nothing; after it wrote, the old token cannot write", async () => {
    const w = world();
    const { commandId } = await strandedB(w, "afterCommitBeforeReply");
    w.clock.t += TTL_MS + 1;
    const gate = new Gate();
    const inner = w.lookup.byClientIntent.bind(w.lookup);
    w.lookup.byClientIntent = async (...args) => {
      await gate.park();
      return inner(...args);
    };
    const pending = w.proc.resolver!.resolve(actor, commandId);
    await gate.waiting;
    w.lookup.byClientIntent = inner;
    const user = await reconcile(w, commandId);
    expect(user.reconcile).toMatchObject({ answer: "FOUND" });
    const rows = JSON.stringify([w.memory.state.states, w.memory.state.reconciles]);
    gate.open();
    expect(await pending).toMatchObject({ verdict: "ADMITTED", written: false });
    expect(JSON.stringify([w.memory.state.states, w.memory.state.reconciles])).toBe(rows);
    const token = w.memory.state.commands.find((row) => row.command_id === commandId)!.fencing_token;
    expect(await w.proc.dispatcher.fenced(actor, commandId, token - 1, async () => "written")).toBeNull();
    expectOneRunPerIntent(w);
  });
});

// ======================================================================== permit (A3 §6.3)

describe("A3-D permit · re-checked just before the canonical side effect", () => {
  it("the approved manifest digest changed while the preflight was in flight → D3 settles PLAN_BINDING_CHANGED; nothing is sent", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
    const { experimentId, plan, minted } = await firstDone(w);
    const gate = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const pending = runRest(w, experimentId, plan.plan_revision_id);
    await gate.waiting;
    const revision = w.memory.state.revisions.find((row) => row.plan_revision_id === plan.plan_revision_id)!;
    revision.execution_manifest_digest = `sha256:${"9".repeat(64)}`;
    gate.open();
    const { result } = await pending;
    const commandId = minted().command_id;
    expect(result.command).toMatchObject({ command_id: commandId, state: "FAILED_BEFORE_ADMISSION", reason_code: "PLAN_BINDING_CHANGED" });
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
    expect(w.memory.state.attempts.filter((row) => row.command_id === commandId)).toHaveLength(0);
  });

  it("the actor left the workspace while the preflight was in flight → D3's unit refuses; no attempt, no create", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
    const { experimentId, plan, minted } = await firstDone(w);
    const gate = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const pending = runRest(w, experimentId, plan.plan_revision_id).catch((error: unknown) => error);
    await gate.waiting;
    w.memory.state.members = w.memory.state.members.filter((row) => row !== `${WS}\u0000${USER}`);
    gate.open();
    expect(await pending).toBeInstanceOf(AiNativeError);
    const commandId = minted().command_id;
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
    expect(w.memory.state.attempts.filter((row) => row.command_id === commandId)).toHaveLength(0);
  });

  it("the permit is an ordered list an extension appends to (A3-E: session / grant); the base checks keep the S6-B2 order", () => {
    const approval = { approval_id: "apv_x", plan_revision_id: "pl_x", execution_manifest_digest: "sha256:d", node_ids: ["nod_x"], expires_at_utc_ms: 10_000,
      issued_at_utc_ms: 0 } as unknown as DispatchGateFacts["approval"];
    const facts: DispatchGateFacts = { approval, revokedAtUtcMs: null, paused: false, controlSeq: 0, headPlanRevisionId: "pl_x", approvalRevisionDigest: "sha256:d",
      binding: { command: { node_id: "nod_x", requested_spec_digest: "sha256:s" }, node: { node_id: "nod_x", requested_spec_digest: "sha256:s" } },
      extensions: { session_valid: false } };
    // W2A: `authority` (A3-E's shared rule) and `resource` (U-R4 occupancy) are appended; they read only their own extension facts.
    expect(DISPATCH_PERMIT_CHECKS.map((check) => check.id)).toEqual(["approval", "head", "pause", "binding", "authority", "resource"]);
    expect(dispatchPermitRefusal(facts, 1_000)).toBeNull();
    const session: DispatchPermitCheck = { id: "session", scopes: ["NEW_WORK"], refusal: (f) => (f.extensions?.session_valid === false ? "SESSION_NOT_VALID" : null) };
    expect(dispatchPermitRefusal(facts, 1_000, "NEW_WORK", [...DISPATCH_PERMIT_CHECKS, session])).toBe("SESSION_NOT_VALID");
    expect(dispatchPermitRefusal(facts, 1_000, "REPLAY", [...DISPATCH_PERMIT_CHECKS, session])).toBeNull();
    expect(dispatchPermitRefusal({ ...facts, binding: { ...facts.binding!, node: { node_id: "nod_x", requested_spec_digest: "sha256:other" } } }, 1_000)).toBe("PLAN_BINDING_CHANGED");
    expect(dispatchPermitRefusal({ ...facts, approvalRevisionDigest: "sha256:other" }, 1_000)).toBe("PLAN_BINDING_CHANGED");
    expect(dispatchPermitRefusal({ ...facts, binding: { ...facts.binding!, command: { node_id: "nod_y", requested_spec_digest: "sha256:s" } } }, 1_000)).toBe("PLAN_BINDING_CHANGED");
    expect(dispatchPermitRefusal({ ...facts, revokedAtUtcMs: 500, paused: true }, 1_000)).toBe("APPROVAL_REVOKED");
    expect(dispatchPermitRefusal(facts, 20_000)).toBe("APPROVAL_EXPIRED");
  });
});

// ======================================================================== F41 · preflight refusal receipts

describe("A3-D F41 · a refused preflight keeps its native facts as a command-stage receipt", () => {
  it("503 quota (gate + retry-after) then a 403 on retry: two receipts newest first, no attempt row, the earlier receipt kept", async () => {
    const w = world();
    const { experimentId, plan, minted } = await firstDone(w);
    w.authority.preflight503(30);
    const first = await runRest(w, experimentId, plan.plan_revision_id, "req-a3d-f41-first");
    const commandId = minted().command_id;
    expect(first.result.command).toMatchObject({ command_id: commandId, state: "WAITING_RESOURCE" });
    const read1 = await w.proc.reads.read(req(), actor, commandId);
    expect(read1.attempts).toHaveLength(0);
    expect(read1.preflight_refusals).toEqual([{
      refusal_id: expect.stringMatching(/^pfr_[a-z2-7]{20}$/), at_utc_ms: w.clock.t, plan_revision_id: plan.plan_revision_id, http_status: 503,
      native_code: "RESEARCH_PREFLIGHT_UNAVAILABLE", native_message: "Research preflight is temporarily unavailable.", gate: "preflight_manifest_quota",
      retry_after_seconds: 30, settled_state: "WAITING_RESOURCE", reason_code: "RESEARCH_PREFLIGHT_UNAVAILABLE", correlation_id: "req-a3d-f41-first",
    }]);
    w.clock.t += 31_000;
    w.authority.preflightScript({ kind: "REFUSED", status: 403, code: "RESEARCH_PREFLIGHT_FORBIDDEN" });
    await retry(w, commandId, "req-a3d-f41-retry");
    const read2 = await w.proc.reads.read(req(), actor, commandId);
    expect(read2.state).toBe("FAILED_BEFORE_ADMISSION");
    expect(read2.preflight_refusals!.map((row) => [row.http_status, row.native_code, row.gate, row.retry_after_seconds, row.settled_state, row.correlation_id])).toEqual([
      [403, "RESEARCH_PREFLIGHT_FORBIDDEN", null, null, "FAILED_BEFORE_ADMISSION", "req-a3d-f41-retry"],
      [503, "RESEARCH_PREFLIGHT_UNAVAILABLE", "preflight_manifest_quota", 30, "WAITING_RESOURCE", "req-a3d-f41-first"],
    ]);
    expect(read2.attempts).toHaveLength(0);
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
    expectNoUserKept(w);
  });

  it("an untyped preflight failure keeps a receipt with no status, code, gate or retry-after (nothing invented); the command stays READY", async () => {
    const w = world();
    const { experimentId, plan, minted } = await firstDone(w);
    w.authority.preflightScript({ kind: "FAULT", fault: { kind: "fail" } });
    await runRest(w, experimentId, plan.plan_revision_id, "req-a3d-f41-untyped");
    const commandId = minted().command_id;
    const read = await w.proc.reads.read(req(), actor, commandId);
    expect(read.state).toBe("READY");
    expect(read.preflight_refusals).toEqual([expect.objectContaining({ http_status: null, native_code: null, native_message: null, gate: null, retry_after_seconds: null,
      settled_state: "READY", reason_code: "PREFLIGHT_FAILED_UNTYPED", correlation_id: "req-a3d-f41-untyped" })]);
  });

  it("an admission refusal on a 201 keeps status 201 and the admission code verbatim (pure)", () => {
    expect(preflightRefusalFacts({ status: 201, code: "RESEARCH_RUN_CREATE_FORBIDDEN", message: "The current account is not eligible to create a Research run.", details: null },
      { node: { plan_revision_id: "pl_x" }, requestId: "req-x", state: "FAILED_BEFORE_ADMISSION", reason: "RESEARCH_RUN_CREATE_FORBIDDEN" })).toEqual({
      plan_revision_id: "pl_x", http_status: 201, native_code: "RESEARCH_RUN_CREATE_FORBIDDEN", native_message: "The current account is not eligible to create a Research run.",
      gate: null, retry_after_seconds: null, settled_state: "FAILED_BEFORE_ADMISSION", reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN", correlation_id: "req-x",
    });
    expect(preflightRefusalFacts({ status: 503, code: "X", message: null, details: { gate: 7, retry_after_seconds: 99_999 } },
      { node: { plan_revision_id: "pl_x" }, requestId: "", state: "WAITING_RESOURCE", reason: "X" })).toMatchObject({ gate: null, retry_after_seconds: null,
      correlation_id: "request-id-not-published" });
  });
});

// ======================================================================== the REAL lookup's mapping

describe("A3-D U-R1 · RealCommandLookup maps the producer's answer; unreadable is never not-created", () => {
  const scope = { workspaceId: WS, actorUserId: USER };
  const lookupWith = (answer: unknown) => new RealCommandLookup({ intentOutcome: async () => {
    if (answer instanceof Error) throw answer;
    return answer as never;
  } });
  it("maps BOUND / FOREIGN / INCOMPLETE / NOT_BOUND and the refusals", async () => {
    expect(await lookupWith({ state: "BOUND", runId: "rrun_x", dispatchState: "PENDING" }).byClientIntent(scope, "ainl.cmd_x", { preflightTokens: ["rpft_a"] }))
      .toEqual({ kind: "FOUND", run_id: "rrun_x", dispatch_state: "PENDING" });
    expect(await lookupWith({ state: "FOREIGN" }).byClientIntent(scope, "ainl.cmd_x")).toEqual({ kind: "NOT_ADMITTED", proof: "INTENT_BOUND_ELSEWHERE" });
    expect(await lookupWith({ state: "INCOMPLETE" }).byClientIntent(scope, "ainl.cmd_x")).toEqual({ kind: "NOT_ADMITTED", proof: "INTENT_HELD_WITHOUT_RUN" });
    expect(await lookupWith({ state: "NOT_BOUND", closed: true, openUntilUtcMs: null }).byClientIntent(scope, "ainl.cmd_x")).toEqual({ kind: "NOT_ADMITTED", proof: "INTENT_CLOSED" });
    expect(await lookupWith({ state: "NOT_BOUND", closed: false, openUntilUtcMs: 42 }).byClientIntent(scope, "ainl.cmd_x")).toEqual({ kind: "OPEN", open_until_utc_ms: 42 });
    expect(await lookupWith(new ResearchRunCreateError("RESEARCH_RUN_CREATE_FORBIDDEN", "no", 403)).byClientIntent(scope, "ainl.cmd_x"))
      .toEqual({ kind: "UNAVAILABLE", reason_code: "LOOKUP_NOT_AUTHORIZED" });
    expect(await lookupWith(new ResearchRunCreateError("RESEARCH_RUN_TRANSPORT_UNKNOWN", "busy", 503)).byClientIntent(scope, "ainl.cmd_x"))
      .toEqual({ kind: "UNAVAILABLE", reason_code: "LOOKUP_RETRY" });
    expect(await lookupWith(new Error("boom")).byClientIntent(scope, "ainl.cmd_x")).toEqual({ kind: "UNAVAILABLE", reason_code: "LOOKUP_FAILED" });
    expect(await lookupWith({ state: "BOUND" }).byClientIntent(scope, "ainl.cmd_x", { preflightTokens: Array.from({ length: 33 }, (_, i) => `rpft_${i}`) }))
      .toEqual({ kind: "UNAVAILABLE", reason_code: "LOOKUP_TOKENS_OVER_LIMIT" });
  });

  it("lookupVerdict: FOUND with an unreadable link verify is UNREADABLE, never ADMITTED", async () => {
    const dispatcher = { admission: { requestedSpec: async () => ({ kind: "REFUSED", status: 404, code: "RESEARCH_RUN_NOT_FOUND", message: null, details: null }) } } as never;
    const found = { byClientIntent: async () => ({ kind: "FOUND" as const, run_id: "rrun_x" }) };
    const { verdict } = await lookupVerdict(found, dispatcher, actor, { client_intent_id: "ainl.cmd_x" }, { requested_spec_digest: "sha256:s" } as never, []);
    expect(verdict).toEqual({ kind: "UNREADABLE", reason_code: "LOOKUP_VERIFY_NOT_READABLE" });
  });
});
