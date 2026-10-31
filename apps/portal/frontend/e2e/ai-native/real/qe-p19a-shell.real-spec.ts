/**
 * The shell chrome on the cell (S12-P19): Expand conversation (QF-SH-18), the step strip and Loop Map link (QF-SH-20), the agent, dock and left tabs (QF-SH-21), the identity bar
 * (QF-SH-23). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Every control is the person's; what a tab or dialog shows is compared with the server's reads.
 *
 * Setup through the API (not under test): the ALPHA pin next to a run pinned by click.
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
const pathOf = (url: string) => new URL(url).pathname;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

async function settled(context: BrowserContext, sessionId: string, state = /^(IDLE|COMPLETED|FAILED|STOPPED)$/) {
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task as string, { timeout: 120_000, intervals: [500] }).toMatch(state);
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

async function openSession(page: Page, context: BrowserContext, text: string, state?: RegExp): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId, state);
  return sessionId;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await snapshotOf(context, sessionId);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function activityItems(context: BrowserContext, sessionId: string) {
  return (await getJson(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items as { sequence: number; type: string; task_id: string | null; payload: Record<string, any> }[];
}

const SCREENS = (sessionId: string | null) => [
  { n: "02", link: "02 Write", path: sessionId ? `/write/${sessionId}` : "/write", screen: "02 Write Indicator" },
  { n: "03", link: "03 Refine", path: sessionId ? `/refine/${sessionId}` : "/refine", screen: "03 Refine Candidate" },
  { n: "04", link: "04 Verify", path: sessionId ? `/verify/${sessionId}` : "/verify", screen: "04 Verify with QuantBT" },
  { n: "05", link: "05 Read", path: sessionId ? `/read-results/${sessionId}` : "/read-results", screen: "05 Read Results" },
  { n: "06", link: "06 Next", path: sessionId ? `/next/${sessionId}` : "/next", screen: "06 Next Version" },
] as const;
const steps = (page: Page) => page.getByRole("navigation", { name: "AI Native focus" });
const tab = (page: Page, list: string, name: string) => page.getByRole("tablist", { name: list }).getByRole("tab", { name, exact: true });

test("QE-P19A-expand: Expand conversation shows the same conversation and draft on every screen; Back to layout, Close and Esc each return focus; a Send inside it is a normal Send", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A expand ${NONCE}: a session.`);
  const draft = `QE-P19A expand ${NONCE}: kept draft.`;
  const expand = page.getByRole("button", { name: "Expand conversation" });
  const dialog = page.getByRole("dialog", { name: "Conversation · expanded" });

  await composer(page).fill(draft);
  await expand.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Message" })).toHaveValue(draft);
  await expect(dialog.locator("[data-turn][data-role='AGENT']")).toHaveCount(1);
  await expect(dialog.locator("[data-turn][data-role='USER']")).toContainText("a session.");
  await dialog.getByRole("button", { name: "Back to layout" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(expand).toBeFocused();
  await expect(composer(page)).toHaveValue(draft);
  assertions.push("01: Expand conversation → dialog with the same turns and the composer's draft; Back to layout closes it, focus on Expand conversation, the draft stays");

  await expand.click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(expand).toBeFocused();
  assertions.push("01: × Close closes it, focus on Expand conversation");
  await expand.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(expand).toBeFocused();
  assertions.push("01: Esc closes it, focus on Expand conversation");

  /* A message sent from the dialog is the session's. */
  await expand.click();
  const inside = `QE-P19A expand ${NONCE}: sent from the dialog.`;
  await dialog.getByRole("textbox", { name: "Message" }).fill(inside);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(pathOf(r.url())));
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
  await expect(dialog.locator("[data-turn][data-role='AGENT']")).toHaveCount(2, { timeout: 60_000 });
  await settled(context, sessionId);
  await expect(dialog.getByRole("textbox", { name: "Message" })).toHaveValue("");
  await dialog.getByRole("button", { name: "Back to layout" }).click();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: inside })).toHaveCount(1);
  const held = (await activityItems(context, sessionId)).filter((event) => event.type === "turn.accepted").length;
  expect(held).toBe(2);
  assertions.push(`Send from the dialog → POST messages 2xx; the reply drew in the dialog; back in the layout the same turn; Activity holds ${held} turn.accepted`);

  /* The other screens. */
  for (const entry of SCREENS(sessionId)) {
    await page.goto(`${ROOT}${entry.path}`);
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    await expand.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("[data-turn][data-role='AGENT']")).toHaveCount(2, { timeout: 60_000 });
    await dialog.getByRole("button", { name: "Back to layout" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(expand).toBeFocused();
    await expand.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    assertions.push(`${entry.screen}: Expand conversation shows the session's two replies; Back to layout and Esc close it, focus returns`);
  }

  /* Focus chat is a moment, not a preference: a reload opens the layout. */
  await expand.click();
  await page.reload();
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveCount(0);
  assertions.push("open and reloaded: the layout, not the dialog (view state, ViewStateStore: focus is never stored)");

  writeReceipt({
    test_id: "QE-P19A-expand", mapped_requirement_ids: ["QF-SH-18"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() with the dialog open: the layout (view state only, by design); the turns read back from GET /sessions/{id}/activity"],
    expected_source_refs: ["GET /sessions/{id}/activity (turn.accepted count)", "POST /sessions/{id}/messages answer"],
    limitation: "no server state belongs to the dialog itself",
  });
  await context.close();
});

test("QE-P19A-steps: the step strip and Loop Map link open every focus, cold and bound to the session; each lands on the session the server names and survives a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const read = new Map<string, Response>();
  page.on("response", (r) => { if (r.request().method() === "GET" && r.ok()) read.set(pathOf(r.url()), r); });

  /* Cold: no session yet. */
  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  const start = steps(page).locator("[aria-current='page']");
  await expect(start).toHaveText("01 Start");
  for (const entry of SCREENS(null)) {
    await steps(page).getByRole("link", { name: entry.link }).click();
    await page.waitForURL(new RegExp(`${entry.path}$`), { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    await expect(steps(page).locator("[aria-current='page']")).toHaveText(entry.link);
  }
  await steps(page).getByRole("link", { name: "01 Start" }).click();
  await page.waitForURL(/\/start$/, { timeout: 30_000 });
  assertions.push("cold: 02, 03, 04, 05, 06 and back to 01 from the step strip, each on its cold route with aria-current on its step");

  /* Bound to a session. */
  const sessionId = await openSession(page, context, `QE-P19A steps ${NONCE}: a session.`);
  const server = await snapshotOf(context, sessionId);
  const loopRow = (server.available_actions as { action_id: string; enabled: boolean; navigation_target?: { target_key?: string } | null }[]).find((row) => row.action_id === "navigation.resolve" && row.navigation_target?.target_key === "ai_native_loop");
  expect(loopRow?.enabled).toBe(true);
  for (const entry of SCREENS(sessionId)) {
    const link = steps(page).getByRole("link", { name: entry.link });
    await expect(link).toHaveAttribute("href", `${ROOT}${entry.path}`);
    await link.click();
    await page.waitForURL(new RegExp(`${entry.path}$`), { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    await expect(steps(page).locator("[aria-current='page']")).toHaveText(entry.link);
    await page.reload();
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    expect(pathOf(page.url())).toBe(`${ROOT}${entry.path}`);
    await expect(page.locator("main")).toContainText("a session.", { timeout: 60_000 });
    await expect.poll(() => read.has(`${API}/sessions/${sessionId}/snapshot`)).toBe(true);
    const drawn = await read.get(`${API}/sessions/${sessionId}/snapshot`)!.json();
    expect(drawn.session_id ?? drawn.session?.session_id).toBe(sessionId);
    assertions.push(`${entry.link} from the strip → ${entry.path.replace(sessionId, "{session}")}: ${entry.screen}, this session's conversation on screen; after page.reload() the same; the page's own snapshot read names ${sessionId}`);
  }
  await steps(page).getByRole("link", { name: "01 Start" }).click();
  await page.waitForURL(new RegExp(`/s/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  assertions.push("01 Start from 06 returns to /s/{session}");

  /* Breadcrumb: Loop Map, where the server's list has this session. */
  await page.locator("header").getByRole("link", { name: "Loop Map", exact: true }).click();
  await page.waitForURL(new RegExp(`${ROOT}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const listed = await getJson(context, `${API}/sessions`);
  expect((listed.items as { session_id: string }[]).map((item) => item.session_id)).toContain(sessionId);
  await expect(page.locator("[data-resume]")).toContainText(sessionId, { timeout: 30_000 });
  assertions.push(`Loop Map in the breadcrumb (server row navigation.resolve ai_native_loop enabled) → 00, whose Resume list shows this session, as GET /sessions lists it`);
  await page.reload();
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });

  writeReceipt({
    test_id: "QE-P19A-steps", mapped_requirement_ids: ["QF-SH-20"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on every step, bound to the session", "page.reload() on 00"],
    expected_source_refs: ["the page's own GET /sessions/{id}/snapshot", "snapshot available_actions navigation.resolve ai_native_loop", "GET /sessions"],
    limitation: "the snapshot publishes a navigation.resolve row only for ai_native_loop here, so the other steps open through the local allowlist (state/navigation.ts); a target the server disables was not shown",
  });
  await context.close();
});

test("QE-P19A-tabs: each agent, dock and left tab draws what the server holds and the choice survives a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P19A tabs ${NONCE}: a session.`);
  const agentPanel = page.locator("#an-agent-panel");
  const dockPanel = page.locator("#an-dock-panel");
  const leftPanel = page.locator("#an-left-panel");

  await page.locator(".an-card[data-choose-data]").getByRole("radio", { name: "crypto-binance-1m" }).click();
  await expect(page.locator(".an-card[data-choose-data]")).toContainText("selected: crypto-binance-1m", { timeout: 30_000 });
  await expect.poll(async () => ((await snapshotOf(context, sessionId)).context.pinned_refs as Ref[]).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const snapshot = await snapshotOf(context, sessionId);
  const events = await activityItems(context, sessionId);

  /* Agent tabs. */
  await expect(tab(page, "Agent", "Conversation")).toHaveAttribute("aria-selected", "true");
  await expect(agentPanel).toContainText(`QE-P19A tabs ${NONCE}: a session.`);
  await tab(page, "Agent", "Activity").click();
  await expect(tab(page, "Agent", "Activity")).toHaveAttribute("aria-selected", "true");
  const activityRows = agentPanel.locator("[data-activity-list] .an-activity-row");
  await expect(activityRows.first()).toBeVisible({ timeout: 30_000 });
  const activityCount = await activityRows.count();
  await tab(page, "Agent", "Context").click();
  await expect(tab(page, "Agent", "Context")).toHaveAttribute("aria-selected", "true");
  const pinned = (snapshot.context.pinned_refs as Ref[]).map((ref) => `${ref.ref_kind}:${ref.ref}`).sort();
  const drawnPins = await agentPanel.locator("[data-pinned-ref]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-pinned-ref") ?? ""));
  expect(drawnPins.sort()).toEqual(pinned);
  await agentPanel.locator("[data-manifest] summary").click();
  await expect(agentPanel.locator("[data-manifest]")).toContainText(`context rev ${snapshot.context.revision}`);
  assertions.push(`Conversation → the session's message; Activity → ${activityCount} rows; Context → pinned ${pinned.join(", ")} = snapshot pinned_refs, manifest context rev ${snapshot.context.revision}`);

  /* Dock tabs. */
  await expect(tab(page, "Dock", "Source")).toHaveAttribute("aria-selected", "true");
  await expect(dockPanel).toContainText("no source · nothing to show");
  await tab(page, "Dock", "Inputs").click();
  await expect(dockPanel).toContainText("no source · nothing declared");
  await tab(page, "Dock", "Problems").click();
  expect(snapshot.axes.draft_validation).toBe("NOT_CHECKED");
  await expect(dockPanel).toContainText("NOT_CHECKED · no workspace draft");
  await tab(page, "Dock", "Plots").click();
  await expect(dockPanel).toContainText("none · nothing bound");
  await tab(page, "Dock", "Console").click();
  await expect(tab(page, "Dock", "Console")).toHaveAttribute("aria-selected", "true");
  const consoleText = (await dockPanel.textContent()) ?? "";
  const sequences = [...consoleText.matchAll(/(\d+) · task · /g)].map((match) => Number(match[1]));
  expect(sequences.length).toBe(activityCount);
  const known = new Set(events.map((event) => event.sequence));
  expect(sequences.filter((sequence) => !known.has(sequence) && sequence <= events.at(-1)!.sequence)).toEqual([]);
  assertions.push(`dock: Source, Inputs, Problems (snapshot draft_validation NOT_CHECKED), Plots each draw their typed absence; Console lists ${sequences.length} rows, the Activity tab's count, every sequence one the server's Activity holds`);

  /* Left tabs. */
  await expect(tab(page, "Left panel", "Layers")).toHaveAttribute("aria-selected", "true");
  await expect(leftPanel.locator("[data-market-layer]")).toContainText("crypto-binance-1m");
  await tab(page, "Left panel", "Tools").click();
  await expect(tab(page, "Left panel", "Tools")).toHaveAttribute("aria-selected", "true");
  await expect(leftPanel).toContainText("no source · no helpers");
  await expect(leftPanel).toContainText("portal library");
  assertions.push("left: Layers names the pinned dataset; Tools says no source · no helpers and the portal library NOT_AVAILABLE");

  /* The reader's choice survives a reload; the facts are read again. */
  await page.reload();
  await expect(tab(page, "Agent", "Context")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await expect(tab(page, "Dock", "Console")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "Left panel", "Tools")).toHaveAttribute("aria-selected", "true");
  await expect(agentPanel.locator("[data-pinned-ref]")).toHaveCount(pinned.length, { timeout: 60_000 });
  await expect(dockPanel).toContainText("· task ·", { timeout: 60_000 });
  assertions.push("after page.reload(): Context, Console and Tools still selected; the pins and the console rows read again");

  /* The dock tabs of the other focuses. */
  for (const entry of SCREENS(sessionId)) {
    await page.goto(`${ROOT}${entry.path}`);
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    const tabs = page.getByRole("tablist", { name: "Dock" }).getByRole("tab");
    const names = await tabs.allTextContents();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      await page.getByRole("tablist", { name: "Dock" }).getByRole("tab", { name, exact: true }).click();
      await expect(page.getByRole("tablist", { name: "Dock" }).getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    }
    assertions.push(`${entry.screen}: dock tabs ${names.join(", ")} each selected by a click`);
  }

  writeReceipt({
    test_id: "QE-P19A-tabs", mapped_requirement_ids: ["QF-SH-21"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the selected tabs (localStorage, a reader preference) and the rows read again from the server"],
    expected_source_refs: ["GET /sessions/{id}/snapshot (pinned_refs, context.revision, axes.draft_validation)", "GET /sessions/{id}/activity (sequences)"],
    limitation: "on 02–06 the dock tabs are selected only; their contents are the rows of those screens",
  });
  await context.close();
});

test("QE-P19A-identity: the identity bar opens the source picker on every screen, the picker lists what the session pins, and nothing changes until a pick there", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=20`);
  const bound = (library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[]).find((item) => item.binding?.alpha_id);
  expect(bound, "a COMPLETED run bound to an alpha").toBeTruthy();
  const runId = bound!.run_id;
  const alphaId = bound!.binding!.alpha_id!;

  const sessionId = await openSession(page, context, `QE-P19A identity ${NONCE}: a session.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): RUN ${runId} and ALPHA ${alphaId} pinned`);
  const revision = (await snapshotOf(context, sessionId)).context.revision as number;
  const picker = page.getByRole("dialog", { name: "Indicators, helpers and alphas" });
  const identity = page.locator("[data-library-open^='Switch source']");

  for (const entry of [{ path: `/s/${sessionId}`, screen: "01 Start Research" }, ...SCREENS(sessionId)]) {
    await page.goto(`${ROOT}${entry.path}`);
    await expect(page.locator(`[data-screen='${entry.screen}']`)).toBeVisible({ timeout: 60_000 });
    await expect(identity).toBeVisible();
    await expect.poll(async () => (await identity.getAttribute("title")) ?? "", { timeout: 30_000 }).toContain("opens the source picker");
    await identity.click();
    await expect(picker).toBeVisible();
    await expect(picker.getByRole("region", { name: "alphas" })).toContainText(alphaId, { timeout: 30_000 });
    await expect(picker.getByRole("region", { name: "indicators" })).toContainText(runId);
    await expect(picker.getByRole("region", { name: "drafts" })).toContainText("no draft pinned in this session");
    await expect(picker.locator("[data-library-helpers]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(identity).toBeFocused();
    assertions.push(`${entry.screen}: identity bar "${(await identity.textContent())?.replace(/\s+/g, " ").trim().slice(0, 90)}" → the picker lists ALPHA ${alphaId} and RUN ${runId}, as the snapshot pins; Esc closes, focus back on the bar`);
  }
  expect((await snapshotOf(context, sessionId)).context.revision).toBe(revision);
  assertions.push(`opening and closing changed nothing: context revision ${revision}`);

  /* What 01 says about the same pins, for the report. */
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-choose-run]")).toContainText(`pinned: ${runId}`, { timeout: 60_000 });
  await expect(page.locator(".an-header-row2")).toContainText(`alpha ${alphaId}`, { timeout: 30_000 });
  await expect(page.locator(".an-header-row2")).not.toContainText("new alpha");
  await expect(page.getByRole("button", { name: "@run" })).toHaveAttribute("title", new RegExp(`@run → ${runId}`));
  const header = (await page.locator(".an-header-row2").textContent())?.replace(/\s+/g, " ").trim();
  assertions.push(`01 with ALPHA ${alphaId} and RUN ${runId} pinned: header row 2 reads "${header}"; the @run chip names the run`);
  await page.goto(`${ROOT}/next/${sessionId}`);

  /* A pick in the picker opens the focus it names. */
  await page.reload();
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await identity.click();
  await picker.getByRole("button", { name: "Open 02 Write" }).click();
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await identity.click();
  await expect(picker.getByRole("region", { name: "alphas" })).toContainText(alphaId, { timeout: 30_000 });
  assertions.push("after page.reload(): the bar opens the picker again, Open 02 Write opens 02 on this session, and the picker there lists the same pins");

  writeReceipt({
    test_id: "QE-P19A-identity", mapped_requirement_ids: ["QF-SH-23"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["GET /sessions/{id}/snapshot context.revision unchanged; page.reload() lists the same pins"],
    expected_source_refs: ["GET /sessions/{id}/snapshot pinned_refs", "GET /quantbt/runs (the pinned run)"],
    limitation: "setup through the API: the two pins. The picker lists pins and opens other focuses; it has no list of sources of its own",
  });
  await context.close();
});
