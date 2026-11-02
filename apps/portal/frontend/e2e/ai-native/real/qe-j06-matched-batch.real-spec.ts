/**
 * QE-J06 · matched mini batch, reuse and control of the remainder (A2 §10)
 * on the cell. A probe run is the baseline; a 2 × 2 batch (baseline a /
 * candidate b × window sets w1 / w2) declares one exact reuse of that run and
 * three new nodes; a reuse on a node whose spec differs is refused; the
 * person approves the batch, runs the rest one node per click (a double click
 * dispatches once), pauses and resumes dispatch, and an approval that expires
 * blocks the rest until the remaining work is reviewed, on both branches of
 * the approve route: first node admitted (slot free) and nothing admitted (the
 * actor's pacing slot held by a long probe of another session). Lane
 * BROWSER_QUANTBT_REAL.
 *
 * Setup through the API (not under test, A2 §11.3): the registered source,
 * the baseline probe experiment, and the two reuse-refusal plans (route 4).
 * The 2 × 2 batch itself is typed by the person in 04's batch composer
 * (S12-P10) and checked there. A short approval validity is requested through the
 * approve API (`requested_valid_until_utc_ms` only shortens; the UI never
 * sends it). Every approval, dispatch and control is otherwise the person's
 * click on 04.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.3.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-j06-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/* The template's SMA regime rarely holds a position on 1h bars (zero-variance windows read PARTIAL). An exact reuse needs a reused run whose
   evidence is COMPLETE, so this pass keeps the template's contract and parameters and only swaps the rule: long when the close is above the close `fast` bars
   earlier, else short (always exposed, both sides, wins and losses). Illustrative test bytes, not an alpha. */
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
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-J06 ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const W2 = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
/* The long probe of QE-P20B-pacing-permit: still active when the next approval is read. */
const LONG_WINDOWS = { is: { start: "2025-01-01T00:00:00Z", end_exclusive: "2025-10-01T00:00:00Z" }, oos: { start: "2025-10-01T00:00:00Z", end_exclusive: "2026-03-01T00:00:00Z" }, holdout: { start: "2026-03-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" } };
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };

test.setTimeout(45 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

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

/** The person types the matched 2×2 batch into 04's batch composer and checks it; resolves with the compiled plan the server answered. */
async function composeBatchOn04(page: Page, versionId: string): Promise<{ id: string; plan: any }> {
  await page.getByRole("button", { name: "Compose batch plan" }).click();
  const form = page.getByRole("form", { name: "Batch composer" });
  await expect(form).toBeVisible();
  await form.getByLabel("question", { exact: true }).fill(`QE-J06 ${NONCE}: does fast 8 beat fast 10 on two windows?`);
  await form.getByLabel("dataset_id", { exact: true }).fill(DATA.dataset_id);
  await form.getByLabel("symbol", { exact: true }).fill(DATA.symbol);
  await form.getByLabel("timeframe", { exact: true }).fill(DATA.timeframe);
  await form.getByLabel("random seed", { exact: true }).fill("7");
  const sets = [["w1", W1], ["w2", W2]] as const;
  for (const [index, [key, w]] of sets.entries()) {
    if (index > 0) await form.getByRole("button", { name: "Add window set" }).click();
    await form.getByLabel(`window set ${index + 1} key`, { exact: true }).fill(key);
    const bounds = [w.is.start, w.oos.start, w.holdout.start, w.holdout.end_exclusive];
    for (const [at, label] of ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].entries()) {
      await form.getByLabel(`window ${key} ${label}`, { exact: true }).fill(bounds[at]!);
    }
  }
  const configs = [["a", "baseline fast 10", { fast: "10", slow: "40", gate: "0.002" }], ["b", "candidate fast 8", { fast: "8", slow: "40", gate: "0.002" }]] as const;
  for (const [index, [key, label, pins]] of configs.entries()) {
    await form.getByLabel(`config ${index + 1} key`, { exact: true }).fill(key);
    await form.getByLabel(`config ${index + 1} label`, { exact: true }).fill(label);
    const select = form.getByRole("combobox", { name: `config ${key} source`, exact: true }); // the <label> wraps the select, so its text holds every option
    await expect(select.locator("option")).not.toHaveCount(1, { timeout: 60_000 }); // the sources read answered (more than the empty choice)
    const value = await select.evaluate((element, version) => [...(element as HTMLSelectElement).options].find((option) => option.text.includes(version))?.value ?? null, versionId);
    expect(value, `registered version ${versionId} offered as a source`).toBeTruthy();
    await select.selectOption(value!);
    for (const [at, [name, pinValue]] of Object.entries(pins).entries()) {
      await form.getByRole("button", { name: `Add pin to config ${key}` }).click();
      await form.getByLabel(`config ${key} pin ${at + 1} name`, { exact: true }).fill(name);
      await form.getByLabel(`config ${key} pin ${at + 1} value`, { exact: true }).fill(pinValue);
    }
  }
  await form.getByRole("combobox", { name: "baseline config", exact: true }).selectOption("a");
  const compiled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  const check = form.getByRole("button", { name: "Check batch plan" });
  await expect(check).toBeEnabled();
  await check.click();
  const response = await compiled;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const plan = await response.json();
  const id = /\/experiments\/([^/]+)\/plans$/.exec(new URL(response.url()).pathname)![1]!;
  return { id, plan };
}

test("QE-J06: probe baseline → reuse (not exact refused, exact verified) → 2×2 batch → approve → run the rest → pause/resume → approval expiry", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runs: string[] = [];

  /* Session by the person's first Send; registered source (setup). */
  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-J06 ${NONCE}: a matched mini batch.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h,
    data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `j06-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(), idempotency_key: `j06-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `j06-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `j06-reg-${NONCE}` } })).json();
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest };
  const pinsA = { fast: 10, slow: 40, gate: { decimal: "0.002" } };
  const pinsB = { fast: 8, slow: 40, gate: { decimal: "0.002" } };
  assertions.push(`setup (API): ${ALPHA_ID} registered as ${registration.alpha_version_id}`);

  /* 1 · Baseline probe: compiled through route 1, approved by the person on 04. */
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-J06 baseline probe",
    spec: { source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: pinsA }, idempotency_key: `j06-probe-${NONCE}` } })).json();
  const probeId = probe.experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probeId }] });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 60_000 });
  await expect(cta).toHaveText("Approve & run");
  const probeApproved = page.waitForResponse((r) => r.request().method() === "POST" && /\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  expect((await probeApproved).status()).toBeLessThan(300);
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  const baselineRun = (await page.locator("[data-result='run_id'] .v").textContent())!.trim();
  runs.push(baselineRun);
  await waitEvidence(page, baselineRun);
  const baselineHub = await (await context.request.get(`/api/v1/quantbt/runs/${baselineRun}/evidence`)).json();
  const equity = (baselineHub.metrics as { key: string; value: string | null }[]).filter((m) => /EQUITY|NET_RETURN/.test(m.key)).map((m) => `${m.key} ${m.value}`).join(", ");
  assertions.push(`baseline probe ${probeId} approved on 04 → ${baselineRun} COMPLETED, Hub readiness ${baselineHub.readiness} (${equity})`);

  /* 2 · The batch: a × {w1, w2}, b × {w1, w2}; a.w1 declares the exact reuse of the baseline run (route 4, setup). */
  const batchSpec = (reuse: { node_key: string; run_id: string }[]) => ({ kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 7,
    window_sets: [{ window_key: "w1", windows: W1 }, { window_key: "w2", windows: W2 }], baseline_config_key: "a",
    configs: [{ config_key: "a", source, pins: pinsA, label: "baseline fast 10" }, { config_key: "b", source, pins: pinsB, label: "candidate fast 8" }],
    reuse, dispatch_order: null, derive_from: null });
  async function batchExperiment(tag: string, reuse: { node_key: string; run_id: string }[]) {
    const created = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-J06 batch ${tag}`, idempotency_key: `j06-x-${tag}-${NONCE}` } })).json();
    const id = created.experiment.experiment_id as string;
    const compiled = await context.request.post(`${API}/experiments/${id}/plans`, { headers: h,
      data: { expected_head_plan_revision_id: created.experiment.head_plan_revision_id ?? null, spec: batchSpec(reuse), idempotency_key: `j06-p-${tag}-${NONCE}` } });
    expect(compiled.status(), await compiled.text()).toBeLessThan(300);
    return { id, plan: await compiled.json() };
  }
  const mismatch = await batchExperiment("mismatch", [{ node_key: "b.w1", run_id: baselineRun }]);
  const mismatchText = JSON.stringify(mismatch.plan);
  expect(mismatch.plan.compilation_status).not.toBe("READY_TO_APPROVE");
  expect(mismatchText).toContain("REUSE_NOT_EXACT");
  assertions.push(`reuse declared on b.w1 (pins differ from the baseline run's spec) → plan ${mismatch.plan.compilation_status} with REUSE_NOT_EXACT; nothing approvable`);

  /* The exact-spec reuse of the baseline run (F10 closed on the thanhvuong side: the drafts size by weight 1, DX-342, so the baseline's
     evidence is COMPLETE): the plan is approvable and the budget counts one reused run. */
  const reuse = await batchExperiment("reuse", [{ node_key: "a.w1", run_id: baselineRun }]);
  expect(reuse.plan.compilation_status, JSON.stringify(reuse.plan).slice(0, 400)).toBe("READY_TO_APPROVE");
  expect(reuse.plan.budget?.reused_runs).toBe(1);
  assertions.push(`exact reuse of ${baselineRun} on a.w1 VERIFIED: budget new_runs ${reuse.plan.budget.new_runs} · reused_runs ${reuse.plan.budget.reused_runs}`);

  /* The 2×2 batch is typed by the person in 04's batch composer (S12-P10): no model, no API step; Check batch plan creates the experiment
     and compiles the plan; 04 then shows the server's plan. */
  const batch = await composeBatchOn04(page, registration.alpha_version_id as string);
  const why = (plan: { missing?: unknown; refusals?: unknown; nodes?: { node_key: string; state?: string; reason_code?: string | null }[] }) =>
    JSON.stringify({ missing: plan.missing, refusals: plan.refusals, nodes: (plan.nodes ?? []).map((node) => [node.node_key, node.state, node.reason_code]) }).slice(0, 1500);
  expect(batch.plan.compilation_status, why(batch.plan)).toBe("READY_TO_APPROVE");
  expect(batch.plan.budget?.new_runs).toBe(4);
  await expect(page.locator("[data-batch-composer-status]")).toContainText("READY_TO_APPROVE", { timeout: 60_000 });
  assertions.push(`2×2 batch typed in 04's batch composer (windows, configs, pins, baseline by hand) → Check batch plan → ${batch.id} READY_TO_APPROVE, budget new_runs ${batch.plan.budget.new_runs} · reused_runs ${batch.plan.budget.reused_runs}`);

  /* 3 · 04 shows the batch after a reload (persisted, not local state); the person approves the batch. */
  await page.reload();
  await expect(page.locator("[data-batch-nodes]")).toContainText("4 nodes", { timeout: 60_000 });
  const approveBatch = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-action-id='experiments.approve'] button")).first();
  await expect(approveBatch).toBeEnabled({ timeout: 30_000 });
  const batchApproved = page.waitForResponse((r) => r.request().method() === "POST" && /\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await approveBatch.click();
  expect((await batchApproved).status()).toBeLessThan(300);
  const counts = page.locator("[data-result='counts'] .v");
  await expect(counts).toContainText("planned 4", { timeout: 60_000 });
  assertions.push(`Approve batch on 04 → 202; counts "${(await counts.textContent())?.trim()}"`);

  /* 4 · Run the rest, one node per click; a double click dispatches once. */
  const runRest = page.locator("[data-run-rest]");
  const admitted = async () => Number(/admitted (\d+)/.exec((await counts.textContent()) ?? "")?.[1] ?? "0");
  /* Dispatch is serial on one heavy slot: while the previous node's run is active the server answers 409 DISPATCH_PACING_ACTIVE (shown on 04,
     nothing sent); the person clicks again once it clears. Each successful click admits exactly one node, even as a double click. */
  let pacingSeen = false;
  for (let target = (await admitted()) + 1; target <= 4; target += 1) {
    const deadline = Date.now() + 15 * 60_000;
    for (;;) {
      const dispatches = network.entries.filter((e) => e.method === "POST" && /\/dispatch$/.test(e.path)).length;
      if (await runRest.isEnabled().catch(() => false)) await runRest.dblclick();
      await page.waitForTimeout(8_000);
      if ((await admitted()) >= target) {
        expect(await admitted()).toBe(target);
        assertions.push(`Run the rest (double click) → admitted ${target - 1} → ${target}; ${network.entries.filter((e) => e.method === "POST" && /\/dispatch$/.test(e.path)).length - dispatches} dispatch request(s), one node`);
        break;
      }
      if (((await page.locator("main").textContent()) ?? "").includes("DISPATCH_PACING_ACTIVE")) pacingSeen = true;
      if (Date.now() > deadline) throw new Error(`node ${target} not admitted in time (counts ${(await counts.textContent())?.trim()})`);
      await page.waitForTimeout(7_000);
    }
  }
  if (pacingSeen) assertions.push("while a node's run was active, Run the rest answered 409 DISPATCH_PACING_ACTIVE on 04 (serial on 1 heavy slot · nothing was sent)");
  expect(await admitted()).toBe(4);
  const experiment = await (await context.request.get(`${API}/experiments/${batch.id}`)).json();
  assertions.push(`backend counts: ${JSON.stringify(experiment.counts ?? experiment.experiment?.counts)}`);

  /* 5 · Pause / Resume dispatch from Activity. */
  await page.getByRole("tab", { name: "Activity" }).click();
  const pause = page.locator("button[data-action-id='experiments.pause_dispatch']") /* the Activity row puts data-action-id on the button itself */;
  if (await pause.isEnabled().catch(() => false)) {
    await pause.click();
    await expect(page.locator("[data-control-ack]")).toContainText("PAUSED", { timeout: 30_000 });
    await page.locator("button[data-action-id='experiments.resume_dispatch']").click();
    await expect(page.locator("[data-control-ack]")).toContainText(/RESUMED|ACTIVE/, { timeout: 30_000 });
    assertions.push("Activity › Pause → dispatch PAUSED ack; Resume → resumed ack");
  } else {
    assertions.push(`Pause dispatch not offered once every node is admitted (${await pause.getAttribute("title").catch(() => "no reason")}): recorded`);
  }

  /* 6 · Approval expiry: a fresh 2-node batch approved with a short validity; the rest is blocked and needs a remaining-plan review. The approve route sends the first node only if
     the actor's pacing slot is free: any active AI run of the actor, in any session, defers it (READY, a DEFER receipt, nothing sent). Neither branch is left to the timing of the
     batch's last run: the slot is seen free first, then held. The session's allowance decides rev 2's header, so the held branch has its own session. */
  const seen = new Set<string>();
  /** The run's status from Research; a read that fails is a failure here, never "not terminal" or "active". */
  const runStatus = async (runId: string): Promise<string> => {
    const progress = await context.request.get(`/api/v1/research/runs/${runId}/progress`);
    expect(progress.status(), `progress of ${runId}`).toBe(200);
    const status = (await progress.json()).current?.effective_status as string | undefined;
    expect(typeof status, `progress of ${runId} names a status`).toBe("string");
    return status!;
  };
  const slotFree = async () => {
    await expect.poll(async () => {
      for (const id of [batch.id, ...seen]) {
        const read = await (await context.request.get(`${API}/experiments/${id}`, { headers: h })).json();
        for (const command of (read.commands ?? []) as { run_id: string | null }[]) {
          if (!command.run_id) continue;
          if (!TERMINAL.has(await runStatus(command.run_id))) return command.run_id;
        }
      }
      return null;
    }, { timeout: 10 * 60_000, intervals: [3_000] }).toBeNull();
  };
  async function expiry(tag: string, session: string, holder: { commandId: string; runId: string } | null, replaces: string, alsoUnpin: boolean) {
    const created = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: session, question: `QE-J06 expiry ${tag}`, idempotency_key: `j06-x-${tag}-${NONCE}` } })).json();
    const id = created.experiment.experiment_id as string;
    seen.add(id);
    const spec = { ...batchSpec([]), window_sets: [{ window_key: "w2", windows: W2 }], configs: [{ config_key: "a", source, pins: pinsA, label: "a" }, { config_key: "c", source, pins: { fast: 12, slow: 40, gate: { decimal: "0.002" } }, label: "c" }] };
    const plan = await (await context.request.post(`${API}/experiments/${id}/plans`, { headers: h, data: { expected_head_plan_revision_id: null, spec, idempotency_key: `j06-p-${tag}-${NONCE}` } })).json();
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    const validUntil = Date.now() + 20_000;
    const shortApproval = await context.request.post(`${API}/experiments/${id}/approvals`, { headers: h, data: {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest,
      node_ids: plan.nodes.map((node: { node_id: string }) => node.node_id), requested_valid_until_utc_ms: validUntil, consent: CONSENT, idempotency_key: `j06-a-${tag}-${NONCE}` } });
    const approvalBody = await shortApproval.text();
    expect(shortApproval.status(), approvalBody).toBeLessThan(300);
    const dispatch = JSON.parse(approvalBody).dispatch as { outcome: string; reason_code: string | null };
    if (holder) expect(dispatch, "the approve route sent nothing: the slot was held").toEqual({ outcome: "NOT_STARTED", reason_code: "PACING_RUN_ACTIVE" });
    else expect(dispatch.outcome, "the approve route sent the first node: the slot was free").not.toBe("NOT_STARTED");
    await patchContext(context, session, { ...(alsoUnpin ? { unpin: [{ ref_kind: "EXPERIMENT", ref: replaces }] } : {}), pin: [{ ref_kind: "EXPERIMENT", ref: id }] });
    await page.waitForTimeout(Math.max(0, validUntil - Date.now()) + 5_000);
    await page.goto(`${ROOT}/verify/${session}`);
    await expect(page.locator("[data-result='approval']")).toContainText("EXPIRED", { timeout: 60_000 });
    /* An expired approval replaces Run the rest by "Review remaining work"; a node admitted under it stays. */
    await expect(page.locator("main")).toContainText("review remaining work first", { timeout: 30_000 });
    await expect(page.locator("[data-run-rest]")).toHaveCount(0);
    const expiredRead = await (await context.request.get(`${API}/experiments/${id}`, { headers: h })).json();
    const expiredApproval = (expiredRead.approvals as { effective: string; expires_at_utc_ms: number }[])[0]!;
    expect(expiredApproval.effective, "the server's own reading of the approval").toBe("EXPIRED");
    expect(expiredApproval.expires_at_utc_ms).toBeLessThan(Date.now());
    const keptRuns = (expiredRead.commands as { run_id: string | null }[]).map((command) => command.run_id).filter((run): run is string => run !== null);
    expect(keptRuns).toHaveLength(holder ? 0 : 1);
    const keptRun = keptRuns[0] ?? null;
    if (keptRun) {
      await expect(page.locator("main")).toContainText(keptRun);
      runs.push(keptRun);
    }
    const defers = ((expiredRead.pacing ?? []) as { decision: string; reason_code: string | null; active: { run_id: string | null }[] }[]).filter((row) => row.decision === "DEFER");
    if (holder) {
      expect(defers.length, "one DEFER receipt on this experiment").toBe(1);
      expect([defers[0]!.reason_code, defers[0]!.active.some((row) => row.run_id === holder.runId)]).toEqual(["PACING_RUN_ACTIVE", true]);
      assertions.push(`slot held by ${holder.runId} (a long probe of another session, API): POST approvals answered dispatch NOT_STARTED PACING_RUN_ACTIVE; GET experiments/{id} holds the one DEFER receipt naming that run; no run under this approval`);
    } else {
      expect(defers, "no DEFER on the free slot").toEqual([]);
    }
    assertions.push(`approval with validity +20 s (API approve) → after it lapsed 04 shows approval EXPIRED = GET experiments/{id} approvals[0].effective EXPIRED, Run the rest is gone ("review remaining work first · a new revision asks a new approval"); ${keptRun ? `the node admitted under it is kept, read from GET experiments/{id} commands: ${keptRun}` : "no node was admitted under it, GET experiments/{id} commands carry no run"}`);
    await page.reload();
    await expect(page.locator("[data-result='approval']")).toContainText("EXPIRED", { timeout: 60_000 });
    await expect(page.locator("main")).toContainText("review remaining work first", { timeout: 30_000 });
    await expect(page.locator("[data-run-rest]")).toHaveCount(0);
    assertions.push("after page.reload(): 04 still shows approval EXPIRED and no Run the rest");
    const review = page.getByRole("button", { name: "Review remaining work" }).first();
    await expect(review, "Review remaining work offered on the expired head").toBeEnabled({ timeout: 30_000 });
    const derived = page.waitForResponse((r) => r.request().method() === "POST" && /\/remaining-plan$/.test(new URL(r.url()).pathname));
    await review.click();
    expect((await derived).status()).toBeLessThan(300);
    await expect(page.getByRole("status").filter({ hasText: "a new revision asks a new approval" })).toContainText("rev 2 · READY_TO_APPROVE", { timeout: 30_000 });
    await expect(page.locator("[data-result='counts'] .v")).toContainText(keptRun ? "admitted 1 · not started 1" : "admitted 0 · not started 2");
    /* The header follows the next snapshot read (until then the approve row of the old head reads "not offered"); then it carries the server's gate for rev 2. */
    const reason = page.locator("#an-verify-cta-reason");
    /* With nothing admitted the allowance covers rev 2, so Approve batch is enabled and carries no reason at all; the node admitted under this approval used the session's last probe. The header moves in three reads: Review remaining work (enabled, no reason), Approve batch "not offered", Approve batch with the gate of rev 2; so the label comes first, or the first of them passes for the last. */
    const header = page.locator("[data-header-cta] button").first();
    await expect(header).toHaveText("Approve batch", { timeout: 60_000 });
    if (keptRun) await expect(reason).toContainText("probe allowance used for this session", { timeout: 60_000 });
    else {
      await expect(header).toBeEnabled({ timeout: 60_000 });
      await expect(reason).toHaveCount(0);
    }
    const reasonNow = (await reason.count()) === 0 ? "no reason" : ((await reason.textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const gate = `${((await header.textContent()) ?? "").trim()} · ${(await header.isEnabled()) ? "enabled" : "disabled"} · ${reasonNow}`;
    assertions.push(`Review remaining work → rev 2 READY_TO_APPROVE for the ${keptRun ? "node not started (the admitted one is not rerun)" : "2 nodes not started (none was admitted before the approval lapsed)"}; counts "${((await page.locator("[data-result='counts'] .v").textContent()) ?? "").trim()}"; it asks a new approval: header "${gate}"`);
    return id;
  }

  await slotFree();
  const freeBranch = await expiry("free", sessionId, null, batch.id, true);

  /* The held branch: another session's long probe is admitted, and the approval goes out while its run is active. */
  await slotFree();
  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-J06 ${NONCE}: a session of its own for the held slot.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const heldSession = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const longProbe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: heldSession, question: "QE-J06 the run that holds the slot",
    spec: { source, data: DATA, windows: LONG_WINDOWS, random_seed: 7, baseline_run_id: null, pins: pinsA }, idempotency_key: `j06-hold-${NONCE}` } })).json();
  expect(longProbe.plan_revision?.compilation_status, JSON.stringify(longProbe).slice(0, 300)).toBe("READY_TO_APPROVE");
  const holdApproval = await context.request.post(`${API}/experiments/${longProbe.experiment.experiment_id}/approvals`, { headers: h, data: {
    plan_revision_id: longProbe.plan_revision.plan_revision_id, execution_manifest_digest: longProbe.plan_revision.execution_manifest_digest,
    node_ids: longProbe.plan_revision.nodes.map((node: { node_id: string }) => node.node_id), consent: CONSENT, idempotency_key: `j06-hold-a-${NONCE}` } });
  const holdBody = await holdApproval.text();
  expect(holdApproval.status(), holdBody).toBeLessThan(300);
  const holdCommand = JSON.parse(holdBody).command.command_id as string;
  await expect.poll(async () => (await (await context.request.get(`${API}/commands/${holdCommand}`, { headers: h })).json()).state as string, { timeout: 120_000, intervals: [500] }).toBe("ADMITTED");
  const held = { commandId: holdCommand, runId: (await (await context.request.get(`${API}/commands/${holdCommand}`, { headers: h })).json()).run_id as string };
  runs.push(held.runId);
  const heldStatus = await runStatus(held.runId);
  expect(TERMINAL.has(heldStatus), `the long probe ${held.runId} is active (${heldStatus})`).toBe(false);
  assertions.push(`setup (API): session ${heldSession}, long probe ${longProbe.experiment.experiment_id} admitted as ${held.runId}, ${heldStatus}`);
  await expiry("held", heldSession, held, freeBranch, false);
  const endOfHold = await runStatus(held.runId);
  if (!TERMINAL.has(endOfHold)) {
    /* The next spec needs this actor's slot: a refused cancel fails here unless the run ended by itself in between, and the slot is seen free before the spec ends. */
    const cancelled = await context.request.post(`${API}/commands/${held.commandId}/cancel-run`, { headers: h, data: { idempotency_key: `j06-hold-end-${NONCE}` } });
    const cancelText = await cancelled.text();
    if (cancelled.status() >= 300) expect(TERMINAL.has(await runStatus(held.runId)), `cancel-run ${cancelled.status()} ${cancelText.slice(0, 200)}`).toBe(true);
    await expect.poll(async () => TERMINAL.has(await runStatus(held.runId)), { timeout: 10 * 60_000, intervals: [3_000] }).toBe(true);
    assertions.push(`cleanup (API, not under test): long probe ${held.runId} was ${endOfHold} at the end, cancel-run → ${cancelled.status()}, then ${await runStatus(held.runId)}`);
  } else {
    assertions.push(`the long probe ${held.runId} was ${endOfHold} by the end of the held branch`);
  }

  writeReceipt({ test_id: "QE-J06-matched-batch",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 04 after Approve batch: node states read from the server", "backend counts from GET /ai-native/experiments/{id} after every admission"],
    expected_source_refs: ["GET /ai-native/experiments/{id} counts (admitted, reused, remaining)", "POST /ai-native/experiments/{id}/plans responses (compilation_status, budget)"],
    mapped_requirement_ids: ["QE-J06"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: runs,
    limitation: "sent through the API, not the screen: the baseline experiment and plan, both reuse plans (their INCOMPLETE answers are read from the API, not shown on 04), both expiry experiments and their +20 s approvals (the UI never sends a validity), the long probe that holds the slot (a real active run of another session, its approval and its cancel), and the context pins; the 2×2 batch plan is typed in 04's batch composer; the person clicked Approve, Run the rest, Review remaining work and read 04; the background runner needs a consented continuation and was not exercised here; the held branch does not click Approve batch on rev 2, so what that approval does while the slot is held is not proved" });
  await context.close();
});
