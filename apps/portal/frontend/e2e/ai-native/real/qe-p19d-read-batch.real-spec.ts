/**
 * QF-05-18 · 05 Actions › Run this batch (S10-A1, F10-02): `experiments.dispatch_remaining` from the readout, then 04. Lane BROWSER_QUANTBT_REAL
 * (a 2-node batch runs).
 *
 * Before an approval the row is disabled with its reason. After the approval (and once the first node's run has left the heavy slot) the row
 * dispatches exactly one node: 202, 04 Verify on that experiment, counts equal to the server's, kept after a reload.
 *
 * S12-P29H (F34): a head nobody approved is not an expired one. The rows, the words on 05 and route 12 are pinned on that state, and a revoke of an approval
 * id the reader cannot hold is the same neutral 404 whether the id exists or not.
 *
 * Setup through the API (not under test): the registered version, the batch plan, the approval, the pins.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.40.${Number.parseInt(NONCE, 36) % 100000}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/* As QE-J06: the template's contract and parameters with a rule that is always exposed, so a run has trades. Illustrative test bytes, not an alpha. */
const ALTERNATING = [
  "    known = close[:-1]",
  "    if len(known) <= fast or fast < 1:",
  "        return {\"schema_version\": \"research.imported-signal-notional-output.v1\", \"signal_notional\": 0.0}",
  "    target = notional if known[-1] >= known[-1 - fast] else -notional",
  "    if slow < 1 or gate < 0:",
  "        target = 0.0",
  "    return {\"schema_version\": \"research.imported-signal-notional-output.v1\", \"signal_notional\": target}",
].join("\n");
function sourceBytes(version: string, tag: string): string {
  const weighted = unitWeight(TEMPLATE);
  const head = weighted.slice(0, weighted.indexOf("    known = close[:-1]"));
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P19D ${tag} ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.002" } };
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };

test.setTimeout(40 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[]; mode?: "ASK" | "BUILD" }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

/** Setup (API, not under test): one registered DRAFT version of a new alpha, its draft in this session. */
async function registerVersion(context: BrowserContext, sessionId: string, alphaId: string, version: string, tag: string) {
  const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `${tag}-draft-${NONCE}` });
  const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(version, tag), idempotency_key: `${tag}-save-${NONCE}` });
  const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `${tag}-check-${NONCE}` });
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `${tag}-reg-${NONCE}` });
  return { draftId: made.draft_id as string, source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id as string, digest: validation.source_digest as string } };
}

const ALPHA_ID = `qe-p19d-batch-${NONCE}`;

test("QE-P19D-read-batch: Run this batch on 05 is the server's dispatch_remaining row: one node dispatched, 04 opened on that experiment", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: a batch from 05.`);
  const { source } = await registerVersion(context, sessionId, ALPHA_ID, VERSION, "p19d-batch");
  const created = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-P19D ${NONCE}: does fast 8 beat fast 10?`, idempotency_key: `p19d-x-${NONCE}` });
  const experimentId = created.experiment.experiment_id as string;
  const plan = await postJson(context, `/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: created.experiment.head_plan_revision_id ?? null,
    spec: { kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 7, window_sets: [{ window_key: "w1", windows: W1 }], baseline_config_key: "a",
      configs: [{ config_key: "a", source, pins: PINS, label: "fast 10" }, { config_key: "b", source, pins: { ...PINS, fast: 8 }, label: "fast 8" }], reuse: [], dispatch_order: null, derive_from: null },
    idempotency_key: `p19d-plan-${NONCE}` });
  expect(plan.compilation_status, JSON.stringify(plan).slice(0, 400)).toBe("READY_TO_APPROVE");
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "ALPHA", ref: ALPHA_ID }] });
  assertions.push(`setup (API, not under test): ${ALPHA_ID} registered as ${source.alpha_version_id}; 2-node batch ${experimentId} compiled READY_TO_APPROVE; pins`);

  type Row = { action_id: string; enabled: boolean; reason_code: string; reason_detail?: string | null; target_ref: string | null };
  const snapshotRows = async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as Row[];
  const snapshotRow = async () => (await snapshotRows()).find((row) => row.action_id === "experiments.dispatch_remaining")!;

  /* 1 · Not approved: the row says why. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-memory-readout]").first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Actions" }).click();
  const blocked = await snapshotRow();
  expect(blocked.enabled).toBe(false);
  const absent = page.getByRole("button", { name: "Run this batch" });
  await expect(absent).toBeDisabled({ timeout: 30_000 });
  const reasonId = await absent.getAttribute("aria-describedby");
  const reason = reasonId ? ((await page.locator(`[id="${reasonId}"]`).textContent()) ?? "").trim() : "";
  expect(reason.length).toBeGreaterThan(0);
  assertions.push(`before the approval the snapshot row is disabled (${blocked.reason_code}); Run this batch disabled, "${reason}"`);

  /* F34: never approved reads as that, on the row and on 05; the three rows are read from the same snapshot. Route 12 and the revoke below are API, not a screen step. */
  expect([blocked.reason_code, blocked.reason_detail]).toEqual(["AI_NATIVE_REASON_NOT_IN_PHASE", "not approved yet"]);
  expect(reason).toBe("Run this batch · not approved yet");
  expect(JSON.stringify(blocked)).not.toContain("APPROVAL_EXPIRED");
  expect(await page.content(), "the DOM of 05, attributes included").not.toContain("APPROVAL_EXPIRED");
  const rowsBefore = await snapshotRows();
  const before = (id: string) => rowsBefore.find((row) => row.action_id === id);
  expect([before("experiments.start_continuation")?.enabled, before("experiments.start_continuation")?.reason_code, before("experiments.start_continuation")?.reason_detail])
    .toEqual([false, "AI_NATIVE_REASON_NOT_IN_PHASE", "not approved yet"]);
  /* No approval, so no command: the row stops at its first gate and never reaches the approval axis. */
  expect([before("commands.retry_dispatch")?.enabled, before("commands.retry_dispatch")?.reason_code, before("commands.retry_dispatch")?.reason_detail ?? null])
    .toEqual([false, "AI_NATIVE_REASON_NO_COMMAND", null]);
  expect(rowsBefore.filter((row) => row.reason_code === "AI_NATIVE_REASON_APPROVAL_EXPIRED").map((row) => row.action_id), "no row of a never-approved head reads expired").toEqual([]);
  const refusedDispatch = await context.request.post(`${API}/experiments/${experimentId}/dispatch`, { headers: await headers(context), data: { plan_revision_id: plan.plan_revision_id, idempotency_key: `p19d-none-${NONCE}` } });
  const refusedBody = await refusedDispatch.json();
  expect([refusedDispatch.status(), refusedBody.error?.code], JSON.stringify(refusedBody).slice(0, 300)).toEqual([409, "NOTHING_TO_DISPATCH"]);
  expect((await getJson(context, `${API}/experiments/${experimentId}`)).commands, "route 12 wrote nothing").toEqual([]);
  assertions.push(`never approved: GET snapshot experiments.dispatch_remaining and experiments.start_continuation read AI_NATIVE_REASON_NOT_IN_PHASE "not approved yet", commands.retry_dispatch AI_NATIVE_REASON_NO_COMMAND (no command to retry); no row reads APPROVAL_EXPIRED and neither does the DOM of 05; API only: POST experiments/{id}/dispatch answers 409 NOTHING_TO_DISPATCH, GET experiments/{id} holds no command`);

  /* 2 · Approved (setup), first node admitted by the approval or waiting; the row opens once nothing is in flight. */
  const approval = await postJson(context, `/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest,
    node_ids: plan.nodes.map((node: { node_id: string }) => node.node_id), consent: CONSENT, idempotency_key: `p19d-approve-${NONCE}` });
  assertions.push(`setup (API): batch approved ${JSON.stringify(approval).slice(0, 120)}`);

  /* F34, neutrality (DX-P29B-2): an id nobody holds and this approval read from another workspace answer alike. API, not a screen step; both are refused, nothing moves. */
  const approvalId = approval.approval.approval_id as string;
  const unknownRevoke = await context.request.post(`${API}/approvals/apv_${"a".repeat(20)}/revoke`, { headers: await headers(context), data: { idempotency_key: `p19d-unknown-${NONCE}` } });
  const outsider = await signedIn(browser, "cell-outsider");
  const foreignRevoke = await outsider.request.post(`${API}/approvals/${approvalId}/revoke`, { headers: await headers(outsider), data: { idempotency_key: `p19d-foreign-${NONCE}` } });
  const [unknownBody, foreignBody] = [await unknownRevoke.json(), await foreignRevoke.json()];
  await outsider.close();
  expect([unknownRevoke.status(), unknownBody.error?.code], JSON.stringify(unknownBody).slice(0, 300)).toEqual([404, "APPROVAL_NOT_READABLE"]);
  expect([foreignRevoke.status(), foreignBody.error?.code], JSON.stringify(foreignBody).slice(0, 300)).toEqual([404, "APPROVAL_NOT_READABLE"]);
  expect(foreignBody.error?.message, "the two refusals carry the same words").toBe(unknownBody.error?.message);
  assertions.push(`API only: POST approvals/{id}/revoke of an id nobody holds and, as cell-outsider, of ${approvalId}: both 404 APPROVAL_NOT_READABLE with the same message`);
  await expect.poll(async () => (await snapshotRow()).enabled, { timeout: 20 * 60_000, intervals: [5_000] }).toBe(true);
  const open = await snapshotRow();
  expect(open.target_ref).toBe(plan.plan_revision_id);
  const countsBefore = (await getJson(context, `${API}/experiments/${experimentId}`)).counts as { admitted_new_runs: number; not_started_nodes: number };
  /* Pacing is per actor: a click while any run of cell-admin is active is refused (409, nothing sent) and the page says so; the person clicks again once it ended. */
  let dispatchResponse: Response | null = null;
  const paced: string[] = [];
  const deadline = Date.now() + 20 * 60_000;
  while (dispatchResponse === null) {
    await page.reload();
    await expect(page.locator("[data-memory-readout]").first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Actions" }).click();
    const run = page.getByRole("button", { name: "Run this batch" });
    await expect(run).toBeEnabled({ timeout: 60_000 });
    await expect(run).toHaveAttribute("title", /experiments\.dispatch_remaining/);
    const dispatched = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments/${experimentId}/dispatch`);
    await run.click();
    const answer = await dispatched;
    if (answer.status() === 202) {
      dispatchResponse = answer;
      break;
    }
    const refusal = await answer.json();
    expect(answer.status(), JSON.stringify(refusal)).toBe(409);
    expect(refusal.error.code).toBe("DISPATCH_PACING_ACTIVE");
    /* The popover closed on the pick; its row keeps the reason for the next open (DEFECTS.md D6). */
    await expect(run).toBeHidden({ timeout: 30_000 });
    await page.getByRole("button", { name: "Actions" }).click();
    await expect(page.locator("[data-prepare-refusal]")).toContainText("another AI run is still active · one node per request · nothing was sent", { timeout: 30_000 });
    paced.push(`${(refusal.details?.active_run_ids ?? []).join(",")}`);
    expect(Date.now(), "another run of this actor stayed active for 20 minutes").toBeLessThan(deadline);
    await page.waitForTimeout(20_000);
  }
  if (paced.length > 0) assertions.push(`Run this batch while another run of this actor was active: 409 DISPATCH_PACING_ACTIVE ${paced.length} time(s), the reopened Actions row said why, nothing sent (${paced[0]})`);
  const dispatch = await dispatchResponse.json();
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(plan.plan_revision_id, { timeout: 60_000 });
  assertions.push(`after the approval, snapshot row enabled at ${plan.plan_revision_id}, counts before ${JSON.stringify(countsBefore)}; Actions › Run this batch → POST dispatch 202 "${dispatch.label}" · ${dispatch.command?.command_id} ${dispatch.command?.state}; 04 of ${sessionId} on ${experimentId}`);

  /* 3 · One node, read back. */
  await expect.poll(async () => ((await getJson(context, `${API}/experiments/${experimentId}`)).counts as { admitted_new_runs: number }).admitted_new_runs, { timeout: 180_000, intervals: [3_000] }).toBe(countsBefore.admitted_new_runs + 1);
  const countsAfter = (await getJson(context, `${API}/experiments/${experimentId}`)).counts as { admitted_new_runs: number; not_started_nodes: number };
  await page.reload();
  const counts = page.locator("[data-result='counts'] .v");
  await expect(counts).toContainText(`admitted ${countsAfter.admitted_new_runs}`, { timeout: 60_000 });
  const posts = network.entries.filter((entry) => entry.method === "POST" && entry.path === `${API}/experiments/${experimentId}/dispatch`);
  expect(posts).toHaveLength(paced.length + 1);
  assertions.push(`GET experiments/{id} admitted ${countsBefore.admitted_new_runs} → ${countsAfter.admitted_new_runs}, not started ${countsAfter.not_started_nodes}; after page.reload() 04 counts "${((await counts.textContent()) ?? "").trim()}"; ${posts.length} dispatch POST(s), ${paced.length} of them refused by pacing`);

  const detail = await getJson(context, `${API}/experiments/${experimentId}`);
  const runs = JSON.stringify(detail).match(/rrun_[0-9a-f]{32}/g) ?? [];
  writeReceipt({ test_id: "QE-P19D-read-batch", mapped_requirement_ids: ["QF-05-18"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [...new Set(runs)],
    persistence_assertion_refs: ["page.reload() of 04: counts", "GET experiments/{id}: admitted_new_runs"],
    expected_source_refs: ["snapshot available_actions experiments.dispatch_remaining", "POST experiments/{id}/dispatch response", "GET experiments/{id} counts"],
    limitation: "registration, plan, approval and pins through the API (setup); the approval is the person's on 04 in QE-J06" });
  await context.close();
});
