/**
 * S6-B1 · batch plan nodes, reuse checks, controls, revocations, pacing and
 * cancel receipts on a disposable PostgreSQL database (migration 152; B1
 * cases only).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 152 applies
 * with target and append-only guards and SELECT/INSERT runtime grants on the
 * five new tables; the widened CHECKs admit a batch node key, REUSE_RUN, up
 * to nine approved nodes and BATCH_SEE_COMPARISONS; the PostgreSQL repository
 * round-trips a batch compile (nodes with dispositions, reuse receipts),
 * steer and approve (one command, first EXECUTE node); the executable-node
 * trigger refuses a command for a REUSE or CARRIED node (23514); new rows are
 * append-only (55000); `UNIQUE(experiment_id, seq)` on controls (gapless),
 * `UNIQUE(approval_id)` on revocations and `UNIQUE(plan_revision_id,
 * dispatch_order)` on nodes hold.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import type { AiNativeDispatchPacing, AiNativePacingVerdict } from "../src/ai-native/experiments/experiments.ports";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { newAiNativeId } from "../src/ai-native/ids";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";
// S6-B2: route 12, controls, revoke, cancel and the D3 gate on PostgreSQL with the scripted authority.
import { AiNativeExperimentControlsService } from "../src/ai-native/experiments/dispatch/controls.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeRunCancelService } from "../src/ai-native/experiments/dispatch/run-cancel.service";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { BatchScriptedRunAuthority, Gate, hold } from "./ai-native-faults.scripted-admission";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_batch_${randomUUID().replaceAll("-", "")}`;
const NEW_TABLES = ["reuse_verifications", "experiment_controls", "approval_revocations", "dispatch_pacing_receipts", "run_cancel_receipts"] as const;
let keySeq = 0;
const key = () => `batch-db-key-${String(++keySeq).padStart(6, "0")}`;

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

const ALPHA = { alpha_id: "a_batch_db_imported", alpha_version_id: "av_batch_db_imported_1_0_0" };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const windowSet = (key: string, month: number) => {
  const m = String(month).padStart(2, "0");
  return { window_key: key, windows: { is: interval(`2026-${m}-01T00:00:00Z`, `2026-${m}-08T00:00:00Z`), oos: interval(`2026-${m}-08T00:00:00Z`, `2026-${m}-15T00:00:00Z`),
    holdout: interval(`2026-${m}-15T00:00:00Z`, `2026-${m}-${month === 1 ? "17" : "18"}T00:00:00Z`) } };
};
const RUN_REUSED = `rrun_${"4".repeat(32)}`;
const batchSpec = (seed = 7): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH",
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  random_seed: seed,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: null }, { config_key: "b", source, pins: { rsi_length: 9 }, label: null }],
  window_sets: [windowSet("w1", 1), windowSet("w2", 3), windowSet("w3", 5)],
  baseline_config_key: "a",
  reuse: [{ node_key: "a.w2", run_id: RUN_REUSED }],
  dispatch_order: null,
  derive_from: null,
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
const pacing: AiNativeDispatchPacing = {
  verdict: async (): Promise<AiNativePacingVerdict> => ({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE", active: [], limit: 1, observed_command_ids: [],
    observed_at_utc_ms: Date.now() }),
};
const config = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9, AI_NATIVE_BATCH_RUN_BUDGET: 8,
  AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000,
} as ExperimentsConfig;

describe.skipIf(!baseUrl)("AI Native S6-B1 · batch experiments on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let service: AiNativeExperimentsService;
  const a = { actorUserId: "usr_batch_db_a", workspaceId: "ws_batch_db_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    repository = new AiNativeExperimentsRepository(database);
    service = new AiNativeExperimentsService(repository, new StepClock(), config, compiler as never, null, null, null, pacing);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function readyBatch(seed = 7) {
    const { result } = await service.create(user, a, { question: "Does RSI 9 beat RSI 14 on three windows?", idempotency_key: key() });
    const { plan } = await service.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    return { experiment: result.experiment, plan };
  }
  const approveBody = (plan: x.AiNativePlanRevision) => ({
    plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
    node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
    consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
  }) as x.AiNativeApprovalCreateRequest;

  it("applies migration 152: five append-only tables with target guards and SELECT/INSERT grants; the executable-node guard on commands", async () => {
    for (const table of NEW_TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS target_guard,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $3) AS append_only_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_target_guard`, `ai_native_${table}_append_only_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    for (const trigger of ["ai_native_dispatch_commands_node_executable_guard", "ai_native_plan_nodes_batch_guard"]) {
      expect((await database.query("SELECT 1 FROM pg_trigger WHERE tgname = $1", [trigger])).rowCount, trigger).toBe(1);
    }
    const constraints = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname IN ('plan_nodes_node_key_check', 'plan_nodes_operation_check', 'approvals_node_ids_check', 'plan_revisions_comparability_absence_reason_check',
        'plan_nodes_batch_keys_check', 'plan_nodes_disposition_shape_check') ORDER BY conname`);
    expect(constraints.rows.map((row) => row.conname)).toHaveLength(6);
  });

  it("round-trips a batch compile, steer and approve through the widened CHECKs; one command for the first EXECUTE node", async () => {
    const { experiment, plan } = await readyBatch();
    expect(plan.nodes.map((node) => [node.node_key, node.disposition, node.dispatch_order])).toEqual([["a.w1", "EXECUTE", 1], ["a.w2", "REUSE", 2], ["a.w3", "EXECUTE", 3],
      ["b.w1", "EXECUTE", 4], ["b.w2", "EXECUTE", 5], ["b.w3", "EXECUTE", 6]]);
    expect(plan.nodes.find((node) => node.node_key === "a.w2")?.reuse?.verification.outcome).toBe("VERIFIED");
    const stored = await database.query("SELECT comparability_absence_reason FROM ai_native.plan_revisions WHERE plan_revision_id = $1", [plan.plan_revision_id]);
    expect(stored.rows[0]).toEqual({ comparability_absence_reason: "BATCH_SEE_COMPARISONS" });
    const steered = await service.steer(a, experiment.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() });
    expect(steered.plan.nodes.filter((node) => node.disposition === "SKIPPED")).toHaveLength(4);
    const fresh = await readyBatch(8);
    const { receipt } = await service.approve(user, a, fresh.experiment.experiment_id, approveBody(fresh.plan), "req-batch-db-1");
    expect(receipt.command).toMatchObject({ state: "READY", reason_code: "PACING_RUN_ACTIVE", node_id: fresh.plan.nodes[0]!.node_id });
    const approval = await database.query<{ n: number }>("SELECT jsonb_array_length(node_ids) AS n FROM ai_native.approvals WHERE approval_id = $1", [receipt.approval.approval_id]);
    expect(approval.rows[0]!.n).toBe(5);
    expect((await database.query("SELECT 1 FROM ai_native.dispatch_commands WHERE approval_id = $1", [receipt.approval.approval_id])).rowCount).toBe(1);
    expect((await database.query("SELECT decision FROM ai_native.dispatch_pacing_receipts WHERE node_id = $1", [fresh.plan.nodes[0]!.node_id])).rows)
      .toEqual([{ decision: "DEFER" }]);
    expect((await database.query("SELECT lease_owner FROM ai_native.dispatch_commands WHERE command_id = $1", [receipt.command.command_id])).rows).toEqual([{ lease_owner: null }]);

    // The executable-node trigger: a command for the REUSE node is refused.
    const reuseNode = fresh.plan.nodes.find((node) => node.disposition === "REUSE")!;
    const commandId = newAiNativeId("cmd");
    await expect(database.query(`INSERT INTO ai_native.dispatch_commands (command_id, workspace_id, approval_id, node_id, client_intent_id, requested_spec_digest,
      runtime, lease_owner, lease_expires_at_utc_ms, fencing_token, created_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, 'REAL', NULL, NULL, 1, $7)`,
    [commandId, a.workspaceId, receipt.approval.approval_id, reuseNode.node_id, `ainl.${commandId}`, reuseNode.requested_spec_digest, Date.now()]))
      .rejects.toMatchObject({ code: "23514" });
  });

  it("keeps the new rows append-only (55000) and holds their unique keys", async () => {
    const { experiment, plan } = await readyBatch(9);
    const { receipt } = await service.approve(user, a, experiment.experiment_id, approveBody(plan), "req-batch-db-2");
    const now = Date.now();
    await repository.withActor(a, "write", async (tx) => {
      await tx.insertControl({ control_id: newAiNativeId("ctl"), workspace_id: a.workspaceId, experiment_id: experiment.experiment_id, seq: 1, control: "PAUSE_DISPATCH",
        reason: null, actor_user_id: a.actorUserId, at_utc_ms: now });
      await tx.insertRevocation({ revocation_id: newAiNativeId("rvk"), workspace_id: a.workspaceId, approval_id: receipt.approval.approval_id, actor_user_id: a.actorUserId,
        reason: null, at_utc_ms: now });
    });
    // Gapless seq: a second seq 1 and a jump to seq 3 are both refused.
    for (const seq of [1, 3]) {
      await expect(repository.withActor(a, "write", (tx) => tx.insertControl({ control_id: newAiNativeId("ctl"), workspace_id: a.workspaceId,
        experiment_id: experiment.experiment_id, seq, control: "RESUME_DISPATCH", reason: null, actor_user_id: a.actorUserId, at_utc_ms: now + 1 }))).rejects.toBeTruthy();
    }
    await expect(repository.withActor(a, "write", (tx) => tx.insertRevocation({ revocation_id: newAiNativeId("rvk"), workspace_id: a.workspaceId,
      approval_id: receipt.approval.approval_id, actor_user_id: a.actorUserId, reason: null, at_utc_ms: now + 2 }))).rejects.toBeTruthy();
    for (const sql of [
      ["UPDATE ai_native.experiment_controls SET reason = 'x' WHERE experiment_id = $1", experiment.experiment_id],
      ["DELETE FROM ai_native.approval_revocations WHERE approval_id = $1", receipt.approval.approval_id],
      ["UPDATE ai_native.reuse_verifications SET outcome = 'NOT_EXACT' WHERE experiment_id = $1", experiment.experiment_id],
      ["DELETE FROM ai_native.dispatch_pacing_receipts WHERE experiment_id = $1", experiment.experiment_id],
      ["UPDATE ai_native.plan_nodes SET disposition = 'SKIPPED' WHERE plan_revision_id = $1", plan.plan_revision_id],
    ] as const) {
      await expect(database.query(sql[0], [sql[1]]), sql[0]).rejects.toMatchObject({ code: "55000" });
    }
    const node = (await database.query("SELECT * FROM ai_native.plan_nodes WHERE plan_revision_id = $1 ORDER BY dispatch_order LIMIT 1", [plan.plan_revision_id])).rows[0] as Record<string, unknown>;
    const columns = (await database.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'ai_native' AND table_name = 'plan_nodes' AND column_name NOT IN ('node_id', 'node_key', 'config_key', 'window_key') ORDER BY ordinal_position`)).rows.map((row) => row.column_name);
    const list = columns.map((name) => `"${name}"`).join(", ");
    // Same (plan_revision_id, dispatch_order) under a fresh id and a coherent fresh key (plan_nodes_batch_keys_check): refused by the unique index.
    await expect(database.query(`INSERT INTO ai_native.plan_nodes (node_id, node_key, config_key, window_key, ${list}) SELECT $1, 'z.w9', 'z', 'w9', ${list} FROM ai_native.plan_nodes WHERE node_id = $2`,
      [newAiNativeId("nod"), node.node_id])).rejects.toMatchObject({ code: "23505" });
  });
});

// ------------------------------------------------------------------ S6-B2 (VS-C lane on PostgreSQL)

describe.skipIf(!baseUrl)("AI Native S6-B2 · Run the rest, pacing, controls, D3 gate, revoke and cancel on disposable PostgreSQL", () => {
  const b2Database = `portal_ainative_batchb2_${randomUUID().replaceAll("-", "")}`;
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let clock: StepClock;
  let authority: BatchScriptedRunAuthority;
  let services: ReturnType<typeof build>;
  const a = { actorUserId: "usr_batch_b2_a", workspaceId: "ws_batch_b2_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;
  const b2Config = { ...config, FEATURE_AI_NATIVE_RUN_CANCEL: "true", AI_NATIVE_DISPATCH_TIMEOUT_MS: 5_000 } as ExperimentsConfig;

  function build() {
    const dispatcher = new AiNativeDispatcherService(repository, clock, b2Config as never, authority);
    const pacingService = new AiNativeDispatchPacingService(repository, clock, b2Config, authority);
    const experiments = new AiNativeExperimentsService(repository, clock, b2Config, compiler as never, null, null, dispatcher, pacingService);
    return {
      experiments,
      remaining: new AiNativeDispatchRemainingService(repository, clock, b2Config, dispatcher, pacingService, experiments),
      controls: new AiNativeExperimentControlsService(repository, clock, b2Config, experiments),
      revocations: new AiNativeApprovalRevokeService(repository, clock, experiments),
      cancels: new AiNativeRunCancelService(repository, clock, b2Config as never, authority, experiments),
    };
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${b2Database}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(b2Database));
    database = new Pool({ connectionString: databaseUrlFor(b2Database), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    repository = new AiNativeExperimentsRepository(database);
    clock = new StepClock();
    authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
    services = build();
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${b2Database} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function approvedBatch(seed: number) {
    // Every earlier AI run of the actor finished, so pacing lets this approve dispatch its first node.
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    const { result } = await services.experiments.create(user, a, { question: "Does RSI 9 beat RSI 14 on three windows?", idempotency_key: key() });
    const { plan } = await services.experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    const { receipt } = await services.experiments.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
      node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-b2-${key()}`);
    return { experimentId: result.experiment.experiment_id, plan, receipt };
  }
  const runRest = (experimentId: string, planRevisionId: string) =>
    services.remaining.dispatchRemaining(user, a, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, `req-b2-${key()}`);
  async function code(promise: Promise<unknown>): Promise<string> {
    const caught = await promise.then(() => null, (error: unknown) => error);
    if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
    return caught.code;
  }
  const count = async (sql: string, params: unknown[]) => Number((await database.query<{ n: string }>(sql, params)).rows[0]!.n);
  const runOf = async (commandId: string) => (await database.query<{ run_id: string }>(
    "SELECT run_id FROM ai_native.command_states WHERE command_id = $1 AND run_id IS NOT NULL", [commandId])).rows[0]!.run_id;

  it("VS-C lane: approve dispatches a.w1; Run the rest waits on pacing with zero rows, then dispatches a.w3 (next EXECUTE node in dispatch order; a.w2 is REUSE); REUSE nodes never get a command; one run per intent", async () => {
    const { experimentId, plan, receipt } = await approvedBatch(11);
    expect(receipt.command.state).toBe("ADMITTED");
    const rows = async () => [await count("SELECT count(*) AS n FROM ai_native.dispatch_commands WHERE approval_id = $1", [receipt.approval.approval_id]),
      await count("SELECT count(*) AS n FROM ai_native.dispatch_pacing_receipts WHERE experiment_id = $1", [experimentId]),
      await count("SELECT count(*) AS n FROM ai_native.command_receipts WHERE workspace_id = $1", [a.workspaceId])];
    const before = await rows();
    expect(await code(runRest(experimentId, plan.plan_revision_id))).toBe("DISPATCH_PACING_ACTIVE");
    expect(await rows()).toEqual(before);
    authority.completed.add(await runOf(receipt.command.command_id));
    const { result } = await runRest(experimentId, plan.plan_revision_id);
    expect(result).toMatchObject({ command: { state: "ADMITTED", node_id: plan.nodes.find((node) => node.node_key === "a.w3")!.node_id }, pacing: { decision: "DISPATCH" } });
    expect((await database.query("SELECT decision FROM ai_native.dispatch_pacing_receipts WHERE experiment_id = $1 ORDER BY at_utc_ms", [experimentId])).rows)
      .toEqual([{ decision: "DISPATCH" }, { decision: "DISPATCH" }]);
    const reuse = plan.nodes.filter((node) => node.disposition === "REUSE").map((node) => node.node_id);
    expect(await count("SELECT count(*) AS n FROM ai_native.dispatch_commands WHERE node_id = ANY($1::text[])", [reuse])).toBe(0);
    for (const intent of (await database.query<{ client_intent_id: string }>("SELECT client_intent_id FROM ai_native.dispatch_commands WHERE approval_id = $1",
      [receipt.approval.approval_id])).rows) expect(authority.runCount(intent.client_intent_id)).toBe(1);
  });

  it("controls CAS on UNIQUE(experiment_id, seq); a pause between D0 and D3 settles FAILED_BEFORE_ADMISSION with no attempt (lock order experiment → command)", async () => {
    const { experimentId, plan, receipt } = await approvedBatch(12);
    authority.completed.add(await runOf(receipt.command.command_id));
    const gate = new Gate();
    authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const parked = runRest(experimentId, plan.plan_revision_id);
    await gate.waiting;
    const ack = await services.controls.control(a, experimentId, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    expect(ack.receipt).toMatchObject({ effective: "PAUSED", control: { seq: 1 } });
    expect(await code(services.controls.control(a, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 0, idempotency_key: key() }))).toBe("CONTROL_SEQ_CONFLICT");
    gate.open();
    const { result } = await parked;
    expect(result.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "DISPATCH_PAUSED" });
    expect(await count("SELECT count(*) AS n FROM ai_native.dispatch_attempts WHERE command_id = $1", [result.command.command_id])).toBe(0);
    expect(await code(runRest(experimentId, plan.plan_revision_id))).toBe("DISPATCH_PAUSED");
    await services.controls.control(a, experimentId, { control: "RESUME_DISPATCH", expected_control_seq: 1, idempotency_key: key() });
    expect((await database.query("SELECT seq, control FROM ai_native.experiment_controls WHERE experiment_id = $1 ORDER BY seq", [experimentId])).rows)
      .toEqual([{ seq: 1, control: "PAUSE_DISPATCH" }, { seq: 2, control: "RESUME_DISPATCH" }]);
  });

  it("revoke settles nothing already sent and blocks Run the rest; cancel stores the upstream body verbatim and leaves the command unchanged", async () => {
    const { experimentId, plan, receipt } = await approvedBatch(13);
    const states = await count("SELECT count(*) AS n FROM ai_native.command_states WHERE command_id = $1", [receipt.command.command_id]);
    const cancelled = await services.cancels.cancel(user, a, receipt.command.command_id, { expected_command_seq: states, reason: "wrong window", idempotency_key: key() }, "req-b2-c");
    expect(cancelled.receipt.upstream).toMatchObject({ schema_version: "research.progress-cancel.v1", status: "CANCEL_REQUESTED" });
    expect((await database.query("SELECT outcome, upstream->>'status' AS status FROM ai_native.run_cancel_receipts WHERE command_id = $1", [receipt.command.command_id])).rows)
      .toEqual([{ outcome: "ACCEPTED", status: "CANCEL_REQUESTED" }]);
    expect(await count("SELECT count(*) AS n FROM ai_native.command_states WHERE command_id = $1", [receipt.command.command_id])).toBe(states);
    const revoked = await services.revocations.revoke(a, receipt.approval.approval_id, { idempotency_key: key() });
    expect(revoked.receipt).toMatchObject({ approval: { effective: "REVOKED" }, settled_command_ids: [] });
    expect(await code(services.revocations.revoke(a, receipt.approval.approval_id, { idempotency_key: key() }))).toBe("APPROVAL_NOT_REVOCABLE");
    authority.completed.add(await runOf(receipt.command.command_id));
    expect(await code(runRest(experimentId, plan.plan_revision_id))).toBe("APPROVAL_REVOKED");
    expect(await count("SELECT count(*) AS n FROM ai_native.approval_revocations WHERE approval_id = $1", [receipt.approval.approval_id])).toBe(1);
  });

  // S6-B2-F1 (BR-79): the PostgreSQL read of leased READY commands; approve while paused keeps the first node READY without a lease.
  it("S6-B2-F1: a READY command under a live lease holds the actor's pacing slot (leasedReadyAiCommandsOfActor); approve while paused sends nothing", async () => {
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    const gate = new Gate();
    authority.preflightScript({ kind: "FAULT", fault: hold(gate) });
    const parked = approvedBatch(14);
    await gate.waiting;
    const leased = await repository.withActor(a, "read", (tx) => tx.leasedReadyAiCommandsOfActor(a.workspaceId, a.actorUserId, clock.now()));
    expect(leased).toHaveLength(1);
    const pacing = new AiNativeDispatchPacingService(repository, clock, b2Config, authority);
    expect(await pacing.verdict(user, a, new AbortController().signal)).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE",
      active: [{ command_id: leased[0]!.command_id, state: "READY" }] });
    gate.open();
    const { receipt } = await parked;
    expect(receipt.command.state).toBe("ADMITTED");
    expect(await repository.withActor(a, "read", (tx) => tx.leasedReadyAiCommandsOfActor(a.workspaceId, a.actorUserId, clock.now()))).toHaveLength(0);
    authority.completed.add(await runOf(receipt.command.command_id));
    const { result } = await services.experiments.create(user, a, { question: "Paused before approve?", idempotency_key: key() });
    const { plan } = await services.experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(15), idempotency_key: key() });
    await services.controls.control(a, result.experiment.experiment_id, { control: "PAUSE_DISPATCH", expected_control_seq: 0, idempotency_key: key() });
    const creates = authority.creates().length;
    const paused = await services.experiments.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
      node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-b2-${key()}`);
    expect(paused.receipt.command).toMatchObject({ state: "READY", reason_code: "DISPATCH_PAUSED" });
    expect((await database.query("SELECT lease_owner FROM ai_native.dispatch_commands WHERE command_id = $1", [paused.receipt.command.command_id])).rows)
      .toEqual([{ lease_owner: null }]);
    expect(authority.creates()).toHaveLength(creates);
  });

  // S12-P15 (F28): found by the DB load lane (PROBE, INV-06): the approve transaction held only the experiment lock, so two approvals
  // of one actor on two experiments re-read "nothing active" side by side under READ COMMITTED and both leased (15 of 15 pairs on the
  // server without the lock; 1 of 15 with the lock alone, when a command left READY between the two re-reads). The actor pacing lock and
  // the leased-first re-read: 80 of 80 pairs. Eight pairs here.
  it("S12-P15 (F28): two approvals of one actor on two experiments at once dispatch one run; the other waits READY · PACING_RUN_ACTIVE (8 pairs)", async () => {
    for (let pair = 0; pair < 8; pair += 1) {
      for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
      const plans = [];
      for (const seed of [16 + 2 * pair, 17 + 2 * pair]) {
        const { result } = await services.experiments.create(user, a, { question: `Concurrent approve ${seed}?`, idempotency_key: key() });
        const { plan } = await services.experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
        expect(plan.compilation_status).toBe("READY_TO_APPROVE");
        plans.push({ experimentId: result.experiment.experiment_id, plan });
      }
      const creates = authority.creates().length;
      const receipts = await Promise.all(plans.map(({ experimentId, plan }) => services.experiments.approve(user, a, experimentId, {
        plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
        node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
        consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
      } as x.AiNativeApprovalCreateRequest, `req-b2-${key()}`)));
      const states = receipts.map(({ receipt }) => `${receipt.command.state}${receipt.command.reason_code ? ` ${receipt.command.reason_code}` : ""}`).sort();
      expect(states, `pair ${pair}`).toEqual(["ADMITTED", "READY PACING_RUN_ACTIVE"]);
      expect(authority.creates()).toHaveLength(creates + 1);
    }
  }, 240_000);
});
