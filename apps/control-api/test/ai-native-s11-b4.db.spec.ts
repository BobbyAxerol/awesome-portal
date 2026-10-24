/**
 * S11-B4 · migration 161 on a disposable PostgreSQL database: research
 * branches (BR-85), evaluation scope revisions (BR-112) and capsule imports
 * (BR-83), plus the capsule list index (BR-116).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the three tables exist
 * with their target guard, append-only triggers and SELECT/INSERT runtime
 * grants; the purpose-named constraints and the list index exist; the
 * branches service creates, replays and lists a branch through the
 * repositories and the child's exposure page inherits the parent's rows up to
 * the branch point; the scope switch writes a gapless revision; the capsule
 * list pages and an import round-trips through the repository; the guard
 * refuses another owner's parent, a turn of another session, a wrong depth, a
 * scope seq gap, a scope inherited from a foreign branch and an import into
 * another user's session (23514); rows are append-only (55000).
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeBranchesService } from "../src/ai-native/branches/branches.service";
import { AiNativeCapsulesRepository } from "../src/ai-native/capsules/capsules.repository";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeExposureService } from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ExposureRow } from "../src/ai-native/session.store";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11b4_${randomUUID().replaceAll("-", "")}`;
const WS = "ws_s11b4_db_a";
const ALPHA = "a-s11b4-db";
const RUN = `rrun_${"1".repeat(32)}`;
let keySeq = 0;
const key = (prefix = "s11b4-db") => `${prefix}-${String(++keySeq).padStart(6, "0")}`;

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

const config = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_BRANCHES: "true", FEATURE_AI_NATIVE_CAPSULES: "true",
  FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_CAPSULE_IMPORT: "true", AI_NATIVE_CAPSULE_MAX_REFS: 64, AI_NATIVE_CAPSULE_RETENTION_MS: 0,
};

describe.skipIf(!baseUrl)("AI Native S11-B4 · migration 161 on disposable PostgreSQL", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let branches: AiNativeBranchesService;
  let capsules: AiNativeCapsulesService;
  let exposures: AiNativeExposureService;
  const clock = new StepClock();
  const a = { actorUserId: "usr_s11b4_db_a" };
  const b = { actorUserId: "usr_s11b4_db_b" };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    for (const user of [a, b]) {
      await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [user.actorUserId]);
    }
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [WS, a.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER')", [WS, a.actorUserId, b.actorUserId]);
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    const contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    sessions = new AiNativeSessionService(sessionRepository, new AiNativeEventsFanout(), clock);
    branches = new AiNativeBranchesService(contextRepository, clock, config as never);
    capsules = new AiNativeCapsulesService(new AiNativeCapsulesRepository(database, sessionRepository, profileRepository, experimentsRepository), clock, config as never);
    exposures = new AiNativeExposureService(sessionRepository, clock, config as never);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  const newSession = async (actor = a) => (await sessions.create(actor, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS)).session.session_id;
  /** One finished CHAT task with a USER and an AGENT turn; returns the AGENT turn and its completion time. */
  const settle = (sessionId: string, owner = a) => sessionRepository.withSystem(async (tx) => {
    const context = (await tx.getContext(sessionId, 1))!;
    const at = clock.t - 500_000;
    const taskId = newAiNativeId("tsk");
    await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
      binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [{ ref_kind: "RUN", ref: RUN }] },
      created_by: owner.actorUserId, created_at: at, updated_at: at, stopped_at: null });
    let agentTurnId = "";
    for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
      const turnId = newAiNativeId("trn");
      await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
        text: `${role} turn`, context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
      if (role === "AGENT") agentTurnId = turnId;
    }
    return { taskId, agentTurnId, completedAt: at + 1 };
  });
  const exposure = (sessionId: string, turn: { taskId: string; agentTurnId: string }, deliveredAt: number): ExposureRow => ({
    exposure_id: newAiNativeId("exp"), workspace_id: WS, session_id: sessionId, task_id: turn.taskId, turn_id: turn.agentTurnId, tool_call_id: "tc_1", channel: "TOOL",
    operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN, revision: "r1" },
    complete: true, truncated: false, lane_state: null, delivered_at_utc_ms: deliveredAt, policy: "EXPOSED",
  });

  it("applies migration 161: three append-only tables with the target guard, SELECT/INSERT grants, purpose-named constraints and the list index", async () => {
    for (const table of ["branches", "evaluation_scopes", "capsule_imports"]) {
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
      expect(shape.rows[0], table).toEqual({ present: true, target_guard: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const constraints = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname IN ('branches_lineage_shape_check', 'branches_child_unique', 'evaluation_scopes_seq_unique', 'capsule_imports_refs_shape_check') ORDER BY conname`);
    expect(constraints.rows.map((row) => row.conname)).toEqual(["branches_child_unique", "branches_lineage_shape_check", "capsule_imports_refs_shape_check", "evaluation_scopes_seq_unique"]);
    const index = await database.query("SELECT 1 FROM pg_indexes WHERE schemaname = 'ai_native' AND indexname = 'ai_native_capsule_exports_session_idx'");
    expect(index.rowCount).toBe(1);
  });

  it("BR-85 / BR-112 through the repositories: create, replay and list a branch; the child inherits the parent's exposure up to the branch point; a scope switch", async () => {
    const parent = await newSession();
    const settled = await settle(parent);
    const early = exposure(parent, settled, settled.completedAt - 10);
    const late = exposure(parent, settled, settled.completedAt + 10);
    await sessionRepository.withSystem(async (tx) => { await tx.insertExposure(early); await tx.insertExposure(late); });
    await branches.switchRetrospective(a, WS, parent, { expected_seq: 0, reason: "look back", idempotency_key: key() });
    const idem = key();
    const created = await branches.create(a, WS, parent, { reason: "shorter lookback", idempotency_key: idem });
    expect(created.branch).toMatchObject({ parent_session_id: parent, parent_turn_id: settled.agentTurnId, depth: 1, root_session_id: parent });
    expect(await branches.create(a, WS, parent, { reason: "shorter lookback", idempotency_key: idem })).toMatchObject({ replayed: true, branch: created.branch });
    const child = created.child_session.session_id;
    const list = await branches.list(a, WS, child);
    expect(list.body).toMatchObject({ parent: { branch_id: created.branch.branch_id }, inherited_exposure: { sessions: 1 } });
    expect((await branches.scope(a, WS, child)).body).toMatchObject({ mode: "RETROSPECTIVE", seq: 1, inherited_from_branch_id: created.branch.branch_id });
    const page = await exposures.list(a, child, undefined);
    expect(page.body.items.map((item) => item.exposure_id)).toEqual([early.exposure_id]);
    expect(page.body.items[0]).toMatchObject({ inherited_from_branch: { branch_id: created.branch.branch_id, parent_session_id: parent } });
  });

  it("BR-116 / BR-83 through the repository: the list pages newest first and an exported manifest imports as untrusted reference data", async () => {
    const sessionId = await newSession();
    const made: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      made.push((await capsules.create(a, WS, { session_id: sessionId, target: "WORKSPACE_DOWNLOAD", idempotency_key: key(),
        selection: { alpha_id: ALPHA, experiment_ids: [], run_ids: [], record_ids: [], include_decisions: true } })).capsule_id);
    }
    const listed = await capsules.list(a, WS, sessionId, undefined);
    expect(listed.body.items.map((item) => item.capsule_id)).toEqual([...made].reverse());
    const manifest = (await capsules.read(a, WS, made[0]!)).body;
    const imported = await capsules.importCapsule(a, WS, { session_id: sessionId, manifest: manifest as unknown as Record<string, unknown>, idempotency_key: key() });
    expect(imported).toMatchObject({ trust: "UNTRUSTED_REFERENCE_DATA", instructions: "NONE", digest_verified: true, source_capsule_id: made[0] });
    expect((await capsules.readImport(a, WS, imported.import_id)).body.import_id).toBe(imported.import_id);
  });

  it("the guard refuses another owner, a foreign turn, a wrong depth, a seq gap, a foreign inherited branch and a foreign import session (23514); rows are append-only (55000)", async () => {
    const parent = await newSession();
    const settled = await settle(parent);
    const other = await newSession();
    const otherTurn = await settle(other);
    const theirs = await newSession(b);
    const child = await newSession();
    const now = clock.now();
    const insertBranch = (over: Record<string, unknown>) => {
      const row = { branch_id: newAiNativeId("brn"), workspace_id: WS, parent_session_id: parent, parent_turn_id: settled.agentTurnId, parent_checkpoint_id: null,
        parent_context_revision: 1, parent_through_utc_ms: settled.completedAt, child_session_id: child, root_session_id: parent, depth: 1, created_by: a.actorUserId,
        reason: null, created_at_utc_ms: now, ...over };
      return database.query(`INSERT INTO ai_native.branches (branch_id, workspace_id, parent_session_id, parent_turn_id, parent_checkpoint_id, parent_context_revision,
        parent_through_utc_ms, child_session_id, root_session_id, depth, created_by, reason, created_at_utc_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [row.branch_id, row.workspace_id, row.parent_session_id, row.parent_turn_id, row.parent_checkpoint_id, row.parent_context_revision, row.parent_through_utc_ms,
        row.child_session_id, row.root_session_id, row.depth, row.created_by, row.reason, row.created_at_utc_ms]);
    };
    expect(await sqlState(insertBranch({ child_session_id: theirs }))).toBe("23514");
    expect(await sqlState(insertBranch({ parent_turn_id: otherTurn.agentTurnId }))).toBe("23514");
    expect(await sqlState(insertBranch({ depth: 2 }))).toBe("23514");
    const scope = (sessionId: string, seq: number, inherited: string | null = null) => database.query(`INSERT INTO ai_native.evaluation_scopes
      (scope_id, workspace_id, session_id, seq, mode, inherited_from_branch_id, reason, actor_user_id, created_at_utc_ms) VALUES ($1,$2,$3,$4,'RETROSPECTIVE',$5,'r',$6,$7)`,
    [newAiNativeId("esc"), WS, sessionId, seq, inherited, a.actorUserId, now]);
    expect(await sqlState(scope(other, 2))).toBe("23514");
    const created = await branches.create(a, WS, parent, { idempotency_key: key() });
    expect(await sqlState(scope(other, 1, created.branch.branch_id))).toBe("23514");
    await scope(other, 1);
    expect(await sqlState(database.query(`INSERT INTO ai_native.capsule_imports (import_id, workspace_id, session_id, actor_user_id, source_capsule_id, source_manifest_digest,
      alpha_id, trust, refs, ref_count, redacted_count, redactions, created_at_utc_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,'UNTRUSTED_REFERENCE_DATA','[]'::jsonb,0,0,$8::jsonb,$9)`,
    [newAiNativeId("cim"), WS, theirs, a.actorUserId, newAiNativeId("cap"), `sha256:${"a".repeat(64)}`, ALPHA,
      JSON.stringify({ NOT_READABLE: 0, RETRACTED: 0, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0, INVALID_REF: 0 }), now]))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.branches SET reason = 'x' WHERE branch_id = $1", [created.branch.branch_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.evaluation_scopes WHERE session_id = $1", [other]))).toBe("55000");
  });
});
