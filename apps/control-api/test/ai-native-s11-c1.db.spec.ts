/**
 * S11-C1 · migration 163 and the lexical observe flush on a disposable
 * PostgreSQL database (BR-24, F14-07).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the retention function
 * exists, is not executable by PUBLIC or the runtime role and refuses bad
 * bounds (22023); a dry run lists the superseded builds older than the
 * retention and deletes nothing; an apply deletes exactly those builds and
 * their entries, keeps every workspace's newest build and leaves the 146
 * append-only triggers enabled (55000 afterwards); the runtime role cannot
 * delete a build; observed terms flushed by the shutdown hook through the
 * repository are read by a restarted index.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeLexicalIndex, AiNativeLexicalIndexRepository, LexicalEntryCollector, type LexicalSource } from "../src/ai-native/context/readers/lexical-index";
import { runLexicalRetention } from "../src/ai-native/context/readers/lexical-retention";
import { newAiNativeId } from "../src/ai-native/ids";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11c1_${randomUUID().replaceAll("-", "")}`;
const HOUR = 3_600_000;
const NOW = 1_790_800_000_000;
const WS_A = "ws_s11c1_db_a";
const WS_B = "ws_s11c1_db_b";
const USER = "usr_s11c1_db_a";

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

function source(): LexicalSource {
  return {
    kind: "REAL",
    operationId: "researchRunLibraryListV1",
    async probe() {
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: 1 } };
    },
    async snapshot() {
      const collector = new LexicalEntryCollector();
      collector.add("RUN", "rrun_a", ["rrun_a", "baseline"], "researchRunLibraryListV1", { run_id: "rrun_a" });
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: 1 }, entries: collector.list(), complete: true };
    },
  };
}

describe.skipIf(!baseUrl)("AI Native S11-C1 · migration 163 and lexical flush on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeLexicalIndexRepository;
  const builds: Record<string, string> = {};

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 10_000 });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 4, connectionTimeoutMillis: 10_000 });
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [USER]);
    for (const workspaceId of [WS_A, WS_B]) {
      await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [workspaceId, USER]);
      await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [workspaceId, USER]);
    }
    repository = new AiNativeLexicalIndexRepository(database);
    // WS_A: three builds (two superseded, one older than the retention); WS_B: one old build that is its newest.
    for (const [name, workspaceId, ageHours] of [["a_old", WS_A, 72], ["a_mid", WS_A, 30], ["a_new", WS_A, 1], ["b_only", WS_B, 90]] as const) {
      const buildId = newAiNativeId("lxb");
      builds[name] = buildId;
      const revision = `lx1_${String(Object.keys(builds).length).repeat(64)}`;
      await repository.insertBuild({ build_id: buildId, workspace_id: workspaceId, source_kind: "REAL", source_revision: revision, watermark_utc_ms: NOW,
        built_at_utc_ms: NOW - ageHours * HOUR, entry_count: 1, complete: true },
      [{ entry_key: "run:rrun_a", kind: "RUN", text: "rrun_a baseline", source_operation: "researchRunLibraryListV1", ref_run_id: "rrun_a", ref_alpha_id: null }], USER);
    }
  }, 180_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 10_000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("creates the retention function without any grant to PUBLIC or the runtime role and refuses bad bounds", async () => {
    const shape = await database.query<Record<string, boolean>>(`SELECT
      to_regprocedure('ai_native.prune_superseded_lexical_builds(bigint,bigint,integer,boolean)') IS NOT NULL AS exists,
      has_function_privilege('portal_research_runtime', 'ai_native.prune_superseded_lexical_builds(bigint,bigint,integer,boolean)', 'EXECUTE') AS runtime_execute,
      has_table_privilege('portal_research_runtime', 'ai_native.lexical_index_builds', 'DELETE') AS runtime_delete`);
    expect(shape.rows[0]).toEqual({ exists: true, runtime_execute: false, runtime_delete: false });
    expect(await sqlState(database.query("SELECT * FROM ai_native.prune_superseded_lexical_builds($1, 60000, 10, false)", [NOW]))).toBe("22023");
    expect(await sqlState(database.query("SELECT * FROM ai_native.prune_superseded_lexical_builds($1, $2, 0, false)", [NOW, HOUR]))).toBe("22023");
  });

  it("dry run lists the superseded builds older than the retention and deletes nothing; apply deletes exactly those and keeps every newest build", async () => {
    const dry = await runLexicalRetention(database, { nowUtcMs: NOW, retainMs: 24 * HOUR });
    expect(dry.map((row) => [row.pruned_build_id, row.action])).toEqual([[builds.a_old, "WOULD_DELETE"], [builds.a_mid, "WOULD_DELETE"]]);
    expect((await database.query("SELECT count(*)::int AS n FROM ai_native.lexical_index_builds")).rows[0]).toEqual({ n: 4 });
    const applied = await runLexicalRetention(database, { nowUtcMs: NOW, retainMs: 24 * HOUR, maxBuilds: 1, apply: true });
    expect(applied.map((row) => [row.pruned_build_id, row.action])).toEqual([[builds.a_old, "DELETED"]]);
    const left = await database.query<{ build_id: string }>("SELECT build_id FROM ai_native.lexical_index_builds ORDER BY built_at_utc_ms");
    expect(left.rows.map((row) => row.build_id)).toEqual([builds.b_only, builds.a_mid, builds.a_new]);
    expect((await database.query("SELECT count(*)::int AS n FROM ai_native.lexical_index WHERE build_id = $1", [builds.a_old])).rows[0]).toEqual({ n: 0 });
    // The append-only triggers are on again: an owner-role DELETE outside the job is refused.
    expect(await sqlState(database.query("DELETE FROM ai_native.lexical_index_builds WHERE build_id = $1", [builds.a_mid]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.lexical_index WHERE build_id = $1", [builds.a_mid]))).toBe("55000");
    // The runtime role has no DELETE at all.
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE portal_research_runtime");
      expect(await sqlState(client.query("DELETE FROM ai_native.lexical_index_builds WHERE build_id = $1", [builds.a_mid]))).toBe("42501");
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });

  it("F14-07: terms flushed by the shutdown hook through the repository are read by a restarted index", async () => {
    const config = { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } as never;
    const members = { isMember: async () => true } as never;
    const first = new AiNativeLexicalIndex(repository, source(), members, undefined, config);
    first.observe(WS_B, [{ kind: "PARAMETER", term: "lookback_days", source_operation: "researchSearchDetailGetV1", run_id: null }]);
    await first.beforeApplicationShutdown();
    expect(await repository.observedTerms(WS_B, 500)).toEqual([{ kind: "PARAMETER", term: "lookback_days", source_operation: "researchSearchDetailGetV1", run_id: null }]);
    const restarted = new AiNativeLexicalIndex(repository, source(), members, undefined, config);
    const found = await restarted.search({ actorUserId: USER, workspaceId: WS_B, nowUtcMs: NOW, query: "lookback" });
    expect(found.data.hits.map((hit) => [hit.kind, hit.text])).toEqual([["PARAMETER", "lookback_days"]]);
  });
});
