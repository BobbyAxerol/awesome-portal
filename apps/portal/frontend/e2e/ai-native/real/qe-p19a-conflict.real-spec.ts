/**
 * The stale tab and the broken stream on the cell (S12-P19, QF-SH-29, QF-SH-30, the refused half of QF-SH-04 and QF-01-01). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * The fault is the browser's own and labelled: the tab goes offline (`setOffline`, no response is fabricated) and the page's open stream is stopped the way the browser's Stop
 * button stops it (CDP `Page.stopLoading`). Playwright's offline mode alone leaves an open stream up. Nothing on the cell is restarted or reconfigured.
 *
 * A second window of the same person (its own browser context, online) does the writes, with its own clicks, while the first window cannot read them.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(12 * 60_000);

const pathOf = (url: string) => new URL(url).pathname;

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);

async function settled(context: BrowserContext, sessionId: string, state = /^(IDLE|COMPLETED|FAILED|STOPPED)$/) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 120_000, intervals: [500] }).toMatch(state);
}

async function send(page: Page, text: string): Promise<Response> {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await settled(context, sessionId);
  return sessionId;
}

/** The stream attempts of one page: when each started, from which cursor, and how each ended. */
function streamLog(page: Page) {
  const attempts: { at: number; after: string | null; failed: string | null }[] = [];
  const isEvents = (url: string) => /\/ai-native\/sessions\/[^/]+\/events$/.test(pathOf(url));
  page.on("request", (request) => {
    if (isEvents(request.url())) attempts.push({ at: Date.now(), after: new URL(request.url()).searchParams.get("after_seq"), failed: null });
  });
  page.on("requestfailed", (request) => {
    if (!isEvents(request.url())) return;
    const open = [...attempts].reverse().find((attempt) => attempt.failed === null);
    if (open) open.failed = request.failure()?.errorText ?? "failed";
  });
  return attempts;
}

/** The labelled browser-side fault: new requests are refused and the open stream is stopped. Waits until `failures` reopen attempts have failed. */
async function cutStream(page: Page, context: BrowserContext, attempts: ReturnType<typeof streamLog>, failures: number) {
  const before = attempts.length;
  await context.setOffline(true);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Page.stopLoading");
  await expect(page.locator("[data-reconnect]")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => attempts.slice(before).filter((attempt) => attempt.failed).length, { timeout: 90_000, intervals: [100] }).toBeGreaterThanOrEqual(failures);
  await cdp.detach();
  return before;
}

async function secondWindow(browser: Browser, sessionId: string) {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  return { context, page, network: observe(page) };
}

test("QE-P19A-reconnect: a broken stream reopens by itself with a growing delay from its cursor, the missed turn arrives, and the banner's Reconnect opens it at once", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const attempts = streamLog(page);

  const sessionId = await openSession(page, context, `QE-P19A reconnect ${NONCE}: a session.`);
  const other = await secondWindow(browser, sessionId);
  const turns = page.locator("[data-turn][data-role='AGENT']");
  const turnsBefore = await turns.count();
  const lastSeq = async () => {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?limit=200`);
    return (body.items as { sequence: number }[]).at(-1)!.sequence;
  };
  const cursor = await lastSeq();

  /* Automatic backoff: nothing is clicked; the attempts are the browser's own request log. */
  const from = await cutStream(page, context, attempts, 4);
  const banner = page.locator("[data-reconnect]");
  await expect(banner).toContainText("reconnecting");
  await expect(banner).toContainText(`events after cursor ${cursor}`);
  const failedAttempts = attempts.slice(from).filter((attempt) => attempt.failed);
  const gaps = failedAttempts.slice(1).map((attempt, index) => attempt.at - failedAttempts[index]!.at);
  expect(failedAttempts.every((attempt) => attempt.after === String(cursor))).toBe(true);
  expect(gaps[0]!).toBeGreaterThanOrEqual(2_900);
  expect(gaps[0]!).toBeLessThan(5_000);
  expect(gaps[1]!).toBeGreaterThanOrEqual(9_900);
  expect(gaps[2]!).toBeGreaterThanOrEqual(9_900);
  assertions.push(`labelled browser fault (offline + Page.stopLoading): banner "${(await banner.textContent())?.replace(/\s+/g, " ").trim()}"; no click; reopen attempts all from after_seq=${cursor}, each failed ${failedAttempts[0]!.failed}, ${gaps.join(" ms, ")} ms apart (RECONNECT_DELAYS_MS 1000, 3000, 10000 repeating)`);

  /* The second window goes on: a turn the first cannot see. */
  await send(other.page, `QE-P19A reconnect ${NONCE}: a turn while the first window is cut.`);
  await settled(other.context, sessionId);
  await expect(other.page.locator("[data-turn][data-role='AGENT']")).toHaveCount(turnsBefore + 1, { timeout: 60_000 });
  await page.waitForTimeout(500);
  await expect(turns).toHaveCount(turnsBefore);
  const cursorAfter = await lastSeq();
  expect(cursorAfter).toBeGreaterThan(cursor);

  /* Back online: the next attempt opens by itself and the stream replays what was missed. */
  await context.setOffline(false);
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  await expect(turns).toHaveCount(turnsBefore + 1, { timeout: 30_000 });
  await expect(page.locator("main")).toContainText("a turn while the first window is cut.");
  const resumed = attempts.at(-1)!;
  expect(resumed.after).toBe(String(cursor));
  expect(resumed.failed).toBeNull();
  assertions.push(`online, no click: the attempt from after_seq=${resumed.after} stays open, the banner goes, and the turn sent from the second window while cut is drawn (server cursor ${cursor} → ${cursorAfter})`);
  await expect.poll(async () => (await page.locator("footer").textContent()) ?? "", { timeout: 30_000 }).toContain(`cursor ${cursorAfter}`);
  assertions.push(`the footer reads cursor ${cursorAfter}, the server's last Activity sequence`);

  /* The banner's button does not wait for the backoff. */
  await cutStream(page, context, attempts, 3);
  await context.setOffline(false);
  const opened = page.waitForRequest((request) => /\/events$/.test(pathOf(request.url())), { timeout: 5_000 });
  const clickedAt = Date.now();
  await banner.getByRole("button", { name: "Reconnect" }).click();
  await opened;
  const waited = Date.now() - clickedAt;
  expect(waited).toBeLessThan(3_000);
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  assertions.push(`a second cut: Reconnect on the banner opened the stream ${waited} ms after the click, inside the 10 s backoff; the banner is gone`);

  /* The stream is live again, and a reload reads the same history. */
  await send(page, `QE-P19A reconnect ${NONCE}: after the button.`);
  await expect(turns).toHaveCount(turnsBefore + 2, { timeout: 60_000 });
  await settled(context, sessionId);
  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']")).toHaveCount(turnsBefore + 2, { timeout: 60_000 });
  await expect(page.locator("[data-reconnect]")).toHaveCount(0);
  assertions.push(`after page.reload(): ${turnsBefore + 2} agent turns, as the server holds, no banner`);

  await other.context.close();
  writeReceipt({
    test_id: "QE-P19A-reconnect",
    mapped_requirement_ids: ["QF-SH-29"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the agent turns of the session read from the server, no banner"],
    expected_source_refs: ["GET /sessions/{id}/activity (last sequence)", "the page's own GET /sessions/{id}/events attempts (after_seq, time, failure)"],
    limitation: "the fault is the browser's: offline plus Page.stopLoading on the page, labelled; the cut stream resumes by replay from its cursor; the gap path (a terminal ai_native.gap, then snapshot + activity?after_seq) needs 2000 missed events or a server buffer overflow and was not reached",
  });
  await context.close();
});

test("QE-P19A-gap: far past its cursor the server ends the stream with a gap, and the window reads the snapshot and Activity after its cursor, then follows live", async ({ browser }) => {
  test.setTimeout(22 * 60_000);
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const attempts = streamLog(page);
  const frames: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() !== "GET") return;
    if (url.pathname.endsWith("/activity") && url.searchParams.has("after_seq")) frames.push(`activity after_seq=${url.searchParams.get("after_seq")}`);
    if (url.pathname.endsWith("/snapshot")) frames.push("snapshot");
  });

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const bound = (library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[]).find((item) => item.binding?.alpha_id);
  expect(bound, "a COMPLETED run bound to an alpha").toBeTruthy();
  const sessionId = await openSession(page, context, `QE-P19A gap ${NONCE}: a session.`);
  const snapshot0 = await snapshotOf(context, sessionId);
  const headers = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers, data: { expected_revision: snapshot0.context.revision, pin: [{ ref_kind: "RUN", ref: bound!.run_id }, { ref_kind: "ALPHA", ref: bound!.binding!.alpha_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await expect.poll(async () => (await page.locator("footer").textContent()) ?? "", { timeout: 30_000 }).toContain(`cursor ${(await snapshotOf(context, sessionId)).event_cursor}`);
  const cursor = (await snapshotOf(context, sessionId)).event_cursor as number;
  const turnsBefore = await page.locator("[data-turn][data-role='AGENT']").count();

  await cutStream(page, context, attempts, 2);
  const bannerText = (await page.locator("[data-reconnect]").textContent())?.replace(/\s+/g, " ").trim();

  /* Setup (API, not under test): more missed events than one replay holds (200 × 10 pages). The turns are scripted reads through the gateway. */
  let seq = cursor;
  let turns = 0;
  const started = Date.now();
  while (seq < cursor + 2_020 && Date.now() - started < 14 * 60_000) {
    const state = await snapshotOf(context, sessionId);
    const posted = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers,
      data: { client_message_id: randomUUID(), idempotency_key: randomUUID(), text: `scenario:read_more QE-P19A gap ${turns}`, mode: "ASK", context_revision: state.context.revision } });
    expect(posted.status(), await posted.text()).toBeLessThan(300);
    turns += 1;
    await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 120_000, intervals: [150] }).toMatch(/^(IDLE|COMPLETED)$/);
    seq = (await snapshotOf(context, sessionId)).event_cursor as number;
  }
  expect(seq - cursor).toBeGreaterThanOrEqual(2_000);
  assertions.push(`setup (API, not under test): ${turns} scripted turns while the window is cut (banner "${bannerText}"): server cursor ${cursor} → ${seq}, ${seq - cursor} events missed, past the replay bound of 2000`);

  /* Back online: replay up to the bound, the terminal gap, then the reads. */
  const framesBefore = frames.length;
  const gapped = page.waitForResponse((r) => r.url().includes("/activity?") && Number(new URL(r.url()).searchParams.get("after_seq")) >= cursor + 1_900, { timeout: 180_000 });
  await context.setOffline(false);
  const activityRead = await gapped;
  expect(activityRead.status()).toBeLessThan(400);
  const after = Number(new URL(activityRead.url()).searchParams.get("after_seq"));
  assertions.push(`online, no click: the reopened stream ended with a gap; the window read ${frames.slice(framesBefore).filter((line) => line === "snapshot").length} snapshot(s) and GET activity after_seq=${after} (reads: ${[...new Set(frames.slice(framesBefore))].join(", ")})`);
  await expect(page.locator("[data-reconnect]")).toHaveCount(0, { timeout: 120_000 });
  await expect.poll(async () => (await page.locator("footer").textContent()) ?? "", { timeout: 120_000 }).toContain(`cursor ${seq}`);
  await expect(page.locator("[data-turn][data-role='AGENT']")).toHaveCount(turnsBefore + turns, { timeout: 120_000 });
  await expect.poll(() => Number(attempts.at(-1)!.after), { timeout: 60_000, intervals: [200] }).toBe(seq);
  const reopened = attempts.slice(attempts.findIndex((attempt) => attempt.failed === null && Number(attempt.after) === cursor && attempt !== attempts[0])).map((attempt) => attempt.after);
  expect(attempts.at(-1)!.failed).toBeNull();
  assertions.push(`the banner is gone, the footer reads cursor ${seq}, ${turnsBefore + turns} agent turns are drawn; stream attempts after the window came back opened from after_seq ${reopened.join(", ")}, the last at the server's cursor`);

  /* It follows live again. */
  await send(page, `QE-P19A gap ${NONCE}: after the gap.`);
  await expect(page.locator("[data-turn][data-role='AGENT']")).toHaveCount(turnsBefore + turns + 1, { timeout: 60_000 });
  await settled(context, sessionId);
  await page.reload();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: "after the gap." })).toHaveCount(1, { timeout: 120_000 });
  assertions.push("a Send after the gap streams live; after page.reload() the message is there");

  writeReceipt({
    test_id: "QE-P19A-gap", mapped_requirement_ids: ["QF-SH-29"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the session's messages", "GET /sessions/{id}/snapshot event_cursor against the footer"],
    expected_source_refs: ["GET /sessions/{id}/snapshot event_cursor", "the page's own GET activity?after_seq and events?after_seq"],
    limitation: "setup through the API: the pins and the missed turns; the fault is the labelled browser one (offline plus Page.stopLoading); the terminal frame itself is inferred from the reads that follow it, EventSource frames are not in the page's network log; the first end of the stream comes about 100 events in, before the 2000-event bound, which fits the server's AI_NATIVE_DOWNSTREAM_BACKPRESSURE terminal, not AI_NATIVE_REPLAY_TOO_LONG",
  });
  await context.close();
});

test("QE-P19A-conflict: a stale window's context write and answer are refused, the notice names it, Reload session brings the server's state, and nothing was changed by the refused write", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const attempts = streamLog(page);

  const sessionId = await openSession(page, context, `QE-P19A conflict ${NONCE}: a session.`);
  const other = await secondWindow(browser, sessionId);
  const mode = page.getByRole("group", { name: "Mode" });
  const otherMode = other.page.getByRole("group", { name: "Mode" });
  await expect(mode.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true");
  const contextPatch = (target: Page) => target.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  const revisionBefore = (await snapshotOf(context, sessionId)).context.revision as number;

  /* 1 · Mode: the second window moves the context while the first cannot read it. */
  await cutStream(page, context, attempts, 3);
  const movedA = contextPatch(other.page);
  await otherMode.getByRole("button", { name: "Build" }).click();
  expect((await movedA).status()).toBeLessThan(300);
  await expect(otherMode.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await context.setOffline(false);
  const refused = contextPatch(page);
  await mode.getByRole("button", { name: "Build" }).click();
  const refusal = await refused;
  expect(refusal.status()).toBe(409);
  const refusalBody = await refusal.json();
  expect(refusalBody.error.code).toBe("AI_NATIVE_REVISION_CONFLICT");
  const notice = page.locator("[data-reload-notice]");
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice).toContainText("context changed");
  await expect(page.locator("[data-mode-refusal]")).toContainText("mode not saved");
  await expect(mode.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true");
  assertions.push(`stale window: Mode › Build → PATCH context 409 ${refusalBody.error.code}; notice "${(await notice.textContent())?.replace(/\s+/g, " ").trim()}"; "${(await page.locator("[data-mode-refusal]").textContent())?.trim()}"; Ask stays pressed (no optimistic mode)`);

  const serverAfterRefusal = await snapshotOf(context, sessionId);
  expect(serverAfterRefusal.context.revision).toBe(revisionBefore + 1);
  await notice.getByRole("button", { name: "Reload session" }).click();
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expect(mode.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(page.locator("[data-mode-refusal]")).toHaveCount(0, { timeout: 30_000 });
  assertions.push(`Reload session → the window reads the server's context revision ${serverAfterRefusal.context.revision}, mode ${serverAfterRefusal.context.mode}; Build pressed, the notice gone; "mode not saved" lines left: ${await page.locator("[data-mode-refusal]").count()}`);

  /* A write from the reloaded window goes through. */
  await expect(page.locator("[data-reconnect]")).toHaveCount(0, { timeout: 30_000 });
  const again = contextPatch(page);
  await mode.getByRole("button", { name: "Ask" }).click();
  expect((await again).status()).toBeLessThan(300);
  await expect(otherMode.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  assertions.push("after Reload session, Mode › Ask from the same window → PATCH 2xx, and the second window follows");

  /* 2 · Choose data: a stale pick says so in the card and pins nothing. */
  await cutStream(page, context, attempts, 3);
  const movedB = contextPatch(other.page);
  await otherMode.getByRole("button", { name: "Build" }).click();
  expect((await movedB).status()).toBeLessThan(300);
  await expect(otherMode.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await context.setOffline(false);
  const dataCard = page.locator(".an-card[data-choose-data]");
  /* The catalog read that failed with the window offline is the card's own typed notice; its Read again is the person's way back. */
  const radio = dataCard.getByRole("radio", { name: "crypto-binance-1m" });
  const readAgain = dataCard.getByRole("button", { name: "Read again" });
  await expect(radio.or(readAgain)).toBeVisible({ timeout: 30_000 });
  if (await readAgain.isVisible()) await readAgain.click();
  const pickRefused = contextPatch(page);
  await radio.click();
  expect((await pickRefused).status()).toBe(409);
  await expect(page.locator("[data-context-refusal]")).toContainText("context not changed", { timeout: 30_000 });
  await expect(dataCard).toContainText("nothing selected");
  await expect(notice).toBeVisible({ timeout: 30_000 });
  assertions.push(`stale window: Choose data › crypto-binance-1m → PATCH 409; "${(await page.locator("[data-context-refusal]").textContent())?.trim()}"; the card still says nothing selected`);
  expect(((await snapshotOf(context, sessionId)).context.pinned_refs as { ref_kind: string }[]).some((ref) => ref.ref_kind === "DATASET")).toBe(false);
  await notice.getByRole("button", { name: "Reload session" }).click();
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("[data-context-refusal]")).toHaveCount(0, { timeout: 30_000 });
  assertions.push("Reload session after the refused pick: the \"context not changed\" line is gone");
  await expect(page.locator("[data-reconnect]")).toHaveCount(0, { timeout: 30_000 });

  /* 3 · A question answered in the other window: the stale answer is superseded. */
  await send(other.page, `QE-P19A conflict ${NONCE} scenario:question`);
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;
  await settled(context, sessionId, /^WAITING_INPUT$/);
  await cutStream(page, context, attempts, 3);
  const otherCard = other.page.locator(`[data-interaction='${interactionId}']`);
  await otherCard.getByRole("radio", { name: "In-sample" }).check();
  const answered = other.page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/interactions/${interactionId}/reply`);
  await otherCard.getByRole("button", { name: "Send answer" }).click();
  expect((await answered).status()).toBeLessThan(300);
  await context.setOffline(false);
  await card.getByRole("radio", { name: "Out-of-sample" }).check();
  const lateReply = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/interactions/${interactionId}/reply`);
  await card.getByRole("button", { name: "Send answer" }).click();
  const late = await lateReply;
  expect(late.status(), await late.text()).toBe(409);
  const lateBody = await late.json();
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice).toContainText("question superseded");
  assertions.push(`stale window: Send answer on a question the other window answered → reply 409 ${lateBody.error.code}; notice "${(await notice.textContent())?.replace(/\s+/g, " ").trim()}"`);
  await notice.getByRole("button", { name: "Reload session" }).click();
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expect(card.locator("[data-closed-reason]")).toContainText("answered", { timeout: 60_000 });
  const events = (await getJson(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items as { type: string; payload: Record<string, unknown> }[];
  const answers = events.filter((event) => event.type === "interaction.answered" && event.payload.interaction_id === interactionId);
  expect(answers.length).toBe(1);
  assertions.push(`Reload session and the reopened stream close the card as answered; Activity holds one interaction.answered for ${interactionId}: the second answer changed nothing`);

  await settled(context, sessionId);
  await page.reload();
  await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await expect(page.locator("[data-reload-notice]")).toHaveCount(0);
  assertions.push("after page.reload(): the server's mode BUILD pressed, no notice");

  await other.context.close();
  writeReceipt({
    test_id: "QE-P19A-conflict",
    mapped_requirement_ids: ["QF-SH-30", "QF-SH-04", "QF-01-01"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): mode from the snapshot, no notice", "GET /sessions/{id}/snapshot (revision, mode, no DATASET pin after the refused pick)", "GET /sessions/{id}/activity (one interaction.answered)"],
    expected_source_refs: ["PATCH /sessions/{id}/context 409 AI_NATIVE_REVISION_CONFLICT", "POST /interactions/{id}/reply 409", "GET /sessions/{id}/snapshot"],
    limitation: "the stale window is made by a labelled browser fault (offline plus Page.stopLoading) so it cannot read the second window's write; the second window is the same person in a second browser context",
  });
  await context.close();
});
