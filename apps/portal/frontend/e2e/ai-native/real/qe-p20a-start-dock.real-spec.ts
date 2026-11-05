/**
 * Two toolbars of 01 Start Research on the cell (S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER for the one Send.
 *
 *  QF-01-02 · the toolbar's `choose data` moves focus into the Choose data card, nothing is written by the click; the person picks from there with the keyboard and the
 *             label then names the pick, also after a reload.
 *  QF-01-14 · the dock toolbar `Check` / `Update chart` / `Review changes` / `Run with QuantBT`: A4-B (QA-04, F63): without a session each is disabled and opens from
 *             a session; with one each is enabled exactly when its session action row is (else disabled with its reason), and an enabled one opens its screen on the
 *             session and changes nothing. `qe-a4b-dock-01-05` drives the draft that turns Check on.
 *
 * No setup through the API.
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";
import { expectToolsMatchRows, toolState } from "./dockTools"; // A4-B (F63)

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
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

const pathOf = (url: string) => new URL(url).pathname;
/* The picker's catalog read is shared: keep the last answer of it, it may come before anything is clicked. */
const lastRead = (page: Page, path: string) => {
  let seen: Response | null = null;
  page.on("response", (r) => { if (r.request().method() === "GET" && r.ok() && pathOf(r.url()) === path) seen = r; });
  return async () => {
    await expect.poll(() => seen !== null, { timeout: 60_000 }).toBe(true);
    return seen!.json();
  };
};

test("QE-P20A-choose-data: the toolbar's choose data moves focus into the data card and writes nothing; the pick made from there names the toolbar label, kept after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const catalog = lastRead(page, "/api/v1/research/datasets/catalog-v2");
  const label = page.locator("button[data-choose-data]");
  const card = page.locator("div[data-choose-data]");

  /* Before a session: the same control. */
  await page.goto(`${ROOT}/start`);
  await expect(label).toHaveText("choose data", { timeout: 60_000 });
  const datasets = (await catalog()).datasets as { dataset_id: string; availability: string; symbols: { state: string; items?: { symbol: string }[] } }[];
  const first = datasets.find((dataset) => dataset.availability === "available");
  expect(first, "a dataset the catalog says is available").toBeTruthy();
  const firstRadio = card.getByRole("radio", { name: first!.dataset_id });
  await expect(firstRadio).toBeEnabled({ timeout: 60_000 });
  await expect(firstRadio).not.toBeFocused();
  await label.click();
  await expect(firstRadio).toBeFocused();
  assertions.push(`/start, no session: toolbar "choose data" → focus on the card's first enabled control, radio ${first!.dataset_id} (the first dataset GET catalog-v2 says is available)`);

  /* In a session. */
  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: choose data.`);
  await page.reload();
  await expect(label).toHaveText("choose data", { timeout: 60_000 });
  await expect(firstRadio).toBeEnabled({ timeout: 60_000 });
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  const pinsBefore = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[];
  expect(pinsBefore.filter((pin) => pin.ref_kind === "DATASET"), "no dataset pinned before the click").toEqual([]);
  await expect(firstRadio).not.toBeFocused();
  await label.click();
  await expect(firstRadio).toBeFocused();
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the click writes nothing").toBe(writesBefore);
  const pinsAfterClick = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[];
  expect(pinsAfterClick).toEqual(pinsBefore);
  assertions.push(`session ${sessionId}: choose data → focus on radio ${first!.dataset_id}; no write sent, GET snapshot pinned_refs unchanged (no DATASET pin)`);

  /* The person goes on with the keyboard from where the focus landed. */
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await page.keyboard.press("Space");
  expect((await patched).status()).toBeLessThan(300);
  await expect(label).not.toHaveText("choose data", { timeout: 30_000 });
  const shown = ((await label.textContent()) ?? "").trim();
  const pins = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[];
  expect(pins.filter((pin) => pin.ref_kind === "DATASET").map((pin) => pin.ref)).toEqual([first!.dataset_id]);
  expect([first!.dataset_id, ...(first!.symbols.items ?? []).map((item) => item.symbol)]).toContain(shown);
  await expect(firstRadio).toHaveAttribute("aria-checked", "true");
  assertions.push(`Space on the focused radio → PATCH context; GET snapshot DATASET ${first!.dataset_id}; the toolbar label reads "${shown}"`);

  await page.reload();
  await expect(label).toHaveText(shown, { timeout: 60_000 });
  await expect(firstRadio).toHaveAttribute("aria-checked", "true", { timeout: 60_000 });
  await label.click();
  await expect(card.locator(":focus")).toHaveCount(1);
  assertions.push(`page.reload(): the label still reads "${shown}", the radio checked; the label still moves focus into the card ("${((await card.locator(":focus").textContent()) ?? "").trim()}")`);

  writeReceipt({ test_id: "QE-P20A-choose-data", mapped_requirement_ids: ["QF-01-02"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the toolbar label and the checked radio come from the session's DATASET pin", "GET snapshot pinned_refs before and after the click and after the pick"],
    expected_source_refs: ["GET /research/datasets/catalog-v2 (the answer the page drew)", "GET sessions/{id}/snapshot context.pinned_refs"],
    limitation: "focus is view state and has no server side; what a reload proves here is the pick the focus led to" });
  await context.close();
});

test("QE-P20A-start-dock: the 01 dock tools open from a session; with one each follows its action row, and an enabled one opens its screen on that session and writes nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const tools = page.getByRole("group", { name: "Dock tools" });
  const ROWS = [
    { label: "Check", path: "refine", screen: "03 Refine Candidate" },
    { label: "Update chart", path: "write", screen: "02 Write Indicator" },
    { label: "Review changes", path: "write", screen: "02 Write Indicator" },
    { label: "Run with QuantBT", path: "verify", screen: "04 Verify with QuantBT" },
  ] as const;

  /* A4-B (QA-04, F63): before a session no action row exists, so no tool is offered; the dock says where they open from. */
  await page.goto(`${ROOT}/start`);
  await expect(tools).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-screen='01 Start Research']")).toContainText("no session yet · the tools open from a session");
  for (const row of ROWS) {
    const state = await toolState(page, tools, row.label);
    expect(state.enabled, `/start ${row.label}`).toBe(false);
    expect(state.reason).toBe(`${row.label} · opens from a session`);
    assertions.push(`/start, no session: ${row.label} disabled "${state.reason}" kind ${state.kind}`);
  }

  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: dock tools.`);
  const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await page.goto(`${ROOT}/s/${sessionId}`);
  const read = await expectToolsMatchRows(page, tools, before.available_actions ?? [], `session ${sessionId}`);
  assertions.push(...read.lines);
  for (const row of ROWS) {
    if (!read.states[row.label]!.enabled) continue;
    await page.goto(`${ROOT}/s/${sessionId}`);
    const button = tools.getByRole("button", { name: row.label, exact: true });
    await expect(button).toBeEnabled({ timeout: 60_000 });
    await button.click();
    await page.waitForURL(new RegExp(`/${row.path}/${sessionId}$`), { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${row.screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`session ${sessionId}: ${row.label} → ${row.screen} on the session`);
  }
  await page.reload();
  const after = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(after.context.revision).toBe(before.context.revision);
  expect(after.context.pinned_refs).toEqual(before.context.pinned_refs);
  expect(after.axes.plan).toEqual(before.axes.plan);
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the tools only navigate").toBe(writesBefore);
  assertions.push(`after the walk: no write sent, GET snapshot context revision ${after.context.revision} and pins unchanged, no plan`);

  writeReceipt({ test_id: "QE-P20A-start-dock", mapped_requirement_ids: ["QF-01-14"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() after the walk; GET snapshot context revision, pins and plan axis before and after (a navigation stores nothing)"],
    expected_source_refs: ["GET sessions/{id}/snapshot available_actions (the rows each tool follows)"],
    limitation: "A4-B (F63) supersedes DX-P4A-11's always-open routing: a fresh session has no draft, so its tools are disabled here and only the enabled ones are clicked; qe-a4b-dock-01-05 makes the draft that enables Check; navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});
