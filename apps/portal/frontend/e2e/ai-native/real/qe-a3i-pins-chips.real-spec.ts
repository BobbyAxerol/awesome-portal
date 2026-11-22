/**
 * S12-A3I · QF-01-05 (generic Pin to session / Unpin) and QF-SH-16 (composer chips resolve refs through context.update on Send),
 * reopened from DX-400. Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER (no model; the only turn read is scenario:read_context).
 *
 * What this proves, each against the server's own record:
 *  QF-01-05 · on 01 with a session, the brief card's `Pin to session` sends one PATCH context { pin: [DRAFT <working draft>] } and the
 *             snapshot then pins it; the card's `Unpin` sends { unpin } and the pin goes; the Context tab's `can pin` row of the same
 *             draft is the same control and pins it again; the next turn's research.read_session_context (stored TOOL_RESULT, read-only
 *             SQL as QE-P19B) names the draft; a reload draws the same state.
 *  QF-SH-16 · on 06 with that draft unpinned, `@source` says Send pins it first; a Send of a message naming `@source` makes exactly one
 *             PATCH context { pin: [DRAFT] } whose answer lands before the POST messages starts, and the message carries the words
 *             unchanged at the revision that PATCH answered; a second Send naming `@source` (now pinned) and a Send naming no chip
 *             make no PATCH.
 *
 * Setup through the API (not under test): one workspace draft of the session, created without a pin.
 * A3-W3C · QE-A3I-pin-dataset (QF-01-05, a non-DRAFT kind): the data the person picked on 01 is pinned as DATASET; a second window
 *             of the same session unpins it from its Context tab; the first window's `can pin` then lists that DATASET ("the data
 *             picked in this view"), its Pin to session sends one PATCH { pin: [DATASET] } and the snapshot pins it again (read back
 *             after a reload); its Unpin removes it, also after a reload.
 *
 * Not proven here: a refused chip pin (the cell offers no ref the server refuses to a signed-in owner without a fault; UI_FIXTURE
 * `a3iPinsChips.test.tsx` holds it), and RUN through the generic control (a RUN is offered only from the run axis of an experiment
 * run of the session; UI_FIXTURE covers RUN and the one-of-kind replace).
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Request, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Event = { type: string; task_id: string | null; payload: { tool_call_id: string; name: string; outcome: string } };
const pathOf = (url: string) => new URL(url).pathname;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const pinsOf = async (context: BrowserContext, sessionId: string) => (await snapshotOf(context, sessionId)).context.pinned_refs as Ref[];
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const isPatch = (sessionId: string) => (r: Request) => r.method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`;
const isPost = (sessionId: string) => (r: Request) => r.method() === "POST" && pathOf(r.url()) === `${API}/sessions/${sessionId}/messages`;
const agentTab = (page: Page, name: string) => page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name, exact: true });
const briefCard = (page: Page) => page.locator("[data-brief-card]");

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 180_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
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

/** One person's Send of `text`, with every context PATCH and the messages POST it caused, in the order the browser saw them. */
async function sendWatched(page: Page, sessionId: string, text: string) {
  const order: string[] = [];
  const patches: Response[] = [];
  const onRequest = (request: Request) => {
    if (isPatch(sessionId)(request)) order.push("PATCH request");
    if (isPost(sessionId)(request)) order.push("POST request");
  };
  const onResponse = (response: Response) => {
    if (isPatch(sessionId)(response.request())) {
      order.push("PATCH answer");
      patches.push(response);
    }
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  const posted = page.waitForResponse((r) => isPost(sessionId)(r.request()));
  await sendButton(page).click();
  const post = await posted;
  page.off("request", onRequest);
  page.off("response", onResponse);
  expect(post.status(), await post.text().catch(() => "")).toBeLessThan(300);
  return { order, patches, post };
}

test("QE-A3I-pins-chips: the generic Pin to session / Unpin on 01, and a chip's ref pinned by context.update before its message on 06", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* A session through the person's first Send on 01. */
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Pin to session" })).toHaveCount(0);
  await composer(page).fill(`QE-A3I pins ${NONCE}: a session.`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/s\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  assertions.push(`01 before a session: no Pin to session (it needs the session's context.update); first Send → ${sessionId}`);

  /* Setup: a draft of this session, not pinned (the draft axis names it as the session's latest). */
  const made = await context.request.post(`${API}/drafts`, { headers: await headers(context), data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `a3i-pins-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const draftId = (await made.json()).draft_id as string;
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.draft?.draft_id ?? null, { timeout: 30_000 }).toBe(draftId);
  expect((await pinsOf(context, sessionId)).some((ref) => ref.ref_kind === "DRAFT")).toBe(false);

  /* QF-01-05 · the brief card's Pin to session, then its Unpin. */
  await page.reload();
  const pin = briefCard(page).getByRole("button", { name: "Pin to session" });
  await expect(pin).toBeEnabled({ timeout: 60_000 });
  await expect(pin).toHaveAttribute("title", new RegExp(`pins DRAFT ${draftId} `));
  let revision = (await snapshotOf(context, sessionId)).context.revision as number;
  let answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await pin.click();
  let response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON()).toEqual({ expected_revision: revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] });
  await expect.poll(async () => (await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "DRAFT").map((ref) => ref.ref), { timeout: 30_000 }).toEqual([draftId]);
  const unpin = briefCard(page).getByRole("button", { name: "Unpin" });
  await expect(unpin).toBeEnabled({ timeout: 30_000 });
  assertions.push(`01 brief card Pin to session → PATCH context { expected_revision ${revision}, pin [DRAFT ${draftId}] } ${response.status()}; snapshot pins it; the card now offers Unpin`);
  revision = (await snapshotOf(context, sessionId)).context.revision as number;
  answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await unpin.click();
  response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON()).toEqual({ expected_revision: revision, unpin: [{ ref_kind: "DRAFT", ref: draftId }] });
  await expect.poll(async () => (await pinsOf(context, sessionId)).some((ref) => ref.ref_kind === "DRAFT"), { timeout: 30_000 }).toBe(false);
  assertions.push(`01 brief card Unpin → PATCH context { unpin [DRAFT ${draftId}] } ${response.status()}; snapshot pins no DRAFT`);

  /* The Context tab's `can pin` row is the same control. */
  await agentTab(page, "Context").click();
  const row = page.locator(`[data-pin-candidate='DRAFT:${draftId}']`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await row.getByRole("button", { name: "Pin to session" }).click();
  response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().pin).toEqual([{ ref_kind: "DRAFT", ref: draftId }]);
  await expect(page.locator(`[data-pinned-ref='DRAFT:${draftId}']`)).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveCount(0);
  assertions.push(`01 Context › can pin › DRAFT ${draftId} › Pin to session → PATCH pin ${response.status()}; the row moves to pinned`);

  /* The next turn reads it. */
  await agentTab(page, "Conversation").click();
  const read = await sendWatched(page, sessionId, "scenario:read_context");
  const task = ((await read.post.json()).task?.task_id) as string;
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.task_id === task && /^turn\.(completed|failed)$/.test(event.type)), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  await settled(context, sessionId);
  const call = (await activity(context, sessionId)).find((event) => event.task_id === task && event.type === "tool.call.completed" && event.payload.name === "research.read_session_context");
  expect(call?.payload.outcome).toBe("SUCCEEDED");
  const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${call!.payload.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
  expect(stored).toContain(draftId);
  expect(read.order.filter((step) => step.startsWith("PATCH"))).toEqual([]); // no chip in that message
  persistence.push(`next turn ${task}: the stored TOOL_RESULT of research.read_session_context names DRAFT ${draftId}`);

  await page.reload();
  await agentTab(page, "Context").click();
  await expect(page.locator(`[data-pinned-ref='DRAFT:${draftId}']`)).toBeVisible({ timeout: 60_000 });
  persistence.push("after page.reload(): the Context tab lists the DRAFT pin; GET snapshot pinned_refs names it");

  /* QF-SH-16 · unpin it again (Context tab), then a chip on 06 pins it before its message. */
  answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await page.locator(`[data-pinned-ref='DRAFT:${draftId}']`).getByRole("button", { name: "Unpin" }).click();
  expect((await answer).status()).toBeLessThan(300);
  await expect.poll(async () => (await pinsOf(context, sessionId)).some((ref) => ref.ref_kind === "DRAFT"), { timeout: 30_000 }).toBe(false);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const chip = page.locator("[data-composer]").getByRole("button", { name: "@source", exact: true });
  await expect(chip).toHaveAttribute("data-chip-refs", `DRAFT:${draftId}`, { timeout: 60_000 });
  await expect(chip).toHaveAttribute("title", new RegExp(`Send pins DRAFT ${draftId} first`));
  const before = (await snapshotOf(context, sessionId)).context.revision as number;
  const words = `@source what does this draft change, ${NONCE}?`;
  const first = await sendWatched(page, sessionId, words);
  expect(first.order).toEqual(["PATCH request", "PATCH answer", "POST request"]);
  expect(first.patches).toHaveLength(1);
  expect(first.patches[0]!.request().postDataJSON()).toEqual({ expected_revision: before, pin: [{ ref_kind: "DRAFT", ref: draftId }] });
  const answered = (await first.patches[0]!.json()).context_revision as number;
  expect(answered).toBe(before + 1);
  expect(first.post.request().postDataJSON()).toMatchObject({ text: words, context_revision: answered });
  expect((await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "DRAFT").map((ref) => ref.ref)).toEqual([draftId]);
  assertions.push(`06 @source (data-chip-refs DRAFT:${draftId}, title "Send pins … first") + Send → ${first.order.join(" → ")}; PATCH { expected_revision ${before}, pin [DRAFT] } answered revision ${answered}; POST messages carries the words unchanged at context_revision ${answered}`);
  await settled(context, sessionId);

  const second = await sendWatched(page, sessionId, `@source and once more, ${NONCE}?`);
  expect(second.order).toEqual(["POST request"]);
  await settled(context, sessionId);
  const third = await sendWatched(page, sessionId, `no chip in this one, ${NONCE}.`);
  expect(third.order).toEqual(["POST request"]);
  assertions.push("06 a second Send naming @source (now pinned) and a Send naming no chip: POST messages only, no PATCH");
  await settled(context, sessionId);
  await page.reload();
  await expect(page.locator("[data-composer]").getByRole("button", { name: "@source", exact: true })).not.toHaveAttribute("title", /Send pins/, { timeout: 60_000 });
  persistence.push(`after page.reload() of 06: GET snapshot pins DRAFT ${draftId} once; @source no longer says Send pins it`);

  writeReceipt({
    test_id: "QE-A3I-pins-chips", mapped_requirement_ids: ["QF-01-05", "QF-SH-16"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["PATCH /sessions/{id}/context body and answer", "POST /sessions/{id}/messages body", "GET /sessions/{id}/snapshot pinned_refs and revision", "read-only SQL: ai_native.checkpoints TOOL_RESULT of research.read_session_context"],
    limitation: "setup: the draft through the API, unpinned; a refused chip pin and the generic control on kinds other than DRAFT are UI_FIXTURE only (a3iPinsChips.test.tsx); the request order is the browser's view of one page",
  });
  await context.close();
});

test("QE-A3I-pin-dataset: a DATASET the view picked and another window unpinned is offered under can pin; Pin to session pins it, Unpin removes it, both read back", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const DATASET = "crypto-binance-1m";
  const dataCard = (p: Page) => p.locator(".an-card[data-choose-data]");
  const datasetPins = async (sessionId: string) => (await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "DATASET").map((ref) => ref.ref);

  /* A session (first Send on 01), then the person's dataset pick, which pins DATASET (context.update). */
  await page.goto(`${ROOT}/start`);
  await expect(dataCard(page).getByRole("radio", { name: DATASET })).toBeVisible({ timeout: 60_000 });
  const firstSnapshot = page.waitForResponse((r) => r.request().method() === "GET" && /\/sessions\/ses_[a-z2-7]{20}\/snapshot$/.test(pathOf(r.url())) && r.ok(), { timeout: 60_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(`QE-A3I pin dataset ${NONCE}: a session.`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/s\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await firstSnapshot;
  await settled(context, sessionId);
  let answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await dataCard(page).getByRole("radio", { name: DATASET }).click();
  let response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  await expect.poll(async () => datasetPins(sessionId), { timeout: 30_000 }).toEqual([DATASET]);
  assertions.push(`01 ${sessionId}: the dataset pick → PATCH context pin ${JSON.stringify(response.request().postDataJSON().pin)}; the snapshot pins DATASET ${DATASET}`);

  /* A second window of the same session unpins it from its Context tab (the person's other tab). */
  const other = await context.newPage();
  observe(other);
  await other.goto(`${ROOT}/s/${sessionId}`);
  await agentTab(other, "Context").click();
  const elsewhere = other.locator(`[data-pinned-ref='DATASET:${DATASET}']`);
  await expect(elsewhere).toBeVisible({ timeout: 60_000 });
  const otherAnswer = other.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await elsewhere.getByRole("button", { name: "Unpin" }).click();
  expect((await otherAnswer).status()).toBeLessThan(300);
  await expect.poll(async () => datasetPins(sessionId), { timeout: 30_000 }).toEqual([]);
  await other.close();
  assertions.push(`a second window's Context tab › Unpin DATASET ${DATASET} → PATCH unpin; the snapshot pins no DATASET`);

  /* The first window still holds its pick: the Context tab offers it under can pin, with where it came from. */
  await agentTab(page, "Context").click();
  await expect(page.locator(`[data-pinned-ref='DATASET:${DATASET}']`)).toHaveCount(0, { timeout: 60_000 });
  const candidate = page.locator(`[data-pin-candidate='DATASET:${DATASET}']`);
  await expect(candidate).toBeVisible({ timeout: 60_000 });
  await expect(candidate.locator(".v")).toHaveAttribute("title", "the data picked in this view");
  const revision = (await snapshotOf(context, sessionId)).context.revision as number;
  answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await candidate.getByRole("button", { name: "Pin to session" }).click();
  response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON()).toEqual({ expected_revision: revision, pin: [{ ref_kind: "DATASET", ref: DATASET }] });
  await expect.poll(async () => datasetPins(sessionId), { timeout: 30_000 }).toEqual([DATASET]);
  await expect(page.locator(`[data-pinned-ref='DATASET:${DATASET}']`)).toBeVisible({ timeout: 30_000 });
  await expect(candidate).toHaveCount(0);
  assertions.push(`01 Context › can pin › DATASET ${DATASET} ("the data picked in this view") › Pin to session → PATCH { expected_revision ${revision}, pin [DATASET ${DATASET}] } ${response.status()}; the snapshot pins it; the row moves to pinned`);

  await page.reload();
  await agentTab(page, "Context").click();
  await expect(page.locator(`[data-pinned-ref='DATASET:${DATASET}']`)).toBeVisible({ timeout: 60_000 });
  persistence.push(`page.reload(): the Context tab lists DATASET ${DATASET} pinned = GET snapshot pinned_refs`);

  answer = page.waitForResponse((r) => isPatch(sessionId)(r.request()));
  await page.locator(`[data-pinned-ref='DATASET:${DATASET}']`).getByRole("button", { name: "Unpin" }).click();
  response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().unpin).toEqual([{ ref_kind: "DATASET", ref: DATASET }]);
  await expect.poll(async () => datasetPins(sessionId), { timeout: 30_000 }).toEqual([]);
  await expect(page.locator(`[data-pinned-ref='DATASET:${DATASET}']`)).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  await agentTab(page, "Context").click();
  await expect(page.locator("[data-pinned-refs]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`[data-pinned-ref='DATASET:${DATASET}']`)).toHaveCount(0);
  expect(await datasetPins(sessionId)).toEqual([]);
  assertions.push(`Unpin DATASET ${DATASET} → PATCH unpin ${response.status()}; the snapshot pins no DATASET`);
  persistence.push("page.reload() after Unpin: no DATASET pinned in the Context tab nor in GET snapshot pinned_refs");

  writeReceipt({
    test_id: "QE-A3I-pin-dataset", mapped_requirement_ids: ["QF-01-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["PATCH /sessions/{id}/context body and answer", "GET /sessions/{id}/snapshot pinned_refs and revision"],
    limitation: "the DATASET reaches can pin because a second window of the same session unpinned it while the first kept its pick (the only way a data ref the view holds is not pinned in a session); RUN through can pin is UI_FIXTURE only",
  });
  await context.close();
});
