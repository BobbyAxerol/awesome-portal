/**
 * S11-C2 · migration 164 and the provider boundary on a disposable
 * PostgreSQL database (the server lane of the conformance suite).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 164 applies
 * one append-only table (`provider_cache_invalidations`) with its named
 * attempt-shape CHECK, its actor index and SELECT/INSERT runtime grants; the
 * id and reason CHECKs and the attempt shape refuse bad rows (23514);
 * updates and deletes are refused (55000); through the repositories, with
 * the provider test adapter registered in the adapter slot: an AUTH_REVOKED
 * appends one invalidation row and a second capability instance on the same
 * database reads again before its TTL (F11-07, BR-100); a membership removed
 * mid-stream refuses the next tool, cancels the model turn by policy, submits
 * nothing and appends a MEMBERSHIP_REVOKED row (F11-04, BR-104); a provider
 * failure after a committed tool result is retried by reusing the receipt,
 * never re-running the tool (A: §5.4).
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { providerBridge } from "../src/ai-native/ai-native.module";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import type { AgentBridgePort } from "../src/ai-native/bridge/contract";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { ProviderTestAdapter, type Script, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { AiNativeProviderGateway } from "../src/ai-native/provider/gateway-hooks";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ControlApiConfig } from "../src/config";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11c2_${randomUUID().replaceAll("-", "")}`;
const WS = "ws_s11c2_db_a";
let keySeq = 0;
const key = (prefix = "s11c2-db") => `${prefix}-${String(++keySeq).padStart(6, "0")}`;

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

const started: ScriptItem = { event: "turn.started", payload: {} };
const text = (value: string): ScriptItem => ({ event: "text.delta", payload: { block_index: 0, text: value } });
const tool = (id: string): ScriptItem => ({ event: "tool.call.completed", payload: { tool_call_id: id, name: "research.read_session_context", arguments: {}, arguments_complete: true } });
const completed = (reason: string, pending: string[] = []): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: reason, pending_tool_call_ids: pending, pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});
const failed = (code: string, action: string, retryable: boolean, sideEffect = "NONE_DISPATCHED"): ScriptItem => ({
  event: "turn.failed", payload: { error: { schema_version: "ai_native.agent_bridge.error.v1", code, retryable, consumer_action: action, side_effect_state: sideEffect,
    auto_fallback: false, retry_after_seconds: null, message_safe: `scripted ${code}` } },
});

describe.skipIf(!baseUrl)("AI Native S11-C2 · migration 164 and the provider boundary on disposable PostgreSQL", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let providerRepository: AiNativeProviderRepository;
  const clock = new StepClock();
  const a = { actorUserId: "usr_s11c2_db_a" };
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false",
    AI_NATIVE_EGRESS_POLICY: "", AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000, AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000,
  } as unknown as ControlApiConfig;

  /** The provider path as the module binds it, on the repositories, with the test adapter in the adapter slot. */
  function wire(script: Script, options: { onMarker?: (name: string) => Promise<void> } = {}) {
    const adapter = new ProviderTestAdapter(script, { onMarker: options.onMarker });
    const bridge: AgentBridgePort = providerBridge(config, adapter, new UnavailableBridge());
    const fanout = new AiNativeEventsFanout();
    const actorContexts = new AiNativeActorContextService(providerRepository);
    const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, config, providerRepository);
    const hooks = new AiNativeProviderGateway(capabilities, providerRepository, clock);
    const gateway = new AgentGateway(sessionRepository, bridge, fanout, clock, new AiNativeToolExecutor(null), hooks, config);
    const worker = new AiNativeTurnWorker(sessionRepository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    const sessions = new AiNativeSessionService(sessionRepository, fanout, clock);
    const messages = new AiNativeMessageService(sessionRepository, fanout, clock, gateway, worker, config);
    const send = async (text_: string) => {
      const session = (await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session;
      const sent = await messages.send(a, session.session_id, { client_message_id: key("msg"), idempotency_key: key("send"), text: text_, mode: "ASK", context_revision: 1 });
      await worker.drain();
      return { session, sent };
    };
    return { adapter, bridge, actorContexts, capabilities, messages, worker, send };
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [a.actorUserId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [WS, a.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [WS, a.actorUserId]);
    sessionRepository = new AiNativeSessionRepository(database);
    providerRepository = new AiNativeProviderRepository(database, sessionRepository);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 164: one append-only table, its named shape CHECK, its actor index and SELECT/INSERT grants", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.provider_cache_invalidations') IS NOT NULL AS present,
        to_regclass('ai_native.ai_native_provider_cache_invalidations_actor_idx') IS NOT NULL AS actor_index,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_provider_cache_invalidations_append_only_guard') AS append_only_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.provider_cache_invalidations', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.provider_cache_invalidations', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.provider_cache_invalidations', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.provider_cache_invalidations', 'DELETE') AS can_delete
    `);
    expect(shape.rows[0]).toEqual({ present: true, actor_index: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    const named = await database.query<{ conname: string; contype: string }>(`SELECT conname::text AS conname, contype::text AS contype FROM pg_constraint
      WHERE connamespace = 'ai_native'::regnamespace AND conrelid = 'ai_native.provider_cache_invalidations'::regclass AND contype = 'c' ORDER BY conname`);
    expect(named.rows.map((row) => row.conname)).toContain("provider_cache_invalidations_attempt_shape_check");
  });

  it("refuses a bad id, an unknown reason and an attempt without its session (23514); rows are append-only (55000)", async () => {
    const insert = (row: { id?: string; reason?: string; session?: string | null; attempt?: string | null }) => database.query(
      `INSERT INTO ai_native.provider_cache_invalidations (invalidation_id, workspace_id, actor_user_id, reason, session_id, attempt_id, created_at_utc_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [row.id ?? newAiNativeId("pci"), WS, a.actorUserId, row.reason ?? "AUTH_REVOKED", row.session ?? null, row.attempt ?? null, clock.now()]);
    expect(await sqlState(insert({ id: "pci_bad" }))).toBe("23514");
    expect(await sqlState(insert({ reason: "LOGOUT" }))).toBe("23514");
    const { sent, session } = await wire(() => [started, text("x"), completed("END_TURN")]).send("seed");
    expect(await sqlState(insert({ attempt: sent.attempt.attempt_id }))).toBe("23514");
    const id = newAiNativeId("pci");
    await insert({ id, session: session.session_id, attempt: sent.attempt.attempt_id });
    expect(await sqlState(database.query("UPDATE ai_native.provider_cache_invalidations SET reason = 'IDENTITY_CHANGED' WHERE invalidation_id = $1", [id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.provider_cache_invalidations WHERE invalidation_id = $1", [id]))).toBe("55000");
  });

  it("AUTH_REVOKED appends one invalidation row; a second capability instance on the same database reads again before its TTL", async () => {
    const first = wire(() => [started, failed("AUTH_REVOKED", "RECONNECT_CONNECTION", false)]);
    const second = wire(() => []);
    await second.capabilities.read(WS, a.actorUserId);
    await second.capabilities.read(WS, a.actorUserId);
    expect(second.adapter.capabilityQueries).toHaveLength(1);
    const before = (await database.query<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.provider_cache_invalidations WHERE reason = 'AUTH_REVOKED'")).rows[0].n;
    const { sent } = await first.send("hello");
    const after = (await database.query<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.provider_cache_invalidations WHERE reason = 'AUTH_REVOKED'")).rows[0].n;
    expect(Number(after) - Number(before)).toBe(1);
    const row = await database.query<{ attempt_id: string }>(`SELECT attempt_id FROM ai_native.provider_cache_invalidations WHERE reason = 'AUTH_REVOKED'
      ORDER BY created_at_utc_ms DESC LIMIT 1`);
    expect(row.rows[0].attempt_id).toBe(sent.attempt.attempt_id);
    await second.capabilities.read(WS, a.actorUserId);
    expect(second.adapter.capabilityQueries).toHaveLength(2);
  });

  it("a membership removed mid-stream: the next tool is refused, the model turn is cancelled by policy, nothing submitted, a MEMBERSHIP_REVOKED row", async () => {
    const wired = wire(() => [started, text("a"), { marker: "revoke" }, tool("tc_db_rev_1"), completed("AWAITING_TOOL_RESULTS", ["tc_db_rev_1"])], {
      onMarker: async () => {
        await database.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [WS, a.actorUserId]);
      },
    });
    try {
      const { sent } = await wired.send("read the context");
      const tools = await database.query<{ payload: Record<string, unknown> }>(
        "SELECT payload FROM ai_native.events WHERE attempt_id = $1 AND type = 'tool.call.completed'", [sent.attempt.attempt_id]);
      expect(tools.rows.map((row) => [row.payload.outcome, row.payload.failure_code])).toEqual([["DENIED", "MEMBERSHIP_REVOKED"]]);
      const attempt = await database.query<{ status: string; terminal_reason: string }>("SELECT status, terminal_reason FROM ai_native.turn_attempts WHERE attempt_id = $1",
        [sent.attempt.attempt_id]);
      expect(attempt.rows[0]).toEqual({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
      expect(wired.adapter.submittedTools).toEqual([]);
      const rows = await database.query<{ n: string }>(`SELECT count(*)::text AS n FROM ai_native.provider_cache_invalidations
        WHERE reason = 'MEMBERSHIP_REVOKED' AND attempt_id = $1`, [sent.attempt.attempt_id]);
      expect(rows.rows[0].n).toBe("1");
    } finally {
      await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER') ON CONFLICT DO NOTHING", [WS, a.actorUserId]);
    }
  });

  it("a provider failure after a committed tool result: the retry reuses the receipt and never runs the tool again (A: §5.4)", async () => {
    const wired = wire((context) => (context.attemptIndex === 0
      ? [started, tool("tc_db_once_1"), completed("AWAITING_TOOL_RESULTS", ["tc_db_once_1"]), started, failed("PROVIDER_UNAVAILABLE", "NEW_ATTEMPT", true, "TOOL_RESULTS_COMMITTED")]
      : [started, tool("tc_db_once_1"), completed("AWAITING_TOOL_RESULTS", ["tc_db_once_1"]), started, text("done"), completed("END_TURN")]));
    const { sent } = await wired.send("read once");
    const retried = await wired.messages.retry(a, sent.attempt.turn_id, { idempotency_key: key("retry") });
    await wired.worker.drain();
    const results = await database.query<{ attempt_id: string; payload: { dispatched: boolean; reused_checkpoint_id?: string } }>(
      "SELECT attempt_id, payload FROM ai_native.checkpoints WHERE kind = 'TOOL_RESULT' AND tool_call_id = 'tc_db_once_1' ORDER BY created_at");
    expect(results.rows.map((row) => [row.attempt_id === sent.attempt.attempt_id ? "first" : row.attempt_id === retried.attempt.attempt_id ? "retry" : "other",
      row.payload.dispatched, typeof row.payload.reused_checkpoint_id])).toEqual([["first", true, "undefined"], ["retry", false, "string"]]);
    const attempt = await database.query<{ status: string }>("SELECT status FROM ai_native.turn_attempts WHERE attempt_id = $1", [retried.attempt.attempt_id]);
    expect(attempt.rows[0].status).toBe("COMPLETED");
  });
});
