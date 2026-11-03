/**
 * A3-G (A3 §12.1 B1) · the run-origins join and Journey revision 6 on a
 * disposable PostgreSQL database. Skips cleanly without `TEST_DATABASE_URL`.
 *
 * Proves: a REAL command the service created and approved, once its state log
 * links a run, is that run's AI Native origin (experiment, command, no session);
 * a run no command admitted is NO_AI_NATIVE_COMMAND; another workspace's member
 * gets the neutral 404; migration 198 appends the Journey v6 pin the service
 * accepts, after revisions 1–5, without touching them.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeRunOriginsService } from "../src/ai-native/loop/run-origins.service";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { RESEARCH_JOURNEY_DESCRIPTOR_SHA256 as v6Hash } from "../src/research/journey.descriptor.v6";
import { migrateTestDatabase } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3g_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `a3g-db-key-${String(++keySeq).padStart(6, "0")}`;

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

const ALPHA = { alpha_id: "a_a3g_db_imported", alpha_version_id: "av_a3g_db_imported_1_0_0" };
const spec = (): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  windows: {
    is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
    oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
    holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
  },
  pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: null,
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

describe.skipIf(!baseUrl)("A3-G · run origins and Journey v6 on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeExperimentsRepository;
  const a = { actorUserId: "usr_a3g_db_a", workspaceId: "ws_a3g_db_a" };
  const b = { actorUserId: "usr_a3g_db_b", workspaceId: "ws_a3g_db_b" };
  const user = { ...w1Admin, userId: a.actorUserId } as PortalUser;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 4 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    await seedUser(database, b.actorUserId, b.workspaceId);
    repository = new AiNativeExperimentsRepository(database);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("names the experiment and command of a linked REAL run, NO_AI_NATIVE_COMMAND for another, and refuses another workspace's member", async () => {
    const service = new AiNativeExperimentsService(repository, new StepClock(), config, { facts: async () => facts } as never);
    const { result } = await service.create(user, a, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key() });
    const plan = result.plan_revision!;
    const { receipt } = await service.approve(user, a, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, `req-${key()}`);
    const commandId = receipt.command.command_id;
    const run = `rrun_${"a".repeat(32)}`;
    const origins = new AiNativeRunOriginsService(repository);
    // Before the link: the command exists, but no state row names the run.
    expect((await origins.read(a, a.workspaceId, [run])).body.items[0]!.origin).toBe("NO_AI_NATIVE_COMMAND");
    await database.query(`INSERT INTO ai_native.command_states
      (command_id, workspace_id, seq, state, reason_code, run_id, link_verified, retry_after_seconds, fencing_token, attempt_id, actor_user_id, at_utc_ms)
      VALUES ($1, $2, 2, 'ADMITTED', NULL, $3, false, NULL, 1, NULL, $4, $5)`, [commandId, a.workspaceId, run, a.actorUserId, Date.now()]);
    const { body } = await origins.read(a, a.workspaceId, [run, `rrun_${"b".repeat(32)}`]);
    expect(body.items).toEqual([
      { run_id: run, origin: "AI_NATIVE", experiment_id: result.experiment.experiment_id, command_id: commandId, session_id: null, session_access: "NO_SESSION" },
      { run_id: `rrun_${"b".repeat(32)}`, origin: "NO_AI_NATIVE_COMMAND", experiment_id: null, command_id: null, session_id: null, session_access: null },
    ]);
    // b is not a member of a's workspace: the neutral 404; in b's own workspace a's run has no AI Native origin.
    await expect(origins.read(b, a.workspaceId, [run])).rejects.toMatchObject({ status: 404 });
    expect((await origins.read(b, b.workspaceId, [run])).body.items[0]!.origin).toBe("NO_AI_NATIVE_COMMAND");
  });

  it("migration 198 appends the Journey v6 pin after revisions 1–5", async () => {
    const rows = await database.query<{ revision: number | string; content_sha256: string }>(
      "SELECT revision, content_sha256 FROM research.journey_descriptor_registry WHERE descriptor_id = 'quantbt_journey' ORDER BY revision");
    expect(rows.rows.map((row) => Number(row.revision))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows.rows.at(-1)!.content_sha256).toBe(v6Hash);
    expect(rows.rows[4]!.content_sha256).toBe("7e408074d63ee35cf3074de84a70d98d5481472df31d38c8a6c3ab91da01c9be");
  });
});
