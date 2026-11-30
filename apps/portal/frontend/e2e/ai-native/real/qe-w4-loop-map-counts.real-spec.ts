/**
 * QE-T037 · QF-00-07 · 00 Loop Map cold / resume / attention counts equal the
 * server (A2 §9.2, §17) on the cell. Every count cell on 00 is compared with
 * the `GET loop/summary` answer the page itself received (or, when the
 * browser answered from its cache, a fresh read), every Resume row with the
 * `GET sessions` page; a question card the person makes waiting moves
 * `needs action` on the server and the screen with it, Resume reopens the
 * session at the waiting card, the answer brings the count back, and a reload
 * reads the same counts again. A second pass as the ADMIN (160+ sessions)
 * checks `Show more` appends exactly the server's next page (pagination).
 * Lane BROWSER_DOMAIN_REAL (scripted TEST_ADAPTER for the question card; no
 * QuantBT run).
 *
 * Nothing goes through the API except reads used as expected values.
 */
import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

type Summary = {
  scope: string;
  sessions: { total: number | null; active: number | null };
  jobs: { analyses: number | null; previews: number | null; experiment_nodes: number | null; experiment_nodes_unobserved: number | null };
  approvals: { analysis_approvals: number | null; plans_ready: number | null };
  attention: { failed: number | null; expired: number | null; needs_action: number | null };
  absent: { part: string; reason_code: string }[];
};
type SessionRow = { session_id: string; counts: { turns: number; tasks_active: number; interactions_awaiting: number } };
type ListPage = { items: SessionRow[]; next_cursor: string | null; coverage: string };

/** The cell's text exactly as `loopCount` / `loopCountText` (state/loopSummary.ts) must draw it: the integer, or the typed reason. */
function expectedCells(summary: Summary): Record<string, string> {
  const cell = (value: number | null, part: string | null) => {
    if (value !== null) return String(value);
    const named = part === null ? undefined : summary.absent.find((entry) => entry.part === part);
    return named ? `not counted · ${named.reason_code}` : "not published";
  };
  return {
    sessions: cell(summary.sessions.total, null),
    active: cell(summary.sessions.active, null),
    "analyses running": cell(summary.jobs.analyses, "jobs.analyses"),
    "previews running": cell(summary.jobs.previews, "jobs.previews"),
    "experiment nodes in flight": cell(summary.jobs.experiment_nodes, "jobs.experiment_nodes"),
    "of them unobserved": cell(summary.jobs.experiment_nodes_unobserved, "jobs.experiment_nodes"),
    "analysis approvals": cell(summary.approvals.analysis_approvals, null),
    "plans ready to approve": cell(summary.approvals.plans_ready, "approvals.plans_ready"),
    failed: cell(summary.attention.failed, null),
    expired: cell(summary.attention.expired, null),
    "needs action": cell(summary.attention.needs_action, null),
  };
}

async function screenCells(page: Page): Promise<Record<string, string>> {
  const card = page.locator("[data-loop-summary]");
  await expect(card).toHaveAttribute("data-loop-state", /^(available|empty)$/, { timeout: 60_000 });
  const rows = await card.locator("[data-loop-count]").evaluateAll((nodes) =>
    nodes.map((node) => [node.getAttribute("data-loop-count") ?? "", (node.querySelector(".mono")?.textContent ?? "").trim()] as const));
  return Object.fromEntries(rows);
}

/** The body the page received when it is a 200; otherwise (a cache revalidation) the server's answer read now. */
async function bodyOf<T>(context: BrowserContext, response: Response | null, path: string): Promise<{ body: T; source: string }> {
  if (response && response.status() === 200) {
    const body = await response.json().catch(() => null);
    if (body) return { body: body as T, source: `the page's own GET ${path} (200)` };
  }
  return { body: (await (await context.request.get(path)).json()) as T, source: `GET ${path} read right after (the page's answer was ${response?.status() ?? "not seen"})` };
}

/** Opens 00 and returns the screen counts with the server answers they are compared with. */
async function openLoopMap(page: Page, context: BrowserContext, how: "goto" | "reload") {
  const summaryResponse = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/loop/summary`, { timeout: 60_000 }).catch(() => null);
  const listResponse = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/sessions`, { timeout: 60_000 }).catch(() => null);
  if (how === "goto") await page.goto(ROOT);
  else await page.reload();
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const summary = await bodyOf<Summary>(context, await summaryResponse, `${API}/loop/summary`);
  const list = await bodyOf<ListPage>(context, await listResponse, `${API}/sessions`);
  const cells = await screenCells(page);
  return { summary, list, cells };
}

function countsLine(row: SessionRow): string {
  return `turns ${row.counts.turns} · tasks active ${row.counts.tasks_active} · questions open ${row.counts.interactions_awaiting}`;
}

async function resumeRows(page: Page): Promise<{ id: string; text: string }[]> {
  return page.locator("[data-resume] tr[data-session]").evaluateAll((nodes) =>
    nodes.map((node) => ({ id: node.getAttribute("data-session") ?? "", text: (node.textContent ?? "").replace(/\s+/g, " ").trim() })));
}

test("QE-T037 · QF-00-07: 00 counts and Resume rows equal the server on a cold open, after a waiting card, after the answer and after a reload; Show more appends the next page", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* 1 · Cold open: every count cell is the server's integer or its typed reason; every Resume row is a row of the sessions page. */
  const cold = await openLoopMap(page, context, "goto");
  expect(cold.summary.body.scope).toBe("ACTOR");
  expect(cold.cells).toEqual(expectedCells(cold.summary.body));
  for (const text of Object.values(cold.cells)) expect(text).not.toMatch(/^(-|N\/A)$/);
  const coldRows = await resumeRows(page);
  expect(coldRows.map((row) => row.id)).toEqual(cold.list.body.items.map((item) => item.session_id));
  for (const item of cold.list.body.items) expect(coldRows.find((row) => row.id === item.session_id)?.text).toContain(countsLine(item));
  assertions.push(`cold 00 (researcher): 11 count cells = ${cold.summary.source} (${Object.entries(cold.cells).map(([k, v]) => `${k} ${v}`).join(", ")}); ${coldRows.length} Resume rows = ${cold.list.source} in order, each with its counts line`);

  /* 2 · The person starts a conversation from 00 and the scripted model asks a question: a card now waits for them. */
  await page.getByRole("link", { name: "Start a conversation" }).click();
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-T037 ${NONCE} scenario:question`);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/sessions`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await created).status()).toBeLessThan(300);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;
  assertions.push(`Start a conversation on 00 → 01 → Send created ${sessionId}; the scripted question ${interactionId} waits (TEST_ADAPTER)`);

  /* 3 · Back on 00: needs action and sessions moved on the server and the screen shows the server's numbers. */
  const waiting = await openLoopMap(page, context, "goto");
  expect(waiting.cells).toEqual(expectedCells(waiting.summary.body));
  expect(waiting.summary.body.attention.needs_action!).toBeGreaterThanOrEqual(cold.summary.body.attention.needs_action! + 1);
  expect(waiting.summary.body.sessions.total!).toBeGreaterThanOrEqual(cold.summary.body.sessions.total! + 1);
  const row = page.locator(`[data-resume] tr[data-session='${sessionId}']`);
  await expect(row).toBeVisible();
  const listed = waiting.list.body.items.find((item) => item.session_id === sessionId);
  expect(listed?.counts.interactions_awaiting).toBe(1);
  await expect(row).toContainText(countsLine(listed!));
  assertions.push(`00 after the waiting card: cells = ${waiting.summary.source}; needs action ${cold.summary.body.attention.needs_action} → ${waiting.summary.body.attention.needs_action}, sessions ${cold.summary.body.sessions.total} → ${waiting.summary.body.sessions.total}; the Resume row of ${sessionId} reads "${countsLine(listed!)}" as the sessions page`);

  /* 4 · Resume reopens the same session at the same waiting card (no new session); the person answers it. */
  const sessionsBefore = waiting.summary.body.sessions.total;
  await row.getByRole("link", { name: "Resume →" }).click();
  await page.waitForURL(new RegExp(`/s/${sessionId}$`), { timeout: 60_000 });
  const again = page.locator(`[data-interaction='${interactionId}']`);
  await expect(again).toContainText("Which window should I read first?", { timeout: 60_000 });
  await again.getByRole("radio", { name: "In-sample" }).click();
  const replied = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/interactions/${interactionId}/reply`);
  await again.getByRole("button", { name: "Send answer" }).click();
  expect((await replied).status()).toBeLessThan(300);
  await expect(again.locator("[data-closed-reason]")).toContainText("answered", { timeout: 60_000 });
  assertions.push(`Resume → on the row → /s/${sessionId} with the same card ${interactionId}; the person answers In-sample → reply 2xx → card closed "answered"`);

  /* 5 · 00 again: the server no longer counts the card and the screen follows; a reload reads the same counts. */
  const answered = await openLoopMap(page, context, "goto");
  expect(answered.cells).toEqual(expectedCells(answered.summary.body));
  expect(answered.list.body.items.find((item) => item.session_id === sessionId)?.counts.interactions_awaiting).toBe(0);
  await expect(page.locator(`[data-resume] tr[data-session='${sessionId}']`)).toContainText("questions open 0");
  expect(answered.summary.body.sessions.total).toBe(sessionsBefore);
  const reloaded = await openLoopMap(page, context, "reload");
  expect(reloaded.cells).toEqual(expectedCells(reloaded.summary.body));
  const reloadedRows = await resumeRows(page);
  expect(reloadedRows.map((r) => r.id)).toEqual(reloaded.list.body.items.map((item) => item.session_id));
  assertions.push(`00 after the answer: cells = ${answered.summary.source} (needs action ${answered.summary.body.attention.needs_action}); the row reads "questions open 0"; Resume created no session (total ${sessionsBefore} → ${answered.summary.body.sessions.total}); after page.reload() cells = ${reloaded.summary.source}, ${reloadedRows.length} Resume rows = the sessions page`);
  persistence.push("page.reload() of 00: the 11 count cells and the Resume rows re-read from the server equal what is drawn", `Resume of ${sessionId}: the waiting card ${interactionId} is read back from the server`);

  /* 6 · Pagination (ADMIN, more than one page): Show more appends exactly the next page the page itself read. */
  const admin = await signedIn(browser, "cell-admin");
  const adminPage = await admin.newPage();
  const adminNetwork = observe(adminPage);
  const first = await openLoopMap(adminPage, admin, "goto");
  expect(first.cells).toEqual(expectedCells(first.summary.body));
  let pagination = "the admin's sessions fit one page";
  if (first.list.body.next_cursor) {
    const firstRows = await resumeRows(adminPage);
    expect(firstRows.map((r) => r.id)).toEqual(first.list.body.items.map((item) => item.session_id));
    await expect(adminPage.locator("[data-resume]")).toContainText("coverage PARTIAL · more sessions exist");
    const more = adminPage.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/sessions` && new URL(r.url()).searchParams.has("cursor"));
    await adminPage.getByRole("button", { name: "Show more" }).click();
    const morePage = (await (await more).json()) as ListPage;
    await expect(adminPage.locator("[data-resume] tr[data-session]")).toHaveCount(first.list.body.items.length + morePage.items.length, { timeout: 30_000 });
    const allRows = await resumeRows(adminPage);
    expect(allRows.map((r) => r.id)).toEqual([...first.list.body.items, ...morePage.items].map((item) => item.session_id));
    pagination = `admin page 1 ${first.list.body.items.length} rows (coverage PARTIAL), Show more → cursor page of ${morePage.items.length} rows appended in the server's order (${allRows.length} rows, coverage ${morePage.coverage})`;
  }
  assertions.push(`admin 00: cells = ${first.summary.source}; ${pagination}`);
  network.entries.push(...adminNetwork.entries);

  writeReceipt({ test_id: "QE-W4-loop-map-counts",
    actors: ["cell-researcher", "cell-admin"], actor_roles: ["USER", "ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T037", "QF-00-07"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /ai-native/loop/summary (ai_native.loop_summary.v1, scope ACTOR) as the page received it", "GET /ai-native/sessions (and its cursor page) as the page received it"],
    limitation: "the waiting card comes from the scripted TEST_ADAPTER question scenario; jobs / approvals / failed / expired move only with analyses, plans and runs, which this pass does not make: those cells are compared with the server as they stand, not driven; Discuss a run (ACL) is QE-J08" });
  await admin.close();
  await context.close();
});
