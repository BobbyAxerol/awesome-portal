/**
 * A3-E · migrations 195 / 196 on a disposable PostgreSQL (`TEST_DATABASE_URL`,
 * skipped without it).
 *
 * Proves: the attempt and START binding columns and the analysis budget
 * columns exist with their shape CHECKs (a session binding is refused on a
 * START, a grant on an attempt, a STOP row carries none, ref and basis come
 * together); the runtime role may insert and read them but never update
 * them; a real send through the PostgreSQL session repository persists the
 * session binding and reads it back strict; the facts reader reads a real
 * `auth_sessions` row read-only (no last-seen touch) and follows a logout and
 * a generation bump; and the gateway on the real store cancels the turn after
 * a logout with nothing sent to the provider.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  PortalAuthorityFactsReader,
  authorityRefusal,
  parseAuthorityBinding,
  sessionBindingOf,
} from "../src/ai-native/authority/session-authority";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3e_${randomUUID().replaceAll("-", "")}`;
const USER = "usr_a3e_db";
const WS = "ws_a3e_db";
const SESSION_ID = "ses_a3edbsessionaaaaaaaa";

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

async function sqlState(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "UNKNOWN";
  }
}

describe.skipIf(!baseUrl)("A3-E · authority binding and budget ref on PostgreSQL", () => {
  let database: Pool;
  let sessions: AiNativeSessionRepository;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [USER]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [WS, USER]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [WS, USER]);
    await database.query(`INSERT INTO auth_sessions (session_id, session_token_hash, user_id, state, csrf_secret_hash, session_version, idle_expires_at, absolute_expires_at, last_seen_at)
      VALUES ($1, $2, $3, 'ACTIVE', 'csrf-hash', (SELECT session_version FROM portal_users WHERE user_id = $3), now() + interval '30 minutes', now() + interval '8 hours', now() - interval '1 minute')`,
      [SESSION_ID, `hash-${randomUUID()}`, USER]);
    sessions = new AiNativeSessionRepository(database);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  const generation = async () => Number((await database.query<{ v: number }>("SELECT session_version AS v FROM portal_users WHERE user_id = $1", [USER])).rows[0]!.v);
  const authority = async () => ({ portalSessionId: SESSION_ID, userGeneration: await generation(), absoluteExpiresAtUtcMs: Date.now() + 8 * 3_600_000 });

  it("migration 195 / 196: columns, shape CHECKs, insert-only for the runtime role", async () => {
    const columns = (await database.query<{ table_name: string; column_name: string }>(`SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'ai_native' AND column_name IN ('authority_binding', 'budget_ref', 'budget_basis') ORDER BY 1, 2`)).rows;
    expect(columns.map((row) => `${row.table_name}.${row.column_name}`)).toEqual([
      "analyses.budget_basis", "analyses.budget_ref", "batch_continuations.authority_binding", "turn_attempts.authority_binding"]);
    const update = (await database.query<{ table_name: string; column_name: string }>(`SELECT table_name, column_name FROM information_schema.column_privileges
      WHERE grantee = 'portal_research_runtime' AND privilege_type = 'UPDATE' AND column_name IN ('authority_binding', 'budget_ref', 'budget_basis')`)).rows;
    expect(update).toEqual([]);
    const insert = (await database.query<{ n: string }>(`SELECT count(*)::text AS n FROM information_schema.column_privileges
      WHERE grantee = 'portal_research_runtime' AND privilege_type = 'INSERT' AND column_name IN ('authority_binding', 'budget_ref', 'budget_basis')`)).rows[0]!.n;
    expect(Number(insert)).toBe(4);
    const checks = (await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE conname IN
      ('turn_attempts_authority_binding_shape_check', 'batch_continuations_authority_binding_shape_check', 'batch_continuations_authority_binding_start_check',
       'analyses_budget_ref_shape_check', 'analyses_budget_basis_shape_check', 'analyses_budget_pinned_together_check') ORDER BY 1`)).rows.map((row) => row.conname);
    expect(checks).toHaveLength(6);
    // A grant on an attempt is refused by its CHECK (the attempt id never exists, so only the CHECK can answer first).
    expect(await sqlState(database.query(`INSERT INTO ai_native.turn_attempts (attempt_id, turn_id, ordinal, request_key, status, bridge_last_sequence, authority_binding)
      VALUES ('att_aaaaaaaaaaaaaaaaaaaa', 'trn_missing', 1, 'k', 'PENDING', 0, '{"schema_version":"ai_native.authority_binding.v1","kind":"DURABLE_GRANT"}')`))).toBe("23514");
    expect(await sqlState(database.query(`INSERT INTO ai_native.analyses (analysis_id, budget_ref) VALUES ('an_aaaaaaaaaaaaaaaaaaaa', 'abud:v1:zz')`))).not.toBeNull();
  });

  it("a real send persists the session binding on the attempt; the runtime role cannot rewrite it; it reads back strict", async () => {
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const gateway = new AgentGateway(sessions, new FixtureBridge({ transcripts: {} }), fanout, clock, new AiNativeToolExecutor(null), null, null,
      new PortalAuthorityFactsReader(database));
    const worker = new AiNativeTurnWorker(sessions, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    // The send's own kick is held so the logout below lands before the worker claims the row (drained by hand).
    const messages = new AiNativeMessageService(sessions, fanout, clock, gateway, { kick: () => undefined } as never, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" } as never);
    const sessionService = new AiNativeSessionService(sessions, fanout, clock);
    const actor = { actorUserId: USER, authority: await authority() };
    const created = await sessionService.create(actor, { workspace_id: WS, mode: "ASK", idempotency_key: `create-${randomUUID().slice(0, 8)}` }, WS);
    const sessionId = created.session.session_id;
    const revision = (await sessionService.snapshot(actor, sessionId, null)).body.context.revision;
    const sent = await messages.send(actor, sessionId, { client_message_id: `m-${randomUUID().slice(0, 8)}`, idempotency_key: `send-${randomUUID().slice(0, 8)}`,
      text: "hello", mode: "ASK", context_revision: revision });
    const row = (await database.query("SELECT authority_binding FROM ai_native.turn_attempts WHERE attempt_id = $1", [sent.attempt.attempt_id])).rows[0];
    expect(parseAuthorityBinding(row.authority_binding)).toMatchObject({ kind: "PORTAL_SESSION", portal_session_id: SESSION_ID, scopes: ["TOOL", "EGRESS"] });
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE portal_research_runtime");
      expect(await sqlState(client.query("UPDATE ai_native.turn_attempts SET authority_binding = NULL WHERE attempt_id = $1", [sent.attempt.attempt_id]))).toBe("42501");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }

    // Logout before the worker picks it up: the turn is cancelled by policy on the real store, nothing reaches the provider.
    await database.query("UPDATE auth_sessions SET state = 'REVOKED', revoked_at = now(), revoke_reason = 'logout' WHERE session_id = $1", [SESSION_ID]);
    try {
      await worker.drain();
      const attempt = (await database.query("SELECT status, terminal_reason FROM ai_native.turn_attempts WHERE attempt_id = $1", [sent.attempt.attempt_id])).rows[0];
      expect(attempt).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
      const task = (await database.query("SELECT state, state_reason FROM ai_native.tasks WHERE task_id = $1", [sent.task.task_id])).rows[0];
      expect(task).toMatchObject({ state: "STOPPED", state_reason: "PORTAL_SESSION_ENDED" });
    } finally {
      await database.query("UPDATE auth_sessions SET state = 'ACTIVE', revoked_at = NULL, revoke_reason = NULL WHERE session_id = $1", [SESSION_ID]);
    }
  });

  it("the facts reader is read-only on auth_sessions and follows a logout and an account generation bump", async () => {
    const reader = new PortalAuthorityFactsReader(database);
    const binding = sessionBindingOf(await authority(), USER, WS, Date.now())!;
    const seenBefore = (await database.query("SELECT last_seen_at, idle_expires_at FROM auth_sessions WHERE session_id = $1", [SESSION_ID])).rows[0];
    expect(authorityRefusal(binding, await reader.facts(binding), "TOOL", Date.now())).toBeNull();
    const seenAfter = (await database.query("SELECT last_seen_at, idle_expires_at FROM auth_sessions WHERE session_id = $1", [SESSION_ID])).rows[0];
    expect(seenAfter).toEqual(seenBefore);
    await database.query("UPDATE auth_sessions SET state = 'REVOKED', revoked_at = now(), revoke_reason = 'logout' WHERE session_id = $1", [SESSION_ID]);
    expect(authorityRefusal(binding, await reader.facts(binding), "TOOL", Date.now())).toBe("PORTAL_SESSION_ENDED");
    await database.query("UPDATE auth_sessions SET state = 'ACTIVE', revoked_at = NULL, revoke_reason = NULL WHERE session_id = $1", [SESSION_ID]);
    await database.query("UPDATE portal_users SET session_version = session_version + 1 WHERE user_id = $1", [USER]);
    expect(authorityRefusal(binding, await reader.facts(binding), "TOOL", Date.now())).toBe("ACTOR_GENERATION_CHANGED");
    expect((await reader.facts({ ...binding, portal_session_id: "ses_a3eunknownaaaaaaaaaa" })).session).toBeNull();
  });
});
