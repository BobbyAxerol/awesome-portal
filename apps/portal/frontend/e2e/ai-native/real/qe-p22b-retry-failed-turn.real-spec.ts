/**
 * F39 · a failed agent turn offers Retry turn on 03, 04 and 06 (S12-P22B). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Needs the images with the S12-P22B fix: on an older cell 03 draws no card and the spec fails there.
 *
 * On 03 the person sends scenario:once_then_fail: the model fails after the committed proposal, PROVIDER_UNAVAILABLE, and the snapshot's task axis reads WAITING_INPUT. After a reload 03 draws the failure's label and the
 * server's message with Retry turn; the person's Retry sends the turn's own retry, and the turn closes on the same proposal. On 04 and 06 the person sends scenario:err_provider_unavailable (the first attempt fails) and retries there.
 *
 * Setup through the API (not under test): the draft, its pin and the session's Build mode.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(12 * 60_000);

type Event = { type: string; sequence: number; turn_id: string | null; payload: Record<string, any> };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function activity(context: BrowserContext, sessionId: string): Promise<Event[]> {
  const items: Event[] = [];
  let after = 0;
  for (let round = 0; round < 20; round += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    items.push(...(body.items as Event[]));
    if (!body.has_more || body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const card = (page: Page) => page.locator("[data-recover='failed']");

/** Types the message on the screen open now, waits for the turn.failed it causes and the task axis it leaves, and returns that failure. */
async function failingTurn(page: Page, context: BrowserContext, sessionId: string, message: string) {
  const before = (await activity(context, sessionId)).length;
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(message);
  await sendButton(page).click();
  await expect.poll(async () => (await activity(context, sessionId)).slice(before).some((event) => event.type === "turn.failed"), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 120_000, intervals: [1_000] }).toBe("WAITING_INPUT");
  return (await activity(context, sessionId)).slice(before).filter((event) => event.type === "turn.failed").at(-1)!;
}

/** After a reload: the card names the server's failure; Retry turn sends only its key to the failed turn's own route; the text closes and the card goes, also after a reload. */
async function retried(page: Page, failed: Event, closing: string) {
  await page.reload();
  await expect(card(page)).toBeVisible({ timeout: 60_000 });
  await expect(card(page)).toContainText("provider unavailable");
  await expect(card(page)).toContainText(failed.payload.message_safe as string);
  const retry = card(page).getByRole("button", { name: "Retry turn" });
  await expect(retry).toBeEnabled({ timeout: 30_000 });
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/turns\/[^/]+\/retry$/.test(new URL(r.url()).pathname));
  await retry.click();
  const answer = await posted;
  expect(answer.status(), await answer.text().catch(() => "")).toBeLessThan(300);
  expect(new URL(answer.url()).pathname).toBe(`${API}/turns/${failed.turn_id}/retry`);
  expect(Object.keys(answer.request().postDataJSON() as object)).toEqual(["idempotency_key"]);
  await expect(page.locator("main")).toContainText(closing, { timeout: 120_000 });
  await expect(card(page)).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  await expect(page.locator("main")).toContainText(closing, { timeout: 60_000 });
  await expect(card(page)).toHaveCount(0);
}

test("QE-P22B-retry-failed-turn: after a failed turn 03, 04 and 06 name the failure and offer Retry turn, which starts a new attempt of the same turn", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* Setup. */
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(`QE-P22B ${NONCE}: a session.`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.type === "turn.completed"), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  const made = await (await context.request.post(`${API}/drafts`, { headers: await headers(context), data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p22b-retry-draft-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const built = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, mode: "BUILD" } });
  expect(built.status(), await built.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId} in Build with draft ${draftId} pinned`);
  const proposals = async () => ((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as unknown[]).length;

  /* 03. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  const failed03 = await failingTurn(page, context, sessionId, "scenario:once_then_fail");
  expect(failed03.payload.code).toBe("PROVIDER_UNAVAILABLE");
  expect(await proposals(), "the proposal was committed before the model failed").toBe(1);
  await retried(page, failed03, "Retried; the proposal exists once.");
  expect(await proposals(), "the retry reused the receipt").toBe(1);
  assertions.push(`03: once_then_fail → turn.failed PROVIDER_UNAVAILABLE (${failed03.turn_id}), task WAITING_INPUT; after a reload the card says "provider unavailable" and "${failed03.payload.message_safe}"; Retry turn → POST turns/${failed03.turn_id}/retry with idempotency_key only → "Retried; the proposal exists once."; GET proposals 1 before and after`);
  persistence.push("03: page.reload() with the turn failed draws the card from the server's events; a reload after the retry shows the closing text and no card");

  /* 04 and 06. */
  for (const [name, path] of [["04", "verify"], ["06", "next"]] as const) {
    await page.goto(`${ROOT}/${path}/${sessionId}`);
    const failed = await failingTurn(page, context, sessionId, "scenario:err_provider_unavailable");
    expect(failed.payload.code).toBe("PROVIDER_UNAVAILABLE");
    await retried(page, failed, "Back again; nothing was lost.");
    assertions.push(`${name}: err_provider_unavailable → turn.failed PROVIDER_UNAVAILABLE (${failed.turn_id}), task WAITING_INPUT; after a reload the card and Retry turn; POST turns/${failed.turn_id}/retry → "Back again; nothing was lost."`);
    persistence.push(`${name}: the same two reloads`);
  }

  writeReceipt({ test_id: "QE-P22B-retry-failed-turn", mapped_requirement_ids: ["F39"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [], persistence_assertion_refs: persistence,
    expected_source_refs: ["GET sessions/{id}/activity (turn.failed code and message_safe)", "GET sessions/{id}/snapshot (axes.task)", "GET drafts/{id}/proposals", "POST turns/{id}/retry request and answer"],
    limitation: "scripted TEST_ADAPTER failures; a refused retry and a turn marked not retryable are unit-tested (s12P22bRetry), not driven here" });
  await context.close();
});
