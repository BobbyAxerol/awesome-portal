/**
 * QF-01-05 · Generic Pin to session / Unpin (A2 §9.3 pin/unpin context; S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * S12-A3I: the generic `Pin to session` (01 `template`) is built and proven by QE-A3I-pins-chips; it needs a session, so 01 before one and 02 show none (asserted). This spec drives the per-kind pin controls: the data card
 * (DATASET, CLOCK), Choose run (RUN), Pick a source on 02 (DRAFT). Each ref is then shown to reach the next turn: what the model is handed (the stored TOOL_RESULT of research.read_session_context,
 * read-only SQL as QE-P19B) and what it calls next (a pinned run makes scenario:read_context call the run reads). Then Unpin on the Context tab, a next turn, and the same two reads without the ref.
 *
 * Setup through the API (not under test): the draft the picker lists; the ALPHA pin, because no screen control pins an ALPHA.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedContent, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Event = { type: string; sequence: number; task_id: string | null; payload: { tool_call_id: string; name: string; outcome: string; failure_code: string | null } };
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
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const dataCard = (page: Page) => page.locator(".an-card[data-choose-data]");
const contextPatch = (page: Page, sessionId: string) => page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
const pinsOf = async (context: BrowserContext, sessionId: string) => (await snapshotOf(context, sessionId)).context.pinned_refs as Ref[];
const agentTab = (page: Page, name: string) => page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name, exact: true });

async function send(page: Page, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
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

/** One turn of scenario:read_context, to its end: the calls it made and what research.read_session_context handed the model. */
async function readTurn(page: Page, context: BrowserContext, sessionId: string) {
  const response = await send(page, "scenario:read_context");
  const body = await response.json();
  const task = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
  expect(task).toMatch(/^[a-z]+_/);
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.task_id === task && /^turn\.(completed|failed)$/.test(event.type)), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 180_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const calls = (await activity(context, sessionId)).filter((event) => event.task_id === task && event.type === "tool.call.completed").map((event) => event.payload);
  const sessionCall = calls.find((call) => call.name === "research.read_session_context");
  expect(sessionCall?.outcome, JSON.stringify(calls).slice(0, 300)).toBe("SUCCEEDED");
  const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${sessionCall!.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
  expect(stored.length).toBeGreaterThan(0);
  return { task, names: calls.map((call) => call.name), handed: handedContent((JSON.parse(stored) as { result: { output: { content: string } } }).result.output.content) };
}

test("QE-P20B-pin-next-turn: the pin controls that exist put each ref in the next turn's context; Unpin takes it out of the next turn; no Pin to session before a session", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const bound = (library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[]).find((item) => item.binding?.alpha_id);
  expect(bound, "a COMPLETED run bound to an alpha").toBeTruthy();
  const runId = bound!.run_id;
  const alphaId = bound!.binding!.alpha_id!;

  /* The named control, literally. */
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /Pin to session/ })).toHaveCount(0);
  assertions.push("01 before a session has no control named Pin to session (the generic one needs the session's context.update; QE-A3I-pins-chips drives it); the pins below are the per-kind controls");

  /* A session on 02; Pick a source is the person's DRAFT pin. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.getByRole("button", { name: /Pin to session/ })).toHaveCount(0);
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(page, `QE-P20B pin ${NONCE}: a session.`);
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 180_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const madeResponse = await context.request.post(`${API}/drafts`, { headers: await headers(context), data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, idempotency_key: `p20b-pin-draft-${NONCE}` } });
  expect(madeResponse.status(), await madeResponse.text()).toBeLessThan(300);
  const draftId = (await madeResponse.json()).draft_id as string;
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Pick a source" }).click();
  const row = page.locator(`[data-source-picker] button[title^='pins ${draftId} ']`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  const picked = contextPatch(page, sessionId);
  await row.click();
  const pickedResponse = await picked;
  expect(pickedResponse.status(), await pickedResponse.text()).toBeLessThan(300);
  expect(pickedResponse.request().postDataJSON().pin).toEqual([{ ref_kind: "DRAFT", ref: draftId }]);
  await expect.poll(async () => (await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "DRAFT").map((ref) => ref.ref), { timeout: 30_000 }).toEqual([draftId]);
  assertions.push(`02 Pick a source → the row of draft ${draftId} (setup: the draft through the API) → PATCH context pin DRAFT; snapshot pinned_refs names it`);

  /* A pick while the snapshot is on its way. Labelled browser-side delay: the GET waits in the browser, then route.continue; nothing is altered or fulfilled. */
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let heldReads = 0;
  const snapshotGlob = `**${API}/sessions/${sessionId}/snapshot*`;
  const heldRoutes: Promise<void>[] = [];
  await page.route(snapshotGlob, (route) => { heldReads += 1; const held = gate.then(() => route.continue()); heldRoutes.push(held); return held; });
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(dataCard(page)).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => heldReads, { timeout: 30_000 }).toBeGreaterThan(0);
  const pinsBeforeEarlyPick = await pinsOf(context, sessionId);
  const patchesBeforeEarlyPick = network.entries.filter((entry) => entry.method === "PATCH").length;
  const earlyRadio = dataCard(page).getByRole("radio", { name: "crypto-binance-1m" });
  await earlyRadio.click();
  const LOADING = "the session is still loading · nothing was picked · pick again";
  await expect(page.locator("main")).toContainText(LOADING, { timeout: 30_000 });
  await expect(earlyRadio).not.toBeChecked();
  expect(network.entries.filter((entry) => entry.method === "PATCH").length, "the early pick sent nothing").toBe(patchesBeforeEarlyPick);
  release();
  await Promise.all(heldRoutes);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await page.unroute(snapshotGlob);
  expect(await pinsOf(context, sessionId), "the early pick changed no pin").toEqual(pinsBeforeEarlyPick);
  assertions.push(`labelled browser-side delay of GET snapshot: the radio clicked while it waits → "${LOADING}", the radio stays unchecked, no PATCH, the server's pins unchanged`);

  /* 01: the data card and Choose run. */
  let patch = contextPatch(page, sessionId);
  const fresh = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/sessions/${sessionId}/snapshot` && r.ok(), { timeout: 30_000 });
  await dataCard(page).getByRole("radio", { name: "crypto-binance-1m" }).click();
  expect((await patch).status()).toBeLessThan(300);
  await expect(page.locator("main")).not.toContainText(LOADING, { timeout: 30_000 });
  await expect(dataCard(page)).toContainText("selected: crypto-binance-1m", { timeout: 30_000 });
  await fresh; /* the next pin carries the revision the page has read */
  patch = contextPatch(page, sessionId);
  await page.locator("[data-choose-run]").getByRole("button", { name: `Pin run ${runId}` }).click();
  expect((await patch).status()).toBeLessThan(300);
  await expect.poll(async () => (await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "RUN").map((ref) => ref.ref), { timeout: 30_000 }).toEqual([runId]);
  const alphaPatch = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: [{ ref_kind: "ALPHA", ref: alphaId }] } });
  expect(alphaPatch.status(), await alphaPatch.text()).toBeLessThan(300);
  const pinned = await pinsOf(context, sessionId);
  expect(pinned.map((ref) => ref.ref_kind).sort()).toEqual(expect.arrayContaining(["ALPHA", "CLOCK", "DATASET", "DRAFT", "RUN"]));
  assertions.push(`the person pins on 01: data card → ${pinned.filter((ref) => /DATASET|CLOCK/.test(ref.ref_kind)).map((ref) => `${ref.ref_kind} ${ref.ref}`).join(", ")}; Choose run → RUN ${runId}; setup (API, no control exists): ALPHA ${alphaId}`);

  /* The next turn holds every pin. */
  await page.reload();
  await expect(dataCard(page)).toContainText("selected: crypto-binance-1m", { timeout: 60_000 });
  const first = await readTurn(page, context, sessionId);
  for (const ref of pinned) expect(first.handed, `${ref.ref_kind} ${ref.ref} is in what the model was handed`).toContain(ref.ref);
  expect(first.names).toEqual(expect.arrayContaining(["research.read_session_context", "research.read_run_spec", "research.read_lineage"]));
  assertions.push(`next turn ${first.task}: research.read_session_context handed the model every pin (${pinned.map((ref) => ref.ref_kind).join(", ")}); the turn called ${first.names.join(", ")}`);

  /* Unpin on the Context tab, a next turn after each group. */
  await agentTab(page, "Context").click();
  const list = page.locator("[data-pinned-refs]");
  await expect(list.locator("[data-pinned-ref]")).toHaveCount(pinned.length, { timeout: 30_000 });
  const unpin = async (ref: Ref) => {
    const before = (await snapshotOf(context, sessionId)).context.revision as number;
    const row = list.locator(`[data-pinned-ref='${ref.ref_kind}:${ref.ref}']`);
    const answer = contextPatch(page, sessionId);
    await row.getByRole("button", { name: "Unpin" }).click();
    const response = await answer;
    expect(response.status(), await response.text()).toBeLessThan(300);
    expect(response.request().postDataJSON().unpin).toEqual([ref]);
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    expect((await snapshotOf(context, sessionId)).context.revision).toBe(before + 1);
  };
  const run = pinned.find((ref) => ref.ref_kind === "RUN")!;
  const alpha = pinned.find((ref) => ref.ref_kind === "ALPHA")!;
  await unpin(run);
  await agentTab(page, "Conversation").click();
  const second = await readTurn(page, context, sessionId);
  expect(second.handed, "the unpinned run is out of what the model is handed").not.toContain(run.ref);
  expect(second.handed).toContain(alpha.ref);
  expect(second.names).not.toContain("research.read_run_spec");
  expect(second.names).toContain("research.read_lineage");
  assertions.push(`Unpin RUN, next turn ${second.task}: the handed context no longer names ${run.ref}, the ALPHA is still there; the turn called ${second.names.join(", ")} (no run read)`);

  await agentTab(page, "Context").click();
  await unpin(alpha);
  await agentTab(page, "Conversation").click();
  const third = await readTurn(page, context, sessionId);
  expect(third.handed).not.toContain(alpha.ref);
  expect(third.names).toEqual(["research.read_session_context"]);
  assertions.push(`Unpin ALPHA, next turn ${third.task}: the handed context no longer names ${alpha.ref}; the turn called only ${third.names.join(", ")}`);

  await agentTab(page, "Context").click();
  const rest = await pinsOf(context, sessionId);
  expect(rest.length).toBeGreaterThan(0);
  for (const ref of rest) await unpin(ref);
  await agentTab(page, "Conversation").click();
  const fourth = await readTurn(page, context, sessionId);
  for (const ref of rest) expect(fourth.handed, ref.ref).not.toContain(ref.ref);
  assertions.push(`Unpin ${rest.map((ref) => ref.ref_kind).join(", ")}, next turn ${fourth.task}: the handed context names none of them`);

  await page.reload();
  await agentTab(page, "Context").click();
  await expect(list).toContainText("none · pick data or a run to pin one", { timeout: 60_000 });
  expect(await pinsOf(context, sessionId)).toEqual([]);
  persistence.push(`after page.reload(): the Context tab reads "none · pick data or a run to pin one", GET snapshot pinned_refs is empty; the four stored TOOL_RESULT rows are the server's record of each turn`);

  writeReceipt({
    test_id: "QE-P20B-pin-next-turn", mapped_requirement_ids: ["QF-01-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["PATCH /sessions/{id}/context body and answer", "GET /sessions/{id}/snapshot pinned_refs and revision", "GET /sessions/{id}/activity tool calls", "read-only SQL: ai_native.checkpoints TOOL_RESULT of research.read_session_context (the QE-P19B read)"],
    limitation: "pins here come from the per-kind controls (data card, Choose run, Pick a source); the generic Pin to session is QE-A3I-pins-chips; the ALPHA pin here is API setup; the control that pins an ALPHA is QE-P22B-alpha-pin. The one delay of GET snapshot is a labelled browser-side delay, used only for the early pick",
  });
  await context.close();
});
