// Immutable compatibility catalog for the exact Research/AI Native intake.
// Loaded by both the production CLI and forward migration 0205. SQL files and
// existing pgmigrations rows remain untouched; only 0205 represents its work.
const { createHash } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const manifest = require("./history-join-v1.json");
const JOIN_NAME = "1723680000205_integration-history-join-v1";
const LOCK_ID = "7241865325823964"; // node-pg-migrate's actual session lock
const digest = (value) => createHash("sha256").update(value).digest("hex");
const catalogDigest = digest(JSON.stringify(manifest));
const order = (a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]) ||
  a.localeCompare(b, undefined, { usage: "sort", numeric: true, sensitivity: "variant", ignorePunctuation: true });
const combined = Object.keys(manifest.files).sort(order);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const refused = (message) => { throw new Error(`history join v1 refused: ${message}`); };

function verifyCatalog(dir) {
  for (const [name, hash] of Object.entries(manifest.files)) {
    if (digest(readFileSync(join(dir, `${name}.sql`))) !== hash) refused(`immutable SQL differs: ${name}`);
  }
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() && !file.isSymbolicLink()) continue;
    if (file.name.startsWith(".")) continue;
    const name = file.name.replace(/\.(sql|js|cjs|mjs|ts|cts|mts)$/, "");
    if (manifest.files[name] && file.name === `${name}.sql`) continue;
    if (name === JOIN_NAME && file.name === `${JOIN_NAME}.js`) continue;
    if (!/^[0-9]+_.+\.(sql|js|cjs|mjs|ts|cts|mts)$/.test(file.name) ||
        Number(name.split("_")[0]) <= Number(JOIN_NAME.split("_")[0])) {
      refused(`unreviewed historical catalog entry: ${file.name}`);
    }
  }
}

function historyBeforeJoin(names) {
  if (new Set(names).size !== names.length) refused("duplicate ledger names");
  if (equal(names, combined.slice(0, names.length))) return "combined";
  for (const [lineage, sourceNames] of Object.entries(manifest.lineages)) {
    if (equal(names, [...sourceNames].sort(order))) return lineage;
  }
  return refused("unknown or partial branch history; explicit recovery review required");
}

function receiptFor(lineage) {
  const original = lineage === "combined" ? combined : [...manifest.lineages[lineage]].sort(order);
  return {
    version: 1, catalog_sha256: catalogDigest, source_pins: manifest.source_pins,
    lineage, original_names: original,
    executed_names: combined.filter((name) => !original.includes(name)),
  };
}

async function ledger(db) {
  const table = await db.query("SELECT to_regclass('public.pgmigrations') AS name");
  if (!table.rows[0].name) return [];
  return (await db.query("SELECT name FROM public.pgmigrations ORDER BY run_on, id")).rows.map((row) => row.name);
}

// A mutation caller must hold the library's session lock across selection AND
// runner. Read-only provenance consumers instead use a consistent snapshot.
async function selectCatalog(db, dir) {
  verifyCatalog(dir);
  const names = await ledger(db);
  const at = names.indexOf(JOIN_NAME);
  const physical = new Set(readdirSync(dir).filter((file) => /\.(sql|js|cjs|mjs|ts|cts|mts)$/.test(file))
    .map((file) => file.replace(/\.(sql|js|cjs|mjs|ts|cts|mts)$/, "")));
  if (names.some((name) => !physical.has(name))) refused("applied migration definition is missing");
  let lineage;
  const table = await db.query("SELECT to_regclass('public.portal_migration_history_joins_v1') AS name");
  if (at >= 0) {
    const original = names.slice(0, at);
    lineage = historyBeforeJoin(original);
    if (lineage === "combined" && original.length !== combined.length) refused("incomplete combined join");
    if (!table.rows[0].name) refused("join ledger exists without its receipt");
    const rows = (await db.query("SELECT receipt FROM public.portal_migration_history_joins_v1 ORDER BY version")).rows;
    // JSONB canonicalizes key order; compare values recursively instead.
    const canonical = (value) => Array.isArray(value) ? value.map(canonical) :
      value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
    if (rows.length !== 1 || !equal(canonical(rows[0].receipt), canonical(receiptFor(lineage)))) refused("join receipt differs");
  } else {
    if (table.rows[0].name) refused("join receipt exists without a committed migration");
    lineage = historyBeforeJoin(names);
  }
  const missing = receiptFor(lineage).executed_names;
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { lineage, ignorePattern: `(?:${["\\..*", ...missing.map((name) => escape(`${name}.sql`))].join("|")})` };
}

async function up(pgm, dir) {
  verifyCatalog(dir);
  const names = await ledger(pgm.db);
  const lineage = historyBeforeJoin(names);
  if (lineage === "combined" && names.length !== combined.length) refused("0205 requires the complete combined prefix");
  const receipt = receiptFor(lineage);
  // Only queue SQL here. node-pg-migrate wraps ALL these statements plus its
  // genuine 0205 ledger insert in one transaction. No mutations before BEGIN.
  pgm.sql(`CREATE TABLE public.portal_migration_history_joins_v1 (
    version integer PRIMARY KEY CHECK (version = 1),
    receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
  )`);
  for (const name of receipt.executed_names) {
    const source = readFileSync(join(dir, `${name}.sql`), "utf8");
    // Exactly the locked node-pg-migrate SQL loader's Up interpretation.
    // Some immutable sources intentionally have no Down section (0181).
    const start = source.search(/^\s*--[\s-]*up\s+migration/im);
    const end = source.search(/^\s*--[\s-]*down\s+migration/im);
    pgm.sql(start >= 0 ? source.slice(start, end < start ? undefined : end) : source);
  }
  const json = JSON.stringify(receipt).replaceAll("'", "''");
  pgm.sql(`INSERT INTO public.portal_migration_history_joins_v1(version, receipt) VALUES (1, '${json}'::jsonb)`);
  pgm.sql(`CREATE FUNCTION public.protect_migration_history_join_v1() RETURNS trigger LANGUAGE plpgsql AS $guard$
    BEGIN RAISE EXCEPTION 'migration history join receipts are immutable' USING ERRCODE = '55000'; END $guard$;
    CREATE TRIGGER migration_history_join_v1_rows BEFORE UPDATE OR DELETE ON public.portal_migration_history_joins_v1
      FOR EACH ROW EXECUTE FUNCTION public.protect_migration_history_join_v1();
    CREATE TRIGGER migration_history_join_v1_truncate BEFORE TRUNCATE ON public.portal_migration_history_joins_v1
      FOR EACH STATEMENT EXECUTE FUNCTION public.protect_migration_history_join_v1();
    REVOKE ALL ON public.portal_migration_history_joins_v1 FROM PUBLIC;`);
}

module.exports = { JOIN_NAME, LOCK_ID, manifest, order, combined, verifyCatalog, historyBeforeJoin, receiptFor, ledger, selectCatalog, up };
