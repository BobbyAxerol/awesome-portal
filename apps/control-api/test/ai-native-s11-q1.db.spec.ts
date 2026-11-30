/**
 * S11-Q1 · CA-09 / CA-18 on a disposable PostgreSQL database (one database for
 * this file): the evaluation scope switch and the branch writes go through the
 * repositories (migration 161) and stay the session owner's only; a parent's
 * later switch never reaches an existing CAUSAL child; a refused write leaves
 * `ai_native.evaluation_scopes`, `ai_native.branches` and the audit rows as
 * they were.
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac; the lead runs
 * it on the server test DB). Written for PostgreSQL: casts `::text`, the app
 * pool from `buildPool` (finite connection timeout), the admin pool with its
 * own timeout.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeBranchesService } from "../src/ai-native/branches/branches.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { buildPool } from "../src/db/pool";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11q1_${randomUUID().replaceAll("-", "")}`;
const WS = "ws_s11q1_db_a";
const WS_OTHER = "ws_s11q1_db_b";
let keySeq = 0;
const key = (prefix = "s11q1-db") => `${prefix}-${String(++keySeq).padStart(6, "0")}`;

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

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_BRANCHES: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8 };

describe.skipIf(!baseUrl)("AI Native S11-Q1 · CA-09 / CA-18 scope and branch ACL on disposable PostgreSQL", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let branches: AiNativeBranchesService;
  const clock = new StepClock();
  const owner = { actorUserId: "usr_s11q1_db_owner" };
  const member = { actorUserId: "usr_s11q1_db_member" };
  const outsider = { actorUserId: "usr_s11q1_db_outsider" };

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
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER'), ($4, $5, 'OWNER'), ($4, $2, 'MEMBER')",
      [WS, owner.actorUserId, member.actorUserId, WS_OTHER, outsider.actorUserId]);
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    const contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    branches = new AiNativeBranchesService(contextRepository, clock, config as never);
  });

  afterAll(async () => {
    await database?.end();
    const pool = admin();
    try { await pool.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await pool.end(); }
  });

  const newSession = async (actor = owner) => (await sessions.create(actor, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS)).session.session_id;
  /** One finished CHAT task with a USER and an AGENT turn. */
  const settle = (sessionId: string) => sessionRepository.withSystem(async (tx) => {
    const context = (await tx.getContext(sessionId, 1))!;
    const at = clock.t - 500_000;
    const taskId = newAiNativeId("tsk");
    await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
      binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [] },
      created_by: owner.actorUserId, created_at: at, updated_at: at, stopped_at: null });
    for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
      const turnId = newAiNativeId("trn");
      await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
        text: `${role} turn`, context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
    }
  });
  const counts = async (sessionIds: string[]) => (await database.query<{ scopes: string; branches: string; audit: string }>(`
    SELECT
      (SELECT count(*)::text FROM ai_native.evaluation_scopes WHERE session_id = ANY($1::text[])) AS scopes,
      (SELECT count(*)::text FROM ai_native.branches WHERE parent_session_id = ANY($1::text[]) OR child_session_id = ANY($1::text[])) AS branches,
      (SELECT count(*)::text FROM ai_native.audit_log WHERE operation_id IN ('aiNativeSessionBranchCreateV1', 'aiNativeEvaluationScopeSwitchV1')) AS audit`,
  [sessionIds])).rows[0];

  it("CA-09 a parent's later switch never reaches the CAUSAL child that existed before it (rows on PostgreSQL)", async () => {
    const parent = await newSession();
    await settle(parent);
    const { child_session: child } = await branches.create(owner, WS, parent, { idempotency_key: key("br") });
    await branches.switchRetrospective(owner, WS, parent, { expected_seq: 0, reason: "full tape", idempotency_key: key("sw") });
    expect(await branches.effectiveScope({ ...owner, workspaceId: WS }, parent)).toMatchObject({ mode: "RETROSPECTIVE", seq: 1 });
    expect((await branches.scope(owner, WS, child.session_id)).body).toMatchObject({ mode: "CAUSAL", seq: 0, history: [] });
    const rows = await database.query<{ session_id: string; mode: string; seq: string }>(
      "SELECT session_id::text, mode::text, seq::text FROM ai_native.evaluation_scopes WHERE session_id = ANY($1::text[]) ORDER BY session_id, seq",
      [[parent, child.session_id]]);
    expect(rows.rows).toEqual([{ session_id: parent, mode: "RETROSPECTIVE", seq: "1" }]);
  });

  it("CA-18 a member, an outsider and the owner naming the wrong workspace are refused with the neutral 404; no scope, branch or audit row is written", async () => {
    const parent = await newSession();
    await settle(parent);
    const before = await counts([parent]);
    // S11 wave 5 (lead): thunks run one at a time; promises created up front rejected before their await (4 unhandled rejections, vitest exit 1).
    const attempts: Array<() => Promise<unknown>> = [
      () => branches.switchRetrospective(member, WS, parent, { expected_seq: 0, reason: "not mine", idempotency_key: key("sw") }),
      () => branches.create(member, WS, parent, { idempotency_key: key("br") }),
      () => branches.list(member, WS, parent),
      () => branches.scope(outsider, WS_OTHER, parent),
      () => branches.switchRetrospective(outsider, WS_OTHER, parent, { expected_seq: 0, reason: "other workspace", idempotency_key: key("sw") }),
      () => branches.switchRetrospective(owner, WS_OTHER, parent, { expected_seq: 0, reason: "wrong workspace", idempotency_key: key("sw") }),
      () => branches.create(owner, WS_OTHER, parent, { idempotency_key: key("br") }),
    ];
    for (const [index, attempt] of attempts.entries()) expect((await refusal(attempt())).status, `attempt ${index}`).toBe(404);
    expect(await counts([parent])).toEqual(before);
    expect(await branches.effectiveScope({ ...owner, workspaceId: WS }, parent)).toMatchObject({ mode: "CAUSAL" });
  });
});
