/**
 * QF-01-14, QF-05-21, QF-05-22 · what `navigation.resolve` is on the real server (S12-P29). Lane BROWSER_QUANTBT_REAL, scripted TEST_ADAPTER; a run is read, none is made.
 *
 * The rows say these tools move through `navigation.resolve`; the receipts prove only the landing. This spec reads what the server publishes: across every session of the actor, the
 * `navigation.resolve` rows of GET snapshot, and the rows carrying a `navigation_target`. There is no server resolver and no row for the tools' targets, so these controls open through
 * the browser's local allowlist (DX-P4A-02) and there is no closed path to drive. Each tool is clicked with its target's row absent, and no request names navigation.
 *
 * Setup through the API (not under test): the pins.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";
import { actionRows, expectToolsMatchRows } from "./dockTools"; // A4-B (F63)

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
/* The targets of the three rows' tools. */
const TOOL_TARGETS = ["ai_native_refine", "ai_native_write", "ai_native_verify", "ai_native_next"];
/* Every navigation.resolve target the server's code publishes on a snapshot: gateway/policy.ts, experiments/experiments.axis.ts. */
const SERVER_TARGETS = ["ai_native_loop", "run_progress"];

test.setTimeout(10 * 60_000);

type Row = { action_id: string; enabled: boolean; reason_code: string; navigation_target: { target_key: string } | null };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function openActions(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const list = page.getByRole("group", { name: "Actions list" });
  await expect(list).toBeVisible();
  return list;
}

test("QE-P29C-nav-rows: no server row exists for the tools' targets, the dispatcher sends no request, and every tool still opens its screen", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Every session of this actor, in whatever state earlier specs left it. */
  const seen: Record<string, number> = {};
  let sessions = 0;
  let cursor: string | null = null;
  do {
    const list: { items: { session_id: string }[]; next_cursor?: string | null } = await getJson(context, `${API}/sessions?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    for (const item of list.items) {
      const snapshot = await getJson(context, `${API}/sessions/${item.session_id}/snapshot`);
      sessions += 1;
      for (const row of snapshot.available_actions as Row[]) {
        if (row.action_id !== "navigation.resolve" && !row.navigation_target) continue;
        const key = `${row.action_id} → ${row.navigation_target?.target_key ?? "no target"} · enabled ${row.enabled}`;
        seen[key] = (seen[key] ?? 0) + 1;
        if (row.action_id !== "navigation.resolve") continue;
        expect(SERVER_TARGETS, `navigation row in ${item.session_id}`).toContain(row.navigation_target?.target_key);
        expect(row.enabled, `navigation row ${key}: no server row closes a target`).toBe(true);
      }
    }
    cursor = list.next_cursor ?? null;
  } while (cursor);
  expect(sessions).toBeGreaterThan(0);
  for (const target of TOOL_TARGETS) expect(Object.keys(seen).filter((key) => key.startsWith(`navigation.resolve → ${target} `)), target).toEqual([]);
  assertions.push(`GET snapshot of all ${sessions} sessions of the actor: rows with a target ${JSON.stringify(seen)}. Every navigation.resolve row is ${SERVER_TARGETS.join(" or ")} and enabled; none names ${TOOL_TARGETS.join(", ")}. The drafts.create row that carries ai_native_next gates creating a draft, not opening 06`);

  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = items.find((item) => /^qe-(?!p20b)/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED run with an alpha").toBeTruthy();
  const sessionId = await newSession(page, context, `QE-P29C ${NONCE}: navigation rows.`);
  const first = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: { expected_revision: first.context.revision, pin: [{ ref_kind: "RUN", ref: run!.run_id }, { ref_kind: "ALPHA", ref: run!.binding!.alpha_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const rowsHere = (before.available_actions as Row[]).filter((row) => row.action_id === "navigation.resolve").map((row) => row.navigation_target?.target_key);
  for (const target of TOOL_TARGETS) expect(rowsHere).not.toContain(target);
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${run!.run_id}; its navigation.resolve rows are ${JSON.stringify(rowsHere)}`);
  const marker = network.entries.length;

  const landing = async (button: Locator, url: RegExp, screen: string, label: string) => {
    await expect(button).toBeEnabled({ timeout: 60_000 });
    await button.click();
    await page.waitForURL(url, { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`${label} → ${screen} on the session`);
  };
  /* A4-B (QA-04, F63): a dock tool is enabled exactly when its session action row is; an enabled one still only navigates. */
  const DOCK_TOOLS = [["Check", "refine", "03 Refine Candidate"], ["Update chart", "write", "02 Write Indicator"], ["Review changes", "write", "02 Write Indicator"], ["Run with QuantBT", "verify", "04 Verify with QuantBT"]] as const;
  const rows = await actionRows(context, API, sessionId);
  const dock01 = page.getByRole("group", { name: "Dock tools" });
  await page.goto(`${ROOT}/s/${sessionId}`);
  const read01 = await expectToolsMatchRows(page, dock01, rows, "01 dock");
  assertions.push(...read01.lines);
  for (const [label, path, screen] of DOCK_TOOLS) {
    if (!read01.states[label]!.enabled) continue;
    await page.goto(`${ROOT}/s/${sessionId}`);
    await landing(dock01.getByRole("button", { name: label, exact: true }), new RegExp(`/${path}/${sessionId}$`), screen, `01 dock ${label}`);
  }
  const toolbar = page.getByRole("group", { name: "Results toolbar" });
  const open05 = async () => {
    await page.goto(`${ROOT}/read-results/${sessionId}`);
    await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  };
  await open05();
  const read05 = await expectToolsMatchRows(page, toolbar, rows, "05 toolbar");
  assertions.push(...read05.lines);
  for (const [label, path, screen] of DOCK_TOOLS) {
    if (!read05.states[label]!.enabled) continue;
    await open05();
    await landing(toolbar.getByRole("button", { name: label, exact: true }), new RegExp(`/${path}/${sessionId}$`), screen, `05 toolbar ${label}`);
  }
  for (const [label, path, screen] of [["Analyze this", "write", "02 Write Indicator"], ["Find counterexamples", "write", "02 Write Indicator"], ["Keep this, try another direction", "next", "06 Next Version"]] as const) {
    await open05();
    const list = await openActions(page);
    await landing(list.getByRole("button", { name: label }), new RegExp(`/${path}/${sessionId}$`), screen, `05 Actions ${label}`);
  }

  const during = network.entries.slice(marker);
  expect(during.filter((entry) => entry.method !== "GET"), "the tools only navigate").toEqual([]);
  expect(during.filter((entry) => /navigation|resolve/.test(entry.path)), "the dispatcher sends no request").toEqual([]);
  await page.reload();
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const after = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(after.context.revision).toBe(before.context.revision);
  expect(after.context.pinned_refs).toEqual(before.context.pinned_refs);
  assertions.push(`${during.length} API responses during the eleven clicks: none is a write, none names navigation or resolve; a reload stays on 06; GET snapshot context revision ${after.context.revision} and pins unchanged`);

  writeReceipt({ test_id: "QE-P29C-nav-rows", mapped_requirement_ids: ["QF-01-14", "QF-05-21", "QF-05-22"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [run!.run_id],
    persistence_assertion_refs: ["page.reload() on the last landing; GET snapshot context revision and pins before and after the clicks (a navigation stores nothing)"],
    expected_source_refs: ["GET sessions/{id}/snapshot available_actions of every session of the actor", "GET sessions?limit=50"],
    limitation: "there is no server-closed path to drive: no POST /navigation/resolve exists and every published navigation row is enabled. A direct router call would pass these clicks too, and that is what DX-P4A-02 decided. QF-05-21's chart brush and legend still need readable bars (R5); pins through the API" });
  await context.close();
});
