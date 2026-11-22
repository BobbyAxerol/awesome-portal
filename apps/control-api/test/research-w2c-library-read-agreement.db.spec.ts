/**
 * A3-W2C F20 (A3 §13.2, Research half) · does the Run Library list a run whose per-run reads answer 404, on a
 * disposable PostgreSQL database? Skips without `TEST_DATABASE_URL` (the `.db.spec.ts` lane).
 *
 * The cell receipt: "the Run Library lists admin-workspace runs to a member whose per-run reads answer 404" (S12-P13
 * p13a, DX-369 d). The seed is that shape: an ADMIN owns workspace W and creates a run through the product path
 * (`ResearchRunCreateService`, run + attempt + job + producer in one transaction); a USER is a MEMBER of W; an outsider
 * is not. Each row the Library lists to the member is then read the way Screen 04 and Run Progress read it, with the
 * same scope (W, member): the Hub (`ResearchEvidenceRepository.hub`) and the progress run read
 * (`ResearchProgressRepository.readRun`).
 *
 * What it pins:
 *  1. a product-path run: listed to the member, and both per-run reads answer it (list and read agree);
 *  2. a legacy 1.0.8 row (`public.run_read_models`): listed as LEGACY_1_0_8_METADATA; the Hub answers it as a LEGACY
 *     row (never 404); the progress read is 404, which the Library never links for that row (`openTarget`, FG 01-13);
 *  3. the one shape where list and read disagree: a `research.runs` row with no `research.run_producers` row (the
 *     view LEFT JOINs the producer, the per-run reads INNER JOIN it). No current product path writes it
 *     (`repository.ts` inserts run, job and producer in one transaction); it is seeded here to name it;
 *  4. the same run read in another scope (the member's own workspace, i.e. a read without `workspace_id` after a list
 *     with `workspace_id=W`) is not found: a different scope, not a list/read disagreement;
 *  5. the outsider lists nothing of W (the repository's own membership check; the route answers the neutral 404 first).
 */
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ResearchEvidenceRepository } from "../src/research/evidence.repository";
import { ResearchP04DeltaBindingService } from "../src/research/p04-delta-binding.service";
import { ResearchProgressRepository } from "../src/research/progress.repository";
import { ResearchMetadataRepository } from "../src/research/repository";
import { ResearchRunAdmissionService } from "../src/research/run-admission.service";
import { ResearchRunCreateService } from "../src/research/run-create.service";
import { ResearchRunLibraryQuerySchema } from "../src/research/run-library.contract";
import { ResearchRunLibraryRepository } from "../src/research/run-library.repository";
import { migrateTestDatabase } from "./harness";
import { flagConfig, manifestFor, p04Requested, w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_w2c_f20_${randomUUID().replaceAll("-", "")}`;
function databaseUrl(name: string) {
  const url = new URL(baseUrl ?? "postgres://portal:portal@127.0.0.1:5432/portal_control_test");
  url.pathname = `/${name}`;
  return url.toString();
}
const W = "w2c-ws-admin";
const OWN = "w2c-ws-member-own";
const admin = { workspaceId: W, actorUserId: "w2c-admin" };
const member = { workspaceId: W, actorUserId: "w2c-member" };
const outsider = { workspaceId: W, actorUserId: "w2c-outsider" };
const digest = createHash("sha256").update("w2c-f20").digest("hex");

describe.skipIf(!baseUrl)("A3-W2C F20 · Run Library list vs per-run reads, one scope (PostgreSQL)", () => {
  let pool: Pool;
  let library: ResearchRunLibraryRepository;
  let evidence: ResearchEvidenceRepository;
  let progress: ResearchProgressRepository;
  let productRun: string;
  const legacyRun = "w2c-legacy-run-1";
  const orphanRun = "rrun_w2c_no_producer";

  beforeAll(async () => {
    const root = new Pool({ connectionString: databaseUrl("postgres") });
    try { await root.query(`CREATE DATABASE ${databaseName}`); } finally { await root.end(); }
    await migrateTestDatabase(databaseUrl(databaseName));
    pool = new Pool({ connectionString: databaseUrl(databaseName), max: 8 });
    const repository = new ResearchMetadataRepository(pool);
    for (const [userId, role] of [[admin.actorUserId, "ADMIN"], [member.actorUserId, "USER"], [outsider.actorUserId, "USER"]] as const) {
      await pool.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
        VALUES ($1, $1, 'A3-W2C F20', $2, 'ACTIVE', false)`, [userId, role]);
    }
    await pool.query(`INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, 'W2C admin', $2), ($3, 'W2C member own', $4)`,
      [W, admin.actorUserId, OWN, member.actorUserId]);
    await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER'), ($4, $3, 'OWNER')`,
      [W, admin.actorUserId, member.actorUserId, OWN]);
    const owner = { ...w1Admin, userId: admin.actorUserId };
    await new ResearchP04DeltaBindingService(repository).install(owner, admin);
    const config = flagConfig(true);
    const handleWrite = vi.fn(async (): Promise<unknown> => { throw new Error("w2c: no transport in this lane"); });
    const service = new ResearchRunCreateService(repository, new ResearchRunAdmissionService(repository, config as never), { handleWrite } as never, config as never);
    const spec = p04Requested();
    const stored = await repository.storePreflightManifest(admin, { ...manifestFor(spec, { token: "rpft_w2c_f20_1" }), expiresAt: new Date(Date.now() + 60_000) }, 16);
    await service.create(owner, admin, { schema_version: "research.run-create.v1", client_intent_id: "w2c.f20.product", preflight_token: stored.preflightToken, requested_spec: spec, intent_kind: "NEW" }, "req_w2c_f20")
      .catch(() => undefined); // the transport is down: the run, its job and its producer are written, dispatch stays PENDING
    productRun = (await pool.query<{ run_id: string }>("SELECT run_id FROM research.run_producers WHERE client_intent_id = 'w2c.f20.product'")).rows[0]!.run_id;
    // A legacy 1.0.8 row of W (the legacy façade's read model).
    await pool.query(`INSERT INTO run_read_models (run_id, workspace_id, owner_user_id, status) VALUES ($1, $2, $3, 'COMPLETED')`, [legacyRun, W, admin.actorUserId]);
    // The disagreeing shape, seeded only to name it: a durable run row with no producer (no product path writes this).
    const versionId = (await pool.query<{ alpha_version_id: string }>("SELECT alpha_version_id FROM research.alpha_versions WHERE workspace_id = $1 LIMIT 1", [W])).rows[0]!.alpha_version_id;
    await pool.query(`INSERT INTO research.attempts (workspace_id, attempt_id, alpha_version_id, client_intent_id, request_payload_digest, intent_kind, state, created_by_user_id)
      VALUES ($1, 'att_w2c_orphan', $2, 'w2c.f20.orphan', $3, 'NEW', 'QUEUED', $4)`, [W, versionId, digest, admin.actorUserId]);
    await pool.query(`INSERT INTO research.runs (workspace_id, run_id, attempt_id, run_kind, relationship_kind, logical_run_key, request_spec_digest, effective_spec_digest,
      engine_release_id, dataset_binding_digest, state, submitted_by_user_id)
      VALUES ($1, $2, 'att_w2c_orphan', 'PRIMARY', 'PRIMARY', 'primary', $3, $3, 'quantbt-1.1.1', $3, 'QUEUED', $4)`, [W, orphanRun, digest, admin.actorUserId]);
    library = new ResearchRunLibraryRepository(pool);
    evidence = new ResearchEvidenceRepository(pool);
    progress = new ResearchProgressRepository(pool);
  });
  afterAll(async () => {
    await pool?.end();
    const root = new Pool({ connectionString: databaseUrl("postgres") });
    try { await root.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await root.end(); }
  });

  const listed = async (scope: { workspaceId: string; actorUserId: string }) =>
    (await library.list(scope, ResearchRunLibraryQuerySchema.parse({ limit: "50" }), null)).rows as Array<{ run_id: string; source_kind: string }>;
  const hubOf = (scope: { workspaceId: string; actorUserId: string }, runId: string) => evidence.hub(scope, runId);
  const progressOf = (scope: { workspaceId: string; actorUserId: string }, runId: string) =>
    progress.readRun(scope, runId).then(() => "READ" as const, (error: { code?: string; status?: number }) => error.code ?? "ERROR");

  it("1 · a product-path run is listed to the member and both per-run reads answer it", async () => {
    const rows = await listed(member);
    expect(rows.find((row) => row.run_id === productRun)?.source_kind).toBe("RESEARCH_DURABLE");
    expect(await hubOf(member, productRun)).toMatchObject({ kind: "DURABLE", runId: productRun });
    expect(await progressOf(member, productRun)).toBe("READ");
  });

  it("2 · a legacy 1.0.8 row is listed as legacy; the Hub answers it as LEGACY; progress is 404 and the Library never links it", async () => {
    const rows = await listed(member);
    expect(rows.find((row) => row.run_id === legacyRun)?.source_kind).toBe("LEGACY_1_0_8_METADATA");
    expect(await hubOf(member, legacyRun)).toMatchObject({ kind: "LEGACY", runId: legacyRun });
    expect(await progressOf(member, legacyRun)).toBe("RESEARCH_PROGRESS_NOT_FOUND");
  });

  it("3 · the one disagreeing shape: a run row with no producer is listed while the Hub and progress find nothing", async () => {
    const rows = await listed(member);
    expect(rows.find((row) => row.run_id === orphanRun)?.source_kind).toBe("RESEARCH_DURABLE");
    expect(await hubOf(member, orphanRun)).toBeNull();
    expect(await progressOf(member, orphanRun)).toBe("RESEARCH_PROGRESS_NOT_FOUND");
    // The product path never leaves it: every product run of W has its producer.
    const missing = await pool.query(`SELECT run.run_id FROM research.runs run LEFT JOIN research.run_producers producer
      ON producer.workspace_id = run.workspace_id AND producer.run_id = run.run_id WHERE run.workspace_id = $1 AND producer.run_id IS NULL`, [W]);
    expect(missing.rows.map((row) => row.run_id)).toEqual([orphanRun]);
  });

  it("4 · the same run read in the member's own workspace (a read without workspace_id) is not found: another scope", async () => {
    expect(await hubOf({ workspaceId: OWN, actorUserId: member.actorUserId }, productRun)).toBeNull();
    expect(await progressOf({ workspaceId: OWN, actorUserId: member.actorUserId }, productRun)).toBe("RESEARCH_PROGRESS_NOT_FOUND");
  });

  it("5 · the outsider lists nothing of W", async () => {
    await expect(listed(outsider)).rejects.toMatchObject({ code: "RESEARCH_RUN_LIBRARY_FORBIDDEN" });
  });
});
