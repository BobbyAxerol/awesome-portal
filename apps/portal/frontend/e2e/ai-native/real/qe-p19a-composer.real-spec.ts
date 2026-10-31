/**
 * The composer on the cell (S12-P19): the send action of each screen (QF-SH-02), Cmd/Ctrl+Enter (QF-SH-03), Ask / Build both ways (QF-SH-04), the context chips (QF-SH-16) and
 * the attachments that ride on a Send (QF-SH-17). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER; every message is typed and sent on the screen.
 *
 * Setup through the API (not under test): the nine run pins the attachment limit needs, the unreadable ref. The stored plan is read with the same read-only SQL as QE-P16.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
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
const isMessagePost = (r: Response) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(pathOf(r.url()));

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 120_000, intervals: [500] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

async function send(page: Page, text: string): Promise<Response> {
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await sendButton(page).click();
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

async function activityItems(context: BrowserContext, sessionId: string) {
  return (await getJson(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items as { sequence: number; type: string; task_id: string | null; payload: Record<string, unknown> }[];
}

test("QE-P19A-send-actions: Send on 02, 03 and 04 carries the screen's send action and the server opens a task of that kind; 01 and 05 stay plain", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A send ${NONCE}: a session.`);

  const screens = [
    { path: `/write/${sessionId}`, screen: "02 Write Indicator", action: "analysis.request", kind: "ANALYSIS" },
    { path: `/refine/${sessionId}`, screen: "03 Refine Candidate", action: "authoring.request", kind: "AUTHORING" },
    { path: `/verify/${sessionId}`, screen: "04 Verify with QuantBT", action: "experiment.request", kind: "EXPERIMENT" },
    { path: `/read-results/${sessionId}`, screen: "05 Read Results", action: null, kind: "CHAT" },
    { path: `/s/${sessionId}`, screen: "01 Start Research", action: null, kind: "CHAT" },
  ] as const;
  for (const entry of screens) {
    await page.goto(`${ROOT}${entry.path}`);
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
    const offered = (await snapshotOf(context, sessionId)).available_actions.find((row: { action_id: string }) => row.action_id === entry.action);
    if (entry.action) expect(offered?.enabled, `${entry.action} offered`).toBe(true);
    const response = await send(page, `QE-P19A send ${NONCE} on ${entry.screen}.`);
    const body = response.request().postDataJSON() as { action_id?: string; text: string };
    if (entry.action) expect(body.action_id).toBe(entry.action);
    else expect(body.action_id ?? "conversation.send").toBe("conversation.send");
    await settled(context, sessionId);
    await page.reload();
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    const snapshot = await snapshotOf(context, sessionId);
    expect(snapshot.axes.effort_level.task_kind).toBe(entry.kind);
    await expect(page.locator("main")).toContainText(`QE-P19A send ${NONCE} on ${entry.screen}.`, { timeout: 60_000 });
    assertions.push(`${entry.screen}: the composer's Send → POST messages action_id ${body.action_id ?? "(none)"}; snapshot task ${snapshot.axes.effort_level.task_id} kind ${snapshot.axes.effort_level.task_kind}; the message is on the screen after page.reload()`);
  }

  writeReceipt({
    test_id: "QE-P19A-send-actions", mapped_requirement_ids: ["QF-SH-02"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["GET /sessions/{id}/snapshot axes.effort_level.task_kind after page.reload() on each screen"],
    expected_source_refs: ["snapshot available_actions (the send kind offered enabled)", "GET /sessions/{id}/snapshot axes.effort_level"],
    limitation: "the reply of each task is the scripted TEST_ADAPTER's; what a real model does with the kind is not shown",
  });
  await context.close();
});

test("QE-P19A-keys: Cmd/Ctrl+Enter is Send: it creates the session, sends, keeps the text while Send is disabled, and sends nothing from an empty composer", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const posts = () => network.entries.filter((entry) => entry.method === "POST" && /\/messages$/.test(entry.path)).length;

  /* Ctrl+Enter on 01: the first Send, with the keyboard. */
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  const first = `QE-P19A keys ${NONCE}: first, Ctrl+Enter.`;
  await composer(page).fill(first);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions`);
  await composer(page).press("Control+Enter");
  expect((await created).status()).toBeLessThan(300);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await settled(context, sessionId);
  await expect(composer(page)).toHaveValue("");
  assertions.push(`Ctrl+Enter on 01 → POST sessions 2xx ${sessionId}; the scripted reply came back; the composer is empty`);

  /* An empty composer sends nothing. */
  const emptyBefore = posts();
  await composer(page).focus();
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(1_000);
  expect(posts()).toBe(emptyBefore);
  assertions.push("Ctrl+Enter on an empty composer → no POST messages");

  /* Cmd+Enter in the session. */
  const second = `QE-P19A keys ${NONCE}: second, Cmd+Enter.`;
  await composer(page).fill(second);
  const posted = page.waitForResponse(isMessagePost);
  await composer(page).press("Meta+Enter");
  expect((await posted).status()).toBeLessThan(300);
  await expect(page.locator("[data-turn][data-role='AGENT']")).toHaveCount(2, { timeout: 60_000 });
  await settled(context, sessionId);
  assertions.push("Cmd+Enter in the session → one POST messages 2xx; the second reply came back");

  /* While a turn runs Send is disabled: the shortcut does nothing and the text stays. */
  await composer(page).fill("scenario:long_stream");
  const running = page.waitForResponse(isMessagePost);
  await composer(page).press("Control+Enter");
  expect((await running).status()).toBeLessThan(300);
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 60_000, intervals: [300] }).toBe("RUNNING");
  await expect(sendButton(page)).toBeDisabled({ timeout: 30_000 });
  const held = `QE-P19A keys ${NONCE}: third, held while running.`;
  const heldBefore = posts();
  await composer(page).fill(held);
  await composer(page).press("Control+Enter");
  await page.waitForTimeout(1_500);
  expect(posts()).toBe(heldBefore);
  await expect(composer(page)).toHaveValue(held);
  const reason = (await page.locator(".an-composer-reason").textContent())?.replace(/\s+/g, " ").trim();
  assertions.push(`task RUNNING (snapshot), Send disabled ("${reason}") → Ctrl+Enter sends nothing, the text stays in the composer`);

  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 60_000, intervals: [500] }).toBe("STOPPED");
  await expect(sendButton(page)).toBeEnabled({ timeout: 30_000 });
  const released = page.waitForResponse(isMessagePost);
  await composer(page).press("Control+Enter");
  expect((await released).status()).toBeLessThan(300);
  await settled(context, sessionId);
  await expect(composer(page)).toHaveValue("");
  assertions.push("after Stop (snapshot STOPPED) Send is enabled again and Ctrl+Enter sends the kept text");

  /* What the server holds, on the screen after a reload. */
  await page.reload();
  const users = page.locator("[data-turn][data-role='USER']");
  await expect(users).toHaveCount(4, { timeout: 60_000 });
  for (const text of [first, second, "scenario:long_stream", held]) await expect(users.filter({ hasText: text })).toHaveCount(1);
  const activity = JSON.stringify(await activityItems(context, sessionId));
  const accepted = (await activityItems(context, sessionId)).filter((event) => event.type === "turn.accepted").length;
  expect(accepted).toBe(4);
  assertions.push(`after page.reload(): four user messages in the order sent, four turn.accepted in Activity; ${activity.length} bytes of Activity read`);

  writeReceipt({
    test_id: "QE-P19A-keys", mapped_requirement_ids: ["QF-SH-03"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the four user messages of the session", "GET /sessions/{id}/activity turn.accepted count"],
    expected_source_refs: ["GET /sessions/{id}/snapshot axes.task (RUNNING, STOPPED)", "GET /sessions/{id}/activity"],
    limitation: "Meta and Control are pressed on Linux Chromium; the composer accepts either, on any platform",
  });
  await context.close();
});

test("QE-P19A-mode: Ask and Build each way change the session's mode on the server, follow the person across screens and survive a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A mode ${NONCE}: a session.`);
  const mode = page.getByRole("group", { name: "Mode" });
  const patched = () => page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);

  const flip = async (label: "Ask" | "Build", value: "ASK" | "BUILD", other: "Ask" | "Build") => {
    const before = (await snapshotOf(context, sessionId)).context.revision as number;
    const answer = patched();
    await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: label }).click();
    const response = await answer;
    expect(response.status(), await response.text()).toBeLessThan(300);
    expect(response.request().postDataJSON().mode).toBe(value);
    await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: other })).toHaveAttribute("aria-pressed", "false");
    const server = await snapshotOf(context, sessionId);
    expect(server.context.mode).toBe(value);
    expect(server.context.revision).toBe(before + 1);
    expect(server.context.manifest.intent.ref).toBe(`mode:${value.toLowerCase()}`);
    await page.reload();
    await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
    assertions.push(`Mode › ${label} → PATCH context {mode ${value}} 2xx; ${label} pressed; snapshot mode ${server.context.mode}, revision ${before} → ${server.context.revision}, intent ${server.context.manifest.intent.ref}; still pressed after page.reload()`);
  };

  await expect(mode.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true");
  await flip("Build", "BUILD", "Ask");
  /* The same switch on another screen: the mode belongs to the session. */
  await page.getByRole("navigation", { name: "AI Native focus" }).getByRole("link", { name: "05 Read" }).click();
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  assertions.push("05 Read opened from the step strip shows Build pressed: the session's mode");
  await flip("Ask", "ASK", "Build");

  /* The next message goes in the mode the server holds. */
  const answer = await send(page, `QE-P19A mode ${NONCE}: in Ask.`);
  expect(answer.request().postDataJSON().mode ?? "ASK").toBe("ASK");
  await settled(context, sessionId);
  assertions.push("the next Send carries Ask");

  writeReceipt({
    test_id: "QE-P19A-mode", mapped_requirement_ids: ["QF-SH-04"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() after each switch: the pressed button follows the snapshot"],
    expected_source_refs: ["PATCH /sessions/{id}/context answer", "GET /sessions/{id}/snapshot context.mode, revision, manifest.intent"],
    limitation: "the refused switch (a stale window, 409, no optimistic mode) is receipt QE-P19A-conflict",
  });
  await context.close();
});

test("QE-P19A-chips: each composer chip adds its mention to the draft, says what it would bind, and a Send carries the words and changes no context", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A chips ${NONCE}: a session.`);
  const chip = (label: string) => page.locator("[data-composer] .an-chip-btn", { hasText: new RegExp(`^${label}$`) });

  /* 01: the six chips, with nothing bound. */
  const labels = ["@chart", "@source", "@indicator", "@selected-range", "@run", "@window"];
  await expect(page.locator("[data-composer] > div").first().locator(".an-chip-btn")).toHaveText(labels);
  let expected = "";
  for (const label of labels) {
    await expect(chip(label)).toHaveClass(/grey/);
    await expect(chip(label)).toHaveAttribute("title", /UNBOUND/);
    await chip(label).click();
    expected = expected.length > 0 ? `${expected.trimEnd()} ${label} ` : `${label} `;
    await expect(composer(page)).toHaveValue(expected);
  }
  assertions.push(`01 with nothing bound: ${labels.join(" ")} each grey with its UNBOUND reason in the title; a click appends the mention; composer "${expected.trim()}"`);

  /* The draft follows the person across a reload (this tab). */
  await page.reload();
  await expect(composer(page)).toHaveValue(expected, { timeout: 60_000 });

  /* A picked dataset turns @chart on, with the binding in its title. */
  const dataCard = page.locator(".an-card[data-choose-data]");
  const picked = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await dataCard.getByRole("radio", { name: "crypto-binance-1m" }).click();
  expect((await picked).status()).toBeLessThan(300);
  await expect(chip("@chart")).toHaveClass(/teal/, { timeout: 30_000 });
  const chartTitle = await chip("@chart").getAttribute("title");
  expect(chartTitle).toContain("crypto-binance-1m");
  assertions.push(`after the pick @chart is teal, title "${chartTitle}"`);

  /* Send: the words travel; no pin, no attachment. */
  const revision = (await snapshotOf(context, sessionId)).context.revision as number;
  const pins = JSON.stringify((await snapshotOf(context, sessionId)).context.pinned_refs);
  const posted = page.waitForResponse(isMessagePost);
  await sendButton(page).click();
  const response = await posted;
  expect(response.status()).toBeLessThan(300);
  const body = response.request().postDataJSON() as { text: string; attachments?: unknown };
  expect(body.text).toBe(expected.trim());
  expect(body.attachments).toBeUndefined();
  await settled(context, sessionId);
  const after = await snapshotOf(context, sessionId);
  expect(after.context.revision).toBe(revision);
  expect(JSON.stringify(after.context.pinned_refs)).toBe(pins);
  await page.reload();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: expected.trim() })).toHaveCount(1, { timeout: 60_000 });
  assertions.push(`Send: POST messages text "${body.text}", no attachments; context revision ${revision} unchanged, pins unchanged: the chips bind nothing on Send; the message is there after page.reload()`);

  /* The chips of the other screens. */
  for (const [path, screen] of [[`/write/${sessionId}`, "02 Write Indicator"], [`/refine/${sessionId}`, "03 Refine Candidate"], [`/verify/${sessionId}`, "04 Verify with QuantBT"], [`/read-results/${sessionId}`, "05 Read Results"], [`/next/${sessionId}`, "06 Next Version"]] as const) {
    await page.goto(`${ROOT}${path}`);
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 60_000 });
    const chips = page.locator("[data-composer] > div").first().locator(".an-chip-btn");
    await expect(chips.first()).toBeVisible({ timeout: 30_000 });
    const rows = await chips.evaluateAll((nodes) => nodes.map((node) => ({ text: node.textContent ?? "", disabled: (node as HTMLButtonElement).disabled, title: node.getAttribute("title") ?? "" })));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.title.length, `${screen} ${row.text} says what it binds`).toBeGreaterThan(0);
    const usable = rows.find((row) => !row.disabled);
    expect(usable, `${screen} has a usable chip`).toBeTruthy();
    await chips.filter({ hasText: new RegExp(`^${usable!.text}$`) }).first().click();
    await expect(composer(page)).toHaveValue(`${usable!.text} `);
    await composer(page).fill("");
    assertions.push(`${screen}: ${rows.map((row) => `${row.text}${row.disabled ? " (disabled)" : ""}`).join(" ")}; a click on ${usable!.text} adds its mention`);
  }

  writeReceipt({
    test_id: "QE-P19A-chips", mapped_requirement_ids: ["QF-SH-16"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the draft with the mentions (this tab), then the sent message from the server"],
    expected_source_refs: ["POST /sessions/{id}/messages body", "GET /sessions/{id}/snapshot context.revision, pinned_refs before and after"],
    limitation: "a chip adds words only: ACTION_TRACEABILITY names context.update on Send with resolvable refs, and no chip resolves a ref on Send (the matrix row says so too)",
  });
  await context.close();
});

test("QE-P19A-attachments: the composer attaches the session's pins, stops at eight, the Send carries them as refs and the stored plan delivers them as ids", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A attach ${NONCE}: a session.`);

  /* Before a pin there is nothing to attach. */
  await expect(page.locator("[data-attachments]")).toHaveCount(0);
  assertions.push("no pin → no attach row");

  /* One pin by the person's click; the rest (setup, API) to reach the limit. */
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const runs = (library.items as { run_id: string }[]).map((item) => item.run_id);
  expect(runs.length).toBeGreaterThanOrEqual(9);
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await page.getByRole("button", { name: `Pin run ${runs[0]}` }).click();
  expect((await pinned).status()).toBeLessThan(300);
  const row = page.locator("[data-attachments]");
  await expect(row).toBeVisible({ timeout: 30_000 });
  const ref = (run: string) => row.locator(`[data-attach-ref='RUN:${run}']`);
  await expect(ref(runs[0]!)).toHaveAttribute("aria-pressed", "false");
  await expect(row.locator("[data-attach-count]")).toHaveText("0/8 refs · files · NOT_ENABLED · refs only");

  /* One attachment, sent. */
  await ref(runs[0]!).click();
  await expect(ref(runs[0]!)).toHaveAttribute("aria-pressed", "true");
  await expect(row.locator("[data-attach-count]")).toContainText("1/8 refs");
  await composer(page).fill(`QE-P19A attach ${NONCE}: one ref.`);
  let posted = page.waitForResponse(isMessagePost);
  await sendButton(page).click();
  let response = await posted;
  expect(response.status(), await response.text()).toBeLessThan(300);
  expect(response.request().postDataJSON().attachments).toEqual([{ ref_kind: "RUN", ref: runs[0] }]);
  await settled(context, sessionId);
  await expect(ref(runs[0]!)).toHaveAttribute("aria-pressed", "false", { timeout: 30_000 });
  await expect(row.locator("[data-attach-count]")).toContainText("0/8 refs");
  const planItems = async () => {
    const text = await psql(`SELECT a.context_plan::text FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id WHERE t.session_id = '${sessionId}' AND a.context_plan IS NOT NULL ORDER BY t.created_at DESC, a.ordinal DESC LIMIT 1`);
    return (JSON.parse(text) as { context_items?: { kind: string; ref_kind: string; ref: string; admission: string; pinned: boolean | null; trust: string }[] }).context_items ?? [];
  };
  const single = await planItems();
  expect(single.map((item) => [item.kind, item.ref_kind, item.ref, item.pinned])).toEqual([["ATTACHMENT", "RUN", runs[0], true]]);
  assertions.push(`Pin run → attach row; the chip pressed, 1/8; Send → POST messages attachments [RUN ${runs[0]}]; the row clears; stored plan context_items ${JSON.stringify(single[0])}`);

  /* Eight is the limit: the ninth pin cannot be pressed until one is released. */
  const snapshot = await snapshotOf(context, sessionId);
  const patch = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: runs.slice(1, 9).map((run) => ({ ref_kind: "RUN", ref: run })) } });
  expect(patch.status(), await patch.text()).toBeLessThan(300);
  await expect(row.locator("[data-attach-ref]")).toHaveCount(9, { timeout: 30_000 });
  for (const run of runs.slice(0, 8)) await ref(run).click();
  await expect(row.locator("[data-attach-count]")).toContainText("8/8 refs");
  await expect(ref(runs[8]!)).toBeDisabled();
  await ref(runs[0]!).click();
  await expect(row.locator("[data-attach-count]")).toContainText("7/8 refs");
  await expect(ref(runs[8]!)).toBeEnabled();
  await ref(runs[8]!).click();
  await expect(ref(runs[0]!)).toBeDisabled();
  assertions.push("setup (API): nine RUN pins; eight attached → 8/8, the ninth disabled; one released → 7/8, the ninth can be pressed, then the first is the one disabled");
  await composer(page).fill(`QE-P19A attach ${NONCE}: eight refs.`);
  posted = page.waitForResponse(isMessagePost);
  await sendButton(page).click();
  response = await posted;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const sent = response.request().postDataJSON().attachments as Ref[];
  expect(sent.map((item) => item.ref).sort()).toEqual(runs.slice(1, 9).sort());
  await settled(context, sessionId);
  const eight = await planItems();
  expect(eight.length).toBe(8);
  expect(eight.every((item) => item.kind === "ATTACHMENT" && item.trust === "UNTRUSTED_DATA" && item.admission !== undefined)).toBe(true);
  assertions.push(`Send with eight → POST 2xx with the eight refs; the stored plan delivers eight ATTACHMENT items, trust UNTRUSTED_DATA, admission ${eight[0]!.admission}`);

  /* The server's own limit, through the API (no screen can send nine): a valid twin with eight is accepted, nine is refused. */
  const apiSend = async (count: number) => context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
    data: { client_message_id: randomUUID(), idempotency_key: randomUUID(), text: `QE-P19A ${count} refs`, mode: "ASK", context_revision: (await snapshotOf(context, sessionId)).context.revision, attachments: runs.slice(0, count).map((run) => ({ ref_kind: "RUN", ref: run })) } });
  const nine = await apiSend(9);
  expect(nine.status()).toBe(400);
  const eightTwin = await apiSend(8);
  expect(eightTwin.status(), await eightTwin.text()).toBeLessThan(300);
  await settled(context, sessionId);
  assertions.push(`the server's own limit (API, no screen can send it): nine attachments → 400 ${(await nine.json()).error?.code}; the same body with eight → ${eightTwin.status()}`);

  /* ACL: a ref the actor cannot read. The pin is typed DENIED, and the send that attaches it is refused (DX-388). */
  const unknownRun = `rrun_${"0".repeat(32)}`;
  const before = await snapshotOf(context, sessionId);
  const denied = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: before.context.revision, pin: [{ ref_kind: "RUN", ref: unknownRun }] } });
  expect(denied.status(), await denied.text()).toBeLessThan(300);
  const deniedManifest = (await snapshotOf(context, sessionId)).context.manifest as Record<string, { state: string }>;
  expect(deniedManifest.evidence!.state).toBe("DENIED");
  await expect(ref(unknownRun)).toBeVisible({ timeout: 30_000 });
  await expect(ref(unknownRun)).toHaveAttribute("title", /the server checks access, trust, cutoff and size/);
  await ref(unknownRun).click();
  await composer(page).fill(`QE-P19A attach ${NONCE}: an unreadable ref.`);
  posted = page.waitForResponse(isMessagePost);
  await sendButton(page).click();
  const unreadable = await posted;
  expect(unreadable.status()).toBe(404);
  const refusalCode = (await unreadable.json()).error?.code as string;
  expect(refusalCode).toBe("AI_NATIVE_NOT_READABLE");
  await expect(page.locator("[data-send-refusal]")).toBeVisible({ timeout: 30_000 });
  const refusalLine = ((await page.locator("[data-send-refusal]").textContent()) ?? "").replace(/\s+/g, " ").trim();
  expect((await planItems()).filter((item) => item.ref === unknownRun)).toHaveLength(0);
  await ref(unknownRun).click();
  assertions.push(`ACL: a RUN ref of no readable run pinned through the API → ${denied.status()}, manifest evidence DENIED; attached and sent → ${unreadable.status()} ${refusalCode}, the screen says "${refusalLine}", the stored plans deliver nothing of it`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: "eight refs." })).toHaveCount(1, { timeout: 60_000 });
  assertions.push("after page.reload(): the sent messages are there; no attachment stays pressed");
  await expect(page.locator("[data-attachments] [aria-pressed='true']")).toHaveCount(0);

  writeReceipt({
    test_id: "QE-P19A-attachments", mapped_requirement_ids: ["QF-SH-17"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["read-only SQL: ai_native.turn_attempts.context_plan context_items (the QE-P16 read)", "page.reload(): the sent messages"],
    expected_source_refs: ["POST /sessions/{id}/messages body and answer", "GET /quantbt/runs (the runs pinned)", "stored plan context_items"],
    limitation: "setup through the API: eight run pins, the nine- and eight-ref sends, the unreadable pin. Attachments are ids only in V1; files are NOT_ENABLED; the cutoff half is QE-P16-causal-cutoff. The ACL case here is a RUN id that exists nowhere, refused with the neutral 404; another user's real run is not sent from a screen; the unit tests hold each half apart (ai-native-ref-access.spec.ts the judge, ai-native-send-action.spec.ts the refusal)",
  });
  await context.close();
});
