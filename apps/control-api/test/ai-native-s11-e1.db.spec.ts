/**
 * S11-E1 · the server lane of two wave-2 leftovers on a disposable
 * PostgreSQL database (one database for this file).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves:
 * - C2 leftover (A: §5.3): the whole provider conformance scenario list
 *   (S01…S15, O1…O3) runs through the PostgreSQL repositories — session,
 *   drafts, experiments, profile, provider and context — with the provider
 *   test adapter in the adapter slot; every persisted fact a scenario checks
 *   is read back by SQL (`view()`), each harness on its own workspace and
 *   actor so the scenarios share the database without sharing state; the
 *   labels stay `PASS · test adapter` / `PASS · fixture` (S02 reads the
 *   labelled FIXTURE evidence reader); nothing claims a real provider.
 * - C3 leftover (BR-108): the repositories count their committed write
 *   statements per store (`db_write_rate`), and a rolled back unit counts
 *   nothing.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AI_NATIVE_OPS_METRICS } from "../src/ai-native/metrics/ops-metrics";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository"; // S11-K2 (A: 5.9)
import { type ConformanceBackend, type ConformanceStateView, type ConformanceStores, conformanceHarnessWith, planBlockRefs } from "../src/ai-native/provider/conformance/harness";
import { CONFORMANCE_SCENARIOS, runProviderSmoke } from "../src/ai-native/provider/conformance/scenarios";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11e1_${randomUUID().replaceAll("-", "")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

/** Wall-clock based (the rows are compared with database time by nothing here, but TTL rules stay realistic); 5 ms per read. */
class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

let harnessSeq = 0;

/**
 * The repository backend of one harness: a fresh workspace and actor (seeded once, before the first write), the shared
 * repositories, SQL reads of everything the scenarios check (filtered by the workspace), and a membership delete as the
 * world action of S14.
 */
function repositoryBackend(database: Pool, stores: ConformanceStores): ConformanceBackend {
  harnessSeq += 1;
  const tag = `${harnessSeq}_${randomUUID().slice(0, 8)}`;
  const workspaceId = `ws_s11e1_db_${tag}`;
  const actor = { actorUserId: `usr_s11e1_db_${tag}` };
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
    const turns = await rows<{ turn_id: string; text: string | null }>(`SELECT t.turn_id, t.text FROM ai_native.turns t ${OF_WS.replace("{alias}", "t")}`);
    const tasks = await rows<{ task_id: string; state: string; state_reason: string | null }>(
      `SELECT k.task_id, k.state, k.state_reason FROM ai_native.tasks k ${OF_WS.replace("{alias}", "k")}`);
    const checkpoints = await rows<ConformanceStateView["checkpoints"][number]>(
      `SELECT c.checkpoint_id, c.kind, c.attempt_id, c.tool_call_id, c.payload FROM ai_native.checkpoints c JOIN ai_native.tasks k ON k.task_id = c.task_id
        ${OF_WS.replace("{alias}", "k")} ORDER BY c.created_at, c.checkpoint_id`);
    const interactions = await rows<{ interaction_id: string; status: string; kind: string; revision: number | string; card: unknown }>(
      `SELECT i.interaction_id, i.status, i.kind, i.revision, i.card FROM ai_native.interactions i ${OF_WS.replace("{alias}", "i")} ORDER BY i.created_at, i.interaction_id`);
    const events = await rows<{ type: string; payload: Record<string, unknown> }>(
      `SELECT e.type, e.payload FROM ai_native.events e ${OF_WS.replace("{alias}", "e")} ORDER BY e.created_at, e.session_id, e.sequence`);
    const usage = await rows<{ attempt_id: string; usage_revision: number | string; availability: string; cache_read_input_tokens: number | string | null }>(
      `SELECT u.attempt_id, u.usage_revision, u.availability, u.cache_read_input_tokens FROM ai_native.usage_receipts u
        JOIN ai_native.turn_attempts a ON a.attempt_id = u.attempt_id JOIN ai_native.turns t ON t.turn_id = a.turn_id ${OF_WS.replace("{alias}", "t")}
        ORDER BY u.created_at, u.usage_id`);
    return {
      attempts: Object.fromEntries(attempts.map((row) => [row.attempt_id, { status: row.status, terminal_reason: row.terminal_reason }])),
      turns: Object.fromEntries(turns.map((row) => [row.turn_id, { text: row.text }])),
      tasks: Object.fromEntries(tasks.map((row) => [row.task_id, { state: row.state, state_reason: row.state_reason }])),
      checkpoints,
      interactions: interactions.map((row) => ({ ...row, revision: Number(row.revision) })),
      exposures: await rows<{ session_id: string | null }>("SELECT session_id FROM ai_native.exposure_events WHERE workspace_id = $1"),
      events,
      usage: usage.map((row) => ({ attempt_id: row.attempt_id, usage_revision: Number(row.usage_revision), availability: row.availability,
        cache_read_input_tokens: row.cache_read_input_tokens === null ? null : Number(row.cache_read_input_tokens) })),
      bindings: await rows<{ attempt_id: string }>("SELECT attempt_id FROM ai_native.provider_attempt_bindings WHERE workspace_id = $1 ORDER BY created_at_utc_ms, binding_id"),
      invalidations: await rows<{ reason: string }>("SELECT reason FROM ai_native.provider_cache_invalidations WHERE workspace_id = $1 AND actor_user_id = $2 ORDER BY created_at_utc_ms",
        [workspaceId, actor.actorUserId]),
      draftRevisions: await rows("SELECT revision_id FROM ai_native.draft_revisions WHERE workspace_id = $1"),
      proposals: await rows("SELECT proposal_id FROM ai_native.proposals WHERE workspace_id = $1"),
      experiments: await rows("SELECT experiment_id FROM ai_native.experiments WHERE workspace_id = $1"),
      planRevisions: await rows("SELECT plan_revision_id FROM ai_native.plan_revisions WHERE workspace_id = $1"),
      approvals: await rows("SELECT approval_id FROM ai_native.approvals WHERE workspace_id = $1"),
      commands: await rows("SELECT command_id FROM ai_native.dispatch_commands WHERE workspace_id = $1"),
      // A3-H (A3 §14.2): the stored delivery plans, so S13's host check reads them here too.
      plan_block_refs: planBlockRefs(await rows<{ attempt_id: string; context_plan: unknown }>(
        `SELECT a.attempt_id, a.context_plan FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id ${OF_WS.replace("{alias}", "t")}`)),
    };
  };
  return {
    stores,
    workspaceId,
    actor,
    ready: () => (seeded ??= seed()),
    sessionCreated: () => undefined,
    revokeMembership: async () => {
      await database.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, actor.actorUserId]);
    },
    view,
  };
}

describe.skipIf(!baseUrl)("AI Native S11-E1 · the conformance scenarios and the write counter on disposable PostgreSQL", () => {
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
      // S11-K2 (A: 5.9): the review path on the repositories (S13's positive reviews.submit branch persists a READY review by SQL).
      memoryTables: new AiNativeMemoryRepository(database, session, profiles, experiments),
    };
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("runs every conformance scenario through the repositories: 18 PASS (17 test adapter, S02 fixture), each checked by SQL", async () => {
    AI_NATIVE_OPS_METRICS.reset();
    const summary = await runProviderSmoke({ harness: (options) => conformanceHarnessWith(repositoryBackend(database, stores), { ...options, clock: new StepClock() }) });
    const failures = summary.results.filter((result) => result.status !== "PASS").map((result) => `${result.id}: ${result.reason}`);
    expect(failures).toEqual([]);
    expect(summary.totals).toEqual({ PASS: CONFORMANCE_SCENARIOS.length, FAIL: 0, NOT_RUN: 0 });
    expect(summary.results.map((result) => [result.id, result.label])).toEqual(CONFORMANCE_SCENARIOS.map((scenario) =>
      [scenario.id, scenario.id === "S02_EVIDENCE_READ" || /* S11-K2 (A: 5.9) */ scenario.id === "S13_COMPACTION_AND_REVIEW_REQUESTS" ? "PASS · fixture" : "PASS · test adapter"]));
    expect(summary.lane).toBe("TEST_ADAPTER");
    // C3 leftover (BR-108): the repositories counted their committed writes per store while the scenarios ran.
    const writes = Object.fromEntries(AI_NATIVE_OPS_METRICS.snapshot().counters.map((row) => [row.labels.store, row.writes]));
    for (const store of ["session", "drafts", "experiments", "provider", "context"]) expect(writes[store] ?? 0, store).toBeGreaterThan(0);
  }, 300_000);

  it("counts nothing for a unit that rolls back (a duplicate idempotency key, 23505 → AI_NATIVE_IDEMPOTENCY_CONFLICT)", async () => {
    const backend = repositoryBackend(database, stores);
    await backend.ready();
    AI_NATIVE_OPS_METRICS.reset();
    const session = stores.store as AiNativeSessionRepository;
    const receipt = { workspace_id: backend.workspaceId, idempotency_key: `s11e1-dup-${randomUUID()}`, operation_id: "aiNativeSessionCreateV1", actor_user_id: backend.actor.actorUserId,
      request_digest: "sha256:".padEnd(71, "0"), response: { ok: true }, created_at: Date.now() };
    await session.withActor({ actorUserId: backend.actor.actorUserId, workspaceId: backend.workspaceId }, "write", (tx) => tx.insertCommandReceipt(receipt as never));
    const counted = AI_NATIVE_OPS_METRICS.snapshot().counters.find((row) => row.labels.store === "session")?.writes;
    expect(counted).toBe(1);
    const refused = await session.withActor({ actorUserId: backend.actor.actorUserId, workspaceId: backend.workspaceId }, "write", (tx) => tx.insertCommandReceipt(receipt as never))
      .then(() => null, (error: { code?: string }) => error.code);
    expect(refused).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    expect(AI_NATIVE_OPS_METRICS.snapshot().counters.find((row) => row.labels.store === "session")?.writes).toBe(1);
  });
});
