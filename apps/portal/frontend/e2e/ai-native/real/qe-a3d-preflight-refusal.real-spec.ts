/**
 * A3-D F41: a refused native preflight is stored as a command-stage receipt, not as a fake attempt; 04 says "preflight refused · no run created" with the receipt's status, code, gate and
 * retry-after; a retry keeps the earlier receipt unchanged. Lane BROWSER_QUANTBT_REAL.
 *
 * The labelled condition is the one of QE-P20B-quota-retry, the same way: cell-admin fills its preflight manifest quota through the public API (no SQL), so the dispatcher's own JIT preflight is
 * refused 503 RESEARCH_PREFLIGHT_UNAVAILABLE with details.gate and retry_after_seconds and the command settles WAITING_RESOURCE. What this spec adds: GET command carries `preflight_refusals[0]` with those
 * facts verbatim and no attempt row; 04's Results reads details.gate from the receipt (QE-P20B-quota-retry asserted that cell absent before F41); the Activity tab draws the receipt row; after the window the
 * person's Retry dispatch admits the run and the receipt is still there, identical, and the one attempt is the real send. The wait is the preflight TTL, up to 10 minutes.
 *
 * Setup through the API (not under test): the registered version, the experiment, the pin. Filling the quota is the labelled condition, not evidence.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.63.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-a3d-pfr-${NONCE}`;
const REFUSED_LINE = "preflight refused · no run created";
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const SHORT_WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-09-01T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.004" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
const RETRY_NOT_YET = "retry after TTL · no automatic retry";
const LABEL = "real quota filled on purpose through the public API, no SQL";

test.setTimeout(22 * 60_000);

type Refusal = { refusal_id: string; at_utc_ms: number; http_status: number | null; native_code: string | null; gate: string | null; retry_after_seconds: number | null; settled_state: string; reason_code: string; correlation_id: string };
type Command = { command_id: string; approval_id: string; client_intent_id: string; state: string; reason_code: string | null; run_id: string | null; seq: number; retry_after_seconds: number | null;
  attempts: { ordinal: number; preflight_token: string | null }[]; preflight_refusals?: Refusal[] };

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

const effective = async (context: BrowserContext, runId: string) => ((await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status ?? "") as string;
const tab = (page: Page, name: string) => page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name, exact: true });
const approvalsPosted = (network: { entries: { method: string; path: string }[] }, experimentId: string) => network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith(`/experiments/${experimentId}/approvals`)).length;

test("QE-A3D-preflight-refusal: a refused JIT preflight is a command-stage receipt (status, code, gate, retry-after; no attempt row), 04 reads it as preflight refused · no run created, and the person's retry keeps it unchanged", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const runs: string[] = [];
  let finished = false;
  let reached = "nothing yet";
  let toCancel: { command: string; run: string } | null = null;

  try {
    /* Setup. */
    const sessionId = await newSession(page, context, `QE-A3D ${NONCE}: a probe under a full preflight quota.`);
    const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `a3d-p-draft-${NONCE}` });
    const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
      source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-A3D ${NONCE} · minimal valid imported alpha`), idempotency_key: `a3d-p-save-${NONCE}` });
    const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a3d-p-val-${NONCE}` });
    expect(validation.outcome).toBe("PASS");
    const registration = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `a3d-p-reg-${NONCE}` });
    const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
    const probe = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-A3D ${NONCE}: the probe that meets the quota`, spec: { source, data: DATA, windows: SHORT_WINDOWS, random_seed: 11, baseline_run_id: null, pins: PINS }, idempotency_key: `a3d-p-x-${NONCE}` });
    const experimentId = probe.experiment.experiment_id as string;
    const plan = await getJson(context, `${API}/plans/${probe.experiment.head_plan_revision_id}`);
    const requested = plan.nodes[0].requested_spec as Record<string, unknown>;
    expect(requested.random_seed).toBe(11);
    const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] } });
    expect(pinned.status(), await pinned.text()).toBeLessThan(300);
    assertions.push(`setup (API, not under test): ${ALPHA_ID} registered; session ${sessionId} with probe ${experimentId}, the plan's requested spec read back with random_seed 11`);

    /* 04 before anything: the baseline of the screen. */
    await page.goto(`${ROOT}/verify/${sessionId}`);
    const cta = page.locator("[data-header-cta] button").first();
    await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
    await expect(cta).toBeEnabled({ timeout: 30_000 });
    const chip = page.locator("[data-activity-chip]").first();
    await expect(chip).toHaveText("awaiting approval", { timeout: 30_000 });
    expect(approvalsPosted(network, experimentId)).toBe(0);
    assertions.push(`baseline on 04 before the fill: chip "awaiting approval", Approve & run enabled, no approval posted`);

    /* The labelled condition: fill the quota, then read it refused. Each spec is distinct by random_seed, so no manifest is reused. */
    const h = await headers(context);
    const tokens: string[] = [];
    let refused: { status: number; code: string | null; gate: unknown; retry: unknown } | null = null;
    for (let index = 1; index <= 9 && refused === null; index += 1) {
      const response = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec: { ...requested, random_seed: 7000 + index } }, timeout: 120_000 });
      const text = await response.text();
      if (response.status() === 503) {
        const body = JSON.parse(text);
        const details = body.details ?? body.error?.details ?? {};
        refused = { status: 503, code: body.error?.code ?? body.code ?? null, gate: details.gate ?? null, retry: details.retry_after_seconds ?? null };
      } else {
        expect(response.status(), text.slice(0, 400)).toBe(201);
        tokens.push(JSON.parse(text).preflight_token as string);
      }
    }
    reached = `${tokens.length} preflights answered 201; refusal ${JSON.stringify(refused)}`;
    expect(refused, "the quota refused a preflight within 9 posts").not.toBeNull();
    expect(new Set(tokens).size, "distinct manifests").toBe(tokens.length);
    expect(tokens.length).toBeGreaterThan(0);
    expect(refused!.code).toBe("RESEARCH_PREFLIGHT_UNAVAILABLE");
    expect(refused!.gate).toBe("preflight_manifest_quota");
    expect(Number.isInteger(refused!.retry) && (refused!.retry as number) > 0 && (refused!.retry as number) <= 600, `retry_after ${String(refused!.retry)}`).toBe(true);
    assertions.push(`labelled condition, ${LABEL}: POST /api/v1/research/preflights as cell-admin, ${tokens.length} distinct specs → 201 with ${tokens.length} distinct tokens; the next POST → 503 ${refused!.code}, details.gate ${String(refused!.gate)}, retry_after_seconds ${String(refused!.retry)}`);

    /* The person's Approve & run meets the full quota. */
    const fullAt = Date.now();
    const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 180_000 });
    await cta.click();
    const approval = await approved;
    const approvalBody = await approval.json();
    expect(approval.status(), JSON.stringify(approvalBody).slice(0, 300)).toBeLessThan(300);
    const commandId = approvalBody.command.command_id as string;
    const quotaCommand = await getJson<Command>(context, `${API}/commands/${commandId}`);
    reached = `command ${commandId} state ${quotaCommand.state} reason ${quotaCommand.reason_code} retry_after ${quotaCommand.retry_after_seconds} run ${quotaCommand.run_id}`;
    console.log(`QUOTA-REACHED ${reached}`);
    expect([quotaCommand.state, quotaCommand.reason_code, quotaCommand.run_id], reached).toEqual(["WAITING_RESOURCE", "RESEARCH_PREFLIGHT_UNAVAILABLE", null]);
    const wait = quotaCommand.retry_after_seconds as number;
    expect(Number.isInteger(wait) && wait > 0 && wait <= (refused!.retry as number), `retry_after ${wait}`).toBe(true);
    assertions.push(`04 Approve & run (the person) → ${commandId} WAITING_RESOURCE RESEARCH_PREFLIGHT_UNAVAILABLE, retry_after_seconds ${wait}, run null: the dispatcher's own preflight was refused`);

    /* The quota view of 04, soft: the retry half must still run if one cell reads otherwise. */
    const quotaView = async () => {
      await expect.soft(chip).toHaveText("quota limited", { timeout: 60_000 });
      // A3-D F41 (DX-450): the stage chip names the receipt's native status ("preflight 503"); the words "preflight refused · no run created" are the Results note and the Activity row.
      await expect.soft(page.locator("[data-stage='preflight']")).toContainText(`preflight ${refused!.status}`, { timeout: 30_000 });
      await expect.soft(page.locator("[data-stage='run']")).toContainText("run blocked", { timeout: 30_000 });
      await expect.soft(page.locator("[data-result='preflight'] .v")).toContainText("RESEARCH_PREFLIGHT_UNAVAILABLE", { timeout: 30_000 });
      await expect.soft(page.locator("[data-result='retry_after_seconds'] .v")).toHaveText(String(wait), { timeout: 30_000 });
      await expect.soft(page.locator("[data-result='run_id'] .v")).toHaveText("UNBOUND", { timeout: 30_000 });
      await expect.soft(page.locator("[data-next-line]").first()).toContainText("Next: retry after TTL → 04 Verify", { timeout: 30_000 });
    };
    /* F41: the receipt, not a fake attempt. */
    expect(quotaCommand.attempts, "a refused preflight writes no attempt row").toEqual([]);
    const receipts = quotaCommand.preflight_refusals ?? [];
    expect(receipts.length, JSON.stringify(quotaCommand).slice(0, 400)).toBe(1);
    const first = receipts[0]!;
    expect([first.http_status, first.native_code, first.gate, first.settled_state, first.reason_code]).toEqual([503, "RESEARCH_PREFLIGHT_UNAVAILABLE", "preflight_manifest_quota", "WAITING_RESOURCE", "RESEARCH_PREFLIGHT_UNAVAILABLE"]);
    expect(first.retry_after_seconds).toBe(wait);
    expect(first.refusal_id).toMatch(/^pfr_[a-z2-7]{20}$/);
    expect(first.correlation_id.length).toBeGreaterThan(0);
    assertions.push(`GET command after the refusal: attempts [] (no fake attempt), preflight_refusals 1: ${first.refusal_id} 503 ${first.native_code} gate ${first.gate} retry_after ${first.retry_after_seconds} settled ${first.settled_state} correlation ${first.correlation_id}`);

    await quotaView();
    await expect(page.locator("[data-result='details.gate'] .v"), "04 reads the gate from the receipt (F41)").toHaveText("preflight_manifest_quota", { timeout: 30_000 });
    await tab(page, "Activity").click();
    const receiptRow = page.locator("[data-activity-row='verify']").filter({ hasText: "preflight refused" }).filter({ hasText: REFUSED_LINE });
    await expect(receiptRow).toHaveCount(1, { timeout: 30_000 });
    await expect(receiptRow).toContainText(`503 RESEARCH_PREFLIGHT_UNAVAILABLE · gate preflight_manifest_quota · retry after ${wait} s`);
    await tab(page, "Conversation").click();
    assertions.push(`04: Results details.gate preflight_manifest_quota (read from the receipt); Activity row "preflight refused" with "${REFUSED_LINE} · 503 RESEARCH_PREFLIGHT_UNAVAILABLE · gate preflight_manifest_quota · retry after ${wait} s"`);
    const retry = page.getByRole("button", { name: "Retry dispatch" });
    await expect.soft(retry).toBeDisabled({ timeout: 30_000 });
    await expect.soft(page.locator("main")).toContainText(RETRY_NOT_YET, { timeout: 30_000 });
    assertions.push(`quota view on 04: chip "quota limited", stage chips "preflight ${refused!.status}" and "run blocked", result cells preflight RESEARCH_PREFLIGHT_UNAVAILABLE, retry_after_seconds ${wait} = GET command, run_id UNBOUND, next line "Next: retry after TTL → 04 Verify"; Retry dispatch disabled with "${RETRY_NOT_YET}"`);

    await page.reload();
    await quotaView();
    persistence.push(`page.reload() on 04 in the quota view: chip, cells and retry_after_seconds ${wait} read again from the server`);

    /* The server's own gate: the button is disabled, so this one is the API. */
    const early = await context.request.post(`${API}/commands/${commandId}/dispatch`, { headers: await headers(context), data: { expected_command_seq: quotaCommand.seq, idempotency_key: `a3d-p-early-${NONCE}` } });
    const earlyBody = await early.json();
    expect.soft([early.status(), earlyBody.error?.code ?? earlyBody.code]).toEqual([409, "RETRY_NOT_YET"]);
    const afterEarly = await getJson<Command>(context, `${API}/commands/${commandId}`);
    expect.soft([afterEarly.state, afterEarly.seq, afterEarly.run_id]).toEqual(["WAITING_RESOURCE", quotaCommand.seq, null]);
    assertions.push(`early dispatch (API, no screen can send it): ${early.status()} ${earlyBody.error?.code ?? earlyBody.code}; GET command unchanged, seq ${afterEarly.seq}`);

    /* The window. The page's own timer opens the button; a reload is the fallback and is reported if it was needed. */
    let reloadedForButton = false;
    await expect(retry).toBeEnabled({ timeout: (wait + 60) * 1_000 }).catch(async () => {
      reloadedForButton = true;
      await page.reload();
      await expect(retry).toBeEnabled({ timeout: 60_000 });
    });
    const waited = Math.round((Date.now() - fullAt) / 1_000);
    expect(waited, "the button did not open before the window").toBeGreaterThanOrEqual(wait - 5);
    const beforeClick = await getJson<Command>(context, `${API}/commands/${commandId}`);
    expect([beforeClick.state, beforeClick.seq, beforeClick.run_id], "nothing was sent by itself during the window").toEqual(["WAITING_RESOURCE", quotaCommand.seq, null]);
    const approvalsBefore = approvalsPosted(network, experimentId);
    expect(approvalsBefore).toBe(1);
    assertions.push(`after ${waited} s Retry dispatch opens (${reloadedForButton ? "only after a page reload: the page's timer did not open it within 60 s of the window" : "by the page's own timer, no reload"}); GET command still WAITING_RESOURCE, seq ${beforeClick.seq}, run null: nothing was sent by itself`);

    /* The person's retry, on the same permit. */
    const dispatched = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/commands/${commandId}/dispatch`, { timeout: 120_000 });
    await retry.click();
    const dispatch = await dispatched;
    expect(dispatch.status(), await dispatch.text().catch(() => "")).toBe(202);
    const sentKeys = Object.keys(dispatch.request().postDataJSON() as Record<string, unknown>).sort();
    expect(sentKeys).toEqual(["expected_command_seq", "idempotency_key"]);
    await expect.poll(async () => { const current = await getJson<Command>(context, `${API}/commands/${commandId}`); return current.run_id ?? current.state; }, { timeout: 180_000, intervals: [2_000] }).toMatch(/^rrun_[0-9a-f]{32}$/);
    const retried = await getJson<Command>(context, `${API}/commands/${commandId}`);
    reached = `after Retry dispatch: command ${commandId} state ${retried.state} run ${retried.run_id}`;
    console.log(`QUOTA-REACHED ${reached}`);
    expect(retried.command_id).toBe(quotaCommand.command_id);
    expect(retried.approval_id).toBe(quotaCommand.approval_id);
    expect(retried.client_intent_id).toBe(quotaCommand.client_intent_id);
    expect(retried.state).toBe("ADMITTED");
    expect(retried.preflight_refusals ?? [], "the retry keeps the earlier receipt, unchanged").toEqual([first]);
    expect(retried.attempts.length, "one attempt: the real send of the retry").toBe(1);
    expect(retried.attempts[0]!.preflight_token).not.toBeNull();
    assertions.push(`after the retry: preflight_refusals still [${first.refusal_id}] byte-equal to the first read; attempts 1 (the real send, token present)`);
    expect(approvalsPosted(network, experimentId), "no second approval").toBe(approvalsBefore);
    const runId = retried.run_id as string;
    runs.push(runId);
    toCancel = { command: commandId, run: runId };
    assertions.push(`Retry dispatch (the person) → POST dispatch 202 with only ${sentKeys.join(" and ")}; GET command: the same ${retried.command_id}, the same approval ${retried.approval_id}, the same intent ${retried.client_intent_id}, ADMITTED ${runId}; POST approvals ${approvalsBefore} before and after`);

    await page.reload();
    await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 120_000 });
    await expect(chip).not.toHaveText("quota limited", { timeout: 60_000 });
    await tab(page, "Activity").click();
    await expect(page.locator("[data-activity-row='verify']").filter({ hasText: REFUSED_LINE })).toHaveCount(1, { timeout: 30_000 });
    await tab(page, "Conversation").click();
    persistence.push(`page.reload() on 04 after the retry: the run cell reads ${runId}, the chip left the quota view, the Activity tab still draws the one "preflight refused" receipt row`);
    await expect.poll(async () => TERMINAL.has(await effective(context, runId)), { timeout: 8 * 60_000, intervals: [3_000] }).toBe(true);
    toCancel = null;
    assertions.push(`the run reached its end: ${await effective(context, runId)}; the actor's pacing slot is free, and the manifests still live expire by themselves`);
    finished = true;
  } finally {
    if (toCancel) {
      const answer = await context.request.post(`${API}/commands/${toCancel.command}/cancel-run`, { headers: await headers(context), data: { idempotency_key: `a3d-p-clean-${NONCE}` } }).catch(() => null);
      assertions.push(`cleanup (API, not under test): cancel-run ${toCancel.run} → ${answer ? answer.status() : "no answer"}`);
    }
    writeReceipt({
      test_id: "QE-A3D-preflight-refusal",
      mapped_requirement_ids: ["F41", "QF-04-20"],
      lane: "BROWSER_QUANTBT_REAL",
      status: finished && test.info().errors.length === 0 ? "PASS" : "FAIL",
      actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      assertions: finished ? assertions : [...assertions, `not finished, last reached: ${reached}`],
      network: network.entries, canonical_run_refs: runs, persistence_assertion_refs: persistence,
      expected_source_refs: [`GET ${API}/commands/{id} (state, reason, retry_after_seconds, approval, intent, seq)`, "POST /api/v1/research/preflights answers", "POST commands/{id}/dispatch request and answer", "GET /research/runs/{id}/progress"],
      limitation: `${LABEL}: the same labelled fill as QE-P20B-quota-retry; the lead must allow it for this spec too before it runs. Setup through the API; the early dispatch is API because the button is disabled. It ran once on this cell`,
    });
    await context.close();
  }
});
