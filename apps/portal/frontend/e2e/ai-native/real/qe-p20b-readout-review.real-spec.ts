/**
 * QF-05-12 · Readout (claims / sampling / fold / window / params / modeled events) + absence typing (A2 §9.7, QE-T042, QE-T089; S12-P20). Lane BROWSER_QUANTBT_REAL, scripted TEST_ADAPTER.
 *
 * What QE-P19D-read-readout left: a review was never requested, so keep / next / rivals were absences of a missing review; selected params and modeled events were logged, not asserted; fold had no assertion.
 * Here the person approves a probe on 04 and presses Request review on 05 (scripted `review_submit`: one kept point, no next test, no assessment). The card is compared with GET readout again with a READY review.
 * Each named part gets one sentence with an expect: fold is the typed limit FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM, compared with the Hub's fold_navigation, which publishes one fold that 05 does not draw; window is the chip;
 * params and modeled events are asserted NOT drawn as values, which is the product gap written in DEFECTS.md: the spec fails the day they are drawn, on purpose, so the row is re-read.
 *
 * Setup through the API (not under test): the registered version, the probe experiment and the pins. Approve & run and Request review are the person's clicks.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.54.${Number.parseInt(NONCE, 36) % 100000}`;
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
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P20B ${tag} ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.002" } };

test.setTimeout(23 * 60_000);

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

const ALPHA_ID = `qe-p20b-read-${NONCE}`;

const rowsOf = (card: Locator) => card.locator("[data-readout-row]").evaluateAll((nodes) => Object.fromEntries(nodes.map((n) => [n.getAttribute("data-readout-row") ?? "", {
  value: (n.querySelector(".v")?.textContent ?? "").trim(), absent: n.querySelector(".v")?.classList.contains("absent") ?? false, title: n.querySelector(".v")?.getAttribute("title") ?? "" }]))) as Promise<Record<string, { value: string; absent: boolean; title: string }>>;

test("QE-P20B-readout-review: with a READY review the card equals GET readout; fold and window are typed; params and modeled events are not drawn; a reload reads the same", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await newSession(page, context, `QE-P20B ${NONCE}: read a reviewed probe.`);
  const { source } = await registerVersion(context, sessionId, ALPHA_ID, VERSION, "p20b-read");
  const question = `QE-P20B ${NONCE}: does the rule hold out of sample?`;
  const probe = await postJson(context, "/experiments", { session_id: sessionId, question, spec: { source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: PINS }, idempotency_key: `p20b-probe-${NONCE}` });
  const experimentId = probe.experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "ALPHA", ref: ALPHA_ID }] });
  assertions.push(`setup (API, not under test): ${ALPHA_ID} registered as ${source.alpha_version_id}; experiment ${experimentId} with pins ${JSON.stringify(PINS)}; session pins`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 60_000 });
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run");
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  expect((await approved).status()).toBeLessThan(300);
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  const runId = ((await page.locator("[data-result='run_id'] .v").textContent()) ?? "").trim();
  await expect.poll(async () => ((await page.locator("[data-result='evidence'] .v").allTextContents())[0] ?? "").trim(), { timeout: 15 * 60_000, intervals: [5_000] }).toMatch(/^(AVAILABLE|PARTIAL)/);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }] });
  assertions.push(`04 Approve & run (the person) → ${runId}, evidence published; setup (API): RUN pinned`);

  /* 05: before the review, the baseline. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const card = page.locator("[data-memory-readout]").first();
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => Object.keys(await rowsOf(card)).length, { timeout: 60_000 }).toBeGreaterThan(8);
  const baseline = await getJson(context, `${API}/sessions/${sessionId}/readout`);
  expect(baseline.review.output ?? null, "no review output before the click").toBeNull();

  /* Request review needs an evidence read in the session, whatever the Hub says, and the reason now says so. */
  const requestReview = card.getByRole("button", { name: "Request review" });
  await expect(requestReview).toBeDisabled();
  const NEEDS_READ = "no scoped run has evidence read in this session yet · ask the agent to read it";
  await expect(card).toContainText(NEEDS_READ, { timeout: 30_000 });
  expect(baseline.review.state).toBe("WAITING_EVIDENCE");
  const hubBefore = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  expect(hubBefore.availability.state).toBe("AVAILABLE");
  assertions.push(`before any agent read: Request review disabled with the reason "${NEEDS_READ}", GET readout review WAITING_EVIDENCE, while GET evidence answers availability AVAILABLE`);
  await send(page, "scenario:read_evidence");
  await expect(page.locator("main")).toContainText(`Evidence of ${runId}:`, { timeout: 120_000 });
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  /* The person's Request review. */
  await expect(requestReview).toBeEnabled({ timeout: 120_000 });
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/reviews"), { timeout: 60_000 });
  await requestReview.click();
  const reviewResponse = await posted;
  expect(reviewResponse.status(), await reviewResponse.text()).toBeLessThan(300);
  const reviewBody = await reviewResponse.json();
  const reviewId = (reviewBody.review_id ?? reviewBody.review?.review_id) as string;
  const reviewState = async () => { const body = await getJson(context, `${API}/reviews/${reviewId}`); return (body.state ?? body.review?.state ?? "") as string; };
  await expect.poll(reviewState, { timeout: 240_000, intervals: [2_000] }).toBe("READY");
  await expect(card).toContainText("review ready", { timeout: 60_000 });
  const readout = await getJson(context, `${API}/sessions/${sessionId}/readout`);
  expect(readout.review.state).toBe("READY");
  const output = readout.review.output as { keep: { text: string }[]; limits: { text: string }[]; next_test: unknown; assessment_id?: string | null };
  expect(output.keep.length).toBeGreaterThan(0);
  assertions.push(`Request review (the person) → ${reviewId} READY (scripted review_submit); GET readout review.output keep ${JSON.stringify(output.keep.map((item) => item.text))}, next_test ${JSON.stringify(output.next_test)}`);

  /* The card, row by row, with a READY review. */
  await expect.poll(async () => (await rowsOf(card)).keep?.absent, { timeout: 60_000 }).toBe(false);
  const rows = await rowsOf(card);
  expect(rows.question!.value).toBe(question);
  expect(rows.scope!.value).toContain(readout.scope.experiment_id);
  expect(rows.scope!.value).toContain(runId);
  expect(rows.keep!.value).toBe(`${output.keep.map((item) => item.text).join(" · ")} · agent text · not machine-checked`);
  expect(rows.review!.value).toContain(reviewId);
  expect(rows.review!.value).toContain(`attempts used ${readout.review.budget.used} of ${readout.review.budget.limit}`);
  const diagnosis = readout.diagnosis as { check: string; status: string; basis: string[] }[];
  expect(diagnosis.length).toBeGreaterThan(0);
  /* A cost row with COST_NOT_VARIED reads "cost not varied"; every other row carries the server's status word. */
  for (const item of diagnosis) expect(rows.diagnosis!.value).toContain(item.basis.includes("COST_NOT_VARIED") ? "cost not varied" : item.status);
  for (const [key, row] of Object.entries(rows)) if (row.absent) expect(row.value, `readout row ${key}`).not.toMatch(/^(0|-|N\/A|)$/);
  expect(output.next_test).toBeNull();
  expect([rows.next!.absent, rows.rivals!.absent]).toEqual([true, true]);
  expect(rows.next!.value).toBe("NOT_RECORDED · the review named no next test");
  expect(rows.rivals!.value).toBe("NOT_EVALUATED · no assessment from a ready review");
  assertions.push(`card vs GET readout with a READY review: question verbatim; scope names ${readout.scope.experiment_id} and ${runId}; keep "${rows.keep!.value}" equals review.output.keep plus the label that it is agent text; review row "${rows.review!.value}"; diagnosis ${diagnosis.map((item) => `${item.check}:${item.status}`).join(" ")}; the scripted review writes no next test and no assessment, so next reads "${rows.next!.value}" and rivals "${rows.rivals!.value}", both absent`);

  /* Fold: 05 says fixed windows are never folds, with the server's limit; the Hub still publishes one fold for this run. */
  const limits = readout.limits as string[];
  expect(limits).toContain("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM");
  expect(rows.limits!.value).toContain("1 trial · 1 window · no OOS claim");
  expect(rows.limits!.title).toContain("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM");
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const hub = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  const chip = (await page.locator("[data-window-chip]").textContent()) ?? "";
  expect(chip).toContain(`IS ${W1.is.start} → ${W1.is.end_exclusive}`);
  expect(chip).toContain(`OOS ${W1.oos.start} → ${W1.oos.end_exclusive}`);
  expect(chip).toContain(`holdout ${W1.holdout.start} → ${W1.holdout.end_exclusive}`);
  expect(chip).not.toMatch(/fold/i);
  const folds = hub.core.fold_navigation as { observed_folds: number[]; published_fold_count: number; availability: { state: string } };
  expect(folds.availability.state).toBe("AVAILABLE");
  expect(folds.published_fold_count).toBe(1);
  expect(folds.observed_folds).toEqual([1]);
  expect((await page.locator("main").textContent()) ?? "", "05 draws no fold number (DEFECTS.md)").not.toMatch(/\bfold\s*#?\d/i);
  assertions.push(`fold: GET readout limits ${JSON.stringify(limits)}; the limits row says "1 trial · 1 window · no OOS claim" and the code naming the fold is only in its title; GET evidence core.fold_navigation answers ${JSON.stringify(folds)}, one published fold, and 05 draws no fold number, so 05 and the Hub disagree (DEFECTS.md); window: the chip equals the plan's windows and is never called a fold`);

  /* Claims and sampling, again at the same revision. */
  const cells = page.locator("[data-results-grid] [data-result-row]");
  await expect(cells.first()).toBeVisible({ timeout: 60_000 });
  const dock = () => cells.evaluateAll((nodes) => Object.fromEntries(nodes.map((n) => [n.getAttribute("data-result-row") ?? "", { value: (n.querySelector(".v")?.textContent ?? "").trim() }]))) as Promise<Record<string, { value: string }>>;
  await expect.poll(async () => (await dock()).revision?.value ?? "", { timeout: 60_000 }).toBe(hub.revision);
  const shown = await dock();
  const claim = hub.claim as { state: string; availability: { state: string; reason_code: string | null } };
  expect(shown.claim_family!.value).toBe(claim.availability.state === "AVAILABLE" ? claim.state : claim.availability.reason_code ?? claim.availability.state);
  expect(shown.wfo_equity!.value).toMatch(/≤ 192 · sampled|NOT_PUBLISHED|NOT_APPLICABLE/);
  assertions.push(`claims and sampling vs GET evidence at ${hub.revision}: claim_family "${shown.claim_family!.value}", WFO equity "${shown.wfo_equity!.value}"`);

  /* Params and modeled events: named by the row, not drawn as values. */
  const text = (await page.locator("main").textContent()) ?? "";
  expect(/\bfast\b.{0,40}\bslow\b|"fast"|fast 10/.test(text), "the selected params are not drawn on 05 (DEFECTS.md)").toBe(false);
  expect(/modeled event|modelled event/i.test(text), "no modeled-event value is drawn on 05 (DEFECTS.md)").toBe(false);
  await expect(page.locator("[data-replay='toolbar']")).toHaveAttribute("title", /modelled events/);
  assertions.push(`params and modeled events: 05 draws no value of either (the plan's pins ${JSON.stringify(PINS)} appear nowhere on the page, no modeled-event row); the only mention is the Replay control's title, which opens Replay outside 05`);

  await page.reload();
  await expect(card.locator("[data-readout-row='keep'] .v")).toHaveText(rows.keep!.value, { timeout: 60_000 });
  await expect(card.locator("[data-readout-row='question'] .v")).toHaveText(question, { timeout: 60_000 });
  await expect(card).toContainText("review ready", { timeout: 60_000 });
  const afterReload = await getJson(context, `${API}/sessions/${sessionId}/readout`);
  expect(afterReload.review.review_id).toBe(reviewId);

  writeReceipt({ test_id: "QE-P20B-readout-review", mapped_requirement_ids: ["QF-05-12"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() of 05: keep, question and review read back; GET readout names the same review"],
    expected_source_refs: ["GET sessions/{id}/readout", "GET reviews/{id}", "GET /quantbt/runs/{id}/evidence"],
    limitation: "registration, experiment and pins through the API (setup). The scripted review writes one kept point, no next test and no assessment, so next reads NOT_RECORDED, rivals stay a typed absence, and the wording for a review that kept nothing is not driven. Selected params and modeled events are not drawn on 05 at all (DEFECTS.md); no fold row is drawn: 05 reads fixed windows as never folds while GET evidence publishes one fold for this run (DEFECTS.md)" });
  await context.close();
});
