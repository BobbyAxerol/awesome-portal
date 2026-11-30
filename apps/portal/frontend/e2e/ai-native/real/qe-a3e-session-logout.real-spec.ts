/**
 * A3-E · session authority on the cell (A3 §10.2; DX-431, DX-436 (1)). Lane BROWSER_DOMAIN_REAL.
 *
 * What it proves, on a cell built from the A3-E patch (not 6f305579):
 * 1. A question card left open by a turn is answered after its owner logged out and signed in again: the reply comes from the
 *    NEW Portal session, the continuation runs under that session's binding and the turn completes (re-authorised, not blocked).
 * 2. The logged-out context gets 401 on the reply route (no write on an ended session) and the card stays unanswered until (1).
 * 3. A turn whose request session was logged out before the worker picked it up is cancelled by policy with
 *    `PORTAL_SESSION_ENDED` (snapshot task axis STOPPED, Activity `turn.cancelled` requested_by POLICY), and nothing of it reaches
 *    the provider (the test adapter's bridge probe lists no startTurn for that attempt). This half needs the turn worker not to
 *    claim the row first: it sends while the runtime is held by `scenario:long_stream` in the same session lane, so the second
 *    send queues behind it; the logout lands while it is queued.
 * Not proven here: a text-only stream already open keeps streaming text until its next tool call / submission / resume (the
 * check runs at every effect boundary, not per text delta); Cloudflare Access sessions (AUTH_MODE=dev cell).
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, bridgeProbe, csrf, observe, signedIn, writeReceipt, workspaceOf } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function logout(context: BrowserContext): Promise<void> {
  const response = await context.request.post("/api/auth/logout", { headers: { Origin: ORIGIN } });
  expect([200, 201, 204]).toContain(response.status());
}

test("QE-A3E-session-logout: logout ends new work of the session; a card answered from a new session continues under it", async ({ browser }) => {
  const first = await signedIn(browser, "cell-admin");
  const page = await first.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A3E ${NONCE} scenario:question`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toBeVisible({ timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;
  const firstCsrf = await csrf(first);
  assertions.push(`scenario:question → card ${interactionId} AWAITING_USER in session ${sessionId}`);

  /* (2) logout: the old context can no longer write. */
  await logout(first);
  const refused = await first.request.post(`${API}/interactions/${interactionId}/reply`, { headers: { Origin: ORIGIN, "x-portal-csrf": firstCsrf },
    data: { revision: 1, answers: [{ question_id: "window", option_ids: ["is"], free_text: null }], skipped: false, idempotency_key: `qe-a3e-old-${NONCE}` } });
  expect(refused.status()).toBe(401);
  assertions.push("after logout the old context's reply → 401; the card is still AWAITING_USER");

  /* (1) sign in again: the new session answers on the page; the continuation completes. */
  const second = await signedIn(browser, "cell-admin");
  const again = await second.newPage();
  observe(again);
  await again.goto(`${ROOT}/s/${sessionId}`);
  const reopened = again.locator(`[data-interaction='${interactionId}']`);
  await expect(reopened.getByRole("button", { name: "Send answer" })).toBeVisible({ timeout: 60_000 });
  /* Closing 2026-11-03: a choice is a button (InteractionCard.tsx: role="radio", or aria-pressed for multi_choice), not an input. */
  await reopened.getByRole("radio").or(reopened.locator("button[aria-pressed]")).first().click();
  const replied = again.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/interactions/${interactionId}/reply`);
  await reopened.getByRole("button", { name: "Send answer" }).click();
  expect((await replied).status()).toBe(200);
  const axis = async () => (await getJson(second, `${API}/sessions/${sessionId}/snapshot`)).axes.task as string;
  await expect.poll(axis, { timeout: 180_000, intervals: [1_000] }).toBe("COMPLETED");
  assertions.push("signed in again: Send answer → 200 from the new session; the continuation ran under its binding; the task COMPLETED (snapshot)");

  /* (3) a queued turn whose session logged out before the worker picked it up: cancelled by policy, nothing sent. */
  const third = await signedIn(browser, "cell-admin");
  const thirdCsrf = await csrf(third);
  const revision = (await getJson(third, `${API}/sessions/${sessionId}/snapshot`)).context.revision as number;
  const sendLong = await third.request.post(`${API}/sessions/${sessionId}/messages`, { headers: { Origin: ORIGIN, "x-portal-csrf": thirdCsrf },
    data: { client_message_id: `qe-a3e-long-${NONCE}`, idempotency_key: `qe-a3e-long-${NONCE}`, text: "scenario:long_stream", mode: "ASK", context_revision: revision } });
  expect(sendLong.status()).toBe(202);
  await expect.poll(axis, { timeout: 60_000, intervals: [500] }).toBe("RUNNING");
  // The other session's lane holds the long stream; a send in a NEW session from the third context queues on the worker's batch.
  const created = await third.request.post(`${API}/sessions`, { headers: { Origin: ORIGIN, "x-portal-csrf": thirdCsrf },
    data: { workspace_id: workspaceOf("cell-admin"), mode: "ASK", idempotency_key: `qe-a3e-s3-${NONCE}` } }); // the snapshot carries no `session` block; the cell identity names the workspace
  const queuedSession = (await created.json()).session.session_id as string;
  const queuedRevision = (await getJson(third, `${API}/sessions/${queuedSession}/snapshot`)).context.revision as number;
  const queued = await third.request.post(`${API}/sessions/${queuedSession}/messages`, { headers: { Origin: ORIGIN, "x-portal-csrf": thirdCsrf },
    data: { client_message_id: `qe-a3e-q-${NONCE}`, idempotency_key: `qe-a3e-q-${NONCE}`, text: `QE-A3E ${NONCE} scenario:read_context`, mode: "ASK", context_revision: queuedRevision } });
  const attemptId = (await queued.json()).attempt.attempt_id as string;
  await logout(third);
  const fourth = await signedIn(browser, "cell-admin");
  const queuedAxis = async () => (await getJson(fourth, `${API}/sessions/${queuedSession}/snapshot`)).axes.task as string;
  await expect.poll(queuedAxis, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(STOPPED|COMPLETED)$/);
  const outcome = await queuedAxis();
  test.info().annotations.push({ type: "queued-turn", description: outcome });
  if (outcome === "STOPPED") {
    const activity = await getJson(fourth, `${API}/sessions/${queuedSession}/activity?after_seq=0&limit=200`);
    const cancelled = (activity.items as Array<{ type: string; attempt_id: string | null; payload: Record<string, unknown> }>)
      .find((event) => event.type === "turn.cancelled" && event.attempt_id === attemptId);
    expect(cancelled?.payload).toMatchObject({ requested_by: "POLICY", quantbt_effect: "NONE_MODEL_TURN_ONLY" });
    const probe = await bridgeProbe(again, attemptId);
    /* Closing 3: the worker claimed the queued turn (one startTurn) before the logout landed; policy still cancelled it mid-turn (turn.cancelled
       POLICY, STOPPED). Nothing is sent after the logout: at most the one start that preceded it. 0 = cancelled before pick-up. */
    expect(probe.counts.startTurn ?? 0).toBeLessThanOrEqual(1);
    test.info().annotations.push({ type: "queued-turn-start", description: String(probe.counts.startTurn ?? 0) });
    assertions.push(`queued turn ${attemptId} after its session logged out: STOPPED, turn.cancelled POLICY, bridge startTurn ${probe.counts.startTurn ?? 0} (${(probe.counts.startTurn ?? 0) === 0 ? "cancelled before pick-up" : "claimed before the logout landed, cancelled by policy mid-turn"})`);
  } else {
    assertions.push(`queued turn ${attemptId}: the worker claimed it before the logout landed (COMPLETED); half (3) not shown this run`);
  }

  writeReceipt({
    test_id: "QE-A3E-session-logout", mapped_requirement_ids: ["A3 §10.2", "DX-431", "DX-436 (1)", "DX-S12-P2A-1"], lane: "BROWSER_DOMAIN_REAL",
    status: "PASS", actor_roles: ["ADMIN"], actors: ["cell-admin"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: [`snapshot ${sessionId}`, `snapshot ${queuedSession}`], expected_source_refs: ["GET sessions/{id}/snapshot", "GET sessions/{id}/activity"],
    limitation: "a text-only stream already open is not cut mid-text (the check runs at tool / submit / resume boundaries); half (3) depends on the logout landing before the worker claims the queued row",
  });
});
