/**
 * S9-Q2 (DX-272, `G:1902`, `G:1908`) · migration proof on disposable
 * PostgreSQL databases: a fresh database up through 156 in order, and a
 * database stopped at 154, seeded with S7 rows (the S7 DB spec seeds:
 * session, turn, usage receipt, observation, rejected decision, retraction,
 * review attempt, compaction checkpoint, capsule export), then upgraded with
 * 155 and 156.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the runner applies
 * every migration file once, in file order, and 145…156 are the last twelve;
 * at 154 no 155 / 156 object exists; after 155 and 156 every S7 row is byte
 * for byte the same (row digests per table), every S7 read (snapshot,
 * activity, usage, profile, exposures, review, compactions, capsule) answers
 * the same body and ETag, no constraint, trigger, index, function or grant of
 * 145…154 is renamed, dropped or redefined (only new tables and their guard
 * functions appear), and every append-only guard still raises 55000. `-- Down`
 * sections retain data by design and are not executed (the runner only
 * migrates up, `src/cli/migrate.ts`). Uses named constraints only.
 */

import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AiNativeCapsulesRepository } from "../src/ai-native/capsules/capsules.repository";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeContextService } from "../src/ai-native/context/context.service";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeReviewEvidenceRead } from "../src/ai-native/memory/memory.contract";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeExposureService } from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase } from "./harness";

/**
 * node-pg-migrate's declarations sit behind conditional exports the CommonJS
 * resolver of this package cannot read (`test/harness.ts:1` fails `tsc` on
 * that import); the narrow local shape of `src/cli/migrate.ts` is used instead.
 */
type MigrateRunner = (options: { databaseUrl: string; dir: string; direction: "up"; migrationsTable: string; count: number; noLock: boolean;
  log: (line: string) => void }) => Promise<unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migrate = (require("node-pg-migrate") as { runner: MigrateRunner }).runner;

const baseUrl = process.env.TEST_DATABASE_URL;
const suffix = randomUUID().replaceAll("-", "");
const freshName = `portal_ainative_upfresh_${suffix}`;
const upgradeName = `portal_ainative_up154_${suffix}`;
const MIGRATIONS_DIR = join(__dirname, "..", "migrations");
/** The runner's own order (node-pg-migrate `compareMigrationFileNames`): numeric prefix, then a numeric, punctuation-blind locale compare. */
const runnerOrder = (a: string, b: string) => Number(a.split("_")[0]) - Number(b.split("_")[0])
  || a.localeCompare(b, undefined, { usage: "sort", numeric: true, sensitivity: "variant", ignorePunctuation: true });
const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort(runnerOrder);
const MIGRATION_NAMES = MIGRATION_FILES.map((name) => name.replace(/\.sql$/, ""));
const AI_NATIVE_NAMES = MIGRATION_NAMES.filter((name) => /^1723680000(14[5-9]|15[0-6])_ai-native-/.test(name));
const UPTO_154 = MIGRATION_NAMES.findIndex((name) => name.startsWith("1723680000154_")) + 1;
/** Tables 155 and 156 add (their absence at 154 and their presence after are asserted). */
const S8_TABLES = ["provider_attempt_bindings", "egress_consents", "egress_consent_revocations", "session_provider_preferences", "usage_receipt_facts"] as const;
const S8_FUNCTIONS = ["provider_binding_target_guard", "egress_revocation_target_guard", "provider_preference_target_guard"] as const;
const RUN = `rrun_${"9".repeat(32)}`;
const REV = `p13r1_${"b".repeat(64)}`;
const ALPHA = "a-upgrade-db";
let keySeq = 0;
const key = () => `upgrade-db-key-${String(++keySeq).padStart(6, "0")}`;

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

/** Steps 3 ms per read while seeding; `freeze()` pins it for the reads that are compared across the upgrade. */
class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  frozen: number | null = null;
  override now(): number {
    if (this.frozen !== null) return this.frozen;
    this.t += 3;
    return this.t;
  }
}

/** The scope-only readiness read, scripted as in the S7 memory DB spec: the pinned run is AVAILABLE at one revision. */
const findings: AiNativeFindingCheckPort = {
  async checkValues() {
    return [];
  },
  async evidenceRead(_scope, runIds): Promise<AiNativeReviewEvidenceRead[]> {
    return runIds.map((runId) => ({ run_id: runId, revision: REV, readiness: "COMPLETE", availability_state: "AVAILABLE" }));
  },
};

async function runUp(databaseUrl: string, count: number): Promise<void> {
  await migrate({ databaseUrl, dir: MIGRATIONS_DIR, direction: "up", migrationsTable: "pgmigrations", count, noLock: true, log: () => {} });
}

async function appliedNames(database: Pool): Promise<string[]> {
  return (await database.query<{ name: string }>("SELECT name FROM pgmigrations ORDER BY id")).rows.map((row) => row.name);
}

async function aiNativeTables(database: Pool): Promise<string[]> {
  return (await database.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'ai_native' AND table_type = 'BASE TABLE'`)).rows.map((row) => row.table_name).sort();
}

/** Row count and an order-independent digest of every row's text, per ai_native table. */
async function rowDigests(database: Pool): Promise<Record<string, { rows: number; digest: string }>> {
  const out: Record<string, { rows: number; digest: string }> = {};
  for (const table of await aiNativeTables(database)) {
    const result = await database.query<{ rows: number; digest: string }>(`SELECT count(*)::int AS rows,
      md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text), '')) AS digest FROM ai_native."${table.replaceAll('"', '""')}" t`);
    out[table] = result.rows[0];
  }
  return out;
}

/** Constraints, triggers, indexes, functions and runtime grants of the ai_native schema, one line each. */
async function catalog(database: Pool): Promise<string[]> {
  const lines: string[] = [];
  const constraints = await database.query<{ line: string }>(`SELECT 'constraint ' || conrelid::regclass::text || ' ' || conname::text || ' ' || contype::text || ' ' || pg_get_constraintdef(oid) AS line
    FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace`);
  const triggers = await database.query<{ line: string }>(`SELECT 'trigger ' || tgname::text || ' ' || pg_get_triggerdef(t.oid) AS line
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal`);
  const indexes = await database.query<{ line: string }>("SELECT 'index ' || indexname::text || ' ' || indexdef AS line FROM pg_indexes WHERE schemaname = 'ai_native'");
  const functions = await database.query<{ line: string }>(`SELECT 'function ' || proname::text || ' ' || md5(pg_get_functiondef(oid)) AS line
    FROM pg_proc WHERE pronamespace = 'ai_native'::regnamespace AND prokind = 'f'`);
  const grants = await database.query<{ line: string }>(`SELECT 'grant ' || grantee::text || ' ' || table_name::text || ' ' || privilege_type::text AS line
    FROM information_schema.role_table_grants WHERE table_schema = 'ai_native' AND grantee = 'portal_research_runtime'`);
  for (const result of [constraints, triggers, indexes, functions, grants]) lines.push(...result.rows.map((row) => row.line));
  return lines.sort();
}

/** True when a catalog line belongs to an object of 155 / 156: on one of their tables, a grant on one, or one of their guard functions. */
const isS8Object = (line: string) =>
  S8_TABLES.some((table) => line.includes(`ai_native.${table} `) || line.startsWith(`grant portal_research_runtime ${table} `))
  || S8_FUNCTIONS.some((fn) => line.startsWith(`function ${fn} `));

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

describe.skipIf(!baseUrl)("AI Native S9-Q2 · fresh database up through 156 in order (DX-272)", () => {
  let database: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${freshName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(freshName));
    database = new Pool({ connectionString: databaseUrlFor(freshName), max: 4 });
  }, 180_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${freshName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("records every migration file once, in file order; 145…156 are the last twelve, each applied after the previous", async () => {
    expect(AI_NATIVE_NAMES).toHaveLength(12);
    expect(MIGRATION_NAMES.slice(-12)).toEqual(AI_NATIVE_NAMES);
    const applied = await appliedNames(database);
    expect(applied).toEqual(MIGRATION_NAMES);
    expect([...applied].sort()).toEqual([...new Set(applied)].sort());
    const order = await database.query<{ name: string; run_on: Date }>("SELECT name, run_on FROM pgmigrations WHERE name = ANY($1::text[]) ORDER BY id", [AI_NATIVE_NAMES]);
    expect(order.rows.map((row) => row.name)).toEqual(AI_NATIVE_NAMES);
    for (let index = 1; index < order.rows.length; index += 1) {
      expect(order.rows[index].run_on.getTime()).toBeGreaterThanOrEqual(order.rows[index - 1].run_on.getTime());
    }
    const tables = await aiNativeTables(database);
    for (const table of S8_TABLES) expect(tables, table).toContain(table);
  });
});

describe.skipIf(!baseUrl)("AI Native S9-Q2 · upgrade 154 → 156 with S7 rows (DX-272)", () => {
  let database: Pool;
  let clock: StepClock;
  let sessionRepository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let profiles: AiNativeProfileService;
  let reviews: AiNativeReviewsService;
  let contexts: AiNativeContextService;
  let capsules: AiNativeCapsulesService;
  let exposures: AiNativeExposureService;
  const a = { actorUserId: "usr_upgrade_db_a" };
  const WS = "ws_upgrade_db_a";
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
    FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8, FEATURE_AI_NATIVE_CAPSULES: "true", AI_NATIVE_CAPSULE_MAX_REFS: 64,
  };
  const ids = { chat: "", review: "", reviewSession: "", compaction: "", capsule: "", capsuleSession: "" };
  let readAt: number | undefined;
  let before154: { digests: Record<string, { rows: number; digest: string }>; catalog: string[]; reads: Record<string, string>; tables: string[] };

  /** Twelve completed CHAT tasks older than any send (the S7 context DB spec seed), so the next v1 send writes a COMPACTION checkpoint. */
  async function seedHistory(sessionId: string): Promise<void> {
    await sessionRepository.withSystem(async (tx) => {
      const context = (await tx.getContext(sessionId, 1))!;
      for (let index = 0; index < 12; index += 1) {
        const at = clock.t - 1_000_000 + index * 10;
        const taskId = newAiNativeId("tsk");
        await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
          binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [] },
          created_by: a.actorUserId, created_at: at, updated_at: at, stopped_at: null });
        for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
          const turnId = newAiNativeId("trn");
          await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
            text: `${role} ${index} `.padEnd(2_000, "x"), context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
        }
      }
    });
  }

  /** Every S7 read the upgrade must leave byte for byte, at a frozen clock. */
  async function s7Reads(): Promise<Record<string, string>> {
    // One instant for both reads, a second after the last seeded write.
    readAt ??= clock.t + 1_000;
    clock.frozen = readAt;
    try {
      const out: Record<string, string> = {};
      const put = (name: string, read: { body: unknown; etag?: string }) => {
        out[name] = JSON.stringify({ body: read.body, etag: read.etag ?? null });
      };
      put("chat.snapshot", await sessions.snapshot(a, ids.chat, null));
      put("chat.activity", await sessions.activity(a, ids.chat, { after_seq: 0, limit: 200 }));
      put("chat.usage", await sessions.usage(a, ids.chat));
      put("chat.exposures", await exposures.list(a, ids.chat, undefined));
      put("compaction.session.snapshot", await sessions.snapshot(a, ids.compaction, null));
      put("compaction.compactions", await contexts.compactions(a, ids.compaction, undefined));
      put("profile", await profiles.profile(a, WS, ALPHA, undefined));
      put("review", await reviews.get(a, WS, ids.review));
      put("review.session.activity", await sessions.activity(a, ids.reviewSession, { after_seq: 0, limit: 200 }));
      put("capsule", await capsules.read(a, WS, ids.capsule));
      return out;
    } finally {
      clock.frozen = null;
    }
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${upgradeName}`); } finally { await admin.end(); }
    expect(UPTO_154).toBeGreaterThan(12);
    await runUp(databaseUrlFor(upgradeName), UPTO_154);
    database = new Pool({ connectionString: databaseUrlFor(upgradeName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    clock = new StepClock();
    // The S7 wiring (no provider, usage v2 or materializer argument): the S8 code with the S8 flags off.
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    const contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    const planner = new AiNativeContextPlanner(contextRepository, config as never);
    const fanout = new AiNativeEventsFanout();
    const gateway = new AgentGateway(sessionRepository, new UnavailableBridge(), fanout, clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessionRepository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    sessions = new AiNativeSessionService(sessionRepository, fanout, clock);
    const plainMessages = new AiNativeMessageService(sessionRepository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" });
    const v1Messages = new AiNativeMessageService(sessionRepository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" }, null, planner);
    profiles = new AiNativeProfileService(profileRepository, clock, undefined, config as never, findings);
    const memory = new AiNativeMemoryRepository(database, sessionRepository, profileRepository, experimentsRepository);
    reviews = new AiNativeReviewsService(memory, clock, findings, null, null, config as never);
    contexts = new AiNativeContextService(contextRepository, clock, config as never);
    capsules = new AiNativeCapsulesService(new AiNativeCapsulesRepository(database, sessionRepository, profileRepository, experimentsRepository), clock, config as never);
    exposures = new AiNativeExposureService(sessionRepository, clock);

    // Chat (145): a session, a sent turn, a usage receipt.
    const chat = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    ids.chat = chat.session.session_id;
    const sent = await plainMessages.send(a, ids.chat, { client_message_id: key(), idempotency_key: key(), text: "hello before the upgrade", mode: "ASK", context_revision: 1 });
    await sessionRepository.withSystem((tx) => tx.insertUsageReceipt({
      usage_id: newAiNativeId("usg"), attempt_id: sent.attempt.attempt_id, provider_request_ref: "preq_upgrade_1", receipt_ref: "rcpt_upgrade_1",
      usage_revision: 1, cumulative: true, final: true, ordinary_input_tokens: 10, cache_read_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 2, availability: "REPORTED", pricing_ref: null, raw_ref: null, created_at: clock.now(),
    }));
    // Profile (147, 153): an observation, a rejected decision, a retracted note.
    await profiles.createObservation(a, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "kept across the upgrade", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null },
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: 1_790_500_000_000 }] });
    const decision = await profiles.createDecision(a, WS, { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait for evidence", refs: [], assessment_ids: [] });
    await profiles.rejectDecision(a, WS, decision.record_id, { reason: "edit instead", idempotency_key: key() });
    const note = await profiles.createObservation(a, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "a duplicate note", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null },
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: 1_790_500_000_000 }] });
    await profiles.retractRecord(a, WS, note.record_id, { reason: "duplicate", idempotency_key: key() });
    // Review (153): a review attempt on a BUILD session.
    const reviewSession = await sessions.create(a, { workspace_id: WS, mode: "BUILD", initial_context: { refs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }] },
      idempotency_key: key() }, WS);
    ids.reviewSession = reviewSession.session.session_id;
    ids.review = (await reviews.request(a, WS, { session_id: ids.reviewSession, scope: { run_ids: [RUN] }, idempotency_key: key() })).review_id;
    // Context v1 (154): history, then one v1 send that commits a COMPACTION checkpoint.
    const compaction = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    ids.compaction = compaction.session.session_id;
    await seedHistory(ids.compaction);
    await v1Messages.send(a, ids.compaction, { client_message_id: key(), idempotency_key: key(), text: "long history", mode: "ASK", context_revision: 1 });
    // Capsule (154): one refs-only export.
    const capsuleSession = await sessions.create(a, { workspace_id: WS, mode: "ASK", initial_context: { refs: [{ ref_kind: "RUN", ref: RUN }] }, idempotency_key: key() }, WS);
    ids.capsuleSession = capsuleSession.session.session_id;
    ids.capsule = (await capsules.create(a, WS, { session_id: ids.capsuleSession,
      selection: { alpha_id: ALPHA, experiment_ids: [], run_ids: [RUN], record_ids: [], include_decisions: false }, target: "WORKSPACE_DOWNLOAD", idempotency_key: key() })).capsule_id;

    // Reads first: a read that wrote would then show up as a changed digest at the second read, never as an upgrade change.
    const reads = await s7Reads();
    before154 = { reads, digests: await rowDigests(database), catalog: await catalog(database), tables: await aiNativeTables(database) };
    await runUp(databaseUrlFor(upgradeName), Infinity);
  }, 240_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${upgradeName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("stopped at 154 without any 155 / 156 object; the upgrade applies exactly 155 then 156", async () => {
    for (const table of S8_TABLES) expect(before154.tables, table).not.toContain(table);
    expect(before154.catalog.filter((line) => S8_FUNCTIONS.some((fn) => line.startsWith(`function ${fn} `)))).toEqual([]);
    const applied = await appliedNames(database);
    expect(applied).toEqual(MIGRATION_NAMES);
    expect(applied.slice(UPTO_154)).toEqual(MIGRATION_NAMES.filter((name) => /^172368000015[56]_/.test(name)));
    const tables = await aiNativeTables(database);
    expect(tables).toEqual([...before154.tables, ...S8_TABLES].sort());
  });

  it("keeps every S7 row byte for byte (row count and digest per table) and writes nothing into the new tables", async () => {
    const after = await rowDigests(database);
    const seeded = Object.entries(before154.digests).filter(([, value]) => value.rows > 0).map(([table]) => table);
    for (const table of ["sessions", "tasks", "turns", "turn_attempts", "events", "usage_receipts", "profile_records", "decision_states", "record_retractions",
      "review_attempts", "checkpoints", "capsule_exports"]) {
      expect(seeded, `seeded ${table}`).toContain(table);
    }
    for (const [table, value] of Object.entries(before154.digests)) expect(after[table], table).toEqual(value);
    for (const table of S8_TABLES) expect(after[table], table).toEqual({ rows: 0, digest: "d41d8cd98f00b204e9800998ecf8427e" });
  });

  it("answers every S7 read with the same body and ETag after 155 and 156", async () => {
    const after = await s7Reads();
    expect(Object.keys(after)).toEqual(Object.keys(before154.reads));
    for (const [name, value] of Object.entries(before154.reads)) expect(after[name], name).toBe(value);
  });

  it("renames, drops or redefines no constraint, trigger, index, function or grant of 145…154; only 155 / 156 objects are new", async () => {
    const after = await catalog(database);
    const missing = before154.catalog.filter((line) => !after.includes(line));
    expect(missing).toEqual([]);
    const added = after.filter((line) => !before154.catalog.includes(line));
    expect(added.length).toBeGreaterThan(0);
    expect(added.filter((line) => !isS8Object(line))).toEqual([]);
    // DX-192 names of 155 / 156: purpose-named table CHECKs, never `<table>_<column>_check` for a table constraint.
    const named = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname IN ('usage_receipt_facts_basis_shape_check', 'usage_receipt_facts_buckets_shape_check', 'egress_consents_classes_shape_check',
        'provider_attempt_bindings_consents_shape_check') ORDER BY conname`);
    expect(named.rows.map((row) => row.conname)).toEqual(["egress_consents_classes_shape_check", "provider_attempt_bindings_consents_shape_check",
      "usage_receipt_facts_basis_shape_check", "usage_receipt_facts_buckets_shape_check"]);
  });

  it("still raises 55000 from every append-only guard on the S7 rows after the upgrade", async () => {
    const guarded = await database.query<{ table_name: string; def: string }>(`SELECT c.relname AS table_name, pg_get_triggerdef(t.oid) AS def
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal AND p.proname = 'prevent_append_only_mutation' ORDER BY c.relname`);
    const tested: string[] = [];
    for (const row of guarded.rows) {
      if (/\bWHEN\b/i.test(row.def) || !/\bDELETE\b/i.test(row.def)) continue;
      if ((before154.digests[row.table_name]?.rows ?? 0) === 0) continue;
      const table = `ai_native."${row.table_name.replaceAll('"', '""')}"`;
      const client = await database.connect();
      try {
        await client.query("BEGIN");
        const state = await sqlState(client.query(`DELETE FROM ${table} WHERE ctid = (SELECT ctid FROM ${table} LIMIT 1)`));
        await client.query("ROLLBACK");
        expect(state, `${row.table_name} DELETE`).toBe("55000");
      } finally {
        client.release();
      }
      tested.push(row.table_name);
    }
    for (const table of ["events", "usage_receipts", "record_retractions", "review_attempts", "capsule_exports"]) expect(tested, table).toContain(table);
    // The COMPACTION-only guard of 154 (WHEN old.kind = 'COMPACTION').
    const compaction = await database.query<{ checkpoint_id: string }>("SELECT checkpoint_id FROM ai_native.checkpoints WHERE kind = 'COMPACTION' LIMIT 1");
    expect(compaction.rows).toHaveLength(1);
    expect(await sqlState(database.query("UPDATE ai_native.checkpoints SET payload = '{}'::jsonb WHERE checkpoint_id = $1", [compaction.rows[0].checkpoint_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.checkpoints WHERE checkpoint_id = $1", [compaction.rows[0].checkpoint_id]))).toBe("55000");
    expect(await sqlState(database.query("UPDATE ai_native.usage_receipts SET output_tokens = 0"))).toBe("55000");
    expect(await sqlState(database.query("UPDATE ai_native.decision_states SET reason = 'changed' WHERE reason = 'edit instead'"))).toBe("55000");
  });
});
