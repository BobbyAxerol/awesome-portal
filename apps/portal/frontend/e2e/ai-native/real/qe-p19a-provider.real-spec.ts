/**
 * The provider drawer and usage on the cell (S12-P19, QF-SH-32, QF-SH-33, QF-SH-35). Lane BROWSER_DOMAIN_REAL. The cell has one admitted profile, the scripted TEST_ADAPTER, so a
 * positive switch and a positive consent have no target here; what the screen says about that is compared with the server. Usage is drawn from the answers the page itself read.
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

const pathOf = (url: string) => new URL(url).pathname;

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

/** The last answer of each GET the page made, by path + search; the panels share their reads, so a read may come before the click. */
const lastReads = (page: Page) => {
  const seen = new Map<string, Response>();
  page.on("response", (r) => { if (r.request().method() === "GET" && r.ok()) { const url = new URL(r.url()); seen.set(url.pathname, r); seen.set(`${url.pathname}${url.search}`, r); } });
  return async (path: string) => {
    await expect.poll(() => seen.has(path), { timeout: 60_000 }).toBe(true);
    return seen.get(path)!.json();
  };
};
const contextTab = (page: Page) => page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Context", exact: true }).click();
const drawerOf = (page: Page) => page.getByRole("dialog", { name: /Provider/ });

test("QE-P19A-usage: session usage, the actor's usage and the totals by scope are drawn from the server's answers for an ADMIN and for a member who is narrowed to their own", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const read = lastReads(page);

  const sessionId = await openSession(page, context, `QE-P19A usage ${NONCE}: first.`);
  await send(page, `QE-P19A usage ${NONCE}: second.`);
  await expect(page.locator("[data-turn][data-role='AGENT']")).toHaveCount(2, { timeout: 60_000 });
  await settled(context, sessionId);

  /* Session usage on the Context tab. */
  await contextTab(page);
  const usage = page.locator("[data-usage]");
  await usage.locator("summary").click();
  await expect(usage.locator(".an-usage-task")).toHaveCount(2, { timeout: 30_000 });
  const session = await read(`${API}/sessions/${sessionId}/usage`);
  expect(session.tasks.length).toBe(2);
  for (const task of session.tasks as { task_id: string; attempts: { attempt_id: string }[] }[]) {
    await expect(usage).toContainText(`task ${task.task_id}`);
    expect(task.attempts.length).toBeGreaterThan(0);
  }
  const tokens = session.counters.output_tokens as number | null;
  expect(tokens, "the scripted receipts report output tokens").not.toBeNull();
  await expect(usage).toContainText(String(tokens));
  assertions.push(`Context › model: ${session.tasks.length} tasks with their attempts, as GET /sessions/{id}/usage answers; session counters ${JSON.stringify(session.counters)} on screen`);

  /* The drawer. */
  await page.locator("[data-provider-open]").click();
  const drawer = drawerOf(page);
  await expect(drawer).toBeVisible();
  await expect(drawer.locator("[data-session-usage]")).toContainText(session.tasks[0].task_id as string, { timeout: 30_000 });
  const actorBlock = drawer.locator("[data-actor-usage]");
  await expect(actorBlock).toBeVisible({ timeout: 30_000 });
  const snapshot = await snapshotOf(context, sessionId);
  const workspaceId = snapshot.workspace_id as string;
  const actor = await read(`${API}/usage/actor`);
  expect(actor.workspace_id).toBe(workspaceId);
  await expect(actorBlock).toContainText(workspaceId);
  await expect(actorBlock).toContainText(String(actor.counters.output_tokens));
  assertions.push(`Provider › your usage in this workspace: window row "${(await actorBlock.locator(".an-kv").first().textContent())?.replace(/\s+/g, " ").trim()}", counters equal to the page's GET /usage/actor (output ${actor.counters.output_tokens})`);

  const totalsOf = async (scope: string) => {
    const block = drawer.locator(`[data-usage-totals='${scope}']`);
    await expect(block.locator(".an-kv").first()).toBeVisible({ timeout: 30_000 });
    const body = await read(`${API}/usage/totals?workspace_id=${workspaceId}&scope=${scope}`);
    await expect(block).toContainText(`${body.workspace_id} · ${body.scope_applied} · sessions ${body.sessions} · actors ${body.actors} · ${body.availability}`);
    return body as { scope_applied: string; scope_reason: string | null; sessions: number; actors: number };
  };
  const actorTotals = await totalsOf("ACTOR");
  await drawer.getByRole("button", { name: "workspace", exact: true }).click();
  await expect(drawer.getByRole("button", { name: "workspace", exact: true })).toHaveAttribute("aria-pressed", "true");
  const workspaceTotals = await totalsOf("WORKSPACE");
  expect(workspaceTotals.scope_applied).toBe("WORKSPACE");
  expect(workspaceTotals.scope_reason).toBeNull();
  assertions.push(`usage totals: your sessions → ACTOR ${actorTotals.sessions} sessions; workspace → ${workspaceTotals.scope_applied} ${workspaceTotals.sessions} sessions, ${workspaceTotals.actors} actors, each line equal to the answer the page read`);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  /* After a reload the same reads answer. */
  await page.reload();
  await expect(page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Context", exact: true })).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await page.locator("[data-usage] summary").click();
  await expect(page.locator("[data-usage] .an-usage-task")).toHaveCount(2, { timeout: 30_000 });
  assertions.push("after page.reload(): the Context tab and the same two tasks");

  /* A member asks for the workspace and is narrowed, with the reason on screen. */
  const member = await signedIn(browser, "cell-researcher");
  const memberPage = await member.newPage();
  const memberNetwork = observe(memberPage);
  const memberRead = lastReads(memberPage);
  const memberSession = await openSession(memberPage, member, `QE-P19A usage ${NONCE}: a member.`);
  await contextTab(memberPage);
  await memberPage.locator("[data-provider-open]").click();
  const memberDrawer = drawerOf(memberPage);
  await memberDrawer.getByRole("button", { name: "workspace", exact: true }).click();
  const memberBlock = memberDrawer.locator("[data-usage-totals='WORKSPACE']");
  await expect(memberBlock.locator(".an-kv").first()).toBeVisible({ timeout: 30_000 });
  const memberWorkspace = (await snapshotOf(member, memberSession)).workspace_id as string;
  const narrowed = await memberRead(`${API}/usage/totals?workspace_id=${memberWorkspace}&scope=WORKSPACE`);
  assertions.push(`cell-researcher, workspace: the server answers scope_applied ${narrowed.scope_applied}, reason ${narrowed.scope_reason}; the screen reads "${(await memberBlock.locator(".an-kv").first().textContent())?.replace(/\s+/g, " ").trim()}"`);
  expect(narrowed.scope_reason).toBe("WORKSPACE_TOTALS_NOT_PERMITTED");
  expect(narrowed.scope_applied).toBe("ACTOR");
  await expect(memberBlock).toContainText("workspace totals are not permitted for your role · your own sessions shown");
  await member.close();
  network.entries.push(...memberNetwork.entries);

  writeReceipt({
    test_id: "QE-P19A-usage", mapped_requirement_ids: ["QF-SH-35"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-researcher"], actor_roles: ["ADMIN", "USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the session usage read again from the server"],
    expected_source_refs: ["the page's GET /sessions/{id}/usage", "the page's GET /usage/actor", "the page's GET /usage/totals?scope=ACTOR|WORKSPACE"],
    limitation: "counters are the scripted adapter's receipts; other agents use the same workspace at the same time, so each line is compared with the answer the page read, not a fixed number",
  });
  await context.close();
});

test("QE-P19A-provider: the drawer shows the one admitted profile and says why no switch and no consent is offered, as the server's rows say", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const reads: { path: string; response: Response }[] = [];
  page.on("response", (r) => { if (r.request().method() === "GET" && r.ok() && /\/ai-native\/provider\//.test(pathOf(r.url()))) reads.push({ path: `${pathOf(r.url())}${new URL(r.url()).search}`, response: r }); });

  const sessionId = await openSession(page, context, `QE-P19A provider ${NONCE}: a session.`);
  /* The first turn may still run: a busy task reads AI_NATIVE_REASON_TASK_BUSY first, so read the row once it has ended. */
  await settled(context, sessionId);
  const snapshot = await snapshotOf(context, sessionId);
  const row = (id: string) => (snapshot.available_actions as { action_id: string; enabled: boolean; reason_code: string }[]).find((item) => item.action_id === id)!;
  expect(row("provider.select").enabled).toBe(false);
  expect(row("provider.select").reason_code).toBe("AI_NATIVE_REASON_SINGLE_PROVIDER");
  expect(row("provider.consent").enabled).toBe(false);
  expect(snapshot.axes.provider.consent_missing_classes).toEqual([]);

  await contextTab(page);
  const note = page.locator("[data-switch-note]");
  await expect(note).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-provider-switch]")).toHaveCount(0);
  const noteText = (await note.textContent())?.trim();
  const noteTitle = await note.getAttribute("title");
  assertions.push(`Context: no provider select is drawn; "${noteText}", title "${noteTitle}"; snapshot provider.select disabled ${row("provider.select").reason_code}`);

  await page.locator("[data-provider-open]").click();
  const drawer = drawerOf(page);
  await expect(drawer).toBeVisible();
  const profiles = drawer.locator("[data-provider-profile]");
  await expect(profiles.first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => reads.some((read) => read.path.includes("/provider/capabilities"))).toBe(true);
  const capabilities = await reads.filter((read) => read.path.includes("/provider/capabilities")).at(-1)!.response.json();
  expect(await profiles.count()).toBe(capabilities.profiles.length);
  const admitted = await drawer.locator("[data-provider-profile][data-admitted='true']").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-provider-profile")));
  expect(admitted).toContain(snapshot.axes.provider.model_profile_ref);
  expect(admitted.length).toBe(1);
  assertions.push(`drawer: ${capabilities.profiles.length} profile(s) as GET provider/capabilities answers; admitted ${admitted.join(", ")}, the snapshot's model_profile_ref`);

  /* No consent is missing, so no card: the list says so. */
  await expect(drawer.locator("[data-consent-list]")).toContainText("no consent recorded for you in this workspace", { timeout: 30_000 });
  await expect.poll(() => reads.some((read) => read.path.includes("/provider/consents"))).toBe(true);
  const consents = await reads.filter((read) => read.path.includes("/provider/consents")).at(-1)!.response.json();
  expect(consents.items).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-entry='egress-consent']")).toHaveCount(0);
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Conversation", exact: true }).click();
  await expect(page.locator("[data-entry='egress-consent']")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Allow for this provider" })).toHaveCount(0);
  assertions.push(`consents: GET provider/consents items [], "no consent recorded for you in this workspace"; snapshot consent_missing_classes [], provider.consent disabled ${row("provider.consent").reason_code}; no consent card and no Allow control in the conversation`);

  await page.reload();
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await contextTab(page);
  await expect(page.locator("[data-switch-note]")).toBeVisible({ timeout: 30_000 });
  assertions.push("after page.reload(): the same note, from the server's row");

  writeReceipt({
    test_id: "QE-P19A-provider", mapped_requirement_ids: ["QF-SH-32", "QF-SH-33"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the switch note from the snapshot's row"],
    expected_source_refs: ["GET /sessions/{id}/snapshot provider.select, provider.consent, axes.provider", "the page's GET provider/capabilities and provider/consents"],
    limitation: "a positive switch (second admitted profile) and a positive consent (a consentable class on an admitted native profile) cannot be reached: the cell has one admitted profile, TEST_ADAPTER",
    blocked_by: "native provider not bound on the cell (final qualification)",
  });
  await context.close();
});
