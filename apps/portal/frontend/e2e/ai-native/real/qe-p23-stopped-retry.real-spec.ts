/**
 * F45 and F46 · a stopped turn offers Retry turn on 02–06, and a refused Retry says what the server answered (S12-P23). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Needs the images with the S12-P23 fix: on an older
 * cell 02 draws no stopped card and the first test fails there.
 *
 *  - QE-P23-stopped-retry: on each of 02–06 the person sends scenario:long_stream on 01, presses Stop, opens the screen; after a reload it draws the stopped card; its Retry turn sends the turn's own retry and a new attempt streams.
 *  - QE-P23-retry-refused: the stale window of QE-P19A-conflict. The fault is the browser's own and labelled: the first window goes offline and its open stream is stopped (`setOffline`, CDP `Page.stopLoading`). A second window
 *    of the same person retries; the first, back online and still drawing the card, retries too and the server refuses it. Its answer is on the screen, and `your text is kept` is not.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";

test.setTimeout(15 * 60_000);

type Event = { type: string; sequence: number; turn_id: string | null; attempt_id: string | null; payload: Record<string, any> };

const pathOf = (url: string) => new URL(url).pathname;

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const activity = async (context: BrowserContext, sessionId: string) => (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[];
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const card = (page: Page) => page.locator("[data-recover='stopped']");
const stopButton = (page: Page) => page.getByRole("button", { name: "Stop", exact: true });
const retryPost = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && /\/turns\/[^/]+\/retry$/.test(pathOf(r.url())));

/** The stream attempts of one page and how each ended (QE-P19A-conflict). */
function streamLog(page: Page) {
  const attempts: { failed: string | null }[] = [];
  const isEvents = (url: string) => /\/ai-native\/sessions\/[^/]+\/events$/.test(pathOf(url));
  page.on("request", (request) => {
    if (isEvents(request.url())) attempts.push({ failed: null });
  });
  page.on("requestfailed", (request) => {
    if (!isEvents(request.url())) return;
    const open = [...attempts].reverse().find((attempt) => attempt.failed === null);
    if (open) open.failed = request.failure()?.errorText ?? "failed";
  });
  return attempts;
}

/** A stopped turn, by the person's Send and Stop on 01; returns the session and the stopped agent turn. */
async function stoppedTurn(page: Page, context: BrowserContext) {
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill("scenario:long_stream");
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("Working on a long answer", { timeout: 120_000 });
  await expect(stopButton(page)).toBeEnabled({ timeout: 60_000 });
  await stopButton(page).click();
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 120_000, intervals: [1_000] }).toBe("STOPPED");
  const cancelled = (await activity(context, sessionId)).filter((event) => event.type === "turn.cancelled").at(-1)!;
  expect(cancelled.payload.requested_by).toBe("USER");
  return { sessionId, turnId: cancelled.turn_id!, attemptId: cancelled.attempt_id! };
}

test("QE-P23-stopped-retry: on 02, 03, 04, 05 and 06 a stopped turn draws its card after a reload, says who stopped it, and Retry turn starts a new attempt of the same turn", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  for (const [name, path] of [["02", "write"], ["03", "refine"], ["04", "verify"], ["05", "read-results"], ["06", "next"]] as const) {
    const { sessionId, turnId, attemptId } = await stoppedTurn(page, context);
    await page.goto(`${ROOT}/${path}/${sessionId}`);
    await page.reload();
    await expect(card(page)).toBeVisible({ timeout: 60_000 });
    await expect(card(page)).toContainText("agent stopped");
    await expect(card(page).locator("[data-reason-detail]")).toContainText("stopped by you");
    const row = ((await snapshotOf(context, sessionId)).available_actions as { action_id: string; enabled: boolean; target_ref: string | null }[]).find((item) => item.action_id === "turns.retry");
    expect(row?.enabled, "the server offers the retry").toBe(true);
    expect(row?.target_ref).toBe(turnId);
    const retry = card(page).getByRole("button", { name: "Retry turn" });
    await expect(retry).toBeEnabled({ timeout: 30_000 });
    const posted = retryPost(page);
    await retry.click();
    const answer = await posted;
    expect(answer.status(), await answer.text().catch(() => "")).toBeLessThan(300);
    expect(pathOf(answer.url())).toBe(`${API}/turns/${turnId}/retry`);
    expect(Object.keys(answer.request().postDataJSON() as object)).toEqual(["idempotency_key"]);
    await expect.poll(async () => (await activity(context, sessionId)).filter((event) => event.type === "turn.started" && event.turn_id === turnId && event.attempt_id !== attemptId).length, { timeout: 120_000, intervals: [1_000] }).toBeGreaterThan(0);
    await expect(card(page)).toHaveCount(0, { timeout: 60_000 });
    assertions.push(`${name} /${path}/${sessionId}: the stopped card after a reload, "stopped by you", Retry turn on the snapshot's row → POST ${pathOf(answer.url())} ${answer.status()}, a new attempt of ${turnId} started (GET activity), the card is gone`);
    persistence.push(`${name}: the card is drawn after page.reload(), before the Retry`);
    /* long_stream hangs on every attempt: the person stops it on 01, so no stream stays open behind the next round. */
    await page.goto(`${ROOT}/s/${sessionId}`);
    await expect(stopButton(page)).toBeEnabled({ timeout: 60_000 });
    await stopButton(page).click();
    await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 120_000, intervals: [1_000] }).toBe("STOPPED");
  }

  writeReceipt({
    test_id: "QE-P23-stopped-retry", mapped_requirement_ids: ["F45", "QF-SH-10"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [], persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/sessions/{id}/activity`, `GET ${API}/sessions/{id}/snapshot turns.retry`, `POST ${API}/turns/{id}/retry`],
    limitation: "a stop by the person only; a policy stop's words are unit-tested (s12P23StoppedRetry), its Retry is not driven here. The consent card's ownership of Retry is not reached: the cell has no CONSENT_REQUIRED class",
  });
  await context.close();
});

test("QE-P23-retry-refused: a stale window's Retry is refused; the banner says what the server answered and `your text is kept` is not on the screen", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const attempts = streamLog(page);

  const { sessionId, turnId } = await stoppedTurn(page, context);
  await page.reload();
  await expect(card(page)).toBeVisible({ timeout: 60_000 });
  const retry = card(page).getByRole("button", { name: "Retry turn" });
  await expect(retry).toBeEnabled({ timeout: 30_000 });

  const otherContext: BrowserContext = await signedIn(browser, "cell-admin");
  const other = await otherContext.newPage();
  const otherNetwork = observe(other);
  await other.goto(`${ROOT}/s/${sessionId}`);
  await expect(card(other)).toBeVisible({ timeout: 60_000 });

  /* The labelled browser-side fault: the first window reads nothing while the second retries. */
  const opened = attempts.length;
  await context.setOffline(true);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Page.stopLoading");
  await expect(page.locator("[data-reconnect]")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => attempts.slice(opened).filter((attempt) => attempt.failed).length, { timeout: 90_000, intervals: [100] }).toBeGreaterThanOrEqual(3);
  await cdp.detach();
  const posted = retryPost(other);
  await card(other).getByRole("button", { name: "Retry turn" }).click();
  expect((await posted).status()).toBeLessThan(300);
  await expect.poll(async () => (await snapshotOf(otherContext, sessionId)).axes.task, { timeout: 60_000, intervals: [500] }).toBe("RUNNING");
  await context.setOffline(false);

  const refused = retryPost(page);
  await retry.click();
  const answer = await refused;
  expect(answer.status()).toBe(409);
  const body = await answer.json();
  expect(body.error?.code).toBe("AI_NATIVE_TURN_NOT_RETRYABLE");
  expect(pathOf(answer.url())).toBe(`${API}/turns/${turnId}/retry`);
  const banner = page.locator(".an-banner[role='alert']").filter({ hasText: "retry refused" });
  await expect(banner).toContainText("retry refused · AI_NATIVE_TURN_NOT_RETRYABLE · ", { timeout: 30_000 });
  await expect(page.locator("[data-send-refusal]")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("your text is kept");
  assertions.push(`stale window: Retry turn → POST retry ${answer.status()} ${body.error.code}; the screen says "${(await banner.textContent())?.replace(/\s+/g, " ").trim()}"; no composer refusal, "your text is kept" is not drawn`);

  await page.reload();
  await expect(card(page)).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 60_000, intervals: [1_000] }).toBe("RUNNING");
  const started = new Set((await activity(context, sessionId)).filter((event) => event.type === "turn.started" && event.turn_id === turnId).map((event) => event.attempt_id));
  expect(started.size, "the refused Retry started nothing: the first attempt and the second window's").toBe(2);
  assertions.push(`after page.reload(): no stopped card, task RUNNING, GET activity ${started.size} attempts of ${turnId}: the refused Retry started nothing`);
  await expect(stopButton(page)).toBeEnabled({ timeout: 60_000 });
  await stopButton(page).click();
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 120_000, intervals: [1_000] }).toBe("STOPPED");

  writeReceipt({
    test_id: "QE-P23-retry-refused", mapped_requirement_ids: ["F46", "QF-SH-10"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...otherNetwork.entries], canonical_run_refs: [],
    persistence_assertion_refs: ["after page.reload(): the card is gone, GET activity counts the attempts, the refused Retry added none"],
    expected_source_refs: [`POST ${API}/turns/{id}/retry (the server's code)`, `GET ${API}/sessions/{id}/snapshot`, `GET ${API}/sessions/{id}/activity`],
    limitation: "the stale window is the labelled browser fault of QE-P19A-conflict (offline plus Page.stopLoading on the first window); nothing on the cell was changed",
  });
  await otherContext.close();
  await context.close();
});
