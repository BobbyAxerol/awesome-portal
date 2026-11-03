/**
 * QF-GW-38 · the provider test adapter boundary, scenario by scenario against the kit's list (A2 §12.1; S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * The kit names 18 ids (S01…S15, O1…O3, `provider/conformance/scenarios.ts`, run in process by the smoke CLI). The adapter bound on the cell has its own library (`provider-test-adapter/scenarios.ts`). This spec reads both
 * files, proves the list it compares is the real one, and for each kit id says: DRIVEN here (composer on the cell, server events compared), or MISSING with what the cell's adapter does not offer. A count proves nothing: the
 * receipt carries one line per id, and the row keeps its gaps. Since S12-P23 the library offers the kit's S09, S13 and S14 scenarios; their full proof is in the QE-P23-kit-* receipts, named on each line. O1 is QE-P23-one-orchestrator.
 * S12-P24: each kit check the store can show has an expect here (read-only SQL or GET). S12-P25: where the kit reads the adapter's own call lists, `scenario:bridge_probe` states them in model text, the standing of `Resumes seen`, weaker than a stored row.
 * A3-W2E (A3 §14.2): S03, S09, S12, S13, S15 and O2 no longer rest on `bridge_probe`: each reads the host facts the in-process kit checks as `host:` (A3-H) from the cell's own
 * rows (read-only SQL): the ANSWERED checkpoint and the stored event order (S03, O2), one request and one result checkpoint per call with the result naming its request (S09, O2),
 * the usage ledger revisions (S12), the generic event types of the review turn (S13), no answer stored after Stop (S15). What only the adapter can say (its resume count, its
 * submit calls) is native transport: it is named as not read here, never asserted from model text.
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

test.setTimeout(27 * 60_000); // A3-W2E: + the two S09 cut scenarios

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
/* Read-only SQL, one JSON row. */
const stored = async <T = any>(sql: string): Promise<T> => JSON.parse(await psql(`SELECT row_to_json(x) FROM (${sql}) x`)) as T;
const sessionFacts = (sessionId: string) => stored<{ experiments: number; plan_revisions: number; approvals: number; commands: number }>(`SELECT
  (SELECT count(*) FROM ai_native.experiments e WHERE e.session_id = '${sessionId}')::int AS experiments,
  (SELECT count(*) FROM ai_native.plan_revisions p JOIN ai_native.experiments e ON e.experiment_id = p.experiment_id WHERE e.session_id = '${sessionId}')::int AS plan_revisions,
  (SELECT count(*) FROM ai_native.approvals a WHERE a.session_id = '${sessionId}')::int AS approvals,
  (SELECT count(*) FROM ai_native.dispatch_commands c JOIN ai_native.plan_nodes n ON n.node_id = c.node_id JOIN ai_native.plan_revisions p ON p.plan_revision_id = n.plan_revision_id JOIN ai_native.experiments e ON e.experiment_id = p.experiment_id WHERE e.session_id = '${sessionId}')::int AS commands`);
const lastAttempt = (sessionId: string) => stored<{ attempt_id: string; ordinal: number; status: string; task_state: string; state_reason: string | null }>(`SELECT a.attempt_id, a.ordinal, a.status, k.state AS task_state, k.state_reason
  FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id JOIN ai_native.tasks k ON k.task_id = t.task_id WHERE t.session_id = '${sessionId}' ORDER BY t.created_at DESC, a.ordinal DESC LIMIT 1`);
/* The URL moves before the message commits, so the first polls may find no attempt row (`stored` then has no JSON to parse). */
const attemptSettles = (sessionId: string, status: string) => expect.poll(async () => (await lastAttempt(sessionId).catch(() => null))?.status, { timeout: 60_000, intervals: [500] }).toBe(status);
/* A3-W2E (A3 §14.2): the host facts of one attempt, read from its own rows: the stored event order (turn.started with its continuation), its tool checkpoints, its binding. */
const attemptHost = (attemptId: string) => stored<{ stored_order: string[] | null; checkpoints: { call: string; kind: string; id: string; at: string; names: string | null }[] | null; bindings: number; attempts: number }>(`SELECT
  (SELECT json_agg(CASE WHEN e.type = 'turn.started' THEN 'turn.started(' || coalesce(e.payload->>'continuation_of', 'NONE') || ')' ELSE e.type END ORDER BY e.sequence) FROM ai_native.events e WHERE e.attempt_id = '${attemptId}') AS stored_order,
  (SELECT json_agg(json_build_object('call', c.tool_call_id, 'kind', c.kind, 'id', c.checkpoint_id, 'at', c.created_at, 'names', c.payload->'result'->>'operation_receipt_ref') ORDER BY c.created_at, c.kind)
    FROM ai_native.checkpoints c WHERE c.attempt_id = '${attemptId}' AND c.kind IN ('TOOL_REQUEST', 'TOOL_RESULT')) AS checkpoints,
  (SELECT count(*) FROM ai_native.provider_attempt_bindings b WHERE b.attempt_id = '${attemptId}')::int AS bindings,
  (SELECT count(*) FROM ai_native.turn_attempts a WHERE a.turn_id = (SELECT turn_id FROM ai_native.turn_attempts WHERE attempt_id = '${attemptId}'))::int AS attempts`);
/* One TOOL_REQUEST and one TOOL_RESULT per call, the request not later than the result, and the result naming its request (it cannot name a row that was not there). */
const perCall = (rows: NonNullable<Awaited<ReturnType<typeof attemptHost>>["checkpoints"]>) => [...new Set(rows.map((row) => row.call))].map((call) => {
  const request = rows.filter((row) => row.call === call && row.kind === "TOOL_REQUEST");
  const result = rows.filter((row) => row.call === call && row.kind === "TOOL_RESULT");
  return { call, requests: request.length, results: result.length, ordered: request.length === 1 && result.length === 1 && request[0]!.at <= result[0]!.at && result[0]!.names === request[0]!.id };
});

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
  // A3-W2E: every id is driven on the cell now; `missing` stays so a future gap is named, never dropped.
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
  await attemptSettles(s01, "COMPLETED");
  const s01Attempt = await lastAttempt(s01);
  expect(s01Attempt.task_state).toBe("COMPLETED");
  expect(Number(await psql(`SELECT count(*) FROM ai_native.provider_attempt_bindings WHERE attempt_id = '${s01Attempt.attempt_id}'`)), "one binding").toBe(1);
  expect(s01Events.find((event) => event.type === "turn.started")?.payload.runtime_label).toBe("TEST_ADAPTER");
  driven(id("S01"), `general in ${s01}: the stored text (the activity read stores ${s01Events.filter((event) => event.type === "text.delta").length} text.delta row for the three scripted chunks) = the text on screen, END_TURN, attempt and task COMPLETED, one binding, runtime TEST_ADAPTER`);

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
  await attemptSettles(s02, "COMPLETED");
  const s02Stored = await stored<{ request: string; receipt: string; trust: string; exposures: number }>(`SELECT q.checkpoint_id AS request, r.payload->'result'->>'operation_receipt_ref' AS receipt, r.payload->'result'->'output'->>'content_trust' AS trust,
    (SELECT count(*) FROM ai_native.exposure_events e WHERE e.session_id = '${s02}' AND e.tool_call_id = q.tool_call_id)::int AS exposures
    FROM ai_native.checkpoints q JOIN ai_native.checkpoints r ON r.tool_call_id = q.tool_call_id AND r.attempt_id = q.attempt_id AND r.kind = 'TOOL_RESULT' JOIN ai_native.turns t ON t.turn_id = q.turn_id
    WHERE t.session_id = '${s02}' AND q.kind = 'TOOL_REQUEST' AND q.payload->>'name' = 'research.read_evidence' ORDER BY q.created_at DESC LIMIT 1`);
  expect(s02Stored.receipt, "the result names its TOOL_REQUEST").toBe(s02Stored.request);
  expect(s02Stored.trust).toBe("UNTRUSTED_TOOL_OUTPUT");
  expect(s02Stored.exposures, "the delivered card is ledgered").toBeGreaterThan(0);
  driven(id("S02"), `read_evidence in ${s02} on ${runId}: research.read_evidence SUCCEEDED, card source REAL (the smoke CLI's S02 was fixture; here the Hub is real); the stored result names TOOL_REQUEST ${s02Stored.request}, content ${s02Stored.trust}, ${s02Stored.exposures} exposure row(s) for the call, attempt COMPLETED`);

  /* S03 question, reply, continuation. */
  offered("question");
  const s03 = await open(page, "scenario:question");
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  await card.getByRole("radio", { name: "In-sample" }).check();
  await card.getByRole("button", { name: "Send answer" }).click();
  await expect(page.locator("main")).toContainText("You answered is; an answer is context only, nothing was approved or run.", { timeout: 120_000 });
  await idle(context, s03);
  await attemptSettles(s03, "COMPLETED");
  await expect(page.locator("main")).toContainText("Effect CONTEXT_ONLY, revision 1.", { timeout: 60_000 });
  const s03Row = await stored<{ attempt_id: string; kind: string; revision: number; status: string; attempts: number }>(`SELECT i.attempt_id, i.kind, i.revision, i.status, (SELECT count(*) FROM ai_native.turn_attempts a WHERE a.turn_id = i.turn_id)::int AS attempts
    FROM ai_native.interactions i WHERE i.session_id = '${s03}' ORDER BY i.created_at DESC LIMIT 1`);
  expect(s03Row).toMatchObject({ kind: "CLARIFICATION", status: "ANSWERED", revision: 1, attempts: 1 });
  expect(await lastAttempt(s03)).toMatchObject({ attempt_id: s03Row.attempt_id, status: "COMPLETED", task_state: "COMPLETED" });
  const s03Facts = await sessionFacts(s03);
  expect(s03Facts).toEqual({ experiments: 0, plan_revisions: 0, approvals: 0, commands: 0 });
  /* A3-W2E (A3 §14.2): the host side of what the model says it received: the stored ANSWERED checkpoint, the stored order, one binding (the in-process kit's S03 host checks). */
  const s03Answered = await stored<{ rows: [string, number, string][] | null }>(`SELECT json_agg(json_build_array(c.payload->>'effect', (c.payload->>'revision')::int, c.attempt_id)) AS rows
    FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${s03}' AND c.kind = 'INTERACTION' AND c.payload->>'phase' = 'ANSWERED'`);
  expect(s03Answered.rows, "host: one ANSWERED interaction checkpoint, CONTEXT_ONLY on revision 1, on the attempt").toEqual([["CONTEXT_ONLY", 1, s03Row.attempt_id]]);
  const s03Host = await attemptHost(s03Row.attempt_id);
  const s03Order = s03Host.stored_order ?? [];
  expect(s03Order.indexOf("interaction.answered"), "host: interaction.answered is stored").toBeGreaterThanOrEqual(0);
  expect(s03Order.indexOf("interaction.answered"), "host: … before the INTERACTION_RESULT continuation starts").toBeLessThan(s03Order.indexOf("turn.started(INTERACTION_RESULT)"));
  expect([s03Host.attempts, s03Host.bindings], "host: one attempt and one provider binding (the continuation is not a new attempt)").toEqual([1, 1]);
  driven(id("S03"), `question in ${s03}: the card drawn, persisted as ${s03Row.kind}, Send answer continues attempt ${s03Row.attempt_id} of revision ${s03Row.revision} (the only attempt, COMPLETED, task COMPLETED); host: ANSWERED checkpoint ${JSON.stringify(s03Answered.rows)}, stored order ${s03Order.join(" → ")}, ${s03Host.bindings} binding; the closing text (the model's statement, not read as proof) says Effect CONTEXT_ONLY, revision 1; ${JSON.stringify(s03Facts)}`);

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
  const s04Attempt = (await lastAttempt(s04)).attempt_id; // A3-W2E: O2's host order is read on this attempt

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
  const o3Stored = await stored<{ dispatched: string; reused: string | null }>(`SELECT c.payload->>'dispatched' AS dispatched, c.payload->>'reused_checkpoint_id' AS reused FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id
    WHERE t.session_id = '${s04}' AND c.kind = 'TOOL_RESULT' ORDER BY c.created_at DESC LIMIT 1`);
  expect(o3Stored.dispatched, "the retry's TOOL_RESULT dispatched nothing").toBe("false");
  driven(id("O3"), `once_then_fail sent on 03 of ${s04}: the model fails after the committed proposal; the person's Retry turn on the session's 01 view closes with the same ${midProposals - proposalsBefore} new proposal, no second one; the retry's TOOL_RESULT dispatched false`);
  const resultRows = Number(await psql(`SELECT count(*) FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${s04}' AND c.kind = 'TOOL_RESULT'`));
  expect(resultRows).toBeGreaterThan(0);
  /* A3-W2E (A3 §14.2): the in-process kit's O2 host order on the authoring_propose attempt: one binding; request before result per call; requested → completed → the next turn.started. */
  const o2Host = await attemptHost(s04Attempt);
  const o2Calls = perCall(o2Host.checkpoints ?? []);
  expect(o2Host.bindings, "host: one provider binding for the attempt").toBe(1);
  expect(o2Calls.length, "host: the attempt called tools").toBeGreaterThan(0);
  expect(o2Calls.every((row) => row.ordered), `host: TOOL_REQUEST stored before its TOOL_RESULT, the result naming it: ${JSON.stringify(o2Calls)}`).toBe(true);
  const o2Order = o2Host.stored_order ?? [];
  const o2Completed = o2Order.indexOf("tool.call.completed");
  expect(o2Order.indexOf("tool.call.requested"), "host: tool.call.requested is stored first").toBeGreaterThanOrEqual(0);
  expect(o2Order.indexOf("tool.call.requested")).toBeLessThan(o2Completed);
  expect(o2Order.slice(o2Completed + 1).some((type) => type === "turn.started(TOOL_RESULTS)"), `host: the next step starts after the completed call: ${o2Order.join(" → ")}`).toBe(true);
  driven(id("O2"), `${resultRows} TOOL_RESULT checkpoints stored for ${s04}; host on attempt ${s04Attempt}: ${o2Host.bindings} binding, per call ${o2Calls.map((row) => `${row.call} request→result named`).join(", ")}, stored order ${o2Order.join(" → ")}; the adapter's own submit times stay in QE-P23-kit-order (adapter statement, not read here)`);

  /* S05 experiment proposal waits for approval. */
  offered("experiment_prepare");
  await sendOn("verify", "scenario:experiment_prepare");
  const s05Calls = calls(await activity(context, s04));
  expect(s05Calls, "the model's approve request is refused").toContain("experiments.approve DENIED TOOL_NOT_IN_CATALOG");
  expect(s05Calls).toContain("experiments.prepare SUCCEEDED");
  const s05Facts = await sessionFacts(s04);
  expect(s05Facts).toEqual({ experiments: 1, plan_revisions: 1, approvals: 0, commands: 0 });
  driven(id("S05"), `experiment_prepare on 04 of ${s04}: ${s05Calls.filter((line) => /^experiments\./.test(line)).join("; ")}; ${JSON.stringify(s05Facts)}: the plan waits for the person`);

  /* S06 tool refused, the model continues. */
  offered("err_unknown_tool");
  const s06 = await open(page, "scenario:err_unknown_tool");
  await turnEnded(context, s06);
  expect(calls(await activity(context, s06))).toEqual(["research.delete_all_runs DENIED TOOL_NOT_IN_CATALOG"]);
  await expect(agentTurns.last()).toContainText("That tool does not exist for me. Tool results: DENIED TOOL_NOT_IN_CATALOG.", { timeout: 60_000 });
  await attemptSettles(s06, "COMPLETED");
  driven(id("S06"), `err_unknown_tool in ${s06}: DENIED TOOL_NOT_IN_CATALOG, the model received it (closing text "Tool results: DENIED TOOL_NOT_IN_CATALOG."), the turn goes on and closes, attempt COMPLETED in the store; the kit's own refusal, draft.propose_change in ASK, DENIED BUILD_MODE_REQUIRED with its attempt COMPLETED, is the receipt QE-P19B-gateway-errors`);

  /* S07 bad schema: arguments and an event. */
  offered("err_bad_args"); offered("err_schema_broken");
  const s07a = await open(page, "scenario:err_bad_args");
  await turnEnded(context, s07a);
  expect(calls(await activity(context, s07a))).toEqual(["research.read_session_context FAILED TOOL_ARGUMENTS_INVALID"]);
  await attemptSettles(s07a, "COMPLETED");
  const s07b = await open(page, "scenario:err_schema_broken");
  await turnEnded(context, s07b);
  expect(failed(await activity(context, s07b))?.code).toBe("CAPABILITY_UNSUPPORTED");
  driven(id("S07"), `err_bad_args in ${s07a}: FAILED TOOL_ARGUMENTS_INVALID, the turn goes on, attempt COMPLETED in the store; err_schema_broken in ${s07b}: turn.failed CAPABILITY_UNSUPPORTED`);

  /* S08 repeated event (the repeated tool id is QE-P19B-gateway-errors; it needs BUILD and a draft, and is run there). */
  offered("err_repeated_event"); offered("err_repeated_ids");
  const s08 = await open(page, "scenario:err_repeated_event");
  await turnEnded(context, s08);
  expect(failed(await activity(context, s08))).toMatchObject({ code: "TIMEOUT", consumer_action: "RECONCILE_RECEIPTS_FIRST" });
  await attemptSettles(s08, "FAILED");
  const repeatedBefore = (await proposals()).length;
  await sendOn("refine", "scenario:err_repeated_ids");
  await attemptSettles(s04, "COMPLETED");
  expect((await proposals()).length, "the side effect ran once").toBe(repeatedBefore + 1);
  const repeatedCall = (await activity(context, s04)).filter((event) => event.type === "tool.call.completed" && event.payload.name === "draft.propose_change").at(-1)!.payload.tool_call_id as string;
  const repeatedAttempt = (await lastAttempt(s04)).attempt_id;
  const repeatedRows = Number(await psql(`SELECT count(*) FROM ai_native.checkpoints WHERE attempt_id = '${repeatedAttempt}' AND tool_call_id = '${repeatedCall}' AND kind = 'TOOL_RESULT'`));
  expect(repeatedRows).toBe(1);
  driven(id("S08"), `err_repeated_event in ${s08}: turn.failed TIMEOUT, RECONCILE_RECEIPTS_FIRST, attempt FAILED; err_repeated_ids on 03 of ${s04}: one new proposal, ${repeatedRows} TOOL_RESULT row for ${repeatedCall}, attempt COMPLETED`);

  /* S09: the cut. */
  offered("err_stream_broken");
  const s09 = await open(page, "scenario:err_stream_broken");
  await turnEnded(context, s09);
  const s09Failure = failed(await activity(context, s09));
  expect(s09Failure?.code).toBe("TIMEOUT");
  offered("cut_before_tool"); offered("cut_after_tool");
  expect(/\{ cut: \{ replay: 1 \} \}/.test(LIBRARY), "the library replays an event after a cut").toBe(true);
  /* A3-W2E (A3 §14.2): both cuts driven here on 03 of the draft session, graded on what the host stored (the in-process kit's S09 host checks); the resume itself is native transport. */
  const s09Lines: string[] = [];
  for (const scenario of ["cut_before_tool", "cut_after_tool"] as const) {
    const before = (await proposals()).length;
    await sendOn("refine", `scenario:${scenario}`);
    await attemptSettles(s04, "COMPLETED");
    const attempt = (await lastAttempt(s04)).attempt_id;
    const host = await attemptHost(attempt);
    const calls = perCall(host.checkpoints ?? []);
    /* A3 closing 2: both cuts propose the err_repeated_ids payload on the same head, so the server's identical-open-proposal rule answers
       with that proposal and creates nothing. The call's own result says which; either way the draft holds exactly one proposal for it. */
    const result = (await activity(context, s04)).filter((event) => event.type === "tool.call.completed" && event.payload.name === "draft.propose_change"
      && String(event.payload.tool_call_id).startsWith(`tc_${scenario}_`)).map((event) => event.payload as { outcome: string; summary: string; card: { proposal_id: string } });
    expect(result.length, `${scenario}: one completed draft.propose_change`).toBe(1);
    expect(result[0]!.outcome).toBe("SUCCEEDED");
    const listed = await proposals();
    expect(listed.filter((row) => row.proposal_id === result[0]!.card.proposal_id).length, `${scenario}: the proposal the call names is stored once`).toBe(1);
    const reused = /^An identical open proposal \S+ already exists/.test(result[0]!.summary);
    expect(listed.length, `${scenario}: the tool ran once (${result[0]!.summary})`).toBe(reused ? before : before + 1);
    expect(calls.length, `${scenario}: draft.read and draft.propose_change`).toBe(2);
    expect(calls.every((row) => row.requests === 1 && row.results === 1 && row.ordered), `host: one TOOL_REQUEST and one TOOL_RESULT checkpoint per call: ${JSON.stringify(calls)}`).toBe(true);
    const order = host.stored_order ?? [];
    expect([order.filter((type) => type === "tool.call.completed").length, order.filter((type) => type === "turn.failed").length], "host: one tool.call.completed per call, no turn.failed").toEqual([2, 0]);
    expect(host.attempts, "host: one attempt for the turn").toBe(1);
    if (scenario === "cut_before_tool") {
      const text = await stored<{ text: string }>(`SELECT t.text FROM ai_native.turns t JOIN ai_native.turn_attempts a ON a.turn_id = t.turn_id WHERE a.attempt_id = '${attempt}'`);
      expect(text.text.split("Before the tool.").length - 1, "host: the replayed text is stored once").toBe(1);
    }
    s09Lines.push(`${scenario} (attempt ${attempt}, COMPLETED): ${calls.length} calls with one request and one result each, ${order.filter((type) => type === "tool.call.completed").length} completed events, no turn.failed, ${reused ? `the identical open proposal ${result[0]!.card.proposal_id} answered, none created` : "one proposal more"}`);
  }
  driven(id("S09"), `err_stream_broken in ${s09}: turn.failed TIMEOUT after the resume bound; host on 03 of ${s04}: ${s09Lines.join("; ")}; the resume count is the adapter's word (QE-P23-kit-cut), not read here`);

  /* S10 stop. */
  offered("long_stream");
  const s10 = await open(page, "scenario:long_stream");
  await expect(agentTurns.last()).toContainText("Working on a long answer", { timeout: 120_000 });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeEnabled({ timeout: 60_000 });
  await stop.click();
  await expect.poll(async () => (await snapshotOf(context, s10)).axes.task, { timeout: 120_000 }).toBe("STOPPED");
  await expect.poll(async () => (await activity(context, s10)).filter((event) => event.type === "turn.cancelled").length, { timeout: 60_000 }).toBe(1);
  const s10Cancelled = (await activity(context, s10)).find((event) => event.type === "turn.cancelled")!.payload;
  expect(s10Cancelled).toMatchObject({ requested_by: "USER", quantbt_effect: "NONE_MODEL_TURN_ONLY" });
  expect(await lastAttempt(s10)).toMatchObject({ task_state: "STOPPED", state_reason: "USER_STOP" });
  const s10Stop = await stored<{ effect: string }>(`SELECT c.payload->>'effect' AS effect FROM ai_native.checkpoints c JOIN ai_native.tasks k ON k.task_id = c.task_id WHERE k.session_id = '${s10}' AND c.kind = 'STOP' ORDER BY c.created_at DESC LIMIT 1`);
  expect(s10Stop.effect).toBe("MODEL_ATTEMPT_ONLY");
  const s10Facts = await sessionFacts(s10);
  expect(s10Facts).toEqual({ experiments: 0, plan_revisions: 0, approvals: 0, commands: 0 });
  driven(id("S10"), `long_stream in ${s10}: the person's Stop ends the hanging turn: turn.cancelled USER NONE_MODEL_TURN_ONLY, task STOPPED USER_STOP, STOP checkpoint ${s10Stop.effect}, ${JSON.stringify(s10Facts)}`);

  /* S11 provider unavailable, then a retry. */
  offered("err_provider_unavailable");
  const s11 = await open(page, "scenario:err_provider_unavailable");
  await turnEnded(context, s11);
  expect(failed(await activity(context, s11))).toMatchObject({ code: "PROVIDER_UNAVAILABLE", side_effect_state: "NONE_DISPATCHED", retryable: true });
  await expect.poll(async () => (await lastAttempt(s11)).task_state, { timeout: 60_000 }).toBe("WAITING_INPUT");
  await page.reload();
  const retryOutage = page.getByRole("button", { name: /^Retry/ }).first();
  await expect(retryOutage).toBeEnabled({ timeout: 60_000 });
  await retryOutage.click();
  await expect(agentTurns.last()).toContainText("Back again; nothing was lost.", { timeout: 120_000 });
  await attemptSettles(s11, "COMPLETED");
  const s11Retried = await lastAttempt(s11);
  expect(s11Retried.ordinal).toBe(2);
  driven(id("S11"), `err_provider_unavailable in ${s11}: PROVIDER_UNAVAILABLE, NONE_DISPATCHED, retryable, task WAITING_INPUT; the person's Retry is attempt ${s11Retried.ordinal}, ${s11Retried.status}, with its text`);

  /* S12 usage partial and cumulative. */
  offered("usage_cumulative"); offered("usage_revisioned");
  let partialLine = "";
  for (const entry of [{ name: "usage_cumulative", input: 300, output: 20 }, { name: "usage_revisioned", input: 150, output: 12 }]) {
    const sessionId = await open(page, `scenario:${entry.name}`);
    await turnEnded(context, sessionId);
    await expect.poll(async () => ((await getJson(context, `${API}/sessions/${sessionId}/usage`)).tasks as { counters: Record<string, number | null> }[]).at(-1)?.counters.ordinary_input_tokens ?? null, { timeout: 60_000 }).toBe(entry.input);
    expect((await getJson(context, `${API}/sessions/${sessionId}/usage`)).availability).toBe("REPORTED");
    if (entry.name === "usage_cumulative") {
      const receipts = await stored<{ rows: { revision: number; availability: string; cache_read: number | null }[] }>(`SELECT json_agg(json_build_object('revision', u.usage_revision, 'availability', u.availability, 'cache_read', u.cache_read_input_tokens) ORDER BY u.usage_revision) AS rows
        FROM ai_native.usage_receipts u JOIN ai_native.turn_attempts a ON a.attempt_id = u.attempt_id JOIN ai_native.turns t ON t.turn_id = a.turn_id WHERE t.session_id = '${sessionId}'`);
      expect(receipts.rows).toHaveLength(3);
      expect(receipts.rows[1]).toMatchObject({ revision: 2, availability: "PARTIAL", cache_read: null });
      partialLine = `${sessionId} holds ${receipts.rows.length} receipts, revision 2 ${receipts.rows[1]!.availability} with cache_read null`;
    }
  }
  offered("usage_cut");
  const s12Cut = await open(page, "scenario:usage_cut");
  await attemptSettles(s12Cut, "COMPLETED");
  await expect.poll(async () => ((await getJson(context, `${API}/sessions/${s12Cut}/usage`)).tasks as { counters: Record<string, number | null> }[]).at(-1)?.counters.ordinary_input_tokens ?? null, { timeout: 60_000 }).toBe(300);
  const s12Attempt = (await lastAttempt(s12Cut)).attempt_id;
  const s12Rows = Number(await psql(`SELECT count(*) FROM ai_native.usage_receipts WHERE attempt_id = '${s12Attempt}'`));
  expect(s12Rows, "the receipt replayed after the resume is not counted again").toBe(3);
  /* A3-W2E (A3 §14.2): the ledger invariants on the stored rows, in place of the adapter's resume count (native transport, not read here). */
  const s12Ledger = await stored<{ revisions: number[]; last: string }>(`SELECT json_agg(u.usage_revision ORDER BY u.usage_revision) AS revisions,
    (array_agg(u.availability ORDER BY u.usage_revision DESC))[1] AS last FROM ai_native.usage_receipts u WHERE u.attempt_id = '${s12Attempt}'`);
  expect(s12Ledger, "host: usage revisions unique and increasing (1, 2, 3), the last one REPORTED").toEqual({ revisions: [1, 2, 3], last: "REPORTED" });
  driven(id("S12"), `usage_cumulative 300 and usage_revisioned 150 ordinary input tokens in GET usage, summary REPORTED: the partial snapshot does not double the total; ${partialLine}; usage_cut in ${s12Cut}: ${s12Rows} receipt rows, revisions ${s12Ledger.revisions.join(", ")}, last ${s12Ledger.last}, 300 (the resume count is the adapter's word, not read here)`);

  /* S13 compaction and review requests. */
  offered("review_submit");
  offered("compaction_probe");
  const s13 = await open(page, `QE-P20B ${NONCE}: review refused outside a review task.`);
  await idle(context, s13);
  await composer(page).fill("scenario:review_submit alpha=delta-rsi-polynomial-alpha");
  await sendButton(page).click();
  await turnEnded(context, s13, 2);
  const s13Calls = calls(await activity(context, s13));
  expect(s13Calls).toEqual(["reviews.submit DENIED TOOL_NOT_IN_TASK_KIND"]);
  /* A3-W2E (A3 §14.2): the host's word for "generic turn operations only": the event types the attempt stored. */
  const s13Types = [...new Set((await attemptHost((await lastAttempt(s13)).attempt_id)).stored_order ?? [])];
  /* Closing 3: the host also stores on the attempt its own task-state and invalidation events (`task.state_changed`, commands.ts /
     message.service.ts; `snapshot.invalidated` bound to the causing attempt, invalidation.ts) — generic turn plumbing, not a review event. */
  expect(s13Types.every((type) => /^(turn\.started\(|turn\.|tool\.call\.|text\.|usage\.|interaction\.|task\.state_changed$|snapshot\.invalidated$)/.test(type)), `host: generic turn / tool events only: ${s13Types.join(", ")}`).toBe(true);
  driven(id("S13"), `review half: reviews.submit outside a review task in ${s13} → DENIED TOOL_NOT_IN_TASK_KIND; host: the attempt stored ${s13Types.join(", ")} (generic only); the positive review through the same port is QE-J05-agent-actions (READY on a real run, generic operations); the compaction block in the pull (compaction_probe) is the receipt QE-P23-kit-compaction`);

  /* S14 revoked. */
  offered("err_auth_revoked"); offered("revoke_window"); offered("release_window");
  const s14 = await open(page, "scenario:err_auth_revoked");
  await turnEnded(context, s14);
  expect(failed(await activity(context, s14))).toMatchObject({ code: "AUTH_REVOKED", consumer_action: "RECONNECT_CONNECTION", retryable: false });
  driven(id("S14"), `err_auth_revoked in ${s14}: turn.failed AUTH_REVOKED, RECONNECT_CONNECTION, not retryable (the card and the refused retry are QE-P23-kit-auth-revoked); this pass changes no membership: a revoke in a held stream is QE-P23-kit-member-revoked`);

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
  const afterLate = await activity(context, s15b);
  expect(afterLate.filter((event) => event.type === "turn.started" && event.sequence > asked.sequence), "the refused answer started no continuation").toHaveLength(0);
  const lateRow = await stored<{ status: string; answer: unknown }>(`SELECT status, answer FROM ai_native.interactions WHERE interaction_id = '${interaction}'`);
  expect(lateRow.answer, "the refused answer was not taken").toBeNull();
  expect(lateRow.status).not.toBe("ANSWERED");
  /* A3-W2E (A3 §14.2): the host side of "nothing was submitted for the late answer": no ANSWERED checkpoint, no interaction.answered, no INTERACTION_RESULT start, no late tool event. */
  const s15Host = await stored<{ answered: number; answered_events: number; continuations: number; late_tools: number }>(`SELECT
    (SELECT count(*) FROM ai_native.checkpoints c WHERE c.kind = 'INTERACTION' AND c.payload->>'interaction_id' = '${interaction}' AND c.payload->>'phase' = 'ANSWERED')::int AS answered,
    (SELECT count(*) FROM ai_native.events e WHERE e.session_id = '${s15b}' AND e.type = 'interaction.answered')::int AS answered_events,
    (SELECT count(*) FROM ai_native.events e WHERE e.session_id = '${s15b}' AND e.type = 'turn.started' AND e.payload->>'continuation_of' = 'INTERACTION_RESULT')::int AS continuations,
    (SELECT count(*) FROM ai_native.events e WHERE e.session_id = '${s15}' AND e.type LIKE 'tool.call.%')::int AS late_tools`);
  expect(s15Host, "host: no answer, no interaction.answered, no INTERACTION_RESULT continuation, and the late tool call stored no event").toEqual({ answered: 0, answered_events: 0, continuations: 0, late_tools: 0 });
  driven(id("S15"), `late_events in ${s15}: the late text and the late tool call never reach the session (host: ${s15Host.late_tools} tool events); question then Stop in ${s15b}: an answer after Stop (API, the card is gone from the screen) → ${late.status()} ${lateBody.error.code}, interaction ${lateRow.status}, answer null; host: ${JSON.stringify(s15Host)}; whether the adapter got a submit call is its word, not read here`);

  /* O1 one orchestrator: a config hook, so a cell of its own. */
  expect(KIT.includes("SDK_LOOP_WITH_GATEWAY_CALLBACK"), "the kit forces this mode with a capabilities hook").toBe(true);
  driven(id("O1"), "in QE-P23-one-orchestrator, on the cell switched to AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE for that run");

  /* One line per id, nothing skipped. */
  for (const kitId of KIT_IDS) {
    const stated = lines.get(kitId);
    expect(stated, `${kitId} has a line`).toBeTruthy();
    assertions.push(`${kitId}: ${stated}${missing.has(kitId) ? ` · MISSING: ${missing.get(kitId)}` : ""}`);
  }
  const fully = KIT_IDS.filter((kitId) => !missing.has(kitId));
  const open_ = KIT_IDS.filter((kitId) => missing.has(kitId));
  assertions.push(`map: this spec names no gap for ${fully.map((kitId) => kitId.split("_")[0]).join(" ")}; a named gap on ${open_.map((kitId) => kitId.split("_")[0]).join(" ") || "none"}; several lines rest on the receipts they name`);

  await page.goto(`${ROOT}/s/${s01}`);
  await expect(agentTurns.last()).toContainText(full, { timeout: 60_000 });
  persistence.push(`a fresh load of ${s01} reads the same text; each DRIVEN line reads GET /sessions/{id}/activity, the server's stored events`);

  writeReceipt({
    test_id: "QE-P20B-kit-map", mapped_requirement_ids: ["QF-GW-38", "QE-T049", "QE-T050", "QE-T060"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId], persistence_assertion_refs: persistence,
    expected_source_refs: ["provider/conformance/scenarios.ts (the kit's ids)", "provider-test-adapter/scenarios.ts (the library the cell offers)", `GET ${API}/sessions/{id}/activity`, `GET ${API}/sessions/{id}/usage`, `GET ${API}/drafts/{id}/proposals`, "read-only SQL: ai_native.checkpoints (the QE-P19B read)", "read-only SQL (A3-W2E): ai_native.events order by sequence, checkpoints per call, provider_attempt_bindings, usage_receipts revisions"],
    limitation: `only the scripted adapter is exercised; a native provider stays NOT_RUN. Each DRIVEN line rests on stored rows (A3-W2E): what only the adapter can say (its resume count, its submit calls) is named as not read, never asserted. ${missing.size > 0 ? `Named gaps: ${[...missing.keys()].map((kitId) => kitId.split("_")[0]).join(", ")}. ` : ""}Setup through the API: the draft, its pin, BUILD mode, the run pin; the late answer of S15 is an API post because the card is gone`,
  });
  await context.close();
});
