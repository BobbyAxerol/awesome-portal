/**
 * S12-P2A · migration 171 on a disposable PostgreSQL database (one database
 * for this file, every migration applied): the batch runner's lease and
 * fencing (QF-04-14), CONTROL checkpoints and STEER notes (QF-SH-06..08),
 * the CANCELLED card shape (QF-SH-13) and the Loop Map counts (QF-00-07)
 * through the repositories.
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac). Proves:
 * the three new tables with their guards, column grants and purpose-named
 * constraints; a runner claim takes a lease only after expiry and bumps the
 * token; a pass steps a node through route 12 with the real read-only user
 * resolver (`UsersRepository.findById`); a runner whose lease was taken is
 * refused inside route 12's claim unit and writes no command; the lease guard
 * refuses another experiment's START, a token going backwards (23514) and a
 * delete (55000); PAUSE / RESUME write CONTROL checkpoints; a STEER note is
 * delivered once (55000 on a second delivery or a delete); a cancel writes
 * the CANCELLED row with `cancelled_at` / `cancelled_by` and the shape check
 * refuses a half-written cancel (23514); the loop SQL counts own rows.
 * Written for PostgreSQL: casts `::text`, finite pool timeouts.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeBatchRunnerService } from "../src/ai-native/experiments/dispatch/batch-runner.service";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { PortalUserRunnerActorResolver } from "../src/ai-native/experiments/dispatch/runner-actor";
import { AiNativeBatchRunnerRepository } from "../src/ai-native/experiments/dispatch/runner.repository";
import { RUNNER_RETRY_AFTER_MS } from "../src/ai-native/experiments/runner.logic";
import { AiNativeLoopSummaryService } from "../src/ai-native/loop/loop-summary.service";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { type ConformanceBackend, type ConformanceStateView, type ConformanceStores, conformanceHarnessWith } from "../src/ai-native/provider/conformance/harness";
import { ProviderTestAdapter, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s12p2a_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `s12p2a-db-key-${String(++keySeq).padStart(6, "0")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

async function seedUser(database: Pool, userId: string, workspaceId: string, role: "USER" | "ADMIN"): Promise<void> {
  await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
    VALUES ($1, $1, $1, $2, 'ACTIVE', false)`, [userId, role]);
  await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [workspaceId, userId]);
  await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [workspaceId, userId]);
}

/** Wall-clock based, 3 ms per read; `t` moves time forward. */
class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

// ---------------------------------------------------------------- the session lane (conformance harness on the repositories)

let harnessSeq = 0;
function repositoryBackend(database: Pool, stores: ConformanceStores): ConformanceBackend {
  harnessSeq += 1;
  const tag = `${harnessSeq}_${randomUUID().slice(0, 8)}`;
  const workspaceId = `ws_s12p2a_db_${tag}`;
  const actor = { actorUserId: `usr_s12p2a_db_${tag}` };
  let seeded: Promise<void> | null = null;
  const rows = async <R>(sql: string, params: unknown[] = [workspaceId]): Promise<R[]> => (await database.query(sql, params)).rows as R[];
  const view = async (): Promise<ConformanceStateView> => ({
    attempts: {}, turns: {}, tasks: Object.fromEntries((await rows<{ task_id: string; state: string; state_reason: string | null }>(
      "SELECT k.task_id, k.state, k.state_reason FROM ai_native.tasks k JOIN ai_native.sessions s ON s.session_id = k.session_id AND s.workspace_id = $1"))
      .map((row) => [row.task_id, { state: row.state, state_reason: row.state_reason }])),
    checkpoints: [], interactions: (await rows<{ interaction_id: string; status: string; kind: string; revision: number | string; card: unknown }>(
      `SELECT i.interaction_id, i.status, i.kind, i.revision, i.card FROM ai_native.interactions i JOIN ai_native.sessions s ON s.session_id = i.session_id
        AND s.workspace_id = $1 ORDER BY i.created_at, i.interaction_id`)).map((row) => ({ ...row, revision: Number(row.revision) })),
    exposures: [], events: [], usage: [], bindings: [], invalidations: [], draftRevisions: [], proposals: [], experiments: [], planRevisions: [], approvals: [], commands: [],
  });
  return { stores, workspaceId, actor, ready: () => (seeded ??= seedUser(database, actor.actorUserId, workspaceId, "USER")), sessionCreated: () => undefined,
    revokeMembership: async () => undefined, view };
}
const started = (): ScriptItem => ({ event: "turn.started", payload: {} });
const text = (value: string): ScriptItem => ({ event: "text.delta", payload: { block_index: 0, text: value } });
const end = (): ScriptItem => ({ event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null,
  final_usage_receipt_id: null, notices: [] } });
const question = (taskId: string): ScriptItem => ({ event: "interaction.requested", payload: {
  schema_version: "ai_native.user_interaction.v1", interaction_id: "interaction_focus", task_id: taskId, revision: 1, kind: "clarification", status: "AWAITING_USER",
  title: "Choose what to check first",
  questions: [{ id: "focus", type: "single_choice", options: [{ id: "gate", label: "Gate timing" }, { id: "entry", label: "Entry timing" }], allow_free_text: false, required: false }],
  effect: "CONTEXT_ONLY" } });
const awaitInteraction = (): ScriptItem => ({ event: "turn.completed", payload: { terminal_reason: "AWAITING_INTERACTION", pending_tool_call_ids: [],
  pending_interaction_id: "interaction_focus", final_usage_receipt_id: null, notices: [] } });

// ---------------------------------------------------------------- the runner lane (experiments + runner repositories)

const ALPHA = { alpha_id: "a_s12p2a_db_imported", alpha_version_id: "av_s12p2a_db_imported_1_0_0" };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const interval = (start: string, end_: string) => ({ start, end_exclusive: end_ });
const windowSet = (windowKey: string, month: number) => {
  const m = String(month).padStart(2, "0");
  return { window_key: windowKey, windows: { is: interval(`2026-${m}-01T00:00:00Z`, `2026-${m}-08T00:00:00Z`), oos: interval(`2026-${m}-08T00:00:00Z`, `2026-${m}-15T00:00:00Z`),
    holdout: interval(`2026-${m}-15T00:00:00Z`, `2026-${m}-18T00:00:00Z`) } };
};
const batchSpec = (seed: number): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: seed,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: null }, { config_key: "b", source, pins: { rsi_length: 9 }, label: null }],
  window_sets: [windowSet("w1", 1), windowSet("w2", 3)], baseline_config_key: "a", reuse: [], dispatch_order: ["a.w1", "b.w1", "a.w2", "b.w2"], derive_from: null,
});
const facts: CompileFacts = {
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
};
const compiler = {
  facts: async () => facts,
  verifyReuse: async (_user: unknown, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> => items.map((item) => ({ ...item, outcome: "VERIFIED" as const,
    native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id, status: "COMPLETED", readiness: "SEALED" } })),
};
const config = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 3_600_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9, AI_NATIVE_BATCH_RUN_BUDGET: 8,
  AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as ExperimentsConfig;

describe.skipIf(!baseUrl)("AI Native S12-P2A · migration 171 on disposable PostgreSQL", () => {
  let database: Pool;
  let stores: ConformanceStores;
  let experimentsRepository: AiNativeExperimentsRepository;
  let runnerRepository: AiNativeBatchRunnerRepository;
  const a = { actorUserId: "usr_s12p2a_db_admin", workspaceId: "ws_s12p2a_db_runner" };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    const session = new AiNativeSessionRepository(database);
    const profiles = new AiNativeProfileRepository(database);
    experimentsRepository = new AiNativeExperimentsRepository(database);
    runnerRepository = new AiNativeBatchRunnerRepository(database);
    stores = {
      store: session, drafts: new AiNativeDraftsRepository(database), experimentsStore: experimentsRepository,
      providerStore: new AiNativeProviderRepository(database, session), contextStore: new AiNativeContextRepository(database, session, profiles, experimentsRepository),
      memoryTables: new AiNativeMemoryRepository(database, session, profiles, experimentsRepository),
    };
    await seedUser(database, a.actorUserId, a.workspaceId, "ADMIN");
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  function chat(script: (taskId: string) => ScriptItem[]) {
    const clock = new StepClock();
    const adapter = new ProviderTestAdapter((context) => script(context.taskId));
    const backend = repositoryBackend(database, stores);
    const h = conformanceHarnessWith(backend, { adapter, provider: false, config: { AI_NATIVE_INTERACTION_TTL_MS: 600_000 }, clock });
    return { h, clock, backend };
  }
  const plainChat = () => chat(() => [started(), text("The gate fires one bar late."), end()]);
  const questionChat = () => chat((taskId) => [started(), text("Which part first?"), question(taskId), awaitInteraction(), started(), text("Done."), end()]);

  it("applies migration 171: tables, guards, column grants and purpose-named constraints", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.task_steer_notes') IS NOT NULL AND to_regclass('ai_native.batch_runner_instances') IS NOT NULL
          AND to_regclass('ai_native.batch_runner_leases') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_task_steer_notes_delivery_guard') AS steer_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_batch_runner_leases_target_guard') AS lease_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.task_steer_notes', 'INSERT') AS steer_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.task_steer_notes', 'UPDATE') AS steer_update_table,
        has_column_privilege('portal_research_runtime', 'ai_native.task_steer_notes', 'delivered_attempt_id', 'UPDATE') AS steer_update_delivery,
        has_column_privilege('portal_research_runtime', 'ai_native.task_steer_notes', 'note', 'UPDATE') AS steer_update_note,
        has_table_privilege('portal_research_runtime', 'ai_native.batch_runner_leases', 'DELETE') AS lease_delete,
        has_column_privilege('portal_research_runtime', 'ai_native.batch_runner_leases', 'fencing_token', 'UPDATE') AS lease_update_token,
        has_column_privilege('portal_research_runtime', 'ai_native.batch_runner_leases', 'experiment_id', 'UPDATE') AS lease_update_experiment,
        has_column_privilege('portal_research_runtime', 'ai_native.interactions', 'cancelled_at', 'UPDATE') AS cancel_update
    `);
    expect(shape.rows[0]).toEqual({ present: true, steer_guard: true, lease_guard: true, steer_insert: true, steer_update_table: false, steer_update_delivery: true,
      steer_update_note: false, lease_delete: false, lease_update_token: true, lease_update_experiment: false, cancel_update: true });
    const names = ["interactions_status_v3_check", "interactions_cancel_shape_check", "checkpoints_kind_v2_check", "task_steer_notes_delivery_shape_check",
      "batch_runner_instances_heartbeat_order_check", "batch_runner_leases_step_shape_check"];
    const constraints = await database.query<{ conname: string }>(`SELECT conname::text AS conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname = ANY($1::text[]) ORDER BY conname`, [names]);
    expect(constraints.rows.map((row) => row.conname)).toEqual([...names].sort());
    const gone = await database.query("SELECT 1 FROM pg_constraint WHERE conname IN ('interactions_status_v2_check', 'checkpoints_kind_check')");
    expect(gone.rowCount).toBe(0);
  });

  it("QF-SH-06/08: PAUSE before the step holds it with CONTROL checkpoints in SQL; RESUME completes the same attempt", async () => {
    const { h } = plainChat();
    // The write's fire-and-forget kick would let PostgreSQL start the step before the PAUSE lands (a one-step text turn has no later safe
    // point, so it would complete). The step starts only on drain here, so the PAUSE deterministically precedes it.
    (h.worker as unknown as { kick: () => void }).kick = () => undefined;
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "Is the gate late?");
    expect(await h.messages.control(h.actor, sent.task.task_id, { control: "PAUSE", idempotency_key: key() })).toMatchObject({ applied: true, task: { state: "PAUSED" } });
    await h.worker.drain();
    const control = async () => (await database.query<{ control: string; phase: string }>(`SELECT payload->>'control' AS control, payload->>'phase' AS phase
      FROM ai_native.checkpoints WHERE task_id = $1 AND kind = 'CONTROL' ORDER BY created_at, checkpoint_id`, [sent.task.task_id])).rows;
    expect(await control()).toEqual([{ control: "PAUSE", phase: "REQUESTED" }, { control: "PAUSE", phase: "HELD" }]);
    expect(await h.messages.control(h.actor, sent.task.task_id, { control: "PAUSE", idempotency_key: key() })).toMatchObject({ applied: false, reason_code: "TASK_NOT_RUNNING" });
    expect(await h.messages.control(h.actor, sent.task.task_id, { control: "RESUME", idempotency_key: key() })).toMatchObject({ applied: true, task: { state: "RUNNING" } });
    await h.worker.drain();
    expect((await control()).at(-1)).toEqual({ control: "RESUME", phase: "APPLIED" });
    const attempt = await database.query<{ status: string }>("SELECT status::text AS status FROM ai_native.turn_attempts WHERE attempt_id = $1", [sent.attempt.attempt_id]);
    expect(attempt.rows[0]?.status).toBe("COMPLETED");
  });

  it("QF-SH-07: a STEER note is stored, delivered once to the next attempt, never re-delivered, edited or deleted (55000)", async () => {
    const { h } = questionChat();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "Is the gate late?");
    await h.worker.drain();
    expect(await h.messages.control(h.actor, sent.task.task_id, { control: "STEER", note: "Prefer the 4h window.", idempotency_key: key() } as never))
      .toMatchObject({ applied: true, task: { state: "WAITING_INPUT" } });
    const note = async () => (await database.query<{ steer_id: string; delivered_attempt_id: string | null }>(
      "SELECT steer_id, delivered_attempt_id FROM ai_native.task_steer_notes WHERE session_id = $1", [session.session_id])).rows;
    expect((await note())).toHaveLength(1);
    expect((await note())[0]!.delivered_attempt_id).toBeNull();
    const next = await h.send(session.session_id, "And now?");
    expect((await note())[0]!.delivered_attempt_id).toBe(next.attempt.attempt_id);
    const plan = await database.query<{ notes: unknown }>("SELECT context_plan->'steer_notes' AS notes FROM ai_native.turn_attempts WHERE attempt_id = $1",
      [next.attempt.attempt_id]);
    expect(plan.rows[0]?.notes).toMatchObject([{ note: "Prefer the 4h window.", trust: "USER_GUIDANCE" }]);
    const steerId = (await note())[0]!.steer_id;
    for (const sql of [
      "UPDATE ai_native.task_steer_notes SET delivered_attempt_id = NULL, delivered_at_utc_ms = NULL WHERE steer_id = $1",
      "UPDATE ai_native.task_steer_notes SET note = 'changed' WHERE steer_id = $1",
      "DELETE FROM ai_native.task_steer_notes WHERE steer_id = $1",
    ]) {
      await expect(database.query(sql, [steerId]), sql).rejects.toMatchObject({ code: "55000" });
    }
    await h.worker.drain();
  });

  it("QF-SH-13: a cancel writes the CANCELLED row (cancelled_at, cancelled_by, no answer); a half-written cancel is refused 23514", async () => {
    const { h } = questionChat();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "Is the gate late?");
    await h.worker.drain();
    const card = (await h.view()).interactions.find((row) => row.status === "AWAITING_USER")!;
    const result = await h.messages.cancelInteraction(h.actor, card.interaction_id, { revision: 1, idempotency_key: key() });
    expect(result).toMatchObject({ interaction: { status: "CANCELLED" }, task: { state: "STOPPED", state_reason: "INTERACTION_CANCELLED" } });
    const row = (await database.query<{ status: string; cancelled_at: Date | null; cancelled_by: string | null; answer: unknown }>(
      "SELECT status::text AS status, cancelled_at, cancelled_by, answer FROM ai_native.interactions WHERE interaction_id = $1", [card.interaction_id])).rows[0]!;
    expect(row).toMatchObject({ status: "CANCELLED", cancelled_by: h.actor.actorUserId, answer: null });
    expect(row.cancelled_at).toBeInstanceOf(Date);
    const attempt = await database.query<{ status: string }>("SELECT status::text AS status FROM ai_native.turn_attempts WHERE attempt_id = $1", [sent.attempt.attempt_id]);
    expect(attempt.rows[0]?.status).toBe("CANCELLED");
    // A second card: CANCELLED without its columns, or the columns without CANCELLED → interactions_cancel_shape_check.
    const { h: h2 } = questionChat();
    const s2 = await h2.createSession();
    await h2.send(s2.session_id, "Is the gate late?");
    await h2.worker.drain();
    const other = (await h2.view()).interactions.find((item) => item.status === "AWAITING_USER")!;
    const refused = (sql: string) => database.query(sql, [other.interaction_id]).then(() => null, (error: { code?: string; constraint?: string }) => [error.code, error.constraint]);
    expect(await refused("UPDATE ai_native.interactions SET status = 'CANCELLED' WHERE interaction_id = $1")).toEqual(["23514", "interactions_cancel_shape_check"]);
    expect(await refused("UPDATE ai_native.interactions SET cancelled_at = now(), cancelled_by = 'x' WHERE interaction_id = $1")).toEqual(["23514", "interactions_cancel_shape_check"]);
    expect(await refused("UPDATE ai_native.interactions SET status = 'CANCELLED', cancelled_at = now() WHERE interaction_id = $1")).toEqual(["23514", "interactions_cancel_shape_check"]);
  });

  it("QF-00-07: the loop SQL counts the reader's own sessions and cards only", async () => {
    const { h, clock, backend } = questionChat();
    const session = await h.createSession();
    await h.send(session.session_id, "Is the gate late?");
    await h.worker.drain();
    const loop = new AiNativeLoopSummaryService(stores.store, clock, {}, null, null);
    const body = (await loop.summary(h.actor, backend.workspaceId)).body;
    expect(body).toMatchObject({ scope: "ACTOR", sessions: { total: 1, active: 1 }, approvals: { analysis_approvals: 0, plans_ready: null },
      attention: { needs_action: 1, failed: 0, expired: 0 }, jobs: { analyses: null, experiment_nodes: null } });
    await expect(loop.summary({ actorUserId: a.actorUserId }, backend.workspaceId)).rejects.toMatchObject({ status: 404 });
  });

  describe("QF-04-14: the runner on the repositories", () => {
    const clock = new StepClock();
    const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
    const build = () => {
      const dispatcher = new AiNativeDispatcherService(experimentsRepository, clock, config as never, authority);
      const pacing = new AiNativeDispatchPacingService(experimentsRepository, clock, config, authority);
      const experiments = new AiNativeExperimentsService(experimentsRepository, clock, config, compiler as never, null, null, dispatcher, pacing);
      const remaining = new AiNativeDispatchRemainingService(experimentsRepository, clock, config, dispatcher, pacing, experiments);
      const runner = new AiNativeBatchRunnerService(experimentsRepository, runnerRepository, clock, config as never, remaining, dispatcher,
        new PortalUserRunnerActorResolver(database));
      const continuations = new AiNativeBatchContinuationService(experimentsRepository, clock, config as never, experiments, null);
      return { experiments, runner, continuations };
    };
    const user = { userId: a.actorUserId, username: a.actorUserId, displayName: a.actorUserId, role: "ADMIN", status: "ACTIVE", mustChangePassword: false,
      archivedAt: null } as unknown as PortalUser;

    async function startedBatch(seed: number) {
      const s = build();
      for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
      const { result } = await s.experiments.create(user, a, { question: "Does RSI 9 beat RSI 14 on two windows?", idempotency_key: key() });
      const { plan } = await s.experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
      const { receipt } = await s.experiments.approve(user, a, result.experiment.experiment_id, {
        plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
        node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
        consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
      } as x.AiNativeApprovalCreateRequest, `req-s12p2a-${key()}`);
      expect(receipt.command.state).toBe("ADMITTED");
      const start = await s.continuations.continuation(a, result.experiment.experiment_id, { action: "START", plan_revision_id: plan.plan_revision_id,
        expected_continuation_seq: 0, idempotency_key: key() });
      for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
      return { s, experimentId: result.experiment.experiment_id, plan, continuationId: start.receipt.continuation.continuation_id! };
    }
    const commandCount = async (experimentId: string) => Number((await database.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM ai_native.dispatch_commands c JOIN ai_native.approvals p ON p.approval_id = c.approval_id WHERE p.experiment_id = $1",
      [experimentId])).rows[0]!.n);

    it("a pass steps the next node with the real read-only user resolver; the lease row records it; the status reads PRESENT / BACKEND_RUNNER", async () => {
      const { s, experimentId, plan } = await startedBatch(21);
      expect(s.runner.deployment()).toEqual({ deployed: true });
      expect(await s.runner.pass()).toBe(1);
      expect(await commandCount(experimentId)).toBe(2);
      const lease = (await database.query<{ fencing_token: string; last_outcome: string; last_node_id: string }>(
        "SELECT fencing_token::text AS fencing_token, last_outcome, last_node_id FROM ai_native.batch_runner_leases WHERE experiment_id = $1", [experimentId])).rows[0]!;
      expect(lease).toEqual({ fencing_token: "1", last_outcome: "STEPPED", last_node_id: plan.nodes.find((node) => node.node_key === "b.w1")!.node_id });
      expect(await s.runner.status(a, experimentId)).toMatchObject({ consent_state: "ACTIVE", runner_presence: { state: "PRESENT" }, driver: "BACKEND_RUNNER" });
    });

    it("lease + fencing: a live lease is not claimed; after expiry the token bumps; the old holder's step is LEASE_LOST and writes no command", async () => {
      const { s, experimentId } = await startedBatch(22);
      const other = build();
      await runnerRepository.heartbeat(s.runner.runnerId, clock.now());
      await runnerRepository.heartbeat(other.runner.runnerId, clock.now());
      const [candidate] = (await runnerRepository.candidates(clock.now(), 16)).filter((row) => row.experiment_id === experimentId);
      const tokenA = (await runnerRepository.claim({ candidate: candidate!, runnerId: s.runner.runnerId, nowUtcMs: clock.now(), leaseMs: 1_000 }))!;
      expect(await runnerRepository.claim({ candidate: candidate!, runnerId: other.runner.runnerId, nowUtcMs: clock.now(), leaseMs: 60_000 })).toBeNull();
      clock.t += 1_001;
      const tokenB = (await runnerRepository.claim({ candidate: candidate!, runnerId: other.runner.runnerId, nowUtcMs: clock.now(), leaseMs: 60_000 }))!;
      expect(tokenB).toBe(tokenA + 1);
      const before = await commandCount(experimentId);
      expect(await s.runner.step(candidate!, tokenA)).toMatchObject({ outcome: "LEASE_LOST" });
      expect(await commandCount(experimentId)).toBe(before);
      expect(await runnerRepository.settle({ experimentId, runnerId: s.runner.runnerId, token: tokenA, outcome: "LEASE_LOST", reasonCode: null, nodeId: null,
        nowUtcMs: clock.now() })).toBe(false);
      expect(await other.runner.step(candidate!, tokenB)).toMatchObject({ outcome: "STEPPED" });
      expect(await commandCount(experimentId)).toBe(before + 1);
    });

    // S12-P9 (DX-337, code review #3)
    it("a START whose last step was HELD / REFUSED / ACTOR_INELIGIBLE is a candidate again only after RUNNER_RETRY_AFTER_MS", async () => {
      for (const [n, outcome] of (["HELD", "REFUSED", "ACTOR_INELIGIBLE"] as const).entries()) {
        const { s, experimentId } = await startedBatch(25 + n);
        await runnerRepository.heartbeat(s.runner.runnerId, clock.now());
        const ids = async (at: number) => (await runnerRepository.candidates(at, 64)).map((row) => row.experiment_id);
        const [candidate] = (await runnerRepository.candidates(clock.now(), 64)).filter((row) => row.experiment_id === experimentId);
        const token = (await runnerRepository.claim({ candidate: candidate!, runnerId: s.runner.runnerId, nowUtcMs: clock.now(), leaseMs: 1_000 }))!;
        const settledAt = clock.now() + 1_000;
        expect(await runnerRepository.settle({ experimentId, runnerId: s.runner.runnerId, token, outcome, reasonCode: null, nodeId: null, nowUtcMs: settledAt })).toBe(true);
        expect(await ids(settledAt + RUNNER_RETRY_AFTER_MS[outcome]! - 1), outcome).not.toContain(experimentId);
        expect(await ids(settledAt + RUNNER_RETRY_AFTER_MS[outcome]!), outcome).toContain(experimentId);
        clock.t = settledAt + RUNNER_RETRY_AFTER_MS[outcome]!;
      }
    });

    it("the lease guard refuses another experiment's START and a token going backwards (23514); leases are never deleted (55000)", async () => {
      const mine = await startedBatch(23);
      const theirs = await startedBatch(24);
      await mine.s.runner.pass();
      await database.query("UPDATE ai_native.batch_runner_leases SET lease_expires_at_utc_ms = 0 WHERE experiment_id = $1", [mine.experimentId]);
      await expect(database.query("UPDATE ai_native.batch_runner_leases SET continuation_id = $2 WHERE experiment_id = $1", [mine.experimentId, theirs.continuationId]))
        .rejects.toMatchObject({ code: "23514" });
      await database.query("UPDATE ai_native.batch_runner_leases SET fencing_token = fencing_token + 1 WHERE experiment_id = $1", [mine.experimentId]);
      await expect(database.query("UPDATE ai_native.batch_runner_leases SET fencing_token = fencing_token - 1 WHERE experiment_id = $1", [mine.experimentId]))
        .rejects.toMatchObject({ code: "23514" });
      await expect(database.query("DELETE FROM ai_native.batch_runner_leases WHERE experiment_id = $1", [mine.experimentId])).rejects.toMatchObject({ code: "55000" });
    });
  });
});
