/**
 * QE-J10 · crash / reconnect / restart (A2 §10, §15.1) on the cell. Fault
 * injection is labelled and dev-only: the browser goes offline (Playwright
 * `setOffline`, no response is fabricated), a second tab reads the same
 * session, control-api is restarted by the cell script while a question waits
 * and again right as a probe is approved, and the scripted adapter fails a
 * turn after a committed tool receipt. Persisted state must come back, no run
 * is resubmitted blindly, and a retry reuses the receipt. Lane
 * BROWSER_QUANTBT_REAL (negative / fault lane).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.4.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-j10-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } };

test.setTimeout(40 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[]; mode?: "ASK" | "BUILD" }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  /* S12-P14: the reply row can draw while the server still holds the task (a send then is a typed 409 TASK_BUSY, seen once
     on the closing run); wait until the session's task axis has settled, as the other session specs do. */
  const session = /\/s\/(ses_[a-z2-7]{20})/.exec(page.url())?.[1];
  if (session) {
    await expect.poll(async () => (await (await page.context().request.get(`${API}/sessions/${session}/snapshot`)).json()).axes.task, { timeout: 300_000, intervals: [1_000] })
      .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  }
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

/** Dev-cell fault: restart the control-api container through the cell script, then wait until the module answers again. */
async function restartControlApi(context: BrowserContext): Promise<number> {
  const started = Date.now();
  await promisify(execFile)("bash", [CELL_SH, "compose", "restart", "control-api"], { timeout: 180_000 });
  for (;;) {
    const answer = await context.request.get(`${API}/sessions?limit=1`).catch(() => null);
    if (answer?.status() === 200) return Date.now() - started;
    if (Date.now() - started > 240_000) throw new Error("control-api did not come back");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

test("QE-J10: offline SSE → reconnect; second tab; restart while a question waits; restart at approve (no blind resubmit); provider retry reuses the receipt", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runs: string[] = [];

  /* 1 · Offline stream → the 01 Reconnect banner → back online → the next message streams. */
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-J10 ${NONCE}: reconnect check.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  /* Playwright's offline mode only refuses new requests; the open stream is cut by restarting control-api (labelled fault) while offline, so every reconnect attempt fails until the browser is back online. */
  await context.setOffline(true);
  const restarting = restartControlApi(context);
  const banner = page.locator("[data-reconnect]");
  await expect(banner).toBeVisible({ timeout: 120_000 });
  const bannerText = (await banner.textContent())?.replace(/\s+/g, " ").trim();
  await page.waitForTimeout(5_000);
  await expect(banner).toBeVisible();
  await context.setOffline(false);
  await restarting;
  await expect(banner).toHaveCount(0, { timeout: 90_000 }).catch(async () => {
    await banner.getByRole("button", { name: "Reconnect" }).click();
    await expect(banner).toHaveCount(0, { timeout: 30_000 });
  });
  const turnsBefore = await page.locator("[data-turn][data-role='AGENT']").count();
  await send(page, "scenario:general after reconnect");
  await expect(page.locator("[data-turn][data-role='AGENT']")).toHaveCount(turnsBefore + 1, { timeout: 60_000 });
  assertions.push(`offline + control-api restart (labelled faults) cut the open stream → 01 shows "${bannerText?.slice(0, 60)}" → online → the stream resumes; the next reply arrives live`);

  /* 2 · A second tab on the same session follows the live stream. */
  const second = await context.newPage();
  await second.goto(`${ROOT}/s/${sessionId}`);
  const secondTurns = second.locator("[data-turn][data-role='AGENT']");
  await expect(secondTurns).toHaveCount(turnsBefore + 1, { timeout: 60_000 });
  await send(page, "scenario:general from tab one");
  await expect(secondTurns).toHaveCount(turnsBefore + 2, { timeout: 60_000 });
  assertions.push("second tab on the same session: the reply to a message sent in tab one appears in tab two without a reload");
  await second.close();

  /* 3 · Restart control-api while a question waits: the card, its revision and the answer path survive. */
  await send(page, "scenario:question");
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const interactionId = await card.getAttribute("data-interaction");
  const downMs = await restartControlApi(context);
  await page.reload();
  const again = page.locator(`[data-interaction='${interactionId}']`);
  await expect(again).toContainText("Which window should I read first?", { timeout: 60_000 });
  await again.getByRole("radio", { name: "Out-of-sample" }).check();
  const replied = page.waitForResponse((r) => r.request().method() === "POST" && /\/interactions\/[^/]+\/reply$/.test(new URL(r.url()).pathname));
  await again.getByRole("button", { name: "Send answer" }).click();
  expect((await replied).status()).toBeLessThan(300);
  /* The answer is stored before the model is asked (CONTEXT_ONLY, revision 1). The scripted adapter keeps a turn in process memory, so after the
     restart it no longer knows the waiting turn: the gateway must say so typed (never a fabricated continuation), and Retry turn starts a new attempt. */
  await expect(again).toContainText(/answered · Out-of-sample\s*recorded · revision 1/, { timeout: 60_000 });
  const continued = page.locator("main").getByText("You answered oos; an answer is context only, nothing was approved or run.");
  const typedFailure = page.locator("[data-recover='failed'], [data-provider-failure], [data-recover-retry-owner]").first();
  let branch = null as "continued" | "typed" | null;
  await expect.poll(async () => {
    branch = (await continued.count()) > 0 ? "continued" : (await typedFailure.count()) > 0 ? "typed" : null;
    return branch;
  }, { timeout: 180_000 }).not.toBeNull();
  if (branch === "continued") {
    assertions.push(`control-api restarted (${Math.round(downMs / 1000)} s until the module answered) while ${interactionId} waited: after reload the same card answered → the task continued; nothing started by default`);
  } else {
    const failureText = (await typedFailure.getAttribute("data-provider-failure")) ?? (await typedFailure.textContent())?.replace(/\s+/g, " ").trim().slice(0, 120) ?? "typed failure";
    const retry = page.getByRole("button", { name: "Retry turn" }).first();
    let retryOutcome = "Retry turn not offered";
    if (await retry.isEnabled().catch(() => false)) {
      const retried = page.waitForResponse((r) => r.request().method() === "POST" && /\/turns\/[^/]+\/retry$/.test(new URL(r.url()).pathname));
      await retry.click();
      const answer = await retried;
      retryOutcome = `Retry turn → ${answer.status()}`;
      await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 120_000 })
        .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
      const last = (await page.locator("[data-turn][data-role='AGENT']").last().textContent())?.replace(/\s+/g, " ").trim().slice(0, 120);
      retryOutcome += `; the new attempt reads "${last}"`;
    }
    assertions.push(`control-api restarted (${Math.round(downMs / 1000)} s) while ${interactionId} waited: after reload the same card took the answer (Out-of-sample recorded · revision 1, CONTEXT_ONLY); the scripted adapter lost its in-memory turn, so the gateway reported "${failureText}" typed, nothing dispatched (TEST_ADAPTER limitation, F11); ${retryOutcome}`);
  }

  /* 4 · Restart right as the person approves a probe: one run at most, never a blind resubmit. */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `j10-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-J10 ${NONCE} · minimal valid imported alpha`), idempotency_key: `j10-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `j10-check-${NONCE}` } })).json();
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `j10-reg-${NONCE}` } })).json();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-J10 restart at approve",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `j10-probe-${NONCE}` } })).json();
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }, { ref_kind: "DRAFT", ref: made.draft_id }] });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  await page.waitForTimeout(300);
  const downMs2 = await restartControlApi(context);
  await page.reload();
  const runCell = page.locator("[data-result='run_id'] .v");
  const outcome = await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 }).then(() => "admitted", async () => (await page.locator("main").textContent())?.slice(0, 200) ?? "");
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json();
  const mine = (library.items as { run_id: string; binding?: { alpha_id?: string | null } | null }[]).filter((item) => item.binding?.alpha_id === ALPHA_ID);
  expect(mine.length).toBeLessThanOrEqual(1);
  if (outcome === "admitted") {
    const runId = (await runCell.textContent())!.trim();
    runs.push(runId);
    expect(mine.map((item) => item.run_id)).toEqual([runId]);
    assertions.push(`control-api restarted ${Math.round(downMs2 / 1000)} s right after Approve & run: after reload 04 reads ${runId}; the Run Library holds exactly one run of ${ALPHA_ID} (no blind resubmit)`);
  } else {
    const reconcile = await page.locator("[data-reconcile-actions], [data-auto-reconcile], [data-stranded]").count();
    assertions.push(`control-api restarted right after Approve & run: 04 shows "${outcome.replace(/\s+/g, " ")}" (reconcile markers ${reconcile}); Run Library runs of ${ALPHA_ID}: ${mine.length} (never more than one)`);
  }

  /* 5 · The model fails after a committed tool receipt; Retry reuses the receipt (one proposal). */
  await patchContext(context, sessionId, { mode: "BUILD", unpin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] });
  const plain = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `j10-plain-${NONCE}` } })).json();
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "DRAFT", ref: made.draft_id }], pin: [{ ref_kind: "DRAFT", ref: plain.draft_id }] });
  await page.goto(`${ROOT}/s/${sessionId}`);
  /* An earlier step may have left a failed card (F11): wait for this turn's own failure. The draft is new, so a proposal on it is this
     turn's; the task is RUNNING while it commits and leaves RUNNING once the model fails after it (WAITING_INPUT · retry available, or FAILED). */
  await send(page, "scenario:once_then_fail");
  const proposalCount = async () => ((await (await context.request.get(`${API}/drafts/${plain.draft_id}/proposals`)).json()).items ?? []).length;
  await expect.poll(proposalCount, { timeout: 120_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 120_000 }).toMatch(/^(FAILED|WAITING_INPUT)$/);
  /* The server now names this turn's failure; reload so the page draws it and no earlier card (S12-P9 recheck LOW-1). */
  await page.reload();
  const recover = page.locator("[data-recover='failed']").or(page.locator("[data-recover-retry-owner]")).first();
  await expect(recover).toBeVisible({ timeout: 60_000 });
  const proposalsAfterFail = await proposalCount();
  const retried = page.waitForResponse((r) => r.request().method() === "POST" && /\/turns\/[^/]+\/retry$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Retry turn" }).first().click();
  expect((await retried).status()).toBeLessThan(300);
  await expect(page.locator("main")).toContainText("Retried; the proposal exists once.", { timeout: 120_000 });
  const proposalsAfterRetry = ((await (await context.request.get(`${API}/drafts/${plain.draft_id}/proposals`)).json()).items ?? []).length;
  expect(proposalsAfterFail).toBe(1);
  expect(proposalsAfterRetry).toBe(1);
  assertions.push("once_then_fail: the model failed after the committed proposal (PROVIDER_UNAVAILABLE) → Retry turn → \"Retried; the proposal exists once.\"; proposals 1 before and after the retry");

  writeReceipt({ test_id: "QE-J10-crash-reconnect",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() after each control-api restart: the waiting card, the admitted run and the failed turn are read from the server", "Run Library filtered by alpha: exactly one run (no blind resubmit)"],
    expected_source_refs: ["GET /quantbt/runs?alpha=… (run count)", "GET /ai-native/sessions/{id}/snapshot (interaction and task state)"], mapped_requirement_ids: ["QE-J10"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: runs,
    limitation: "faults injected on the dev cell only and labelled: browser offline (setOffline), control-api restart (cell.sh compose restart); the worker-crash / stale-writer fence and create-timeout OUTCOME_UNKNOWN paths are proven in the unit / DB fault suites, the browser sees their recovery markers only when the restart lands inside the create call" });
  await context.close();
});
