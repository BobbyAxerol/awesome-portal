/**
 * QE-A3W2B-F10b · a run whose every order QuantBT refused reads as such on 05, not as "no signal" (A3 §7.4).
 *
 * What it proves on the integrated build (written in W2B, not run against it; the cell runs the lead's rebuild):
 * 1. A probe from `sma-regime-example@1.0.0` (the upstream bytes, fixed notional 1000 = 2 000 000 USD per order on the
 *    p17 route, no `unitWeight`) completes; its Evidence Hub publishes `core.execution_refusals` PUBLISHED with
 *    `filled_bars` "0", `rejected_orders` > 0 and the engine code REJECT_INSUFFICIENT_MARGIN; INITIAL_EQUITY equals
 *    FINAL_EQUITY (the computation is unchanged: flat).
 * 2. The server readout's EXECUTION row is ISSUE with EVERY_ORDER_REFUSED and the code; on 05 the diagnosis row reads
 *    "computation COMPLETED · every order refused (REJECT_INSUFFICIENT_MARGIN)" and the pinned run's `engine orders`
 *    row starts "every order refused (REJECT_INSUFFICIENT_MARGIN)".
 * 3. A control probe from `sma-regime-example@1.1.0` (weight 1) on the same pins and windows publishes
 *    `rejected_orders` "0" with fills; its EXECUTION row is OK without a refusal code, and 05 reads "no order refused".
 * Lane BROWSER_QUANTBT_REAL. No route is fulfilled or injected; every value is read from the cell's own APIs.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATES = join(REPO, "packages", "contracts", "ai-native", "templates");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } };

test.setTimeout(50 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Refusals = { state: string; rejected_orders: string | null; rejected_bars: string | null; filled_bars: string | null; reject_codes: { code: number; name: string | null }[] };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** Draft → saved revision → Check → register → probe → pinned → 04 Approve & run; returns the admitted run. */
async function admitProbe(context: BrowserContext, page: Page, sessionId: string, template: "1.0.0" | "1.1.0", label: string) {
  const h = await headers(context);
  const file = template === "1.0.0" ? "sma_regime_example.py" : "sma_regime_weight.py";
  const source = readFileSync(join(TEMPLATES, file), "utf8");
  const alphaId = `qe-a3w2b-${label}-${NONCE}`;
  const version = `1.${template === "1.0.0" ? 7 : 8}.${Number.parseInt(NONCE, 36) % 100000}`;
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: `sma-regime-example@${template}` }, session_id: sessionId, idempotency_key: `a3w2b-draft-${label}-${NONCE}` } })).json();
  /* Only the version and the docstring change, so the registration is new; the sizing line stays exactly the template's. */
  const text = source.replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-A3W2B ${label} ${NONCE} · minimal valid imported alpha`);
  expect(text.includes(template === "1.0.0" ? '"notional": {"kind": "fixed", "value": 1000}' : '"weight": {"kind": "fixed", "value": 1}')).toBe(true);
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: text, idempotency_key: `a3w2b-save-${label}-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a3w2b-check-${label}-${NONCE}` } })).json();
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `a3w2b-reg-${label}-${NONCE}` } })).json();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-A3W2B ${label}: are the orders filled?`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `a3w2b-probe-${label}-${NONCE}` } })).json();
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  return { runId: (await runCell.textContent())!.trim(), alphaId, experimentId: probe.experiment.experiment_id as string };
}

async function completed(context: BrowserContext, runId: string): Promise<string> {
  let status = "";
  await expect.poll(async () => {
    const listed = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=50`)).json();
    status = ((listed.items as { run_id: string; status?: string }[]).find((item) => item.run_id === runId)?.status ?? "") as string;
    return status;
  }, { timeout: 25 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED|REJECTED)$/);
  return status;
}

async function hubOf(context: BrowserContext, runId: string) {
  let hub = null as null | { readiness: string; core: { execution_refusals?: Refusals }; metrics: { key: string; value: string | null }[] };
  await expect.poll(async () => {
    const answer = await context.request.get(`/api/v1/quantbt/runs/${runId}/evidence`);
    hub = answer.status() === 200 ? await answer.json() : null;
    return hub?.readiness ?? "";
  }, { timeout: 5 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETE|PARTIAL)$/);
  return hub!;
}

async function readoutExecution(context: BrowserContext, sessionId: string) {
  const readout = await (await context.request.get(`${API}/sessions/${sessionId}/readout`)).json();
  return (readout.diagnosis as { check: string; status: string; basis: string[] }[]).find((row) => row.check === "EXECUTION")!;
}

async function readOn05(page: Page, sessionId: string, runId: string) {
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const pin = page.getByRole("button", { name: `Pin run ${runId}` });
  // `isVisible` never waits: wait for the card to draw the run first (closing 2 skipped the pin and read UNBOUND rows).
  if (await pin.waitFor({ state: "visible", timeout: 60_000 }).then(() => true, () => false)) {
    const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
    await pin.click();
    expect((await pinned).status()).toBeLessThan(300);
  }
  /* Closing 3: 05 draws one readout card per pinned run (three on this cell: earlier specs left refused template runs too); the card of THIS run
     is the one whose row titles end with its run id (`.first()` read another run's rows). */
  const card = page.locator("[data-memory-readout]").filter({ has: page.locator(`[title$='${runId}']`) }).first();
  await expect(card).toBeVisible({ timeout: 60_000 });
  const text = async (key: string) => ((await card.locator(`[data-readout-row='${key}'] .v`).first().textContent({ timeout: 60_000 })) ?? "").replace(/\s+/g, " ").trim();
  await expect(card.locator("[data-readout-row='orders']")).not.toContainText("reading the Evidence Hub", { timeout: 60_000 });
  return { diagnosis: await text("diagnosis"), orders: await text("orders") };
}

test("QE-A3W2B-F10b: every order refused reads as refused (code, counts) on the Hub, the readout and 05; a sized control does not", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runs: string[] = [];

  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A3W2B ${NONCE}: refused orders check.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* 1 · Template 1.0.0 as shipped upstream: every order is refused by the engine (margin). */
  const refused = await admitProbe(context, page, sessionId, "1.0.0", "refused");
  runs.push(refused.runId);
  expect(await completed(context, refused.runId), "the computation completes; a refusal is not a failure").toBe("COMPLETED");
  const hub = await hubOf(context, refused.runId);
  const facts = hub.core.execution_refusals;
  expect(facts, "core.execution_refusals published by the p17 child").toBeDefined();
  expect(facts!.state).toBe("PUBLISHED");
  expect(facts!.filled_bars).toBe("0");
  expect(Number(facts!.rejected_orders)).toBeGreaterThan(0);
  expect(facts!.reject_codes.map((code) => code.name)).toContain("REJECT_INSUFFICIENT_MARGIN");
  const metric = (key: string) => hub.metrics.find((item) => item.key === key)?.value ?? null;
  expect(metric("FINAL_EQUITY")).not.toBeNull();
  expect(metric("FINAL_EQUITY")).toBe(metric("INITIAL_EQUITY"));
  assertions.push(`${refused.runId} (template 1.0.0, notional 1000) COMPLETED; Hub core.execution_refusals PUBLISHED: ${facts!.rejected_orders} refused on ${facts!.rejected_bars} bars, filled_bars 0, codes ${facts!.reject_codes.map((code) => code.name).join(" ")}; INITIAL_EQUITY = FINAL_EQUITY = ${metric("FINAL_EQUITY")}`);

  const execution = await readoutExecution(context, sessionId);
  expect(execution.status).toBe("ISSUE");
  expect(execution.basis).toEqual(expect.arrayContaining(["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", "REJECT_INSUFFICIENT_MARGIN"]));
  const shown = await readOn05(page, sessionId, refused.runId);
  expect(shown.diagnosis).toContain("computation COMPLETED · every order refused (REJECT_INSUFFICIENT_MARGIN)");
  expect(shown.orders.startsWith("every order refused (REJECT_INSUFFICIENT_MARGIN)")).toBe(true);
  expect(shown.orders).toContain("0 bars filled");
  assertions.push(`server readout EXECUTION ${execution.status} ${execution.basis.join(" ")}; 05 diagnosis "${shown.diagnosis.slice(0, 120)}"; engine orders "${shown.orders.slice(0, 120)}"`);

  /* 2 · Control: template 1.1.0 (weight 1), same pins and windows: no refusal, fills, EXECUTION OK. */
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "EXPERIMENT", ref: refused.experimentId }] });
  const sized = await admitProbe(context, page, sessionId, "1.1.0", "sized");
  runs.push(sized.runId);
  expect(await completed(context, sized.runId)).toBe("COMPLETED");
  const control = (await hubOf(context, sized.runId)).core.execution_refusals;
  expect(control?.state).toBe("PUBLISHED");
  expect(control?.rejected_orders).toBe("0");
  expect(Number(control?.filled_bars)).toBeGreaterThan(0);
  const controlRow = await readoutExecution(context, sessionId);
  expect(controlRow.status).toBe("OK");
  expect(controlRow.basis).not.toContain("EVERY_ORDER_REFUSED");
  const controlShown = await readOn05(page, sessionId, sized.runId);
  expect(controlShown.orders.startsWith("no order refused")).toBe(true);
  assertions.push(`control ${sized.runId} (template 1.1.0, weight 1): rejected_orders 0, filled_bars ${control?.filled_bars}; EXECUTION ${controlRow.status} ${controlRow.basis.join(" ")}; 05 engine orders "${controlShown.orders.slice(0, 80)}"`);

  writeReceipt({ test_id: "QE-A3W2B-F10b-refused-orders", actors: ["cell-admin"],
    persistence_assertion_refs: ["GET /quantbt/runs/{id}/evidence core.execution_refusals", "GET /ai-native/sessions/{id}/readout EXECUTION row", "05 [data-readout-row=diagnosis|orders] after navigation"],
    expected_source_refs: ["research_child._execution_refusals (QuantBT result.diagnostics)", "Hub metrics INITIAL_EQUITY / FINAL_EQUITY"], mapped_requirement_ids: ["F10b", "QF-05"],
    lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL", actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: runs,
    limitation: "rejected_orders counts refused attempts (the engine retries a refused target on every later bar), not distinct intents; runs sealed before this build have no core.execution_refusals and read NOT_PUBLISHED" });
  await context.close();
});
