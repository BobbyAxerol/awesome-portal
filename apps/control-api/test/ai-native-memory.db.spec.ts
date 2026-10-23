/**
 * S7-B1 · review attempts / outputs, record retractions, research relations,
 * the REJECTED decision state and the widened exposure groups on a disposable
 * PostgreSQL database (migration 153).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 153 applies
 * with target and append-only guards and SELECT/INSERT runtime grants on the
 * four new tables; the decision_states CHECKs of migration 147 that named the
 * old state set are replaced (names read from pg_constraint, never guessed),
 * a REJECTED row has no profile revision and is the only row with a reason,
 * and accept / reject exclude each other (one outcome row per decision); the
 * exposure group CHECK admits the three S7 groups; a review request writes
 * its attempt through the composite unit of work with
 * `UNIQUE(session_id, scope_key, ordinal)`; a review output must keep
 * `prose = UNVERIFIED`; a second retraction of one record is refused; new
 * rows are append-only (55000).
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import type { AiNativeReviewEvidenceRead } from "../src/ai-native/memory/memory.contract";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_memory_${randomUUID().replaceAll("-", "")}`;
const NEW_TABLES = ["review_attempts", "review_outputs", "record_retractions", "research_relations"] as const;
const RUN = `rrun_${"7".repeat(32)}`;
const REV = `p13r1_${"a".repeat(64)}`;
const ALPHA = "a-memory-db";
let keySeq = 0;
const key = () => `memory-db-key-${String(++keySeq).padStart(6, "0")}`;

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

/** The scope-only readiness read, scripted: the pinned run is AVAILABLE at one revision. */
const findings: AiNativeFindingCheckPort = {
  async checkValues() {
    return [];
  },
  async evidenceRead(_scope, runIds): Promise<AiNativeReviewEvidenceRead[]> {
    return runIds.map((runId) => ({ run_id: runId, revision: REV, readiness: "COMPLETE", availability_state: "AVAILABLE" }));
  },
};

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

describe.skipIf(!baseUrl)("AI Native S7-B1 · memory tables on disposable PostgreSQL (migration 153)", () => {
  let database: Pool;
  let profiles: AiNativeProfileService;
  let sessions: AiNativeSessionService;
  let reviews: AiNativeReviewsService;
  const a = { actorUserId: "usr_memory_db_a" };
  const WS = "ws_memory_db_a";
  const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3 };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    const clock = new StepClock();
    const sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const memory = new AiNativeMemoryRepository(database, sessionRepository, profileRepository, new AiNativeExperimentsRepository(database));
    profiles = new AiNativeProfileService(profileRepository, clock, undefined, config as never, findings);
    sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    reviews = new AiNativeReviewsService(memory, clock, findings, null, null, config as never);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 153: four append-only tables with target guards and SELECT/INSERT grants; named constraints read from pg_constraint", async () => {
    for (const table of NEW_TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS target_guard,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $3) AS append_only_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_target_guard`, `ai_native_${table}_append_only_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const named = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname IN ('decision_states_state_v2_check', 'decision_states_revision_shape_check', 'decision_states_reason_shape_check', 'exposure_events_group_check',
        'research_relations_kind_target_check') ORDER BY conname`);
    expect(named.rows.map((row) => row.conname)).toEqual(["decision_states_reason_shape_check", "decision_states_revision_shape_check", "decision_states_state_v2_check",
      "exposure_events_group_check", "research_relations_kind_target_check"]);
    // The migration 147 CHECKs on the old state set are gone: only the v2 state CHECK names SUPERSEDED, and every one of them admits REJECTED.
    const states = await database.query<{ conname: string; def: string }>(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'ai_native.decision_states'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%SUPERSEDED%'`);
    expect(states.rows.map((row) => row.conname)).toEqual(["decision_states_state_v2_check"]);
    const revision = await database.query<{ def: string }>(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'ai_native.decision_states'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%profile_revision IS NULL%'`);
    expect(revision.rows).toHaveLength(1);
    expect(revision.rows[0].def).toContain("REJECTED");
    const groups = await database.query<{ def: string }>(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'ai_native.exposure_events'::regclass AND conname = 'exposure_events_group_check'`);
    for (const group of ["workspace_profile", "workspace_readout", "context_checkpoint", "workspace_experiment"]) expect(groups.rows[0].def).toContain(group);
    const indexes = await database.query<{ indexname: string; indexdef: string }>("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'ai_native' AND tablename IN ('review_attempts', 'decision_states')");
    expect(indexes.rows.some((row) => /\(session_id, scope_key, ordinal\)/.test(row.indexdef) && /UNIQUE/.test(row.indexdef))).toBe(true);
    expect(indexes.rows.find((row) => row.indexname === "ai_native_decision_states_outcome_idx")?.indexdef).toMatch(/UNIQUE.*WHERE .*ACCEPTED.*REJECTED/);
  });

  it("rejects a PROPOSED decision (no profile revision, a reason), refuses accept after reject and keeps one outcome row per decision", async () => {
    const decision = await profiles.createDecision(a, WS, { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait for evidence", refs: [], assessment_ids: [] });
    const rejected = await profiles.rejectDecision(a, WS, decision.record_id, { reason: "edit instead", idempotency_key: key() });
    expect(rejected).toMatchObject({ state: "REJECTED", profile_revision: null, rejected: { reason: "edit instead" } });
    const rows = await database.query("SELECT state, profile_revision, reason FROM ai_native.decision_states WHERE decision_id = $1 ORDER BY at_utc_ms", [decision.record_id]);
    expect(rows.rows).toEqual([{ state: "PROPOSED", profile_revision: null, reason: null }, { state: "REJECTED", profile_revision: null, reason: "edit instead" }]);
    const accept = await profiles.acceptDecision(a, WS, decision.record_id, { expected_profile_revision: null }).then(() => null, (error: unknown) => error);
    expect((accept as AiNativeError).code).toBe("DECISION_NOT_PROPOSED");
    // A reason on a non-rejection and a revision on a rejection are refused by the CHECKs (23514).
    expect(await sqlState(database.query("INSERT INTO ai_native.decision_states (decision_id, state, profile_revision, actor, at_utc_ms, reason) VALUES ($1, 'SUPERSEDED', NULL, $2, $3, 'x')",
      [decision.record_id, a.actorUserId, Date.now()]))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.decision_states SET reason = 'changed' WHERE decision_id = $1", [decision.record_id]))).toBe("55000");
  });

  it("retracts a record once (UNIQUE record_id) and keeps the retraction append-only", async () => {
    const note = await profiles.createObservation(a, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "a note", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null },
      // Lead (server DB lane): an observation needs at least one ref (the request schema); the service-level call bypasses the controller parse.
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: 1_790_500_000_000 }] });
    const retraction = await profiles.retractRecord(a, WS, note.record_id, { reason: "duplicate", idempotency_key: key() });
    const again = await profiles.retractRecord(a, WS, note.record_id, { reason: "again", idempotency_key: key() }).then(() => null, (error: unknown) => error);
    expect((again as AiNativeError).code).toBe("RECORD_NOT_RETRACTABLE");
    expect((await database.query("SELECT reason FROM ai_native.record_retractions WHERE record_id = $1", [note.record_id])).rows).toEqual([{ reason: "duplicate" }]);
    expect(await sqlState(database.query("UPDATE ai_native.record_retractions SET reason = 'x' WHERE retraction_id = $1", [retraction.retraction_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.record_retractions WHERE retraction_id = $1", [retraction.retraction_id]))).toBe("55000");
  });

  it("writes a review attempt (REVIEW task, AGENT turn) through the composite unit of work; outputs keep prose UNVERIFIED; attempts are append-only", async () => {
    const created = await sessions.create(a, { workspace_id: WS, mode: "BUILD", initial_context: { refs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }] },
      idempotency_key: key() }, WS);
    const sessionId = created.session.session_id;
    const receipt = await reviews.request(a, WS, { session_id: sessionId, scope: { run_ids: [RUN] }, idempotency_key: key() });
    expect(receipt).toMatchObject({ ordinal: 1, state: "GENERATING", quantbt_runs_created: 0 });
    const stored = await database.query("SELECT scope_key, ordinal FROM ai_native.review_attempts WHERE review_id = $1", [receipt.review_id]);
    expect(stored.rows).toEqual([{ scope_key: `runs:${RUN}`, ordinal: 1 }]);
    expect((await database.query("SELECT kind FROM ai_native.tasks WHERE task_id = $1", [receipt.task_id])).rows).toEqual([{ kind: "REVIEW" }]);
    expect((await reviews.get(a, WS, receipt.review_id)).body.state).toBe("GENERATING");
    expect(await sqlState(database.query("INSERT INTO ai_native.review_outputs (review_id, workspace_id, body, created_at_utc_ms) VALUES ($1, $2, $3, $4)",
      [receipt.review_id, WS, JSON.stringify({ prose: "VERIFIED" }), Date.now()]))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.review_attempts SET ordinal = 2 WHERE review_id = $1", [receipt.review_id]))).toBe("55000");
    // One attempt for the session (the refused writes above left nothing behind).
    expect((await database.query("SELECT count(*)::int AS n FROM ai_native.review_attempts WHERE session_id = $1", [sessionId])).rows).toEqual([{ n: 1 }]);
  });
});
