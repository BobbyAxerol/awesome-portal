/**
 * Question cards on the cell (S12-P19, QF-SH-11, QF-SH-12): a free-text answer, a choice with free text, and Skip on an optional question. Lane BROWSER_DOMAIN_REAL; the scripted
 * TEST_ADAPTER asks and continues, every answer is the person's click and typing. Compared with: the reply body, Activity, the model's continuation (it reads the stored answer).
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

const pathOf = (url: string) => new URL(url).pathname;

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

async function activityItems(context: BrowserContext, sessionId: string) {
  return (await getJson(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items as { sequence: number; type: string; task_id: string | null; payload: Record<string, any> }[];
}

const reply = (page: Page, interactionId: string) => page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/interactions/${interactionId}/reply`);
const answeredEvents = async (context: BrowserContext, sessionId: string, interactionId: string) =>
  (await activityItems(context, sessionId)).filter((event) => event.type === "interaction.answered" && event.payload.interaction_id === interactionId);

test("QE-P19A-reply: a free-text answer and a choice with free text reach the model as typed, close the card, and read back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A reply ${NONCE} scenario:question`, /^WAITING_INPUT$/);

  /* Free text alone. */
  let card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const firstId = (await card.getAttribute("data-interaction"))!;
  const free = card.getByRole("textbox", { name: /^Free text answer/ });
  await expect(card.getByRole("button", { name: "Send answer" })).toBeDisabled();
  const typed = `holdout-${NONCE}`;
  await free.fill(typed);
  await expect(card.getByRole("button", { name: "Send answer" })).toBeEnabled();
  const first = reply(page, firstId);
  await card.getByRole("button", { name: "Send answer" }).click();
  const firstResponse = await first;
  expect(firstResponse.status(), await firstResponse.text()).toBeLessThan(300);
  const firstBody = firstResponse.request().postDataJSON();
  expect(firstBody.answers).toEqual([expect.objectContaining({ option_ids: [], free_text: typed })]);
  await expect(card.locator("[data-closed-reason]")).toContainText("answered", { timeout: 60_000 });
  await expect(page.locator("main")).toContainText(`You answered free text ("${typed}"); an answer is context only, nothing was approved or run.`, { timeout: 120_000 });
  await settled(context, sessionId);
  expect((await answeredEvents(context, sessionId, firstId)).map((event) => event.payload.status)).toEqual(["ANSWERED"]);
  assertions.push(`free text "${typed}" typed in the card (Send answer disabled until then) → reply ${firstResponse.status()} with option_ids [] and the text; the model's continuation quotes it from the stored answer; Activity interaction.answered ANSWERED; card closed: "${(await card.locator("[data-closed-reason]").textContent())?.trim()}"`);

  /* A choice and free text together. */
  await send(page, "scenario:question");
  card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card.getByRole("button", { name: "Send answer" })).toBeVisible({ timeout: 120_000 });
  const secondId = (await card.getAttribute("data-interaction"))!;
  expect(secondId).not.toBe(firstId);
  await card.getByRole("radio", { name: "Out-of-sample" }).check();
  await card.getByRole("textbox", { name: /^Free text answer/ }).fill(`second-${NONCE}`);
  const second = reply(page, secondId);
  await card.getByRole("button", { name: "Send answer" }).click();
  const secondResponse = await second;
  expect(secondResponse.status(), await secondResponse.text()).toBeLessThan(300);
  expect(secondResponse.request().postDataJSON().answers).toEqual([expect.objectContaining({ option_ids: ["oos"], free_text: `second-${NONCE}` })]);
  await expect(page.locator("main")).toContainText(`You answered oos ("second-${NONCE}"); an answer is context only, nothing was approved or run.`, { timeout: 120_000 });
  await settled(context, sessionId);
  assertions.push("Out-of-sample plus free text → reply with option_ids [oos] and the text; the continuation names both");

  /* After a reload the cards are closed and the continuations are the server's. */
  await page.reload();
  for (const id of [firstId, secondId]) {
    const closed = page.locator(`[data-interaction='${id}'] [data-closed-reason]`);
    await expect(closed).toContainText("answered", { timeout: 60_000 });
    await expect(page.locator(`[data-interaction='${id}']`).getByRole("button", { name: "Send answer" })).toHaveCount(0);
  }
  await expect(page.locator("main")).toContainText(`("${typed}")`);
  await expect(page.locator("main")).toContainText(`("second-${NONCE}")`);
  const snapshot = await snapshotOf(context, sessionId);
  expect(JSON.stringify(snapshot.pending_attention ?? [])).not.toContain(secondId);
  assertions.push("after page.reload(): both cards closed with no reply control, both continuations on screen, nothing pending in the snapshot");

  writeReceipt({
    test_id: "QE-P19A-reply", mapped_requirement_ids: ["QF-SH-11"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): closed cards and the continuations from the server's history", "GET /sessions/{id}/activity interaction.answered", "GET /sessions/{id}/snapshot pending_attention"],
    expected_source_refs: ["POST /interactions/{id}/reply body and answer", "the scripted continuation, which reads the stored answer through the bridge"],
    limitation: "the question is the scripted card; a choice-only answer is QE-J05; the labels Pin an alpha / Discuss generally / Yes switch to Build of a real model's questions are model text, not scripted here",
  });
  await context.close();
});

test("QE-P19A-skip: Skip exists only on an optional question, records SKIPPED, assumes nothing and reads back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* A required question offers no Skip. */
  const sessionId = await openSession(page, context, `QE-P19A skip ${NONCE} scenario:question`, /^WAITING_INPUT$/);
  let card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card.getByRole("button", { name: "Send answer" })).toBeVisible({ timeout: 120_000 });
  await expect(card.getByRole("button", { name: "Skip" })).toHaveCount(0);
  await card.getByRole("button", { name: "Cancel question" }).click();
  await card.locator("[data-cancel-go]").click();
  await settled(context, sessionId);
  assertions.push("a required question draws Send answer and Cancel question, no Skip");

  /* An optional one does. */
  await send(page, "scenario:question required=false");
  card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card.getByRole("button", { name: "Skip" })).toBeVisible({ timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;
  await settled(context, sessionId, /^WAITING_INPUT$/);
  const experiments = async () => ((await getJson(context, `${API}/experiments?session_id=${sessionId}`)).items ?? []).length as number;
  const answer = reply(page, interactionId);
  await card.getByRole("button", { name: "Skip" }).click();
  const response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const body = response.request().postDataJSON();
  expect(body.skipped).toBe(true);
  expect(body.answers ?? []).toEqual([]);
  await expect(card.locator("[data-closed-reason]")).toContainText("skipped", { timeout: 60_000 });
  await expect(page.locator("main")).toContainText("You skipped the question; I will not assume an answer and nothing was started.", { timeout: 120_000 });
  await settled(context, sessionId);
  expect((await answeredEvents(context, sessionId, interactionId)).map((event) => event.payload.status)).toEqual(["SKIPPED"]);
  expect(await experiments()).toBe(0);
  assertions.push(`Skip → reply ${response.status()} {skipped: true}, no answers; Activity interaction.answered SKIPPED; the continuation says it assumes nothing; no experiment in the session; card: "${(await card.locator("[data-closed-reason]").textContent())?.trim()}"`);

  await page.reload();
  const again = page.locator(`[data-interaction='${interactionId}']`);
  await expect(again.locator("[data-closed-reason]")).toContainText("skipped", { timeout: 60_000 });
  await expect(again.getByRole("button", { name: "Skip" })).toHaveCount(0);
  await expect(page.locator("main")).toContainText("You skipped the question;");
  assertions.push("after page.reload(): the card reads skipped, no reply control, the continuation is there");

  writeReceipt({
    test_id: "QE-P19A-skip", mapped_requirement_ids: ["QF-SH-12"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the closed card and the continuation", "GET /sessions/{id}/activity interaction.answered SKIPPED"],
    expected_source_refs: ["POST /interactions/{id}/reply body and answer", "GET /experiments?session_id (none)", "the scripted continuation, which reads the stored SKIPPED answer"],
    limitation: "the optional question is scripted with required=false",
  });
  await context.close();
});
