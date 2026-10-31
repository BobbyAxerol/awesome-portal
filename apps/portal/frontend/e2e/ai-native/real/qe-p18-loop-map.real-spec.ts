/**
 * The entries of 00 Loop Map on the cell (S12-P18): Start, Explore capabilities, Discuss a run with its ACL, Resume with the tab's view
 * context, Show more (QF-00-01 … QF-00-06). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER for the one Send.
 *
 * The source of every list is the response the page read itself. The outsider's own 00 is the ACL half: the admin's run is not in its picker.
 *
 * Setup through the API (not under test): sessions up to one page more than the list shows, when the admin has fewer.
 */

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const SESSION_PAGE = 50;

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const RUN_PICK = 20;
const pathOf = (url: string) => new URL(url).pathname;
/* The composer and the picker share their reads, so the answer the page drew may come before the click: keep the last answer of each read. */
const lastReads = (page: Page) => {
  const seen = new Map<string, Response>();
  page.on("response", (r) => { if (r.request().method() === "GET" && r.ok()) seen.set(pathOf(r.url()), r); });
  return async (path: string) => {
    await expect.poll(() => seen.has(path), { timeout: 60_000 }).toBe(true);
    return seen.get(path)!.json();
  };
};

test("QE-P18-loop-map: each entry of 00 does what it says from the server's own answers; a run picker lists only what this actor may read", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Show more needs more than one page. */
  const total = async () => {
    let count = 0; let cursor: string | null = null;
    do {
      const body: any = await getJson(context, `${API}/sessions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
      count += body.items.length; cursor = body.next_cursor;
    } while (cursor);
    return count;
  };
  const before = await total();
  for (let index = before; index <= SESSION_PAGE; index += 1) {
    const created = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { title: `QE-P18 ${NONCE} ${index}`, mode: "ASK", idempotency_key: `p18-map-${NONCE}-${index}` } });
    expect(created.status(), await created.text()).toBeLessThan(300);
  }

  const coldCreated = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { title: `QE-P18 ${NONCE} cold`, mode: "ASK", idempotency_key: `p18-map-${NONCE}-cold` } });
  expect(coldCreated.status(), await coldCreated.text()).toBeLessThan(300);
  const coldSession = (await coldCreated.json()).session.session_id as string;

  /* Start a conversation. */
  const read = lastReads(page);
  const firstList = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/sessions`, { timeout: 60_000 });
  await page.goto(ROOT);
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const list = await (await firstList).json();
  await page.getByRole("link", { name: "Start a conversation" }).click();
  await page.waitForURL(/\/start$/, { timeout: 30_000 });
  assertions.push("Start a conversation on 00 → 01 through navigation.resolve; no session yet");
  await page.goBack();
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 30_000 });

  /* Show more: the next page the page itself reads, in the server's order, with the server's coverage. */
  expect(list.next_cursor, "more than one page").toBeTruthy();
  await expect(page.locator("[data-resume]")).toContainText(`coverage ${list.coverage}`, { timeout: 30_000 });
  const more = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/sessions` && new URL(r.url()).searchParams.has("cursor"));
  await page.getByRole("button", { name: "Show more" }).click();
  const nextPage = await (await more).json();
  const expectedIds = [...list.items, ...nextPage.items].map((item: { session_id: string }) => item.session_id);
  await expect(page.locator("[data-resume] tr[data-session]")).toHaveCount(expectedIds.length, { timeout: 30_000 });
  expect(await page.locator("[data-resume] tr[data-session]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-session")))).toEqual(expectedIds);
  assertions.push(`Show more: page 1 ${list.items.length} rows coverage ${list.coverage}; the cursor page of ${nextPage.items.length} rows appended in the server's order, ${expectedIds.length} rows, coverage ${nextPage.coverage}`);

  /* Explore capabilities: the card draws the answers of the atlas read and the catalog read (shared with the page), no write. */
  const writes = () => network.entries.filter((entry) => entry.method !== "GET" && !/\/navigation\/resolve$/.test(entry.path)).length;
  const writesBefore = writes();
  const atlasRead = page.waitForResponse((r) => pathOf(r.url()) === "/api/v1/research/quantbt/atlas", { timeout: 60_000 });
  await page.getByRole("button", { name: "Explore capabilities" }).click();
  const atlas = await (await atlasRead).json();
  const catalog = await read("/api/v1/research/datasets/catalog-v2");
  const card = page.locator("[data-capability]");
  await expect(card).toContainText(atlas.atlas.current_release.release_id, { timeout: 30_000 });
  await expect(card).toContainText(`manifest ${atlas.atlas.manifest_revision}`);
  for (const dataset of catalog.datasets) await expect(card).toContainText(`${dataset.dataset_id} · ${dataset.availability}`);
  expect(writes()).toBe(writesBefore);
  assertions.push(`Explore capabilities: GET atlas (release ${atlas.atlas.current_release.release_id}, manifest ${atlas.atlas.manifest_revision}) and GET catalog-v2 (${catalog.datasets.length} datasets) drawn as read; no write`);

  /* Open 05 Read: the cold entry asks for a session, then a run, and pins nothing. */
  await page.locator("[data-discuss-read]").click();
  await page.waitForURL(/\/read-results$/, { timeout: 30_000 });
  await page.locator(`[data-session-picker] [data-session-pick='${coldSession}']`).click();
  await page.waitForURL(new RegExp(`/read-results/${coldSession}$`), { timeout: 30_000 });
  await expect(page.locator("[data-run-row]").first()).toBeVisible({ timeout: 60_000 });
  const coldPins = (await getJson(context, `${API}/sessions/${coldSession}/snapshot`)).context.pinned_refs as unknown[];
  expect(coldPins).toEqual([]);
  assertions.push(`Open 05 Read: the session picker on 05 → ${coldSession} → the Choose run card lists runs; the snapshot pins nothing`);
  await page.goto(ROOT);
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });

  /* Discuss a run: the picker lists what the page's own run read answers. */
  await page.locator("[data-discuss-run]").click();
  const picker = page.locator("[data-discuss-picker]");
  await expect(picker).toBeVisible();
  const runs = (await read("/api/v1/quantbt/runs")) as { items: { run_id: string }[] };
  expect(runs.items.length, "the closing run left a run of the admin").toBeGreaterThan(0);
  const runId = runs.items[0]!.run_id;
  const shown = runs.items.slice(0, RUN_PICK);
  await expect(picker.locator("[data-run-row]")).toHaveCount(shown.length, { timeout: 30_000 });
  expect(await picker.locator("[data-run-row]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-run-row")))).toEqual(shown.map((item) => item.run_id));
  if (runs.items.length > RUN_PICK) await expect(picker.locator(".an-run-more")).toContainText(`first ${RUN_PICK} runs`);
  assertions.push(`Discuss a run: the picker lists the first ${shown.length} of the ${runs.items.length} rows of the page's own GET /quantbt/runs, in its order`);

  const outsider = await signedIn(browser, "cell-outsider");
  const oPage = await outsider.newPage();
  const oNetwork = observe(oPage);
  const oRead = lastReads(oPage);
  await oPage.goto(ROOT);
  await oPage.locator("[data-discuss-run]").click();
  const oRuns = (await oRead("/api/v1/quantbt/runs")) as { items: { run_id: string }[] };
  expect(oRuns.items.map((item) => item.run_id)).not.toContain(runId);
  await expect(oPage.locator("[data-discuss-picker]")).toBeVisible();
  await expect(oPage.getByRole("button", { name: `Discuss ${runId}` })).toHaveCount(0);
  const foreignRead = await outsider.request.get(`/api/v1/quantbt/runs/${runId}/sparkline?workspace_id=${workspaceOf("cell-outsider")}`);
  expect(foreignRead.status()).toBeGreaterThanOrEqual(400);
  assertions.push(`ACL: the outsider's own picker reads ${oRuns.items.length} rows of its own GET /quantbt/runs, ${runId} is not among them, a direct read of it answers ${foreignRead.status()}`);

  await picker.getByRole("button", { name: `Discuss ${runId}` }).click();
  await expect(page.locator("[data-discuss-run-pending]")).toContainText(runId, { timeout: 30_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P18 ${NONCE}: what does this run show?`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  expect(JSON.stringify((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs)).toContain(runId);
  assertions.push(`Discuss ${runId} → 01 pending → the first Send created ${sessionId} with the run pinned by the server`);

  /* Resume: this tab's view context and the event cursor travel; a new tab has no view context. */
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await page.goto(ROOT);
  const resume = page.locator(`[data-resume] tr[data-session='${sessionId}'] [data-resume-view]`);
  await expect(resume).toBeVisible({ timeout: 60_000 });
  const view = (await resume.getAttribute("data-resume-view"))!;
  expect(view).not.toBe("new");
  const other = await context.newPage();
  await other.goto(ROOT);
  await expect(other.locator(`[data-resume] tr[data-session='${sessionId}'] [data-resume-view]`)).toHaveAttribute("data-resume-view", "new", { timeout: 60_000 });
  await other.close();
  const carried = page.waitForRequest((request) => pathOf(request.url()) === `${API}/sessions/${sessionId}/snapshot` && new URL(request.url()).searchParams.get("view_context_id") === view, { timeout: 30_000 });
  const activity = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { sequence: number }[];
  const cursor = activity[activity.length - 1]!.sequence;
  const streamed = page.waitForRequest((request) => pathOf(request.url()) === `${API}/sessions/${sessionId}/events` && new URL(request.url()).searchParams.get("after_seq") === String(cursor), { timeout: 30_000 });
  await resume.click();
  await carried;
  await streamed;
  await page.waitForURL(new RegExp(`/s/${sessionId}$`), { timeout: 30_000 });
  assertions.push(`Resume of ${sessionId}: the row carries this tab's view context ${view} and the snapshot read names it; the stream opens after_seq ${cursor}, the last sequence of GET activity; a second tab's row reads new`);

  writeReceipt({
    test_id: "QE-P18-loop-map",
    mapped_requirement_ids: ["QF-00-01", "QF-00-02", "QF-00-03", "QF-00-04", "QF-00-05", "QF-00-06"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-outsider"], actor_roles: ["ADMIN", "outsider"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...oNetwork.entries],
    persistence_assertion_refs: ["GET /sessions/{id}/snapshot of the session Discuss created"],
    expected_source_refs: ["the page's own GET /sessions, GET /quantbt/runs, GET atlas, GET catalog-v2"],
    limitation: "Alpha declares / Portal admits on the capability card are typed absences, not reads; the session rows of Show more were created through the API when the admin had too few",
  });
  await context.close();
  await outsider.close();
});
