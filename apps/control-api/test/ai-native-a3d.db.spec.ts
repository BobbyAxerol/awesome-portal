/**
 * A3-D · migration 193 (F41 preflight refusal receipts) and the automatic
 * intent reconcile (U-R1, F36) on a disposable PostgreSQL database with the
 * scripted run authority and the scripted producer lookup. Proves: the
 * refusal table's shape (append-only, target guard, SELECT/INSERT only), a
 * refused preflight's receipt written with its state row and read back on
 * the command read, and the resolver's settlement (state row, fencing token
 * + 1, reconcile receipt, audit) through the real CHECKs. Skips without
 * `TEST_DATABASE_URL`.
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
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeIntentResolver } from "../src/ai-native/experiments/dispatch/intent-resolve";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority, Gate, hold, ScriptedCommandLookup } from "./ai-native-faults.scripted-admission";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3d_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `a3d-db-key-${String(++keySeq).padStart(6, "0")}`;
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

const ALPHA = { alpha_id: "a_a3d_db_imported", alpha_version_id: "av_a3d_db_imported_1_0_0" };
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

describe.skipIf(!baseUrl)("A3-D · migration 193 and the intent reconcile on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let clock: ManualClock;
  let authority: BatchScriptedRunAuthority;
  let lookup: ScriptedCommandLookup;
  let services: ReturnType<typeof build>;
  const a = { actorUserId: "usr_a3d_db_a", workspaceId: "ws_a3d_db_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;

  function build() {
    const dispatcher = new AiNativeDispatcherService(repository, clock, config as never, authority);
    const resolver = new AiNativeIntentResolver(repository, clock, dispatcher, lookup, config as never);
    const pacing = new AiNativeDispatchPacingService(repository, clock, config, authority, null, resolver);
    const experiments = new AiNativeExperimentsService(repository, clock, config, compiler as never, null, null, dispatcher, pacing);
    return { dispatcher, resolver, experiments, remaining: new AiNativeDispatchRemainingService(repository, clock, config, dispatcher, pacing, experiments),
      reads: new AiNativeCommandReadService(repository, clock, authority, null, config as never, resolver) };
  }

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
    lookup = new ScriptedCommandLookup(authority, clock);
    services = build();
  });
  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  /** An approved batch whose first node ran and completed; Run the rest takes the next node. */
  async function firstDone(seed: number) {
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    const { result } = await services.experiments.create(user, a, { question: "Does RSI 9 beat RSI 14 on two windows?", idempotency_key: key() });
    const { plan } = await services.experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
    const { receipt } = await services.experiments.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
      node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-a3d-db-${key()}`);
    expect(receipt.command.state).toBe("ADMITTED");
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    return { experimentId: result.experiment.experiment_id, plan, first: receipt.command.command_id };
  }
  const runRest = (experimentId: string, planRevisionId: string, requestId = `req-a3d-db-${key()}`) =>
    services.remaining.dispatchRemaining(user, a, experimentId, { plan_revision_id: planRevisionId, idempotency_key: key() }, requestId);

  it("applies migration 193: an append-only refusal table with its target guard and SELECT / INSERT only", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT to_regclass('ai_native.preflight_refusals') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_preflight_refusals_target_guard') AS target_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_preflight_refusals_append_only_guard') AS append_only_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.preflight_refusals', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.preflight_refusals', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.preflight_refusals', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.preflight_refusals', 'DELETE') AS can_delete`);
    expect(shape.rows[0]).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
  });

  it("F41: a 503 quota refusal writes one receipt with its WAITING_RESOURCE row (no attempt); it is append-only and guarded to its command's revision", async () => {
    const { experimentId, plan, first } = await firstDone(11);
    authority.preflight503(45);
    const { result } = await runRest(experimentId, plan.plan_revision_id, "req-a3d-db-f41");
    expect(result.command).toMatchObject({ state: "WAITING_RESOURCE" });
    const commandId = result.command.command_id;
    expect(commandId).not.toBe(first);
    const rows = (await database.query("SELECT * FROM ai_native.preflight_refusals WHERE command_id = $1", [commandId])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ http_status: 503, native_code: "RESEARCH_PREFLIGHT_UNAVAILABLE", gate: "preflight_manifest_quota", retry_after_seconds: 45,
      settled_state: "WAITING_RESOURCE", plan_revision_id: plan.plan_revision_id, correlation_id: "req-a3d-db-f41" });
    expect((await database.query("SELECT 1 FROM ai_native.dispatch_attempts WHERE command_id = $1", [commandId])).rowCount).toBe(0);
    const read = await services.reads.read(user, a, commandId);
    expect(read.preflight_refusals).toEqual([expect.objectContaining({ refusal_id: rows[0].refusal_id, gate: "preflight_manifest_quota", retry_after_seconds: 45 })]);
    await expect(database.query("UPDATE ai_native.preflight_refusals SET gate = NULL WHERE refusal_id = $1", [rows[0].refusal_id])).rejects.toBeTruthy();
    const other = (await database.query("SELECT plan_revision_id FROM ai_native.plan_revisions WHERE plan_revision_id <> $1 LIMIT 1", [plan.plan_revision_id])).rows[0];
    await expect(database.query(`INSERT INTO ai_native.preflight_refusals (refusal_id, command_id, workspace_id, plan_revision_id, fencing_token, http_status, native_code,
      native_message, gate, retry_after_seconds, settled_state, reason_code, correlation_id, actor_user_id, at_utc_ms)
      VALUES ('pfr_aaaaaaaaaaaaaaaaaaaa', $1, $2, $3, 1, 503, 'X', NULL, NULL, NULL, 'READY', 'X', 'req-x', $4, 1)`,
    [commandId, a.workspaceId, other?.plan_revision_id ?? "pl_aaaaaaaaaaaaaaaaaaaa", a.actorUserId])).rejects.toMatchObject({ code: expect.stringMatching(/^23/) });
  });

  it("U-R1: an unknown outcome past the TTL is settled by the resolver on proof: FAILED_BEFORE_ADMISSION, token + 1, one COMMAND_LOOKUP receipt, one AUTO audit row", async () => {
    const { experimentId, plan } = await firstDone(12);
    const gate = new Gate();
    authority.script({ beforeCommit: hold(gate) });
    const { result } = await runRest(experimentId, plan.plan_revision_id);
    expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT" });
    const commandId = result.command.command_id;
    const before = Number((await database.query("SELECT fencing_token FROM ai_native.dispatch_commands WHERE command_id = $1", [commandId])).rows[0].fencing_token);
    clock.t += 600_001;
    expect(await services.resolver.resolve(a, commandId)).toEqual({ command_id: commandId, verdict: "NOT_ADMITTED", written: true });
    const last = (await database.query("SELECT state, reason_code, fencing_token FROM ai_native.command_states WHERE command_id = $1 ORDER BY seq DESC LIMIT 1", [commandId])).rows[0];
    expect(last).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "NOT_ADMITTED_INTENT_CLOSED" });
    expect(Number(last.fencing_token)).toBe(before + 1);
    expect(Number((await database.query("SELECT fencing_token FROM ai_native.dispatch_commands WHERE command_id = $1", [commandId])).rows[0].fencing_token)).toBe(before + 1);
    expect((await database.query("SELECT method, answer, reason_code FROM ai_native.reconcile_receipts WHERE command_id = $1", [commandId])).rows)
      .toEqual([{ method: "COMMAND_LOOKUP", answer: "CONFIRMED_NOT_ACCEPTED", reason_code: "NOT_ADMITTED_INTENT_CLOSED" }]);
    expect((await database.query("SELECT reason_code FROM ai_native.audit_log WHERE target_ref = $1 AND reason_code LIKE 'AUTO:%'", [commandId])).rows)
      .toEqual([{ reason_code: "AUTO:COMMAND_LOOKUP:CONFIRMED_NOT_ACCEPTED" }]);
    expect(await services.resolver.resolve(a, commandId)).toBeNull();
    expect(authority.runCount()).toBe(2);
  });
});
