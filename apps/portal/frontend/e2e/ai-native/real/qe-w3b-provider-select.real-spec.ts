/**
 * A3-W3B · Switch provider on the cell (QF-SH-32). Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER; the turns go through the
 * real gateway and its provider hooks.
 *
 * Own flag slot: `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE=profile_test_adapter_b` makes the scripted adapter's capability document list a
 * second TEST_ADAPTER profile (its own entry, the same in-process connection), so two profiles are admitted (see S12_A3_W3B_ASBUILT §3).
 *
 * Proves, each against the server's own read: GET provider/capabilities admits A and B; the snapshot's provider.select is enabled; the first
 * attempt binds A (BRIDGE_ORDER); Context › Switch provider offers both, Switch records one preference (POST sessions/{id}/provider); the next
 * attempt's binding names B with SESSION_PREFERENCE (snapshot axes.provider, turn.started, binding row by read-only SQL), also after
 * page.reload(). Nothing about model quality is claimed: both profiles are the same scripted adapter.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const PROFILE_A = "profile_test_adapter_a";
const PROFILE_B = "profile_test_adapter_b";
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(10 * 60_000);

type Event = { type: string; task_id: string | null; attempt_id?: string | null; payload: Record<string, unknown> };

const pathOf = (url: string) => new URL(url).pathname;
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string): Promise<Response> {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

test("QE-W3B-provider-select: two admitted scripted profiles; Switch provider records B and the next attempt's binding names B", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-W3B select ${NONCE}: a first turn.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task as string, { timeout: 120_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED)$/);
  const bindingOfLatest = async () => psql(`SELECT b.model_profile_ref || ' ' || b.selection_source FROM ai_native.provider_attempt_bindings b WHERE b.session_id = '${sessionId}' ORDER BY b.created_at_utc_ms DESC LIMIT 1`);
  await settled();

  /* The slot: two admitted TEST_ADAPTER profiles. */
  const capabilities = await getJson(context, `${API}/provider/capabilities?session_id=${sessionId}`);
  const admitted = (capabilities.profiles as { model_profile_ref: string; admitted: boolean; runtime_label: string }[]).filter((item) => item.admitted);
  expect(admitted.map((item) => [item.model_profile_ref, item.runtime_label]), "this spec needs its flag slot (AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE, S12_A3_W3B_ASBUILT §3)")
    .toEqual([[PROFILE_A, "TEST_ADAPTER"], [PROFILE_B, "TEST_ADAPTER"]]);
  const first = await snapshot();
  const select = (first.available_actions as { action_id: string; enabled: boolean; reason_code: string }[]).find((item) => item.action_id === "provider.select")!;
  expect([select.enabled, select.reason_code]).toEqual([true, "AI_NATIVE_REASON_NONE"]);
  expect([first.axes.provider.model_profile_ref, first.axes.provider.selection_source]).toEqual([PROFILE_A, "BRIDGE_ORDER"]);
  expect(await bindingOfLatest()).toBe(`${PROFILE_A} BRIDGE_ORDER`);
  assertions.push(`slot: GET provider/capabilities admits ${admitted.map((item) => item.model_profile_ref).join(", ")}; snapshot provider.select enabled ${select.reason_code}; first attempt bound ${PROFILE_A} BRIDGE_ORDER (snapshot and binding row)`);

  /* Context › Switch provider. */
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Context", exact: true }).click();
  const switcher = page.locator("[data-provider-switch]");
  await expect(switcher).toBeVisible({ timeout: 60_000 });
  const control = switcher.getByLabel("Switch provider");
  await expect(control.locator("option")).toHaveText([PROFILE_A, PROFILE_B], { timeout: 30_000 });
  await control.selectOption(PROFILE_B);
  const confirm = page.locator("[data-switch-confirm]");
  await expect(confirm).toBeVisible();
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions/${sessionId}/provider`);
  await confirm.locator("[data-switch-go]").click();
  const preference = await posted;
  expect(preference.status(), await preference.text().catch(() => "")).toBe(200);
  const recorded = (await preference.json()) as { preference_id: string; model_profile_ref: string };
  expect(recorded.model_profile_ref).toBe(PROFILE_B);
  await expect(page.locator("[data-switch-recorded]")).toBeVisible({ timeout: 30_000 });
  expect(await psql(`SELECT model_profile_ref FROM ai_native.session_provider_preferences WHERE preference_id = '${recorded.preference_id}'`)).toBe(PROFILE_B);
  assertions.push(`Context › Switch provider: both profiles offered; Switch → POST sessions/{id}/provider 200 ${recorded.preference_id} ${recorded.model_profile_ref}; preference row (read-only SQL) ${PROFILE_B}; "${(await page.locator("[data-switch-recorded]").textContent())?.trim()}"`);

  /* The next attempt binds B. */
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Conversation", exact: true }).click();
  const sent = await send(page, `QE-W3B select ${NONCE}: a turn after the switch.`);
  const task = ((await sent.json()) as { task?: { task_id: string } }).task?.task_id ?? "";
  expect(task).toMatch(/^tsk_/);
  await settled();
  const events = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[];
  const started = events.filter((event) => event.task_id === task && event.type === "turn.started").map((event) => event.payload.model_profile_ref);
  expect(started).toEqual([PROFILE_B]);
  const after = await snapshot();
  expect([after.axes.provider.model_profile_ref, after.axes.provider.selection_source]).toEqual([PROFILE_B, "SESSION_PREFERENCE"]);
  expect(await bindingOfLatest()).toBe(`${PROFILE_B} SESSION_PREFERENCE`);
  assertions.push(`next turn (task ${task}): turn.started model_profile_ref ${started.join(", ")}; snapshot axes.provider ${after.axes.provider.model_profile_ref} ${after.axes.provider.selection_source}; latest binding row (read-only SQL) "${PROFILE_B} SESSION_PREFERENCE"`);

  await page.reload();
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Context", exact: true }).click();
  await expect(page.locator("[data-provider-switch]").getByLabel("Switch provider")).toHaveValue(PROFILE_B, { timeout: 60_000 });
  assertions.push("after page.reload(): Switch provider reads the bound profile B from the server");

  writeReceipt({
    test_id: "QE-W3B-provider-select",
    mapped_requirement_ids: ["QF-SH-32"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["ai_native.session_provider_preferences and provider_attempt_bindings rows (cell psql, read-only)", "page.reload(): the switch reads profile B"],
    expected_source_refs: ["GET provider/capabilities", "GET sessions/{id}/snapshot provider.select and axes.provider", "GET sessions/{id}/activity turn.started model_profile_ref"],
    limitation: "both admitted profiles are the scripted adapter (flag slot); a native profile is Bobby's (A3 §14.1); nothing about model quality is claimed",
  });
  await context.close();
});
