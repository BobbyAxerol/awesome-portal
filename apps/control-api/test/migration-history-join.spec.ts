import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { runControlApiMigrations } from "../src/cli/migrate";
import { migrationAppliedViaReviewedJoin } from "../src/db/migration-provenance";
import { migrate } from "./helpers/node-pg-migrate";

const source = join(__dirname, "../migrations");
const history = require("../migrations/support/history-join-v1.cjs") as {
  JOIN_NAME: string; LOCK_ID: string; combined: string[];
  manifest: { lineages: Record<string, string[]> };
};
// P7 receives T's worker fence as a genuine forward migration after the
// immutable 0205 join. It must have its own ledger row, not join provenance.
const forwardNames = [
  "1723680000206_ai-native-worker-fences-v1",
  "1723680000207_research-execution-alpha-links-v1",
  "1723680000208_research-cross-workspace-visibility",
  "1723680000209_research-alpha-admission-letters-and-archive",
  "1723680000210_execution-durable-mirror-prune-indexes",
];
const base = process.env.TEST_DATABASE_URL;
const directories: string[] = [];
const databases: string[] = [];
const urlFor = (name: string) => { const url = new URL(base!); url.pathname = `/${name}`; return url.href; };
const quiet = () => {};

async function createDatabase() {
  const name = `portal_join_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: urlFor("postgres") });
  try { await admin.query(`CREATE DATABASE "${name}"`); databases.push(name); }
  finally { await admin.end(); }
  return { url: urlFor(name), db: new Pool({ connectionString: urlFor(name) }) };
}

function slice(lineage: string) {
  const dir = mkdtempSync(join(tmpdir(), "portal-join-"));
  directories.push(dir);
  for (const name of history.manifest.lineages[lineage]!) cpSync(join(source, `${name}.sql`), join(dir, `${name}.sql`));
  return dir;
}

async function applySource(url: string, lineage: string) {
  await migrate({ databaseUrl: url, dir: slice(lineage), direction: "up", migrationsTable: "pgmigrations", count: Infinity, log: quiet });
}
async function ledger(db: Pool) {
  // SQL text keeps microseconds, unlike a JavaScript Date round trip.
  return (await db.query("SELECT jsonb_agg(to_jsonb(m) ORDER BY id)::text AS rows FROM pgmigrations m")).rows[0].rows as string;
}
async function rows(db: Pool, table: string) {
  return (await db.query(`SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows.map((r) => r.row);
}
async function schema(db: Pool) {
  const namespace = "n.nspname IN ('public','research','ai_native')";
  const queries = {
    columns: `SELECT n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,
      pg_get_expr(d.adbin,d.adrelid) AS default_expression,a.attgenerated,a.attidentity
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
      WHERE ${namespace} AND a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','p','v','m','S') ORDER BY 1,2,a.attnum`,
    constraints: `SELECT n.nspname,c.relname,k.conname,pg_get_constraintdef(k.oid) AS definition
      FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE ${namespace} ORDER BY 1,2,3`,
    indexes: `SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes
      WHERE schemaname IN ('public','research','ai_native') ORDER BY 1,2,3`,
    functions: `SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
      pg_get_functiondef(p.oid) AS definition,p.proacl::text AS grants
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE ${namespace} AND p.prokind IN ('f','p') ORDER BY 1,2,3`,
    triggers: `SELECT n.nspname,c.relname,t.tgname,pg_get_triggerdef(t.oid) AS definition,t.tgenabled
      FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE ${namespace} AND NOT t.tgisinternal ORDER BY 1,2,3`,
    grants: `SELECT n.nspname,c.relname,c.relkind,c.relacl::text AS grants FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${namespace} AND c.relkind IN ('r','p','v','m','S') ORDER BY 1,2`,
  };
  const result: Record<string, unknown[]> = {};
  for (const [name, query] of Object.entries(queries)) result[name] = (await db.query(query)).rows;
  return result;
}
let freshSchema: Awaited<ReturnType<typeof schema>>;
async function seed(db: Pool, lineage: string) {
  await db.query("INSERT INTO portal_users(user_id, username, display_name, role, status) VALUES ('join_user','join_user','Existing user','USER','ACTIVE')");
  await db.query("INSERT INTO workspaces(workspace_id,name,owner_user_id) VALUES ('join_ws','Existing workspace','join_user')");
  if (lineage === "contributor") {
    await db.query(`INSERT INTO ai_native.sessions(session_id,workspace_id,owner_user_id,mode,status,context_revision,snapshot_revision,created_at,updated_at,last_activity_at)
      VALUES ('ses_aaaaaaaaaaaaaaaaaaaa','join_ws','join_user','ASK','ACTIVE',0,0,now(),now(),now())`);
  }
}

describe.skipIf(!base)("forward history join with the production migration runner", () => {
  afterAll(async () => {
    const admin = new Pool({ connectionString: urlFor("postgres") });
    try { for (const name of databases) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); }
    finally { await admin.end(); for (const dir of directories) rmSync(dir, { recursive: true, force: true }); }
  });

  it("fresh applies the full history plus a real 0205 receipt and reruns without changes", async () => {
    const { url, db } = await createDatabase();
    try {
      await runControlApiMigrations(url, source, quiet);
      freshSchema = await schema(db);
      const before = await ledger(db);
      expect(JSON.parse(before).map((r: { name: string }) => r.name)).toEqual([...history.combined, history.JOIN_NAME, ...forwardNames]);
      expect((await db.query("SELECT receipt->'executed_names' AS names FROM portal_migration_history_joins_v1")).rows[0].names).toEqual([]);
      // Preserve the CLI helper's pre-existing support for a relative dir.
      await runControlApiMigrations(url, relative(process.cwd(), source), quiet);
      expect(await ledger(db)).toBe(before);
    } finally { await db.end(); }
  }, 120_000);

  for (const lineage of ["research", "contributor", "core_v16"]) {
    it(`${lineage}: executes only missing SQL, preserves all old ledger rows and data, then reruns`, async () => {
      const { url, db } = await createDatabase();
      try {
        await applySource(url, lineage);
        await seed(db, lineage);
        const before = JSON.parse(await ledger(db));
        expect(await migrationAppliedViaReviewedJoin(db, "1723680000152_execution-native-root-custody")).toBe(false);
        const tables = ["portal_users", "workspaces", ...(lineage === "contributor" ? ["ai_native.sessions"] : [])];
        const saved = await Promise.all(tables.map((table) => rows(db, table)));
        await runControlApiMigrations(url, source, quiet);
        const after = JSON.parse(await ledger(db));
        expect(after.slice(0, before.length)).toEqual(before);
        // Missing originals are represented by 0205, never fabricated ledger
        // rows. New forward SQL is recorded separately in its actual order.
        expect(after).toHaveLength(before.length + 1 + forwardNames.length);
        expect(after.slice(before.length).map((row: { name: string }) => row.name)).toEqual([history.JOIN_NAME, ...forwardNames]);
        const receipt = (await db.query("SELECT receipt FROM portal_migration_history_joins_v1")).rows[0].receipt;
        expect(receipt.lineage).toBe(lineage);
        const expectedMissingCount = lineage === "research" ? 35 : lineage === "contributor" ? 16 : 33;
        expect(receipt.executed_names).toHaveLength(expectedMissingCount);
        expect(await migrationAppliedViaReviewedJoin(db, "1723680000152_execution-native-root-custody")).toBe(lineage === "contributor");
        expect(await migrationAppliedViaReviewedJoin(db, "not-a-reviewed-migration")).toBe(false);
        expect(await migrationAppliedViaReviewedJoin(db, forwardNames[0]!)).toBe(false);
        expect((await db.query("SELECT COUNT(*)::int AS n FROM ai_native.analysis_worker_fences")).rows[0].n).toBe(0);
        expect(await schema(db)).toEqual(freshSchema);
        for (let i = 0; i < tables.length; i++) expect(await rows(db, tables[i]!)).toEqual(saved[i]);
        expect((await db.query("SELECT to_regclass('ai_native.experiment_full_verifications') AS ai, to_regclass('execution_command_status_preparations') AS execution")).rows[0]).toEqual({ ai: "ai_native.experiment_full_verifications", execution: "execution_command_status_preparations" });
        const committed = await ledger(db);
        await runControlApiMigrations(url, source, quiet);
        expect(await ledger(db)).toBe(committed);
        await expect(db.query("UPDATE portal_migration_history_joins_v1 SET recorded_at=now()")).rejects.toMatchObject({ code: "55000" });
        await expect(db.query("DELETE FROM portal_migration_history_joins_v1")).rejects.toMatchObject({ code: "55000" });
        await expect(db.query("TRUNCATE portal_migration_history_joins_v1")).rejects.toMatchObject({ code: "55000" });
      } finally { await db.end(); }
    }, 120_000);
  }

  it("rolls back all queued DDL and the real ledger insert when a missing migration fails", async () => {
    const { url, db } = await createDatabase();
    try {
      await applySource(url, "research");
      // A deliberately unknown schema fragment, after the first queued CREATE.
      await db.query("CREATE SCHEMA ai_native; CREATE TABLE ai_native.session_context(marker text)");
      const before = await ledger(db);
      await expect(runControlApiMigrations(url, source, quiet)).rejects.toThrow();
      expect(await ledger(db)).toBe(before);
      expect((await db.query("SELECT to_regclass('ai_native.sessions') AS sessions, to_regclass('portal_migration_history_joins_v1') AS receipt")).rows[0]).toEqual({ sessions: null, receipt: null });
      // Fix the injected fault only in this disposable database; the same exact
      // production runner must be able to resume with no partial join state.
      await db.query("DROP TABLE ai_native.session_context; DROP SCHEMA ai_native");
      await runControlApiMigrations(url, source, quiet);
      const recovered = JSON.parse(await ledger(db));
      const original = JSON.parse(before);
      expect(recovered.slice(0, original.length)).toEqual(original);
      expect(recovered.map((row: { name: string }) => row.name).slice(original.length)).toEqual([history.JOIN_NAME, ...forwardNames]);
    } finally { await db.end(); }
  }, 120_000);

  it("rejects a partial branch ledger without recording a join", async () => {
    const { url, db } = await createDatabase();
    try {
      const dir = slice("research");
      await migrate({ databaseUrl: url, dir, direction: "up", migrationsTable: "pgmigrations", count: 151, log: quiet });
      const before = await ledger(db);
      await expect(runControlApiMigrations(url, source, quiet)).rejects.toThrow(/unknown or partial branch history/);
      expect(await ledger(db)).toBe(before);
    } finally { await db.end(); }
  }, 120_000);

  it("rejects immutable source drift before any migration and releases the lock", async () => {
    const { url, db } = await createDatabase();
    const dir = mkdtempSync(join(tmpdir(), "portal-join-tamper-")); directories.push(dir);
    cpSync(source, dir, { recursive: true });
    const name = history.combined[0]!;
    writeFileSync(join(dir, `${name}.sql`), readFileSync(join(dir, `${name}.sql`), "utf8") + "\n-- drift\n");
    try {
      await expect(runControlApiMigrations(url, dir, quiet)).rejects.toThrow(/immutable SQL differs/);
      expect((await db.query("SELECT to_regclass('pgmigrations') AS ledger")).rows[0].ledger).toBeNull();
      const lock = await db.connect();
      try { expect((await lock.query("SELECT pg_try_advisory_lock($1::bigint) AS locked", [history.LOCK_ID])).rows[0].locked).toBe(true); }
      finally { await lock.query("SELECT pg_advisory_unlock($1::bigint)", [history.LOCK_ID]); lock.release(); }
    } finally { await db.end(); }
  });

  it("cannot race the ordinary library runner's lock, and never unlocks another session", async () => {
    const { url, db } = await createDatabase();
    const owner = await db.connect();
    try {
      await owner.query("SELECT pg_advisory_lock($1::bigint)", [history.LOCK_ID]);
      await expect(runControlApiMigrations(url, source, quiet)).rejects.toThrow(/Another migration is already running/);
      const contender = await db.connect();
      try { expect((await contender.query("SELECT pg_try_advisory_lock($1::bigint) AS locked", [history.LOCK_ID])).rows[0].locked).toBe(false); }
      finally { contender.release(); }
      expect((await db.query("SELECT to_regclass('pgmigrations') AS ledger")).rows[0].ledger).toBeNull();
    } finally { await owner.query("SELECT pg_advisory_unlock($1::bigint)", [history.LOCK_ID]); owner.release(); await db.end(); }
  });

  it("fails closed if a committed join's audit receipt disappears", async () => {
    const { url, db } = await createDatabase();
    try {
      await applySource(url, "research");
      await runControlApiMigrations(url, source, quiet);
      const before = await ledger(db);
      // Simulate an incomplete restore in this disposable database, keeping
      // the original receipt and its guards intact under a quarantine name.
      await db.query("ALTER TABLE portal_migration_history_joins_v1 RENAME TO quarantined_join_receipt");
      await expect(runControlApiMigrations(url, source, quiet)).rejects.toThrow(/without its receipt/);
      expect(await migrationAppliedViaReviewedJoin(db, "1723680000145_ai-native-session-v1")).toBe(false);
      expect(await ledger(db)).toBe(before);
    } finally { await db.end(); }
  }, 120_000);

  it("never grants receipt access to a runtime role that cannot already read it", async () => {
    const { url, db } = await createDatabase();
    let restricted: Pool | undefined;
    try {
      await applySource(url, "contributor");
      await runControlApiMigrations(url, source, quiet);
      restricted = new Pool({ connectionString: url, options: "-c role=portal_research_runtime" });
      await expect(restricted.query("SELECT receipt FROM portal_migration_history_joins_v1")).rejects.toMatchObject({ code: "42501" });
      expect(await migrationAppliedViaReviewedJoin(restricted, "1723680000152_execution-native-root-custody")).toBe(false);
      await expect(restricted.query("SELECT receipt FROM portal_migration_history_joins_v1")).rejects.toMatchObject({ code: "42501" });
    } finally { await restricted?.end(); await db.end(); }
  }, 120_000);

  it("applies a future forward migration normally after a joined source history", async () => {
    const { url, db } = await createDatabase();
    const dir = mkdtempSync(join(tmpdir(), "portal-join-forward-")); directories.push(dir);
    cpSync(source, dir, { recursive: true });
    const future = "1723680000210_join_qualification_only";
    writeFileSync(join(dir, `${future}.sql`), "-- Up Migration\nCREATE TABLE public.join_qualification_only(id integer PRIMARY KEY);\n-- Down Migration\nDROP TABLE public.join_qualification_only;\n");
    try {
      await applySource(url, "contributor");
      await runControlApiMigrations(url, dir, quiet);
      const before = await ledger(db);
      expect(JSON.parse(before).map((row: { name: string }) => row.name).slice(-(2 + forwardNames.length))).toEqual([history.JOIN_NAME, ...forwardNames, future]);
      await runControlApiMigrations(url, dir, quiet);
      expect(await ledger(db)).toBe(before);
    } finally { await db.end(); }
  }, 120_000);
});
