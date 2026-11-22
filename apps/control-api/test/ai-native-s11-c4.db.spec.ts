/**
 * S11-C4 · migration 166 on a disposable PostgreSQL database: the AI-side
 * fair share of the analysis governor (BR-12, BR-74 AI side, F9-06) through
 * the PostgreSQL repository.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the index
 * `ai_native_resource_reservations_acquired_idx` exists on the existing
 * `resource_reservations` with its (profile, acquired_at DESC) key; the
 * repository names the person of each waiting attempt (`actor_user_id`) and
 * lists the newest analysis_v1 acquisitions newest first; with one slot held
 * by person A, person B's first attempt waits ahead of A's second one and is
 * admitted first when the slot frees (same global cap).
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
import { AiNativeAnalysisSpecSchema } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11c4_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!baseUrl)("AI Native S11-C4 · fair share of the analysis governor on disposable PostgreSQL (migration 166)", () => {
  let database: Pool;
  let repository: AiNativeAnalysisRepository;
  let service: AiNativeAnalysisService;
  let market: AiNativeMarketContextService;
  let ingest: AiNativeAnalysisIngestService;
  let outbox: AiNativeAnalysisOutboxService;
  let sessionService: AiNativeSessionService;
  const transport = new RecordingTransport();
  const A = { actorUserId: "usr_s11c4_a", workspaceId: "ws_s11c4_a" };
  const B = { actorUserId: "usr_s11c4_b", workspaceId: "ws_s11c4_b" };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, A.actorUserId, A.workspaceId);
    await seedUser(database, B.actorUserId, B.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ANALYSIS_MAX_ACTIVE: 1 } as never);
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    repository = new AiNativeAnalysisRepository(database);
    const sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(repository, clock, cfg);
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

  it("applies migration 166: one read index on the existing resource_reservations, nothing else", async () => {
    const index = await database.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'ai_native' AND indexname = 'ai_native_resource_reservations_acquired_idx'");
    expect(index.rows).toHaveLength(1);
    expect(index.rows[0]!.indexdef).toMatch(/ON ai_native\.resource_reservations USING btree \(profile, acquired_at_utc_ms DESC\)/);
  });

  it("names the person of each waiting attempt, lists acquisitions newest first, and admits B's first attempt before A's second", async () => {
    const start = Date.UTC(2024, 1, 20);
    const analyses: Record<string, string> = {};
    for (const [label, who] of [["a1", A], ["a2", A], ["b1", B]] as const) {
      const sessionId = (await sessionService.create({ actorUserId: who.actorUserId }, { workspace_id: who.workspaceId, mode: "ASK", idempotency_key: `s11c4-db-s-${label}` }, who.workspaceId)).session.session_id;
      const { binding } = await market.resolve(who, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
        range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: start + 96 * H }, idempotency_key: `s11c4-db-b-${label}` }, null);
      const spec = AiNativeAnalysisSpecSchema.parse({
        question: "Full-body candles", kind: "EPISODES", definition_version: "episodes.v1",
        inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
        budget: DEFAULT_ANALYSIS_BUDGET, seed: null, cutoff_utc_ms: null, labels_allowed: true,
        parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 },
      });
      analyses[label] = (await service.create(who, { session_id: sessionId, spec, idempotency_key: `s11c4-db-a-${label}` }, { origin: "USER", taskId: null, taskKind: null })).analysis.analysis_id;
      if (label === "a1") await outbox.flush();
    }
    expect(transport.jobs.map((job) => job.analysis_id)).toEqual([analyses.a1]);
    const queued = await repository.withSystem((tx) => tx.queuedAttempts(64));
    // Lead (S11 DB lane): the repository lists a dispatched attempt that has no RUNNING row yet as QUEUED with `reserved` (S3 query);
    // the waiting attempts are the unreserved ones.
    expect(queued.find((row) => row.analysis_id === analyses.a1)?.reserved).toBe(true);
    expect(Object.fromEntries(queued.filter((row) => !row.reserved).map((row) => [row.analysis_id, row.actor_user_id])))
      .toEqual({ [analyses.a2!]: A.actorUserId, [analyses.b1!]: B.actorUserId });
    const position = async (who: typeof A, label: string) => (await service.get(who, analyses[label]!)).attempts.at(-1)!.queue_position;
    // a1 is dispatched but has no RUNNING row in this transport, so it keeps its place first (the S3 order); B's waiting attempt still ranks before A's.
    expect([await position(B, "b1"), await position(A, "a2")]).toEqual([2, 3]);
    const first = await repository.withSystem((tx) => tx.recentAcquisitions!(64));
    expect(first.map((row) => row.actor_user_id)).toEqual([A.actorUserId]);

    expect(await ingest.failByControl(transport.jobs[0]!.attempt_id, "FAILED", "WORKER_RESULT_MISSING", "no result")).toBe(true);
    await outbox.flush();
    expect(transport.jobs.map((job) => job.analysis_id)).toEqual([analyses.a1, analyses.b1]);
    const second = await repository.withSystem((tx) => tx.recentAcquisitions!(64));
    expect(second.map((row) => row.actor_user_id)).toEqual([B.actorUserId, A.actorUserId]);
    expect(second[0]!.acquired_at_utc_ms).toBeGreaterThanOrEqual(second[1]!.acquired_at_utc_ms);
  });
});
