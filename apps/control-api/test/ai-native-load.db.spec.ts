/**
 * S9-L1 · load and concurrency on a disposable PostgreSQL database (lane
 * IN_PROCESS_FIXTURE_TEST_DB; DX-267, DX-268; label TEST_DB).
 *
 * Opt-in twice: it needs `TEST_DATABASE_URL` AND
 * `AI_NATIVE_LOAD_DB_ENVELOPE=BR-111`. Until Bobby approves the resource
 * envelope of Q-18 (≤ 20 sessions, ≤ 2 Python workers, ≤ 15 min, test DB
 * only, no port) nobody sets the second switch, so the ordinary server DB lane
 * shows this file skipped and the lane stays NOT_RUN (BR-111).
 *
 * When opted in it creates its own database, applies every migration, seeds
 * the 20 actors in two workspaces, runs MIX, ANALYSIS (caps 1 and 2) and PROBE
 * at N 10 and 20 through the same harness as the memory lane on the
 * PostgreSQL repositories, asserts the same nine invariants, records
 * `pg_stat_activity` rows of its own database, pool counters and the row
 * counts of every `ai_native.*` table before / after, and drops the database.
 * Results are written only with AI_NATIVE_LOAD_WRITE=1.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ProfileName, pythonVersion, runLoad, seedLoadDatabase } from "./ai-native-load.harness";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const envelopeApproved = process.env.AI_NATIVE_LOAD_DB_ENVELOPE === "BR-111";
const databaseName = `portal_ainative_load_${randomUUID().replaceAll("-", "")}`;
const PYTHON = pythonVersion();

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

const RUNS: Array<{ profile: ProfileName; n: number; cap?: number }> = [
  { profile: "MIX", n: 10 },
  { profile: "MIX", n: 20 },
  { profile: "ANALYSIS", n: 10, cap: 1 },
  { profile: "ANALYSIS", n: 20, cap: 1 },
  { profile: "ANALYSIS", n: 10, cap: 2 },
  { profile: "ANALYSIS", n: 20, cap: 2 },
  { profile: "PROBE", n: 10 },
  { profile: "PROBE", n: 20 },
];

describe.skipIf(!baseUrl || !envelopeApproved)("S9-L1 · IN_PROCESS_FIXTURE_TEST_DB lane (opt-in AI_NATIVE_LOAD_DB_ENVELOPE=BR-111)", () => {
  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    const pool = new Pool({ connectionString: databaseUrlFor(databaseName), max: 2 });
    try { await seedLoadDatabase(pool); } finally { await pool.end(); }
  }, 120_000);

  afterAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  for (const run of RUNS) {
    const needsPython = run.profile !== "PROBE";
    it.skipIf(needsPython && !PYTHON)(`${run.profile} N=${run.n}${run.cap ? ` cap=${run.cap}` : ""} keeps every DX-267 invariant on PostgreSQL (PASS · fixture, TEST_DB)`, async () => {
      const { result } = await runLoad({ store: "test-db", profile: run.profile, n: run.n, cap: run.cap, databaseUrl: databaseUrlFor(databaseName), write: true });
      console.log(`[${result.lane} · ${result.machine.label}] ${result.profile} N=${result.n} cap=${result.cap} run=${result.durations.run_ms}ms `
        + `db=${JSON.stringify((result.distributions as Record<string, unknown>).db)} sheds=${JSON.stringify((result.distributions as Record<string, unknown>).sheds)} `
        + `written=${result.written_to ?? "no"}`);
      expect(result.labels).toEqual(expect.arrayContaining(["IN_PROCESS_FIXTURE_TEST_DB", "TEST_DB"]));
      expect(result.errors).toEqual([]);
      for (const invariant of result.invariants) expect(invariant.violations, `${invariant.id} ${invariant.text}`).toEqual([]);
    }, 300_000);
  }
});
