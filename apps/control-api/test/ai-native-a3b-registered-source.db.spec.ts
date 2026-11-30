/**
 * A3 U-R3 (BR-11, A3 §5.4) · registered source on a disposable PostgreSQL
 * database (every migration applied, one database for this file).
 *
 * Skips cleanly without `TEST_DATABASE_URL` (the lead runs it on the server
 * test DB). Proves, through the real `ResearchMetadataRepository` (runtime
 * role, scoped read-only transaction) and the AI Native REAL reader:
 * - a member reads the exact stored bytes of a version imported outside AI
 *   Native (another member registered it), with the version's digest;
 * - a non-member is refused 403 (NOT_READABLE in AI Native); a version of
 *   another alpha is the neutral 404; an unknown version is the same 404;
 * - a version whose stored bytes do not hash to its code digest is REFUSED
 *   SOURCE_DIGEST_MISMATCH; a version whose bound source row is gone is
 *   REFUSED SOURCE_RETENTION_GONE; a smaller byte bound is REFUSED
 *   SOURCE_TOO_LARGE; a version with no bound source row is NOT_PUBLISHED;
 * - no read changes a row of the alpha, version, source or audit tables.
 * The fault rows are inserted with triggers off (`session_replication_role`),
 * the only way to hold a state the immutability guards forbid.
 */

import { createHash, randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ResearchRegisteredSourceReader } from "../src/ai-native/context/readers/alpha-source";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { ResearchAlphaImportService } from "../src/research/alpha-import.service";
import { ResearchMetadataRepository } from "../src/research/repository";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_a3b_src_${randomUUID().replaceAll("-", "")}`;
const W = "ws_a3b_src";
const OWNER = "usr_a3b_src_owner";
const PEER = "usr_a3b_src_peer";
const OUTSIDER = "usr_a3b_src_out";
const ALPHA = "imported-alpha";
const SOURCE = 'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v1", "entrypoint": "alpha"}\n\ndef alpha(context):\n    return {}\n';
const BYTES = Buffer.from(SOURCE, "utf8");
const HEX = createHash("sha256").update(BYTES).digest("hex");
const TABLES = ["research.alphas", "research.alpha_versions", "research.import_sources", "research.audit_log"] as const;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

async function rowsSnapshot(database: Pool): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of TABLES) out[table] = (await database.query<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY 1`)).rows.map((row) => row.row);
  return out;
}

async function seed(database: Pool): Promise<void> {
  for (const user of [OWNER, PEER, OUTSIDER]) {
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password) VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [user]);
  }
  await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [W, OWNER]);
  for (const user of [OWNER, PEER]) await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [W, user]);
  const client = await database.connect();
  try {
    await client.query("SET session_replication_role = replica");
    for (const alpha of [ALPHA, "other-alpha", "legacy-alpha"]) {
      await client.query(`INSERT INTO research.alphas (workspace_id, alpha_id, name, owner_user_id, execution_subject_id) VALUES ($1, $2, $2, $3, $4)`,
        [W, alpha, OWNER, `research:${W}:${alpha}`]);
    }
    const source = async (ref: string, bytes: Buffer, digest: string) => client.query(`INSERT INTO research.import_sources
        (workspace_id, source_file_ref, actor_user_id, original_filename, source_bytes, source_digest, source_schema_version, analysis_digest,
         declared_contract, parsed_mirror, expires_at)
        VALUES ($1, $2, $3, 'alpha.py', $4, $5, 'research.alpha-source.v1', $5, '{}'::jsonb, '[]'::jsonb, now() + interval '1 hour')`,
      [W, ref, OWNER, bytes, digest]);
    // (workspace, alpha, code digest, entrypoint) is unique: the fault rows of one digest differ by entrypoint.
    const version = async (id: string, alpha: string, codeDigest: string, ref: string | null, entrypoint = "alpha") => client.query(`INSERT INTO research.alpha_versions
        (workspace_id, alpha_version_id, alpha_id, code_digest, entrypoint, dependency_ref, declared_contract, lifecycle_state, registered_by_user_id, source_file_ref)
        VALUES ($1, $2, $3, $4, $7, 'research.alpha-source.v1:restricted-definition', '{}'::jsonb, 'DRAFT', $5, $6)`,
      [W, id, alpha, codeDigest, OWNER, ref, entrypoint]);
    await source("rasrc_good", BYTES, HEX);
    await version("av_imported_alpha_1_0_0", ALPHA, HEX, "rasrc_good");
    const tampered = Buffer.from(`${SOURCE}# tampered\n`, "utf8");
    await source("rasrc_tampered", tampered, HEX);
    await version("av_imported_alpha_1_0_1", ALPHA, HEX, "rasrc_tampered", "alpha_tampered");
    await version("av_imported_alpha_1_0_2", ALPHA, HEX, "rasrc_gone", "alpha_gone");
    await source("rasrc_other", Buffer.from("x = 1\n"), createHash("sha256").update("x = 1\n").digest("hex"));
    await version("av_other_alpha_1_0_0", "other-alpha", createHash("sha256").update("x = 1\n").digest("hex"), "rasrc_other");
    // A version with no bound source row (the built-in kernel rows are pinned by identity checks; a pre-P07 row has the same shape).
    await version("av_legacy_alpha_1_0_0", "legacy-alpha", "3".repeat(64), null);
  } finally {
    await client.query("SET session_replication_role = origin");
    client.release();
  }
}

describe.skipIf(!baseUrl)("A3 U-R3 · registered source on PostgreSQL", () => {
  let database: Pool;
  let service: ResearchAlphaImportService;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), connectionTimeoutMillis: 10_000 });
    await seed(database);
    service = new ResearchAlphaImportService(new ResearchMetadataRepository(database), {} as never, {} as never);
  }, 180_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("a peer member reads the exact bytes another member imported; the AI Native reader agrees; nothing is written", async () => {
    const before = await rowsSnapshot(database);
    const read = await service.registeredSource({ workspaceId: W, actorUserId: PEER }, { alphaId: ALPHA, alphaVersionId: "av_imported_alpha_1_0_0" });
    expect(read).toMatchObject({ state: "AVAILABLE", source_text: SOURCE, source_digest: HEX, byte_length: BYTES.byteLength, retention: "RETAINED_WITH_VERSION" });
    const reader = new ResearchRegisteredSourceReader(new WorkspacesRepository(database), service);
    expect(await reader.read({ workspaceId: W, actorUserId: PEER, nowUtcMs: Date.now(), alphaId: null, alphaVersionId: "av_imported_alpha_1_0_0" }))
      .toMatchObject({ state: "AVAILABLE", alpha_id: ALPHA, source_digest: `sha256:${HEX}` });
    expect(await rowsSnapshot(database)).toEqual(before);
  });

  it("forbidden workspace, wrong association and unknown version", async () => {
    await expect(service.registeredSource({ workspaceId: W, actorUserId: OUTSIDER }, { alphaId: ALPHA, alphaVersionId: "av_imported_alpha_1_0_0" }))
      .rejects.toMatchObject({ status: 403 });
    const reader = new ResearchRegisteredSourceReader(new WorkspacesRepository(database), service);
    await expect(reader.read({ workspaceId: W, actorUserId: OUTSIDER, nowUtcMs: Date.now(), alphaId: ALPHA, alphaVersionId: "av_imported_alpha_1_0_0" }))
      .rejects.toMatchObject({ reason: "NOT_READABLE" });
    await expect(service.registeredSource({ workspaceId: W, actorUserId: OWNER }, { alphaId: ALPHA, alphaVersionId: "av_other_alpha_1_0_0" }))
      .rejects.toMatchObject({ code: "RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND", status: 404 });
    await expect(service.registeredSource({ workspaceId: W, actorUserId: OWNER }, { alphaId: ALPHA, alphaVersionId: "av_imported_alpha_9_9_9" }))
      .rejects.toMatchObject({ code: "RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND", status: 404 });
  });

  it("digest mismatch, retention gone, oversize and the built-in kernel are typed with no text; nothing is written", async () => {
    const before = await rowsSnapshot(database);
    const scope = { workspaceId: W, actorUserId: OWNER };
    expect(await service.registeredSource(scope, { alphaId: ALPHA, alphaVersionId: "av_imported_alpha_1_0_1" })).toMatchObject({ state: "REFUSED", reason_code: "SOURCE_DIGEST_MISMATCH" });
    expect(await service.registeredSource(scope, { alphaId: ALPHA, alphaVersionId: "av_imported_alpha_1_0_2" })).toMatchObject({ state: "REFUSED", reason_code: "SOURCE_RETENTION_GONE" });
    expect(await service.registeredSource(scope, { alphaId: ALPHA, alphaVersionId: "av_imported_alpha_1_0_0", maxBytes: 16 }))
      .toMatchObject({ state: "REFUSED", reason_code: "SOURCE_TOO_LARGE", byte_length: BYTES.byteLength, max_bytes: 16 });
    expect(await service.registeredSource(scope, { alphaId: "legacy-alpha", alphaVersionId: "av_legacy_alpha_1_0_0" }))
      .toEqual({ state: "NOT_PUBLISHED", alpha_id: "legacy-alpha", alpha_version_id: "av_legacy_alpha_1_0_0", code_digest: "3".repeat(64),
        reason_code: "SOURCE_NOT_STORED" });
    expect(await rowsSnapshot(database)).toEqual(before);
  });
});
