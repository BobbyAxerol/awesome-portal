/**
 * QF-GW-38 · the kit's S09 on the cell (S12-P23): a stream cut with a replay, before and after a tool call. Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Needs the images with the S12-P23 scenarios
 * `cut_before_tool` and `cut_after_tool`: on an older cell the directive falls back to `general` and the spec fails at the first tool check.
 *
 * In BUILD on 03, with a pinned draft, the person sends each directive. The adapter plays draft.read, then draft.propose_change with `{ cut: { replay: 1 } }` on one side of it: the stream is lost, the gateway resumes,
 * the last event is replayed byte for byte. Compared with the store: one attempt, one TOOL_REQUEST and one TOOL_RESULT for the call, one proposal, the replayed text once; read again after a reload.
 *
 * One resume per cut: the store keeps no row for a resume, so that number is the adapter's own count, stated by the model's closing text (`Resumes seen: 1.`, from `input.resumes`). The receipt says so.
 *
 * Setup through the API (not under test): the draft, its pin, BUILD mode.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(15 * 60_000);

type Event = { type: string; sequence: number; turn_id: string | null; attempt_id: string | null; payload: Record<string, any> };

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
const textOf = (events: Event[]) => events.filter((event) => event.type === "text.delta").map((event) => event.payload.text as string).join("");
const idle = (context: BrowserContext, sessionId: string) => expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 240_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

async function open(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(text);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

test("QE-P23-kit-cut: a replaying cut before and after draft.propose_change: one attempt, the call once, one proposal, the replayed text once, read again after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  for (const scenario of ["cut_before_tool", "cut_after_tool"] as const) {
    const sessionId = await open(page, `QE-P23 ${NONCE}: ${scenario}.`);
    await idle(context, sessionId);
    /* Setup through the API. */
    const made = await (await context.request.post(`${API}/drafts`, { headers: await headers(context), data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p23-cut-${scenario}-${NONCE}` } })).json();
    const draftId = made.draft_id as string;
    expect(draftId).toMatch(/^dft_/);
    const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] } });
    expect(pinned.status(), await pinned.text()).toBeLessThan(300);
    const built = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshotOf(context, sessionId)).context.revision, mode: "BUILD" } });
    expect(built.status(), await built.text()).toBeLessThan(300);
    const headBefore = (await getJson(context, `${API}/drafts/${draftId}`)).head.revision_id as string;
    const proposalsBefore = (await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as unknown[];
    expect(proposalsBefore).toEqual([]);

    /* The person's message on 03. */
    await page.goto(`${ROOT}/refine/${sessionId}`);
    await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
    const before = (await activity(context, sessionId)).length;
    await composer(page).fill(`scenario:${scenario}`);
    await sendButton(page).click();
    await expect.poll(async () => (await activity(context, sessionId)).slice(before).some((event) => event.type === "turn.completed" && event.payload.terminal_reason === "END_TURN"), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await idle(context, sessionId);

    const events = (await activity(context, sessionId)).slice(before);
    const proposeId = `tc_${scenario}_1_0`;
    const attempts = [...new Set(events.map((event) => event.attempt_id).filter((id): id is string => id !== null))];
    expect(attempts, "a cut is resumed inside the attempt, no new attempt").toHaveLength(1);
    expect(events.filter((event) => event.type === "tool.call.requested" && event.payload.tool_call_id === proposeId)).toHaveLength(1);
    const finished = events.filter((event) => event.type === "tool.call.completed" && event.payload.tool_call_id === proposeId);
    expect(finished.map((event) => `${event.payload.name} ${event.payload.outcome}`)).toEqual(["draft.propose_change SUCCEEDED"]);
    expect(events.some((event) => event.type === "turn.failed")).toBe(false);
    const stored = textOf(events);
    expect(stored).toContain("Resumes seen: 1.");
    expect(stored.split("Before the tool.").length - 1, "the replayed text is stored once").toBe(scenario === "cut_before_tool" ? 1 : 0);
    const rows = await psql(`SELECT c.kind, count(*) FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.tool_call_id = '${proposeId}' GROUP BY c.kind ORDER BY c.kind`);
    expect(rows.split("\n")).toEqual(["TOOL_REQUEST|1", "TOOL_RESULT|1"]);
    const proposals = (await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[];
    expect(proposals).toHaveLength(1);
    expect((await getJson(context, `${API}/drafts/${draftId}`)).head.revision_id, "a proposal is never applied by the model").toBe(headBefore);
    assertions.push(`${scenario} on 03 of ${sessionId}: attempt ${attempts[0]} only; ${proposeId} requested once, completed once SUCCEEDED; ai_native.checkpoints ${rows.replace("\n", ", ")}; 1 proposal ${proposals[0]!.proposal_id} ${proposals[0]!.state}, head ${headBefore} unchanged`);
    assertions.push(`${scenario}: the model's closing text, from the adapter's own resume count: "Resumes seen: 1."${scenario === "cut_before_tool" ? `; "Before the tool." is stored once although it was replayed` : ""}`);
    const agent = page.locator("[data-turn][data-role='AGENT']").filter({ hasText: "Resumes seen: 1." });
    await expect(agent).toHaveCount(1, { timeout: 60_000 });

    await page.reload();
    await expect(page.locator("[data-turn][data-role='AGENT']").filter({ hasText: "Resumes seen: 1." })).toHaveCount(1, { timeout: 60_000 });
    expect((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items).toHaveLength(1);
    expect((await activity(context, sessionId)).filter((event) => event.type === "tool.call.completed" && event.payload.tool_call_id === proposeId)).toHaveLength(1);
    persistence.push(`after page.reload() of ${sessionId}: the closing text is drawn once, GET proposals 1, GET activity one completed ${proposeId}`);
  }

  writeReceipt({
    test_id: "QE-P23-kit-cut", mapped_requirement_ids: ["QF-GW-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [], persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/sessions/{id}/activity`, `GET ${API}/drafts/{id}/proposals`, `GET ${API}/drafts/{id}`, "read-only SQL: ai_native.checkpoints (the QE-P20B-kit-map read)"],
    limitation: "the kit's S09 only, on the scripted adapter; the store has no row for a resume, so `one resume per cut` is the adapter's own count read from the model's text, not a server row. Setup through the API: the draft, its pin, BUILD mode",
  });
  await context.close();
});
