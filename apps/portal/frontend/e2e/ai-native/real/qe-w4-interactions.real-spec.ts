/**
 * QE-T028 · QF-SH-15 and QE-T054 · QF-SH-13 on the cell (A2 §12.2, §17).
 *
 * Suggestion: the scripted model offers a suggestion card; the person clicks
 * an option and sends it. The reply goes through interactions.reply only:
 * no approval, experiment, command or run request is sent, the run count of
 * the session's workspace and its experiments are unchanged, and the model's
 * continuation says the answer is context only.
 *
 * Cancel: the scripted model asks a question; the person cancels it through
 * the card's own confirm. The server records it CANCELLED (no answer); the
 * card's reply controls are gone in this tab, in a second tab that had it
 * open, and after a reload. A late reply to the cancelled card (a stale
 * client, sent from the browser context through the API: the screen offers no
 * control for it) is refused typed and records nothing.
 * Lane BROWSER_DOMAIN_REAL (scripted TEST_ADAPTER; negative half F).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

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
  return (page.items as { type: string; sequence?: number; payload: Record<string, unknown> }[])
    .filter((event) => event.type.startsWith("interaction.") && JSON.stringify(event.payload).includes(interactionId));
}

async function runCount(context: BrowserContext, workspaceId: string): Promise<number> {
  const body = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceId}&limit=200`)).json();
  return ((body.items ?? body.rows ?? []) as unknown[]).length;
}

const DISPATCH = /\/(approvals|experiments|plans|commands|cancel-run|batches)(\/|$)|\/research\/runs$|\/quantbt\/runs$/;

test("QE-T028 · QF-SH-15: a suggestion click replies as context only and dispatches nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-T028 ${NONCE} scenario:suggestion`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const workspaceId = snapshot.workspace_id as string;
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Suggested next step", { timeout: 120_000 });
  await expect(card).toContainText("suggestion");
  const interactionId = (await card.getAttribute("data-interaction"))!;
  const runsBefore = await runCount(context, workspaceId);
  const experimentsBefore = ((await (await context.request.get(`${API}/experiments?session_id=${sessionId}`)).json()).items ?? []).length;
  const mark = network.entries.length;

  await card.getByRole("radio", { name: /^Prepare a probe/ }).click();
  const replied = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/interactions/${interactionId}/reply`);
  await card.getByRole("button", { name: "Send answer" }).click();
  const replyResponse = await replied;
  expect(replyResponse.status()).toBeLessThan(300);
  await expect(card.locator("[data-closed-reason]")).toContainText("answered · Prepare a probe", { timeout: 60_000 });
  await expect(page.locator("main")).toContainText("You answered probe; an answer is context only, nothing was approved or run. Effect CONTEXT_ONLY, revision 1. Preparing a probe still needs your Check plan and approval.", { timeout: 120_000 });
  await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 60_000 }).toMatch(/^(IDLE|COMPLETED)$/);

  const writes = network.entries.slice(mark).filter((entry) => entry.method !== "GET");
  expect(writes.map((entry) => `${entry.method} ${entry.path}`)).toEqual([`POST ${API}/interactions/${interactionId}/reply`]);
  expect(network.entries.filter((entry) => entry.method !== "GET" && DISPATCH.test(entry.path))).toEqual([]);
  expect(await runCount(context, workspaceId)).toBe(runsBefore);
  expect(((await (await context.request.get(`${API}/experiments?session_id=${sessionId}`)).json()).items ?? []).length).toBe(experimentsBefore);
  const after = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect(JSON.stringify(after.pending_attention)).not.toContain(interactionId);
  assertions.push(`scenario:suggestion on 01 (${sessionId}) → suggestion card ${interactionId}; the person clicks "Prepare a probe…" and Send answer → the only write is POST interactions/{id}/reply ${replyResponse.status()}; no approval / experiment / plan / command / run request; runs of ${workspaceId} ${runsBefore} → ${runsBefore}; experiments of the session ${experimentsBefore} → ${experimentsBefore}; the continuation says nothing was approved or run`);

  await page.reload();
  const again = page.locator(`[data-interaction='${interactionId}']`);
  /* interaction.answered carries the status, not the choice (session.contract.ts AiNativeInteractionAnsweredPayloadSchema): after a reload the
     card says it was answered and that the recorded choice is not in this view (B7), never a choice it cannot read. */
  await expect(again.locator("[data-closed-reason]")).toHaveText(/^answered · (Prepare a probe|the recorded choice is not in this view)/, { timeout: 60_000 });
  const reloadedReason = (await again.locator("[data-closed-reason]").textContent())?.trim();
  await expect(again.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  const events = await interactionEvents(context, sessionId, interactionId);
  expect(JSON.stringify(events)).toContain("ANSWERED");
  assertions.push(`after page.reload() the card reads "${reloadedReason}" (interaction.answered ANSWERED in Activity; the event carries no choice) and offers no reply control`);

  writeReceipt({ test_id: "QE-W4-suggestion-no-dispatch",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T028", "QF-SH-15"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the suggestion card's answered state read from the server", "GET /ai-native/sessions/{id}/activity (interaction.answered ANSWERED)"],
    expected_source_refs: ["GET /quantbt/runs?workspace_id=… (run count before / after)", "GET /ai-native/experiments?session_id=… (none made)", "GET /ai-native/sessions/{id}/snapshot (task settled, no pending attention)", "the page's network log (no approval / dispatch request)"],
    limitation: "the suggestion card is the scripted TEST_ADAPTER suggestion scenario; the question half of QE-T028 is QE-J05" });
  await context.close();
});

test("QE-T054 · QF-SH-13: a cancelled question is CANCELLED on the server, its reply controls are gone everywhere, and a late reply is refused", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-T054 ${NONCE} scenario:question`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;

  /* A second tab has the open card too. */
  const second = await context.newPage();
  const secondNetwork = observe(second);
  await second.goto(`${ROOT}/s/${sessionId}`);
  const secondCard = second.locator(`[data-interaction='${interactionId}']`);
  await expect(secondCard.getByRole("button", { name: "Send answer" })).toBeVisible({ timeout: 60_000 });

  /* The person cancels: the trigger, then the confirm's own button; one request; the card changes with the server's row. */
  await card.getByRole("button", { name: "Cancel question" }).click();
  const confirm = card.locator("[data-cancel-confirm]");
  await expect(confirm).toContainText("No answer or default is recorded and nothing is granted.");
  const cancelled = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/interactions/${interactionId}/cancel`);
  await confirm.locator("[data-cancel-go]").click();
  const cancelResponse = await cancelled;
  expect(cancelResponse.status(), await cancelResponse.text()).toBeLessThan(300);
  await expect(card.locator("[data-closed-reason]")).toContainText("cancelled · no answer recorded · the task stopped", { timeout: 60_000 });
  await expect(card.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Cancel question" })).toHaveCount(0);
  const serverEvents = await interactionEvents(context, sessionId, interactionId);
  expect(JSON.stringify(serverEvents)).toContain("CANCELLED");
  expect(JSON.stringify(serverEvents)).not.toContain("\"ANSWERED\"");
  assertions.push(`scenario:question → card ${interactionId}; Cancel question → confirm → POST cancel ${cancelResponse.status()}; the card reads "cancelled · no answer recorded · the task stopped" and offers no Send answer / Cancel; Activity carries the CANCELLED row, no ANSWERED`);

  /* The other tab follows the server: no reply control left there either (or, if it never heard, its reply is refused typed). */
  const secondOutcome = await expect(secondCard.locator("[data-closed-reason]")).toContainText("cancelled", { timeout: 60_000 }).then(() => "followed", () => "stale");
  if (secondOutcome === "followed") {
    await expect(secondCard.getByRole("button", { name: "Send answer" })).toHaveCount(0);
    assertions.push("the second tab, open on the same card, turned to \"cancelled\" from the event stream; its Send answer is gone");
  } else {
    await secondCard.getByRole("radio", { name: "In-sample" }).click();
    const refused = second.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/interactions/${interactionId}/reply`);
    await secondCard.getByRole("button", { name: "Send answer" }).click();
    const answer = await refused;
    expect(answer.status()).toBe(409);
    assertions.push(`the second tab never heard the cancel; its Send answer → ${answer.status()} (refused, nothing recorded)`);
  }

  /* A late reply from a stale client (API from the browser context: the screen offers no such control) is refused typed. */
  const late = await context.request.post(`${API}/interactions/${interactionId}/reply`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { revision: 1, answers: [{ question_id: "window", option_ids: ["is"], free_text: null }], skipped: false, idempotency_key: `qe-t054-late-${NONCE}` } });
  const lateBody = await late.json().catch(() => ({}));
  expect(late.status()).toBe(409);
  expect(lateBody.error?.code).toBe("AI_NATIVE_INTERACTION_SUPERSEDED");
  const afterLate = await interactionEvents(context, sessionId, interactionId);
  expect(afterLate.length).toBe(serverEvents.length);
  assertions.push(`late reply to the cancelled card (stale client, through the API) → ${late.status()} ${lateBody.error?.code}; no interaction event added (${serverEvents.length} → ${afterLate.length})`);

  /* Reload: still cancelled from the server, no reply control. */
  await page.reload();
  const reloaded = page.locator(`[data-interaction='${interactionId}']`);
  await expect(reloaded.locator("[data-closed-reason]")).toContainText("cancelled · no answer recorded · the task stopped", { timeout: 60_000 });
  await expect(reloaded.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  assertions.push("after page.reload() the card is still cancelled (read from the server) with no reply control");
  network.entries.push(...secondNetwork.entries);
  await second.close();

  writeReceipt({ test_id: "QE-W4-question-cancel-refused",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T054", "QF-SH-13"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the cancelled card read from the server", "GET /ai-native/sessions/{id}/activity (CANCELLED row; no ANSWERED; the late reply added nothing)"],
    expected_source_refs: ["POST /ai-native/interactions/{id}/cancel response", "POST /ai-native/interactions/{id}/reply late → 409 AI_NATIVE_INTERACTION_SUPERSEDED", "GET /ai-native/sessions/{id}/activity"],
    limitation: "expiry is off on this cell (AI_NATIVE_INTERACTION_TTL_MS unset, cards never expire; changing it is an owner flag): the expired half of QE-T054 stays on the unit tests (ai-native-s12-p2a-controls.spec.ts:340/:383); the late reply after a revoke is QE-J09; the late reply here is sent through the API from the signed-in browser context because the screen rightly offers no control for it" });
  await context.close();
});
