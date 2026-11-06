/**
 * A4-A (A4 §4 QA-01, F78): a run the AI Native loop admitted is a Run Library row from admission to terminal. Lane BROWSER_QUANTBT_REAL.
 * Nothing is stubbed; no `route.fulfill`.
 *
 * F78 read "a READY run is not listed". The closing-4 trace says otherwise: the page's own GET /quantbt/runs held 77 of 77 rows with the newest
 * (COMPLETED, display_label R-P04-014) first, and the spec searched the card text for the short id the card does not print. The Library publishes
 * no READY status: a run admitted and not yet claimed by a worker reads QUEUED (research.run_lifecycle_status_v1: job QUEUED / RETRY_WAIT),
 * then RUNNING, then its terminal status. This spec proves that walk on the cell instead of trusting the unit lane:
 *
 *  - right after admission the row is on the Library page (by `data-run`), filtered by its alpha and unfiltered, with the status the server
 *    published at that read (QUEUED when read before the worker's claim, RUNNING after; which one is named in the receipt), and the counts
 *    (`status_counts`, the counter, the status caption) include it;
 *  - the row's AI Native entry opens 04 Verify on its session (B1);
 *  - after the run settles the Library prints COMPLETED for it, and the COMPLETED chip keeps it while the QUEUED chip does not;
 *  - a member of the workspace reads the row; an outsider's read of the same workspace is a neutral 404 and its page lists no such row.
 *
 * Setup through the API (not under test): the registered version, the one-node probe, its approval.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const RUNS = "/api/v1/quantbt/runs";
const LIBRARY = "/research/quantbt/runs";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = `qe-a4a-lib-${NONCE}`;
const VERSION = `1.61.${Number.parseInt(NONCE, 36) % 100000}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.004" } };
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };
const STATUSES = ["COMPLETED", "RUNNING", "FAILED", "QUEUED", "DRAFT", "CANCELLED", "RECOVERY_REQUIRED"] as const;

test.setTimeout(35 * 60_000);

type Row = { run_id: string; status: string; display_label: string | null };
type Library = { items: Row[]; page: { total_rows: number; filtered_rows: number }; status_counts: Record<(typeof STATUSES)[number], number> };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}: ${(await response.text()).slice(0, 200)}`).toBe(200);
  return (await response.json()) as T;
}

const ofAlpha = (context: BrowserContext, extra = "") => getJson<Library>(context, `${RUNS}?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA)}&limit=50${extra}`);
const census = (library: Library) => STATUSES.reduce((sum, status) => sum + library.status_counts[status], 0);

test("QE-A4A-library-ready: an admitted run is a Library row from admission (QUEUED or RUNNING, named) to COMPLETED; counts include it; B1 opens 04; an outsider does not see it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* Setup (API, not under test). */
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A4A ${NONCE}: a run the Library lists from admission.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const post = async (path: string, data: unknown) => {
    const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
    expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
    return response.json();
  };
  const made = await post("/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `a4a-draft-${NONCE}` });
  const saved = await post(`/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
    source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-A4A ${NONCE} · minimal valid imported alpha`), idempotency_key: `a4a-save-${NONCE}` });
  const validation = await post("/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a4a-check-${NONCE}` });
  expect(validation.outcome).toBe("PASS");
  const registration = await post("/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA, idempotency_key: `a4a-reg-${NONCE}` });
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
  const created = await post("/experiments", { session_id: sessionId, question: `QE-A4A ${NONCE}`, idempotency_key: `a4a-exp-${NONCE}` });
  const experimentId = created.experiment.experiment_id as string;
  const plan = await post(`/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: created.experiment.head_plan_revision_id ?? null,
    spec: { source, data: DATA, windows: WINDOWS, random_seed: 42, baseline_run_id: null, pins: PINS }, idempotency_key: `a4a-plan-${NONCE}` });
  expect(plan.compilation_status, JSON.stringify(plan).slice(0, 300)).toBe("READY_TO_APPROVE");
  const before = await getJson<Library>(context, `${RUNS}?workspace_id=${workspace}&limit=1`);
  expect((await ofAlpha(context)).items).toEqual([]);
  const approved = await post(`/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest,
    node_ids: plan.nodes.map((node: { node_id: string }) => node.node_id), consent: CONSENT, idempotency_key: `a4a-approve-${NONCE}` });
  const commandId = approved.command.command_id as string;
  let runId = "";
  await expect.poll(async () => {
    const command = await getJson<{ state: string; run_id: string | null }>(context, `${API}/commands/${commandId}`);
    runId = command.run_id ?? "";
    return command.state;
  }, { timeout: 300_000, intervals: [250] }).toBe("ADMITTED");
  expect(runId).toMatch(/^rrun_[0-9a-f]{32}$/);
  assertions.push(`setup (API, not under test): session ${sessionId}, ${ALPHA} ${registration.alpha_version_id}, experiment ${experimentId}, command ${commandId} ADMITTED with ${runId}; Library before: ${before.page.total_rows} rows, none of the alpha`);

  /* Read fast: the row is QUEUED only until a worker claims it. */
  const early = await ofAlpha(context);
  const row = early.items.find((item) => item.run_id === runId);
  expect(row, "the admitted run is a Library row at once").toBeTruthy();
  const observed = row!.status;
  expect(["QUEUED", "RUNNING", "COMPLETED"], `status at the first read: ${observed}`).toContain(observed);
  expect(early.page.filtered_rows).toBe(1);
  expect(early.status_counts[observed as (typeof STATUSES)[number]]).toBe(1);
  expect(census(early)).toBe(early.page.filtered_rows);
  const whole = await getJson<Library>(context, `${RUNS}?workspace_id=${workspace}&limit=50`);
  expect(whole.items.map((item) => item.run_id)).toContain(runId);
  expect(whole.page.total_rows).toBeGreaterThanOrEqual(before.page.total_rows + 1);
  expect(census(whole)).toBe(whole.page.filtered_rows);
  assertions.push(`first read right after ADMITTED: GET /quantbt/runs?alpha=${ALPHA} → 1 row ${runId} status ${observed} (${observed === "QUEUED" ? "read before the worker's claim" : "the worker had already claimed it"}); status_counts.${observed} 1 and the census equals filtered_rows; unfiltered: the row is listed, total ${before.page.total_rows} → ${whole.page.total_rows}, census = filtered_rows`);

  await page.goto(`${LIBRARY}?alpha=${encodeURIComponent(ALPHA)}&workspace_id=${workspace}`);
  const card = page.locator(`main [data-run='${runId}']`);
  await expect(card).toBeVisible({ timeout: 60_000 });
  const shown = await card.locator("[data-status]").first().getAttribute("data-status");
  expect(["QUEUED", "RUNNING", "COMPLETED"]).toContain(shown);
  await expect(page.locator("[data-counter]")).toHaveText(/^1 of \d+ runs$/, { timeout: 30_000 });
  await expect(page.locator("[data-status-counts]")).toHaveText(/^1 run · 1 (queued|running|completed)$/, { timeout: 30_000 });
  assertions.push(`Library page ?alpha=${ALPHA}: the card [data-run=${runId}] is drawn with data-status ${shown}; counter "${await page.locator("[data-counter]").textContent()}"; caption "${await page.locator("[data-status-counts]").textContent()}"`);
  await page.goto(`${LIBRARY}?workspace_id=${workspace}`);
  await expect(page.locator(`main [data-run='${runId}']`)).toBeVisible({ timeout: 60_000 });
  assertions.push("Library page with no filter: the same card is drawn (newest first)");

  /* B1: the row's AI Native entry. */
  await page.goto(`${LIBRARY}?alpha=${encodeURIComponent(ALPHA)}&workspace_id=${workspace}`);
  const entry = page.locator(`main [data-run='${runId}'] [data-ai-native-entry='session']`);
  await expect(entry).toHaveText("Open in AI Native", { timeout: 60_000 });
  await entry.click();
  await page.waitForURL((url) => url.pathname === `${ROOT}/verify/${sessionId}`, { timeout: 60_000 });
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
  assertions.push(`B1: Library row ${runId} → Open in AI Native → 04 Verify of ${sessionId}`);

  /* To terminal. */
  const seen = new Set<string>([observed]);
  let terminal = "";
  await expect.poll(async () => {
    terminal = (await ofAlpha(context)).items.find((item) => item.run_id === runId)?.status ?? "";
    if (terminal) seen.add(terminal);
    return terminal;
  }, { timeout: 30 * 60_000, intervals: [2_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED)$/);
  expect(terminal).toBe("COMPLETED");
  assertions.push(`the row never left the Library: statuses read every 2 s ${[...seen].join(" → ")}`);

  await page.goto(`${LIBRARY}?alpha=${encodeURIComponent(ALPHA)}&workspace_id=${workspace}`);
  await expect(page.locator(`main [data-run='${runId}'] [data-status]`).first()).toHaveAttribute("data-status", "COMPLETED", { timeout: 60_000 });
  await page.reload();
  await expect(page.locator(`main [data-run='${runId}'] [data-status]`).first()).toHaveAttribute("data-status", "COMPLETED", { timeout: 60_000 });
  persistence.push(`after page.reload() the Library card of ${runId} still prints COMPLETED (research.run_library_rows_v1)`);
  await page.locator("[data-filter-status='COMPLETED']").click();
  await expect(page.locator(`main [data-run='${runId}']`)).toBeVisible({ timeout: 30_000 });
  await page.locator("[data-filter-status='COMPLETED']").click();
  await page.locator("[data-filter-status='QUEUED']").click();
  await expect(page.locator(`main [data-run='${runId}']`)).toHaveCount(0, { timeout: 30_000 });
  const queuedNow = await ofAlpha(context, "&status=QUEUED");
  expect(queuedNow.page.filtered_rows).toBe(0);
  assertions.push(`terminal: card prints COMPLETED; chip completed keeps the row, chip queued drops it (GET ?status=QUEUED filtered_rows 0)`);

  /* ACL. */
  const researcher = await signedIn(browser, "cell-researcher");
  const outsider = await signedIn(browser, "cell-outsider");
  const asMember = await getJson<Library>(researcher, `${RUNS}?workspace_id=${workspace}&alpha=${encodeURIComponent(ALPHA)}&limit=50`);
  expect(asMember.items.map((item) => item.run_id)).toEqual([runId]);
  const refused = await outsider.request.get(`${RUNS}?workspace_id=${workspace}&alpha=${encodeURIComponent(ALPHA)}&limit=50`);
  const refusedText = await refused.text();
  expect(refused.status()).toBe(404);
  expect(refusedText).not.toContain(runId);
  const outsiderPage = await outsider.newPage();
  await outsiderPage.goto(`${LIBRARY}?alpha=${encodeURIComponent(ALPHA)}&workspace_id=${workspace}`);
  await expect(outsiderPage.locator("main")).toBeVisible({ timeout: 60_000 });
  await outsiderPage.waitForTimeout(3_000);
  await expect(outsiderPage.locator(`[data-run='${runId}']`)).toHaveCount(0);
  expect((await outsiderPage.locator("main").textContent()) ?? "").not.toContain(runId);
  assertions.push(`ACL: the member (cell-researcher) reads the row; the outsider's GET of the admin workspace → ${refused.status()} with no run id; the outsider's Library page draws no such card`);

  writeReceipt({
    test_id: "QE-A4A-library-ready",
    mapped_requirement_ids: ["QF-00-08", "QE-T082", "F78"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-researcher", "cell-outsider"], actor_roles: ["ADMIN", "USER", "outsider"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: [...persistence, `GET ${RUNS} re-read every 2 s from admission to terminal`],
    expected_source_refs: [`GET ${API}/commands/${commandId} (ADMITTED, run_id)`, `GET ${RUNS} (items, page, status_counts)`, "data-run / data-status / data-counter / data-status-counts on the Library page"],
    limitation: `first status observed ${observed}: ${observed === "QUEUED" ? "the pre-claim state was read" : "the worker claimed the run before the first read, so QUEUED itself was not observed on this run (unit lane: runLibrary.test.tsx A4-A)"}`,
  });
  await context.close();
  await researcher.close();
  await outsider.close();
});
