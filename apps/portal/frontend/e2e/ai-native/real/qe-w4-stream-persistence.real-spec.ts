/**
 * QE-T050 and QE-T086 · QF-SH-24 on the cell (A2 §12, §17), scripted
 * TEST_ADAPTER through the real gateway.
 *
 * QE-T050: a three-chunk reply is persisted as its text.delta rows and
 * turn.completed; a typed model failure as turn.failed; both read back after a
 * reload exactly as streamed. While a reply is still streaming the page is
 * reloaded: the turn count on the server (snapshot counts.turns and the
 * turn.accepted rows of Activity) and on the screen stays the same — the
 * refresh starts no new turn — and the streaming turn is shown again with its
 * persisted text; Stop then ends it as turn.cancelled, read back after a
 * second reload.
 *
 * QE-T086: while a reply streams on 02, the person switches the
 * conversation's source (Pick a source → a workspace draft: context.update
 * pin). The streaming turn gets nothing of the new source (no event of that
 * turn names either draft); the next turn reads the picked draft only (its
 * proposal lands on it, the other draft gets none).
 *
 * Setup through the API (not under test): two template drafts of the session
 * for QE-T086. Lane BROWSER_DOMAIN_REAL.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

type Event = { type: string; sequence: number; turn_id: string | null; task_id: string | null; payload: Record<string, unknown> };

async function send(page: Page, text: string) {
  /* Send is offered once the session snapshot is read (a fresh page shows "the session snapshot has not offered Send yet" until then). */
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response.json();
}

async function activity(context: BrowserContext, sessionId: string): Promise<Event[]> {
  const items: Event[] = [];
  let after = 0;
  for (let page = 0; page < 20; page += 1) {
    const body = await (await context.request.get(`${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`)).json();
    items.push(...(body.items as Event[]));
    if (!body.has_more || body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}

async function snapshot(context: BrowserContext, sessionId: string) {
  return (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
}

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await snapshot(context, sessionId)).axes.task, { timeout: 120_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

/** The last agent turn in Activity (the turn of the last turn.started; turn.accepted carries the person's turn): its text deltas joined, and its terminal event. */
function lastAgentTurn(events: Event[]) {
  const started = events.filter((event) => event.type === "turn.started");
  const turnId = started.at(-1)?.turn_id ?? null;
  const own = events.filter((event) => event.turn_id === turnId);
  const deltas = own.filter((event) => event.type === "text.delta");
  const terminal = own.find((event) => event.type === "turn.completed" || event.type === "turn.failed" || event.type === "turn.cancelled") ?? null;
  return { turnId, deltas, text: deltas.map((event) => event.payload.text as string).join(""), terminal, own };
}

test("QE-T050: chunks → completed / failed persisted and read back; a refresh mid-reply starts no new turn; Stop persists as cancelled", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const agentTurns = page.locator("[data-turn][data-role='AGENT']");
  const userTurns = page.locator("[data-turn][data-role='USER']");

  /* 1 · Three chunks → completed. */
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-T050 ${NONCE} scenario:general`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const full = "I can discuss this without reading any data. Nothing is pinned for me to read, so I did not retrieve anything.";
  await expect(agentTurns.last()).toContainText(full, { timeout: 60_000 });
  await settled(context, sessionId);
  let events = await activity(context, sessionId);
  const completed = lastAgentTurn(events);
  /* The adapter emits three chunks; the gateway batches text (flush at 400 chars or 150 ms, agent-gateway.ts TEXT_FLUSH_*), so they may persist as fewer rows. */
  expect(completed.deltas.length).toBeGreaterThanOrEqual(1);
  expect(completed.deltas.length).toBeLessThanOrEqual(3);
  expect(completed.text).toBe(full);
  expect(completed.terminal?.type).toBe("turn.completed");
  assertions.push(`scenario:general on 01 (${sessionId}): the three adapter chunks persisted as ${completed.deltas.length} text.delta row(s) for agent turn ${completed.turnId} (gateway batching), joined = the streamed text exactly; turn.completed`);

  /* 2 · A typed model failure → turn.failed. */
  await send(page, "scenario:err_quota");
  await settled(context, sessionId);
  events = await activity(context, sessionId);
  const failed = lastAgentTurn(events);
  expect(failed.terminal?.type).toBe("turn.failed");
  expect(failed.terminal?.payload.code).toBe("QUOTA_EXCEEDED");
  await expect(agentTurns.last()).toContainText("not produced", { timeout: 60_000 });
  assertions.push(`scenario:err_quota: turn.failed QUOTA_EXCEEDED persisted for ${failed.turnId}; the agent turn reads "not produced"`);

  /* 3 · Reload: both turns read back as persisted. */
  await page.reload();
  await expect(agentTurns.filter({ hasText: full })).toHaveCount(1, { timeout: 60_000 });
  await expect(agentTurns.last()).toContainText("not produced", { timeout: 60_000 });
  assertions.push("after page.reload() the completed turn shows the same joined text once and the failed turn reads \"not produced\"");

  /* 4 · A reply that keeps streaming; the page is reloaded in the middle of it. */
  await send(page, "scenario:long_stream");
  await expect(agentTurns.last()).toContainText("answering", { timeout: 60_000 });
  await expect.poll(async () => (await snapshot(context, sessionId)).axes.task, { timeout: 30_000 }).toBe("RUNNING");
  /* The adapter has emitted "Working on a long answer" and then stalls. The gateway promises a flush within 150 ms (TEXT_FLUSH_MS); the
     text must be on screen and in Activity while the reply is still open. Soft: a miss is recorded as a defect and the pass goes on. */
  await expect.soft(agentTurns.last(), "streamed text shown while the reply stalls (flush bound 150 ms)").toContainText("Working on a long answer", { timeout: 10_000 });
  const shownLive = ((await agentTurns.last().textContent()) ?? "").includes("Working on a long answer");
  const beforeSnap = await snapshot(context, sessionId);
  events = await activity(context, sessionId);
  const streaming = lastAgentTurn(events);
  const acceptedBefore = events.filter((event) => event.type === "turn.accepted").length;
  const screenAgentBefore = await agentTurns.count();
  const screenUserBefore = await userTurns.count();
  expect(streaming.terminal).toBeNull();
  expect.soft(streaming.text, "streamed text persisted as text.delta while the reply stalls").toBe("Working on a long answer");
  const liveLine = `while the reply stalls: screen ${shownLive ? "shows" : "does NOT show"} "Working on a long answer" (reads "${(await agentTurns.last().textContent())?.replace(/\s+/g, " ").trim().slice(0, 60)}"), Activity holds ${streaming.deltas.length} text.delta row(s) for ${streaming.turnId}${streaming.deltas.length === 0 ? " — DEFECT: the gateway buffers the text until the next event (agent-gateway.ts bufferText checks the 150 ms bound only when another delta arrives; no timer)" : ""}`;
  await page.reload();
  await expect(agentTurns.last()).toContainText("answering", { timeout: 60_000 });
  await page.waitForTimeout(3_000);
  const afterSnap = await snapshot(context, sessionId);
  events = await activity(context, sessionId);
  expect(afterSnap.counts.turns).toBe(beforeSnap.counts.turns);
  expect(events.filter((event) => event.type === "turn.accepted").length).toBe(acceptedBefore);
  expect(await agentTurns.count()).toBe(screenAgentBefore);
  expect(await userTurns.count()).toBe(screenUserBefore);
  expect(lastAgentTurn(events).turnId).toBe(streaming.turnId);
  expect(afterSnap.axes.task).toBe("RUNNING");
  assertions.push(`scenario:long_stream: agent turn ${streaming.turnId} open (task RUNNING); ${liveLine}`);
  assertions.push(`page.reload() mid-reply → snapshot counts.turns ${beforeSnap.counts.turns} → ${afterSnap.counts.turns}, turn.accepted rows ${acceptedBefore} → ${acceptedBefore}, screen agent / user turns ${screenAgentBefore} / ${screenUserBefore} unchanged, the same agent turn is the last one and still "answering": the refresh started no new turn`);

  /* 5 · Stop → turn.cancelled, read back after a second reload. */
  const stopped = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/tasks\/[^/]+\/control$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  expect((await stopped).status()).toBeLessThan(300);
  await settled(context, sessionId);
  events = await activity(context, sessionId);
  const cancelled = lastAgentTurn(events);
  expect(cancelled.turnId).toBe(streaming.turnId);
  expect(cancelled.terminal?.type).toBe("turn.cancelled");
  await page.reload();
  await expect(agentTurns.last()).toContainText("stopped", { timeout: 60_000 });
  const stoppedText = (await agentTurns.last().textContent())?.replace(/\s+/g, " ").trim().slice(0, 80);
  expect.soft(cancelled.text, "the text the adapter streamed before the stop is persisted").toBe("Working on a long answer");
  expect((await snapshot(context, sessionId)).counts.turns).toBe(beforeSnap.counts.turns);
  assertions.push(`Stop → POST tasks/{id}/control 2xx → turn.cancelled (requested_by ${cancelled.terminal?.payload.requested_by}) persisted for the same turn; persisted text "${cancelled.text}"; after page.reload() it reads "${stoppedText}"; counts.turns still ${beforeSnap.counts.turns}`);

  writeReceipt({ test_id: "QE-W4-stream-persistence",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T050"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() after completed + failed turns: both read back", "page.reload() mid-reply: same turn, same counts", "page.reload() after Stop: the turn reads stopped"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/activity (text.delta / turn.accepted / turn.completed / turn.failed / turn.cancelled rows)", "GET /ai-native/sessions/{id}/snapshot (counts.turns, axes.task)"],
    limitation: "replies come from the scripted TEST_ADAPTER scenarios general / err_quota / long_stream; a real model's chunking is not exercised" });
  await context.close();
});

test("QE-T086 · QF-SH-24: switching the source while a reply streams mixes nothing into that reply; the next turn reads the picked source only", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const agentTurns = page.locator("[data-turn][data-role='AGENT']");

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-T086 ${NONCE}: source switch while streaming.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);

  /* Setup (API, not under test): two workspace template drafts (no session: 02 stays on its cold entry with Pick a source); nothing pinned. */
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const draft = async (tag: string) => {
    const made = await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, idempotency_key: `w4-t086-${tag}-${NONCE}` } });
    expect(made.status(), await made.text()).toBeLessThan(300);
    return (await made.json()).draft_id as string;
  };
  const draftA = await draft("a");
  const draftB = await draft("b");
  assertions.push(`setup (API, not under test): workspace template drafts ${draftA} (A) and ${draftB} (B), not tied to ${sessionId}; none pinned`);

  /* The person opens 02 on the session (no source yet) and starts a reply that keeps streaming. */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.getByRole("button", { name: "Pick a source" })).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:long_stream");
  await expect(agentTurns.last()).toContainText("answering", { timeout: 60_000 });
  await expect.poll(async () => (await snapshot(context, sessionId)).axes.task, { timeout: 30_000 }).toBe("RUNNING");
  const revisionBefore = (await snapshot(context, sessionId)).context.revision as number;
  let events = await activity(context, sessionId);
  const streamTurn = lastAgentTurn(events).turnId;

  /* While it streams, the person picks draft A as the conversation's source (context.update pin). */
  await page.getByRole("button", { name: "Pick a source" }).click();
  const picker = page.locator("[data-source-picker] [data-picker-section='drafts']");
  const rowA = picker.getByRole("button").filter({ hasText: draftA });
  await expect(rowA).toBeVisible({ timeout: 60_000 });
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await rowA.click();
  const patchResponse = await patched;
  const patchStatus = patchResponse.status();
  const pinsAfter = ((await snapshot(context, sessionId)).context.pinned_refs ?? []) as { ref_kind: string; ref: string }[];
  const switched = patchStatus < 300;
  if (switched) expect(pinsAfter.some((ref) => ref.ref_kind === "DRAFT" && ref.ref === draftA)).toBe(true);
  else await expect(page.getByRole("alert").first()).toBeVisible();
  expect(pinsAfter.some((ref) => ref.ref === draftB)).toBe(false);
  assertions.push(`while ${streamTurn} streamed on 02: Pick a source → ${draftA} → PATCH context ${patchStatus}${switched ? ` (context revision ${revisionBefore} → ${(await snapshot(context, sessionId)).context.revision}, DRAFT ${draftA} pinned)` : " (refused while busy, shown typed; pins unchanged)"}`);

  /* The streaming reply gets nothing of the switch; Stop ends it. */
  await page.waitForTimeout(3_000);
  await expect(agentTurns.last()).not.toContainText(draftA);
  const stopped = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/tasks\/[^/]+\/control$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  expect((await stopped).status()).toBeLessThan(300);
  await settled(context, sessionId);
  events = await activity(context, sessionId);
  const streamEvents = events.filter((event) => event.turn_id === streamTurn);
  const streamText = streamEvents.filter((event) => event.type === "text.delta").map((event) => event.payload.text).join("");
  expect(["", "Working on a long answer"]).toContain(streamText);
  expect(streamEvents.filter((event) => event.type.startsWith("tool.call"))).toEqual([]);
  expect(JSON.stringify(streamEvents)).not.toContain(draftA);
  expect(JSON.stringify(streamEvents)).not.toContain(draftB);
  expect(streamEvents.some((event) => event.type === "turn.cancelled")).toBe(true);
  assertions.push(`the streamed turn ${streamTurn}: text "${streamText}" only, no tool call, no event naming ${draftA} or ${draftB}; Stop → turn.cancelled`);

  if (!switched) {
    /* Refused while busy: the person picks again once the turn has stopped. */
    await page.reload();
    await page.getByRole("button", { name: "Pick a source" }).click();
    const again = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
    await page.locator("[data-source-picker] [data-picker-section='drafts']").getByRole("button").filter({ hasText: draftA }).click();
    expect((await again).status()).toBeLessThan(300);
    assertions.push(`after the stop the same pick → PATCH context 2xx (DRAFT ${draftA})`);
  }

  /* The next turn reads the picked source only: on 03 (the authoring send kind) in Build, the scripted proposal reads the pinned draft and proposes on it. */
  await page.reload();
  const snapshotRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/snapshot`, { timeout: 60_000 }).catch(() => null);
  await page.getByRole("navigation", { name: "AI Native focus" }).getByRole("link", { name: "03 Refine" }).click();
  await page.waitForURL(new RegExp(`/refine/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  /* The mode buttons act on the server's mode once the snapshot is read (a click before it is not sent: see the report, F-W4-2). */
  await snapshotRead;
  await page.waitForTimeout(1_000);
  const mode = page.getByRole("group", { name: "Mode" });
  if ((await mode.getByRole("button", { name: "Build" }).getAttribute("aria-pressed")) !== "true") {
    const toBuild = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
    await mode.getByRole("button", { name: "Build" }).click();
    expect((await toBuild).status()).toBeLessThan(300);
    await expect(mode.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  }
  await send(page, "scenario:authoring_propose");
  await expect(page.locator("main")).toContainText("A proposal waits for you to Apply or Reject it.", { timeout: 120_000 });
  await settled(context, sessionId);
  const proposalsA = ((await (await context.request.get(`${API}/drafts/${draftA}/proposals`)).json()).items ?? []) as unknown[];
  const proposalsB = ((await (await context.request.get(`${API}/drafts/${draftB}/proposals`)).json()).items ?? []) as unknown[];
  expect(proposalsA.length).toBe(1);
  expect(proposalsB.length).toBe(0);
  events = await activity(context, sessionId);
  const next = lastAgentTurn(events);
  expect(next.turnId).not.toBe(streamTurn);
  expect(JSON.stringify(next.own)).not.toContain(draftB);
  await page.reload();
  await expect(page.locator("main")).toContainText("A proposal waits for you to Apply or Reject it.", { timeout: 60_000 });
  assertions.push(`next turn ${next.turnId} (03 Refine, Build, scenario:authoring_propose): proposals on ${draftA} 1, on ${draftB} 0; no event of that turn names ${draftB}; after page.reload() the proposal line is read back`);

  writeReceipt({ test_id: "QE-W4-source-switch-mid-stream",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T086", "QF-SH-24"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET /ai-native/sessions/{id}/activity after the stop: the streamed turn's rows", "page.reload() after the next turn: the proposal read back", "GET /ai-native/drafts/{id}/proposals per draft"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot (context.revision, pinned_refs)", "GET /ai-native/sessions/{id}/activity", "GET /ai-native/drafts/{A|B}/proposals"],
    limitation: "the switch is the 02 source picker (a DRAFT pin; 01 / 04 / 05 have no Switch, QF-SH-24 fe_locator); the streaming reply is the scripted long_stream, which emits nothing after its first chunk, so 'late' content is the absence of any event naming the new source; a user switch mid-stream (membership revoke) is QE-J09" });
  await context.close();
});
