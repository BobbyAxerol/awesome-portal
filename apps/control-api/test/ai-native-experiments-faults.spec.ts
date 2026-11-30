/**
 * S5-D1 · fault matrix F1–F14 of the single-node Quick QuantBT Probe
 * (zero-tolerance invariants `G:1380`: no duplicate canonical run per
 * command, no phantom run, an unknown outcome is never retried blindly,
 * expiry blocks only undispatched work, Stop never cancels).
 *
 * System under test: S5-B1 approve + S5-B2 dispatcher / reconcile / retry /
 * command read on B1's in-memory store, with the run authority replaced by
 * the scripted TEST binding `ai-native-faults.scripted-admission.ts` (unique
 * intent key + replay rule mirrored, never imported). Crash windows W1–W5
 * (DX-147) run on a process simulator: a `ProcessStore` per "process" that a
 * scripted `crash` kills between transactions, so the crashed request's
 * promise and its PortalUser are dropped; a fresh process (new dispatcher,
 * services, store handle) over the same rows and the same authority then
 * takes the recovery action the read model offers.
 *
 * Every row asserts: the authority's canonical run count for the intent
 * (never 2), the create calls (one per intent unless the documented
 * same-intent replay is the path), the command state, attempts, outcome
 * rows, reconcile receipts, the session probe allowance, the snapshot axes,
 * and that no AI Native object (dispatcher, services, store, rows) keeps any
 * PortalUser after the approve / retry / reconcile call returned (fields are
 * inspected, not the GC; the authority is the upstream side and excluded).
 * Real waits stay ≤ 50 ms: the manual clock moves lease, approval and token
 * time; the scripted preflight may advance it to shorten a dispatch race.
 */

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createControlApiApp } from "../src/app";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { BridgeEvent, TurnHandle } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileBaseline, CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES } from "../src/ai-native/experiments/experiments.tools";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { FixtureRunAdmission } from "../src/ai-native/experiments/dispatch/fixture-run-admission";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { AI_NATIVE_RUN_ADMISSION, UnavailableCommandLookup, type AiNativeRunAdmission } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { crash, Gate, hold, ProcessStore, ScriptedRunAuthority, throwing } from "./ai-native-faults.scripted-admission";
import { testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const WS = "ws_flt_a";
const USER = "usr_flt_a";
const SESSION = "ses_fltaaaaaaaaaaaaaaaaa";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_flt_imported", alpha_version_id: "av_flt_imported_1_0_0" };
let keySeq = 0;
const key = () => `flt-key-${String(++keySeq).padStart(6, "0")}`;
/** One PortalUser object per HTTP request, as the session guard builds it. */
const req = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: USER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as Cfg;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_900_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const spec = (baseline: string | null = null): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, windows, pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: baseline,
});
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

function spawn(w: World, admission: AiNativeRunAdmission) {
  const store = new ProcessStore(w.memory);
  const dispatcher = new AiNativeDispatcherService(store, w.clock, w.config, admission);
  const experiments = new AiNativeExperimentsService(store, w.clock, w.config, w.compiler as never, null, null, dispatcher);
  const commands = new AiNativeCommandsService(store, w.clock, dispatcher, new UnavailableCommandLookup(), experiments);
  const reads = new AiNativeCommandReadService(store, w.clock, admission);
  const axis = new AiNativeExperimentAxis(store, experiments, w.clock);
  return { store, dispatcher, experiments, commands, reads, axis };
}
type Proc = ReturnType<typeof spawn>;

interface World {
  memory: AiNativeExperimentsMemoryStore;
  clock: ManualClock;
  config: Cfg;
  authority: ScriptedRunAuthority;
  admission: AiNativeRunAdmission;
  compiler: { facts: () => Promise<CompileFacts> };
  baseline: CompileBaseline | null;
  proc: Proc;
  dead: Proc[];
  crash(): void;
}

function world(options: { config?: Partial<Cfg>; admission?: AiNativeRunAdmission } = {}): World {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const authority = new ScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const w = { memory, clock, config: { ...baseConfig, ...options.config } as Cfg, authority, admission: options.admission ?? authority, baseline: null, dead: [] } as unknown as World;
  w.compiler = {
    facts: async () => ({
      source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: w.baseline,
    }),
  };
  w.proc = spawn(w, w.admission);
  w.crash = () => {
    w.proc.store.kill();
    w.dead.push(w.proc);
    w.proc = spawn(w, w.admission);
  };
  authority.onCrash = () => w.crash();
  return w;
}

async function ready(w: World, baseline: string | null = null) {
  const { result } = await w.proc.experiments.create(req(), actor, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(baseline), idempotency_key: key(), session_id: SESSION });
  expect(result.plan_revision!.compilation_status).toBe("READY_TO_APPROVE");
  return { experimentId: result.experiment.experiment_id, plan: result.plan_revision! };
}

const approveBody = (plan: x.AiNativePlanRevision, over: Partial<x.AiNativeApprovalCreateRequest> = {}) => ({
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id), consent,
  idempotency_key: key(), ...over,
}) as x.AiNativeApprovalCreateRequest;

function approve(w: World, experimentId: string, body: x.AiNativeApprovalCreateRequest, requestId = `req-${key()}`) {
  return w.proc.experiments.approve(req(), actor, experimentId, body, requestId);
}

async function approved(w: World) {
  const { experimentId, plan } = await ready(w);
  const { receipt, replayed } = await approve(w, experimentId, approveBody(plan));
  expect(replayed).toBe(false);
  expect(receipt).toMatchObject({ label: "202 · dispatch intent · not a run", run: null });
  return { experimentId, plan, receipt, commandId: receipt.command.command_id, intent: receipt.command.client_intent_id };
}

const states = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const commandRow = (w: World, commandId: string) => w.memory.state.commands.find((row) => row.command_id === commandId)!;
const seqOf = (w: World, commandId: string) => states(w, commandId).at(-1)!.seq;

/** The facts every row asserts. */
async function facts(w: World, commandId: string) {
  const command = commandRow(w, commandId);
  const outcomes = w.memory.state.outcomes.filter((row) => row.command_id === commandId);
  const allowance = await w.memory.withActor(actor, "read", (tx) => tx.sessionProbeUsage(WS, SESSION));
  const axis = await w.proc.axis.read(USER, WS, SESSION, 1);
  return {
    runs: w.authority.runCount(command.client_intent_id),
    creates: w.authority.creates(command.client_intent_id).length,
    state: states(w, commandId).at(-1)!.state,
    states: states(w, commandId).map((row) => row.state),
    attempts: w.memory.state.attempts.filter((row) => row.command_id === commandId).sort((l, r) => l.ordinal - r.ordinal)
      .map((row) => `${row.ordinal}:${row.kind}:${row.fencing_token}`),
    outcomes: outcomes.map((row) => `${w.memory.state.attempts.find((a) => a.attempt_id === row.attempt_id)!.ordinal}:${row.outcome}${row.late ? ":late" : ""}`),
    reconciles: w.memory.state.reconciles.filter((row) => row.command_id === commandId).sort((l, r) => l.at_utc_ms - r.at_utc_ms)
      .map((row) => `${row.method}:${row.answer}`),
    token: command.fencing_token,
    lease: command.lease_owner,
    allowance,
    axes: axis!.axes,
  };
}

/** No AI Native object holds a PortalUser any request handed in (the scripted authority is upstream and excluded). */
function holds(root: unknown, users: ReadonlySet<unknown>, depth = 0, seen = new Set<unknown>()): boolean {
  if (users.has(root)) return true;
  if (typeof root !== "object" || root === null || depth > 6 || seen.has(root) || root instanceof ScriptedRunAuthority || root instanceof Date) return false;
  seen.add(root);
  const values = root instanceof Map ? [...root.values(), ...root.keys()] : root instanceof Set ? [...root.values()] : Object.values(root as Record<string, unknown>);
  return values.some((value) => holds(value, users, depth + 1, seen));
}

function expectNoUserKept(w: World): void {
  const users = new Set<unknown>(w.authority.usersSeen());
  for (const proc of [w.proc, ...w.dead]) {
    for (const [name, object] of Object.entries(proc)) expect(holds(object, users), name).toBe(false);
  }
  expect(holds(w.memory.state, users)).toBe(false);
}

/** Let pending dispatcher writes enqueue (microtasks drain before a timer), then wait for the serialized store and late writes. */
async function settle(w: World): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 2));
  await w.memory.withActor(actor, "read", async () => null);
  await w.proc.dispatcher.drainLate();
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(condition()).toBe(true);
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const reconcile = (w: World, commandId: string, user = req()) =>
  w.proc.commands.reconcile(user, actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, `req-${key()}`);
const retry = (w: World, commandId: string, user = req()) =>
  w.proc.commands.retryDispatch(user, actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, `req-${key()}`);

// ======================================================================== F1–F4

describe("S5-D1 · duplicates and fencing (F1–F4)", () => {
  it("F1 double click Approve (same key, then a fresh key) → one approval, one command, one run (UXB-T041, G:1390)", async () => {
    const w = world();
    const { experimentId, plan } = await ready(w);
    const body = approveBody(plan);
    const [one, two] = await Promise.all([approve(w, experimentId, body), approve(w, experimentId, body)]);
    expect([one.replayed, two.replayed].sort()).toEqual([false, true]);
    expect(two.receipt.command.command_id).toBe(one.receipt.command.command_id);
    const fresh = await approve(w, experimentId, approveBody(plan));
    expect(fresh).toMatchObject({ replayed: true, receipt: { dispatch: { outcome: "SKIPPED_REPLAY" }, command: { command_id: one.receipt.command.command_id } } });
    const commandId = one.receipt.command.command_id;
    expect([w.memory.state.approvals.length, w.memory.state.commands.length]).toEqual([1, 1]);
    expect(await facts(w, commandId)).toMatchObject({
      runs: 1, creates: 1, state: "ADMITTED", attempts: ["1:SUBMIT:1"], outcomes: ["1:ADMITTED"], reconciles: [], allowance: 1, lease: null,
      axes: { approval: "VALID", node: { state: "ADMITTED" }, run: { link_verified: true }, evidence: "NOT_OBSERVED" },
    });
    expect(w.authority.count("preflight")).toBe(1);
    expectNoUserKept(w);

    // Units not serialized: the UNIQUE(plan_revision_id) key, not the lock, makes the second click the natural dedupe.
    const c = world();
    const r = await ready(c);
    c.memory.concurrent = true;
    const raced = await Promise.all([approve(c, r.experimentId, approveBody(r.plan)), approve(c, r.experimentId, approveBody(r.plan))]);
    c.memory.concurrent = false;
    expect(new Set(raced.map((item) => item.receipt.approval.approval_id)).size).toBe(1);
    expect(raced.filter((item) => item.replayed)).toHaveLength(1);
    expect([c.memory.state.approvals.length, c.memory.state.commands.length, c.authority.runCount(), c.authority.creates().length]).toEqual([1, 1, 1, 1]);
    expectNoUserKept(c);

    // Double click Reconcile (OUTCOME_UNKNOWN) and double click Retry (WAITING_RESOURCE): the first takes the lease, the second is refused.
    const d = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
    d.authority.script({ claim: "FAIL" });
    const u = await approved(d);
    const gate = new Gate();
    d.authority.script({ afterCommitBeforeReply: hold(gate) });
    const seq = seqOf(d, u.commandId);
    const clicks = [reconcile(d, u.commandId), d.proc.commands.reconcile(req(), actor, u.commandId, { expected_command_seq: seq, idempotency_key: key() }, "req-dbl")];
    await gate.waiting;
    gate.open();
    const answers = await Promise.allSettled(clicks);
    expect(answers.map((item) => item.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(((answers.find((item) => item.status === "rejected") as PromiseRejectedResult).reason as AiNativeError).code).toBe("RECONCILE_NOT_APPLICABLE");
    expect(await facts(d, u.commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED", reconciles: ["SAME_INTENT_REPLAY:FOUND"] });
    const q = world();
    q.authority.preflight503(1);
    const waiting = await approved(q);
    q.clock.t += 1_000;
    const retries = await Promise.allSettled([retry(q, waiting.commandId), retry(q, waiting.commandId)]);
    expect(retries.map((item) => item.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(((retries.find((item) => item.status === "rejected") as PromiseRejectedResult).reason as AiNativeError).code).toBe("COMMAND_SEQ_CONFLICT");
    expect(await facts(q, waiting.commandId)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", attempts: ["1:SUBMIT:2"] });
    expectNoUserKept(d);
    expectNoUserKept(q);
  });

  it("F2 same idempotency key, other body → 409 AI_NATIVE_IDEMPOTENCY_CONFLICT on approve, reconcile and retry; zero extra runs (UXB-T042)", async () => {
    const w = world();
    const { experimentId, plan } = await ready(w);
    const body = approveBody(plan);
    const first = await approve(w, experimentId, body);
    const commandId = first.receipt.command.command_id;
    const other = await rejection(approve(w, experimentId, { ...body, requested_valid_until_utc_ms: w.clock.t + 60_000 }));
    expect([other.code, other.status]).toEqual(["AI_NATIVE_IDEMPOTENCY_CONFLICT", 409]);
    // The approve key reused on another operation, and a reconcile key reused with another seq.
    const cross = await rejection(w.proc.commands.reconcile(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: body.idempotency_key }, "r1"));
    expect(cross.code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    const rk = key();
    const verified = await w.proc.commands.reconcile(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: rk }, "r2");
    expect(verified.reconcile).toMatchObject({ method: "RUN_ID_VERIFY", answer: "FOUND" });
    const again = await w.proc.commands.reconcile(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: rk }, "r3");
    expect(again).toMatchObject({ replayed: true, reconcile: { reconcile_id: verified.reconcile.reconcile_id } });
    expect((await rejection(w.proc.commands.reconcile(req(), actor, commandId, { expected_command_seq: 1, idempotency_key: rk }, "r4"))).code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    expect((await rejection(w.proc.commands.retryDispatch(req(), actor, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: rk }, "r5"))).code)
      .toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", attempts: ["1:SUBMIT:1"], reconciles: ["RUN_ID_VERIFY:FOUND"], allowance: 1 });
    expect(w.memory.state.approvals).toHaveLength(1);
    expectNoUserKept(w);
  });

  it("F3 two dispatchers on one command (old lease, new lease): the stale token writes nothing; one upstream intent (UXB-T043)", async () => {
    for (const where of ["beforeCommit", "afterCommitBeforeReply"] as const) {
      const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
      const gate = new Gate();
      w.authority.script(where === "beforeCommit" ? { beforeCommit: hold(gate) } : { afterCommitBeforeReply: hold(gate) });
      const { experimentId, plan } = await ready(w);
      const approving = approve(w, experimentId, approveBody(plan), "req-f3-old");
      await gate.waiting;
      const commandId = w.memory.state.commands[0]!.command_id;
      // While the old lease is live, nothing else may touch the command.
      expect((await rejection(reconcile(w, commandId))).code).toBe("RECONCILE_NOT_APPLICABLE");
      expect((await rejection(retry(w, commandId))).code).toBe("COMMAND_NOT_RETRYABLE");
      w.clock.t += 60_001;
      expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "OUTCOME_UNKNOWN" });
      const rec = await reconcile(w, commandId);
      expect(rec.reconcile, where).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: where === "beforeCommit" });
      expect(commandRow(w, commandId).fencing_token).toBe(2);
      const before = JSON.stringify([w.memory.state.states, w.memory.state.attempts, w.memory.state.outcomes, w.memory.state.reconciles]);
      gate.open();
      const old = await approving;
      expect(old.receipt.dispatch, where).toEqual({ outcome: "SETTLED", reason_code: "FENCING_TOKEN_LOST" });
      await settle(w);
      expect(JSON.stringify([w.memory.state.states, w.memory.state.attempts, w.memory.state.outcomes, w.memory.state.reconciles])).toBe(before);
      const creates = w.authority.creates();
      expect(new Set(creates.map((call) => `${call.clientIntentId}|${call.preflightToken}`)).size).toBe(1);
      expect(await facts(w, commandId)).toMatchObject({
        runs: 1, creates: 2, state: "ADMITTED", states: ["READY", "DISPATCHING", "ADMITTED"], attempts: ["1:SUBMIT:1", "2:RECONCILE_REPLAY:2"],
        outcomes: ["2:ADMITTED"], reconciles: ["SAME_INTENT_REPLAY:FOUND"], token: 2, lease: null, allowance: 1, axes: { run: { run_id: w.authority.runOf(`ainl.${commandId}`) } },
      });
      expectNoUserKept(w);
    }

    // Old dispatcher parked in D1 (no attempt yet), new lease through retry dispatch.
    const d = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
    const gate = new Gate();
    d.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const r = await ready(d);
    const approving = approve(d, r.experimentId, approveBody(r.plan));
    await gate.waiting;
    const commandId = d.memory.state.commands[0]!.command_id;
    d.clock.t += 60_001;
    expect((await d.proc.reads.read(req(), actor, commandId))).toMatchObject({ state: "READY", next_action_ids: ["commands.retry_dispatch"] });
    const fresh = await retry(d, commandId);
    expect(fresh.result.command).toMatchObject({ state: "ADMITTED" });
    gate.open();
    expect((await approving).receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" });
    await settle(d);
    expect(await facts(d, commandId)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", attempts: ["1:SUBMIT:2"], outcomes: ["1:ADMITTED"], token: 2 });
    expectNoUserKept(d);
  });

  it("F4 timeout after the authority commit → OUTCOME_UNKNOWN (settled before the request deadline) → reconcile replay → the same run_id, replayed: true (UXB-T044, HF-V1-11)", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 50 } });
    const gate = new Gate();
    // The preflight moves the manual clock 30 ms, so the dispatcher deadline (50 − 10 %) leaves a 15 ms create race: it settles first.
    w.authority.preflightScript({ kind: "OK", advanceClockMs: 30 });
    w.authority.script({ afterCommitBeforeReply: hold(gate) });
    const { receipt, commandId, intent } = await approved(w);
    expect(receipt.dispatch).toEqual({ outcome: "SETTLED", reason_code: "DISPATCH_TIMEOUT" });
    expect(receipt.command).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT", retry_class: "RECONCILE_FIRST", run_id: null });
    const run = w.authority.runOf(intent);
    expect(run).not.toBeNull();
    expect(commandRow(w, commandId)).toMatchObject({ lease_owner: null, fencing_token: 1 });
    expect((await rejection(retry(w, commandId))).code).toBe("COMMAND_NOT_RETRYABLE");
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: run });
    expect(rec.command).toMatchObject({ state: "ADMITTED", run_id: run, link_verified: true });
    expect(w.memory.state.outcomes.find((row) => row.run_id === run)).toMatchObject({ replayed: true, late: false });
    gate.open();
    await settle(w);
    // The late 202 of the first send is fenced out by the reconcile's token 2: no late row, no second link.
    expect(await facts(w, commandId)).toMatchObject({
      runs: 1, creates: 2, state: "ADMITTED", states: ["READY", "DISPATCHING", "OUTCOME_UNKNOWN", "ADMITTED"], attempts: ["1:SUBMIT:1", "2:RECONCILE_REPLAY:2"],
      outcomes: ["1:OUTCOME_UNKNOWN", "2:ADMITTED"], reconciles: ["SAME_INTENT_REPLAY:FOUND"], token: 2, allowance: 1,
      axes: { approval: "VALID", run: { run_id: run, link_verified: true }, node: { state: "ADMITTED" } },
    });
    expectNoUserKept(w);

    // The 10 % margin is capped at 1 s: with a 20 s budget the create still races until deadline − 1 s, never − 2 s.
    for (const [advance, sent] of [[18_990, true], [19_001, false]] as const) {
      const c = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 20_000 } });
      const g = new Gate();
      c.authority.preflightScript({ kind: "OK", advanceClockMs: advance });
      c.authority.script({ beforeCommit: hold(g) });
      const out = await approved(c);
      expect(out.receipt.command.state, String(advance)).toBe(sent ? "OUTCOME_UNKNOWN" : "READY");
      expect(out.receipt.command.reason_code).toBe(sent ? "DISPATCH_TIMEOUT" : "DISPATCH_TIMEOUT_BEFORE_SEND");
      expect(c.authority.creates()).toHaveLength(sent ? 1 : 0);
      g.open();
      await settle(c);
      expectNoUserKept(c);
    }
  });
});

// ======================================================================== F5 crash windows

describe("S5-D1 · F5 crash windows W1–W5 (DX-147) and the recovery the read model offers", () => {
  it("W1 after the approval commit, before D3 (crash in the JIT preflight) → READY, lease expires → retry_dispatch → one run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    w.authority.preflightScript({ kind: "FAULT", fault: crash() });
    const { experimentId, plan } = await ready(w);
    void approve(w, experimentId, approveBody(plan));
    await until(() => w.dead.length === 1);
    const commandId = w.memory.state.commands[0]!.command_id;
    expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "READY", retry_class: null, next_action_ids: [] });
    expect((await rejection(retry(w, commandId))).code).toBe("COMMAND_NOT_RETRYABLE");
    expect((await rejection(reconcile(w, commandId))).code).toBe("RECONCILE_NOT_APPLICABLE");
    w.clock.t += 60_001;
    expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "READY", retry_class: "IDEMPOTENT_COMMAND_RETRY", next_action_ids: ["commands.retry_dispatch"] });
    expect((await w.proc.axis.read(USER, WS, SESSION, 1))!.actions.find((row) => row.action_id === "commands.retry_dispatch")).toMatchObject({ enabled: true });
    expect(await facts(w, commandId)).toMatchObject({ runs: 0, creates: 0, state: "READY", attempts: [], allowance: 1 });
    const fresh = await retry(w, commandId);
    expect(fresh.result.command).toMatchObject({ state: "ADMITTED", client_intent_id: `ainl.${commandId}` });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", attempts: ["1:SUBMIT:2"], outcomes: ["1:ADMITTED"], token: 2, allowance: 1,
      axes: { run: { link_verified: true } } });
    expectNoUserKept(w);
  });

  it("W2 after D3, before the authority commits (crash in D4) → DISPATCHING, lease expiry derives OUTCOME_UNKNOWN → reconcile → one run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    w.authority.script({ beforeCommit: crash() });
    const { experimentId, plan } = await ready(w);
    void approve(w, experimentId, approveBody(plan));
    await until(() => w.dead.length === 1);
    const commandId = w.memory.state.commands[0]!.command_id;
    expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "DISPATCHING", next_action_ids: [] });
    expect((await rejection(reconcile(w, commandId))).code).toBe("RECONCILE_NOT_APPLICABLE");
    w.clock.t += 60_001;
    expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST",
      next_action_ids: ["commands.reconcile", "navigation.resolve"] });
    expect((await rejection(retry(w, commandId))).code).toBe("COMMAND_NOT_RETRYABLE");
    expect(await facts(w, commandId)).toMatchObject({ runs: 0, creates: 1, states: ["READY", "DISPATCHING"], attempts: ["1:SUBMIT:1"], outcomes: [],
      axes: { node: { state: "OUTCOME_UNKNOWN" }, run: null, evidence: "UNBOUND" } });
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: true });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED", attempts: ["1:SUBMIT:1", "2:RECONCILE_REPLAY:2"], outcomes: ["2:ADMITTED"],
      reconciles: ["SAME_INTENT_REPLAY:FOUND"], allowance: 1 });
    expectNoUserKept(w);
  });

  it("W3 timeout written, the process dies before the late answer → reconcile → the same run, never a late link", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 50 } });
    const gate = new Gate();
    w.authority.preflightScript({ kind: "OK", advanceClockMs: 30 });
    w.authority.script({ afterCommitBeforeReply: hold(gate) });
    const { receipt, commandId, intent } = await approved(w);
    expect(receipt.command.state).toBe("OUTCOME_UNKNOWN");
    w.crash();
    gate.open();
    await settle(w);
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: w.authority.runOf(intent) });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED", outcomes: ["1:OUTCOME_UNKNOWN", "2:ADMITTED"], token: 2 });
    expectNoUserKept(w);
  });

  it("W4 after the authority commit, before D5 (crash on the reply) → as W2 → reconcile → replayed: true, the same run", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    w.authority.script({ afterCommitBeforeReply: crash() });
    const { experimentId, plan } = await ready(w);
    void approve(w, experimentId, approveBody(plan));
    await until(() => w.dead.length === 1);
    const commandId = w.memory.state.commands[0]!.command_id;
    const run = w.authority.runOf(`ainl.${commandId}`);
    expect(run).not.toBeNull();
    w.clock.t += 60_001;
    expect(await w.proc.reads.read(req(), actor, commandId)).toMatchObject({ state: "OUTCOME_UNKNOWN", run_id: null, observation: { evidence: { state: "UNBOUND" } } });
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: run });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED", states: ["READY", "DISPATCHING", "ADMITTED"], outcomes: ["2:ADMITTED"] });
    expectNoUserKept(w);
  });

  it("W5 B2 verifies (D6) BEFORE the D5 write: a crash in D6 is W4-shaped; a D6 that cannot answer gives ADMITTED link_verified false until the next read", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } });
    let crashed = false;
    w.authority.specOverride = () => {
      if (crashed) return null;
      crashed = true;
      w.crash();
      return null;
    };
    // The override cannot return a never-settling promise, so the crash freezes the process store: the D5 write after D6 never lands.
    const { experimentId, plan } = await ready(w);
    void approve(w, experimentId, approveBody(plan));
    await until(() => w.dead.length === 1);
    const commandId = w.memory.state.commands[0]!.command_id;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(states(w, commandId).map((row) => row.state)).toEqual(["READY", "DISPATCHING"]);
    w.clock.t += 60_001;
    const rec = await reconcile(w, commandId);
    expect(rec.reconcile).toMatchObject({ answer: "FOUND", created_on_reconcile: false });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, state: "ADMITTED", axes: { run: { link_verified: true } } });
    expectNoUserKept(w);

    const v = world();
    let unavailable = true;
    v.authority.specOverride = () => (unavailable ? { kind: "REFUSED", status: 503, code: "RESEARCH_PROGRESS_UNAVAILABLE", message: null, details: null } : null);
    const out = await approved(v);
    expect(out.receipt.command).toMatchObject({ state: "ADMITTED", link_verified: false });
    expect((await v.proc.axis.read(USER, WS, SESSION, 1))!.axes.run).toMatchObject({ link_verified: false });
    unavailable = false;
    const rows = JSON.stringify(v.memory.state);
    expect(await v.proc.reads.read(req(), actor, out.commandId)).toMatchObject({ state: "ADMITTED", link_verified: true });
    expect(JSON.stringify(v.memory.state)).toBe(rows);
    const verified = await reconcile(v, out.commandId);
    expect(verified).toMatchObject({ reconcile: { method: "RUN_ID_VERIFY", answer: "FOUND" }, command: { link_verified: true } });
    expect(await facts(v, out.commandId)).toMatchObject({ runs: 1, creates: 1 });
    expectNoUserKept(v);
  });
});

// ======================================================================== F6–F10

describe("S5-D1 · resource, transport, expiry, 404 and re-approval (F6–F10)", () => {
  it("F6 preflight 503 quota → WAITING_RESOURCE (retry_after_seconds verbatim, no attempt); early retry 409 RETRY_NOT_YET; nothing automatic; then one dispatch", async () => {
    const w = world();
    w.authority.preflight503(412);
    const { receipt, commandId } = await approved(w);
    expect(receipt.command).toMatchObject({ state: "WAITING_RESOURCE", retry_after_seconds: 412, reason_code: "RESEARCH_PREFLIGHT_UNAVAILABLE" });
    expect(await facts(w, commandId)).toMatchObject({ runs: 0, creates: 0, attempts: [], outcomes: [], allowance: 1, lease: null,
      axes: { node: { state: "WAITING_RESOURCE" }, run: null } });
    const early = await rejection(retry(w, commandId));
    expect([early.code, commandsErrorDetails(early)]).toEqual(["RETRY_NOT_YET", { retry_after_seconds: 412 }]);
    const calls = w.authority.calls.length;
    w.clock.t += 412_000;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle(w);
    expect(w.authority.calls.length).toBe(calls);
    expect((await w.proc.axis.read(USER, WS, SESSION, 1))!.actions.find((row) => row.action_id === "commands.retry_dispatch")).toMatchObject({ enabled: true });
    const fresh = await retry(w, commandId);
    expect(fresh.result.command.state).toBe("ADMITTED");
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 1, states: ["READY", "WAITING_RESOURCE", "READY", "DISPATCHING", "ADMITTED"],
      attempts: ["1:SUBMIT:2"], allowance: 1 });
    expect(w.authority.count("preflight")).toBe(2);
    expectNoUserKept(w);
  });

  it("F7 create 503 TRANSPORT_UNKNOWN (intent durable) → OUTCOME_UNKNOWN; reconcile while the token lives → PROCESSING then FOUND; after token expiry → UNKNOWN, no create (BR-63)", async () => {
    const w = world();
    w.authority.script({ claim: "FAIL" });
    const { receipt, commandId, intent } = await approved(w);
    expect(receipt.command).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    expect(w.authority.strandedIntents()).toHaveLength(1);
    w.authority.script({ claim: "FAIL" });
    const processing = await reconcile(w, commandId);
    expect(processing.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "PROCESSING", reason_code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    expect(processing.command.state).toBe("OUTCOME_UNKNOWN");
    const found = await reconcile(w, commandId);
    expect(found.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false, run_id: w.authority.runOf(intent) });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 3, state: "ADMITTED", attempts: ["1:SUBMIT:1", "2:RECONCILE_REPLAY:2", "3:RECONCILE_REPLAY:3"],
      outcomes: ["1:OUTCOME_UNKNOWN", "2:OUTCOME_UNKNOWN", "3:ADMITTED"], reconciles: ["SAME_INTENT_REPLAY:PROCESSING", "SAME_INTENT_REPLAY:FOUND"], token: 3, allowance: 1 });
    expect(w.authority.strandedIntents()).toHaveLength(0);
    expectNoUserKept(w);

    const t = world();
    t.authority.script({ claim: "FAIL" });
    const out = await approved(t);
    t.clock.t += 600_001;
    const unknown = await reconcile(t, out.commandId);
    expect(unknown.reconcile).toMatchObject({ method: "NONE", answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14" });
    expect(t.memory.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ lookup: "LOOKUP_UNAVAILABLE_BR14", replay_skipped: "PREFLIGHT_TOKEN_EXPIRED" });
    expect(unknown.command).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST", next_action_ids: ["commands.reconcile", "navigation.resolve"] });
    // BR-63 trap: the intent is durable upstream and stays stranded; AI Native never links it by time and keeps the allowance charged.
    expect(t.authority.strandedIntents()).toHaveLength(1);
    expect(await facts(t, out.commandId)).toMatchObject({ runs: 1, creates: 1, state: "OUTCOME_UNKNOWN", reconciles: ["NONE:UNKNOWN"], allowance: 1, axes: { run: null } });
    expectNoUserKept(t);

    // 409 PREFLIGHT_STALE: READY again on ordinal 1 (nothing was inserted), OUTCOME_UNKNOWN on a later ordinal.
    const s = world();
    s.authority.script({ beforeCommit: throwing(409, "RESEARCH_RUN_PREFLIGHT_STALE") }, { beforeCommit: throwing(409, "RESEARCH_RUN_PREFLIGHT_STALE") });
    const st = await approved(s);
    expect(st.receipt.command).toMatchObject({ state: "READY", reason_code: "RESEARCH_RUN_PREFLIGHT_STALE", next_action_ids: ["commands.retry_dispatch"] });
    const second = await retry(s, st.commandId);
    expect(second.result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST" });
    expect(await facts(s, st.commandId)).toMatchObject({ runs: 0, creates: 2, attempts: ["1:SUBMIT:1", "2:RETRY_SUBMIT:2"],
      outcomes: ["1:RETRYABLE_BEFORE_ADMISSION", "2:OUTCOME_UNKNOWN"] });
    expectNoUserKept(s);

    // A replay that times out → PROCESSING; its late 202 lands `late: true` under the reconcile's own token (still current).
    const l = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 40 } });
    l.authority.script({ claim: "FAIL" });
    const lu = await approved(l);
    const gate = new Gate();
    l.authority.script({ afterCommitBeforeReply: hold(gate) });
    const pending = await reconcile(l, lu.commandId);
    expect(pending.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "PROCESSING", reason_code: "DISPATCH_TIMEOUT" });
    expect(commandRow(l, lu.commandId)).toMatchObject({ fencing_token: 2, lease_owner: null });
    gate.open();
    await settle(l);
    expect(await facts(l, lu.commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED", outcomes: ["1:OUTCOME_UNKNOWN", "2:OUTCOME_UNKNOWN", "2:ADMITTED:late"],
      token: 2, axes: { run: { run_id: l.authority.runOf(lu.intent) } } });
    expectNoUserKept(l);
  });

  it("F8 approval expires between approve and dispatch → no upstream call, EXPIRED; expiry after ADMITTED → the run is still read and linked (UXB-T046, HF-V1-13)", async () => {
    const w = world();
    const { experimentId, plan } = await ready(w);
    let moved = false;
    w.proc.store.onUnitEnd = () => {
      if (!moved && w.memory.state.approvals.length === 1) {
        moved = true;
        w.clock.t += 2;
      }
    };
    const { receipt } = await approve(w, experimentId, approveBody(plan, { requested_valid_until_utc_ms: w.clock.t + 1 }));
    w.proc.store.onUnitEnd = null;
    expect(receipt.approval.effective).toBe("EXPIRED");
    expect(receipt.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "APPROVAL_EXPIRED", retry_class: "REAUTHORIZE_REQUIRED" });
    expect(w.authority.calls).toEqual([]);
    expect(await facts(w, receipt.command.command_id)).toMatchObject({ runs: 0, creates: 0, attempts: [], allowance: 0,
      axes: { approval: "EXPIRED", node: { state: "FAILED_BEFORE_ADMISSION" }, run: null, evidence: "UNBOUND" } });
    expect((await rejection(retry(w, receipt.command.command_id))).code).toBe("COMMAND_NOT_RETRYABLE");
    expectNoUserKept(w);

    // Not yet dispatched (waiting for the resource) when the approval expires: the retry is refused before any call.
    const q = world();
    q.authority.preflight503(5);
    const waiting = await approved(q);
    q.clock.t += 1_800_001;
    const calls = q.authority.calls.length;
    expect((await rejection(retry(q, waiting.commandId))).code).toBe("APPROVAL_EXPIRED");
    expect(q.authority.calls.length).toBe(calls);
    // B1-F1 (lead decision: refund): the refused retry settles the never-sent command to FAILED_BEFORE_ADMISSION APPROVAL_EXPIRED and refunds it.
    expect(await facts(q, waiting.commandId)).toMatchObject({ creates: 0, state: "FAILED_BEFORE_ADMISSION", allowance: 0, axes: { approval: "EXPIRED" } });

    // Expiry after ADMITTED: tracked, read and linked; reconcile verifies.
    const a = world();
    const done = await approved(a);
    a.clock.t += 1_800_001;
    const read = await a.proc.reads.read(req(), actor, done.commandId);
    expect(read).toMatchObject({ state: "ADMITTED", run_id: a.authority.runOf(done.intent), link_verified: true, approval: { effective: "EXPIRED" },
      observation: { evidence: { state: "PENDING" } } });
    expect(a.authority.count("progress")).toBe(1);
    expect((await reconcile(a, done.commandId)).reconcile).toMatchObject({ method: "RUN_ID_VERIFY", answer: "FOUND" });
    expect(await facts(a, done.commandId)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", axes: { approval: "EXPIRED", run: { run_id: a.authority.runOf(done.intent) } } });
    expectNoUserKept(a);
  });

  it("F9 a 404 from requestedSpec / progress / a replay during reconcile is never CONFIRMED_NOT_ACCEPTED (UXB-T045)", async () => {
    const notFound = { kind: "REFUSED" as const, status: 404, code: "RESEARCH_RUN_NOT_FOUND", message: "Research run was not found.", details: null };
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 50 } });
    const gate = new Gate();
    w.authority.preflightScript({ kind: "OK", advanceClockMs: 30 });
    w.authority.script({ afterCommitBeforeReply: hold(gate) });
    const { commandId, intent } = await approved(w);
    w.authority.specOverride = () => notFound;
    w.authority.progressOverride = () => ({ kind: "REFUSED", status: 404, code: "RESEARCH_PROGRESS_NOT_FOUND", message: null, details: null });
    const replay = await reconcile(w, commandId);
    expect(replay.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", run_id: w.authority.runOf(intent) });
    expect(replay.command).toMatchObject({ state: "ADMITTED", link_verified: false });
    const verify = await reconcile(w, commandId);
    expect(verify.reconcile).toMatchObject({ method: "RUN_ID_VERIFY", answer: "UNKNOWN", reason_code: "RESEARCH_RUN_NOT_FOUND" });
    expect(verify.command).toMatchObject({ state: "ADMITTED", run_id: w.authority.runOf(intent) });
    const read = await w.proc.reads.read(req(), actor, commandId);
    // A run that exists never reads UNBOUND or "no run": progress is NOT_READABLE (404), evidence comes from the Hub alone.
    expect(read).toMatchObject({ state: "ADMITTED", run_id: w.authority.runOf(intent), observation: { progress: { absence: "NOT_READABLE" }, evidence: { state: "PENDING" } } });
    expect(read.observation.evidence.state).not.toBe("UNBOUND");
    gate.open();
    await settle(w);
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED", reconciles: ["SAME_INTENT_REPLAY:FOUND", "RUN_ID_VERIFY:UNKNOWN"] });

    // A pre-insert refusal of the replay: TERMINAL_REJECTED on the receipt only; the command stays OUTCOME_UNKNOWN (the original send is not disproved).
    const p = world();
    p.authority.script({ claim: "FAIL" }, { beforeCommit: throwing(404, "RESEARCH_RUN_NOT_FOUND") });
    const out = await approved(p);
    const rejected = await reconcile(p, out.commandId);
    expect(rejected.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "TERMINAL_REJECTED", reason_code: "RESEARCH_RUN_NOT_FOUND" });
    expect(rejected.command).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST" });
    expect(await facts(p, out.commandId)).toMatchObject({ runs: 1, creates: 2, state: "OUTCOME_UNKNOWN", reconciles: ["SAME_INTENT_REPLAY:TERMINAL_REJECTED"] });
    for (const item of [w, p]) expect(item.memory.state.reconciles.some((row) => row.answer === "CONFIRMED_NOT_ACCEPTED")).toBe(false);
    expectNoUserKept(w);
    expectNoUserKept(p);
  });

  it("F10 re-approval: a new revision while the old command is OUTCOME_UNKNOWN → new command + new client_intent_id; old key and state kept; a rerun is never an independent sample (UXB-T049, T050)", async () => {
    const w = world();
    w.authority.script({ claim: "FAIL" });
    const first = await approved(w);
    expect(first.receipt.command.state).toBe("OUTCOME_UNKNOWN");
    const oldRows = JSON.stringify([commandRow(w, first.commandId), states(w, first.commandId)]);
    const next = await w.proc.experiments.compile(req(), actor, first.experimentId, { expected_head_plan_revision_id: first.plan.plan_revision_id, spec: spec(), idempotency_key: key() });
    expect(next.plan.nodes[0]!.requested_spec_digest).toBe(first.plan.nodes[0]!.requested_spec_digest);
    expect(next.plan.execution_manifest_digest).not.toBe(first.plan.execution_manifest_digest);
    expect(next.plan).toMatchObject({ comparability: null, comparability_absence_reason: "SINGLE_NODE_NO_COMPARATOR" });
    const second = await approve(w, first.experimentId, approveBody(next.plan));
    expect(second.receipt.command.client_intent_id).not.toBe(first.intent);
    expect(second.receipt.command).toMatchObject({ state: "ADMITTED" });
    // Approving the old revision again is the natural dedupe: the old command, untouched, never re-executed.
    const old = await approve(w, first.experimentId, approveBody(first.plan));
    expect(old).toMatchObject({ replayed: true, receipt: { command: { command_id: first.commandId, client_intent_id: first.intent, state: "OUTCOME_UNKNOWN" } } });
    expect(JSON.stringify([commandRow(w, first.commandId), states(w, first.commandId)])).toBe(oldRows);
    expect([w.authority.runCount(first.intent), w.authority.creates(first.intent).length]).toEqual([1, 1]);
    expect(await facts(w, second.receipt.command.command_id)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", allowance: 2,
      axes: { plan: { plan_revision_id: next.plan.plan_revision_id, seq: 2 }, node: { state: "ADMITTED" } } });
    // A deliberate rerun compared against the first run: same config, interpretation limits say one run each side, never "independent".
    const rerunRun = second.receipt.command.run_id!;
    w.baseline = { kind: "READ", run_id: rerunRun, requested_spec: next.plan.nodes[0]!.requested_spec as Record<string, unknown>,
      requested_spec_digest: next.plan.nodes[0]!.requested_spec_digest, alpha_version_id: ALPHA.alpha_version_id };
    const third = await w.proc.experiments.compile(req(), actor, first.experimentId, { expected_head_plan_revision_id: next.plan.plan_revision_id, spec: spec(rerunRun), idempotency_key: key() });
    expect(third.plan.comparability).toMatchObject({ status: "COMPARABLE_FOR_QUESTION", uncontrolled_differences: [],
      interpretation_limits: expect.arrayContaining(["one run on each side: no fold or seed variance is measured"]) });
    expect(JSON.stringify([next.plan, third.plan, second.receipt])).not.toMatch(/independent/i);
    expectNoUserKept(w);
  });
});

// ======================================================================== F11–F14

/** A model turn that streams nothing and hangs until Stop aborts it. */
class HangingBridge extends FixtureBridge {
  opened!: () => void;
  readonly started = new Promise<void>((resolve) => { this.opened = resolve; });
  override async *streamTurn(_handle: TurnHandle, options: { signal?: AbortSignal } = {}): AsyncIterable<BridgeEvent> {
    this.opened();
    await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
  }
}

describe("S5-D1 · Stop, session, flag and runtime (F11–F14)", () => {
  it("F11 STOP during D4 → command and run untouched; the dispatch finishes (UXB-T060)", async () => {
    const w = world({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } });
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
      client_message_id: key(), idempotency_key: key(), text: "probe it", mode: "ASK", context_revision: snapshot.body.context.revision,
    });
    await bridge.started;
    const { experimentId, plan } = await ready(w);
    const approving = approve(w, experimentId, approveBody(plan));
    await gate.waiting;
    const before = JSON.stringify([w.memory.state.commands, w.memory.state.states, w.memory.state.attempts, w.memory.state.outcomes]);
    const stop = await messages.control({ actorUserId: USER }, sent.task.task_id, { control: "STOP", idempotency_key: key() });
    expect(stop.task.state).toBe("STOPPED");
    expect(JSON.stringify([w.memory.state.commands, w.memory.state.states, w.memory.state.attempts, w.memory.state.outcomes])).toBe(before);
    gate.open();
    const { receipt } = await approving;
    expect(receipt.command.state).toBe("ADMITTED");
    expect(await facts(w, receipt.command.command_id)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", attempts: ["1:SUBMIT:1"] });
    expectNoUserKept(w);
  });

  it("F12 after re-auth the command offers reconcile first; a new action waits for it; the old session's user is not kept (UXB-T059)", async () => {
    const w = world();
    w.authority.script({ claim: "FAIL" });
    const { commandId } = await approved(w);
    const reauthed = req({ sessionVersion: 2 });
    const read = await w.proc.reads.read(reauthed, actor, commandId);
    expect(read).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST" });
    expect((read as unknown as x.AiNativeCommandSummary).next_action_ids[0]).toBe("commands.reconcile");
    expect((await rejection(retry(w, commandId, reauthed))).code).toBe("COMMAND_NOT_RETRYABLE");
    const rec = await reconcile(w, commandId, reauthed);
    expect(rec.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND" });
    expect(w.authority.creates().at(-1)!.user).toBe(reauthed);
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 2, state: "ADMITTED" });
    // Route 7 is member-readable; routes 8–9 are the approver's only (one neutral 403), and the peer's writes reach no upstream call.
    w.memory.addMember(WS, "usr_flt_peer");
    const peer = { actorUserId: "usr_flt_peer", workspaceId: WS };
    const peerUser = req({ userId: "usr_flt_peer" });
    expect(await w.proc.reads.read(peerUser, peer, commandId)).toMatchObject({ state: "ADMITTED" });
    const creates = w.authority.creates().length;
    for (const refused of [
      await rejection(w.proc.commands.reconcile(peerUser, peer, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, "p1")),
      await rejection(w.proc.commands.retryDispatch(peerUser, peer, commandId, { expected_command_seq: seqOf(w, commandId), idempotency_key: key() }, "p2")),
    ]) expect([refused.code, refused.status]).toEqual(["COMMAND_NOT_READABLE", 403]);
    expect(w.authority.creates().length).toBe(creates);
    expectNoUserKept(w);
  });

  it("F13 dispatch flag off mid-flight → the in-flight call completes and is recorded; reconcile verifies only, never replays (G:1759)", async () => {
    const w = world();
    w.authority.onCreate = () => { (w.config as { FEATURE_AI_NATIVE_DISPATCH: string }).FEATURE_AI_NATIVE_DISPATCH = "false"; };
    const { receipt, commandId } = await approved(w);
    expect(w.config.FEATURE_AI_NATIVE_DISPATCH).toBe("false");
    expect(receipt.command).toMatchObject({ state: "ADMITTED", link_verified: true });
    expect((await reconcile(w, commandId)).reconcile).toMatchObject({ method: "RUN_ID_VERIFY", answer: "FOUND" });
    expect(await facts(w, commandId)).toMatchObject({ runs: 1, creates: 1, state: "ADMITTED", outcomes: ["1:ADMITTED"], allowance: 1 });
    expect((await w.proc.axis.read(USER, WS, SESSION, 1))!.actions.find((row) => row.action_id === "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF" });
    expectNoUserKept(w);

    const u = world();
    u.authority.script({ claim: "FAIL" });
    u.authority.onCreate = () => { (u.config as { FEATURE_AI_NATIVE_DISPATCH: string }).FEATURE_AI_NATIVE_DISPATCH = "false"; };
    const out = await approved(u);
    expect(out.receipt.command.state).toBe("OUTCOME_UNKNOWN");
    const rec = await reconcile(u, out.commandId);
    expect(rec.reconcile).toMatchObject({ method: "NONE", answer: "UNKNOWN" });
    expect(u.memory.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ replay_skipped: "AI_NATIVE_DISPATCH_NOT_ENABLED" });
    expect([u.authority.creates().length, u.authority.count("preflightGet")]).toEqual([1, 0]);
    const stale = await u.proc.dispatcher.start(out.commandId, req(), "req-off", { actor, fencingToken: commandRow(u, out.commandId).fencing_token,
      deadlineUtcMs: u.clock.now() + 1_000, signal: new AbortController().signal });
    expect(stale.outcome).toBe("NOT_STARTED");
    expect(await facts(u, out.commandId)).toMatchObject({ runs: 1, creates: 1, state: "OUTCOME_UNKNOWN" });
    expectNoUserKept(u);
  });

  it("F14 FIXTURE runtime: every row and card says FIXTURE and ends FAILED_BEFORE_ADMISSION (BR-69); a REAL command is never sent or relabelled in a FIXTURE deployment", async () => {
    const fixture = new FixtureRunAdmission();
    const calls: string[] = [];
    const spied = new Proxy(fixture, { get: (target, prop, receiver) => {
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === "function" ? (...args: unknown[]) => { calls.push(String(prop)); return (value as (...a: unknown[]) => unknown).apply(target, args); } : value;
    } });
    const w = world({ config: { FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" }, admission: spied });
    const { plan, receipt, commandId } = await approved(w);
    expect(plan.runtime).toBe("FIXTURE");
    expect(receipt.command).toMatchObject({ runtime: "FIXTURE", state: "FAILED_BEFORE_ADMISSION", reason_code: "RUN_ADMISSION_NOT_ESTABLISHED" });
    expect(w.memory.state.revisions.every((row) => row.runtime === "FIXTURE")).toBe(true);
    expect(w.memory.state.commands.every((row) => row.runtime === "FIXTURE")).toBe(true);
    expect(calls).toEqual(["preflight"]);
    expect(await facts(w, commandId)).toMatchObject({ runs: 0, creates: 0, attempts: [], allowance: 0, axes: { experiment: { runtime: "FIXTURE" }, run: null } });
    expect((await rejection(reconcile(w, commandId))).code).toBe("RECONCILE_NOT_APPLICABLE");
    expect((await rejection(retry(w, commandId))).code).toBe("COMMAND_NOT_RETRYABLE");
    const tools = new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_EXPERIMENT_TOOL_SERVICES
      ? ({ experiments: w.proc.experiments, sources: { agentSource: async (_a: unknown, source: typeof ALPHA) => ({ kind: "REGISTERED_ALPHA_VERSION", ...source, digest: `sha256:${"c".repeat(64)}` }) } } as T)
      : null) });
    const context: ToolExecutionContext = { contextRevision: 1, manifest: {} as never, pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA.alpha_id } as AiNativeContextRef], actorUserId: USER,
      workspaceId: WS, nowUtcMs: w.clock.t, taskId: newAiNativeId("tsk"), turnId: newAiNativeId("trn"), attemptId: newAiNativeId("att"), toolCallId: "tc_flt01" };
    const prepared = await tools.execute("experiments.prepare", { question: "Fixture probe?", source: ALPHA, data: spec().data, windows, pins: { rsi_length: 14 }, random_seed: 7 }, context);
    expect(prepared.card).toMatchObject({ kind: "EXPERIMENT_PLAN", runtime: "FIXTURE" });
    expectNoUserKept(w);

    // A REAL command (an earlier deployment) under a FIXTURE deployment: never sent through the fixture binding, read as RUNTIME_MISMATCH, still REAL.
    const real = world();
    const admitted = await approved(real);
    const unknownWorld = world();
    unknownWorld.authority.script({ claim: "FAIL" });
    const unknown = await approved(unknownWorld);
    for (const [r, out] of [[real, admitted], [unknownWorld, unknown]] as const) {
      calls.length = 0;
      (r.config as { FEATURE_AI_NATIVE_FIXTURE_RUNS: string }).FEATURE_AI_NATIVE_FIXTURE_RUNS = "true";
      r.admission = spied;
      r.crash();
      const read = await r.proc.reads.read(req(), actor, out.commandId);
      expect(read).toMatchObject(out === admitted
        ? { runtime: "REAL", state: "ADMITTED", observation: { progress: { absence: "NOT_READABLE", reason: expect.stringMatching(/^RUNTIME_MISMATCH/) }, evidence: { state: "NOT_READABLE" } } }
        : { runtime: "REAL", state: "OUTCOME_UNKNOWN", observation: { progress: { absence: "NOT_BOUND" }, evidence: { state: "UNBOUND" } } });
      if (out === unknown) {
        const rec = await reconcile(r, out.commandId);
        expect(r.memory.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ replay_skipped: "RUNTIME_CANNOT_REPLAY" });
        expect(rec.command.runtime).toBe("REAL");
      }
      expect(calls).toEqual([]);
      expect(r.memory.state.commands.every((row) => row.runtime === "REAL")).toBe(true);
      expect((await r.proc.axis.read(USER, WS, SESSION, 1))!.axes.experiment).toMatchObject({ runtime: "REAL" });
      expectNoUserKept(r);
    }
  });
});

// ======================================================================== findings

describe("S5-D1 · findings (it.fails = a product bug outside D1's edit scope, reported to the lead)", () => {
  it("FND-1 after a RUN_ID_VERIFY FOUND receipt the snapshot run axis and GET experiment read link_verified true (one rule with routes 7–9, fixed in B1-F1)", async () => {
    const w = world();
    let unavailable = true;
    w.authority.specOverride = () => (unavailable ? { kind: "REFUSED", status: 503, code: "RESEARCH_PROGRESS_UNAVAILABLE", message: null, details: null } : null);
    const out = await approved(w);
    expect(out.receipt.command.link_verified).toBe(false);
    unavailable = false;
    const verified = await reconcile(w, out.commandId);
    // Routes 7–9 read the receipt (toCommandSummary with reconciles): true.
    expect(verified.command.link_verified).toBe(true);
    // The snapshot axis and the experiment read now apply the same rule (the state row is append-only; a verify writes no row, the receipt counts).
    expect((await w.proc.axis.read(USER, WS, SESSION, 1))!.axes.run).toMatchObject({ link_verified: true });
    expect((await w.proc.experiments.get(actor, out.experimentId)).commands[0]).toMatchObject({ link_verified: true });
  });
});

// ======================================================================== routes (F12 401, F13 404)

async function boot(flags: Record<string, string>) {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

describe("S5-D1 · routes: F12 no session → 401 before any upstream call; F13 dispatch off → new approvals 404", () => {
  let on: Awaited<ReturnType<typeof boot>>;
  let off: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    on = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true" });
    off = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false" });
  });

  afterAll(async () => {
    for (const item of [on, off]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("F12 retry / reconcile / read without a session answer 401 and the run authority sees no call", async () => {
    const admission = on.app.get(AI_NATIVE_RUN_ADMISSION, { strict: false }) as AiNativeRunAdmission;
    const seen: string[] = [];
    for (const method of ["preflight", "preflightGet", "create", "requestedSpec", "progress", "evidenceAvailability"] as const) {
      Object.defineProperty(admission, method, { configurable: true, value: async () => { seen.push(method); return { kind: "FAILED" }; } });
    }
    const CMD = "cmd_aaaaaaaaaaaaaaaaaaaa";
    for (const [method, url] of [["POST", `commands/${CMD}/reconcile`], ["POST", `commands/${CMD}/dispatch`], ["GET", `commands/${CMD}`]] as const) {
      const answer = await on.app.inject({ method, url: `/api/v1/quantbt/ai-native/${url}`, headers: { origin: "https://portal.primusspark.com" },
        payload: method === "POST" ? { expected_command_seq: 3, idempotency_key: "flt-route-0001" } : undefined });
      expect(answer.statusCode, url).toBe(401);
    }
    expect(seen).toEqual([]);
  });

  it("F13 with the dispatch flag off a new approval is 404 AI_NATIVE_DISPATCH_NOT_ENABLED before the session guard", async () => {
    const answer = await off.app.inject({ method: "POST", url: "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/approvals", payload: {} });
    expect(answer.statusCode).toBe(404);
    expect(answer.json().error.code).toBe("AI_NATIVE_DISPATCH_NOT_ENABLED");
  });
});
