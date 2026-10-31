/**
 * QF-04-17 (Retry dispatch keeps the same permit) and QF-04-20 (resource wait, its Activity row), S12-P20. Lane BROWSER_QUANTBT_REAL.
 *
 * What this spec can reach without a fault: the resource wait of pacing. A long probe is active; a second probe's Approve & run is deferred (READY PACING_RUN_ACTIVE, a DEFER receipt). The spec reads the
 * 04 chip and the Activity rows "waiting for resource" against GET experiment's pacing receipts, on the probe and on a batch deferred the same way, with a count above zero and, on the batch, a zero baseline before the click.
 * Then Retry dispatch on the probe after run A ended: the same command, approval and client intent, no second approval.
 *
 * What it does not reach: the 503 retry_after state (WAITING_RESOURCE, the 04 quota view). That is QE-P20B-quota-retry. This retry follows a pacing defer, not a 503, and the receipt says so.
 *
 * Setup through the API (not under test): the registered version, the three experiments, the pins.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.53.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p20b-pace-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const LONG_WINDOWS = { is: { start: "2025-01-01T00:00:00Z", end_exclusive: "2025-10-01T00:00:00Z" }, oos: { start: "2025-10-01T00:00:00Z", end_exclusive: "2026-03-01T00:00:00Z" }, holdout: { start: "2026-03-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" } };
const SHORT_WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.004" } };

test.setTimeout(23 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Command = { command_id: string; node_id: string; approval_id: string; client_intent_id: string; state: string; reason_code: string | null; run_id: string | null; seq: number; retry_after_seconds: number | null; attempts?: { ordinal: number; preflight_token: string | null }[] };
type Pacing = { pacing_id: string; node_id: string; decision: string; reason_code: string | null; active: { run_id: string | null }[]; at_utc_ms: number };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function pin(context: BrowserContext, sessionId: string, refs: Ref[]) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function approveOn04(page: Page, sessionId: string): Promise<{ status: number; body: { command?: Command; dispatch?: { outcome: string; reason_code: string | null } } }> {
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 180_000 });
  await cta.click();
  const response = await approved;
  return { status: response.status(), body: await response.json() };
}

const effective = async (context: BrowserContext, runId: string) => ((await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status ?? "") as string;
const textOf = async (locator: Locator) => ((await locator.first().textContent().catch(() => null)) ?? "").replace(/\s+/g, " ").trim();
const tab = (page: Page, name: string) => page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name, exact: true });
const approvalsPosted = (network: { entries: { method: string; path: string }[] }, experimentId: string) => network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith(`/experiments/${experimentId}/approvals`)).length;

test("QE-P20B-pacing-permit: a probe deferred behind an active run shows the wait on 04 and in Activity, equal to the server's pacing receipts; Retry dispatch sends the same command under the same approval and intent", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const runs: string[] = [];
  const toCancel = new Map<string, string>();

  try {
    const sessionA = await newSession(page, context, `QE-P20B ${NONCE} A: a long probe that holds my run slot.`);
    const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionA, idempotency_key: `p20b-p-draft-${NONCE}` });
    const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
      source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P20B ${NONCE} · minimal valid imported alpha`), idempotency_key: `p20b-p-save-${NONCE}` });
    const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionA, idempotency_key: `p20b-p-check-${NONCE}` });
    expect(validation.outcome).toBe("PASS");
    const registration = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p20b-p-reg-${NONCE}` });
    const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
    const probeA = await postJson(context, "/experiments", { session_id: sessionA, question: `QE-P20B ${NONCE}: the active run`, spec: { source, data: DATA, windows: LONG_WINDOWS, random_seed: 7, baseline_run_id: null, pins: PINS }, idempotency_key: `p20b-p-a-${NONCE}` });
    await pin(context, sessionA, [{ ref_kind: "EXPERIMENT", ref: probeA.experiment.experiment_id }]);
    assertions.push(`setup (API, not under test): ${ALPHA_ID} registered; session A ${sessionA} with a long probe ${probeA.experiment.experiment_id}`);

    const approvedA = await approveOn04(page, sessionA);
    expect(approvedA.status, JSON.stringify(approvedA.body).slice(0, 300)).toBeLessThan(300);
    const commandA = approvedA.body.command!.command_id;
    let a = await getJson<Command>(context, `${API}/commands/${commandA}`);
    if (a.state === "READY" && a.reason_code?.startsWith("PACING")) {
      assertions.push(`note: A's command was itself deferred (${a.reason_code}) behind a run another spec left; setup (API) retried route 9 until admitted`);
      await expect.poll(async () => {
        const current = await getJson<Command>(context, `${API}/commands/${commandA}`);
        if (current.state === "READY") await context.request.post(`${API}/commands/${commandA}/dispatch`, { headers: await headers(context), data: { expected_command_seq: current.seq, idempotency_key: `p20b-p-a-retry-${NONCE}-${current.seq}-${Date.now()}` } });
        return (await getJson<Command>(context, `${API}/commands/${commandA}`)).state;
      }, { timeout: 10 * 60_000, intervals: [20_000] }).toBe("ADMITTED");
      await page.reload();
    }
    const runCell = page.locator("[data-result='run_id'] .v");
    await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
    const runA = (await runCell.textContent())!.trim();
    toCancel.set(commandA, runA);
    runs.push(runA);
    a = await getJson<Command>(context, `${API}/commands/${commandA}`);
    expect(a.run_id).toBe(runA);
    expect(TERMINAL.has(await effective(context, runA)), "run A is still active").toBe(false);
    assertions.push(`session A: Approve & run (the person) → ${commandA} ADMITTED ${runA}, active`);

    const sessionB = await newSession(page, context, `QE-P20B ${NONCE} B: a second probe while my other run is busy.`);
    const probeB = await postJson(context, "/experiments", { session_id: sessionB, question: `QE-P20B ${NONCE}: the waiting run`, spec: { source, data: DATA, windows: SHORT_WINDOWS, random_seed: 11, baseline_run_id: null, pins: PINS }, idempotency_key: `p20b-p-b-${NONCE}` });
    const experimentB = probeB.experiment.experiment_id as string;
    await pin(context, sessionB, [{ ref_kind: "EXPERIMENT", ref: experimentB }]);
    expect(approvalsPosted(network, experimentB), "baseline: no approval of B yet").toBe(0);
    const approvedB = await approveOn04(page, sessionB);
    expect(approvedB.status, JSON.stringify(approvedB.body).slice(0, 300)).toBeLessThan(300);
    const commandB = approvedB.body.command!.command_id;
    const before = await getJson<Command>(context, `${API}/commands/${commandB}`);
    expect([before.state, before.reason_code, before.run_id]).toEqual(["READY", "PACING_RUN_ACTIVE", null]);
    expect(before.retry_after_seconds).toBeNull();
    assertions.push(`session B ${sessionB}: Approve & run (the person) → ${commandB} READY PACING_RUN_ACTIVE, nothing sent; retry_after_seconds null (this wait is pacing, not the 503 quota)`);

    /* The wait, on 04 and in Activity, against the server's receipts. */
    const detailB = await getJson(context, `${API}/experiments/${experimentB}`);
    const defers = ((detailB.pacing ?? []) as Pacing[]).filter((item) => item.decision === "DEFER");
    expect(defers.length, "the server recorded the wait").toBeGreaterThan(0);
    expect(defers.every((item) => item.reason_code === "PACING_RUN_ACTIVE" && item.active.some((row) => row.run_id === runA))).toBe(true);
    await expect(page.locator("[data-activity-chip]").first()).toHaveText("waiting · pacing", { timeout: 60_000 });
    await expect(page.locator("[data-result='run_id'] .v")).toHaveAttribute("title", new RegExp(`waiting · another run of yours was in flight at \\d\\d:\\d\\dZ · ${runA}`), { timeout: 30_000 });
    await tab(page, "Activity").click();
    const nowRow = page.locator("[data-activity-row='now']");
    await expect(nowRow).toContainText("waiting · pacing", { timeout: 30_000 });
    await expect(nowRow).toContainText("approved · waiting on pacing · nothing submitted");
    const probeWaitRows = page.locator("[data-activity-row='verify']").filter({ hasText: "waiting for resource" });
    await expect.poll(async () => probeWaitRows.count(), { timeout: 60_000, intervals: [2_000] }).toBe(defers.length);
    expect(await probeWaitRows.count()).toBeGreaterThan(0);
    await expect(probeWaitRows.first()).toContainText("PACING_RUN_ACTIVE");
    await expect(probeWaitRows.first()).toContainText(runA.slice(0, 13));
    assertions.push(`resource wait on a probe: chip "waiting · pacing", the run cell's title names the wait and ${runA}; GET experiments/{id} holds ${defers.length} DEFER receipt(s) (${defers.map((item) => item.pacing_id).join(", ")}); Activity's now row says "approved · waiting on pacing · nothing submitted" and ${await probeWaitRows.count()} "waiting for resource" row(s) equal the receipts`);
    await tab(page, "Conversation").click();

    await page.reload();
    await expect(page.locator("[data-activity-chip]").first()).toHaveText("waiting · pacing", { timeout: 60_000 });
    persistence.push("page.reload() on B's 04: the chip is read again from the server");

    /* The Activity row itself: a batch deferred behind the same run. */
    const sessionC = await newSession(page, context, `QE-P20B ${NONCE} C: a batch while my other run is busy.`);
    const createdC = await postJson(context, "/experiments", { session_id: sessionC, question: `QE-P20B ${NONCE}: the waiting batch`, idempotency_key: `p20b-p-c-${NONCE}` });
    const experimentC = createdC.experiment.experiment_id as string;
    const planC = await postJson(context, `/experiments/${experimentC}/plans`, { expected_head_plan_revision_id: null, idempotency_key: `p20b-p-cplan-${NONCE}`,
      spec: { kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 13, baseline_config_key: "a", window_sets: [{ window_key: "w1", windows: SHORT_WINDOWS }],
        configs: [{ config_key: "a", source, pins: PINS, label: "a" }, { config_key: "b", source, pins: { ...PINS, fast: 12 }, label: "b" }], reuse: [], dispatch_order: null, derive_from: null } });
    expect(planC.compilation_status).toBe("READY_TO_APPROVE");
    await pin(context, sessionC, [{ ref_kind: "EXPERIMENT", ref: experimentC }]);
    await page.goto(`${ROOT}/verify/${sessionC}`);
    const approveBatch = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-action-id='experiments.approve'] button")).first();
    await expect(approveBatch).toBeEnabled({ timeout: 60_000 });
    const defersOfC = async () => ((await getJson(context, `${API}/experiments/${experimentC}`)).pacing ?? [] as Pacing[]).filter((item: Pacing) => item.decision === "DEFER") as Pacing[];
    expect(await defersOfC(), "baseline before the click").toHaveLength(0);
    await approveBatch.click();
    await expect.poll(async () => (await defersOfC()).length, { timeout: 120_000, intervals: [2_000] }).toBeGreaterThan(0);
    await tab(page, "Activity").click();
    const waitRows = page.locator("[data-activity-row='verify']").filter({ hasText: "waiting for resource" });
    await expect.poll(async () => (await waitRows.count()) === (await defersOfC()).length && (await waitRows.count()) > 0, { timeout: 60_000, intervals: [2_000] }).toBe(true);
    const defersC = await defersOfC();
    expect(defersC.every((item) => item.reason_code === "PACING_RUN_ACTIVE" && item.active.some((row) => row.run_id === runA))).toBe(true);
    await expect(waitRows.first()).toContainText("PACING_RUN_ACTIVE");
    assertions.push(`resource wait on a batch: session C ${sessionC}, Approve batch (the person) while ${runA} is active; Activity shows ${await waitRows.count()} "waiting for resource" row(s) = ${defersC.length} DEFER receipt(s) of GET experiments/{id} (0 before the click), first row "${(await textOf(waitRows)).slice(0, 170)}"`);
    await page.reload();
    await tab(page, "Activity").click();
    await expect.poll(async () => (await waitRows.count()) > 0, { timeout: 60_000, intervals: [2_000] }).toBe(true);
    persistence.push(`page.reload() on C's 04: the wait rows are read again from GET experiments/{id}`);
    /* Nothing of C may run: its approval is revoked by nobody and its nodes stay unsent; only the probe is retried below. */

    /* Run A ends: the person cancels it on A's 04, unless the short run has already ended by itself. */
    await page.goto(`${ROOT}/verify/${sessionA}`);
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runA, { timeout: 60_000 });
    const cancel = page.locator("[data-cancel-run]");
    await expect.poll(async () => (await cancel.count()) > 0 || TERMINAL.has(await effective(context, runA)), { timeout: 60_000, intervals: [1_000] }).toBe(true);
    let cancelStatus: number | null = null;
    if (!TERMINAL.has(await effective(context, runA))) {
      const cancelled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/commands\/[^/]+\/cancel-run$/.test(new URL(r.url()).pathname), { timeout: 30_000 });
      try {
        await cancel.click({ timeout: 10_000 });
        await page.getByRole("dialog").getByRole("button", { name: "cancel run" }).click({ timeout: 10_000 });
        cancelStatus = (await cancelled).status();
        expect(cancelStatus).toBe(202);
      } catch (error) {
        void cancelled.catch(() => undefined);
        if (!TERMINAL.has(await effective(context, runA))) throw error;
      }
    }
    await expect.poll(async () => TERMINAL.has(await effective(context, runA)), { timeout: 15 * 60_000, intervals: [3_000] }).toBe(true);
    toCancel.delete(commandA);
    assertions.push(`session A: ${cancelStatus === null ? `${runA} ended by itself before cancel run could be pressed` : `the person presses cancel run on ${runA} (${cancelStatus})`}; research ends ${await effective(context, runA)}, so the slot is free`);

    /* Retry dispatch: the same permit. The baseline is read before the click. */
    await page.goto(`${ROOT}/verify/${sessionB}`);
    await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
    const retry = page.getByRole("button", { name: "Retry dispatch" });
    await expect(retry).toBeEnabled({ timeout: 60_000 });
    const baseline = await getJson<Command>(context, `${API}/commands/${commandB}`);
    const approvalsBefore = approvalsPosted(network, experimentB);
    expect(approvalsBefore).toBe(1);
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/commands/${commandB}/dispatch`));
    await retry.click();
    const response = await posted;
    expect(response.status(), await response.text()).toBe(202);
    expect(Object.keys(response.request().postDataJSON() as object).sort()).toEqual(["expected_command_seq", "idempotency_key"]);
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
    const runB = (await page.locator("[data-result='run_id'] .v").textContent())!.trim();
    runs.push(runB);
    toCancel.set(commandB, runB);
    const after = await getJson<Command>(context, `${API}/commands/${commandB}`);
    expect([after.command_id, after.approval_id, after.client_intent_id]).toEqual([baseline.command_id, baseline.approval_id, baseline.client_intent_id]);
    expect([after.state, after.run_id]).toEqual(["ADMITTED", runB]);
    expect(approvalsPosted(network, experimentB), "no second approval").toBe(approvalsBefore);
    assertions.push(`Retry dispatch (the person) → POST dispatch 202 with only expected_command_seq and a key; GET command: the same ${after.command_id}, the same approval ${after.approval_id}, the same intent ${after.client_intent_id}, ADMITTED ${runB}; POST approvals of B: ${approvalsBefore} before and after`);

    await page.reload();
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runB, { timeout: 60_000 });
    persistence.push(`page.reload() on B's 04 binds ${runB}; GET commands/${commandB} ADMITTED under ${after.approval_id}`);
    await expect.poll(async () => TERMINAL.has(await effective(context, runB)), { timeout: 10 * 60_000, intervals: [5_000] }).toBe(true);
    toCancel.delete(commandB);
  } finally {
    /* Cleanup (API, not under test): no run of this test keeps cell-admin's slot for the other agent. */
    for (const [commandId, runId] of toCancel) {
      if (TERMINAL.has(await effective(context, runId).catch(() => "COMPLETED"))) continue;
      const answer = await context.request.post(`${API}/commands/${commandId}/cancel-run`, { headers: await headers(context), data: { idempotency_key: `p20b-p-clean-${commandId}-${NONCE}` } }).catch(() => null);
      assertions.push(`cleanup (API, not under test): cancel-run ${runId} → ${answer ? answer.status() : "no answer"}`);
    }
  }

  writeReceipt({
    test_id: "QE-P20B-pacing-permit",
    mapped_requirement_ids: ["QF-04-17", "QF-04-20"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: runs, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/commands/{id} (approval, intent, state)`, `GET ${API}/experiments/{id} (pacing receipts)`, "POST commands/{id}/dispatch request and answer", "GET /research/runs/{id}/progress"],
    limitation: "this retry follows a pacing defer, not a 503: retry_after_seconds is null here. The 503 retry_after state and the quota view of 04 (WAITING_RESOURCE) are in QE-P20B-quota-retry. Setup through the API; approval EXPIRED on 04 is in QE-J06-matched-batch",
  });
  await context.close();
});
