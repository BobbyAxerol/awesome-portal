/**
 * S8-D1 · usage receipt facts on a disposable PostgreSQL database
 * (migration 156) and the usage v2 reads through the repository.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 156 applies
 * one append-only side table with SELECT/INSERT runtime grants, a foreign
 * key to `usage_receipts` and the named shape CHECKs (read from
 * pg_constraint, never guessed; no table CHECK takes a `<table>_<column>_check`
 * name); the real gateway writes one facts row per inserted receipt and none
 * on a replay; the widened usage read and the actor totals read back through
 * the repository; updates and deletes are refused (55000), a missing receipt
 * (23503), a second row (23505) and bad shapes (23514).
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { providerBridge } from "../src/ai-native/ai-native.module";
import type { UsageReceiptV1 } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeUsageSummarySchema } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { AiNativeUsageConsumer } from "../src/ai-native/usage/usage-consumer";
import { AiNativeActorUsageSummarySchema } from "../src/ai-native/usage/usage-v2.contract";
import { AiNativeUsageV2Service } from "../src/ai-native/usage/usage-v2.service";
import type { ControlApiConfig } from "../src/config";
import { loadTranscript } from "./ai-native-benchmark.harness";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_usage_v2_${randomUUID().replaceAll("-", "")}`;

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

describe.skipIf(!baseUrl)("AI Native S8-D1 · usage receipt facts on disposable PostgreSQL (migration 156)", () => {
  let database: Pool;
  let repository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let messages: AiNativeMessageService;
  let worker: AiNativeTurnWorker;
  let usageV2: AiNativeUsageV2Service;
  let clock: StepClock;
  const a = { actorUserId: "usr_usage_db_a" };
  const WS = "ws_usage_db_a";
  let keySeq = 0;
  const key = () => `usage-db-key-${String(++keySeq).padStart(6, "0")}`;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    clock = new StepClock();
    const fanout = new AiNativeEventsFanout();
    const config = {
      FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true",
      FEATURE_AI_NATIVE_USAGE_V2: "true", AI_NATIVE_USAGE_ACTOR_WINDOW_MS: 2_678_400_000, AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000,
    } as unknown as ControlApiConfig;
    repository = new AiNativeSessionRepository(database, config);
    const bridge = providerBridge(config, null, new FixtureBridge());
    const gateway = new AgentGateway(repository, bridge, fanout, clock, new AiNativeToolExecutor(null));
    worker = new AiNativeTurnWorker(repository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    usageV2 = new AiNativeUsageV2Service(repository, clock, config, null, null);
    sessions = new AiNativeSessionService(repository, fanout, clock, undefined, null, null, null, null, null, null, null, usageV2);
    messages = new AiNativeMessageService(repository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 156: one append-only side table, SELECT/INSERT grants, FK to usage_receipts, named shape CHECKs", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.usage_receipt_facts') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_usage_receipt_facts_append_only_guard') AS append_only_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.usage_receipt_facts', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.usage_receipt_facts', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.usage_receipt_facts', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.usage_receipt_facts', 'DELETE') AS can_delete`);
    expect(shape.rows[0]).toEqual({ present: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    const constraints = await database.query<{ conname: string; contype: string; columns: number }>(`SELECT conname, contype, coalesce(array_length(conkey, 1), 0) AS columns
      FROM pg_constraint WHERE conrelid = 'ai_native.usage_receipt_facts'::regclass ORDER BY conname`);
    const named = constraints.rows.filter((row) => row.conname.endsWith("_shape_check")).map((row) => [row.conname, row.contype]);
    expect(named).toEqual([["usage_receipt_facts_basis_shape_check", "c"], ["usage_receipt_facts_buckets_shape_check", "c"]]);
    expect(constraints.rows.filter((row) => row.contype === "f").map((row) => row.columns)).toEqual([1]);
    expect(constraints.rows.filter((row) => row.contype === "p")).toHaveLength(1);
    // Inline column CHECKs keep PostgreSQL's `<table>_<column>_check` names; no table CHECK shadows one (S7 lesson).
    for (const row of constraints.rows.filter((item) => item.contype === "c" && !item.conname.endsWith("_shape_check"))) expect(row.columns, row.conname).toBe(1);
    expect(constraints.rows.find((row) => row.conname === "usage_receipt_facts_receipt_availability_check")).toBeDefined();
    expect(constraints.rows.find((row) => row.conname === "usage_receipt_facts_cost_state_check")).toBeDefined();
  });

  it("the real gateway writes one facts row per inserted receipt (reconnect: 3 + 3), a replay writes nothing, the widened read comes back", async () => {
    const { session } = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    const sent = await messages.send(a, session.session_id, { client_message_id: key(), idempotency_key: key(), text: "fixture:reconnect", mode: "ASK", context_revision: 1 });
    await worker.drain();
    const counts = await database.query<{ receipts: number; facts: number }>(`SELECT
        (SELECT count(*)::integer FROM ai_native.usage_receipts u JOIN ai_native.turn_attempts t ON t.attempt_id = u.attempt_id WHERE t.attempt_id = $1) AS receipts,
        (SELECT count(*)::integer FROM ai_native.usage_receipt_facts f JOIN ai_native.usage_receipts u ON u.usage_id = f.usage_id WHERE u.attempt_id = $1) AS facts`,
      [sent.attempt.attempt_id]);
    expect(counts.rows[0]).toEqual({ receipts: 3, facts: 3 });
    // Replay of an already stored receipt: not inserted, no facts row.
    const receipt = (loadTranscript("transcript_reconnect").find((item) => item.type === "usage.updated")!.payload as { receipt: UsageReceiptV1 }).receipt;
    const replay = await repository.withSystem((tx) => new AiNativeUsageConsumer().record(tx, sent.attempt.attempt_id, receipt, clock.now()));
    expect(replay.inserted).toBe(false);
    const facts = await repository.withSystem((tx) => tx.usageFactsByAttempts([sent.attempt.attempt_id]));
    expect(facts).toHaveLength(3);
    expect(facts[0]).toMatchObject({ model_profile_ref: "profile_test_adapter_a", cache_outcome: "NO_READ_NO_WRITE", cost_state: "PRICEABLE_BY_SNAPSHOT", reasoning_tokens_in_output: null,
      category_basis: { ordinary_input: "REPORTED", cache_read: "CONFIRMED_ABSENT" }, cache_write_buckets: [] });
    expect(typeof facts[0].created_at_utc_ms).toBe("number");
    expect(await repository.withSystem((tx) => tx.usageFactsByUsageIds([facts[0].usage_id]))).toEqual([facts[0]]);
    const usage = (await sessions.usage(a, session.session_id)).body;
    expect(AiNativeUsageSummarySchema.safeParse(usage).success).toBe(true);
    expect(usage.counters.input_total_tokens).toBe(2950);
    expect(usage.tasks[0].attempts[0]).toMatchObject({ provider: null, facts: { cache_outcome: "NO_READ_NO_WRITE", receipt_availability: "REPORTED" },
      cost: { state: "UNKNOWN", amount: null, reason: "PRICING_NOT_CONFIGURED" } });
    expect(usage.metrics).toEqual({ token_cache_read_rate: { state: "MEASURED", numerator: 0, denominator: 2950 },
      request_cache_hit_rate: { state: "MEASURED", numerator: 0, denominator: 2 }, usage_observability: { state: "MEASURED", numerator: 2, denominator: 2 } });
    const actor = (await usageV2.actorUsage(a, WS, undefined)).body;
    expect(AiNativeActorUsageSummarySchema.safeParse(actor).success).toBe(true);
    expect(actor).toMatchObject({ sessions: 1, complete: true, counters: { input_total_tokens: 2950, output_tokens: 78 } });
  });

  it("refuses mutations (55000), a missing receipt (23503), a second row (23505) and bad shapes (23514)", async () => {
    const row = await database.query<{ usage_id: string }>("SELECT usage_id FROM ai_native.usage_receipt_facts ORDER BY created_at_utc_ms LIMIT 1");
    const usageId = row.rows[0].usage_id;
    const insert = (values: { usage_id: string; basis?: string; buckets?: string; cost_state?: string }) => database.query(
      `INSERT INTO ai_native.usage_receipt_facts (usage_id, model_profile_ref, mapping_version, usage_schema_ref, receipt_availability, cache_outcome,
         category_basis, cache_write_buckets, reasoning_tokens_in_output, cost_state, pricing_ref, created_at_utc_ms)
       VALUES ($1, 'profile_test_adapter_a', 'usage_mapping_test_v1', 'test_adapter.usage.v1', 'REPORTED', 'WARM_READ', $2::jsonb, $3::jsonb, NULL, $4, NULL, $5)`,
      [values.usage_id, values.basis ?? '{"ordinary_input": "REPORTED", "cache_read": "REPORTED", "cache_write": "REPORTED", "output": "REPORTED"}',
        values.buckets ?? "[]", values.cost_state ?? "UNKNOWN", Date.now()]);
    expect(await sqlState(database.query("UPDATE ai_native.usage_receipt_facts SET cost_state = 'UNKNOWN' WHERE usage_id = $1", [usageId]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.usage_receipt_facts WHERE usage_id = $1", [usageId]))).toBe("55000");
    expect(await sqlState(insert({ usage_id: "usg_aaaaaaaaaaaaaaaaaaaa" }))).toBe("23503");
    expect(await sqlState(insert({ usage_id: usageId }))).toBe("23505");
    // The remaining refusals need a receipt without facts: one written by the 145 path only (facts off).
    const other = await database.query<{ usage_id: string }>(`INSERT INTO ai_native.usage_receipts (usage_id, attempt_id, provider_request_ref, receipt_ref, usage_revision,
        cumulative, final, ordinary_input_tokens, cache_read_input_tokens, cache_write_input_tokens, output_tokens, availability, pricing_ref, raw_ref, created_at)
      SELECT 'usg_bbbbbbbbbbbbbbbbbbbb', attempt_id, 'preq_db_shape', 'rcpt_db_shape', 1, true, true, 1, 0, 0, 1, 'REPORTED', NULL, NULL, now()
        FROM ai_native.usage_receipts WHERE usage_id = $1 RETURNING usage_id`, [usageId]);
    const fresh = other.rows[0].usage_id;
    expect(await sqlState(insert({ usage_id: fresh, basis: '{"ordinary_input": "REPORTED"}' }))).toBe("23514");
    expect(await sqlState(insert({ usage_id: fresh, buckets: JSON.stringify(Array.from({ length: 17 }, (_, index) => ({ bucket_ref: `b${index}`, tokens: 1 }))) }))).toBe("23514");
    expect(await sqlState(insert({ usage_id: fresh, buckets: '{"b": 1}' }))).toBe("23514");
    expect(await sqlState(insert({ usage_id: fresh, cost_state: "FREE" }))).toBe("23514");
    expect(await sqlState(insert({ usage_id: fresh }))).toBeUndefined();
  });
});
