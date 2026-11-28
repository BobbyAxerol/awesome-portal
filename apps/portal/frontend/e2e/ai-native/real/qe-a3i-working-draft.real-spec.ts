/**
 * S12-A3I · two defects of the owner's A→Z demo on the cell (2026-11-03). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER (no model).
 *
 * What this proves, each against the server's own record:
 *  (a) working draft · on 01 with a session and no DRAFT pinned, `Use template` sends one POST drafts (session_id) and then one
 *      PATCH context { pin: [DRAFT <the draft the POST answered>] } before 02 opens; GET snapshot pins exactly that DRAFT; the next
 *      turn's stored research.read_session_context TOOL_RESULT (read-only SQL, as QE-P19B) names it, so the agent reads the draft
 *      the screen shows; after a reload of 02 the snapshot still pins it once.
 *  (c) refused call · `scenario:review_submit alpha=…` sent as a chat turn in ASK: the stored tool.call.completed of reviews.submit is
 *      DENIED TOOL_NOT_IN_TASK_KIND (reviews.submit is a REVIEW-task tool, Ask and Build alike); the reply on the page carries the
 *      `[data-refused-call="reviews.submit"]` line with that code, and its words read "Review not submitted", never "Review submitted".
 *
 * Not proven here: (b) the 06 Register gate on an unedited child: the cell needs a version registered through AI Native from another
 * draft of the same bytes, which this spec does not set up; UI_FIXTURE `nextVersion.test.tsx` (A3I describe) holds it. A refused
 * working-draft pin (no fault the signed-in owner can reach) is UI_FIXTURE `s12P22aStart.test.tsx` only.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Event = { type: string; task_id: string | null; payload: { tool_call_id: string; name: string; outcome: string; failure_code: string | null } };
const pathOf = (url: string) => new URL(url).pathname;
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const draftPins = async (context: BrowserContext, sessionId: string) =>
  ((await snapshotOf(context, sessionId)).context.pinned_refs as Ref[]).filter((ref) => ref.ref_kind === "DRAFT").map((ref) => ref.ref);
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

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

async function send(page: Page, context: BrowserContext, sessionId: string, text: string): Promise<string> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions/${sessionId}/messages`);
  await sendButton(page).click();
  const post = await posted;
  expect(post.status(), await post.text().catch(() => "")).toBeLessThan(300);
  const task = (await post.json()).task?.task_id as string;
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.task_id === task && /^turn\.(completed|failed)$/.test(event.type)), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  await settled(context, sessionId);
  return task;
}

test("QE-A3I-working-draft: a draft an entry creates is the session's pinned draft; a refused tool call is never drawn as done", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* A session in ASK through the person's first Send on 01. */
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(`QE-A3I working draft ${NONCE}: a session.`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/s\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  expect(await draftPins(context, sessionId)).toEqual([]);

  /* (a) Use template: POST drafts, then the pin, then 02. */
  const order: string[] = [];
  const onRequest = (request: Request) => {
    if (request.method() === "POST" && pathOf(request.url()) === `${API}/drafts`) order.push("POST drafts");
    if (request.method() === "PATCH" && pathOf(request.url()) === `${API}/sessions/${sessionId}/context`) order.push("PATCH context");
  };
  page.on("request", onRequest);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts`);
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await page.getByRole("button", { name: "Use template", exact: true }).click();
  const draftId = ((await (await created).json()).draft_id) as string;
  const patch = await pinned;
  expect(patch.status(), await patch.text()).toBeLessThan(300);
  expect(patch.request().postDataJSON().pin).toEqual([{ ref_kind: "DRAFT", ref: draftId }]);
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 60_000 });
  page.off("request", onRequest);
  expect(order).toEqual(["POST drafts", "PATCH context"]);
  await expect.poll(() => draftPins(context, sessionId), { timeout: 30_000 }).toEqual([draftId]);
  assertions.push(`01 Use template → ${order.join(" → ")} (pin [DRAFT ${draftId}]) → 02; GET snapshot pins DRAFT ${draftId} only`);

  const task = await send(page, context, sessionId, "scenario:read_context");
  const call = (await activity(context, sessionId)).find((event) => event.task_id === task && event.type === "tool.call.completed" && event.payload.name === "research.read_session_context");
  expect(call?.payload.outcome).toBe("SUCCEEDED");
  const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${call!.payload.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
  expect(stored).toContain(draftId);
  persistence.push(`next turn ${task}: the stored TOOL_RESULT of research.read_session_context names DRAFT ${draftId}`);
  await page.reload();
  await expect.poll(() => draftPins(context, sessionId), { timeout: 30_000 }).toEqual([draftId]);
  persistence.push(`after page.reload() of 02: GET snapshot still pins DRAFT ${draftId} once`);

  /* (c) review_submit as a chat turn (ASK): refused at the gateway, and the page says so beside the words. */
  /* Closing 2026-11-03: the scripted review needs an alpha (no ALPHA pin here → "No alpha is pinned", no call); it is named in the text, as QE-P20B kit map does. */
  const review = await send(page, context, sessionId, "scenario:review_submit alpha=delta-rsi-polynomial-alpha");
  const refused = (await activity(context, sessionId)).find((event) => event.task_id === review && event.type === "tool.call.completed" && event.payload.name === "reviews.submit");
  expect([refused?.payload.outcome, refused?.payload.failure_code]).toEqual(["DENIED", "TOOL_NOT_IN_TASK_KIND"]);
  const line = page.locator('[data-refused-call="reviews.submit"]').last();
  await expect(line).toContainText("DENIED TOOL_NOT_IN_TASK_KIND · not done", { timeout: 60_000 });
  const turn = line.locator("xpath=ancestor::*[@data-turn][1]");
  await expect(turn).toContainText("Review not submitted");
  await expect(turn).not.toContainText("Review submitted");
  assertions.push(`chat turn ${review}: stored tool.call.completed reviews.submit DENIED TOOL_NOT_IN_TASK_KIND; the reply draws the refused line and reads "Review not submitted"`);
  await page.reload();
  await expect(page.locator('[data-refused-call="reviews.submit"]').last()).toContainText("TOOL_NOT_IN_TASK_KIND", { timeout: 60_000 });
  persistence.push("after page.reload(): the refused line is rebuilt from the stored event");

  writeReceipt({
    test_id: "QE-A3I-working-draft", mapped_requirement_ids: ["A3I-2a", "A3I-2c", "QF-01-07", "QF-02-33"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST /drafts answer", "PATCH /sessions/{id}/context body", "GET /sessions/{id}/snapshot pinned_refs", "GET /sessions/{id}/activity tool.call.completed", "read-only SQL: ai_native.checkpoints TOOL_RESULT of research.read_session_context"],
    limitation: "(b) the 06 Register gate on an unedited child and a refused working-draft pin are UI_FIXTURE only; the request order is the browser's view of one page",
  });
  await context.close();
});
