/**
 * S11-F1 · the last T asks before the hand-off, without a database: the
 * session brief revision write (01 `Edit brief`), the baseline comparability
 * read (05 `Compare with baseline`), the effort level on the session snapshot
 * (Context `level`) and Q1-OBS-3 (a consented continuation never outlives the
 * approving person's membership).
 *
 * Proves: a brief save is a gapless append-only revision against the revision
 * read (CAS, replay, typed 409 with the current revision), owner only, behind
 * context v1, never touching a turn; the comparability read reports five facts
 * from the compiled comparison and the persisted evidence reads, NOT_COMPARABLE
 * with the differing facts, INSUFFICIENT_BINDING with what is missing, never a
 * metric; the effort level comes from the stored task kind or plan kind, a
 * typed absence otherwise, absent with context v1 off; a membership loss stops
 * the continuation for every reader and a restored membership does not revive
 * it. The modules S11-F1 adds are imported dynamically so each item's
 * evidence stands alone (the failing-first run has them missing).
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { newAiNativeId } from "../src/ai-native/ids";
import * as memoryContract from "../src/ai-native/memory/memory.contract";
import { AiNativeMemoryError } from "../src/ai-native/memory/memory.http";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeToolCard } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { TaskKind } from "../src/ai-native/session.store";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, ProcessStore } from "./ai-native-faults.scripted-admission";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  paths: Record<string, Record<string, { operationId: string; parameters?: Array<{ $ref: string }> }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const WS = "ws_s11f1_a";
const USER = "usr_s11f1_a";
const PEER = "usr_s11f1_b";
const OUTSIDER = "usr_s11f1_c";
let keySeq = 0;
const key = (prefix = "s11f1") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;

class StepClock extends AiNativeClock {
  constructor(public t = 1_791_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_950_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiNativeError);
  return error as AiNativeError;
}

const objectOf = (schema: z.ZodTypeAny): z.AnyZodObject => {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodEffects) current = current._def.schema;
  return current as z.AnyZodObject;
};

const briefsContractModule = () => import("../src/ai-native/briefs/briefs.contract");
const briefsServiceModule = () => import("../src/ai-native/briefs/briefs.service");
const effortModule = () => import("../src/ai-native/context/effort-level");
const baselineContractModule = () => import("../src/ai-native/memory/baseline.contract");
const baselineLogicModule = () => import("../src/ai-native/memory/baseline.logic");
const baselineServiceModule = () => import("../src/ai-native/memory/baseline.service");

type Flags = Record<string, string | number>;

// ================================================================ sessions harness

async function sessionsHarness(over: Flags = {}) {
  const sessions = new AiNativeMemoryStore();
  for (const member of [USER, PEER]) sessions.addMember(WS, member);
  sessions.addMember("ws_s11f1_other", OUTSIDER);
  const config: Flags = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", ...over };
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const { AiNativeBriefsService } = await briefsServiceModule();
  const briefs = new AiNativeBriefsService(sessions, clock, config as never);
  const sessionService = new AiNativeSessionService(sessions, fanout, clock);
  const createSession = async (actor = USER) => (await sessionService.create({ actorUserId: actor }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session;
  /** A finished task of `kind` with one USER and one AGENT turn (the turns a brief save must never touch). */
  const settle = (sessionId: string, kind: TaskKind = "CHAT", at = 1_780_000_000_000) =>
    sessions.withSystem(async (tx) => {
      const session = await tx.getSession(sessionId);
      const context = await tx.getContext(sessionId, session!.context_revision);
      const taskId = newAiNativeId("tsk");
      await tx.insertTask({ task_id: taskId, session_id: sessionId, kind, state: "COMPLETED", state_reason: null,
        binding: { context_revision: session!.context_revision, context_manifest_id: context!.context_manifest_ref, mode: "ASK", pinned_refs: [] },
        created_by: session!.owner_user_id, created_at: at, updated_at: at, stopped_at: null });
      for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
        await tx.insertTurn({ turn_id: newAiNativeId("trn"), task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${key()}` : null,
          text: `${role.toLowerCase()} turn text`, context_manifest_ref: context!.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
      }
      return taskId;
    });
  return { sessions, config, clock, fanout, briefs, sessionService, createSession, settle };
}

const FIELDS = { question: "Does the gate react before the move?", data: "BTCUSDT 1h · 2024-02", keep_unchanged: "entry rule and stop", scope: "E1 candle counts only" };

// ================================================================ brief (01 Edit brief)

describe("S11-F1 · 01 brief revision write (CAS, append-only, never a turn)", () => {
  it("no revision reads seq 0 and brief.save enabled; a save is a gapless revision against the read seq; replay; a moved brief is 409 with the current seq", async () => {
    const h = await sessionsHarness();
    const session = await h.createSession();
    await h.settle(session.session_id);
    const turnsBefore = JSON.stringify(h.sessions.state.turns);
    const empty = await h.briefs.read({ actorUserId: USER }, WS, session.session_id);
    expect(empty.body).toMatchObject({ schema_version: "ai_native.session_brief.v1", seq: 0, head: null, history: [], complete: true });
    expect(empty.body.available_actions).toEqual([expect.objectContaining({ action_id: "brief.save", enabled: true, reason_code: "AI_NATIVE_REASON_NONE",
      required_inputs: ["expected_seq", "fields", "idempotency_key"], effect_class: "PROPOSE_CHANGE", approval_requirement: "NONE" })]);

    const idem = key("brief");
    const first = await h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: idem });
    expect(first).toMatchObject({ schema_version: "ai_native.session_brief_save.v1", replayed: false, revision: { seq: 1, fields: FIELDS, author_user_id: USER } });
    expect(await h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: idem }))
      .toMatchObject({ replayed: true, revision: first.revision });
    // A second save against the old read (01-A08): 409 with the current revision, nothing written.
    const conflict = await refusal(h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 0, fields: { ...FIELDS, scope: "E2" }, idempotency_key: key("brief") }));
    expect(conflict).toBeInstanceOf(AiNativeMemoryError);
    expect(conflict).toMatchObject({ code: "AI_NATIVE_BRIEF_REVISION_CONFLICT", status: 409 });
    expect((conflict as AiNativeMemoryError).details).toEqual({ current_brief_seq: 1 });
    const cleared = { question: FIELDS.question, data: null, keep_unchanged: null, scope: null };
    const second = await h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 1, fields: cleared, idempotency_key: key("brief") });
    expect(second.revision).toMatchObject({ seq: 2, fields: cleared });

    const after = await h.briefs.read({ actorUserId: USER }, WS, session.session_id);
    expect(after.body).toMatchObject({ seq: 2, head: second.revision, complete: true });
    expect(after.body.history.map((row) => row.seq)).toEqual([2, 1]);
    expect(after.body.history[1]).toEqual(first.revision);
    expect(after.etag).not.toBe(empty.etag);
    expect((await h.briefs.read({ actorUserId: USER }, WS, session.session_id)).etag).toBe(after.etag);
    // Append-only: two rows, the first unchanged; no turn, task or context revision moved.
    expect(h.sessions.state.brief_revisions).toHaveLength(2);
    expect(JSON.stringify(h.sessions.state.turns)).toBe(turnsBefore);
    expect(h.sessions.state.sessions[session.session_id]!.context_revision).toBe(session.context_revision);
    expect(h.sessions.state.receipts.filter((row) => row.operation_id === "aiNativeSessionBriefSaveV1")).toHaveLength(2);
    expect(h.sessions.state.audit.filter((row) => row.operation_id === "aiNativeSessionBriefSaveV1").map((row) => row.outcome)).toEqual(["APPLIED", "REPLAYED", "APPLIED"]);
  });

  it("owner only (one neutral 404); context v1 off is the typed 404; a blank field is refused by the contract; an archived session or a store without revisions writes nothing", async () => {
    const h = await sessionsHarness();
    const session = await h.createSession();
    for (const actor of [PEER, OUTSIDER]) {
      expect(await refusal(h.briefs.read({ actorUserId: actor }, WS, session.session_id))).toMatchObject({ status: 404 });
      expect(await refusal(h.briefs.save({ actorUserId: actor }, WS, session.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: key("brief") })))
        .toMatchObject({ status: 404 });
    }
    const off = await sessionsHarness({ FEATURE_AI_NATIVE_CONTEXT_V1: "false" });
    const offSession = await off.createSession();
    expect(await refusal(off.briefs.read({ actorUserId: USER }, WS, offSession.session_id))).toMatchObject({ code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", status: 404 });
    expect(await refusal(off.briefs.save({ actorUserId: USER }, WS, offSession.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: key("brief") })))
      .toMatchObject({ code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED", status: 404 });

    const { AiNativeBriefSaveRequestSchema } = await briefsContractModule();
    expect(AiNativeBriefSaveRequestSchema.safeParse({ expected_seq: 0, fields: { ...FIELDS, scope: "   " }, idempotency_key: key("brief") }).success).toBe(false);
    expect(AiNativeBriefSaveRequestSchema.safeParse({ expected_seq: 0, fields: { question: "q" }, idempotency_key: key("brief") }).success).toBe(false);
    expect(AiNativeBriefSaveRequestSchema.safeParse({ expected_seq: 0, fields: { question: null, data: null, keep_unchanged: null, scope: null },
      idempotency_key: key("brief") }).success).toBe(true);

    h.sessions.state.sessions[session.session_id]!.status = "ARCHIVED";
    const archived = await h.briefs.read({ actorUserId: USER }, WS, session.session_id);
    expect(archived.body.available_actions[0]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_SESSION" });
    expect(await refusal(h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: key("brief") })))
      .toMatchObject({ code: "AI_NATIVE_BRIEF_NOT_WRITABLE", status: 409 });
    expect(h.sessions.state.brief_revisions ?? []).toHaveLength(0);

    // A store that keeps no brief revisions: the read says so, the save is 503 and writes nothing.
    const bare = await sessionsHarness();
    const bareSession = await bare.createSession();
    const withActor = bare.sessions.withActor.bind(bare.sessions);
    const narrowed: typeof bare.sessions.withActor = (scope, mode, work) => withActor(scope, mode, (tx) => work({ ...tx, insertBriefRevision: undefined, briefRevisions: undefined }));
    bare.sessions.withActor = narrowed;
    expect((await bare.briefs.read({ actorUserId: USER }, WS, bareSession.session_id)).body.available_actions[0])
      .toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE" });
    expect(await refusal(bare.briefs.save({ actorUserId: USER }, WS, bareSession.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: key("brief") })))
      .toMatchObject({ status: 503 });
    expect(bare.sessions.state.receipts.filter((row) => row.operation_id === "aiNativeSessionBriefSaveV1")).toHaveLength(0);
  });
});

// ================================================================ effort level (Context level)

describe("S11-F1 · effort level on the session snapshot (stored facts only)", () => {
  it("pure: the task kind decides E0 / E1 / E2, an EXPERIMENT task its plan kind; no task or no plan is a typed absence; the schema refuses a level without a source", async () => {
    const { effortLevelOf } = await effortModule();
    const task = (kind: TaskKind) => ({ task_id: newAiNativeId("tsk"), kind });
    expect(effortLevelOf({ task: null, plan: null })).toEqual({ level: null, label: null, source: null, task_id: null, task_kind: null, plan_revision_id: null, absence: "NO_TASK" });
    for (const [kind, level, label] of [["CHAT", "E0", "read-back"], ["REVIEW", "E0", "read-back"], ["ANALYSIS", "E1", "exploratory analysis"],
      ["AUTHORING", "E2", "semantics check"]] as const) {
      expect(effortLevelOf({ task: task(kind), plan: { plan_revision_id: `pl_${"a".repeat(20)}`, kind: "BATCH" } }), kind)
        .toMatchObject({ level, label, source: "TASK_KIND", task_kind: kind, plan_revision_id: null, absence: null });
    }
    const experiment = task("EXPERIMENT");
    expect(effortLevelOf({ task: experiment, plan: null })).toMatchObject({ level: null, absence: "PLAN_NOT_STORED", task_kind: "EXPERIMENT" });
    expect(effortLevelOf({ task: experiment, plan: { plan_revision_id: `pl_${"b".repeat(20)}`, kind: "PROBE" } }))
      .toMatchObject({ level: "E3", label: "QuantBT probe", source: "PLAN_KIND", plan_revision_id: `pl_${"b".repeat(20)}` });
    expect(effortLevelOf({ task: experiment, plan: { plan_revision_id: `pl_${"c".repeat(20)}`, kind: "BATCH" } })).toMatchObject({ level: "E4", label: "mini batch" });
    for (const value of [effortLevelOf({ task: null, plan: null }), effortLevelOf({ task: experiment, plan: { plan_revision_id: `pl_${"c".repeat(20)}`, kind: "BATCH" } })]) {
      expect(contract.AiNativeEffortLevelSchema.safeParse(value).success).toBe(true);
    }
    expect(contract.AiNativeEffortLevelSchema.safeParse({ level: "E0", label: "read-back", source: null, task_id: null, task_kind: null, plan_revision_id: null, absence: null }).success)
      .toBe(false);
    expect(contract.AiNativeEffortLevelSchema.safeParse({ level: "E5", label: "read-back", source: "TASK_KIND", task_id: null, task_kind: null, plan_revision_id: null, absence: null })
      .success).toBe(false);
  });

  it("snapshot: context v1 on publishes the latest task's level (absent → NO_TASK); an EXPERIMENT task reads its experiment's head plan; context v1 off adds nothing", async () => {
    const { AiNativeEffortPlanReader } = await effortModule();
    const h = await sessionsHarness();
    const xptId = newAiNativeId("xpt");
    const planCalls: string[] = [];
    const plans = { planKind: async (_actor: unknown, _sessionId: string, experimentId: string) => {
      planCalls.push(experimentId);
      return experimentId === xptId ? { plan_revision_id: `pl_${"d".repeat(20)}`, kind: "BATCH" as const } : null;
    } };
    const experimentAxis = { read: async () => ({ axes: {} as never, actions: [], selected: { experiment_id: xptId } }) };
    const contextConfig = { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } as never;
    const service = new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null, null, null, experimentAxis as never, null, contextConfig, null, null, null,
      plans as never);
    const session = await h.createSession();
    const none = await service.snapshot({ actorUserId: USER }, session.session_id, null);
    expect(none.body.axes.effort_level).toMatchObject({ level: null, absence: "NO_TASK" });
    expect(contract.AiNativeSessionSnapshotSchema.safeParse(none.body).success).toBe(true);
    await h.settle(session.session_id, "ANALYSIS", 1_780_000_000_000);
    const analysis = await service.snapshot({ actorUserId: USER }, session.session_id, null);
    expect(analysis.body.axes.effort_level).toMatchObject({ level: "E1", source: "TASK_KIND", task_kind: "ANALYSIS" });
    expect(analysis.etag).not.toBe(none.etag);
    expect(planCalls).toEqual([]);
    await h.settle(session.session_id, "EXPERIMENT", 1_780_000_100_000);
    const batch = await service.snapshot({ actorUserId: USER }, session.session_id, null);
    expect(batch.body.axes.effort_level).toMatchObject({ level: "E4", source: "PLAN_KIND", plan_revision_id: `pl_${"d".repeat(20)}`, task_kind: "EXPERIMENT" });
    expect(planCalls).toEqual([xptId]);
    expect(contract.AiNativeSessionSnapshotSchema.safeParse(batch.body).success).toBe(true);
    // Without a plan reader an EXPERIMENT task is PLAN_NOT_STORED (never a guessed E3 / E4).
    const bare = new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null, null, null, experimentAxis as never, null, contextConfig);
    expect((await bare.snapshot({ actorUserId: USER }, session.session_id, null)).body.axes.effort_level).toMatchObject({ level: null, absence: "PLAN_NOT_STORED" });
    // Context v1 off (or no config): the axes carry no effort level at all.
    for (const off of [new AiNativeSessionService(h.sessions, h.fanout, h.clock, undefined, null, null, null, experimentAxis as never, null,
      { FEATURE_AI_NATIVE_CONTEXT_V1: "false" } as never, null, null, null, plans as never), new AiNativeSessionService(h.sessions, h.fanout, h.clock)]) {
      expect("effort_level" in (await off.snapshot({ actorUserId: USER }, session.session_id, null)).body.axes).toBe(false);
    }
    // The reader: a foreign or unknown experiment is null, never a default.
    const reader = new AiNativeEffortPlanReader(new AiNativeExperimentsMemoryStore());
    expect(await reader.planKind({ actorUserId: USER, workspaceId: WS }, session.session_id, xptId)).toBeNull();
  });
});

// ================================================================ experiments harness (S6 batch pattern, readout + baseline)

const ALPHA_ID = "a-s11f1";
const ALPHA = { alpha_id: ALPHA_ID, alpha_version_id: "av_a-s11f1_1_0_0" };
const run = (digit: string) => `rrun_${digit.repeat(32)}`;
const RUN_A_W1 = run("1");
const RUN_A_W2 = run("2");
const RUN_A_W3 = run("3");
const RUN_B_W2 = run("5");
const RUN_B_W3 = run("6");
const REV_1 = `p13r1_${"a".repeat(64)}`;
const REV_2 = `p13r1_${"b".repeat(64)}`;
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
  async facts(): Promise<CompileFacts> {
    return { source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null };
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const, native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id,
      status: "COMPLETED", readiness: "SEALED" } }));
  }
}

const readoutConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000, FEATURE_AI_NATIVE_READOUT: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
};
const user = { ...w1Admin, userId: USER } as PortalUser;
const actor = { actorUserId: USER, workspaceId: WS };

async function readoutHarness(over: Flags = {}) {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const member of [USER, PEER]) {
    sessions.addMember(WS, member);
    profiles.addMember(WS, member);
    experiments.addMember(WS, member);
  }
  const store = new AiNativeMemoryTablesMemoryStore(sessions, profiles, experiments);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const config = { ...readoutConfig, ...over };
  const readouts = new AiNativeReadoutService(store, clock, config as never);
  const { AiNativeBaselineComparabilityService } = await baselineServiceModule();
  const baselines = new AiNativeBaselineComparabilityService(store, clock, readouts);
  const sessionService = new AiNativeSessionService(sessions, fanout, clock);
  const experimentsService = new AiNativeExperimentsService(experiments, clock, config as unknown as ExperimentsConfig, new FakeCompiler() as never, sessions, fanout, null, null);
  const newSession = async () => {
    const created = await sessionService.create({ actorUserId: USER }, { workspace_id: WS, mode: "BUILD", idempotency_key: key("create") }, WS);
    const sessionId = created.session.session_id;
    profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    experiments.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    return sessionId;
  };
  const persistCard = (sessionId: string, card: AiNativeToolCard) =>
    sessions.withActor({ actorUserId: USER }, "write", (tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
      payload: { tool_call_id: `tc_${newAiNativeId("tsk").slice(4)}`, outcome: "SUCCEEDED", summary: "evidence read", card } }], clock.now()));
  return { sessions, profiles, experiments, store, clock, config, readouts, baselines, experimentsService, newSession, persistCard };
}
type ReadoutHarness = Awaited<ReturnType<typeof readoutHarness>>;

const evidenceCard = (runId: string, revision: string | null, state: "AVAILABLE" | "NOT_PUBLISHED" = "AVAILABLE", readAt = 1_791_000_000_100) =>
  contract.AiNativeEvidenceCardSchema.parse({
    kind: "EVIDENCE", source_kind: "FIXTURE", run_id: runId, workspace_id: WS, revision, etag: null, readiness: state === "AVAILABLE" ? "COMPLETE" : "NOT_READY",
    availability: { state, reason_code: state === "AVAILABLE" ? null : "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" }, as_of_utc_ms: readAt, read_at_utc_ms: readAt,
    data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null }, claims: "NOT_READ", open_path: `/research/quantbt/runs/${runId}/evidence`,
  });

/** A batch (a / b × w1..w3, a.w2 / a.w3 reused) on this session: approved, a.w1 / b.w2 / b.w3 ADMITTED with runs, b.w1 failed before admission. */
async function batchOnSession(h: ReadoutHarness, sessionId: string) {
  const { result } = await h.experimentsService.create(user, actor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", session_id: sessionId, idempotency_key: key() });
  const xpt = result.experiment;
  const { plan } = await h.experimentsService.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  const executeIds = plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id);
  await h.experimentsService.approve(user, actor, xpt.experiment_id, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
    node_ids: executeIds, consent, idempotency_key: key() } as x.AiNativeApprovalCreateRequest, "req-s11f1");
  const nodeOf = (nodeKey: string) => plan.nodes.find((item) => item.node_key === nodeKey)!;
  await h.experiments.withActor(actor, "write", async (tx) => {
    const first = (await tx.commandsOfNodes(executeIds))[0]!;
    const commandOf = async (nodeKey: string) => {
      const node = nodeOf(nodeKey);
      const existing = await tx.commandOfNode(node.node_id);
      if (existing) return existing;
      const commandId = newAiNativeId("cmd");
      const row = { ...first, command_id: commandId, node_id: node.node_id, client_intent_id: `ainl.${commandId}`, requested_spec_digest: node.requested_spec_digest,
        lease_owner: null, lease_expires_at_utc_ms: null, created_at_utc_ms: h.clock.now() };
      await tx.insertCommand(row);
      await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 1, state: "READY", reason_code: null, run_id: null, link_verified: false,
        retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
      return row;
    };
    for (const [nodeKey, runId] of [["a.w1", RUN_A_W1], ["b.w2", RUN_B_W2], ["b.w3", RUN_B_W3]] as const) {
      const command = await commandOf(nodeKey);
      await tx.insertCommandState({ command_id: command.command_id, workspace_id: WS, seq: 2, state: "ADMITTED", reason_code: null, run_id: runId, link_verified: true,
        retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
    }
    await tx.insertCommandState({ command_id: (await commandOf("b.w1")).command_id, workspace_id: WS, seq: 2, state: "FAILED_BEFORE_ADMISSION", reason_code: "UPSTREAM_REFUSED",
      run_id: null, link_verified: false, retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
  });
  return { xpt, plan, nodeOf };
}

// ================================================================ baseline comparability (05 Compare with baseline)

const comparison = (over: Partial<x.AiNativeComparability> = {}) => ({
  status: "COMPARABLE_FOR_QUESTION" as const,
  same_axes: ["alpha_binding", "data.dataset_id", "data.symbol", "data.timeframe", "windows.is", "windows.oos", "windows.holdout", "walk_forward", "execution_route",
    "route_params", "protocol", "client.engine_release_id", "client.config_digest"],
  intended_differences: ["parameter_space_overrides.rsi_length"],
  uncontrolled_differences: [] as string[],
  missing_axes: [] as string[],
  interpretation_limits: ["one run on each side: no fold or seed variance is measured"],
  ...over,
});
const read = (runId: string, over: Record<string, unknown> = {}) => ({ run_id: runId, revision: REV_1, readiness: "COMPLETE" as const, availability_state: "AVAILABLE" as const,
  lane: "HISTORICAL" as const, read_at_utc_ms: 1_791_000_000_200, ...over });

describe("S11-F1 · 05 baseline comparability read (facts only, never a metric)", () => {
  it("pure: five facts per pair; NOT_COMPARABLE names the differing facts, INSUFFICIENT_BINDING what is missing, COMPARABLE only when everything matched and was read", async () => {
    const { baselinePair, factOfAxis } = await baselineLogicModule();
    expect(["windows.is", "walk_forward", "protocol", "data.symbol", "execution_route", "route_params", "costs.fee_bps", "client.config_digest", "alpha_binding",
      "parameter_space_overrides.rsi_length"].map(factOfAxis)).toEqual(["WINDOW", "WINDOW", "WINDOW", "DATA", "COST_MODEL", "COST_MODEL", "COST_MODEL", "REVISION", null, null]);
    const side = (nodeKey: string | null, runId: string | null, evidence: ReturnType<typeof read> | null) => ({ node_key: nodeKey, run_id: runId, evidence });
    const ok = baselinePair({ windowKey: null, comparison: comparison(), candidate: side("probe", RUN_B_W2, read(RUN_B_W2, { revision: REV_2 })), baseline: side(null, RUN_A_W2, read(RUN_A_W2)) });
    expect(ok).toMatchObject({ status: "COMPARABLE", differing: [], missing: [], plan_comparability_status: "COMPARABLE_FOR_QUESTION",
      intended_differences: ["parameter_space_overrides.rsi_length"] });
    expect(ok.facts.map((fact) => [fact.fact, fact.state, fact.source])).toEqual([["LANE", "SAME", "EVIDENCE_READ"], ["REVISION", "SAME", "PLAN_COMPARABILITY"],
      ["WINDOW", "SAME", "PLAN_COMPARABILITY"], ["DATA", "SAME", "PLAN_COMPARABILITY"], ["COST_MODEL", "SAME", "PLAN_COMPARABILITY"]]);
    expect(ok.facts[0]).toMatchObject({ candidate: "HISTORICAL", baseline: "HISTORICAL", axes: ["evidence.lane"] });

    const confounded = baselinePair({ windowKey: "w2", candidate: side("b.w2", RUN_B_W2, read(RUN_B_W2)), baseline: side("a.w2", RUN_A_W2, null),
      comparison: comparison({ status: "CONFOUNDED", same_axes: ["windows.is", "windows.oos", "windows.holdout", "client.engine_release_id"],
        uncontrolled_differences: ["data.symbol", "route_params", "client.config_digest"] }) });
    expect(confounded).toMatchObject({ status: "NOT_COMPARABLE", differing: ["REVISION", "DATA", "COST_MODEL"], missing: [], plan_comparability_status: "CONFOUNDED",
      uncontrolled_differences: ["data.symbol", "route_params", "client.config_digest"] });
    const otherAxis = baselinePair({ windowKey: null, candidate: side("probe", RUN_B_W2, read(RUN_B_W2)), baseline: side(null, RUN_A_W2, read(RUN_A_W2)),
      comparison: comparison({ status: "CONFOUNDED", uncontrolled_differences: ["random_seed"] }) });
    expect(otherAxis).toMatchObject({ status: "NOT_COMPARABLE", differing: [], uncontrolled_differences: ["random_seed"] });
    const lanes = baselinePair({ windowKey: null, comparison: comparison(), candidate: side("probe", RUN_B_W2, read(RUN_B_W2, { lane: "CURRENT_SOURCE" })),
      baseline: side(null, RUN_A_W2, read(RUN_A_W2)) });
    expect(lanes).toMatchObject({ status: "NOT_COMPARABLE", differing: ["LANE"] });

    const pending = baselinePair({ windowKey: null, comparison: comparison(), candidate: side("probe", null, null),
      baseline: side(null, RUN_A_W2, read(RUN_A_W2, { availability_state: "NOT_PUBLISHED", readiness: "NOT_READY", revision: null })) });
    expect(pending).toMatchObject({ status: "INSUFFICIENT_BINDING", differing: [] });
    expect(pending.missing).toEqual(["fact.lane", "candidate.run_id", "baseline.evidence_revision"]);
    const uncompiled = baselinePair({ windowKey: null, comparison: null, candidate: side("probe", RUN_B_W2, read(RUN_B_W2)), baseline: side(null, RUN_A_W2, read(RUN_A_W2)) });
    expect(uncompiled).toMatchObject({ status: "INSUFFICIENT_BINDING", plan_comparability_status: null });
    expect(uncompiled.missing).toEqual(["plan.comparability", "fact.revision", "fact.window", "fact.data", "fact.cost_model"]);
    const unreadBaseline = baselinePair({ windowKey: null, candidate: side("probe", RUN_B_W2, read(RUN_B_W2)), baseline: side(null, RUN_A_W2, read(RUN_A_W2)),
      comparison: comparison({ status: "INSUFFICIENT_BINDING", same_axes: [], intended_differences: [], missing_axes: ["baseline.requested_spec"] }) });
    expect(unreadBaseline.missing.slice(0, 1)).toEqual(["baseline.requested_spec"]);
    expect(unreadBaseline.status).toBe("INSUFFICIENT_BINDING");
  });

  it("read: no experiment is NO_BASELINE; a batch pairs each window with its baseline node; the selected node narrows it; values NOT_COMPUTED; owner only; readout off is the typed 404", async () => {
    const { AiNativeBaselineComparabilitySchema } = await baselineContractModule();
    const h = await readoutHarness();
    const sessionId = await h.newSession();
    const empty = await h.baselines.read({ actorUserId: USER }, WS, sessionId);
    expect(empty.body).toMatchObject({ status: "NO_BASELINE", absence: "NO_EXPERIMENT", pairs: [], values: "NOT_COMPUTED" });

    const { xpt, nodeOf } = await batchOnSession(h, sessionId);
    const pending = await h.baselines.read({ actorUserId: USER }, WS, sessionId);
    expect(pending.body).toMatchObject({ status: "INSUFFICIENT_BINDING", absence: null, values: "NOT_COMPUTED", scope: { experiment_id: xpt.experiment_id } });
    expect(pending.body.pairs.map((pair) => [pair.window_key, pair.candidate.node_key, pair.baseline.node_key, pair.plan_comparability_status])).toEqual([
      ["w1", "b.w1", "a.w1", "COMPARABLE_FOR_QUESTION"], ["w2", "b.w2", "a.w2", "COMPARABLE_FOR_QUESTION"], ["w3", "b.w3", "a.w3", "COMPARABLE_FOR_QUESTION"]]);
    expect(pending.body.pairs[0]).toMatchObject({ status: "INSUFFICIENT_BINDING", candidate: { run_id: null }, baseline: { run_id: RUN_A_W1 } });
    expect(pending.body.pairs[0]!.missing).toEqual(expect.arrayContaining(["candidate.run_id", "baseline.evidence"]));
    expect(pending.body.pairs[1]).toMatchObject({ candidate: { run_id: RUN_B_W2, evidence: null }, baseline: { run_id: RUN_A_W2, evidence: null } });
    expect(pending.body.pairs.every((pair) => pair.intended_differences.includes("parameter_space_overrides.rsi_length"))).toBe(true);

    // Evidence read on both runs of w2 (the newest read per run wins); w3 only the candidate, the baseline not published.
    await h.persistCard(sessionId, evidenceCard(RUN_B_W2, REV_2));
    await h.persistCard(sessionId, evidenceCard(RUN_A_W2, REV_1));
    await h.persistCard(sessionId, evidenceCard(RUN_B_W3, REV_2));
    await h.persistCard(sessionId, evidenceCard(RUN_A_W3, null, "NOT_PUBLISHED"));
    const after = await h.baselines.read({ actorUserId: USER }, WS, sessionId);
    expect(after.body.pairs.map((pair) => pair.status)).toEqual(["INSUFFICIENT_BINDING", "COMPARABLE", "INSUFFICIENT_BINDING"]);
    expect(after.body.pairs[1]!.facts.every((fact) => fact.state === "SAME")).toBe(true);
    expect(after.body.pairs[1]!.candidate.evidence).toMatchObject({ run_id: RUN_B_W2, revision: REV_2, lane: "HISTORICAL", availability_state: "AVAILABLE" });
    expect(after.body.pairs[2]!.missing).toEqual(["baseline.evidence_revision"]);
    expect(after.etag).not.toBe(pending.etag);
    expect((await h.baselines.read({ actorUserId: USER }, WS, sessionId)).etag).toBe(after.etag);
    const narrowed = await h.baselines.read({ actorUserId: USER }, WS, sessionId, { experimentId: xpt.experiment_id, nodeId: nodeOf("b.w2").node_id });
    expect(narrowed.body).toMatchObject({ status: "COMPARABLE", scope: { node_id: nodeOf("b.w2").node_id } });
    expect(narrowed.body.pairs).toHaveLength(1);

    // Never a metric: no numeric field below the pairs except read times, and the body validates strictly.
    const numbers: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (typeof value === "number") numbers.push(path.replace(/\[\d+\]/g, "[]"));
      else if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${path}[${index}]`));
      else if (value && typeof value === "object") for (const [name, item] of Object.entries(value)) walk(item, `${path}.${name}`);
    };
    walk(after.body.pairs, "pairs");
    expect([...new Set(numbers)].sort()).toEqual(["pairs[].baseline.evidence.read_at_utc_ms", "pairs[].candidate.evidence.read_at_utc_ms"]);
    expect(AiNativeBaselineComparabilitySchema.safeParse(after.body).success).toBe(true);

    expect(await refusal(h.baselines.read({ actorUserId: PEER }, WS, sessionId))).toMatchObject({ status: 404 });
    const off = await readoutHarness({ FEATURE_AI_NATIVE_READOUT: "false" });
    const offSession = await off.newSession();
    expect(await refusal(off.baselines.read({ actorUserId: USER }, WS, offSession))).toMatchObject({ code: "AI_NATIVE_READOUT_NOT_ENABLED", status: 404 });
  });

  it("a batch without a baseline config is NO_BASELINE BASELINE_NOT_DECLARED (never a comparison invented); the shapes refuse a metric field", async () => {
    const { AiNativeBaselineComparabilitySchema, AiNativeBaselinePairSchema } = await baselineContractModule();
    const { baselineComparability } = await baselineLogicModule();
    const scope = { experiment_id: newAiNativeId("xpt"), plan_revision_id: `pl_${"e".repeat(20)}`, node_id: null, run_ids: [], lane: null };
    const noBaseline = baselineComparability({ sessionId: newAiNativeId("ses"), scope, evidence: new Map(), complete: true, nowUtcMs: 1,
      head: { batch: true, probeBaselineRunId: null, probeComparability: null, comparisons: null, baselineDeclared: false, nodeRuns: new Map(), selectedNodeKey: null } });
    expect(noBaseline).toMatchObject({ status: "NO_BASELINE", absence: "BASELINE_NOT_DECLARED", pairs: [] });
    const probeNone = baselineComparability({ sessionId: newAiNativeId("ses"), scope, evidence: new Map(), complete: true, nowUtcMs: 1,
      head: { batch: false, probeBaselineRunId: null, probeComparability: null, comparisons: null, baselineDeclared: false, nodeRuns: new Map([["probe", RUN_B_W2]]), selectedNodeKey: null } });
    expect(probeNone).toMatchObject({ status: "NO_BASELINE", absence: "BASELINE_NOT_DECLARED" });
    const probe = baselineComparability({ sessionId: newAiNativeId("ses"), scope, evidence: new Map([[RUN_B_W2, read(RUN_B_W2)], [RUN_A_W2, read(RUN_A_W2)]]), complete: true,
      nowUtcMs: 1, head: { batch: false, probeBaselineRunId: RUN_A_W2, probeComparability: comparison(), comparisons: null, baselineDeclared: false,
        nodeRuns: new Map([["probe", RUN_B_W2]]), selectedNodeKey: null } });
    expect(probe).toMatchObject({ status: "COMPARABLE", pairs: [{ window_key: null, candidate: { node_key: "probe", run_id: RUN_B_W2 }, baseline: { node_key: null, run_id: RUN_A_W2 } }] });
    const declaredUncompiled = baselineComparability({ sessionId: newAiNativeId("ses"), scope, evidence: new Map(), complete: true, nowUtcMs: 1,
      head: { batch: true, probeBaselineRunId: null, probeComparability: null, comparisons: null, baselineDeclared: true, nodeRuns: new Map(), selectedNodeKey: null } });
    expect(declaredUncompiled).toMatchObject({ status: "INSUFFICIENT_BINDING", pairs: [{ plan_comparability_status: null }] });
    const body = { ...probe, etag: "\"an-baseline-x\"" };
    expect(AiNativeBaselineComparabilitySchema.safeParse(body).success).toBe(true);
    expect(AiNativeBaselineComparabilitySchema.safeParse({ ...body, values: { net_return_delta: "0.01" } }).success).toBe(false);
    expect(AiNativeBaselinePairSchema.safeParse({ ...probe.pairs[0], delta: "0.01" }).success).toBe(false);
    expect(AiNativeBaselineComparabilitySchema.safeParse({ ...body, status: "NO_BASELINE", absence: null }).success).toBe(false);
  });
});

// ================================================================ Q1-OBS-3 · a consent never outlives the membership

const XWS = "ws_s11f1_x";
const XUSER = "usr_s11f1_x";
const XOTHER = "usr_s11f1_y";
const XSESSION = "ses_sfonexpaaaaaaaaaaaaa";
const xactor = { actorUserId: XUSER, workspaceId: XWS };
const xreq = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: XUSER, ...over } as PortalUser);
const dispatchConfig = { ...readoutConfig, FEATURE_AI_NATIVE_DISPATCH: "true", AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000,
  RESEARCH_PREFLIGHT_TTL_SECONDS: 600 } as unknown as ExperimentsConfig & DispatchConfig;

function experimentsWorld() {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(XWS, XUSER);
  memory.addMember(XWS, XOTHER);
  memory.addSession({ session_id: XSESSION, workspace_id: XWS, owner_user_id: XUSER });
  const clock = new ManualClock();
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const store = new ProcessStore(memory);
  const dispatcher = new AiNativeDispatcherService(store, clock, dispatchConfig, authority);
  const pacing = new AiNativeDispatchPacingService(store, clock, dispatchConfig, authority);
  const experiments = new AiNativeExperimentsService(store, clock, dispatchConfig, new FakeCompiler() as never, null, null, dispatcher, pacing);
  const remaining = new AiNativeDispatchRemainingService(store, clock, dispatchConfig, dispatcher, pacing, experiments);
  const continuations = new AiNativeBatchContinuationService(store, clock, dispatchConfig, experiments);
  return { memory, clock, authority, experiments, remaining, continuations };
}
type XWorld = ReturnType<typeof experimentsWorld>;

async function approvedBatch(w: XWorld) {
  const { result } = await w.experiments.create(xreq(), xactor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key("x"), session_id: XSESSION });
  const experimentId = result.experiment.experiment_id;
  const { plan } = await w.experiments.compile(xreq(), xactor, experimentId, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key("compile") });
  const { receipt } = await w.experiments.approve(xreq(), xactor, experimentId, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
    node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent, idempotency_key: key("approve") } as x.AiNativeApprovalCreateRequest,
  `req-${key()}`);
  return { experimentId, plan, first: receipt.command.command_id };
}
const startOrStop = (w: XWorld, experimentId: string, planRevisionId: string, action: "START" | "STOP", seq: number, who = xactor) =>
  w.continuations.continuation(who, experimentId, { action, plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key("cont") });
const stepOf = (w: XWorld, experimentId: string, planRevisionId: string, c: x.AiNativeBatchContinuation, who = xactor) =>
  w.remaining.dispatchRemaining(xreq({ userId: who.actorUserId }), who, experimentId, { plan_revision_id: planRevisionId, continuation_id: c.continuation_id!,
    idempotency_key: `continue:${c.continuation_id}:${c.next_node_id ?? "none"}` }, `req-${key()}`);
function completeRun(w: XWorld, commandId: string): void {
  const row = w.memory.state.states.filter((state) => state.command_id === commandId).find((state) => state.run_id !== null);
  expect(row?.run_id).toBeTruthy();
  w.authority.completed.add(row!.run_id!);
}

describe("S11-F1 · Q1-OBS-3 a consented continuation never outlives the approving person's membership", () => {
  it("pure rule 1b: not a member, or a membership that began after the START, is STOPPED APPROVER_MEMBERSHIP_ENDED; absent facts keep the S11-B5 rules", async () => {
    const { continuationOf, CONTINUATION_APPROVER_MEMBERSHIP_ENDED } = await import("../src/ai-native/experiments/continuation.logic");
    const start = { continuation_id: newAiNativeId("bcn"), workspace_id: XWS, experiment_id: newAiNativeId("xpt"), approval_id: newAiNativeId("apv"),
      plan_revision_id: `pl_${"f".repeat(20)}`, seq: 1, action: "START" as const, reason_code: null, actor_user_id: XUSER, at_utc_ms: 1_000 };
    const facts = { experimentId: start.experiment_id, rows: [start], headPlanRevisionId: start.plan_revision_id,
      headApproval: { approval_id: start.approval_id, expires_at_utc_ms: 10_000, node_ids: [] }, revokedAtUtcMs: null, controls: [], views: [], runBudget: null, nowUtcMs: 2_000 };
    expect(continuationOf(facts)).toMatchObject({ state: "DONE" });
    expect(continuationOf({ ...facts, approverMemberSinceUtcMs: 500 })).toMatchObject({ state: "DONE" });
    expect(continuationOf({ ...facts, approverMemberSinceUtcMs: null })).toMatchObject({ state: "STOPPED", reason_code: CONTINUATION_APPROVER_MEMBERSHIP_ENDED, stopped_at_utc_ms: 2_000 });
    expect(continuationOf({ ...facts, approverMemberSinceUtcMs: 1_500 })).toMatchObject({ state: "STOPPED", reason_code: "APPROVER_MEMBERSHIP_ENDED", stopped_at_utc_ms: 1_500 });
  });

  it("removal stops it for every reader; a restored membership does not revive it (a step sends nothing); only a new START by the restored member continues", async () => {
    const w = experimentsWorld();
    const { experimentId, plan, first } = await approvedBatch(w);
    const c = (await startOrStop(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    expect(c.state).toBe("ACTIVE");
    completeRun(w, first);
    w.memory.removeMember(XWS, XUSER);
    const other = { actorUserId: XOTHER, workspaceId: XWS };
    expect((await w.experiments.get(other, experimentId)).continuation).toMatchObject({ continuation_id: c.continuation_id, state: "STOPPED", reason_code: "APPROVER_MEMBERSHIP_ENDED" });

    // Restored later: the consent belonged to the membership that ended.
    w.clock.t += 60_000;
    w.memory.addMember(XWS, XUSER, w.clock.t);
    expect((await w.experiments.get(xactor, experimentId)).continuation).toMatchObject({ state: "STOPPED", reason_code: "APPROVER_MEMBERSHIP_ENDED" });
    const creates = w.authority.creates().length;
    const commands = w.memory.state.commands.length;
    const refused = await refusal(stepOf(w, experimentId, plan.plan_revision_id, c));
    expect(refused.status).toBe(409);
    expect([w.authority.creates().length, w.memory.state.commands.length]).toEqual([creates, commands]);

    // A new START is a new consent under the current membership.
    w.clock.t += 1_000;
    const fresh = (await startOrStop(w, experimentId, plan.plan_revision_id, "START", c.seq)).receipt.continuation;
    expect(fresh).toMatchObject({ state: "ACTIVE" });
    expect(fresh.continuation_id).not.toBe(c.continuation_id);
    const { result } = await stepOf(w, experimentId, plan.plan_revision_id, fresh);
    expect(result.command.state).toBe("ADMITTED");
    expect(w.authority.creates().length).toBe(creates + 1);
  });
});

// ================================================================ contract

describe("S11-F1 · contract: zod and the hand-patched OpenAPI document agree", () => {
  it("matches key for key and required for required, with every S11-F1 operation published (the write carries the CSRF header)", async () => {
    const briefs = await briefsContractModule();
    const baseline = await baselineContractModule();
    const SHAPES: [string, z.ZodTypeAny][] = [
      ["AiNativeBriefFields", briefs.AiNativeBriefFieldsSchema],
      ["AiNativeBriefRevision", briefs.AiNativeBriefRevisionSchema],
      ["AiNativeBrief", briefs.AiNativeBriefSchema],
      ["AiNativeBriefSaveRequest", briefs.AiNativeBriefSaveRequestSchema],
      ["AiNativeBriefSaveResult", briefs.AiNativeBriefSaveResultSchema],
      ["AiNativeBaselineFact", baseline.AiNativeBaselineFactSchema],
      ["AiNativeBaselineEvidence", baseline.AiNativeBaselineEvidenceSchema],
      ["AiNativeBaselineSide", baseline.AiNativeBaselineSideSchema],
      ["AiNativeBaselinePair", baseline.AiNativeBaselinePairSchema],
      ["AiNativeBaselineComparability", baseline.AiNativeBaselineComparabilitySchema],
      ["AiNativeEffortLevel", contract.AiNativeEffortLevelSchema],
      ["SnapshotAxes", contract.AiNativeSnapshotAxesSchema],
    ];
    for (const [component, schema] of SHAPES) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document!.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(document!.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([name]) => name).sort());
    }
    const routes: Record<string, [string, string]> = {
      aiNativeSessionBriefGetV1: ["/api/v1/quantbt/ai-native/sessions/{sessionId}/brief", "get"],
      aiNativeSessionBriefSaveV1: ["/api/v1/quantbt/ai-native/sessions/{sessionId}/brief/revisions", "post"],
      aiNativeBaselineComparabilityGetV1: ["/api/v1/quantbt/ai-native/sessions/{sessionId}/baseline-comparability", "get"],
    };
    for (const [operationId, [path, method]] of Object.entries(routes)) {
      const operation = openapi.paths[path]?.[method];
      expect(operation?.operationId, operationId).toBe(operationId);
      expect((operation?.parameters ?? []).some((parameter) => parameter.$ref === "#/components/parameters/PortalCsrf"), operationId).toBe(method === "post");
    }
    expect(openapi.components.schemas.ActionId!.enum).toEqual([...contract.AiNativeActionIdSchema.options]);
    expect(openapi.components.schemas.AiNativeErrorCode!.enum).toEqual([...contract.AI_NATIVE_ERROR_CODES]);
    for (const code of ["AI_NATIVE_BRIEF_REVISION_CONFLICT", "AI_NATIVE_BRIEF_NOT_WRITABLE"]) expect(contract.AI_NATIVE_ERROR_CODES as readonly string[], code).toContain(code);
    expect(contract.AiNativeActionIdSchema.options).toContain("brief.save");
    const details = objectOf(memoryContract.AiNativeMemoryErrorSchema).shape.details as z.ZodOptional<z.AnyZodObject>;
    expect(Object.keys(details.unwrap().shape)).toContain("current_brief_seq");
  });
});

// ================================================================ samples (published for the frontend fixtures and the e2e stubs)

type F1Sample = { schema_version: "ai_native.memory-sample.v1"; sample: string; runtime: "FIXTURE"; label: string; responses: Record<string, unknown>;
  error?: { operation_id: string; status: number; body: unknown } };
const SAMPLE_DIRS = { briefs: resolve(contractsRoot, "ai-native/briefs/samples"), baseline: resolve(contractsRoot, "ai-native/baseline/samples") };
const EXPECTED_F1_SAMPLES = { briefs: ["brief-empty", "brief-two-revisions"], baseline: ["baseline-batch-pairs", "baseline-no-baseline", "baseline-probe-not-comparable"] };
const F1_OPERATIONS: Record<string, string> = {
  aiNativeSessionBriefGetV1: "AiNativeBrief",
  aiNativeSessionBriefSaveV1: "AiNativeBriefSaveResult",
  aiNativeBaselineComparabilityGetV1: "AiNativeBaselineComparability",
};

/** The samples, built by the services on fixture doubles (only run with S11F1_WRITE_SAMPLES=1); ids and times are those of the run that wrote them. */
async function buildF1Samples(): Promise<Array<["briefs" | "baseline", F1Sample]>> {
  const sampleOf = (sample: string, label: string, responses: Record<string, unknown>, error?: F1Sample["error"]): F1Sample =>
    ({ schema_version: "ai_native.memory-sample.v1", sample, runtime: "FIXTURE", label, responses, ...(error ? { error } : {}) });
  const out: Array<["briefs" | "baseline", F1Sample]> = [];
  const h = await sessionsHarness();
  const session = await h.createSession();
  const empty = await h.briefs.read({ actorUserId: USER }, WS, session.session_id);
  out.push(["briefs", sampleOf("brief-empty", "01 before the first save: seq 0, no head, brief.save offered against seq 0.", { aiNativeSessionBriefGetV1: empty.body })]);
  await h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 0, fields: FIELDS, idempotency_key: key("brief") });
  const second = await h.briefs.save({ actorUserId: USER }, WS, session.session_id,
    { expected_seq: 1, fields: { ...FIELDS, keep_unchanged: null, scope: "E1 candle counts and the fixed window" }, idempotency_key: key("brief") });
  const conflict = await refusal(h.briefs.save({ actorUserId: USER }, WS, session.session_id, { expected_seq: 1, fields: FIELDS, idempotency_key: key("brief") }));
  const head = await h.briefs.read({ actorUserId: USER }, WS, session.session_id);
  out.push(["briefs", sampleOf("brief-two-revisions", "01 two revisions (keep unchanged cleared in the second); a save against revision 1 is 409 with revision 2 current.",
    { aiNativeSessionBriefGetV1: head.body, aiNativeSessionBriefSaveV1: second },
    { operation_id: "aiNativeSessionBriefSaveV1", status: 409, body: { error: { code: conflict.code, message: conflict.message }, request_id: "req_s11f1_sample",
      details: (conflict as AiNativeMemoryError).details } })]);

  const r = await readoutHarness();
  const none = await r.baselines.read({ actorUserId: USER }, WS, await r.newSession());
  out.push(["baseline", sampleOf("baseline-no-baseline", "05 no experiment in scope: NO_BASELINE NO_EXPERIMENT, no pair, values NOT_COMPUTED.", { aiNativeBaselineComparabilityGetV1: none.body })]);
  const sessionId = await r.newSession();
  await batchOnSession(r, sessionId);
  await r.persistCard(sessionId, evidenceCard(RUN_B_W2, REV_2));
  await r.persistCard(sessionId, evidenceCard(RUN_A_W2, REV_1));
  await r.persistCard(sessionId, evidenceCard(RUN_B_W3, REV_2));
  await r.persistCard(sessionId, evidenceCard(RUN_A_W3, null, "NOT_PUBLISHED"));
  const pairs = await r.baselines.read({ actorUserId: USER }, WS, sessionId);
  out.push(["baseline", sampleOf("baseline-batch-pairs", "05 a batch a / b x w1..w3: w1 candidate not admitted, w2 COMPARABLE (both read, every fact SAME), w3 baseline evidence not published.",
    { aiNativeBaselineComparabilityGetV1: pairs.body })]);
  const { baselineComparability } = await baselineLogicModule();
  const scope = { experiment_id: newAiNativeId("xpt"), plan_revision_id: newAiNativeId("pl"), node_id: null, run_ids: [RUN_B_W2, RUN_A_W2], lane: null };
  const probe = baselineComparability({ sessionId, scope, complete: true, nowUtcMs: 1_791_000_000_300,
    evidence: new Map([[RUN_B_W2, read(RUN_B_W2, { revision: REV_2 })], [RUN_A_W2, read(RUN_A_W2)]]),
    head: { batch: false, probeBaselineRunId: RUN_A_W2, baselineDeclared: false, comparisons: null, nodeRuns: new Map([["probe", RUN_B_W2]]), selectedNodeKey: null,
      probeComparability: comparison({ status: "CONFOUNDED", same_axes: ["windows.is", "windows.oos", "windows.holdout", "client.engine_release_id", "client.config_digest"],
        uncontrolled_differences: ["data.symbol", "route_params"] }) } });
  out.push(["baseline", sampleOf("baseline-probe-not-comparable", "05 a probe against its baseline run: the compiler found the symbol and the route params different, NOT_COMPARABLE on data and cost model.",
    { aiNativeBaselineComparabilityGetV1: { ...probe, etag: "\"an-baseline-sample-probe\"" } })]);
  return out;
}

describe("S11-F1 · samples (zod + OpenAPI)", () => {
  it("publishes the brief and baseline samples, each valid against zod and the OpenAPI document; the conflict sample carries the current revision", async () => {
    const briefs = await briefsContractModule();
    const baseline = await baselineContractModule();
    const ZOD: Record<string, z.ZodTypeAny> = {
      aiNativeSessionBriefGetV1: briefs.AiNativeBriefSchema,
      aiNativeSessionBriefSaveV1: briefs.AiNativeBriefSaveResultSchema,
      aiNativeBaselineComparabilityGetV1: baseline.AiNativeBaselineComparabilitySchema,
    };
    for (const [family, dir] of Object.entries(SAMPLE_DIRS) as Array<[keyof typeof SAMPLE_DIRS, string]>) {
      const files = readdirSync(dir).filter((file) => file.endsWith(".json")).sort();
      expect(files.map((file) => file.replace(/\.json$/, "")), family).toEqual(EXPECTED_F1_SAMPLES[family]);
      for (const file of files) {
        const text = readFileSync(resolve(dir, file), "utf8");
        expect(text.endsWith("}\n") && !text.endsWith("\n\n"), file).toBe(true);
        const item = JSON.parse(text) as F1Sample;
        expect([item.schema_version, item.sample, item.runtime], file).toEqual(["ai_native.memory-sample.v1", file.replace(/\.json$/, ""), "FIXTURE"]);
        for (const [operationId, body] of Object.entries(item.responses)) {
          openApiValidator(DOCUMENT, F1_OPERATIONS[operationId]!).assert(body);
          const parsed = ZOD[operationId]!.safeParse(body);
          expect(parsed.success, `${file} ${operationId}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
        }
        if (item.error) openApiValidator(DOCUMENT, "AiNativeMemoryError").assert(item.error.body);
      }
    }
    const sample = (family: keyof typeof SAMPLE_DIRS, name: string) => JSON.parse(readFileSync(resolve(SAMPLE_DIRS[family], `${name}.json`), "utf8")) as F1Sample;
    expect(sample("briefs", "brief-two-revisions").error).toMatchObject({ status: 409, body: { error: { code: "AI_NATIVE_BRIEF_REVISION_CONFLICT" }, details: { current_brief_seq: 2 } } });
    expect(sample("briefs", "brief-two-revisions").responses.aiNativeSessionBriefGetV1).toMatchObject({ seq: 2, head: { seq: 2, fields: { keep_unchanged: null } } });
    expect((sample("baseline", "baseline-batch-pairs").responses.aiNativeBaselineComparabilityGetV1 as { pairs: Array<{ status: string }> }).pairs.map((pair) => pair.status))
      .toEqual(["INSUFFICIENT_BINDING", "COMPARABLE", "INSUFFICIENT_BINDING"]);
    expect(sample("baseline", "baseline-probe-not-comparable").responses.aiNativeBaselineComparabilityGetV1).toMatchObject({ status: "NOT_COMPARABLE",
      pairs: [{ differing: ["DATA", "COST_MODEL"] }], values: "NOT_COMPUTED" });
    expect(sample("baseline", "baseline-no-baseline").responses.aiNativeBaselineComparabilityGetV1).toMatchObject({ status: "NO_BASELINE", absence: "NO_EXPERIMENT" });
  });

  it.runIf(process.env.S11F1_WRITE_SAMPLES === "1")("regenerates the samples from the services", async () => {
    for (const [family, sample] of await buildF1Samples()) {
      mkdirSync(SAMPLE_DIRS[family], { recursive: true });
      writeFileSync(resolve(SAMPLE_DIRS[family], `${sample.sample}.json`), `${JSON.stringify(sample, null, 2)}\n`);
    }
  });
});
