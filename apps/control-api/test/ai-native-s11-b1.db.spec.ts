/**
 * S11-B1 · migration 159 and the drafts / authoring closeout on a disposable
 * PostgreSQL database (BR-59, BR-61, BR-115; S11_COMMON DX-301).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves on a fresh database
 * migrated to the latest file: `draft_revisions.contract_summary` exists with
 * its purpose-named CHECK, the 149 origin CHECK is replaced by the named
 * `drafts_origin_kind_shape_check` that admits ANALYSIS only with its
 * analysis, attempt and source map, runtime grants stay SELECT/INSERT; the
 * repository writes and reads the summary (version_label on every header), a
 * revision stored without one reads NOT_PARSED in a list and PARSED on get;
 * a draft starts from a real in-process analysis attempt through the S3
 * read and its ANALYSIS origin round-trips; the latest validation of a
 * revision reads FAIL after a reload and STALE (other bytes only) after a
 * save. Named constraints only; casts are `::text`.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAuthoringRepository } from "../src/ai-native/authoring/authoring.repository";
import { AiNativePreviewService } from "../src/ai-native/authoring/preview.service";
import { AiNativeValidationService } from "../src/ai-native/authoring/validation.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { analysisLookupOver } from "../src/ai-native/drafts/analysis-origin";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeEpisodeRequestSchema } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11b1_${randomUUID().replaceAll("-", "")}`;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
let keySeq = 0;
const key = () => `s11b1-db-key-${String(++keySeq).padStart(6, "0")}`;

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

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  available(): boolean {
    return true;
  }
  async publish(): Promise<void> {}
}

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

describe.skipIf(!baseUrl)("AI Native S11-B1 · migration 159, version labels, ANALYSIS origin and the latest validation on PostgreSQL", () => {
  let database: Pool;
  let drafts: AiNativeDraftsService;
  let draftsRepository: AiNativeDraftsRepository;
  let validations: AiNativeValidationService;
  let analyses: AiNativeAnalysisService;
  let market: AiNativeMarketContextService;
  let sessionId: string;
  const clock = new StepClock();
  const actor = { actorUserId: "usr_s11b1_db", workspaceId: "ws_s11b1_db" };
  const user = { userId: actor.actorUserId } as PortalUser;
  let failGate = false;
  const hexOf = new Map<string, string>();
  const imports = {
    async parse(_u: unknown, _s: unknown, input: { expectedSourceDigest: string }) {
      hexOf.set(`src_${input.expectedSourceDigest.slice(0, 12)}`, input.expectedSourceDigest);
      return { schema_version: "research.alpha-source.v1", source_file_ref: `src_${input.expectedSourceDigest.slice(0, 12)}`, source_digest: input.expectedSourceDigest,
        analysis_digest: "b".repeat(64), parse_ok: true, expires_at_utc_ms: clock.t + 600_000, mirror: [] };
    },
    async gates(_u: unknown, _s: unknown, ref: string) {
      const gates = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, name: `g${n}`, state: failGate && n === 2 ? "FAIL" : "PASS", message: failGate && n === 2 ? "entrypoint" : "" }));
      return { schema_version: "research.alpha-import-gates.v1", gate_receipt_id: `gr_${ref.slice(4, 14)}`, source_file_ref: ref, source_digest: hexOf.get(ref)!, analysis_digest: "b".repeat(64),
        gates, all_pass: !failGate, expires_at_utc_ms: clock.t + 600_000, static_scan_disclosure: "static scan only" };
    },
  };
  const research = { async findImportedAlphaDigestClaim() { return null; } };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    await seedUser(database, actor.actorUserId, actor.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true",
      FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2" });
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    const transport = new RecordingTransport();
    const analysisRepository = new AiNativeAnalysisRepository(database);
    draftsRepository = new AiNativeDraftsRepository(database);
    const store = new AiNativeAuthoringRepository(database, analysisRepository, draftsRepository);
    const sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(analysisRepository, clock, cfg);
    market = new AiNativeMarketContextService(analysisRepository, clock, cfg, null, null);
    analyses = new AiNativeAnalysisService(analysisRepository, sessions, market, governor, clock, cfg, wakeup, transport, fanout);
    const previews = new AiNativePreviewService(store, market, governor, wakeup, transport, clock, cfg, null);
    validations = new AiNativeValidationService(store, imports as never, research as never, previews, clock, cfg, null);
    drafts = new AiNativeDraftsService(draftsRepository, clock, cfg, new AiNativeDraftTemplates(), null, null, null, validations, previews, analysisLookupOver(analyses));
    const sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, analyses);
    sessionId = (await sessionService.create({ actorUserId: actor.actorUserId }, { workspace_id: actor.workspaceId, mode: "BUILD", idempotency_key: "s11b1-db-session" }, actor.workspaceId))
      .session.session_id;
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies 159: the nullable summary column with its named CHECK, the named origin CHECK replacing the 149 one, grants unchanged", async () => {
    const column = await database.query<{ data_type: string; is_nullable: string }>(`SELECT data_type::text AS data_type, is_nullable::text AS is_nullable
      FROM information_schema.columns WHERE table_schema = 'ai_native' AND table_name = 'draft_revisions' AND column_name = 'contract_summary'`);
    expect(column.rows).toEqual([{ data_type: "jsonb", is_nullable: "YES" }]);
    const named = await database.query<{ conname: string }>(`SELECT conname::text AS conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname = ANY($1::text[]) ORDER BY conname`, [["draft_revisions_contract_summary_shape_check", "drafts_origin_kind_check", "drafts_origin_kind_shape_check"]]);
    expect(named.rows.map((row) => row.conname)).toEqual(["draft_revisions_contract_summary_shape_check", "drafts_origin_kind_shape_check"]);
    const grants = await database.query<Record<string, boolean>>(`SELECT has_table_privilege('portal_research_runtime', 'ai_native.draft_revisions', 'INSERT') AS can_insert,
      has_table_privilege('portal_research_runtime', 'ai_native.draft_revisions', 'UPDATE') AS can_update,
      has_table_privilege('portal_research_runtime', 'ai_native.drafts', 'DELETE') AS can_delete`);
    expect(grants.rows[0]).toEqual({ can_insert: true, can_update: false, can_delete: false });
  });

  it("refuses a malformed summary and an ANALYSIS origin without its analysis, attempt or source map (23514)", async () => {
    const { draft } = await drafts.create(actor, { origin: { kind: "BLANK" }, idempotency_key: key() });
    const head = (await database.query<{ revision_id: string }>("SELECT revision_id::text AS revision_id FROM ai_native.draft_revisions WHERE draft_id = $1", [draft.draft_id])).rows[0]!;
    const insertRevision = (summary: unknown) => database.query(`INSERT INTO ai_native.draft_revisions (revision_id, draft_id, workspace_id, seq, kind, source_bytes, source_digest,
      byte_length, line_count, plot_binding, binding_digest, parent_revision_id, author, author_user_id, created_at_utc_ms, contract_summary)
      SELECT $1, draft_id, workspace_id, 2, 'SAVE', source_bytes, source_digest, byte_length, line_count, plot_binding, binding_digest, revision_id, 'USER', author_user_id, created_at_utc_ms + 1, $3::jsonb
      FROM ai_native.draft_revisions WHERE revision_id = $2`, [newAiNativeId("dr"), head.revision_id, JSON.stringify(summary)]);
    expect(await sqlState(insertRevision({ state: "MAYBE", reason_code: null, version_label: null }))).toBe("23514");
    expect(await sqlState(insertRevision({ state: "PARSED", reason_code: "CONTRACT_NOT_DECLARED", version_label: "1.0.0" }))).toBe("23514");
    expect(await sqlState(insertRevision({ state: "NO_CONTRACT", reason_code: "CONTRACT_NOT_DECLARED", version_label: "av_x y" }))).toBe("23514");
    const insertDraft = (origin: Record<string, unknown>) => database.query(`INSERT INTO ai_native.drafts (draft_id, workspace_id, owner_user_id, alpha_id, origin_kind, origin, session_id, created_at_utc_ms)
      VALUES ($1, $2, $3, NULL, $4, $5::jsonb, NULL, 1)`, [newAiNativeId("dft"), actor.workspaceId, actor.actorUserId, String(origin.kind), JSON.stringify(origin)]);
    expect(await sqlState(insertDraft({ kind: "ANALYSIS", analysis_id: newAiNativeId("an"), attempt_ordinal: 1 }))).toBe("23514");
    expect(await sqlState(insertDraft({ kind: "NOT_A_KIND" }))).toBe("23514");
  });

  it("writes and reads the summary: version_label on every header; a revision without one reads NOT_PARSED in a list and PARSED on get", async () => {
    const { draft } = await drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, idempotency_key: key() });
    expect(draft.head).toMatchObject({ version_label: "1.0.0", contract_parse: { state: "PARSED", reason_code: null } });
    const stored = await database.query<{ summary: string }>("SELECT contract_summary::text AS summary FROM ai_native.draft_revisions WHERE revision_id = $1", [draft.head.revision_id]);
    expect(JSON.parse(stored.rows[0]!.summary)).toEqual({ state: "PARSED", reason_code: null, version_label: "1.0.0" });
    // A pre-159 row: the same bytes with a NULL summary (as every revision stored before the migration).
    const legacy = await database.query<{ revision_id: string }>(`INSERT INTO ai_native.draft_revisions (revision_id, draft_id, workspace_id, seq, kind, source_bytes, source_digest,
      byte_length, line_count, plot_binding, binding_digest, parent_revision_id, author, author_user_id, created_at_utc_ms, contract_summary)
      SELECT $1, draft_id, workspace_id, 2, 'SAVE', source_bytes, source_digest, byte_length, line_count, plot_binding, binding_digest, revision_id, 'USER', author_user_id, created_at_utc_ms + 1, NULL
      FROM ai_native.draft_revisions WHERE revision_id = $2 RETURNING revision_id::text AS revision_id`, [newAiNativeId("dr"), draft.head.revision_id]);
    const listed = (await drafts.list(actor, {})).items.find((item) => item.draft_id === draft.draft_id)!;
    expect(listed.head).toMatchObject({ revision_id: legacy.rows[0]!.revision_id, version_label: null, contract_parse: { state: "NOT_PARSED", reason_code: "CONTRACT_NOT_PARSED" } });
    expect((await drafts.get(actor, draft.draft_id)).head).toMatchObject({ version_label: "1.0.0", contract_parse: { state: "PARSED" } });
    expect((await drafts.contract(actor, draft.draft_id, legacy.rows[0]!.revision_id)).required_pins).toEqual(["fast", "gate", "notional", "slow"]);
  });

  it("starts a draft from a real in-process analysis attempt; the ANALYSIS origin with its source map round-trips", async () => {
    const { binding } = await market.resolve(actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END },
      idempotency_key: key() }, null);
    const set = await analyses.episodes(actor, binding.binding_ref, AiNativeEpisodeRequestSchema.parse({ predicate: { feature: "body_ratio", op: ">", value: "0.8" },
      scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, session_id: sessionId, idempotency_key: key() }), { origin: "USER", taskId: null, taskKind: null });
    const { draft } = await drafts.create(actor, { origin: { kind: "ANALYSIS", analysis_id: set.analysis_id!, attempt_ordinal: 1 }, session_id: sessionId, idempotency_key: key() });
    const row = await database.query<{ origin_kind: string; origin: string }>("SELECT origin_kind::text AS origin_kind, origin::text AS origin FROM ai_native.drafts WHERE draft_id = $1",
      [draft.draft_id]);
    expect(row.rows[0]!.origin_kind).toBe("ANALYSIS");
    expect(JSON.parse(row.rows[0]!.origin)).toEqual(draft.origin);
    expect((await drafts.get(actor, draft.draft_id)).origin).toMatchObject({ kind: "ANALYSIS", analysis_id: set.analysis_id, analysis_kind: "EPISODES" });
  });

  it("reads the latest validation of a revision after a reload: FAIL, then STALE with the old record as other bytes only", async () => {
    const { draft } = await drafts.create(actor, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: key() });
    failGate = true;
    const { validation } = await validations.create(user, actor, { draft_id: draft.draft_id, revision_id: draft.head.revision_id, expected_source_digest: draft.head.source_digest,
      idempotency_key: key() }, "req");
    failGate = false;
    expect(await validations.latestForRevision(actor, draft.draft_id, null)).toMatchObject({ axis: "FAIL", validation: { validation_id: validation.validation_id, outcome: "FAIL" } });
    const revision = await drafts.revision(actor, draft.draft_id, draft.head.revision_id);
    const { receipt } = await drafts.saveRevision(actor, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: `${revision.source_text}# edited\n`,
      idempotency_key: key() });
    expect(await validations.latestForRevision(actor, draft.draft_id, null)).toMatchObject({ revision_id: receipt.revision.revision_id, axis: "STALE", validation: null,
      other_bytes: { validation_id: validation.validation_id, source_digest: draft.head.source_digest } });
  });
});
