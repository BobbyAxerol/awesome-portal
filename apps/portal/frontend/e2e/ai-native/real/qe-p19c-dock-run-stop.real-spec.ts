/**
 * S12-P19 · p19c · screen 04 on the cell, one probe (A2 §9.6). Lane BROWSER_QUANTBT_REAL.
 *  - QF-04-05 the dock's Run with QuantBT is the same experiments.approve as Approve & run.
 *  - QF-04-25 Stop agent ends the agent turn and leaves the admitted run to its authority.
 *  - QF-04-21 the links out of 04: Read past evidence, Review setup; `open ›` is its own test
 *    (VerifyProbe reads the first navigation row, not the run's), fixed in the p19c sandbox, so that test writes a FAIL receipt until the cell is rebuilt.
 *    `Open Run Library` is drawn only for an OUTCOME_UNKNOWN command whose lookup is unavailable, which needs a fault this pass may not cause.
 * Setup through the API (not under test): the registered source, the probe experiment, its context pins.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.24.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19c-dock-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C dock ${NONCE} · minimal valid imported alpha`);
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* Long enough to be active while the agent is stopped, short enough to end on its own (the same windows as qe-w3-verify-controls WL). */
const WINDOWS = { is: { start: "2026-02-01T00:00:00Z", end_exclusive: "2026-03-15T00:00:00Z" }, oos: { start: "2026-03-15T00:00:00Z", end_exclusive: "2026-04-01T00:00:00Z" }, holdout: { start: "2026-04-01T00:00:00Z", end_exclusive: "2026-04-08T00:00:00Z" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

test.describe.configure({ mode: "serial" });
test.setTimeout(30 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let shared: { sessionId: string; runId: string; final: string } | null = null;

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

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

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

async function effectiveStatus(context: BrowserContext, runId: string): Promise<string> {
  const progress = await getJson(context, `/api/v1/research/runs/${runId}/progress`);
  return (progress.current?.effective_status ?? progress.run?.status ?? "") as string;
}

test("QE-P19C-dock-run-stop: dock Run with QuantBT approves once as Approve & run; Stop agent leaves the admitted run running to its end; Review setup and Read past evidence open what they name", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];
  const runs: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await send(page, `QE-P19C ${NONCE}: a probe on the dock.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const taskAxis = async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task as string;
  await expect.poll(taskAxis, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  /* Setup (API, not under test). */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19c-dock-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19c-dock-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h, data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p19c-dock-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h, data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p19c-dock-reg-${NONCE}` } })).json();
  const version = registration.alpha_version_id as string;
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-P19C ${NONCE} dock probe`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: version, digest: validation.source_digest }, data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p19c-dock-probe-${NONCE}` } })).json();
  const experimentId = probe.experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "DRAFT", ref: made.draft_id }] });
  assertions.push(`setup (API, not under test): ${ALPHA_ID} ${version}, probe ${experimentId}`);

  /* QF-04-05 · the dock's control, next to the header's, one approval. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const header = page.locator("[data-header-cta] button").first();
  await expect(header).toHaveText("Approve & run", { timeout: 60_000 });
  await expect(header).toBeEnabled({ timeout: 30_000 });
  const plan = await getJson(context, `${API}/plans/${(await getJson(context, `${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id}`);
  const dock = page.locator("[data-dock-run] button");
  await expect(dock).toHaveText("Run with QuantBT");
  await expect(dock).toBeEnabled();
  expect(await dock.getAttribute("title")).toContain("the same approval as Approve & run");
  expect(await page.locator("[data-dock-run]").getAttribute("data-action-id")).toBe("experiments.approve");
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 180_000 });
  await dock.click();
  const response = await approved;
  const request = response.request().postDataJSON();
  const answer = await response.json();
  expect(response.status(), JSON.stringify(answer).slice(0, 300)).toBe(202);
  expect(request.plan_revision_id).toBe(plan.plan_revision_id);
  expect(request.execution_manifest_digest).toBe(plan.execution_manifest_digest);
  expect(request.node_ids).toEqual(plan.nodes.map((node: { node_id: string }) => node.node_id));
  expect(request.consent).toEqual({ execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false });
  await expect(page.locator("[data-dock-run] button")).toBeDisabled({ timeout: 30_000 });
  await expect(header).toBeDisabled({ timeout: 30_000 }); // the label stays; its reason says the approval is taken
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  const runId = (await runCell.textContent())!.trim();
  runs.push(runId);
  const afterDock = await getJson(context, `${API}/experiments/${experimentId}`);
  expect(afterDock.approvals).toHaveLength(1);
  expect(afterDock.approvals[0].plan_revision_id).toBe(plan.plan_revision_id);
  assertions.push(`dock Run with QuantBT → POST approvals 202 with the plan's revision ${plan.plan_revision_id}, digest, nodes and the consent of Approve & run; one approval ${afterDock.approvals[0].approval_id}; header and dock are both disabled after it; ${runId} admitted`);

  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 });
  await expect(page.locator("[data-dock-run] button")).toBeDisabled();
  await expect(page.locator("[data-header-cta] button").first()).toBeDisabled();
  expect((await getJson(context, `${API}/experiments/${experimentId}`)).approvals).toHaveLength(1);
  persistence.push(`page.reload() after the dock approval: 04 binds ${runId}, dock and header stay closed; GET experiments/{id}: one approval`);

  /* QF-04-25 · a live agent turn, stopped from the card's Stop agent while the run is active. */
  const before = await effectiveStatus(context, runId);
  expect(TERMINAL.has(before), `run ${runId} already ${before}`).toBe(false);
  await send(page, "scenario:long_stream");
  await expect.poll(taskAxis, { timeout: 60_000, intervals: [500] }).toBe("RUNNING");
  await page.getByRole("tab", { name: "Conversation" }).click();
  const stop = page.locator("[data-verify-card='experiment'] [data-stop-agent]");
  await expect(stop).toBeEnabled({ timeout: 30_000 });
  expect(await stop.getAttribute("title")).toBe("stops the agent reply — does not cancel the run");
  const control = page.waitForResponse((r) => r.request().method() === "POST" && /\/tasks\/[^/]+\/control$/.test(new URL(r.url()).pathname), { timeout: 30_000 });
  await stop.click();
  const controlAnswer = await control;
  expect(controlAnswer.status(), await controlAnswer.text()).toBe(200);
  expect(controlAnswer.request().postDataJSON().control).toBe("STOP");
  await expect.poll(taskAxis, { timeout: 60_000, intervals: [500] }).toBe("STOPPED");
  const after = await effectiveStatus(context, runId);
  expect(TERMINAL.has(after), `run ${runId} ${after} right after Stop agent`).toBe(false);
  expect(network.entries.filter((entry) => entry.method === "POST" && /cancel/.test(entry.path))).toHaveLength(0);
  assertions.push(`while ${runId} was ${before}: scenario:long_stream → task RUNNING; Stop agent on the card → POST tasks/{id}/control STOP 200 → task STOPPED; the run reads ${after}; no cancel request went out`);

  await expect.poll(async () => effectiveStatus(context, runId), { timeout: 20 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED)$/);
  const final = await effectiveStatus(context, runId);
  expect(final).toBe("COMPLETED");
  assertions.push(`${runId} ended ${final} on its own, on the research authority, after the agent stopped`);

  /* QF-04-21 · the links. */
  const offered = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as { action_id: string; target_ref: string | null; enabled: boolean; navigation_target?: { target_key: string } | null }[];
  const row = offered.find((item) => item.action_id === "navigation.resolve" && item.target_ref === runId);
  expect(row?.navigation_target?.target_key).toBe("run_progress");
  expect(row?.enabled).toBe(true);
  shared = { sessionId, runId, final };
  await expect(page.getByRole("button", { name: "Open Run Library" })).toHaveCount(0);
  assertions.push(`the snapshot offers navigation.resolve → run_progress on ${runId}, enabled (the row open › needs; the click is QE-P19C-open-progress); Open Run Library is not drawn on a settled run`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).click();
  const review = page.locator("[data-verify-card='experiment'] [data-review-setup]");
  await expect(review).toBeEnabled({ timeout: 60_000 });
  await review.click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new/, { timeout: 30_000 });
  const url = new URL(page.url());
  expect(url.searchParams.get("alpha")).toBe(ALPHA_ID);
  expect(url.searchParams.get("av")).toBe(version);
  await expect(page.locator("[data-screen='new-run']")).toContainText(ALPHA_ID, { timeout: 60_000 });
  assertions.push(`Review setup → New Run ?alpha=${ALPHA_ID}&av=${version}; the screen shows ${ALPHA_ID}; "binding not carried" is gone`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).click();
  await page.locator("[data-verify-card='experiment']").getByRole("button", { name: "Read past evidence" }).click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  assertions.push(`Read past evidence → 05 on session ${sessionId}`);

  const submits = network.entries.filter((entry) => entry.method === "POST" && /\/research\/runs(\/[^/]*)?$/.test(entry.path));
  expect(submits).toHaveLength(0);
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`);
  expect((library.items as { run_id: string }[]).filter((item) => item.run_id === runId)).toHaveLength(1);
  expect((library.items as { run_id: string }[])).toHaveLength(1);
  persistence.push(`Run Library lists one run of ${ALPHA_ID}: ${runId}`);

  writeReceipt({
    test_id: "QE-P19C-dock-run-stop",
    mapped_requirement_ids: ["QF-04-05", "QF-04-25", "QF-04-21"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: runs, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET plans/{id}", "POST experiments/{id}/approvals request and answer", "GET experiments/{id} (approvals)", "GET sessions/{id}/snapshot (axes.task)", "GET /research/runs/{id}/progress", "GET /quantbt/runs?alpha= (Run Library)"],
    limitation: "setup through the API: registered source, probe, pins. Open Run Library is not on screen here: it is drawn only for OUTCOME_UNKNOWN with the lookup unavailable, which needs a fault. open › is QE-P19C-open-progress",
  });
});

/**
 * `open ›` for the run of the test above.
 * with the words the screen showed; on a cell rebuilt with the p19c fix it opens Run Progress.
 */
test("QE-P19C-open-progress: open › on 04 opens Run Progress of the admitted run", async () => {
  expect(shared, "the test above settled a run").not.toBeNull();
  const { sessionId, runId, final } = shared!;
  const assertions: string[] = [];
  const persistence: string[] = [];
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 });
  const open = page.getByRole("button", { name: "open ›" });
  await expect(open).toBeVisible({ timeout: 30_000 });
  await expect(open, "the snapshot offers run_progress on this run, the button must open it").toBeEnabled({ timeout: 15_000 });
  await open.click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/progress`), { timeout: 30_000 });
  await expect(page.locator("[data-status-pill]").first()).toHaveAttribute("data-status-pill", final, { timeout: 60_000 });
  await page.reload();
  await expect(page.locator("[data-status-pill]").first()).toHaveAttribute("data-status-pill", final, { timeout: 60_000 });
  assertions.push(`open › → /research/quantbt/runs/${runId}/progress, pill ${final} (the research progress read), also after a reload`);
  persistence.push(`page.reload() on Run Progress reads ${final} of ${runId} from the research authority`);
  writeReceipt({
    test_id: "QE-P19C-open-progress",
    mapped_requirement_ids: ["QF-04-21"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId], persistence_assertion_refs: persistence,
    expected_source_refs: ["GET sessions/{id}/snapshot (navigation.resolve → run_progress)", "GET /research/runs/{id}/progress"],
    limitation: "the run is the one of the test above",
  });
});
