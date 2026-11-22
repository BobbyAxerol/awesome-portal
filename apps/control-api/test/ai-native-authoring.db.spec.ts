/**
 * S4-B2 · previews, validations and registrations on a disposable PostgreSQL
 * database (migration 150, DX-119…DX-125, BR-55).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 150 applies
 * with target and append-only guards and SELECT/INSERT-only runtime grants;
 * the widened S3 CHECKs accept exactly the new values (ALPHA_PREVIEW /
 * alpha_preview.v1 / ai_native.preview.v1) and nothing else; a preview create
 * commits analysis + QUEUED attempt + outbox + preview in one transaction and
 * dispatches a job on the preview subject; rows are append-only (55000); one
 * registration per workspace and digest (23505), also under concurrent clicks
 * through the repository with the draft advisory lock.
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import { AI_NATIVE_PREVIEW_SUBJECT, type AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativePreviewJobSchema } from "../src/ai-native/authoring/authoring.contract";
import { AiNativeAuthoringRepository } from "../src/ai-native/authoring/authoring.repository";
import { AiNativePreviewJobs } from "../src/ai-native/authoring/preview.jobs";
import { AiNativePreviewService } from "../src/ai-native/authoring/preview.service";
import { AiNativeRegistrationService } from "../src/ai-native/authoring/registration.service";
import { AiNativeValidationService } from "../src/ai-native/authoring/validation.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { PortalUser } from "../src/domain";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_authoring_${randomUUID().replaceAll("-", "")}`;
const TABLES = ["previews", "validations", "registrations"] as const;
const H = 3_600_000;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
let keySeq = 0;
const key = () => `authoring-db-key-${String(++keySeq).padStart(6, "0")}`;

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

async function pgCode(promise: Promise<unknown>): Promise<string> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return caught && typeof caught === "object" && "code" in caught ? String((caught as { code: unknown }).code) : `no error: ${String(caught)}`;
}

/** Insert a copy of one row with some columns changed (generic over the table's columns). */
function cloneInsert(table: string, idColumn: string, idValue: string, patch: Record<string, unknown>): { text: string; values: unknown[] } {
  return {
    text: `INSERT INTO ${table} SELECT (jsonb_populate_record(NULL::${table}, to_jsonb(x) || $2::jsonb)).* FROM ${table} x WHERE x.${idColumn} = $1 LIMIT 1`,
    values: [idValue, JSON.stringify(patch)],
  };
}

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: Array<{ subject: string; job: unknown }> = [];
  available(): boolean {
    return true;
  }
  async publish(subject: string, job: unknown): Promise<void> {
    this.jobs.push({ subject, job });
  }
}

class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

describe.skipIf(!baseUrl)("AI Native S4-B2 · authoring on disposable PostgreSQL", () => {
  let database: Pool;
  const actor = { actorUserId: "usr_auth_a", workspaceId: "ws_auth_a" };
  const user = { userId: actor.actorUserId } as PortalUser;
  const transport = new RecordingTransport();
  const clock = new StepClock();
  let drafts: AiNativeDraftsService;
  let previews: AiNativePreviewService;
  let validations: AiNativeValidationService;
  let registrations: AiNativeRegistrationService;
  let market: AiNativeMarketContextService;
  let outbox: AiNativeAnalysisOutboxService;
  let sessionId: string;
  const hexOf = new Map<string, string>();
  const imports = {
    async parse(_u: unknown, _s: unknown, input: { expectedSourceDigest: string }) {
      hexOf.set(`src_${input.expectedSourceDigest.slice(0, 12)}`, input.expectedSourceDigest);
      return { schema_version: "research.alpha-source.v1", source_file_ref: `src_${input.expectedSourceDigest.slice(0, 12)}`, source_digest: input.expectedSourceDigest,
        analysis_digest: "b".repeat(64), parse_ok: true, expires_at_utc_ms: clock.t + 600_000, mirror: [] };
    },
    async gates(_u: unknown, _s: unknown, ref: string) {
      return { schema_version: "research.alpha-import-gates.v1", gate_receipt_id: `gr_${ref.slice(4, 14)}`, source_file_ref: ref, source_digest: hexOf.get(ref)!, analysis_digest: "b".repeat(64),
        gates: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, name: `g${n}`, state: "PASS", message: "" })), all_pass: true, expires_at_utc_ms: clock.t + 600_000, static_scan_disclosure: "static scan only" };
    },
    async register(_u: unknown, _s: unknown, input: { sourceFileRef: string; alphaId: string }) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { schema_version: "research.alpha-registration.v1", alpha_id: input.alphaId, alpha_version_id: `av_${input.alphaId}_1_0_0`, version_label: "1.0.0",
        source_digest: hexOf.get(input.sourceFileRef)!, lifecycle_state: "DRAFT", replayed: false };
    },
  };
  const research = {
    async findImportedAlphaDigestClaim() { return null; },
    async listImportedAlphaVersions() { return { rows: [], total: 0, hasMore: false }; },
  };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, actor.actorUserId, actor.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true",
      FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2" });
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    const analysisRepository = new AiNativeAnalysisRepository(database);
    const draftsRepository = new AiNativeDraftsRepository(database);
    const store = new AiNativeAuthoringRepository(database, analysisRepository, draftsRepository);
    const sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(analysisRepository, clock, cfg);
    market = new AiNativeMarketContextService(analysisRepository, clock, cfg, null, null);
    const ingest = new AiNativeAnalysisIngestService(analysisRepository, governor, clock, cfg, wakeup);
    const analyses = new AiNativeAnalysisService(analysisRepository, sessions, market, governor, clock, cfg, wakeup, transport, fanout);
    outbox = new AiNativeAnalysisOutboxService(analysisRepository, governor, market, transport, ingest, clock, cfg, new AiNativeAnalysisWakeup(), new AiNativePreviewJobs(store, market, clock));
    previews = new AiNativePreviewService(store, market, governor, wakeup, transport, clock, cfg, null);
    validations = new AiNativeValidationService(store, imports as never, research as never, previews, clock, cfg, null);
    registrations = new AiNativeRegistrationService(store, imports as never, research as never, clock, cfg, null);
    drafts = new AiNativeDraftsService(draftsRepository, clock, cfg, new AiNativeDraftTemplates(), null, null, registrations, validations, previews);
    const sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, analyses);
    sessionId = (await sessionService.create({ actorUserId: actor.actorUserId }, { workspace_id: actor.workspaceId, mode: "BUILD", idempotency_key: "auth-db-session-1" }, actor.workspaceId)).session.session_id;
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function draftAndBinding() {
    const { draft } = await drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: key() });
    const { binding } = await market.resolve(actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key() }, null);
    return { draft, binding };
  }

  it("applies migration 150 with target and append-only guards and SELECT/INSERT-only runtime grants", async () => {
    for (const table of TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS append_only_guard,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $3) AS target_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_append_only_guard`, `ai_native_${table}_target_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, append_only_guard: true, target_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const named = await database.query<{ conname: string; def: string }>(
      "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ANY($1) ORDER BY conname",
      [["analyses_alpha_preview_check", "analyses_definition_version_check", "analyses_kind_check", "job_outbox_subject_check"]]);
    expect(named.rows.map((row) => row.conname)).toEqual(["analyses_alpha_preview_check", "analyses_definition_version_check", "analyses_kind_check", "job_outbox_subject_check"]);
    expect(named.rows.find((row) => row.conname === "analyses_kind_check")!.def).toContain("ALPHA_PREVIEW");
    expect(named.rows.find((row) => row.conname === "job_outbox_subject_check")!.def).toContain("ai_native.preview.v1");
    // The 148 generated-name CHECKs on kind / definition_version / subject are gone (no second, narrower CHECK remains).
    const narrow = await database.query<{ n: string }>(`SELECT count(*)::text AS n FROM pg_constraint WHERE contype = 'c'
      AND conrelid IN ('ai_native.analyses'::regclass, 'ai_native.job_outbox'::regclass)
      AND (pg_get_constraintdef(oid) LIKE '%CANDLE_FEATURES%' OR pg_get_constraintdef(oid) LIKE '%ai_native.analysis.v1%')
      AND pg_get_constraintdef(oid) NOT LIKE '%ALPHA_PREVIEW%' AND pg_get_constraintdef(oid) NOT LIKE '%alpha_preview.v1%' AND pg_get_constraintdef(oid) NOT LIKE '%preview.v1%'`);
    expect(narrow.rows[0]!.n).toBe("0");
  });

  it("commits a preview with its ALPHA_PREVIEW analysis, QUEUED attempt and outbox row, and dispatches on the preview subject", async () => {
    const { draft, binding } = await draftAndBinding();
    const { preview } = await previews.create(actor, { draft_id: draft.draft_id, session_id: sessionId, target: { kind: "WORKSPACE_REVISION", revision_id: draft.head.revision_id },
      mode: "TARGET", pins: { fast: 12, slow: 48, gate: { decimal: "0.003" }, notional: 1000 }, binding_ref: binding.binding_ref,
      window: { cursor_from: `t:${START + 24 * H}`, max_bars: 48, lead_in_bars: 24 }, idempotency_key: key() }, { origin: "USER", taskId: null });
    const rows = await database.query<{ kind: string; definition_version: string; status: string; subject: string; preview_id: string }>(`
      SELECT a.kind, a.definition_version, s.status, o.subject, p.preview_id
        FROM ai_native.previews p
        JOIN ai_native.analyses a ON a.analysis_id = p.analysis_id
        JOIN ai_native.analysis_attempts s ON s.analysis_id = a.analysis_id AND s.seq = 1
        JOIN ai_native.job_outbox o ON o.analysis_id = a.analysis_id
       WHERE p.preview_id = $1`, [preview.preview_id]);
    expect(rows.rows).toEqual([{ kind: "ALPHA_PREVIEW", definition_version: "alpha_preview.v1", status: "QUEUED", subject: AI_NATIVE_PREVIEW_SUBJECT, preview_id: preview.preview_id }]);
    await outbox.flush();
    const published = transport.jobs.at(-1)!;
    expect(published.subject).toBe(AI_NATIVE_PREVIEW_SUBJECT);
    expect(AiNativePreviewJobSchema.parse(published.job)).toMatchObject({ preview_id: preview.preview_id, bars: { lead_in_count: 24, evaluation_count: 48 } });
  });

  it("widened CHECKs accept only the new values; rows are append-only", async () => {
    const { rows: [analysis] } = await database.query<{ analysis_id: string }>("SELECT analysis_id FROM ai_native.analyses WHERE kind = 'ALPHA_PREVIEW' LIMIT 1");
    expect(analysis).toBeDefined();
    const id = analysis!.analysis_id;
    const clone = (patch: Record<string, unknown>) => {
      const statement = cloneInsert("ai_native.analyses", "analysis_id", id, { analysis_id: newAiNativeId("an"), idempotency_key: null, ...patch });
      return pgCode(database.query(statement.text, statement.values));
    };
    expect(await clone({ kind: "BACKTEST", spec: { kind: "BACKTEST", definition_version: "alpha_preview.v1" } })).toBe("23514");
    expect(await clone({ definition_version: "alpha_preview.v2", spec: { kind: "ALPHA_PREVIEW", definition_version: "alpha_preview.v2" } })).toBe("23514");
    expect(await clone({ definition_version: "formula.v1", spec: { kind: "ALPHA_PREVIEW", definition_version: "formula.v1" } })).toBe("23514");
    expect(await clone({ labels_allowed: true })).toBe("23514");
    const { rows: [outboxRow] } = await database.query<{ outbox_id: string }>("SELECT outbox_id FROM ai_native.job_outbox WHERE subject = $1 LIMIT 1", [AI_NATIVE_PREVIEW_SUBJECT]);
    const outboxClone = cloneInsert("ai_native.job_outbox", "outbox_id", outboxRow!.outbox_id, { outbox_id: newAiNativeId("obx"), subject: "ai_native.other.v1" });
    expect(await pgCode(database.query(outboxClone.text, outboxClone.values))).toBe("23514");
    for (const table of TABLES) {
      const column = table === "previews" ? "preview_id" : table === "validations" ? "validation_id" : "registration_id";
      expect(await pgCode(database.query(`UPDATE ai_native.${table} SET created_at_utc_ms = created_at_utc_ms WHERE ${column} IS NOT NULL`)), table)
        .toMatch(/^(55000|no error)/);
      expect(await pgCode(database.query(`DELETE FROM ai_native.${table} WHERE ${column} IS NOT NULL`)), table).toMatch(/^(55000|no error)/);
    }
    expect(await pgCode(database.query("UPDATE ai_native.previews SET origin = origin"))).toBe("55000");
  });

  it("keeps one registration per workspace and digest: concurrent clicks with fresh keys leave one row (draft lock, BR-55)", async () => {
    const { draft } = await draftAndBinding();
    const { validation } = await validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest, idempotency_key: key() }, "req-db");
    expect(validation.outcome).toBe("PASS");
    const both = await Promise.all([1, 2].map(() => registrations.create(user, actor, { validation_id: validation.validation_id, alpha_id: "sma-regime",
      acknowledged_source_digest: validation.source_digest, idempotency_key: key() }, "req-db")));
    expect(new Set(both.map((item) => item.receipt.registration_id)).size).toBe(1);
    const count = await database.query<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.registrations WHERE source_digest = $1", [validation.source_digest]);
    expect(count.rows[0]!.n).toBe("1");
    const registration = both[0]!.receipt.registration_id;
    const duplicate = cloneInsert("ai_native.registrations", "registration_id", registration, { registration_id: newAiNativeId("reg") });
    expect(await pgCode(database.query(duplicate.text, duplicate.values))).toBe("23505");
    const builtIn = cloneInsert("ai_native.registrations", "registration_id", registration, { registration_id: newAiNativeId("reg"), alpha_id: "delta-rsi-polynomial-alpha",
      source_digest: `sha256:${"9".repeat(64)}` });
    expect(await pgCode(database.query(builtIn.text, builtIn.values))).toBe("23514");
    // The registered head is now read-only for S4-B1 writes.
    const save = await drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: "x = 1\n", idempotency_key: key() }).then(() => null, (error: unknown) => error);
    expect((save as { code?: string }).code).toBe("DRAFT_HEAD_REGISTERED");
  });
});
