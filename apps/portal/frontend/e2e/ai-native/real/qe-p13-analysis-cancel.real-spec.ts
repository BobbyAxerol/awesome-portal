/**
 * QE-T081 · durable cancel reaches the right attempt in the separate worker; a late worker report changes nothing
 * (A2 §17, QF-02-14; S12-P13). Lane BROWSER_DOMAIN_REAL.
 *
 * Two formula jobs that need seconds of CPU are sent through the API from the signed-in context (setup: the 02 form has no
 * series field, as in QE-P12-worker-limits). On 02 the person presses Cancel analysis on each card while its newest attempt
 * is QUEUED or RUNNING. The server answers per attempt (CANCELLED for a queued attempt, CANCEL_REQUESTED for a running one,
 * which ends when the worker reports it). The spec reads each analysis until it is terminal, then waits and reads again: the
 * status, the attempt count and the artifacts must not move (a late report from the stopped worker is fenced). The cards
 * equal the server after a reload.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TERMINAL = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);
const BUDGET = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const HEAVY = "rolling_std(a, 4000) + rolling_std(a, 3999) + rolling_std(a, 3998)";

test.setTimeout(20 * 60_000);

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function createHeavy(context: BrowserContext, sessionId: string, label: string): Promise<string> {
  const spec = {
    question: `QE-P13 ${NONCE} cancel ${label}`, kind: "FORMULA", definition_version: "formula.v1",
    inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: Array.from({ length: 8_192 }, (_, i) => String(((i * 7919) % 1_000) / 10)) }, scalars: {} },
    budget: BUDGET, seed: 7, cutoff_utc_ms: null, labels_allowed: false,
    parameters: { expression: HEAVY, output_name: "spread" },
  };
  const response = await context.request.post(`${API}/analyses`, {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { session_id: sessionId, spec, idempotency_key: `p13-cancel-${label}-${NONCE}` },
  });
  expect(response.status(), `${label}: ${await response.text()}`).toBe(202);
  const body = await response.json();
  return (body.analysis_id ?? body.analysis?.analysis_id) as string;
}

type Read = { status: string; attempts: { ordinal: number; status: string; terminal_reason: string | null }[]; artifacts: { state: string }[] };
async function read(context: BrowserContext, analysisId: string): Promise<Read> {
  return (await context.request.get(`${API}/analyses/${analysisId}`)).json();
}

test("QE-P13-analysis-cancel: Cancel analysis on 02 stops the right attempt in the separate worker; a late report changes nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P13 ${NONCE}: cancel an analysis.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const ids = [await createHeavy(context, sessionId, "a"), await createHeavy(context, sessionId, "b")];
  assertions.push(`setup (API, not under test): two formula jobs (8 192 values, three rolling_std windows of ~4 000, seconds of CPU, default budget) ${ids.join(", ")}`);

  await page.goto(`${ROOT}/write/${sessionId}`);
  const outcomes: string[] = [];
  for (const id of ids) {
    const card = page.locator(`[data-analysis-card='${id}']`);
    await expect(card).toBeVisible({ timeout: 60_000 });
    const before = await read(context, id);
    expect(TERMINAL.has(before.status), `${id} still active when the person cancels (${before.status})`).toBe(false);
    const ordinal = before.attempts.at(-1)!.ordinal;
    const button = card.getByRole("button", { name: "Cancel analysis" });
    await expect(button).toBeEnabled({ timeout: 30_000 });
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/analyses/${id}/attempts/${ordinal}/cancel`);
    await button.click();
    const response = await answered;
    const result = await response.json();
    expect([200, 202]).toContain(response.status());
    expect(result.attempt_ordinal).toBe(ordinal);
    expect(["CANCELLED", "CANCEL_REQUESTED"]).toContain(result.outcome);
    await expect(card).toContainText(`${result.outcome} · attempt ${ordinal}`, { timeout: 30_000 });
    outcomes.push(`${id}: was ${before.status} → POST cancel attempt ${ordinal} → ${response.status()} ${result.outcome}`);
  }
  assertions.push(`Cancel analysis on each 02 card: ${outcomes.join("; ")}`);

  /* Each attempt reaches CANCELLED (the worker reports a running one); then nothing moves. */
  const settled: Record<string, Read> = {};
  for (const id of ids) {
    await expect.poll(async () => (await read(context, id)).status, { timeout: 180_000, intervals: [2_000] }).toBe("CANCELLED");
    settled[id] = await read(context, id);
    expect(settled[id]!.attempts.at(-1)!.status).toBe("CANCELLED");
    expect(settled[id]!.attempts.at(-1)!.terminal_reason).not.toBeNull();
  }
  await page.waitForTimeout(45_000);
  for (const id of ids) {
    const later = await read(context, id);
    expect(later.status).toBe("CANCELLED");
    expect(later.attempts.length).toBe(settled[id]!.attempts.length);
    expect(later.artifacts.filter((a) => a.state === "READY")).toHaveLength(0);
    assertions.push(`${id}: CANCELLED, attempt ${later.attempts.at(-1)!.ordinal} terminal reason ${later.attempts.at(-1)!.terminal_reason}; 45 s later still CANCELLED, ${later.attempts.length} attempt(s), no READY artifact (a late worker report did not move it)`);
  }

  await page.reload();
  for (const id of ids) {
    const card = page.locator(`[data-analysis-card='${id}']`);
    await expect(card).toHaveAttribute("data-analysis-status", "CANCELLED", { timeout: 60_000 });
    await expect(card.getByRole("button", { name: "Cancel analysis" })).toBeDisabled();
  }
  assertions.push("after page.reload() both 02 cards read CANCELLED (data-analysis-status = GET analyses/{id}) and Cancel analysis is disabled");

  writeReceipt({
    test_id: "QE-P13-analysis-cancel",
    mapped_requirement_ids: ["QE-T081", "QF-02-14"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET /ai-native/analyses/{id} until CANCELLED, then again 45 s later (status, attempts, artifacts)", "page.reload(): the 02 cards read CANCELLED"],
    expected_source_refs: ["POST /ai-native/analyses/{id}/attempts/{ordinal}/cancel answer (outcome, attempt_ordinal)", "GET /ai-native/analyses/{id}"],
    limitation: "the two jobs are created through the API from the signed-in context (the 02 form has no series field); a stale worker is shown fenced by the absence of any change after the cancel (no second worker replica is started on the cell: the fencing token itself is unit-tested, ai-native-analysis.spec.ts)",
  });
  await context.close();
});
