/**
 * S12-P19 · p19c · screen 04 on the cell, one matched batch (A2 §9.6, §17 QE-T026, QE-T033). Lane BROWSER_QUANTBT_REAL.
 *  - QF-04-03 the plan review panel before Approve: baseline, candidate, intended diff, comparability, reuse vs new, budget and scope, against the plan GET.
 *  - QF-04-18 node selection moves Results; Pin Results keeps it on another node with its label; Unpin returns.
 *  - QF-04-20 the resource wait while a run is active (the approval EXPIRED half is QE-J06; a quota refusal needs a fault).
 *
 * Setup through the API (not under test): the registered source, the baseline probe and its pin. The batch is typed by the person in 04's composer, a
 * 2×2 with an exact reuse on a.w1. One new run is made; it ends on its own before the test ends (one AI Native run per actor in flight).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.27.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19c-bat-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/* The always-exposed test rule of qe-j06 / qe-w3-reuse-composer: an exact reuse needs a reused run with COMPLETE evidence. Test bytes, not an alpha. */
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
  return `${head}${ALTERNATING}\n`.replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C batch ${NONCE} · always-exposed test rule (not an alpha) · minimal valid imported alpha`);
}
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const W2 = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const PINS_A = { fast: "10", slow: "40", gate: "0.002" };
const PINS_B = { fast: "8", slow: "40", gate: "0.002" };

test.setTimeout(45 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

function kv(scope: Locator, key: string): Locator {
  return scope.locator(".an-kv").filter({ has: scope.page().locator(".k", { hasText: new RegExp(`^${key}$`) }) }).locator(".v").first();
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

async function effectiveStatus(context: BrowserContext, runId: string): Promise<string> {
  const progress = await getJson(context, `/api/v1/research/runs/${runId}/progress`);
  return (progress.current?.effective_status ?? progress.run?.status ?? "") as string;
}

/** The person types the 2×2 batch; a.w1 reuses the baseline run. */
async function composeBatch(page: Page, versionId: string, baselineRun: string): Promise<{ id: string; plan: any }> {
  await page.getByRole("button", { name: "Compose batch plan" }).click();
  const form = page.getByRole("form", { name: "Batch composer" });
  await expect(form).toBeVisible();
  await form.getByLabel("question", { exact: true }).fill(`QE-P19C ${NONCE}: does fast 8 beat fast 10 on two windows?`);
  await form.getByLabel("dataset_id", { exact: true }).fill(DATA.dataset_id);
  await form.getByLabel("symbol", { exact: true }).fill(DATA.symbol);
  await form.getByLabel("timeframe", { exact: true }).fill(DATA.timeframe);
  await form.getByLabel("random seed", { exact: true }).fill("7");
  for (const [index, [key, w]] of ([["w1", W1], ["w2", W2]] as const).entries()) {
    if (index > 0) await form.getByRole("button", { name: "Add window set" }).click();
    await form.getByLabel(`window set ${index + 1} key`, { exact: true }).fill(key);
    const bounds = [w.is.start, w.oos.start, w.holdout.start, w.holdout.end_exclusive];
    for (const [at, label] of ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].entries()) await form.getByLabel(`window ${key} ${label}`, { exact: true }).fill(bounds[at]!);
  }
  for (const [index, [key, label, pins]] of ([["a", "baseline fast 10", PINS_A], ["b", "candidate fast 8", PINS_B]] as const).entries()) {
    await form.getByLabel(`config ${index + 1} key`, { exact: true }).fill(key);
    await form.getByLabel(`config ${index + 1} label`, { exact: true }).fill(label);
    const select = form.getByRole("combobox", { name: `config ${key} source`, exact: true });
    await expect(select.locator("option")).not.toHaveCount(1, { timeout: 60_000 });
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
  const reuse = form.getByRole("combobox", { name: "reuse run for node a.w1", exact: true });
  await expect(reuse.locator("option", { hasText: baselineRun })).toHaveCount(1, { timeout: 60_000 });
  await reuse.selectOption(baselineRun);
  const compiled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await expect(form.getByRole("button", { name: "Check batch plan" })).toBeEnabled();
  await form.getByRole("button", { name: "Check batch plan" }).click();
  const response = await compiled;
  expect(response.status(), await response.text()).toBeLessThan(300);
  return { id: /\/experiments\/([^/]+)\/plans$/.exec(new URL(response.url()).pathname)![1]!, plan: await response.json() };
}

test("QE-P19C-batch-review: 04's plan panel against the plan GET; node selection, Pin Results and Unpin move Results; a run in flight makes the rest wait", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const runs: string[] = [];

  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19C ${NONCE}: a batch to read.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test). */
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19c-bat-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(), idempotency_key: `p19c-bat-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h, data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p19c-bat-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h, data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p19c-bat-reg-${NONCE}` } })).json();
  const versionId = registration.alpha_version_id as string;
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: versionId, digest: validation.source_digest };
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-P19C ${NONCE} baseline`,
    spec: { source, data: DATA, windows: W1, random_seed: 7, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.002" } } }, idempotency_key: `p19c-bat-probe-${NONCE}` } })).json();
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] } });
  expect(pinned.status()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): ${ALPHA_ID} ${versionId}; baseline probe ${probe.experiment.experiment_id}`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.getByRole("tab", { name: "Conversation" }).click();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  const baselineRun = (await page.locator("[data-result='run_id'] .v").textContent())!.trim();
  runs.push(baselineRun);
  await waitEvidence(page, baselineRun);
  assertions.push(`baseline approved on 04 → ${baselineRun}, evidence read`);

  const batch = await composeBatch(page, versionId, baselineRun);
  expect(batch.plan.compilation_status, JSON.stringify({ missing: batch.plan.missing, refusals: batch.plan.refusals }).slice(0, 600)).toBe("READY_TO_APPROVE");
  assertions.push(`2×2 typed in the composer, reuse a.w1 = ${baselineRun} → ${batch.id} ${batch.plan.plan_revision_id} READY_TO_APPROVE`);

  /* QF-04-03 · the panel against the plan the server holds, before Approve and after a reload. */
  const card = page.locator("[data-verify-card='experiment']");
  const plan = await getJson(context, `${API}/plans/${batch.plan.plan_revision_id}`);
  expect(plan.budget.reused_runs).toBe(1);
  expect(plan.budget.new_runs).toBe(3);
  const comparisons = plan.comparisons as { window_key: string; baseline_node_key: string; candidate_node_key: string; comparability: { status: string; same_axes: string[]; intended_differences: string[]; uncontrolled_differences: string[]; missing_axes: string[] } }[];
  expect(comparisons.length).toBeGreaterThan(0);
  const panel = async (when: string) => {
    await expect(kv(card, "plan")).toContainText(`READY_TO_APPROVE · ${plan.plan_revision_id}`, { timeout: 60_000 });
    await expect(kv(card, "keeps")).toContainText("baseline a · baseline fast 10");
    await expect(kv(card, "keeps")).toContainText("exact reuse on w1 · no new run");
    await expect(kv(card, "changes")).toContainText("b · candidate fast 8");
    await expect(kv(card, "will run")).toContainText("3 new runs · 1 reused");
    for (const row of comparisons) await expect(kv(card, "comparability")).toContainText(`${row.window_key} ${row.comparability.status}`);
    const snap = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const approveRow = (snap.available_actions as { action_id: string; cost_summary?: string | null }[]).find((row) => row.action_id === "experiments.approve");
    if (approveRow?.cost_summary) await expect(kv(card, "cost")).toContainText(approveRow.cost_summary);
    else await expect(kv(card, "cost")).toContainText("NOT_PUBLISHED");
    const budgetCard = page.locator("[data-verify-card='budget']");
    await expect(kv(budgetCard, "compute")).toContainText("3 new runs · 1 reused");
    await expect(page.locator("[data-batch-nodes]")).toContainText("4 nodes");
    for (const node of plan.nodes as { node_key: string; operation: string }[]) await expect(page.locator(`[data-node-row='${node.node_key}']`)).toContainText(node.operation);
    assertions.push(`${when}: keeps "${((await kv(card, "keeps").textContent()) ?? "").slice(0, 110)}"; changes "${((await kv(card, "changes").textContent()) ?? "").slice(0, 90)}"; will run "${((await kv(card, "will run").textContent()) ?? "").slice(0, 90)}"; comparability "${((await kv(card, "comparability").textContent()) ?? "").slice(0, 90)}"; cost "${((await kv(card, "cost").textContent()) ?? "").slice(0, 120)}"`);
  };
  await panel("before Approve");
  await page.reload();
  await page.getByRole("tab", { name: "Conversation" }).click();
  await panel("after page.reload()");
  persistence.push(`page.reload() before Approve: the plan panel reads ${plan.plan_revision_id} again and matches GET plans/{id}`);

  /* Details: baseline vs candidate, same axes, intended and uncontrolled differences, missing axes. */
  await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: /Details/ }).click();
  const drawer = page.getByRole("dialog", { name: "Details" }).or(page.locator("[role='complementary'][aria-label='Details']")).first();
  await expect(drawer).toBeVisible();
  for (const row of comparisons) {
    const section = drawer.locator(`[data-comparison='${row.window_key}']`).filter({ hasText: row.candidate_node_key }).first();
    await expect(section).toContainText(`${row.baseline_node_key} vs ${row.candidate_node_key} · ${row.comparability.status}`);
    for (const value of row.comparability.intended_differences) await expect(kv(section, "intended")).toContainText(value);
    for (const value of row.comparability.same_axes.slice(0, 5)) await expect(kv(section, "same")).toContainText(value);
    if (row.comparability.uncontrolled_differences.length === 0) await expect(kv(section, "uncontrolled")).toHaveText("none");
    if (row.comparability.missing_axes.length === 0) await expect(kv(section, "missing")).toHaveText("none");
  }
  assertions.push(`Details › comparisons, per window, against plan.comparisons: ${comparisons.map((row) => `${row.window_key}: ${row.baseline_node_key} vs ${row.candidate_node_key} ${row.comparability.status}, intended [${row.comparability.intended_differences.join(", ")}], uncontrolled [${row.comparability.uncontrolled_differences.join(", ")}]`).join(" · ")}`);
  await page.keyboard.press("Escape");
  await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Conversation" }).click();

  /* Approve batch: the reused node is REUSED at once; one new run starts. */
  const approve = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(card.locator("[data-action-id='experiments.approve'] button")).first();
  await expect(approve).toBeEnabled({ timeout: 60_000 });
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await approve.click();
  const approveResponse = await approved;
  expect(approveResponse.status(), await approveResponse.text()).toBeLessThan(300);
  const approvalBody = await approveResponse.json();
  await expect(page.locator("[data-node-row='a.w1']")).toContainText("REUSED", { timeout: 60_000 });

  /* The scope of the approval: Details › grant names the exact nodes the server approved (the EXECUTE ones; a.w1 is not among them). */
  const executeIds = (plan.nodes as { node_id: string; node_key: string; disposition?: string }[]).filter((node) => node.node_key !== "a.w1").map((node) => node.node_id).sort();
  expect([...(approvalBody.approval.node_ids as string[])].sort()).toEqual(executeIds);
  await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: /Details/ }).click();
  const grantDrawer = page.getByRole("dialog", { name: "Details" });
  await expect(grantDrawer).toContainText(`${approvalBody.approval.approval_id} · ${executeIds.length} nodes`, { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Conversation" }).click();
  assertions.push(`scope: the approval covers ${executeIds.length} EXECUTE nodes, not the reused a.w1 (POST answer); Details › grant says "${approvalBody.approval.approval_id} · ${executeIds.length} nodes"`);
  const activeNode = async () => {
    const detail = await getJson(context, `${API}/experiments/${batch.id}`);
    return (detail.head_nodes as { node_id: string; node_key: string; command: { command_id: string; state: string; run_id: string | null } | null }[]).find((node) => node.command?.run_id) ?? null;
  };
  await expect.poll(async () => (await activeNode())?.command?.run_id ?? "", { timeout: 300_000, intervals: [3_000] }).toMatch(/^rrun_/);
  const running = (await activeNode())!;
  const newRun = running.command!.run_id!;
  runs.push(newRun);
  assertions.push(`Approve batch → a.w1 REUSED, ${running.node_key} admitted as ${newRun}`);

  /* QF-04-18 · selection reads the snapshot of that node; Results follows it. */
  const selected = page.locator("[data-result='selected'] .v");
  const runIdCell = page.locator("[data-result='run_id'] .v");
  const nodes = (await getJson(context, `${API}/experiments/${batch.id}`)).head_nodes as { node_id: string; node_key: string }[];
  const idOf = (key: string) => nodes.find((node) => node.node_key === key)!.node_id;
  const select = async (key: string): Promise<{ snapshot: any; post: Response }> => {
    const read = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/snapshot`) && new URL(r.url()).searchParams.get("node_id") === idOf(key) && r.ok(), { timeout: 30_000 });
    const stored = page.waitForResponse((r) => r.request().method() === "POST" && /\/view-contexts\/[^/]+\/selection$/.test(new URL(r.url()).pathname), { timeout: 30_000 });
    await page.locator(`[data-select-node='${key}']`).click();
    const [answer, post] = await Promise.all([read, stored]);
    await expect(page.locator(`[data-select-node='${key}']`)).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    return { snapshot: await answer.json(), post };
  };
  const label = (key: string) => key.replace(".", " ");
  const notStartedKey = nodes.map((node) => node.node_key).find((key) => key !== "a.w1" && key !== running.node_key)!;

  const toReused = await select("a.w1");
  expect(toReused.post.status()).toBeLessThan(300);
  expect(toReused.post.request().postDataJSON()).toEqual({ experiment_id: batch.id, node_id: idOf("a.w1") });
  expect(toReused.snapshot.selected.node_id).toBe(idOf("a.w1"));
  await expect(selected).toContainText(`${label("a.w1")} · node `);
  await expect(runIdCell).toContainText(baselineRun);
  await expect(page.locator("[data-selection-note]")).toContainText("selection kept for the next turn", { timeout: 30_000 });
  assertions.push(`select a.w1 → GET snapshot?experiment_id&node_id selected ${idOf("a.w1")}; POST selection ${toReused.post.status()}; Results "${((await selected.textContent()) ?? "").trim()}", run ${baselineRun}`);

  const toOther = await select(notStartedKey);
  expect(toOther.snapshot.selected.node_id).toBe(idOf(notStartedKey));
  await expect(selected).toContainText(`${label(notStartedKey)} · node `);
  await expect(runIdCell).toHaveText("UNBOUND");
  assertions.push(`select ${notStartedKey} (not started) → Results "${((await selected.textContent()) ?? "").trim()}", run_id UNBOUND`);

  /* Pin the reused node's Results, then select elsewhere. */
  await select("a.w1");
  await page.locator("[data-pin-results]").click();
  await select(notStartedKey);
  const pinnedLine = page.locator("[data-pinned-line]");
  await expect(pinnedLine).toContainText(`Pinned to run ${baselineRun} · ${label("a.w1")}`, { timeout: 30_000 });
  await expect(runIdCell).toContainText(baselineRun);
  await expect(selected).toContainText(`${label("a.w1")} · node `);
  await expect(page.locator(`[data-select-node='${notStartedKey}']`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-selected-work], main").first()).toContainText(label(notStartedKey));
  assertions.push(`Pin Results on a.w1, select ${notStartedKey}: the table selects ${notStartedKey}, Results stays on a.w1 and says "${((await pinnedLine.textContent()) ?? "").trim()}"`);

  await page.getByRole("button", { name: "Unpin", exact: true }).click();
  await expect(pinnedLine).toHaveCount(0);
  await expect(selected).toContainText(`${label(notStartedKey)} · node `);
  await expect(runIdCell).toHaveText("UNBOUND");
  assertions.push(`Unpin → Results follows ${notStartedKey} again`);

  /* The in-flight lock: two clicks at once, the last one wins, never two concurrent writes. */
  const selectionPosts = () => network.entries.filter((entry) => entry.method === "POST" && /\/view-contexts\/[^/]+\/selection$/.test(entry.path)).length;
  const postsBefore = selectionPosts();
  /* The second click's write follows the first: wait for it, or a reload cancels it and the first click is what is stored. */
  const lastStored = page.waitForResponse((r) => r.request().method() === "POST" && /\/view-contexts\/[^/]+\/selection$/.test(new URL(r.url()).pathname) && (r.request().postData() ?? "").includes(idOf("a.w1")), { timeout: 30_000 });
  await page.locator(`[data-select-node='${running.node_key}']`).click();
  await page.locator("[data-select-node='a.w1']").click();
  await expect(page.locator("[data-select-node='a.w1']")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(selected).toContainText(`${label("a.w1")} · node `, { timeout: 30_000 });
  expect((await lastStored).ok()).toBe(true);
  await expect.poll(selectionPosts, { timeout: 15_000 }).toBeGreaterThan(postsBefore);
  assertions.push(`two quick clicks (${running.node_key}, then a.w1): a.w1 wins; ${selectionPosts() - postsBefore} POST selection`);

  await page.reload();
  await page.getByRole("tab", { name: "Conversation" }).click();
  await expect(page.locator("[data-batch-nodes]")).toContainText("4 nodes", { timeout: 60_000 });
  /* The default node draws until the snapshot names the stored selection, so this waits for it. */
  await expect(page.locator("[data-select-node='a.w1']")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(page.locator("[data-select-node][aria-pressed='true']")).toHaveCount(1, { timeout: 30_000 });
  const pressed = await page.locator("[data-select-node][aria-pressed='true']").getAttribute("data-select-node");
  await expect(page.locator("[data-pinned-line]")).toHaveCount(0);
  expect(pressed).toBe("a.w1"); // not the default node: the stored selection came back
  await expect(selected).toContainText(`${label("a.w1")} · node `, { timeout: 30_000 });
  await expect(runIdCell).toContainText(baselineRun, { timeout: 30_000 });
  persistence.push(`page.reload(): the table selects ${pressed}, Results reads it again from the server; a pin is view state and is gone`);
  assertions.push(`after page.reload(): selected ${pressed}, no pin line`);

  /* QF-04-20 · the rest waits while the run is active. */
  const status = await effectiveStatus(context, newRun);
  const runRest = page.locator("[data-run-rest]");
  let waited = "";
  if (!/COMPLETED|FAILED|CANCELLED/.test(status)) {
    if (await runRest.isEnabled()) {
      const asked = page.waitForResponse((r) => r.request().method() === "POST" && /\/dispatch/.test(new URL(r.url()).pathname), { timeout: 30_000 });
      await runRest.click();
      const answer = await asked;
      const body = await answer.json();
      waited = `Run the rest while ${newRun} is ${status}: HTTP ${answer.status()} ${body.error?.code ?? body.pacing?.decision ?? ""}`;
      if (answer.status() === 409) await expect(page.locator("[data-verify-refusal]")).toContainText("DISPATCH_PACING_ACTIVE");
    } else {
      waited = `Run the rest disabled while ${newRun} is ${status}: "${((await page.locator("[data-run-rest-reason]").textContent()) ?? "").trim()}"`;
    }
    assertions.push(`resource wait: ${waited}`);
  } else {
    assertions.push(`resource wait not shown: ${newRun} was already ${status} at this step`);
  }
  await page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name: "Activity" }).click();
  const waitRows = page.locator("[data-activity-row='verify']").filter({ hasText: "waiting for resource" });
  const waitCount = await waitRows.count();
  const detail = await getJson(context, `${API}/experiments/${batch.id}`);
  const defers = (detail.pacing ?? []).filter((item: { decision: string }) => item.decision === "DEFER");
  expect(waitCount).toBe(defers.length);
  assertions.push(`Activity "waiting for resource" rows ${waitCount} = DEFER pacing receipts ${defers.length} in GET experiments/{id}${waitCount > 0 ? `: "${((await waitRows.first().textContent()) ?? "").trim().slice(0, 140)}"` : " (this run deferred nothing, so nothing is proved here; the waiting chip is QE-P12-pacing-reason)"}`);

  /* The run ends on its own before this test ends. */
  await expect.poll(async () => effectiveStatus(context, newRun), { timeout: 20 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED)$/);

  writeReceipt({
    test_id: "QE-P19C-batch-review",
    mapped_requirement_ids: ["QF-04-03", "QF-04-18", "QF-04-20", "QE-T026"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: runs, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET plans/{id} (budget, comparisons, nodes)", "GET sessions/{id}/snapshot (cost summary, selected)", "POST view-contexts/{vc}/selection request and answer", "GET experiments/{id} (head_nodes, pacing)", "GET /research/runs/{id}/progress"],
    limitation: "setup through the API: registered source, baseline probe, pin; a pin is view state, so a reload clears it by design; the approval EXPIRED half of QF-04-20 is QE-J06 and a quota refusal needs a fault",
  });
  await context.close();
});
