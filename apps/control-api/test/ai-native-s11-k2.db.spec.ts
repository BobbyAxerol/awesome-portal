/**
 * S11-K2 (A: 5.5) · question card timeout on a disposable PostgreSQL
 * database (one database for this file, every migration applied).
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac; the lead runs
 * it on the server test DB). Proves, on the repositories:
 * - migration 169: `interactions_status_check` gave way to
 *   `interactions_status_v2_check` (+ EXPIRED), the two expiry columns, the
 *   named shape check and the inline reason check reject a half-written
 *   expiry with 23514, and the sweep's partial index exists;
 * - `expirableInteractions` returns AWAITING_USER cards created at or before
 *   the cutoff only, oldest first;
 * - a reply past the TTL expires the card in its own unit and is refused 409
 *   `AI_NATIVE_INTERACTION_EXPIRED`; SQL shows the EXPIRED row with its time
 *   and reason, the stopped task, the cancelled attempt and the event tail;
 * - the sweep the turn worker runs expires a card by SQL and publishes the
 *   same events.
 * Model events come from the provider test adapter; nothing claims a real
 * provider. Written for PostgreSQL: casts `::text`, finite pool timeouts.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeInteractionExpiry } from "../src/ai-native/gateway/interaction-expiry";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { type ConformanceBackend, type ConformanceStateView, type ConformanceStores, conformanceHarnessWith } from "../src/ai-native/provider/conformance/harness";
import { ProviderTestAdapter, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11k2_${randomUUID().replaceAll("-", "")}`;
const TTL = 60_000;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

/** Wall-clock based, 5 ms per read; `t` moves time forward. */
class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

let harnessSeq = 0;

/** The S11-E1 repository backend, reduced to what these tests read: a fresh workspace and actor per harness, SQL views filtered by it. */
function repositoryBackend(database: Pool, stores: ConformanceStores): ConformanceBackend {
  harnessSeq += 1;
  const tag = `${harnessSeq}_${randomUUID().slice(0, 8)}`;
  const workspaceId = `ws_s11k2_db_${tag}`;
  const actor = { actorUserId: `usr_s11k2_db_${tag}` };
  let seeded: Promise<void> | null = null;
  const seed = async () => {
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`,
      [actor.actorUserId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [workspaceId, actor.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [workspaceId, actor.actorUserId]);
  };
  const rows = async <R>(sql: string, params: unknown[] = [workspaceId]): Promise<R[]> => (await database.query(sql, params)).rows as R[];
  const OF_WS = "JOIN ai_native.sessions s ON s.session_id = {alias}.session_id AND s.workspace_id = $1";
  const view = async (): Promise<ConformanceStateView> => {
    const attempts = await rows<{ attempt_id: string; status: string; terminal_reason: string | null }>(
      `SELECT a.attempt_id, a.status, a.terminal_reason FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id ${OF_WS.replace("{alias}", "t")}`);
    const tasks = await rows<{ task_id: string; state: string; state_reason: string | null }>(
      `SELECT k.task_id, k.state, k.state_reason FROM ai_native.tasks k ${OF_WS.replace("{alias}", "k")}`);
    const interactions = await rows<{ interaction_id: string; status: string; kind: string; revision: number | string; card: unknown }>(
      `SELECT i.interaction_id, i.status, i.kind, i.revision, i.card FROM ai_native.interactions i ${OF_WS.replace("{alias}", "i")} ORDER BY i.created_at, i.interaction_id`);
    return {
      attempts: Object.fromEntries(attempts.map((row) => [row.attempt_id, { status: row.status, terminal_reason: row.terminal_reason }])),
      turns: {},
      tasks: Object.fromEntries(tasks.map((row) => [row.task_id, { state: row.state, state_reason: row.state_reason }])),
      checkpoints: await rows<ConformanceStateView["checkpoints"][number]>(
        `SELECT c.checkpoint_id, c.kind, c.attempt_id, c.tool_call_id, c.payload FROM ai_native.checkpoints c JOIN ai_native.tasks k ON k.task_id = c.task_id
          ${OF_WS.replace("{alias}", "k")} ORDER BY c.created_at, c.checkpoint_id`),
      interactions: interactions.map((row) => ({ ...row, revision: Number(row.revision) })),
      exposures: [],
      events: await rows<{ type: string; payload: Record<string, unknown> }>(
        `SELECT e.type, e.payload FROM ai_native.events e ${OF_WS.replace("{alias}", "e")} ORDER BY e.created_at, e.session_id, e.sequence`),
      usage: [],
      bindings: [],
      invalidations: [],
      draftRevisions: [],
      proposals: [],
      experiments: [],
      planRevisions: [],
      approvals: await rows("SELECT approval_id FROM ai_native.approvals WHERE workspace_id = $1"),
      commands: await rows("SELECT command_id FROM ai_native.dispatch_commands WHERE workspace_id = $1"),
    };
  };
  return { stores, workspaceId, actor, ready: () => (seeded ??= seed()), sessionCreated: () => undefined, revokeMembership: async () => undefined, view };
}

const started = (): ScriptItem => ({ event: "turn.started", payload: {} });
const text = (value: string): ScriptItem => ({ event: "text.delta", payload: { block_index: 0, text: value } });
const end = (): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});
const question = (taskId: string): ScriptItem => ({ event: "interaction.requested", payload: {
  schema_version: "ai_native.user_interaction.v1", interaction_id: "interaction_focus", task_id: taskId, revision: 1, kind: "clarification", status: "AWAITING_USER",
  title: "Choose what to check first",
  questions: [{ id: "focus", type: "single_choice", options: [{ id: "gate", label: "Gate timing" }, { id: "entry", label: "Entry timing" }], allow_free_text: false, required: true }],
  effect: "CONTEXT_ONLY" } });
const awaitInteraction = (): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "AWAITING_INTERACTION", pending_tool_call_ids: [], pending_interaction_id: "interaction_focus", final_usage_receipt_id: null, notices: [] },
});

describe.skipIf(!baseUrl)("AI Native S11-K2 · question card timeout on disposable PostgreSQL (migration 169)", () => {
  let database: Pool;
  let stores: ConformanceStores;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    const session = new AiNativeSessionRepository(database);
    const profiles = new AiNativeProfileRepository(database);
    const experiments = new AiNativeExperimentsRepository(database);
    stores = {
      store: session,
      drafts: new AiNativeDraftsRepository(database),
      experimentsStore: experiments,
      providerStore: new AiNativeProviderRepository(database, session),
      contextStore: new AiNativeContextRepository(database, session, profiles, experiments),
      memoryTables: new AiNativeMemoryRepository(database, session, profiles, experiments),
    };
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  /** A chat whose scripted model asks one question card and waits, on the repositories, with the card TTL set. */
  async function waitingCard() {
    const clock = new StepClock();
    const adapter = new ProviderTestAdapter((context) => [started(), text("Which part should I check first?"), question(context.taskId), awaitInteraction(),
      started(), text("never reached after an expiry"), end()]);
    const backend = repositoryBackend(database, stores);
    const h = conformanceHarnessWith(backend, { adapter, provider: false, config: { AI_NATIVE_INTERACTION_TTL_MS: TTL }, clock });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "Is the gate late?");
    await h.worker.drain();
    const card = (await h.view()).interactions.find((row) => row.status === "AWAITING_USER")!;
    return { clock, h, session, sent, card, workspaceId: backend.workspaceId };
  }

  const interactionRow = async (id: string) => (await database.query<{ status: string; expired_at: Date | null; expiry_reason: string | null }>(
    "SELECT status::text AS status, expired_at, expiry_reason FROM ai_native.interactions WHERE interaction_id = $1", [id])).rows[0];

  it("migration 169: the widened status check, the expiry columns, the named checks and the sweep index exist; the 145 inline status check is gone", async () => {
    const columns = await database.query<{ column_name: string; data_type: string; is_nullable: string }>(`SELECT column_name, data_type, is_nullable
      FROM information_schema.columns WHERE table_schema = 'ai_native' AND table_name = 'interactions' AND column_name IN ('expired_at', 'expiry_reason') ORDER BY column_name`);
    expect(columns.rows).toEqual([{ column_name: "expired_at", data_type: "timestamp with time zone", is_nullable: "YES" },
      { column_name: "expiry_reason", data_type: "text", is_nullable: "YES" }]);
    const constraints = (await database.query<{ conname: string }>(`SELECT c.conname::text AS conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'ai_native' AND t.relname = 'interactions' AND c.contype = 'c'`)).rows.map((row) => row.conname);
    // S12-P2A (171): interactions_status_v2_check gave way to interactions_status_v3_check (every v2 value plus CANCELLED).
    expect(constraints).toEqual(expect.arrayContaining(["interactions_status_v3_check", "interactions_expiry_shape_check", "interactions_expiry_reason_check"]));
    expect(constraints).not.toContain("interactions_status_v2_check");
    expect(constraints).not.toContain("interactions_status_check");
    const index = await database.query<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE schemaname = 'ai_native' AND indexname = 'ai_native_interactions_expirable_idx'");
    expect(index.rows[0]?.indexdef).toMatch(/WHERE \(status = 'AWAITING_USER'::text\)/);
  });

  it("the checks refuse a half-written or foreign expiry with 23514; nothing changes", async () => {
    const { card } = await waitingCard();
    const attempt = (sql: string) => database.query(sql, [card.interaction_id]).then(() => null, (error: { code?: string; constraint?: string }) => [error.code, error.constraint]);
    expect(await attempt("UPDATE ai_native.interactions SET status = 'EXPIRED' WHERE interaction_id = $1")).toEqual(["23514", "interactions_expiry_shape_check"]);
    expect(await attempt("UPDATE ai_native.interactions SET expired_at = now(), expiry_reason = 'INTERACTION_TTL_ELAPSED' WHERE interaction_id = $1"))
      .toEqual(["23514", "interactions_expiry_shape_check"]);
    expect(await attempt("UPDATE ai_native.interactions SET status = 'EXPIRED', expired_at = now() WHERE interaction_id = $1")).toEqual(["23514", "interactions_expiry_shape_check"]);
    expect(await attempt("UPDATE ai_native.interactions SET status = 'EXPIRED', expired_at = now(), expiry_reason = 'bad reason' WHERE interaction_id = $1"))
      .toEqual(["23514", "interactions_expiry_reason_check"]);
    expect(await attempt("UPDATE ai_native.interactions SET status = 'TIMED_OUT' WHERE interaction_id = $1")).toEqual(["23514", "interactions_status_v3_check"]); // S12-P2A (171)
    expect(await interactionRow(card.interaction_id)).toEqual({ status: "AWAITING_USER", expired_at: null, expiry_reason: null });
  });

  it("expirableInteractions: AWAITING_USER cards created at or before the cutoff only, oldest first", async () => {
    const { card, clock } = await waitingCard();
    const created = (await database.query<{ created_at: Date }>("SELECT created_at FROM ai_native.interactions WHERE interaction_id = $1", [card.interaction_id])).rows[0]!.created_at.getTime();
    const session = stores.store as AiNativeSessionRepository;
    const before = await session.withSystem((tx) => tx.expirableInteractions!(created - 1, 16));
    expect(before.map((row) => row.interaction_id)).not.toContain(card.interaction_id);
    const at = await session.withSystem((tx) => tx.expirableInteractions!(created, 500));
    expect(at.map((row) => row.interaction_id)).toContain(card.interaction_id);
    expect(at.every((row) => row.status === "AWAITING_USER" && row.created_at <= created)).toBe(true);
    expect(at.map((row) => row.created_at)).toEqual([...at.map((row) => row.created_at)].sort((a, b) => a - b));
    expect(clock.t).toBeGreaterThan(created);
  });

  it("a reply past the TTL is refused 409 AI_NATIVE_INTERACTION_EXPIRED; SQL holds the EXPIRED row, the stopped task, the cancelled attempt and the event tail", async () => {
    const { clock, h, session, sent, card } = await waitingCard();
    clock.t += TTL;
    const refused = await h.messages.reply(h.actor, card.interaction_id, { revision: card.revision, answers: [{ question_id: "focus", option_ids: ["gate"], free_text: null }],
      skipped: false, idempotency_key: h.key("reply") }).then(() => null, (error: unknown) => error);
    expect(refused).toMatchObject({ code: "AI_NATIVE_INTERACTION_EXPIRED", status: 409 });
    const row = await interactionRow(card.interaction_id);
    expect([row?.status, row?.expired_at instanceof Date, row?.expiry_reason]).toEqual(["EXPIRED", true, "INTERACTION_TTL_ELAPSED"]);
    const view = await h.view();
    expect(view.tasks[sent.task.task_id]).toEqual({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    expect(view.attempts[sent.attempt.attempt_id]).toEqual({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect([view.approvals.length, view.commands.length]).toEqual([0, 0]);
    expect(view.checkpoints.filter((item) => item.kind === "INTERACTION").at(-1)?.payload).toMatchObject({ phase: "EXPIRED", effect: "NONE", ttl_ms: TTL });
    expect((await h.activity(session.session_id)).slice(-4).map((event) => event.type))
      .toEqual(["interaction.answered", "turn.cancelled", "task.state_changed", "snapshot.invalidated"]);
  });

  it("the sweep expires a card by SQL and publishes the same events (the turn worker's tick calls it)", async () => {
    const { clock, h, session, sent, card } = await waitingCard();
    const published: string[] = [];
    h.fanout.subscribe(session.session_id, (event) => { published.push(event.type); });
    const released: string[] = [];
    const expiry = new AiNativeInteractionExpiry(stores.store, h.fanout, { FEATURE_AI_NATIVE: "true", AI_NATIVE_INTERACTION_TTL_MS: TTL },
      { releaseExpired: async (attemptId) => { released.push(attemptId); } });
    expect(await expiry.sweep(clock.t + TTL)).toBeGreaterThanOrEqual(1);
    expect((await interactionRow(card.interaction_id))?.status).toBe("EXPIRED");
    expect((await h.view()).tasks[sent.task.task_id]).toEqual({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    expect(released).toContain(sent.attempt.attempt_id);
    expect(published).toEqual(["interaction.answered", "turn.cancelled", "task.state_changed", "snapshot.invalidated"]);
  });
});
