/**
 * S12-A3 W2B · F12 (A3 §11.5) on a disposable PostgreSQL database: a run
 * admitted while Control API restarts.
 *
 * The worker half (`tests/test_a3w2b_f12_worker_retry.py`) now waits through a
 * short outage: the start acknowledgement up to 45 s, every P05 receipt post
 * inside one 45 s window, re-sending the same identity. This spec proves the
 * Control API half against the real authority, through a restarted process
 * (a new pool, new repositories and a new progress service over the same rows):
 *
 * 1. the late `run_started`, a re-sent `reserve`, a re-sent `seal` and a
 *    re-sent `run_completed` settle the one admitted run COMPLETED: one run,
 *    one job, one attempt, one sealed artifact, no retry scheduled, nothing
 *    for the lease sweep;
 * 2. an attempt that never comes back (a crash the engine cannot resume) is
 *    settled by the lease sweep: LOST_LEASE, its WRITING artifact ABORTED, its
 *    late seal and completion refused, the run QUEUED for the same job's next
 *    attempt and then FAILED `P06_RETRY_NOT_DISPATCHED` when no worker takes
 *    it: never COMPLETED, never a second run.
 *
 * Skips cleanly without `TEST_DATABASE_URL`; creates and drops its own database on that server.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { ControlApiConfig } from "../src/config";
import type { PortalUser } from "../src/domain";
import type { ResearchArtifactReservationInput, ResearchScope } from "../src/research/contracts";
import { P04_DELTA_BINDING } from "../src/research/p04-delta.binding";
import { ResearchP04DeltaBindingService } from "../src/research/p04-delta-binding.service";
import type { ResearchRequestedSpec } from "../src/research/preflight.contract";
import { sha256ResearchJson } from "../src/research/preflight.service";
import { ResearchProgressIngressSchema, type ResearchProgressIngress, type ResearchProgressSnapshot } from "../src/research/progress.contract";
import { ResearchProgressFanout } from "../src/research/progress.fanout";
import { ResearchProgressRepository } from "../src/research/progress.repository";
import { ResearchProgressService } from "../src/research/progress.service";
import { ResearchMetadataRepository } from "../src/research/repository";
import { ResearchRunAdmissionService } from "../src/research/run-admission.service";
import { ResearchRunCreateService } from "../src/research/run-create.service";
import { migrateTestDatabase, truncateAll } from "./harness";

const BASE_URL = process.env.TEST_DATABASE_URL;
/* A disposable database of its own, like the other AI Native DB specs: the shared one is never migrated or truncated. */
const DATABASE_NAME = `portal_a3w2b_restart_${randomUUID().replaceAll("-", "")}`;
function databaseUrlFor(name: string): string {
  const url = new URL(BASE_URL as string);
  url.pathname = `/${name}`;
  return url.toString();
}
const DATABASE_URL = BASE_URL ? databaseUrlFor(DATABASE_NAME) : undefined;
const scope: ResearchScope = { workspaceId: "w2b-workspace", actorUserId: "w2b-admin" };
const admin: PortalUser = {
  userId: scope.actorUserId, username: "w2b-admin", displayName: "W2B Admin", role: "ADMIN", status: "ACTIVE",
  mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, sessionVersion: 1,
  createdAt: new Date("2026-11-03T00:00:00.000Z"), updatedAt: new Date("2026-11-03T00:00:00.000Z"),
  disabledAt: null, accountRevision: 1, archivedAt: null,
};
const config = {
  FEATURE_RESEARCH_RUN_PRODUCER: "true",
  FEATURE_RESEARCH_PROGRESS: "true",
  RESEARCH_RUN_PRODUCER_LEASE_SECONDS: 90,
  RESEARCH_PROGRESS_PRIVATE_TIMEOUT_MS: 1_500,
} as ControlApiConfig;
const USAGE = { peak_rss_bytes: 1_024, cpu_seconds: 1, scratch_bytes: 0, fd_peak: 4 };

function requested(): ResearchRequestedSpec {
  return {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: P04_DELTA_BINDING.alphaId, alpha_version_id: P04_DELTA_BINDING.alphaVersionId },
    not_publishable: false,
    strategy_id: P04_DELTA_BINDING.alphaId,
    execution_route: "signal_notional",
    route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
    protocol: "three_window_decay",
    windows: {
      is: { start: "2025-01-01T00:00:00Z", end_exclusive: "2025-01-04T00:00:00Z" },
      oos: { start: "2025-01-04T00:00:00Z", end_exclusive: "2025-01-06T00:00:00Z" },
      holdout: { start: "2025-01-06T00:00:00Z", end_exclusive: "2025-01-08T00:00:00Z" },
    },
    optimization_mode: "mode_1_decay",
    optimization_schedule: "global",
    parameter_space_overrides: [],
    optuna_trials: 1,
    early_stopping: null,
    random_seed: null,
    optimization_config: {},
    client: { engine_release_id: "er_quantbt_111", config_digest: "5".repeat(64) },
  } as ResearchRequestedSpec;
}

class FakePrivatePortalProxy {
  async handleWrite(input: Record<string, unknown>) {
    const body = JSON.parse(String(input.body)) as { run_id: string };
    return { status: 202, body: { run_id: body.run_id }, idempotencyKey: String(input.idempotencyKey), replayed: false };
  }
}
class FakeProgressPortalClient { async requestCancellation(): Promise<"REQUESTED"> { return "REQUESTED"; } }
class FakeSidecar { async ingest(): Promise<void> { /* P13/P14 sidecars are covered by their own corpora */ } }
class FakeReportService { async materializeTerminal(): Promise<void> { /* P18 has its own corpus */ } }

function snapshot(runId: string, attemptId: string, leaseEpoch: number, sequence: number,
  overrides: Partial<ResearchProgressSnapshot> = {}): ResearchProgressSnapshot {
  return {
    schema_version: "research.progress-snapshot.v1",
    run_id: runId, attempt_id: attemptId, lease_epoch: leaseEpoch, status: "RUNNING",
    created_at_utc_ms: 1_725_000_000_000, updated_at_utc_ms: 1_725_000_000_000 + sequence,
    latest_sequence: sequence, retention_floor_sequence: 0,
    stages: ["S1", "S2", "S3", "S4", "S5"].map((key) => ({
      key: key as "S1" | "S2" | "S3" | "S4" | "S5",
      state: key === "S1" ? "RUNNING" : "PENDING",
      started_at_utc_ms: key === "S1" ? 1_725_000_000_000 : null,
      completed_at_utc_ms: null,
    })),
    overall: { pct: 0, elapsed_s: sequence, eta_s: null, trials_done: 0, trials_declared: 1, tqdm_line: "running" },
    budget: { used: "0", cap: null, unit: "core-min", pct: 0 },
    folds: [], artifacts: [],
    claim: {
      state: "NOT_ISSUED", text: "P11 has no release claim.", cursor: null, handoff_cursor: null,
      methodology_certificate: { state: "NOT_PUBLISHED", grade: null, issued_at_utc_ms: null, reason_code: "SOURCE_DID_NOT_PUBLISH_METHODOLOGY_CERTIFICATE" },
    },
    readiness: { mandatory: "PENDING", optional: "NOT_APPLICABLE" },
    failure: null,
    source: { kind: "DURABLE_P10", coverage: "ACTUAL_HOOKS", partial: false },
    ...overrides,
  };
}

type Run = { runId: string; jobId: string; workerAttemptId: string; leaseEpoch: number };

function ingress(run: Run, sequence: number, eventType: "run_started" | "heartbeat" | "run_completed",
  progress?: ResearchProgressSnapshot): ResearchProgressIngress {
  return ResearchProgressIngressSchema.parse({
    schema_version: "research.progress-ingress.v1",
    workspace_id: scope.workspaceId, run_id: run.runId, job_id: run.jobId,
    worker_attempt_id: run.workerAttemptId, lease_epoch: run.leaseEpoch,
    event: {
      schema_version: "research.progress-event.v1", run_id: run.runId, attempt_id: run.workerAttemptId,
      lease_epoch: run.leaseEpoch, sequence, event_type: eventType,
      occurred_at_utc_ms: 1_725_000_000_000 + sequence, payload: eventType === "run_completed" ? { usage: USAGE } : {},
    },
    snapshot: progress ?? snapshot(run.runId, run.workerAttemptId, run.leaseEpoch, sequence),
  });
}

function sealedCompletion(run: Run, sequence: number): ResearchProgressSnapshot {
  return snapshot(run.runId, run.workerAttemptId, run.leaseEpoch, sequence, {
    status: "COMPLETED",
    readiness: { mandatory: "SEALED", optional: "NOT_APPLICABLE" },
    overall: { pct: 100, elapsed_s: sequence, eta_s: null, trials_done: 1, trials_declared: 1, tqdm_line: "sealed" },
    mandatory_bundle: { digest: "c".repeat(64), size: "42" },
  });
}

function sealInput(run: Run, artifactId: string) {
  return {
    artifactId, workerAttemptId: run.workerAttemptId, leaseEpoch: run.leaseEpoch,
    manifestDigest: "d".repeat(64), manifestSchemaVersion: "research.artifact-manifest.v1" as const,
    totalRows: 1, totalBytes: 100,
    parts: [{
      tableKind: "run_receipt", schemaVersion: "research.run-receipt.v1", partOrdinal: 1,
      relativePath: "tables/run_receipt/part-000001.parquet", partDigest: "e".repeat(64),
      rowCount: 1, byteCount: 100, sequenceMin: null, sequenceMax: null,
    }],
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error, `expected ${code}`).not.toBeNull();
  expect((error as { code?: string }).code).toBe(code);
}

/** One Control API process: its own pool, repositories and progress service. */
function processOver(pool: Pool) {
  const metadata = new ResearchMetadataRepository(pool);
  const service = new ResearchProgressService(
    new ResearchProgressRepository(pool), metadata, new ResearchProgressFanout(), new FakeProgressPortalClient() as never,
    new FakeSidecar() as never, new FakeSidecar() as never, new FakeReportService() as never, config,
  );
  return { metadata, service };
}

describe.skipIf(!BASE_URL)("S12-A3 W2B · F12: a run admitted across a Control API restart", () => {
  let pool: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${DATABASE_NAME}`); } finally { await admin.end(); }
    await migrateTestDatabase(DATABASE_URL!);
    pool = new Pool({ connectionString: DATABASE_URL });
  }, 120_000);
  afterEach(async () => { await truncateAll(pool); });
  afterAll(async () => {
    await pool?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function admitBeforeTheRestart(): Promise<Run> {
    const admitting = new Pool({ connectionString: DATABASE_URL });
    try {
      const metadata = new ResearchMetadataRepository(admitting);
      await admitting.query(
        `INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
         VALUES ($1, 'w2b-admin', 'W2B Admin', 'ADMIN', 'ACTIVE', false)`, [scope.actorUserId]);
      await admitting.query(`INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, 'W2B', $2)`, [scope.workspaceId, scope.actorUserId]);
      await admitting.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')`, [scope.workspaceId, scope.actorUserId]);
      await new ResearchP04DeltaBindingService(metadata).install(admin, scope);
      const spec = requested();
      const requestedDigest = sha256ResearchJson(spec);
      const effectiveSpec = { schema_version: "research.effective-spec.v1", requested_spec_digest: requestedDigest,
        engine: { engine_release_id: "er_quantbt_111", execution_route: "signal_notional" } };
      const datasetBinding = { schema_version: "research.dataset-binding.v1", snapshot_id: "dss_0123456789abcdef0123456789abcdef",
        snapshot_content_hash: "b".repeat(64), source_manifest_digest: "d".repeat(64) };
      const topology = { schema_version: "research.topology.v1", topology_digest: "c".repeat(64) };
      const snapshotRef = { snapshot_id: "dss_0123456789abcdef0123456789abcdef", snapshot_content_hash: "b".repeat(64), source_manifest_digest: "d".repeat(64) };
      await metadata.storePreflightManifest(scope, {
        preflightToken: "rpft_w2b_manifest", requestedSpecDigest: requestedDigest,
        effectiveSpecDigest: sha256ResearchJson(effectiveSpec), datasetBindingDigest: sha256ResearchJson(datasetBinding),
        manifestDigest: sha256ResearchJson({ requestedDigest, effectiveSpec, datasetBinding, topology, snapshot: snapshotRef }),
        requestedSpec: spec as unknown as Record<string, unknown>, effectiveSpec, datasetBinding, topology,
        resourceEstimate: { schema_version: "research.resource-estimate.v1", trial_count: 1 }, snapshot: snapshotRef,
        expiresAt: new Date(Date.now() + 60_000),
      }, 4);
      const created = await new ResearchRunCreateService(
        metadata, new ResearchRunAdmissionService(metadata, config), new FakePrivatePortalProxy() as never, config,
      ).create(admin, scope, {
        schema_version: "research.run-create.v1", client_intent_id: "w2b-restart-intent",
        preflight_token: "rpft_w2b_manifest", requested_spec: spec, intent_kind: "NEW",
      }, "w2b-request");
      const row = await admitting.query<{ job_id: string; worker_attempt_id: string; lease_epoch: string | number }>(
        `SELECT job_id, worker_attempt_id, lease_epoch FROM research.run_producers WHERE workspace_id = $1 AND run_id = $2`,
        [scope.workspaceId, created.run_id]);
      const current = row.rows[0]!;
      return { runId: created.run_id, jobId: current.job_id, workerAttemptId: current.worker_attempt_id, leaseEpoch: Number(current.lease_epoch) };
    } finally {
      // The process that admitted the run is gone: nothing below reuses its pool or services.
      await admitting.end();
    }
  }

  async function counts() {
    const one = async (sql: string) => Number((await pool.query<{ n: string }>(sql, [scope.workspaceId])).rows[0]!.n);
    return {
      runs: await one(`SELECT count(*) AS n FROM research.runs WHERE workspace_id = $1`),
      jobs: await one(`SELECT count(*) AS n FROM research.jobs WHERE workspace_id = $1`),
      attempts: await one(`SELECT count(*) AS n FROM research.worker_attempts WHERE workspace_id = $1`),
      retries: await one(`SELECT count(*) AS n FROM research.job_outbox WHERE workspace_id = $1 AND event_type = 'RESEARCH_JOB_RETRY_READY'`),
    };
  }

  async function library(runId: string) {
    return (await pool.query<{ effective_status: string; job_state: string; job_terminal_reason: string | null }>(
      `SELECT effective_status, job_state, job_terminal_reason FROM research.run_library_rows_v1 WHERE workspace_id = $1 AND run_id = $2`,
      [scope.workspaceId, runId])).rows[0]!;
  }

  it("the late start, re-sent reserve, seal and completion settle the one admitted run COMPLETED", async () => {
    const run = await admitBeforeTheRestart();
    const restarted = processOver(pool);

    // The worker's start acknowledgement waited through the outage; it lands on the new process.
    expect(await restarted.service.ingest(ingress(run, 1, "run_started"))).toEqual({ accepted: true, latest_sequence: 1 });
    // The relay re-sends what it could not get acknowledged: the same sequence is not a second event.
    expect(await restarted.service.ingest(ingress(run, 1, "run_started"))).toEqual({ accepted: true, latest_sequence: 1 });
    expect(await restarted.service.ingest(ingress(run, 2, "heartbeat"))).toEqual({ accepted: true, latest_sequence: 2 });

    const artifactId = "rart_w2b_restart";
    const reserve: ResearchArtifactReservationInput = {
      artifactId, runId: run.runId, workerAttemptId: run.workerAttemptId, leaseEpoch: run.leaseEpoch,
      storageLocator: `artifacts/${artifactId}`, retentionClass: "RESEARCH_EVIDENCE",
    };
    const first = await restarted.metadata.reserveArtifact(scope, reserve);
    // The reserve answer was lost: the worker re-sends the same identity and gets the same revision back.
    const again = await restarted.metadata.reserveArtifact(scope, reserve);
    expect(again).toMatchObject({ artifactRevision: first.artifactRevision, state: "WRITING", replayed: true });
    expect(await restarted.metadata.sealArtifact(scope, sealInput(run, artifactId))).toEqual({ replayed: false });
    expect(await restarted.metadata.sealArtifact(scope, sealInput(run, artifactId))).toEqual({ replayed: true });

    const done = ingress(run, 3, "run_completed", sealedCompletion(run, 3));
    expect(await restarted.service.ingest(done)).toEqual({ accepted: true, latest_sequence: 3 });
    expect(await restarted.service.ingest(done)).toEqual({ accepted: true, latest_sequence: 3 });

    const read = await restarted.service.read(admin, scope, run.runId);
    expect(read.current).toMatchObject({ job_state: "SUCCEEDED", effective_status: "COMPLETED" });
    expect(await library(run.runId)).toMatchObject({ effective_status: "COMPLETED", job_state: "SUCCEEDED" });
    expect(await counts()).toEqual({ runs: 1, jobs: 1, attempts: 1, retries: 0 });
    const artifacts = await pool.query<{ state: string }>(`SELECT state FROM research.artifacts WHERE workspace_id = $1`, [scope.workspaceId]);
    expect(artifacts.rows).toEqual([{ state: "SEALED" }]);
    expect(await restarted.metadata.recoverExpiredDurableJobs(scope)).toEqual({ recovered: 0, terminal: 0 });
  });

  it("an attempt that never comes back is settled by the lease sweep: interrupted, never COMPLETED, never replaced", async () => {
    const run = await admitBeforeTheRestart();
    const restarted = processOver(pool);
    await restarted.service.ingest(ingress(run, 1, "run_started"));
    const artifactId = "rart_w2b_crash";
    await restarted.metadata.reserveArtifact(scope, {
      artifactId, runId: run.runId, workerAttemptId: run.workerAttemptId, leaseEpoch: run.leaseEpoch,
      storageLocator: `artifacts/${artifactId}`, retentionClass: "RESEARCH_EVIDENCE",
    });
    // The worker process died with the child (no engine checkpoint): its lease runs out.
    await pool.query(`UPDATE research.worker_attempts SET expires_at = now() - interval '1 minute' WHERE workspace_id = $1 AND worker_attempt_id = $2`,
      [scope.workspaceId, run.workerAttemptId]);
    expect(await restarted.metadata.recoverExpiredDurableJobs(scope)).toMatchObject({ recovered: 1 });

    const attempt = await pool.query<{ state: string; exit_reason: string }>(
      `SELECT state, exit_reason FROM research.worker_attempts WHERE workspace_id = $1 AND worker_attempt_id = $2`,
      [scope.workspaceId, run.workerAttemptId]);
    expect(attempt.rows[0]).toEqual({ state: "LOST_LEASE", exit_reason: "LEASE_EXPIRED" });
    const artifact = await pool.query<{ state: string }>(`SELECT state FROM research.artifacts WHERE workspace_id = $1 AND artifact_id = $2`,
      [scope.workspaceId, artifactId]);
    expect(artifact.rows[0]?.state).toBe("ABORTED");
    // A late worker (the one that was only slow) cannot seal, finish or resurrect the lost attempt.
    await expect(restarted.metadata.sealArtifact(scope, sealInput(run, artifactId))).rejects.toBeTruthy();
    await expectCode(restarted.service.ingest(ingress(run, 2, "run_completed", sealedCompletion(run, 2))), "RESEARCH_PROGRESS_STALE_LEASE");
    expect((await library(run.runId)).effective_status).toBe("QUEUED");

    // No worker takes the retry: the run ends FAILED with its typed reason, not COMPLETED, still one run.
    await pool.query(`UPDATE research.jobs SET retry_not_before = now() - interval '3 days' WHERE workspace_id = $1 AND job_id = $2`,
      [scope.workspaceId, run.jobId]);
    expect((await restarted.service.reconcile(scope)).expired).toEqual([run.runId]);
    const failed = await library(run.runId);
    expect(failed).toMatchObject({ effective_status: "FAILED", job_state: "FAILED" });
    expect(failed.job_terminal_reason).toMatch(/^P06_RETRY_NOT_DISPATCHED: /);
    const totals = await counts();
    expect({ runs: totals.runs, jobs: totals.jobs, attempts: totals.attempts }).toEqual({ runs: 1, jobs: 1, attempts: 1 });
  });
});
