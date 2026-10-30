/**
 * S11-B3 · migration 160 on a disposable PostgreSQL database: the
 * truncation count on artifact manifests (F14-01), the durable cancel
 * requests (F14-04) and the run status projection (F14-05).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: both tables exist with
 * their target guard, append-only triggers and SELECT/INSERT runtime grants
 * (no UPDATE, no DELETE); the purpose-named constraints exist; a truncated
 * artifact's `rows_dropped` round-trips through the ingest and the analysis
 * read, and the CHECK refuses it on NOT_PERSISTED and above zero untruncated
 * (23514); a cancel request is written once per attempt through the
 * repository (the second answers false), names an attempt of its analysis in
 * its workspace (23514) and is append-only (55000); observations follow
 * their command's workspace (23514) and seq (a gap answers false), the newest
 * per command is read back, and rows are append-only (55000).
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeRunStatusRepository } from "../src/ai-native/experiments/dispatch/run-status.projection";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { PortalUser } from "../src/domain";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { migrateTestDatabase, testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11b3_${randomUUID().replaceAll("-", "")}`;
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;
let keySeq = 0;
const key = () => `s11b3-db-key-${String(++keySeq).padStart(6, "0")}`;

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

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

/** The SQLSTATE and the constraint a refusal names (a CHECK violation carries its constraint name). */
async function refusal(promise: Promise<unknown>): Promise<[string | undefined, string | undefined]> {
  const caught = await promise.then(() => null, (error: unknown) => error) as { code?: string; constraint?: string } | null;
  return [caught?.code, caught?.constraint];
}

class StepClock extends AiNativeClock {
  private t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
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

const ALPHA = { alpha_id: "a_s11b3_db_imported", alpha_version_id: "av_s11b3_db_imported_1_0_0" };
const probe = (): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  windows: {
    is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
    oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
    holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
  },
  pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: null,
});
const facts: CompileFacts = {
  source: { kind: "REGISTERED", ...ALPHA, built_in: false },
  setup: { profiles: [{ profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
    engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
    execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
    protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED" }] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never, configDigest: "a".repeat(64), baseline: null,
};
const xconfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as ExperimentsConfig;

describe.skipIf(!baseUrl)("AI Native S11-B3 · migration 160 on disposable PostgreSQL", () => {
  let database: Pool;
  let analyses: AiNativeAnalysisRepository;
  let sessions: AiNativeSessionRepository;
  let service: AiNativeAnalysisService;
  let ingest: AiNativeAnalysisIngestService;
  let outbox: AiNativeAnalysisOutboxService;
  let sessionService: AiNativeSessionService;
  let projections: AiNativeRunStatusRepository;
  let experiments: AiNativeExperimentsService;
  const transport = new RecordingTransport();
  const actor = { actorUserId: "usr_s11b3_db_a", workspaceId: "ws_s11b3_db_a" };
  const other = { actorUserId: "usr_s11b3_db_b", workspaceId: "ws_s11b3_db_b" };
  const user = { ...w1Admin, userId: actor.actorUserId } as PortalUser;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8, connectionTimeoutMillis: 5_000 });
    await seedUser(database, actor.actorUserId, actor.workspaceId);
    await seedUser(database, other.actorUserId, other.workspaceId);
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true" });
    const clock = new AiNativeClock();
    const fanout = new AiNativeEventsFanout();
    const wakeup = new AiNativeAnalysisWakeup();
    analyses = new AiNativeAnalysisRepository(database);
    sessions = new AiNativeSessionRepository(database);
    const governor = new AiNativeAnalysisGovernor(analyses, clock, cfg);
    const market = new AiNativeMarketContextService(analyses, clock, cfg, null, null);
    ingest = new AiNativeAnalysisIngestService(analyses, governor, clock, cfg, wakeup);
    service = new AiNativeAnalysisService(analyses, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest);
    outbox = new AiNativeAnalysisOutboxService(analyses, governor, market, transport, ingest, clock, cfg, wakeup);
    sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, service);
    projections = new AiNativeRunStatusRepository(database);
    experiments = new AiNativeExperimentsService(new AiNativeExperimentsRepository(database), new StepClock(), xconfig, { facts: async () => facts } as never);
  });

  afterAll(async () => {
    await database?.end();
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

  it("applies migration 160: the column and its CHECK, two append-only tables with the target guard, SELECT/INSERT grants only", async () => {
    for (const table of ["analysis_cancel_requests", "run_status_observations"]) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT to_regclass($1) IS NOT NULL AS present,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`]);
      expect(shape.rows[0], table).toEqual({ present: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
      for (const trigger of [`ai_native_${table}_target_guard`, `ai_native_${table}_append_only_guard`]) {
        expect((await database.query("SELECT 1 FROM pg_trigger WHERE tgname = $1", [trigger])).rowCount, trigger).toBe(1);
      }
    }
    const column = await database.query<{ data_type: string; is_nullable: string }>(`SELECT data_type::text AS data_type, is_nullable::text AS is_nullable
      FROM information_schema.columns WHERE table_schema = 'ai_native' AND table_name = 'artifact_manifests' AND column_name = 'rows_dropped'`);
    expect(column.rows).toEqual([{ data_type: "bigint", is_nullable: "YES" }]);
    const named = await database.query<{ conname: string }>(`SELECT conname::text AS conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname = ANY($1::text[]) ORDER BY conname`, [["artifact_manifests_rows_dropped_shape_check", "run_status_observations_seq_unique", "run_status_observations_status_shape_check"]]);
    expect(named.rows.map((row) => row.conname)).toEqual(["artifact_manifests_rows_dropped_shape_check", "run_status_observations_seq_unique",
      "run_status_observations_status_shape_check"]);
  });

  it("F14-01: rows_dropped round-trips through the ingest and the read; the CHECK refuses it on NOT_PERSISTED and above zero untruncated", async () => {
    const { analysis, job } = await runningAttempt();
    const rows = [{ t: "1" }];
    await ingest.ingest({ schema_version: "ai_native.analysis_result.v1", analysis_id: job.analysis_id, attempt_id: job.attempt_id, fencing_token: job.fencing_token,
      status: "PARTIAL", terminal_reason: "OUTPUT_CAP", stdout_tail: "", stderr_tail: "", coverage: null, episode_set: null, failure: null,
      usage: { elapsed_ms: 3, cpu_ms: 2, rss_peak_bytes: 1, io_read_bytes: null, io_write_bytes: null },
      reproducibility: { worker_package: "ai_native_analysis", worker_version: "1.0.0", worker_digest: `sha256:${"a".repeat(64)}`, job_digest: `sha256:${"b".repeat(64)}`,
        code_digest: job.code.digest /* S12-P14 (DX-371): the job's */, definitions_version: "v1", seed: null, python_version: "3.12.0", numpy: null },
      artifacts: [{ artifact_key: "events", kind: "TABLE", schema_version: "ai_native.artifact.table.v1", title: "Events", storage: "INLINE", columns: ["t"], rows_count: 8,
        inline_rows: rows, staged_ref: null, digest: sha256Digest(canonicalJson(rows)), size_bytes: Buffer.byteLength(canonicalJson(rows)), coverage: "PARTIAL", truncated: true,
        not_persisted_reason: null, rows_dropped: 7 }] });
    const view = await service.get(actor, analysis.analysis_id);
    expect(view.artifacts[0]).toMatchObject({ artifact_key: "events", truncated: true, rows_dropped: 7 });
    const stored = await database.query<{ rows_dropped: string }>("SELECT rows_dropped::text AS rows_dropped FROM ai_native.artifact_manifests WHERE analysis_id = $1",
      [analysis.analysis_id]);
    expect(stored.rows).toEqual([{ rows_dropped: "7" }]);
    const insert = (patch: string) => database.query(`INSERT INTO ai_native.artifact_manifests (artifact_id, workspace_id, analysis_id, attempt_id, artifact_key, kind,
        schema_version, title, state, columns, rows_count, digest, size_bytes, storage_ref, inline_rows, coverage, truncated, not_persisted_reason, created_at_utc_ms, rows_dropped)
      VALUES ($1, $2, $3, $4, $5, 'TABLE', 'ai_native.artifact.table.v1', 'T', ${patch}, 1)`, [newAiNativeId("art"), actor.workspaceId, analysis.analysis_id, job.attempt_id, `k${keySeq++}`]);
    const shape = ["23514", "artifact_manifests_rows_dropped_shape_check"];
    expect(await refusal(insert(`'NOT_PERSISTED', NULL, NULL, NULL, NULL, NULL, NULL, 'PARTIAL', true, 'OUTPUT_CAP_EXCEEDED', 1`))).toEqual(shape);
    expect(await refusal(insert(`'READY', NULL, 1, 'sha256:${"d".repeat(64)}', 1, NULL, '[]'::jsonb, 'COMPLETE', false, NULL, 1`))).toEqual(shape);
  });

  it("F14-04: one cancel request per attempt through the repository; the target guard (23514); append-only (55000)", async () => {
    const { analysis, job } = await runningAttempt();
    const row = { attempt_id: job.attempt_id, analysis_id: analysis.analysis_id, workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
      reason_code: "USER_CANCELLED", requested_at_utc_ms: 1_790_000_000_000 };
    expect(await analyses.withSystem((tx) => tx.insertCancelRequest(row))).toBe(true);
    expect(await analyses.withSystem((tx) => tx.insertCancelRequest({ ...row, reason_code: "TASK_STOPPED" }))).toBe(false);
    expect(await analyses.withSystem((tx) => tx.cancelRequestsOf([job.attempt_id, newAiNativeId("ana")]))).toEqual([row]);
    const raw = (patch: Partial<typeof row>) => database.query(`INSERT INTO ai_native.analysis_cancel_requests (attempt_id, analysis_id, workspace_id, actor_user_id, reason_code,
      requested_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6)`, Object.values({ ...row, attempt_id: newAiNativeId("ana"), ...patch }));
    expect(await sqlState(raw({}))).toBe("23514"); // an attempt that is not the analysis's
    expect(await sqlState(raw({ attempt_id: job.attempt_id, workspace_id: other.workspaceId }))).toBe("23514"); // the BEFORE INSERT guard runs before the key
    expect(await sqlState(database.query("UPDATE ai_native.analysis_cancel_requests SET reason_code = 'X_Y' WHERE attempt_id = $1", [job.attempt_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.analysis_cancel_requests WHERE attempt_id = $1", [job.attempt_id]))).toBe("55000");
  });

  it("F14-05: observations follow their command (workspace 23514, seq gap → false), the newest per command reads back, rows are append-only (55000)", async () => {
    const { result } = await experiments.create(user, actor, { question: "Does the pinned RSI keep an OOS edge?", spec: probe(), idempotency_key: key() });
    const plan = result.plan_revision!;
    const { receipt } = await experiments.approve(user, actor, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, "req-s11b3-db");
    const commandId = receipt.command.command_id;
    const run = `rrun_${"9".repeat(32)}`;
    const observation = (seq: number, status: string, workspaceId = actor.workspaceId) => ({ observation_id: newAiNativeId("rso"), workspace_id: workspaceId,
      command_id: commandId, seq, run_id: run, native_status: status, terminal: status === "COMPLETED", source: "COMMAND_READ" as const, observed_at_utc_ms: 1_790_000_000_000 + seq });
    expect(await projections.append(observation(1, "RUNNING"))).toBe(true);
    expect(await projections.append(observation(1, "RUNNING"))).toBe(false); // a concurrent read stored seq 1
    expect(await projections.append(observation(3, "COMPLETED"))).toBe(false); // a gap
    expect(await projections.append(observation(2, "COMPLETED"))).toBe(true);
    await expect(projections.append(observation(3, "FAILED", other.workspaceId))).rejects.toThrow();
    expect(await projections.latest(actor.workspaceId, [commandId, newAiNativeId("cmd")])).toEqual([expect.objectContaining({ seq: 2, native_status: "COMPLETED", terminal: true })]);
    expect(await projections.latest(other.workspaceId, [commandId])).toEqual([]);
    expect(await sqlState(database.query("UPDATE ai_native.run_status_observations SET native_status = 'X' WHERE command_id = $1", [commandId]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.run_status_observations WHERE command_id = $1", [commandId]))).toBe("55000");
  });
});
