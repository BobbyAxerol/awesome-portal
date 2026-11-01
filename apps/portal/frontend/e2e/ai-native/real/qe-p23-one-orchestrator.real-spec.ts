/**
 * QF-GW-38 · the kit's O1: one orchestrator (S12-P23; A: §5.4). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * This test needs AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE=SDK_LOOP_WITH_GATEWAY_CALLBACK in cell.env for this one run: the adapter then declares a bridge with its own SDK loop, and every
 * turn on the cell is refused, so nothing else may run. The closing run sets it, `cell.sh up`, runs this spec alone, removes the line and `cell.sh up` again.
 *
 * The person types in 01's composer. Nothing else is under setup.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { HOME, ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const MODE = "SDK_LOOP_WITH_GATEWAY_CALLBACK";
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const cellSql = (sql: string) => execFileSync("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-X", "-q", "-At", "-U", "portal", "-d", "portal_control", "-c", sql], { encoding: "utf8", timeout: 60_000 }).trim();

test.setTimeout(5 * 60_000);

type Event = { type: string; sequence: number; payload: Record<string, any> };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const activity = async (context: BrowserContext, sessionId: string) => (await getJson<{ items: Event[] }>(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items;

test("QE-P23-one-orchestrator: a bridge declaring its own SDK loop is refused before any turn: PROVIDER_CONTRACT_INCOMPATIBLE, no turn started, nothing dispatched, read back after a reload", async ({ browser }) => {
  const mode = /^AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE=(.*)$/m.exec(readFileSync(join(HOME, "cell.env"), "utf8"))?.[1] ?? null;
  expect(mode, "this test needs the hook on the cell (see the header)").toBe(MODE);
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  const send = page.getByRole("button", { name: "Send", exact: true });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P23 ${NONCE}: one orchestrator.`);
  await expect(send).toBeEnabled({ timeout: 120_000 });
  await send.click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  await expect.poll(async () => (await activity(context, sessionId)).some((event) => event.type === "turn.failed"), { timeout: 120_000, intervals: [1_000] }).toBe(true);
  const events = await activity(context, sessionId);
  const failed = events.filter((event) => event.type === "turn.failed").at(-1)!.payload;
  expect(failed.code).toBe("PROVIDER_CONTRACT_INCOMPATIBLE");
  expect(failed.side_effect_state).toBe("NONE_DISPATCHED");
  expect(events.filter((event) => event.type === "turn.started"), "no turn reached the bridge").toHaveLength(0);
  expect(events.filter((event) => event.type.startsWith("tool.call."))).toHaveLength(0);
  expect(events.filter((event) => event.type === "text.delta")).toHaveLength(0);
  assertions.push(`Send on 01 (${sessionId}): turn.failed ${failed.code}, side effects ${failed.side_effect_state}; no turn.started, no tool call, no text`);

  /* S12-P25: a startTurn takes the attempt's actor context from its binding, and this attempt has neither a binding nor a start. */
  const attemptRow = cellSql(`SELECT a.status, a.started_at IS NULL, (SELECT count(*) FROM ai_native.provider_attempt_bindings b WHERE b.attempt_id = a.attempt_id) FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id WHERE t.session_id = '${sessionId}'`);
  expect(attemptRow).toBe("FAILED|t|0");
  assertions.push(`read-only SQL: the attempt is ${attemptRow.replace("|t|0", "")}, started_at null, 0 provider_attempt_bindings rows`);

  /* A provider failure is drawn by the provider card, once, in its own words: the screen's recover card stays silent (S8-A-F1). */
  const card = page.locator(`[data-provider-failure='${failed.code}']`);
  const line = "provider contract not supported · nothing was sent to a provider";
  await expect(card).toContainText(line, { timeout: 60_000 });
  await expect(page.locator("[data-recover='failed']")).toHaveCount(0);
  const retry = card.getByRole("button", { name: "Retry turn" });
  await expect(retry).toBeDisabled();
  await expect(card).toContainText("the provider marked this turn as not retryable");
  await expect(page.getByText("Next: pin an alpha to open its profile · or discuss generally")).toBeVisible();
  await expect(page.getByText("Next: retry the turn")).toHaveCount(0);
  const words = ((await card.textContent()) ?? "").trim();
  assertions.push(`the provider card reads "${line}"; failed retryable ${failed.retryable}, consumer_action ${failed.consumer_action}; Retry turn closed with the reason "the provider marked this turn as not retryable"; 01's next line names no retry; no recover card`);

  await page.reload();
  await expect(card).toContainText(line, { timeout: 60_000 });
  await expect(card.getByRole("button", { name: "Retry turn" })).toBeDisabled();
  expect((await activity(context, sessionId)).filter((event) => event.type === "turn.started")).toHaveLength(0);
  assertions.push("page.reload(): the same card, still no turn.started");

  writeReceipt({ test_id: "QE-P23-one-orchestrator", mapped_requirement_ids: ["QF-GW-38"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the failure card is drawn from the server; GET activity holds no turn.started"],
    expected_source_refs: ["GET sessions/{id}/activity", "read-only SQL: ai_native.turn_attempts, ai_native.provider_attempt_bindings", "cell.env AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE"],
    limitation: `the hook makes the scripted adapter declare the loop; no real SDK bridge exists on the cell. Card as drawn: "${words.slice(0, 160)}"` });
  await context.close();
});
