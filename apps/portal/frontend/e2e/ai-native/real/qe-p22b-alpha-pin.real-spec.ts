/**
 * QF-01-05 · Pin to session / Unpin of an ALPHA from the Library dialog (S12-P22B; A2 §9.3). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Needs the images with the S12-P22B fix: on an older cell the dialog has no such row.
 *
 * The dialog lists what GET authoring/sources registered, one row per alpha. The person pins one: PATCH context at the snapshot's revision, read back from the snapshot and after a reload. The next turn's context holds
 * it: what research.read_session_context handed the model, read-only SQL as QE-P20B-pin-next-turn. Unpin takes it out the same way.
 *
 * This covers ALPHA, the kind with no control before. It is not the hi-fi's one generic control for any ref: see DEFECTS.md.
 *
 * Setup through the API (not under test): none; the session is the person's first Send, the alpha is whatever the server lists.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ROOT, handedContent, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const DIALOG = "Indicators, helpers and alphas";

test.setTimeout(8 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Event = { type: string; task_id: string | null; payload: { tool_call_id: string; name: string; outcome: string } };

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
const pinsOf = async (context: BrowserContext, sessionId: string) => (await snapshotOf(context, sessionId)).context.pinned_refs as Ref[];
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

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

async function openDialog(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Alphas", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: DIALOG });
  await expect(dialog).toBeVisible();
  return dialog;
}
const closeDialog = async (page: Page) => {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: DIALOG })).toHaveCount(0);
};

/** One turn of scenario:read_context, to its end: what research.read_session_context handed the model. */
async function handedNextTurn(page: Page, context: BrowserContext, sessionId: string): Promise<string> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:read_context");
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions/${sessionId}/messages`);
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const task = (await response.json()).task.task_id as string;
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.task_id === task && /^turn\.(completed|failed)$/.test(event.type)), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  const call = (await activity(context, sessionId)).find((event) => event.task_id === task && event.type === "tool.call.completed" && event.payload.name === "research.read_session_context");
  expect(call?.payload.outcome).toBe("SUCCEEDED");
  const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${call!.payload.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
  expect(stored.length).toBeGreaterThan(0);
  return handedContent((JSON.parse(stored) as { result: { output: { content: string } } }).result.output.content);
}

test("QE-P22B-alpha-pin: Pin to session and Unpin on the Library dialog's alpha row move the ALPHA ref at the snapshot's revision, and the next turn's context follows", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P22B ${NONCE}: pin an alpha.`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 180_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  /* What the server lists, compared with the rows. */
  const sources = await getJson(context, `${API}/authoring/sources`);
  expect(sources.registered.availability).toBe("AVAILABLE");
  const listed = [...new Set((sources.registered.entries as { alpha_id?: string }[]).flatMap((entry) => (entry.alpha_id ? [entry.alpha_id] : [])))];
  expect(listed.length, "a registered alpha on the cell").toBeGreaterThan(0);
  const alphaId = listed[0]!;
  const dialog = await openDialog(page);
  await expect(dialog.locator("[data-library-alpha]")).toHaveCount(listed.length, { timeout: 60_000 });
  const row = dialog.locator(`[data-library-alpha='${alphaId}']`);
  assertions.push(`the dialog lists ${listed.length} alpha row(s), one per alpha GET authoring/sources registered`);

  /* Pin. */
  const before = (await snapshotOf(context, sessionId)).context.revision as number;
  let patch = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await row.getByRole("button", { name: "Pin to session" }).click();
  let answer = await patch;
  expect(answer.status(), await answer.text()).toBeLessThan(300);
  expect(answer.request().postDataJSON()).toEqual({ expected_revision: before, pin: [{ ref_kind: "ALPHA", ref: alphaId }] });
  await expect(row.getByRole("button", { name: "Unpin" })).toBeVisible({ timeout: 30_000 });
  const pinned = await snapshotOf(context, sessionId);
  expect(pinned.context.revision).toBe(before + 1);
  expect(pinned.context.pinned_refs).toContainEqual({ ref_kind: "ALPHA", ref: alphaId });
  assertions.push(`Pin to session on ${alphaId} → PATCH context { expected_revision ${before}, pin ALPHA } ${answer.status()}; snapshot revision ${before + 1} names it; the row then offers Unpin`);

  await page.reload();
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  const reopened = await openDialog(page);
  await expect(reopened.locator(`[data-library-alpha='${alphaId}']`).getByRole("button", { name: "Unpin" })).toBeVisible({ timeout: 60_000 });
  persistence.push("page.reload() after the pin: the row offers Unpin, from the snapshot read");
  await closeDialog(page);

  const handed = await handedNextTurn(page, context, sessionId);
  expect(handed, "the pinned alpha is in what the model was handed").toContain(alphaId);
  assertions.push(`next turn: research.read_session_context handed the model ${alphaId} (the stored TOOL_RESULT)`);

  /* Unpin. */
  const dialog2 = await openDialog(page);
  const revision = (await snapshotOf(context, sessionId)).context.revision as number;
  patch = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await dialog2.locator(`[data-library-alpha='${alphaId}']`).getByRole("button", { name: "Unpin" }).click();
  answer = await patch;
  expect(answer.status(), await answer.text()).toBeLessThan(300);
  expect(answer.request().postDataJSON()).toEqual({ expected_revision: revision, unpin: [{ ref_kind: "ALPHA", ref: alphaId }] });
  await expect(dialog2.locator(`[data-library-alpha='${alphaId}']`).getByRole("button", { name: "Pin to session" })).toBeVisible({ timeout: 30_000 });
  expect((await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "ALPHA")).toEqual([]);
  assertions.push(`Unpin → PATCH context { expected_revision ${revision}, unpin ALPHA } ${answer.status()}; snapshot has no ALPHA; the row offers Pin to session again`);
  await closeDialog(page);

  const after = await handedNextTurn(page, context, sessionId);
  expect(after, "the unpinned alpha is out of what the model is handed").not.toContain(alphaId);
  assertions.push("next turn: the handed context no longer holds the alpha");

  await page.reload();
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  const last = await openDialog(page);
  await expect(last.locator(`[data-library-alpha='${alphaId}']`).getByRole("button", { name: "Pin to session" })).toBeVisible({ timeout: 60_000 });
  persistence.push("page.reload() after the unpin: the row offers Pin to session");

  writeReceipt({ test_id: "QE-P22B-alpha-pin", mapped_requirement_ids: ["QF-01-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [], persistence_assertion_refs: persistence,
    expected_source_refs: ["GET authoring/sources (registered)", "GET sessions/{id}/snapshot (context.revision, pinned_refs)", "PATCH sessions/{id}/context request and answer", "stored TOOL_RESULT of research.read_session_context"],
    limitation: "the ALPHA pin is a control on the Library dialog, not the hi-fi's generic `Pin to session` on 01 `template` that pins a source and the brief together; the other kinds keep their own pins (QE-P20B-pin-next-turn)" });
  await context.close();
});
