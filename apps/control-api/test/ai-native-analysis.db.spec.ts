/**
 * S3-B1 · market bindings, analyses, the attempt state log, artifact
 * manifests, reservations and the job outbox on a disposable PostgreSQL
 * database (migration 148, S3_COMMON DX-92…DX-97).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 148 applies
 * with append-only, target, release and no-delete guards and the documented
 * runtime grants (SELECT / INSERT everywhere, UPDATE only of the reservation
 * release and outbox claim columns, never DELETE); the PostgreSQL repository
 * round-trips a FIXTURE binding and an analysis through the service; the
 * state log refuses UPDATE, a second terminal row and a transition after a
 * terminal row; a reservation is released exactly once (idempotent); the
 * outbox is claimed by one dispatcher at a time; the widened interaction
 * kind and exposure group checks accept APPROVAL and `market_context`.
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisJob } from "../src/ai-native/analysis/analysis.contract";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService, DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeAnalysisSchema, AiNativeAnalysisSpecSchema } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_analysis_${randomUUID().replaceAll("-", "")}`;
const TABLES = ["market_bindings", "analyses", "analysis_attempts", "artifact_manifests", "resource_reservations", "job_outbox"] as const;
const H = 3_600_000;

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

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
}

describe.skipIf(!baseUrl)("AI Native S3-B1 · analysis jobs on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeAnalysisRepository;
  let sessions: AiNativeSessionRepository;
  const transport = new RecordingTransport();
  const actor = { actorUserId: "usr_ana_a", workspaceId: "ws_ana_a" };
  let service: AiNativeAnalysisService;
  let market: AiNativeMarketContextService;
  let governor: AiNativeAnalysisGovernor;
  let ingest: AiNativeAnalysisIngestService;
  let outbox: AiNativeAnalysisOutboxService;
  let sessionService: AiNativeSessionService;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, actor.actorUserId, actor.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true" });
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    repository = new AiNativeAnalysisRepository(database);
    sessions = new AiNativeSessionRepository(database);
    governor = new AiNativeAnalysisGovernor(repository, clock, cfg);
    market = new AiNativeMarketContextService(repository, clock, cfg, null, null);
    ingest = new AiNativeAnalysisIngestService(repository, governor, clock, cfg, wakeup);
    service = new AiNativeAnalysisService(repository, sessions, market, governor, clock, cfg, wakeup, transport, fanout);
    outbox = new AiNativeAnalysisOutboxService(repository, governor, market, transport, ingest, clock, cfg, wakeup);
    sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, service);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 148 with its guards and the documented runtime grants", async () => {
    for (const table of TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT to_regclass($1) IS NOT NULL AS present,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`]);
      expect(shape.rows[0], table).toEqual({ present: true, can_select: true, can_insert: true, can_delete: false });
    }
    const columns = await database.query<{ table_name: string; column_name: string }>(`
      SELECT table_name, column_name FROM information_schema.column_privileges
       WHERE grantee = 'portal_research_runtime' AND privilege_type = 'UPDATE' AND table_schema = 'ai_native'
         AND table_name IN ('resource_reservations', 'job_outbox', 'analyses', 'analysis_attempts', 'artifact_manifests', 'market_bindings')
       ORDER BY table_name, column_name`);
    expect(columns.rows.map((row) => `${row.table_name}.${row.column_name}`)).toEqual([
      "job_outbox.acked_at_utc_ms", "job_outbox.claim_owner", "job_outbox.claimed_at_utc_ms",
      "resource_reservations.release_reason", "resource_reservations.released_at_utc_ms", "resource_reservations.state",
    ]);
    const triggers = await database.query<{ tgname: string }>(
      "SELECT tgname FROM pg_trigger WHERE tgname LIKE 'ai_native_%' AND tgrelid::regclass::text = ANY($1) ORDER BY tgname",
      [TABLES.map((table) => `ai_native.${table}`)]);
    expect(triggers.rows.map((row) => row.tgname)).toEqual([
      "ai_native_analyses_append_only_guard", "ai_native_analyses_target_guard",
      "ai_native_analysis_attempts_append_only_guard", "ai_native_analysis_attempts_target_guard",
      "ai_native_artifact_manifests_append_only_guard", "ai_native_artifact_manifests_target_guard",
      "ai_native_job_outbox_no_delete_guard", "ai_native_job_outbox_target_guard",
      "ai_native_market_bindings_append_only_guard",
      "ai_native_resource_reservations_no_delete_guard", "ai_native_resource_reservations_release_guard", "ai_native_resource_reservations_target_guard",
    ]);
  });

  it("round-trips a binding and an analysis, keeps the state log append-only and terminal-once, and releases a reservation once", async () => {
    const created = await sessionService.create({ actorUserId: actor.actorUserId }, { workspace_id: actor.workspaceId, mode: "ASK", idempotency_key: "create-db-000001" }, actor.workspaceId);
    const sessionId = created.session.session_id;
    const start = Date.UTC(2024, 1, 20);
    const { binding } = await market.resolve(actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: start + 96 * H }, idempotency_key: "bind-db-000001" }, null);
    expect((await market.binding(actor, binding.binding_ref)).availability).toMatchObject({ state: "AVAILABLE", expected_bars: 96 });
    const spec = AiNativeAnalysisSpecSchema.parse({
      question: "Full-body candles", kind: "EPISODES", definition_version: "episodes.v1",
      inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
      budget: DEFAULT_ANALYSIS_BUDGET, seed: null, cutoff_utc_ms: null, labels_allowed: true,
      parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 },
    });
    const { analysis } = await service.create(actor, { session_id: sessionId, spec, idempotency_key: "create-an-db-0001" }, { origin: "USER", taskId: null, taskKind: null });
    expect(AiNativeAnalysisSchema.safeParse(analysis).success).toBe(true);
    expect(analysis.status).toBe("QUEUED");
    expect((await service.create(actor, { session_id: sessionId, spec, idempotency_key: "create-an-db-0001" }, { origin: "USER", taskId: null, taskKind: null })).replayed).toBe(true);

    // Two concurrent dispatchers: one claim, one job.
    await Promise.all([outbox.flush(), outbox.flush()]);
    expect(transport.jobs).toHaveLength(1);
    const job = transport.jobs[0]!;
    expect(job.bars!.bars).toHaveLength(96);

    const attemptId = job.attempt_id;
    await expect(database.query("UPDATE ai_native.analysis_attempts SET status = 'RUNNING' WHERE attempt_id = $1", [attemptId])).rejects.toThrow();
    await ingest.ingest({ schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: attemptId, fencing_token: job.fencing_token,
      status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null, failure: null });
    expect(await ingest.failByControl(attemptId, "FAILED", "WORKER_RESULT_MISSING", "no result")).toBe(true);
    expect(await ingest.failByControl(attemptId, "TIMED_OUT", "WALL_TIME_LIMIT", "late")).toBe(false);
    const states = await database.query<{ status: string }>("SELECT status FROM ai_native.analysis_attempts WHERE attempt_id = $1 ORDER BY seq", [attemptId]);
    expect(states.rows.map((row) => row.status)).toEqual(["QUEUED", "RUNNING", "FAILED"]);
    // A transition after a terminal row is refused by the database itself.
    await expect(database.query(`INSERT INTO ai_native.analysis_attempts (attempt_id, seq, analysis_id, ordinal, runner, fencing_token, status, reason_code, detail, at_utc_ms)
      VALUES ($1, 4, $2, 1, 'WORKER', 1, 'TIMED_OUT', 'WALL_TIME_LIMIT', '{}'::jsonb, 1)`, [attemptId, job.analysis_id])).rejects.toThrow();

    const reservation = await database.query<{ state: string; release_reason: string }>("SELECT state, release_reason FROM ai_native.resource_reservations WHERE attempt_id = $1", [attemptId]);
    expect(reservation.rows[0]).toEqual({ state: "RELEASED", release_reason: "TERMINAL_RESULT" });
    expect(await repository.withSystem((tx) => tx.releaseReservation(attemptId, "LEASE_EXPIRED", Date.now()))).toBe(false);
    await expect(database.query("UPDATE ai_native.resource_reservations SET state = 'ACTIVE', released_at_utc_ms = NULL, release_reason = NULL WHERE attempt_id = $1", [attemptId])).rejects.toThrow();
    await expect(database.query("DELETE FROM ai_native.job_outbox WHERE attempt_id = $1", [attemptId])).rejects.toThrow();

    const snapshot = await sessionService.snapshot({ actorUserId: actor.actorUserId }, sessionId, null);
    expect(snapshot.body.axes.compute).toMatchObject({ profile: "analysis_v1", active: 0, queued: 0, budget: { analyses_remaining: 4 } });
  });

  it("accepts the widened interaction kind and exposure group checks", async () => {
    const kinds = await database.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'interactions_kind_check'");
    expect(kinds.rows[0]!.def).toContain("APPROVAL");
    const groups = await database.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'exposure_events_group_check'");
    expect(groups.rows[0]!.def).toContain("market_context");
    expect(groups.rows[0]!.def).toContain("analysis_results");
  });
});
