/**
 * QF-04-15 · Cancel run on 04 (A2 §9.4; S12-P10, DX-339) on the cell. The
 * cell turns `FEATURE_AI_NATIVE_RUN_CANCEL` on (`cell.sh flag`; a deployment's
 * flag stays an owner decision). The person approves one probe on 04, then
 * cancels it through the confirm dialog while it runs: the request goes to
 * the run authority (`ResearchProgressService.cancel`), the run ends
 * CANCELLED there, and 04 and Run Progress read that status back. Lane
 * BROWSER_QUANTBT_REAL.
 *
 * Setup through the API (not under test): a template draft, its Check and its
 * DRAFT registration, the probe experiment and the pins 04 reads. The probe
 * spans long windows so the run is still active when Cancel is offered.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.6.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qf-cancel-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* The cell snapshot holds BTCUSDT 1m from 2025-01; long windows keep the run active long enough to cancel. */
const WINDOWS = { is: { start: "2025-01-01T00:00:00Z", end_exclusive: "2025-10-01T00:00:00Z" }, oos: { start: "2025-10-01T00:00:00Z", end_exclusive: "2026-03-01T00:00:00Z" }, holdout: { start: "2026-03-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[] }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function effectiveStatus(context: BrowserContext, runId: string): Promise<string> {
  const progress = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
  return (progress.current?.effective_status ?? progress.run?.status ?? "") as string;
}

test("QF-04-15: Cancel run on 04 asks the run authority; the run ends CANCELLED and 04 / Run Progress read it back", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await send(page, `QF-04-15 ${NONCE}: a probe I will cancel.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test). */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `qf15-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QF-04-15 ${NONCE} · minimal valid imported alpha`), idempotency_key: `qf15-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `qf15-check-${NONCE}` } })).json();
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `qf15-reg-${NONCE}` } })).json();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QF-04-15 cancel while running",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `qf15-probe-${NONCE}` } })).json();
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }, { ref_kind: "DRAFT", ref: made.draft_id }] });
  assertions.push(`setup (API, not under test): DRAFT ${registration.alpha_version_id} of ${ALPHA_ID}, probe ${probe.experiment.experiment_id} over 2025-01 → 2026-08`);

  /* The person approves on 04. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  const runId = (await runCell.textContent())!.trim();
  assertions.push(`Approve & run on 04 → ${runId} admitted by the research authority`);

  /* The person cancels while the run is active: the trigger, then the confirm dialog's own button. */
  const cancel = page.locator("[data-cancel-run]");
  await expect(cancel).toBeVisible({ timeout: 120_000 });
  const before = await effectiveStatus(context, runId);
  expect(TERMINAL.has(before), `run ${runId} already ${before} before Cancel was offered`).toBe(false);
  await cancel.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Stop agent does not cancel the run");
  const cancelled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/commands\/[^/]+\/cancel-run$/.test(new URL(r.url()).pathname));
  await dialog.getByRole("button", { name: "cancel run" }).click();
  const cancelResponse = await cancelled;
  const cancelBody = await cancelResponse.json();
  expect(cancelResponse.status(), JSON.stringify(cancelBody).slice(0, 300)).toBe(202);
  assertions.push(`cancel run → confirm → POST cancel-run ${cancelResponse.status()} (run was ${before}); receipt ${cancelBody.cancel_id ?? cancelBody.receipt?.cancel_id ?? "?"} carries the authority's answer verbatim`);

  /* The authority ends the run; 04 and Run Progress read it back after a reload. */
  await expect.poll(async () => effectiveStatus(context, runId), { timeout: 600_000, intervals: [3_000] }).toBe("CANCELLED");
  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 });
  await page.goto(`/research/quantbt/runs/${runId}/progress`);
  await expect(page.locator("[data-status-pill]").first()).toHaveAttribute("data-status-pill", "CANCELLED", { timeout: 60_000 });
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json();
  const mine = (library.items as { run_id: string; status?: string }[]).filter((item) => item.run_id === runId);
  expect(mine.length).toBe(1);
  assertions.push(`research progress of ${runId} → CANCELLED; after reload 04 still binds it; Run Progress pill CANCELLED; Run Library lists it once (status ${mine[0]?.status ?? "not in the row"})`);

  writeReceipt({ test_id: "QF-04-15-run-cancel",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 04 after the cancel: the run binding is read from the server", "Run Progress opened by URL reads CANCELLED from the research authority", "Run Library lists the run once"],
    expected_source_refs: ["GET /research/runs/{id}/progress (current.effective_status)", "POST /ai-native/commands/{id}/cancel-run response (202, the authority's body verbatim)"],
    mapped_requirement_ids: ["QF-04-15", "QE-J10"], lane: "BROWSER_QUANTBT_REAL", status: "PASS",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    limitation: "FEATURE_AI_NATIVE_RUN_CANCEL is on in this dev cell only (cell.sh flag); a deployment's flag stays an owner decision" });
  await context.close();
});
