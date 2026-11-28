/**
 * 05 on an experiment of its own (A2 §9.7, S05:112). Lane BROWSER_QUANTBT_REAL (one probe run is made, approved by the person on 04).
 *
 *  QF-05-12 · the readout card against GET sessions/{id}/readout field by field, with typed absences; the Results dock (claims, sampling, window,
 *             execution facts) against the Evidence Hub and requested spec; a reload.
 *
 * Setup through the API (not under test): the registered version, the probe experiment and the pins. The approval is the person's click on 04.
 *
 * A4-D (D3, AR-2): when the Hub publishes `core.native_execution` (a native imported profile admitted) the dock's two
 * execution rows must be the server values with their unit and their source in the title; until then the absence branch
 * runs unchanged and the receipt names the value branch BLOCKED with its owner.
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

const ALPHA_ID = `qe-p19d-read-${NONCE}`;

test("QE-P19D-read-readout: the readout card and the results dock equal the server's readout and evidence, before and after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: read a probe of my own.`);
  const { source } = await registerVersion(context, sessionId, ALPHA_ID, VERSION, "p19d-read");
  const question = `QE-P19D ${NONCE}: does the rule hold out of sample?`;
  const probe = await postJson(context, "/experiments", { session_id: sessionId, question, spec: { source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: PINS }, idempotency_key: `p19d-probe-${NONCE}` });
  const experimentId = probe.experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "ALPHA", ref: ALPHA_ID }] });
  assertions.push(`setup (API, not under test): ${ALPHA_ID} registered as ${source.alpha_version_id}; experiment ${experimentId} with its question; pins`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 60_000 });
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run");
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  expect((await approved).status()).toBeLessThan(300);
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  const runId = ((await page.locator("[data-result='run_id'] .v").textContent()) ?? "").trim();
  await expect.poll(async () => ((await page.locator("[data-result='evidence'] .v").allTextContents())[0] ?? "").trim(), { timeout: 20 * 60_000, intervals: [5_000] }).toMatch(/^(AVAILABLE|PARTIAL)/);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }] });
  assertions.push(`04 Approve & run (the person) → ${runId}, evidence published; setup (API): RUN pinned`);

  /* 1 · The readout card, row by row, against the server's readout. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const card = page.locator("[data-memory-readout]").first();
  await expect(card).toBeVisible({ timeout: 60_000 });
  const rowsOf = async () => Object.fromEntries(await card.locator("[data-readout-row]").evaluateAll((nodes) => nodes.map((n) => [n.getAttribute("data-readout-row") ?? "", {
    value: (n.querySelector(".v")?.textContent ?? "").trim(), absent: n.querySelector(".v")?.classList.contains("absent") ?? false }] as const))) as Record<string, { value: string; absent: boolean }>;
  const readout = await getJson(context, `${API}/sessions/${sessionId}/readout`);
  await expect.poll(async () => Object.keys(await rowsOf()).length, { timeout: 60_000 }).toBeGreaterThan(8);
  const rows = await rowsOf();
  expect(rows.question!.value).toBe(readout.question.text);
  expect(rows.question!.value).toBe(question);
  expect(rows.scope!.value).toContain(readout.scope.experiment_id);
  expect(rows.scope!.value).toContain(readout.scope.plan_revision_id);
  for (const id of readout.scope.run_ids as string[]) expect(rows.scope!.value).toContain(id);
  if (readout.scope.lane) expect(rows.scope!.value).toContain(readout.scope.lane === "CURRENT_SOURCE" ? "current-source" : "historical");
  expect((readout.scope.run_ids as string[])).toContain(runId);
  expect(rows.ran!.value).toContain(runId);
  for (const link of readout.ran.runs as { link_kind: string }[]) expect(rows.ran!.value).toContain(link.link_kind);
  for (const code of readout.limits as string[]) expect(`${rows.limits!.value} ${(await card.locator("[data-readout-row='limits'] .v").getAttribute("title")) ?? ""}`).toContain(code);
  const diagnosis = readout.diagnosis as { check: string; status: string }[];
  expect(diagnosis.length).toBeGreaterThan(0);
  for (const item of diagnosis) expect(rows.diagnosis!.value).toContain(item.status);
  expect(rows.receipt!.value).toContain(readout.complete ? "readout · complete" : "complete false");
  if (readout.source_kind) expect(rows.receipt!.value).toContain(readout.source_kind);
  const noReview = readout.review.state !== "READY";
  if (noReview) {
    expect(rows.keep!.absent).toBe(true);
    expect(rows.next!.absent).toBe(true);
    expect(rows.rivals!.absent).toBe(true);
    expect(rows.keep!.value).toBe("NOT_EVALUATED · no ready review");
  }
  expect(rows.review!.value).toContain(`attempts used ${readout.review.budget.used} of ${readout.review.budget.limit}`);
  if (readout.sourced.length === 0) {
    expect(rows.sourced!.absent).toBe(true);
    expect(rows.sourced!.value).toMatch(/NOT_RECORDED|pending/i);
  }
  for (const [key, row] of Object.entries(rows)) if (row.absent) expect(row.value, `readout row ${key}`).not.toMatch(/^(0|-|N\/A|)$/);
  assertions.push(`readout card vs GET sessions/{id}/readout: question verbatim "${question}"; scope "${rows.scope!.value}"; ran "${rows.ran!.value}"; diagnosis statuses ${diagnosis.map((item) => `${item.check}:${item.status}`).join(" ")}; limits ${JSON.stringify(readout.limits)}; review state ${readout.review.state}, budget ${readout.review.budget.used}/${readout.review.budget.limit}; sourced ${readout.sourced.length}; every absent row typed (${Object.entries(rows).filter(([, row]) => row.absent).map(([key, row]) => `${key}: ${row.value}`).join(" | ")})`);

  /* 2 · The dock against the Hub: claims, sampling, window, execution facts, source refs. */
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const hub = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  const cells = page.locator("[data-results-grid] [data-result-row]");
  await expect(cells.first()).toBeVisible({ timeout: 60_000 });
  const dock = async () => Object.fromEntries(await cells.evaluateAll((nodes) => nodes.map((n) => [n.getAttribute("data-result-row") ?? "", {
    value: (n.querySelector(".v")?.textContent ?? "").trim(), absent: n.querySelector(".v")?.classList.contains("absent") ?? false, ref: n.querySelector("[data-result-ref]")?.textContent?.trim() ?? null }] as const))) as Record<string, { value: string; absent: boolean; ref: string | null }>;
  await expect.poll(async () => (await dock()).revision?.value ?? "", { timeout: 60_000 }).toBe(hub.revision);
  const shown = await dock();
  const metricList = hub.metrics as { key: string; unit: string; value: string | null; availability: { state: string } }[];
  const trades = metricList.find((item) => item.key === "TRADE_COUNT")!;
  expect(shown.TRADE_COUNT!.value).toBe(`PRESENT · ${trades.value} ${trades.unit}`);
  expect(shown.TRADE_COUNT!.ref).toBe(`${runId}@${hub.revision}#HISTORICAL/metrics/TRADE_COUNT`);
  const claim = hub.claim as { state: string; availability: { state: string; reason_code: string | null }; methodology_certificate: { state: string; grade: string | null; reason_code: string | null } };
  expect(shown.claim_family!.value).toBe(claim.availability.state === "AVAILABLE" ? claim.state : claim.availability.reason_code ?? claim.availability.state);
  const certificate = claim.methodology_certificate;
  expect(shown.certification!.value).toBe(certificate.grade ? `${certificate.state} · grade ${certificate.grade}` : certificate.reason_code ? `${certificate.state} · ${certificate.reason_code}` : certificate.state);
  expect(shown.wfo_equity!.value).toMatch(/≤ 192 · sampled|NOT_PUBLISHED|NOT_APPLICABLE/);
  const native = hub.core.native_execution as { position_unit: string; target_notional: string; clock: string; execution_route: string } | undefined;
  if (native) {
    expect(shown.notional_unit!.value).toBe(`${native.position_unit} · target notional ${native.target_notional}`);
    expect(shown.fill_timing!.value).toBe(`${native.clock} · ${native.execution_route}`);
    /* A4-D (D3, AR-2): the admitted value branch — the server value with its unit and its provenance, never an absence. */
    const valueCell = (key: string) => page.locator(`[data-results-grid] [data-result-row='${key}'] .v`);
    expect([shown.notional_unit!.absent, shown.fill_timing!.absent]).toEqual([false, false]);
    expect(await valueCell("notional_unit").getAttribute("title")).toContain("as the Hub published it · core.native_execution.position_unit and target_notional");
    expect(await valueCell("fill_timing").getAttribute("title")).toContain("as the Hub published it · core.native_execution.clock and execution_route");
    assertions.push(`QF-05-12 native value branch (admitted): notional unit "${shown.notional_unit!.value}" (unit ${native.position_unit}), fill timing "${shown.fill_timing!.value}", both titled with their core.native_execution source at Hub ${hub.revision}`);
  } else {
    expect(shown.notional_unit!.value).toBe("not measured · inferred");
  }
  // A4-D (D3): while no native imported profile is admitted (AR-2) the value branch above is BLOCKED-with-owner, never claimed.
  if (!native) assertions.push("QF-05-12 native value branch: BLOCKED-with-owner (Bobby · AR-2 native imported profile not admitted; this Hub publishes no core.native_execution, the absence branch ran)");
  const chip = (await page.locator("[data-window-chip]").textContent()) ?? "";
  expect(chip).toContain(`IS ${W1.is.start} → ${W1.is.end_exclusive}`);
  expect(chip).toContain(`OOS ${W1.oos.start} → ${W1.oos.end_exclusive}`);
  expect(chip).toContain(`holdout ${W1.holdout.start} → ${W1.holdout.end_exclusive}`);
  expect(chip).toContain("end exclusive");
  expect(chip).not.toMatch(/fold/i);
  expect(shown.protocol!.value).toBe("three_window_decay");
  assertions.push(`dock vs GET evidence at ${hub.revision}: TRADE_COUNT "${shown.TRADE_COUNT!.value}" with ref, claim_family "${shown.claim_family!.value}", certification "${shown.certification!.value}", WFO equity "${shown.wfo_equity!.value}", notional unit "${shown.notional_unit!.value}", fill timing "${shown.fill_timing!.value}"; window chip "${chip.trim()}" equals the plan's windows, never called a fold; protocol three_window_decay`);
  const hubKeys = Object.keys(hub).sort().join(",");
  const coreKeys = Object.keys(hub.core ?? {}).sort().join(",");
  const pageText = (await page.locator("main").textContent()) ?? "";
  const paramsDrawn = /\bfast\b.*\bslow\b|"fast"|fast 10/.test(pageText);
  const modeledDrawn = /modeled|modelled/i.test(pageText);
  assertions.push(`Hub keys ${hubKeys}; core keys ${coreKeys}; selected params drawn on 05: ${paramsDrawn}; modeled events drawn on 05: ${modeledDrawn}`);

  await page.reload();
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect.poll(async () => (await dock()).revision?.value ?? "", { timeout: 60_000 }).toBe(hub.revision);
  const afterReload = await dock();
  expect(afterReload.TRADE_COUNT!.value).toBe(shown.TRADE_COUNT!.value);
  await expect(card.locator("[data-readout-row='question'] .v")).toHaveText(question, { timeout: 60_000 });
  assertions.push("page.reload(): the dock and the readout card read the same rows");

  /* The two prepare rows on this build, as drawn; QE-P19D-read-prepare drives them. Recorded with the server rows behind them (D4). */
  await page.getByRole("button", { name: "Actions" }).click();
  const claimRow = page.getByRole("button", { name: "Test this claim" });
  await expect(claimRow).toBeVisible({ timeout: 30_000 });
  const rowsNow = ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as { action_id: string; enabled: boolean; target_ref: string | null }[]).filter((row) => row.action_id === "drafts.create" || row.action_id === "experiments.prepare");
  assertions.push(`Test this claim on this build: ${(await claimRow.isDisabled()) ? "disabled" : "enabled"}, title "${(await claimRow.getAttribute("title")) ?? ""}"; server rows ${JSON.stringify(rowsNow.map((row) => [row.action_id, row.enabled, row.target_ref]))}`);

  writeReceipt({ test_id: "QE-P19D-read-readout", mapped_requirement_ids: ["QF-05-12"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() of 05: dock and readout card"],
    expected_source_refs: ["GET sessions/{id}/readout", "GET /quantbt/runs/{id}/evidence", "GET sessions/{id}/snapshot"],
    limitation: "registration, experiment and pins through the API (setup); no review was requested on this scope, so keep / next / rivals are their typed absences; params, modeled events, fold and sampling against the server are QE-P22A-readout" });
  await context.close();
});
