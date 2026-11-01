/**
 * QF-GW-38 · the kit's O2 on the cell, as far as the store shows it (S12-P23). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER; runs on any cell with the provider adapter: `authoring_propose` is an old scenario.
 *
 * The kit reads the order through in-process hooks (onStart, tools.execute, onSubmitTools). The cell has none, so this spec reads what was stored, with read-only SQL, and compares:
 *  - binding live at start: `provider_attempt_bindings` holds this attempt's row, created no later than the first `turn.started`. Live is not a stored field: the adapter selects the scenario from its pull, and the
 *    materializer refuses a pull on an actor context that is not live for that attempt (`materializer.service.ts`), so the played scenario is the reading of it;
 *  - TOOL_REQUEST before the tool: `tool.call.requested` carries the checkpoint id, its sequence is below `tool.call.completed`, and the checkpoint is not later than the proposal row the tool wrote;
 *  - TOOL_RESULT before the submit: the store has no row for the submit. It shows the TOOL_RESULT not later than the first event of the next step, whose `continuation_of` is TOOL_RESULTS, and the closing text states
 *    the outcomes the adapter read from the pull made inside the submit (`scripted-adapter.ts` advance). The instant of the call itself stays a gap.
 *
 * `created_at` is in milliseconds from the application clock: a tie is printed as a tie, the event sequence is the strict order.
 *
 * Setup through the API (not under test): the draft, its pin, BUILD mode.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, bridgeProbe, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TOOL = "tc_authoring_propose_1_0";

test.setTimeout(10 * 60_000);

type Event = { type: string; sequence: number; payload: Record<string, any> };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const activity = async (context: BrowserContext, sessionId: string) => (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[];
const snapshotOf = (context: BrowserContext, sessionId: string) => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const idle = (context: BrowserContext, sessionId: string) => expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 240_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED)$/);
const ms = (column: string) => `(extract(epoch FROM ${column}) * 1000)::bigint`;
const order = (first: number, second: number) => (first < second ? `${first} before ${second}` : `same millisecond ${first}`);

test("QE-P23-kit-order: the binding, TOOL_REQUEST and TOOL_RESULT as stored, each no later than the step that depends on it; the gap left is the instant of the submit", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(`QE-P23 ${NONCE}: the order.`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await idle(context, sessionId);
  /* Setup through the API. */
  const made = await (await context.request.post(`${API}/drafts`, { headers: await headers(context), data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p23-order-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const built = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, mode: "BUILD" } });
  expect(built.status(), await built.text()).toBeLessThan(300);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  const before = (await activity(context, sessionId)).length;
  await composer(page).fill("scenario:authoring_propose");
  await sendButton(page).click();
  await expect.poll(async () => (await activity(context, sessionId)).slice(before).some((event) => event.type === "turn.completed" && event.payload.terminal_reason === "END_TURN"), { timeout: 240_000, intervals: [1_000] }).toBe(true);
  await idle(context, sessionId);
  const closing = "A proposal waits for you to Apply or Reject it. Tool results: SUCCEEDED; SUCCEEDED.";
  await expect(page.locator("[data-turn][data-role='AGENT']").filter({ hasText: closing })).toHaveCount(1, { timeout: 60_000 });

  /* As stored: this turn's events, in the session's gapless sequence. */
  const fromSequence = (await activity(context, sessionId))[before]!.sequence;
  const eventRows = (await psql(`SELECT sequence, type, coalesce(attempt_id, ''), coalesce(payload->>'tool_call_id', ''), coalesce(payload->>'checkpoint_id', ''), coalesce(payload->>'continuation_of', ''), ${ms("created_at")} FROM ai_native.events WHERE session_id = '${sessionId}' AND sequence >= ${fromSequence} ORDER BY sequence`))
    .split("\n").map((line) => line.split("|")).map(([sequence, type, attempt, tool, checkpoint, continuation, at]) => ({ sequence: Number(sequence), type: type!, attempt: attempt!, tool: tool!, checkpoint: checkpoint!, continuation: continuation!, at: Number(at) }));
  const requested = eventRows.find((row) => row.type === "tool.call.requested" && row.tool === TOOL)!;
  const completed = eventRows.find((row) => row.type === "tool.call.completed" && row.tool === TOOL)!;
  expect(requested, `tool.call.requested ${TOOL}`).toBeTruthy();
  expect(completed, `tool.call.completed ${TOOL}`).toBeTruthy();
  const attemptId = requested.attempt;
  const firstStart = eventRows.find((row) => row.type === "turn.started" && row.attempt === attemptId)!;
  const nextStep = eventRows.find((row) => row.type === "turn.started" && row.sequence > completed.sequence)!;
  expect(firstStart.sequence).toBeLessThan(requested.sequence);
  expect(requested.sequence).toBeLessThan(completed.sequence);
  expect(nextStep, "a step follows the tool").toBeTruthy();
  expect(completed.sequence).toBeLessThan(nextStep.sequence);
  expect(nextStep.continuation).toBe("TOOL_RESULTS");

  /* Binding live at start. */
  const binding = (await psql(`SELECT binding_id, attempt_id, created_at_utc_ms FROM ai_native.provider_attempt_bindings WHERE session_id = '${sessionId}' AND attempt_id = '${attemptId}'`)).split("|");
  expect(binding[1]).toBe(attemptId);
  const bindingAt = Number(binding[2]);
  expect(bindingAt).toBeGreaterThan(0);
  expect(bindingAt).toBeLessThanOrEqual(firstStart.at);
  assertions.push(`binding: ${binding[0]} of ${attemptId}, stored at ${order(bindingAt, firstStart.at)} (first turn.started, sequence ${firstStart.sequence}); the scenario the model played comes from a pull the materializer refuses on an actor context that is not live`);

  /* TOOL_REQUEST before the tool. */
  const checkpoints = (await psql(`SELECT checkpoint_id, kind, ${ms("created_at")} FROM ai_native.checkpoints WHERE attempt_id = '${attemptId}' AND tool_call_id = '${TOOL}' ORDER BY kind`)).split("\n").map((line) => line.split("|"));
  expect(checkpoints.map((row) => row[1])).toEqual(["TOOL_REQUEST", "TOOL_RESULT"]);
  const [requestId, , requestAtText] = checkpoints[0]!;
  const [, , resultAtText] = checkpoints[1]!;
  const requestAt = Number(requestAtText);
  const resultAt = Number(resultAtText);
  expect(requested.checkpoint, "the announced call names the checkpoint stored with it").toBe(requestId);
  const proposalRows = (await psql(`SELECT proposal_id, created_at_utc_ms FROM ai_native.proposals WHERE draft_id = '${draftId}'`)).split("\n").map((line) => line.split("|"));
  expect(proposalRows).toHaveLength(1);
  const proposalAt = Number(proposalRows[0]![1]);
  expect(requestAt).toBeLessThanOrEqual(proposalAt);
  expect(proposalAt).toBeLessThanOrEqual(resultAt);
  assertions.push(`TOOL_REQUEST ${requestId} is the checkpoint of tool.call.requested (sequence ${requested.sequence}, below tool.call.completed ${completed.sequence}); checkpoint and the tool's row: ${order(requestAt, proposalAt)} (proposal ${proposalRows[0]![0]}); that row and TOOL_RESULT: ${order(proposalAt, resultAt)}`);

  /* TOOL_RESULT before the submit: what the store shows. */
  expect(resultAt).toBeLessThanOrEqual(nextStep.at);
  assertions.push(`TOOL_RESULT and the next step: ${order(resultAt, nextStep.at)} (turn.started sequence ${nextStep.sequence}, continuation_of TOOL_RESULTS); the closing text "${closing}" is what the adapter read from the pull inside the submit; the store has no row for the submit call itself`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']").filter({ hasText: closing })).toHaveCount(1, { timeout: 60_000 });

  /* S12-P25: the adapter's own time of the submit that carried this tool's result (draft.read's came first). */
  const bridge = await bridgeProbe(page, attemptId);
  expect(bridge.submits).toHaveLength(2);
  const submitAt = bridge.submits[1]!;
  expect(resultAt, "the receipt is stored before the submit").toBeLessThanOrEqual(submitAt);
  expect(submitAt).toBeLessThanOrEqual(nextStep.at);
  assertions.push(`"${bridge.line}"; TOOL_RESULT and the submit: ${order(resultAt, submitAt)}; the submit and the next step: ${order(submitAt, nextStep.at)}`);

  writeReceipt({
    test_id: "QE-P23-kit-order", mapped_requirement_ids: ["QF-GW-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["the rows above are the stored ones, read with SQL after the turn; after page.reload() the closing text is drawn again"],
    expected_source_refs: [`GET ${API}/sessions/{id}/activity`, "read-only SQL: ai_native.events, ai_native.checkpoints, ai_native.provider_attempt_bindings, ai_native.proposals"],
    limitation: "order as stored, with the time of each submit as the adapter states it in model text: weaker than a stored row, and compared across the stored milliseconds of the application clock and the adapter's clock in that process. `live` is not a stored field, it is read from the pull that succeeded. Setup through the API: the draft, its pin, BUILD mode",
  });
  await context.close();
});
