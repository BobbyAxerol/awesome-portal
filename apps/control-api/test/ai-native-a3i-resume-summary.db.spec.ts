/**
 * A3 §9.3 · Resume summary on a disposable PostgreSQL database.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves through the PostgreSQL
 * repositories and the real module readers (drafts, authoring, experiments,
 * analysis) that `GET sessions` reads every row's summary with a fixed number
 * of statements whatever the page size: the session list's pins come from
 * the current context row; the newest draft per session (DISTINCT ON), the
 * drafts named by pins, the newest validation per digest and per draft, the
 * registrations by digest, the newest experiment per session and its head
 * revision, the approvals of those heads, and per-session analysis tallies
 * (window count, internal previews excluded) are each one statement; the
 * statement count is the same for 3 and for 12 sessions; another
 * workspace's draft pinned by id is never read as this session's.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAuthoringRepository } from "../src/ai-native/authoring/authoring.repository";
import { AiNativeRegistrationService } from "../src/ai-native/authoring/registration.service";
import { AiNativeValidationService } from "../src/ai-native/authoring/validation.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeSessionListPageSchema } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3i_${randomUUID().replaceAll("-", "")}`;
let keySeq = 0;
const key = () => `a3i-db-key-${String(++keySeq).padStart(6, "0")}`;
const sha = (c: string) => `sha256:${c.repeat(64)}`;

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

/** Counts the statements a pool runs (the list's own and each reader's). */
function counted(pool: Pool): { pool: Pool; statements: string[] } {
  const statements: string[] = [];
  const wrap = <T extends { query: (...args: never[]) => unknown }>(target: T): T => new Proxy(target, {
    get(object, property, receiver) {
      if (property === "query") {
        return (...args: unknown[]) => {
          const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string })?.text ?? "";
          if (/^\s*(SELECT|WITH)/i.test(sql)) statements.push(sql.replace(/\s+/g, " ").trim());
          return (object.query as (...a: unknown[]) => unknown)(...args);
        };
      }
      if (property === "connect") {
        return async () => wrap(await object.connect() as never);
      }
      const value = Reflect.get(object, property, receiver);
      return typeof value === "function" ? value.bind(object) : value;
    },
  }) as T;
  return { pool: wrap(pool as never) as Pool, statements };
}

describe.skipIf(!baseUrl)("AI Native A3 §9.3 · Resume summary on disposable PostgreSQL", () => {
  let database: Pool;
  const a = { actorUserId: "usr_a3i_db_a", workspaceId: "ws_a3i_db_a" };
  const b = { actorUserId: "usr_a3i_db_b", workspaceId: "ws_a3i_db_b" };
  const clock = new AiNativeClock();
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_ANALYSIS: "true",
  } as const;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    await seedUser(database, b.actorUserId, b.workspaceId);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  function wire(pool: Pool) {
    const sessions = new AiNativeSessionRepository(pool);
    const draftsRepo = new AiNativeDraftsRepository(pool);
    const analysisRepo = new AiNativeAnalysisRepository(pool);
    const authoring = new AiNativeAuthoringRepository(pool, analysisRepo, draftsRepo);
    const validations = new AiNativeValidationService(authoring, {} as never, {} as never, {} as never, clock, config as never);
    const registrations = new AiNativeRegistrationService(authoring, {} as never, {} as never, {} as never, clock, config as never);
    const drafts = new AiNativeDraftsService(draftsRepo, clock, config, new AiNativeDraftTemplates(), sessions, null, registrations, validations);
    const experiments = new AiNativeExperimentsRepository(pool);
    const axis = new AiNativeExperimentAxis(experiments, { enabled: () => true } as never, clock);
    const analysis = Object.create(AiNativeAnalysisService.prototype) as AiNativeAnalysisService;
    Object.assign(analysis, { store: analysisRepo, clock, enabled: () => true });
    const service = new AiNativeSessionService(sessions, new AiNativeEventsFanout(), clock, undefined, null, analysis, drafts, axis);
    return { sessions, draftsRepo, authoring, drafts, experiments, analysisRepo, analysis, service };
  }

  it("reads the summary of every row in a fixed number of statements, by the snapshot's rules", async () => {
    const w = wire(database);
    const create = async (actor: typeof a, refs: { ref_kind: "ALPHA" | "RUN" | "DATASET"; ref: string }[] = []) =>
      (await w.service.create(actor, { mode: "BUILD", idempotency_key: key(), ...(refs.length > 0 ? { initial_context: { refs } } : {}) }, actor.workspaceId)).session.session_id;
    const s1 = await create(a, [{ ref_kind: "ALPHA", ref: "a_resume_db" }, { ref_kind: "DATASET", ref: "crypto-binance-1m" }]);
    const s2 = await create(a);
    const s3 = await create(a);
    const foreignSession = await create(b);

    const blank = async (actor: typeof a, sessionId: string, text: string) => {
      const { draft } = await w.drafts.create(actor, { origin: { kind: "BLANK" }, session_id: sessionId, idempotency_key: key() });
      const { receipt } = await w.drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: text, idempotency_key: key() });
      return { draftId: draft.draft_id, head: receipt.revision };
    };
    const older = await blank(a, s1, "older\n");
    const newer = await blank(a, s1, "newer\n");
    const s2Draft = await blank(a, s2, "s2\n");
    const foreign = await blank(b, foreignSession, "foreign\n");
    // s1 pins its older draft; s2 pins another workspace's draft (never read as its own) and falls back to its newest.
    const snap1 = await w.service.snapshot(a, s1, null);
    await w.service.patchContext(a, s1, { expected_revision: snap1.body.context.revision, pin: [{ ref_kind: "DRAFT", ref: older.draftId }] });
    const snap2 = await w.service.snapshot(a, s2, null);
    await w.service.patchContext(a, s2, { expected_revision: snap2.body.context.revision, pin: [{ ref_kind: "DRAFT", ref: foreign.draftId }] }).catch(() => null);

    // A PASS on the older draft's head bytes and a registration of s2's head bytes.
    const now = clock.now();
    const validationId = newAiNativeId("val");
    await w.authoring.withActor(a, "write", async (tx) => {
      await tx.insertValidation({ validation_id: validationId, workspace_id: a.workspaceId, draft_id: older.draftId, revision_id: older.head.revision_id, actor_user_id: a.actorUserId,
        session_id: s1, source_digest: older.head.source_digest, outcome: "PASS", statement: "gates passed", upstream_parse: {}, upstream_gates: {}, registry_match: null,
        e2_preview_ids: [], source_file_ref: "src_a3i", gate_receipt_id: "gr_a3i", expires_at_utc_ms: now + 3_600_000, created_at_utc_ms: now });
      const s2Validation = newAiNativeId("val");
      await tx.insertValidation({ validation_id: s2Validation, workspace_id: a.workspaceId, draft_id: s2Draft.draftId, revision_id: s2Draft.head.revision_id, actor_user_id: a.actorUserId,
        session_id: s2, source_digest: s2Draft.head.source_digest, outcome: "PASS", statement: "gates passed", upstream_parse: {}, upstream_gates: {}, registry_match: null,
        e2_preview_ids: [], source_file_ref: "src_a3i_2", gate_receipt_id: "gr_a3i_2", expires_at_utc_ms: now + 3_600_000, created_at_utc_ms: now });
      await tx.insertRegistration({ registration_id: newAiNativeId("reg"), workspace_id: a.workspaceId, draft_id: s2Draft.draftId, revision_id: s2Draft.head.revision_id,
        validation_id: s2Validation, actor_user_id: a.actorUserId, mode: "REUSED_EXISTING", recovered: false, alpha_id: "a-resume-db", alpha_version_id: "av_a_resume_db_1",
        version_label: "1.0.0", lifecycle_state: "DRAFT", source_digest: s2Draft.head.source_digest, gate_receipt_id: "gr_a3i_2", upstream: null, created_at_utc_ms: now });
    });

    // An experiment on s1 with two revisions (head INCOMPLETE, no approval).
    const experimentId = newAiNativeId("xpt");
    const headRevision = newAiNativeId("pl");
    await w.experiments.withActor(a, "write", async (tx) => {
      await tx.insertExperiment({ experiment_id: experimentId, workspace_id: a.workspaceId, owner_user_id: a.actorUserId, session_id: s1, question: "q", hypothesis: null,
        origin: "USER", created_by_task_id: null, created_by_turn_id: null, created_at_utc_ms: now } as never);
      const base = { experiment_id: experimentId, workspace_id: a.workspaceId, author: "USER", author_user_id: a.actorUserId, task_id: null, turn_id: null, spec: {}, manifest: null,
        missing: [], refusals: [], comparability: null, comparability_absence_reason: null, execution_manifest_digest: null, budget: {}, runtime: "REAL", created_at_utc_ms: now };
      const first = newAiNativeId("pl");
      await tx.insertPlanRevision({ ...base, plan_revision_id: first, seq: 1, parent_plan_revision_id: null, compilation_status: "DRAFT" } as never);
      await tx.insertPlanRevision({ ...base, plan_revision_id: headRevision, seq: 2, parent_plan_revision_id: first, compilation_status: "INCOMPLETE" } as never);
    });

    // Analyses on s1: two counted, the newest on its second attempt (RUNNING); s3 has none.
    const analysis = async (at: number) => {
      const id = newAiNativeId("an");
      await w.analysisRepo.withActor(a, "write", (tx) => tx.insertAnalysis({ analysis_id: id, workspace_id: a.workspaceId, session_id: s1, task_id: null, actor_user_id: a.actorUserId,
        origin: "USER", kind: "FORMULA", definition_version: "formula.v1", spec: { kind: "FORMULA", definition_version: "formula.v1" }, spec_digest: sha("1"), code_digest: sha("2"),
        binding_ref: null, source_kind: "REAL", labels_allowed: false, estimate: {}, allowance_grant_ref: null, idempotency_key: null, created_at_utc_ms: at } as never));
      return id;
    };
    await analysis(now);
    const newest = await analysis(now + 1);
    const first = newAiNativeId("ana");
    const second = newAiNativeId("ana");
    await w.analysisRepo.withActor(a, "write", async (tx) => {
      await tx.insertAttemptState({ attempt_id: first, seq: 1, analysis_id: newest, ordinal: 1, runner: "WORKER", fencing_token: 1, status: "QUEUED", reason_code: null, detail: null, at_utc_ms: now });
      await tx.insertAttemptState({ attempt_id: first, seq: 2, analysis_id: newest, ordinal: 1, runner: "WORKER", fencing_token: 1, status: "FAILED", reason_code: "WORKER_LOST", detail: {}, at_utc_ms: now + 1 });
      await tx.insertAttemptState({ attempt_id: second, seq: 1, analysis_id: newest, ordinal: 2, runner: "WORKER", fencing_token: 2, status: "QUEUED", reason_code: null, detail: null, at_utc_ms: now + 2 });
      await tx.insertAttemptState({ attempt_id: second, seq: 2, analysis_id: newest, ordinal: 2, runner: "WORKER", fencing_token: 2, status: "RUNNING", reason_code: null, detail: null, at_utc_ms: now + 3 });
    });

    const probe = counted(database);
    const page = await wire(probe.pool).service.list(a, a.workspaceId, { limit: 50 });
    expect(AiNativeSessionListPageSchema.safeParse(page).success).toBe(true);
    const row = (id: string) => page.items.find((item) => item.session_id === id)!.summary!;
    expect(row(s1)).toEqual({
      schema_version: "ai_native.session_summary.v1",
      pins: { alpha: "a_resume_db", run: null, dataset: "crypto-binance-1m" },
      draft: { state: "READ", draft: { draft_id: older.draftId, head_revision_id: older.head.revision_id, head_seq: older.head.seq, registration_state: "NOT_REGISTERED", validation: "PASS" } },
      plan: { state: "READ", plan: { experiment_id: experimentId, plan_revision_id: headRevision, seq: 2, compilation_status: "INCOMPLETE", derived: "CURRENT", approval: "NONE" } },
      analyses: { state: "READ", count: 2, newest_status: "RUNNING" },
    });
    expect(row(s2).draft).toEqual({ state: "READ", draft: { draft_id: s2Draft.draftId, head_revision_id: s2Draft.head.revision_id, head_seq: s2Draft.head.seq, registration_state: "DRAFT", validation: "PASS" } });
    expect(row(s3)).toMatchObject({ draft: { state: "READ", draft: null }, plan: { state: "READ", plan: null }, analyses: { state: "READ", count: 0, newest_status: null } });
    expect(JSON.stringify(page)).not.toContain(foreign.draftId);
    expect(newer.draftId).not.toBe(older.draftId);

    // Twelve sessions: the same statements, never one per row.
    const small = probe.statements.length;
    for (let index = 0; index < 9; index += 1) await create(a);
    const again = counted(database);
    const big = await wire(again.pool).service.list(a, a.workspaceId, { limit: 50 });
    expect(big.items).toHaveLength(12);
    expect(again.statements.length).toBe(small);
    const shapes = again.statements.filter((sql) => /ANY\(\$/.test(sql));
    expect(shapes.length).toBeGreaterThanOrEqual(8);
  });

  it("measures one open of 00 at the cell's closing row count (50): before, 1 list + 10 snapshots + 10 analyses lists; after, 1 list with summaries", async () => {
    const w = wire(database);
    const listed = await w.service.list(a, a.workspaceId, { limit: 50 });
    for (let index = listed.items.length; index < 50; index += 1) {
      await w.service.create(a, { mode: "ASK", idempotency_key: key(), title: `QE row ${index}` }, a.workspaceId);
    }
    const probe = counted(database);
    const after = await wire(probe.pool).service.list(a, a.workspaceId, { limit: 50 });
    expect(after.items).toHaveLength(50);
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");
    const before = { ...after, items: after.items.map(({ summary: _summary, ...item }) => item) };
    const newest = after.items.slice(0, 10).map((item) => item.session_id);
    let snapshotBytes = 0;
    let analysesBytes = 0;
    for (const id of newest) {
      snapshotBytes += bytes((await w.service.snapshot(a, id, null)).body);
      analysesBytes += bytes(await (w.analysis as unknown as { list: (actor: typeof a, id: string, cursor: undefined) => Promise<unknown> }).list(a, id, undefined));
    }
    const table = {
      rows: after.items.length,
      before_requests: 1 + newest.length * 2,
      before_bytes: { list: bytes(before), snapshots: snapshotBytes, analyses_lists: analysesBytes, total: bytes(before) + snapshotBytes + analysesBytes },
      before_rows_with_facts: newest.length,
      after_requests: 1,
      after_bytes: { list: bytes(after) },
      after_rows_with_facts: after.items.length,
      after_list_select_statements: probe.statements.length,
    };
    console.log(`A3I_RESUME_MEASURE ${JSON.stringify(table)}`);
    expect(table.after_bytes.list).toBeLessThan(table.before_bytes.total);
  });
});
