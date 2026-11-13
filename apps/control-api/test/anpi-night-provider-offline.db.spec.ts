/**
 * ANPI-NIGHT-01 / N4 PRIVATE PREPARATION. Execution status: NOT_RUN.
 * Real PostgreSQL usage receipt/facts settlement/dedup; real bridge, MOCK_FETCH.
 * Explicit N4 admission binds the new owner, network, exported candidate and
 * physical PostgreSQL identity. No N2 manifest, admission, backup or seed reuse.
 * Only synthetic TEST user/workspace rows are seeded in this disposable cell.
 * Production durability is EncryptedProviderJournal with an explicit single-host,
 * single-process ownership contract. The MemoryJournal used here is a DOUBLE.
 * These seven cases prove PostgreSQL receipt/facts atomicity and dedup only.
 * They do not qualify distributed dispatch or require a PgDispatchJournal.
 * Existing P3/P6 suites exercise actual OS restart against freshly built dist.
 * The duplicate usage_id static suspicion remains UNPROVEN; it is not a blocker
 * claim, executed repro or assertion added here. No runtime repair is authorized.
 * Primary schedules via non-sudo primus-build --wait; internal network/no ports,
 * no provider egress, no ambient credential/HOME mounts, native0/compute0/USD0.
 * Original seven test bodies below seedAttempt are retained byte-for-byte.
 */
import { lstatSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { BridgeRequest, UsageReceiptV1 } from "../src/ai-native/bridge/contract";
import { NativeProviderBridge } from "../src/ai-native/bridge/provider/adapter";
import { ProviderConnections, type ProviderFamily } from "../src/ai-native/bridge/provider/connections";
import { newAiNativeId } from "../src/ai-native/ids";
import { BridgeEventSchema } from "../src/ai-native/provider/bridge.schemas";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { aggregateUsage, AiNativeUsageConsumer } from "../src/ai-native/usage/usage-consumer";
import { connection, materialized, MemoryJournal, NOW, REQUEST } from "./anpi-p6-fixtures";

// The only environment reads in this file are these explicit test admissions.
const admission = {
  optIn: process.env.ANPI_NIGHT_PROVIDER_OFFLINE,
  marker: process.env.ANPI_NIGHT_TEST_CELL,
  manifest: process.env.ANPI_NIGHT_ISOLATED_MANIFEST,
  url: process.env.TEST_DATABASE_URL,
  owner: process.env.ANPI_N4_OWNER,
  head: process.env.ANPI_N4_HEAD,
  tree: process.env.ANPI_N4_TREE,
  exportHash: process.env.ANPI_N4_EXPORT_SHA256,
  manifestHash: process.env.ANPI_N4_MANIFEST_SHA256,
};
const requested = admission.optIn !== undefined;
const BASELINE = "5e9183f8dba18c30ad2f720ad16184f4638fad4c";
const USER = "TEST_ONLY_ANPI_NIGHT_N4_USER", WORKSPACE = "TEST_ONLY_ANPI_NIGHT_N4_WORKSPACE";
const DESTINATIONS = { openai: "https://api.openai.com/v1/responses", anthropic: "https://api.anthropic.com/v1/messages", deepseek: "https://api.deepseek.com/chat/completions" } as const;
type Target = { container: string; database: string; system_identifier: string; url: string; user: string };
type Cell = { schema_version: string; phase: string; owner: string; baseline: string; network: string;
  head: string; tree: string; export_sha256: string; marker: string; seed: { user: string; workspace: string };
  disposable: boolean; public_ports: boolean; vendor_egress: boolean; source: Target };

function loadCell(): Cell {
  expect(admission.optIn, "explicit MOCK_FETCH-only N4 admission").toBe("MOCK_FETCH");
  expect(admission.marker).toBe("TEST_ONLY_DISPOSABLE_N4");
  expect(admission.manifest).toBe("/evidence/CELL.json");
  expect(typeof admission.url, "explicit TEST_DATABASE_URL; no fallback").toBe("string");
  expect(admission.owner).toMatch(/^\/tmp\/anpi-night-n4-harness-[A-Za-z0-9]+\/runs\/run-[0-9a-f]{16}$/);
  expect(admission.head).toMatch(/^[0-9a-f]{40}$/); expect(admission.tree).toMatch(/^[0-9a-f]{40}$/);
  expect(admission.exportHash).toMatch(/^[0-9a-f]{64}$/); expect(admission.manifestHash).toMatch(/^[0-9a-f]{64}$/);
  const stat = lstatSync("/evidence/CELL.json");
  expect(stat.isFile() && !stat.isSymbolicLink()).toBe(true); expect(stat.size).toBeLessThan(65536);
  expect(stat.uid).toBe(1000); expect(stat.mode & 0o022).toBe(0);
  const raw = readFileSync("/evidence/CELL.json");
  expect(createHash("sha256").update(raw).digest("hex")).toBe(admission.manifestHash);
  const cell = JSON.parse(raw.toString("utf8")) as Cell;
  expect(cell).toMatchObject({ schema_version: "anpi.night.n4.cell.v1", phase: "N4", baseline: BASELINE,
    owner: admission.owner, head: admission.head, tree: admission.tree, export_sha256: admission.exportHash,
    marker: "TEST_ONLY_DISPOSABLE_N4", seed: { user: USER, workspace: WORKSPACE },
    disposable: true, public_ports: false, vendor_egress: false });
  expect(cell.network).toMatch(/^anpi-night-n4-net-[0-9a-f]{16}$/);
  const target = cell.source, url = new URL(target.url);
  expect(target.container).toMatch(/^anpi-night-n4-pg-[0-9a-f]{16}$/);
  expect(target.database).toMatch(/^portal_anpi_night_n4_[0-9a-f]{16}$/);
  expect(target.user).toBe("portal_n4"); expect(target.system_identifier).toMatch(/^[0-9]+$/);
  expect(url.protocol).toBe("postgres:"); expect(url.hostname).toBe(target.container);
  expect(url.port).toBe("5432"); expect(url.pathname).toBe(`/${target.database}`);
  expect(url.search + url.hash).toBe(""); expect(url.username).toBe("portal_n4");
  expect(url.password).toBe("TEST_ONLY_N4_DISPOSABLE_NO_VENDOR_CREDENTIAL");
  expect(target.url).toBe(`postgres://portal_n4:TEST_ONLY_N4_DISPOSABLE_NO_VENDOR_CREDENTIAL@${target.container}:5432/${target.database}`);
  expect(admission.url).toBe(target.url);
  return cell;
}

// This test runs only in an internal, labelled network. The sole permitted
// real socket is its manifest-bound PostgreSQL endpoint; global fetch is denied.
function denyNetworkExceptDatabase(target: Target) {
  const denied = vi.fn(() => { throw new Error("N4 NON-DATABASE NETWORK DENIED"); });
  vi.stubGlobal("fetch", denied); vi.stubGlobal("WebSocket", denied);
  vi.spyOn(http, "request").mockImplementation(denied as never); vi.spyOn(http, "get").mockImplementation(denied as never);
  vi.spyOn(https, "request").mockImplementation(denied as never); vi.spyOn(https, "get").mockImplementation(denied as never);
  vi.spyOn(tls, "connect").mockImplementation(denied as never); vi.spyOn(dgram, "createSocket").mockImplementation(denied as never);
  const original = net.Socket.prototype.connect;
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (this: net.Socket, ...args: any[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const port = typeof first === "object" && first !== null ? first.port : first;
    const host = typeof first === "object" && first !== null ? first.host : args[1];
    if (String(port) !== "5432" || host !== target.container) return denied();
    return (original as (...values: any[]) => net.Socket).apply(this, args);
  } as typeof original);
  return denied;
}

describe.skipIf(!requested)("N4 real disposable PostgreSQL usage settlement / MOCK_FETCH; no dispatch-journal qualification", () => {
  let database: Pool | undefined, cell: Cell;
  let denied: ReturnType<typeof denyNetworkExceptDatabase> | undefined;
  const db = () => { if (!database) throw new Error("N4 database admission missing"); return database; };
  const repository = () => new AiNativeSessionRepository(db(), { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_USAGE_V2: "true" });
  async function identity() {
    const client = await db().connect();
    try {
      await client.query("BEGIN READ ONLY");
      const row = (await client.query(`SELECT current_database() AS database, current_user AS login,
        (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier,
        current_setting('session_replication_role') AS replication_role`)).rows[0];
      expect(row).toEqual({ database: cell.source.database, login: decodeURIComponent(new URL(cell.source.url).username),
        system_identifier: cell.source.system_identifier, replication_role: "origin" });
    } finally { await client.query("ROLLBACK"); client.release(); }
  }
  beforeAll(async () => {
    cell = loadCell(); // No Pool, DNS or socket exists before all static checks pass.
    denied = denyNetworkExceptDatabase(cell.source);
    database = new Pool({ connectionString: cell.source.url, max: 2, ssl: false, connectionTimeoutMillis: 5000,
      application_name: "TEST_ONLY_ANPI_NIGHT_N4_MOCK_FETCH", options: "-c statement_timeout=10000 -c lock_timeout=2000" });
    await identity();
    // Verify this fresh N4 cell's explicit synthetic owner; no consent is issued.
    expect((await db().query("SELECT workspace_id,user_id FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2", [WORKSPACE, USER])).rows)
      .toEqual([{ workspace_id: WORKSPACE, user_id: USER }]);
    expect((await db().query("SELECT to_regclass('ai_native.usage_receipt_facts') AS facts")).rows[0].facts).toBe("ai_native.usage_receipt_facts");
  });
  beforeEach(async () => { await identity(); });
  afterAll(async () => {
    try { await database?.end(); if (denied) expect(denied).not.toHaveBeenCalled(); }
    finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
    // Retain synthetic rows in this owned cell; main performs exact-cell C4.
  });

  async function seedAttempt(): Promise<{ session: string; request: BridgeRequest }> {
    const session = newAiNativeId("ses"), task = newAiNativeId("tsk"), turn = newAiNativeId("trn"), attempt = newAiNativeId("att"), context = newAiNativeId("ctx");
    const client = await db().connect();
    try {
      await client.query("BEGIN");
      await client.query(`INSERT INTO ai_native.sessions(session_id,workspace_id,owner_user_id,title,mode,status,
        context_revision,snapshot_revision,created_at,updated_at,last_activity_at)
        VALUES ($1,$2,$3,'TEST_ONLY ANPI NIGHT N4 MOCK_FETCH','ASK','ACTIVE',1,0,now(),now(),now())`, [session, WORKSPACE, USER]);
      await client.query(`INSERT INTO ai_native.session_context(session_id,context_revision,context_manifest_ref,mode,manifest,pinned_refs,created_by,created_at)
        VALUES ($1,1,$2,'ASK','{"TEST_ONLY":"ANPI_NIGHT_N4_MOCK_FETCH"}','[]',$3,now())`, [session, context, USER]);
      await client.query(`INSERT INTO ai_native.tasks(task_id,session_id,kind,state,binding,created_by,created_at,updated_at)
        VALUES ($1,$2,'CHAT','IDLE','{"TEST_ONLY":"ANPI_NIGHT_N4_MOCK_FETCH"}',$3,now(),now())`, [task, session, USER]);
      await client.query(`INSERT INTO ai_native.turns(turn_id,task_id,session_id,role,text,context_manifest_ref,status,created_at)
        VALUES ($1,$2,$3,'AGENT','TEST_ONLY MOCK_FETCH; no native request',$4,'PENDING',now())`, [turn, task, session, context]);
      await client.query(`INSERT INTO ai_native.turn_attempts(attempt_id,turn_id,ordinal,request_key,status,bridge_last_sequence)
        VALUES ($1,$2,1,$3,'PENDING',0)`, [attempt, turn, `${turn}:${attempt}`]);
      await client.query("COMMIT");
    } finally { await client.query("ROLLBACK"); client.release(); }
    return { session, request: { ...REQUEST, task_id: task, turn_id: turn, attempt_id: attempt, request_key: `${turn}:${attempt}` } };
  }
  async function nativeUsage(family: ProviderFamily, request: BridgeRequest, mode: "reported" | "absent" | "zero" | "eof" = "reported") {
    const c = connection(); c.provider = family; c.model = `n4-offline-${family}`; c.workspace_id = WORKSPACE; c.actor_user_id = USER;
    c.dispatch_grant!.revision = "N4_SYNTHETIC_NEVER_A_REAL_GRANT";
    const n = mode === "zero" ? 0 : 12, out = mode === "zero" ? 0 : 3;
    const frames: Array<Record<string, unknown> | string> = family === "openai" ? [
      { type: "response.created", sequence_number: 0, response: { id: "resp_n4_db", model: c.model, status: "in_progress", usage: null } },
      { type: "response.completed", sequence_number: 1, response: { id: "resp_n4_db", model: c.model, status: "completed", output: [], usage: mode === "absent" ? null
        : { input_tokens: n, output_tokens: out, input_tokens_details: { cached_tokens: 0 } } } },
    ] : family === "anthropic" ? [
      { type: "message_start", message: { id: "msg_n4_db", model: c.model, content: [], usage: mode === "absent" ? {} : { input_tokens: n, output_tokens: 0,
        ...(mode === "eof" ? {} : { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }) } } },
      ...(mode === "eof" ? [] : [{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: mode === "absent" ? null : { output_tokens: out } }, { type: "message_stop" }]),
    ] : [
      { id: "chat_n4_db", model: c.model, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }], usage: null },
      { id: "chat_n4_db", model: c.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: null },
      { id: "chat_n4_db", model: c.model, choices: [], usage: mode === "absent" ? null : { prompt_tokens: n, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: n, completion_tokens: out } }, "[DONE]",
    ];
    const text = frames.map(value => typeof value === "string" ? `data: ${value}\r\n\r\n`
      : `${value.type ? `event: ${value.type}\r\n` : ""}data: ${JSON.stringify(value)}\r\n\r\n`).join("");
    const journal = new MemoryJournal(), fakeRequests: Array<{ label: "MOCK_FETCH"; family: ProviderFamily }> = [];
    const core = new NativeProviderBridge({ journal, now: () => NOW, timeoutMs: 2000,
      connections: new ProviderConnections([c], { resolve: async () => ({ schema_version: "ai_native.actor_context.v1", actor_context_ref: request.actor_context_ref,
        kind: "ATTEMPT", workspace_id: WORKSPACE, actor_user_id: USER, attempt_id: request.attempt_id, model_profile_ref: c.model_profile_ref, live: true }) },
      { apiKey: async () => "N4_SYNTHETIC_CUSTODY_NO_VENDOR_KEY" }),
      content: { materialize: async () => materialized(request) }, fetch: async (input, init) => {
        expect(input).toBe(DESTINATIONS[family]); expect(init).toMatchObject({ method: "POST", redirect: "error" });
        expect(JSON.parse(String(init?.body)).model).toBe(c.model);
        expect(journal.value).toMatchObject({ reservations: [[expect.any(String), { requests: 1 }]] });
        fakeRequests.push({ label: "MOCK_FETCH", family });
        return new Response(text, { headers: { "content-type": "text/event-stream" } });
      } });
    const receipts: UsageReceiptV1[] = [];
    let terminal = "";
    try {
      const handle = await core.startTurn(request);
      for await (const event of core.streamTurn(handle)) {
        BridgeEventSchema.parse(event);
        if (event.type === "usage.updated") receipts.push(event.payload.receipt);
        if (["turn.completed", "turn.failed", "turn.cancelled"].includes(event.type)) terminal = event.type;
      }
      expect(terminal).toBe(mode === "eof" ? "turn.failed" : "turn.completed");
      expect(fakeRequests).toEqual([{ label: "MOCK_FETCH", family }]);
      return receipts;
    } finally { core.onModuleDestroy(); }
  }

  it.each(["openai", "anthropic", "deepseek"] as const)("%s receipts/facts survive a repository reopen and replay exactly once", async family => {
    const fixture = await seedAttempt(), receipts = await nativeUsage(family, fixture.request), consumer = new AiNativeUsageConsumer();
    expect(receipts.length).toBeGreaterThan(0); expect(receipts.at(-1)?.marker).toBe("FINAL");
    for (const receipt of receipts) expect((await repository().withSystem(tx => consumer.record(tx, fixture.request.attempt_id, receipt, NOW))).inserted).toBe(true);
    // New repository and consumer instances read the committed PostgreSQL rows.
    const reopened = repository(), replay = new AiNativeUsageConsumer();
    for (const receipt of [...receipts].reverse()) {
      const repeated = await Promise.all([0, 1].map(() => reopened.withSystem(tx => replay.record(tx, fixture.request.attempt_id, receipt, NOW + 1))));
      expect(repeated.map(result => result.inserted)).toEqual([false, false]);
    }
    const rows = await reopened.withSystem(tx => tx.sessionUsage(fixture.session));
    expect(rows).toHaveLength(receipts.length);
    const facts = await reopened.withSystem(tx => tx.usageFactsByAttempts([fixture.request.attempt_id]));
    expect(facts).toHaveLength(receipts.length);
    expect(facts.every(f => f.cost_state === "UNKNOWN" && f.pricing_ref === null)).toBe(true);
    expect(new Set(rows.map(r => `${r.provider_request_ref}:${r.usage_revision}`)).size).toBe(receipts.length);
    expect(aggregateUsage(rows)).toMatchObject({ final: true, counters: { ordinary_input_tokens: 12, cache_read_input_tokens: 0,
      cache_write_input_tokens: family === "anthropic" ? 0 : null, input_total_tokens: family === "anthropic" ? 12 : null, output_tokens: 3 } });
  });
  it("receipt and typed facts roll back together, then settle once", async () => {
    const fixture = await seedAttempt(), [receipt] = await nativeUsage("openai", fixture.request), consumer = new AiNativeUsageConsumer();
    expect(receipt).toBeDefined();
    await expect(repository().withSystem(async tx => {
      expect((await consumer.record(tx, fixture.request.attempt_id, receipt, NOW)).inserted).toBe(true);
      expect(await tx.usageFactsByAttempts([fixture.request.attempt_id])).toHaveLength(1);
      throw new Error("N4 intentional transaction rollback");
    })).rejects.toThrow();
    expect(await repository().withSystem(tx => tx.sessionUsage(fixture.session))).toEqual([]);
    expect(await repository().withSystem(tx => tx.usageFactsByAttempts([fixture.request.attempt_id]))).toEqual([]);
    expect((await repository().withSystem(tx => consumer.record(tx, fixture.request.attempt_id, receipt, NOW))).inserted).toBe(true);
    expect(await repository().withSystem(tx => tx.sessionUsage(fixture.session))).toHaveLength(1);
    expect(await repository().withSystem(tx => tx.usageFactsByAttempts([fixture.request.attempt_id]))).toHaveLength(1);
  });
  it.each(["absent", "zero"] as const)("%s usage remains distinct in actual PostgreSQL", async mode => {
    const fixture = await seedAttempt(), receipts = await nativeUsage("deepseek", fixture.request, mode), consumer = new AiNativeUsageConsumer();
    for (const receipt of receipts) await repository().withSystem(tx => consumer.record(tx, fixture.request.attempt_id, receipt, NOW));
    const rows = await repository().withSystem(tx => tx.sessionUsage(fixture.session)), total = aggregateUsage(rows);
    expect(total.counters).toEqual({ ordinary_input_tokens: mode === "zero" ? 0 : null, cache_read_input_tokens: mode === "zero" ? 0 : null,
      cache_write_input_tokens: null, input_total_tokens: null, output_tokens: mode === "zero" ? 0 : null });
    expect(total.availability).toBe(mode === "zero" ? "PARTIAL" : "NOT_REPORTED");
    expect(await repository().withSystem(tx => tx.usageFactsByAttempts([fixture.request.attempt_id]))).toHaveLength(receipts.length);
  });
  it("EOF retains partial reported usage with no FINAL settlement", async () => {
    const fixture = await seedAttempt(), receipts = await nativeUsage("anthropic", fixture.request, "eof"), consumer = new AiNativeUsageConsumer();
    expect(receipts).toHaveLength(1); expect(receipts[0].marker).toBe("CUMULATIVE_SNAPSHOT");
    await repository().withSystem(tx => consumer.record(tx, fixture.request.attempt_id, receipts[0], NOW));
    const rows = await repository().withSystem(tx => tx.sessionUsage(fixture.session));
    expect(aggregateUsage(rows)).toMatchObject({ final: false, availability: "PARTIAL", counters: { ordinary_input_tokens: 12,
      cache_read_input_tokens: null, cache_write_input_tokens: null, input_total_tokens: null, output_tokens: 0 } });
    expect(await repository().withSystem(tx => tx.usageFactsByAttempts([fixture.request.attempt_id]))).toHaveLength(1);
  });
});
