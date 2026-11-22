/**
 * S11-K1 · open hypotheses / rivals and the alpha / branch context block on a
 * disposable PostgreSQL database (one database for this file). No migration:
 * both read the S2 / S10 profile tables and the migration 167 brief table
 * through the existing repositories.
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac; the lead runs
 * it on the server test DB). Proves: assessments written by the profile
 * service project to open hypotheses (PENDING / INCONCLUSIVE, sources and
 * scope kept) and UNTESTED rivals through the profile repository; the context
 * planner on the context repository compiles the alpha context block with the
 * latest brief revision, the approved core, the accepted decision and the
 * open hypothesis ids, ledgered with their revisions; another member's
 * session never sees the owner's brief. Written for PostgreSQL: casts
 * `::text`, the app pool from `buildPool` (finite connection timeout), the
 * admin pool with its own timeout.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeBriefsService } from "../src/ai-native/briefs/briefs.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { ALPHA_CONTEXT_REF_PREFIX, alphaContextOfPlan } from "../src/ai-native/context/alpha-context";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import type { ContextLedger } from "../src/ai-native/context/context-ledger";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeAlphaProfileSchema, type AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { buildPool } from "../src/db/pool";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11k1_${randomUUID().replaceAll("-", "")}`;
const WS = "ws_s11k1_db_a";
const ALPHA = "alpha-k1-db";
const RUN = `rrun_${"c3".repeat(16)}`;
let keySeq = 0;
const key = (prefix = "s11k1-db") => `${prefix}-${String(++keySeq).padStart(6, "0")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

const config = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_ANALYSIS: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8, AI_NATIVE_PROBE_ALLOWANCE: 3,
};
const SCOPE = { lane: "HISTORICAL" as const, window: "w1", fold: null };

describe.skipIf(!baseUrl)("AI Native S11-K1 · hypotheses and the alpha context on disposable PostgreSQL", () => {
  let database: Pool;
  let sessions: AiNativeSessionService;
  let briefs: AiNativeBriefsService;
  let profiles: AiNativeProfileService;
  let contextRepository: AiNativeContextRepository;
  let planner: AiNativeContextPlanner;
  const clock = new StepClock();
  const owner = { actorUserId: "usr_s11k1_db_owner" };
  const member = { actorUserId: "usr_s11k1_db_member" };

  const admin = () => new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });

  beforeAll(async () => {
    const pool = admin();
    try { await pool.query(`CREATE DATABASE ${databaseName}`); } finally { await pool.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = buildPool(databaseUrlFor(databaseName));
    for (const user of [owner, member]) {
      await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [user.actorUserId]);
    }
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [WS, owner.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER')", [WS, owner.actorUserId, member.actorUserId]);
    const sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    briefs = new AiNativeBriefsService(sessionRepository, clock, config as never);
    profiles = new AiNativeProfileService(profileRepository, clock, undefined, config as never);
    contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    planner = new AiNativeContextPlanner(contextRepository, config as never);
  });

  afterAll(async () => {
    await database?.end();
    const pool = admin();
    try { await pool.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await pool.end(); }
  });

  const pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }];
  const newSession = async (actor = owner) =>
    (await sessions.create(actor, { workspace_id: WS, mode: "ASK", initial_context: { refs: pins }, idempotency_key: key() }, WS)).session.session_id;
  const prepare = (sessionId: string, actor = owner) => contextRepository.withActor(actor, "read", async (unit) => {
    const session = (await unit.session.getSession(sessionId))!;
    const context = (await unit.session.getContext(sessionId, session.context_revision))!;
    return planner.prepare(unit, { session, context, taskKind: "ANALYSIS", mode: "ASK", currentMessage: "question", currentTaskId: null, previousAttempt: null });
  });

  it("projects open hypotheses and untested rivals from service-written assessments through the profile repository", async () => {
    const observation = await profiles.createObservation(owner, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "fills thin out after the gate",
      value: null, method: null, scope: SCOPE, refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN }, receipt_read_at_utc_ms: null }] });
    const pending = await profiles.createAssessment(owner, WS, { alpha_id: ALPHA, hypothesis: "the gate times the entry", rivals: ["volatility regime"],
      observation_ids: [observation.record_id], evidence_status: "PENDING", reasoning_summary: "waiting for w2", scope: SCOPE, refs: [] });
    const inconclusive = await profiles.createAssessment(owner, WS, { alpha_id: ALPHA, hypothesis: "fees eat the signal", rivals: [],
      observation_ids: [observation.record_id], evidence_status: "INCONCLUSIVE", reasoning_summary: "w1 only", scope: SCOPE, refs: [] });
    const { body } = await profiles.profile(owner, WS, ALPHA, undefined);
    expect(AiNativeAlphaProfileSchema.safeParse(body).success).toBe(true);
    expect(body.open_hypotheses?.map((item) => [item.hypothesis_id, item.open_reason]).sort()).toEqual([
      [pending.record_id, "EVIDENCE_PENDING"], [inconclusive.record_id, "INCONCLUSIVE"]].sort());
    expect(body.open_hypotheses?.find((item) => item.hypothesis_id === pending.record_id)).toMatchObject({ scope: SCOPE,
      sources: { assessment_ids: [pending.record_id], observation_ids: [observation.record_id] } });
    expect(body.rivals).toEqual([expect.objectContaining({ rival: "volatility regime", of_hypothesis_id: pending.record_id, state: "UNTESTED" })]);
    expect(body.hypotheses_truncated).toBe(false);
  });

  it("compiles the alpha context block on the context repository: brief, core, accepted decision, open hypotheses; never another member's brief", async () => {
    const idea = await profiles.createCoreEntry(owner, WS, ALPHA, { kind: "CORE_IDEA", text: "delta spikes exhaust", refs: [], session_id: null, idempotency_key: key("core") });
    await profiles.approveCore(owner, WS, ALPHA, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [], idempotency_key: key("approve") });
    const decision = await profiles.createDecision(owner, WS, { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait for w2", refs: [], assessment_ids: [] });
    await profiles.acceptDecision(owner, WS, decision.record_id, { expected_profile_revision: null });
    const sessionId = await newSession();
    await briefs.save(owner, WS, sessionId, { expected_seq: 0, fields: { question: "does the gate help?", data: null, keep_unchanged: null, scope: null }, idempotency_key: key("brief") });
    const prepared = await prepare(sessionId);
    const block = prepared.precompiled.compiled.plan.blocks.find((item) => item.ref.startsWith(ALPHA_CONTEXT_REF_PREFIX));
    expect(block).toMatchObject({ kind: "UNTRUSTED_REFERENCE_DATA", stability: "PINNED_REVISION", sensitivity: "USER_PRIVATE" });
    const payload = alphaContextOfPlan(prepared.precompiled.extra)!;
    expect(payload.brief).toMatchObject({ seq: 1, question: "does the gate help?", text: "ADMITTED" });
    expect(payload.alphas[0]).toMatchObject({ alpha_id: ALPHA, accepted_decision_ids: [decision.record_id], core: { core_idea: { entry_id: idea.entry_id } } });
    expect(payload.alphas[0]!.open_hypothesis_ids.length).toBe(2);
    const ledger = prepared.precompiled.extra.context_ledger as ContextLedger;
    expect(ledger.entries.find((item) => item.inclusion === "ALPHA_CONTEXT")?.depends_on).toMatchObject({ brief_seq: 1, scope_seq: 0 });
    expect(ledger.budget.budget_ref).toMatch(/^budget:v1:[0-9a-f]{16}$/);
    const memberSession = await newSession(member);
    const theirs = alphaContextOfPlan((await prepare(memberSession, member)).precompiled.extra)!;
    expect(theirs.brief).toBeNull();
    expect(JSON.stringify(theirs)).not.toContain("does the gate help?");
    const count = await database.query<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.session_briefs WHERE session_id = $1", [memberSession]);
    expect(count.rows[0]!.n).toBe("0");
  });
});
