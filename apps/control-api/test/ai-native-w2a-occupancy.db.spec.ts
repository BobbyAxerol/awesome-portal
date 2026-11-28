/**
 * W2A · U-R4 one occupancy authority on a disposable PostgreSQL database (A3 §6.2, §11.2; BR-12, BR-74): the Research
 * HEAVY claim (`claimNextDurableJob`, the P10 producer's own claim) and the AI Native analysis governor (the real
 * analysis service, outbox and ingest with a recording transport) decide on the same counts under the same workspace
 * scheduler lock, with the bounded place of migration 1723680000201 (`ai_native.compute_places`).
 *
 * Proves, each row with the units in use never above the workspace total (2):
 * - parallel manual + AI: two analyses hold the total, the manual HEAVY claim is refused and keeps a place; a further
 *   analysis yields to that place; the person's retry takes the unit; a run's completion frees it for the analysis;
 * - concurrent claim and acquisition race on the lock: exactly one takes the last unit;
 * - fairness between researchers: a job ranked after a live place is not claimed; the place lapses on its own; a
 *   cancelled queued job loses it;
 * - worker crash / lease expiry: an expired HEAVY lease is stale (never counted) and the next claim recovers it under
 *   a new epoch; an expired analysis reservation is stale too;
 * - the scope-only read: counts only, the reader's own units, 403 for a non-member.
 *
 * Skips without `TEST_DATABASE_URL` (the `.db.spec.ts` lane).
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AiNativeAnalysisJob } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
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
import type { ResearchScope } from "../src/research/contracts";
import { ResearchMetadataRepository } from "../src/research/repository";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_w2a_occupancy_${randomUUID().replaceAll("-", "")}`;
const H = 3_600_000;
const WS = "w2a-occ-ws";
const A = { workspaceId: WS, actorUserId: "w2a-occ-a" };
const B = { workspaceId: WS, actorUserId: "w2a-occ-b" };
const C = { workspaceId: WS, actorUserId: "w2a-occ-c" };
const OUT = { workspaceId: WS, actorUserId: "w2a-occ-out" };
const NO_USAGE = { peakRssBytes: null, cpuSeconds: null, scratchBytes: null, fdPeak: null };

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl ?? "postgres://portal:portal@127.0.0.1:5432/portal_control_test");
  url.pathname = `/${name}`;
  return url.toString();
}

/** Real time, shifted when a row must be written in the past (an expired analysis lease). */
class ShiftClock extends AiNativeClock {
  offset = 0;
  override now(): number {
    return Date.now() + this.offset;
  }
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

describe.skipIf(!baseUrl)("W2A U-R4 · one compute occupancy authority for Research HEAVY jobs and AI Native analyses (PostgreSQL)", () => {
  let pool: Pool;
  let research: ResearchMetadataRepository;
  let sessions: AiNativeSessionService;
  let market: AiNativeMarketContextService;
  let service: AiNativeAnalysisService;
  let outbox: AiNativeAnalysisOutboxService;
  let ingest: AiNativeAnalysisIngestService;
  const clock = new ShiftClock();
  const transport = new RecordingTransport();
  let seq = 0;
  const next = () => String(++seq).padStart(6, "0");

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    pool = new Pool({ connectionString: databaseUrlFor(databaseName), max: 10 });
    for (const scope of [A, B, C, OUT]) {
      await pool.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
        VALUES ($1, $1, 'W2A occupancy', 'ADMIN', 'ACTIVE', false)`, [scope.actorUserId]);
    }
    await pool.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, 'W2A', $2)", [WS, A.actorUserId]);
    for (const scope of [A, B, C]) await pool.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [WS, scope.actorUserId]);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ANALYSIS_MAX_ACTIVE: "3" });
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    const repository = new AiNativeAnalysisRepository(pool);
    const governor = new AiNativeAnalysisGovernor(repository, clock, cfg);
    research = new ResearchMetadataRepository(pool);
    market = new AiNativeMarketContextService(repository, clock, cfg, null, null);
    ingest = new AiNativeAnalysisIngestService(repository, governor, clock, cfg, wakeup);
    service = new AiNativeAnalysisService(repository, new AiNativeSessionRepository(pool), market, governor, clock, cfg, wakeup, transport, fanout);
    outbox = new AiNativeAnalysisOutboxService(repository, governor, market, transport, ingest, clock, cfg, wakeup);
    sessions = new AiNativeSessionService(new AiNativeSessionRepository(pool), fanout, clock, undefined, null, service);
  });

  afterAll(async () => {
    await pool?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  /** One QUEUED analysis of C (its own session, so the session allowance never binds). */
  async function queueAnalysis(): Promise<string> {
    const n = next();
    const created = await sessions.create({ actorUserId: C.actorUserId }, { workspace_id: WS, mode: "ASK", idempotency_key: `w2a-ses-${n}` }, WS);
    const start = Date.UTC(2024, 1, 20);
    const { binding } = await market.resolve(C, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: start + 48 * H }, idempotency_key: `w2a-bind-${n}` }, null);
    const spec = AiNativeAnalysisSpecSchema.parse({
      question: `W2A occupancy ${n}`, kind: "EPISODES", definition_version: "episodes.v1",
      inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
      budget: DEFAULT_ANALYSIS_BUDGET, seed: null, cutoff_utc_ms: null, labels_allowed: true,
      parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 },
    });
    const { analysis } = await service.create(C, { session_id: created.session.session_id, spec, idempotency_key: `w2a-an-${n}` }, { origin: "USER", taskId: null, taskKind: null });
    return analysis.analysis_id;
  }
  const published = (analysisId: string) => transport.jobs.find((job) => job.analysis_id === analysisId) ?? null;
  async function attemptOf(analysisId: string): Promise<{ attempt_id: string; status: string }> {
    return (await pool.query(`SELECT attempt_id, status FROM ai_native.analysis_attempts WHERE analysis_id = $1 ORDER BY seq DESC LIMIT 1`, [analysisId])).rows[0];
  }
  /** The analysis ends (its reservation, if any, is released once). */
  async function endAnalysis(analysisId: string): Promise<void> {
    const attempt = await attemptOf(analysisId);
    await ingest.failByControl(attempt.attempt_id, "FAILED", "WORKER_RESULT_MISSING", "W2A test end");
  }

  async function enqueue(scope: ResearchScope): Promise<{ runId: string; jobId: string }> {
    const n = next();
    const runId = `rrun_w2a_${n}`, jobId = `rjob_w2a_${n}`;
    await research.createOrReplayAttempt(scope, { attemptId: `ratt_w2a_${n}`, runId, clientIntentId: `rci_w2a_${n}`, requestPayloadDigest: "a".repeat(64),
      intentKind: "NEW", requestSpecDigest: "b".repeat(64), effectiveSpecDigest: "c".repeat(64), engineReleaseId: "er_quantbt_111", datasetBindingDigest: "d".repeat(64) });
    await research.enqueueDurableJob(scope, { jobId, runId, commandId: `rcmd_w2a_${n}`, logicalWorkKey: `work-${n}`, workDigest: "e".repeat(64), jobKind: "PRIMARY",
      readinessClass: "MANDATORY", queueClass: "HEAVY", resourceClass: "quantbt-heavy",
      cost: { memoryBytes: 64 * 1024 * 1024, cpuSeconds: 60, scratchBytes: 16 * 1024 * 1024, ioBytes: 32 * 1024 * 1024 }, attemptLimit: 2 });
    return { runId, jobId };
  }
  const claim = (scope: ResearchScope, jobId: string) => research.claimNextDurableJob(scope, { workerId: `w2a-${scope.actorUserId}`, leaseSeconds: 120, jobId });
  const finish = (scope: ResearchScope, claimed: { jobId: string; workerAttemptId: string; leaseEpoch: number }) =>
    research.finishDurableJob(scope, { ...claimed, outcome: "SUCCEEDED", usage: NO_USAGE });
  /** The job's state and its place (migration 201; null = never placed). */
  const placeOf = async (jobId: string) => (await pool.query<{ place_until: Date | null; state: string }>(
    `SELECT p.place_until, j.state FROM research.jobs j
       LEFT JOIN ai_native.compute_places p ON p.workspace_id = j.workspace_id AND p.job_id = j.job_id WHERE j.job_id = $1`, [jobId])).rows[0];
  /** The units in use as the database holds them (live HEAVY leases + live analysis reservations of the workspace). */
  async function unitsInUse(): Promise<number> {
    const occupancy = await research.computeOccupancy(A);
    return occupancy.used_units;
  }
  const activeReservations = async () => (await pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM ai_native.resource_reservations WHERE workspace_id = $1 AND state = 'ACTIVE'", [WS])).rows[0].n;

  it("parallel manual + AI: two analyses hold the total → the manual HEAVY claim is refused with a place; a third analysis yields to it; the retry takes the unit; completion frees it", async () => {
    const [x1, x2, x3] = [await queueAnalysis(), await queueAnalysis(), await queueAnalysis()];
    await outbox.flush();
    expect([published(x1), published(x2)].every(Boolean)).toBe(true);
    expect(published(x3)).toBeNull(); // the cell cap (3) is not the limit here: the workspace total (2) is
    expect((await attemptOf(x3)).status).toBe("QUEUED");
    expect(await unitsInUse()).toBe(2);

    const manual = await enqueue(A);
    expect(await claim(A, manual.jobId)).toBeNull();
    const place = await placeOf(manual.jobId);
    expect(place.state).toBe("QUEUED");
    expect(place.place_until!.getTime()).toBeGreaterThan(Date.now() + 250_000);
    const event = await pool.query("SELECT event_payload FROM research.job_events WHERE job_id = $1 AND event_type = 'JOB_CAPACITY_PLACE'", [manual.jobId]);
    expect(event.rows[0].event_payload).toMatchObject({ refusal: "WORKSPACE_UNITS_HELD" });
    expect(await research.computeOccupancy(B)).toMatchObject({ used_units: 2, analysis_active: 2, places_live: 1, heavy_eligible: false });

    await endAnalysis(x1);
    await outbox.flush();
    expect(published(x3)).toBeNull(); // one unit stays for the waiting create
    expect(await activeReservations()).toBe(1);

    const running = await claim(A, manual.jobId);
    expect(running?.jobId).toBe(manual.jobId);
    expect((await placeOf(manual.jobId)).place_until!.getTime()).toBeLessThanOrEqual(Date.now() + 1_000); // over at the claim
    expect(await unitsInUse()).toBe(2);
    await outbox.flush();
    expect(published(x3)).toBeNull(); // the HEAVY run and x2 hold the total

    await finish(A, running!); // admitted run completion
    await outbox.flush();
    expect(published(x3)).not.toBeNull();
    expect(await unitsInUse()).toBe(2);
    for (const id of [x2, x3]) await endAnalysis(id);
    expect(await unitsInUse()).toBe(0);
  });

  it("a HEAVY claim and an analysis acquisition race for the last unit under the workspace lock: exactly one takes it", async () => {
    const held = await queueAnalysis();
    await outbox.flush();
    expect(published(held)).not.toBeNull();
    const racer = await queueAnalysis();
    const job = await enqueue(B);
    const [claimed] = await Promise.all([claim(B, job.jobId), outbox.flush()]);
    const analysisWon = published(racer) !== null;
    expect(analysisWon).toBe(claimed === null);
    expect(await unitsInUse()).toBe(2);
    if (claimed) await finish(B, claimed);
    for (const id of [held, racer]) await endAnalysis(id);
    // a refused claim kept a place; it is claimable now and leaves nothing held
    if (!claimed) {
      const retry = await claim(B, job.jobId);
      expect(retry?.jobId).toBe(job.jobId);
      await finish(B, retry!);
    }
    expect(await unitsInUse()).toBe(0);
  });

  it("fairness between researchers: a job ranked after a live place waits; the place lapses on its own; a cancelled queued job loses it", async () => {
    const b1 = await enqueue(B);
    const runningB1 = await claim(B, b1.jobId);
    expect(runningB1).not.toBeNull();
    const a1 = await enqueue(A);
    expect(await claim(A, a1.jobId)).toBeNull(); // HEAVY slot held: A keeps a place
    const b2 = await enqueue(B);
    await finish(B, runningB1!);
    expect(await claim(B, b2.jobId)).toBeNull(); // B was served last: A's place ranks ahead
    expect(await research.computeOccupancy(B)).toMatchObject({ heavy_eligible: false, heavy_refusal: "PLACE_AHEAD" });
    const runningA1 = await claim(A, a1.jobId);
    expect(runningA1?.jobId).toBe(a1.jobId);
    await finish(A, runningA1!);

    // b2 now holds the first place (B was served before A); A's next job waits behind it until the place lapses.
    const a2 = await enqueue(A);
    expect(await claim(A, a2.jobId)).toBeNull();
    await pool.query("UPDATE ai_native.compute_places SET place_until = clock_timestamp() - interval '1 second' WHERE job_id = $1", [b2.jobId]); // 300 s, nobody retried
    const runningA2 = await claim(A, a2.jobId);
    expect(runningA2?.jobId).toBe(a2.jobId);
    expect(await claim(B, b2.jobId)).toBeNull(); // the slot is held again; b2's retry renews its place
    expect((await placeOf(b2.jobId)).place_until!.getTime()).toBeGreaterThan(Date.now());
    await finish(A, runningA2!);

    const a3 = await enqueue(A);
    expect(await claim(A, a3.jobId)).toBeNull(); // b2's live place ranks ahead
    await research.requestDurableJobCancellation(B, { jobId: b2.jobId, reason: "W2A queued job cancel" });
    expect((await placeOf(b2.jobId)).state).toBe("CANCELLED");
    const runningA3 = await claim(A, a3.jobId);
    expect(runningA3?.jobId).toBe(a3.jobId);
    await finish(A, runningA3!);
    expect(await unitsInUse()).toBe(0);
  });

  it("worker crash: an expired HEAVY lease is stale, not occupancy; the next claim recovers it under a new epoch; the old worker is fenced out", async () => {
    const a4 = await enqueue(A);
    const crashed = await claim(A, a4.jobId);
    expect(crashed).not.toBeNull();
    await pool.query("UPDATE research.worker_attempts SET expires_at = clock_timestamp() - interval '1 second' WHERE worker_attempt_id = $1", [crashed!.workerAttemptId]);
    expect(await research.computeOccupancy(B)).toMatchObject({ heavy_active: 0, stale: { heavy: 1, analysis: 0 }, heavy_eligible: true });
    const b4 = await enqueue(B);
    const runningB4 = await claim(B, b4.jobId);
    expect(runningB4?.jobId).toBe(b4.jobId);
    expect((await placeOf(a4.jobId)).state).toBe("RETRY_WAIT");
    await expect(research.heartbeatDurableJob(A, crashed!)).rejects.toMatchObject({ code: "RESEARCH_JOB_LEASE_REJECTED" });
    await finish(B, runningB4!);
    await pool.query("UPDATE research.jobs SET retry_not_before = now() - interval '1 second' WHERE job_id = $1", [a4.jobId]);
    const retried = await claim(A, a4.jobId);
    expect(retried?.leaseEpoch).toBe(2);
    await finish(A, retried!);
  });

  it("an analysis reservation past its lease is stale and never counted (the HEAVY claim takes the unit); the governor sweep then releases it LEASE_EXPIRED", async () => {
    clock.offset = -10 * 60_000; // the reservation is written 10 min ago, so its lease (wall + 30 s) has passed
    const stale = await queueAnalysis();
    await outbox.flush();
    clock.offset = 0;
    expect(published(stale)).not.toBeNull();
    expect(await research.computeOccupancy(A)).toMatchObject({ analysis_active: 0, stale: { analysis: 1 }, used_units: 0, heavy_eligible: true });
    const job = await enqueue(A);
    const running = await claim(A, job.jobId);
    expect(running).not.toBeNull();
    const live = await queueAnalysis();
    await outbox.flush(); // the pass sweeps the expired lease first, then admits the live analysis into the second unit
    expect(published(live)).not.toBeNull();
    const released = await pool.query("SELECT state, release_reason FROM ai_native.resource_reservations r JOIN ai_native.analyses x ON x.analysis_id = r.analysis_id WHERE x.analysis_id = $1", [stale]);
    expect(released.rows[0]).toEqual({ state: "RELEASED", release_reason: "LEASE_EXPIRED" });
    expect(await research.computeOccupancy(A)).toMatchObject({ heavy_active: 1, analysis_active: 1, stale: { analysis: 0 }, used_units: 2 });
    await finish(A, running!);
    for (const id of [stale, live]) await endAnalysis(id);
    expect(await unitsInUse()).toBe(0);
  });

  it("the scope-only read: the reader's own units, counts only (no holder ids); a non-member is refused 403", async () => {
    const job = await enqueue(A);
    const running = await claim(A, job.jobId);
    const x = await queueAnalysis();
    await outbox.flush();
    expect(published(x)).not.toBeNull();
    expect(await research.computeOccupancy(A)).toMatchObject({ actor_units: 1, used_units: 2 });
    expect(await research.computeOccupancy(C)).toMatchObject({ actor_units: 1, used_units: 2 });
    const read = await research.computeOccupancy(B);
    expect(read).toMatchObject({ actor_units: 0, used_units: 2, heavy_eligible: false, heavy_refusal: "HEAVY_SLOT_HELD" });
    expect(JSON.stringify(read)).not.toContain(A.actorUserId);
    await expect(research.computeOccupancy(OUT)).rejects.toMatchObject({ code: "RESEARCH_WORKSPACE_FORBIDDEN", status: 403 });
    await finish(A, running!);
    await endAnalysis(x);
  });
});
