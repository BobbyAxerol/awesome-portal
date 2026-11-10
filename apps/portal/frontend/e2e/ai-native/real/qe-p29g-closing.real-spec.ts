/**
 * S12-P29G · shipped behaviours that had unit tests only, on the cell. Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER; the spec only observes the network and stubs nothing.
 *
 *  - QE-P29g-send-after-receipt (F26): a Send stays `sending` until a read that started after the receipt answers, and Send then carries the server's state. No task-axis poll here, as qe-j10's `send` has: that poll is what
 *    hid the bug. Each next message is an armed click on Send, which fires the moment the button is enabled, while the turn before it is held by `scenario:revoke_window` (no timer) until `scenario:release_window`.
 *    Then the case the view cannot close: two tabs click Send at once, the loser gets the typed 409, keeps its text, and one retry sends it once.
 *  - QE-P29g-revoked-probe: a fixed probe's approve dispatches inside the request, so a head with a never-sent command needs a deferral. Route 13 pauses a probe's experiment too, so Approve & run records the approval and the
 *    command waits READY `DISPATCH_PAUSED`; route 14 (no screen control on a probe) then settles it. The snapshot and 04 are read after that.
 *
 *  - QE-P29g-lexical-part (F31): `rsi` finds `delta-rsi-polynomial-alpha` through its `-` part, read from the stored tool result of `scenario:read_more query=rsi` on a workspace with a fresh Delta run.
 *    Lane BROWSER_QUANTBT_REAL. It needs a cell built with `query=` on `read_more` (`provider-test-adapter/scenarios.ts`, S12-P29H); on an older cell the stored request reads "delta" and the test fails there.
 *
 * Ids in lower-case g: the attempt prefix of `cell.ts` and `receipt-reporter.ts` then tells the three apart.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedBody, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } };
/** `reasonText("AI_NATIVE_REASON_TASK_BUSY")`, the line a disabled Send reads. */
const BUSY_REASON = "the agent is answering · Stop it or wait for the reply";
/** `AI_NATIVE_COPY.taskBusy`, the line of a refused send. */
const BUSY_LINE = "The agent is still answering in this session. Stop it or wait for the reply, then send again.";

test.setTimeout(15 * 60_000);

type Row = { action_id: string; enabled: boolean; reason_code: string | null; reason_detail?: string | null; target_ref: string | null };
type Event = { type: string; sequence: number; task_id: string | null; payload: { text?: string; client_message_id?: string; tool_call_id?: string; name?: string; outcome?: string; failure_code?: string | null; to?: string; card?: { row_count?: number } } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const agentTurns = (page: Page) => page.locator("[data-turn][data-role='AGENT']");
const userTurns = (page: Page, text: string) => page.locator("[data-turn][data-role='USER']").filter({ hasText: text });

/** One read-only statement on the cell's database. */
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

async function open(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(text);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** Setup (not under test), as QE-P19B: one built-in Delta fixed run through Research's own routes, followed to COMPLETED. */
async function deltaRun(context: BrowserContext): Promise<{ alpha: string; runId: string }> {
  const h = await headers(context);
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: h, data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const installed = await install.json();
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release;
  const requested_spec = {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: installed.alpha_id, alpha_version_id: installed.alpha_version_id },
    not_publishable: false, strategy_id: installed.alpha_id, execution_route: "signal_notional", route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
    protocol: "three_window_decay",
    windows: { is: { start: "2026-05-01T00:00", end_exclusive: "2026-07-01T00:00" }, oos: { start: "2026-07-01T00:00", end_exclusive: "2026-08-01T00:00" },
      holdout: { start: "2026-08-01T00:00", end_exclusive: "2026-08-15T00:00" } },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 1, early_stopping: null,
    random_seed: null, optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
  const preflight = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
  expect(preflight.status(), await preflight.text()).toBeLessThan(300);
  const created = await context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p29g-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return { alpha: installed.alpha_id as string, runId };
}

/* ------------------------------------------------------------------ the pages' own traffic */

/** One order over every tab: `sentAt` and `answeredAt` compare across requests, so a read "started after the receipt" is a fact of the log. */
interface Post { tab: string; text: string; sentAt: number; answeredAt: number; status: number; code: string | null }
interface Read { tab: string; sentAt: number; answeredAt: number; status: number; etag: string | null; task: string | null; send: Row | null }
interface Trail { clock: number; posts: Post[]; reads: Read[] }

const MESSAGES = /\/ai-native\/sessions\/[^/]+\/messages$/;
const SNAPSHOT = /\/ai-native\/sessions\/[^/]+\/snapshot$/;

/** Records the message POSTs and snapshot GETs of a tab as they come and what they said; nothing is altered. A 304 says what the copy it names said (P30D: the tab asks with the ETag of its last read, and a 304 has no body). */
function watch(page: Page, tab: string, trail: Trail): void {
  const sent = new WeakMap<Request, number>();
  const parsed = new WeakMap<Read, Promise<void>>();
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if ((request.method() === "POST" && MESSAGES.test(path)) || (request.method() === "GET" && SNAPSHOT.test(path))) sent.set(request, (trail.clock += 1));
  });
  page.on("response", (response) => {
    const request = response.request();
    const path = new URL(response.url()).pathname;
    if (request.method() === "POST" && MESSAGES.test(path)) {
      const row: Post = { tab, text: (request.postDataJSON() as { text: string }).text, sentAt: sent.get(request) ?? 0, answeredAt: (trail.clock += 1), status: response.status(), code: null };
      trail.posts.push(row);
      if (response.status() >= 400) void response.json().then((body: { error?: { code?: string } }) => { row.code = body.error?.code ?? null; }, () => undefined);
    } else if (request.method() === "GET" && SNAPSHOT.test(path)) {
      const row: Read = { tab, sentAt: sent.get(request) ?? 0, answeredAt: (trail.clock += 1), status: response.status(), etag: response.headers().etag ?? null, task: null, send: null };
      trail.reads.push(row);
      if (response.status() === 200) {
        parsed.set(row, response.json().then((body: { axes: { task: string }; available_actions: Row[] }) => {
          row.task = body.axes.task;
          row.send = body.available_actions.find((item) => item.action_id === "conversation.send") ?? null;
        }, () => undefined));
      } else if (response.status() === 304) {
        const held = trail.reads.filter((item) => item.tab === tab && item.status === 200 && item.etag !== null && item.etag === request.headers()["if-none-match"]).at(-1);
        if (held) void parsed.get(held)?.then(() => { row.task = held.task; row.send = held.send; });
      }
    }
  });
}

test("QE-P29g-send-after-receipt: a read follows each accepted message, Send holds until the server offers it, no 409 in the flow, each message stored once; two tabs at once: the loser's typed line, its text kept, one retry sends once", async ({ browser }) => {
  const KEY = `p29g-${NONCE}`;
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const trail: Trail = { clock: 0, posts: [], reads: [] };
  watch(page, "one", trail);
  const side = await context.newPage();
  const assertions: string[] = [];

  const postOf = (text: string) => trail.posts.filter((row) => row.text === text);
  const accepted = async (text: string): Promise<Post> => {
    await expect.poll(() => postOf(text).length, { timeout: 120_000, intervals: [50] }).toBe(1);
    const row = postOf(text)[0]!;
    expect(row.status, `POST ${text}`).toBeLessThan(300);
    return row;
  };
  /** A read this tab started after the receipt, answered before `before`. */
  const readAfter = (tab: string, post: Post, before = Number.MAX_SAFE_INTEGER) => trail.reads.filter((row) => row.tab === tab && row.sentAt > post.answeredAt && row.answeredAt < before);
  /** The other session's own turn lets the stream held on `key` go on. */
  const release = async (key: string) => {
    await open(side, `scenario:release_window key=${key}`);
    await expect(agentTurns(side).last()).toContainText(`Released ${key}.`, { timeout: 120_000 });
  };

  /* 1 · The first Send of a session, then the second as soon as the UI allows it. No poll of the server between them. */
  const first = `QE-P29G ${NONCE} one, the first Send of the session.`;
  const second = `QE-P29G ${NONCE} two: scenario:revoke_window key=${KEY}`;
  const third = `QE-P29G ${NONCE} three, armed while two was held.`;
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(first);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const firstPost = await accepted(first);
  await expect(composer(page)).toHaveValue("");
  await composer(page).fill(second);
  await sendButton(page).click({ timeout: 120_000 });
  const secondPost = await accepted(second);
  const afterFirst = readAfter("one", firstPost, secondPost.sentAt);
  expect(afterFirst.length, "a snapshot GET started after the first POST's response and answered before the second POST").toBeGreaterThan(0);
  assertions.push(`first Send of ${sessionId}: POST messages ${firstPost.status}; ${afterFirst.length} snapshot GET(s) (HTTP ${afterFirst.map((row) => row.status).join(", ")}) started after its response and answered before the second POST; the second Send fired as soon as the button was enabled and answered ${secondPost.status}`);

  /* 2 · The second turn is held. An armed click would go out the moment Send is enabled, so a Send left over from the read before the receipt is a 409 here. */
  await expect(composer(page)).toHaveValue("");
  await composer(page).fill(third);
  const armed = sendButton(page).click({ timeout: 240_000 });
  await expect(agentTurns(page).last()).toContainText("Reading", { timeout: 120_000 });
  await expect.poll(() => readAfter("one", secondPost).filter((row) => row.task === "RUNNING").length, { timeout: 60_000, intervals: [100] }).toBeGreaterThan(0);
  const busyRead = readAfter("one", secondPost).find((row) => row.task === "RUNNING")!;
  expect([200, 304]).toContain(busyRead.status);
  expect([busyRead.send?.enabled, busyRead.send?.reason_code]).toEqual([false, "AI_NATIVE_REASON_TASK_BUSY"]);
  await page.waitForTimeout(3_000);
  await expect(sendButton(page)).toBeDisabled();
  const reasonId = await sendButton(page).getAttribute("aria-describedby");
  expect(reasonId, "a disabled Send names its reason").toBeTruthy();
  await expect(page.locator(`[id="${reasonId}"]`)).toContainText(BUSY_REASON);
  await expect(composer(page)).toHaveValue(third);
  expect(postOf(third), "the armed click stayed armed while the server held the task").toEqual([]);
  assertions.push(`second turn held on ${KEY}: the page's own snapshot read after the POST's response says task RUNNING, conversation.send off AI_NATIVE_REASON_TASK_BUSY; Send is disabled and reads "${BUSY_REASON}"; a click armed right after the receipt did not fire in 3 s of hold, the third text waits in the composer`);

  const beforeRelease = (trail.clock += 1);
  await release(KEY);
  await armed;
  const thirdPost = await accepted(third);
  expect(thirdPost.sentAt, "the third message left after the release, not in the hold").toBeGreaterThan(beforeRelease);
  /* Four rows for three agent turns: the held turn's step 1 is a continuation segment under its step 0 (conversation.ts `ensureSegment`). Three is only the moment before the third reply draws. */
  await expect(agentTurns(page)).toHaveCount(4, { timeout: 120_000 });
  await expect(agentTurns(page).last()).toContainText("TEST_ADAPTER", { timeout: 120_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  expect(trail.posts.filter((row) => row.status >= 400), "no refused send in the flow").toEqual([]);
  expect(network.entries.filter((row) => row.status === 409), "no 409 on any route in the flow").toEqual([]);
  expect(network.entries.filter((row) => row.path.includes("/sessions/null/")), "a session-less view reads no snapshot (S12-P29H)").toEqual([]);

  const texts = async () => (await activity(context, sessionId)).filter((event) => event.type === "turn.accepted").map((event) => event.payload.text!);
  const stored = (text: string) => cellSql(`SELECT count(*) FROM ai_native.turns WHERE session_id = '${sessionId}' AND role = 'USER' AND text = '${text}'`);
  expect(await texts()).toEqual([first, second, third]);
  for (const text of [first, second, third]) expect(stored(text), text).toBe("1");
  await page.reload();
  for (const text of [first, second, third]) await expect(userTurns(page, text)).toHaveCount(1, { timeout: 60_000 });
  assertions.push(`release → the armed click fired, third POST ${thirdPost.status}, after the release in the log; no 409 on any route (${network.entries.length} /api responses); GET activity turn.accepted reads the three texts once each, in order; read-only SQL ai_native.turns holds each once; after page.reload() each USER row is drawn once`);

  /* 3 · What the view cannot close (P29A): another tab sends in the same moment. Each text holds on its own key, so the winner still holds the task when the loser is read. */
  const two = await context.newPage();
  const twoNetwork = observe(two);
  watch(two, "two", trail);
  await two.goto(`${ROOT}/s/${sessionId}`);
  await expect(sendButton(two)).toBeEnabled({ timeout: 120_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  const tabs = [
    { page, name: "one", key: `${KEY}-a`, text: `QE-P29G ${NONCE} from tab one: scenario:revoke_window key=${KEY}-a` },
    { page: two, name: "two", key: `${KEY}-b`, text: `QE-P29G ${NONCE} from tab two: scenario:revoke_window key=${KEY}-b` },
  ];
  for (const tab of tabs) await composer(tab.page).fill(tab.text);
  await Promise.all(tabs.map((tab) => sendButton(tab.page).click()));
  await expect.poll(() => tabs.filter((tab) => postOf(tab.text).length === 1).length, { timeout: 60_000, intervals: [50] }).toBe(2);
  const winner = tabs.find((tab) => postOf(tab.text)[0]!.status < 300);
  const loser = tabs.find((tab) => postOf(tab.text)[0]!.status === 409);
  expect([winner?.name, loser?.name].sort(), `one send won, one was refused: ${JSON.stringify(trail.posts.slice(-2))}`).toEqual(["one", "two"]);
  await expect.poll(() => postOf(loser!.text)[0]!.code, { timeout: 10_000 }).toBe("AI_NATIVE_TASK_BUSY");
  const refused = postOf(loser!.text)[0]!;
  const refusalLine = loser!.page.locator("[data-send-refusal]");
  await expect(refusalLine).toHaveText(`not sent · ${BUSY_LINE} · your text is kept`);
  await expect(composer(loser!.page)).toHaveValue(loser!.text);
  await expect.poll(() => readAfter(loser!.name, refused).filter((row) => row.task === "RUNNING").length, { timeout: 60_000, intervals: [100] }).toBeGreaterThan(0);
  const readAfterRefusal = readAfter(loser!.name, refused).find((row) => row.task === "RUNNING")!;
  await expect(sendButton(loser!.page)).toBeDisabled();
  assertions.push(`both tabs clicked Send at once: tab ${winner!.name} ${postOf(winner!.text)[0]!.status}, tab ${loser!.name} ${refused.status} ${refused.code}; tab ${loser!.name} reads "${(await refusalLine.textContent())?.trim()}", its text is in the composer, a snapshot GET after the 409 reads RUNNING (HTTP ${readAfterRefusal.status}${readAfterRefusal.status === 304 ? ", the tab's copy from a read that answered just before the 409" : ""}) and Send is disabled`);

  await release(winner!.key);
  await expect(refusalLine).toHaveCount(0, { timeout: 120_000 });
  await expect(sendButton(loser!.page)).toBeEnabled({ timeout: 120_000 });
  await expect(composer(loser!.page)).toHaveValue(loser!.text);
  await sendButton(loser!.page).click();
  await expect.poll(() => postOf(loser!.text).length, { timeout: 60_000, intervals: [50] }).toBe(2);
  const retried = postOf(loser!.text)[1]!;
  expect(retried.status).toBeLessThan(300);
  await release(loser!.key);
  await expect(sendButton(loser!.page)).toBeEnabled({ timeout: 120_000 });
  await expect(composer(loser!.page)).toHaveValue("");

  expect(postOf(winner!.text).map((row) => row.status)).toEqual([postOf(winner!.text)[0]!.status]);
  expect(postOf(loser!.text).map((row) => row.status)).toEqual([409, retried.status]);
  const allTexts = await texts();
  expect(allTexts).toEqual([first, second, third, winner!.text, loser!.text]);
  for (const tab of tabs) expect(stored(tab.text), tab.text).toBe("1");
  for (const tab of tabs) {
    await tab.page.reload();
    for (const text of allTexts) await expect(userTurns(tab.page, text)).toHaveCount(1, { timeout: 60_000 });
  }
  assertions.push(`release of the winner → the refusal line goes, the text stays, Send offered; one click → POST ${retried.status}; tab ${loser!.name}'s POSTs read 409 then ${retried.status}, tab ${winner!.name}'s one; GET activity turn.accepted reads the five texts once each; read-only SQL holds each of the two once; after page.reload() both tabs draw every USER row once`);

  writeReceipt({
    test_id: "QE-P29g-send-after-receipt", mapped_requirement_ids: ["F26"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...twoNetwork.entries], canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() after the flow and in both tabs after the conflict: every USER row drawn once from the server", `GET ${API}/sessions/{id}/activity turn.accepted`, "read-only SQL: ai_native.turns"],
    expected_source_refs: ["the page's own POST messages and GET snapshot responses, ordered on one clock across tabs", `GET ${API}/sessions/{id}/activity`, "read-only SQL: ai_native.turns"],
    limitation: "the hold is the scripted adapter's, released by another session's turn; the log shows a read started after each receipt, not which of the store's read-after-receipt or the stream's snapshot.invalidated started it; the conflict is a real race of two clicks, nothing stale was forced; the images are the fixed ones, so the spec was not seen failing on the code before F26",
  });
  await context.close();
});

test("QE-P29g-lexical-part: a search for rsi finds delta-rsi-polynomial-alpha through its `-` part; the query, the hits and the head-match line read from the stored tool call and result", async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const { alpha, runId } = await deltaRun(context);
  expect(alpha).toBe("delta-rsi-polynomial-alpha");
  const sessionId = await open(page, `QE-P29g ${NONCE}: lexical part.`);
  await expect(agentTurns(page).first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  assertions.push(`setup (Research routes, not under test): run ${runId} of ${alpha} COMPLETED; session ${sessionId}, nothing pinned`);

  await composer(page).fill("scenario:read_more query=rsi");
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && MESSAGES.test(new URL(r.url()).pathname));
  await sendButton(page).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const taskId = ((await response.json()) as { task: { task_id: string } }).task.task_id;
  /* `turn.completed` closes each step (AWAITING_TOOL_RESULTS); the task's own terminal state closes the turn. */
  await expect.poll(async () => (await activity(context, sessionId)).find((event) => event.task_id === taskId && event.type === "task.state_changed" && event.payload.to !== "RUNNING")?.payload.to, { timeout: 300_000, intervals: [1_000] }).toBe("COMPLETED");
  const call = (await activity(context, sessionId)).find((event) => event.type === "tool.call.completed" && event.task_id === taskId && event.payload.name === "research.search_lexical")?.payload;
  expect(call?.outcome, String(JSON.stringify(call)).slice(0, 300)).toBe("SUCCEEDED");

  /* What the model asked and what the gateway handed it: the two stored checkpoints of this one call (read-only SQL, as QE-P19B). */
  const checkpoint = (kind: string) => JSON.parse(cellSql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = '${kind}' AND c.tool_call_id = '${call!.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`));
  const asked = checkpoint("TOOL_REQUEST") as { name: string; arguments: { query: string; limit: number } };
  expect([asked.name, asked.arguments]).toEqual(["research.search_lexical", { query: "rsi", limit: 5 }]);
  const handed = checkpoint("TOOL_RESULT") as { result: { outcome: string; output: { content: string; content_trust: string } } };
  expect(handed.result.outcome).toBe("SUCCEEDED");
  expect(handed.result.output.content_trust).toBe("UNTRUSTED_TOOL_OUTPUT");
  const body = handedBody<{ matched: number; hits: { text: string; ref: { run_id?: string; alpha_id?: string } }[] }>(handed.result.output.content);
  expect(body.hits.length).toBe(call?.card?.row_count ?? 0);

  /* The rule of `matchScore`, read on the words themselves: `tokensOf` splits on this class, a head match starts a token, a part follows a `-`. */
  const tokensOf = (text: string) => text.toLowerCase().split(/[^a-z0-9_.:-]+/).filter((token) => token.length > 0);
  const carrying = body.hits.filter((hit) => tokensOf(hit.text).includes(alpha));
  expect(carrying.length, `no hit carries ${alpha}: ${JSON.stringify(body.hits).slice(0, 400)}`).toBeGreaterThan(0);
  for (const hit of carrying) {
    const tokens = tokensOf(hit.text);
    expect(tokens.filter((token) => token.startsWith("rsi")), `${hit.text}: rsi starts no token of this hit`).toEqual([]);
    expect(tokens.some((token) => token.split("-").slice(1).includes("rsi")), `${hit.text}: rsi is a part after a -`).toBe(true);
  }
  const hitRuns = [...new Set(carrying.flatMap((hit) => (hit.ref.run_id ? [hit.ref.run_id] : [])))];
  for (const id of hitRuns) expect((await context.request.get(`/api/v1/research/runs/${id}/progress`)).status(), id).toBe(200);
  assertions.push(`research.search_lexical: the stored request reads query "rsi", limit 5; the stored result matched ${body.matched}, ${body.hits.length} hit(s), ${carrying.length} carry ${alpha}, with rsi after a - and starting no token of those hits: "${carrying[0]!.text}"; each of the ${hitRuns.length} run(s) they name reads 200 on GET /research/runs/{id}/progress`);

  writeReceipt({
    test_id: "QE-P29g-lexical-part", mapped_requirement_ids: ["F31"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["read-only SQL: ai_native.checkpoints TOOL_REQUEST and TOOL_RESULT of the call"],
    expected_source_refs: ["read-only SQL: ai_native.checkpoints", `GET ${API}/sessions/{id}/activity tool.call.completed`, "GET /research/runs/{id}/progress of each run named"],
    limitation: "the query is a directive argument of the scripted adapter, so a person's words do not choose it; limit 5 is the scenario's, and matched counts every entry",
  });
  await context.close();
});

test("QE-P29g-revoked-probe: Approve & run on a paused probe leaves a never-sent command; route 14 settles it; the snapshot reads AI_NATIVE_REASON_APPROVAL_REVOKED and 04 draws the revoked view, no run", async ({ browser }) => {
  const ALPHA_ID = `qe-p29g-${NONCE}`;
  const VERSION = `1.7.${Number.parseInt(NONCE, 36) % 100000}`;
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Setup through the API (not under test): a session, an approved-ready fixed probe on a registered DRAFT, pinned. */
  const sessionId = await open(page, `QE-P29G ${NONCE}: revoked probe.`);
  await expect(agentTurns(page).first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  const h = await headers(context);
  const post = async (path: string, data: unknown) => {
    const response = await context.request.post(`${API}${path}`, { headers: h, data });
    expect(response.status(), `POST ${path} ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
    return response.json();
  };
  const draft = await post("/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p29g-draft-${NONCE}` });
  const saved = await post(`/drafts/${draft.draft_id}/revisions`, { expected_head_revision_id: draft.head.revision_id,
    source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P29G ${NONCE} · minimal valid imported alpha`), idempotency_key: `p29g-save-${NONCE}` });
  const validation = await post("/authoring/validations", { draft_id: draft.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p29g-check-${NONCE}` });
  const registration = await post("/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p29g-reg-${NONCE}` });
  const prepared = await post("/experiments", { session_id: sessionId, question: "QE-P29G revoked probe",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p29g-probe-${NONCE}` });
  const experimentId = prepared.experiment.experiment_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h,
    data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "DRAFT", ref: draft.draft_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);

  /* The deferral: a probe has no pause control on 04, route 13 takes the experiment all the same. */
  const paused = await post(`/experiments/${experimentId}/controls`, { control: "PAUSE_DISPATCH", expected_control_seq: 0, reason: "QE-P29G: hold the first node so the approval can be revoked before it is sent", idempotency_key: `p29g-pause-${NONCE}` });
  assertions.push(`setup (API, not under test): session ${sessionId}, registered DRAFT ${registration.alpha_version_id}, fixed probe ${experimentId} pinned; route 13 PAUSE_DISPATCH on the probe answers ${JSON.stringify(paused).slice(0, 200)}`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  const approval = await approved;
  const receipt = await approval.json();
  expect(approval.status(), JSON.stringify(receipt).slice(0, 300)).toBeLessThan(300);
  expect(receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "DISPATCH_PAUSED" });
  const approvalId = receipt.approval.approval_id as string;
  const commandId = receipt.command.command_id as string;

  const held = await getJson(context, `${API}/experiments/${experimentId}`);
  const heldCommand = (held.commands as { command_id: string; state: string; reason_code: string | null; run_id: string | null }[]).find((row) => row.command_id === commandId)!;
  expect([heldCommand.state, heldCommand.reason_code, heldCommand.run_id]).toEqual(["READY", "DISPATCH_PAUSED", null]);
  expect((held.approvals as { approval_id: string; effective: string }[]).find((row) => row.approval_id === approvalId)?.effective).toBe("VALID");
  const before = await snapshotOf(context, sessionId);
  const revokeRow = (before.available_actions as Row[]).find((row) => row.action_id === "approvals.revoke");
  expect([revokeRow?.enabled, revokeRow?.target_ref]).toEqual([true, approvalId]);
  assertions.push(`Approve & run → POST approvals ${approval.status()}, dispatch NOT_STARTED DISPATCH_PAUSED; GET experiment: approval VALID, command READY DISPATCH_PAUSED, no run; the snapshot offers approvals.revoke on ${approvalId}`);

  /* API, not a screen step: 04 has no revoke control on a probe (`VerifyProbe.tsx` reads that row on a batch only). */
  const revoked = await post(`/approvals/${approvalId}/revoke`, { reason: "QE-P29G: revoked before the first node was sent", idempotency_key: `p29g-revoke-${NONCE}` });
  expect(revoked.settled_command_ids).toEqual([commandId]);

  const after = await snapshotOf(context, sessionId);
  const rowOf = (id: string) => (after.available_actions as Row[]).find((row) => row.action_id === id);
  expect(after.axes.approval).toBe("REVOKED");
  expect([rowOf("experiments.approve")?.enabled, rowOf("experiments.approve")?.reason_code, rowOf("experiments.approve")?.reason_detail])
    .toEqual([false, "AI_NATIVE_REASON_APPROVAL_REVOKED", "approval REVOKED · recompile to approve again"]);
  expect([rowOf("approvals.revoke")?.enabled, rowOf("approvals.revoke")?.reason_code, rowOf("approvals.revoke")?.reason_detail])
    .toEqual([false, "AI_NATIVE_REASON_APPROVAL_REVOKED", "already revoked"]);
  const detail = await getJson(context, `${API}/experiments/${experimentId}`);
  expect((detail.approvals as { approval_id: string; effective: string }[]).find((row) => row.approval_id === approvalId)?.effective).toBe("REVOKED");
  const command = await getJson(context, `${API}/commands/${commandId}`);
  expect([command.state, command.reason_code, command.run_id]).toEqual(["FAILED_BEFORE_ADMISSION", "APPROVAL_REVOKED", null]);
  expect((command.attempts as { sent_at_utc_ms: number | null }[]).filter((attempt) => attempt.sent_at_utc_ms !== null), "nothing was sent").toEqual([]);
  assertions.push(`POST approvals/{id}/revoke → settled ${commandId}; GET snapshot: experiments.approve off AI_NATIVE_REASON_APPROVAL_REVOKED "${rowOf("experiments.approve")?.reason_detail}", approvals.revoke off "already revoked"; GET experiment: approval REVOKED; GET command: FAILED_BEFORE_ADMISSION APPROVAL_REVOKED, ${command.attempts.length} attempts, none sent`);

  const again = await context.request.post(`${API}/approvals/${approvalId}/revoke`, { headers: h, data: { idempotency_key: `p29g-revoke-again-${NONCE}` } });
  const againBody = await again.json();
  expect([again.status(), againBody.error?.code]).toEqual([409, "APPROVAL_NOT_REVOCABLE"]);

  const checkScreen = async () => {
    await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
    const main = page.locator("main");
    await expect(main).toContainText("approval revoked", { timeout: 60_000 });
    await expect(main).toContainText("run · not sent");
    await expect(main).toContainText("The approval was revoked before an admission. No run is linked; prepare the experiment again for a new approval.");
    const approvalRow = page.locator("[data-result='approval']");
    await expect(approvalRow.locator(".v")).toHaveText("REVOKED");
    await expect(approvalRow).toContainText("nothing was sent · prepare again for a new approval");
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText("UNBOUND");
    await expect(main).not.toContainText("APPROVAL_EXPIRED");
    await expect(cta).toBeDisabled();
    await expect(main).toContainText("approval REVOKED · recompile to approve again");
  };
  await page.reload();
  await checkScreen();

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`);
  expect((library.items as { binding?: { alpha_id?: string | null } | null }[]).filter((item) => item.binding?.alpha_id === ALPHA_ID), "no run of this alpha").toEqual([]);
  assertions.push(`a second revoke → ${again.status()} ${againBody.error.code}; after page.reload() 04 reads chips "approval revoked" and "run · not sent", approval REVOKED · "nothing was sent · prepare again for a new approval", run_id UNBOUND, no APPROVAL_EXPIRED; Approve & run is disabled and reads the server's sentence; the Run Library holds no run of ${ALPHA_ID}`);

  writeReceipt({
    test_id: "QE-P29g-revoked-probe", mapped_requirement_ids: ["QF-04-12"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() on 04 after the revoke: the revoked view is drawn from the server", `GET ${API}/commands/{id}`, `GET ${API}/experiments/{id}`],
    expected_source_refs: [`POST ${API}/approvals/{id}/revoke`, `GET ${API}/sessions/{id}/snapshot`, `GET ${API}/experiments/{id}`, `GET ${API}/commands/{id}`, "GET /quantbt/runs?alpha=… (no run)"],
    limitation: "the probe is reached with route 13 PAUSE_DISPATCH, which 04 does not offer on a probe, because an unpaused probe dispatches inside the approve request; the revoke is an API post because 04 has no control for it on a probe; the head with an approval and no command (`verifyView`'s last branch) stays unreached: approve always mints a command",
  });
  await context.close();
});
