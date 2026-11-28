/**
 * QE-J05 · chat / agent events → the same business actions (A2 §10) on the
 * cell. The scripted test adapter (labelled TEST_ADAPTER, A2 §12.1) emits
 * model events; every tool call goes through the real gateway and services;
 * every approval, Apply and answer is the person's click. The pass reads runs,
 * asks a clarifying question (answering runs nothing), proposes a source
 * change the person applies, prepares a plan the agent cannot approve, has the
 * person approve one allowed probe that runs on the research authority, shows
 * a repeated tool call id has one effect, and ends with a scripted review and
 * decision proposal on the real run. Lane BROWSER_QUANTBT_REAL.
 *
 * S12-P14 (QE-T088 review stage, QF-05-24): while the first review is FAILED_PROVIDER (run and evidence done, review owed), 05
 * Open in Evidence Hub, toolbar Replay and Open in Compare stay usable; control-api then restarts (labelled dev-cell fault) and the
 * review still reads FAILED_PROVIDER with Retry review enabled before the person retries.
 *
 * Setup through the API (not under test): two drafts of the session — one
 * plain template draft for the proposals, one registered DRAFT version for
 * the probe — and the pins the scenarios read (the adapter reads pinned refs
 * only).
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, bridgeProbe, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.1.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-j05-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const REGISTERED_SOURCE = unitWeight(TEMPLATE)
  .replace('"version": "1.0.0"', `"version": "${VERSION}"`)
  .replace('"""Minimal valid imported alpha', `"""QE-J05 ${NONCE} · minimal valid imported alpha`);

test.setTimeout(45 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[]; mode?: "ASK" | "BUILD" }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
}

/** One person message through the composer; resolves with the POST messages answer. */
async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

test("QE-J05: agent events reach the real business actions; every approval, Apply and answer is the person's", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const runsCreated: string[] = [];

  /* A completed run of this workspace with readable evidence, from the ACL-filtered Run Library (nothing invented). */
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  const items = (library.items ?? library.rows ?? []) as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const prior = items.find((item) => item.binding?.alpha_id);
  expect(prior, "a COMPLETED run with an alpha binding in the admin workspace (QE-J01 / QE-J04 leave one)").toBeTruthy();
  const priorRun = prior!.run_id;
  const priorAlpha = prior!.binding!.alpha_id!;
  const runCountBefore = items.length;

  /* Session started by the person's first Send on 01 (the adapter's general reply). */
  await page.goto(`${ROOT}/start`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible();
  await send(page, `QE-J05 ${NONCE}: I want to look at runs I already have.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toContainText("TEST_ADAPTER", { timeout: 60_000 });
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: priorRun }, { ref_kind: "ALPHA", ref: priorAlpha }] });
  assertions.push(`session ${sessionId} (first Send on 01); pinned RUN ${priorRun} + ALPHA ${priorAlpha} from the Run Library`);

  /* (a) Read runs: read_context and read_evidence on 05 (CHAT); each call is a gateway tool call with an exposure row. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 120_000 });
  await expect(page.locator("[data-receipt-card][data-source-kind='REAL']").first()).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:read_evidence");
  await expect(page.locator("main")).toContainText(`Evidence of ${priorRun}:`, { timeout: 120_000 });
  const exposures = await (await context.request.get(`${API}/sessions/${sessionId}/exposures`)).json();
  const exposureCalls = (exposures.items as { tool_call_id: string | null; operation_id: string | null; source_kind: string }[]).filter((row) => row.tool_call_id?.startsWith("tc_read_"));
  expect(exposureCalls.length).toBeGreaterThan(0);
  expect(exposureCalls.some((row) => row.tool_call_id!.startsWith("tc_read_evidence_"))).toBe(true);
  assertions.push(`read_context + read_evidence on 05: REAL receipt cards; ${exposureCalls.length} exposure rows from gateway tool calls (${[...new Set(exposureCalls.map((row) => row.operation_id))].join(", ")})`);

  /* (b) A clarifying question: the answer is the person's reply; it starts nothing. */
  const approvalsBefore = network.entries.filter((e) => e.method === "POST" && /\/approvals$/.test(e.path)).length;
  await send(page, "scenario:question");
  const card = page.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  await card.getByRole("radio", { name: "In-sample" }).check();
  const replied = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/interactions\/[^/]+\/reply$/.test(new URL(r.url()).pathname));
  await card.getByRole("button", { name: "Send answer" }).click();
  expect((await replied).status()).toBeLessThan(300);
  await expect(card.locator("[data-closed-reason]")).toContainText("answered", { timeout: 60_000 });
  await expect(page.locator("main")).toContainText("You answered is; an answer is context only, nothing was approved or run.", { timeout: 120_000 });
  const libraryAfterAnswer = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).json();
  expect((libraryAfterAnswer.items ?? libraryAfterAnswer.rows ?? []).length).toBe(runCountBefore);
  expect(network.entries.filter((e) => e.method === "POST" && /\/approvals$/.test(e.path)).length).toBe(approvalsBefore);
  assertions.push("question card → person's Send answer (In-sample) → closed 'answered'; the continued turn says nothing was approved or run; no approval POST, Run Library count unchanged");

  /* Setup: a plain template draft (proposals) and a registered DRAFT version (probe), both of this session. */
  const h = await headers(context);
  async function templateDraft(tag: string) {
    const made = await context.request.post(`${API}/drafts`, { headers: h,
      data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `j05-${tag}-${NONCE}` } });
    expect(made.status(), `draft ${tag}`).toBeLessThan(300);
    return made.json();
  }
  const plain = await templateDraft("plain");
  const probeDraft = await templateDraft("probe");
  const saved = await context.request.post(`${API}/drafts/${probeDraft.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: probeDraft.head.revision_id, source_text: REGISTERED_SOURCE, idempotency_key: `j05-probe-save-${NONCE}` } });
  expect(saved.status()).toBeLessThan(300);
  const revision = (await saved.json()).revision;
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: probeDraft.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, session_id: sessionId, idempotency_key: `j05-probe-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `j05-probe-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  const alphaVersionId = (await registration.json()).alpha_version_id as string;
  assertions.push(`setup (API, not under test): template draft ${plain.draft_id}; DRAFT ${alphaVersionId} registered under ${ALPHA_ID} from draft ${probeDraft.draft_id}`);

  /* (c) Source proposal in BUILD on 03 → the person's Apply moves the head; the model never applies. */
  await patchContext(context, sessionId, { mode: "BUILD", pin: [{ ref_kind: "DRAFT", ref: plain.draft_id }] });
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const proposalsBefore = (await (await context.request.get(`${API}/drafts/${plain.draft_id}/proposals`)).json()).items?.length ?? 0;
  await send(page, "scenario:authoring_propose");
  await expect(page.locator("main")).toContainText("A proposal waits for you to Apply or Reject it.", { timeout: 120_000 });
  const headBefore = (await (await context.request.get(`${API}/drafts/${plain.draft_id}`)).json()).head.revision_id as string;
  /* On 03 the open proposal of the session's draft is the Problems tab's "Proposed fix" (snapshot axis proposal PROPOSED). */
  await page.getByRole("tab", { name: /^Problems/ }).click();
  const fix = page.getByRole("group", { name: "Proposed fix" });
  await expect(fix).toBeVisible({ timeout: 60_000 });
  const applyButton = fix.getByRole("button", { name: "Apply fix" });
  await expect(applyButton).toBeEnabled({ timeout: 30_000 });
  const applied = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/proposals\/[^/]+\/apply$/.test(new URL(r.url()).pathname));
  await applyButton.click();
  expect((await applied).status()).toBeLessThan(300);
  const headAfter = (await (await context.request.get(`${API}/drafts/${plain.draft_id}`)).json()).head.revision_id as string;
  expect(headAfter).not.toBe(headBefore);
  await expect(page.locator("main")).toContainText(`checkpoint ${headAfter}`);
  const proposalsAfterApply = (await (await context.request.get(`${API}/drafts/${plain.draft_id}/proposals`)).json()).items as { state?: string; status?: string }[];
  expect(proposalsAfterApply.length).toBe(proposalsBefore + 1);
  assertions.push(`authoring_propose on 03 (BUILD): one proposal shown as Problems › Proposed fix; the person's Apply fix → POST apply 2xx; draft head ${headBefore} → ${headAfter} (receipt names the checkpoint)`);

  /* (f) The same side-effect call id twice in one step: one proposal. */
  await send(page, "scenario:err_repeated_ids");
  await expect.poll(async () => ((await (await context.request.get(`${API}/drafts/${plain.draft_id}/proposals`)).json()).items ?? []).length, { timeout: 120_000 })
    .toBe(proposalsBefore + 2);
  await page.waitForTimeout(3_000);
  expect(((await (await context.request.get(`${API}/drafts/${plain.draft_id}/proposals`)).json()).items ?? []).length).toBe(proposalsBefore + 2);
  assertions.push("err_repeated_ids: the same draft.propose_change id twice in one step → exactly one more proposal");

  /* (d) Plan: experiment_prepare on 04 with the registered draft pinned; the agent's approve request is refused (approval is never a tool). */
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "DRAFT", ref: plain.draft_id }], pin: [{ ref_kind: "DRAFT", ref: probeDraft.draft_id }] });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  await send(page, "scenario:experiment_prepare");
  await expect(page.locator("main")).toContainText("A DRAFT plan waits for your Check plan and approval; I cannot approve or run it.", { timeout: 120_000 });
  const experiments = await (await context.request.get(`${API}/experiments?session_id=${sessionId}`)).json();
  const experiment = (experiments.items ?? []).find((item: { source?: { draft_id?: string } }) => item.source?.draft_id === probeDraft.draft_id) ?? (experiments.items ?? [])[0];
  expect(experiment?.experiment_id).toMatch(/^xpt_/);
  await expect(page.locator("main")).toContainText(/TOOL_NOT_IN_CATALOG|DENIED/);
  assertions.push(`experiment_prepare on 04: experiments.prepare → ${experiment.experiment_id} (DRAFT plan); the agent's experiments.approve → DENIED (not a tool)`);

  /* (e) The person checks the plan, types the pins asked for, approves; one run admitted by the research authority. */
  await page.reload();
  const form = page.locator("fieldset[data-plan-inputs]");
  await expect(form).toBeVisible({ timeout: 60_000 });
  const pinsTyped: string[] = [];
  const PIN_VALUES: Record<string, string> = { fast: "10", slow: "40", gate: "0.006" };
  /* The pin fields come from two reads — the plan's `missing` and the draft revision's contract (S11-C4) — so a field can appear a moment after
     the fieldset. Check plan stays disabled (`pins.<name> · IMPORTED_PARAMETER_PIN_REQUIRED`) while a drawn pin is empty. Each round types the
     fields drawn so far, then waits for the button to be enabled or for another field to be drawn, and clicks only an enabled button
     (closing 6, A4 DX-485: `fast` was drawn after the first fill pass and the click waited 20 s on the disabled button). */
  const checkPlan = form.getByRole("button", { name: "Check plan", exact: true });
  const untypedDrawn = async () => {
    for (const name of Object.keys(PIN_VALUES)) if (!pinsTyped.includes(name) && (await form.locator(`[data-plan-pin='${name}']`).count()) > 0) return true;
    return false;
  };
  for (let round = 0; round < 4; round += 1) {
    for (const name of Object.keys(PIN_VALUES)) {
      const field = form.locator(`[data-plan-pin='${name}']`);
      if ((await field.count()) === 0 || pinsTyped.includes(name)) continue;
      await field.fill(PIN_VALUES[name]!);
      pinsTyped.push(name);
    }
    const next = await expect.poll(async () => ((await checkPlan.isEnabled()) ? "enabled" : (await untypedDrawn()) ? "pins" : "waiting"), { timeout: 30_000 }).not.toBe("waiting").then(() => true, () => false);
    if (!next) break;
    if (!(await checkPlan.isEnabled())) continue; // another pin field was drawn: type it first
    const planned = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname));
    await checkPlan.click();
    expect((await planned).status()).toBeLessThan(300);
    const settled = await expect.poll(async () => {
      if ((await page.locator("main").textContent())?.includes("READY_TO_APPROVE")) return "ready";
      if (await untypedDrawn()) return "pins";
      return "waiting";
    }, { timeout: 30_000 }).not.toBe("waiting").then(() => true, () => false);
    if (!settled || (await page.locator("main").textContent())?.includes("READY_TO_APPROVE")) break;
  }
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 30_000 });
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run");
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  expect((await approved).status()).toBeLessThan(300);
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 180_000 });
  const runId = (await runCell.textContent())!.trim();
  runsCreated.push(runId);
  const deadline = Date.now() + 25 * 60_000;
  for (;;) {
    const status = ((await page.locator("[data-result='run_id'] .n").textContent().catch(() => "")) ?? "").trim();
    const evidence = ((await page.locator("[data-result='evidence'] .v").textContent().catch(() => "")) ?? "").trim();
    if (/FAILED|CANCELLED/.test(status)) throw new Error(`run ${runId} ${status}`);
    if (/^(AVAILABLE|PARTIAL)/.test(evidence)) break;
    if (Date.now() > deadline) throw new Error(`no evidence for ${runId} in time`);
    await page.waitForTimeout(5_000);
  }
  const native = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
  expect(native.run.alpha.alpha_version_id).toBe(alphaVersionId);
  assertions.push(`the person's Check plan (pins typed: ${pinsTyped.join(", ") || "none asked"}) → READY_TO_APPROVE → Approve & run → ${runId} on the research authority (binds ${alphaVersionId}), evidence ready`);

  /* (g) Review and decision on the real run, scripted and labelled: proposals wait for the person. */
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "RUN", ref: priorRun }, { ref_kind: "ALPHA", ref: priorAlpha }], pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: ALPHA_ID }] });
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  /* The scripted decision cites no evidence, and without evidence the server accepts only PAUSE / DEPRIORITIZE (DX-207): PAUSE is asked. */
  await send(page, "scenario:memory_propose decision=PAUSE");
  await expect(page.locator("main")).toContainText("Proposals wait for you; I record nothing.", { timeout: 120_000 });
  const profile = await (await context.request.get(`${API}/profiles/${ALPHA_ID}`)).json() as {
    observations: { run_id?: string | null; review_status: string }[]; decisions: { decision: string; state: string }[] };
  const observation = profile.observations.find((row) => row.run_id === runId && row.review_status === "PROPOSED");
  const decision = profile.decisions.find((row) => row.decision === "PAUSE" && row.state === "PROPOSED");
  expect(observation, "the agent's observation citing the run, PROPOSED").toBeTruthy();
  expect(decision, "the agent's PAUSE decision, PROPOSED").toBeTruthy();
  assertions.push(`memory_propose on 05: an observation citing ${runId} and a decision PAUSE, each a PROPOSED record in the profile of ${ALPHA_ID} (the person accepts or rejects)`);

  /* (h) Review failure → Retry review (S12-P10, DX-340). The cell sets AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX=qe-j05-, so
   * the first review of this alpha is the scripted model failure (review_model_error, PROVIDER_UNAVAILABLE, nothing dispatched); the
   * person's Retry review opens attempt 2, scripted as review_submit. Neither attempt reruns QuantBT. */
  const memoryCard = page.locator("[data-memory-readout]").first();
  const reviewOf = async (id: string) => (await (await context.request.get(`${API}/reviews/${id}`)).json()) as { state?: string; review?: { state?: string } };
  const stateOf = (body: { state?: string; review?: { state?: string } }) => body.state ?? body.review?.state ?? "";
  const runsBeforeReview = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json()).items ?? []).length;
  /* S12-P25 (QF-GW-38, the kit's S13): read-only SQL; a review adds no approval, plan or command to this session. */
  const reviewSql = async (sql: string) => (await promisify(execFile)("bash", [join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh"), "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql], { timeout: 120_000 })).stdout.trim();
  const decisionFacts = () => reviewSql(`SELECT (SELECT count(*) FROM ai_native.approvals WHERE session_id = '${sessionId}'), (SELECT count(*) FROM ai_native.plan_revisions p JOIN ai_native.experiments e ON e.experiment_id = p.experiment_id WHERE e.session_id = '${sessionId}'), (SELECT count(*) FROM ai_native.dispatch_commands c JOIN ai_native.plan_nodes n ON n.node_id = c.node_id JOIN ai_native.plan_revisions p ON p.plan_revision_id = n.plan_revision_id JOIN ai_native.experiments e ON e.experiment_id = p.experiment_id WHERE e.session_id = '${sessionId}')`);
  const factsBeforeReview = await decisionFacts();
  const requestReview = memoryCard.getByRole("button", { name: "Request review" });
  await expect(requestReview).toBeEnabled({ timeout: 60_000 });
  const firstPost = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/reviews"));
  await requestReview.click();
  const firstResponse = await firstPost;
  expect(firstResponse.status()).toBeLessThan(300);
  const first = await firstResponse.json();
  const firstId = (first.review_id ?? first.review?.review_id) as string;
  await expect.poll(async () => stateOf(await reviewOf(firstId)), { timeout: 180_000 }).toBe("FAILED_PROVIDER");
  await page.reload();
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const retry = page.locator("[data-memory-readout]").first().getByRole("button", { name: "Retry review" });
  await expect(retry).toBeEnabled({ timeout: 60_000 });

  /* S12-P14 (QF-05-24): the failed review blocks none of Evidence, Replay, Compare. */
  const hubCta = page.getByRole("button", { name: "Open in Evidence Hub" }).or(page.getByRole("link", { name: "Open in Evidence Hub" })).first();
  await expect(hubCta).toBeEnabled({ timeout: 60_000 });
  await hubCta.click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 60_000 });
  await expect(page.locator("[data-screen='evidence-flow']")).toBeVisible({ timeout: 60_000 });
  await page.goBack();
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const replayButton = page.locator("[data-replay='toolbar']");
  await expect(replayButton).toBeEnabled({ timeout: 60_000 });
  await replayButton.click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/execute`), { timeout: 60_000 });
  await expect(page.locator("[data-screen='execute-replay']")).toBeVisible({ timeout: 60_000 });
  await page.goBack();
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const compare = page.locator("[data-open-compare]");
  let compareLine: string;
  if ((await compare.count()) > 0 && await compare.isEnabled()) {
    await compare.click();
    await expect(compare).toHaveAttribute("aria-expanded", "true");
    compareLine = "Open in Compare opens its run picker";
    await compare.click();
  } else {
    const absent = ((await page.locator("main").innerText()).split("\n").find((text) => text.includes("Open in Compare")) ?? "not drawn").replace(/\s+/g, " ");
    expect(absent).not.toMatch(/review/i);
    compareLine = `Open in Compare not offered: "${absent.slice(0, 140)}" (its own reason, not the review)`;
  }
  assertions.push(`QF-05-24 with ${firstId} FAILED_PROVIDER: Open in Evidence Hub → /research/quantbt/runs/${runId}/evidence (Evidence Hub drawn) → Back to 05; toolbar Replay → /runs/${runId}/execute (Replay drawn) → Back; ${compareLine}`);

  /* S12-P14 (QE-T088): control-api restarts while the review is owed; the review stage is recovered as it was, nothing retried by itself. */
  const cellSh = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
  const compose = async (...args: string[]) => (await promisify(execFile)("bash", [cellSh, "compose", ...args], { timeout: 240_000 })).stdout;
  await compose("restart", "control-api");
  for (let i = 0; i < 60 && !/healthy/.test(await compose("ps", "control-api").catch(() => "")); i += 1) await page.waitForTimeout(5_000);
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const afterRestart = stateOf(await reviewOf(firstId));
  const hubAfter = (await context.request.get(`/api/v1/quantbt/runs/${runId}/evidence`)).status();
  await expect(retry).toBeEnabled({ timeout: 60_000 });
  assertions.push(`labelled dev-cell fault (cell.sh compose restart control-api) while the review was owed: ${firstId} reads ${afterRestart} after the restart (not lost, not retried by itself); GET evidence ${hubAfter}; Retry review enabled on 05`);
  expect(afterRestart).toBe("FAILED_PROVIDER");
  expect(hubAfter).toBe(200);
  const retryPost = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/reviews"));
  await retry.click();
  const retryResponse = await retryPost;
  expect(retryResponse.status()).toBeLessThan(300);
  const second = await retryResponse.json();
  const secondId = (second.review_id ?? second.review?.review_id) as string;
  await expect.poll(async () => stateOf(await reviewOf(secondId)), { timeout: 180_000 }).toBe("READY");
  const runsAfterReview = ((await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json()).items ?? []).length;
  expect(runsAfterReview).toBe(runsBeforeReview);
  await page.reload();
  await expect(page.locator("[data-memory-readout]").first()).toContainText("review ready", { timeout: 60_000 });
  assertions.push(`Request review on the memory card → ${firstId} FAILED_PROVIDER (scripted review_model_error, cell hook DX-340) → reload → Retry review → ${secondId} READY (scripted review_submit); runs of ${ALPHA_ID} ${runsBeforeReview} before and ${runsAfterReview} after (a review never reruns QuantBT); after reload the card reads "review ready"`);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("TEST_ADAPTER");

  /* S12-P25 (the kit's S13): the REVIEW task, its output, nothing added, generic turn operations only (the adapter's word). */
  const reviewRow = (await reviewSql(`SELECT r.session_id, k.kind, k.state, (SELECT a.attempt_id FROM ai_native.turn_attempts a WHERE a.turn_id = r.turn_id ORDER BY a.ordinal DESC LIMIT 1), (SELECT count(*) FROM ai_native.review_outputs o WHERE o.review_id = r.review_id) FROM ai_native.review_attempts r JOIN ai_native.tasks k ON k.task_id = r.task_id WHERE r.review_id = '${secondId}'`)).split("|");
  expect(reviewRow.slice(0, 3)).toEqual([sessionId, "REVIEW", "COMPLETED"]);
  expect(reviewRow[4], "the review stored its output").toBe("1");
  const factsAfterReview = await decisionFacts();
  expect(factsAfterReview, "approvals, plan revisions and commands of the session").toBe(factsBeforeReview);
  const reviewBridge = await bridgeProbe(page, reviewRow[3]!);
  expect(Object.keys(reviewBridge.counts).sort()).toEqual(["startTurn", "streamTurn", "submitToolResults"]);
  assertions.push(`${secondId}: task REVIEW COMPLETED, one stored output; approvals|plans|commands of the session ${factsBeforeReview} before and after; "${reviewBridge.line}"`);

  writeReceipt({ test_id: "QE-J05-agent-actions",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 04 after experiment_prepare: the prepared experiment is read from the server", "page.reload() on 05 after the failed review and after the retry: the card reads the review state from the server", "GET /ai-native/reviews/{id} after the control-api restart (S12-P14)", "proposal / memory rows re-read through GET /ai-native/drafts/{id} and the alpha profile after each action"],
    expected_source_refs: ["scripted adapter scenario files (the tool calls the adapter emits)", "gateway tool receipts and exposure rows (GET /ai-native/sessions/{id}/exposures)", "GET /quantbt/runs/{id}/evidence", "GET /ai-native/reviews/{id} (FAILED_PROVIDER, then READY)", "GET /quantbt/runs?alpha=… (run count unchanged by the reviews)"], mapped_requirement_ids: ["QE-J05", "QE-J11", "QE-T088", "QF-05-24"], lane: "BROWSER_QUANTBT_REAL", status: "PASS",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: runsCreated,
    limitation: "model inference is the scripted test adapter (labelled TEST_ADAPTER); it proves the gateway, services and the person's actions, never how a real model chooses actions" });
  await context.close();
});
