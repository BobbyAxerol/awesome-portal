/**
 * S11-G1 (F15-21) · the journeys harness on the PostgreSQL repositories: the
 * S11-C3 / S11-E1 in-process cell booted with `database`, so the session,
 * analysis, drafts, experiments, profile and context stores are the real
 * `*.repository.ts` classes on a disposable database (one database for this
 * file, every migration applied, dropped afterwards).
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac; the lead runs
 * it on the server test DB) and without Python ≥ 3.10 (journey A runs the real
 * worker, as in the memory spec). Proves, lane IN_PROCESS_TEST_DB:
 * - journey A passes end to end on the repositories (data step
 *   `PASS · fixture`: FIXTURE bars, dev only), and SQL shows what it wrote:
 *   the analysis with READY artifact manifests carrying digests, the draft
 *   with origin ANALYSIS, no experiment, approval or command;
 * - journey B runs source / pins (B1) and blocks every live step Q_ACCESS
 *   with the smoke ids exactly as on memory (no scripted run, nothing
 *   fabricated);
 * - journey C passes C1–C4 through the S8 test adapter (`PASS · test
 *   adapter`), the AGENT analysis and the AGENT DRAFT plan read back by SQL;
 *   C5 / C6 stay BLOCKED Q_ACCESS;
 * - S11-K2 (A: 10.5): C4P (AGENT source proposal), C4R (lexical retrieval,
 *   FIXTURE source) and the fixture halves C5F (the person's plan approved,
 *   one command on the S6 scripted authority) and C6F (review READY with a
 *   decision proposal) pass on the repositories; SQL shows the proposal, the
 *   person's plan, one approval / command and the stored review output;
 * - journey C with the context v1 planner on the context repository: every
 *   attempt carries a v1 plan (ANALYSIS, CHAT, EXPERIMENT), as on memory.
 * Nothing here is a QuantBT run or a provider answer. Written for PostgreSQL:
 * casts `::text`, the app pool from `buildPool` (finite connection timeout),
 * the admin pool with its own timeout.
 */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildPool } from "../src/db/pool";
import { formatJourneys, runJourneys, type JourneysReport } from "./ai-native-journeys/journeys.harness";
import { loadManifest, offlineProbes, runSmoke } from "./ai-native-journeys/dev-cell-smoke.mjs";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s11g1_${randomUUID().replaceAll("-", "")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

function pythonOk(): boolean {
  try {
    execFileSync("python3", ["-I", "-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 3)"], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

const manifest = loadManifest();
/** The smoke as this machine answers it: environment flags, configuration only, no network (the offline default). */
const offlineSmoke = () => runSmoke({ manifest, env: process.env, probes: offlineProbes() });

const C_STEPS = [["C1", "PASS", "PASS · test adapter"], ["C2", "PASS", "PASS · test adapter"], ["C3", "PASS", "PASS"], ["C4", "PASS", "PASS · test adapter"],
  ["C4P", "PASS", "PASS · test adapter"], ["C4R", "PASS", "PASS · fixture"], ["C5F", "PASS", "PASS · fixture"], /* S11-K2 (A: 10.5) */
  ["C5", "BLOCKED", "Q_ACCESS"], ["C6F", "PASS", "PASS · fixture"] /* S11-K2 (A: 10.5) */, ["C6", "BLOCKED", "Q_ACCESS"]];

describe.skipIf(!baseUrl || !pythonOk())("AI Native S11-G1 · journeys A / B / C on the PostgreSQL repositories (TEST_DATABASE_URL, Python ≥ 3.10)", () => {
  let database: Pool;

  const admin = () => new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
  const rows = async <R>(sql: string, params: unknown[]): Promise<R[]> => (await database.query(sql, params)).rows as R[];
  const workspaceOf = (report: JourneysReport): string => {
    expect(report.test_db?.workspace_id).toMatch(/^ws_g1_[0-9a-f]{8}$/);
    return report.test_db!.workspace_id;
  };

  beforeAll(async () => {
    const pool = admin();
    try { await pool.query(`CREATE DATABASE ${databaseName}`); } finally { await pool.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = buildPool(databaseUrlFor(databaseName));
  }, 120_000);

  afterAll(async () => {
    await database?.end();
    const pool = admin();
    try { await pool.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await pool.end(); }
  });

  it("runs A / B / C once on the repositories: A passes (fixture data), B blocks every live step Q_ACCESS, C passes its gateway steps; SQL holds the facts", async () => {
    const smoke = await offlineSmoke();
    const report = await runJourneys({ smoke, database });
    for (const line of formatJourneys(report)) process.stdout.write(`${line}\n`);
    const by = Object.fromEntries(report.steps.map((step) => [step.id, step]));
    expect(report.lane).toBe("IN_PROCESS_TEST_DB");
    expect(report.doubles.at(-1)).toMatch(/^stores: the PostgreSQL repositories/);
    expect(report.variant).toBeUndefined();

    expect(report.steps.filter((step) => step.journey === "A").map((step) => [step.id, step.verdict, step.label, step.reason && step.verdict !== "PASS" ? step.reason : null]))
      .toEqual([["A1", "PASS", "PASS · fixture", null], ["A2", "PASS", "PASS", null], ["A3", "PASS", "PASS", null], ["A4", "PASS", "PASS", null], ["A5", "PASS", "PASS", null]]);

    expect([by.B1!.verdict, by.B1!.label]).toEqual(["PASS", "PASS"]);
    const verdicts = new Map(smoke.prerequisites.map((item) => [item.id, item.verdict]));
    for (const id of ["B2", "B3", "B4", "B5", "B6", "B7", "B8"]) {
      const step = by[id]!;
      expect([step.verdict, step.blocked_class], id).toEqual(["BLOCKED", "Q_ACCESS"]);
      expect(step.blocked_by.length, id).toBeGreaterThan(0);
      expect(step.evidence, id).toEqual([]);
      for (const blocker of step.blocked_by) {
        expect(step.requires, id).toContain(blocker.id);
        expect(verdicts.get(blocker.id), `${id} ${blocker.id}`).toBe(blocker.verdict);
      }
      expect(step.reason).toMatch(/^BLOCKED_Q_ACCESS: /);
    }

    expect(report.steps.filter((step) => step.journey === "C").map((step) => [step.id, step.verdict, step.label ?? step.blocked_class])).toEqual(C_STEPS);
    expect(report.summary).toEqual({ A: { PASS: 5, FAIL: 0, BLOCKED: 0 }, B: { PASS: 1, FAIL: 0, BLOCKED: 7 }, C: { PASS: 8, FAIL: 0, BLOCKED: 2 } }); // S11-K2: C PASS 4 → 8

    // What the run wrote, read back by SQL in its own workspace.
    const ws = workspaceOf(report);
    const sessions = await rows<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.sessions WHERE workspace_id = $1", [ws]);
    expect(Number(sessions[0]!.n)).toBe(3); // A, B and C each opened one session
    const analyses = await rows<{ analysis_id: string; origin: string; source_kind: string }>(
      "SELECT analysis_id, origin::text AS origin, source_kind::text AS source_kind FROM ai_native.analyses WHERE workspace_id = $1 ORDER BY created_at_utc_ms, analysis_id", [ws]);
    expect(analyses.every((row) => row.source_kind === "FIXTURE")).toBe(true); // FIXTURE bars only (dev); never a venue or dataset read
    expect(analyses.filter((row) => row.origin === "USER")).toHaveLength(1); // A2
    expect(analyses.filter((row) => row.origin === "AGENT").length).toBeGreaterThan(0); // C1, through the gateway
    expect(analyses[0]!.origin).toBe("USER");
    // analysis_attempts is an append-only status log (one row per transition of an attempt): one attempt, on the worker, ending SUCCEEDED.
    const attempts = await rows<{ attempt_id: string; runner: string; status: string }>(
      "SELECT attempt_id, runner::text AS runner, status::text AS status FROM ai_native.analysis_attempts WHERE analysis_id = $1 ORDER BY seq", [analyses[0]!.analysis_id]);
    expect(new Set(attempts.map((row) => row.attempt_id)).size).toBe(1);
    expect([...new Set(attempts.map((row) => row.runner))]).toEqual(["WORKER"]);
    expect(attempts.map((row) => row.status)).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    const artifacts = await rows<{ state: string; digest: string | null }>(
      "SELECT state::text AS state, digest FROM ai_native.artifact_manifests WHERE workspace_id = $1 AND analysis_id = $2", [ws, analyses[0]!.analysis_id]);
    expect(artifacts.length).toBeGreaterThan(0);
    for (const artifact of artifacts) expect([artifact.state, /^sha256:[0-9a-f]{64}$/.test(artifact.digest ?? "")]).toEqual(["READY", true]);
    const drafts = await rows<{ origin_kind: string }>("SELECT origin_kind::text AS origin_kind FROM ai_native.drafts WHERE workspace_id = $1 ORDER BY created_at_utc_ms, draft_id", [ws]);
    expect(drafts.map((row) => row.origin_kind)).toEqual(["ANALYSIS", "TEMPLATE", "TEMPLATE"]); // A4, B1, C4
    const plans = await rows<{ compilation_status: string; author: string }>(
      "SELECT compilation_status::text AS compilation_status, author::text AS author FROM ai_native.plan_revisions WHERE workspace_id = $1", [ws]);
    expect(plans.length).toBeGreaterThan(0);
    // S11-K2 (A: 10.5): the AGENT plans stay DRAFT; C5F adds the person's plan (one approval, one command on the scripted authority).
    expect(plans.filter((plan) => plan.author === "AGENT").every((plan) => plan.compilation_status === "DRAFT")).toBe(true);
    expect(plans.filter((plan) => plan.author === "USER")).toHaveLength(1);
    const effects = await rows<{ approvals: string; commands: string }>(`SELECT
        (SELECT count(*) FROM ai_native.approvals WHERE workspace_id = $1)::text AS approvals,
        (SELECT count(*) FROM ai_native.dispatch_commands WHERE workspace_id = $1)::text AS commands`, [ws]);
    expect(effects[0]).toEqual({ approvals: "1", commands: "1" }); // S11-K2 (A: 10.5): C5F only; journeys A / B wrote none
    // S11-K2 (A: 10.5): C4P's AGENT proposal and C6F's stored review output, in this workspace.
    const proposals = await rows<{ kind: string }>("SELECT created_by_kind AS kind FROM ai_native.proposals WHERE workspace_id = $1", [ws]);
    expect(proposals.map((row) => row.kind)).toEqual(["AGENT"]);
    const reviews = await rows<{ n: string }>(`SELECT count(*)::text AS n FROM ai_native.review_attempts a
      JOIN ai_native.review_outputs o ON o.review_id = a.review_id WHERE a.workspace_id = $1`, [ws]);
    expect(reviews[0]!.n).toBe("1");
  }, 300_000);

  it("journey C with the context v1 planner on the context repository: C1–C4 pass, every attempt carries a v1 plan; C5 / C6 BLOCKED Q_ACCESS", async () => {
    const smoke = await offlineSmoke();
    const report = await runJourneys({ smoke, journeys: ["C"], contextV1: true, database });
    for (const line of formatJourneys(report)) process.stdout.write(`${line}\n`);
    expect([report.lane, report.variant]).toEqual(["IN_PROCESS_TEST_DB", "CONTEXT_V1"]);
    expect(report.steps.map((step) => [step.id, step.verdict, step.label ?? step.blocked_class])).toEqual(C_STEPS);
    expect(report.summary.C).toEqual({ PASS: 8, FAIL: 0, BLOCKED: 2 }); // S11-K2: C PASS 4 → 8
    expect(report.context_v1).toEqual({ attempts: 6, v1_plans: 6, task_kinds: ["ANALYSIS", "AUTHORING", "CHAT", "EXPERIMENT", "REVIEW"] }); // S11-K2: + C4P / C4R / C6F
    const ws = workspaceOf(report);
    const plans = await rows<{ n: string }>(`SELECT count(*)::text AS n FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id
      JOIN ai_native.sessions s ON s.session_id = t.session_id AND s.workspace_id = $1 WHERE a.context_plan IS NOT NULL`, [ws]);
    expect(plans[0]!.n).toBe("6"); // S11-K2 (A: 10.5): + C4P, C4R, C6F
  }, 300_000);
});
