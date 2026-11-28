/**
 * S12-P11 · w3 · Part A (DX-349 draft) · a reuse declared in 04's batch composer, per node (A2 §9.6, §10; QE-T033,
 * QE-T034, QE-T041). Lane BROWSER_QUANTBT_REAL.
 *
 * NEEDS THE REBUILT CELL: the per-node "reuse run for node …" choice (the Run Library's completed runs of the config's
 * alpha, or a typed run id) and the server's per-node reuse answer under the composer exist only in the S12-P11 FE
 * (`BatchComposer.tsx`, `verifyBatchComposer.ts`, `verifyReuseCandidates.ts`). On the 45b95065 images this spec fails at
 * the first `reuse run for node …` locator. It is written for the fixed behaviour; the lead runs it after the rebuild.
 *
 * The person approves a baseline probe on 04 and waits for its evidence; then types a 2 × 1 batch in the composer
 * (a = the baseline's pins, b = a candidate) and, per node, picks the baseline run from the Run Library list:
 *   1. on b.w1 (pins differ) → Check batch plan → INCOMPLETE, REUSE_NOT_EXACT with both digests under the composer and
 *      `nodes.b.w1.reuse · REUSE_NOT_EXACT` on the plan card; nothing approvable;
 *   2. on a.w1 (exact spec), b.w1 back to a new run → Check → READY_TO_APPROVE, budget reused 1, the a.w1 line VERIFIED;
 *   3. Approve batch → a.w1 reads REUSED with the baseline run (no new run, no command), b.w1 is dispatched; counts
 *      reused 1; persisted after a reload.
 * Setup through the API (not under test): the registered source and the baseline probe experiment with its pin.
 *
 * A second test (also rebuilt cell only) reads the S12-P11 `cost` row of the Experiment card before Approve (QE-T026): the
 * approve row's `cost_summary` (probe allowance, run budget) verbatim, compared with the session snapshot.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.13.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-w3r-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/* As in QE-J06: an exact reuse needs a reused run whose evidence is COMPLETE, so the template keeps its contract and parameters and only
   swaps the rule for an always-exposed one (long above the close `fast` bars earlier, else short). Illustrative test bytes, not an alpha. */
const ALTERNATING = [
  "    known = close[:-1]",
  "    if len(known) <= fast or fast < 1:",
  "        return {\"schema_version\": \"research.imported-signal-notional-output.v1\", \"signal_notional\": 0.0}",
  "    target = notional if known[-1] >= known[-1 - fast] else -notional",
  "    if slow < 1 or gate < 0:",
  "        target = 0.0",
  "    return {\"schema_version\": \"research.imported-signal-notional-output.v1\", \"signal_notional\": target}",
].join("\n");
function sourceBytes(): string {
  const weighted = unitWeight(TEMPLATE);
  const head = weighted.slice(0, weighted.indexOf("    known = close[:-1]"));
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-W3R ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const PINS_A = { fast: "10", slow: "40", gate: "0.002" };
const PINS_B = { fast: "8", slow: "40", gate: "0.002" };

test.setTimeout(45 * 60_000);

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

const isPost = (pattern: RegExp) => (r: { request(): { method(): string }; url(): string }) => r.request().method() === "POST" && pattern.test(new URL(r.url()).pathname);

async function waitEvidence(page: Page, runId: string): Promise<void> {
  const deadline = Date.now() + 20 * 60_000;
  for (;;) {
    const status = ((await page.locator("[data-result='run_id'] .n").textContent().catch(() => "")) ?? "").trim();
    const evidence = ((await page.locator("[data-result='evidence'] .v").textContent().catch(() => "")) ?? "").trim();
    if (/FAILED|CANCELLED/.test(status)) throw new Error(`run ${runId} ${status}`);
    if (/^(AVAILABLE|PARTIAL)/.test(evidence)) return;
    if (Date.now() > deadline) throw new Error(`no evidence for ${runId} in time`);
    await page.waitForTimeout(5_000);
  }
}

/** The person's per-node reuse choice: the option of the Run Library list that names `runId`, or a new run (null). */
async function chooseReuse(form: Locator, node: string, runId: string | null): Promise<string> {
  const select = form.getByRole("combobox", { name: `reuse run for node ${node}`, exact: true });
  if (runId === null) {
    await select.selectOption("");
    return "new run · no reuse";
  }
  await expect(select.locator("option", { hasText: runId })).toHaveCount(1, { timeout: 60_000 }); // the Run Library listed the run
  const text = ((await select.locator("option", { hasText: runId }).textContent()) ?? "").trim();
  await select.selectOption(runId);
  return text;
}

async function check(page: Page): Promise<{ id: string; plan: any }> {
  const form = page.getByRole("form", { name: "Batch composer" });
  const compiled = page.waitForResponse(isPost(/\/ai-native\/experiments\/[^/]+\/plans$/), { timeout: 120_000 });
  await expect(form.getByRole("button", { name: "Check batch plan" })).toBeEnabled();
  await form.getByRole("button", { name: "Check batch plan" }).click();
  const response = await compiled;
  expect(response.status(), await response.text()).toBeLessThan(300);
  return { id: /\/experiments\/([^/]+)\/plans$/.exec(new URL(response.url()).pathname)![1]!, plan: await response.json() };
}

test("QE-W3 reuse (Part A, rebuilt cell): per-node reuse in 04's composer → REUSE_NOT_EXACT shown → exact reuse READY → Approve batch → node REUSED, not dispatched", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runs: string[] = [];

  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-W3R ${NONCE}: reuse a run I already have.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test): the registered source and the baseline probe with its pin. */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `w3r-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(), idempotency_key: `w3r-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `w3r-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `w3r-reg-${NONCE}` } })).json();
  const versionId = registration.alpha_version_id as string;
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: versionId, digest: validation.source_digest };
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-W3R baseline probe",
    spec: { source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.002" } } }, idempotency_key: `w3r-probe-${NONCE}` } })).json();
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect((await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] } })).status()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): ${ALPHA_ID} registered as ${versionId}; baseline probe ${probe.experiment.experiment_id} pinned`);

  /* The baseline: Approve & run on 04, evidence read. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).click();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  const baselineRun = (await page.locator("[data-result='run_id'] .v").textContent())!.trim();
  runs.push(baselineRun);
  await waitEvidence(page, baselineRun);
  const hub = await (await context.request.get(`/api/v1/quantbt/runs/${baselineRun}/evidence`)).json();
  assertions.push(`baseline probe approved on 04 → ${baselineRun}, Hub readiness ${hub.readiness}`);

  /* The batch typed in the composer: a (baseline pins) and b (candidate) on w1 = the baseline's windows. */
  await page.getByRole("button", { name: "Compose batch plan" }).click();
  const form = page.getByRole("form", { name: "Batch composer" });
  await form.getByLabel("question", { exact: true }).fill(`QE-W3R ${NONCE}: does fast 8 beat fast 10, reusing the baseline run?`);
  await form.getByLabel("dataset_id", { exact: true }).fill(DATA.dataset_id);
  await form.getByLabel("symbol", { exact: true }).fill(DATA.symbol);
  await form.getByLabel("timeframe", { exact: true }).fill(DATA.timeframe);
  await form.getByLabel("random seed", { exact: true }).fill("7");
  await form.getByLabel("window set 1 key", { exact: true }).fill("w1");
  const bounds = [W1.is.start, W1.oos.start, W1.holdout.start, W1.holdout.end_exclusive];
  for (const [at, label] of ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].entries()) await form.getByLabel(`window w1 ${label}`, { exact: true }).fill(bounds[at]!);
  for (const [index, [key, label, pins]] of ([["a", "baseline fast 10", PINS_A], ["b", "candidate fast 8", PINS_B]] as const).entries()) {
    await form.getByLabel(`config ${index + 1} key`, { exact: true }).fill(key);
    await form.getByLabel(`config ${index + 1} label`, { exact: true }).fill(label);
    const select = form.getByRole("combobox", { name: `config ${key} source`, exact: true });
    await expect(select.locator("option")).not.toHaveCount(1, { timeout: 60_000 });
    const value = await select.evaluate((element, version) => [...(element as HTMLSelectElement).options].find((option) => option.text.includes(version))?.value ?? null, versionId);
    await select.selectOption(value!);
    for (const [at, [name, pinValue]] of Object.entries(pins).entries()) {
      await form.getByRole("button", { name: `Add pin to config ${key}` }).click();
      await form.getByLabel(`config ${key} pin ${at + 1} name`, { exact: true }).fill(name);
      await form.getByLabel(`config ${key} pin ${at + 1} value`, { exact: true }).fill(pinValue);
    }
  }
  await form.getByRole("combobox", { name: "baseline config", exact: true }).selectOption("a");

  /* 1 · The near match: the baseline run picked on b.w1 (its pins differ). */
  const picked = await chooseReuse(form, "b.w1", baselineRun);
  const near = await check(page);
  expect(near.plan.compilation_status).toBe("INCOMPLETE");
  const nearLine = form.locator("[data-reuse-node='b.w1']");
  await expect(nearLine).toContainText("NOT_EXACT · REUSE_NOT_EXACT", { timeout: 60_000 });
  await expect(nearLine).toHaveAttribute("data-reuse-verified", "false");
  const nearNode = (near.plan.nodes as { node_key: string; requested_spec_digest: string; reuse?: { verification: { outcome: string; native: { requested_spec_digest: string | null } } } | null }[]).find((node) => node.node_key === "b.w1");
  if (nearNode?.reuse?.verification.native.requested_spec_digest) await expect(nearLine).toContainText(`run spec ${nearNode.reuse.verification.native.requested_spec_digest}`);
  await expect(page.locator("[data-verify-card='experiment']")).toContainText("nodes.b.w1.reuse · REUSE_NOT_EXACT", { timeout: 60_000 });
  await expect(page.locator("[data-header-cta] button[data-cta='Approve batch']")).toBeDisabled();
  assertions.push(`b.w1 → picked from the Run Library list "${picked}" → Check batch plan → ${near.id} INCOMPLETE; composer line "${((await nearLine.textContent()) ?? "").trim()}"; plan card "nodes.b.w1.reuse · REUSE_NOT_EXACT"; Approve batch disabled`);

  /* 2 · The exact reuse: the baseline run on a.w1, b.w1 back to a new run. */
  await chooseReuse(form, "b.w1", null);
  await chooseReuse(form, "a.w1", baselineRun);
  const exact = await check(page);
  expect(exact.id).toBe(near.id);
  expect(exact.plan.compilation_status, JSON.stringify(exact.plan.missing)).toBe("READY_TO_APPROVE");
  expect(exact.plan.budget.reused_runs).toBe(1);
  const exactLine = form.locator("[data-reuse-node='a.w1']");
  await expect(exactLine).toContainText(`a.w1 · ${baselineRun} · VERIFIED`, { timeout: 60_000 });
  await expect(exactLine).toContainText("reused · no new run");
  await expect(form.locator("[data-batch-composer-status]")).toContainText("1 reused");
  assertions.push(`a.w1 → the baseline run, b.w1 → new run → Check → rev ${exact.plan.seq} READY_TO_APPROVE, budget new ${exact.plan.budget.new_runs} · reused ${exact.plan.budget.reused_runs}; composer "${((await exactLine.textContent()) ?? "").trim()}"`);

  /* 3 · Approve batch: the reused node is REUSED (no run, no command); the new node is dispatched. */
  const approve = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-verify-card='experiment'] [data-action-id='experiments.approve'] button")).first();
  await expect(approve).toBeEnabled({ timeout: 60_000 });
  const approved = page.waitForResponse(isPost(/\/experiments\/[^/]+\/approvals$/), { timeout: 120_000 });
  await approve.click();
  const approval = await approved;
  expect(approval.status(), await approval.text()).toBeLessThan(300);
  const approvalBody = await approval.json();
  const reusedNodeId = (exact.plan.nodes as { node_id: string; node_key: string }[]).find((node) => node.node_key === "a.w1")!.node_id;
  expect(approvalBody.approval.node_ids).not.toContain(reusedNodeId);
  await expect(page.locator("[data-node-row='a.w1']")).toContainText("REUSED", { timeout: 60_000 });
  await expect(page.locator("[data-node-row='a.w1']")).toContainText("REUSE_RUN");
  const detail = await (await context.request.get(`${API}/experiments/${exact.id}`)).json();
  const reusedNode = (detail.head_nodes as { node_key: string; state: string; command: unknown; reuse?: { run_id: string } | null }[]).find((node) => node.node_key === "a.w1")!;
  expect(reusedNode.state).toBe("REUSED");
  expect(reusedNode.command ?? null).toBeNull();
  expect(detail.counts.reused_nodes).toBe(1);
  const newRun = (detail.head_nodes as { node_key: string; command: { run_id: string | null } | null }[]).find((node) => node.node_key === "b.w1")?.command?.run_id ?? null;
  if (newRun) runs.push(newRun);
  assertions.push(`Approve batch → ${approvalBody.approval.approval_id} covers the EXECUTE node only (a.w1 not in node_ids); a.w1 REUSED (no command) on 04 and in the backend; counts ${JSON.stringify(detail.counts)}; b.w1 → ${newRun ?? "dispatch pending"}`);

  await page.reload();
  await page.getByRole("tab", { name: "Conversation" }).click();
  await expect(page.locator("[data-node-row='a.w1']")).toContainText("REUSED", { timeout: 60_000 });
  await expect(page.locator("[data-result='counts'] .v").or(page.locator("[data-verify-card='experiment'] .an-kv .v", { hasText: /reused/ })).first()).toContainText("reused 1");
  assertions.push("after page.reload(): a.w1 REUSED, counts reused 1");

  writeReceipt({ test_id: "QE-W3-reuse-composer", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T033", "QE-T034", "QE-T041"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: runs,
    persistence_assertion_refs: ["page.reload() on 04 after Approve batch: node table and counts", "GET /ai-native/experiments/{id} head_nodes and counts"],
    expected_source_refs: ["POST /ai-native/experiments/{id}/plans responses (status, missing, nodes[].reuse.verification, budget)", "GET /quantbt/runs?alpha=…&status=COMPLETED (the per-node list)", "GET /ai-native/experiments/{id} (head_nodes, counts)"],
    limitation: "setup through the API (not under test): the registered source and the baseline probe with its pin; needs the S12-P11 FE (DX-349 draft) — fails on the 45b95065 images at the per-node reuse choice" });
  await context.close();
});

test("QE-W3 T026 cost (rebuilt cell): before Approve the Experiment card shows the approve row's cost summary verbatim", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-W3C ${NONCE}: what does this probe cost?`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  /* Setup (API, not under test): a registered template version and a probe pinned to the session. */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `w3c-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "1.14.${Number.parseInt(NONCE, 36) % 100000}"`), idempotency_key: `w3c-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `w3c-check-${NONCE}` } })).json();
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: `qe-w3c-${NONCE}`, idempotency_key: `w3c-reg-${NONCE}` } })).json();
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-W3C cost before approve",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: `qe-w3c-${NONCE}`, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest }, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.002" } } }, idempotency_key: `w3c-probe-${NONCE}` } })).json();
  const before = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect((await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: before.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] } })).status()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): probe ${probe.experiment.experiment_id} of ${registration.alpha_version_id} pinned`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).click();
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Approve & run", { timeout: 60_000 });
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const row = (snapshot.available_actions as { action_id: string; cost_summary?: string | null }[]).find((item) => item.action_id === "experiments.approve")!;
  const cost = page.locator("[data-verify-card='experiment'] .an-kv").filter({ has: page.locator(".k", { hasText: /^cost$/ }) }).locator(".v");
  await expect(cost).toHaveText(row.cost_summary ?? "NOT_PUBLISHED · the approve row carries no cost summary");
  assertions.push(`card "cost" before Approve = snapshot experiments.approve cost_summary "${row.cost_summary ?? "null"}"`);
  await page.reload();
  await page.getByRole("tab", { name: "Conversation" }).click();
  await expect(cost).toHaveText(row.cost_summary ?? "NOT_PUBLISHED · the approve row carries no cost summary", { timeout: 60_000 });
  assertions.push("after page.reload() the same cost line; nothing approved");

  writeReceipt({ test_id: "QE-W3-T026-approve-cost", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-T026"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() on 04: the cost row re-read"], expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot (experiments.approve cost_summary)"],
    limitation: "setup through the API (not under test): the registered source, the probe and its pin; needs the S12-P11 FE (cost row) — fails on the 45b95065 images" });
  await context.close();
});
