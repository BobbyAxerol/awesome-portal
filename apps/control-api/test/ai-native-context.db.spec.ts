/**
 * S7-B2 · migration 154 (capsule exports, the COMPACTION index and the
 * COMPACTION-only append-only guard on `checkpoints`) and the context v1
 * send on a disposable PostgreSQL database.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 154 applies
 * with the capsule table, its target and append-only guards, SELECT/INSERT
 * runtime grants and the named shape CHECK (no name equals
 * `<table>_<column>_check` of another column, DX-192); the partial index and
 * the trigger exist; UPDATE / DELETE of a COMPACTION checkpoint is refused
 * (55000) while other checkpoint kinds are untouched; a context v1 send
 * commits its COMPACTION checkpoint and SUMMARY exposure rows in the send
 * transaction, and a failing SUMMARY row rolls the checkpoint back with it;
 * the S7-9 page reads through the partial index; a capsule export writes one
 * row through the composite unit and the table refuses another target,
 * a foreign session owner and any rewrite.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AiNativeCapsulesRepository } from "../src/ai-native/capsules/capsules.repository";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { buildCompaction } from "../src/ai-native/context/compaction";
import { AiNativeContextPlanner, type PreparedAttemptContext } from "../src/ai-native/context/context-planner";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeContextService } from "../src/ai-native/context/context.service";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ExposureRow } from "../src/ai-native/session.store";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_context_${randomUUID().replaceAll("-", "")}`;
const RUN = `rrun_${"4".repeat(32)}`;
let keySeq = 0;
const key = () => `context-db-key-${String(++keySeq).padStart(6, "0")}`;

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

describe.skipIf(!baseUrl)("AI Native S7-B2 · context v1 and capsules on disposable PostgreSQL (migration 154)", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let contextRepository: AiNativeContextRepository;
  let planner: AiNativeContextPlanner;
  let sessions: AiNativeSessionService;
  let messages: AiNativeMessageService;
  let contexts: AiNativeContextService;
  let capsules: AiNativeCapsulesService;
  let clock: StepClock;
  const a = { actorUserId: "usr_context_db_a" };
  const b = { actorUserId: "usr_context_db_b" };
  const WS = "ws_context_db_a";
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8, FEATURE_AI_NATIVE_READOUT: "true",
    FEATURE_AI_NATIVE_CAPSULES: "true", AI_NATIVE_CAPSULE_MAX_REFS: 64,
  };

  /** Twelve completed CHAT tasks (USER + AGENT turns of 2 000 chars), older than any send; returns the turns oldest first. */
  async function seedHistory(sessionId: string) {
    return sessionRepository.withSystem(async (tx) => {
      const context = (await tx.getContext(sessionId, 1))!;
      const turns: Array<{ turn_id: string; task_id: string }> = [];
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
          turns.push({ turn_id: turnId, task_id: taskId });
        }
      }
      return turns;
    });
  }

  const exposure = (sessionId: string, turn: { turn_id: string; task_id: string }, over: Partial<ExposureRow> = {}): ExposureRow => ({
    exposure_id: newAiNativeId("exp"), workspace_id: WS, session_id: sessionId, task_id: turn.task_id, turn_id: turn.turn_id, tool_call_id: "tc_1", channel: "TOOL",
    operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN }, complete: true, truncated: false, lane_state: null,
    delivered_at_utc_ms: clock.t - 500_000, policy: "EXPOSED", ...over,
  });

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [b.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'MEMBER')", [WS, b.actorUserId]);
    clock = new StepClock();
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    planner = new AiNativeContextPlanner(contextRepository, config as never);
    const fanout = new AiNativeEventsFanout();
    const gateway = new AgentGateway(sessionRepository, new UnavailableBridge(), fanout, clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessionRepository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    sessions = new AiNativeSessionService(sessionRepository, fanout, clock);
    messages = new AiNativeMessageService(sessionRepository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" }, null, planner);
    contexts = new AiNativeContextService(contextRepository, clock, config as never);
    capsules = new AiNativeCapsulesService(new AiNativeCapsulesRepository(database, sessionRepository, profileRepository, experimentsRepository), clock, config as never);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 154: capsule table with guards and SELECT/INSERT grants, named shape CHECK, COMPACTION index and COMPACTION-only trigger", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.capsule_exports') IS NOT NULL AS present,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_capsule_exports_target_guard') AS target_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_capsule_exports_append_only_guard') AS append_only_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_checkpoints_compaction_append_only_guard'
                AND tgrelid = 'ai_native.checkpoints'::regclass) AS compaction_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.capsule_exports', 'SELECT') AS can_select,
        has_table_privilege('portal_research_runtime', 'ai_native.capsule_exports', 'INSERT') AS can_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.capsule_exports', 'UPDATE') AS can_update,
        has_table_privilege('portal_research_runtime', 'ai_native.capsule_exports', 'DELETE') AS can_delete
    `);
    expect(shape.rows[0]).toEqual({ present: true, target_guard: true, append_only_guard: true, compaction_guard: true, can_select: true, can_insert: true,
      can_update: false, can_delete: false });
    const names = await database.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE conrelid = 'ai_native.capsule_exports'::regclass AND contype = 'c' ORDER BY conname`);
    const list = names.rows.map((row) => row.conname);
    expect(list).toContain("capsule_exports_manifest_shape_check");
    expect(list).toContain("capsule_exports_target_check");
    expect(list).toContain("capsule_exports_manifest_check");
    expect(new Set(list).size).toBe(list.length);
    const index = await database.query<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE schemaname = 'ai_native' AND indexname = 'ai_native_checkpoints_compaction_idx'");
    expect(index.rows[0]?.indexdef).toMatch(/\(task_id, created_at DESC\) WHERE \(kind = 'COMPACTION'::text\)/);
    const trigger = await database.query<{ def: string }>("SELECT pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname = 'ai_native_checkpoints_compaction_append_only_guard'");
    expect(trigger.rows[0].def).toMatch(/BEFORE DELETE OR UPDATE ON ai_native\.checkpoints FOR EACH ROW WHEN \(+old\.kind = 'COMPACTION'::text\)+ EXECUTE FUNCTION ai_native\.prevent_append_only_mutation\(\)/i);
  });

  it("a context v1 send commits its COMPACTION checkpoint and SUMMARY rows in the send transaction; COMPACTION rows are append-only, other kinds untouched", async () => {
    const created = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    const sessionId = created.session.session_id;
    const turns = await seedHistory(sessionId);
    await sessionRepository.withSystem(async (tx) => {
      await tx.insertExposure(exposure(sessionId, turns[1]));
      await tx.insertExposure(exposure(sessionId, turns[3], { policy: "EXPOSURE_REQUIRES_REVIEW", complete: false }));
    });
    const sent = await messages.send(a, sessionId, { client_message_id: key(), idempotency_key: key(), text: "long history", mode: "ASK", context_revision: 1 });
    const checkpoint = await database.query<{ checkpoint_id: string; turn_id: string; attempt_id: string; payload: Record<string, any> }>(
      "SELECT checkpoint_id, turn_id, attempt_id, payload FROM ai_native.checkpoints WHERE task_id = $1 AND kind = 'COMPACTION'", [sent.task.task_id]);
    expect(checkpoint.rows).toHaveLength(1);
    expect(checkpoint.rows[0]).toMatchObject({ turn_id: sent.attempt.turn_id, attempt_id: sent.attempt.attempt_id });
    expect(checkpoint.rows[0].payload.covers.turn_count).toBe(12);
    expect(checkpoint.rows[0].payload.exposure_closure.policy).toBe("EXPOSURE_REQUIRES_REVIEW");
    const summary = await database.query<{ policy: string; turn_id: string }>("SELECT policy, turn_id FROM ai_native.exposure_events WHERE session_id = $1 AND channel = 'SUMMARY'", [sessionId]);
    expect(summary.rows).toEqual([{ policy: "EXPOSURE_REQUIRES_REVIEW", turn_id: sent.attempt.turn_id }]);
    const stored = await database.query<{ context_plan: Record<string, any> }>("SELECT context_plan FROM ai_native.turn_attempts WHERE attempt_id = $1", [sent.attempt.attempt_id]);
    expect(stored.rows[0].context_plan.context.compaction_checkpoint_id).toBe(checkpoint.rows[0].checkpoint_id);

    const id = checkpoint.rows[0].checkpoint_id;
    expect(await sqlState(database.query("UPDATE ai_native.checkpoints SET payload = '{}'::jsonb WHERE checkpoint_id = $1", [id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.checkpoints WHERE checkpoint_id = $1", [id]))).toBe("55000");
    const tool = newAiNativeId("chk");
    await database.query(`INSERT INTO ai_native.checkpoints (checkpoint_id, task_id, turn_id, attempt_id, kind, tool_call_id, payload, created_at)
      VALUES ($1, $2, $3, NULL, 'TOOL_REQUEST', 'tc_db', '{"name":"x"}'::jsonb, now())`, [tool, turns[1].task_id, turns[1].turn_id]);
    expect(await sqlState(database.query("UPDATE ai_native.checkpoints SET payload = '{\"name\":\"y\"}'::jsonb WHERE checkpoint_id = $1", [tool]))).toBeUndefined();

    // S7-9 through the partial index.
    const page = await contexts.compactions(a, sessionId, undefined);
    expect(page.body.items.map((item) => item.checkpoint_id)).toEqual([id]);
  });

  it("a failing SUMMARY row rolls the COMPACTION checkpoint back with it (one transaction)", async () => {
    const created = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    const sessionId = created.session.session_id;
    const turns = await seedHistory(sessionId);
    const sent = await messages.send(a, sessionId, { client_message_id: key(), idempotency_key: key(), text: "plain", mode: "ASK", context_revision: 1 });
    const bad = exposure(sessionId, turns[1], { group: "not_a_group" as never });
    const payload = buildCompaction({ previous: null, coveredTurns: [{ turn_id: turns[0].turn_id, role: "USER" }], basis: { instruction_pack_digest: "d", pins_digest: "p" }, reason: "THRESHOLD",
      facts: { pinned_refs: [], experiment_ids: [], plan_revision_ids: [], approval_ids: [], command_ids: [], records: [], tool_checkpoints: [], exposures: [bad] } });
    const checkpointId = newAiNativeId("chk");
    const prepared = { pending: { checkpoint_id: checkpointId, payload, sources: [bad] } } as unknown as PreparedAttemptContext;
    const failed = await contextRepository.withActor(a, "write", async (unit) => {
      const session = (await unit.session.getSession(sessionId))!;
      await planner.commit(unit, prepared, { session, taskId: sent.task.task_id, turnId: sent.attempt.turn_id, attemptId: sent.attempt.attempt_id, now: clock.now() });
    }).then(() => null, (error: unknown) => error);
    expect(failed).not.toBeNull();
    expect((await database.query("SELECT 1 FROM ai_native.checkpoints WHERE checkpoint_id = $1", [checkpointId])).rows).toHaveLength(0);
    expect((await database.query("SELECT 1 FROM ai_native.exposure_events WHERE session_id = $1 AND channel = 'SUMMARY'", [sessionId])).rows).toHaveLength(0);
  });

  it("a capsule export writes one row through the composite unit; the table refuses another target, a foreign owner and any rewrite", async () => {
    const created = await sessions.create(a, { workspace_id: WS, mode: "ASK", initial_context: { refs: [{ ref_kind: "RUN", ref: RUN }] }, idempotency_key: key() }, WS);
    const sessionId = created.session.session_id;
    const receipt = await capsules.create(a, WS, { session_id: sessionId, selection: { alpha_id: "a-context-db", experiment_ids: [], run_ids: [RUN], record_ids: [], include_decisions: false },
      target: "WORKSPACE_DOWNLOAD", idempotency_key: key() });
    expect(receipt).toMatchObject({ ref_count: 1, redacted_count: 0, egress: { provider_egress: "NONE" } });
    const row = await database.query<{ target: string; manifest: Record<string, unknown>; selection: Record<string, unknown> }>(
      "SELECT target, manifest, selection FROM ai_native.capsule_exports WHERE capsule_id = $1", [receipt.capsule_id]);
    expect(row.rows[0]).toMatchObject({ target: "WORKSPACE_DOWNLOAD", manifest: { capsule_id: receipt.capsule_id, manifest_digest: receipt.manifest_digest } });
    expect((await capsules.read(a, WS, receipt.capsule_id)).body.refs).toEqual([{ kind: "RUN", id: RUN, state: null, body_digest: null }]);

    const clone = (over: Record<string, unknown>) => {
      const values = { capsule_id: newAiNativeId("cap"), workspace_id: WS, session_id: sessionId, actor_user_id: a.actorUserId, target: "WORKSPACE_DOWNLOAD", ...over };
      const manifest = { ...row.rows[0].manifest, capsule_id: values.capsule_id };
      return database.query(`INSERT INTO ai_native.capsule_exports (capsule_id, workspace_id, session_id, actor_user_id, target, selection, manifest, manifest_digest, ref_count,
        redacted_count, created_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, 1, 0, $9)`,
      [values.capsule_id, values.workspace_id, values.session_id, values.actor_user_id, values.target, JSON.stringify(row.rows[0].selection), JSON.stringify(manifest),
        receipt.manifest_digest, Date.now()]);
    };
    expect(await sqlState(clone({}))).toBeUndefined();
    expect(await sqlState(clone({ target: "PROVIDER" }))).toBe("23514");
    expect(await sqlState(clone({ actor_user_id: b.actorUserId }))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.capsule_exports SET ref_count = 0 WHERE capsule_id = $1", [receipt.capsule_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.capsule_exports WHERE capsule_id = $1", [receipt.capsule_id]))).toBe("55000");
  });
});
