/**
 * S11-B5 · migration 162 on a disposable PostgreSQL database: the consented
 * continuation of a finite approved batch (BR-76) and the stranded intent
 * sweep (F8-10) through the PostgreSQL repository.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the table exists with
 * its target guard, append-only trigger and SELECT/INSERT runtime grants and
 * the purpose-named constraints; START, a step through route 12 and STOP
 * round-trip through the repository with a gapless seq; the stranded sweep
 * stores one OUTCOME_UNKNOWN row past the preflight window and never
 * re-submits; the target guard refuses an approval of another experiment
 * (23514), a seq gap (23505) and a START with a reason (23514); rows are
 * append-only (55000).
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
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { STRANDED_REASON } from "../src/ai-native/experiments/stranded";
import { newAiNativeId } from "../src/ai-native/ids";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { BatchScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11b5_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `s11b5-db-key-${String(++keySeq).padStart(6, "0")}`;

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

/** Steps 3 ms per read; `shift` moves lease, approval and token time. */
class ShiftClock extends AiNativeClock {
  private t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
  shift(ms: number): void {
    this.t += ms;
  }
}

const ALPHA = { alpha_id: "a_s11b5_db_imported", alpha_version_id: "av_s11b5_db_imported_1_0_0" };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const windowSet = (windowKey: string, month: number) => {
  const m = String(month).padStart(2, "0");
  return { window_key: windowKey, windows: { is: interval(`2026-${m}-01T00:00:00Z`, `2026-${m}-08T00:00:00Z`), oos: interval(`2026-${m}-08T00:00:00Z`, `2026-${m}-15T00:00:00Z`),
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

describe.skipIf(!baseUrl)("AI Native S11-B5 · migration 162 on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let clock: ShiftClock;
  let authority: BatchScriptedRunAuthority;
  let services: ReturnType<typeof build>;
  const a = { actorUserId: "usr_s11b5_db_a", workspaceId: "ws_s11b5_db_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;

  function build() {
    const dispatcher = new AiNativeDispatcherService(repository, clock, config as never, authority);
    const pacing = new AiNativeDispatchPacingService(repository, clock, config, authority);
    const experiments = new AiNativeExperimentsService(repository, clock, config, compiler as never, null, null, dispatcher, pacing);
    return {
      experiments,
      remaining: new AiNativeDispatchRemainingService(repository, clock, config, dispatcher, pacing, experiments),
      continuations: new AiNativeBatchContinuationService(repository, clock, config as never, experiments),
      reads: new AiNativeCommandReadService(repository, clock, authority, null, config as never),
    };
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    repository = new AiNativeExperimentsRepository(database);
    clock = new ShiftClock();
    authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
    services = build();
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  // Lead (S11 DB lane): the F8-10 test leaves an OUTCOME_UNKNOWN command that holds the workspace's one active slot, so a later
  // approval may stay READY under pacing; the append-only test needs approvals, not admissions.
  async function approvedBatch(seed: number, admitted = true) {
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    const { result } = await services.experiments.create(user, a, { question: "Does RSI 9 beat RSI 14 on two windows?", idempotency_key: key() });
    const { plan } = await services.experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(seed), idempotency_key: key() });
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    const { receipt } = await services.experiments.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
      node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-s11b5-${key()}`);
    if (admitted) expect(receipt.command.state).toBe("ADMITTED");
    return { experimentId: result.experiment.experiment_id, plan, approvalId: receipt.approval.approval_id };
  }
  const continuation = (experimentId: string, planRevisionId: string, action: "START" | "STOP", seq: number) =>
    services.continuations.continuation(a, experimentId, { action, plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key() });

  it("applies migration 162: the append-only table, its target guard, SELECT/INSERT grants and purpose-named constraints", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.batch_continuations') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_batch_continuations_target_guard') AS target_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_batch_continuations_append_only_guard') AS append_only_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.batch_continuations', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.batch_continuations', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.batch_continuations', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.batch_continuations', 'DELETE') AS can_delete
    `);
    expect(shape.rows[0]).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    const constraints = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname IN ('batch_continuations_reason_shape_check', 'batch_continuations_seq_unique') ORDER BY conname`);
    expect(constraints.rows.map((row) => row.conname)).toEqual(["batch_continuations_reason_shape_check", "batch_continuations_seq_unique"]);
  });

  it("BR-76: START, one step through route 12 and STOP round-trip through the repository with a gapless seq", async () => {
    const { experimentId, plan, approvalId } = await approvedBatch(7);
    const started = await continuation(experimentId, plan.plan_revision_id, "START", 0);
    expect(started.receipt.continuation).toMatchObject({ seq: 1, state: "ACTIVE", approval_id: approvalId });
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    const c = started.receipt.continuation;
    const { result } = await services.remaining.dispatchRemaining(user, a, experimentId, { plan_revision_id: plan.plan_revision_id, continuation_id: c.continuation_id!,
      idempotency_key: `continue:${c.continuation_id}:${c.next_node_id}` }, `req-s11b5-${key()}`);
    expect(result.command).toMatchObject({ node_id: c.next_node_id, state: "ADMITTED" });
    expect(result.continuation?.state).toBe("ACTIVE");
    const stopped = await continuation(experimentId, plan.plan_revision_id, "STOP", 1);
    expect(stopped.receipt.continuation).toMatchObject({ seq: 2, state: "STOPPED", reason_code: "USER_STOPPED" });
    const rows = await database.query<{ seq: number; action: string; reason_code: string | null }>(
      "SELECT seq, action, reason_code FROM ai_native.batch_continuations WHERE experiment_id = $1 ORDER BY seq", [experimentId]);
    expect(rows.rows).toEqual([{ seq: 1, action: "START", reason_code: null }, { seq: 2, action: "STOP", reason_code: "USER_STOPPED" }]);
    expect((await services.experiments.get(a, experimentId)).continuation).toMatchObject({ seq: 2, state: "STOPPED" });
    const audit = await database.query<{ reason_code: string }>(`SELECT reason_code FROM ai_native.audit_log WHERE target_ref = $1
      AND reason_code LIKE 'CONTINUATION_%' ORDER BY created_at`, [experimentId]);
    expect(audit.rows.map((row) => row.reason_code)).toEqual(["CONTINUATION_START", "CONTINUATION_STOP"]);
  });

  it("F8-10: past the preflight window the command read stores one stranded OUTCOME_UNKNOWN row and nothing is re-submitted", async () => {
    const { experimentId, plan } = await approvedBatch(9);
    for (const intent of authority.intents.values()) authority.completed.add(intent.runId);
    authority.script({ claim: "FAIL" });
    const { result } = await services.remaining.dispatchRemaining(user, a, experimentId, { plan_revision_id: plan.plan_revision_id, idempotency_key: key() },
      `req-s11b5-${key()}`);
    expect(result.command.state).toBe("OUTCOME_UNKNOWN");
    const intent = (await database.query<{ client_intent_id: string }>("SELECT client_intent_id FROM ai_native.dispatch_commands WHERE command_id = $1",
      [result.command.command_id])).rows[0]!.client_intent_id;
    const creates = authority.creates(intent).length;
    clock.shift(600_000 + 60_001);
    expect(await services.reads.read(user, a, result.command.command_id)).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: STRANDED_REASON });
    await services.reads.read(user, a, result.command.command_id);
    await services.experiments.get(a, experimentId);
    const stranded = await database.query("SELECT 1 FROM ai_native.command_states WHERE command_id = $1 AND reason_code = $2", [result.command.command_id, STRANDED_REASON]);
    expect(stranded.rowCount).toBe(1);
    expect(authority.creates(intent)).toHaveLength(creates);
  });

  it("refuses an approval of another experiment and a START with a reason (23514), a seq gap or a repeat (23505); rows are append-only (55000)", async () => {
    const mine = await approvedBatch(11, false);
    const theirs = await approvedBatch(12, false);
    const insert = (seq: number, approvalId: string, action: "START" | "STOP", reason: string | null) => database.query(`INSERT INTO ai_native.batch_continuations
      (continuation_id, workspace_id, experiment_id, approval_id, plan_revision_id, seq, action, reason_code, actor_user_id, at_utc_ms)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [newAiNativeId("bcn"), a.workspaceId, mine.experimentId, approvalId, mine.plan.plan_revision_id, seq, action, reason, a.actorUserId, Date.now()]);
    await expect(insert(1, theirs.approvalId, "START", null)).rejects.toMatchObject({ code: "23514" });
    await expect(insert(1, mine.approvalId, "START", "USER_STOPPED")).rejects.toMatchObject({ code: "23514" }); // batch_continuations_reason_shape_check
    await expect(insert(1, mine.approvalId, "STOP", null)).rejects.toMatchObject({ code: "23514" });
    await insert(1, mine.approvalId, "START", null);
    await expect(insert(3, mine.approvalId, "STOP", "USER_STOPPED")).rejects.toMatchObject({ code: "23505" });
    await expect(insert(1, mine.approvalId, "STOP", "USER_STOPPED")).rejects.toMatchObject({ code: "23505" });
    for (const sql of [
      "UPDATE ai_native.batch_continuations SET reason_code = 'X_Y_Z' WHERE experiment_id = $1",
      "DELETE FROM ai_native.batch_continuations WHERE experiment_id = $1",
    ]) {
      await expect(database.query(sql, [mine.experimentId]), sql).rejects.toMatchObject({ code: "55000" });
    }
  });
});
