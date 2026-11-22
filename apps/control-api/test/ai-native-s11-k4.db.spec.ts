/**
 * S11-K4 · the repository paths of items 1 and 3 on a disposable PostgreSQL
 * database (no migration: the reason code and the session revision already
 * fit the existing columns and CHECKs).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: a result of
 * `ai_native_analysis` 0.1.0 for a label-gated EPISODES job with a cutoff is
 * stored as one FAILED `WORKER_VERSION_UNSUPPORTED` state row with no artifact
 * manifest and no episode set (the 148 reason-code CHECK admits it), the
 * reservation is released, a resend replays it; the analysis read publishes
 * `analysis.find_counterexamples` with the session row's context revision
 * (repository `sessionFacts`).
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AiNativeAnalysisJob, AiNativeAnalysisResultIngest } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11k4_${randomUUID().replaceAll("-", "")}`;
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const SAMPLES = resolve(contractsRoot, "ai-native/analysis/samples");
const EPISODES_JOB = JSON.parse(readFileSync(resolve(SAMPLES, "job.episodes.json"), "utf8")) as { spec: AiNativeAnalysisSpec };
const EPISODES_RESULT = JSON.parse(readFileSync(resolve(SAMPLES, "result.episodes.succeeded.json"), "utf8")) as AiNativeAnalysisResultIngest;
const H = 3_600_000;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
let keySeq = 0;
const key = () => `s11k4-db-key-${String(++keySeq).padStart(6, "0")}`;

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

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
}

describe.skipIf(!baseUrl)("AI Native S11-K4 · worker version refusal and per-analysis affordance on disposable PostgreSQL", () => {
  let database: Pool;
  let service: AiNativeAnalysisService;
  let ingest: AiNativeAnalysisIngestService;
  let outbox: AiNativeAnalysisOutboxService;
  let market: AiNativeMarketContextService;
  let sessionService: AiNativeSessionService;
  const transport = new RecordingTransport();
  const actor = { actorUserId: "usr_s11k4_db_a", workspaceId: "ws_s11k4_db_a" };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    await seedUser(database, actor.actorUserId, actor.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true" });
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    const analyses = new AiNativeAnalysisRepository(database);
    const sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(analyses, clock, cfg);
    market = new AiNativeMarketContextService(analyses, clock, cfg, null, null);
    ingest = new AiNativeAnalysisIngestService(analyses, governor, clock, cfg, wakeup);
    service = new AiNativeAnalysisService(analyses, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
    outbox = new AiNativeAnalysisOutboxService(analyses, governor, market, transport, ingest, clock, cfg, wakeup);
    sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, service);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function session(): Promise<string> {
    return (await sessionService.create({ actorUserId: actor.actorUserId }, { workspace_id: actor.workspaceId, mode: "ASK", idempotency_key: key() }, actor.workspaceId)).session.session_id;
  }

  async function binding(cutoff?: number) {
    return (await market.resolve(actor, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END },
      ...(cutoff === undefined ? {} : { cutoff_utc_ms: cutoff }), idempotency_key: key() }, null)).binding;
  }

  it("item 1: a 0.1.0 result for a label-gated EPISODES job with a cutoff is one FAILED WORKER_VERSION_UNSUPPORTED row, no manifest, a resend replays", async () => {
    const sessionId = await session();
    const bound = await binding(END - 6 * H);
    const spec = contract.AiNativeAnalysisSpecSchema.parse({ ...EPISODES_JOB.spec,
      inputs: { ...EPISODES_JOB.spec.inputs, binding_ref: bound.binding_ref, cursor_from: `t:${START}`, max_bars: 96 } });
    const { analysis } = await service.create(actor, { session_id: sessionId, spec, idempotency_key: key() }, { origin: "USER", taskId: null, taskKind: null });
    await outbox.flush();
    const job = transport.jobs.find((item) => item.analysis_id === analysis.analysis_id)!;
    expect(job.cutoff_utc_ms).toBe(END - 6 * H);
    const rows = [{ t_utc_ms: START, index: 0 }];
    const result: AiNativeAnalysisResultIngest = { ...EPISODES_RESULT, analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
      reproducibility: { ...EPISODES_RESULT.reproducibility!, worker_package: "ai_native_analysis", worker_version: "0.1.0" },
      artifacts: [{ artifact_key: "events", kind: "TABLE", schema_version: "ai_native.artifact.table.v1", title: "Matched events", storage: "INLINE", columns: ["t_utc_ms", "index"],
        rows_count: 1, inline_rows: rows, staged_ref: null, digest: sha256Digest(canonicalJson(rows)), size_bytes: Buffer.byteLength(canonicalJson(rows)), coverage: "COMPLETE",
        truncated: false, not_persisted_reason: null }] };
    await expect(ingest.ingest(result)).resolves.toMatchObject({ status: "FAILED", replayed: false });
    await expect(ingest.ingest(result)).resolves.toMatchObject({ status: "FAILED", replayed: true });
    const states = await database.query<{ status: string; reason_code: string | null; episode_set: string | null; failure_code: string | null }>(`
      SELECT status::text AS status, reason_code::text AS reason_code, (detail -> 'episode_set')::text AS episode_set, (detail -> 'failure' ->> 'code')::text AS failure_code
        FROM ai_native.analysis_attempts WHERE attempt_id = $1 AND status = 'FAILED'`, [job.attempt_id]);
    expect(states.rows).toEqual([{ status: "FAILED", reason_code: "WORKER_VERSION_UNSUPPORTED", episode_set: "null", failure_code: "WORKER_VERSION_UNSUPPORTED" }]);
    expect((await database.query("SELECT 1 FROM ai_native.artifact_manifests WHERE analysis_id = $1", [analysis.analysis_id])).rowCount).toBe(0);
    const view = await service.get(actor, analysis.analysis_id);
    expect(view).toMatchObject({ status: "FAILED", artifacts: [], episode_set: null, code: { image: "ai_native_analysis@0.1.0" } });
  });

  it("item 3: the analysis read publishes analysis.find_counterexamples with the session row's context revision", async () => {
    const sessionId = await session();
    const bound = await binding();
    const set = await service.episodes(actor, bound.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({
      predicate: { feature: "body_ratio", op: ">", value: "0.8" }, scan: { binding_ref: bound.binding_ref }, horizon_bars: 4, labels_allowed: false,
      session_id: sessionId, idempotency_key: key() }), { origin: "USER", taskId: null, taskKind: null });
    const revision = await database.query<{ context_revision: number }>("SELECT context_revision FROM ai_native.sessions WHERE session_id = $1", [sessionId]);
    const view = await service.get(actor, set.analysis_id!);
    expect(contract.AiNativeAnalysisSchema.safeParse(view).success).toBe(true);
    expect(view.available_actions).toEqual([expect.objectContaining({ action_id: "analysis.find_counterexamples", target_ref: set.analysis_id, enabled: false,
      reason_code: "AI_NATIVE_REASON_NO_MARKET_BINDING", context_revision: Number(revision.rows[0]!.context_revision) })]);
  });
});
