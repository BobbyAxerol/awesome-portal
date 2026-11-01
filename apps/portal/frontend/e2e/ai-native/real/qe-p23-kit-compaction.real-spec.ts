/**
 * QF-GW-38 · the kit's S13, the compaction half, on the cell (S12-P23). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. Needs the images with the S12-P23 scenario `compaction_probe`: on an older cell the directive falls
 * back to `general` and the first check fails. The review half of S13 is in QE-P20B-kit-map.
 *
 * The consumer compacts in the context planner when at least AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS turns fall outside the retained budget (QE-J11 reaches it with 15 000 character turns). The compaction is delivered as a
 * content block `compaction:<checkpoint id>` the adapter pulls (CI-13). `compaction_probe` plays no tool: its text states what this very pull carried. So each long turn says from its own input whether the block arrived,
 * and the spec compares that sentence with GET compactions and with the attempt's context ledger.
 *
 * Every step is the person's Send on 01.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, bridgeProbe, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const FILLER = Array.from({ length: 260 }, (_, n) => `QE-P23 filler line ${n} keeps this turn long enough for the retained budget.`).join(" ").slice(0, 15_000);
const MAX_TURNS = 16;

test.setTimeout(45 * 60_000);

type Event = { type: string; sequence: number; task_id: string | null; payload: Record<string, any> };
type Usage = { tasks: { task_id: string; attempts: { attempt_id: string; context?: { compaction_checkpoint_id: string | null } }[] }[] };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function activity(context: BrowserContext, sessionId: string): Promise<Event[]> {
  const items: Event[] = [];
  let after = 0;
  for (let round = 0; round < 40; round += 1) {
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
const idle = (context: BrowserContext, sessionId: string) => expect.poll(async () => (await snapshotOf(context, sessionId)).axes.task, { timeout: 240_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED)$/);
const pulled = (line: string) => Number(/Messages pulled: (\d+)\./.exec(line)?.[1] ?? Number.NaN);

test("QE-P23-kit-compaction: long turns state from their own pull that no compaction block arrived, then the turn that wrote the checkpoint names it; the store, the ledger and a reload agree", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
  await composer(page).fill(`QE-P23 ${NONCE}: scenario:compaction_probe first turn · ${FILLER}`);
  await sendButton(page).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  const lines: string[] = [];
  let taskId = "";
  let checkpointId: string | null = null;
  const closed = async (from: number) => {
    await expect.poll(async () => (await activity(context, sessionId)).slice(from).some((event) => event.type === "turn.completed" && event.payload.terminal_reason === "END_TURN"), { timeout: 240_000, intervals: [1_000] }).toBe(true);
    await idle(context, sessionId);
    const events = (await activity(context, sessionId)).slice(from);
    lines.push(textOf(events));
    taskId = events.find((event) => event.type === "turn.accepted")!.task_id!;
    checkpointId = ((await getJson(context, `${API}/sessions/${sessionId}/compactions`)).items as { checkpoint_id: string }[])[0]?.checkpoint_id ?? null;
  };
  await closed(0);
  while (lines.length < MAX_TURNS && checkpointId === null) {
    await expect(sendButton(page)).toBeEnabled({ timeout: 120_000 });
    const before = (await activity(context, sessionId)).length;
    await composer(page).fill(`scenario:compaction_probe long turn ${lines.length} · ${FILLER}`);
    await sendButton(page).click();
    await closed(before);
  }
  expect(checkpointId, `a checkpoint after ${lines.length} long turns`).not.toBeNull();
  expect(lines.length, "at least one turn ran before the compaction").toBeGreaterThan(1);

  for (const line of lines.slice(0, -1)) expect(line).toContain("No compaction block in this pull.");
  assertions.push(`turns 1 to ${lines.length - 1}: each model text says "No compaction block in this pull." (messages pulled ${lines.slice(0, -1).map(pulled).join(", ")}); GET compactions was empty after each`);
  const last = lines.at(-1)!;
  const ref = `compaction:${checkpointId!}`;
  expect(last).toContain(`Compaction block in this pull: ${ref}.`);
  const allMessages = 2 * lines.length - 1;
  expect(pulled(last), "the compacted turns do not travel as messages").toBeLessThan(allMessages);
  assertions.push(`turn ${lines.length}: the model text names ${ref}, the checkpoint GET compactions lists; messages pulled ${pulled(last)} of the ${allMessages} the session holds`);

  const ledgerAttempt = (await getJson<Usage>(context, `${API}/sessions/${sessionId}/usage`)).tasks.find((task) => task.task_id === taskId)?.attempts.at(-1);
  const ledger = ledgerAttempt?.context;
  expect(ledger?.compaction_checkpoint_id).toBe(checkpointId);
  assertions.push(`GET usage: the attempt of task ${taskId} records compaction_checkpoint_id ${checkpointId}`);

  const agentTurns = page.locator("[data-turn][data-role='AGENT']");
  await expect(agentTurns.last()).toContainText(`Compaction block in this pull: ${ref}.`, { timeout: 60_000 });
  await page.reload();
  await expect(agentTurns.last()).toContainText(`Compaction block in this pull: ${ref}.`, { timeout: 60_000 });
  const after = ((await getJson(context, `${API}/sessions/${sessionId}/compactions`)).items as { checkpoint_id: string }[]).map((item) => item.checkpoint_id);
  expect(after).toContain(checkpointId);

  /* S12-P25: no summarization call: the compacted turn used the generic turn operations only (the adapter's word). */
  const bridge = await bridgeProbe(page, ledgerAttempt!.attempt_id);
  expect(Object.keys(bridge.counts).sort()).toEqual(["startTurn", "streamTurn"]);
  assertions.push(`the compacted turn: "${bridge.line}"`);

  writeReceipt({
    test_id: "QE-P23-kit-compaction", mapped_requirement_ids: ["QF-GW-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: [`after page.reload() the last agent turn still names ${ref}; GET compactions lists ${checkpointId}`],
    expected_source_refs: [`GET ${API}/sessions/{id}/activity`, `GET ${API}/sessions/{id}/compactions`, `GET ${API}/sessions/{id}/usage`],
    limitation: "the compaction half of the kit's S13 only, on the scripted adapter: the model text is the adapter stating what its own pull carried. Whether a real provider receives or uses the block is not proven. The review half is QE-P20B-kit-map",
  });
  await context.close();
});
