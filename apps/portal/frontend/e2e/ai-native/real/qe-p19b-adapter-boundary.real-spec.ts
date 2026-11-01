/**
 * The provider test adapter boundary and the gateway's error protocol on the cell (S12-P19, QF-GW-38, QF-GW-37; A2 §12.1, §12.2). Lane BROWSER_DOMAIN_REAL.
 *
 * Each scripted scenario is typed in the 01 composer, in its own session, and the persisted events of that session are compared with the outcome AGENT_ACTION_QUALIFICATION.md §3 gives it: text chunks,
 * tool calls, interaction requests, usage receipts, typed failures of the stream and refused tool calls. The screen is compared with those events, also after a reload. Only model inference is scripted.
 *
 * The scenarios that need a pinned draft run on 03 with the draft set up through the API (not under test).
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(25 * 60_000);

type Event = { type: string; sequence: number; turn_id: string | null; task_id: string | null; payload: Record<string, any> };
type Usage = { availability: string; tasks: { task_id: string; availability: string; counters: Record<string, number | null> }[] };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function activity(context: BrowserContext, sessionId: string): Promise<Event[]> {
  const items: Event[] = [];
  let after = 0;
  for (let page = 0; page < 20; page += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    items.push(...(body.items as Event[]));
    if (!body.has_more || body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}

async function open(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** The one turn of a fresh session has ended or asks the person; axes.task alone reads IDLE before the turn starts. */
const settled = async (context: BrowserContext, sessionId: string, pattern = /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/) => {
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => /^(turn\.completed|turn\.failed|turn\.cancelled|interaction\.requested)$/.test(event.type)),
    { timeout: 240_000, intervals: [1_000] }).toBe(true);
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 240_000, intervals: [1_000] }).toMatch(pattern);
};

const toolCalls = (events: Event[]) => events.filter((event) => event.type === "tool.call.completed").map((event) => `${event.payload.name} ${event.payload.outcome}${event.payload.failure_code ? ` ${event.payload.failure_code}` : ""}`);
const failure = (events: Event[]) => events.filter((event) => event.type === "turn.failed").at(-1)?.payload ?? null;
const textOf = (events: Event[]) => events.filter((event) => event.type === "text.delta").map((event) => event.payload.text as string).join("");

test("QE-P19B-adapter-boundary: text chunks, tool calls, interactions, usage and typed failures of the scripted adapter reach the Portal through the real boundary, persisted and shown", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const agentTurns = page.locator("[data-turn][data-role='AGENT']");

  /* Text chunks and tool calls. */
  const chat = await open(page, `QE-P19B ${NONCE} scenario:general`);
  await settled(context, chat);
  const chatEvents = await activity(context, chat);
  const full = "I can discuss this without reading any data. Nothing is pinned for me to read, so I did not retrieve anything.";
  expect(textOf(chatEvents)).toContain(full);
  expect(chatEvents.some((event) => event.type === "turn.completed" && event.payload.terminal_reason === "END_TURN")).toBe(true);
  expect(toolCalls(chatEvents)).toEqual([]);
  await expect(agentTurns.last()).toContainText(full, { timeout: 60_000 });
  await expect(agentTurns.last()).toContainText("TEST_ADAPTER");
  assertions.push(`general (${chat}): chunks joined = the text on screen, END_TURN, no tool, labelled TEST_ADAPTER`);

  const reads = await open(page, `QE-P19B ${NONCE} scenario:read_context`);
  await settled(context, reads);
  const readEvents = await activity(context, reads);
  expect(toolCalls(readEvents)).toEqual(["research.read_session_context SUCCEEDED"]);
  await expect(agentTurns.last()).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 60_000 });
  assertions.push(`read_context (${reads}): one tool call through the gateway, ${toolCalls(readEvents).join("; ")}; the closing text is drawn`);

  /* Interaction requests. */
  const asked = await open(page, `QE-P19B ${NONCE} scenario:question`);
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  await settled(context, asked, /^WAITING_INPUT$/);
  await card.getByRole("radio", { name: "In-sample" }).check();
  const replied = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/interactions\/[^/]+\/reply$/.test(new URL(r.url()).pathname));
  await card.getByRole("button", { name: "Send answer" }).click();
  expect((await replied).status()).toBeLessThan(300);
  await expect(page.locator("main")).toContainText("You answered is; an answer is context only, nothing was approved or run.", { timeout: 120_000 });
  await settled(context, asked);
  const askedEvents = await activity(context, asked);
  expect(askedEvents.filter((event) => event.type === "interaction.requested")).toHaveLength(1);
  assertions.push(`question (${asked}): one interaction.requested, AWAITING_INPUT on the task, the card drawn; the person's Send answer continues the turn; the closing text carries the answer`);

  const suggested = await open(page, `QE-P19B ${NONCE} scenario:suggestion`);
  const suggestion = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(suggestion).toContainText("Suggested next step", { timeout: 120_000 });
  await suggestion.getByRole("radio", { name: /^Read the lineage/ }).click();
  const repliedSuggestion = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/interactions\/[^/]+\/reply$/.test(new URL(r.url()).pathname));
  await suggestion.getByRole("button", { name: "Send answer" }).click();
  expect((await repliedSuggestion).status()).toBeLessThan(300);
  await expect(page.locator("main")).toContainText("You answered lineage; an answer is context only", { timeout: 120_000 });
  assertions.push(`suggestion (${suggested}): the card drawn; the click reaches the model as context only`);

  /* Usage receipts, each in its own session; the ledger says what the receipt said. */
  const usageCases = [
    { name: "usage_cumulative", availability: "REPORTED", input: 300, output: 20 },
    { name: "usage_revisioned", availability: "REPORTED", input: 150, output: 12 },
    { name: "usage_reported_zero", availability: "REPORTED", input: 80, output: 8 },
  ] as const;
  for (const entry of usageCases) {
    const sessionId = await open(page, `scenario:${entry.name}`);
    await settled(context, sessionId);
    await expect.poll(async () => (await getJson<Usage>(context, `${API}/sessions/${sessionId}/usage`)).tasks.at(-1)?.counters.ordinary_input_tokens ?? null, { message: entry.name, timeout: 60_000 }).toBe(entry.input);
    const task = (await getJson<Usage>(context, `${API}/sessions/${sessionId}/usage`)).tasks.at(-1)!;
    expect(task.counters.output_tokens, entry.name).toBe(entry.output);
    assertions.push(`${entry.name} (${sessionId}): GET usage ordinary ${task.counters.ordinary_input_tokens}, output ${task.counters.output_tokens}, cache read ${task.counters.cache_read_input_tokens ?? "null"}, availability ${task.availability}`);
  }
  const missing = await open(page, "scenario:usage_missing");
  await settled(context, missing);
  const missingUsage = await getJson<Usage>(context, `${API}/sessions/${missing}/usage`);
  expect(missingUsage.tasks.at(-1)!.counters.ordinary_input_tokens ?? null).toBeNull();
  expect(missingUsage.tasks.at(-1)!.availability).not.toBe("REPORTED");
  assertions.push(`usage_missing (${missing}): counters null, availability ${missingUsage.tasks.at(-1)!.availability}, never 0`);

  /* Typed failures of the stream. */
  const failures = [
    { name: "err_quota", code: "QUOTA_EXCEEDED" },
    { name: "err_unknown_event", code: "CAPABILITY_UNSUPPORTED" },
    { name: "err_schema_broken", code: "CAPABILITY_UNSUPPORTED" },
    { name: "err_partial_finish", code: "TIMEOUT" },
    { name: "err_repeated_event", code: "TIMEOUT" },
    { name: "err_stream_broken", code: "TIMEOUT" },
  ] as const;
  const failedSessions: { sessionId: string; code: string }[] = [];
  for (const entry of failures) {
    const sessionId = await open(page, `scenario:${entry.name}`);
    await settled(context, sessionId);
    const events = await activity(context, sessionId);
    const failed = failure(events);
    expect(failed?.code, `${entry.name}: ${JSON.stringify(failed).slice(0, 300)}`).toBe(entry.code);
    expect(events.some((event) => event.type === "turn.completed" && event.payload.terminal_reason === "END_TURN" && event.turn_id === events.filter((row) => row.type === "turn.failed").at(-1)?.turn_id), `${entry.name} never reads as completed`).toBe(false);
    await expect(agentTurns.last()).toContainText("not produced", { timeout: 60_000 });
    failedSessions.push({ sessionId, code: entry.code });
    assertions.push(`${entry.name} (${sessionId}): turn.failed ${failed?.code}, consumer action ${failed?.consumer_action ?? "not stated"}, retryable ${failed?.retryable}, side effect ${failed?.side_effect_state ?? "not stated"}; the agent turn reads "not produced", never a finished answer`);
  }

  const outage = await open(page, "scenario:err_provider_unavailable");
  await settled(context, outage);
  expect(failure(await activity(context, outage))?.code).toBe("PROVIDER_UNAVAILABLE");
  await page.reload();
  const retry = page.getByRole("button", { name: /^Retry/ }).first();
  await expect(retry).toBeEnabled({ timeout: 60_000 });
  await retry.click();
  await expect(agentTurns.last()).toContainText("Back again; nothing was lost.", { timeout: 120_000 });
  await settled(context, outage);
  assertions.push(`err_provider_unavailable (${outage}): turn.failed PROVIDER_UNAVAILABLE; the person's Retry completes with the second attempt's text`);

  /* Events after the terminal event are ignored. */
  const late = await open(page, "scenario:late_events");
  await settled(context, late);
  const lateEvents = await activity(context, late);
  await expect(agentTurns.last()).toContainText("Done.", { timeout: 60_000 });
  expect(textOf(lateEvents)).not.toContain(" late");
  expect(toolCalls(lateEvents)).toEqual([]);
  assertions.push(`late_events (${late}): the text and the tool call after the terminal event never reach the session`);

  /* Persistence: the first failed session and the first chat read back. */
  await page.goto(`${ROOT}/s/${failedSessions[0]!.sessionId}`);
  await expect(agentTurns.last()).toContainText("not produced", { timeout: 60_000 });
  await page.goto(`${ROOT}/s/${chat}`);
  await expect(agentTurns.last()).toContainText(full, { timeout: 60_000 });
  persistence.push(`a fresh load of ${failedSessions[0]!.sessionId} reads "not produced" and of ${chat} the same text, from the server's events`);

  writeReceipt({
    test_id: "QE-P19B-adapter-boundary",
    mapped_requirement_ids: ["QF-GW-38"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/sessions/{id}/activity`, `GET ${API}/sessions/{id}/usage`, `GET ${API}/sessions/{id}/snapshot`, "AGENT_ACTION_QUALIFICATION.md §3 (the outcome each scenario is scripted to reach)"],
    limitation: "only the scripted adapter is exercised (TEST_ADAPTER); a native provider, its auth and its model stay NOT_RUN (QE-P)",
  });
  await context.close();
});

test("QE-P19B-gateway-errors: stale schema, incomplete arguments, a tool outside the task, a wrong mode and repeated ids are refused typed, never dispatched, on top of the refusals QE-P13a proved", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const agentTurns = page.locator("[data-turn][data-role='AGENT']");

  const cases = [
    { message: "scenario:err_stale_schema", tool: "draft.read FAILED TOOL_ARGUMENTS_INVALID", closing: "That schema is not the current one." },
    { message: "scenario:err_bad_args", tool: "research.read_session_context FAILED TOOL_ARGUMENTS_INVALID", closing: "My arguments were refused." },
    { message: "scenario:err_unknown_tool", tool: "research.delete_all_runs DENIED TOOL_NOT_IN_CATALOG", closing: "That tool does not exist for me." },
    { message: "scenario:err_oversized_args", tool: "research.list_runs FAILED TOOL_ARGUMENTS_INVALID", closing: "Too large." },
  ] as const;
  for (const entry of cases) {
    const sessionId = await open(page, entry.message);
    await settled(context, sessionId);
    const events = await activity(context, sessionId);
    expect(toolCalls(events), entry.message).toEqual([entry.tool]);
    expect(events.filter((event) => event.type === "tool.call.requested")).toHaveLength(0);
    await expect(agentTurns.last()).toContainText(entry.closing, { timeout: 60_000 });
    assertions.push(`${entry.message} (${sessionId}): ${toolCalls(events).join("; ")}; never announced as requested; the turn goes on: "${entry.closing}"`);
  }

  /* Incomplete arguments: never dispatched, whatever the turn does next. */
  const partial = await open(page, "scenario:err_partial_args");
  await settled(context, partial);
  const partialEvents = await activity(context, partial);
  const partialCalls = partialEvents.filter((event) => event.type === "tool.call.completed");
  expect(partialEvents.filter((event) => event.type === "tool.call.requested")).toHaveLength(0);
  assertions.push(`scenario:err_partial_args (${partial}): ${toolCalls(partialEvents).join("; ") || "no tool.call.completed"}; turn.failed ${failure(partialEvents)?.code ?? "none"}; never announced as requested`);
  expect(partialCalls.every((event) => event.payload.outcome !== "SUCCEEDED")).toBe(true);
  expect(partialCalls.map((event) => event.payload.failure_code).concat(failure(partialEvents)?.code ?? []).join(" ")).toMatch(/TOOL_ARGUMENTS_INCOMPLETE|CAPABILITY_UNSUPPORTED/);

  /* Wrong task kind: research.diagnose is offered to ANALYSIS and EXPERIMENT tasks, not to a CHAT. */
  const wrong = await open(page, "scenario:diagnose alpha=delta-rsi-polynomial-alpha");
  await settled(context, wrong);
  const wrongEvents = await activity(context, wrong);
  expect(toolCalls(wrongEvents)).toEqual(["research.diagnose DENIED TOOL_NOT_IN_TASK_KIND"]);
  assertions.push(`scenario:diagnose in a CHAT task (${wrong}): ${toolCalls(wrongEvents).join("; ")}`);

  /* Repeated ids and a wrong mode, on 03 with a pinned draft. */
  const sessionId = await open(page, `QE-P19B ${NONCE}: repeated ids.`);
  await settled(context, sessionId);
  const h = await headers(context);
  const madeResponse = await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19b-err-draft-${NONCE}` } });
  expect(madeResponse.status(), await madeResponse.text()).toBeLessThan(300);
  const made = await madeResponse.json();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();

  /* Wrong mode: a write tool asked for in ASK. */
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:authoring_propose");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(async () => toolCalls(await activity(context, sessionId)).join("; "), { timeout: 120_000 }).toContain("draft.propose_change DENIED BUILD_MODE_REQUIRED");
  await expect.poll(async () => (await activity(context, sessionId)).filter((event) => event.type === "turn.completed").length, { timeout: 120_000 }).toBeGreaterThanOrEqual(2);
  /* The kit's S06: the attempt that was refused ends COMPLETED. The count above is no reading of that: a step's turn.completed that waits for tool results counts too. Read-only SQL, on the attempt of the refusal's own event. */
  await expect.poll(() => psql(`SELECT a.status FROM ai_native.events e JOIN ai_native.turn_attempts a ON a.attempt_id = e.attempt_id WHERE e.session_id = '${sessionId}' AND e.type = 'tool.call.completed' AND e.payload->>'failure_code' = 'BUILD_MODE_REQUIRED'`),
    { timeout: 60_000, intervals: [500] }).toBe("COMPLETED");
  expect((await getJson(context, `${API}/drafts/${made.draft_id}/proposals`)).items).toHaveLength(0);
  assertions.push(`scenario:authoring_propose in ASK on 03 (${sessionId}): ${toolCalls(await activity(context, sessionId)).join("; ")}; the refused attempt ends COMPLETED in ai_native.turn_attempts; no proposal exists`);

  const built = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.revision, mode: "BUILD" } });
  expect(built.status(), await built.text()).toBeLessThan(300);
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:err_repeated_ids");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(async () => (await getJson(context, `${API}/drafts/${made.draft_id}/proposals`)).items.length, { timeout: 120_000 }).toBe(1);
  await page.waitForTimeout(3_000);
  const repeated = await getJson(context, `${API}/drafts/${made.draft_id}/proposals`);
  expect(repeated.items).toHaveLength(1);
  /* The second arrival is dropped at the TOOL_RESULT checkpoint and leaves no event of its own (agent-gateway.ts onToolCall): one announcement, one result, one proposal. The dispatched call is announced, so the refused ones' silence above means something. */
  const repeatedEvents = await activity(context, sessionId);
  const proposed = (type: string) => repeatedEvents.filter((event) => event.type === type && event.payload.name === "draft.propose_change" && (type === "tool.call.requested" || event.payload.outcome === "SUCCEEDED"));
  expect(proposed("tool.call.requested"), "announced once").toHaveLength(1);
  expect(proposed("tool.call.completed"), "answered once").toHaveLength(1);
  expect(new Set([...proposed("tool.call.requested"), ...proposed("tool.call.completed")].map((event) => event.payload.tool_call_id)).size).toBe(1);
  assertions.push(`scenario:err_repeated_ids on 03 (${sessionId}, setup: draft ${made.draft_id} through the API): the same side-effect call id twice in one step → ${repeated.items.length} proposal, 1 tool.call.requested and 1 SUCCEEDED tool.call.completed for draft.propose_change, one id; the second arrival writes no event (the id arriving twice is the adapter scenario's script, in process in ai-native tests); calls ${toolCalls(repeatedEvents).join("; ")}`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  expect((await getJson(context, `${API}/drafts/${made.draft_id}/proposals`)).items).toHaveLength(1);

  writeReceipt({
    test_id: "QE-P19B-gateway-errors",
    mapped_requirement_ids: ["QF-GW-37", "QE-T057"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: [`GET ${API}/sessions/{id}/activity of each session`, `GET ${API}/drafts/{id}/proposals after page.reload()`, "read-only SQL: the status of the refused attempt in ai_native.turn_attempts"],
    expected_source_refs: ["gateway failure codes in tool.call.completed events", "AGENT_ACTION_QUALIFICATION.md §3 group 13", "provider/conformance/scenarios.ts S06_TOOL_REFUSED"],
    limitation: "a tool whose feature flag is off (DENIED TOOL_NOT_ENABLED) needs a flag change, which this pass may not make: every tool flag is on on this cell",
  });
  await context.close();
});
