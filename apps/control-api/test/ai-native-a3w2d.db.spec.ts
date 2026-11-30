/**
 * A3 W2D · migration 204 (the full verification an experiment records for the
 * run its probe linked) on a disposable PostgreSQL database, with the scripted
 * run authority admitting the probe run and scripted requested-spec / lineage
 * reads for the verification run. Proves: the table's shape (append-only,
 * target guard, SELECT/INSERT only, one row per (experiment, run)), a record
 * through the real repository and its read back on the experiment detail, and
 * the guard refusing a row whose command is not the experiment's. Skips
 * without `TEST_DATABASE_URL`.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeFullVerificationService } from "../src/ai-native/experiments/full-verification.service";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_w2d_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `w2d-db-key-${String(++keySeq).padStart(6, "0")}`;
function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

class ManualClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 1;
    return this.t;
  }
}

const ALPHA = { alpha_id: "a_w2d_db_imported", alpha_version_id: "av_w2d_db_imported_1_0_0" };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const windowSet = (k: string, month: number) => {
  const m = String(month).padStart(2, "0");
  return { window_key: k, windows: { is: interval(`2026-${m}-01T00:00:00Z`, `2026-${m}-08T00:00:00Z`), oos: interval(`2026-${m}-08T00:00:00Z`, `2026-${m}-15T00:00:00Z`),
    holdout: interval(`2026-${m}-15T00:00:00Z`, `2026-${m}-18T00:00:00Z`) } };
};
const batchSpec = (seed: number): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: seed,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: null }, { config_key: "b", source, pins: { rsi_length: 9 }, label: null }],
  window_sets: [windowSet("w1", 1), windowSet("w2", 3)], baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null,
});
const facts: CompileFacts = {
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
};
const compiler = { facts: async () => facts, verifyReuse: async (): Promise<ReuseVerificationResult[]> => [] };
const config = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 3_600_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 400, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9, AI_NATIVE_BATCH_RUN_BUDGET: 8,
  AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as ExperimentsConfig;

describe.skipIf(!baseUrl)("A3 W2D · migration 204 and the full verification record on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let clock: ManualClock;
  let authority: BatchScriptedRunAuthority;
  let experiments: AiNativeExperimentsService;
  const a = { actorUserId: "usr_w2d_db_a", workspaceId: "ws_w2d_db_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;
  const VERIFY = `rrun_${"7".repeat(32)}`;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [a.actorUserId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [a.workspaceId, a.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [a.workspaceId, a.actorUserId]);
    repository = new AiNativeExperimentsRepository(database);
    clock = new ManualClock();
    authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
    const dispatcher = new AiNativeDispatcherService(repository, clock, config as never, authority);
    const pacing = new AiNativeDispatchPacingService(repository, clock, config, authority, null);
    experiments = new AiNativeExperimentsService(repository, clock, config, compiler as never, null, null, dispatcher, pacing);
  });
  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  /** An approved batch whose first node was admitted: its run is the probe run a verification copies. */
  async function admitted(seed: number) {
    // The pacing limit is one active AI run: earlier probe runs are completed first.
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    const { result } = await experiments.create(user, a, { question: "Does RSI 9 hold under a full walk-forward?", idempotency_key: key() });
    const { plan } = await experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
    const { receipt } = await experiments.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
      node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-w2d-db-${key()}`);
    expect(receipt.command.state).toBe("ADMITTED");
    return { experimentId: result.experiment.experiment_id, plan, command: receipt.command };
  }

  function service(probeRunId: string) {
    const specs = { requestedSpec: async (_scope: unknown, runId: string) => ({ kind: "OK" as const, status: 200, body: {
      schema_version: "research.run-requested-spec.v1" as const, run_id: runId, requested_spec_digest: "d".repeat(64), alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id,
      requested_spec: runId === VERIFY ? { protocol: "advanced", optimization_mode: "mode_1_decay", optimization_schedule: "global" } : { protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global" },
      execution_profile_id: runId === VERIFY ? "p10.delta-signal-notional-wfo.v1" : "p17.imported-signal-notional.v1", created_at_utc_ms: 1, clone: { intent_kind: "NEW" as const, requires_fresh_preflight: true as const } } }) };
    const lineage = { read: async () => ({ attempts: [
      { attempt_id: "att_probe", parent_attempt_id: null, relation_to_parent: null, intent_kind: "NEW", primary_run: { run_id: probeRunId } },
      { attempt_id: "att_verify", parent_attempt_id: "att_probe", relation_to_parent: null, intent_kind: "NEW", primary_run: { run_id: VERIFY } },
    ], coverage: { older_cursor: null } }) };
    return new AiNativeFullVerificationService(repository, clock, config as never, experiments, specs as never, lineage as never);
  }

  it("applies migration 204: an append-only table with its target guard, one row per (experiment, run) and SELECT / INSERT only", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT to_regclass('ai_native.experiment_full_verifications') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_experiment_full_verifications_target_guard') AS target_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_experiment_full_verifications_append_only_guard') AS append_only_guard,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'experiment_full_verifications_run_unique') AS run_unique,
        has_table_privilege('portal_research_runtime', 'ai_native.experiment_full_verifications', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.experiment_full_verifications', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.experiment_full_verifications', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.experiment_full_verifications', 'DELETE') AS can_delete`);
    expect(shape.rows[0]).toEqual({ present: true, target_guard: true, append_only_guard: true, run_unique: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
  });

  it("records the copy on the probe's experiment through the real repository; the detail lists it; the guard and the unique key hold", async () => {
    const { experimentId, plan, command } = await admitted(21);
    const probeRunId = command.run_id!;
    const fv = service(probeRunId);
    const { receipt, replayed } = await fv.record(a, experimentId, { run_id: VERIFY, parent_run_id: probeRunId, lane: "CURRENT_SOURCE", idempotency_key: key() });
    expect(replayed).toBe(false);
    expect(receipt.verification).toMatchObject({ experiment_id: experimentId, plan_revision_id: plan.plan_revision_id, command_id: command.command_id, parent_run_id: probeRunId,
      run_id: VERIFY, relation: "CLONE_OF", lane: "CURRENT_SOURCE", protocol: { protocol: "advanced", optimization_mode: "mode_1_decay", optimization_schedule: "global",
        execution_profile_id: "p10.delta-signal-notional-wfo.v1" } });
    const rows = (await database.query("SELECT * FROM ai_native.experiment_full_verifications WHERE experiment_id = $1", [experimentId])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].protocol).toEqual(receipt.verification.protocol);
    const detail = await experiments.get(a, experimentId);
    expect(detail.full_verifications).toEqual([receipt.verification]);
    // The same run again answers the row already there (no second row).
    const again = await fv.record(a, experimentId, { run_id: VERIFY, parent_run_id: probeRunId, lane: "CURRENT_SOURCE", idempotency_key: key() });
    expect(again).toMatchObject({ replayed: true, receipt: { verification: { verification_id: receipt.verification.verification_id } } });
    expect((await database.query("SELECT 1 FROM ai_native.experiment_full_verifications WHERE experiment_id = $1", [experimentId])).rowCount).toBe(1);
    // Append-only, unique per (experiment, run), and the command must be one of this experiment's.
    await expect(database.query("UPDATE ai_native.experiment_full_verifications SET lane = 'HISTORICAL' WHERE verification_id = $1", [rows[0].verification_id])).rejects.toBeTruthy();
    const insert = (id: string, commandId: string, runId: string) => database.query(`INSERT INTO ai_native.experiment_full_verifications (verification_id, workspace_id, experiment_id,
      plan_revision_id, node_id, command_id, parent_run_id, run_id, relation, alpha_version_id, lane, protocol, actor_user_id, recorded_at_utc_ms)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CLONE_OF', $9, 'HISTORICAL', $10::jsonb, $11, 1)`, [id, a.workspaceId, experimentId, rows[0].plan_revision_id, rows[0].node_id, commandId,
      probeRunId, runId, ALPHA.alpha_version_id, JSON.stringify(receipt.verification.protocol), a.actorUserId]);
    await expect(insert("fvr_aaaaaaaaaaaaaaaaaaaa", rows[0].command_id, VERIFY)).rejects.toMatchObject({ code: "23505" });
    const other = await admitted(22);
    await expect(insert("fvr_bbbbbbbbbbbbbbbbbbbb", other.command.command_id, `rrun_${"8".repeat(32)}`)).rejects.toMatchObject({ code: expect.stringMatching(/^23/) });
    await expect(insert("fvr_cccccccccccccccccccc", rows[0].command_id, probeRunId)).rejects.toMatchObject({ code: "23514" });
  });
});
