/**
 * S12-P11 · w3 · screen 04 Verify with QuantBT: plan, approval, batch and dispatch controls on the cell (A2 §9.6, §10,
 * §17 QE-T026 / T027 / T031 / T035 / T036; QF-04-10 / 11 / 12 / 13 / 14 / 23). Lanes BROWSER_DOMAIN_REAL (no run made)
 * and BROWSER_QUANTBT_REAL (runs made).
 *
 * One test per row, each in its own session (the session's probe allowance is per session). Setup through the API
 * (not under test, A2 §11.3), said in every receipt: the registered sources (two DRAFT versions of one alpha, made once
 * per worker in beforeAll), the single-probe experiments and their context pins. Every batch is typed by the person in
 * 04's batch composer; every approval, steer, revoke, pause, resume and continuation is the person's click on 04.
 *
 * QE-T030 (other payload under the same key): no screen path sends one — the client keys one intent per exact body
 * (`useIntentKeys`: a changed body is a new intent with a new key; a key is reused only to replay the same body after a
 * transit failure), so the conflict half stays unit-only (`ai-native-experiments-faults.spec.ts`); nothing here maps it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA_ID = `qe-w3-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* Short windows on the cell snapshot (BTCUSDT 1m, 2025-01 → 2026-08) so each run ends in minutes. */
const WS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-05-15T00:00:00Z" }, oos: { start: "2026-05-15T00:00:00Z", end_exclusive: "2026-05-22T00:00:00Z" }, holdout: { start: "2026-05-22T00:00:00Z", end_exclusive: "2026-05-25T00:00:00Z" } };
const WS2 = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, oos: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-22T00:00:00Z" }, holdout: { start: "2026-06-22T00:00:00Z", end_exclusive: "2026-06-25T00:00:00Z" } };
const WL = { is: { start: "2026-02-01T00:00:00Z", end_exclusive: "2026-03-15T00:00:00Z" }, oos: { start: "2026-03-15T00:00:00Z", end_exclusive: "2026-04-01T00:00:00Z" }, holdout: { start: "2026-04-01T00:00:00Z", end_exclusive: "2026-04-08T00:00:00Z" } };
type Windows = typeof WS;
const PINS = { a: { fast: "10", slow: "40", gate: "0.004" }, b: { fast: "8", slow: "40", gate: "0.004" }, c: { fast: "12", slow: "40", gate: "0.004" } } as const;
const LIMITATION_SETUP = "setup through the API (not under test): the two registered DRAFT versions of the test alpha (beforeAll), the session's first message on /write";

test.setTimeout(45 * 60_000);

type Ref = { ref_kind: string; ref: string };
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

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** Setup (API, not under test): a single-probe experiment compiled through route 1 and pinned to the session. */
async function probeExperiment(context: BrowserContext, sessionId: string, input: { source: Source; windows: Windows; pins: Record<string, unknown>; seed: number; tag: string }): Promise<{ id: string; planId: string }> {
  const response = await context.request.post(`${API}/experiments`, { headers: await headers(context), data: { session_id: sessionId, question: `QE-W3 ${input.tag} ${NONCE}`,
    spec: { source: input.source, data: DATA, windows: input.windows, random_seed: input.seed, baseline_run_id: null, pins: input.pins }, idempotency_key: `w3-probe-${input.tag}-${NONCE}` } });
  expect(response.status(), await response.text()).toBeLessThan(300);
  const body = await response.json();
  const id = body.experiment.experiment_id as string;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: id }] });
  return { id, planId: body.plan_revision?.plan_revision_id ?? body.experiment.head_plan_revision_id };
}

const getDetail = async (context: BrowserContext, id: string): Promise<Detail> => (await context.request.get(`${API}/experiments/${id}`)).json();
const getPlan = async (context: BrowserContext, id: string): Promise<Plan> => (await context.request.get(`${API}/plans/${id}`)).json();

/** The value cell of one `Kv` row (`k` exact) inside a scope. */
function kv(scope: Locator, key: string): Locator {
  return scope.locator(".an-kv").filter({ has: scope.page().locator(".k", { hasText: new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) }).locator(".v").first();
}

const card = (page: Page) => page.locator("[data-verify-card='experiment']");
/** The right rail's Conversation tab (the Experiment card and its node table live there; the tab choice survives a reload). */
async function conversation(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Conversation" }).click();
}
/** The person opens the Context tab of the right rail, then `Details ›` (the drawer with binding, receipts, grant, audit). */
async function openDetails(page: Page): Promise<Locator> {
  await page.getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
  const drawer = page.getByRole("dialog", { name: "Details" });
  await expect(drawer).toBeVisible();
  return drawer;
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

const runOf = (detail: Detail, nodeKey: string) => detail.head_nodes?.find((node) => node.node_key === nodeKey)?.command?.run_id ?? null;
const nodeRow = (page: Page, nodeKey: string) => page.locator(`[data-node-row='${nodeKey}']`);

async function libraryRuns(context: BrowserContext): Promise<{ run_id: string; status?: string }[]> {
  const library = await (await context.request.get(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`)).json();
  return (library.items ?? []) as { run_id: string; status?: string }[];
}

test.describe("w3 · 04 verify controls", () => {
  test.beforeAll(async ({ browser }) => {
    /* Setup (API, not under test): two DRAFT versions of one test alpha (the second only for the source change of QE-T027). */
    const context = await signedIn(browser, "cell-admin");
    const page = await context.newPage();
    const sessionId = await newSession(page, `QE-W3 ${NONCE}: sources for the 04 control checks.`);
    const minor = Number.parseInt(NONCE, 36) % 100000;
    versions.v1 = await register(context, sessionId, `1.11.${minor}`, "v1");
    versions.v2 = await register(context, sessionId, `1.12.${minor}`, "v2");
    await context.close();
  });

  /* ------------------------------------------------------------------ QE-T026 */
  test("QE-T026: before Approve, 04 shows the plan's runtime (recipe, engine), data, windows, cost and pins exactly as the plan GET answers", async ({ browser }) => {
    const context = await signedIn(browser, "cell-admin");
    const page = await context.newPage();
    const network = observe(page);
    const assertions: string[] = [];
    const sessionId = await newSession(page, `QE-W3 T026 ${NONCE}: what will this probe run?`);
    const source = versions.v1!;
    const probe = await probeExperiment(context, sessionId, { source, windows: WS, pins: { fast: 10, slow: 40, gate: { decimal: "0.004" } }, seed: 11, tag: "t026" });
    assertions.push(`setup (API, not under test): probe ${probe.id} of ${source.alpha_version_id} pinned to ${sessionId}`);

    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 60_000 });
    await expect(page.locator("[data-header-cta] button").first()).toHaveText("Approve & run");
    const detail = await getDetail(context, probe.id);
    const plan = await getPlan(context, detail.experiment.head_plan_revision_id!);
    const node = plan.nodes[0]!;
    const w = plan.spec.windows!;
    const engine = node.requested_spec.client?.engine_release_id ?? null;
    const pinText = (value: number | string | { decimal: string }) => (typeof value === "object" ? value.decimal : String(value));
    const pins = `pins ${Object.entries(plan.spec.pins ?? {}).map(([name, value]) => `${name} ${pinText(value)}`).join(" · ")}`;

    /* The Experiment card, read before any approval. */
    const c = card(page);
    await expect(c).toContainText(`probe ${plan.budget.profile_id}`);
    await expect(kv(c, "keeps")).toHaveText(`source ${source.alpha_version_id} · ${plan.spec.data!.dataset_id} · ${plan.spec.data!.symbol} ${plan.spec.data!.timeframe} · windows ${w.is.start} → ${w.holdout.end_exclusive} · fixed windows · no folds`);
    await expect(kv(c, "changes")).toHaveText(`${pins} · seed ${plan.spec.random_seed}`);
    await expect(kv(c, "will run")).toHaveText(`${plan.budget.new_runs} new run · ${plan.budget.profile_id} fixed · ${plan.budget.max_trials} trial`);
    assertions.push(`Experiment card before Approve = plan ${plan.plan_revision_id} GET: recipe ${plan.budget.profile_id} (title + will run), data ${plan.spec.data!.dataset_id} · ${plan.spec.data!.symbol} ${plan.spec.data!.timeframe}, windows ${w.is.start} → ${w.holdout.end_exclusive}, "${pins} · seed ${plan.spec.random_seed}", cost "${plan.budget.new_runs} new run · ${plan.budget.max_trials} trial"`);

    /* Details › binding: engine release, the three windows, the manifest and requested-spec digests. */
    const drawer = await openDetails(page);
    await expect(kv(drawer, "engine")).toHaveText(engine ?? "NOT_RESOLVED");
    await expect(kv(drawer, "windows")).toHaveText(`is ${w.is.start} → ${w.is.end_exclusive} · oos ${w.oos.start} → ${w.oos.end_exclusive} · holdout ${w.holdout.start} → ${w.holdout.end_exclusive} · fixed windows · no folds`);
    await expect(kv(drawer, "digest")).toHaveText(plan.execution_manifest_digest ?? "not compiled");
    await expect(kv(drawer, "spec digest")).toHaveText(node.requested_spec_digest);
    await expect(kv(drawer, "data")).toHaveText(`${plan.spec.data!.dataset_id} · ${plan.spec.data!.symbol} ${plan.spec.data!.timeframe}`);
    assertions.push(`Details › binding = plan GET: engine ${engine ?? "NOT_RESOLVED (typed absence)"} (requested_spec.client.engine_release_id), route ${node.requested_spec.execution_route ?? "not in the spec"} (not shown on 04), windows is/oos/holdout, execution manifest ${plan.execution_manifest_digest}, spec digest ${node.requested_spec_digest}`);
    await drawer.getByRole("button", { name: "Close" }).click();

    /* The approve row's own cost line, if the server publishes one (recorded; 04 shows the plan budget, never a CPU estimate). */
    const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
    const approveRow = ((snapshot.available_actions ?? []) as { action_id: string; cost_summary?: string | null; enabled?: boolean }[]).find((row) => row.action_id === "experiments.approve") ?? null;
    assertions.push(`snapshot experiments.approve row: enabled ${approveRow?.enabled ?? "row absent"} · cost_summary ${approveRow?.cost_summary ?? "null (not published)"}`);

    /* Persisted: the same lines after a reload, and nothing was approved by reading. */
    await page.reload();
    await conversation(page);
    await expect(kv(card(page), "will run")).toHaveText(`${plan.budget.new_runs} new run · ${plan.budget.profile_id} fixed · ${plan.budget.max_trials} trial`, { timeout: 60_000 });
    await expect(kv(card(page), "keeps")).toContainText(`source ${source.alpha_version_id}`);
    expect(network.entries.filter((entry) => entry.method === "POST" && /\/approvals$/.test(entry.path))).toHaveLength(0);
    expect((await getDetail(context, probe.id)).approvals).toHaveLength(0);
    assertions.push("after page.reload() the card reads the same plan lines; no approval was sent (0 POST approvals, experiment approvals [])");

    writeReceipt({ test_id: "QE-W3-T026-plan-before-approve", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      mapped_requirement_ids: ["QE-T026"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      assertions, network: network.entries, canonical_run_refs: [],
      persistence_assertion_refs: ["page.reload() on 04: the Experiment card lines re-read from the server", "GET /ai-native/experiments/{id} approvals [] after the reads"],
      expected_source_refs: ["GET /ai-native/plans/{id} (spec.data, spec.windows, spec.pins, spec.random_seed, budget, nodes[0].requested_spec.client.engine_release_id, execution_manifest_digest, requested_spec_digest)", "GET /ai-native/sessions/{id}/snapshot (experiments.approve row)"],
      limitation: `${LIMITATION_SETUP}; the probe experiment and its pin; 'runtime' is the recipe (budget.profile_id) and the engine release of the requested spec — 04 shows no execution_route and no CPU / time estimate (none is published before preflight, D-15); no run was made` });
    await context.close();
  });

  /* ------------------------------------------------------------- QE-T031 / QF-04-23 */
  test("QE-T031 / QF-04-23: two tabs press Approve & run on the same probe at once → one approval effect, one run (Run Library by alpha)", async ({ browser }) => {
    const context = await signedIn(browser, "cell-admin");
    const tabA = await context.newPage();
    const network = observe(tabA);
    const assertions: string[] = [];
    const sessionId = await newSession(tabA, `QE-W3 T031 ${NONCE}: one probe, two tabs.`);
    const probe = await probeExperiment(context, sessionId, { source: versions.v1!, windows: WS, pins: { fast: 9, slow: 40, gate: { decimal: "0.004" } }, seed: 31, tag: "t031" });
    const before = (await libraryRuns(context)).length;
    assertions.push(`setup (API, not under test): probe ${probe.id} pinned; Run Library lists ${before} run(s) of ${ALPHA_ID} before`);

    const tabB = await context.newPage();
    const networkB = observe(tabB);
    for (const tab of [tabA, tabB]) {
      await tab.goto(`${ROOT}/verify/${sessionId}`);
      await expect(tab.locator("[data-header-cta] button").first()).toHaveText("Approve & run", { timeout: 60_000 });
      await expect(tab.locator("[data-header-cta] button").first()).toBeEnabled();
    }
    const answers = Promise.all([tabA, tabB].map((tab) => tab.waitForResponse(isPost(/\/experiments\/[^/]+\/approvals$/), { timeout: 120_000 })));
    await Promise.all([tabA.locator("[data-header-cta] button").first().click(), tabB.locator("[data-header-cta] button").first().click()]);
    const [ra, rb] = await answers;
    const bodies = await Promise.all([ra, rb].map(async (response) => ({ status: response.status(), body: JSON.parse((await response.text()) || "{}") })));
    const keys = await Promise.all([ra, rb].map((response) => (response.request().postDataJSON() as { idempotency_key?: string }).idempotency_key ?? null));
    assertions.push(`both tabs clicked Approve & run together: tab A ${bodies[0]!.status} ${bodies[0]!.body.error?.code ?? bodies[0]!.body.approval?.approval_id ?? ""} · tab B ${bodies[1]!.status} ${bodies[1]!.body.error?.code ?? bodies[1]!.body.approval?.approval_id ?? ""} (keys ${keys[0] === keys[1] ? "equal" : "distinct per tab"})`);
    expect(bodies.some((answer) => answer.status < 300)).toBe(true);

    /* One run: both tabs bind the same run id; the experiment holds one approval and one admitted run; the Run Library lists one more run of the alpha. */
    const runCell = (tab: Page) => tab.locator("[data-result='run_id'] .v");
    await expect(runCell(tabA)).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
    const runId = (await runCell(tabA).textContent())!.trim();
    await tabB.reload();
    await expect(runCell(tabB)).toHaveText(runId, { timeout: 120_000 });
    const detail = await getDetail(context, probe.id);
    const approvals = detail.approvals.length;
    await expect.poll(async () => (await libraryRuns(context)).length, { timeout: 120_000, intervals: [5_000] }).toBe(before + 1);
    const mine = (await libraryRuns(context)).filter((item) => item.run_id === runId);
    expect(mine).toHaveLength(1);
    expect(approvals).toBe(1);
    expect(detail.counts?.admitted_new_runs ?? null).toBe(1);
    assertions.push(`tab A binds ${runId}; tab B after reload binds the same run; experiment approvals ${approvals}, counts admitted ${detail.counts?.admitted_new_runs}; Run Library by alpha ${before} → ${before + 1} (the run listed once)`);

    writeReceipt({ test_id: "QE-W3-T031-two-tabs-one-run", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      mapped_requirement_ids: ["QE-T031", "QF-04-23"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      assertions, network: [...network.entries, ...networkB.entries], canonical_run_refs: [runId],
      persistence_assertion_refs: ["tab B page.reload(): the run binding read from the server", "GET /quantbt/runs?alpha=… lists the run once", "GET /ai-native/experiments/{id} approvals and counts"],
      expected_source_refs: ["POST /ai-native/experiments/{id}/approvals answers of both tabs", "GET /ai-native/experiments/{id} (approvals, counts.admitted_new_runs)", "GET /quantbt/runs?workspace_id=…&alpha=… (Run Library)"],
      limitation: `${LIMITATION_SETUP}; the probe experiment and its pin; the two tabs are two pages of one browser context (one person, two tabs); the double click on Run the rest stays J06's evidence` });
    await context.close();
  });

  /* ------------------------------------------------------ QE-T027 · QF-04-11 */
  test("QE-T027 · QF-04-11: after Approve batch a window, cost or source change compiles a new revision that asks Approve again; a pane change does not; Pause / Resume dispatch", async ({ browser }) => {
    const context = await signedIn(browser, "cell-admin");
    const page = await context.newPage();
    const network = observe(page);
    const assertions: string[] = [];
    const runs: string[] = [];
    const mapped = ["QE-T027"];
    const sessionId = await newSession(page, `QE-W3 T027 ${NONCE}: change after approval.`);
    const v1 = versions.v1!;
    const v2 = versions.v2!;
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    const batch = await composeBatch(page, { question: `QE-W3 T027 ${NONCE}: does fast 8 beat fast 10?`, seed: "27", sets: [["w1", WS]],
      configs: [["a", "baseline fast 10", v1, PINS.a], ["b", "candidate fast 8", v1, PINS.b]], baseline: "a" });
    expect(batch.plan.compilation_status).toBe("READY_TO_APPROVE");
    assertions.push(`batch typed in 04's composer → ${batch.id} rev ${batch.plan.seq} READY_TO_APPROVE · new runs ${batch.plan.budget.new_runs}`);

    /* The grant: Approve batch (the person's click). */
    const receipt = await approveBatch(page);
    const approvalId = receipt.approval.approval_id;
    await expect(kv(card(page), "approval")).toContainText("approved", { timeout: 60_000 });
    const rev1 = batch.plan.plan_revision_id;
    assertions.push(`Approve batch → ${approvalId} on rev ${batch.plan.seq} (${rev1})`);

    /* Cosmetic: the person switches the right pane (Activity, then Conversation) — no write, the head and the grant stay. */
    await page.getByRole("tab", { name: "Activity" }).click();
    /* The Activity row's controls carry data-action-id on the <button> itself (shell/ActionButton.tsx ActionRow). */
    const pause = page.locator("button[data-action-id='experiments.pause_dispatch']");
    /* QF-04-11 on the same visit: Pause, then Resume, when the server offers them (a node not started remains). */
    if (await pause.isEnabled({ timeout: 30_000 }).catch(() => false)) {
      const paused = page.waitForResponse(isPost(/\/experiments\/[^/]+\/controls$/));
      await pause.click();
      expect((await paused).status()).toBeLessThan(300);
      await expect(page.locator("[data-control-ack]")).toContainText("PAUSED", { timeout: 30_000 });
      expect((await getDetail(context, batch.id)).dispatch_control?.state).toBe("PAUSED");
      const resumed = page.waitForResponse(isPost(/\/experiments\/[^/]+\/controls$/));
      const resume = page.locator("button[data-action-id='experiments.resume_dispatch']");
      await expect(resume).toBeEnabled({ timeout: 30_000 });
      await resume.click();
      expect((await resumed).status()).toBeLessThan(300);
      await expect(page.locator("[data-control-ack]")).toContainText(/RESUMED|ACTIVE/, { timeout: 30_000 });
      expect((await getDetail(context, batch.id)).dispatch_control?.state).toBe("ACTIVE");
      assertions.push("Activity › Pause dispatch → ack PAUSED, server dispatch_control PAUSED; Resume → ack, server ACTIVE (QF-04-11)");
      mapped.push("QF-04-11");
    } else {
      assertions.push(`Activity › Pause dispatch not offered (${(await page.locator("[data-activity-row='now'], [data-reason]").allTextContents().catch(() => [])).join(" | ").replace(/\s+/g, " ").trim().slice(0, 200)}): QF-04-11 not proven here`);
    }
    await page.getByRole("tab", { name: "Conversation" }).click();
    const afterPane = await getDetail(context, batch.id);
    expect(afterPane.experiment.head_plan_revision_id).toBe(rev1);
    expect(afterPane.approvals.find((item) => item.approval_id === approvalId)?.effective).toBe("VALID");
    await expect(kv(card(page), "plan")).toContainText(`rev ${batch.plan.seq}`);
    await expect(kv(card(page), "approval")).toContainText("approved");
    expect(network.entries.filter((entry) => entry.method === "POST" && /\/plans$/.test(entry.path))).toHaveLength(1);
    assertions.push(`pane change (Activity ↔ Conversation) → no compile sent, head still ${rev1}, ${approvalId} VALID, card "approved"`);
    const admitted = await waitDetail(context, batch.id, (detail) => runOf(detail, "a.w1") !== null, "a.w1 admitted", 5 * 60_000).catch(() => null);
    if (admitted && runOf(admitted, "a.w1")) runs.push(runOf(admitted, "a.w1")!);

    /* Each compute change, typed in the same composer, compiles on top of the head and asks for Approve again. */
    const form = page.getByRole("form", { name: "Batch composer" });
    const changes: [string, () => Promise<void>][] = [
      ["window (w1 holdout end 2026-05-25 → 2026-05-27)", async () => form.getByLabel("window w1 holdout end (exclusive)", { exact: true }).fill("2026-05-27T00:00:00Z")],
      ["cost (window set w2 added: 2 → 4 new runs)", async () => { await form.getByRole("button", { name: "Add window set" }).click(); await fillWindowSet(form, 1, "w2", WS2); }],
      [`source (config b → ${v2.alpha_version_id})`, async () => pickSource(form, "b", v2)],
    ];
    let head = rev1;
    let last: Plan = batch.plan;
    for (const [what, change] of changes) {
      await change();
      const next = await checkComposer(page);
      expect(next.id).toBe(batch.id);
      expect(next.plan.plan_revision_id).not.toBe(head);
      expect(next.plan.compilation_status).toBe("READY_TO_APPROVE");
      await expect(kv(card(page), "plan")).toContainText(`rev ${next.plan.seq}`, { timeout: 60_000 });
      await expect(kv(card(page), "approval")).toHaveText("NONE · not approved", { timeout: 60_000 });
      await expect(approveBatchButton(page)).toHaveText("Approve batch");
      const detail = await getDetail(context, batch.id);
      expect(detail.experiment.head_plan_revision_id).toBe(next.plan.plan_revision_id);
      expect(detail.approvals.some((item) => item.plan_revision_id === next.plan.plan_revision_id)).toBe(false);
      const old = detail.approvals.find((item) => item.approval_id === approvalId);
      assertions.push(`${what} → Check batch plan → rev ${next.plan.seq} ${next.plan.plan_revision_id} (new runs ${next.plan.budget.new_runs}); card approval "NONE · not approved", header "Approve batch"; server head moved, no approval on it; ${approvalId} stays on ${old?.plan_revision_id} (${old?.effective})`);
      head = next.plan.plan_revision_id;
      last = next.plan;
    }
    expect(last.budget.new_runs).toBe(4);
    const rev1Read = (await getPlan(context, rev1)) as Plan & { derived?: unknown };
    assertions.push(`rev 1 read after the changes: derived ${JSON.stringify(rev1Read.derived ?? null)} (the grant ${approvalId} stays bound to rev 1; dispatch follows the head)`);

    /* F (API, labelled): the old grant cannot authorize the new head. Re-sending the rev 1 approval replays that same grant (rev 1 only);
       the new head approved with rev 1's manifest digest is refused. */
    const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };
    const again = await context.request.post(`${API}/experiments/${batch.id}/approvals`, { headers: await headers(context), data: {
      plan_revision_id: rev1, execution_manifest_digest: batch.plan.execution_manifest_digest, node_ids: batch.plan.nodes.map((node) => node.node_id), consent, idempotency_key: `w3-again-${NONCE}` } });
    const againBody = JSON.parse((await again.text()) || "{}");
    if (again.status() < 300) {
      expect(againBody.approval?.approval_id).toBe(approvalId);
      expect(againBody.approval?.plan_revision_id).toBe(rev1);
    }
    const forged = await context.request.post(`${API}/experiments/${batch.id}/approvals`, { headers: await headers(context), data: {
      plan_revision_id: last.plan_revision_id, execution_manifest_digest: batch.plan.execution_manifest_digest, node_ids: last.nodes.map((node) => node.node_id), consent, idempotency_key: `w3-forged-${NONCE}` } });
    const forgedBody = await forged.text();
    expect(forged.status(), forgedBody.slice(0, 300)).toBeGreaterThanOrEqual(400);
    expect((await getDetail(context, batch.id)).approvals.some((item) => item.plan_revision_id === last.plan_revision_id)).toBe(false);
    assertions.push(`fault (API, not the screen): re-approve rev 1 → ${again.status()} ${again.status() < 300 ? `the same ${againBody.approval?.approval_id} on rev 1 (replayed ${againBody.replayed ?? "not said"}; no grant on the head)` : againBody.error?.code ?? ""}; approve rev ${last.seq} with rev 1's manifest digest → ${forged.status()} ${/"code":"([A-Z0-9_]+)"/.exec(forgedBody)?.[1] ?? ""}; the head still has no approval`);

    /* Persisted: after a reload 04 reads the last revision, not approved. */
    await page.reload();
    await conversation(page);
    await expect(kv(card(page), "plan")).toContainText(`rev ${last.seq}`, { timeout: 60_000 });
    await expect(kv(card(page), "approval")).toHaveText("NONE · not approved");
    await expect(approveBatchButton(page)).toHaveText("Approve batch");
    assertions.push(`after page.reload() 04 reads rev ${last.seq} · NONE · not approved · Approve batch`);

    writeReceipt({ test_id: "QE-W3-T027-change-stales-grant", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      mapped_requirement_ids: mapped, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      assertions, network: network.entries, canonical_run_refs: runs,
      persistence_assertion_refs: ["page.reload() on 04 after the last change", "GET /ai-native/experiments/{id} head_plan_revision_id and approvals after every step"],
      expected_source_refs: ["POST /ai-native/experiments/{id}/plans responses (revision, status, budget)", "GET /ai-native/experiments/{id} (head, approvals[].plan_revision_id/effective, dispatch_control)"],
      limitation: `${LIMITATION_SETUP}; the two fault approvals (rev 1 again, the head with rev 1's digest) are sent through the API; the cosmetic change is a pane switch (the colour preference has no control on 04); Approve batch dispatched the first node (one run)` });
    await context.close();
  });

  /* ---------------------------------------------------- QE-T035 · QF-04-10 · QF-04-12 */
  test("QE-T035 · QF-04-10 · QF-04-12: Cheapest check only and Revoke approval touch only the remaining work; the admitted node is kept", async ({ browser }) => {
    const context = await signedIn(browser, "cell-admin");
    const page = await context.newPage();
    const network = observe(page);
    const assertions: string[] = [];
    const runs: string[] = [];
    const sessionId = await newSession(page, `QE-W3 T035 ${NONCE}: steer and revoke.`);
    const v1 = versions.v1!;
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    const batch = await composeBatch(page, { question: `QE-W3 T035 ${NONCE}: fast 8 vs 10 on a short and a long window`, seed: "35", sets: [["w1", WS], ["w2", WL]],
      configs: [["a", "baseline fast 10", v1, PINS.a], ["b", "candidate fast 8", v1, PINS.b]], baseline: "a" });
    expect(batch.plan.compilation_status).toBe("READY_TO_APPROVE");
    await approveBatch(page);
    const first = await waitDetail(context, batch.id, (detail) => (detail.head_nodes ?? []).some((node) => node.command?.run_id), "first node admitted", 5 * 60_000);
    const kept = (first.head_nodes ?? []).find((node) => node.command?.run_id)!;
    runs.push(kept.command!.run_id!);
    await expect(nodeRow(page, kept.node_key)).toContainText(kept.command!.run_id!.slice(0, 12), { timeout: 120_000 });
    assertions.push(`batch typed in the composer (a, b × w1 short, w2 long) → Approve batch → ${kept.node_key} admitted as ${kept.command!.run_id}`);

    /* Steer (QF-04-10): Cheapest check only → a new revision over the remaining nodes; it asks a new approval. */
    const steerButton = page.locator("[data-steer='CHEAPEST_ONLY']");
    await expect(steerButton).toBeEnabled({ timeout: 60_000 });
    const steered = page.waitForResponse(isPost(/\/experiments\/[^/]+\/steer$/), { timeout: 120_000 });
    await steerButton.click();
    const steerResponse = await steered;
    expect(steerResponse.status(), await steerResponse.text()).toBeLessThan(300);
    const afterSteer = await waitDetail(context, batch.id, (detail) => detail.experiment.head_plan_revision_id !== batch.plan.plan_revision_id, "steer revision", 60_000);
    const rev2 = await getPlan(context, afterSteer.experiment.head_plan_revision_id!);
    await expect(kv(card(page), "plan")).toContainText(`rev ${rev2.seq}`, { timeout: 60_000 });
    await expect(kv(card(page), "approval")).toHaveText("NONE · not approved");
    const keptAfter = (afterSteer.head_nodes ?? []).find((node) => node.node_key === kept.node_key);
    expect(keptAfter?.command?.run_id).toBe(kept.command!.run_id);
    await expect(nodeRow(page, kept.node_key)).toContainText(kept.command!.run_id!.slice(0, 12));
    const states = (afterSteer.head_nodes ?? []).map((node) => `${node.node_key} ${node.disposition ?? ""} ${node.state}${node.reason_code ? ` ${node.reason_code}` : ""}`).join(" · ");
    assertions.push(`Cheapest check only → POST steer ${steerResponse.status()} → rev ${rev2.seq} ${rev2.plan_revision_id}: ${states}; ${kept.node_key} keeps ${kept.command!.run_id}; card approval NONE · not approved (new approval asked)`);

    /* The new revision is approved by the person (it covers only the remaining EXECUTE node). */
    const second = await approveBatch(page);
    const approval2 = second.approval.approval_id;
    assertions.push(`Approve batch on rev ${rev2.seq} → ${approval2}`);

    /* Revoke (QF-04-12): Details › grant › Revoke approval → confirm; the admitted run continues. */
    const drawer = await openDetails(page);
    await expect(drawer.getByRole("region", { name: "grant" })).toBeVisible();
    await drawer.locator("[data-revoke]").click();
    const dialog = page.getByRole("dialog", { name: "Revoke approval" });
    await expect(dialog).toContainText("revoke is not cancel");
    const revoked = page.waitForResponse(isPost(/\/approvals\/[^/]+\/revoke$/), { timeout: 120_000 });
    await dialog.locator("[data-confirm-go]").click();
    const revokeResponse = await revoked;
    expect(revokeResponse.status(), await revokeResponse.text()).toBeLessThan(300);
    await expect(page.locator("[data-revoke-ack]")).toContainText("admitted runs continue", { timeout: 30_000 });
    await drawer.getByRole("button", { name: "Close" }).click();
    const afterRevoke = await getDetail(context, batch.id);
    expect(afterRevoke.approvals.find((item) => item.approval_id === approval2)?.effective).toBe("REVOKED");
    const keptStill = (afterRevoke.head_nodes ?? []).find((node) => node.node_key === kept.node_key);
    expect(keptStill?.command?.run_id).toBe(kept.command!.run_id);
    const library = (await libraryRuns(context)).find((item) => item.run_id === kept.command!.run_id);
    expect(library?.status ?? "").not.toBe("CANCELLED");
    const other = (afterRevoke.head_nodes ?? []).filter((node) => node.node_key !== kept.node_key).map((node) => `${node.node_key} ${node.state}${node.command ? ` ${node.command.state}${node.command.run_id ? ` ${node.command.run_id}` : ""}` : ""}`).join(" · ");
    for (const node of afterRevoke.head_nodes ?? []) if (node.command?.run_id && node.node_key !== kept.node_key) runs.push(node.command.run_id);
    assertions.push(`Revoke approval → confirm → POST revoke ${revokeResponse.status()}; ${approval2} REVOKED; ${kept.node_key} still ${keptStill?.state} with ${kept.command!.run_id} (Run Library ${library?.status ?? "not listed yet"}); remaining: ${other}`);

    /* Persisted after a reload. */
    await page.reload();
    await conversation(page);
    await expect(nodeRow(page, kept.node_key)).toContainText(kept.command!.run_id!.slice(0, 12), { timeout: 60_000 });
    await expect(kv((await openDetails(page)).getByRole("region", { name: "grant" }), "effective")).toContainText("REVOKED");
    assertions.push("after page.reload(): the admitted node still binds its run; Details › grant effective REVOKED");

    writeReceipt({ test_id: "QE-W3-T035-steer-revoke-remaining", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      mapped_requirement_ids: ["QE-T035", "QF-04-10", "QF-04-12"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      assertions, network: network.entries, canonical_run_refs: runs,
      persistence_assertion_refs: ["page.reload() on 04 after the revoke: node table and Details › grant", "GET /ai-native/experiments/{id} after steer and revoke"],
      expected_source_refs: ["POST /ai-native/experiments/{id}/steer and POST /ai-native/approvals/{id}/revoke responses", "GET /ai-native/experiments/{id} (head, head_nodes, approvals[].effective)", "GET /quantbt/runs?alpha=… (the admitted run's status)"],
      limitation: `${LIMITATION_SETUP}; 'Cheapest check first' (offered only before an approval) is not driven here; expiry stays J06's evidence` });
    await context.close();
  });

  /* ---------------------------------------------------- QE-T036 · QF-04-13 · QF-04-14 */
  test("QE-T036 · QF-04-13 · QF-04-14: Continue the rest, close the tab, the backend runner admits the remaining nodes; reopen 04, read the counts, Stop continuing", async ({ browser }) => {
    const context = await signedIn(browser, "cell-admin");
    let page = await context.newPage();
    const network = observe(page);
    const assertions: string[] = [];
    const runs: string[] = [];
    const sessionId = await newSession(page, `QE-W3 T036 ${NONCE}: continue without me.`);
    const v1 = versions.v1!;
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    const batch = await composeBatch(page, { question: `QE-W3 T036 ${NONCE}: fast 8 vs 10 on two short windows`, seed: "36", sets: [["w1", WS], ["w2", WS2]],
      configs: [["a", "baseline fast 10", v1, PINS.a], ["b", "candidate fast 8", v1, PINS.b]], baseline: "a" });
    expect(batch.plan.compilation_status).toBe("READY_TO_APPROVE");
    await approveBatch(page);
    assertions.push(`batch typed in the composer (2 × 2) → ${batch.id} → Approve batch`);

    /* Start continuation (QF-04-13): the consented finite batch; the runner status says who steps (QF-04-14). */
    const start = page.getByRole("button", { name: "Continue the rest" });
    await expect(start).toBeEnabled({ timeout: 60_000 });
    const started = page.waitForResponse(isPost(/\/experiments\/[^/]+\/continuation$/), { timeout: 120_000 });
    await start.click();
    const startResponse = await started;
    expect(startResponse.status(), await startResponse.text()).toBeLessThan(300);
    const runner = page.locator("[data-runner-status]");
    await expect(runner).toHaveAttribute("data-runner-driver", "BACKEND_RUNNER", { timeout: 60_000 });
    const runnerRead = await (await context.request.get(`${API}/experiments/${batch.id}/continuation/runner`)).json();
    assertions.push(`Continue the rest → POST continuation ${startResponse.status()}; 04 runner status driver BACKEND_RUNNER (${(await runner.textContent())?.replace(/\s+/g, " ").trim().slice(0, 200)}); runner read consent ${runnerRead.consent_state} · execution ${runnerRead.execution_state} · presence ${runnerRead.runner_presence?.state ?? JSON.stringify(runnerRead.runner_presence)}`);
    const atClose = await getDetail(context, batch.id);
    const admittedAtClose = atClose.counts?.admitted_new_runs ?? 0;

    /* The person closes the tab; nothing of the page steps any more. */
    await page.close();
    const progressed = await waitDetail(context, batch.id, (detail) => (detail.counts?.admitted_new_runs ?? 0) >= Math.max(admittedAtClose + 1, 2), "runner admitted a node with no page open", 25 * 60_000);
    for (const node of progressed.head_nodes ?? []) if (node.command?.run_id) runs.push(node.command.run_id);
    assertions.push(`tab closed with admitted ${admittedAtClose}; with no page open the backend admitted up to ${progressed.counts?.admitted_new_runs} (counts ${JSON.stringify(progressed.counts)}; read through the API while no page was open)`);

    /* Reopen 04: the counts are the server's. */
    page = await context.newPage();
    const network2 = observe(page);
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await conversation(page);
    const counts = page.locator("[data-result='counts'] .v");
    await expect(counts).toContainText(`admitted ${progressed.counts?.admitted_new_runs}`, { timeout: 60_000 }).catch(async () => {
      await expect(kv(card(page), "counts")).toContainText(`admitted ${progressed.counts?.admitted_new_runs}`, { timeout: 30_000 });
    });
    const shown = ((await counts.textContent().catch(() => null)) ?? (await kv(card(page), "counts").textContent()) ?? "").trim();
    assertions.push(`reopened 04 reads counts "${shown}"`);

    /* Stop continuing (QF-04-13), while the server still offers it. */
    const now = await getDetail(context, batch.id);
    const stop = page.getByRole("button", { name: "Stop continuing" });
    if ((now.counts?.not_started_nodes ?? 0) > 0 && (await stop.isEnabled({ timeout: 30_000 }).catch(() => false))) {
      const stopped = page.waitForResponse(isPost(/\/experiments\/[^/]+\/continuation$/), { timeout: 120_000 });
      await stop.click();
      const stopResponse = await stopped;
      expect(stopResponse.status(), await stopResponse.text()).toBeLessThan(300);
      const afterStop = await waitDetail(context, batch.id, (detail) => detail.continuation?.state !== "ACTIVE", "continuation stopped", 60_000);
      const frozen = afterStop.counts?.admitted_new_runs ?? 0;
      await page.waitForTimeout(90_000);
      const later = await getDetail(context, batch.id);
      expect(later.counts?.admitted_new_runs ?? 0).toBe(frozen);
      await page.reload();
      await expect(page.locator("main")).toContainText(`continuation ${afterStop.continuation?.state}`, { timeout: 60_000 });
      assertions.push(`Stop continuing → POST continuation ${stopResponse.status()} → continuation ${afterStop.continuation?.state}${afterStop.continuation?.reason_code ? ` ${afterStop.continuation.reason_code}` : ""}; admitted stays ${frozen} over 90 s (not started ${later.counts?.not_started_nodes}); after reload 04 reads "continuation ${afterStop.continuation?.state}"`);
    } else {
      assertions.push(`Stop continuing not exercised: not started ${now.counts?.not_started_nodes}, continuation ${now.continuation?.state ?? "not published"} (every node admitted before the reopen)`);
    }
    for (const node of (await getDetail(context, batch.id)).head_nodes ?? []) if (node.command?.run_id && !runs.includes(node.command.run_id)) runs.push(node.command.run_id);

    writeReceipt({ test_id: "QE-W3-T036-backend-continuation", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      mapped_requirement_ids: ["QE-T036", "QF-04-13", "QF-04-14"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      assertions, network: [...network.entries, ...network2.entries], canonical_run_refs: [...new Set(runs)],
      persistence_assertion_refs: ["a new page opened on 04 after the tab was closed reads the counts from the server", "GET /ai-native/experiments/{id} counts while no page was open", "page.reload() after Stop continuing"],
      expected_source_refs: ["GET /ai-native/experiments/{id} (counts, continuation)", "GET /ai-native/experiments/{id}/continuation/runner (consent_state, execution_state, runner_presence, driver)", "POST /ai-native/experiments/{id}/continuation answers"],
      limitation: `${LIMITATION_SETUP}; the progress while no page was open is read through the API (there is no page to read it from); the runner process restart half of QE-T036 is not driven (no restarts on the shared cell)` });
    await context.close();
  });
});
