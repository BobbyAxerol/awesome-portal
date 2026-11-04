/**
 * 05 prepare rows (A2 §9.8). Lane BROWSER_DOMAIN_REAL: nothing is approved and no run is made.
 *
 *  QF-05-17 · Actions › `Test this claim` and `Quick QuantBT probe`: each prepares an experiment on the head plan's registered version and opens 04 on it.
 *
 * Setup through the API (not under test): registration, one experiment, pins.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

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

const ALPHA_ID = `qe-p19d-prep-${NONCE}`;

test("QE-P19D-read-prepare: Test this claim and Quick QuantBT probe prepare on 05 and open 04 on the same registered version", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: prepare from a readout.`);
  const { source } = await registerVersion(context, sessionId, ALPHA_ID, VERSION, "p19d-prep");
  const question = `QE-P19D ${NONCE}: does the rule hold out of sample?`;
  const first = await postJson(context, "/experiments", { session_id: sessionId, question, spec: { source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: PINS }, idempotency_key: `p19d-prep-first-${NONCE}` });
  const firstId = first.experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: firstId }, { ref_kind: "ALPHA", ref: ALPHA_ID }] });
  assertions.push(`setup (API, not under test): ${ALPHA_ID} registered as ${source.alpha_version_id}; experiment ${firstId}; pins`);

  const rows = ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as { action_id: string; enabled: boolean; target_ref: string | null }[]).filter((row) => row.action_id === "drafts.create");
  expect(rows.map((row) => row.target_ref)).toContain(source.alpha_version_id);
  assertions.push(`snapshot drafts.create rows, in order: ${JSON.stringify(rows.map((row) => [row.enabled, row.target_ref]))}`);

  const prepareWith = async (label: "Test this claim" | "Quick QuantBT probe") => {
    await page.goto(`${ROOT}/read-results/${sessionId}`);
    await expect(page.locator("[data-memory-readout]").first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Actions" }).click();
    const control = page.getByRole("button", { name: label });
    await expect(control).toBeEnabled({ timeout: 60_000 });
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments`);
    await control.click();
    const response = await posted;
    expect(response.status(), await response.text()).toBeLessThan(300);
    const id = (await response.json()).experiment.experiment_id as string;
    await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
    const read = await getJson(context, `${API}/experiments/${id}`);
    expect(read.commands ?? []).toEqual([]);
    const head = read.experiment.head_plan_revision_id as string;
    /* The experiment detail names no source; the head plan's spec does. */
    const plan = await getJson(context, `${API}/plans/${head}`);
    expect(plan.spec.source.alpha_version_id).toBe(source.alpha_version_id);
    expect(plan.spec.source.digest).toBe(source.digest);
    await expect(page.locator("main")).toContainText(head, { timeout: 60_000 });
    await page.reload();
    await expect(page.locator("main")).toContainText(head, { timeout: 60_000 });
    assertions.push(`Actions › ${label} → POST experiments ${response.status()} ${id}, question "${read.experiment.question}", source ${source.alpha_version_id}; 04 draws its plan ${head}, also after page.reload(); no command`);
    return read;
  };
  const claim = await prepareWith("Test this claim");
  expect(claim.experiment.question).toBe(question);
  const quick = await prepareWith("Quick QuantBT probe");
  expect(quick.experiment.experiment_id).not.toBe(claim.experiment.experiment_id);
  expect(quick.experiment.question).toContain(source.alpha_version_id);

  writeReceipt({ test_id: "QE-P19D-read-prepare", mapped_requirement_ids: ["QF-05-17"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() of 04 on each prepared experiment", "GET experiments/{id} after each prepare"],
    expected_source_refs: ["GET sessions/{id}/snapshot", "POST experiments responses", "GET experiments/{id}"],
    limitation: "registration, the first experiment and pins through the API (setup); no review on this scope, so the claim is the readout's question" });
  await context.close();
});
