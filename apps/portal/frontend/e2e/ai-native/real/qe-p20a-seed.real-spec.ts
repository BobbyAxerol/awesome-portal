/**
 * Seed of the QE-P20A specs on a cell with fresh volumes (S12-P20). Not a proof of any row: its receipt maps none. Lane BROWSER_QUANTBT_REAL.
 *
 * Makes what the other QE-P20A specs pick from the Run Library and the sources list: two alphas `qe-p20a-seed-*`, each one version registered from a template draft and one COMPLETED
 * run of a short probe. A run needs an approved plan, so the person presses Approve & run on 04. The rest is setup through the API.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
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
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P20A seed ${tag} ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

test.setTimeout(20 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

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

test("QE-P20A-seed: two registered versions, each with one completed run, for the other QE-P20A specs", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runs: string[] = [];

  for (const tag of ["a", "b"]) {
    const alphaId = `qe-p20a-seed-${NONCE}-${tag}`;
    const version = `1.60.${(Number.parseInt(NONCE, 36) + tag.charCodeAt(0)) % 100000}`;
    const session = await postJson(context, "/sessions", { title: `QE-P20A seed ${NONCE} ${tag}`, mode: "ASK", idempotency_key: `p20a-seed-s-${tag}-${NONCE}` });
    const sessionId = session.session.session_id as string;
    const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p20a-seed-d-${tag}-${NONCE}` });
    const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(version, tag), idempotency_key: `p20a-seed-r-${tag}-${NONCE}` });
    const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p20a-seed-v-${tag}-${NONCE}` });
    expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
    const registration = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `p20a-seed-g-${tag}-${NONCE}` });
    const probe = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-P20A seed ${tag}: a short probe`,
      spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest }, data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.002" } } },
      idempotency_key: `p20a-seed-x-${tag}-${NONCE}` });
    const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }, { ref_kind: "DRAFT", ref: made.draft_id }] } });
    expect(pinned.status(), await pinned.text()).toBeLessThan(300);

    await page.goto(`${ROOT}/verify/${sessionId}`);
    const cta = page.locator("[data-header-cta] button").first();
    await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
    await cta.click();
    const runCell = page.locator("[data-result='run_id'] .v");
    await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
    const runId = (await runCell.textContent())!.trim();
    await expect.poll(async () => { const body = await getJson(context, `/api/v1/research/runs/${runId}/progress`); const status = (body.current?.effective_status ?? body.run?.status ?? "") as string; return TERMINAL.has(status) ? status : "ACTIVE"; }, { timeout: 8 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
    runs.push(runId);
    assertions.push(`${alphaId}: version ${registration.alpha_version_id} of draft ${made.draft_id} (setup, API); probe ${probe.experiment.experiment_id}; Approve & run on 04 → ${runId}, GET progress COMPLETED`);
  }

  writeReceipt({ test_id: "QE-P20A-seed", mapped_requirement_ids: [], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "OFF", assertions, network: network.entries, canonical_run_refs: runs,
    persistence_assertion_refs: ["GET /research/runs/{id}/progress of each run: COMPLETED"], expected_source_refs: ["GET /research/runs/{id}/progress"],
    limitation: "setup for the other QE-P20A specs on fresh volumes; it maps no row" });
  await context.close();
});
