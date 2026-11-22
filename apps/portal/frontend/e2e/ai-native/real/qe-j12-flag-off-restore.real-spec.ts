/**
 * QE-J12 · off / re-enable and compatibility (A2 §10) on the cell. A probe is
 * admitted through 04, then AI Native is turned off by the no-restart runtime
 * switch (S12-P10, DX-344: `cell.sh ai-native off`, control-api keeps
 * running): the module answers 404, manual Research keeps working, the
 * admitted run continues under the Research owner and completes (never
 * resubmitted by AI Native), and no AI Native job, outbox row or egress moves
 * while it is off. Re-enabled, every session, draft and receipt is still
 * there. The env flag path (`FEATURE_AI_NATIVE`, recreate control-api) is the
 * QE-J01 OFF pass; it aborts a run in flight (F12), so the runbook drains
 * first. The BR-110 drill runs beside it (scripted). Lane BROWSER_QUANTBT_REAL.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.5.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-j12-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-05-15T00:00:00Z" }, oos: { start: "2026-05-15T00:00:00Z", end_exclusive: "2026-05-29T00:00:00Z" }, holdout: { start: "2026-05-29T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" } };
const run = promisify(execFile);

test.setTimeout(40 * 60_000);

/** The no-restart runtime switch (DX-344): create / remove the off file in control-api, then wait until the module answers accordingly. */
async function setRuntime(context: BrowserContext, on: boolean): Promise<number> {
  const started = Date.now();
  await run("bash", [CELL_SH, "ai-native", on ? "on" : "off"], { timeout: 120_000 });
  for (;;) {
    const answer = await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=1`).catch(() => null);
    if (answer?.status() === 200) {
      const module = await context.request.get(`${API}/sessions?limit=1`);
      if (module.status() === (on ? 200 : 404)) return Date.now() - started;
    }
    if (Date.now() - started > 120_000) throw new Error("the module did not follow the runtime switch");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

async function sql(query: string): Promise<string> {
  const { stdout } = await run("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-At", "-F", "=", "-c", query], { timeout: 60_000 });
  return stdout.trim();
}

/** Row counts of the AI Native tables that would move if a job, outbox publish or provider call ran (read in the cell DB, counts only). */
async function movement(): Promise<Record<string, number>> {
  const query = ["analysis_attempts", "outbox", "job_outbox", "dispatch_attempts", "turn_attempts", "review_attempts", "provider_attempt_bindings", "events"]
    .map((table) => `SELECT '${table}', (SELECT count(*) FROM ai_native.${table}) WHERE to_regclass('ai_native.${table}') IS NOT NULL`).join(" UNION ALL ");
  return Object.fromEntries((await sql(query)).split("\n").filter(Boolean).map((line) => { const [k, v] = line.split("="); return [k!, Number(v)]; }));
}

test("QE-J12: runtime off → 404, manual Research unchanged, admitted run completes under its owner, nothing moves; re-enabled → data intact", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };

  /* Before: a session with a draft, and a probe admitted through 04. */
  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-J12 ${NONCE}: flag-off check.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `j12-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-J12 ${NONCE} · minimal valid imported alpha`), idempotency_key: `j12-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `j12-check-${NONCE}` } })).json();
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `j12-reg-${NONCE}` } })).json();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-J12 admitted before flag-off",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 11, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `j12-probe-${NONCE}` } })).json();
  const snap = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snap.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }, { ref_kind: "DRAFT", ref: made.draft_id }] } });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  const runId = (await runCell.textContent())!.trim();
  const owned = async () => ({ sessions: Number(await sql("SELECT count(*) FROM ai_native.sessions")), drafts: Number(await sql("SELECT count(*) FROM ai_native.drafts")), revisions: Number(await sql("SELECT count(*) FROM ai_native.draft_revisions")) });
  const ownedBefore = await owned();
  const libraryBefore = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&limit=50`)).json()).items as { run_id: string }[]).map((item) => item.run_id);
  assertions.push(`before: session ${sessionId}, draft ${made.draft_id}, probe admitted through 04 → ${runId}; AI Native rows ${JSON.stringify(ownedBefore)}; Run Library page ${libraryBefore.length}`);

  try {
    /* Off by the runtime switch: control-api keeps running, so the admitted run keeps posting progress. */
    const offMs = await setRuntime(context, false);
    const restartsBefore = (await run("bash", [CELL_SH, "compose", "ps", "--format", "{{.Name}} {{.RunningFor}}", "control-api"])).stdout.trim();
    const moved0 = await movement();
    const off = await context.request.get(`${API}/sessions/${sessionId}/snapshot`);
    expect(off.status()).toBe(404);
    await page.goto(`${ROOT}/start`);
    await expect(page.locator("main")).not.toContainText("Loading module", { timeout: 60_000 });
    const offText = (await page.locator("main").textContent())?.replace(/\s+/g, " ").trim().slice(0, 200);
    await page.goto("/research/quantbt");
    await expect(page.locator("main")).toBeVisible();
    const libraryOff = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&limit=50`)).json()).items as { run_id: string }[]).map((item) => item.run_id);
    expect(libraryOff).toEqual(expect.arrayContaining(libraryBefore));
    /* The admitted run belongs to Research: AI Native neither touches nor resubmits it; with no restart it runs to completion (A2 J12 Pass line). */
    let status = "";
    await expect.poll(async () => {
      const page1 = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&limit=50`)).json();
      status = ((page1.items as { run_id: string; status?: string }[]).find((item) => item.run_id === runId)?.status ?? "") as string;
      return status;
    }, { timeout: 15 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED|REJECTED)$/);
    expect(status, `admitted ${runId} under the Research owner while AI Native was off`).toBe("COMPLETED");
    const restartsAfter = (await run("bash", [CELL_SH, "compose", "ps", "--format", "{{.Name}} {{.RunningFor}}", "control-api"])).stdout.trim();
    const moved1 = await movement();
    expect(moved1).toEqual(moved0);
    const events = (await sql(`SELECT count(*) || '/' || max(event_type) FILTER (WHERE source_sequence = (SELECT max(source_sequence) FROM research.run_progress_events WHERE run_id = '${runId}')) FROM research.run_progress_events WHERE run_id = '${runId}'`));
    /* Never resubmitted: the Run Library holds exactly one run of this alpha (read from the research authority, filtered by alpha so no page limit applies). */
    const libraryRuns = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspace}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json()).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[])
      .filter((item) => item.binding?.alpha_id === ALPHA_ID).map((item) => item.run_id);
    expect(libraryRuns).toEqual([runId]);
    const attempts = `${libraryRuns.length} (${libraryRuns.join(", ")})`;
    assertions.push(`runtime OFF (cell.sh ai-native off, no restart: control-api "${restartsBefore}" → "${restartsAfter}", ${Math.round(offMs / 1000)} s): AI Native snapshot 404; 01 reads "${offText}"; /research/quantbt loads; Run Library still lists every earlier run; admitted ${runId} reached ${status} under the Research owner while AI Native was off (progress events count/last ${events}; Run Library runs of ${ALPHA_ID}: ${attempts}, not resubmitted); AI Native rows unchanged while off (${JSON.stringify(moved1)})`);
  } finally {
    const onMs = await setRuntime(context, true);
    assertions.push(`runtime ON again (${Math.round(onMs / 1000)} s)`);
  }

  /* Re-enabled: everything persisted is still there and readable. */
  const back = await context.request.get(`${API}/sessions/${sessionId}/snapshot`);
  expect(back.status()).toBe(200);
  const ownedAfter = await owned();
  expect(ownedAfter).toEqual(ownedBefore);
  const draft = await context.request.get(`${API}/drafts/${made.draft_id}`);
  expect(draft.status()).toBe(200);
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("main")).toContainText(`QE-J12 ${NONCE}: flag-off check.`, { timeout: 60_000 });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 });
  assertions.push(`re-enabled: snapshot 200, AI Native rows ${JSON.stringify(ownedAfter)} (= before), draft readable, 01 shows the first message, 04 still binds ${runId}`);

  writeReceipt({ test_id: "QE-J12-flag-off-restore",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["after AI Native is back ON: AI Native rows counted again from the cell DB equal the counts before", "Run Library still lists every earlier run while AI Native is OFF", "the admitted run read COMPLETED from the research authority"],
    expected_source_refs: ["AI Native row counts before / after (cell DB)", "GET /quantbt/runs?alpha=… (the admitted run and its owner state)"],
    mapped_requirement_ids: ["QE-J12", "QE-T091"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    limitation: "off = the runtime switch (DX-344, no restart); the env flag FEATURE_AI_NATIVE still needs a control-api restart, which aborts a QuantBT run in flight because the worker posts progress to control-api (F12, Research request filed; the runbook drains before an env toggle); toggled on the dev cell only; the BR-110 backup / restore drill is a separate scripted receipt (receipts/br110); producer field-addition compatibility is covered by the contract lane, a native-provider smoke after upgrade is BLOCKED (no native provider)" });
  await context.close();
});
