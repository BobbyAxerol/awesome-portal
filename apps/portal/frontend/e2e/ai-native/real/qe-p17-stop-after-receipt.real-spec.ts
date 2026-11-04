/**
 * Stop after a tool receipt, then Retry (QF-GW-40, QF-GW-24 draft.read), on the cell (S12-P17).
 * Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway.
 *
 * `receipt_then_stop` reads the pinned draft, proposes one change, then the stream hangs. The person's Stop on 01 ends the turn; Retry opens a
 * second attempt of the same turn, which asks for the same calls. GET /drafts/{id}/proposals is the source: one proposal before and after.
 *
 * Setup through the API (not under test): the draft and the pin.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");

test.setTimeout(10 * 60_000);

type ToolEvent = { type: string; payload: { name?: string; outcome?: string; failure_code?: string | null; tool_call_id?: string } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P17-stop-after-receipt: Stop after a committed tool receipt, then Retry: the proposal exists once and the retry reads the same draft head", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P17 ${NONCE}: a draft to stop on.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p17s-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P17 ${NONCE} · minimal valid imported alpha`), idempotency_key: `p17s-save-${NONCE}` } })).json();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): draft ${made.draft_id} head ${saved.revision.revision_id}, pinned on ${sessionId}`);

  const proposals = async () => ((await getJson(context, `${API}/drafts/${made.draft_id}/proposals`)).items ?? []) as { base_revision_id?: string }[];
  expect(await proposals()).toEqual([]);

  const sent = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
    data: { client_message_id: `msg-${randomUUID()}`, idempotency_key: `p17s-send-${randomUUID()}`, text: "scenario:receipt_then_stop", mode: "BUILD", context_revision: (await snapshot()).context.revision, action_id: "authoring.request" } });
  expect(sent.status(), await sent.text()).toBeLessThan(300);
  const receipt = await sent.json();
  const taskId = (receipt.task?.task_id ?? receipt.receipt?.task?.task_id) as string;
  const turnId = (receipt.attempt?.turn_id ?? receipt.receipt?.attempt?.turn_id) as string;

  const tools = async () => (((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items ?? []) as (ToolEvent & { task_id: string | null })[])
    .filter((event) => event.type === "tool.call.completed" && event.task_id === taskId).map((event) => event.payload);
  await expect.poll(async () => (await tools()).map((call) => `${call.name} ${call.outcome}`), { timeout: 120_000, intervals: [500] }).toEqual(["draft.read SUCCEEDED", "draft.propose_change SUCCEEDED"]);
  const held = await proposals();
  expect(held.length).toBe(1);
  assertions.push(`scenario:receipt_then_stop as authoring.request: draft.read SUCCEEDED, draft.propose_change SUCCEEDED, then the stream hangs; GET /drafts/{id}/proposals: 1`);

  /* The person's Stop, on the screen. */
  await page.reload();
  await page.getByRole("button", { name: "Stop", exact: true }).click({ timeout: 60_000 });
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 60_000, intervals: [500] }).toBe("STOPPED");
  expect((await proposals()).length).toBe(1);
  assertions.push("Stop on 01 → task STOPPED; the proposal stays: 1");

  /* The person's Retry, on the screen when offered. */
  const retried = page.waitForResponse((r) => r.request().method() === "POST" && /\/turns\/[^/]+\/retry$/.test(new URL(r.url()).pathname), { timeout: 60_000 });
  await page.getByRole("button", { name: /^Retry/ }).first().click({ timeout: 60_000 });
  const answer = await retried;
  expect(answer.status(), await answer.text()).toBe(202);
  expect((await answer.json()).attempt.ordinal).toBe(2);
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 120_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED)$/);
  const calls = await tools();
  expect(calls.filter((call) => call.name === "draft.propose_change").every((call) => call.outcome === "SUCCEEDED")).toBe(true);
  expect(calls.filter((call) => call.name === "draft.propose_change").map((call) => call.tool_call_id)).toEqual(["tc_receipt_then_stop_1_0", "tc_receipt_then_stop_1_0"]);
  expect((await proposals()).length).toBe(1);
  assertions.push(`Retry on 01 → POST /turns/${turnId}/retry 202, attempt 2; the calls of the turn: ${calls.map((call) => `${call.name} ${call.outcome}`).join("; ")}; GET /drafts/{id}/proposals: 1, so the second call reused the first receipt`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("the proposal exists once", { timeout: 60_000 });
  assertions.push("after page.reload() the closing line of attempt 2 comes back from the server");

  writeReceipt({
    test_id: "QE-P17-stop-after-receipt",
    mapped_requirement_ids: ["QF-GW-24", "QF-GW-40"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["GET /drafts/{id}/proposals after each step", "GET /sessions/{id}/activity", "01 after page.reload()"],
    expected_source_refs: ["GET /drafts/{id}/proposals"],
    limitation: "the model is the scripted adapter; the send goes through the API because the composer sends authoring.request from 03 only",
  });
  await context.close();
});
