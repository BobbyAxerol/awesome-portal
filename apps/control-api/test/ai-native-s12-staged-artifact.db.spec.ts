/**
 * S12-P12 · a staged (file) artifact on a disposable PostgreSQL database
 * (migration 181).
 *
 * The 148 CHECK on `artifact_manifests.storage_ref` used the bound `{0,511}`,
 * past PostgreSQL's 255 repetition limit, so every READY row with a
 * `storage_ref` was refused with 2201B ("invalid repetition count") and the
 * ingest answered AI_NATIVE_UNAVAILABLE; the cell's worker-limits run found it
 * (the 8 192-row control job). Skips cleanly without `TEST_DATABASE_URL`.
 * Proves: a staged artifact is ingested READY through the service, its file is
 * at the `storage_ref` under the artifact root and the row keeps that ref; the
 * purpose-named replacement CHECK keeps the 148 rules (512 characters
 * accepted, 513 refused, an absolute path, a space or `..` refused, 23514).
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisJob } from "../src/ai-native/analysis/analysis.contract";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisRepository } from "../src/ai-native/analysis/analysis.repository";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { migrateTestDatabase, testConfig } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s12staged_${randomUUID().replaceAll("-", "")}`;
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;
const ROOT = mkdtempSync(join(tmpdir(), "ai-native-s12-staged-"));
let keySeq = 0;
const key = () => `s12staged-db-key-${String(++keySeq).padStart(6, "0")}`;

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

/** The SQLSTATE and the constraint a refusal names (a CHECK violation carries its constraint name). */
async function refusal(promise: Promise<unknown>): Promise<[string | undefined, string | undefined]> {
  const caught = await promise.then(() => null, (error: unknown) => error) as { code?: string; constraint?: string } | null;
  return [caught?.code, caught?.constraint];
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

describe.skipIf(!baseUrl)("AI Native S12-P12 · a staged artifact on disposable PostgreSQL (migration 181)", () => {
  let database: Pool;
  let service: AiNativeAnalysisService;
  let ingest: AiNativeAnalysisIngestService;
  let outbox: AiNativeAnalysisOutboxService;
  let sessionService: AiNativeSessionService;
  const transport = new RecordingTransport();
  const actor = { actorUserId: "usr_s12staged_db_a", workspaceId: "ws_s12staged_db_a" };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    await seedUser(database, actor.actorUserId, actor.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: ROOT });
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    const analyses = new AiNativeAnalysisRepository(database);
    const sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(analyses, clock, cfg);
    const market = new AiNativeMarketContextService(analyses, clock, cfg, null, null);
    ingest = new AiNativeAnalysisIngestService(analyses, governor, clock, cfg, wakeup);
    service = new AiNativeAnalysisService(analyses, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
    outbox = new AiNativeAnalysisOutboxService(analyses, governor, market, transport, ingest, clock, cfg, wakeup);
    sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, service);
  });

  afterAll(async () => {
    await database?.end();
    rmSync(ROOT, { recursive: true, force: true });
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function runningAttempt() {
    const created = await sessionService.create({ actorUserId: actor.actorUserId }, { workspace_id: actor.workspaceId, mode: "ASK", idempotency_key: key() }, actor.workspaceId);
    const { analysis } = await service.create(actor, { session_id: created.session.session_id, spec: FORMULA_SPEC, idempotency_key: key() },
      { origin: "USER", taskId: null, taskKind: null });
    await outbox.flush();
    const job = transport.jobs.find((item) => item.analysis_id === analysis.analysis_id)!;
    await ingest.ingest({ schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
      status: "RUNNING", terminal_reason: null, artifacts: [], stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null, failure: null });
    return { analysis, job };
  }

  it("ingests a staged artifact READY: the file moves to its storage_ref under the artifact root and the row keeps the ref", async () => {
    const { analysis, job } = await runningAttempt();
    const lines = Array.from({ length: 3_000 }, (_, i) => JSON.stringify({ i, spread: String(i / 10) })).join("\n") + "\n";
    const staged = join(ROOT, "staging", job.analysis_id, job.attempt_id, "artifacts");
    mkdirSync(staged, { recursive: true });
    writeFileSync(join(staged, "spread.jsonl"), lines);
    await ingest.ingest({ schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
      status: "SUCCEEDED", terminal_reason: null, stdout_tail: "", stderr_tail: "", coverage: null, episode_set: null, failure: null,
      usage: { elapsed_ms: 3, cpu_ms: 2, rss_peak_bytes: 1, io_read_bytes: null, io_write_bytes: null },
      reproducibility: { worker_package: "ai_native_analysis", worker_version: "1.0.0", worker_digest: `sha256:${"a".repeat(64)}`, job_digest: `sha256:${"b".repeat(64)}`,
        code_digest: job.code.digest /* S12-P14 (DX-371): the job's */, definitions_version: "v1", seed: null, python_version: "3.12.0", numpy: null },
      artifacts: [{ artifact_key: "spread", kind: "SERIES", schema_version: "ai_native.artifact.series.v1", title: "spread", storage: "STAGED", columns: ["i", "spread"],
        rows_count: 3_000, inline_rows: null, staged_ref: "spread.jsonl", digest: `sha256:${createHash("sha256").update(lines).digest("hex")}`,
        size_bytes: Buffer.byteLength(lines), coverage: "COMPLETE", truncated: false, not_persisted_reason: null, rows_dropped: null }] });
    const view = await service.get(actor, analysis.analysis_id);
    expect(view.status).toBe("SUCCEEDED");
    expect(view.artifacts[0]).toMatchObject({ artifact_key: "spread", state: "READY", rows_count: 3_000, not_persisted_reason: null });
    const stored = await database.query<{ state: string; storage_ref: string }>("SELECT state, storage_ref FROM ai_native.artifact_manifests WHERE analysis_id = $1", [analysis.analysis_id]);
    expect(stored.rows).toEqual([{ state: "READY", storage_ref: `${actor.workspaceId}/${job.analysis_id}/${job.attempt_id}.spread.jsonl` }]);
    expect(readFileSync(join(ROOT, stored.rows[0]!.storage_ref), "utf8")).toBe(lines);
    // S12-P14 (DX-372): the directories made for the stored file are owner-only.
    expect(statSync(dirname(join(ROOT, stored.rows[0]!.storage_ref))).mode & 0o777).toBe(0o700);
    expect(existsSync(join(staged, "spread.jsonl"))).toBe(false);
  });

  it("keeps the storage_ref rules under the purpose-named CHECK: up to 512 characters, no absolute path, no '..' (23514)", async () => {
    const { analysis, job } = await runningAttempt();
    const insert = (ref: string) => database.query(`INSERT INTO ai_native.artifact_manifests (artifact_id, workspace_id, analysis_id, attempt_id, artifact_key, kind,
        schema_version, title, state, columns, rows_count, digest, size_bytes, storage_ref, inline_rows, coverage, truncated, not_persisted_reason, created_at_utc_ms)
      VALUES ($1, $2, $3, $4, $5, 'SERIES', 'ai_native.artifact.series.v1', 'T', 'READY', NULL, 1, $6, 1, $7, NULL, 'COMPLETE', false, NULL, 1)`,
    [newAiNativeId("art"), actor.workspaceId, analysis.analysis_id, job.attempt_id, `k${++keySeq}`, `sha256:${"d".repeat(64)}`, ref]);
    const check = ["23514", "artifact_manifests_storage_ref_shape_check"];
    expect((await insert(`a${"b".repeat(511)}`)).rowCount).toBe(1);
    expect(await refusal(insert(`a${"b".repeat(512)}`))).toEqual(check);
    expect(await refusal(insert("/etc/passwd"))).toEqual(check);
    expect(await refusal(insert("ws/../x.jsonl"))).toEqual(check);
    expect(await refusal(insert("ws/a b.jsonl"))).toEqual(check);
  });
});
