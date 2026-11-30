/** ANPI-NIGHT-01/N2: immutable Git exports, real node-pg-migrate ledgers.
 * Main verifies Git ancestry/resource ownership and owns cluster teardown.
 * Passing the refusal case is explicitly not historical compatibility.
 */
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runControlApiMigrations, N09_GOVERNANCE_MIGRATION, N09_LEDGER_SENTINEL_MIGRATION,
  STAGED_ACTIVATION_MIGRATION } from "../src/cli/migrate";

const BASELINE = "e88f6458f4e5e6053616976cd1581ed78e30d4ab";
const MANIFEST = "/evidence/CELL.json";
const current = join(__dirname, "../migrations");
const pins = {
  research: "4b8622e50dc84e26886ecfdeb050968a1c245d3e",
  contributor: "404d5f0c76e520650be3e11c61f3342eac63b71a",
  pre_rename: "e18d21f223ea1a25e485801fad30265306b144d6",
} as const;
type Lineage = keyof typeof pins;
type Target = { container: string; system_identifier: string; url: string; database: string; user?: string };
type History = { commit: string; directory: string; files: Record<string, string> };
type Cell = { schema_version: string; owner: string; phase: string; baseline: string; network: string;
  source: Target; restored: Target; histories: Record<Lineage, History>;
  disposable: boolean; public_ports: boolean; vendor_egress: boolean };
type Facts = Record<string, unknown>;
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const ident = (value: string) => `"${value.replaceAll('"', '""')}"`;
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
const requested = process.env.ANPI_NIGHT_TEST_CELL !== undefined || process.env.ANPI_NIGHT_ISOLATED_MANIFEST !== undefined;
// Supported CommonJS entrypoint, same as production; ordering stays enabled
// explicitly for the raw-library diagnostic (the library API has no default).
const migrate = (require("node-pg-migrate") as { runner: (options: {
  databaseUrl: string; dir: string; direction: "up"; migrationsTable: string;
  count: number; checkOrder: true; ignorePattern?: string; log: (line: string) => void;
}) => Promise<unknown> }).runner;
const catalog = require("../migrations/support/history-join-v1.cjs") as {
  JOIN_NAME: string; combined: string[]; order: (a: string, b: string) => number;
  verifyCatalog: (dir: string) => void;
  receiptFor: (lineage: string) => unknown;
  manifest: { source_pins: Record<string, string>; lineages: Record<string, string[]>; files: Record<string, string> };
};

function loadCell(): Cell {
  expect(process.env.ANPI_NIGHT_TEST_CELL).toBe("TEST_ONLY_DISPOSABLE_TWO_CLUSTERS");
  expect(process.env.ANPI_NIGHT_ISOLATED_MANIFEST).toBe(MANIFEST);
  expect(lstatSync(MANIFEST).isFile(), "manifest must not be a symlink").toBe(true);
  const cell = JSON.parse(readFileSync(MANIFEST, "utf8")) as Cell;
  expect(cell.schema_version).toBe("anpi.night.cell.v1");
  expect(cell.phase).toBe("N2");
  expect(cell.baseline).toBe(BASELINE);
  expect(cell.owner).toMatch(/^\/tmp\/anpi-night-n2-[A-Za-z0-9_]+$/);
  expect(cell.network).toMatch(/^anpi-night-n2-[a-z0-9]+$/);
  expect([cell.disposable, cell.public_ports, cell.vendor_egress]).toEqual([true, false, false]);
  for (const target of [cell.source, cell.restored]) {
    const url = new URL(target.url);
    expect(["postgres:", "postgresql:"]).toContain(url.protocol);
    expect(target.container).toMatch(/^control-api-test-postgres-[0-9]+$/);
    expect(url.hostname).toBe(target.container);
    expect(url.port).toBe("5432");
    expect(target.database).toMatch(/^portal_anpi_night_[a-z0-9_]+$/);
    expect(target.database.length).toBeLessThanOrEqual(63);
    expect(url.pathname).toBe(`/${target.database}`);
    expect(url.search + url.hash).toBe("");
    expect(url.username.length).toBeGreaterThan(0);
    if (target.user !== undefined) expect(decodeURIComponent(url.username)).toBe(target.user);
    expect(target.system_identifier).toMatch(/^[0-9]+$/);
  }
  expect(cell.source.container).not.toBe(cell.restored.container);
  expect(cell.source.system_identifier).not.toBe(cell.restored.system_identifier);
  expect(cell.source.database).toBe(cell.restored.database);
  if (process.env.TEST_DATABASE_URL !== undefined) expect(process.env.TEST_DATABASE_URL).toBe(cell.source.url);
  return cell;
}

function verifyHistory(cell: Cell, lineage: Lineage): Facts {
  const history = cell.histories[lineage];
  expect(history.commit).toBe(pins[lineage]);
  expect(history.directory).toBe(`/evidence/histories/${lineage}`);
  expect(lstatSync(history.directory).isDirectory()).toBe(true);
  const names = readdirSync(history.directory).sort();
  expect(names).toEqual(Object.keys(history.files).sort());
  const actual: Record<string, string> = {};
  for (const filename of names) {
    expect(filename).toMatch(/^[0-9]+_[A-Za-z0-9_-]+\.sql$/);
    const file = join(history.directory, filename);
    expect(lstatSync(file).isFile(), "immutable SQL must not be a symlink").toBe(true);
    actual[filename] = sha(readFileSync(file));
    expect(actual[filename], `${lineage}/${filename}`).toBe(history.files[filename]);
  }
  if (lineage === "pre_rename") {
    // Actual parent BEFORE the short-lived rename: 29 files, 0000..0027
    // including the two original 0012 siblings. Never reorder/edit SQL.
    // Pin the complete filename->SHA256 map, not a slice of today's SQL.
    expect(names).toHaveLength(29);
    expect(sha(JSON.stringify(actual))).toBe("55b21f512c75e96d37cfe406af525977e6b7cf8b856ff6a64833019dae246a79");
    expect(names).not.toContain("1723680000028_execution-n09-governance-workflow.sql");
    expect(names).not.toContain(`${N09_LEDGER_SENTINEL_MIGRATION}.sql`);
    expect(names).toContain(`${N09_GOVERNANCE_MIGRATION}.sql`);
    for (const name of names) expect(actual[name]).toBe(catalog.manifest.files[name.slice(0, -4)]);
  } else {
    expect(catalog.manifest.source_pins[lineage]).toBe(pins[lineage]);
    const expected = Object.fromEntries(catalog.manifest.lineages[lineage]!.map(name => [`${name}.sql`, catalog.manifest.files[name]]));
    expect(actual).toEqual(expected);
    expect(names).toHaveLength(lineage === "research" ? 152 : 171);
  }
  return { commit: history.commit, directory: history.directory, files: actual, files_count: names.length,
    catalog_sha256: sha(JSON.stringify(actual)) };
}

function database(url: string): Pool {
  return new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000,
    application_name: "ANPI_NIGHT_N2_HISTORY_TEST_ONLY", options: "-c timezone=UTC -c statement_timeout=30000" });
}

async function sourceIdentity(admin: Pool, cell: Cell): Promise<Facts> {
  const row = (await admin.query(`SELECT current_database() AS database,current_user AS login,
    (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier,
    current_setting('session_replication_role') AS replication_role`)).rows[0];
  expect(row).toEqual({ database: cell.source.database, login: decodeURIComponent(new URL(cell.source.url).username),
    system_identifier: cell.source.system_identifier, replication_role: "origin" });
  return row as Facts;
}

async function ledger(db: Pool): Promise<string[]> {
  // PostgreSQL text retains microseconds and every actual id/name/run_on.
  return (await db.query("SELECT to_jsonb(m)::text AS row FROM public.pgmigrations m ORDER BY run_on,id")).rows.map(row => row.row as string);
}
const ledgerNames = (rows: string[]) => rows.map(row => (JSON.parse(row) as { name: string }).name);
async function labelledData(db: Pool): Promise<Facts> {
  const result: Facts = {};
  for (const name of ["portal_users", "workspaces"]) result[name] = (await db.query(`SELECT to_jsonb(t)::text AS row FROM public.${name} t ORDER BY to_jsonb(t)::text COLLATE "C"`)).rows;
  return result;
}
function assertPreservedData(before: Facts, after: Facts, lineage: Lineage): void {
  // Compare complete keyed rows, not JSON serialization across two schemas.
  // Original 0035 adds exactly these defaults; no old field is discarded.
  const keys = { portal_users: "user_id", workspaces: "workspace_id" } as const;
  expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
  expect(Object.keys(before).sort()).toEqual(Object.keys(keys).sort());
  for (const table of Object.keys(keys) as (keyof typeof keys)[]) {
    const index = (facts: Facts) => {
      const rows = facts[table] as { row: string }[];
      const parsed = rows.map(value => JSON.parse(value.row) as Record<string, unknown>);
      const ids = parsed.map(value => value[keys[table]]);
      expect(ids.every(value => typeof value === "string" && value.length > 0)).toBe(true);
      expect(new Set(ids).size, `${table}: duplicate immutable ID`).toBe(rows.length);
      return new Map(parsed.map(value => [value[keys[table]] as string, value]));
    };
    const oldRows = index(before), newRows = index(after);
    expect([...newRows.keys()].sort(), `${table}: complete population`).toEqual([...oldRows.keys()].sort());
    for (const [id, original] of oldRows) {
      if (lineage === "pre_rename" && table === "portal_users") {
        expect(Object.hasOwn(original, "account_revision")).toBe(false);
        expect(Object.hasOwn(original, "archived_at")).toBe(false);
        expect(newRows.get(id), `${table}/${id}: every old field plus exact 0035 defaults`).toEqual({
          ...original, account_revision: 1, archived_at: null,
        });
      } else expect(newRows.get(id), `${table}/${id}: every original field`).toEqual(original);
    }
  }
}

it("preservation oracle accepts only exact schema additions and rejects data/population corruption", () => {
  // TEST_ONLY unit inputs; these are not historical database evidence.
  const row = (value: Record<string, unknown>) => ({ row: JSON.stringify(value) });
  const user = { user_id: "TEST_ONLY_USER", username: "unchanged", role: "USER", status: "ACTIVE",
    created_at: "2026-01-01T00:00:00.123456+00:00" };
  const workspace = { workspace_id: "TEST_ONLY_WORKSPACE", owner_user_id: user.user_id, name: "unchanged" };
  const before: Facts = { portal_users: [row(user)], workspaces: [row(workspace)] };
  const upgraded = { ...user, account_revision: 1, archived_at: null };
  const after: Facts = { portal_users: [row(upgraded)], workspaces: [row(workspace)] };
  assertPreservedData(before, after, "pre_rename");
  for (const lineage of ["research", "contributor"] as const) assertPreservedData(after, after, lineage);
  // Reordering serialization cannot change logical facts or lose precision.
  assertPreservedData(before, { ...after, portal_users: [row(Object.fromEntries(Object.entries(upgraded).reverse()))] }, "pre_rename");
  const { username: _missing, ...missingField } = upgraded;
  const corruptions: Facts[] = [
    { ...after, portal_users: [row({ ...upgraded, username: "changed" })] },
    { ...after, portal_users: [row(missingField)] },
    { ...after, portal_users: [] },
    { ...after, portal_users: [row(upgraded), row({ ...upgraded, user_id: "TEST_ONLY_EXTRA" })] },
    { ...after, portal_users: [row(upgraded), row(upgraded)] },
    { ...after, portal_users: [row({ ...upgraded, user_id: "TEST_ONLY_REPLACED" })] },
    { ...after, portal_users: [row({ ...upgraded, unexpected_column: null })] },
    { ...after, portal_users: [row({ ...upgraded, account_revision: 2 })] },
    { ...after, portal_users: [row({ ...upgraded, archived_at: "2026-01-01T00:00:00Z" })] },
    { ...after, portal_users: [row({ ...upgraded, created_at: "2026-01-01T00:00:00.123+00:00" })] },
    { ...after, workspaces: [row({ ...workspace, owner_user_id: "TEST_ONLY_OTHER" })] },
    { ...after, workspaces: [row({ ...workspace, unexpected_column: null })] },
  ];
  for (const corruption of corruptions) expect(() => assertPreservedData(before, corruption, "pre_rename")).toThrow();
});
async function seed(db: Pool, lineage: Lineage): Promise<void> {
  const user = `TEST_ONLY_N2_${lineage}_USER`;
  const ws = `TEST_ONLY_N2_${lineage}_WORKSPACE`;
  await db.query(`INSERT INTO public.portal_users(user_id,username,display_name,role,status)
    VALUES ($1,$1,$1,'USER','ACTIVE')`, [user]);
  await db.query("INSERT INTO public.workspaces(workspace_id,name,owner_user_id) VALUES ($1,$1,$2)", [ws, user]);
}

async function joinFacts(db: Pool, lineage: string): Promise<Facts> {
  const rows = (await db.query("SELECT receipt FROM public.portal_migration_history_joins_v1")).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0].receipt).toEqual(catalog.receiptFor(lineage));
  const structures = (await db.query(`SELECT
    to_regclass('ai_native.provider_attempt_bindings')::text AS provider,
    to_regclass('ai_native.analysis_worker_fences')::text AS worker_fences,
    to_regclass('public.portal_native_current_read_obligations')::text AS current_custody`)).rows[0];
  expect(structures).toEqual({ provider: "ai_native.provider_attempt_bindings", worker_fences: "ai_native.analysis_worker_fences",
    current_custody: "portal_native_current_read_obligations" });
  return { join_receipt: rows[0].receipt, structures };
}

async function rawRun(url: string, dir: string, logs: string[], ignorePattern?: string): Promise<void> {
  await migrate({ databaseUrl: url, dir, direction: "up", migrationsTable: "pgmigrations", count: Infinity,
    checkOrder: true, log: line => logs.push(String(line)), ...(ignorePattern ? { ignorePattern } : {}) });
}
async function captureRefusal(action: () => Promise<void>): Promise<Facts> {
  try { await action(); return { refused: false }; }
  catch (error) {
    const value = error as { name?: string; code?: string; message?: string; detail?: string };
    return { refused: true, name: value.name, code: value.code, message: value.message, detail: value.detail };
  }
}

describe.skipIf(!requested)("ANPI NIGHT N2 actual immutable Git migration histories", () => {
  let cell: Cell;
  const outcomes: Record<string, Facts> = {};
  const exports: Record<string, Facts> = {};
  let admitted = false;

  beforeAll(async () => {
    cell = loadCell();
    admitted = true;
    catalog.verifyCatalog(current);
    for (const lineage of Object.keys(pins) as Lineage[]) {
      outcomes[lineage] = { status: "NOT_RUN", historical_gate: "HISTORICAL_GATE_OPEN" };
      exports[lineage] = verifyHistory(cell, lineage);
    }
    const admin = database(cell.source.url);
    try { await sourceIdentity(admin, cell); } finally { await admin.end(); }
  });

  afterAll(() => {
    if (!admitted) return;
    const allPass = Object.values(outcomes).length === 3 && Object.values(outcomes).every(row => row.status === "PASS");
    const gateClosed = allPass && Object.values(outcomes).every(row => row.historical_gate === "PASS");
    writeFileSync("/evidence/n2-history-result.json", JSON.stringify({
      schema_version: "anpi.night.history-result.v1", phase: "N2", baseline: BASELINE, owner: cell.owner,
      manifest_sha256: sha(readFileSync(MANIFEST)), source_system_identifier: cell.source.system_identifier,
      status: allPass ? (gateClosed ? "PASS" : "PASS_WITH_HISTORICAL_GATE_OPEN") : "FAIL",
      historical_gate: gateClosed ? "PASS" : "HISTORICAL_GATE_OPEN", exports, outcomes,
      synthetic: "TEST_ONLY", native_requests: 0, compute_runs: 0, vendor_egress: false,
    }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  });

  for (const lineage of Object.keys(pins) as Lineage[]) {
    it(`${lineage}: executes original Git SQL, then records the unchanged production CLI's actual outcome`, async () => {
      const row: Facts = { status: "FAIL", historical_gate: "HISTORICAL_GATE_OPEN", commit: pins[lineage] };
      outcomes[lineage] = row;
      const admin = database(cell.source.url);
      const name = `portal_anpi_night_h_${lineage}_${randomBytes(6).toString("hex")}`;
      expect(name).toMatch(/^portal_anpi_night_h_(research|contributor|pre_rename)_[0-9a-f]{12}$/);
      const url = new URL(cell.source.url); url.pathname = `/${name}`;
      const label = `TEST_ONLY ANPI_NIGHT_N2 ${cell.owner} ${lineage}`;
      const db = database(url.href);
      let created = false;
      try {
        await sourceIdentity(admin, cell);
        expect((await admin.query("SELECT datname FROM pg_database WHERE datname=$1", [name])).rows).toEqual([]);
        await admin.query(`CREATE DATABASE ${ident(name)} OWNER ${ident(decodeURIComponent(url.username))} TEMPLATE template0`);
        created = true;
        await admin.query(`COMMENT ON DATABASE ${ident(name)} IS ${literal(label)}`);
        row.database = name;
        expect((await db.query(`SELECT current_database() AS database,(SELECT system_identifier::text FROM pg_control_system()) AS system_identifier,
          pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()`)).rows[0])
          .toEqual({ database: name, system_identifier: cell.source.system_identifier, owner: decodeURIComponent(url.username) });
        const historicLogs: string[] = [];
        await rawRun(url.href, cell.histories[lineage].directory, historicLogs);
        const before = await ledger(db);
        const expectedNames = Object.keys(cell.histories[lineage].files).map(filename => filename.slice(0, -4)).sort(catalog.order);
        expect(ledgerNames(before)).toEqual(expectedNames);
        await seed(db, lineage);
        const saved = await labelledData(db);
        row.historical_ledger = before;
        row.historical_log_sha256 = sha(JSON.stringify(historicLogs));

        if (lineage === "pre_rename") {
          expect(ledgerNames(before)).toContain(N09_GOVERNANCE_MIGRATION);
          expect(ledgerNames(before)).toContain(STAGED_ACTIVATION_MIGRATION);
          expect(ledgerNames(before)).not.toContain(N09_LEDGER_SENTINEL_MIGRATION);
          const logs: string[] = [];
          row.raw_full_catalogue = await captureRefusal(() => rawRun(url.href, current, logs));
          expect(row.raw_full_catalogue).toMatchObject({ refused: true,
            message: `Not run migration ${N09_LEDGER_SENTINEL_MIGRATION} is preceding already run migration ${STAGED_ACTIVATION_MIGRATION}` });
          expect(await ledger(db), "raw full runner cannot write past its order refusal").toEqual(before);
          expect(await labelledData(db)).toEqual(saved);
          row.raw_order_logs = logs;
        }

        const cliLogs: string[] = [];
        const cli = await captureRefusal(() => runControlApiMigrations(url.href, current, line => cliLogs.push(line)));
        row.production_cli = cli;
        row.production_cli_logs = cliLogs;
        const after = await ledger(db);
        row.production_ledger = after;
        const upgradedData = await labelledData(db);
        assertPreservedData(saved, upgradedData, lineage);
        row.labelled_data_preservation = { keyed_complete_rows: true, all_original_fields: true,
          exact_added_defaults: lineage === "pre_rename" ? { account_revision: 1, archived_at: null } : {} };
        expect(cli, "all three original Git histories must really upgrade; refusal is not PASS").toEqual({ refused: false });
        if (lineage === "pre_rename") {
          row.join = await joinFacts(db, "combined");
          const originalRows = before.map(value => JSON.parse(value) as { id: number; name: string; run_on: string });
          const staged = originalRows.find(value => value.name === STAGED_ACTIVATION_MIGRATION)!;
          const afterRows = after.map(value => JSON.parse(value) as { id: number; name: string; run_on: string });
          // Only the existing production helper may shift the original suffix
          // by one and insert the assertion sentinel. No fixture ledger writes.
          for (const original of originalRows) {
            expect(afterRows.find(value => value.name === original.name)).toEqual({ ...original,
              id: original.id >= staged.id ? original.id + 1 : original.id });
          }
          expect(afterRows.find(value => value.name === N09_LEDGER_SENTINEL_MIGRATION)).toEqual({
            id: staged.id, name: N09_LEDGER_SENTINEL_MIGRATION, run_on: staged.run_on });
          const currentNames = readdirSync(current).filter(file => /\.(sql|js)$/.test(file))
            .map(file => file.replace(/\.(sql|js)$/, "")).sort(catalog.order);
          expect(ledgerNames(after)).toEqual(currentNames);
          row.reconstruction = "ORIGINAL_GIT_SQL_TEST_HISTORY_NOT_PRODUCTION_BACKUP";
          row.controlled_sentinel_recovery = true;
        } else {
          row.join = await joinFacts(db, lineage);
          // Historical rows remain byte-for-byte real, including microseconds.
          expect(after.slice(0, before.length)).toEqual(before);
          const forward = readdirSync(current).filter(file => /\.(sql|js)$/.test(file))
            .map(file => file.replace(/\.(sql|js)$/, "")).filter(name => Number(name.split("_")[0]) > 1723680000205).sort(catalog.order);
          expect(ledgerNames(after).slice(before.length)).toEqual([catalog.JOIN_NAME, ...forward]);
        }
        await runControlApiMigrations(url.href, current, line => cliLogs.push(line));
        expect(await ledger(db), "production CLI retry is idempotent").toEqual(after);
        expect(await labelledData(db), "retry preserves the entire upgraded schema and all row values").toEqual(upgradedData);
        row.retry_idempotent = true;
        row.historical_gate = "PASS";
        row.status = "PASS";
      } finally {
        await db.end();
        try {
          if (created) {
            await sourceIdentity(admin, cell);
            const ownership = (await admin.query(`SELECT pg_get_userbyid(datdba) AS owner,shobj_description(oid,'pg_database') AS label
              FROM pg_database WHERE datname=$1`, [name])).rows;
            expect(ownership).toEqual([{ owner: decodeURIComponent(url.username), label }]);
            // Exact database created above only; no FORCE, no shared URL/default.
            await admin.query(`DROP DATABASE ${ident(name)}`);
            expect((await admin.query("SELECT datname FROM pg_database WHERE datname=$1", [name])).rows).toEqual([]);
            row.owned_database_absent = true;
          }
        } catch (error) { row.status = "FAIL"; row.cleanup = "FAILED"; throw error; }
        finally { await admin.end(); }
      }
    }, 180_000);
  }
});
