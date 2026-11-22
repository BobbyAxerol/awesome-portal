/**
 * QE-T054 (expired half) · a question card past its TTL on the cell (A2 §12.2, §17; S12-P12). Lane BROWSER_DOMAIN_REAL.
 *
 * Runs only on a cell started with a short question card TTL (`cell.sh ttl <ms>` then `cell.sh up`; the run script passes the
 * same value as QE_INTERACTION_TTL_MS and sets the cell back to 86 400 000 afterwards). The scripted model asks a question; the
 * person does not answer. The turn worker's sweep expires the card (S11-K2): the server records EXPIRED with no answer and stops
 * the task; the card's reply controls are gone in this tab, in a second tab that had it open, and after a reload. A late reply
 * (a stale client, sent from the browser context through the API: the screen offers no control for it) is refused typed with
 * AI_NATIVE_INTERACTION_EXPIRED and records nothing.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TTL_MS = Number(process.env.QE_INTERACTION_TTL_MS ?? "0");
const EXPIRED_LABEL = "Expired · no answer in time";

test.setTimeout(20 * 60_000);

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
}

async function interactionEvents(context: BrowserContext, sessionId: string, interactionId: string) {
  const page = await (await context.request.get(`${API}/sessions/${sessionId}/activity?limit=200`)).json();
  return (page.items as { type: string; payload: Record<string, unknown> }[])
    .filter((event) => event.type.startsWith("interaction.") && JSON.stringify(event.payload).includes(interactionId));
}

async function taskEvents(context: BrowserContext, sessionId: string) {
  const page = await (await context.request.get(`${API}/sessions/${sessionId}/activity?limit=200`)).json();
  return (page.items as { type: string; payload: Record<string, unknown> }[]).filter((event) => event.type === "task.state_changed");
}

test("QE-P12-interaction-expiry: an unanswered question expires on the server after its TTL, its reply controls are gone everywhere, and a late reply is refused EXPIRED", async ({ browser }) => {
  test.skip(!(TTL_MS > 0 && TTL_MS <= 600_000), "needs a cell started with a short question card TTL (cell.sh ttl <ms>; QE_INTERACTION_TTL_MS)");
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P12 ${NONCE} scenario:question`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;
  await expect(card.getByRole("button", { name: "Send answer" })).toBeVisible();
  const openedAt = Date.now();
  assertions.push(`scenario:question → card ${interactionId} AWAITING_USER with Send answer; nobody answers (cell TTL ${TTL_MS} ms)`);

  /* A second tab has the open card too. */
  const second = await context.newPage();
  const secondNetwork = observe(second);
  await second.goto(`${ROOT}/s/${sessionId}`);
  const secondCard = second.locator(`[data-interaction='${interactionId}']`);
  await expect(secondCard.getByRole("button", { name: "Send answer" })).toBeVisible({ timeout: 60_000 });

  /* The sweep expires it: the card turns to the server's EXPIRED with no reply control, from the event stream. */
  await expect(card.locator("[data-closed-reason]")).toContainText(EXPIRED_LABEL, { timeout: TTL_MS + 180_000 });
  const elapsed = Date.now() - openedAt;
  expect(elapsed).toBeGreaterThanOrEqual(TTL_MS - 5_000);
  await expect(card.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Cancel question" })).toHaveCount(0);
  const serverEvents = await interactionEvents(context, sessionId, interactionId);
  expect(JSON.stringify(serverEvents)).toContain("EXPIRED");
  expect(JSON.stringify(serverEvents)).not.toContain("\"ANSWERED\"");
  const stopped = (await taskEvents(context, sessionId)).filter((event) => JSON.stringify(event.payload).includes("INTERACTION_EXPIRED"));
  expect(stopped.length).toBeGreaterThan(0);
  assertions.push(`the card read "${EXPIRED_LABEL}" ${Math.round(elapsed / 1000)} s after it opened (TTL ${Math.round(TTL_MS / 1000)} s + the turn worker's sweep tick), with no Send answer / Cancel question; Activity carries interaction.answered EXPIRED, no ANSWERED, and task.state_changed WAITING_INPUT → STOPPED INTERACTION_EXPIRED`);

  /* The other tab follows the server: no reply control left there either (or, if it never heard, its reply is refused typed). */
  const secondOutcome = await expect(secondCard.locator("[data-closed-reason]")).toContainText(EXPIRED_LABEL, { timeout: 60_000 }).then(() => "followed", () => "stale");
  if (secondOutcome === "followed") {
    await expect(secondCard.getByRole("button", { name: "Send answer" })).toHaveCount(0);
    assertions.push(`the second tab, open on the same card, turned to "${EXPIRED_LABEL}" from the event stream; its Send answer is gone`);
  } else {
    await secondCard.getByRole("radio", { name: "In-sample" }).click();
    const refused = second.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/interactions/${interactionId}/reply`);
    await secondCard.getByRole("button", { name: "Send answer" }).click();
    const answer = await refused;
    expect(answer.status()).toBe(409);
    assertions.push(`the second tab never heard the expiry; its Send answer → ${answer.status()} (refused, nothing recorded)`);
  }

  /* A late reply from a stale client (API from the browser context: the screen offers no such control) is refused typed. */
  const late = await context.request.post(`${API}/interactions/${interactionId}/reply`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { revision: 1, answers: [{ question_id: "window", option_ids: ["is"], free_text: null }], skipped: false, idempotency_key: `qe-p12-expired-late-${NONCE}` } });
  const lateBody = await late.json().catch(() => ({}));
  expect(late.status()).toBe(409);
  expect(lateBody.error?.code).toBe("AI_NATIVE_INTERACTION_EXPIRED");
  const afterLate = await interactionEvents(context, sessionId, interactionId);
  expect(afterLate.length).toBe(serverEvents.length);
  assertions.push(`late reply to the expired card (stale client, through the API) → ${late.status()} ${lateBody.error?.code}; no interaction event added (${serverEvents.length} → ${afterLate.length})`);

  /* Reload: still expired from the server, no reply control. */
  await page.reload();
  const reloaded = page.locator(`[data-interaction='${interactionId}']`);
  await expect(reloaded.locator("[data-closed-reason]")).toContainText(EXPIRED_LABEL, { timeout: 60_000 });
  await expect(reloaded.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  assertions.push("after page.reload() the card is still expired (read from the server) with no reply control");
  network.entries.push(...secondNetwork.entries);
  await second.close();

  writeReceipt({ test_id: "QE-P12-interaction-expiry",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T054"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the expired card read from the server", "GET /ai-native/sessions/{id}/activity (EXPIRED row, the task STOPPED INTERACTION_EXPIRED; no ANSWERED; the late reply added nothing)"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/activity (interaction.answered EXPIRED, task.state_changed INTERACTION_EXPIRED)", "POST /ai-native/interactions/{id}/reply late → 409 AI_NATIVE_INTERACTION_EXPIRED"],
    limitation: `the cell ran with a short question card TTL (${TTL_MS} ms, cell.sh ttl) for this spec only and was set back to the 24 h default after it; the sweep half is driven (the turn worker's tick), the reply-in-the-same-unit half (a reply that reaches a card past its TTL before the sweep) stays on the unit tests (ai-native-s12-p2a-controls.spec.ts); the late reply is sent through the API from the signed-in browser context because the screen rightly offers no control for it` });
  await context.close();
});
