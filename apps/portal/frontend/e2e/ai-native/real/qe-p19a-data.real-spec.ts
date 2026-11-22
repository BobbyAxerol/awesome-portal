/**
 * Choose data, Choose run and the pins of 01 on the cell (S12-P19, QF-01-01, QF-01-03, QF-01-04, QF-01-05). Lane BROWSER_DOMAIN_REAL. Every pick and Unpin is the person's click;
 * each answer is compared with the snapshot's pinned refs and read back after a reload. No bar is read (R5): a pick pins refs, nothing more.
 *
 * Setup through the API (not under test): the ALPHA pin that the Unpin list needs next to the data and run pins.
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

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
  /* Until the page's first snapshot arrives a pick is refused in words (S12-P20), so the settled state read below is not enough. */
  const firstSnapshot = page.waitForResponse((r) => r.request().method() === "GET" && /\/sessions\/ses_[a-z2-7]{20}\/snapshot$/.test(pathOf(r.url())) && r.ok(), { timeout: 60_000 });
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await firstSnapshot;
  await settled(context, sessionId, state);
  return sessionId;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await snapshotOf(context, sessionId);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

const dataCard = (page: Page) => page.locator(".an-card[data-choose-data]");
const toolbar = (page: Page) => page.locator("[data-chart-toolbar]");
const contextPatch = (page: Page, sessionId: string) => page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
const pins = async (context: BrowserContext, sessionId: string) => (await snapshotOf(context, sessionId)).context.pinned_refs as Ref[];
const pinOf = (refs: Ref[], kind: string) => refs.filter((ref) => ref.ref_kind === kind).map((ref) => ref.ref);
/* The catalog the page drew from (read once, before the click). */
const catalogRead = (page: Page) => {
  let answer: Response | null = null;
  page.on("response", (r) => { if (r.request().method() === "GET" && r.ok() && pathOf(r.url()).endsWith("/datasets/catalog-v2")) answer = r; });
  return async () => {
    await expect.poll(() => answer !== null, { timeout: 60_000 }).toBe(true);
    return (await answer!.json()) as { datasets: { dataset_id: string; availability: string; timeframes: { timeframe: string }[]; symbols: { state: string; items: { symbol: string }[] } }[] };
  };
};

test("QE-P19A-choose-data: dataset, symbol and clock picks pin the catalog's own values, before a session and in one, and read back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const catalog = catalogRead(page);

  /* The card lists the catalog. */
  await page.goto(`${ROOT}/start`);
  await expect(dataCard(page).getByRole("radiogroup", { name: "Dataset" })).toBeVisible({ timeout: 60_000 });
  const read = await catalog();
  const available = read.datasets.find((dataset) => dataset.availability === "available" && dataset.symbols.state === "PUBLISHED" && dataset.timeframes.length > 1);
  expect(available, "an available dataset with symbols and clocks").toBeTruthy();
  await expect(dataCard(page).getByRole("radio")).toHaveCount(read.datasets.length);
  for (const dataset of read.datasets) await expect(dataCard(page).getByRole("radio", { name: dataset.dataset_id })).toBeVisible();
  const datasetId = available!.dataset_id;
  const symbol = available!.symbols.items[0]!.symbol;
  const clocks = available!.timeframes.map((row) => row.timeframe);
  assertions.push(`the card lists ${read.datasets.length} dataset(s), the page's GET catalog-v2; ${datasetId} with ${available!.symbols.items.length} symbols, clocks ${clocks.join(", ")}`);

  /* Before a session: a request input, no write. */
  const writes = () => network.entries.filter((entry) => entry.method !== "GET").length;
  const writesBefore = writes();
  await dataCard(page).getByRole("radio", { name: datasetId }).click();
  await expect(dataCard(page)).toContainText(`selected: ${datasetId}`);
  await expect(dataCard(page).locator(".an-clock", { hasText: new RegExp(`^${clocks[0]}$`) })).toHaveAttribute("aria-pressed", "true");
  expect(await dataCard(page).locator(".an-clock").allTextContents()).toEqual(clocks);
  await dataCard(page).locator(".an-symbol", { hasText: symbol }).click();
  await expect(dataCard(page).locator(".an-symbol", { hasText: symbol })).toHaveAttribute("aria-pressed", "true");
  await dataCard(page).locator(".an-clock", { hasText: new RegExp(`^${clocks[1]}$`) }).click();
  await expect(dataCard(page).locator(".an-clock", { hasText: new RegExp(`^${clocks[1]}$`) })).toHaveAttribute("aria-pressed", "true");
  expect(writes()).toBe(writesBefore);
  await composer(page).fill(`QE-P19A data ${NONCE}: first Send with a pick.`);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions`);
  await sendButton(page).click();
  const createdResponse = await created;
  expect(createdResponse.status(), await createdResponse.text()).toBeLessThan(300);
  expect(createdResponse.request().postDataJSON().initial_context.refs).toEqual(expect.arrayContaining([{ ref_kind: "DATASET", ref: datasetId }, { ref_kind: "SYMBOL", ref: symbol }, { ref_kind: "CLOCK", ref: clocks[1] }]));
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const first = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, first);
  const firstPins = await pins(context, first);
  expect(pinOf(firstPins, "DATASET")).toEqual([datasetId]);
  expect(pinOf(firstPins, "SYMBOL")).toEqual([symbol]);
  expect(pinOf(firstPins, "CLOCK")).toEqual([clocks[1]]);
  await page.reload();
  await expect(dataCard(page)).toContainText(`selected: ${datasetId} · ${symbol} ${clocks[1]}`, { timeout: 60_000 });
  assertions.push(`before a session: dataset, symbol ${symbol} and clock ${clocks[1]} picked with no write; the first Send carries them as initial_context; snapshot of ${first} pins the three; after page.reload() the card reads them from the pins`);

  /* In a session: each pick is a context revision. */
  await page.goto(`${ROOT}/start`);
  await dataCard(page).getByRole("radio", { name: datasetId }).waitFor({ timeout: 60_000 });
  await expect(dataCard(page)).toContainText("nothing selected");
  const sessionId = await openSession(page, context, `QE-P19A data ${NONCE}: a session with no pick.`);
  expect(await pins(context, sessionId)).toEqual([]);
  const revision0 = (await snapshotOf(context, sessionId)).context.revision as number;

  let patch = contextPatch(page, sessionId);
  await dataCard(page).getByRole("radio", { name: datasetId }).click();
  let response = await patch;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().pin).toEqual(expect.arrayContaining([{ ref_kind: "DATASET", ref: datasetId }, { ref_kind: "CLOCK", ref: clocks[0] }]));
  await expect(dataCard(page)).toContainText(`selected: ${datasetId}`, { timeout: 30_000 });
  await expect.poll(async () => pinOf(await pins(context, sessionId), "DATASET"), { timeout: 30_000 }).toEqual([datasetId]);

  patch = contextPatch(page, sessionId);
  await dataCard(page).locator(".an-symbol", { hasText: symbol }).click();
  response = await patch;
  expect(response.status(), await response.text()).toBeLessThan(300);
  await expect(dataCard(page).locator(".an-symbol", { hasText: symbol })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect.poll(async () => pinOf(await pins(context, sessionId), "SYMBOL"), { timeout: 30_000 }).toEqual([symbol]);

  patch = contextPatch(page, sessionId);
  await dataCard(page).locator(".an-clock", { hasText: new RegExp(`^${clocks[1]}$`) }).click();
  response = await patch;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const body = response.request().postDataJSON();
  expect(body.pin).toEqual([{ ref_kind: "CLOCK", ref: clocks[1] }]);
  expect(body.unpin).toEqual([{ ref_kind: "CLOCK", ref: clocks[0] }]);
  await expect.poll(async () => pinOf(await pins(context, sessionId), "CLOCK"), { timeout: 30_000 }).toEqual([clocks[1]]);
  const server = await snapshotOf(context, sessionId);
  expect(server.context.revision).toBe(revision0 + 3);
  await expect(page.locator("[data-selected-work]")).toContainText(datasetId);
  await expect(page.locator("[data-chart-status]")).toContainText("chart UNBOUND · no bars read");
  assertions.push(`in session ${sessionId}: dataset → symbol → clock, three PATCH context, revision ${revision0} → ${server.context.revision}; the clock swap pins ${clocks[1]} and unpins ${clocks[0]} in one revision; pins = ${JSON.stringify(server.context.pinned_refs)}; header "${(await page.locator("[data-selected-work]").textContent())?.trim()}"; chart stays typed UNBOUND (no bars read)`);

  await page.reload();
  await expect(dataCard(page).locator(".an-symbol", { hasText: symbol })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await expect(dataCard(page).getByRole("radio", { name: datasetId })).toHaveAttribute("aria-checked", "true");
  await expect(dataCard(page).locator(".an-clock", { hasText: new RegExp(`^${clocks[1]}$`) })).toHaveAttribute("aria-pressed", "true");
  assertions.push("after page.reload(): the three picks drawn from the session's pins");

  writeReceipt({
    test_id: "QE-P19A-choose-data", mapped_requirement_ids: ["QF-01-01"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the card redraws from GET /sessions/{id}/snapshot pinned_refs, both sessions"],
    expected_source_refs: ["the page's GET /research/datasets/catalog-v2", "POST /sessions initial_context", "PATCH /sessions/{id}/context body and answer", "GET /sessions/{id}/snapshot"],
    limitation: "a pick pins refs; no bar is read on 01 and the cell has no readable bars (R5). The refused pick (a stale window) is receipt QE-P19A-conflict",
  });
  await context.close();
});

test("QE-P19A-clock-clear: the toolbar's clock swaps the pin, Clear unpins every data ref, and both read back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const catalog = catalogRead(page);

  /* Before a pick: the toolbar says so. */
  await page.goto(`${ROOT}/start`);
  await expect(toolbar(page)).toContainText("pick a dataset first", { timeout: 60_000 });
  const read = await catalog();
  const available = read.datasets.find((dataset) => dataset.availability === "available" && dataset.timeframes.length > 1)!;
  const datasetId = available.dataset_id;
  const clocks = available.timeframes.map((row) => row.timeframe);

  /* Before a session Clear is local. */
  await dataCard(page).getByRole("radio", { name: datasetId }).click();
  await expect(dataCard(page)).toContainText(`selected: ${datasetId}`);
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await dataCard(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(dataCard(page)).toContainText("nothing selected");
  await expect(toolbar(page)).toContainText("pick a dataset first");
  expect(network.entries.filter((entry) => entry.method !== "GET").length).toBe(writesBefore);
  assertions.push("no session: a pick then Clear returns the card and the toolbar to nothing selected, with no write");

  const sessionId = await openSession(page, context, `QE-P19A clock ${NONCE}: a session.`);
  let patch = contextPatch(page, sessionId);
  await dataCard(page).getByRole("radio", { name: datasetId }).click();
  expect((await patch).status()).toBeLessThan(300);
  await expect(toolbar(page).getByRole("button", { name: clocks[0], exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  expect(await toolbar(page).locator("button.mono").allTextContents()).toEqual([datasetId, ...clocks]);
  assertions.push(`the toolbar draws the catalog's clocks: ${clocks.join(", ")}, ${clocks[0]} pressed`);

  /* Toolbar clock. */
  patch = contextPatch(page, sessionId);
  await toolbar(page).getByRole("button", { name: clocks[2]!, exact: true }).click();
  const response = await patch;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().pin).toEqual([{ ref_kind: "CLOCK", ref: clocks[2] }]);
  expect(response.request().postDataJSON().unpin).toEqual([{ ref_kind: "CLOCK", ref: clocks[0] }]);
  await expect(toolbar(page).getByRole("button", { name: clocks[2]!, exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(dataCard(page).locator(".an-clock", { hasText: new RegExp(`^${clocks[2]}$`) })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => pinOf(await pins(context, sessionId), "CLOCK"), { timeout: 30_000 }).toEqual([clocks[2]]);
  await page.reload();
  await expect(toolbar(page).getByRole("button", { name: clocks[2]!, exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  assertions.push(`toolbar ${clocks[2]} → PATCH pin ${clocks[2]}, unpin ${clocks[0]}; toolbar and card agree; snapshot CLOCK [${clocks[2]}]; the same after page.reload()`);

  /* Clear. */
  patch = contextPatch(page, sessionId);
  await dataCard(page).getByRole("button", { name: "Clear", exact: true }).click();
  const cleared = await patch;
  expect(cleared.status(), await cleared.text()).toBeLessThan(300);
  expect(cleared.request().postDataJSON().unpin).toEqual(expect.arrayContaining([{ ref_kind: "DATASET", ref: datasetId }, { ref_kind: "CLOCK", ref: clocks[2] }]));
  await expect(dataCard(page)).toContainText("nothing selected", { timeout: 30_000 });
  await expect(toolbar(page)).toContainText("pick a dataset first");
  await expect.poll(async () => pins(context, sessionId), { timeout: 30_000 }).toEqual([]);
  await page.reload();
  await expect(dataCard(page)).toContainText("nothing selected", { timeout: 60_000 });
  await expect(toolbar(page)).toContainText("pick a dataset first");
  assertions.push("Clear → PATCH unpins the dataset and clock; snapshot pinned_refs []; the card and toolbar say nothing selected, also after page.reload()");

  writeReceipt({
    test_id: "QE-P19A-clock-clear", mapped_requirement_ids: ["QF-01-03"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() after the clock and after Clear: the toolbar and card redraw from the snapshot's pins"],
    expected_source_refs: ["the page's GET /research/datasets/catalog-v2", "PATCH /sessions/{id}/context body and answer", "GET /sessions/{id}/snapshot pinned_refs"],
    limitation: "no bar is read",
  });
  await context.close();
});

test("QE-P19A-pin-run: Pin run lists the run library, pins one run, a second pin replaces it in one revision, and both read back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Before a session: the reason, no button to press. */
  await page.goto(`${ROOT}/start`);
  const runCard = page.locator("[data-choose-run]");
  await expect(runCard).toContainText("Pin run · send a first message · a run is pinned to a session", { timeout: 60_000 });
  const firstRow = runCard.locator("[data-run-row]").first();
  await expect(firstRow.getByRole("button")).toBeDisabled({ timeout: 60_000 });
  assertions.push("no session: Choose run lists the runs, each Pin run disabled with the reason");

  const sessionId = await openSession(page, context, `QE-P19A pin ${NONCE}: a session.`);
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=20`);
  const rows = runCard.locator("[data-run-row]");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  const drawn = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-run-row") ?? ""));
  const listed = (library.items as { run_id: string }[]).map((item) => item.run_id);
  /* Other agents add runs while this reads: compare the overlap, in the library's order. */
  const shared = drawn.filter((id) => listed.includes(id));
  expect(shared.length).toBeGreaterThan(5);
  expect(shared).toEqual(listed.filter((id) => drawn.includes(id)));
  const [first, second] = [drawn[0]!, drawn[1]!];
  const statusOf = (id: string) => (library.items as { run_id: string; status: string }[]).find((item) => item.run_id === id)?.status;
  await expect(runCard.locator(`[data-run-row='${first}']`)).toContainText(statusOf(first) ?? "");
  assertions.push(`the card lists ${drawn.length} runs in the run library's order (GET /quantbt/runs), each with its status and id`);

  let patch = contextPatch(page, sessionId);
  await runCard.getByRole("button", { name: `Pin run ${first}` }).click();
  let response = await patch;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().pin).toEqual([{ ref_kind: "RUN", ref: first }]);
  await expect(runCard.getByRole("button", { name: `Run ${first} pinned` })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(runCard).toContainText(`pinned: ${first}`);
  await expect.poll(async () => pinOf(await pins(context, sessionId), "RUN"), { timeout: 30_000 }).toEqual([first]);
  const chipTitle = await page.locator("[data-composer] .an-chip-btn", { hasText: /^@run$/ }).getAttribute("title");
  await page.reload();
  await expect(runCard.getByRole("button", { name: `Run ${first} pinned` })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  assertions.push(`Pin run ${first} → PATCH pin; "pinned: ${first}", button Pinned; snapshot RUN [${first}]; the same after page.reload(); the @run chip's title with the run pinned reads "${chipTitle}"`);

  /* Pinned is a state, not a button that unpins. */
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await runCard.getByRole("button", { name: `Run ${first} pinned` }).click();
  await page.waitForTimeout(500);
  expect(network.entries.filter((entry) => entry.method !== "GET").length).toBe(writesBefore);

  patch = contextPatch(page, sessionId);
  await runCard.getByRole("button", { name: `Pin run ${second}` }).click();
  response = await patch;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().pin).toEqual([{ ref_kind: "RUN", ref: second }]);
  expect(response.request().postDataJSON().unpin).toEqual([{ ref_kind: "RUN", ref: first }]);
  await expect(runCard.getByRole("button", { name: `Run ${second} pinned` })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(runCard.getByRole("button", { name: `Pin run ${first}` })).toBeVisible();
  await expect.poll(async () => pinOf(await pins(context, sessionId), "RUN"), { timeout: 30_000 }).toEqual([second]);
  await page.reload();
  await expect(runCard.getByRole("button", { name: `Run ${second} pinned` })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await expect(runCard.getByRole("button", { name: `Pin run ${first}` })).toBeVisible();
  assertions.push(`Pin run ${second} → one PATCH pins it and unpins ${first}; snapshot RUN [${second}]; the same after page.reload()`);

  writeReceipt({
    test_id: "QE-P19A-pin-run", mapped_requirement_ids: ["QF-01-04"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() after each pin: the card redraws from the snapshot's RUN ref"],
    expected_source_refs: ["GET /quantbt/runs", "PATCH /sessions/{id}/context body and answer", "GET /sessions/{id}/snapshot pinned_refs"],
    limitation: "other agents add runs to the workspace at the same time, so the list is compared on the overlap in the library's order",
  });
  await context.close();
});

test("QE-P19A-unpin: the Context tab lists every pinned ref with Unpin, each Unpin leaves the next turn's context, and the list reads back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const bound = (library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[]).find((item) => item.binding?.alpha_id);
  expect(bound, "a COMPLETED run bound to an alpha").toBeTruthy();
  const runId = bound!.run_id;
  const alphaId = bound!.binding!.alpha_id!;
  const sessionId = await openSession(page, context, `QE-P19A unpin ${NONCE}: a session.`);

  /* The pins: dataset and clock by the card, the run by Choose run; the ALPHA has no pin control of its own on 01 (setup, API). */
  let patch = contextPatch(page, sessionId);
  await dataCard(page).getByRole("radio", { name: "crypto-binance-1m" }).click();
  expect((await patch).status()).toBeLessThan(300);
  await expect(dataCard(page)).toContainText("selected: crypto-binance-1m", { timeout: 30_000 });
  patch = contextPatch(page, sessionId);
  await page.locator("[data-choose-run]").getByRole("button", { name: `Pin run ${runId}` }).click();
  expect((await patch).status()).toBeLessThan(300);
  await expect.poll(async () => pinOf(await pins(context, sessionId), "RUN"), { timeout: 30_000 }).toEqual([runId]);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "ALPHA", ref: alphaId }] });
  const all = await pins(context, sessionId);
  assertions.push(`pins by the person: DATASET, CLOCK, RUN; setup (API): ALPHA ${alphaId}; snapshot ${JSON.stringify(all)}`);

  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Context", exact: true }).click();
  const list = page.locator("[data-pinned-refs]");
  await expect(list.locator("[data-pinned-ref]")).toHaveCount(all.length, { timeout: 30_000 });
  for (const ref of all) await expect(list.locator(`[data-pinned-ref='${ref.ref_kind}:${ref.ref}']`)).toContainText(ref.ref);

  for (const ref of all) {
    const row = list.locator(`[data-pinned-ref='${ref.ref_kind}:${ref.ref}']`);
    const before = (await snapshotOf(context, sessionId)).context.revision as number;
    patch = contextPatch(page, sessionId);
    await row.getByRole("button", { name: "Unpin" }).click();
    const response = await patch;
    expect(response.status(), await response.text()).toBeLessThan(300);
    expect(response.request().postDataJSON().unpin).toEqual([ref]);
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    const server = await snapshotOf(context, sessionId);
    expect(server.context.revision).toBe(before + 1);
    expect((server.context.pinned_refs as Ref[]).some((held) => held.ref_kind === ref.ref_kind && held.ref === ref.ref)).toBe(false);
    assertions.push(`Unpin ${ref.ref_kind} ${ref.ref} → PATCH unpin; the row is gone; snapshot revision ${before} → ${server.context.revision} without it`);
    await page.reload();
    await expect(list.locator("[data-pinned-ref]")).toHaveCount((server.context.pinned_refs as Ref[]).length, { timeout: 60_000 });
    if ((server.context.pinned_refs as Ref[]).length === 0) await expect(list).toContainText("none · pick data or a run to pin one");
    assertions.push(`after page.reload(): ${(server.context.pinned_refs as Ref[]).length} pinned row(s), as the snapshot holds`);
  }
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Conversation", exact: true }).click();
  await expect(dataCard(page)).toContainText("nothing selected");
  await expect(page.locator("[data-choose-run]")).toContainText("no run pinned");
  assertions.push("the data card and the run card follow the unpins");

  writeReceipt({
    test_id: "QE-P19A-unpin", mapped_requirement_ids: ["QF-01-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() after each Unpin: the list redraws from the snapshot"],
    expected_source_refs: ["PATCH /sessions/{id}/context body and answer", "GET /sessions/{id}/snapshot pinned_refs and revision"],
    limitation: "setup through the API: the ALPHA pin (the control is QE-P22B-alpha-pin). There is no generic Pin to session control: pins come from Choose data, Choose run, a run on 00 and the Library dialog; the brief is not a pin",
  });
  await context.close();
});
