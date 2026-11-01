/**
 * S5-B1 · experiments, plan revisions, approvals and dispatch commands on a
 * disposable PostgreSQL database (migration 151, DX-141; B1 cases only).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 151 applies
 * with append-only and target guards and SELECT/INSERT runtime grants, plus
 * the column-restricted UPDATE (lease owner, lease expiry, fencing token) on
 * `dispatch_commands`; the PostgreSQL repository round-trips create, compile
 * and approve; rows are append-only (55000); a command changes only its lease
 * and its fencing token never goes back; `(experiment_id, seq)` and
 * `UNIQUE(plan_revision_id)` on approvals hold (a second approval of the same
 * revision is the natural dedupe, never a second row); two approves racing on
 * two connections leave one approval and one command; the exposure CHECK
 * admits `workspace_experiment`; workspaces stay apart behind the neutral 404.
 *
 * S5-D1 block (end of file): concurrent approval inserts on two connections
 * leave one approval; two commands never share a client intent or a run id;
 * one run-id state row per command; attempts, outcomes and reconcile
 * receipts refuse UPDATE and DELETE (55000); a command refuses an UPDATE of
 * any non-lease column; the fencing CAS admits one of two racing
 * transactions; crash windows W1–W5 with process A on one pool and the
 * recovering process B on another end with exactly one canonical run.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { newAiNativeId } from "../src/ai-native/ids";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";
// S5-D1: crash windows and two-connection races on PostgreSQL.
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { UnavailableCommandLookup } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AiNativeExperimentsConcurrentWrite, type ApprovalRow } from "../src/ai-native/experiments/experiments.store";
import { crash, Gate, hold, ProcessStore, ScriptedRunAuthority, type CreateScript, type PreflightScript } from "./ai-native-faults.scripted-admission";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_xpt_${randomUUID().replaceAll("-", "")}`;
const TABLES = ["experiments", "plan_revisions", "plan_nodes", "approvals", "dispatch_commands", "command_states", "dispatch_attempts",
  "dispatch_attempt_outcomes", "reconcile_receipts"] as const;
let keySeq = 0;
const key = () => `xpt-db-key-${String(++keySeq).padStart(6, "0")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

async function seedUser(database: Pool, userId: string, workspaceId: string): Promise<void> {
  await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
    VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [userId]);
  await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [workspaceId, userId]);
  await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [workspaceId, userId]);
}

class StepClock extends AiNativeClock {
  private t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

const ALPHA = { alpha_id: "a_xpt_db_imported", alpha_version_id: "av_xpt_db_imported_1_0_0" };
const spec = (seed = 7): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  windows: {
    is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
    oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
    holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
  },
  pins: { rsi_length: 14 }, random_seed: seed, baseline_run_id: null,
});
const facts: CompileFacts = {
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
};
const config = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as ExperimentsConfig;

describe.skipIf(!baseUrl)("AI Native S5-B1 · experiments on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let service: AiNativeExperimentsService;
  const a = { actorUserId: "usr_xpt_db_a", workspaceId: "ws_xpt_db_a" };
  const b = { actorUserId: "usr_xpt_db_b", workspaceId: "ws_xpt_db_b" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    await seedUser(database, b.actorUserId, b.workspaceId);
    repository = new AiNativeExperimentsRepository(database);
    service = new AiNativeExperimentsService(repository, new StepClock(), config, { facts: async () => facts } as never);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function ready() {
    const { result } = await service.create(user, a, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key() });
    expect(result.plan_revision?.compilation_status).toBe("READY_TO_APPROVE");
    return { experiment: result.experiment, plan: result.plan_revision! };
  }
  const approveBody = (plan: x.AiNativePlanRevision) => ({
    plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
    consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
  }) as x.AiNativeApprovalCreateRequest;

  it("applies migration 151 with guards, SELECT/INSERT grants and the lease-only UPDATE on dispatch_commands", async () => {
    for (const table of TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS target_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update_table,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_target_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, target_guard: true, can_select: true, can_insert: true, can_update_table: false, can_delete: false });
      const guard = table === "dispatch_commands" ? "ai_native_dispatch_commands_lease_guard" : `ai_native_${table}_append_only_guard`;
      expect((await database.query("SELECT 1 FROM pg_trigger WHERE tgname = $1", [guard])).rowCount, guard).toBe(1);
    }
    const columns = await database.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'ai_native' AND table_name = 'dispatch_commands'
        AND has_column_privilege('portal_research_runtime', 'ai_native.dispatch_commands', column_name, 'UPDATE')
      ORDER BY column_name`);
    expect(columns.rows.map((row) => row.column_name)).toEqual(["fencing_token", "lease_expires_at_utc_ms", "lease_owner"]);
  });

  it("round-trips create, compile and approve; rows are append-only and a command changes only its lease", async () => {
    const { experiment, plan } = await ready();
    const next = await service.compile(user, a, experiment.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, spec: spec(8), idempotency_key: key() });
    expect(next.plan.seq).toBe(2);
    const stale = await service.compile(user, a, experiment.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, spec: spec(9), idempotency_key: key() })
      .then(() => null, (error: unknown) => error);
    expect(stale).toBeInstanceOf(AiNativeError);
    expect((stale as AiNativeError).code).toBe("PLAN_HEAD_CONFLICT");
    const { receipt } = await service.approve(user, a, experiment.experiment_id, approveBody(next.plan), "req-xpt-db-1");
    expect(receipt).toMatchObject({ run: null, label: "202 · dispatch intent · not a run", command: { state: "READY" } });
    for (const sql of [
      ["UPDATE ai_native.experiments SET question = 'x' WHERE experiment_id = $1", experiment.experiment_id],
      ["DELETE FROM ai_native.plan_revisions WHERE plan_revision_id = $1", plan.plan_revision_id],
      ["UPDATE ai_native.approvals SET expires_at_utc_ms = 0 WHERE approval_id = $1", receipt.approval.approval_id],
      ["UPDATE ai_native.command_states SET state = 'ADMITTED' WHERE command_id = $1", receipt.command.command_id],
      ["UPDATE ai_native.dispatch_commands SET client_intent_id = 'ainl.cmd_bbbbbbbbbbbbbbbbbbbb' WHERE command_id = $1", receipt.command.command_id],
      ["UPDATE ai_native.dispatch_commands SET fencing_token = 0 WHERE command_id = $1", receipt.command.command_id],
      ["DELETE FROM ai_native.dispatch_commands WHERE command_id = $1", receipt.command.command_id],
    ] as const) {
      await expect(database.query(sql[0], [sql[1]]), sql[0]).rejects.toMatchObject({ code: "55000" });
    }
    await database.query("UPDATE ai_native.dispatch_commands SET fencing_token = fencing_token + 1, lease_owner = NULL, lease_expires_at_utc_ms = NULL WHERE command_id = $1",
      [receipt.command.command_id]);
    const foreign = await service.get(b, experiment.experiment_id).then(() => null, (error: unknown) => error);
    expect((foreign as AiNativeError).status).toBe(404);
  });

  it("P29: a revoked probe approval reads REVOKED through the PostgreSQL snapshot read (READ ONLY, the one approval's revocation)", async () => {
    const sessionId = newAiNativeId("ses");
    await database.query(`INSERT INTO ai_native.sessions (session_id, workspace_id, owner_user_id, mode, status, context_revision, snapshot_revision, created_at, updated_at, last_activity_at)
      VALUES ($1, $2, $3, 'BUILD', 'ACTIVE', 0, 0, now(), now(), now())`, [sessionId, a.workspaceId, a.actorUserId]);
    const { result } = await service.create(user, a, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(11), idempotency_key: key(), session_id: sessionId });
    const { receipt } = await service.approve(user, a, result.experiment.experiment_id, approveBody(result.plan_revision!), "req-xpt-db-rv");
    const clock = new StepClock();
    const axis = new AiNativeExperimentAxis(repository, service, clock);
    expect((await axis.read(a.actorUserId, a.workspaceId, sessionId, 1))?.axes.approval).toBe("VALID");
    await new AiNativeApprovalRevokeService(repository, clock).revoke(a, receipt.approval.approval_id, { idempotency_key: key() });
    const read = await axis.read(a.actorUserId, a.workspaceId, sessionId, 2);
    expect(read?.axes.approval).toBe("REVOKED");
    expect(read?.actions.find((action) => action.action_id === "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED" });
    expect((await service.get(a, result.experiment.experiment_id)).approvals.map((item) => item.effective)).toEqual(["REVOKED"]);
  });

  it("holds the unique keys: (experiment_id, seq), one approval per plan revision, one command per node", async () => {
    const { experiment, plan } = await ready();
    const row = (await database.query("SELECT * FROM ai_native.plan_revisions WHERE plan_revision_id = $1", [plan.plan_revision_id])).rows[0] as Record<string, unknown>;
    const columns = (await database.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'ai_native' AND table_name = 'plan_revisions' AND column_name <> 'plan_revision_id' ORDER BY ordinal_position`)).rows.map((item) => item.column_name);
    const list = columns.map((name) => `"${name}"`).join(", ");
    // Same (experiment_id, seq) under a fresh id: the unique key answers 23505 (the repository maps it to PLAN_HEAD_CONFLICT).
    await expect(database.query(`INSERT INTO ai_native.plan_revisions (plan_revision_id, ${list}) SELECT $1, ${list} FROM ai_native.plan_revisions WHERE plan_revision_id = $2`,
      [newAiNativeId("pl"), plan.plan_revision_id])).rejects.toMatchObject({ code: "23505" });
    expect(row.experiment_id).toBe(experiment.experiment_id);
    const first = await service.approve(user, a, experiment.experiment_id, approveBody(plan), "req-xpt-db-2");
    const [one, two] = await Promise.all([
      service.approve(user, a, experiment.experiment_id, approveBody(plan), "req-xpt-db-3"),
      service.approve(user, a, experiment.experiment_id, approveBody(plan), "req-xpt-db-4"),
    ]);
    expect(new Set([first, one, two].map((item) => item.receipt.approval.approval_id)).size).toBe(1);
    const counts = await database.query<{ approvals: string; commands: string }>(`SELECT
      (SELECT count(*) FROM ai_native.approvals WHERE plan_revision_id = $1) AS approvals,
      (SELECT count(*) FROM ai_native.dispatch_commands c JOIN ai_native.approvals p ON p.approval_id = c.approval_id WHERE p.plan_revision_id = $1) AS commands`,
    [plan.plan_revision_id]);
    expect(counts.rows[0]).toEqual({ approvals: "1", commands: "1" });
  });

  it("admits workspace_experiment in the widened exposure CHECK", async () => {
    const check = await database.query<{ definition: string }>(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conname = 'exposure_events_group_check' AND conrelid = 'ai_native.exposure_events'::regclass`);
    expect(check.rows[0]?.definition).toContain("workspace_experiment");
    expect(check.rows[0]?.definition).toContain("workspace_draft");
  });
});

// ------------------------------------------------------------------ S5-D1

class D1Clock extends AiNativeClock {
  constructor(public t = Date.now() + 60_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

describe.skipIf(!baseUrl)("AI Native S5-D1 · races, guards and crash windows on disposable PostgreSQL", () => {
  const d1Name = `portal_ainative_xptd1_${randomUUID().replaceAll("-", "")}`;
  let one: Pool;
  let two: Pool;
  const a = { actorUserId: "usr_xpt_d1_a", workspaceId: "ws_xpt_d1_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;
  const dispatchConfig = { ...config, AI_NATIVE_DISPATCH_TIMEOUT_MS: 300 } as ExperimentsConfig & DispatchConfig;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${d1Name}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(d1Name));
    one = new Pool({ connectionString: databaseUrlFor(d1Name), max: 8 });
    two = new Pool({ connectionString: databaseUrlFor(d1Name), max: 8 });
    await seedUser(one, a.actorUserId, a.workspaceId);
  });

  afterAll(async () => {
    await one?.end();
    await two?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${d1Name} WITH (FORCE)`); } finally { await admin.end(); }
  });

  /** A READY command (no dispatcher bound: B1's NotStartedDispatcher leaves it READY). */
  async function readyCommand() {
    const service = new AiNativeExperimentsService(new AiNativeExperimentsRepository(one), new D1Clock(), config, { facts: async () => facts } as never);
    const { result } = await service.create(user, a, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key() });
    const plan = result.plan_revision!;
    const { receipt } = await service.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-${key()}`);
    return { experimentId: result.experiment.experiment_id, plan, commandId: receipt.command.command_id };
  }

  it("two connections inserting an approval of the same plan revision: one commits, the other is the unique key (UNIQUE(plan_revision_id))", async () => {
    const service = new AiNativeExperimentsService(new AiNativeExperimentsRepository(one), new D1Clock(), config, { facts: async () => facts } as never);
    const { result } = await service.create(user, a, { question: "Race the approval insert", spec: spec(), idempotency_key: key() });
    const plan = result.plan_revision!;
    const row = (): ApprovalRow => ({
      approval_id: newAiNativeId("apv"), workspace_id: a.workspaceId, experiment_id: result.experiment.experiment_id, plan_revision_id: plan.plan_revision_id,
      execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id), actor_user_id: a.actorUserId, session_id: null,
      budget: plan.budget, consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, policy_version: "ai_native.approval-policy.v1",
      issued_at_utc_ms: Date.now(), expires_at_utc_ms: Date.now() + 60_000,
    });
    const gate = new Gate();
    const first = new AiNativeExperimentsRepository(one).withActor(a, "write", async (tx) => { await tx.insertApproval(row()); await gate.park(); return "first"; });
    await gate.waiting;
    const second = new AiNativeExperimentsRepository(two).withActor(a, "write", async (tx) => { await tx.insertApproval(row()); return "second"; })
      .then((value) => value, (error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 50));
    gate.open();
    expect(await first).toBe("first");
    expect(await second).toBeInstanceOf(AiNativeExperimentsConcurrentWrite);
    const count = await one.query("SELECT count(*)::int AS n FROM ai_native.approvals WHERE plan_revision_id = $1", [plan.plan_revision_id]);
    expect(count.rows[0].n).toBe(1);
  });

  it("two commands never share a client intent or a run id; one run-id state row per command; a stale token is never issued", async () => {
    const c1 = await readyCommand();
    const c2 = await readyCommand();
    const run = `rrun_${"d".repeat(32)}`;
    const state = (commandId: string, seq: number, runId: string, token = 1) => one.query(`INSERT INTO ai_native.command_states
      (command_id, workspace_id, seq, state, reason_code, run_id, link_verified, retry_after_seconds, fencing_token, attempt_id, actor_user_id, at_utc_ms)
      VALUES ($1, $2, $3, 'ADMITTED', NULL, $4, false, NULL, $5, NULL, $6, $7)`, [commandId, a.workspaceId, seq, runId, token, a.actorUserId, Date.now()]);
    await state(c1.commandId, 2, run);
    await expect(state(c2.commandId, 2, run), "same run on another command").rejects.toMatchObject({ code: "23505" });
    await expect(state(c1.commandId, 3, `rrun_${"e".repeat(32)}`), "second run on one command").rejects.toMatchObject({ code: "23505" });
    await expect(state(c2.commandId, 2, `rrun_${"f".repeat(32)}`, 9), "a token the command never issued").rejects.toMatchObject({ code: "23514" });
    // Another command row carrying c1's client intent: refused by the intent CHECK / unique keys, whichever fires first.
    const copy = await one.query(`INSERT INTO ai_native.dispatch_commands (command_id, workspace_id, approval_id, node_id, client_intent_id, requested_spec_digest, runtime,
        lease_owner, lease_expires_at_utc_ms, fencing_token, created_at_utc_ms)
      SELECT $1, workspace_id, approval_id, node_id, client_intent_id, requested_spec_digest, runtime, NULL, NULL, 1, created_at_utc_ms
        FROM ai_native.dispatch_commands WHERE command_id = $2`, [newAiNativeId("cmd"), c1.commandId]).then(() => null, (error: { code?: string }) => error.code);
    expect(["23505", "23514"]).toContain(copy);
    const intents = await one.query("SELECT count(DISTINCT client_intent_id)::int AS n, count(*)::int AS rows FROM ai_native.dispatch_commands WHERE command_id = ANY($1)",
      [[c1.commandId, c2.commandId]]);
    expect(intents.rows[0]).toEqual({ n: 2, rows: 2 });
  });

  it("attempts, outcomes and reconcile receipts refuse UPDATE and DELETE (55000); a command refuses an UPDATE of any non-lease column", async () => {
    const c = await readyCommand();
    const attemptId = newAiNativeId("dsa");
    const reconcileId = newAiNativeId("rcl");
    await one.query(`INSERT INTO ai_native.dispatch_attempts (attempt_id, command_id, workspace_id, ordinal, kind, fencing_token, preflight_token, sent_at_utc_ms, actor_user_id,
      created_at_utc_ms) VALUES ($1, $2, $3, 1, 'SUBMIT', 1, 'rpft_d1_0001', $4, $5, $4)`, [attemptId, c.commandId, a.workspaceId, Date.now(), a.actorUserId]);
    await one.query(`INSERT INTO ai_native.dispatch_attempt_outcomes (attempt_id, command_id, workspace_id, late, outcome, native_status, native_code, native_message,
      upstream_body, retry_after_seconds, run_id, replayed, fencing_token, at_utc_ms) VALUES ($1, $2, $3, false, 'OUTCOME_UNKNOWN', NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, $4)`,
    [attemptId, c.commandId, a.workspaceId, Date.now()]);
    await one.query(`INSERT INTO ai_native.reconcile_receipts (reconcile_id, command_id, workspace_id, method, answer, created_on_reconcile, attempt_id, run_id, reason_code,
      upstream_refs, actor_user_id, at_utc_ms) VALUES ($1, $2, $3, 'NONE', 'UNKNOWN', false, NULL, NULL, 'LOOKUP_UNAVAILABLE_BR14', NULL, $4, $5)`,
    [reconcileId, c.commandId, a.workspaceId, a.actorUserId, Date.now()]);
    for (const [sql, value] of [
      ["UPDATE ai_native.dispatch_attempts SET sent_at_utc_ms = NULL WHERE attempt_id = $1", attemptId],
      ["DELETE FROM ai_native.dispatch_attempts WHERE attempt_id = $1", attemptId],
      ["UPDATE ai_native.dispatch_attempt_outcomes SET outcome = 'ADMITTED', run_id = 'rrun_x' WHERE attempt_id = $1", attemptId],
      ["DELETE FROM ai_native.dispatch_attempt_outcomes WHERE attempt_id = $1", attemptId],
      ["UPDATE ai_native.reconcile_receipts SET answer = 'CONFIRMED_NOT_ACCEPTED' WHERE reconcile_id = $1", reconcileId],
      ["DELETE FROM ai_native.reconcile_receipts WHERE reconcile_id = $1", reconcileId],
    ] as const) {
      await expect(one.query(sql, [value]), sql).rejects.toMatchObject({ code: "55000" });
    }
    // BEFORE UPDATE guards fire before CHECK and FK: every real change of a non-lease column is 55000.
    for (const [column, expression] of [["command_id", "'cmd_' || repeat('b', 20)"], ["workspace_id", "'ws_xpt_db_b'"], ["approval_id", "'apv_' || repeat('b', 20)"],
      ["node_id", "'nod_' || repeat('b', 20)"], ["client_intent_id", "client_intent_id || 'x'"], ["requested_spec_digest", `'${"0".repeat(64)}'`], ["runtime", "'FIXTURE'"],
      ["created_at_utc_ms", "created_at_utc_ms + 1"]] as const) {
      await expect(one.query(`UPDATE ai_native.dispatch_commands SET ${column} = ${expression} WHERE command_id = $1`, [c.commandId]), column)
        .rejects.toMatchObject({ code: "55000" });
    }
    await one.query("UPDATE ai_native.dispatch_commands SET lease_owner = 'd1', lease_expires_at_utc_ms = 1, fencing_token = fencing_token WHERE command_id = $1", [c.commandId]);
  });

  it("the fencing CAS admits exactly one of two racing transactions on two connections", async () => {
    const c = await readyCommand();
    const token = (await one.query("SELECT fencing_token FROM ai_native.dispatch_commands WHERE command_id = $1", [c.commandId])).rows[0].fencing_token as number;
    const left = await one.connect();
    const right = await two.connect();
    try {
      await left.query("BEGIN");
      await right.query("BEGIN");
      const cas = "UPDATE ai_native.dispatch_commands SET fencing_token = $2 + 1, lease_owner = $3, lease_expires_at_utc_ms = $4 WHERE command_id = $1 AND fencing_token = $2";
      const won = await left.query(cas, [c.commandId, token, "reconcile:left", Date.now() + 60_000]);
      const racing = right.query(cas, [c.commandId, token, "retry:right", Date.now() + 60_000]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await left.query("COMMIT");
      const lost = await racing;
      await right.query("COMMIT");
      expect([won.rowCount, lost.rowCount]).toEqual([1, 0]);
    } finally {
      left.release();
      right.release();
    }
    const after = await one.query("SELECT fencing_token, lease_owner FROM ai_native.dispatch_commands WHERE command_id = $1", [c.commandId]);
    expect(after.rows[0]).toEqual({ fencing_token: token + 1, lease_owner: "reconcile:left" });
  });

  /** Process A on pool `one` dies in the window; process B on pool `two` recovers. */
  /* S12-P21: long enough for the command to leave READY on a slow database (50 ms read READY in 9 of 12 runs on its own); the gate holds the call past it either way. */
  const W3_DISPATCH_TIMEOUT_MS = 1_500;
  async function crashWindow(windowName: "W1" | "W2" | "W3" | "W4" | "W5") {
    const clock = new D1Clock();
    const authority = new ScriptedRunAuthority(clock, ALPHA.alpha_version_id);
    const processOf = (pool: Pool) => {
      const store = new ProcessStore(new AiNativeExperimentsRepository(pool));
      const dispatcher = new AiNativeDispatcherService(store, clock, windowName === "W3" ? { ...dispatchConfig, AI_NATIVE_DISPATCH_TIMEOUT_MS: W3_DISPATCH_TIMEOUT_MS } : dispatchConfig, authority);
      const experiments = new AiNativeExperimentsService(store, clock, windowName === "W3" ? { ...dispatchConfig, AI_NATIVE_DISPATCH_TIMEOUT_MS: W3_DISPATCH_TIMEOUT_MS } : dispatchConfig,
        { facts: async () => facts } as never, null, null, dispatcher);
      const commands = new AiNativeCommandsService(store, clock, dispatcher, new UnavailableCommandLookup(), experiments);
      return { store, experiments, commands };
    };
    const A = processOf(one);
    const B = processOf(two);
    authority.onCrash = () => A.store.kill();
    const gate = new Gate();
    const scripts: Record<typeof windowName, { preflight?: PreflightScript; create?: CreateScript }> = {
      W1: { preflight: { kind: "FAULT", fault: crash() } },
      W2: { create: { beforeCommit: crash() } },
      W3: { preflight: { kind: "OK", advanceClockMs: 30 }, create: { afterCommitBeforeReply: hold(gate) } },
      W4: { create: { afterCommitBeforeReply: crash() } },
      W5: {},
    };
    if (scripts[windowName].preflight) authority.preflightScript(scripts[windowName].preflight!);
    if (scripts[windowName].create) authority.script(scripts[windowName].create!);
    if (windowName === "W5") {
      let crashed = false;
      authority.specOverride = () => {
        if (!crashed) {
          crashed = true;
          A.store.kill();
        }
        return null;
      };
    }
    const { result } = await A.experiments.create(user, a, { question: `crash window ${windowName}`, spec: spec(), idempotency_key: key() });
    const plan = result.plan_revision!;
    const approving = A.experiments.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-${windowName}`);
    if (windowName === "W3") {
      const { receipt } = await approving;
      expect(receipt.command.state).toBe("OUTCOME_UNKNOWN");
      A.store.kill();
      gate.open();
    }
    for (let i = 0; i < 200 && !A.store.dead; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
    expect(A.store.dead).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const command = (await two.query(`SELECT c.command_id, c.client_intent_id FROM ai_native.dispatch_commands c JOIN ai_native.approvals p ON p.approval_id = c.approval_id
      WHERE p.plan_revision_id = $1`, [plan.plan_revision_id])).rows[0] as { command_id: string; client_intent_id: string };
    clock.t += 60_001;
    const seq = (await two.query("SELECT max(seq)::int AS seq FROM ai_native.command_states WHERE command_id = $1", [command.command_id])).rows[0].seq as number;
    const fresh = { ...user };
    if (windowName === "W1") {
      const { result: retried } = await B.commands.retryDispatch(fresh, a, command.command_id, { expected_command_seq: seq, idempotency_key: key() }, `req-${windowName}-b`);
      expect(retried.command.state).toBe("ADMITTED");
    } else {
      const answer = await B.commands.reconcile(fresh, a, command.command_id, { expected_command_seq: seq, idempotency_key: key() }, `req-${windowName}-b`);
      expect(answer.reconcile, windowName).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: windowName === "W2" });
    }
    const rows = await two.query(`SELECT
        (SELECT count(*)::int FROM ai_native.command_states WHERE command_id = $1 AND run_id IS NOT NULL) AS linked,
        (SELECT state FROM ai_native.command_states WHERE command_id = $1 ORDER BY seq DESC LIMIT 1) AS state,
        (SELECT count(*)::int FROM ai_native.dispatch_attempt_outcomes WHERE command_id = $1 AND late) AS late`, [command.command_id]);
    expect(rows.rows[0], windowName).toEqual({ linked: 1, state: "ADMITTED", late: 0 });
    expect(authority.runCount(command.client_intent_id), windowName).toBe(1);
    void approving;
  }

  for (const windowName of ["W1", "W2", "W3", "W4", "W5"] as const) {
    it(`crash window ${windowName}: process A dies on pool one, process B on pool two recovers to exactly one canonical run`, async () => {
      await crashWindow(windowName);
    });
  }
});
