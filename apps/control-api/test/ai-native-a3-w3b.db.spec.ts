/**
 * A3-W3B · the scripted provider paths on the PostgreSQL repositories (lane A
 * + D, IN_PROCESS_TEST_DB): the in-process cell of `ai-native-s12-p3.harness`
 * with `database`, every fact read back by SQL.
 *
 * - QF-GW-26: `scenario:bars_tools only=preview` (draft.read, then
 *   preview.request with the pins the revision's ALPHA_CONTRACT declares):
 *   the call is SUCCEEDED, one `ai_native.previews` row of origin AGENT
 *   carries those pins.
 * - QF-SH-32: with the second scripted profile on, the person's choice is a
 *   preference row and the next attempt's binding row names profile B.
 * - QF-SH-33 / QF-SH-34: under a TEST_ADAPTER-only CONSENT_REQUIRED policy the
 *   Allow writes one consent row, the retried attempt binds it, the Revoke
 *   writes one revocation row and the next attempt fails EGRESS_CONSENT_REQUIRED.
 *
 * Skips cleanly without `TEST_DATABASE_URL`.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { buildPool } from "../src/db/pool";
import { TEST_ADAPTER_SECOND_PROFILE_REF } from "../src/ai-native/provider-test-adapter";
import { CONSENT_POLICY } from "./ai-native-a3-w3b.fixtures";
import { bootP3Cell, eventsOf, p3Actor, type P3Actor, type P3Cell, type P3CellOptions } from "./ai-native-s12-p3.harness";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3w3b_${randomUUID().replaceAll("-", "")}`;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

describe.skipIf(!baseUrl)("AI Native A3-W3B · scripted provider paths on the PostgreSQL repositories (TEST_DATABASE_URL)", () => {
  let database: Pool;
  const cells: P3Cell[] = [];
  const admin = () => new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
  const rows = async <R>(sql: string, params: unknown[]): Promise<R[]> => (await database.query(sql, params)).rows as R[];
  let counter = 0;
  const actor = (): P3Actor => { counter += 1; return p3Actor(`w3bdb${counter}`, `ws_w3bdb${counter}`); };
  async function boot(a: P3Actor, options: Partial<P3CellOptions> = {}): Promise<P3Cell> {
    const cell = await bootP3Cell({ actors: [a], database, ...options });
    expect(cell.storeFamily).toBe("POSTGRES");
    cells.push(cell);
    return cell;
  }
  async function turn(cell: P3Cell, a: P3Actor, sessionId: string, text: string, options: { mode?: "ASK" | "BUILD"; action?: string } = {}) {
    const before = (await cell.activity(a, sessionId)).at(-1)?.sequence ?? 0;
    const sent = await cell.send(a, sessionId, text, options);
    expect(sent.status, sent.body.slice(0, 300)).toBe(202);
    await cell.drain();
    return { receipt: sent.json<{ attempt: { attempt_id: string; turn_id: string } }>(), events: await cell.activity(a, sessionId, before) };
  }
  const bindingOf = async (attemptId: string) => (await rows<{ model_profile_ref: string; selection_source: string; consent_ids: string[] }>(
    "SELECT model_profile_ref, selection_source, consent_ids FROM ai_native.provider_attempt_bindings WHERE attempt_id = $1", [attemptId]))[0] ?? null;

  beforeAll(async () => {
    const pool = admin();
    try { await pool.query(`CREATE DATABASE ${databaseName}`); } finally { await pool.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = buildPool(databaseUrlFor(databaseName));
  }, 120_000);

  afterEach(async () => {
    while (cells.length > 0) await cells.pop()!.close();
  });

  afterAll(async () => {
    await database?.end();
    const pool = admin();
    try { await pool.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await pool.end(); }
  });

  it("QF-GW-26: preview.request with the declared pins is SUCCEEDED and leaves one AGENT preview row carrying them", async () => {
    const a = actor();
    const cell = await boot(a, { flags: { FEATURE_AI_NATIVE_PREVIEW: "true" } });
    const session = await cell.openSession(a, "BUILD");
    const made = await cell.call(a, "POST", "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: session, idempotency_key: cell.key("draft") });
    expect(made.status, made.body.slice(0, 300)).toBe(201);
    const draft = made.json<{ draft_id: string; head: { revision_id: string } }>();
    const bound = await cell.call(a, "POST", "/market-context/resolve", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: cell.key("mkt") });
    expect(bound.status, bound.body.slice(0, 300)).toBeLessThan(300);
    const binding = ((body) => body.binding ?? body)(bound.json<{ binding?: { binding_ref: string }; binding_ref?: string }>()).binding_ref as string;
    await cell.pin(a, session, [{ ref_kind: "DRAFT", ref: draft.draft_id }, { ref_kind: "MARKET", ref: binding }]);
    const { events } = await turn(cell, a, session, `scenario:bars_tools only=preview rev=${draft.head.revision_id}`, { mode: "BUILD", action: "authoring.request" });
    const calls = eventsOf(events, "tool.call.completed").map((event) => event.payload as { name: string; outcome: string; card?: { kind: string; preview_id: string } });
    expect(calls.map((call) => [call.name, call.outcome])).toEqual([["draft.read", "SUCCEEDED"], ["preview.request", "SUCCEEDED"]]);
    expect(calls[1]!.card?.kind).toBe("PREVIEW_RECEIPT");
    const previews = await rows<{ preview_id: string; origin: string; mode: string; pins: unknown }>(
      "SELECT preview_id, origin, mode, spec->'pins' AS pins FROM ai_native.previews WHERE draft_id = $1", [draft.draft_id]);
    expect(previews).toEqual([{ preview_id: calls[1]!.card!.preview_id, origin: "AGENT", mode: "TARGET", pins: { fast: 5, slow: 24, gate: { decimal: "0.002" }, notional: 1000 } }]);
  });

  it("QF-SH-32: with the second scripted profile on, the choice is a preference row and the next attempt's binding row names profile B", async () => {
    const a = actor();
    const cell = await boot(a, { flags: { AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE: TEST_ADAPTER_SECOND_PROFILE_REF } });
    const session = await cell.openSession(a);
    const first = await turn(cell, a, session, "hello");
    expect(await bindingOf(first.receipt.attempt.attempt_id)).toMatchObject({ model_profile_ref: "profile_test_adapter_a", selection_source: "BRIDGE_ORDER" });
    const chosen = await cell.call(a, "POST", `/sessions/${session}/provider`, { model_profile_ref: TEST_ADAPTER_SECOND_PROFILE_REF, idempotency_key: cell.key("pref") });
    expect(chosen.status, chosen.body.slice(0, 300)).toBe(200);
    expect(await rows("SELECT model_profile_ref FROM ai_native.session_provider_preferences WHERE session_id = $1", [session])).toEqual([{ model_profile_ref: TEST_ADAPTER_SECOND_PROFILE_REF }]);
    const next = await turn(cell, a, session, "hello again");
    expect(await bindingOf(next.receipt.attempt.attempt_id)).toMatchObject({ model_profile_ref: TEST_ADAPTER_SECOND_PROFILE_REF, selection_source: "SESSION_PREFERENCE" });
  });

  it("QF-SH-33 / QF-SH-34: Allow writes one consent row that the retried attempt binds; Revoke writes one revocation row and the next attempt waits again", async () => {
    const a = actor();
    const cell = await boot(a, { flags: { AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: CONSENT_POLICY } });
    const session = await cell.openSession(a);
    const first = await turn(cell, a, session, "hello");
    expect(eventsOf(first.events, "turn.failed").map((event) => (event.payload as { code: string }).code)).toEqual(["EGRESS_CONSENT_REQUIRED"]);
    const digest = (await cell.call(a, "GET", `/sessions/${session}/snapshot`)).json<{ axes: { provider: { egress_policy_digest: string } } }>().axes.provider.egress_policy_digest;
    const allowed = await cell.call(a, "POST", "/provider/consents", { session_id: session, model_profile_ref: "profile_test_adapter_a", classes: ["CONVERSATION"],
      egress_policy_digest: digest, idempotency_key: cell.key("consent") });
    expect(allowed.status, allowed.body.slice(0, 300)).toBe(201);
    const consentId = allowed.json<{ consent_id: string }>().consent_id;
    expect(await rows("SELECT consent_id, classes FROM ai_native.egress_consents WHERE workspace_id = $1", [a.workspaceId])).toEqual([{ consent_id: consentId, classes: ["CONVERSATION"] }]);
    const retried = await cell.call(a, "POST", `/turns/${first.receipt.attempt.turn_id}/retry`, { idempotency_key: cell.key("retry") });
    expect(retried.status, retried.body.slice(0, 300)).toBe(202);
    await cell.drain();
    const retryAttempt = retried.json<{ attempt: { attempt_id: string } }>().attempt.attempt_id;
    expect((await rows<{ status: string }>("SELECT status FROM ai_native.turn_attempts WHERE attempt_id = $1", [retryAttempt]))[0]!.status).toBe("COMPLETED");
    expect((await bindingOf(retryAttempt))?.consent_ids).toEqual([consentId]);
    const revoked = await cell.call(a, "POST", `/provider/consents/${consentId}/revoke`, { session_id: session, idempotency_key: cell.key("revoke") });
    expect(revoked.status, revoked.body.slice(0, 300)).toBe(200);
    expect(await rows("SELECT consent_id FROM ai_native.egress_consent_revocations WHERE consent_id = $1", [consentId])).toEqual([{ consent_id: consentId }]);
    const again = await turn(cell, a, session, "hello again");
    expect(eventsOf(again.events, "turn.failed").map((event) => (event.payload as { code: string }).code)).toEqual(["EGRESS_CONSENT_REQUIRED"]);
  });
});
