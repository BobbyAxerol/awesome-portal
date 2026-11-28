/**
 * S11-K3 · migration 170 and the clock-free capability invalidation key on a
 * disposable PostgreSQL database (code audit C-L11, C-L6).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. A database stopped just before
 * 170 is seeded through the services with every row kind the new guards
 * judge (a scope switch, a branch from a parent with a compaction checkpoint
 * and its inherited RETROSPECTIVE row, invalidation rows with a session and
 * an attempt); then 170 is applied. Proves: the migration applies on those
 * rows and changes none of them (row digests), adds its two functions and
 * three triggers and no grant; the same service writes still pass after it;
 * each tightened rule refuses (23514) a row the 161 / 164 guards let through:
 * a scope written by a non-owner, an inherited row that is not the child's
 * first RETROSPECTIVE revision, a branch naming another session's
 * checkpoint, an invalidation naming another workspace's session or another
 * session's attempt. And: an invalidation row stamped by a replica whose
 * clock is behind still changes the shared key, so a second instance reads
 * again before its TTL.
 */

import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AgentBridgePort } from "../src/ai-native/bridge/contract";
import { AiNativeBranchesService } from "../src/ai-native/branches/branches.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { ProviderTestAdapter } from "../src/ai-native/provider/conformance/test-adapter";
import { AiNativeProviderRepository } from "../src/ai-native/provider/provider.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ControlApiConfig } from "../src/config";

type MigrateRunner = (options: { databaseUrl: string; dir: string; direction: "up"; migrationsTable: string; count: number; noLock: boolean;
  log: (line: string) => void }) => Promise<unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migrate = (require("node-pg-migrate") as { runner: MigrateRunner }).runner;

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11k3_${randomUUID().replaceAll("-", "")}`;
const MIGRATIONS_DIR = join(__dirname, "..", "migrations");
const runnerOrder = (a: string, b: string) => Number(a.split("_")[0]) - Number(b.split("_")[0])
  || a.localeCompare(b, undefined, { usage: "sort", numeric: true, sensitivity: "variant", ignorePunctuation: true });
const MIGRATION_NAMES = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort(runnerOrder).map((name) => name.replace(/\.sql$/, ""));
const BEFORE_170 = MIGRATION_NAMES.findIndex((name) => name.startsWith("1723680000170_"));
const WS = "ws_s11k3_db_a";
const WS2 = "ws_s11k3_db_b";
const a = { actorUserId: "usr_s11k3_db_a" };
const b = { actorUserId: "usr_s11k3_db_b" };
let keySeq = 0;
const key = (prefix = "s11k3-db") => `${prefix}-${String(++keySeq).padStart(6, "0")}`;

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

const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_BRANCHES: "true" };
const TABLES = ["branches", "evaluation_scopes", "provider_cache_invalidations"] as const;

describe.skipIf(!baseUrl)("AI Native S11-K3 · migration 170 on rows the services wrote before it, and the clock-free invalidation key", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let providerRepository: AiNativeProviderRepository;
  let sessions: AiNativeSessionService;
  let branches: AiNativeBranchesService;
  const clock = new StepClock();
  let before: Record<string, { rows: number; digest: string }>;
  const seeded = { parent: "", child: "", branch: "", checkpoint: "", attempt: "", otherSession: "", otherAttempt: "", foreignSession: "" };

  const digests = async () => Object.fromEntries(await Promise.all(TABLES.map(async (table) => {
    const result = await database.query<{ rows: number; digest: string }>(
      `SELECT count(*)::int AS rows, md5(coalesce(string_agg(to_jsonb(t)::text, '|' ORDER BY to_jsonb(t)::text), '')) AS digest FROM ai_native.${table} t`);
    return [table, result.rows[0]] as const;
  })));
  const newSession = async (actor = a, workspace = WS) => (await sessions.create(actor, { workspace_id: workspace, mode: "ASK", idempotency_key: key() }, workspace)).session.session_id;
  /** One finished CHAT task (USER + AGENT turn), one attempt on the agent turn and one COMPACTION checkpoint of that task. */
  const settle = (sessionId: string, owner = a) => sessionRepository.withSystem(async (tx) => {
    const context = (await tx.getContext(sessionId, 1))!;
    const at = clock.t - 500_000;
    const taskId = newAiNativeId("tsk");
    await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
      binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [] },
      created_by: owner.actorUserId, created_at: at, updated_at: at, stopped_at: null });
    let agentTurnId = "";
    for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
      const turnId = newAiNativeId("trn");
      await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
        text: `${role} turn`, context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
      if (role === "AGENT") agentTurnId = turnId;
    }
    const attemptId = newAiNativeId("att");
    await tx.insertAttempt({ attempt_id: attemptId, turn_id: agentTurnId, ordinal: 1, bridge_version: null, request_key: `${agentTurnId}:${attemptId}`, status: "COMPLETED",
      terminal_reason: null, bridge_last_sequence: 0, started_at: at, ended_at: at + 1, prefix_fingerprint: null, context_plan: null });
    const checkpointId = newAiNativeId("chk");
    await tx.insertCheckpoint({ checkpoint_id: checkpointId, task_id: taskId, turn_id: agentTurnId, attempt_id: null, kind: "COMPACTION", tool_call_id: null,
      payload: { schema_version: "s11k3.seed", covered: 2 }, created_at: at });
    return { taskId, agentTurnId, attemptId, checkpointId };
  });
  const capability = () => new AiNativeCapabilityService(new ProviderTestAdapter(() => []) as AgentBridgePort, new AiNativeActorContextService(providerRepository), clock,
    { FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_EGRESS_POLICY: "", AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000 } as ControlApiConfig,
    providerRepository);

  beforeAll(async () => {
    expect(BEFORE_170).toBeGreaterThan(20);
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrate({ databaseUrl: databaseUrlFor(databaseName), dir: MIGRATIONS_DIR, direction: "up", migrationsTable: "pgmigrations", count: BEFORE_170, noLock: true, log: () => {} });
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    for (const user of [a, b]) {
      await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [user.actorUserId]);
    }
    for (const workspace of [WS, WS2]) {
      await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [workspace, a.actorUserId]);
      await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER')", [workspace, a.actorUserId, b.actorUserId]);
    }
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    const contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    providerRepository = new AiNativeProviderRepository(database, sessionRepository);
    sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    branches = new AiNativeBranchesService(contextRepository, clock, config as never);

    // Rows the services write at 169: a scope switch, a branch with a checkpoint and its inherited scope, invalidations with session and attempt.
    seeded.parent = await newSession();
    const settled = await settle(seeded.parent);
    seeded.checkpoint = settled.checkpointId;
    seeded.attempt = settled.attemptId;
    await branches.switchRetrospective(a, WS, seeded.parent, { expected_seq: 0, reason: "look back at 169", idempotency_key: key() });
    const created = await branches.create(a, WS, seeded.parent, { reason: "seed at 169", idempotency_key: key() });
    seeded.branch = created.branch.branch_id;
    seeded.child = created.child_session.session_id;
    const service = capability();
    await service.invalidatePersisted({ workspaceId: WS, actorUserId: a.actorUserId, sessionId: seeded.parent, attemptId: seeded.attempt }, "MEMBERSHIP_REVOKED");
    await service.invalidatePersisted({ workspaceId: WS, actorUserId: a.actorUserId }, "AUTH_REVOKED");
    seeded.otherSession = await newSession();
    seeded.otherAttempt = (await settle(seeded.otherSession)).attemptId;
    seeded.foreignSession = await newSession(a, WS2);
    before = await digests();
    expect(before.branches.rows).toBe(1);
    expect(before.evaluation_scopes.rows).toBe(2);
    expect(before.provider_cache_invalidations.rows).toBe(2);
    await migrate({ databaseUrl: databaseUrlFor(databaseName), dir: MIGRATIONS_DIR, direction: "up", migrationsTable: "pgmigrations", count: Infinity, noLock: true, log: () => {} });
  }, 240_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("170 applies on the rows the services wrote before it and changes none of them; two functions, three triggers, no grant", async () => {
    expect(await digests()).toEqual(before);
    const branch = await database.query<{ parent_checkpoint_id: string | null }>("SELECT parent_checkpoint_id FROM ai_native.branches WHERE branch_id = $1", [seeded.branch]);
    expect(branch.rows[0].parent_checkpoint_id).toBe(seeded.checkpoint);
    const triggers = await database.query<{ tgname: string }>(`SELECT tgname::text AS tgname FROM pg_trigger WHERE tgname = ANY($1::text[]) ORDER BY tgname`,
      [["ai_native_branches_tight_guard", "ai_native_evaluation_scopes_tight_guard", "ai_native_provider_cache_invalidations_target_guard"]]);
    expect(triggers.rows.map((row) => row.tgname)).toEqual(["ai_native_branches_tight_guard", "ai_native_evaluation_scopes_tight_guard", "ai_native_provider_cache_invalidations_target_guard"]);
    const functions = await database.query<{ proname: string }>(`SELECT proname::text AS proname FROM pg_proc WHERE pronamespace = 'ai_native'::regnamespace
      AND proname IN ('branch_scope_tight_guard', 'provider_invalidation_target_guard') ORDER BY proname`);
    expect(functions.rows.map((row) => row.proname)).toEqual(["branch_scope_tight_guard", "provider_invalidation_target_guard"]);
    for (const table of TABLES) {
      const grants = await database.query<{ u: boolean; d: boolean }>(`SELECT has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS u,
        has_table_privilege('portal_research_runtime', $1, 'DELETE') AS d`, [`ai_native.${table}`]);
      expect(grants.rows[0], table).toEqual({ u: false, d: false });
    }
  });

  it("after 170 the same service writes pass: scope switch, branch with a checkpoint and its inherited scope, invalidations with session and attempt", async () => {
    const parent = await newSession();
    const settled = await settle(parent);
    await branches.switchRetrospective(a, WS, parent, { expected_seq: 0, reason: "look back at 170", idempotency_key: key() });
    const created = await branches.create(a, WS, parent, { reason: "after 170", idempotency_key: key() });
    expect((await branches.scope(a, WS, created.child_session.session_id)).body).toMatchObject({ mode: "RETROSPECTIVE", seq: 1, inherited_from_branch_id: created.branch.branch_id });
    const row = await database.query<{ parent_checkpoint_id: string | null }>("SELECT parent_checkpoint_id FROM ai_native.branches WHERE branch_id = $1", [created.branch.branch_id]);
    expect(row.rows[0].parent_checkpoint_id).toBe(settled.checkpointId);
    const service = capability();
    await service.invalidatePersisted({ workspaceId: WS, actorUserId: a.actorUserId, sessionId: parent, attemptId: settled.attemptId }, "CAPABILITY_REVISION_CHANGED");
    const count = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.provider_cache_invalidations WHERE session_id = $1", [parent]);
    expect(count.rows[0].n).toBe(1);
  });

  it("each tightened rule refuses (23514) a row the 161 / 164 guards let through", async () => {
    const now = clock.now();
    const scope = (sessionId: string, actor: string, seq: number, mode: string, inherited: string | null) => database.query(`INSERT INTO ai_native.evaluation_scopes
      (scope_id, workspace_id, session_id, seq, mode, inherited_from_branch_id, reason, actor_user_id, created_at_utc_ms) VALUES ($1,$2,$3,$4,$5,$6,'r',$7,$8)`,
    [newAiNativeId("esc"), WS, sessionId, seq, mode, inherited, actor, now]);
    // A member who does not own the session (161 checks only the workspace).
    const plain = await newSession();
    expect(await sqlState(scope(plain, b.actorUserId, 1, "RETROSPECTIVE", null))).toBe("23514");
    // An inherited row that is not RETROSPECTIVE (161 checks only the branch's child).
    const parent = await newSession();
    await settle(parent);
    const created = await branches.create(a, WS, parent, { reason: "causal parent", idempotency_key: key() });
    expect(await sqlState(scope(created.child_session.session_id, a.actorUserId, 1, "CAUSAL", created.branch.branch_id))).toBe("23514");
    await scope(created.child_session.session_id, a.actorUserId, 1, "RETROSPECTIVE", created.branch.branch_id);
    // A branch naming another session's compaction checkpoint.
    const parent2 = await newSession();
    const settled2 = await settle(parent2);
    const child2 = await newSession();
    const insertBranch = (checkpoint: string | null) => database.query(`INSERT INTO ai_native.branches (branch_id, workspace_id, parent_session_id, parent_turn_id,
      parent_checkpoint_id, parent_context_revision, parent_through_utc_ms, child_session_id, root_session_id, depth, created_by, reason, created_at_utc_ms)
      VALUES ($1,$2,$3,$4,$5,1,$6,$7,$3,1,$8,NULL,$9)`, [newAiNativeId("brn"), WS, parent2, settled2.agentTurnId, checkpoint, now - 10, child2, a.actorUserId, now]);
    expect(await sqlState(insertBranch(seeded.checkpoint))).toBe("23514");
    await insertBranch(settled2.checkpointId);
    // Invalidations: another workspace's session; another session's attempt.
    const invalidation = (sessionId: string | null, attemptId: string | null) => database.query(`INSERT INTO ai_native.provider_cache_invalidations
      (invalidation_id, workspace_id, actor_user_id, reason, session_id, attempt_id, created_at_utc_ms) VALUES ($1,$2,$3,'IDENTITY_CHANGED',$4,$5,$6)`,
    [newAiNativeId("pci"), WS, a.actorUserId, sessionId, attemptId, now]);
    expect(await sqlState(invalidation(seeded.foreignSession, null))).toBe("23514");
    expect(await sqlState(invalidation(seeded.parent, seeded.otherAttempt))).toBe("23514");
    await invalidation(seeded.otherSession, seeded.otherAttempt);
  });

  it("C-L6: a revoke stamped by a replica whose clock is behind still changes the shared key; the second instance reads again before its TTL", async () => {
    const first = capability();
    const second = capability();
    const bridgeReads = () => first.bridgeReads + second.bridgeReads;
    await first.read(WS2, b.actorUserId);
    await second.read(WS2, b.actorUserId);
    await second.read(WS2, b.actorUserId);
    expect(bridgeReads()).toBe(2);
    const stamp = clock.now();
    const insert = (at: number) => database.query(`INSERT INTO ai_native.provider_cache_invalidations
      (invalidation_id, workspace_id, actor_user_id, reason, session_id, attempt_id, created_at_utc_ms) VALUES ($1,$2,$3,'AUTH_REVOKED',NULL,NULL,$4)`,
    [newAiNativeId("pci"), WS2, b.actorUserId, at]);
    await insert(stamp);
    await second.read(WS2, b.actorUserId);
    expect(bridgeReads()).toBe(3);
    await insert(stamp - 3_600_000); // the slower replica's revoke: an hour behind
    await second.read(WS2, b.actorUserId);
    expect(bridgeReads()).toBe(4);
    await second.read(WS2, b.actorUserId);
    expect(bridgeReads()).toBe(4);
  });
});
