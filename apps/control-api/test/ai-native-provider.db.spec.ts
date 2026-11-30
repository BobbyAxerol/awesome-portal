/**
 * S8-B1 · provider bindings, egress consents and revocations, session
 * provider preferences on a disposable PostgreSQL database (migration 155).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 155 applies
 * four append-only tables with target guards and SELECT/INSERT runtime
 * grants; the named table constraints exist (read from pg_constraint, never
 * guessed) and no table CHECK takes a `<table>_<column>_check` name; the
 * class vocabulary and consent-id shape CHECKs refuse bad rows (23514);
 * uniques hold (23505); the guards refuse a foreign target (23514); updates
 * and deletes are refused (55000); and the real services write one binding
 * per attempt before the bridge call, a consent with its receipt, a
 * revocation and a preference through the repository.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { providerBridge } from "../src/ai-native/ai-native.module";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { AiNativeProviderGateway } from "../src/ai-native/provider/gateway-hooks";
import { AiNativeProviderAxisService } from "../src/ai-native/provider/provider.axis";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeProviderService } from "../src/ai-native/provider/provider.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ControlApiConfig } from "../src/config";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_provider_${randomUUID().replaceAll("-", "")}`;
const NEW_TABLES = ["provider_attempt_bindings", "egress_consents", "egress_consent_revocations", "session_provider_preferences"] as const;
const TARGET_GUARDED = ["provider_attempt_bindings", "egress_consent_revocations", "session_provider_preferences"] as const;
const POLICY = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "TEST_ADAPTER" },
  classes: { CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "CONSENT_REQUIRED", AGGREGATE_METRICS: "CONSENT_REQUIRED" } }] });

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

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

describe.skipIf(!baseUrl)("AI Native S8-B1 · provider tables on disposable PostgreSQL (migration 155)", () => {
  let database: Pool;
  let sessions: AiNativeSessionService;
  let messages: AiNativeMessageService;
  let worker: AiNativeTurnWorker;
  let provider: AiNativeProviderService;
  let actorContexts: AiNativeActorContextService;
  const a = { actorUserId: "usr_provider_db_a" };
  const b = { actorUserId: "usr_provider_db_b" };
  const WS = "ws_provider_db_a";
  const WS_B = "ws_provider_db_b";
  let keySeq = 0;
  const key = () => `provider-db-key-${String(++keySeq).padStart(6, "0")}`;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    await seedUser(database, b.actorUserId, WS_B);
    const clock = new StepClock();
    const fanout = new AiNativeEventsFanout();
    const config = {
      FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true",
      AI_NATIVE_EGRESS_POLICY: POLICY, AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000, AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000,
    } as unknown as ControlApiConfig;
    const sessionRepository = new AiNativeSessionRepository(database);
    const providerRepository = new AiNativeProviderRepository(database, sessionRepository);
    const bridge = providerBridge(config, null, new FixtureBridge());
    actorContexts = new AiNativeActorContextService(providerRepository);
    const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, config);
    const hooks = new AiNativeProviderGateway(capabilities, providerRepository, clock);
    const gateway = new AgentGateway(sessionRepository, bridge, fanout, clock, new AiNativeToolExecutor(null), hooks);
    worker = new AiNativeTurnWorker(sessionRepository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    sessions = new AiNativeSessionService(sessionRepository, fanout, clock, undefined, null, null, null, null, null, null,
      new AiNativeProviderAxisService(providerRepository, capabilities));
    messages = new AiNativeMessageService(sessionRepository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
    provider = new AiNativeProviderService(sessionRepository, providerRepository, capabilities, fanout, clock);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 155: four append-only tables, three target guards, SELECT/INSERT grants, named constraints", async () => {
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
      expect(shape.rows[0], table).toEqual({ present: true, target_guard: (TARGET_GUARDED as readonly string[]).includes(table), append_only_guard: true,
        can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const named = await database.query<{ conname: string; contype: string }>(`SELECT conname, contype FROM pg_constraint
      WHERE connamespace = 'ai_native'::regnamespace AND conname IN ('provider_attempt_bindings_attempt_unique', 'provider_attempt_bindings_consents_shape_check',
        'egress_consents_idempotency_unique', 'egress_consents_classes_shape_check', 'egress_consent_revocations_consent_unique',
        'session_provider_preferences_idempotency_unique') ORDER BY conname`);
    expect(named.rows).toEqual([
      { conname: "egress_consent_revocations_consent_unique", contype: "u" },
      { conname: "egress_consents_classes_shape_check", contype: "c" },
      { conname: "egress_consents_idempotency_unique", contype: "u" },
      { conname: "provider_attempt_bindings_attempt_unique", contype: "u" },
      { conname: "provider_attempt_bindings_consents_shape_check", contype: "c" },
      { conname: "session_provider_preferences_idempotency_unique", contype: "u" },
    ]);
    // Inline column CHECKs keep PostgreSQL's `<table>_<column>_check` names; no table CHECK shadows one (S7 lesson).
    const checks = await database.query<{ conname: string; columns: number }>(`SELECT conname, coalesce(array_length(conkey, 1), 0) AS columns FROM pg_constraint
      WHERE contype = 'c' AND conrelid = ANY (ARRAY['ai_native.provider_attempt_bindings', 'ai_native.egress_consents', 'ai_native.egress_consent_revocations',
        'ai_native.session_provider_preferences']::regclass[])`);
    for (const row of checks.rows) {
      if (row.conname.endsWith("_shape_check")) continue;
      expect(row.columns, row.conname).toBe(1);
    }
    expect(checks.rows.find((row) => row.conname === "provider_attempt_bindings_runtime_label_check")).toBeDefined();
    const indexes = await database.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'ai_native' AND indexname LIKE 'ai_native_%provider%' OR indexname = 'ai_native_egress_consents_actor_idx' ORDER BY indexname");
    expect(indexes.rows.map((row) => row.indexname)).toEqual(expect.arrayContaining(["ai_native_egress_consents_actor_idx", "ai_native_provider_attempt_bindings_session_idx",
      "ai_native_session_provider_preferences_session_idx"]));
  });

  it("writes one binding per attempt before the bridge call, refuses before start without consent, then a consent lets the retry through", async () => {
    const { session } = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    const sent = await messages.send(a, session.session_id, { client_message_id: key(), idempotency_key: key(), text: "hello", mode: "ASK", context_revision: 1 });
    await worker.drain();
    const first = await database.query("SELECT binding_id, attempt_id, model_profile_ref, runtime_label, selection_source, consent_ids FROM ai_native.provider_attempt_bindings WHERE session_id = $1",
      [session.session_id]);
    expect(first.rows).toEqual([expect.objectContaining({ attempt_id: sent.attempt.attempt_id, model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER",
      selection_source: "ONLY_ADMITTED", consent_ids: [] })]);
    const failed = await database.query<{ payload: { code: string } }>("SELECT payload FROM ai_native.events WHERE session_id = $1 AND type = 'turn.failed'", [session.session_id]);
    expect(failed.rows.map((row) => row.payload.code)).toEqual(["EGRESS_CONSENT_REQUIRED"]);
    const snapshot = (await sessions.snapshot(a, session.session_id, null)).body;
    expect(snapshot.axes.provider).toMatchObject({ consent_missing_classes: ["WORKSPACE_REFERENCE"] });

    const consent = await provider.createConsent(a, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"], idempotency_key: key() });
    expect(consent).toMatchObject({ valid: true, replayed: false });
    await messages.retry(a, sent.attempt.turn_id, { idempotency_key: key() });
    await worker.drain();
    const bindings = await database.query<{ consent_ids: string[] }>("SELECT consent_ids FROM ai_native.provider_attempt_bindings WHERE session_id = $1 ORDER BY created_at_utc_ms",
      [session.session_id]);
    expect(bindings.rows.map((row) => row.consent_ids)).toEqual([[], [consent.consent_id]]);
    const statuses = await database.query<{ status: string }>(`SELECT a.status FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id
      WHERE t.session_id = $1 ORDER BY a.ordinal`, [session.session_id]);
    expect(statuses.rows.map((row) => row.status)).toEqual(["FAILED", "COMPLETED"]);
    const context = await actorContexts.resolve(first.rows[0].binding_id);
    expect(context).toMatchObject({ kind: "ATTEMPT", workspace_id: WS, actor_user_id: a.actorUserId, live: false });
    const receipt = await database.query("SELECT operation_id FROM ai_native.command_receipts WHERE workspace_id = $1 AND operation_id = 'aiNativeEgressConsentCreateV1'", [WS]);
    expect(receipt.rows).toHaveLength(1);
  });

  it("revokes once, keeps preferences append-only and refuses mutations (55000), duplicates (23505) and foreign targets (23514)", async () => {
    const { session } = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    const { session: foreign } = await sessions.create(b, { workspace_id: WS_B, mode: "ASK", idempotency_key: key() }, WS_B);
    const consent = await provider.createConsent(a, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["AGGREGATE_METRICS"], idempotency_key: key() });
    const revoked = await provider.revokeConsent(a, consent.consent_id, { reason: "done", idempotency_key: key() });
    expect(revoked).toMatchObject({ valid: false, revoked: { reason: "done" } });
    expect((await provider.revokeConsent(a, consent.consent_id, { idempotency_key: key() }).then(() => null, (error: unknown) => error)) as { code: string })
      .toMatchObject({ code: "EGRESS_CONSENT_ALREADY_REVOKED" });
    const preference = await provider.setPreference(a, session.session_id, { model_profile_ref: "profile_test_adapter_a", idempotency_key: key() });
    const now = Date.now();

    // 23505: a second revocation row for the same consent; a replayed consent key.
    expect(await sqlState(database.query(`INSERT INTO ai_native.egress_consent_revocations (revocation_id, consent_id, workspace_id, actor_user_id, reason, idempotency_key, at_utc_ms)
      VALUES ('egr_aaaaaaaaaaaaaaaaaaaa', $1, $2, $3, NULL, 'revoke-dup-0001', $4)`, [consent.consent_id, WS, a.actorUserId, now]))).toBe("23505");
    const stored = await database.query<{ idempotency_key: string }>("SELECT idempotency_key FROM ai_native.egress_consents WHERE consent_id = $1", [consent.consent_id]);
    expect(await sqlState(database.query(`INSERT INTO ai_native.egress_consents (consent_id, workspace_id, actor_user_id, model_profile_ref, classes, egress_policy_digest, idempotency_key, created_at_utc_ms)
      VALUES ('egc_aaaaaaaaaaaaaaaaaaaa', $1, $2, 'profile_test_adapter_a', '["SOURCE"]', $3, $4, $5)`, [WS, a.actorUserId, consent.egress_policy_digest, stored.rows[0].idempotency_key, now]))).toBe("23505");
    // 23514: an unknown class, an empty class list, a foreign revocation target, a preference on another actor's session.
    expect(await sqlState(database.query(`INSERT INTO ai_native.egress_consents (consent_id, workspace_id, actor_user_id, model_profile_ref, classes, egress_policy_digest, idempotency_key, created_at_utc_ms)
      VALUES ('egc_bbbbbbbbbbbbbbbbbbbb', $1, $2, 'profile_test_adapter_a', '["EVERYTHING"]', $3, 'consent-bad-0001', $4)`, [WS, a.actorUserId, consent.egress_policy_digest, now]))).toBe("23514");
    expect(await sqlState(database.query(`INSERT INTO ai_native.egress_consents (consent_id, workspace_id, actor_user_id, model_profile_ref, classes, egress_policy_digest, idempotency_key, created_at_utc_ms)
      VALUES ('egc_cccccccccccccccccccc', $1, $2, 'profile_test_adapter_a', '[]', $3, 'consent-bad-0002', $4)`, [WS, a.actorUserId, consent.egress_policy_digest, now]))).toBe("23514");
    const other = await provider.createConsent(a, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"], idempotency_key: key() });
    expect(await sqlState(database.query(`INSERT INTO ai_native.egress_consent_revocations (revocation_id, consent_id, workspace_id, actor_user_id, reason, idempotency_key, at_utc_ms)
      VALUES ('egr_bbbbbbbbbbbbbbbbbbbb', $1, $2, $3, NULL, 'revoke-bad-0001', $4)`, [other.consent_id, WS_B, b.actorUserId, now]))).toBe("23514");
    expect(await sqlState(database.query(`INSERT INTO ai_native.session_provider_preferences (preference_id, session_id, workspace_id, actor_user_id, model_profile_ref, idempotency_key, created_at_utc_ms)
      VALUES ('prf_aaaaaaaaaaaaaaaaaaaa', $1, $2, $3, 'profile_test_adapter_a', 'pref-bad-0001', $4)`, [foreign.session_id, WS, a.actorUserId, now]))).toBe("23514");
    // 55000: every table is append-only.
    expect(await sqlState(database.query("UPDATE ai_native.egress_consents SET classes = '[\"SOURCE\"]' WHERE consent_id = $1", [consent.consent_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.egress_consent_revocations WHERE consent_id = $1", [consent.consent_id]))).toBe("55000");
    expect(await sqlState(database.query("UPDATE ai_native.session_provider_preferences SET model_profile_ref = 'x' WHERE preference_id = $1", [preference.preference_id]))).toBe("55000");
    const binding = await database.query<{ binding_id: string }>("SELECT binding_id FROM ai_native.provider_attempt_bindings LIMIT 1");
    expect(await sqlState(database.query("UPDATE ai_native.provider_attempt_bindings SET consent_ids = '[]' WHERE binding_id = $1", [binding.rows[0].binding_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.provider_attempt_bindings WHERE binding_id = $1", [binding.rows[0].binding_id]))).toBe("55000");
  });

  it("refuses a binding whose attempt belongs to another session or actor (target guard 23514) and a second binding of one attempt (23505)", async () => {
    const row = await database.query<Record<string, unknown>>("SELECT * FROM ai_native.provider_attempt_bindings ORDER BY created_at_utc_ms LIMIT 1");
    const binding = row.rows[0];
    const columns = Object.keys(binding);
    const insert = (values: Record<string, unknown>) => database.query(
      `INSERT INTO ai_native.provider_attempt_bindings (${columns.join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
      columns.map((column) => column === "consent_ids" ? JSON.stringify(values[column]) : values[column]));
    expect(await sqlState(insert({ ...binding, binding_id: "acx_aaaaaaaaaaaaaaaaaaaa" }))).toBe("23505");
    const { session: other } = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    expect(await sqlState(insert({ ...binding, binding_id: "acx_bbbbbbbbbbbbbbbbbbbb", session_id: other.session_id }))).toBe("23514");
    expect(await sqlState(insert({ ...binding, binding_id: "acx_cccccccccccccccccccc", consent_ids: Array.from({ length: 17 }, (_, index) => `egc_${String(index).padStart(20, "a")}`) })))
      .toBe("23514");
  });
});
