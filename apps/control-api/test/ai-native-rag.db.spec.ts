/**
 * S2-B2 · lexical index PostgreSQL proof on a disposable database
 * (migration 101, DX-71, HF-V11-12/19).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 101 applies
 * with append-only guards and SELECT/INSERT-only runtime grants, an entry
 * can never point at another workspace's build, the repository round-trips
 * a build and answers token candidates scoped by workspace and build, the
 * index service rebuilds into a new immutable build when the source moves,
 * and a member of workspace B never sees workspace A's entries.
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import {
  AiNativeLexicalIndex,
  AiNativeLexicalIndexRepository,
  LexicalEntryCollector,
  LEXICAL_REBUILD_MIN_INTERVAL_MS,
  type LexicalSource,
  type LexicalSourceSnapshot,
} from "../src/ai-native/context/readers/lexical-index";
import { newAiNativeId } from "../src/ai-native/ids";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_rag_${randomUUID().replaceAll("-", "")}`;
const NOW = 1_790_700_000_000;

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

function source(entries: Array<[string, string]>, revision = { value: 1 }): LexicalSource {
  return {
    kind: "REAL",
    operationId: "researchRunLibraryListV1",
    async probe() {
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: revision.value } };
    },
    async snapshot(): Promise<LexicalSourceSnapshot> {
      const collector = new LexicalEntryCollector();
      for (const [runId, label] of entries) collector.add("RUN", runId, [runId, label], "researchRunLibraryListV1", { run_id: runId });
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: revision.value }, entries: collector.list(), complete: true };
    },
  };
}

describe.skipIf(!baseUrl)("AI Native S2-B2 · lexical index on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeLexicalIndexRepository;
  const members = { isMember: async (workspaceId: string, userId: string) => (workspaceId === "ws_rag_a" && userId === "usr_rag_a") || (workspaceId === "ws_rag_b" && userId === "usr_rag_b") };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 6 });
    await seedUser(database, "usr_rag_a", "ws_rag_a");
    await seedUser(database, "usr_rag_b", "ws_rag_b");
    repository = new AiNativeLexicalIndexRepository(database);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 101 with append-only guards and SELECT/INSERT-only runtime grants", async () => {
    const shape = await database.query<Record<string, boolean>>(`
      SELECT
        to_regclass('ai_native.lexical_index_builds') IS NOT NULL AS builds,
        to_regclass('ai_native.lexical_index') IS NOT NULL AS entries,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_lexical_index_builds_append_only_guard') AS builds_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_lexical_index_append_only_guard') AS entries_guard,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ai_native_lexical_index_same_workspace_guard') AS workspace_guard,
        has_table_privilege('portal_research_runtime', 'ai_native.lexical_index', 'SELECT') AS entries_select,
        has_table_privilege('portal_research_runtime', 'ai_native.lexical_index', 'INSERT') AS entries_insert,
        has_table_privilege('portal_research_runtime', 'ai_native.lexical_index', 'UPDATE') AS entries_update,
        has_table_privilege('portal_research_runtime', 'ai_native.lexical_index', 'DELETE') AS entries_delete,
        has_table_privilege('portal_research_runtime', 'ai_native.lexical_index_builds', 'UPDATE') AS builds_update,
        has_table_privilege('portal_research_runtime', 'ai_native.lexical_index_builds', 'DELETE') AS builds_delete
    `);
    expect(shape.rows[0]).toEqual({
      builds: true, entries: true, builds_guard: true, entries_guard: true, workspace_guard: true,
      entries_select: true, entries_insert: true, entries_update: false, entries_delete: false, builds_update: false, builds_delete: false,
    });
  });

  it("round-trips a build, answers candidates scoped by workspace and build, and refuses UPDATE/DELETE", async () => {
    const buildId = newAiNativeId("lxb");
    const revision = `lx1_${"1".repeat(64)}`;
    await repository.insertBuild({
      build_id: buildId, workspace_id: "ws_rag_a", source_kind: "REAL", source_revision: revision,
      watermark_utc_ms: NOW, built_at_utc_ms: NOW, entry_count: 2, complete: true,
    }, [
      { entry_key: "run:rrun_a", kind: "RUN", text: "rrun_a R-WFO-118", source_operation: "researchRunLibraryListV1", ref_run_id: "rrun_a", ref_alpha_id: null },
      { entry_key: "parameter:rsi_l", kind: "PARAMETER", text: "rsi_l", source_operation: "researchCurrentSourceSearchGetV1", ref_run_id: "rrun_a", ref_alpha_id: null },
    ], "usr_rag_a");
    expect(await repository.latestBuild("ws_rag_a")).toMatchObject({ build_id: buildId, entry_count: 2, complete: true, source_revision: revision });
    expect(await repository.latestBuild("ws_rag_b")).toBeNull();
    expect((await repository.candidates("ws_rag_a", buildId, ["r-wfo"], 10)).map((entry) => entry.entry_key)).toEqual(["run:rrun_a"]);
    expect(await repository.candidates("ws_rag_b", buildId, ["r-wfo"], 10)).toEqual([]);
    // A quote or a percent sign is a bound parameter, never a pattern.
    expect(await repository.candidates("ws_rag_a", buildId, ["%'"], 10)).toEqual([]);
    await expect(database.query("UPDATE ai_native.lexical_index SET text = 'x' WHERE build_id = $1", [buildId])).rejects.toMatchObject({ code: "55000" });
    await expect(database.query("DELETE FROM ai_native.lexical_index_builds WHERE build_id = $1", [buildId])).rejects.toMatchObject({ code: "55000" });
  });

  it("refuses an entry that names another workspace than its build", async () => {
    const buildId = newAiNativeId("lxb");
    const revision = `lx1_${"2".repeat(64)}`;
    await expect(repository.insertBuild({
      build_id: buildId, workspace_id: "ws_rag_a", source_kind: "REAL", source_revision: revision,
      watermark_utc_ms: NOW, built_at_utc_ms: NOW, entry_count: 0, complete: true,
    }, [], "usr_rag_a")).resolves.toBeUndefined();
    await expect(database.query(
      `INSERT INTO ai_native.lexical_index (build_id, workspace_id, entry_key, kind, text, source_operation, source_revision, watermark_utc_ms, built_at_utc_ms)
       VALUES ($1, 'ws_rag_b', 'run:x', 'RUN', 'x', 'researchRunLibraryListV1', $2, 0, 0)`, [buildId, revision],
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("rebuilds into a new immutable build when the source moves and keeps workspaces apart", async () => {
    const revision = { value: 1 };
    // The store already holds a build for ws_rag_a from the previous test; start the clock past the
    // once-a-minute rebuild throttle so the fingerprint move rebuilds instead of serving that build as STALE.
    const clock = { t: NOW + LEXICAL_REBUILD_MIN_INTERVAL_MS + 10_000, now() { return this.t; } };
    const a = new AiNativeLexicalIndex(repository, source([["rrun_secret_a", "secret label"]], revision), members, clock);
    const first = await a.search({ actorUserId: "usr_rag_a", workspaceId: "ws_rag_a", nowUtcMs: NOW, query: "secret" });
    expect(first.data.hits.map((hit) => hit.ref.run_id)).toEqual(["rrun_secret_a"]);
    revision.value = 2;
    clock.t += LEXICAL_REBUILD_MIN_INTERVAL_MS + 1;
    const second = await a.search({ actorUserId: "usr_rag_a", workspaceId: "ws_rag_a", nowUtcMs: NOW, query: "secret" });
    expect(second.data.build.build_id).not.toBe(first.data.build.build_id);
    const builds = await database.query("SELECT count(*)::int AS n FROM ai_native.lexical_index_builds WHERE workspace_id = 'ws_rag_a'");
    expect(builds.rows[0].n).toBeGreaterThanOrEqual(2);

    const b = new AiNativeLexicalIndex(repository, source([["rrun_b", "other"]]), members, clock);
    const isolated = await b.search({ actorUserId: "usr_rag_b", workspaceId: "ws_rag_b", nowUtcMs: NOW, query: "secret" });
    expect(isolated.data.hits).toEqual([]);
    await expect(b.search({ actorUserId: "usr_rag_b", workspaceId: "ws_rag_a", nowUtcMs: NOW, query: "secret" })).rejects.toMatchObject({ reason: "NOT_READABLE" });
  });
});
