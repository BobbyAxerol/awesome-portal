/**
 * S12-P12 · p12a · QE-J06 "Kiểm concurrent manual job riêng trong envelope" (A2 §10 QE-J06 Pass line) on the cell.
 * Lane BROWSER_QUANTBT_REAL.
 *
 * While an AI Native batch continues on the server (04 batch composer → Check batch plan → Approve batch → Continue
 * the rest → runner BACKEND_RUNNER, the T036 path of `qe-w3-verify-controls.real-spec.ts`), the same ADMIN starts a
 * manual Research run from Research New Run in a second tab (the built-in Delta baseline, the QE-J01 path). Then:
 *  - the manual run is admitted by the research authority and reaches a terminal state on its own: AI Native pacing
 *    counts only the actor's AI commands (`pacing.service.ts`), so no pacing receipt of the batch may name it;
 *  - the batch keeps its own counts: every admitted node binds one distinct run, no node is admitted twice, the
 *    manual run is no node's run, and `admitted_new_runs` equals the nodes that bind a run;
 *  - the Run Library lists each run once (API and the Run Library screen's own filter);
 *  - after a reload 04 and Run Progress read what the server says.
 * The order and timing the research scheduler gave the runs (queue class, queued / claimed / started / ended) are
 * recorded as data: serialization is not a failure; a lost, duplicated or mis-attributed run is.
 *
 * Setup through the API (not under test, A2 §11.3), said in the receipt: one registered DRAFT version of the test
 * alpha, the session's first message on /write, the built-in Delta binding (`p04-delta/install`, no screen exists).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA_ID = `qe-p12c-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* Short windows on the cell snapshot (BTCUSDT 1m, 2025-01 → 2026-08) so each node ends in minutes (as w3 T036). */
const WS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-05-15T00:00:00Z" }, oos: { start: "2026-05-15T00:00:00Z", end_exclusive: "2026-05-22T00:00:00Z" }, holdout: { start: "2026-05-22T00:00:00Z", end_exclusive: "2026-05-25T00:00:00Z" } };
const WS2 = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, oos: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-22T00:00:00Z" }, holdout: { start: "2026-06-22T00:00:00Z", end_exclusive: "2026-06-25T00:00:00Z" } };
type Windows = typeof WS;
const PINS = { a: { fast: "10", slow: "40", gate: "0.004" }, b: { fast: "8", slow: "40", gate: "0.004" } } as const;
const DELTA = { alpha: "delta-rsi-polynomial-alpha", version: "av_delta_rsi_polynomial_alpha_1_0_0" };
const RUN_ID = /\/research\/quantbt\/runs\/(rrun_[0-9a-f]{32})\/progress/;
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

test.setTimeout(55 * 60_000);

type Source = { kind: "REGISTERED_ALPHA_VERSION"; alpha_id: string; alpha_version_id: string; digest: string };
type Plan = { plan_revision_id: string; compilation_status: string; nodes: { node_id: string; node_key: string }[] };
type Command = { command_id: string; state: string; run_id: string | null };
type Detail = {
  experiment: { experiment_id: string; head_plan_revision_id: string | null };
  head_nodes?: { node_id: string; node_key: string; state: string; reason_code: string | null; command: Command | null }[];
  commands: Command[];
  counts?: { planned_nodes: number; reused_nodes: number; admitted_new_runs: number; not_started_nodes: number; skipped_nodes: number; unresolved_nodes: number; failed_nodes: number };
  pacing?: { pacing_id: string; node_id: string; decision: string; reason_code: string | null; limit: number; active: { command_id: string; run_id: string | null; state: string; native_status: string | null }[]; at_utc_ms: number }[];
  continuation?: { state: string; seq: number; reason_code: string | null } | null;
};
type Progress = {
  run: { alpha?: { alpha_version_id?: string | null } | null; execution_profile_id?: string | null } | null;
  queue: { queue_class: string; queued_at_utc_ms: number } | null;
  attempts: { ordinal: number; state: string; claimed_at_utc_ms: number; started_at_utc_ms: number | null; ended_at_utc_ms: number | null }[];
  current: { effective_status: string; job_state: string } | null;
};

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function newSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** Setup (API, not under test): a template draft, its Check (PASS) and its DRAFT registration (as w3 `register`). */
async function register(context: BrowserContext, sessionId: string, version: string): Promise<Source> {
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p12c-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P12 ${NONCE} ${version} · minimal valid imported alpha`), idempotency_key: `p12c-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p12c-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p12c-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  return { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: (await registration.json()).alpha_version_id as string, digest: validation.source_digest as string };
}

const getDetail = async (context: BrowserContext, id: string): Promise<Detail> => (await context.request.get(`${API}/experiments/${id}`)).json();
const getProgress = async (context: BrowserContext, runId: string): Promise<Progress> => (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
const statusOf = (progress: Progress) => progress.current?.effective_status ?? "";
const isPost = (pattern: RegExp) => (r: { request(): { method(): string }; url(): string }) => r.request().method() === "POST" && pattern.test(new URL(r.url()).pathname);

function kv(scope: Locator, key: string): Locator {
  return scope.locator(".an-kv").filter({ has: scope.page().locator(".k", { hasText: new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) }).locator(".v").first();
}
const card = (page: Page) => page.locator("[data-verify-card='experiment']");
const nodeRow = (page: Page, nodeKey: string) => page.locator(`[data-node-row='${nodeKey}']`);
async function conversation(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Conversation" }).click();
}

/** The person types the 2 × 2 batch into 04's batch composer and checks it (w3 `composeBatch`). */
async function composeBatch(page: Page, source: Source): Promise<{ id: string; plan: Plan }> {
  await page.getByRole("button", { name: "Compose batch plan" }).click();
  const form = page.getByRole("form", { name: "Batch composer" });
  await expect(form).toBeVisible();
  await form.getByLabel("question", { exact: true }).fill(`QE-P12 ${NONCE}: fast 8 vs 10 on two short windows while a manual run starts`);
  await form.getByLabel("dataset_id", { exact: true }).fill(DATA.dataset_id);
  await form.getByLabel("symbol", { exact: true }).fill(DATA.symbol);
  await form.getByLabel("timeframe", { exact: true }).fill(DATA.timeframe);
  await form.getByLabel("random seed", { exact: true }).fill("612");
  const sets: (readonly [string, Windows])[] = [["w1", WS], ["w2", WS2]];
  for (const [index, [key, w]] of sets.entries()) {
    if (index > 0) await form.getByRole("button", { name: "Add window set" }).click();
    await form.getByLabel(`window set ${index + 1} key`, { exact: true }).fill(key);
    const bounds = [w.is.start, w.oos.start, w.holdout.start, w.holdout.end_exclusive];
    for (const [at, label] of ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].entries()) await form.getByLabel(`window ${key} ${label}`, { exact: true }).fill(bounds[at]!);
  }
  const configs: (readonly [string, string, Record<string, string>])[] = [["a", "baseline fast 10", PINS.a], ["b", "candidate fast 8", PINS.b]];
  for (const [index, [key, label, pins]] of configs.entries()) {
    await form.getByLabel(`config ${index + 1} key`, { exact: true }).fill(key);
    await form.getByLabel(`config ${index + 1} label`, { exact: true }).fill(label);
    const select = form.getByRole("combobox", { name: `config ${key} source`, exact: true });
    await expect(select.locator("option")).not.toHaveCount(1, { timeout: 60_000 });
    const value = await select.evaluate((element, version) => [...(element as HTMLSelectElement).options].find((option) => option.text.includes(version))?.value ?? null, source.alpha_version_id);
    expect(value, `registered version ${source.alpha_version_id} offered as a source`).toBeTruthy();
    await select.selectOption(value!);
    for (const [at, [name, pin]] of Object.entries(pins).entries()) {
      await form.getByRole("button", { name: `Add pin to config ${key}` }).click();
      await form.getByLabel(`config ${key} pin ${at + 1} name`, { exact: true }).fill(name);
      await form.getByLabel(`config ${key} pin ${at + 1} value`, { exact: true }).fill(pin);
    }
  }
  await form.getByRole("combobox", { name: "baseline config", exact: true }).selectOption("a");
  const compiled = page.waitForResponse(isPost(/\/ai-native\/experiments\/[^/]+\/plans$/), { timeout: 120_000 });
  const check = form.getByRole("button", { name: "Check batch plan" });
  await expect(check).toBeEnabled();
  await check.click();
  const response = await compiled;
  expect(response.status(), await response.text()).toBeLessThan(300);
  return { id: /\/experiments\/([^/]+)\/plans$/.exec(new URL(response.url()).pathname)![1]!, plan: (await response.json()) as Plan };
}

/** The person starts the built-in Delta run on Research New Run (the QE-J01 path); resolves with the run id and the create time. */
async function manualDelta(page: Page): Promise<{ runId: string; createdAt: number; status: number }> {
  await page.goto("/research/quantbt/runs/new");
  await expect(page.locator("[data-screen='new-run']")).toBeVisible();
  await page.getByLabel("Alpha", { exact: true }).selectOption(DELTA.alpha);
  await page.getByLabel("Alpha version", { exact: true }).selectOption(DELTA.version);
  await page.locator("[data-step-pill='data']").click();
  await page.getByLabel("Dataset", { exact: true }).selectOption("crypto-binance-1m");
  const symbol = page.getByRole("combobox", { name: "Symbol" });
  await symbol.fill("BTCUSDT");
  await page.getByRole("option", { name: /^BTCUSDT\b/ }).first().click();
  await expect(symbol).toHaveValue("BTCUSDT");
  await page.locator("[data-timeframe-chips]").getByRole("radio", { name: /^1h\b/ }).first().click();
  const suggestions = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/research/runs/window-suggestions", { timeout: 30_000 }).catch(() => null);
  await page.locator("[data-step-pill='windows']").click();
  const suggestion = await suggestions;
  if (suggestion && suggestion.status() >= 300) throw new Error(`window-suggestions ${suggestion.status()}: ${(await suggestion.text()).slice(0, 400)}`);
  await expect(page.locator("[data-calendar-edge] input[type=date]").nth(0)).not.toHaveValue("", { timeout: 30_000 });
  await page.locator("[data-recipe='p04.fixed-qualification.v1']").click();
  await page.locator("[data-step-pill='optimization']").click();
  await expect(page.locator("input[aria-label='Optuna trials']")).toHaveValue("1");
  await page.locator("[data-step-pill='review']").click();
  const preflight = page.waitForResponse(isPost(/^\/api\/v1\/research\/preflights$/));
  await page.locator("[data-action='preflight']").click();
  expect((await preflight).status()).toBeLessThan(300);
  await expect(page.locator("[data-action='create-run']")).toBeEnabled({ timeout: 30_000 });
  const create = page.waitForResponse(isPost(/^\/api\/v1\/research\/runs$/));
  await page.locator("[data-action='create-run']").click();
  const createResponse = await create;
  const createdAt = Date.now();
  expect(createResponse.status(), (await createResponse.text()).slice(0, 300)).toBeLessThan(300);
  await page.waitForURL(RUN_ID, { timeout: 60_000 });
  return { runId: RUN_ID.exec(page.url())![1]!, createdAt, status: createResponse.status() };
}

const iso = (ms: number | null | undefined) => (typeof ms === "number" ? new Date(ms).toISOString().slice(11, 19) : "—");

function timingLine(label: string, runId: string, progress: Progress): string {
  const attempt = progress.attempts.at(-1);
  return `${label} ${runId.slice(0, 16)} ${progress.queue?.queue_class ?? "queue not published"} queued ${iso(progress.queue?.queued_at_utc_ms)} claimed ${iso(attempt?.claimed_at_utc_ms)} started ${iso(attempt?.started_at_utc_ms)} ended ${iso(attempt?.ended_at_utc_ms)} attempts ${progress.attempts.length} → ${statusOf(progress)}`;
}

/** [start, end] of the last attempt's execution (end = now when still running); null when it never started. */
function span(progress: Progress): [number, number] | null {
  const attempt = progress.attempts.at(-1);
  if (!attempt?.started_at_utc_ms) return null;
  return [attempt.started_at_utc_ms, attempt.ended_at_utc_ms ?? Date.now()];
}

async function libraryByQuery(context: BrowserContext, q: string): Promise<{ run_id: string; status?: string; binding?: { alpha_id?: string | null } | null }[]> {
  const body = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&q=${encodeURIComponent(q)}&limit=50`)).json();
  return (body.items ?? []) as { run_id: string; status?: string; binding?: { alpha_id?: string | null } | null }[];
}

/** The person types into Run Library's "Filter runs"; resolves with the run ids of the rows the screen drew for that answer. */
async function libraryScreen(page: Page, q: string): Promise<string[]> {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/quantbt/runs" && new URL(r.url()).searchParams.get("q") === q, { timeout: 60_000 });
  await page.getByRole("textbox", { name: "Filter runs" }).fill(q);
  const response = await answered;
  expect(response.status()).toBe(200);
  const items = ((await response.json()).items ?? []) as { run_id: string }[];
  if (items.length > 0) await expect(page.locator(`[data-run='${items[0]!.run_id}']`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("article[data-run]")).toHaveCount(items.length, { timeout: 30_000 });
  return page.locator("article[data-run]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-run") ?? ""));
}

test("QE-P12-concurrent-manual-job: a manual Research run started while an AI batch continues is admitted on its own; the batch keeps its own counts; each run listed once", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Setup (API, not under test). */
  const sessionId = await newSession(page, `QE-P12 ${NONCE}: a batch continues while I start a manual run.`);
  const source = await register(context, sessionId, `1.20.${Number.parseInt(NONCE, 36) % 100000}`);
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: await headers(context), data: {} });
  expect([200, 201]).toContain(install.status());
  assertions.push(`setup (API, not under test): ${sessionId}; DRAFT ${source.alpha_version_id} of ${ALPHA_ID}; p04-delta install ${install.status()}`);

  /* 1 · 04: the person composes, approves and continues the batch (T036 path). */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await conversation(page);
  const batch = await composeBatch(page, source);
  expect(batch.plan.compilation_status).toBe("READY_TO_APPROVE");
  const approveButton = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-verify-card='experiment'] [data-action-id='experiments.approve'] button")).first();
  await expect(approveButton).toBeEnabled({ timeout: 60_000 });
  const approved = page.waitForResponse(isPost(/\/experiments\/[^/]+\/approvals$/), { timeout: 120_000 });
  await approveButton.click();
  const approvedResponse = await approved;
  expect(approvedResponse.status(), await approvedResponse.text()).toBeLessThan(300);
  const start = page.getByRole("button", { name: "Continue the rest" });
  await expect(start).toBeEnabled({ timeout: 60_000 });
  const started = page.waitForResponse(isPost(/\/experiments\/[^/]+\/continuation$/), { timeout: 120_000 });
  await start.click();
  const startResponse = await started;
  expect(startResponse.status(), await startResponse.text()).toBeLessThan(300);
  await expect(page.locator("[data-runner-status]")).toHaveAttribute("data-runner-driver", "BACKEND_RUNNER", { timeout: 60_000 });
  const atManual = await getDetail(context, batch.id);
  expect(atManual.continuation?.state).toBe("ACTIVE");
  const nodesAt = (atManual.head_nodes ?? []).map((node) => `${node.node_key} ${node.state}${node.command?.run_id ? ` ${node.command.run_id.slice(0, 16)}` : node.command ? ` ${node.command.state}${node.reason_code ? ` ${node.reason_code}` : ""}` : ""}`).join(" · ");
  assertions.push(`batch typed in the composer (a, b × w1, w2) → ${batch.id} → Approve batch ${approvedResponse.status()} → Continue the rest ${startResponse.status()} → runner BACKEND_RUNNER; when the manual run is started: continuation ${atManual.continuation?.state}, counts ${JSON.stringify(atManual.counts)}, nodes ${nodesAt}`);

  /* 2 · A second tab, same ADMIN: the manual Delta run from Research New Run while the batch continues. */
  const manualPage = await context.newPage();
  const network2 = observe(manualPage);
  const manual = await manualDelta(manualPage);
  await expect(manualPage.locator("[data-screen='run-progress']")).toBeVisible();
  assertions.push(`Research New Run (second tab) → POST /api/v1/research/runs ${manual.status} → ${manual.runId} at ${new Date(manual.createdAt).toISOString()}; Run Progress opened`);

  /* 3 · Both progress on the server; every status change of the manual run and of each node run, and every node admission, is recorded in order. */
  const timeline: string[] = [];
  const seenManual: string[] = [];
  const admittedAt = new Map<string, number>();
  const walk: string[] = [];
  const nodeSeen = new Map<string, string>();
  let queuedSeen = false;
  let detail = atManual;
  let manualProgress = await getProgress(context, manual.runId);
  const deadline = Date.now() + 30 * 60_000;
  const nodeRuns = () => (detail.head_nodes ?? []).flatMap((node) => (node.command?.run_id ? [{ key: node.node_key, runId: node.command.run_id }] : []));
  for (;;) {
    manualProgress = await getProgress(context, manual.runId);
    const status = statusOf(manualProgress);
    if (seenManual.at(-1) !== status) {
      seenManual.push(status);
      timeline.push(`${new Date().toISOString().slice(11, 19)} manual ${status}`);
    }
    detail = await getDetail(context, batch.id);
    if (walk.length === 0) {
      /* What the two screens say while both run (walk-through record, not a verdict): 04's node rows and runner line, Run Progress's pill. */
      const rows = await page.locator("[data-node-row]").evaluateAll((nodes) => nodes.map((n) => `${n.getAttribute("data-node-row")}: ${(n.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 160)}`));
      const runner = ((await page.locator("[data-runner-status]").first().textContent().catch(() => null)) ?? "no runner line").replace(/\s+/g, " ").trim().slice(0, 240);
      const pill = await manualPage.locator("[data-status-pill]").first().getAttribute("data-status-pill").catch(() => null);
      const head = ((await manualPage.locator("[data-screen='run-progress']").first().innerText().catch(() => "")) ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
      walk.push(`04 node rows: ${rows.join(" | ")}`, `04 runner: "${runner}"`, `Run Progress of ${manual.runId.slice(0, 16)} (server ${status}): pill ${pill ?? "not drawn"}; reads "${head}"`);
    }
    for (const { key, runId } of nodeRuns()) {
      if (!admittedAt.has(runId)) {
        admittedAt.set(runId, Date.now());
        timeline.push(`${new Date().toISOString().slice(11, 19)} node ${key} admitted ${runId.slice(0, 16)}`);
      }
    }
    const nodeStatuses = await Promise.all(nodeRuns().map(async ({ runId }) => statusOf(await getProgress(context, runId))));
    for (const [index, { key, runId }] of nodeRuns().entries()) {
      const value = nodeStatuses[index] ?? "";
      if (nodeSeen.get(runId) === value) continue;
      nodeSeen.set(runId, value);
      timeline.push(`${new Date().toISOString().slice(11, 19)} node ${key} ${value}`);
      /* An admitted node whose run the authority still holds QUEUED: what 04's row says about it (walk-through, once). */
      if (value === "QUEUED" && !queuedSeen) {
        queuedSeen = true;
        const row = ((await nodeRow(page, key).textContent().catch(() => null)) ?? "row not drawn").replace(/\s+/g, " ").trim().slice(0, 200);
        walk.push(`node ${key} run ${runId.slice(0, 16)} QUEUED at the authority (manual ${status}); 04 row reads "${row}"`);
      }
    }
    /* A node mid-dispatch has left not_started and has no run yet: unresolved until its run is linked (S12-P27: leaving here listed a fourth run this read did not hold). */
    const batchDone = (detail.counts?.not_started_nodes ?? 1) === 0 && (detail.counts?.unresolved_nodes ?? 1) === 0 && nodeStatuses.every((value) => TERMINAL.has(value));
    /* HELD is a pause between nodes (pacing), not an end: the next node is admitted after it (S12-P16: leaving here lost the fourth node's run). */
    const continuationOver = !["ACTIVE", "HELD"].includes(detail.continuation?.state ?? "");
    const settled = (detail.counts?.unresolved_nodes ?? 1) === 0;
    if (TERMINAL.has(status) && (batchDone || (continuationOver && settled && nodeStatuses.every((value) => TERMINAL.has(value))))) break;
    if (Date.now() > deadline) {
      if (!TERMINAL.has(status)) throw new Error(`manual run ${manual.runId} not terminal in time (seen ${seenManual.join(" → ")}); batch counts ${JSON.stringify(detail.counts)}`);
      timeline.push(`deadline: batch not finished (counts ${JSON.stringify(detail.counts)}, continuation ${detail.continuation?.state ?? "not published"})`);
      break;
    }
    await page.waitForTimeout(2_500);
  }
  const manualStatus = statusOf(manualProgress);
  expect(manualStatus, `manual run ${manual.runId}`).toBe("COMPLETED");
  expect(manualProgress.run?.alpha?.alpha_version_id).toBe(DELTA.version);
  assertions.push(`manual ${manual.runId}: status sequence ${seenManual.join(" → ")}; binding ${manualProgress.run?.alpha?.alpha_version_id}, profile ${manualProgress.run?.execution_profile_id}`);
  assertions.push(`order observed (2.5 s polls): ${timeline.join(" | ")}`);
  assertions.push(`walk-through (first poll after the manual create, and a queued node if one was seen): ${walk.join(" ; ")}`);

  /* 4 · The batch keeps its own counts: distinct runs, none twice, the manual run in no node, command or pacing receipt. */
  const runs = nodeRuns();
  const runIds = runs.map((item) => item.runId);
  expect(new Set(runIds).size, `node runs ${runIds.join(", ")}`).toBe(runIds.length);
  expect(detail.counts?.admitted_new_runs).toBe(runIds.length);
  expect(detail.counts?.planned_nodes).toBe((detail.head_nodes ?? []).length);
  expect(runIds).not.toContain(manual.runId);
  const commandRuns = detail.commands.flatMap((command) => (command.run_id ? [command.run_id] : []));
  expect(commandRuns).not.toContain(manual.runId);
  expect(new Set(commandRuns).size).toBe(commandRuns.length);
  const pacing = detail.pacing ?? [];
  expect(JSON.stringify(pacing)).not.toContain(manual.runId);
  const pacingLine = pacing.length === 0 ? "no pacing receipt published" : pacing.map((row) => `${row.decision}${row.reason_code ? ` ${row.reason_code}` : ""} (active ${row.active.map((item) => `${item.run_id?.slice(0, 16) ?? item.command_id} ${item.native_status ?? item.state}`).join(", ") || "none"})`).join(" · ");
  assertions.push(`batch ${batch.id}: counts ${JSON.stringify(detail.counts)}; ${runIds.length} node runs, all distinct (${runs.map((item) => `${item.key}→${item.runId.slice(0, 16)}`).join(", ")}); admitted_new_runs = nodes binding a run; ${detail.commands.length} commands, ${commandRuns.length} run links, none twice; the manual run is in no node, command or pacing receipt; pacing receipts: ${pacingLine}`);

  /* 5 · Timing as data: queue class and attempt times of every run, and which AI runs overlapped the manual run. */
  const nodeProgress = await Promise.all(runs.map(async (item) => ({ ...item, progress: await getProgress(context, item.runId) })));
  const manualSpan = span(manualProgress);
  const overlapping = nodeProgress.filter((item) => {
    const other = span(item.progress);
    return manualSpan !== null && other !== null && other[0] < manualSpan[1] && manualSpan[0] < other[1];
  }).map((item) => item.key);
  const nodeTerminal = nodeProgress.map((item) => `${item.key} ${statusOf(item.progress)}`);
  /* A start within 2 s after another run's end reads as the scheduler handing over one execution slot (data). */
  const all = [{ key: "MANUAL", progress: manualProgress }, ...nodeProgress];
  const handovers = all.flatMap((item) => {
    const own = span(item.progress);
    if (!own) return [];
    const before = all.find((other) => other !== item && other.progress.attempts.at(-1)?.ended_at_utc_ms !== null && other.progress.attempts.at(-1)?.ended_at_utc_ms !== undefined
      && own[0] - (other.progress.attempts.at(-1)!.ended_at_utc_ms as number) >= 0 && own[0] - (other.progress.attempts.at(-1)!.ended_at_utc_ms as number) <= 2_000);
    return before ? [`${item.key} started ${((own[0] - (before.progress.attempts.at(-1)!.ended_at_utc_ms as number)) / 1000).toFixed(1)} s after ${before.key} ended`] : [];
  });
  for (const item of nodeProgress) expect(TERMINAL.has(statusOf(item.progress)) || detail.continuation?.state === "ACTIVE", `node ${item.key} run ${item.runId}`).toBe(true);
  assertions.push(`timing (research authority, data not a verdict): ${timingLine("MANUAL", manual.runId, manualProgress)} | ${nodeProgress.map((item) => timingLine(`AI ${item.key}`, item.runId, item.progress)).join(" | ")}; AI runs executing while the manual run executed: ${overlapping.length > 0 ? overlapping.join(", ") : "none (the scheduler ran them apart)"}; hand-overs: ${handovers.length > 0 ? handovers.join(", ") : "none within 2 s"}; node outcomes ${nodeTerminal.join(", ")}`);

  /* 6 · Run Library: each run once (API by query, then the person's own filter on the Run Library screen). */
  const byAlpha = await libraryByQuery(context, ALPHA_ID);
  const listedAi = byAlpha.map((item) => item.run_id);
  expect(new Set(listedAi).size).toBe(listedAi.length);
  expect([...listedAi].sort()).toEqual([...runIds].sort());
  const byManual = (await libraryByQuery(context, manual.runId)).filter((item) => item.run_id === manual.runId);
  expect(byManual).toHaveLength(1);
  await manualPage.goto("/research/quantbt/runs");
  await expect(manualPage.locator("[data-screen='run-library']")).toBeVisible({ timeout: 60_000 });
  const screenAi = await libraryScreen(manualPage, ALPHA_ID);
  expect([...screenAi].sort()).toEqual([...runIds].sort());
  expect(screenAi).not.toContain(manual.runId);
  const screenManual = await libraryScreen(manualPage, manual.runId);
  expect(screenManual.filter((id) => id === manual.runId)).toHaveLength(1);
  assertions.push(`Run Library: q=${ALPHA_ID} → ${listedAi.length} rows = the ${runIds.length} node runs, each once, no manual run (API and the screen's Filter runs); q=${manual.runId} → the manual run once (status ${byManual[0]?.status ?? "not in the row"})`);

  /* 7 · After reload: 04 and Run Progress read what the server says. */
  await page.reload();
  await conversation(page);
  const final = await getDetail(context, batch.id);
  const counts = page.locator("[data-result='counts'] .v").or(kv(card(page), "counts")).first();
  for (const part of [`planned ${final.counts?.planned_nodes}`, `admitted ${final.counts?.admitted_new_runs}`, `not started ${final.counts?.not_started_nodes}`]) await expect(counts).toContainText(part, { timeout: 60_000 });
  for (const item of nodeRuns()) await expect(nodeRow(page, item.key)).toContainText(item.runId.slice(0, 12), { timeout: 60_000 });
  const shownCounts = ((await counts.textContent()) ?? "").replace(/\s+/g, " ").trim();
  await manualPage.goto(`/research/quantbt/runs/${manual.runId}/progress`);
  await expect(manualPage.locator("[data-status-pill]").first()).toHaveAttribute("data-status-pill", statusOf(await getProgress(context, manual.runId)), { timeout: 60_000 });
  const sample = runs[0];
  let sampleLine = "no node run to open";
  if (sample) {
    const sampleStatus = statusOf(await getProgress(context, sample.runId));
    await manualPage.goto(`/research/quantbt/runs/${sample.runId}/progress`);
    await expect(manualPage.locator("[data-status-pill]").first()).toHaveAttribute("data-status-pill", sampleStatus, { timeout: 60_000 });
    sampleLine = `Run Progress of ${sample.key} ${sample.runId.slice(0, 16)} pill ${sampleStatus}`;
  }
  assertions.push(`after page.reload() 04 reads counts "${shownCounts}" = GET experiment counts ${JSON.stringify(final.counts)}; each node row binds its run; Run Progress of the manual run pill ${statusOf(await getProgress(context, manual.runId))}; ${sampleLine}`);

  writeReceipt({
    test_id: "QE-P12-concurrent-manual-job",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QE-J06"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: [...network.entries, ...network2.entries], canonical_run_refs: [manual.runId, ...runIds],
    persistence_assertion_refs: ["page.reload() on 04: counts line and node rows read from the server", "Run Progress opened by URL for the manual run and one node run reads the research authority's status", "Run Library screen filter answers listed once"],
    expected_source_refs: ["GET /ai-native/experiments/{id} (counts, head_nodes, commands, pacing, continuation)", "GET /research/runs/{id}/progress (current.effective_status, queue, attempts) for every run", "GET /quantbt/runs?q=… (Run Library rows)"],
    limitation: "setup through the API (not under test): the registered DRAFT version, the session's first message on /write, the p04-delta binding; progress between the polls is read through the API; the order is what one 2.5 s poll cadence saw plus the authority's attempt times; only one manual run and one actor are exercised (no second actor's manual job)",
  });
  await context.close();
});
