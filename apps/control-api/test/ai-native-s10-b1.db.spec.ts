/**
 * S10-B1 · migration 157 on a disposable PostgreSQL database: the creation
 * order of a reuse check (F9-03) and the persisted view-context selection
 * (BR-78).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: both tables exist with
 * their guards, append-only triggers and SELECT/INSERT runtime grants; the
 * purpose-named constraints exist; two reuse checks of one run and digest in
 * the same millisecond resolve by creation order through the repository;
 * the selection service writes, replays and reads a selection through the
 * repository; the target guard refuses another session's experiment, a node
 * of another experiment (23514) and a seq gap (23505); rows are append-only
 * (55000).
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentEvents } from "../src/ai-native/experiments/experiments.events";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeViewSelectionService } from "../src/ai-native/experiments/view-selection.service";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s10b1_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `s10b1-db-key-${String(++keySeq).padStart(6, "0")}`;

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

const ALPHA = { alpha_id: "a_s10b1_db_imported", alpha_version_id: "av_s10b1_db_imported_1_0_0" };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const windows = { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") };
const RUN_REUSED = `rrun_${"4".repeat(32)}`;
const batchSpec = (seed: number): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH",
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  random_seed: seed,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: null }, { config_key: "b", source, pins: { rsi_length: 9 }, label: null }],
  window_sets: [{ window_key: "w1", windows }, { window_key: "w2", windows: { ...windows, is: interval("2026-05-01T00:00:00Z", "2026-05-08T00:00:00Z"),
    oos: interval("2026-05-08T00:00:00Z", "2026-05-15T00:00:00Z"), holdout: interval("2026-05-15T00:00:00Z", "2026-05-18T00:00:00Z") } }],
  baseline_config_key: "a",
  reuse: [{ node_key: "a.w2", run_id: RUN_REUSED }],
  dispatch_order: null,
  derive_from: null,
});
const probeSpec = (seed: number): x.AiNativeProbeSpecInput => ({
  source, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, windows, pins: { rsi_length: 14 }, random_seed: seed, baseline_run_id: null,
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
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9, AI_NATIVE_BATCH_RUN_BUDGET: 8,
  AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000,
} as unknown as ExperimentsConfig;

describe.skipIf(!baseUrl)("AI Native S10-B1 · migration 157 on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  let sessionRepository: AiNativeSessionRepository;
  let experiments: AiNativeExperimentsService;
  let selections: AiNativeViewSelectionService;
  let sessions: AiNativeSessionService;
  const clock = new StepClock();
  const a = { actorUserId: "usr_s10b1_db_a", workspaceId: "ws_s10b1_db_a" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    repository = new AiNativeExperimentsRepository(database);
    sessionRepository = new AiNativeSessionRepository(database);
    const fanout = new AiNativeEventsFanout();
    sessions = new AiNativeSessionService(sessionRepository, fanout, clock);
    experiments = new AiNativeExperimentsService(repository, clock, config, compiler as never, sessionRepository, fanout, null);
    selections = new AiNativeViewSelectionService(repository, clock, config as never, new AiNativeExperimentEvents(repository, clock, sessionRepository, fanout));
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  const newSession = async () => (await sessions.create(a, { workspace_id: a.workspaceId, mode: "BUILD", idempotency_key: key() }, a.workspaceId)).session.session_id;
  const probe = async (sessionId: string, seed: number) => {
    const { result } = await experiments.create(user, a, { question: "Does the pinned RSI keep an OOS edge?", spec: probeSpec(seed), idempotency_key: key(), session_id: sessionId });
    return { experimentId: result.experiment.experiment_id, nodeId: result.plan_revision!.nodes[0]!.node_id };
  };

  it("applies migration 157: two append-only tables, the selection target guard, SELECT/INSERT grants and purpose-named constraints", async () => {
    for (const [table, guard] of [["reuse_verification_order", null], ["view_selections", "ai_native_view_selections_target_guard"]] as const) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          ($2::text IS NULL OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2)) AS target_guard,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $3) AS append_only_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, guard, `ai_native_${table}_append_only_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const constraints = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname IN ('reuse_verification_order_seq_unique', 'view_selections_node_shape_check', 'view_selections_seq_unique') ORDER BY conname`);
    expect(constraints.rows.map((row) => row.conname)).toEqual(["reuse_verification_order_seq_unique", "view_selections_node_shape_check", "view_selections_seq_unique"]);
  });

  it("F9-03: two reuse checks of one run and digest in the same millisecond resolve by creation order, not by the random id", async () => {
    const { result } = await experiments.create(user, a, { question: "Does RSI 9 beat RSI 14 on two windows?", idempotency_key: key() });
    await experiments.compile(user, a, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(7), idempotency_key: key() });
    const stored = (await database.query("SELECT * FROM ai_native.reuse_verifications WHERE experiment_id = $1", [result.experiment.experiment_id])).rows;
    expect(stored).toHaveLength(1);
    const first = stored[0] as Record<string, unknown>;
    const pair = { run_id: first.run_id as string, requested_spec_digest: first.expected_requested_spec_digest as string };
    // Two more checks at one millisecond: the first with the lexically largest id, the second (created later) with the smallest.
    const at = Number(first.checked_at_utc_ms) + 1_000;
    await repository.withActor(a, "write", async (tx) => {
      for (const [id, outcome] of [[`ruv_${"z".repeat(20)}`, "VERIFIED"], [`ruv_${"a".repeat(20)}`, "NOT_COMPLETED"]] as const) {
        await tx.insertReuseVerification({
          verification_id: id, workspace_id: a.workspaceId, experiment_id: first.experiment_id as string, plan_revision_id: first.plan_revision_id as string,
          node_key: first.node_key as string, run_id: pair.run_id, expected_requested_spec_digest: pair.requested_spec_digest,
          expected_alpha_version_id: first.expected_alpha_version_id as string, outcome, basis: first.basis as never, native: first.native as never,
          checked_on: "APPROVE", actor_user_id: a.actorUserId, checked_at_utc_ms: at,
        });
      }
    });
    const latest = await repository.withActor(a, "read", (tx) => tx.latestReuseVerifications(a.workspaceId, [pair]));
    expect(latest.map((row) => [row.verification_id, row.outcome])).toEqual([[`ruv_${"a".repeat(20)}`, "NOT_COMPLETED"]]);
    const order = await database.query<{ verification_id: string }>("SELECT verification_id FROM ai_native.reuse_verification_order ORDER BY created_seq");
    expect(order.rows.map((row) => row.verification_id).slice(-2)).toEqual([`ruv_${"z".repeat(20)}`, `ruv_${"a".repeat(20)}`]);
  });

  it("BR-78: writes, replays, clears and reads a selection through the repository; the snapshot of that view context follows it", async () => {
    const sessionId = await newSession();
    const first = await probe(sessionId, 7);
    const second = await probe(sessionId, 9);
    const stored = await selections.set(a, sessionId, "vc_main", { experiment_id: first.experimentId, node_id: first.nodeId });
    expect(stored).toMatchObject({ seq: 1, replayed: false, experiment_id: first.experimentId, node_id: first.nodeId });
    expect(await selections.set(a, sessionId, "vc_main", { experiment_id: first.experimentId, node_id: first.nodeId })).toMatchObject({ seq: 1, replayed: true });
    expect(await selections.read(a.actorUserId, a.workspaceId, sessionId, "vc_main")).toEqual({ experimentId: first.experimentId, nodeId: first.nodeId });
    const moved = await selections.set(a, sessionId, "vc_main", { experiment_id: second.experimentId, node_id: null });
    expect(moved).toMatchObject({ seq: 2, node_id: null });
    expect(await selections.set(a, sessionId, "vc_main", { experiment_id: null, node_id: null })).toMatchObject({ seq: 3, experiment_id: null });
    expect(await selections.read(a.actorUserId, a.workspaceId, sessionId, "vc_main")).toBeNull();
    const latest = await repository.withActor(a, "read", (tx) => tx.latestViewSelection(sessionId, null));
    expect(latest).toMatchObject({ seq: 3, view_context_id: "vc_main", experiment_id: null });
    const invalidations = await database.query<{ reason: string }>(`SELECT payload->>'reason_code' AS reason FROM ai_native.events
      WHERE session_id = $1 AND type = 'snapshot.invalidated' AND payload->>'reason_code' = 'SELECTION_CHANGED'`, [sessionId]);
    expect(invalidations.rowCount).toBe(3);
  });

  it("refuses another session's experiment and a node of another experiment (23514), a seq gap (23505); rows are append-only (55000)", async () => {
    const sessionId = await newSession();
    const otherSession = await newSession();
    const mine = await probe(sessionId, 11);
    const theirs = await probe(otherSession, 12);
    const insert = (seq: number, experimentId: string | null, nodeId: string | null) => database.query(`INSERT INTO ai_native.view_selections
      (selection_id, workspace_id, session_id, view_context_id, seq, experiment_id, node_id, actor_user_id, created_at_utc_ms) VALUES ($1, $2, $3, 'vc_raw', $4, $5, $6, $7, $8)`,
    [newAiNativeId("vsl"), a.workspaceId, sessionId, seq, experimentId, nodeId, a.actorUserId, Date.now()]);
    await expect(insert(1, theirs.experimentId, null)).rejects.toMatchObject({ code: "23514" });
    await expect(insert(1, mine.experimentId, theirs.nodeId)).rejects.toMatchObject({ code: "23514" });
    await expect(insert(1, null, mine.nodeId)).rejects.toMatchObject({ code: "23514" }); // view_selections_node_shape_check
    await insert(1, mine.experimentId, mine.nodeId);
    await expect(insert(3, null, null)).rejects.toMatchObject({ code: "23505" });
    await expect(insert(1, null, null)).rejects.toMatchObject({ code: "23505" });
    for (const sql of [
      "UPDATE ai_native.view_selections SET node_id = NULL WHERE session_id = $1",
      "DELETE FROM ai_native.view_selections WHERE session_id = $1",
    ]) {
      await expect(database.query(sql, [sessionId]), sql).rejects.toMatchObject({ code: "55000" });
    }
    await expect(database.query("DELETE FROM ai_native.reuse_verification_order")).rejects.toMatchObject({ code: "55000" });
  });
});
