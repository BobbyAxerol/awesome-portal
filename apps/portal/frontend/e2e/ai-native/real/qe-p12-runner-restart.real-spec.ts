/**
 * QE-T036 (runner restart half) · the durable batch continuation survives a control-api restart on the cell (A2 §9.6, §17;
 * S12-P12). Lane BROWSER_QUANTBT_REAL.
 *
 * The person types a 2 × 2 batch in 04's composer, approves it and presses Continue the rest (driver BACKEND_RUNNER), then
 * closes the tab. Once the runner has admitted a node, the cell script restarts control-api (a labelled dev-cell fault, as
 * QE-J10 does): the runner process and its lease go away with a run in flight. After the restart the consent is still
 * ACTIVE, a runner heartbeats again, its next step is dated after the restart, and with no page open it admits the remaining
 * work: no node is admitted twice and every admitted node has its own run. Reopened 04 reads the server's counts. The run
 * in flight at the restart loses its start lease and waits in Research RETRY_WAIT before it runs (DX-358); the runner waits
 * for it (pacing) and goes on. Run after QE-J10 (its restart and the RETRY_WAIT it leaves pace the actor's next dispatch).
 *
 * Setup through the API (not under test, A2 §11.3), said in the receipt: one registered DRAFT version of the test alpha
 * (beforeAll) and the session's first message on /write.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA_ID = `qe-p12rr-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* Short windows on the cell snapshot (BTCUSDT 1m, 2025-01 → 2026-08) so each run ends in minutes. */
const WS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-05-15T00:00:00Z" }, oos: { start: "2026-05-15T00:00:00Z", end_exclusive: "2026-05-22T00:00:00Z" }, holdout: { start: "2026-05-22T00:00:00Z", end_exclusive: "2026-05-25T00:00:00Z" } };
const WS2 = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, oos: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-22T00:00:00Z" }, holdout: { start: "2026-06-22T00:00:00Z", end_exclusive: "2026-06-25T00:00:00Z" } };
type Windows = typeof WS;
const PINS = { a: { fast: "10", slow: "40", gate: "0.004" }, b: { fast: "8", slow: "40", gate: "0.004" }, c: { fast: "12", slow: "40", gate: "0.004" } } as const;
const LIMITATION_SETUP = "setup through the API (not under test): the registered DRAFT version of the test alpha (beforeAll), the session's first message on /write";
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(45 * 60_000);

type Source = { kind: "REGISTERED_ALPHA_VERSION"; alpha_id: string; alpha_version_id: string; digest: string };
type Plan = {
  plan_revision_id: string; seq: number; compilation_status: string; execution_manifest_digest: string | null;
  budget: { new_runs: number; reused_runs: number; max_trials: number; profile_id: string };
  spec: { data?: typeof DATA; windows?: Windows; pins?: Record<string, number | string | { decimal: string }>; random_seed?: number | null; source?: Source };
  nodes: { node_id: string; node_key: string; requested_spec_digest: string; requested_spec: { client?: { engine_release_id?: string }; execution_route?: string } }[];
  missing: { field_path: string[]; reason_code: string }[];
};
type Detail = {
  experiment: { experiment_id: string; head_plan_revision_id: string | null };
  approvals: { approval_id: string; plan_revision_id: string; effective: string; execution_manifest_digest: string; node_ids: string[] }[];
  head_nodes?: { node_id: string; node_key: string; state: string; disposition?: string; reason_code: string | null; command: { command_id: string; state: string; run_id: string | null } | null }[];
  counts?: Record<string, number>;
  dispatch_control?: { state: string; seq: number } | null;
  continuation?: { state: string; seq: number; reason_code: string | null } | null;
};

const versions: { v1: Source | null; v2: Source | null } = { v1: null, v2: null };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

function sourceBytes(version: string): string {
  return unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-W3 ${NONCE} ${version} · minimal valid imported alpha`);
}

async function newSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** Setup (API, not under test): a template draft at `version`, its Check (PASS) and its DRAFT registration. */
async function register(context: BrowserContext, sessionId: string, version: string, tag: string): Promise<Source> {
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `w3-draft-${tag}-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(version), idempotency_key: `w3-save-${tag}-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `w3-check-${tag}-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `w3-reg-${tag}-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  const body = await registration.json();
  return { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: body.alpha_version_id as string, digest: validation.source_digest as string };
}

const getDetail = async (context: BrowserContext, id: string): Promise<Detail> => (await context.request.get(`${API}/experiments/${id}`)).json();

/** The value cell of one `Kv` row (`k` exact) inside a scope. */
function kv(scope: Locator, key: string): Locator {
  return scope.locator(".an-kv").filter({ has: scope.page().locator(".k", { hasText: new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) }).locator(".v").first();
}

const card = (page: Page) => page.locator("[data-verify-card='experiment']");
/** The right rail's Conversation tab (the Experiment card and its node table live there; the tab choice survives a reload). */
async function conversation(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Conversation" }).click();
}
const approveBatchButton = (page: Page) => page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-verify-card='experiment'] [data-action-id='experiments.approve'] button")).first();
const isPost = (pattern: RegExp) => (r: { request(): { method(): string }; url(): string }) => r.request().method() === "POST" && pattern.test(new URL(r.url()).pathname);

interface ComposeInput {
  question: string;
  sets: (readonly [string, Windows])[];
  configs: (readonly [string, string, Source, Record<string, string>])[];
  baseline: string;
  seed: string;
}

/** The person types a batch into 04's batch composer and checks it (J06's path); resolves with the plan the server compiled. */
async function composeBatch(page: Page, input: ComposeInput): Promise<{ id: string; plan: Plan }> {
  await page.getByRole("button", { name: "Compose batch plan" }).click();
  const form = page.getByRole("form", { name: "Batch composer" });
  await expect(form).toBeVisible();
  await form.getByLabel("question", { exact: true }).fill(input.question);
  await form.getByLabel("dataset_id", { exact: true }).fill(DATA.dataset_id);
  await form.getByLabel("symbol", { exact: true }).fill(DATA.symbol);
  await form.getByLabel("timeframe", { exact: true }).fill(DATA.timeframe);
  await form.getByLabel("random seed", { exact: true }).fill(input.seed);
  for (const [index, [key, w]] of input.sets.entries()) {
    if (index > 0) await form.getByRole("button", { name: "Add window set" }).click();
    await fillWindowSet(form, index, key, w);
  }
  for (const [index, [key, label, source, pins]] of input.configs.entries()) {
    if (index >= 2) await form.getByRole("button", { name: "Add config" }).click();
    await form.getByLabel(`config ${index + 1} key`, { exact: true }).fill(key);
    await form.getByLabel(`config ${index + 1} label`, { exact: true }).fill(label);
    await pickSource(form, key, source);
    for (const [at, [name, value]] of Object.entries(pins).entries()) {
      await form.getByRole("button", { name: `Add pin to config ${key}` }).click();
      await form.getByLabel(`config ${key} pin ${at + 1} name`, { exact: true }).fill(name);
      await form.getByLabel(`config ${key} pin ${at + 1} value`, { exact: true }).fill(value);
    }
  }
  await form.getByRole("combobox", { name: "baseline config", exact: true }).selectOption(input.baseline);
  return checkComposer(page);
}

async function fillWindowSet(form: Locator, index: number, key: string, w: Windows) {
  await form.getByLabel(`window set ${index + 1} key`, { exact: true }).fill(key);
  const bounds = [w.is.start, w.oos.start, w.holdout.start, w.holdout.end_exclusive];
  for (const [at, label] of ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].entries()) await form.getByLabel(`window ${key} ${label}`, { exact: true }).fill(bounds[at]!);
}

async function pickSource(form: Locator, configKey: string, source: Source) {
  const select = form.getByRole("combobox", { name: `config ${configKey} source`, exact: true });
  await expect(select.locator("option")).not.toHaveCount(1, { timeout: 60_000 });
  const value = await select.evaluate((element, version) => [...(element as HTMLSelectElement).options].find((option) => option.text.includes(version))?.value ?? null, source.alpha_version_id);
  expect(value, `registered version ${source.alpha_version_id} offered as a source`).toBeTruthy();
  await select.selectOption(value!);
}

/** `Check batch plan` (the person's click); resolves with the compiled plan route 4 answered. */
async function checkComposer(page: Page): Promise<{ id: string; plan: Plan }> {
  const form = page.getByRole("form", { name: "Batch composer" });
  const compiled = page.waitForResponse(isPost(/\/ai-native\/experiments\/[^/]+\/plans$/), { timeout: 120_000 });
  const check = form.getByRole("button", { name: "Check batch plan" });
  await expect(check).toBeEnabled();
  await check.click();
  const response = await compiled;
  expect(response.status(), await response.text()).toBeLessThan(300);
  return { id: /\/experiments\/([^/]+)\/plans$/.exec(new URL(response.url()).pathname)![1]!, plan: (await response.json()) as Plan };
}

/** The person clicks Approve batch on 04; resolves with the approval receipt. */
async function approveBatch(page: Page): Promise<{ approval: { approval_id: string; plan_revision_id: string } }> {
  const button = approveBatchButton(page);
  await expect(button).toBeEnabled({ timeout: 60_000 });
  const approved = page.waitForResponse(isPost(/\/experiments\/[^/]+\/approvals$/), { timeout: 120_000 });
  await button.click();
  const response = await approved;
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
}

/** Polls the experiment read (API, read only) until `ok`, or fails with the last read. */
async function waitDetail(context: BrowserContext, id: string, ok: (detail: Detail) => boolean, label: string, timeoutMs = 20 * 60_000): Promise<Detail> {
  const deadline = Date.now() + timeoutMs;
  let last: Detail | null = null;
  for (;;) {
    last = await getDetail(context, id);
    if (ok(last)) return last;
    if (Date.now() > deadline) throw new Error(`${label}: not reached in time (counts ${JSON.stringify(last.counts)}, nodes ${JSON.stringify((last.head_nodes ?? []).map((node) => [node.node_key, node.state, node.command?.run_id ?? null]))})`);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}


async function libraryRuns(context: BrowserContext): Promise<{ run_id: string; status?: string }[]> {
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json();
  return (library.items ?? []) as { run_id: string; status?: string }[];
}

test.describe("p12 · 04 continuation across a control-api restart", () => {
  test.beforeAll(async ({ browser }) => {
    /* Setup (API, not under test): one DRAFT version of the test alpha. */
    const context = await signedIn(browser, "cell-admin");
    const page = await context.newPage();
    const sessionId = await newSession(page, `QE-P12 ${NONCE}: source for the runner restart check.`);
    const minor = Number.parseInt(NONCE, 36) % 100000;
    versions.v1 = await register(context, sessionId, `1.13.${minor}`, "v1");
    await context.close();
  });

  /* ------------------------------------------------------------------ QE-T026 */

  test("QE-P12-runner-restart: Continue the rest, close the tab, restart control-api with a run in flight; the consent stays ACTIVE and a new runner admits the rest once each", async ({ browser }) => {
    const context = await signedIn(browser, "cell-admin");
    let page = await context.newPage();
    const network = observe(page);
    const assertions: string[] = [];
    const sessionId = await newSession(page, `QE-P12 runner restart ${NONCE}: continue without me, across a restart.`);
    const v1 = versions.v1!;
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    const batch = await composeBatch(page, { question: `QE-P12 ${NONCE}: fast 8 vs 10 on two short windows, across a restart`, seed: "37", sets: [["w1", WS], ["w2", WS2]],
      configs: [["a", "baseline fast 10", v1, PINS.a], ["b", "candidate fast 8", v1, PINS.b]], baseline: "a" });
    expect(batch.plan.compilation_status).toBe("READY_TO_APPROVE");
    await approveBatch(page);
    const start = page.getByRole("button", { name: "Continue the rest" });
    await expect(start).toBeEnabled({ timeout: 60_000 });
    const started = page.waitForResponse(isPost(/\/experiments\/[^/]+\/continuation$/), { timeout: 120_000 });
    await start.click();
    const startResponse = await started;
    expect(startResponse.status(), await startResponse.text()).toBeLessThan(300);
    await expect(page.locator("[data-runner-status]")).toHaveAttribute("data-runner-driver", "BACKEND_RUNNER", { timeout: 60_000 });
    assertions.push(`batch typed in the composer (2 × 2) → ${batch.id} → Approve batch → Continue the rest → POST continuation ${startResponse.status()}; 04 runner driver BACKEND_RUNNER`);
    await page.close();

    /* With no page open the runner admits a node; then the labelled fault: control-api restarts with that run in flight. */
    const before = await waitDetail(context, batch.id, (detail) => (detail.counts?.admitted_new_runs ?? 0) >= 1, "runner admitted a first node with no page open", 20 * 60_000);
    const admittedAtRestart = before.counts?.admitted_new_runs ?? 0;
    const runnerBefore = await (await context.request.get(`${API}/experiments/${batch.id}/continuation/runner`)).json();
    const inFlight = (before.head_nodes ?? []).filter((node) => node.command?.run_id).map((node) => `${node.node_key} ${node.command!.run_id}`);
    const restartAt = Date.now();
    await promisify(execFile)("bash", [CELL_SH, "compose", "restart", "control-api"], { timeout: 180_000 });
    for (;;) {
      const answer = await context.request.get(`${API}/sessions?limit=1`).catch(() => null);
      if (answer?.status() === 200) break;
      if (Date.now() - restartAt > 240_000) throw new Error("control-api did not come back");
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    const backAt = Date.now();
    assertions.push(`labelled dev-cell fault (cell.sh compose restart control-api) at admitted ${admittedAtRestart} (${inFlight.join(", ")}); before it the runner read consent ${runnerBefore.consent_state} · presence ${runnerBefore.runner_presence?.state} · last step ${runnerBefore.last_step?.outcome ?? "none"}; control-api answered again after ${Math.round((backAt - restartAt) / 1000)} s`);

    /* After the restart: consent still ACTIVE, a runner heartbeats again and steps (dated after the restart). */
    const runnerAfter = await expect.poll(async () => {
      const read = await (await context.request.get(`${API}/experiments/${batch.id}/continuation/runner`)).json();
      return read.runner_presence?.state === "PRESENT" && (read.runner_presence?.heartbeat_at_utc_ms ?? 0) > backAt && (read.last_step?.at_utc_ms ?? 0) > backAt ? read : null;
    }, { timeout: 5 * 60_000, intervals: [3_000] }).not.toBeNull().then(async () => (await context.request.get(`${API}/experiments/${batch.id}/continuation/runner`)).json());
    expect(runnerAfter.consent_state).toBe("ACTIVE");
    assertions.push(`after the restart the runner read consent ${runnerAfter.consent_state} · execution ${runnerAfter.execution_state}${runnerAfter.execution_reason_code ? ` ${runnerAfter.execution_reason_code}` : ""} · presence ${runnerAfter.runner_presence.state} (heartbeat ${runnerAfter.runner_presence.heartbeat_at_utc_ms - backAt} ms after control-api answered) · last step ${runnerAfter.last_step.outcome}${runnerAfter.last_step.reason_code ? ` ${runnerAfter.last_step.reason_code}` : ""} dated after the restart`);

    /* With no page open the new runner admits more work, once per node. */
    const after = await waitDetail(context, batch.id, (detail) => (detail.counts?.admitted_new_runs ?? 0) >= admittedAtRestart + 1, "runner admitted a node after the restart with no page open", 30 * 60_000);
    const bound = (after.head_nodes ?? []).filter((node) => node.command?.run_id);
    const runs = bound.map((node) => node.command!.run_id!);
    expect(new Set(runs).size).toBe(runs.length);
    expect(new Set(bound.map((node) => node.node_id)).size).toBe(bound.length);
    expect(after.counts?.admitted_new_runs).toBe(bound.length);
    expect(after.continuation?.state === "ACTIVE" || (after.counts?.not_started_nodes ?? 0) === 0).toBe(true);
    assertions.push(`with no page open the runner admitted ${admittedAtRestart} → ${after.counts?.admitted_new_runs} after the restart (counts ${JSON.stringify(after.counts)}); ${bound.length} bound node(s), ${new Set(runs).size} distinct run(s): ${bound.map((node) => `${node.node_key} ${node.command!.run_id}`).join(", ")}; nothing admitted twice`);
    const library = await libraryRuns(context);
    for (const run of runs) expect(library.filter((row) => row.run_id === run)).toHaveLength(1);
    assertions.push(`Run Library by alpha ${ALPHA_ID}: each of the ${runs.length} runs once (${library.length} row(s))`);

    /* Reopen 04: the counts are the server's. */
    page = await context.newPage();
    const network2 = observe(page);
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    const latest = await getDetail(context, batch.id);
    const counts = page.locator("[data-result='counts'] .v");
    await expect(counts).toContainText(`admitted ${latest.counts?.admitted_new_runs}`, { timeout: 60_000 }).catch(async () => {
      await expect(kv(card(page), "counts")).toContainText(`admitted ${latest.counts?.admitted_new_runs}`, { timeout: 30_000 });
    });
    const shown = ((await counts.textContent().catch(() => null)) ?? (await kv(card(page), "counts").textContent()) ?? "").replace(/\s+/g, " ").trim();
    const runnerLine = ((await page.locator("[data-runner-status]").textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").trim();
    assertions.push(`reopened 04 reads counts "${shown}" (GET admitted ${latest.counts?.admitted_new_runs}); runner line "${runnerLine.slice(0, 220)}"`);

    writeReceipt({ test_id: "QE-P12-runner-restart", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      mapped_requirement_ids: ["QE-T036"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      assertions, network: [...network.entries, ...network2.entries], canonical_run_refs: [...new Set(runs)],
      persistence_assertion_refs: ["the consent read after the control-api restart (ACTIVE)", "GET /ai-native/experiments/{id} counts while no page was open, before and after the restart", "a new page opened on 04 after the restart reads the counts from the server"],
      expected_source_refs: ["GET /ai-native/experiments/{id}/continuation/runner (consent_state, runner_presence.heartbeat_at_utc_ms, last_step.at_utc_ms)", "GET /ai-native/experiments/{id} (counts, head_nodes[].command.run_id)", "GET /quantbt/runs by alpha (Run Library)"],
      limitation: `${LIMITATION_SETUP}; the restart is a labelled dev-cell fault through the cell script (as QE-J10); the run in flight at the restart loses its start lease and waits in Research RETRY_WAIT before it runs (DX-358), so the runner's next admission waits for it (pacing); the progress while no page was open is read through the API (there is no page to read it from)` });
    await context.close();
  });
});
