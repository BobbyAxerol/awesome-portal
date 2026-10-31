/**
 * QF-GW-38 · the provider test adapter boundary, scenario by scenario against the kit's list (A2 §12.1; S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * The kit names 18 ids (S01…S15, O1…O3, `provider/conformance/scenarios.ts`, run in process by the smoke CLI). The adapter bound on the cell has its own library (`provider-test-adapter/scenarios.ts`). This spec reads both
 * files, proves the list it compares is the real one, and for each kit id says: DRIVEN here (composer on the cell, server events compared), or MISSING with what the cell's adapter does not offer. A count proves nothing: the
 * receipt carries one line per id, and the row keeps its gaps. S09 after-tool, S13 compaction, S14, O1 and part of S15 are the known gaps, each asserted against the library.
 *
 * Setup through the API (not under test): the draft and its pin, BUILD mode, the run pin.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const KIT = readFileSync(join(REPO, "apps", "control-api", "src", "ai-native", "provider", "conformance", "scenarios.ts"), "utf8");
const LIBRARY = readFileSync(join(REPO, "apps", "control-api", "src", "ai-native", "provider-test-adapter", "scenarios.ts"), "utf8");
const KIT_IDS = [...KIT.matchAll(/\bid: "((?:S\d\d|O\d)_[A-Z0-9_]+)"/g)].map((match) => match[1]!);
const OFFERED = new Set([...LIBRARY.matchAll(/\bname: "([a-z][a-z0-9_]+)", group: "/g)].map((match) => match[1]!));

test.setTimeout(23 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Event = { type: string; sequence: number; turn_id: string | null; task_id: string | null; payload: Record<string, any> };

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
  for (let round = 0; round < 20; round += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    items.push(...(body.items as Event[]));
    if (!body.has_more || body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}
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
const turnEnded = (context: BrowserContext, sessionId: string, count = 1, pattern = /^(turn\.completed|turn\.failed|turn\.cancelled|interaction\.requested)$/) =>
  expect.poll(async () => (await activity(context, sessionId)).filter((event) => pattern.test(event.type) && (event.type !== "turn.completed" || !["AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION"].includes(event.payload.terminal_reason))).length, { timeout: 240_000, intervals: [1_000] }).toBeGreaterThanOrEqual(count);
const idle = (context: BrowserContext, sessionId: string) => expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 240_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
const calls = (events: Event[]) => events.filter((event) => event.type === "tool.call.completed").map((event) => `${event.payload.name} ${event.payload.outcome}${event.payload.failure_code ? ` ${event.payload.failure_code}` : ""}`);
const failed = (events: Event[]) => events.filter((event) => event.type === "turn.failed").at(-1)?.payload ?? null;
const textOf = (events: Event[]) => events.filter((event) => event.type === "text.delta").map((event) => event.payload.text as string).join("");

test("QE-P20B-kit-map: each of the kit's 18 scenario ids is driven on the cell through the composer or named as missing from the adapter the cell offers, one line per id", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const agentTurns = page.locator("[data-turn][data-role='AGENT']");
  const lines = new Map<string, string>();
  const missing = new Map<string, string>();
  const driven = (id: string, text: string) => { lines.set(id, `DRIVEN: ${text}`); };
  const gap = (id: string, text: string) => { missing.set(id, text); };
  const offered = (name: string) => expect(OFFERED.has(name), `${name} is in the cell adapter's library`).toBe(true);

  /* The two lists are the real ones. */
  const expectedIds = [...Array.from({ length: 15 }, (_, index) => `S${String(index + 1).padStart(2, "0")}`), "O1", "O2", "O3"];
  expect(KIT_IDS.map((id) => id.split("_")[0])).toEqual(expectedIds);
  expect(OFFERED.size).toBeGreaterThan(30);
  assertions.push(`the kit file names ${KIT_IDS.length} ids: ${KIT_IDS.join(", ")}; the cell adapter's library offers ${OFFERED.size} scenarios: ${[...OFFERED].join(", ")}`);

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=5`);
  const runId = (library.items as { run_id: string }[])[0]!.run_id;

  const id = (prefix: string) => KIT_IDS.find((item) => item.startsWith(`${prefix}_`))!;

  /* S01 text streaming. */
  offered("general");
  const s01 = await open(page, "scenario:general");
  await turnEnded(context, s01);
  const s01Events = await activity(context, s01);
  const full = "I can discuss this without reading any data. Nothing is pinned for me to read, so I did not retrieve anything.";
  expect(textOf(s01Events)).toContain(full);
  await expect(agentTurns.last()).toContainText(full, { timeout: 60_000 });
  expect(s01Events.some((event) => event.type === "turn.completed" && event.payload.terminal_reason === "END_TURN")).toBe(true);
  driven(id("S01"), `general in ${s01}: the stored text (the activity read stores ${s01Events.filter((event) => event.type === "text.delta").length} text.delta row for the three scripted chunks) = the text on screen, END_TURN`);

  /* S02 evidence read, a real Hub read on the cell. */
  offered("read_evidence");
  const s02 = await open(page, `QE-P20B ${NONCE}: evidence.`);
  await idle(context, s02);
  const pinRefs = async (sessionId: string, refs: Ref[]) => {
    const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: refs } });
    expect(response.status(), await response.text()).toBeLessThan(300);
  };
  await pinRefs(s02, [{ ref_kind: "RUN", ref: runId }]);
  await page.reload();
  await expect(sendButton(page)).toBeEnabled({ timeout: 60_000 });
  await composer(page).fill("scenario:read_evidence");
  await sendButton(page).click();
  await turnEnded(context, s02, 2);
  const s02Events = await activity(context, s02);
  expect(calls(s02Events)).toContain("research.read_evidence SUCCEEDED");
  const evidenceCard = s02Events.find((event) => event.type === "tool.call.completed" && event.payload.name === "research.read_evidence")!.payload.card as { source_kind?: string } | undefined;
  expect(evidenceCard?.source_kind).toBe("REAL");
  driven(id("S02"), `read_evidence in ${s02} on ${runId}: research.read_evidence SUCCEEDED, card source REAL (the smoke CLI's S02 was fixture; here the Hub is real)`);

  /* S03 question, reply, continuation. */
  offered("question");
  const s03 = await open(page, "scenario:question");
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  await card.getByRole("radio", { name: "In-sample" }).check();
  await card.getByRole("button", { name: "Send answer" }).click();
  await expect(page.locator("main")).toContainText("You answered is; an answer is context only, nothing was approved or run.", { timeout: 120_000 });
  await idle(context, s03);
  const approvalsAfter = (await snapshotOf(context, s03)).axes.approval;
  expect(JSON.stringify(approvalsAfter ?? null)).not.toContain("VALID");
  driven(id("S03"), `question in ${s03}: the card drawn, Send answer continues the turn, the closing text says context only; the snapshot's approval axis holds no VALID approval`);

  /* A draft for the source scenarios (setup). */
  const s04 = await open(page, `QE-P20B ${NONCE}: a draft.`);
  await idle(context, s04);
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: s04, idempotency_key: `p20b-kit-draft-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  await pinRefs(s04, [{ ref_kind: "DRAFT", ref: draftId }]);
  const built = await context.request.patch(`${API}/sessions/${s04}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, s04)).context.revision, mode: "BUILD" } });
  expect(built.status(), await built.text()).toBeLessThan(300);
  const ended = async () => (await activity(context, s04)).filter((event) => /^(turn\.completed|turn\.failed|turn\.cancelled|interaction\.requested)$/.test(event.type) && !["AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION"].includes(event.payload.terminal_reason)).length;
  const sendOn = async (path: string, text: string) => {
    const before = await ended();
    await page.goto(`${ROOT}/${path}/${s04}`);
    await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
    await composer(page).fill(text);
    await sendButton(page).click();
    await expect.poll(ended, { timeout: 240_000, intervals: [1_000] }).toBeGreaterThan(before);
    await idle(context, s04);
  };
  const proposals = async () => (await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[];

  /* S04 source proposal, stored, never applied. */
  offered("authoring_propose");
  const headBefore = (await getJson(context, `${API}/drafts/${draftId}`)).head.revision_id as string;
  await sendOn("refine", "scenario:authoring_propose");
  expect((await proposals()).length).toBe(1);
  expect((await getJson(context, `${API}/drafts/${draftId}`)).head.revision_id, "never applied").toBe(headBefore);
  driven(id("S04"), `authoring_propose on 03 of ${s04}: one proposal stored ${(await proposals())[0]!.state}, head unchanged ${headBefore}`);

  /* O3 retry never reruns; O2's receipt half: the TOOL_RESULT is stored and the next step reads it. */
  offered("once_then_fail");
  const proposalsBefore = (await proposals()).length;
  const eventsBefore = (await activity(context, s04)).length;
  await page.goto(`${ROOT}/refine/${s04}`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill("scenario:once_then_fail");
  await sendButton(page).click();
  await expect.poll(async () => (await activity(context, s04)).slice(eventsBefore).some((event) => event.type === "turn.failed"), { timeout: 120_000 }).toBe(true);
  await expect.poll(async () => (await snapshotOf(context, s04)).axes.task, { timeout: 120_000 }).toMatch(/^(FAILED|WAITING_INPUT)$/);
  const midProposals = (await proposals()).length;
  expect(midProposals).toBe(proposalsBefore + 1);
  /* 03 draws no recover card (see DEFECTS.md); the session's 01 view does, as in QE-J10. */
  await page.goto(`${ROOT}/s/${s04}`);
  await expect(page.locator("[data-recover='failed']").or(page.locator("[data-recover-retry-owner]")).first()).toBeVisible({ timeout: 60_000 });
  const retried = page.waitForResponse((r) => r.request().method() === "POST" && /\/turns\/[^/]+\/retry$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Retry turn" }).first().click();
  expect((await retried).status()).toBeLessThan(300);
  await expect(page.locator("main")).toContainText("Retried; the proposal exists once.", { timeout: 120_000 });
  await idle(context, s04);
  expect((await proposals()).length, "the retry reused the receipt").toBe(midProposals);
  driven(id("O3"), `once_then_fail sent on 03 of ${s04}: the model fails after the committed proposal; the person's Retry turn on the session's 01 view closes with the same ${midProposals - proposalsBefore} new proposal, no second one`);
  const resultRows = Number(await psql(`SELECT count(*) FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${s04}' AND c.kind = 'TOOL_RESULT'`));
  expect(resultRows).toBeGreaterThan(0);
  driven(id("O2"), `receipt half only: ${resultRows} TOOL_RESULT checkpoints stored for ${s04}, read back after the turns; the order (binding live at start, TOOL_REQUEST before the tool, TOOL_RESULT before submit) needs the kit's onStart / onSubmitTools hooks, which the cell adapter has no way to expose`);

  /* S05 experiment proposal waits for approval. */
  offered("experiment_prepare");
  await sendOn("verify", "scenario:experiment_prepare");
  const s05Calls = calls(await activity(context, s04));
  const approveLine = s05Calls.find((line) => line.startsWith("experiments.approve "));
  expect(approveLine ?? "", "the model's approve request is refused").toMatch(/DENIED|FAILED/);
  expect(s05Calls.some((line) => line.startsWith("experiments.prepare "))).toBe(true);
  driven(id("S05"), `experiment_prepare on 04 of ${s04}: ${s05Calls.filter((line) => /^experiments\./.test(line)).join("; ")}; the plan waits for the person, the model's approve is refused`);

  /* S06 tool refused, the model continues. */
  offered("err_unknown_tool");
  const s06 = await open(page, "scenario:err_unknown_tool");
  await turnEnded(context, s06);
  expect(calls(await activity(context, s06))).toEqual(["research.delete_all_runs DENIED TOOL_NOT_IN_CATALOG"]);
  await expect(agentTurns.last()).toContainText("That tool does not exist for me.", { timeout: 60_000 });
  driven(id("S06"), `err_unknown_tool in ${s06}: DENIED TOOL_NOT_IN_CATALOG, the turn goes on and closes`);

  /* S07 bad schema: arguments and an event. */
  offered("err_bad_args"); offered("err_schema_broken");
  const s07a = await open(page, "scenario:err_bad_args");
  await turnEnded(context, s07a);
  expect(calls(await activity(context, s07a))).toEqual(["research.read_session_context FAILED TOOL_ARGUMENTS_INVALID"]);
  const s07b = await open(page, "scenario:err_schema_broken");
  await turnEnded(context, s07b);
  expect(failed(await activity(context, s07b))?.code).toBe("CAPABILITY_UNSUPPORTED");
  driven(id("S07"), `err_bad_args in ${s07a}: FAILED TOOL_ARGUMENTS_INVALID; err_schema_broken in ${s07b}: turn.failed CAPABILITY_UNSUPPORTED`);

  /* S08 repeated event (the repeated tool id is QE-P19B-gateway-errors; it needs BUILD and a draft, and is run there). */
  offered("err_repeated_event"); offered("err_repeated_ids");
  const s08 = await open(page, "scenario:err_repeated_event");
  await turnEnded(context, s08);
  expect(failed(await activity(context, s08))?.code).toBe("TIMEOUT");
  driven(id("S08"), `err_repeated_event in ${s08}: turn.failed TIMEOUT, never read as completed; the repeated tool id (err_repeated_ids) is in QE-P19B-gateway-errors: one proposal`);

  /* S09: the cut. */
  offered("err_stream_broken");
  const s09 = await open(page, "scenario:err_stream_broken");
  await turnEnded(context, s09);
  const s09Failure = failed(await activity(context, s09));
  expect(s09Failure?.code).toBe("TIMEOUT");
  driven(id("S09"), `only a cut with no tool: err_stream_broken in ${s09}, turn.failed TIMEOUT after the resume bound`);
  expect([...OFFERED].filter((name) => /cut/.test(name)), "no scenario resumes after a cut around a tool").toEqual([]);
  expect(/\{ cut: \{ replay: [1-9]/.test(LIBRARY), "no library scenario replays an event after a cut").toBe(false);
  gap(id("S09"), "a cut with a replay, before and after a tool call (the kit's `{ cut: { replay: 1 } }` around draft.propose_change, one resume, the tool ran once): the library's only cut is err_stream_broken, replay 0, no tool");

  /* S10 stop. */
  offered("long_stream");
  const s10 = await open(page, "scenario:long_stream");
  await expect(agentTurns.last()).toContainText("Working on a long answer", { timeout: 120_000 });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeEnabled({ timeout: 60_000 });
  await stop.click();
  await expect.poll(async () => (await snapshotOf(context, s10)).axes.task, { timeout: 120_000 }).toBe("STOPPED");
  driven(id("S10"), `long_stream in ${s10}: the person's Stop ends the hanging turn, task ${(await snapshotOf(context, s10)).axes.task}; no run involved (QE-P19C-dock-run-stop proves a run survives Stop)`);

  /* S11 provider unavailable, then a retry. */
  offered("err_provider_unavailable");
  const s11 = await open(page, "scenario:err_provider_unavailable");
  await turnEnded(context, s11);
  expect(failed(await activity(context, s11))?.code).toBe("PROVIDER_UNAVAILABLE");
  await page.reload();
  const retryOutage = page.getByRole("button", { name: /^Retry/ }).first();
  await expect(retryOutage).toBeEnabled({ timeout: 60_000 });
  await retryOutage.click();
  await expect(agentTurns.last()).toContainText("Back again; nothing was lost.", { timeout: 120_000 });
  driven(id("S11"), `err_provider_unavailable in ${s11}: PROVIDER_UNAVAILABLE, the person's Retry completes with the second attempt's text`);

  /* S12 usage partial and cumulative. */
  offered("usage_cumulative"); offered("usage_revisioned");
  for (const entry of [{ name: "usage_cumulative", input: 300, output: 20 }, { name: "usage_revisioned", input: 150, output: 12 }]) {
    const sessionId = await open(page, `scenario:${entry.name}`);
    await turnEnded(context, sessionId);
    await expect.poll(async () => ((await getJson(context, `${API}/sessions/${sessionId}/usage`)).tasks as { counters: Record<string, number | null> }[]).at(-1)?.counters.ordinary_input_tokens ?? null, { timeout: 60_000 }).toBe(entry.input);
  }
  driven(id("S12"), "usage_cumulative 300 and usage_revisioned 150 ordinary input tokens in GET usage: the partial snapshot does not double the total");

  /* S13 compaction and review requests. */
  offered("review_submit");
  expect([...OFFERED].filter((name) => /compact/.test(name)), "no compaction scenario").toEqual([]);
  const s13 = await open(page, `QE-P20B ${NONCE}: review refused outside a review task.`);
  await idle(context, s13);
  await composer(page).fill("scenario:review_submit alpha=delta-rsi-polynomial-alpha");
  await sendButton(page).click();
  await turnEnded(context, s13, 2);
  const s13Calls = calls(await activity(context, s13));
  expect(s13Calls).toEqual(["reviews.submit DENIED TOOL_NOT_IN_TASK_KIND"]);
  driven(id("S13"), `review half: reviews.submit outside a review task in ${s13} → DENIED TOOL_NOT_IN_TASK_KIND; the positive review through the same port is QE-P20B-readout-review and QE-J05 (READY on a real run)`);
  gap(id("S13"), "a compaction request: no scenario in the library; compaction happens in the consumer on long history (QE-P16 reads one COMPACTION checkpoint) and the adapter has no scenario that asserts the pull carries it as a block");

  /* S14 revoked. */
  offered("revoke_before_side_effect");
  expect(/AUTH_REVOKED/.test(LIBRARY), "no scenario ends a turn AUTH_REVOKED").toBe(false);
  lines.set(id("S14"), "NOT DRIVEN on the cell");
  gap(id("S14"), "`revoke_before_side_effect` emits a `revoke` marker, a world action of the test: on the cell no onMarker is bound (scripted-adapter.ts:321), so nothing revokes, and this pass may not change a membership; and no scenario sends AUTH_REVOKED / RECONNECT_CONNECTION, so that half is not offered at all");

  /* S15 late events and a late answer. */
  offered("late_events");
  const s15 = await open(page, "scenario:late_events");
  await turnEnded(context, s15);
  const s15Events = await activity(context, s15);
  await expect(agentTurns.last()).toContainText("Done.", { timeout: 60_000 });
  expect(textOf(s15Events)).not.toContain(" late");
  expect(calls(s15Events)).toEqual([]);
  /* The late answer: an answer after Stop is refused. */
  offered("question");
  const s15b = await open(page, "scenario:question");
  const lateCard = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(lateCard).toContainText("Which window should I read first?", { timeout: 120_000 });
  const stopAsk = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stopAsk).toBeEnabled({ timeout: 60_000 });
  const asked = (await activity(context, s15b)).filter((event) => event.type === "interaction.requested").at(-1)!;
  await stopAsk.click();
  await expect.poll(async () => (await snapshotOf(context, s15b)).axes.task, { timeout: 60_000 }).toBe("STOPPED");
  const interaction = (asked.payload.interaction_id ?? asked.payload.interaction?.interaction_id) as string;
  const late = await context.request.post(`${API}/interactions/${interaction}/reply`, { headers: await headers(context), data: { revision: 1, answers: [{ question_id: "window", option_ids: ["is"], free_text: null }], skipped: false, idempotency_key: `p20b-kit-late-${NONCE}` } });
  const lateBody = await late.json();
  expect(late.status(), JSON.stringify(lateBody).slice(0, 300)).toBeGreaterThanOrEqual(400);
  expect(lateBody.error?.code).toBe("AI_NATIVE_INTERACTION_SUPERSEDED");
  driven(id("S15"), `late_events in ${s15}: the late text and the late tool call never reach the session; question then Stop in ${s15b}: an answer after Stop (API, the card is gone from the screen) → ${late.status()} ${lateBody.error.code}`);

  /* O1 one orchestrator. */
  expect(KIT.includes("SDK_LOOP_WITH_GATEWAY_CALLBACK"), "the kit forces this mode with a capabilities hook").toBe(true);
  expect(LIBRARY.includes("SDK_LOOP_WITH_GATEWAY_CALLBACK"), "the cell library cannot").toBe(false);
  lines.set(id("O1"), "NOT DRIVEN on the cell");
  gap(id("O1"), "a bridge declaring its own SDK loop: the kit sets it through the adapter's `capabilities` test hook; a scenario cannot, the capability document is fixed for the bound adapter, so PROVIDER_CONTRACT_INCOMPATIBLE is never reached on the cell");

  /* The order half of O2. */
  gap(id("O2"), "the order proofs: binding live at startTurn, TOOL_REQUEST checkpoint before the tool runs, TOOL_RESULT before submit: the kit reads them from onStart / onSubmitTools hooks; the cell adapter offers no such read, only the stored rows afterwards");

  /* One line per id, nothing skipped. */
  for (const kitId of KIT_IDS) {
    const stated = lines.get(kitId);
    expect(stated, `${kitId} has a line`).toBeTruthy();
    assertions.push(`${kitId}: ${stated}${missing.has(kitId) ? ` · MISSING: ${missing.get(kitId)}` : ""}`);
  }
  const fully = KIT_IDS.filter((kitId) => lines.get(kitId)!.startsWith("DRIVEN") && !missing.has(kitId));
  const open_ = KIT_IDS.filter((kitId) => missing.has(kitId));
  expect(fully.length + open_.length).toBe(KIT_IDS.length);
  expect(open_.length, "the row is not closed by this receipt").toBeGreaterThan(0);
  assertions.push(`map: fully driven on the cell ${fully.map((kitId) => kitId.split("_")[0]).join(" ")}; with a gap ${open_.map((kitId) => kitId.split("_")[0]).join(" ")}`);

  await page.goto(`${ROOT}/s/${s01}`);
  await expect(agentTurns.last()).toContainText(full, { timeout: 60_000 });
  persistence.push(`a fresh load of ${s01} reads the same text; each DRIVEN line reads GET /sessions/{id}/activity, the server's stored events`);

  writeReceipt({
    test_id: "QE-P20B-kit-map", mapped_requirement_ids: ["QF-GW-38", "QE-T049", "QE-T050", "QE-T060"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId], persistence_assertion_refs: persistence,
    expected_source_refs: ["provider/conformance/scenarios.ts (the kit's ids)", "provider-test-adapter/scenarios.ts (the library the cell offers)", `GET ${API}/sessions/{id}/activity`, `GET ${API}/sessions/{id}/usage`, `GET ${API}/drafts/{id}/proposals`, "read-only SQL: ai_native.checkpoints (the QE-P19B read)"],
    limitation: `only the scripted adapter is exercised; a native provider stays NOT_RUN. The kit's list is not closed on the cell: ${[...missing.keys()].map((kitId) => kitId.split("_")[0]).join(", ")} keep a named gap (lines above); the smoke CLI covers them in process, not on the cell. Setup through the API: the draft, its pin, BUILD mode, the run pin; the late answer of S15 is an API post because the card is gone`,
  });
  await context.close();
});
