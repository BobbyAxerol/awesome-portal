/**
 * The controls of 05 Read Results that open another screen (S12-P20). Lane BROWSER_QUANTBT_REAL: a real run's evidence is read; the third test makes one run and cancels it where cancel lives.
 *
 *  QF-05-21 · Results toolbar `Check` → 03, `Update chart` and `Review changes` → 02, each enabled exactly when its session action row is (A4-B, F63); `Snapshot` is
 *             gone. The chart half of the row (brush, legend) needs bars (R5): the chart is absent.
 *  QF-05-22 · `Analyze this`, `Find counterexamples` (Actions) → 02, `Keep this, try another direction` (Actions) → 06, `Run with QuantBT` (toolbar) → 04 when its
 *             `experiments.approve` row is enabled, else disabled with that row's reason (A4-B, F63).
 *  QF-05-20 · cancel run lives on Run Progress: with no run pinned `Open Run Progress` says so; with an active run pinned it opens that run's Run Progress, 05 cancels nothing, and the
 *             person's cancel there ends the run.
 *
 * Setup through the API (not under test): the pins, the probe experiment of the third test. Its Approve & run is the person's on 04.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";
import { actionRows, expectToolsMatchRows } from "./dockTools"; // A4-B (F63)

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* Long windows, as QF-04-15: the run stays active long enough to reach Run Progress. */
const WINDOWS = { is: { start: "2025-01-01T00:00:00Z", end_exclusive: "2025-10-01T00:00:00Z" }, oos: { start: "2025-10-01T00:00:00Z", end_exclusive: "2026-03-01T00:00:00Z" }, holdout: { start: "2026-03-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[] }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function completedRun(context: BrowserContext): Promise<{ runId: string; alphaId: string }> {
  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = items.find((item) => /^qe-(?!p20b)/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED run with an alpha").toBeTruthy();
  return { runId: run!.run_id, alphaId: run!.binding!.alpha_id! };
}

async function open05(page: Page, sessionId: string) {
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
}

async function openActions(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const list = page.getByRole("group", { name: "Actions list" });
  await expect(list).toBeVisible();
  return list;
}

test("QE-P20A-read-dock: Check, Update chart and Review changes open their screens on the session; Snapshot is gone; with no bars the chart, its brush and legend are absent", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { runId, alphaId } = await completedRun(context);
  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: the results toolbar.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId}`);
  const tools = page.getByRole("group", { name: "Results toolbar" });
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;

  await open05(page, sessionId);
  await expect(tools).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Snapshot" })).toHaveCount(0);
  assertions.push("05 draws the Results toolbar and no Snapshot button anywhere");
  await expect(page.locator("[data-chart-status]")).toContainText("chart UNBOUND · no bars read");
  await expect(page.locator("[data-read-chart]")).toHaveCount(0);
  assertions.push(`no market context: the chart status reads "chart UNBOUND · no bars read", no chart is drawn, so no brush and no legend exist to drive (R5)`);

  /* A4-B (QA-04, F63): each tool follows its session action row; only an enabled one is clicked. */
  await open05(page, sessionId);
  const read = await expectToolsMatchRows(page, tools, await actionRows(context, API, sessionId), "05 toolbar", ["Check", "Update chart", "Review changes"]);
  assertions.push(...read.lines);
  for (const [label, url, screen] of [
    ["Check", new RegExp(`/refine/${sessionId}$`), "03 Refine Candidate"],
    ["Update chart", new RegExp(`/write/${sessionId}$`), "02 Write Indicator"],
    ["Review changes", new RegExp(`/write/${sessionId}$`), "02 Write Indicator"],
  ] as const) {
    if (!read.states[label]!.enabled) continue;
    await open05(page, sessionId);
    const button = tools.getByRole("button", { name: label, exact: true });
    await expect(button).toBeEnabled({ timeout: 60_000 });
    await button.click();
    await page.waitForURL(url, { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`${label} → ${screen} on the session`);
  }
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the toolbar only navigates").toBe(writesBefore);
  await page.reload();
  await expect(page.locator("[data-screen]").first()).toBeVisible({ timeout: 60_000 });
  const pins = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as Ref[];
  expect(pins).toEqual(expect.arrayContaining([{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }]));
  assertions.push("no write sent by the three controls; a reload stays on the session; GET snapshot still pins the run and the alpha");

  writeReceipt({ test_id: "QE-P20A-read-dock", mapped_requirement_ids: ["QF-05-21"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on the last landing; GET snapshot pins after the walk"],
    expected_source_refs: ["GET sessions/{id}/snapshot context.pinned_refs"],
    blocked_by: "R5 · the row's chart brush and legend live in the chart, which needs readable bars",
    limitation: "brush and legend are not proven: only their absence with the typed chart status; pins through the API; navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});

test("QE-P20A-read-nav: Analyze this, Find counterexamples, Keep this and Run with QuantBT each open their screen on the session and write nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { runId, alphaId } = await completedRun(context);
  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: 05 navigation.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId}`);
  const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;

  for (const [label, url, screen] of [
    ["Analyze this", new RegExp(`/write/${sessionId}$`), "02 Write Indicator"],
    ["Find counterexamples", new RegExp(`/write/${sessionId}$`), "02 Write Indicator"],
    ["Keep this, try another direction", new RegExp(`/next/${sessionId}$`), "06 Next Version"],
  ] as const) {
    await open05(page, sessionId);
    const list = await openActions(page);
    const row = list.getByRole("button", { name: label });
    await expect(row).toBeEnabled({ timeout: 30_000 });
    await row.click();
    await page.waitForURL(url, { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`Actions › ${label} → ${screen} on the session`);
  }
  await open05(page, sessionId);
  const toolbar = page.getByRole("group", { name: "Results toolbar" });
  /* A4-B (QA-04, F63): Run with QuantBT follows the session's experiments.approve row; with no plan it is disabled with that reason. */
  const runRead = await expectToolsMatchRows(page, toolbar, await actionRows(context, API, sessionId), "05 toolbar", ["Run with QuantBT"]);
  assertions.push(...runRead.lines);
  if (runRead.states["Run with QuantBT"]!.enabled) {
    await toolbar.getByRole("button", { name: "Run with QuantBT", exact: true }).click();
    await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
    await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 30_000 });
    assertions.push("Results toolbar › Run with QuantBT → 04 Verify with QuantBT on the session");
  }

  await page.reload();
  await expect(page.locator("[data-screen]").first()).toBeVisible({ timeout: 60_000 });
  const after = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the four only navigate").toBe(writesBefore);
  expect(after.context.revision).toBe(before.context.revision);
  expect(after.axes.plan).toEqual(before.axes.plan);
  assertions.push(`no write sent; a reload stays on the session's last landing; GET snapshot context revision ${after.context.revision} and plan axis unchanged`);

  writeReceipt({ test_id: "QE-P20A-read-nav", mapped_requirement_ids: ["QF-05-22"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on the last landing; GET snapshot before and after the walk"],
    expected_source_refs: ["GET sessions/{id}/snapshot (context revision, plan axis)"],
    limitation: "navigation.resolve is the browser's dispatcher: it sends no request and the snapshot publishes no row for these targets on this session, so the receipt proves the landing, not a server gate; pins through the API" });
  await context.close();
});

test("QE-P20A-read-cancel-home: Open Run Progress says where cancel lives; with an active run pinned it opens that run, 05 cancels nothing, and cancel on Run Progress ends the run", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* No run pinned. */
  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: where cancel lives.`);
  await open05(page, sessionId);
  await page.getByRole("tab", { name: "Activity" }).click();
  const absent = page.getByRole("button", { name: "Open Run Progress" });
  await expect(absent).toBeDisabled({ timeout: 60_000 });
  const reasonId = await absent.getAttribute("aria-describedby");
  expect(reasonId, "a disabled control names its reason").toBeTruthy();
  const reason = ((await page.locator(`[id="${reasonId}"]`).textContent()) ?? "").trim();
  expect(reason).toContain("cancel run lives on Run Progress");
  assertions.push(`no run pinned: Open Run Progress disabled, "${reason}"`);

  /* Setup (API, not under test): a long probe on a version the cell already holds. */
  const sources = await getJson<{ registered: { entries: { alpha_id: string; alpha_version_id: string; source_digest: string; run_admission?: { may_create_run: boolean } }[] } }>(context, `${API}/authoring/sources`);
  const version = sources.registered.entries.find((entry) => /^qe-(?!p20b)/.test(entry.alpha_id) && entry.run_admission?.may_create_run);
  expect(version, "a registered version that may run").toBeTruthy();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: await headers(context), data: { session_id: sessionId, question: `QE-P20A ${NONCE}: a long probe`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: version!.alpha_id, alpha_version_id: version!.alpha_version_id, digest: version!.source_digest.startsWith("sha256:") ? version!.source_digest : `sha256:${version!.source_digest}` },
      data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p20a-probe-${NONCE}` } })).json();
  expect(probe.experiment?.experiment_id, JSON.stringify(probe).slice(0, 300)).toBeTruthy();
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }, { ref_kind: "ALPHA", ref: version!.alpha_id }] });
  assertions.push(`setup (API, not under test): probe ${probe.experiment.experiment_id} of ${version!.alpha_version_id} over 2025-01 → 2026-08; pins`);

  /* Pacing is per actor: wait until no run of cell-admin is active, or the approval's dispatch waits for it. */
  await expect.poll(async () => {
    const rows = (await getJson<{ items: { status?: string; state?: string }[] }>(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=20`)).items;
    return rows.filter((item) => !TERMINAL.has((item.status ?? item.state ?? "").toUpperCase())).length;
  }, { timeout: 15 * 60_000, intervals: [5_000] }).toBe(0);

  /* The person approves on 04. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  const runId = (await runCell.textContent())!.trim();
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }] });
  assertions.push(`Approve & run on 04 → ${runId}; setup (API): RUN pinned`);

  const progress = async () => { const body = await getJson(context, `/api/v1/research/runs/${runId}/progress`); return (body.current?.effective_status ?? body.run?.status ?? "") as string; };

  /* 05 opens it; nothing is cancelled from 05. */
  await open05(page, sessionId);
  await page.getByRole("tab", { name: "Activity" }).click();
  const open = page.locator("[data-open-run-progress]");
  await expect(open).toBeEnabled({ timeout: 60_000 });
  await expect(open).toHaveAttribute("title", "opens Run Progress of the pinned run · cancel run lives there · nothing is cancelled from 05");
  const statusBefore = await progress();
  expect(TERMINAL.has(statusBefore), `run ${runId} already ${statusBefore}`).toBe(false);
  await open.click();
  await page.waitForURL((url) => url.pathname === `/research/quantbt/runs/${runId}/progress`, { timeout: 30_000 });
  await expect(page.locator("[data-screen='run-progress']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-screen='run-progress']")).toContainText(runId.slice(0, 13));
  const cancels = () => network.entries.filter((entry) => entry.method === "POST" && /cancel/.test(entry.path));
  expect(cancels(), "05 cancels nothing").toEqual([]);
  assertions.push(`Activity › Open Run Progress with ${runId} pinned (${statusBefore}) → its Run Progress (the address names the run, the header its short id); no cancel request sent from 05`);

  /* Cancel lives here. */
  const trigger = page.locator("[data-action='cancel']");
  await expect(trigger).toBeVisible({ timeout: 60_000 });
  await trigger.click();
  const overlay = page.getByRole("alertdialog");
  await expect(overlay).toContainText(`Cancel ${runId}?`);
  const cancelled = page.waitForResponse((r) => r.request().method() === "POST" && /cancel/.test(new URL(r.url()).pathname), { timeout: 60_000 });
  await overlay.locator("[data-action='cancel-confirm']").click();
  const answer = await cancelled;
  expect(answer.status(), await answer.text()).toBeLessThan(300);
  await expect.poll(progress, { timeout: 300_000, intervals: [3_000] }).toBe("CANCELLED");
  await page.reload();
  await expect(page.locator("[data-screen='run-progress']")).toContainText(/cancelled/i, { timeout: 60_000 });
  assertions.push(`cancel run on Run Progress → POST ${new URL(answer.url()).pathname} ${answer.status()}; GET progress CANCELLED; the screen says so after page.reload()`);

  writeReceipt({ test_id: "QE-P20A-read-cancel-home", mapped_requirement_ids: ["QF-05-20"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on Run Progress; GET /research/runs/{id}/progress before the click on 05 and after the cancel"],
    expected_source_refs: ["GET /research/runs/{id}/progress", "the POST cancel response"],
    limitation: "BY_DESIGN per DX-P4A-21: 05 has no cancel of its own; probe and pins through the API; the version was already on the cell, picked from GET authoring/sources" });
  await context.close();
});
