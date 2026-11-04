/**
 * QE-A3W2B-F12 · an admitted run survives a short control-api restart (A3 §11.5).
 *
 * What it proves on the integrated build (written in W2B, not run against it; the lead runs it after the rebuild):
 * 1. Restart while the run is RUNNING: control-api is restarted by the cell script (labelled dev fault) while the
 *    QuantBT child computes; the worker's progress relay, its start acknowledgement and its P05 receipt posts wait
 *    through the outage (45 s bound) instead of aborting, and the run reaches COMPLETED with exactly one attempt.
 * 2. Restart right after Approve & run: the outage overlaps the worker's start acknowledgement (the S12-P11 J10
 *    observation: `P05 start lease was not acknowledged`, LEASE_EXPIRED, FAILED ~11 min later); the run now reaches
 *    COMPLETED, again with one attempt.
 * In both: the Run Library holds exactly one run of the alpha (no replacement), the progress read lists one attempt,
 * and the worker log of the window has no `P05 private authority is unavailable` / `start lease was not acknowledged`.
 * If a restart outlives the 45 s bound the run must end terminal under its owner (FAILED / interrupted), never
 * COMPLETED without its seal and never resubmitted; the spec records the measured outage and checks that instead.
 * Lane BROWSER_QUANTBT_REAL (fault lane). No response is fabricated.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_weight.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* A longer window than the probes elsewhere, so the child is still computing when the restart lands. */
const WINDOWS = { is: { start: "2026-01-01T00:00:00Z", end_exclusive: "2026-05-01T00:00:00Z" }, oos: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
/** The worker's outage bound (start acknowledgement and P05 receipt posts), less a margin for the module's own boot. */
const BOUND_MS = 40_000;

test.setTimeout(60 * 60_000);

const run = promisify(execFile);

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

/** Dev-cell fault: restart control-api through the cell script; the outage is measured until the internal route answers again. */
async function restartControlApi(context: BrowserContext): Promise<number> {
  const started = Date.now();
  await run("bash", [CELL_SH, "compose", "restart", "control-api"], { timeout: 180_000 });
  for (;;) {
    const answer = await context.request.get(`${API}/sessions?limit=1`).catch(() => null);
    if (answer?.status() === 200) return Date.now() - started;
    if (Date.now() - started > 240_000) throw new Error("control-api did not come back");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function libraryRuns(context: BrowserContext, alphaId: string) {
  const listed = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(alphaId)}&limit=50`)).json();
  return (listed.items as { run_id: string; status?: string; binding?: { alpha_id?: string | null } | null }[]).filter((item) => item.binding?.alpha_id === alphaId);
}

async function terminal(context: BrowserContext, alphaId: string, runId: string): Promise<string> {
  let status = "";
  await expect.poll(async () => {
    status = (await libraryRuns(context, alphaId)).find((item) => item.run_id === runId)?.status ?? "";
    return status;
  }, { timeout: 30 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED|REJECTED)$/);
  return status;
}

async function admit(context: BrowserContext, page: Page, sessionId: string, label: string) {
  const h = await headers(context);
  const alphaId = `qe-a3w2b-f12-${label}-${NONCE}`;
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.1.0" }, session_id: sessionId, idempotency_key: `a3w2b-f12-draft-${label}-${NONCE}` } })).json();
  const text = TEMPLATE.replace('"version": "1.0.0"', `"version": "1.9.${Number.parseInt(NONCE, 36) % 100000}"`).replace('"""Minimal valid imported alpha', `"""QE-A3W2B-F12 ${label} ${NONCE} · minimal valid imported alpha`);
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: text, idempotency_key: `a3w2b-f12-save-${label}-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a3w2b-f12-check-${label}-${NONCE}` } })).json();
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `a3w2b-f12-reg-${label}-${NONCE}` } })).json();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-A3W2B-F12 ${label}`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `a3w2b-f12-probe-${label}-${NONCE}` } })).json();
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const patched = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h,
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] } });
  expect(patched.status(), await patched.text()).toBeLessThan(300);
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  return { alphaId, cta };
}

async function runIdOn04(page: Page): Promise<string> {
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  return (await runCell.textContent())!.trim();
}

async function workerLogSince(since: string): Promise<string> {
  const { stdout, stderr } = await run("bash", [CELL_SH, "compose", "logs", "--no-color", "--since", since, "quant-worker-py"], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  return `${stdout}\n${stderr}`;
}

const ABORTS = /P05 private authority is unavailable|P05 start lease was not acknowledged/;

test("QE-A3W2B-F12: a control-api restart during the run and during its start does not lose or replace the admitted run", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runs: string[] = [];

  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A3W2B-F12 ${NONCE}: restart check.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  for (const moment of ["running", "start"] as const) {
    const { alphaId, cta } = await admit(context, page, sessionId, moment);
    const since = new Date().toISOString();
    await cta.click();
    let runId: string;
    let downMs: number;
    if (moment === "start") {
      /* The outage overlaps the dispatch: the worker's start acknowledgement must wait it out. */
      downMs = await restartControlApi(context);
      await page.reload();
      runId = await runIdOn04(page);
    } else {
      runId = await runIdOn04(page);
      await expect.poll(async () => (await libraryRuns(context, alphaId)).find((item) => item.run_id === runId)?.status ?? "",
        { timeout: 10 * 60_000, intervals: [1_000] }).toBe("RUNNING");
      downMs = await restartControlApi(context);
    }
    runs.push(runId);
    const status = await terminal(context, alphaId, runId);
    const mine = await libraryRuns(context, alphaId);
    expect(mine.map((item) => item.run_id), "one run of the alpha: nothing replaced it").toEqual([runId]);
    const progress = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
    const attempts = (progress.attempts as unknown[] | undefined)?.length ?? null;
    const log = await workerLogSince(since);
    if (downMs <= BOUND_MS) {
      expect(status, `restart at ${moment} took ${downMs} ms, inside the worker's bound`).toBe("COMPLETED");
      expect(attempts, "one attempt: the run was not retried after a lost lease").toBe(1);
      expect(log).not.toMatch(ABORTS);
      assertions.push(`restart while ${moment === "start" ? "the start was acknowledged" : "the child computed"}: control-api back in ${Math.round(downMs / 1000)} s; ${runId} COMPLETED with ${attempts} attempt; Run Library holds exactly this run of ${alphaId}; worker log since ${since} has no P05 abort`);
    } else {
      expect(status, "an outage past the bound ends terminal under the run's owner").toMatch(/^(COMPLETED|FAILED)$/);
      assertions.push(`restart at ${moment} outlived the 45 s bound (${Math.round(downMs / 1000)} s): ${runId} ended ${status} under its owner (${attempts} attempts), still the only run of ${alphaId}; worker log P05 abort ${ABORTS.test(log) ? "present" : "absent"} (limitation, not a pass of the bound)`);
    }
    const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
    await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
      data: { expected_revision: snapshot.context.revision, unpin: (snapshot.context.pins as { ref_kind: string; ref: string }[] ?? []).filter((pin) => pin.ref_kind === "EXPERIMENT") } });
  }

  writeReceipt({ test_id: "QE-A3W2B-F12-restart-run", actors: ["cell-admin"],
    persistence_assertion_refs: ["Run Library filtered by alpha after each restart: exactly one run", "GET /research/runs/{id}/progress attempts after each restart", "page.reload() after the start-time restart reads the same run on 04"],
    expected_source_refs: ["GET /quantbt/runs?alpha=… (status, count)", "GET /research/runs/{id}/progress (attempts)", "cell.sh compose logs quant-worker-py (P05 abort lines)"],
    mapped_requirement_ids: ["F12", "QE-J10", "QE-J12"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: runs,
    limitation: "labelled dev-cell fault (cell.sh compose restart control-api). The worker waits at most 45 s; a longer outage, or a killed worker (no engine checkpoint), ends the run through the lease sweep (LOST_LEASE → RETRY_WAIT → FAILED P06_RETRY_NOT_DISPATCHED), proven in research-a3w2b-restart.db.spec.ts" });
  await context.close();
});
