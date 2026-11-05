/**
 * A4-D · migration 205 (`ai_native.analysis_worker_fences`, the claim fence of
 * the separate analysis worker replicas) on a disposable PostgreSQL database.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the table, its guard and
 * append-only triggers and the runtime grants (SELECT / INSERT, never UPDATE
 * or DELETE); the guard is the compare-and-set — one holder per epoch, a
 * takeover only by the epoch's holder of a live attempt, SETTLED refused
 * (23514) for a taken-over epoch or another instance, an epoch held only
 * after a takeover; the repository's refused insert is a savepoint rollback
 * (false, the unit goes on and records REFUSED); `AiNativeWorkerFence` through
 * the repository: hold → takeover → the new holder settles, the stale one is
 * refused once; two concurrent takeover / settle units of one epoch: exactly
 * one wins (the advisory lock).
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeWorkerFence } from "../src/ai-native/analysis/worker-fence";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a4d_${randomUUID().replaceAll("-", "")}`;
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;
const actor = { actorUserId: "usr_a4d", workspaceId: "ws_a4d" };
let keySeq = 0;
const key = (prefix: string) => `${prefix}-a4d-${String(++keySeq).padStart(6, "0")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

const noTransport: AiNativeAnalysisTransport = { name: "TEST" as const, available: () => true, publish: async () => undefined } as unknown as AiNativeAnalysisTransport;

describe.skipIf(!baseUrl)("AI Native A4-D · claim fence ledger on disposable PostgreSQL (migration 205)", () => {
  let database: Pool;
  let repository: AiNativeAnalysisRepository;
  let fence: AiNativeWorkerFence;
  let service: AiNativeAnalysisService;
  let ingest: AiNativeAnalysisIngestService;
  let sessionService: AiNativeSessionService;

  /** A real analysis attempt (created through the service, RUNNING through the ingest; `terminal` ends it FAILED by control). */
  async function attempt(terminal = false): Promise<string> {
    const created = await sessionService.create({ actorUserId: actor.actorUserId }, { workspace_id: actor.workspaceId, mode: "ASK", idempotency_key: key("ses") }, actor.workspaceId);
    const { analysis } = await service.create(actor, { session_id: created.session.session_id, spec: FORMULA_SPEC, idempotency_key: key("an") },
      { origin: "USER", taskId: null, taskKind: null });
    const attemptId = analysis.attempts[0]!.attempt_id;
    await ingest.ingest({ schema_version: "ai_native.analysis_result.v1", analysis_id: analysis.analysis_id, attempt_id: attemptId, fencing_token: 1,
      status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null, failure: null });
    if (terminal) await ingest.failByControl(attemptId, "FAILED", "WORKER_RESULT_MISSING", "ended for the test");
    return attemptId;
  }
  const end = (attemptId: string) => ingest.failByControl(attemptId, "FAILED", "WORKER_RESULT_MISSING", "ended for the test");

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [actor.actorUserId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [actor.workspaceId, actor.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [actor.workspaceId, actor.actorUserId]);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true" });
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    repository = new AiNativeAnalysisRepository(database);
    const sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(repository, clock, cfg);
    const market = new AiNativeMarketContextService(repository, clock, cfg, null, null);
    ingest = new AiNativeAnalysisIngestService(repository, governor, clock, cfg, wakeup);
    service = new AiNativeAnalysisService(repository, sessions, market, governor, clock, cfg, wakeup, noTransport, fanout);
    sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, service);
    fence = new AiNativeWorkerFence(repository);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 205 with its guard, append-only trigger and runtime grants (SELECT / INSERT only)", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT to_regclass('ai_native.analysis_worker_fences') IS NOT NULL AS present,
        has_table_privilege('portal_research_runtime', 'ai_native.analysis_worker_fences', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.analysis_worker_fences', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.analysis_worker_fences', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.analysis_worker_fences', 'DELETE') AS can_delete`);
    expect(shape.rows[0]).toEqual({ present: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    const triggers = await database.query<{ tgname: string }>(
      "SELECT tgname FROM pg_trigger WHERE tgrelid = 'ai_native.analysis_worker_fences'::regclass AND NOT tgisinternal ORDER BY tgname");
    expect(triggers.rows.map((row) => row.tgname)).toEqual(["ai_native_analysis_worker_fences_append_only_guard", "ai_native_analysis_worker_fences_guard"]);
  });

  it("the guard is the compare-and-set: SETTLED of a taken-over epoch or by another instance is refused 23514; rows are append-only", async () => {
    const attemptId = await attempt();
    const insert = (epoch: number, event: string, worker: string, reason: string | null = null) => database.query(
      "INSERT INTO ai_native.analysis_worker_fences (attempt_id, claim_epoch, event, worker_id, reason_code, at_utc_ms) VALUES ($1, $2, $3, $4, $5, 1)",
      [attemptId, epoch, event, worker, reason]);
    const code = (promise: Promise<unknown>) => promise.then(() => "ok", (error: { code?: string }) => error.code ?? "error");
    expect(await code(insert(2, "HELD", "wk-b"))).toBe("23514");
    expect(await code(insert(1, "HELD", "wk-a"))).toBe("ok");
    expect(await code(insert(1, "HELD", "wk-b"))).toBe("23505");
    expect(await code(insert(1, "SETTLED", "wk-b"))).toBe("23514");
    expect(await code(insert(1, "TAKEN_OVER", "wk-b"))).toBe("23514");
    expect(await code(insert(1, "TAKEN_OVER", "wk-a"))).toBe("ok");
    expect(await code(insert(1, "SETTLED", "wk-a"))).toBe("23514");
    expect(await code(insert(2, "HELD", "wk-b"))).toBe("ok");
    expect(await code(insert(1, "REFUSED", "wk-a"))).toBe("23514"); // reason shape: a REFUSED row carries its reason
    expect(await code(insert(1, "REFUSED", "wk-a", "WORKER_LEASE_FENCED"))).toBe("ok");
    expect(await code(insert(2, "SETTLED", "wk-b"))).toBe("ok");
    expect(await code(database.query("UPDATE ai_native.analysis_worker_fences SET worker_id = 'wk-c' WHERE attempt_id = $1", [attemptId]))).toBe("55000");
    expect(await code(database.query("DELETE FROM ai_native.analysis_worker_fences WHERE attempt_id = $1", [attemptId]))).toBe("55000");
    await end(attemptId);
    const terminal = await attempt(true);
    await database.query("INSERT INTO ai_native.analysis_worker_fences (attempt_id, claim_epoch, event, worker_id, reason_code, at_utc_ms) VALUES ($1, 1, 'HELD', 'wk-a', NULL, 1)", [terminal]);
    expect(await code(database.query("INSERT INTO ai_native.analysis_worker_fences (attempt_id, claim_epoch, event, worker_id, reason_code, at_utc_ms) VALUES ($1, 1, 'TAKEN_OVER', 'wk-a', NULL, 2)",
      [terminal]))).toBe("23514");
  });

  it("through the repository: hold, takeover, the new holder settles, the stale one is refused once (savepoint, the unit goes on); concurrent takeover vs settle: one wins", async () => {
    const attemptId = await attempt();
    expect(await fence.hold(attemptId, 1, "wk-a", 10)).toBe("HELD");
    expect(await fence.hold(attemptId, 1, "wk-b", 11)).toBe("FENCED");
    expect(await fence.takeOver(attemptId, 1, "wk-b", 12)).toBe("REFUSED");
    expect(await fence.takeOver(attemptId, 1, "wk-a", 13)).toBe("TAKEN");
    expect(await fence.takeOver(attemptId, 1, "wk-a", 14)).toBe("ALREADY");
    expect(await fence.hold(attemptId, 1, "wk-a", 15)).toBe("FENCED");
    expect(await fence.openEpoch(attemptId)).toBe(2);
    expect(await fence.hold(attemptId, 2, "wk-b", 16)).toBe("HELD");
    expect(await fence.settle(attemptId, 1, "wk-a", 17)).toBe(false);
    expect(await fence.settle(attemptId, 1, "wk-a", 18)).toBe(false);
    expect(await fence.settle(attemptId, 2, "wk-b", 19)).toBe(true);
    expect(await fence.settle(attemptId, 2, "wk-b", 20)).toBe(true); // a retried ingest replays its own settle
    const rows = await repository.withSystem(async (tx) => tx.workerFences!(attemptId));
    expect(rows.map((row) => `${row.claim_epoch}:${row.event}:${row.worker_id}${row.reason_code ? `:${row.reason_code}` : ""}`)).toEqual([
      "1:HELD:wk-a", "1:TAKEN_OVER:wk-a", "2:HELD:wk-b", "1:REFUSED:wk-a:WORKER_LEASE_FENCED", "2:SETTLED:wk-b"]);
    expect((await fence.recent(3)).map((row) => row.event)).toEqual(["SETTLED", "REFUSED", "HELD"]);
    await end(attemptId);

    // Two units race on one epoch: a takeover of wk-a and wk-a's own settle; the advisory lock lets exactly one through.
    for (let round = 0; round < 5; round += 1) {
      const raced = await attempt();
      expect(await fence.hold(raced, 1, "wk-a", 30)).toBe("HELD");
      const [taken, settled] = await Promise.all([fence.takeOver(raced, 1, "wk-a", 31), fence.settle(raced, 1, "wk-a", 31)]);
      expect([taken === "TAKEN", settled].filter(Boolean), `round ${round}: ${taken} / ${settled}`).toHaveLength(1);
      await end(raced);
    }
  });
});
