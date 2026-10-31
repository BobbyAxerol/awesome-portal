/**
 * The actions of 01 on the cell (S12-P19): the three ways to a draft and the brief's two (QF-01-07), Import from 01 (QF-01-08), Quick QuantBT probe (QF-01-10), Test this claim
 * (QF-01-11), Find counterexamples (QF-01-12) and the evidence card's link (QF-SH-38). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER; every action is the person's click.
 *
 * Setup through the API (not under test): the registered version and the first experiment Quick QuantBT probe reads its source from.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
const pathOf = (url: string) => new URL(url).pathname;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

async function settled(context: BrowserContext, sessionId: string, state = /^(IDLE|COMPLETED|FAILED|STOPPED)$/) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 120_000, intervals: [500] }).toMatch(state);
}

async function send(page: Page, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

async function openSession(page: Page, context: BrowserContext, text: string, state?: RegExp): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId, state);
  return sessionId;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await snapshotOf(context, sessionId);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function activityItems(context: BrowserContext, sessionId: string) {
  return (await getJson(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items as { sequence: number; type: string; task_id: string | null; payload: Record<string, any> }[];
}

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const VERSION = `1.19.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19a-${NONCE}`;
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19A ${NONCE} · minimal valid imported alpha`);
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };

const actions = async (page: Page) => {
  const popover = page.locator("[data-actions-popover]");
  if ((await popover.count()) === 0) await page.getByRole("button", { name: "Actions", exact: true }).click();
  await expect(popover).toBeVisible();
  return popover;
};
const reasonOf = async (page: Page, button: ReturnType<Page["getByRole"]>) => {
  const id = await button.getAttribute("aria-describedby");
  expect(id, "a disabled row names its reason").toBeTruthy();
  return ((await page.locator(`[id="${id}"]`).textContent()) ?? "").trim();
};

test("QE-P19A-draft-entries: template, blank, open existing, Use template and Start blank open 02 on the session, cold or bound, and create nothing on 01", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const dockSource = () => page.getByRole("tablist", { name: "Dock" }).getByRole("tab", { name: "Source", exact: true }).click();
  const draftWrites = () => network.entries.filter((entry) => entry.method === "POST" && /\/ai-native\/drafts$/.test(entry.path)).length;
  const brief = page.locator("[data-brief-card]");
  const CONTROLS = [
    { name: "Start from template · SMA regime", where: () => page.locator("#an-dock-panel") },
    { name: "Blank file", where: () => page.locator("#an-dock-panel") },
    { name: "Open existing alpha", where: () => page.locator("#an-dock-panel") },
    { name: "Use template", where: () => brief },
    { name: "Start blank", where: () => brief },
  ];

  /* Cold: each opens the cold 02. */
  for (const control of CONTROLS) {
    await page.goto(`${ROOT}/start`);
    await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
    await dockSource();
    await control.where().getByRole("button", { name: control.name, exact: true }).click();
    await page.waitForURL(new RegExp(`${ROOT}/write$`), { timeout: 30_000 });
    await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  }
  expect(draftWrites()).toBe(0);
  assertions.push(`no session: ${CONTROLS.map((control) => control.name).join(", ")} each open the cold 02; no POST drafts`);

  /* Bound: each opens 02 on the session. */
  const sessionId = await openSession(page, context, `QE-P19A entries ${NONCE}: a session.`);
  for (const control of CONTROLS) {
    await page.goto(`${ROOT}/s/${sessionId}`);
    await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
    await dockSource();
    await expect(control.where().getByRole("button", { name: control.name, exact: true })).toBeEnabled({ timeout: 30_000 });
    await control.where().getByRole("button", { name: control.name, exact: true }).click();
    await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
    await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("main")).toContainText("a session.", { timeout: 60_000 });
  }
  expect(draftWrites()).toBe(0);
  const drafts = await getJson(context, `${API}/drafts?session_id=${sessionId}`);
  expect(drafts.items ?? []).toEqual([]);
  const snapshot = await snapshotOf(context, sessionId);
  expect(snapshot.axes.draft_validation).toBe("NOT_CHECKED");
  expect((snapshot.context.pinned_refs as Ref[]).filter((ref) => ref.ref_kind === "DRAFT")).toEqual([]);
  assertions.push(`session ${sessionId}: each opens /write/{session}; GET /drafts?session_id lists none, snapshot no DRAFT pin: nothing is created on 01`);

  /* What the person finds on 02: the create is its own, server-gated step there. */
  const main = page.locator("main");
  for (const name of ["Blank study", "Start from template", "Pick a source", "Import source"]) await expect(main.getByRole("button", { name, exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  expect(pathOf(page.url())).toBe(`${ROOT}/write/${sessionId}`);
  assertions.push("on 02: Blank study, Start from template, Pick a source and Import source are offered; the template picked on 01 is not carried, the person picks again; after page.reload() the same screen and session");

  writeReceipt({
    test_id: "QE-P19A-draft-entries", mapped_requirement_ids: ["QF-01-07"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on 02", "GET /drafts?session_id (none)", "GET /sessions/{id}/snapshot (no DRAFT pin)"],
    expected_source_refs: ["GET /drafts?session_id", "GET /sessions/{id}/snapshot"],
    limitation: "the controls navigate (matrix: NAV ai_native_write, no draft on 01); which control was pressed is not carried to 02; the draft create is QF-02-15 / QF-02-19",
  });
  await context.close();
});

test("QE-P19A-import: Import from 01 goes through the source picker to Alpha Import, cold and in a session, and changes nothing on the session", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const picker = page.getByRole("dialog", { name: "Indicators, helpers and alphas" });

  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await page.locator("[data-chart-toolbar]").getByRole("button", { name: "Alphas" }).click();
  await picker.getByRole("button", { name: "Open Alpha Import" }).click();
  await page.waitForURL(/\/alpha-import$/, { timeout: 30_000 });
  const importPath = pathOf(page.url());
  assertions.push(`no session: toolbar Alphas → picker → Open Alpha Import → ${importPath}`);

  const sessionId = await openSession(page, context, `QE-P19A import ${NONCE}: a session.`);
  const before = await snapshotOf(context, sessionId);
  await page.locator("[data-library-open^='Switch source']").click();
  const reads: string[] = [];
  page.on("response", (r) => { if (r.request().method() === "GET" && pathOf(r.url()).startsWith("/api/") && !pathOf(r.url()).includes("/ai-native/")) reads.push(`${pathOf(r.url())} ${r.status()}`); });
  await picker.getByRole("button", { name: "Open Alpha Import" }).click();
  await page.waitForURL(new RegExp(`${importPath}$`), { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 60_000 });
  const title = (await page.getByRole("heading", { level: 1 }).first().textContent())?.trim();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText(title ?? "", { timeout: 60_000 });
  expect(pathOf(page.url())).toBe(importPath);
  const after = await snapshotOf(context, sessionId);
  expect(after.context.revision).toBe(before.context.revision);
  expect(after.context.pinned_refs).toEqual(before.context.pinned_refs);
  assertions.push(`session ${sessionId}: identity bar → picker → Open Alpha Import → "${title}" on ${importPath}, also after page.reload(); reads there: ${[...new Set(reads)].slice(0, 6).join(", ") || "none"}; context revision ${before.context.revision} unchanged: nothing is carried`);

  writeReceipt({
    test_id: "QE-P19A-import", mapped_requirement_ids: ["QF-01-08"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on Alpha Import", "GET /sessions/{id}/snapshot revision and pins unchanged"],
    expected_source_refs: ["GET /sessions/{id}/snapshot"],
    limitation: "01 has no Import control of its own: the way is the source picker (matrix: NAV alpha_import); the import itself is QE-W1-cold-import from 02",
  });
  await context.close();
});

test("QE-P19A-test-claim: Test this claim is refused with its reason before a session and opens 02 on the session in one", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  let popover = await actions(page);
  const cold = popover.getByRole("button", { name: "Test this claim", exact: true });
  await expect(cold).toBeDisabled();
  const coldReason = await reasonOf(page, cold);
  expect(coldReason).toContain("no session yet · a claim comes from an analysis or a readout of a session");
  assertions.push(`no session: Test this claim disabled, "${coldReason}"`);

  const sessionId = await openSession(page, context, `QE-P19A claim ${NONCE}: a session.`);
  const row = (await snapshotOf(context, sessionId)).available_actions.find((item: { action_id: string }) => item.action_id === "experiments.prepare");
  expect(row.enabled).toBe(true);
  popover = await actions(page);
  const enabled = popover.getByRole("button", { name: "Test this claim", exact: true });
  await expect(enabled).toBeEnabled();
  await expect(enabled).toHaveAttribute("title", /opens 02 Write on this session/);
  const experimentsBefore = ((await getJson(context, `${API}/experiments?session_id=${sessionId}`)).items ?? []).length as number;
  await enabled.click();
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  expect(((await getJson(context, `${API}/experiments?session_id=${sessionId}`)).items ?? []).length).toBe(experimentsBefore);
  assertions.push(`session: server row experiments.prepare enabled → Test this claim enabled → 02 Write on ${sessionId}, also after page.reload(); experiments of the session ${experimentsBefore} → ${experimentsBefore}: the row routes, it prepares nothing on 01`);

  writeReceipt({
    test_id: "QE-P19A-test-claim", mapped_requirement_ids: ["QF-01-11"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on 02", "GET /experiments?session_id unchanged"],
    expected_source_refs: ["GET /sessions/{id}/snapshot experiments.prepare row", "GET /experiments?session_id"],
    limitation: "by design (DX-P4A-10) the row routes to 02; preparing from a claim on an analysis card is the 02 row. The row disabled by the server was not shown",
  });
  await context.close();
});

test("QE-P19A-quick-probe: with a registered version on the plan axis, Quick QuantBT probe prepares one experiment on that version and opens it on 04", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A probe ${NONCE}: a session.`);

  /* No registered version: the reason. */
  let popover = await actions(page);
  const probe = () => popover.getByRole("button", { name: "Quick QuantBT probe", exact: true });
  await expect(probe()).toBeDisabled();
  const reason = await reasonOf(page, probe());
  assertions.push(`no registered version on the plan axis: Quick QuantBT probe disabled, "${reason}"`);

  /* Setup (API, not under test): a registered version and a first experiment on it, so the plan axis names it. */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19a-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19a-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p19a-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p19a-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  const versionId = (await registration.json()).alpha_version_id as string;
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: versionId, digest: validation.source_digest };
  const firstExperiment = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-P19A first experiment",
    spec: { source, data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: {} }, idempotency_key: `p19a-exp-${NONCE}` } });
  expect(firstExperiment.status(), await firstExperiment.text()).toBeLessThan(300);
  const firstId = (await firstExperiment.json()).experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: firstId }] });
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.plan?.registered_source?.alpha_version_id ?? null, { timeout: 30_000 }).toBe(versionId);
  assertions.push(`setup (API, not under test): ${ALPHA_ID} registered as ${versionId}; experiment ${firstId} pinned; snapshot axes.plan.registered_source names it`);

  await page.reload();
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  popover = await actions(page);
  await expect(probe()).toBeEnabled({ timeout: 30_000 });
  await expect(probe()).toHaveAttribute("title", new RegExp(versionId));
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/experiments`);
  await probe().click();
  const response = await posted;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const body = response.request().postDataJSON();
  expect(body.session_id).toBe(sessionId);
  expect(body.spec.source).toEqual(source);
  const experimentId = (await response.json()).experiment.experiment_id as string;
  expect(experimentId).not.toBe(firstId);
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
  const read = await getJson(context, `${API}/experiments/${experimentId}`);
  const held = read.experiment ?? read;
  expect(held.session_id).toBe(sessionId);
  const planId = held.head_plan_revision_id as string;
  expect(planId).toMatch(/^pl_/);
  const firstPlan = (await getJson(context, `${API}/experiments/${firstId}`)).experiment.head_plan_revision_id as string;
  expect(planId).not.toBe(firstPlan);
  await expect(page.locator("[data-selected-work]")).toContainText(planId, { timeout: 60_000 });
  assertions.push(`Quick QuantBT probe → POST experiments ${response.status()} ${experimentId} on ${versionId} (the axis's source, verbatim) → 04 Verify of the session, whose header selects ${planId}, the head plan GET /experiments/${experimentId} names (the first experiment's is ${firstPlan})`);
  await page.reload();
  await expect(page.locator("[data-selected-work]")).toContainText(planId, { timeout: 60_000 });
  assertions.push("after page.reload(): 04 still selects that plan");

  const listed = ((await getJson(context, `${API}/experiments?session_id=${sessionId}`)).items as { experiment_id: string }[]).map((item) => item.experiment_id);
  expect(listed).toContain(experimentId);
  expect(listed.filter((id) => id !== firstId).length).toBe(1);
  assertions.push(`GET /experiments/${experimentId} answers for this session; the session lists ${listed.length} experiments: one click, one experiment; nothing ran`);

  writeReceipt({
    test_id: "QE-P19A-quick-probe", mapped_requirement_ids: ["QF-01-10"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["GET /experiments/{id}", "GET /experiments?session_id"],
    expected_source_refs: ["GET /sessions/{id}/snapshot axes.plan.registered_source", "POST /experiments answer"],
    limitation: "setup through the API: the registered version and the first experiment. The experiment waits on 04 for Check plan and approval; no run is made here",
  });
  await context.close();
});

test("QE-P19A-counterexamples: Find counterexamples stays disabled with the server's reason; a formula analysis does not enable it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  let popover = await actions(page);
  const row = () => popover.getByRole("button", { name: "Find counterexamples", exact: true });
  await expect(row()).toBeDisabled();
  assertions.push(`no session: "${await reasonOf(page, row())}"`);

  const sessionId = await openSession(page, context, `QE-P19A counter ${NONCE}: a session.`);
  const serverRow = async () => (await snapshotOf(context, sessionId)).available_actions.find((item: { action_id: string }) => item.action_id === "analysis.find_counterexamples");
  const first = await serverRow();
  expect(first.enabled).toBe(false);
  expect(first.reason_code).toBe("AI_NATIVE_REASON_NO_EPISODE_ANALYSIS");
  popover = await actions(page);
  await expect(row()).toBeDisabled();
  const reason = await reasonOf(page, row());
  expect(reason).toContain("no finished episode analysis yet · Analyze this runs on 02 Write");
  assertions.push(`session: snapshot row disabled ${first.reason_code}; the row reads "${reason}"`);

  /* A finished formula analysis has no predicate to negate. */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:analysis_formula");
  await expect(page.locator("main")).toContainText("The analysis request went through the allowance.", { timeout: 120_000 });
  await settled(context, sessionId);
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  const second = await serverRow();
  expect(second.enabled).toBe(false);
  popover = await actions(page);
  await expect(row()).toBeDisabled();
  assertions.push(`after scenario:analysis_formula on 02: snapshot row still disabled ${second.reason_code}; the row reads "${await reasonOf(page, row())}"`);

  writeReceipt({
    test_id: "QE-P19A-counterexamples", mapped_requirement_ids: ["QF-01-12"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["GET /sessions/{id}/snapshot after a page load of 01"],
    expected_source_refs: ["GET /sessions/{id}/snapshot analysis.find_counterexamples row"],
    limitation: "the positive scan needs a finished episode analysis on bars; the cell has no readable bars (R5), so the row never enables here",
    blocked_by: "R5 · no readable market bars",
  });
  await context.close();
});

test("QE-P19A-evidence-link: the evidence card of a pinned run draws what the agent read and Open evidence opens that run's Evidence Hub", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const picked = (library.items as { run_id: string; display_label?: string | null }[])[0]!;
  const runId = picked.run_id;
  const label = picked.display_label ?? null;

  const sessionId = await openSession(page, context, `QE-P19A evidence ${NONCE}: a session.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }] });
  await page.reload();
  await expect(page.locator("[data-choose-run]")).toContainText(`pinned: ${runId}`, { timeout: 60_000 });
  await send(page, "scenario:read_evidence");
  const card = page.locator(`[data-evidence-card='${runId}']`);
  await expect(card).toBeVisible({ timeout: 120_000 });
  await settled(context, sessionId);

  const events = await activityItems(context, sessionId);
  const tool = events.find((event) => event.type === "tool.call.completed" && event.payload.name === "research.read_evidence" && event.payload.card);
  expect(tool, "the tool result with its card in Activity").toBeTruthy();
  const held = tool!.payload.card as { run_id: string; source_kind: string; readiness: string; availability: { state: string }; data: { dataset_id: string | null; symbol: string | null; timeframe: string | null } };
  expect(held.run_id).toBe(runId);
  await expect(card).toHaveAttribute("data-source-kind", held.source_kind);
  await expect(card).toContainText(`readiness ${held.readiness}`);
  await expect(card).toContainText(`availability ${held.availability.state}`);
  await expect(card).toContainText(held.data.dataset_id ?? "not published");
  await expect(card).toContainText(held.data.symbol ?? "not published");
  assertions.push(`scenario:read_evidence on 01 → evidence card of ${runId}: ${held.source_kind}, readiness ${held.readiness}, availability ${held.availability.state}, ${held.data.dataset_id} ${held.data.symbol} ${held.data.timeframe}: equal to the tool.call.completed card in Activity`);

  /* The link is built from the card's run; a reload redraws the card from the history first. */
  await page.reload();
  const again = page.locator(`[data-evidence-card='${runId}']`);
  await expect(again).toBeVisible({ timeout: 60_000 });
  const link = again.getByRole("link", { name: "Open evidence" });
  const href = (await link.getAttribute("href"))!;
  expect(href).toContain(runId);
  await link.click();
  await page.waitForURL((url) => url.pathname === href, { timeout: 30_000 });
  /* A run with a label shows the label, one without its short id. */
  const hub = page.getByRole("heading", { level: 1, name: /^Evidence flow · run / });
  const shown = label ?? runId.slice(0, 12);
  await expect(hub).toContainText(shown, { timeout: 60_000 });
  assertions.push(`after page.reload() the card is there; Open evidence → ${href}: heading "Evidence flow · run ${shown}", the run library's name of ${runId}`);
  await page.reload();
  await expect(hub).toContainText(shown, { timeout: 60_000 });
  expect(pathOf(page.url())).toBe(href);
  await page.goBack();
  await expect(page.locator(`[data-evidence-card='${runId}']`)).toBeVisible({ timeout: 60_000 });
  assertions.push("Back returns to 01 with the card");

  writeReceipt({
    test_id: "QE-P19A-evidence-link", mapped_requirement_ids: ["QF-SH-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() of 01: the card from the history; page.reload() on the Evidence Hub"],
    expected_source_refs: ["GET /sessions/{id}/activity tool.call.completed card", "GET /quantbt/runs (the pinned run)"],
    limitation: "setup through the API: the RUN pin; the tool call is the scripted read_evidence through the real gateway",
  });
  await context.close();
});
