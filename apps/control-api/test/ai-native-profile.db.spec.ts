/**
 * S2-B3 · profile records, decision states, profile revisions and the
 * exposure ledger on a disposable PostgreSQL database (migration 147,
 * S2_W2_COMMON DX-80 / DX-81, V11 §17.3–§17.6).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 147 applies
 * with append-only guards, target guards and SELECT/INSERT-only runtime
 * grants; the PostgreSQL repository round-trips records and projects the
 * profile newest first; a stale accept is a 409 with a merge view and a
 * current accept supersedes the previous acceptance by a new state row; the
 * unique keys refuse a second revision with the same sequence and a second
 * ACCEPTED row; workspaces stay apart; and a `tool.call.completed` with a
 * `READ_RECEIPT` card persisted by the gateway writes its exposure row in the
 * same transaction (an exposure that fails rolls the event back).
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { makeReadReceipt } from "../src/ai-native/context/readers/receipt";
import { AI_NATIVE_RUN_SPEC_READER } from "../src/ai-native/context/readers/run-spec";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import type { ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeExposureService, recordExposures } from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileConflict, AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeAlphaProfileSchema, type AiNativeObservationCreateRequest } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_profile_${randomUUID().replaceAll("-", "")}`;
const RUN = "rrun_0a05000000000000000000000000beef";
const ALPHA = "alpha-demo";
const TABLES = ["profile_records", "decision_states", "profile_revisions", "exposure_events"] as const;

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

/** A clock that only moves forward, started well past any wall-clock throttle a shared database may hold. */
class StepClock extends AiNativeClock {
  private t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

function observation(patch: Partial<AiNativeObservationCreateRequest> = {}): AiNativeObservationCreateRequest {
  return {
    alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "w1 Sharpe is the published value",
    value: { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.2300", unit: "ratio", evidence_ref: `ev_${RUN}` },
    method: null, scope: { lane: "HISTORICAL", window: "w1", fold: null },
    refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: 1_790_500_000_000 }],
    ...patch,
  };
}

describe.skipIf(!baseUrl)("AI Native S2-B3 · profile and exposure ledger on disposable PostgreSQL", () => {
  let database: Pool;
  let sessionsRepository: AiNativeSessionRepository;
  let profileRepository: AiNativeProfileRepository;
  let profiles: AiNativeProfileService;
  const a = { actorUserId: "usr_prof_a" };
  const b = { actorUserId: "usr_prof_b" };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, "ws_prof_a");
    await seedUser(database, b.actorUserId, "ws_prof_b");
    sessionsRepository = new AiNativeSessionRepository(database);
    profileRepository = new AiNativeProfileRepository(database);
    profiles = new AiNativeProfileService(profileRepository, new StepClock());
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 147 with append-only and target guards and SELECT/INSERT-only runtime grants", async () => {
    for (const table of TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS append_only_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_append_only_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const guards = await database.query<{ tgname: string }>(
      "SELECT tgname FROM pg_trigger WHERE tgname LIKE 'ai_native_%_target_guard' ORDER BY tgname");
    // Later ai-native migrations add their own target guards; this spec owns only the three of migration 147.
    expect(guards.rows.map((row) => row.tgname)).toEqual(expect.arrayContaining([
      "ai_native_decision_states_target_guard", "ai_native_exposure_events_target_guard", "ai_native_profile_revisions_target_guard",
    ]));
  });

  it("round-trips records through the runtime role, projects newest first, and refuses UPDATE / DELETE", async () => {
    const first = await profiles.createObservation(a, "ws_prof_a", observation({ assertion: "first" }));
    const second = await profiles.createObservation(a, "ws_prof_a", observation({ assertion: "second", value: null }));
    const assessment = await profiles.createAssessment(a, "ws_prof_a", {
      alpha_id: ALPHA, hypothesis: "gate timing", rivals: ["entry timing"], observation_ids: [first.record_id, second.record_id],
      evidence_status: "SUPPORTED_IN_SCOPE", reasoning_summary: "w1 present value in scope", scope: { lane: "HISTORICAL", window: "w1", fold: null }, refs: [],
    });
    const { body } = await profiles.profile(a, "ws_prof_a", ALPHA, undefined);
    expect(AiNativeAlphaProfileSchema.safeParse(body).success).toBe(true);
    expect(body.observations.map((item) => item.assertion)).toEqual(["second", "first"]);
    // The decimal string comes back exactly as written (jsonb keeps the string; nothing parses it).
    expect(body.observations[1].value).toMatchObject({ value_decimal: "1.2300" });
    expect(body.assessments.map((item) => item.record_id)).toEqual([assessment.record_id]);
    expect(body).toMatchObject({ complete: true, continuation: null, profile_revision: null });
    const stored = await database.query<{ created_at_utc_ms: string }>("SELECT created_at_utc_ms FROM ai_native.profile_records WHERE record_id = $1", [first.record_id]);
    expect(Number(stored.rows[0].created_at_utc_ms)).toBe(first.created_at_utc_ms);
    await expect(database.query("UPDATE ai_native.profile_records SET alpha_id = 'x' WHERE record_id = $1", [first.record_id])).rejects.toMatchObject({ code: "55000" });
    await expect(database.query("DELETE FROM ai_native.profile_records WHERE record_id = $1", [first.record_id])).rejects.toMatchObject({ code: "55000" });
    // Audit rows of every write, under the AI Native operation id grammar.
    const audit = await database.query<{ operation_id: string }>("SELECT operation_id FROM ai_native.audit_log WHERE workspace_id = 'ws_prof_a' ORDER BY created_at");
    expect(audit.rows.map((row) => row.operation_id)).toEqual(["aiNativeObservationCreateV1", "aiNativeObservationCreateV1", "aiNativeAssessmentCreateV1"]);
  });

  it("accepts against the expected revision, answers a stale accept with a merge view, and supersedes by a new state row", async () => {
    const decide = (rationale: string) => profiles.createDecision(a, "ws_prof_a", { alpha_id: ALPHA, decision: "CONTINUE", rationale, refs: [], assessment_ids: [] });
    const one = await decide("keep testing w3");
    const two = await decide("rewrite the gate");
    const accepted = await profiles.acceptDecision(a, "ws_prof_a", one.record_id, { expected_profile_revision: null });
    const stale = await profiles.acceptDecision(a, "ws_prof_a", two.record_id, { expected_profile_revision: null }).then(() => null, (error: unknown) => error);
    expect(stale).toBeInstanceOf(AiNativeProfileConflict);
    expect((stale as AiNativeProfileConflict).acceptedSince.map((item) => item.record_id)).toEqual([one.record_id]);
    const current = await profiles.acceptDecision(a, "ws_prof_a", two.record_id, { expected_profile_revision: accepted.profile_revision });
    const states = await database.query<{ decision_id: string; state: string; profile_revision: string | null }>(
      "SELECT decision_id, state, profile_revision FROM ai_native.decision_states WHERE decision_id = ANY($1::text[]) ORDER BY at_utc_ms, state",
      [[one.record_id, two.record_id]]);
    expect(states.rows.filter((row) => row.decision_id === one.record_id).map((row) => [row.state, row.profile_revision])).toEqual([
      ["PROPOSED", null], ["ACCEPTED", accepted.profile_revision], ["SUPERSEDED", current.profile_revision],
    ]);
    const { body } = await profiles.profile(a, "ws_prof_a", ALPHA, undefined);
    expect(body.profile_revision).toBe(current.profile_revision);
    expect(body.decisions.map((item) => [item.record_id, item.state])).toEqual([[two.record_id, "ACCEPTED"], [one.record_id, "SUPERSEDED"]]);
    const again = await profiles.acceptDecision(a, "ws_prof_a", one.record_id, { expected_profile_revision: current.profile_revision }).then(() => null, (error: unknown) => error);
    expect(again).toMatchObject({ code: "DECISION_NOT_PROPOSED", status: 409 });

    // The keys behind "no last-write-wins": no second revision with the same sequence, no second ACCEPTED row,
    // and a PROPOSED row never names a revision.
    const three = await decide("pause");
    await expect(database.query(
      `INSERT INTO ai_native.profile_revisions (profile_revision, workspace_id, alpha_id, decision_id, revision_seq, created_at_utc_ms)
       VALUES ($1, 'ws_prof_a', $2, $3, 2, 1)`, [newAiNativeId("prv"), ALPHA, three.record_id])).rejects.toMatchObject({ code: "23505" });
    await expect(database.query(
      "INSERT INTO ai_native.decision_states (decision_id, state, profile_revision, actor, at_utc_ms) VALUES ($1, 'ACCEPTED', $2, 'x', 1)",
      [two.record_id, current.profile_revision])).rejects.toMatchObject({ code: "23505" });
    await expect(database.query(
      "INSERT INTO ai_native.decision_states (decision_id, state, profile_revision, actor, at_utc_ms) VALUES ($1, 'SUPERSEDED', NULL, 'x', 1)",
      [three.record_id])).rejects.toMatchObject({ code: "23514" });
    // A state row must name a DECISION record.
    const observationId = (await database.query<{ record_id: string }>("SELECT record_id FROM ai_native.profile_records WHERE kind = 'OBSERVATION' LIMIT 1")).rows[0].record_id;
    await expect(database.query(
      "INSERT INTO ai_native.decision_states (decision_id, state, profile_revision, actor, at_utc_ms) VALUES ($1, 'PROPOSED', NULL, 'x', 1)",
      [observationId])).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps workspaces apart: a non-member reads nothing and the same alpha id in another workspace is another profile", async () => {
    const refused = await profiles.profile(b, "ws_prof_a", ALPHA, undefined).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AiNativeError);
    expect(refused).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    const own = await profiles.profile(b, "ws_prof_b", ALPHA, undefined);
    expect(own.body).toMatchObject({ observations: [], assessments: [], decisions: [], exposures: [], profile_revision: null });
    await expect(profiles.createObservation(b, "ws_prof_a", observation())).rejects.toMatchObject({ code: "AI_NATIVE_NOT_READABLE" });
  });

  it("writes the exposure row when the gateway persists a tool.call.completed with a READ_RECEIPT card", async () => {
    const clock = new StepClock();
    const fanout = new AiNativeEventsFanout();
    const card = makeReadReceipt({ operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL", ref: { run_id: RUN }, read_at_utc_ms: clock.now(), complete: false, continuation: "cur_2" });
    const readers: ToolReaderResolver = {
      get: <T>(token: symbol) => (token === AI_NATIVE_RUN_SPEC_READER
        ? ({ kind: "REAL", read: async () => ({ receipt: card, data: { spec: null, progress: null } }) } as unknown as T)
        : null),
    };
    const transcript = (JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "transcript_read_evidence.json"), "utf8")) as Record<string, unknown>[])
      .map((item) => item.type === "tool.call.completed"
        ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name: "research.read_run_spec", arguments: { run_id: RUN } } }
        : item);
    const gateway = new AgentGateway(sessionsRepository, new FixtureBridge({ transcripts: { read_evidence: transcript } }), fanout, clock, new AiNativeToolExecutor(null, readers));
    const worker = new AiNativeTurnWorker(sessionsRepository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    const sessions = new AiNativeSessionService(sessionsRepository, fanout, clock, undefined, null);
    const messages = new AiNativeMessageService(sessionsRepository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
    const { session } = await sessions.create(a, { workspace_id: "ws_prof_a", mode: "ASK", idempotency_key: "create-exposure-0001" }, "ws_prof_a");
    await sessions.patchContext(a, session.session_id, { expected_revision: 1, pin: [{ ref_kind: "RUN", ref: RUN }] });
    await messages.send(a, session.session_id, { client_message_id: "msg-exposure-0001", idempotency_key: "send-exposure-0001", text: "fixture:read_evidence", mode: "ASK", context_revision: 2 });
    await worker.drain();

    const completed = await database.query<{ task_id: string; turn_id: string; created_at: Date; payload: { tool_call_id: string; card?: { kind: string } } }>(
      "SELECT task_id, turn_id, created_at, payload FROM ai_native.events WHERE session_id = $1 AND type = 'tool.call.completed'", [session.session_id]);
    expect(completed.rows).toHaveLength(1);
    expect(completed.rows[0].payload.card?.kind).toBe("READ_RECEIPT");
    const ledger = await database.query<Record<string, unknown>>("SELECT * FROM ai_native.exposure_events WHERE session_id = $1", [session.session_id]);
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({
      workspace_id: "ws_prof_a", task_id: completed.rows[0].task_id, turn_id: completed.rows[0].turn_id, tool_call_id: completed.rows[0].payload.tool_call_id,
      channel: "TOOL", operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL", ref: { run_id: RUN },
      complete: false, truncated: false, lane_state: null, policy: "EXPOSURE_REQUIRES_REVIEW",
    });
    // Same transaction, same clock: delivered at the commit time of the event that carried the card.
    expect(Number(ledger.rows[0].delivered_at_utc_ms)).toBe(completed.rows[0].created_at.getTime());
    const page = await new AiNativeExposureService(sessionsRepository, clock).list(a, session.session_id, undefined);
    expect(page.body.items.map((item) => item.exposure_id)).toEqual([ledger.rows[0].exposure_id]);
    await expect(new AiNativeExposureService(sessionsRepository, clock).list(b, session.session_id, undefined)).rejects.toMatchObject({ code: "AI_NATIVE_NOT_READABLE" });
    // The profile of the alpha whose record cites this run lists the exposure for its owner.
    await profiles.createObservation(a, "ws_prof_a", observation({ session_id: session.session_id }));
    const { body } = await profiles.profile(a, "ws_prof_a", ALPHA, undefined);
    expect(body.exposures.map((item) => item.exposure_id)).toContain(ledger.rows[0].exposure_id);
    await expect(database.query("UPDATE ai_native.exposure_events SET policy = 'EXPOSED' WHERE session_id = $1", [session.session_id])).rejects.toMatchObject({ code: "55000" });
  });

  it("rolls the event back when its exposure row cannot be written (one transaction)", async () => {
    const clock = new StepClock();
    const fanout = new AiNativeEventsFanout();
    const sessions = new AiNativeSessionService(sessionsRepository, fanout, clock, undefined, null);
    const { session } = await sessions.create(a, { workspace_id: "ws_prof_a", mode: "ASK", idempotency_key: "create-rollback-0001" }, "ws_prof_a");
    const before = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.events WHERE session_id = $1", [session.session_id]);
    const card = makeReadReceipt({ operation_id: "researchRunRequestedSpecGetV1", group: "data_requested_spec", source_kind: "REAL", ref: { run_id: RUN }, read_at_utc_ms: 1, complete: true });
    const attempt = sessionsRepository.withSystem(async (tx) => {
      const appended = await tx.appendEvents(session.session_id, [{
        task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
        payload: { tool_call_id: "tc_rollback", name: "research.read_run_spec", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: "x", card },
      }], clock.now());
      // The target guard refuses an exposure whose workspace is not its session's: the event must not survive.
      await recordExposures(tx, { session_id: session.session_id, workspace_id: "ws_prof_b" }, appended, clock.now());
      return appended;
    });
    await expect(attempt).rejects.toBeInstanceOf(AiNativeError);
    const after = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.events WHERE session_id = $1", [session.session_id]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const ledger = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.exposure_events WHERE session_id = $1", [session.session_id]);
    expect(ledger.rows[0].n).toBe(0);
  });
});
