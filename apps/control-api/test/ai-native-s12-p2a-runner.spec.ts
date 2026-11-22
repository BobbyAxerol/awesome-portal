/**
 * S12-P2A · QF-04-14 / QE-T036 / A2 §9.6: the durable backend runner of the
 * consented continuation of a finite approved batch, on the in-memory store
 * with the scripted run authority (the S6-B2 / S11-B5 harness). The
 * PostgreSQL lane (migration 171, lease SQL, the FOR UPDATE fence) is in
 * `ai-native-s12-p2a.db.spec.ts` (skips without TEST_DATABASE_URL).
 *
 * Proves: with no page at all a pass steps the next approved node through
 * route 12 (same gates, pacing, budget, the node's own client intent);
 * closing the page cannot stop it; Stop continuation, expiry mid-batch and a
 * revocation stop it; a restarted runner takes over an expired lease and
 * never re-creates an admitted run; two runners never double-step (lease +
 * fencing: the loser writes nothing); the START's person is re-checked at
 * each step (gone, inactive, no ADMIN for REAL, membership ended) and never
 * fabricated or kept; a page step and a runner step share one key and replay
 * each other; NOT_DEPLOYED is typed and steps nothing; the three-axis
 * projection maps every continuation state.
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeBatchRunnerService, type BatchRunnerConfig } from "../src/ai-native/experiments/dispatch/batch-runner.service";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import type { AiNativeRunnerActorResolver } from "../src/ai-native/experiments/dispatch/runner-actor";
import { AiNativeBatchRunnerMemoryStore } from "../src/ai-native/experiments/dispatch/runner.memory-store";
import { continuationStepKey, RUNNER_PRESENCE_WINDOW_MS, RUNNER_RETRY_AFTER_MS, RUNNER_TICK_MS, runnerActorRefusal, runnerStatusOf } from "../src/ai-native/experiments/runner.logic";
import { AiNativeLoopSummaryService } from "../src/ai-native/loop/loop-summary.service";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, ProcessStore, ScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const WS = "ws_s12p2a_a";
const USER = "usr_s12p2a_a";
const SESSION = "ses_sbfaaaaaaaaaaaaaaaab";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_s12p2a_imported", alpha_version_id: "av_s12p2a_imported_1_0_0" };
let keySeq = 0;
const key = () => `s12p2a-key-${String(++keySeq).padStart(6, "0")}`;
const admin = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: USER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig & BatchRunnerConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as Cfg;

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
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
/** Four EXECUTE nodes: a.w1 (dispatched on approve), then b.w1, a.w2, b.w2 in dispatch order. */
const batchSpec = (): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" }],
  window_sets: [W1, W2], baseline_config_key: "a", reuse: [], dispatch_order: ["a.w1", "b.w1", "a.w2", "b.w2"], derive_from: null,
});
const compileFacts = (): CompileFacts => ({ source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [{
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null });
const compiler = {
  facts: async () => compileFacts(),
  verifyReuse: async (_user: unknown, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> => items.map((item) => ({ ...item, outcome: "VERIFIED" as const,
    native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id, status: "COMPLETED", readiness: "SEALED" } })),
};

/** The person store a deployment reads (UsersRepository.findById in the app); `lookups` counts reads. */
class Directory implements AiNativeRunnerActorResolver {
  users = new Map<string, PortalUser>([[USER, admin()]]);
  lookups = 0;
  async resolve(userId: string): Promise<PortalUser | null> {
    this.lookups += 1;
    return this.users.get(userId) ?? null;
  }
}

function world(config: Partial<Cfg> = {}) {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const cfg = { ...baseConfig, ...config } as Cfg;
  const runnerStore = new AiNativeBatchRunnerMemoryStore(memory);
  const directory = new Directory();
  /** One process: its own services over the shared database (memory); `resolver: null` = no actor resolver bound. */
  const spawn = (resolver: AiNativeRunnerActorResolver | null = directory, processConfig: Cfg = cfg) => {
    const store = new ProcessStore(memory);
    const dispatcher = new AiNativeDispatcherService(store, clock, processConfig, authority);
    const pacing = new AiNativeDispatchPacingService(store, clock, processConfig, authority);
    const experiments = new AiNativeExperimentsService(store, clock, processConfig, compiler as never, null, null, dispatcher, pacing);
    const remaining = new AiNativeDispatchRemainingService(store, clock, processConfig, dispatcher, pacing, experiments);
    const runner = new AiNativeBatchRunnerService(store, runnerStore, clock, processConfig, remaining, dispatcher, resolver);
    const continuations = new AiNativeBatchContinuationService(store, clock, processConfig, experiments, null);
    const revocations = new AiNativeApprovalRevokeService(store, clock, experiments);
    return { store, dispatcher, experiments, remaining, runner, continuations, revocations };
  };
  return { memory, clock, authority, runnerStore, directory, cfg, spawn, proc: spawn() };
}
type World = ReturnType<typeof world>;

async function approvedBatch(w: World) {
  const { result } = await w.proc.experiments.create(admin(), actor, { question: "Does RSI 9 beat RSI 14 on two windows?", idempotency_key: key(), session_id: SESSION });
  const experimentId = result.experiment.experiment_id;
  const { plan } = await w.proc.experiments.compile(admin(), actor, experimentId, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  const { receipt } = await w.proc.experiments.approve(admin(), actor, experimentId, {
    plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
    node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
    consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
  } as x.AiNativeApprovalCreateRequest, `req-${key()}`);
  expect(receipt.command.state).toBe("ADMITTED");
  return { experimentId, plan, approvalId: receipt.approval.approval_id, first: receipt.command.command_id };
}
const nodeOf = (plan: x.AiNativePlanRevision, nodeKey: string) => plan.nodes.find((node) => node.node_key === nodeKey)!.node_id;
const start = (w: World, experimentId: string, planRevisionId: string, seq = 0) =>
  w.proc.continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key() });
const stop = (w: World, experimentId: string, planRevisionId: string, seq: number) =>
  w.proc.continuations.continuation(actor, experimentId, { action: "STOP", plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key() });
const commandOfNode = (w: World, nodeId: string) => w.memory.state.commands.find((row) => row.node_id === nodeId) ?? null;
const runOf = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).find((row) => row.run_id !== null)?.run_id ?? null;
const complete = (w: World, commandId: string) => {
  const run = runOf(w, commandId);
  expect(run).not.toBeNull();
  w.authority.completed.add(run!);
};
const lease = (w: World, experimentId: string) => w.memory.state.runnerLeases?.find((row) => row.experiment_id === experimentId) ?? null;
function expectOneRunPerIntent(w: World): void {
  for (const command of w.memory.state.commands) expect(w.authority.runCount(command.client_intent_id), command.client_intent_id).toBeLessThanOrEqual(1);
}
function holds(root: unknown, users: ReadonlySet<unknown>, depth = 0, seen = new Set<unknown>()): boolean {
  if (users.has(root)) return true;
  if (typeof root !== "object" || root === null || depth > 6 || seen.has(root) || root instanceof ScriptedRunAuthority || root instanceof Date || root instanceof Directory) return false;
  seen.add(root);
  const values = root instanceof Map ? [...root.values(), ...root.keys()] : root instanceof Set ? [...root.values()] : Object.values(root as Record<string, unknown>);
  return values.some((value) => holds(value, users, depth + 1, seen));
}

// A3-E (A3 §10.2 last row): a START from a Portal session pins its durable grant (DISPATCH, approval, account generation, expiry).
const SESSION_AUTHORITY = { portalSessionId: "ses_a3erunnerauthaaaaaaa", userGeneration: 1, absoluteExpiresAtUtcMs: 1_790_950_000_000 + 600_000 };
const startFromSession = (w: World, experimentId: string, planRevisionId: string, seq = 0) =>
  w.proc.continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key() },
    SESSION_AUTHORITY);

// ======================================================================== durable background stepping

describe("S12-P2A · QF-04-14 durable batch continuation runner", () => {
  it("with no page at all, passes step every remaining node through route 12 (pacing defers, DONE after the last); one run per intent; nothing kept", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    // The page is closed: nobody calls route 12. The previous run is still active → the pass defers (nothing written but the lease row).
    expect(await w.proc.runner.pass()).toBe(1);
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "DEFERRED", last_reason_code: "DISPATCH_PACING_ACTIVE", fencing_token: 1 });
    expect(commandOfNode(w, nodeOf(plan, "b.w1"))).toBeNull();
    let status = await w.proc.runner.status(actor, experimentId);
    expect(status).toMatchObject({ consent_state: "ACTIVE", execution_state: "WAITING_RESOURCE", execution_reason_code: "DISPATCH_PACING_ACTIVE",
      runner_presence: { state: "PRESENT", reason_code: null }, driver: "BACKEND_RUNNER" });
    let previous = first;
    for (const nodeKey of ["b.w1", "a.w2", "b.w2"]) {
      complete(w, previous);
      await w.proc.runner.pass();
      const command = commandOfNode(w, nodeOf(plan, nodeKey))!;
      expect(command, nodeKey).not.toBeNull();
      expect(w.authority.creates(command.client_intent_id)).toHaveLength(1);
      expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STEPPED", last_node_id: nodeOf(plan, nodeKey) });
      previous = command.command_id;
    }
    complete(w, previous);
    await w.proc.runner.pass();
    expect(lease(w, experimentId)?.last_outcome).toBe("DONE");
    status = await w.proc.runner.status(actor, experimentId);
    expect(status).toMatchObject({ consent_state: "ACTIVE", execution_state: "DONE", driver: "NONE", continuation: { state: "DONE" } });
    openApiValidator(DOCUMENT, "AiNativeBatchRunnerStatus").assert(status);
    expect(x.AiNativeBatchRunnerStatusSchema.safeParse(status).success).toBe(true);
    // A finished START is never a candidate again.
    expect(await w.runnerStore.candidates(w.clock.t, 8)).toEqual([]);
    expectOneRunPerIntent(w);
    // The resolved person is an argument of one call: nothing in the runner, its stores or the database keeps it.
    const users = new Set<unknown>([...w.authority.usersSeen(), ...w.directory.users.values()]);
    for (const [name, object] of Object.entries(w.proc)) expect(holds(object, users), name).toBe(false);
    expect(holds(w.memory.state, users)).toBe(false);
    // The audit row of each step says it was a continuation step (CONTINUATION_STEP), under the START's person.
    expect(w.memory.state.audit.filter((row) => row.reason_code === "CONTINUATION_STEP").every((row) => row.actor_user_id === USER)).toBe(true);
  });

  it("a page step and a runner step share one key (`continue:<cid>:<node>`): whichever comes second replays, no second create", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    const c = (await start(w, experimentId, plan.plan_revision_id)).receipt.continuation;
    complete(w, first);
    await w.proc.runner.pass();
    const node = nodeOf(plan, "b.w1");
    const command = commandOfNode(w, node)!;
    // The page (fallback driver, still open) sends its step for the same node with the same key and body: a replay.
    const page = await w.proc.remaining.dispatchRemaining(admin(), actor, experimentId, { plan_revision_id: plan.plan_revision_id, continuation_id: c.continuation_id!,
      idempotency_key: continuationStepKey(c.continuation_id!, node) }, `req-${key()}`);
    expect(page.replayed).toBe(true);
    expect(page.result.command.command_id).toBe(command.command_id);
    expect(w.authority.creates(command.client_intent_id)).toHaveLength(1);
  });

  it("Stop continuation stops it: the next pass sends nothing, the START is final; admitted runs are untouched", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    await stop(w, experimentId, plan.plan_revision_id, 1);
    complete(w, first);
    const creates = w.authority.calls.length;
    expect(await w.proc.runner.pass()).toBe(0); // the newest row is a STOP: not a candidate
    expect(w.authority.calls.length).toBe(creates);
    expect(await w.proc.runner.status(actor, experimentId)).toMatchObject({ consent_state: "STOPPED", consent_reason_code: "USER_STOPPED", execution_state: "IDLE",
      driver: "NONE" });
    expect(w.authority.calls.filter((call) => String(call.method).toLowerCase().includes("cancel"))).toEqual([]);
  });

  it("expiry mid-batch: one node stepped, then the approval expires → STOPPED APPROVAL_EXPIRED, nothing more is sent; consent EXPIRED", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    await w.proc.runner.pass();
    const stepped = commandOfNode(w, nodeOf(plan, "b.w1"))!;
    complete(w, stepped.command_id);
    w.clock.t += 1_800_001;
    const before = w.memory.state.commands.length;
    await w.proc.runner.pass();
    expect(w.memory.state.commands.length).toBe(before);
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STOPPED", last_reason_code: "APPROVAL_EXPIRED" });
    expect(await w.proc.runner.status(actor, experimentId)).toMatchObject({ consent_state: "EXPIRED", execution_state: "WAITING_APPROVAL",
      execution_reason_code: "APPROVAL_EXPIRED", driver: "NONE" });
    expect(await w.runnerStore.candidates(w.clock.t, 8)).toEqual([]);
  });

  it("revoke: the approval revoked mid-batch → STOPPED APPROVAL_REVOKED, nothing more is sent; consent REVOKED", async () => {
    const w = world();
    const { experimentId, plan, approvalId, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    await w.proc.revocations.revoke(actor, approvalId, { idempotency_key: key() });
    complete(w, first);
    const before = w.memory.state.commands.length;
    await w.proc.runner.pass();
    expect(w.memory.state.commands.length).toBe(before);
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STOPPED", last_reason_code: "APPROVAL_REVOKED" });
    expect(await w.proc.runner.status(actor, experimentId)).toMatchObject({ consent_state: "REVOKED", consent_reason_code: "APPROVAL_REVOKED" });
  });

  it("restart: a runner that died mid-step leaves its lease; another process takes it after expiry with a higher token and never re-creates an admitted run", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    // Process A claims and steps b.w1, then dies before it settles (no settle → the lease stays live).
    const a = w.proc.runner;
    await w.runnerStore.heartbeat(a.runnerId, w.clock.t);
    const [candidate] = await w.runnerStore.candidates(w.clock.t, 1);
    const token = (await w.runnerStore.claim({ candidate: candidate!, runnerId: a.runnerId, nowUtcMs: w.clock.t, leaseMs: a.leaseMs() }))!;
    expect(await a.step(candidate!, token)).toMatchObject({ outcome: "STEPPED", nodeId: nodeOf(plan, "b.w1") });
    w.proc.store.kill();
    const b = w.spawn();
    // While A's lease is live, B skips the experiment.
    expect(await b.runner.pass()).toBe(0);
    w.clock.t += a.leaseMs() + 1;
    complete(w, commandOfNode(w, nodeOf(plan, "b.w1"))!.command_id);
    expect(await b.runner.pass()).toBe(1);
    expect(lease(w, experimentId)).toMatchObject({ runner_id: b.runner.runnerId, fencing_token: token + 1, last_outcome: "STEPPED", last_node_id: nodeOf(plan, "a.w2") });
    expectOneRunPerIntent(w);
    expect(w.authority.creates(commandOfNode(w, nodeOf(plan, "b.w1"))!.client_intent_id)).toHaveLength(1);
  });

  it("two runners: concurrent passes step the experiment once (the lease); a runner whose lease was taken writes nothing (the fence in route 12's claim)", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    const other = w.spawn();
    const counts = await Promise.all([w.proc.runner.pass(), other.runner.pass()]);
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(1);
    const stepped = commandOfNode(w, nodeOf(plan, "b.w1"))!;
    expect(w.authority.creates(stepped.client_intent_id)).toHaveLength(1);
    expect(commandOfNode(w, nodeOf(plan, "a.w2"))).toBeNull();
    // Fence: A claims (token n), its lease expires, B claims (token n + 1); A's late step is refused inside the claim unit.
    complete(w, stepped.command_id);
    w.clock.t += 1;
    await w.runnerStore.heartbeat(w.proc.runner.runnerId, w.clock.t);
    await w.runnerStore.heartbeat(other.runner.runnerId, w.clock.t);
    const [candidate] = await w.runnerStore.candidates(w.clock.t, 1);
    const tokenA = (await w.runnerStore.claim({ candidate: candidate!, runnerId: w.proc.runner.runnerId, nowUtcMs: w.clock.t, leaseMs: 1_000 }))!;
    w.clock.t += 1_001;
    const tokenB = (await w.runnerStore.claim({ candidate: candidate!, runnerId: other.runner.runnerId, nowUtcMs: w.clock.t, leaseMs: 60_000 }))!;
    expect(tokenB).toBe(tokenA + 1);
    const before = JSON.stringify([w.memory.state.commands, w.memory.state.states, w.memory.state.receipts]);
    expect(await w.proc.runner.step(candidate!, tokenA)).toMatchObject({ outcome: "LEASE_LOST", reasonCode: "RUNNER_LEASE_LOST" });
    expect(JSON.stringify([w.memory.state.commands, w.memory.state.states, w.memory.state.receipts])).toBe(before);
    expect(await w.runnerStore.settle({ experimentId, runnerId: w.proc.runner.runnerId, token: tokenA, outcome: "LEASE_LOST", reasonCode: null, nodeId: null,
      nowUtcMs: w.clock.t })).toBe(false);
    expect(await other.runner.step(candidate!, tokenB)).toMatchObject({ outcome: "STEPPED", nodeId: nodeOf(plan, "a.w2") });
    expectOneRunPerIntent(w);
  });

  it("the START's person is re-read and re-checked at each step: gone, inactive, archived, no ADMIN for REAL, membership ended → nothing sent", async () => {
    for (const change of ["gone", "disabled", "archived", "password", "role", "membership"] as const) {
      const w = world();
      const { experimentId, plan, first } = await approvedBatch(w);
      await start(w, experimentId, plan.plan_revision_id);
      complete(w, first);
      if (change === "gone") w.directory.users.delete(USER);
      if (change === "disabled") w.directory.users.set(USER, admin({ status: "DISABLED" }));
      if (change === "archived") w.directory.users.set(USER, admin({ archivedAt: new Date(0) }));
      if (change === "password") w.directory.users.set(USER, admin({ mustChangePassword: true }));
      if (change === "role") w.directory.users.set(USER, admin({ role: "USER" }));
      if (change === "membership") w.memory.removeMember(WS, USER);
      const before = w.memory.state.commands.length;
      await w.proc.runner.pass();
      expect(w.memory.state.commands.length, change).toBe(before);
      const expected = { gone: ["ACTOR_INELIGIBLE", "ACTOR_NOT_FOUND"], disabled: ["ACTOR_INELIGIBLE", "ACTOR_NOT_ACTIVE"], archived: ["ACTOR_INELIGIBLE", "ACTOR_NOT_ACTIVE"],
        password: ["ACTOR_INELIGIBLE", "ACTOR_PASSWORD_CHANGE_REQUIRED"], role: ["ACTOR_INELIGIBLE", "ACTOR_ROLE_NOT_PERMITTED"],
        membership: ["ACTOR_INELIGIBLE", "ACTOR_NOT_MEMBER"] }[change];
      expect([lease(w, experimentId)?.last_outcome, lease(w, experimentId)?.last_reason_code], change).toEqual(expected);
      if (change !== "membership") {
        expect(await w.proc.runner.status(actor, experimentId), change).toMatchObject({ consent_state: "ACTIVE", execution_state: "FAILED", execution_reason_code: expected[1] });
      }
    }
    // FIXTURE runtime admission does not need ADMIN; the other checks stay.
    expect(runnerActorRefusal(admin({ role: "USER" }), "FIXTURE")).toBeNull();
    expect(runnerActorRefusal(admin({ role: "USER" }), "REAL")).toBe("ACTOR_ROLE_NOT_PERMITTED");
  });

  // S12-P9 (DX-337, code review #3): a step that cannot progress is not re-stepped on every tick (it would hold one of the pass's slots forever).
  it("HELD / REFUSED / ACTOR_INELIGIBLE back off: the same START is a candidate again only after RUNNER_RETRY_AFTER_MS; other outcomes stay immediate", async () => {
    for (const outcome of ["HELD", "REFUSED", "ACTOR_INELIGIBLE", "DEFERRED", "STEPPED"] as const) {
      const w = world();
      const { experimentId, plan } = await approvedBatch(w);
      await start(w, experimentId, plan.plan_revision_id);
      await w.runnerStore.heartbeat("bri_test", w.clock.t);
      const [candidate] = await w.runnerStore.candidates(w.clock.t, 1);
      const token = (await w.runnerStore.claim({ candidate: candidate!, runnerId: "bri_test", nowUtcMs: w.clock.t, leaseMs: 1_000 }))!;
      expect(await w.runnerStore.settle({ experimentId, runnerId: "bri_test", token, outcome, reasonCode: null, nodeId: null, nowUtcMs: w.clock.t })).toBe(true);
      const wait = RUNNER_RETRY_AFTER_MS[outcome] ?? 0;
      const ids = async () => (await w.runnerStore.candidates(w.clock.t, 8)).map((row) => row.experiment_id);
      if (wait > 0) {
        expect(wait, outcome).toBeGreaterThan(RUNNER_TICK_MS);
        w.clock.t += wait - 1;
        expect(await ids(), outcome).toEqual([]);
        w.clock.t += 1;
      }
      expect(await ids(), outcome).toEqual([experimentId]);
    }
  });

  // S12-P10 (recheck LOW-5): a 5xx from route 12 is transient (the authority or the database is unavailable for a moment), not a refusal.
  it("a transient 5xx in a step settles DEFERRED (next tick), not REFUSED (60 s); a 4xx refusal still backs off", async () => {
    for (const [status, outcome] of [[503, "DEFERRED"], [409, "REFUSED"]] as const) {
      const w = world();
      const { experimentId, plan } = await approvedBatch(w);
      await start(w, experimentId, plan.plan_revision_id);
      w.proc.remaining.dispatchRemaining = async () => { throw new AiNativeError("AI_NATIVE_SESSION_UNAVAILABLE", "unavailable for a moment", status); };
      complete(w, commandOfNode(w, nodeOf(plan, "a.w1"))!.command_id);
      await w.proc.runner.pass();
      expect(lease(w, experimentId), String(status)).toMatchObject({ last_outcome: outcome, last_reason_code: "AI_NATIVE_SESSION_UNAVAILABLE" });
      expect((await w.runnerStore.candidates(w.clock.t, 8)).map((row) => row.experiment_id), String(status)).toEqual(outcome === "DEFERRED" ? [experimentId] : []);
    }
  });

  it("a person who left and rejoined after START: the consent ended with the old membership (rule 1b) → STOPPED, the runner sends nothing", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    w.memory.removeMember(WS, USER);
    w.memory.addMember(WS, USER, w.clock.t + 1);
    w.clock.t += 2;
    const before = w.memory.state.commands.length;
    await w.proc.runner.pass();
    expect(w.memory.state.commands.length).toBe(before);
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STOPPED", last_reason_code: "APPROVER_MEMBERSHIP_ENDED" });
    expect(await w.proc.runner.status(actor, experimentId)).toMatchObject({ consent_state: "REVOKED", consent_reason_code: "APPROVER_MEMBERSHIP_ENDED" });
  });

  it("NOT_DEPLOYED is typed and fail-closed: no resolver bound, flags off or dependency flags off → no pass steps; the page path is the labelled fallback", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    const unbound = w.spawn(null);
    expect(unbound.runner.deployment()).toEqual({ deployed: false, reason_code: "RUNNER_ACTOR_RESOLVER_ABSENT" });
    expect(await unbound.runner.pass()).toBe(0);
    expect(commandOfNode(w, nodeOf(plan, "b.w1"))).toBeNull();
    expect(await unbound.runner.status(actor, experimentId)).toMatchObject({ consent_state: "ACTIVE", execution_state: "IDLE",
      runner_presence: { state: "NOT_DEPLOYED", heartbeat_at_utc_ms: null, reason_code: "RUNNER_ACTOR_RESOLVER_ABSENT" }, driver: "PAGE_FALLBACK" });
    expect(w.spawn(w.directory, { ...w.cfg, FEATURE_AI_NATIVE_BATCH: "false" }).runner.deployment()).toEqual({ deployed: false, reason_code: "RUNNER_FLAGS_OFF" });
    expect(w.spawn(w.directory, { ...w.cfg, FEATURE_RESEARCH_PROGRESS: "false" } as Cfg).runner.deployment())
      .toEqual({ deployed: false, reason_code: "RUNNER_DEPENDENCY_REQUIRED" });
    expect(w.directory.lookups).toBe(0);
    // Deployed but no heartbeat within the window: ABSENT (stale), the page falls back.
    await w.proc.runner.pass();
    w.clock.t += RUNNER_PRESENCE_WINDOW_MS + 1;
    expect((await w.proc.runner.status(actor, experimentId)).runner_presence).toMatchObject({ state: "ABSENT", reason_code: "RUNNER_HEARTBEAT_STALE" });
    expect((await w.proc.runner.status(actor, experimentId)).driver).toBe("PAGE_FALLBACK");
  });

  it("START kicks the runner: the first step does not wait for the next tick", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    complete(w, first);
    const kicks: string[] = [];
    const continuations = new AiNativeBatchContinuationService(w.proc.store, w.clock, w.cfg, w.proc.experiments, { kick: () => { kicks.push("kick"); } });
    await continuations.continuation(actor, experimentId, { action: "START", plan_revision_id: plan.plan_revision_id, expected_continuation_seq: 0, idempotency_key: key() });
    expect(kicks).toEqual(["kick"]);
  });
});

// ======================================================================== the three-axis projection (pure)

describe("S12-P2A · runnerStatusOf maps consent, execution and presence separately", () => {
  const c = (state: x.AiNativeBatchContinuation["state"], reason: string | null = null): x.AiNativeBatchContinuation => ({
    continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", approval_id: "apv_aaaaaaaaaaaaaaaaaaaa",
    plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", seq: 1, state, reason_code: reason, next_node_id: null, started_at_utc_ms: 1, stopped_at_utc_ms: null });
  const facts = (continuation: x.AiNativeBatchContinuation | null, extra: Partial<Parameters<typeof runnerStatusOf>[0]> = {}) => runnerStatusOf({
    experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa", continuation, lease: null, newestHeartbeatUtcMs: 1_000, deployment: { deployed: true }, nowUtcMs: 2_000, ...extra });
  const row = (status: ReturnType<typeof runnerStatusOf>) => [status.consent_state, status.consent_reason_code, status.execution_state, status.execution_reason_code, status.driver];

  it("maps every continuation state and stop reason; consent ACTIVE never claims a running backend", () => {
    expect(row(facts(null))).toEqual(["NONE", null, "IDLE", null, "NONE"]);
    expect(row(facts(c("ACTIVE")))).toEqual(["ACTIVE", null, "IDLE", null, "BACKEND_RUNNER"]);
    expect(row(facts(c("HELD", "NODE_WAITING_RESOURCE")))).toEqual(["ACTIVE", null, "WAITING_RESOURCE", "NODE_WAITING_RESOURCE", "BACKEND_RUNNER"]);
    expect(row(facts(c("HELD", "RECONCILE_REQUIRED")))).toEqual(["ACTIVE", null, "WAITING_APPROVAL", "RECONCILE_REQUIRED", "BACKEND_RUNNER"]);
    expect(row(facts(c("DONE", "NOTHING_REMAINING")))).toEqual(["ACTIVE", null, "DONE", null, "NONE"]);
    expect(row(facts(c("STOPPED", "APPROVAL_EXPIRED")))).toEqual(["EXPIRED", "APPROVAL_EXPIRED", "WAITING_APPROVAL", "APPROVAL_EXPIRED", "NONE"]);
    expect(row(facts(c("STOPPED", "APPROVAL_REVOKED")))).toEqual(["REVOKED", "APPROVAL_REVOKED", "IDLE", null, "NONE"]);
    expect(row(facts(c("STOPPED", "APPROVER_MEMBERSHIP_ENDED")))).toEqual(["REVOKED", "APPROVER_MEMBERSHIP_ENDED", "IDLE", null, "NONE"]);
    expect(row(facts(c("STOPPED", "NODE_NEEDS_REVIEW")))).toEqual(["STOPPED", "NODE_NEEDS_REVIEW", "FAILED", "NODE_NEEDS_REVIEW", "NONE"]);
    for (const reason of ["USER_STOPPED", "PLAN_SUPERSEDED", "DISPATCH_PAUSED", "RUN_BUDGET_EXHAUSTED"]) {
      expect(row(facts(c("STOPPED", reason))), reason).toEqual(["STOPPED", reason, "IDLE", null, "NONE"]);
    }
    // Presence is its own axis: the same ACTIVE consent with no runner is PAGE_FALLBACK, never BACKEND_RUNNER.
    expect(facts(c("ACTIVE"), { deployment: { deployed: false, reason_code: "RUNNER_FLAGS_OFF" } })).toMatchObject({ consent_state: "ACTIVE", driver: "PAGE_FALLBACK",
      runner_presence: { state: "NOT_DEPLOYED", heartbeat_at_utc_ms: null, reason_code: "RUNNER_FLAGS_OFF" } });
    expect(facts(c("ACTIVE"), { newestHeartbeatUtcMs: null })).toMatchObject({ driver: "PAGE_FALLBACK", runner_presence: { state: "ABSENT", reason_code: "RUNNER_NEVER_SEEN" } });
  });

  it("execution follows this continuation's lease only: STEPPING while live, the last step after it; another START's lease is ignored", () => {
    const base = { experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", workspace_id: "ws_a", continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", runner_id: "bri_aaaaaaaaaaaaaaaaaaaa",
      fencing_token: 3, updated_at_utc_ms: 1_500 };
    expect(facts(c("ACTIVE"), { lease: { ...base, lease_expires_at_utc_ms: 3_000, last_outcome: null, last_reason_code: null, last_node_id: null, last_step_at_utc_ms: null } }))
      .toMatchObject({ execution_state: "STEPPING", last_step: null });
    const after = (outcome: "DEFERRED" | "REFUSED" | "ACTOR_INELIGIBLE" | "STEPPED", reason: string | null) => facts(c("ACTIVE"), { lease: { ...base, lease_expires_at_utc_ms: 1_500,
      last_outcome: outcome, last_reason_code: reason, last_node_id: "nod_aaaaaaaaaaaaaaaaaaaa", last_step_at_utc_ms: 1_500 } });
    expect(after("DEFERRED", "DISPATCH_PACING_ACTIVE")).toMatchObject({ execution_state: "WAITING_RESOURCE", execution_reason_code: "DISPATCH_PACING_ACTIVE",
      last_step: { outcome: "DEFERRED", node_id: "nod_aaaaaaaaaaaaaaaaaaaa", at_utc_ms: 1_500 } });
    expect(after("ACTOR_INELIGIBLE", "ACTOR_NOT_ACTIVE")).toMatchObject({ execution_state: "FAILED", execution_reason_code: "ACTOR_NOT_ACTIVE" });
    expect(after("REFUSED", "RUN_BUDGET_EXHAUSTED")).toMatchObject({ execution_state: "FAILED", execution_reason_code: "RUN_BUDGET_EXHAUSTED" });
    expect(after("STEPPED", null)).toMatchObject({ execution_state: "IDLE" });
    const other = facts(c("ACTIVE"), { lease: { ...base, continuation_id: "bcn_bbbbbbbbbbbbbbbbbbbb", lease_expires_at_utc_ms: 3_000, last_outcome: "DEFERRED",
      last_reason_code: "X_X", last_node_id: null, last_step_at_utc_ms: 1 } });
    expect(other).toMatchObject({ execution_state: "IDLE", last_step: null });
  });

  it("contract: the status agrees with the OpenAPI document; a status without the presence axis is refused by both", () => {
    const status = facts(c("ACTIVE"));
    openApiValidator(DOCUMENT, "AiNativeBatchRunnerStatus").assert(status);
    expect(x.AiNativeBatchRunnerStatusSchema.safeParse(status).success).toBe(true);
    const { runner_presence: _presence, ...without } = status;
    expect(openApiValidator(DOCUMENT, "AiNativeBatchRunnerStatus").check(without)).toBe(false);
    expect(x.AiNativeBatchRunnerStatusSchema.safeParse(without).success).toBe(false);
    expect(openApiValidator(DOCUMENT, "AiNativeBatchRunnerStatus").check({ ...status, consent_state: "RUNNING" })).toBe(false);
  });
});

// ======================================================================== QF-00-07 experiment terms of the Loop Map

describe("S12-P2A · Loop Map experiment counts (own approvals and experiments only)", () => {
  it("live nodes (ADMITTED without a terminal observation, unobserved split), plans ready, expired with unsent nodes, reconcile; another person's never count", async () => {
    const w = world();
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    sessions.addMember(WS, "usr_s12p2a_b");
    w.memory.addMember(WS, "usr_s12p2a_b");
    const loop = new AiNativeLoopSummaryService(sessions, w.clock, { FEATURE_AI_NATIVE_EXPERIMENTS: "true" }, w.memory, null);
    const { first } = await approvedBatch(w);
    let body = (await loop.summary({ actorUserId: USER }, WS)).body;
    expect(body.jobs).toMatchObject({ experiment_nodes: 1, experiment_nodes_unobserved: 1, analyses: null });
    expect(body.approvals.plans_ready).toBe(0);
    expect(body.absent.map((row) => row.part)).not.toContain("jobs.experiment_nodes");
    // A non-terminal observation keeps it live (observed); a terminal one ends it.
    w.memory.state.runObservations = { [first]: false };
    expect((await loop.summary({ actorUserId: USER }, WS)).body.jobs).toMatchObject({ experiment_nodes: 1, experiment_nodes_unobserved: 0 });
    w.memory.state.runObservations = { [first]: true };
    expect((await loop.summary({ actorUserId: USER }, WS)).body.jobs).toMatchObject({ experiment_nodes: 0, experiment_nodes_unobserved: 0 });
    // A second experiment compiled, not approved: one plan ready.
    const { result } = await w.proc.experiments.create(admin(), actor, { question: "And RSI 21?", idempotency_key: key(), session_id: SESSION });
    await w.proc.experiments.compile(admin(), actor, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
    expect((await loop.summary({ actorUserId: USER }, WS)).body.approvals.plans_ready).toBe(1);
    // The first approval expires with three approved nodes never sent: one expired attention item.
    w.clock.t += 1_800_001;
    body = (await loop.summary({ actorUserId: USER }, WS)).body;
    expect(body.attention).toMatchObject({ expired: 1, failed: 0, needs_action: 0 });
    // Another member of the workspace sees none of it.
    expect((await loop.summary({ actorUserId: "usr_s12p2a_b" }, WS)).body).toMatchObject({ jobs: { experiment_nodes: 0 }, approvals: { plans_ready: 0 },
      attention: { expired: 0 } });
  });
});

describe("A3-E · the batch START is a durable grant with its own bounds (A3 §10.2)", () => {
  it("the START row pins a DURABLE_GRANT: DISPATCH only, the approval and START refs, the account generation, the approval's expiry; no token", async () => {
    const w = world();
    const { experimentId, plan, approvalId } = await approvedBatch(w);
    await startFromSession(w, experimentId, plan.plan_revision_id);
    const row = w.memory.state.continuations!.find((item) => item.action === "START")!;
    const approval = w.memory.state.approvals.find((item) => item.approval_id === approvalId)!;
    expect(row.authority_binding).toEqual({
      schema_version: "ai_native.authority_binding.v1", kind: "DURABLE_GRANT", actor_user_id: USER, workspace_id: WS,
      portal_session_id: SESSION_AUTHORITY.portalSessionId, user_generation: 1, scopes: ["DISPATCH"], approval_ref: approvalId, grant_ref: row.continuation_id,
      expires_at_utc_ms: approval.expires_at_utc_ms, bound_at_utc_ms: w.clock.t,
    });
    expect(JSON.stringify(row.authority_binding)).not.toMatch(/token|cookie|csrf/i);
  });

  it("logout / an expired browser session does not stop the consented batch: the runner steps under the grant (the session is never read)", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await startFromSession(w, experimentId, plan.plan_revision_id);
    w.clock.t = SESSION_AUTHORITY.absoluteExpiresAtUtcMs + 1; // the browser session is over; the approval (30 min) is not
    complete(w, first);
    await w.proc.runner.pass();
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STEPPED", last_node_id: nodeOf(plan, "b.w1") });
    expectOneRunPerIntent(w);
  });

  it("a revoke-all or a password change after START (account generation moved) stops the grant: ACTOR_GENERATION_CHANGED, nothing sent", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await startFromSession(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    w.directory.users.set(USER, admin({ sessionVersion: 2 }));
    const before = w.memory.state.commands.length;
    await w.proc.runner.pass();
    expect(w.memory.state.commands.length).toBe(before);
    expect([lease(w, experimentId)?.last_outcome, lease(w, experimentId)?.last_reason_code]).toEqual(["ACTOR_INELIGIBLE", "ACTOR_GENERATION_CHANGED"]);
    expect(await w.proc.runner.status(actor, experimentId)).toMatchObject({ consent_state: "ACTIVE", execution_state: "FAILED", execution_reason_code: "ACTOR_GENERATION_CHANGED" });
  });

  it("a START written without a Portal session (in-process caller) keeps the DX-323 account re-check only", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    expect(w.memory.state.continuations!.find((item) => item.action === "START")!.authority_binding ?? null).toBeNull();
    complete(w, first);
    w.directory.users.set(USER, admin({ sessionVersion: 2 }));
    await w.proc.runner.pass();
    expect(lease(w, experimentId)?.last_outcome).toBe("STEPPED");
  });
});

describe("A3-E · F12 planned drain and an interrupted admitted run (A3 §11.5)", () => {
  it("a planned stop starts no new step: a pass after onModuleDestroy steps nothing and the runner retires", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    complete(w, first);
    w.proc.runner.onApplicationBootstrap();
    await w.proc.runner.onModuleDestroy();
    const before = w.memory.state.commands.length;
    expect(await w.proc.runner.pass()).toBe(0);
    expect(w.memory.state.commands.length).toBe(before);
    // Another process (after the restart) steps it; nothing was lost and nothing is created twice.
    expect(await w.spawn().runner.pass()).toBe(1);
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STEPPED", last_node_id: nodeOf(plan, "b.w1") });
    expectOneRunPerIntent(w);
  });

  it("a control-plane loss that ends an admitted run FAILED (F12) reads FAILED, never COMPLETED, and is never replaced by a second create", async () => {
    const w = world();
    const { experimentId, plan, first } = await approvedBatch(w);
    await start(w, experimentId, plan.plan_revision_id);
    const runId = runOf(w, first)!;
    w.authority.failed.add(runId); // Research failed the run after its lease (the worker lost the control API)
    await w.proc.runner.pass();
    const firstIntent = w.memory.state.commands.find((row) => row.command_id === first)!.client_intent_id;
    expect(w.authority.creates(firstIntent)).toHaveLength(1);
    expect(lease(w, experimentId)).toMatchObject({ last_outcome: "STEPPED", last_node_id: nodeOf(plan, "b.w1") });
    expect(w.authority.completed.has(runId)).toBe(false);
    expectOneRunPerIntent(w);
  });
});
