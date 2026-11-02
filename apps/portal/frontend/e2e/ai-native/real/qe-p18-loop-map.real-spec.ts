/**
 * The entries of 00 Loop Map on the cell (S12-P18): Start, Explore capabilities, Discuss a run with its ACL, Resume with the tab's view
 * context, Show more (QF-00-01 … QF-00-06). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER for the one Send. QE-P18-resume-facts: what a Resume row reads (S12-P30A).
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

const settled = /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/;

/*
 * Walk-through #23, #24 (S12-P30A): the first Send names the session and a Resume row reads the session's own draft, plan and analyses. Setup through the page, as a person gets there: a template draft on
 * 02, a formula on 02, and one Check plan on a registered version, which the compiler leaves INCOMPLETE until the range pins are typed. Every value is compared with that session's snapshot and analyses list.
 */
test("QE-P18-resume-facts: the first Send names the row; a session with a draft, an analysis and an INCOMPLETE plan shows all three and points at 04; a session with none says none", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const message = `QE-P18 ${NONCE}: why does the gate fire late on this draft, and what would change it if the regime flips?`;

  /* #23 */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`${message}\nA second line the title leaves out.`);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const createBody = (await posted).request().postDataJSON() as { title: string };
  expect(createBody.title).toBe(message.slice(0, 80));
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshotOf = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await expect.poll(async () => (await snapshotOf()).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(settled);

  /* A draft and a formula on 02. */
  const created = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts`);
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draft = await (await created).json();
  await expect(page.locator("textarea[name='Source']")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze this" });
  await form.getByRole("textbox", { name: "question" }).fill(`QE-P18 ${NONCE}: a row fact`);
  await form.locator("select").first().selectOption("FORMULA");
  await form.getByRole("textbox", { name: "formula" }).fill("1+1");
  await form.getByRole("textbox", { name: "output name" }).fill("two");
  const analysed = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/analyses`);
  await form.getByRole("button", { name: "Analyze this", exact: true }).click();
  const analysisId = (await (await analysed).json()).analysis_id as string;
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });

  /* One Check plan on a registered version: INCOMPLETE, the range pins not typed. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const pickRow = page.locator("[data-verify-picker] [data-pick-version]").filter({ has: page.getByRole("button", { name: "Prepare experiment" }) }).first();
  await expect(pickRow).toBeVisible({ timeout: 60_000 });
  await pickRow.getByRole("button", { name: "Prepare experiment" }).click();
  const inputs = page.locator("fieldset[data-plan-inputs]");
  await expect(inputs).toBeVisible({ timeout: 60_000 });
  await inputs.locator("[data-plan-input='dataset_id']").fill("crypto-binance-1m");
  await inputs.locator("[data-plan-input='symbol']").fill("BTCUSDT");
  await inputs.locator("[data-plan-input='timeframe']").fill("1h");
  for (const [index, value] of ["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-17"].entries()) await inputs.locator(`[data-plan-bound='${index}']`).fill(value);
  await inputs.locator("[data-plan-input='seed']").fill("42");
  const planned = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(pathOf(r.url())));
  await inputs.getByRole("button", { name: "Check plan", exact: true }).click();
  const plan = await (await planned).json();
  await expect.poll(async () => (await snapshotOf()).axes.plan?.compilation_status, { timeout: 60_000 }).toBeTruthy();
  const server = await snapshotOf();
  expect(server.axes.draft.draft_id).toBe(draft.draft_id);
  expect(server.axes.plan.plan_revision_id).toBe(plan.plan_revision_id);
  const list = await getJson(context, `${API}/analyses?session_id=${sessionId}`);
  expect(list.items.map((item: { analysis_id: string }) => item.analysis_id)).toEqual([analysisId]);
  assertions.push(`setup through the page: ${sessionId} has draft ${draft.draft_id}, analysis ${analysisId}, plan ${plan.plan_revision_id} ${server.axes.plan.compilation_status}`);

  await page.goto(ROOT);
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const row = page.locator(`[data-resume] tr[data-session='${sessionId}']`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  const listed = (await getJson(context, `${API}/sessions`)).items.find((item: { session_id: string }) => item.session_id === sessionId);
  expect(listed.title).toBe(message.slice(0, 80));
  await expect(row.locator("[data-resume-name]")).toHaveText(listed.title);
  assertions.push(`#23: the first Send sent title "${createBody.title}" (first line, 80 characters); GET sessions and the row read it`);

  /* #24, against the session's own reads. */
  await expect(row.locator("[data-resume-row='draft']")).toContainText(server.axes.draft_validation, { timeout: 60_000 });
  await expect(row.locator("[data-resume-row='draft']")).toContainText(`${server.axes.draft.draft_id} · rev ${server.axes.draft.head_seq} · ${server.axes.draft.registration.state}`);
  await expect(row.locator("[data-resume-row='plan']")).toContainText(server.axes.plan.compilation_status);
  await expect(row.locator("[data-resume-row='plan']")).toContainText(`rev ${server.axes.plan.seq}`);
  await expect(row.locator("[data-resume-row='analysis']")).toContainText(list.items[0].status);
  await expect(row.locator("[data-resume-row='analysis']")).toContainText(`${list.items.length} in this session`);
  assertions.push(`#24: the row reads draft ${server.axes.draft_validation} ${server.axes.draft.draft_id} rev ${server.axes.draft.head_seq} ${server.axes.draft.registration.state} = GET snapshot; plan ${server.axes.plan.compilation_status} rev ${server.axes.plan.seq} = GET snapshot; analysis ${list.items[0].status}, ${list.items.length} in this session = GET analyses`);
  expect(server.axes.plan.compilation_status, "the compiler left the range pins for the person").toBe("INCOMPLETE");
  await expect(row, "next step from the session's own axes").toContainText("resolve the plan's missing inputs · 04 Verify");
  await expect(page.locator("[data-loop-note='needs-action']")).toContainText("a draft or plan in progress shows on its Resume row");
  assertions.push(`next step "resolve the plan's missing inputs · 04 Verify" for axes.plan ${server.axes.plan.compilation_status} ${server.axes.plan.derived}; the needs-action card says what it counts`);

  /* A session with nothing: the analysis row reads none, and no other row appears. */
  const coldTitle = `QE-P18 ${NONCE} nothing here`;
  const cold = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { title: coldTitle, mode: "ASK", idempotency_key: `p18-none-${NONCE}` } });
  expect(cold.status(), await cold.text()).toBeLessThan(300);
  const coldId = (await cold.json()).session.session_id as string;
  await page.reload();
  const coldRow = page.locator(`[data-resume] tr[data-session='${coldId}']`);
  await expect(coldRow.locator("[data-resume-row='analysis']")).toContainText("none", { timeout: 60_000 });
  await expect(coldRow.locator("[data-resume-row='analysis']")).toContainText("no analysis in this session");
  expect((await getJson(context, `${API}/analyses?session_id=${coldId}`)).items).toEqual([]);
  await expect(coldRow.locator("[data-resume-row='draft'], [data-resume-row='plan'], [data-resume-row='run']")).toHaveCount(0);
  assertions.push(`a session with nothing (${coldId}, API setup): "analysis none · no analysis in this session" = GET analyses empty; no draft, plan or run row`);

  writeReceipt({
    test_id: "QE-P18-resume-facts", mapped_requirement_ids: ["QF-00-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on 00: the row reads its facts again from the server", "GET sessions, GET sessions/{id}/snapshot, GET analyses?session_id="],
    expected_source_refs: ["GET sessions/{id}/snapshot (axes.draft, axes.draft_validation, axes.plan)", "GET analyses?session_id=", "GET sessions (title)", "the first POST sessions request body"],
    limitation: "the row's approval, run and evidence rows are not driven here (no run in this session); a row past the 10 read rows, and the row re-reading on a newer revision, are unit only; the row's reading and refused words are QE-P30e-dock-reading and QE-P30e-resume-states; older untitled rows naming their pin (`alpha …`, `draft …`) are read in QE-P30e-resume-states; hi-fi layout is not compared",
  });
  await context.close();
});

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
  const carried = page.waitForResponse((response) => pathOf(response.url()) === `${API}/sessions/${sessionId}/snapshot` && new URL(response.url()).searchParams.get("view_context_id") === view, { timeout: 30_000 });
  const activity = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { sequence: number }[];
  const cursor = activity[activity.length - 1]!.sequence;
  const streamed = page.waitForResponse((response) => pathOf(response.url()) === `${API}/sessions/${sessionId}/events` && new URL(response.url()).searchParams.get("after_seq") === String(cursor), { timeout: 30_000 });
  await resume.click();
  expect((await carried).status(), "the resumed snapshot read answers").toBe(200);
  expect((await streamed).status(), "the resumed stream opens").toBe(200);
  await page.waitForURL(new RegExp(`/s/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: `QE-P18 ${NONCE}: what does this run show?` })).toBeVisible({ timeout: 60_000 });
  /* The stream is live past the cursor: a turn sent from the resumed page comes back through it, with no reload. */
  const documentsBefore = network.entries.filter((entry) => entry.path === `${API}/sessions/${sessionId}/events`).length;
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:general");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I can discuss this without reading any data.", { timeout: 120_000 });
  expect(network.entries.filter((entry) => entry.path === `${API}/sessions/${sessionId}/events`).length, "the same stream delivered the turn").toBe(documentsBefore);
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
