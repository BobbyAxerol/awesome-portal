/**
 * W2A · U-R4 one occupancy authority (A3 §6.2, §11.2) and the dispatch permit's resource eligibility and authority
 * check (A3 §6.3, A3-E §2), on the in-memory experiments store with the scripted run authority. The authority here
 * also answers the scope-only compute occupancy (`occupancy(scope)`), the counts the Research HEAVY claim decides on;
 * the PostgreSQL proof of the counts, the places and the claim is `ai-native-w2a-occupancy.db.spec.ts`.
 *
 * This file imports only symbols that exist at bb8c18e2 (reason codes are literals), so at base it compiles and fails
 * on behaviour: pacing never reads the occupancy, the permit has no resource or authority check (the red log).
 *
 * Every row asserts the create calls (the canonical run count), the command state and that nothing was sent when a
 * refusal says so.
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { AiNativeAuthorityBinding, AuthorityFacts } from "../src/ai-native/authority/session-authority";
import { AiNativeClock } from "../src/ai-native/clock";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import type { UpstreamResult } from "../src/ai-native/experiments/dispatch/run-admission.port";
import type { ResearchScope } from "../src/research/contracts";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, Gate, hold, ProcessStore } from "./ai-native-faults.scripted-admission";
import { w1Admin } from "./research-w1-wfo.fixture";

const WS = "ws_w2a_a";
const USER = "usr_w2a_a";
const SESSION = "ses_w2aaaaaaaaaaaaaaaaaa";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA = { alpha_id: "a_w2a_imported", alpha_version_id: "av_w2a_imported_1_0_0" };
let keySeq = 0;
const key = () => `w2a-key-${String(++keySeq).padStart(6, "0")}`;
const req = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: USER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 3_600_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as Cfg;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_791_000_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

/** The occupancy body the Research read returns (`research.compute-occupancy.v1`), counts only. */
function occupancy(over: Record<string, unknown> = {}, at = 0): Record<string, unknown> {
  return {
    schema_version: "research.compute-occupancy.v1", workspace_id: WS, observed_at_utc_ms: at,
    policy: { workspace_units: 2, heavy_units: 1, analysis_units: 1, heavy_limit: 1, place_seconds: 300 },
    used_units: 0, heavy_active: 0, analysis_active: 0, stale: { heavy: 0, analysis: 0 }, places_live: 0, places_ahead_of_actor: 0, actor_units: 0,
    heavy_eligible: true, heavy_refusal: null, ...over,
  };
}
const HELD = { used_units: 1, heavy_active: 1, heavy_eligible: false, heavy_refusal: "HEAVY_SLOT_HELD" };

/** The scripted authority plus the scope-only occupancy read; `next` (when set) answers the next reads in order. */
class OccupancyAuthority extends BatchScriptedRunAuthority {
  current: (now: number) => UpstreamResult<Record<string, unknown>> = (now) => ({ kind: "OK", status: 200, body: occupancy({}, now) });
  readonly occupancyReads: ResearchScope[] = [];
  constructor(private readonly at: ManualClock, alphaVersionId: string) {
    super(at, alphaVersionId);
  }
  async occupancy(scope: ResearchScope): Promise<UpstreamResult<Record<string, unknown>>> {
    this.occupancyReads.push(scope);
    return this.current(this.at.now());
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

/** A read-only authority facts reader whose answers the test scripts (the account as it is at each read). */
class ScriptedFactsReader {
  readonly reads: AiNativeAuthorityBinding[] = [];
  answers: Array<AuthorityFacts | "throw"> = [];
  fallback: AuthorityFacts = { user: { status: "ACTIVE", mustChangePassword: false, sessionVersion: 3, archivedAt: null } };
  async facts(binding: AiNativeAuthorityBinding): Promise<AuthorityFacts> {
    this.reads.push(binding);
    const next = this.answers.shift() ?? this.fallback;
    if (next === "throw") throw new Error("authority facts read failed");
    return next;
  }
}

function world(options: { reader?: ScriptedFactsReader } = {}) {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(WS, USER);
  memory.addSession({ session_id: SESSION, workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const authority = new OccupancyAuthority(clock, ALPHA.alpha_version_id);
  const config = { ...baseConfig } as Cfg;
  const store = new ProcessStore(memory);
  const dispatcher = new (AiNativeDispatcherService as unknown as new (...args: unknown[]) => AiNativeDispatcherService)(
    store, clock, config, authority, null, options.reader ?? null);
  const pacing = new AiNativeDispatchPacingService(store, clock, config, authority as never, null, null);
  const experiments = new AiNativeExperimentsService(store, clock, config, new FakeCompiler() as never, null, null, dispatcher, pacing);
  const remaining = new AiNativeDispatchRemainingService(store, clock, config, dispatcher, pacing, experiments);
  return { memory, clock, authority, config, dispatcher, pacing, experiments, remaining };
}
type World = ReturnType<typeof world>;

async function readyBatch(w: World) {
  const user = req();
  const { result } = await w.experiments.create(user, actor, { question: "Does RSI 9 beat RSI 14 out of sample on two windows?", idempotency_key: key(), session_id: SESSION });
  const { plan } = await w.experiments.compile(user, actor, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  return { experimentId: result.experiment.experiment_id, plan };
}
const approve = (w: World, experimentId: string, plan: x.AiNativePlanRevision) => w.experiments.approve(req(), actor, experimentId, {
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
  node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent, idempotency_key: key(),
} as x.AiNativeApprovalCreateRequest, `req-${key()}`);
const runRest = (w: World, experimentId: string, planRevisionId: string, options?: { authorityBinding?: AiNativeAuthorityBinding }) =>
  (w.remaining.dispatchRemaining as (...args: unknown[]) => ReturnType<AiNativeDispatchRemainingService["dispatchRemaining"]>)(
    req(), actor, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, `req-${key()}`, undefined, options ?? {});

const states = (w: World, commandId: string) => w.memory.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const latest = (w: World, commandId: string) => states(w, commandId).at(-1)!;
const runOfCommand = (w: World, commandId: string) => states(w, commandId).find((row) => row.run_id !== null)?.run_id ?? null;
const intentOf = (w: World, commandId: string) => w.memory.state.commands.find((row) => row.command_id === commandId)!.client_intent_id;
const nextCommand = (w: World, except: readonly string[]) =>
  [...w.memory.state.commands].filter((row) => !except.includes(row.command_id)).sort((l, r) => r.created_at_utc_ms - l.created_at_utc_ms)[0] ?? null;
const attemptsOf = (w: World, commandId: string) => w.memory.state.attempts.filter((row) => row.command_id === commandId);

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

/** The first EXECUTE node admitted on approve and COMPLETED (the actor's own pacing slot free). */
async function firstDone(w: World) {
  const { experimentId, plan } = await readyBatch(w);
  const { receipt } = await approve(w, experimentId, plan);
  expect(receipt.command.state).toBe("ADMITTED");
  w.authority.completed.add(runOfCommand(w, receipt.command.command_id)!);
  const first = receipt.command.command_id;
  return { experimentId, plan, first, minted: () => nextCommand(w, [first])! };
}

const grant = (generation = 3): AiNativeAuthorityBinding => ({
  schema_version: "ai_native.authority_binding.v1", kind: "DURABLE_GRANT", actor_user_id: USER, workspace_id: WS, portal_session_id: "aus_w2a_session",
  user_generation: generation, scopes: ["DISPATCH"], approval_ref: "apv_w2a", grant_ref: "bco_w2a", expires_at_utc_ms: 9_000_000_000_000, bound_at_utc_ms: 1,
});

// ======================================================================== pacing consults the one occupancy authority

describe("W2A U-R4 · AI pacing consults the workspace's compute occupancy (one authority with the Research HEAVY claim)", () => {
  it("parallel manual + AI: another researcher's HEAVY run holds the workspace unit → Run the rest DEFERs COMPUTE_CAPACITY_HELD, nothing minted or sent; once it ends the node dispatches", async () => {
    const w = world();
    const { experimentId, plan, first } = await firstDone(w);
    const createsBefore = w.authority.creates().length;
    w.authority.current = (now) => ({ kind: "OK", status: 200, body: occupancy(HELD, now) });
    const refused = await rejection(runRest(w, experimentId, plan.plan_revision_id));
    expect(refused.code).toBe("DISPATCH_PACING_ACTIVE");
    expect(refused.message).toContain("compute is in use");
    expect(w.authority.creates()).toHaveLength(createsBefore);
    expect(nextCommand(w, [first])).toBeNull();
    expect(w.authority.occupancyReads.at(-1)).toEqual({ workspaceId: WS, actorUserId: USER });

    w.authority.current = (now) => ({ kind: "OK", status: 200, body: occupancy({}, now) });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command.state).toBe("ADMITTED");
    expect(w.authority.runCount(intentOf(w, result.command.command_id))).toBe(1);
  });

  it("fairness: a person's create waiting with a place ranked ahead (PLACE_AHEAD) makes the AI side yield, not queue behind or jump it", async () => {
    const w = world();
    const { experimentId, plan, first } = await firstDone(w);
    w.authority.current = (now) => ({ kind: "OK", status: 200, body: occupancy({ places_live: 1, places_ahead_of_actor: 1, heavy_eligible: false, heavy_refusal: "PLACE_AHEAD" }, now) });
    const verdict = await w.pacing.verdict(req(), actor, new AbortController().signal);
    expect(verdict).toMatchObject({ decision: "DEFER", reason_code: "COMPUTE_CAPACITY_HELD", active: [] });
    expect((await rejection(runRest(w, experimentId, plan.plan_revision_id))).code).toBe("DISPATCH_PACING_ACTIVE");
    expect(nextCommand(w, [first])).toBeNull();
  });

  it("actor quota first: the actor's own active AI run defers PACING_RUN_ACTIVE without reading the occupancy; a free actor reads it", async () => {
    const w = world();
    const { experimentId, plan } = await readyBatch(w);
    const { receipt } = await approve(w, experimentId, plan);
    expect(receipt.command.state).toBe("ADMITTED");
    const reads = w.authority.occupancyReads.length;
    const verdict = await w.pacing.verdict(req(), actor, new AbortController().signal);
    expect(verdict).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE" });
    expect(w.authority.occupancyReads).toHaveLength(reads);
    w.authority.completed.add(runOfCommand(w, receipt.command.command_id)!);
    expect((await w.pacing.verdict(req(), actor, new AbortController().signal)).decision).toBe("DISPATCH");
    expect(w.authority.occupancyReads.length).toBe(reads + 1);
  });

  it("an occupancy read that is refused (lost membership 403) or fails is DEFER PACING_STATUS_NOT_READABLE; a binding without it keeps the S12 verdict", async () => {
    const w = world();
    const signal = new AbortController().signal;
    w.authority.current = () => ({ kind: "REFUSED", status: 403, code: "RESEARCH_RUN_CREATE_FORBIDDEN", message: null, details: null });
    expect(await w.pacing.verdict(req(), actor, signal)).toMatchObject({ decision: "DEFER", reason_code: "PACING_STATUS_NOT_READABLE" });
    w.authority.current = () => ({ kind: "FAILED" });
    expect(await w.pacing.verdict(req(), actor, signal)).toMatchObject({ decision: "DEFER", reason_code: "PACING_STATUS_NOT_READABLE" });
    w.authority.current = () => ({ kind: "ABSENT", reason_code: "OCCUPANCY_NOT_BOUND" });
    expect(await w.pacing.verdict(req(), actor, signal)).toMatchObject({ decision: "DISPATCH", reason_code: null });
  });
});

// ======================================================================== the permit: resource eligibility and authority

describe("W2A permit · resource eligibility and the shared authority rule, just before the send", () => {
  it("the workspace unit was taken while the preflight was in flight → D3 leaves the command READY COMPUTE_CAPACITY_HELD: no attempt, no create, lease released; once free it is admitted, one run", async () => {
    const w = world();
    const { experimentId, plan, minted } = await firstDone(w);
    const gate = new Gate();
    w.authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const pending = runRest(w, experimentId, plan.plan_revision_id);
    await gate.waiting;
    w.authority.current = (now) => ({ kind: "OK", status: 200, body: occupancy(HELD, now) });
    gate.open();
    const { result } = await pending;
    const commandId = minted().command_id;
    expect(result.command).toMatchObject({ command_id: commandId, state: "READY" });
    expect(latest(w, commandId)).toMatchObject({ state: "READY", reason_code: "COMPUTE_CAPACITY_HELD" });
    expect(attemptsOf(w, commandId)).toHaveLength(0);
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
    expect(w.memory.state.commands.find((row) => row.command_id === commandId)).toMatchObject({ lease_owner: null });

    w.authority.current = (now) => ({ kind: "OK", status: 200, body: occupancy({}, now) });
    const again = await runRest(w, experimentId, plan.plan_revision_id);
    expect(again.result.command).toMatchObject({ command_id: commandId, state: "ADMITTED" });
    expect([w.authority.runCount(intentOf(w, commandId)), w.authority.creates(intentOf(w, commandId)).length]).toEqual([1, 1]);
  });

  it("stale occupancy: a read older than the permit's bound is refused COMPUTE_OCCUPANCY_STALE at D0 (READY, nothing sent, no preflight)", async () => {
    const w = world();
    const { experimentId, plan, minted } = await firstDone(w);
    const preflights = w.authority.calls.filter((call) => call.method === "preflight").length;
    w.authority.current = (now) => ({ kind: "OK", status: 200, body: occupancy({}, now - 20_000) });
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    const commandId = minted().command_id;
    expect(result.command.state).toBe("READY");
    expect(latest(w, commandId).reason_code).toBe("COMPUTE_OCCUPANCY_STALE");
    expect(w.authority.calls.filter((call) => call.method === "preflight")).toHaveLength(preflights);
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
  });

  it("the runner's DURABLE_GRANT is re-checked by the permit with authorityRefusal: a revoke-all between D0 and D3 settles ACTOR_GENERATION_CHANGED, nothing sent", async () => {
    const reader = new ScriptedFactsReader();
    const w = world({ reader });
    const { experimentId, plan, minted } = await firstDone(w);
    reader.answers = [reader.fallback, { user: { status: "ACTIVE", mustChangePassword: false, sessionVersion: 4, archivedAt: null } }];
    const { result } = await runRest(w, experimentId, plan.plan_revision_id, { authorityBinding: grant(3) });
    const commandId = minted().command_id;
    expect(result.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "ACTOR_GENERATION_CHANGED" });
    expect(reader.reads).toHaveLength(2);
    expect(attemptsOf(w, commandId)).toHaveLength(0);
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
  });

  it("authority facts that cannot be read at D3 leave the command READY AUTHORITY_FACTS_UNAVAILABLE (a wait, not a refusal of the person); a live grant is admitted", async () => {
    const reader = new ScriptedFactsReader();
    const w = world({ reader });
    const { experimentId, plan, minted } = await firstDone(w);
    reader.answers = [reader.fallback, "throw"];
    const { result } = await runRest(w, experimentId, plan.plan_revision_id, { authorityBinding: grant(3) });
    const commandId = minted().command_id;
    expect(result.command.state).toBe("READY");
    expect(latest(w, commandId).reason_code).toBe("AUTHORITY_FACTS_UNAVAILABLE");
    expect(w.authority.creates(intentOf(w, commandId))).toHaveLength(0);
    const again = await runRest(w, experimentId, plan.plan_revision_id, { authorityBinding: grant(3) });
    expect(again.result.command).toMatchObject({ command_id: commandId, state: "ADMITTED" });
    expect(w.authority.runCount(intentOf(w, commandId))).toBe(1);
  });

  it("a page-driven dispatch carries no binding of its own: the reader is never asked (its Portal session is the guarded request)", async () => {
    const reader = new ScriptedFactsReader();
    const w = world({ reader });
    const { experimentId, plan } = await firstDone(w);
    const { result } = await runRest(w, experimentId, plan.plan_revision_id);
    expect(result.command.state).toBe("ADMITTED");
    expect(reader.reads).toHaveLength(0);
  });
});
