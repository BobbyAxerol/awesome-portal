/**
 * QF-GW-38 · the kit's S14 on the cell (S12-P23): the connection revoked, and the membership revoked in the middle of a turn. Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Needs the images with the S12-P23 scenarios
 * `err_auth_revoked`, `revoke_window`, `release_window`: on an older cell the directives fall back to `general` and each test fails at its first check.
 *
 *  - QE-P23-kit-auth-revoked: the model reports AUTH_REVOKED with RECONNECT_CONNECTION; the provider card says so, Retry turn stays closed with the server's reason, a retry through the API is refused typed, and the
 *    capability caches are invalidated by a stored row.
 *  - QE-P23-kit-member-revoked: `revoke_window` holds the stream of cell-revoked's turn with no timer; the spec removes cell-revoked's membership in that window (SQL on the cell's disposable database, the QE-J09 statement,
 *    Portal has no member-removal route, and it touches the disposable identity only); cell-admin's own `release_window` turn lets the stream go on. The tool that follows is refused MEMBERSHIP_REVOKED before it runs, the
 *    model turn is cancelled by policy, the text after it is not stored, and the revoked person's retry is a neutral 404.
 *
 * The screens of the revoked person end with the session (QE-J09), so what happened after the revoke is read from the store with read-only SQL.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, bridgeProbe, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const RECONNECT_LINE = "provider access revoked · reconnect in provider settings";

test.setTimeout(10 * 60_000);

type Event = { type: string; sequence: number; turn_id: string | null; payload: Record<string, any> };
type Row = { action_id: string; enabled: boolean; reason_code: string | null; target_ref: string | null };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

/** One statement on the cell's disposable database (the QE-J09 path). */
function cellSql(sql: string): string {
  return execFileSync("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-X", "-q", "-t", "-A", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const activity = async (context: BrowserContext, sessionId: string) => (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[];
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });

async function open(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(text);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

test("QE-P23-kit-auth-revoked: AUTH_REVOKED with RECONNECT_CONNECTION: the provider card says it, Retry stays closed with the server's reason, a retry is refused typed, the caches are invalidated", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await open(page, "scenario:err_auth_revoked");
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.type === "turn.failed"), { timeout: 120_000, intervals: [1_000] }).toBe(true);
  const failedEvent = (await activity(context, sessionId)).find((event) => event.type === "turn.failed")!;
  expect(failedEvent.payload).toMatchObject({ code: "AUTH_REVOKED", consumer_action: "RECONNECT_CONNECTION", retryable: false });
  await expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 60_000, intervals: [1_000] }).toBe("FAILED");
  assertions.push(`scenario:err_auth_revoked in ${sessionId}: turn.failed AUTH_REVOKED, RECONNECT_CONNECTION, retryable false; the snapshot's task axis FAILED`);

  const checkScreen = async () => {
    const card = page.locator("[data-provider-failure='AUTH_REVOKED']");
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(card.locator("[data-provider-failure-line]")).toHaveText(RECONNECT_LINE);
    const row = ((await snapshotOf(context, sessionId)).available_actions as Row[]).find((item) => item.action_id === "turns.retry");
    expect(row?.enabled, "the server closes turns.retry").toBe(false);
    expect(row?.reason_code).toBe("AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED");
    const retry = card.getByRole("button");
    await expect(retry).toBeDisabled({ timeout: 30_000 });
    const reasonId = await retry.getAttribute("aria-describedby");
    expect(reasonId, "a disabled Retry names its reason").toBeTruthy();
    await expect(page.locator(`[id="${reasonId}"]`)).toContainText(RECONNECT_LINE);
    return row!;
  };
  const row = await checkScreen();
  assertions.push(`the provider card reads "${RECONNECT_LINE}"; its Retry is disabled with that reason; GET snapshot turns.retry enabled false, ${row.reason_code}`);

  /* API, not a screen step: the control is closed, so the server's own refusal is read directly. */
  const retried = await context.request.post(`${API}/turns/${failedEvent.turn_id}/retry`, { headers: await headers(context), data: { idempotency_key: `p23-auth-${NONCE}` } });
  const retriedBody = await retried.json();
  expect(retried.status(), JSON.stringify(retriedBody).slice(0, 300)).toBe(409);
  expect(retriedBody.error?.code).toBe("AI_NATIVE_TURN_NOT_RETRYABLE");
  assertions.push(`API, not a screen step: POST retry → ${retried.status()} ${retriedBody.error.code}`);
  const rows = cellSql(`SELECT count(*) FROM ai_native.provider_cache_invalidations WHERE session_id = '${sessionId}' AND reason = 'AUTH_REVOKED'`);
  expect(Number(rows)).toBeGreaterThan(0);
  assertions.push(`read-only SQL: ${rows} provider_cache_invalidations row(s) AUTH_REVOKED for ${sessionId}`);

  await page.reload();
  await checkScreen();

  writeReceipt({
    test_id: "QE-P23-kit-auth-revoked", mapped_requirement_ids: ["QF-GW-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["after page.reload() the provider card, its line and the closed Retry are drawn again from the server's state"],
    expected_source_refs: [`GET ${API}/sessions/{id}/activity`, `GET ${API}/sessions/{id}/snapshot turns.retry`, `POST ${API}/turns/{id}/retry`, "read-only SQL: ai_native.provider_cache_invalidations"],
    limitation: "AUTH_REVOKED is the scripted adapter's event: no real connection was revoked and no reconnect screen exists to drive; the refused retry is an API post because the control is closed",
  });
  await context.close();
});

test("QE-P23-kit-member-revoked: a membership lost while the stream is held: the next tool is refused before it runs, the turn is cancelled by policy, no later text is stored, the retry is a neutral 404", async ({ browser }) => {
  const KEY = `p23-${NONCE}`;
  const revoked = await signedIn(browser, "cell-revoked");
  const page = await revoked.newPage();
  const network = observe(page);
  const admin = await signedIn(browser, "cell-admin");
  const adminPage = await admin.newPage();
  const adminNetwork = observe(adminPage);
  const assertions: string[] = [];

  /* The hold: the person's turn stops after its first text, on the adapter, with no timer. */
  const sessionId = await open(page, `QE-P23 ${NONCE}: scenario:revoke_window key=${KEY}`);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("Reading", { timeout: 120_000 });
  const snapshot = await snapshotOf(revoked, sessionId);
  expect(snapshot.axes.task).toBe("RUNNING");
  const workspaceId = snapshot.workspace_id as string;
  expect(workspaceId).toMatch(/^ws_[A-Z0-9]{20,40}$/);
  const held = await activity(revoked, sessionId);
  expect(held.filter((event) => /^tool\.call\./.test(event.type)), "no tool before the window").toEqual([]);
  assertions.push(`cell-revoked's turn in ${sessionId} holds after "Reading": task RUNNING, no tool event in GET activity before the revoke`);

  /* The window: the QE-J09 statement, on the disposable identity only. */
  const removed = cellSql(`DELETE FROM workspace_members WHERE workspace_id = '${workspaceId}' AND user_id = (SELECT user_id FROM portal_users WHERE username = 'cell-revoked') RETURNING role`);
  expect(removed).not.toBe("");
  assertions.push(`cell-revoked's membership of ${workspaceId} removed by SQL while the stream is held (role ${removed.split("\n")[0]})`);

  /* The release: another person's own turn, in another session. */
  const adminSession = await open(adminPage, `scenario:release_window key=${KEY}`);
  await expect(adminPage.locator("[data-turn][data-role='AGENT']").last()).toContainText(`Released ${KEY}.`, { timeout: 120_000 });
  assertions.push(`cell-admin's Send of scenario:release_window in ${adminSession} let the stream go on`);

  const attemptRow = () => cellSql(`SELECT a.attempt_id, a.turn_id, a.status, a.terminal_reason, t.state, t.state_reason FROM ai_native.turn_attempts a JOIN ai_native.turns u ON u.turn_id = a.turn_id JOIN ai_native.tasks t ON t.task_id = u.task_id WHERE t.session_id = '${sessionId}' ORDER BY a.ordinal DESC LIMIT 1`);
  await expect.poll(() => attemptRow().split("|").slice(2).join("|"), { timeout: 120_000, intervals: [1_000] }).toBe("CANCELLED|CANCELLED_BY_POLICY|STOPPED|MEMBERSHIP_REVOKED");
  const [attemptId, turnId] = attemptRow().split("|");
  assertions.push(`read-only SQL: attempt ${attemptId} CANCELLED, CANCELLED_BY_POLICY; task STOPPED, MEMBERSHIP_REVOKED`);

  const tools = cellSql(`SELECT payload->>'name', payload->>'outcome', payload->>'failure_code' FROM ai_native.events WHERE session_id = '${sessionId}' AND type = 'tool.call.completed' ORDER BY sequence`);
  expect(tools.split("\n")).toEqual(["research.read_session_context|DENIED|MEMBERSHIP_REVOKED"]);
  const requested = cellSql(`SELECT count(*) FROM ai_native.checkpoints WHERE attempt_id = '${attemptId}' AND kind = 'TOOL_REQUEST'`);
  expect(requested, "no TOOL_REQUEST: the tool never ran").toBe("0");
  const dispatched = cellSql(`SELECT payload->>'dispatched' FROM ai_native.checkpoints WHERE attempt_id = '${attemptId}' AND kind = 'TOOL_RESULT'`);
  expect(dispatched).toBe("false");
  assertions.push(`the tool after the revoke: tool.call.completed ${tools}; 0 TOOL_REQUEST checkpoints; TOOL_RESULT dispatched ${dispatched}`);

  const stored = cellSql(`SELECT coalesce(string_agg(payload->>'text', '' ORDER BY sequence), '') FROM ai_native.events WHERE session_id = '${sessionId}' AND type = 'text.delta'`);
  expect(stored).toContain("Reading");
  expect(stored).not.toContain("never persisted");
  const cancelled = cellSql(`SELECT payload->>'requested_by' FROM ai_native.events WHERE session_id = '${sessionId}' AND type = 'turn.cancelled'`);
  expect(cancelled).toBe("POLICY");
  const invalidated = cellSql(`SELECT count(*) FROM ai_native.provider_cache_invalidations WHERE session_id = '${sessionId}' AND reason = 'MEMBERSHIP_REVOKED'`);
  expect(Number(invalidated)).toBeGreaterThan(0);
  assertions.push(`stored text "${stored}", the text after the tool is not stored; turn.cancelled requested_by ${cancelled}; ${invalidated} provider_cache_invalidations row(s) MEMBERSHIP_REVOKED`);

  /* API, not a screen step: the session has left this person's screens. */
  const retried = await revoked.request.post(`${API}/turns/${turnId}/retry`, { headers: await headers(revoked), data: { idempotency_key: `p23-member-${NONCE}` } });
  const retriedBody = await retried.json();
  expect(retried.status(), JSON.stringify(retriedBody).slice(0, 300)).toBe(404);
  expect(retriedBody.error?.code).toBe("AI_NATIVE_TURN_NOT_FOUND");
  assertions.push(`API, not a screen step: the revoked person's POST retry → ${retried.status()} ${retriedBody.error.code}`);
  await expect(page.getByRole("heading", { name: "Portal session expired" }).or(page.locator("[data-session-ended]")).first()).toBeVisible({ timeout: 30_000 });

  /* S12-P25: nothing went back to the model: no event opened a wait for tool results or continued from them, and the adapter took no submit (its word). */
  const continued = cellSql(`SELECT count(*) FROM ai_native.events WHERE session_id = '${sessionId}' AND ((type = 'turn.completed' AND payload->>'terminal_reason' = 'AWAITING_TOOL_RESULTS') OR (type = 'turn.started' AND payload->>'continuation_of' = 'TOOL_RESULTS'))`);
  expect(continued).toBe("0");
  const bridge = await bridgeProbe(adminPage, attemptId!);
  expect(bridge.counts.startTurn).toBe(1);
  expect(bridge.counts.submitToolResults ?? 0, "nothing submitted to the model").toBe(0);
  assertions.push(`${continued} events opened a wait for tool results or continued from them; "${bridge.line}"`);

  writeReceipt({
    test_id: "QE-P23-kit-member-revoked", mapped_requirement_ids: ["QF-GW-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-revoked", "cell-admin"], actor_roles: ["USER", "ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...adminNetwork.entries], canonical_run_refs: [],
    persistence_assertion_refs: ["read-only SQL after the turn ended: ai_native.turn_attempts, tasks, events, checkpoints, provider_cache_invalidations; the revoked person's screens are gone, so a reload proves nothing here"],
    expected_source_refs: [`GET ${API}/sessions/{id}/activity before the revoke`, "read-only SQL: the rows above", `POST ${API}/turns/{id}/retry`],
    limitation: "the revoke is SQL on the cell's disposable database, on cell-revoked only (the QE-J09 path; Portal has no member-removal route); the window is the adapter's hold, released by cell-admin's own turn; the retry is an API post because the screens are gone",
  });
  for (const item of [revoked, admin]) await item.close();
});
