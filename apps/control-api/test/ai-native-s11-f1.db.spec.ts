/**
 * S11-F1 · migration 167 on a disposable PostgreSQL database (one database for
 * this file): the session brief revisions (01 `Edit brief`) and the
 * membership start the continuation reads (Q1-OBS-3).
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac; the lead runs
 * it on the server test DB). Proves: the table exists with its target guard,
 * append-only trigger, SELECT/INSERT runtime grants and purpose-named
 * constraints; the brief service saves, replays and reads revisions through
 * the session repository; a stale save is 409 with the current seq and writes
 * no row; the guard refuses a seq gap, an author who does not own the session
 * and a session of another workspace (23514); a blank field is refused by the
 * named CHECK (23514); rows are append-only (55000); the experiments
 * repository's `memberSince` follows `workspace_members.joined_at` and is null
 * for a non-member. Written for PostgreSQL: casts `::text`, the app pool from
 * `buildPool` (finite connection timeout), the admin pool with its own timeout.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeBriefsService } from "../src/ai-native/briefs/briefs.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { buildPool } from "../src/db/pool";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11f1_${randomUUID().replaceAll("-", "")}`;
const WS = "ws_s11f1_db_a";
const WS_OTHER = "ws_s11f1_db_b";
let keySeq = 0;
const key = (prefix = "s11f1-db") => `${prefix}-${String(++keySeq).padStart(6, "0")}`;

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

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true" };
const FIELDS = { question: "Does the gate react before the move?", data: "BTCUSDT 1h", keep_unchanged: "entry rule", scope: "E1 counts only" };

describe.skipIf(!baseUrl)("AI Native S11-F1 · migration 167 on disposable PostgreSQL", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let experimentsRepository: AiNativeExperimentsRepository;
  let sessions: AiNativeSessionService;
  let briefs: AiNativeBriefsService;
  const clock = new StepClock();
  const owner = { actorUserId: "usr_s11f1_db_owner" };
  const member = { actorUserId: "usr_s11f1_db_member" };
  const outsider = { actorUserId: "usr_s11f1_db_outsider" };

  const admin = () => new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });

  beforeAll(async () => {
    const pool = admin();
    try { await pool.query(`CREATE DATABASE ${databaseName}`); } finally { await pool.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = buildPool(databaseUrlFor(databaseName));
    for (const user of [owner, member, outsider]) {
      await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [user.actorUserId]);
    }
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2), ($3, $3, $4)", [WS, owner.actorUserId, WS_OTHER, outsider.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER'), ($4, $5, 'OWNER')",
      [WS, owner.actorUserId, member.actorUserId, WS_OTHER, outsider.actorUserId]);
    sessionRepository = new AiNativeSessionRepository(database);
    experimentsRepository = new AiNativeExperimentsRepository(database);
    sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    briefs = new AiNativeBriefsService(sessionRepository, clock, config as never);
  });

  afterAll(async () => {
    await database?.end();
    const pool = admin();
    try { await pool.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await pool.end(); }
  });

  const newSession = async (actor = owner, workspaceId = WS) =>
    (await sessions.create(actor, { workspace_id: workspaceId, mode: "ASK", idempotency_key: key() }, workspaceId)).session.session_id;
  const rows = async (sessionId: string) =>
    (await database.query<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.session_briefs WHERE session_id = $1", [sessionId])).rows[0]!.n;

  it("applies migration 167: an append-only table with the target guard, SELECT/INSERT grants and the purpose-named constraints", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.session_briefs') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_session_briefs_target_guard') AS target_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_session_briefs_append_only_guard') AS append_only_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.session_briefs', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.session_briefs', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.session_briefs', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.session_briefs', 'DELETE') AS can_delete`);
    expect(shape.rows[0]).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    const named = await database.query<{ conname: string }>(`SELECT conname::text AS conname FROM pg_constraint
      WHERE conrelid = 'ai_native.session_briefs'::regclass AND conname = ANY($1::text[]) ORDER BY conname`,
    [["session_briefs_fields_not_blank_check", "session_briefs_seq_unique"]]);
    expect(named.rows.map((row) => row.conname)).toEqual(["session_briefs_fields_not_blank_check", "session_briefs_seq_unique"]);
  });

  it("the brief service saves, replays and reads revisions through the repository; a stale save is 409 with the current seq and writes nothing", async () => {
    const sessionId = await newSession();
    const idem = key("brief");
    const first = await briefs.save(owner, WS, sessionId, { expected_seq: 0, fields: FIELDS, idempotency_key: idem });
    expect(first).toMatchObject({ replayed: false, revision: { seq: 1, fields: FIELDS, author_user_id: owner.actorUserId } });
    expect(await briefs.save(owner, WS, sessionId, { expected_seq: 0, fields: FIELDS, idempotency_key: idem })).toMatchObject({ replayed: true, revision: first.revision });
    const stale = await refusal(briefs.save(owner, WS, sessionId, { expected_seq: 0, fields: { ...FIELDS, scope: "E2" }, idempotency_key: key("brief") }));
    expect([stale.code, stale.status, (stale as unknown as { details?: unknown }).details]).toEqual(["AI_NATIVE_BRIEF_REVISION_CONFLICT", 409, { current_brief_seq: 1 }]);
    const cleared = { question: null, data: null, keep_unchanged: null, scope: FIELDS.scope };
    await briefs.save(owner, WS, sessionId, { expected_seq: 1, fields: cleared, idempotency_key: key("brief") });
    const read = await briefs.read(owner, WS, sessionId);
    expect(read.body).toMatchObject({ seq: 2, head: { seq: 2, fields: cleared } });
    expect(read.body.history.map((row) => row.seq)).toEqual([2, 1]);
    expect(read.body.history[1]).toEqual(first.revision);
    expect(await rows(sessionId)).toBe("2");
    expect(await refusal(briefs.read(member, WS, sessionId))).toMatchObject({ status: 404 });
    expect(await refusal(briefs.save(member, WS, sessionId, { expected_seq: 2, fields: FIELDS, idempotency_key: key("brief") }))).toMatchObject({ status: 404 });
    expect(await rows(sessionId)).toBe("2");
  });

  it("the guard refuses a seq gap, an author who does not own the session and another workspace (23514); a blank field 23514; rows are append-only (55000)", async () => {
    const sessionId = await newSession();
    const row = (over: Record<string, unknown> = {}) => ({ brief_revision_id: newAiNativeId("sbr"), workspace_id: WS, session_id: sessionId, seq: 1, question: "q", data: null,
      keep_unchanged: null, scope: null, author_user_id: owner.actorUserId, created_at_utc_ms: clock.now(), ...over });
    const insert = (values: ReturnType<typeof row>) => database.query(
      `INSERT INTO ai_native.session_briefs (brief_revision_id, workspace_id, session_id, seq, question, data, keep_unchanged, scope, author_user_id, created_at_utc_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [values.brief_revision_id, values.workspace_id, values.session_id, values.seq, values.question, values.data, values.keep_unchanged, values.scope, values.author_user_id,
        values.created_at_utc_ms]);
    expect(await sqlState(insert(row({ seq: 2 })))).toBe("23514");
    expect(await sqlState(insert(row({ author_user_id: member.actorUserId })))).toBe("23514");
    expect(await sqlState(insert(row({ workspace_id: WS_OTHER })))).toBe("23514");
    expect(await sqlState(insert(row({ question: "   " })))).toBe("23514");
    await insert(row());
    expect(await sqlState(insert(row()))).toBe("23514");
    expect(await sqlState(insert(row({ seq: 1, brief_revision_id: newAiNativeId("sbr") })))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.session_briefs SET question = 'changed' WHERE session_id = $1", [sessionId]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.session_briefs WHERE session_id = $1", [sessionId]))).toBe("55000");
    expect(await rows(sessionId)).toBe("1");
  });

  it("Q1-OBS-3: memberSince is the start of the current membership (joined_at) and null for a non-member", async () => {
    const joined = (await database.query<{ ms: string }>(
      "SELECT (EXTRACT(EPOCH FROM joined_at) * 1000)::bigint::text AS ms FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [WS, member.actorUserId])).rows[0]!.ms;
    const since = await experimentsRepository.withActor({ actorUserId: owner.actorUserId, workspaceId: WS }, "read", async (tx) => ({
      member: await tx.memberSince?.(WS, member.actorUserId),
      outsider: await tx.memberSince?.(WS, outsider.actorUserId),
    }));
    expect(since).toEqual({ member: Number(joined), outsider: null });
  });
});
