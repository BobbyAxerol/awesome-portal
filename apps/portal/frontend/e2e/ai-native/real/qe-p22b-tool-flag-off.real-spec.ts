/**
 * QF-GW-37 · a tool whose flag is off answers DENIED TOOL_NOT_ENABLED (S12-P22B; A2 §12.2). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER. No product change is needed for it.
 *
 * Which flag, and why that one. This test needs FEATURE_AI_NATIVE_CONTEXT_V1=false for this one run:
 *    cell.sh flag FEATURE_AI_NATIVE_CONTEXT_V1 false && cell.sh up      then back with `true`, `cell.sh up` and `cell.sh identity`.
 * With context v1 on, an attempt records a tool subset that already leaves the flagged-off tool out, and the subset gate runs first (agent-gateway.ts:1175), so any other flag answers TOOL_NOT_IN_TASK_SUBSET and
 * never TOOL_NOT_ENABLED (ai-native-context.spec.ts pins that). Only a v0 attempt reaches the flag gate. The tool: research.read_run_progress, whose one flag is CONTEXT_V1 and whose task kinds include CHAT, so one
 * switch is enough. The flag off changes every session on the cell for that run (no task kinds, no read views), so nothing else may run then.
 * The in-process proof of this path: apps/control-api/test/ai-native-s12-p22b-tool-flag.spec.ts.
 *
 * The person types scenario:read_more with a run in 01's composer; the scripted model calls the tool. Setup through the API: the run id, read from the Run Library.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { HOME, ROOT, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TOOL = "research.read_run_progress";

test.setTimeout(8 * 60_000);

type Event = { type: string; sequence: number; payload: Record<string, any> };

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
const activityTab = (page: Page) => page.getByRole("tab", { name: "Activity" }).first();

test("QE-P22B-tool-flag-off: with its flag off the scripted model's call to research.read_run_progress is refused DENIED TOOL_NOT_ENABLED, never dispatched, and read back from the session", async ({ browser }) => {
  const flag = /^FEATURE_AI_NATIVE_CONTEXT_V1=(.*)$/m.exec(readFileSync(join(HOME, "cell.env"), "utf8"))?.[1] ?? null;
  expect(flag, "this test needs FEATURE_AI_NATIVE_CONTEXT_V1=false on the cell (see the header)").toBe("false");
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=5`);
  const runId = (library.items as { run_id: string }[])[0]?.run_id;
  expect(runId, "a COMPLETED run of this workspace").toBeTruthy();

  await page.goto(`${ROOT}/start`);
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P22B ${NONCE} scenario:read_progress run=${runId}`);
  await send.click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.type === "turn.completed" || event.type === "turn.failed"), { timeout: 300_000, intervals: [1_000] }).toBe(true);
  const events = await activity(context, sessionId);
  const completed = events.filter((event) => event.type === "tool.call.completed").map((event) => event.payload);
  const refused = completed.filter((call) => call.failure_code === "TOOL_NOT_ENABLED");
  expect(refused.map((call) => `${call.name} ${call.outcome}`), JSON.stringify(completed.map((call) => [call.name, call.outcome, call.failure_code]))).toEqual([`${TOOL} DENIED`]);
  expect(refused[0]!.operation_receipt_ref ?? null, "nothing was dispatched").toBeNull();
  expect(events.filter((event) => event.type === "tool.call.requested" && event.payload.name === TOOL), "never announced as requested").toHaveLength(0);
  expect(completed.filter((call) => call.outcome === "SUCCEEDED").length, "the other reads of the turn ran").toBeGreaterThan(0);
  await expect(page.locator("main")).toContainText("TOOL_NOT_ENABLED", { timeout: 60_000 });
  assertions.push(`session ${sessionId}: tool.call.completed ${TOOL} DENIED TOOL_NOT_ENABLED, no receipt, no tool.call.requested; it is the only TOOL_NOT_ENABLED of the turn and ${completed.filter((call) => call.outcome === "SUCCEEDED").length} other reads succeeded; the model's closing text on screen carries the code`);

  await activityTab(page).click();
  const row = page.locator("[data-activity-list] .an-activity-row").filter({ hasText: `tool ${TOOL} · DENIED` });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  assertions.push(`Activity lists "tool ${TOOL} · DENIED"`);

  await page.reload();
  await activityTab(page).click();
  await expect(page.locator("[data-activity-list] .an-activity-row").filter({ hasText: `tool ${TOOL} · DENIED` })).toHaveCount(1, { timeout: 60_000 });

  writeReceipt({ test_id: "QE-P22B-tool-flag-off", mapped_requirement_ids: ["QF-GW-37"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the Activity row from the session's events", "GET sessions/{id}/activity read after the turn"],
    expected_source_refs: ["GET sessions/{id}/activity (tool.call.completed payload)", `${HOME}/cell.env FEATURE_AI_NATIVE_CONTEXT_V1=false, also in the receipt's feature snapshot`],
    limitation: "a v0 attempt: with context v1 on the same refusal reads TOOL_NOT_IN_TASK_SUBSET. Six other refusals of this row are in QE-P19B-gateway-errors" });
  await context.close();
});
