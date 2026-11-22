/**
 * AI Native ANX-01 PostgreSQL proof on a disposable database (migration 145).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the migration applies
 * with append-only guards and least-privilege grants, event sequences stay
 * gapless under concurrent appends, a message replay is idempotent, the
 * user turn is persisted as `turn.accepted` (DX-29), a failed turn retries as
 * attempt 2 of the same agent turn (DX-30), and user A cannot read user B's
 * session (HF-V1-14).
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import type { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_${randomUUID().replaceAll("-", "")}`;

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

describe.skipIf(!baseUrl)("AI Native ANX-01 · disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let messages: AiNativeMessageService;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 10 });
    await seedUser(database, "usr_ai_a", "ws_ai_a");
    await seedUser(database, "usr_ai_b", "ws_ai_b");
    repository = new AiNativeSessionRepository(database);
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    sessions = new AiNativeSessionService(repository, fanout, clock);
    const worker = { kick: () => undefined } as unknown as AiNativeTurnWorker;
    const gateway = { stop: async () => undefined } as unknown as AgentGateway;
    messages = new AiNativeMessageService(repository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" });
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 145 with append-only guards and least-privilege runtime grants", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.sessions') IS NOT NULL AS sessions,
        to_regclass('ai_native.events') IS NOT NULL AS events,
        to_regclass('ai_native.usage_receipts') IS NOT NULL AS usage,
        to_regclass('ai_native.command_receipts') IS NOT NULL AS receipts,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_events_append_only_guard') AS events_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_usage_receipts_append_only_guard') AS usage_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.events', 'INSERT') AS events_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.events', 'UPDATE') AS events_update,
        has_table_privilege('portal_research_runtime', 'ai_native.events', 'DELETE') AS events_delete,
        has_table_privilege('portal_research_runtime', 'ai_native.sessions', 'DELETE') AS sessions_delete,
        has_column_privilege('portal_research_runtime', 'ai_native.tasks', 'state', 'UPDATE') AS task_state_update,
        has_column_privilege('portal_research_runtime', 'ai_native.tasks', 'binding', 'UPDATE') AS task_binding_update
    `);
    expect(shape.rows[0]).toEqual({
      sessions: true, events: true, usage: true, receipts: true, events_guard: true, usage_guard: true,
      events_insert: true, events_update: false, events_delete: false, sessions_delete: false,
      task_state_update: true, task_binding_update: false,
    });
  });

  it("keeps the event sequence gapless under concurrent appends and refuses UPDATE / DELETE on events", async () => {
    const { session } = await sessions.create({ actorUserId: "usr_ai_a" }, { workspace_id: "ws_ai_a", mode: "ASK", idempotency_key: "create-gapless-0001" }, "ws_ai_a");
    await Promise.all(Array.from({ length: 24 }, (_, index) => repository.withSystem((tx) => tx.appendEvents(session.session_id, [{
      task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
      payload: { snapshot_revision: index + 1, reason_code: "TEST_CONCURRENT_APPEND" },
    }], Date.now()))));
    const rows = await database.query<{ sequence: string }>("SELECT sequence FROM ai_native.events WHERE session_id = $1 ORDER BY sequence", [session.session_id]);
    expect(rows.rows.map((row) => Number(row.sequence))).toEqual(Array.from({ length: 24 }, (_, index) => index + 1));
    await expect(database.query("UPDATE ai_native.events SET type = 'context.updated' WHERE session_id = $1", [session.session_id]))
      .rejects.toMatchObject({ code: "55000" });
    await expect(database.query("DELETE FROM ai_native.events WHERE session_id = $1", [session.session_id]))
      .rejects.toMatchObject({ code: "55000" });
  });

  it("refuses UPDATE / DELETE on usage receipts", async () => {
    await expect(database.query("UPDATE ai_native.usage_receipts SET output_tokens = 0")).resolves.toBeDefined();
    const { session } = await sessions.create({ actorUserId: "usr_ai_a" }, { workspace_id: "ws_ai_a", mode: "ASK", idempotency_key: "create-usage-0001" }, "ws_ai_a");
    const receipt = await messages.send({ actorUserId: "usr_ai_a" }, session.session_id, {
      client_message_id: "msg-usage-0001", idempotency_key: "send-usage-0001", text: "hello", mode: "ASK", context_revision: 1,
    });
    await repository.withSystem((tx) => tx.insertUsageReceipt({
      usage_id: "usg_aaaaaaaaaaaaaaaaaaaa", attempt_id: receipt.attempt.attempt_id, provider_request_ref: "preq_1", receipt_ref: "rcpt_1",
      usage_revision: 1, cumulative: true, final: true, ordinary_input_tokens: 10, cache_read_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 2, availability: "REPORTED", pricing_ref: null, raw_ref: null, created_at: Date.now(),
    }));
    const again = await repository.withSystem((tx) => tx.insertUsageReceipt({
      usage_id: "usg_bbbbbbbbbbbbbbbbbbbb", attempt_id: receipt.attempt.attempt_id, provider_request_ref: "preq_1", receipt_ref: "rcpt_1",
      usage_revision: 1, cumulative: true, final: true, ordinary_input_tokens: 10, cache_read_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 2, availability: "REPORTED", pricing_ref: null, raw_ref: null, created_at: Date.now(),
    }));
    expect(again).toBe(false);
    await expect(database.query("UPDATE ai_native.usage_receipts SET output_tokens = 0")).rejects.toMatchObject({ code: "55000" });
    await expect(database.query("DELETE FROM ai_native.usage_receipts")).rejects.toMatchObject({ code: "55000" });
  });

  it("replays an identical message send without a second task, turn or outbox row", async () => {
    const { session } = await sessions.create({ actorUserId: "usr_ai_a" }, { workspace_id: "ws_ai_a", mode: "ASK", idempotency_key: "create-replay-0001" }, "ws_ai_a");
    const request = { client_message_id: "msg-replay-0001", idempotency_key: "send-replay-0001", text: "hello", mode: "ASK" as const, context_revision: 1 };
    const first = await messages.send({ actorUserId: "usr_ai_a" }, session.session_id, request);
    const replay = await messages.send({ actorUserId: "usr_ai_a" }, session.session_id, request);
    expect(replay).toEqual({ ...first, replayed: true });
    const counts = await database.query<{ tasks: string; turns: string; outbox: string }>(`
      SELECT (SELECT count(*) FROM ai_native.tasks WHERE session_id = $1) AS tasks,
             (SELECT count(*) FROM ai_native.turns WHERE session_id = $1) AS turns,
             (SELECT count(*) FROM ai_native.outbox WHERE session_id = $1) AS outbox`, [session.session_id]);
    expect(counts.rows[0]).toEqual({ tasks: "1", turns: "2", outbox: "1" });
  });

  it("persists the user turn as turn.accepted and retries a failed turn as attempt 2 of the same agent turn", async () => {
    const actor = { actorUserId: "usr_ai_a" };
    const { session } = await sessions.create(actor, { mode: "ASK", idempotency_key: "create-retry-0001" }, "ws_ai_a");
    expect(session.workspace_id).toBe("ws_ai_a");
    const sent = await messages.send(actor, session.session_id, {
      client_message_id: "msg-retry-0001", idempotency_key: "send-retry-0001", text: "why is the gate late?", mode: "ASK", context_revision: 1,
    });
    const accepted = await database.query<{ type: string; turn_id: string; payload: { text: string } }>(
      "SELECT type, turn_id, payload FROM ai_native.events WHERE session_id = $1 ORDER BY sequence LIMIT 1", [session.session_id]);
    expect(accepted.rows[0]).toMatchObject({ type: "turn.accepted", turn_id: sent.turn.turn_id, payload: { text: "why is the gate late?" } });
    await repository.withSystem(async (tx) => {
      await tx.updateAttempt(sent.attempt.attempt_id, { status: "FAILED", terminal_reason: "PROVIDER_UNAVAILABLE", ended_at: Date.now() });
      // A recoverable failure parks the task in WAITING_INPUT with the bare code (DX-47); Retry is accepted from there (DX-54).
      await tx.updateTask(sent.task.task_id, { state: "WAITING_INPUT", state_reason: "PROVIDER_UNAVAILABLE", updated_at: Date.now() });
    });
    const retried = await messages.retry(actor, sent.attempt.turn_id, { idempotency_key: "retry-0001-key" });
    expect(retried.turn.turn_id).toBe(sent.turn.turn_id);
    expect(retried.attempt).toMatchObject({ turn_id: sent.attempt.turn_id, ordinal: 2, status: "PENDING", prefix_fingerprint: sent.attempt.prefix_fingerprint });
    expect(retried.task.state).toBe("RUNNING");
    await expect(messages.retry(actor, sent.attempt.turn_id, { idempotency_key: "retry-0002-key" }))
      .rejects.toMatchObject({ status: 409, code: "AI_NATIVE_TURN_NOT_RETRYABLE" });
    expect(await messages.retry(actor, sent.attempt.turn_id, { idempotency_key: "retry-0001-key" })).toEqual({ ...retried, replayed: true });
  });

  it("never lets user B read user A's session (HF-V1-14)", async () => {
    const { session } = await sessions.create({ actorUserId: "usr_ai_a" }, { workspace_id: "ws_ai_a", mode: "ASK", idempotency_key: "create-isolation-0001" }, "ws_ai_a");
    const read = await sessions.snapshot({ actorUserId: "usr_ai_a" }, session.session_id, null);
    expect(read.body.session_id).toBe(session.session_id);
    const refused = await sessions.snapshot({ actorUserId: "usr_ai_b" }, session.session_id, null).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AiNativeError);
    expect(refused).toMatchObject({ status: 404, code: "AI_NATIVE_SESSION_NOT_FOUND" });
    const listed = await sessions.list({ actorUserId: "usr_ai_b" }, "ws_ai_b", { limit: 50 });
    expect(listed.items.map((item) => item.session_id)).not.toContain(session.session_id);
    await expect(sessions.list({ actorUserId: "usr_ai_b" }, "ws_ai_a", { limit: 50 })).rejects.toMatchObject({ status: 404 });
  });
});
