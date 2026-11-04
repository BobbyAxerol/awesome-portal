/**
 * A3 U-R2 (BR-21, A3 §8.1) · `readStored` on a disposable PostgreSQL
 * database (every migration applied, one database for this file).
 *
 * Skips cleanly without `TEST_DATABASE_URL` (the lead runs it on the server
 * test DB). Proves with rows, not mocks:
 * - a SUCCEEDED, profile-bound run with no sealed report: three `readStored`
 *   reads and three agent `research.read_report` calls (REAL reader, real
 *   executor) leave every report table and the Research audit log byte for
 *   byte as they were, and answer the typed absence with its build action;
 * - the old `read` on the same run does write (it claims the LW-02 repair and
 *   records its outcome), so the comparison is not vacuous; `readStored`
 *   afterwards reports that repair state and still writes nothing;
 * - a non-member is refused 403 and writes nothing.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AI_NATIVE_REPORT_READER, ResearchReportReader } from "../src/ai-native/context/readers/reports";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { buildManifest } from "../src/ai-native/context/manifest";
import { currentSourceExecutionRecipes } from "../src/research/current-source-profile";
import { ResearchReportRepository } from "../src/research/report.repository";
import { ResearchReportService } from "../src/research/report.service";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3b_rs_${randomUUID().replaceAll("-", "")}`;
const W = "ws_a3b_rs";
const U = "usr_a3b_rs";
const OUTSIDER = "usr_a3b_rs_out";
const RUN = "rrun_a3b_read_stored";
const DIGEST = "a".repeat(64);
const recipe = currentSourceExecutionRecipes()[0]! as { profile_id: string; profile_digest: string };
const TABLES = ["research.run_report_manifests_v1", "research.run_report_annotations_v1", "research.run_report_export_jobs_v1",
  "research.run_report_materialization_retries_v1", "research.audit_log"] as const;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

/** Every row of each report table (and the audit log), as canonical text: a write of any kind changes it. */
async function rowsSnapshot(database: Pool): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of TABLES) {
    const result = await database.query<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY 1`);
    out[table] = result.rows.map((row) => row.row);
  }
  return out;
}

async function seed(database: Pool): Promise<void> {
  for (const user of [U, OUTSIDER]) {
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [user]);
  }
  await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [W, U]);
  await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [W, U]);
  const client = await database.connect();
  try {
    await client.query("SET session_replication_role = replica");
    await client.query(`INSERT INTO research.runs
      (workspace_id, run_id, attempt_id, run_kind, relationship_kind, logical_run_key, request_spec_digest,
       effective_spec_digest, engine_release_id, dataset_binding_digest, state, submitted_by_user_id)
      VALUES ($1, $2, 'att_' || $2, 'PRIMARY', 'PRIMARY', $2, $3, $3, 'er_quantbt_111', $3, 'READY', $4)`, [W, RUN, DIGEST, U]);
    await client.query(`INSERT INTO research.jobs
      (workspace_id, job_id, run_id, command_id, logical_work_key, job_kind, queue_class, cost_estimate, resource_class, state, requested_by_user_id)
      VALUES ($1, 'job_' || $2, $2, 'cmd_' || $2, 'work_' || $2, 'PRIMARY', 'HEAVY', '{}'::jsonb, 'standard', 'SUCCEEDED', $3)`, [W, RUN, U]);
    await client.query(`INSERT INTO research.worker_attempts
      (workspace_id, worker_attempt_id, job_id, ordinal, worker_id, lease_epoch, expires_at, state)
      VALUES ($1, 'rwa_' || $2, 'job_' || $2, 1, 'worker-a3b', 1, now() + interval '1 hour', 'SUCCEEDED')`, [W, RUN]);
    await client.query(`INSERT INTO research.run_producers
      (workspace_id, run_id, attempt_id, job_id, actor_user_id, client_intent_id, intent_kind, preflight_token,
       alpha_id, alpha_version_id, execution_adapter_id, adapter_contract_digest, requested_spec_digest,
       effective_spec_digest, dataset_binding_digest, manifest_digest, snapshot_id, snapshot_content_hash,
       work_digest, legacy_request, dispatch_state, worker_attempt_id, lease_epoch, portal_receipt, execution_profile_id, execution_profile_digest)
      VALUES ($1, $2, 'att_' || $2, 'job_' || $2, $3, 'intent-' || $2, 'NEW', 'rpft_' || $2,
              'delta-rsi-polynomial-alpha', 'av_a3b_rs', 'p04.delta-rsi.v1', $4, $4, $4, $4, $4,
              'dss_0123456789abcdef0123456789abcdef', $4, $4, '{}'::jsonb, 'DISPATCHED', 'rwa_' || $2, 1, '{}'::jsonb, $5, $6)`,
    [W, RUN, U, DIGEST, recipe.profile_id, recipe.profile_digest]);
  } finally {
    await client.query("SET session_replication_role = origin");
    client.release();
  }
}

function service(database: Pool): ResearchReportService {
  // The P13–P17 readers are deliberately empty objects: readStored must never reach them; the old read's repair fails on them.
  const none = {} as never;
  return new ResearchReportService(new ResearchReportRepository(database), none, none, none, none, none, none,
    { FEATURE_RESEARCH_REPORTS: "true", FEATURE_RESEARCH_CURRENT_SOURCE: "true" } as never);
}

function toolContext(): ToolExecutionContext {
  const pins = [{ ref_kind: "RUN" as const, ref: RUN }];
  return { contextRevision: 1, manifest: buildManifest({ actorUserId: U, workspaceId: W, mode: "ASK", pinnedRefs: pins }), pinnedRefs: pins,
    actorUserId: U, workspaceId: W, nowUtcMs: Date.now() } as ToolExecutionContext;
}

describe.skipIf(!baseUrl)("A3 U-R2 · readStored on PostgreSQL: no row, seal or audit changes", () => {
  let database: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), connectionTimeoutMillis: 10_000 });
    await seed(database);
  }, 180_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("repeated readStored and agent read_report calls leave every report row and the audit log unchanged; the old read writes", async () => {
    const reports = service(database);
    const scope = { workspaceId: W, actorUserId: U };
    const before = await rowsSnapshot(database);
    expect(before["research.run_report_materialization_retries_v1"]).toEqual([]);
    for (let i = 0; i < 3; i += 1) {
      expect(await reports.readStored(scope, RUN)).toEqual({ state: "NOT_STORED", run_id: RUN, run_state: "READY", reason_code: "REPORT_NOT_STORED",
        build_action: { kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true } });
    }
    const tools = new AiNativeToolExecutor(null, { get: <T>(token: symbol): T | null =>
      (token === AI_NATIVE_REPORT_READER ? new ResearchReportReader(reports, { isMember: async () => true } as never) as T : null) });
    for (let i = 0; i < 3; i += 1) {
      const page = await tools.execute("research.read_report", { run_id: RUN }, toolContext());
      expect(page.content).toContain("REPORT_NOT_STORED");
      expect(page.content).toContain("ai_native.stored_report_absence.v1");
    }
    expect(await rowsSnapshot(database)).toEqual(before);

    // The Report screen's read on the same facts claims the repair and records its outcome: the side effect readStored does not have.
    await expect(reports.read(scope, RUN)).rejects.toMatchObject({ code: "RESEARCH_REPORT_UNAVAILABLE", status: 503 });
    const afterRead = await rowsSnapshot(database);
    expect(afterRead["research.run_report_materialization_retries_v1"]).toHaveLength(1);
    expect(afterRead["research.run_report_materialization_retries_v1"][0]).toContain("\"state\": \"FAILED\"");

    for (let i = 0; i < 3; i += 1) {
      expect(await reports.readStored(scope, RUN)).toMatchObject({ state: "NOT_STORED", reason_code: "REPORT_REPAIR_FAILED",
        repair_failure_code: "RESEARCH_REPORT_UNAVAILABLE", build_action: { kind: "OPEN_REPORT" } });
    }
    expect(await rowsSnapshot(database)).toEqual(afterRead);
  });

  it("a non-member is refused like the Report read and writes nothing; an unknown run is a 404, not an absence", async () => {
    const reports = service(database);
    const before = await rowsSnapshot(database);
    await expect(reports.readStored({ workspaceId: W, actorUserId: OUTSIDER }, RUN)).rejects.toMatchObject({ status: 403 });
    await expect(reports.readStored({ workspaceId: W, actorUserId: U }, "rrun_a3b_unknown")).rejects.toMatchObject({ code: "RESEARCH_REPORT_NOT_FOUND", status: 404 });
    expect(await rowsSnapshot(database)).toEqual(before);
  });
});
