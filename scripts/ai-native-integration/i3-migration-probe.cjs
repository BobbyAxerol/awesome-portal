/**
 * I3 diagnostic: actual production migration runner, immutable Research input,
 * and disposable PostgreSQL only. Exit 2 means baseline qualification failed.
 * No order override, SQL rewrite, ledger repair or fake migration is allowed.
 */
const { createHash, randomUUID } = require("node:crypto");
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
const { createRequire, Module } = require("node:module");
const { dirname, join } = require("node:path");

async function main() {
  const root = process.env.ANPI_I3_REPO_ROOT;
  const targetDir = process.env.ANPI_I3_R_MIGRATIONS;
  const manifestPath = process.env.ANPI_I3_R_MANIFEST;
  const outputPath = process.env.ANPI_I3_REPORT;
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (process.env.ANPI_I3_DISPOSABLE_CELL !== "1" ||
      !/^anpi-i3-pg-[0-9]+$/.test(url.hostname) ||
      !root || !targetDir || !manifestPath || !outputPath) {
    throw new Error("I3 probe requires its explicitly declared disposable cell and input paths");
  }
  const appRequire = createRequire(join(root, "apps/control-api/package.json"));
  const ts = appRequire("typescript");
  const { Pool } = appRequire("pg");
  const sourcePath = join(root, "apps/control-api/src/cli/migrate.ts");
  // Same locked TypeScript compiler, normal CommonJS transform, no substitution
  // of the migration function or its dependencies. Full app build is separate.
  const compiled = ts.transpileModule(readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const loaded = new Module(sourcePath);
  loaded.filename = sourcePath;
  loaded.paths = Module._nodeModulePaths(dirname(sourcePath));
  loaded._compile(compiled, sourcePath);
  const run = loaded.exports.runControlApiMigrations;
  const migrationsDir = join(root, "apps/control-api/migrations");
  const sha256 = (value) => createHash("sha256").update(value).digest("hex");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const expectedPin = "4b8622e50dc84e26886ecfdeb050968a1c245d3e";
  if (manifest.source_sha !== expectedPin) throw new Error("Unexpected Research baseline pin");
  const files = readdirSync(targetDir).filter((name) => name.endsWith(".sql")).sort();
  if (JSON.stringify(files) !== JSON.stringify(Object.keys(manifest.files).sort())) {
    throw new Error("Research migration inventory differs from the pinned manifest");
  }
  for (const name of files) {
    for (const dir of [targetDir, migrationsDir]) {
      if (sha256(readFileSync(join(dir, name))) !== manifest.files[name]) {
        throw new Error(`Immutable migration differs: ${name}`);
      }
    }
  }
  const suffix = randomUUID().replaceAll("-", "");
  const databases = [`anpi_i3_fresh_${suffix}`, `anpi_i3_upgrade_${suffix}`];
  const admin = new Pool({ connectionString: url.href });
  const report = {
    source_sha: manifest.source_sha,
    runner_sha256: sha256(readFileSync(sourcePath)),
    typescript_version: ts.version,
    research_migrations: files.length,
    combined_migrations: readdirSync(migrationsDir).filter((name) => /\.(sql|js)$/.test(name)).length,
    native_provider: "NOT_RUN",
    fresh: { status: "NOT_RUN" },
    target_upgrade: { status: "NOT_RUN" },
    cleanup: "PENDING",
  };
  const databaseUrl = (name) => { const value = new URL(url); value.pathname = `/${name}`; return value.href; };
  const ledger = async (pool) => (await pool.query("SELECT id, name, run_on::text FROM pgmigrations ORDER BY id")).rows;
  try {
    for (const name of databases) await admin.query(`CREATE DATABASE "${name}"`);
    const fresh = new Pool({ connectionString: databaseUrl(databases[0]) });
    try {
      await run(databaseUrl(databases[0]), migrationsDir, () => {});
      const rows = await ledger(fresh);
      report.fresh = { status: "PASS", migrations: rows.length };
      if (rows.length !== report.combined_migrations) throw new Error("Fresh ledger did not apply every migration exactly once");
    } finally { await fresh.end(); }

    const target = new Pool({ connectionString: databaseUrl(databases[1]) });
    try {
      await run(databaseUrl(databases[1]), targetDir, () => {});
      await target.query("INSERT INTO portal_users (user_id, username, display_name, role, status) VALUES ('anpi_existing_user', 'anpi_existing_user', 'I3 disposable fixture', 'USER', 'ACTIVE')");
      await target.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ('anpi_existing_workspace', 'I3 disposable fixture', 'anpi_existing_user')");
      const beforeLedger = await ledger(target);
      const beforeRow = (await target.query("SELECT to_jsonb(w) AS row FROM workspaces w WHERE workspace_id='anpi_existing_workspace'")).rows;
      let failure = null;
      try { await run(databaseUrl(databases[1]), migrationsDir, () => {}); }
      catch (error) { failure = error.message; }
      const afterLedger = await ledger(target);
      const afterRow = (await target.query("SELECT to_jsonb(w) AS row FROM workspaces w WHERE workspace_id='anpi_existing_workspace'")).rows;
      const preserved = JSON.stringify(beforeRow) === JSON.stringify(afterRow);
      const oldRowsPreserved = JSON.stringify(beforeLedger) === JSON.stringify(afterLedger.slice(0, beforeLedger.length));
      report.target_upgrade = {
        status: failure || !preserved || !oldRowsPreserved ? "FAIL" : "PASS",
        error: failure,
        existing_workspace_preserved: preserved,
        ledger_unchanged: JSON.stringify(beforeLedger) === JSON.stringify(afterLedger),
        historical_ledger_rows_preserved: oldRowsPreserved,
        migrations_before: beforeLedger.length,
        migrations_after: afterLedger.length,
      };
    } finally { await target.end(); }
  } catch (error) {
    report.probe_error = error.message;
  } finally {
    try {
      for (const name of databases) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      report.cleanup = "PASS";
    } finally { await admin.end(); }
    writeFileSync(outputPath, JSON.stringify(report, null, 2) + "\n");
  }
  console.log(JSON.stringify(report));
  if (report.probe_error || report.fresh.status !== "PASS" || report.target_upgrade.status !== "PASS" || report.cleanup !== "PASS") process.exitCode = 2;
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
