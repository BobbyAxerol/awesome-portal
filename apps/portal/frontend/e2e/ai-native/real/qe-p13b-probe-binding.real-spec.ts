/**
 * S12-P13 · p13b · one registered source, two real probes from 04, the reads that tie them together (A2 §9.6, §9.7, §17).
 *
 * Serial tests on one cell-admin context:
 *  1. QE-P13b-04-binding-runtime (QE-T011, QE-T006, QE-T010, QE-T019): the person writes, checks and registers a DRAFT
 *     (02 → 03), prepares the experiment, types data / windows / seed / the asked pins on 04, checks the plan, reads
 *     Details, approves; the run completes. The approval's manifest digest and plan revision, the plan node's requested
 *     spec digest and the Research run's requested spec / progress / evidence are compared field by field (source refs,
 *     engine release, config digest, route, profile, protocol, data); the pins carried are exactly the person's, the FIXED
 *     parameter is not sent, nothing is empty.
 *  2. QE-P13b-research-split-search-freeze (QE-T012): the Research Split / Search / Freeze screens of that run, compared
 *     with the run's requested spec and evidence (fixed profile, mode claims).
 *  3. QE-P13b-05-baseline-confounded (QE-T064, QF-05-11): a second session; its probe declares run 1 as baseline; the
 *     person types the missing pin `fast` (the declared variable) and another seed (a confounder); 05 Compare with baseline
 *     shows the server's split: declared variable vs uncontrolled difference.
 *  4. QE-P13b-04-same-key-conflict (QE-T030): a new probe in that session, the person types the same seed as run 1; Approve
 *     & run makes run 2; then a labelled API fault probe from the browser context replays the person's approval request
 *     (same key, same body → the same approval, no second effect) and sends the same key with a changed body (typed 409);
 *     server counts (approvals, commands, Run Library) and 04 after reload still read the one first effect.
 *  5. QE-P13b-05-baseline-intended (QE-T064, QF-05-11): after both runs, the person asks the scripted agent to read both
 *     runs' evidence on 05, then Compare with baseline: the pins differ only in the declared variable; nothing uncontrolled.
 *
 * Setup through the API (labelled "setup (API, not under test)"): the two experiments of test 3 / 4 with their baseline
 * and the context pin of each. Model inference is the scripted TEST_ADAPTER. Lane BROWSER_QUANTBT_REAL for run tests.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, cellIdentity, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.14.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p13b-bind-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE)
  .replace('"version": "1.0.0"', `"version": "${VERSION}"`)
  .replace('"""Minimal valid imported alpha', `"""QE-P13b binding ${NONCE} · minimal valid imported alpha`);
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const BOUNDS = ["2026-05-01", "2026-07-01", "2026-08-01", "2026-08-14"] as const;
const WINDOWS = { is: { start: BOUNDS[0], end_exclusive: BOUNDS[1] }, oos: { start: BOUNDS[1], end_exclusive: BOUNDS[2] }, holdout: { start: BOUNDS[2], end_exclusive: BOUNDS[3] } };
const USER_PINS: Record<string, string> = { fast: "10", slow: "40", gate: "0.006" };

test.describe.configure({ mode: "serial" });
test.setTimeout(40 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let alphaVersionId = "";
let source: { kind: string; alpha_id: string; alpha_version_id: string; digest: string } | null = null;
let run1 = "";
let session2 = "";
let run2 = "";

type Override = { kind: string; name: string; value: unknown };
type Node = { node_id: string; profile_id: string; requested_spec: Record<string, any>; requested_spec_digest: string };
type Plan = { plan_revision_id: string; compilation_status: string; execution_manifest_digest: string | null; budget: { profile_id: string; max_trials: number; new_runs: number };
  spec: { source: typeof source; data: typeof DATA | null; windows: typeof WINDOWS | null; pins: Record<string, unknown>; random_seed: number | null; baseline_run_id: string | null };
  nodes: Node[]; missing: { field_path: string[]; reason_code: string }[];
  comparability: { status: string; baseline_run_id: string; same_axes: string[]; intended_differences: string[]; uncontrolled_differences: string[]; missing_axes: string[] } | null };
type Detail = { experiment: { experiment_id: string; head_plan_revision_id: string | null }; approvals: { approval_id: string; plan_revision_id: string; execution_manifest_digest: string; node_ids: string[] }[];
  commands: { command_id: string; approval_id: string; node_id: string; state: string; run_id: string | null; link_verified: boolean }[] };

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

async function headers() {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}
async function getJson<T = any>(path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const getDetail = (id: string) => getJson<Detail>(`${API}/experiments/${id}`);
const getPlan = (id: string) => getJson<Plan>(`${API}/plans/${id}`);

/** Stable JSON with sorted keys (structural equality of two published documents). */
function canon(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  return `{${Object.keys(value as object).sort().map((key) => `${JSON.stringify(key)}:${canon((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
/** Every value of `key` anywhere in a document, with its path. */
function deepFind(value: unknown, key: string, path = "$", out: { path: string; value: unknown }[] = []): { path: string; value: unknown }[] {
  if (value === null || typeof value !== "object") return out;
  if (Array.isArray(value)) value.forEach((item, index) => deepFind(item, key, `${path}[${index}]`, out));
  else for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === key) out.push({ path: `${path}.${k}`, value: v });
    deepFind(v, key, `${path}.${k}`, out);
  }
  return out;
}
/** The value cell of one `Kv` row (`k` exact) inside a scope. */
function kv(scope: Locator, key: string): Locator {
  return scope.locator(".an-kv").filter({ has: scope.page().locator(".k", { hasText: new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) }).locator(".v").first();
}
async function openDetails(): Promise<Locator> {
  await page.getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
  const drawer = page.getByRole("dialog", { name: "Details" });
  await expect(drawer).toBeVisible();
  return drawer;
}
async function save(text: string): Promise<string> {
  await page.locator("textarea[name='Source']").fill(text);
  const button = page.getByRole("button", { name: "Save", exact: true });
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await button.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  return ((await response.json()).revision.revision_id) as string;
}
async function send(text: string): Promise<void> {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
}
async function pinExperiment(sessionId: string, experimentId: string): Promise<void> {
  const snapshot = await getJson(`${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(),
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** The person fills the 04 plan inputs form (only the fields given) and presses Check plan until the compiler answers READY. */
async function fillAndCheck(fill: { data?: boolean; bounds?: boolean; seed?: string; pins: Record<string, string> }, seen: string[]): Promise<void> {
  const form = page.locator("fieldset[data-plan-inputs]");
  /* The plan inputs live in the right rail's Conversation tab; the rail keeps the last tab chosen (Context after Details). */
  const conversationTab = page.getByRole("tab", { name: "Conversation" });
  await expect(conversationTab.or(form).first()).toBeVisible({ timeout: 60_000 });
  if ((await conversationTab.count()) > 0) await conversationTab.click();
  await expect(form).toBeVisible({ timeout: 60_000 });
  if (fill.data) for (const [field, value] of Object.entries(DATA)) await form.locator(`[data-plan-input='${field}']`).fill(value);
  if (fill.bounds) for (const [index, value] of BOUNDS.entries()) await form.locator(`[data-plan-bound='${index}']`).fill(value);
  if (fill.seed !== undefined) await form.locator("[data-plan-input='seed']").fill(fill.seed);
  const typed: string[] = [];
  for (let round = 0; round < 3; round += 1) {
    for (const [name, value] of Object.entries(fill.pins)) {
      const field = form.locator(`[data-plan-pin='${name}']`);
      if ((await field.count()) === 0 || typed.includes(name)) continue;
      seen.push(`${name}="${await field.inputValue()}"`);
      await field.fill(value);
      typed.push(name);
    }
    const planned = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname));
    const check = form.getByRole("button", { name: "Check plan", exact: true });
    await expect(check).toBeEnabled({ timeout: 10_000 });
    await check.click();
    const response = await planned;
    expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
    const body = (await response.json()) as Plan;
    if (body.compilation_status === "READY_TO_APPROVE") break;
    await expect.poll(async () => {
      for (const name of Object.keys(fill.pins)) if (!typed.includes(name) && (await form.locator(`[data-plan-pin='${name}']`).count()) > 0) return "pins";
      return "waiting";
    }, { timeout: 30_000 }).toBe("pins");
  }
  await expect(page.locator("main")).toContainText("READY_TO_APPROVE", { timeout: 30_000 });
}

/** Waits on 04 until the run cell names a run and the evidence cell reads AVAILABLE / PARTIAL (the run is terminal). */
async function waitEvidence(runId: string, seen: Set<string>): Promise<void> {
  const deadline = Date.now() + 25 * 60_000;
  for (;;) {
    const status = ((await page.locator("[data-result='run_id'] .n").textContent().catch(() => "")) ?? "").trim();
    const evidence = ((await page.locator("[data-result='evidence'] .v").textContent().catch(() => "")) ?? "").trim();
    if (status) seen.add(status);
    if (evidence) seen.add(`evidence ${evidence}`);
    if (/FAILED|CANCELLED/.test(status)) throw new Error(`run ${runId} ${status}`);
    if (/^(AVAILABLE|PARTIAL)/.test(evidence)) return;
    if (Date.now() > deadline) throw new Error(`no evidence for ${runId} in time (seen ${[...seen].join(", ")})`);
    await page.waitForTimeout(5_000);
  }
}

async function approveOnVerify(): Promise<{ runId: string; requestBody: Record<string, unknown>; receipt: any; status: number }> {
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  const request = page.waitForRequest((r) => r.method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  const requestBody = (await request).postDataJSON() as Record<string, unknown>;
  const response = await approved;
  const receipt = await response.json();
  expect(response.status(), JSON.stringify(receipt).slice(0, 300)).toBeLessThan(300);
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  return { runId: (await runCell.textContent())!.trim(), requestBody, receipt, status: response.status() };
}

/** 05 Actions › Compare with baseline: the drawer and the server's read for the same scope, compared field by field. */
async function compareOn05(sessionId: string, tag: string, assertions: string[], sources: string[]): Promise<any> {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const read = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/baseline-comparability`, { timeout: 60_000 });
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Compare with baseline" }).click();
  const response = await read;
  expect(response.status()).toBe(200);
  const body = await response.json();
  const drawer = page.getByRole("dialog", { name: "Compare with baseline" });
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  await expect(drawer).toContainText(`Compare with baseline · ${body.status}`);
  await expect(drawer.locator("[data-baseline-values]")).toContainText("values NOT_COMPUTED");
  const shown: string[] = [];
  for (const pair of body.pairs as any[]) {
    const block = drawer.locator(`[data-baseline-pair='${pair.window_key ?? "probe"}']`).first();
    await expect(block).toHaveAttribute("data-baseline-status", pair.status);
    await expect(block).toContainText(`plan ${pair.plan_comparability_status ?? "not compiled"}`);
    await expect(block).toContainText(`candidate · ${pair.candidate.node_key ?? "baseline run"} · ${pair.candidate.run_id ?? "run not linked"}`);
    await expect(block).toContainText(`baseline · ${pair.baseline.node_key ?? "baseline run"} · ${pair.baseline.run_id ?? "run not linked"}`);
    for (const fact of pair.facts as { fact: string; state: string }[]) await expect(block.locator(`[data-baseline-fact='${fact.fact}']`)).toHaveAttribute("data-fact-state", fact.state);
    if (pair.intended_differences.length > 0) await expect(block).toContainText(`declared variable · ${pair.intended_differences.join(", ")}`);
    if (pair.uncontrolled_differences.length > 0) await expect(block).toContainText(`uncontrolled · ${pair.uncontrolled_differences.join(", ")}`);
    else await expect(block).not.toContainText("uncontrolled ·");
    if (pair.missing.length > 0) await expect(block.locator("[data-baseline-missing]")).toContainText(pair.missing.join(", "));
    shown.push(((await block.textContent()) ?? "").replace(/\s+/g, " ").trim().slice(0, 400));
  }
  sources.push(`${tag}: GET sessions/${sessionId}/baseline-comparability → ${body.status}; ${(body.pairs as any[]).map((p) => `pair ${p.status} plan ${p.plan_comparability_status} candidate ${p.candidate.run_id} baseline ${p.baseline.run_id} intended [${p.intended_differences.join(", ")}] uncontrolled [${p.uncontrolled_differences.join(", ")}] facts ${p.facts.map((f: any) => `${f.fact}=${f.state}`).join(" ")} missing [${p.missing.join(", ")}]`).join(" | ")}`);
  assertions.push(`${tag}: 05 Actions › Compare with baseline → drawer "Compare with baseline · ${body.status}" = the server read field by field; shown: ${shown.join(" | ")}`);
  await drawer.getByRole("button", { name: "Close" }).click();
  return body;
}

test("QE-P13b-04-binding-runtime: the approved manifest, the plan node's requested spec and the Research run agree; the run carries exactly the person's pins", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];

  /* 02 → 03: the person writes, checks and registers the DRAFT. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P13b ${NONCE}: I will register a source and probe it.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const session1 = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = ((await (await created).json()) as { draft_id: string }).draft_id;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  const head = await save(SOURCE);
  await page.goto(`${ROOT}/refine/${session1}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const validation = await (await checked).json();
  expect(validation.outcome).toBe("PASS");
  await expect(cta).toHaveText("Review registration");
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/registrations"));
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const registration = await (await registered).json();
  alphaVersionId = registration.alpha_version_id;
  expect(alphaVersionId).toMatch(/^av_/);
  await expect(page.locator("[data-refine-card='registered']")).toContainText(alphaVersionId, { timeout: 60_000 });
  assertions.push(`02/03 by the person: session ${session1}, ${draftId} head ${head} (version ${VERSION}); Check PASS ${validation.validation_id}; Register DRAFT ${ALPHA_ID} → ${alphaVersionId} (digest ${String(validation.source_digest).slice(0, 19)}…)`);

  /* QE-T019 contract side: the declared parameters and their value sources (fixed / default / suggested / user), read from the head. */
  const contract = await getJson(`${API}/drafts/${draftId}/revisions/${head}/contract`);
  const params = (contract.parameters ?? []) as { name: string; role: string; fixed: { value: unknown } | null; default: { state: string }; suggested: unknown; user_selected: unknown }[];
  sources.push(`GET drafts/${draftId}/revisions/${head}/contract: ${params.map((p) => `${p.name} ${p.role} fixed ${p.fixed ? JSON.stringify(p.fixed.value) : "null"} default ${p.default.state} suggested ${p.suggested === null ? "null" : "set"} user ${p.user_selected === null ? "null" : "set"}`).join("; ")}; required_pins [${(contract.required_pins ?? []).join(", ")}]`);
  const fixedNames = params.filter((p) => p.role === "FIXED").map((p) => p.name);
  const rangeNames = params.filter((p) => p.role !== "FIXED").map((p) => p.name).sort();
  expect(fixedNames).toEqual(["notional"]);
  expect(rangeNames).toEqual(Object.keys(USER_PINS).sort());
  for (const p of params) expect(p.default.state).toBe("NOT_DECLARED");

  /* 03 → 04: Prepare experiment, the person's plan inputs. */
  const prepared = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/experiments"));
  await page.locator("[data-refine-card='registered'] [data-action-id='experiments.prepare']").first().click();
  const experiment = await (await prepared).json();
  const experimentId = (experiment.experiment?.experiment_id ?? experiment.experiment_id) as string;
  await page.waitForURL(new RegExp(`/verify/${session1}$`), { timeout: 60_000 });
  const seenPins: string[] = [];
  await fillAndCheck({ data: true, bounds: true, seed: "42", pins: USER_PINS }, seenPins);
  const notionalField = await page.locator("[data-plan-pin='notional']").count();
  for (const entry of seenPins) expect(entry, "a range pin starts empty on 04 (nothing suggested, no default)").toMatch(/^[a-z]+=""$/);
  const detail = await getDetail(experimentId);
  const plan = await getPlan(detail.experiment.head_plan_revision_id!);
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  expect(plan.nodes).toHaveLength(1);
  const node = plan.nodes[0]!;
  const spec = node.requested_spec;
  source = plan.spec.source;
  assertions.push(`04 plan inputs typed by the person: ${DATA.dataset_id} ${DATA.symbol} ${DATA.timeframe}, bounds ${BOUNDS.join(" / ")}, seed 42; pin fields before typing ${seenPins.join(", ")}; FIXED notional field ${notionalField ? "shown" : "not asked"} → Check plan → ${plan.plan_revision_id} READY_TO_APPROVE`);

  /* QE-T019: the requested spec carries exactly the person's pins; FIXED is not sent; nothing empty. */
  const expectedOverrides: Override[] = [{ kind: "pin", name: "fast", value: 10 }, { kind: "pin", name: "gate", value: 0.006 }, { kind: "pin", name: "slow", value: 40 }];
  expect(canon(plan.spec.pins)).toBe(canon({ fast: 10, slow: 40, gate: { decimal: "0.006" } }));
  expect(canon(spec.parameter_space_overrides)).toBe(canon(expectedOverrides));
  for (const row of spec.parameter_space_overrides as Override[]) expect(row.value === null || row.value === "" || row.value === undefined, `override ${row.name} is not empty`).toBe(false);
  expect((spec.parameter_space_overrides as Override[]).some((row) => row.name === "notional")).toBe(false);
  expect(plan.missing).toEqual([]);
  sources.push(`GET plans/${plan.plan_revision_id}: spec.pins ${canon(plan.spec.pins)}; node ${node.node_id} parameter_space_overrides ${canon(spec.parameter_space_overrides)}; requested_spec_digest ${node.requested_spec_digest}; execution_manifest_digest ${plan.execution_manifest_digest}; profile ${node.profile_id}`);
  assertions.push(`QE-T019: plan spec.pins = the three typed pins; the node's requested spec overrides = [fast 10, gate 0.006, slow 40] (no notional: FIXED stays the declaration's ${JSON.stringify(params.find((p) => p.name === "notional")?.fixed?.value)}; defaults NOT_DECLARED for all four; suggested / user_selected null: no preview on the cell, R5); no override empty`);

  /* 04 Details › binding = the plan read; the Experiment card names the source version. */
  const card = page.locator("[data-verify-card='experiment']");
  await expect(kv(card, "keeps")).toContainText(`source ${alphaVersionId} · ${DATA.dataset_id} · ${DATA.symbol} ${DATA.timeframe}`);
  const drawer = await openDetails();
  await expect(kv(drawer, "alpha")).toHaveText(alphaVersionId);
  await expect(kv(drawer, "engine")).toHaveText(spec.client.engine_release_id);
  await expect(kv(drawer, "digest")).toHaveText(plan.execution_manifest_digest!);
  await expect(kv(drawer, "spec digest")).toHaveText(node.requested_spec_digest);
  await expect(kv(drawer, "data")).toHaveText(`${DATA.dataset_id} · ${DATA.symbol} ${DATA.timeframe}`);
  await drawer.getByRole("button", { name: "Close" }).click();
  assertions.push(`04 Experiment card keeps "source ${alphaVersionId} · …"; Details › binding: alpha ${alphaVersionId}, engine ${spec.client.engine_release_id}, manifest ${plan.execution_manifest_digest}, spec digest ${node.requested_spec_digest}, data = plan GET (04 shows no alpha id and no source digest: only the version id)`);

  /* Approve & run; the approval binds the reviewed manifest. */
  const approved = await approveOnVerify();
  run1 = approved.runId;
  const approval = approved.receipt.approval;
  expect(approved.requestBody.execution_manifest_digest).toBe(plan.execution_manifest_digest);
  expect(approved.requestBody.plan_revision_id).toBe(plan.plan_revision_id);
  expect(approval.execution_manifest_digest).toBe(plan.execution_manifest_digest);
  expect(approval.plan_revision_id).toBe(plan.plan_revision_id);
  expect(approval.node_ids).toEqual([node.node_id]);
  const seen = new Set<string>();
  await waitEvidence(run1, seen);
  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(run1, { timeout: 60_000 });
  persistence.push(`page.reload() on 04 after the run: the run cell reads ${run1} from the server`);
  assertions.push(`Approve & run → POST approvals ${approved.status}: approval ${approval.approval_id} on ${approval.plan_revision_id}, manifest ${approval.execution_manifest_digest} (= the plan's = the request's), nodes [${approval.node_ids.join(", ")}]; run ${run1}; 04 states ${[...seen].join(" → ")}`);

  /* The server side of the binding: command, Research requested spec, progress, evidence. */
  const after = await getDetail(experimentId);
  const command = after.commands.find((row) => row.approval_id === approval.approval_id)!;
  expect(command.run_id).toBe(run1);
  expect(command.state).toBe("ADMITTED");
  expect(command.link_verified).toBe(true);
  const research = await getJson(`/api/v1/research/runs/${run1}/requested-spec`);
  expect(research.requested_spec_digest).toBe(node.requested_spec_digest);
  expect(canon(research.requested_spec)).toBe(canon(spec));
  expect(research.alpha_id).toBe(ALPHA_ID);
  expect(research.alpha_version_id).toBe(alphaVersionId);
  expect(research.execution_profile_id).toBe(node.profile_id);
  expect(research.execution_profile_id).toBe(plan.budget.profile_id);
  expect(canon(research.requested_spec.alpha_binding)).toBe(canon({ alpha_id: ALPHA_ID, alpha_version_id: alphaVersionId }));
  expect(research.requested_spec.random_seed).toBe(42);
  persistence.push(`GET /research/runs/${run1}/requested-spec: the stored requested spec equals the plan node's (canonical JSON), digest ${research.requested_spec_digest}`);
  const progress = await getJson(`/api/v1/research/runs/${run1}/progress`);
  const r = progress.run;
  const runtimeRows: [string, unknown, unknown][] = [
    ["engine_release_id", r.engine_release_id, spec.client.engine_release_id],
    ["config_digest", r.config_digest, spec.client.config_digest],
    ["execution_route", r.execution_route, spec.execution_route],
    ["execution_profile_id", r.execution_profile_id, node.profile_id],
    ["protocol", r.protocol, spec.protocol],
    ["mode", r.mode, spec.optimization_mode],
    ["schedule", r.schedule, spec.optimization_schedule],
    ["requested_spec_digest", r.requested_spec_digest, node.requested_spec_digest],
    ["instrument.symbol", r.instrument?.symbol, DATA.symbol],
    ["instrument.timeframe", r.instrument?.timeframe, DATA.timeframe],
    ["alpha.alpha_id", r.alpha?.alpha_id, ALPHA_ID],
    ["alpha.alpha_version_id", r.alpha?.alpha_version_id, alphaVersionId],
  ];
  for (const [field, actual, expected] of runtimeRows) expect(actual, `progress.run.${field}`).toBe(expected);
  expect(progress.current?.effective_status).toBe("COMPLETED");
  const attempts = (progress.attempts ?? []) as { ordinal: number; state: string }[];
  expect(attempts.some((attempt) => attempt.state === "SUCCEEDED")).toBe(true);
  const evidence = await getJson(`/api/v1/quantbt/runs/${run1}/evidence`);
  const declaration = evidence.run_declaration;
  expect(declaration.requested_spec_digest).toBe(node.requested_spec_digest);
  expect(canon(declaration.alpha_binding)).toBe(canon({ alpha_id: ALPHA_ID, alpha_version_id: alphaVersionId }));
  expect(canon(declaration.requested_overrides)).toBe(canon(expectedOverrides));
  const engineVersions = deepFind(evidence, "engine_version");
  const datasetIds = deepFind(evidence, "dataset_id");
  const symbols = deepFind(evidence, "symbol");
  const timeframes = deepFind(evidence, "timeframe");
  const specDigests = deepFind(evidence, "requested_spec_digest");
  const installed = cellIdentity().engine_release?.["quantbt-engine"] ?? null;
  expect(engineVersions.length).toBeGreaterThan(0);
  for (const row of engineVersions) expect(row.value, row.path).toBe(installed);
  expect(datasetIds.length).toBeGreaterThan(0);
  for (const row of datasetIds) expect(row.value, row.path).toBe(DATA.dataset_id);
  for (const row of symbols) expect(row.value, row.path).toBe(DATA.symbol);
  for (const row of timeframes) expect(row.value, row.path).toBe(DATA.timeframe);
  for (const row of specDigests) expect(row.value, row.path).toBe(node.requested_spec_digest);
  const releaseLabel = String(spec.client.engine_release_id);
  sources.push(`GET experiments/${experimentId}: command ${command.command_id} ${command.state} run ${command.run_id} link_verified ${command.link_verified}`);
  sources.push(`GET /research/runs/${run1}/requested-spec: digest ${research.requested_spec_digest}, alpha ${research.alpha_id} / ${research.alpha_version_id}, profile ${research.execution_profile_id}, client ${canon(research.requested_spec.client)}, route ${research.requested_spec.execution_route}, protocol ${research.requested_spec.protocol} · ${research.requested_spec.optimization_mode} · ${research.requested_spec.optimization_schedule} · trials ${research.requested_spec.optuna_trials}`);
  sources.push(`GET /research/runs/${run1}/progress: ${runtimeRows.map(([field, actual]) => `${field}=${String(actual)}`).join(", ")}; effective_status ${progress.current?.effective_status}; attempts ${attempts.map((a) => `${a.ordinal} ${a.state}`).join(", ")}`);
  sources.push(`GET /quantbt/runs/${run1}/evidence: run_declaration digest ${declaration.requested_spec_digest}, alpha_binding ${canon(declaration.alpha_binding)}, requested_overrides ${canon(declaration.requested_overrides)}; engine_version at ${engineVersions.map((row) => `${row.path}=${String(row.value)}`).join(", ")}; dataset_id at ${datasetIds.map((row) => row.path).join(", ")}; dataset_binding_digest ${String(deepFind(evidence, "dataset_binding_digest")[0]?.value ?? "not published")}`);
  sources.push(`cell identity (cell.sh identity): quantbt-engine ${installed}`);
  assertions.push(`QE-T011: approval manifest ${approval.execution_manifest_digest} = plan ${plan.plan_revision_id} manifest; node requested_spec_digest ${node.requested_spec_digest} = Research requested-spec digest = progress digest = evidence run_declaration digest${specDigests.length > 1 ? ` (and ${specDigests.length} digest fields in the evidence)` : ""}; the stored requested spec equals the node's field by field (canonical JSON); source refs alpha ${ALPHA_ID} / ${alphaVersionId} agree on 04 (version id), the run (requested spec, progress) and the evidence (run_declaration.alpha_binding)`);
  assertions.push(`QE-T006 / QE-T010: runtime field by field — engine release ${releaseLabel} (plan node client = progress), config digest ${String(spec.client.config_digest).slice(0, 16)}… (= progress), route ${spec.execution_route}, profile ${node.profile_id} (= plan budget = Research), protocol ${spec.protocol} · ${spec.optimization_mode} · ${spec.optimization_schedule}, data ${DATA.dataset_id} ${DATA.symbol} ${DATA.timeframe} (= progress instrument = evidence); the evidence reports engine_version ${installed} = the cell's installed quantbt-engine (the release id ${releaseLabel} is a label, its mapping to the version is Research's); the worker ran attempt(s) ${attempts.map((a) => `${a.ordinal} ${a.state}`).join(", ")} → COMPLETED`);

  writeReceipt({
    test_id: "QE-P13b-04-binding-runtime",
    mapped_requirement_ids: ["QE-T011", "QE-T006", "QE-T010", "QE-T019"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [run1],
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "04 shows the source version id but not the alpha id or the source digest (those are compared on the server reads); the engine release is compared as Research publishes it (release id on the run, engine_version in the evidence), the release-id → version mapping is not read; suggested / user_selected pins cannot exist without previews (R5)",
  });
});

test("QE-P13b-research-split-search-freeze: the Research Split / Search / Freeze screens of the run open and say what the run really did", async () => {
  test.skip(run1 === "", "test 1 made no run");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  const specRead = await getJson(`/api/v1/research/runs/${run1}/requested-spec`);
  const spec = specRead.requested_spec;
  const profile = String(specRead.execution_profile_id);
  const evidence = await getJson(`/api/v1/quantbt/runs/${run1}/evidence`);
  const engine = String(deepFind(evidence, "engine_version")[0]?.value ?? "");

  const screens: [string, string][] = [["split", "Split"], ["search", "Search & Selection"], ["freeze", "Freeze"]];
  for (const [suffix, title] of screens) {
   try {
    const read = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/v1/quantbt/runs/${run1}/${suffix}`, { timeout: 60_000 });
    let how = "by URL";
    const next = page.getByRole("link", { name: suffix === "search" ? /S2 Search/ : /S3 Freeze/ }).first();
    if (suffix !== "split" && (await next.count()) > 0) {
      await next.click();
      how = "by the person's click on the previous stage's next link";
    } else {
      await page.goto(`/research/quantbt/runs/${run1}/${suffix}`);
    }
    await page.waitForURL(new RegExp(`/runs/${run1}/${suffix}([?#].*)?$`), { timeout: 60_000, waitUntil: "commit" });
    const response = await read;
    expect.soft(response.status()).toBe(200);
    const body = await response.json();
    const main = page.locator("main");
    await expect.soft(main).toContainText(title, { timeout: 60_000 });
    await expect.soft(main).toContainText(profile);
    if (suffix !== "freeze") await expect.soft(main).toContainText(`engine ${engine}`);
    if (suffix === "split") {
      await expect.soft(main).toContainText("fixed profile no search");
      await expect.soft(main).toContainText(alphaVersionId);
      for (const name of ["fast", "slow", "gate"]) await expect.soft(main).toContainText(name);
    }
    if (suffix === "search") {
      await expect.soft(main).toContainText(new RegExp(`mode\\s*${String(spec.optimization_mode).replaceAll("_", " ")}`));
      await expect.soft(main).toContainText(new RegExp(`schedule\\s*${spec.optimization_schedule}`));
      await expect.soft(main).toContainText("declared not executed");
      await expect.soft(main).toContainText("fixed parameter profile");
    }
    if (suffix === "freeze") {
      await expect.soft(main).toContainText(`${spec.windows.is.start.slice(0, 10)} 00:00 UTC`);
      await expect.soft(main).toContainText(`${spec.windows.holdout.end_exclusive.slice(0, 10)} 00:00 UTC`);
      await expect.soft(main).toContainText("fixed profile no selection artifact");
    }
    sources.push(`page URL ${new URL(page.url()).pathname}${new URL(page.url()).search}`);
    const text = ((await main.textContent()) ?? "").replace(/\s+/g, " ").trim();
    await page.reload();
    await expect.soft(page.locator("main")).toContainText(title, { timeout: 60_000 });
    persistence.push(`page.reload() on /runs/${run1}/${suffix}: the screen reads the run again`);
    sources.push(`GET /quantbt/runs/${run1}/${suffix} 200 (keys ${Object.keys(body).slice(0, 12).join(", ")})`);
    assertions.push(`${title}: opened ${how}; shows "${text.slice(0, 260)}"`);
   } catch (error) {
    /* Soft: a failure here is recorded (receipt FAIL) without stopping the serial tests behind this one. */
    expect.soft(`${suffix}: ${String(error).slice(0, 300)} (at ${page.url()})`).toBe(`${suffix}: no error`);
   }
  }
  sources.push(`GET /research/runs/${run1}/requested-spec: profile ${profile}, protocol ${spec.protocol} · ${spec.optimization_mode} · ${spec.optimization_schedule} · trials ${spec.optuna_trials}; windows ${spec.windows.is.start} → ${spec.windows.holdout.end_exclusive}; evidence engine_version ${engine}`);
  assertions.push(`mode claims: the screens say mode ${spec.optimization_mode} / schedule ${spec.optimization_schedule} "declared not executed", fixed parameter profile (optuna_trials ${spec.optuna_trials}), never a search that ran`);

  writeReceipt({
    test_id: "QE-P13b-research-split-search-freeze",
    mapped_requirement_ids: ["QE-T012"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [run1],
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "an AI Native run is the fixed profile p17 (1 trial): the Search screen reads the declared optimizer as not executed; an admitted multi-trial search is not offered by the AI Native contract (modes 4 / 5 refused, J07); the first screen is opened by URL (no link from 04 / 05 to Split was found)",
  });
});

test("QE-P13b-05-baseline-confounded: a declared variable and a confounder are split by 05 Compare with baseline", async () => {
  test.skip(run1 === "" || source === null, "test 1 made no run");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  await page.goto(`${ROOT}/start`);
  await send(`QE-P13b ${NONCE}: compare a probe with my earlier run.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  session2 = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test): a probe with run 1 as baseline; `fast` and the seed are left for the person. */
  const made = await context.request.post(`${API}/experiments`, { headers: await headers(), data: { session_id: session2, question: "QE-P13b baseline with a confounder",
    spec: { source, data: DATA, windows: WINDOWS, random_seed: null, baseline_run_id: run1, pins: { slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p13b-xa-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const experimentA = (await made.json()).experiment.experiment_id as string;
  await pinExperiment(session2, experimentA);
  assertions.push(`setup (API, not under test): experiment ${experimentA} in ${session2}: source ${alphaVersionId}, run 1's data and windows, pins slow 40 / gate 0.006, baseline ${run1}; fast and seed left empty`);

  await page.goto(`${ROOT}/verify/${session2}`);
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  const seenPins: string[] = [];
  await fillAndCheck({ seed: "43", pins: { fast: "12" } }, seenPins);
  const plan = await getPlan((await getDetail(experimentA)).experiment.head_plan_revision_id!);
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  expect(plan.comparability?.status).toBe("CONFOUNDED");
  expect(plan.comparability?.baseline_run_id).toBe(run1);
  expect(plan.comparability?.intended_differences).toEqual(["parameter_space_overrides.fast"]);
  expect(plan.comparability?.uncontrolled_differences).toEqual(["random_seed"]);
  await expect(page.locator("[data-verify-card='experiment']")).toContainText(`compare with ${run1}`);
  sources.push(`GET plans/${plan.plan_revision_id}: comparability ${plan.comparability?.status} vs ${plan.comparability?.baseline_run_id}: intended [${plan.comparability?.intended_differences.join(", ")}], uncontrolled [${plan.comparability?.uncontrolled_differences.join(", ")}], same [${plan.comparability?.same_axes.join(", ")}]`);
  assertions.push(`04: the person typed fast 12 (field before: ${seenPins.join(", ")}) and seed 43 (run 1: 42) → Check plan → READY ${plan.plan_revision_id}; the compiler compared with ${run1}'s published requested spec: ${plan.comparability?.status}, intended [parameter_space_overrides.fast], uncontrolled [random_seed]; the Experiment card says "compare with ${run1}" (04 itself shows no comparability status for a probe)`);

  await page.goto(`${ROOT}/read-results/${session2}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const body = await compareOn05(session2, "confounded", assertions, sources);
  expect(body.status).toBe("NOT_COMPARABLE");
  const pair = body.pairs[0];
  expect(pair.plan_comparability_status).toBe("CONFOUNDED");
  expect(pair.intended_differences).toEqual(["parameter_space_overrides.fast"]);
  expect(pair.uncontrolled_differences).toEqual(["random_seed"]);
  expect(pair.baseline.run_id).toBe(run1);
  await page.reload();
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const again = await compareOn05(session2, "confounded after reload", assertions, sources);
  expect(again.status).toBe(body.status);
  persistence.push(`page.reload() on 05: Compare with baseline reads ${again.status} again from the server (plan comparability persisted)`);

  writeReceipt({
    test_id: "QE-P13b-05-baseline-confounded",
    mapped_requirement_ids: ["QE-T064", "QF-05-11"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [run1],
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "the confounded candidate is a compiled plan (not run: a confounded probe would spend the allowance for nothing); its baseline is the real run 1, read through Research's requested spec by the compiler; A2's 'raw best vs selected' half does not exist for a 1-trial p17 run",
  });
});

test("QE-P13b-04-same-key-conflict: the person's approval replayed with the same key is one effect; the same key with another body is a typed 409", async () => {
  test.skip(run1 === "" || source === null || session2 === "", "earlier tests did not run");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];

  /* Setup (API, not under test): a second probe in the same session, the same inputs left for the person. */
  const made = await context.request.post(`${API}/experiments`, { headers: await headers(), data: { session_id: session2, question: "QE-P13b baseline, one pin differs",
    spec: { source, data: DATA, windows: WINDOWS, random_seed: null, baseline_run_id: run1, pins: { slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `p13b-xb-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const experimentB = (await made.json()).experiment.experiment_id as string;
  await pinExperiment(session2, experimentB);
  assertions.push(`setup (API, not under test): experiment ${experimentB} in ${session2} (same source / data / windows / baseline ${run1}); fast and seed left empty`);

  await page.goto(`${ROOT}/verify/${session2}`);
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  await fillAndCheck({ seed: "42", pins: { fast: "12" } }, []);
  const plan = await getPlan((await getDetail(experimentB)).experiment.head_plan_revision_id!);
  expect(plan.comparability?.status).toBe("COMPARABLE_FOR_QUESTION");
  expect(plan.comparability?.intended_differences).toEqual(["parameter_space_overrides.fast"]);
  expect(plan.comparability?.uncontrolled_differences).toEqual([]);
  assertions.push(`04: the person typed fast 12 and seed 42 → Check plan → READY ${plan.plan_revision_id}; comparability ${plan.comparability?.status} (intended [parameter_space_overrides.fast], uncontrolled none)`);

  const approved = await approveOnVerify();
  run2 = approved.runId;
  const first = approved.receipt;
  expect(approved.status).toBe(202);
  expect(first.replayed).toBe(false);
  assertions.push(`Approve & run (the person) → POST approvals 202: approval ${first.approval.approval_id}, command ${first.command.command_id}, key ${String(approved.requestBody.idempotency_key)}; run ${run2}`);

  /* Fault probe (API from the browser context): the person's request replayed, then the same key with a changed body. */
  const url = `${API}/experiments/${experimentB}/approvals`;
  const replay = await context.request.post(url, { headers: await headers(), data: approved.requestBody });
  const replayBody = await replay.json();
  expect(replay.status(), JSON.stringify(replayBody).slice(0, 300)).toBe(200);
  expect(replayBody.replayed).toBe(true);
  expect(replayBody.approval.approval_id).toBe(first.approval.approval_id);
  expect(replayBody.command.command_id).toBe(first.command.command_id);
  const changed = { ...approved.requestBody, requested_valid_until_utc_ms: first.approval.issued_at_utc_ms + 60_000 };
  const conflict = await context.request.post(url, { headers: await headers(), data: changed });
  const conflictBody = await conflict.json();
  expect(conflict.status(), JSON.stringify(conflictBody).slice(0, 300)).toBe(409);
  expect(conflictBody.error?.code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
  sources.push(`fault probe: POST approvals same key + same body → ${replay.status()} replayed ${replayBody.replayed}, approval ${replayBody.approval.approval_id}, command ${replayBody.command.command_id}`);
  sources.push(`fault probe: POST approvals same key + requested_valid_until_utc_ms added → ${conflict.status()} ${conflictBody.error?.code} "${String(conflictBody.error?.message ?? "").slice(0, 90)}"`);
  assertions.push(`fault probe (API, browser context): the person's approval request replayed → 200 replayed true, the same approval ${replayBody.approval.approval_id} and command; the same key with a changed body → 409 ${conflictBody.error?.code}`);

  /* Server counts: one approval, one command, one run of this plan; the Run Library lists run 2 once. */
  const detail = await getDetail(experimentB);
  expect(detail.approvals).toHaveLength(1);
  expect(detail.commands).toHaveLength(1);
  expect(detail.commands[0]!.run_id).toBe(run2);
  const library = await getJson(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(ALPHA_ID)}&limit=50`);
  const ids = ((library.items ?? []) as { run_id: string }[]).map((item) => item.run_id);
  expect(ids.filter((id) => id === run2)).toHaveLength(1);
  expect([...new Set(ids)].sort()).toEqual([run1, run2].sort());
  const seen = new Set<string>();
  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(run2, { timeout: 60_000 });
  await waitEvidence(run2, seen);
  persistence.push(`GET experiments/${experimentB}: approvals ${detail.approvals.length}, commands ${detail.commands.length} (run ${detail.commands[0]!.run_id}); Run Library for ${ALPHA_ID}: [${ids.join(", ")}]`);
  persistence.push(`page.reload() on 04 after the probes: the run cell still reads ${run2} (the first effect), evidence ${[...seen].filter((s) => s.startsWith("evidence")).join(", ")}`);
  sources.push(`GET experiments/${experimentB} (approvals, commands); GET /quantbt/runs?alpha=${ALPHA_ID} (Run Library)`);
  assertions.push(`after both probes: 1 approval, 1 command, run ${run2} listed once in the Run Library (with run 1, no third run); 04 after reload reads ${run2}; states ${[...seen].join(" → ")}`);

  writeReceipt({
    test_id: "QE-P13b-04-same-key-conflict",
    mapped_requirement_ids: ["QE-T030"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [run2],
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "the replay and the conflicting body are a labelled API fault probe from the browser context (the screen never sends one key twice); the D lane is the cell's server reads (approvals / commands / Run Library), not a SQL read",
  });
});

test("QE-P13b-05-baseline-intended: two real runs that differ in one pin; 05 Compare with baseline names only the declared variable", async () => {
  test.skip(run2 === "", "test 4 made no run");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  await page.goto(`${ROOT}/read-results/${session2}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  /* The evidence tool reads only the pinned run (one RUN pin at a time): the person pins each run from Choose run, then asks the
     scripted agent to read its evidence (the reads the comparability facts are built from). Run 2 is pinned last. */
  for (const runId of [run1, run2]) {
    const pin = page.getByRole("button", { name: `Pin run ${runId}` });
    await expect(pin).toBeVisible({ timeout: 60_000 });
    const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${session2}/context`));
    await pin.click();
    expect((await pinned).status()).toBeLessThan(300);
    await expect(page.locator("[data-choose-run]")).toContainText(`pinned: ${runId}`, { timeout: 30_000 });
    await send(`scenario:read_evidence run=${runId}`);
    await expect(page.locator("body")).toContainText(`Evidence of ${runId}`, { timeout: 180_000 });
    const said = [...(((await page.locator("body").textContent()) ?? "").matchAll(new RegExp(`Evidence of ${runId}: [^.]*\\.`, "g")))].at(-1)?.[0] ?? "";
    expect(said, "the evidence read is not refused").not.toMatch(/DENIED|REFUSED|FAILED/);
    assertions.push(`05: Pin run ${runId} (PATCH context) → scenario:read_evidence → agent: "${said.slice(0, 160)}"`);
  }
  const body = await compareOn05(session2, "intended", assertions, sources);
  expect(body.status).not.toBe("NOT_COMPARABLE");
  expect(body.status).not.toBe("NO_BASELINE");
  const pair = body.pairs[0];
  expect(pair.plan_comparability_status).toBe("COMPARABLE_FOR_QUESTION");
  expect(pair.intended_differences).toEqual(["parameter_space_overrides.fast"]);
  expect(pair.uncontrolled_differences).toEqual([]);
  expect(pair.candidate.run_id).toBe(run2);
  expect(pair.baseline.run_id).toBe(run1);
  expect(pair.differing).toEqual([]);
  const spec1 = (await getJson(`/api/v1/research/runs/${run1}/requested-spec`)).requested_spec;
  const spec2 = (await getJson(`/api/v1/research/runs/${run2}/requested-spec`)).requested_spec;
  const differ = Object.keys({ ...spec1, ...spec2 }).filter((key) => canon(spec1[key]) !== canon(spec2[key])).sort();
  expect(differ).toEqual(["parameter_space_overrides"]);
  const o1 = canon((spec1.parameter_space_overrides as Override[]).find((row) => row.name === "fast"));
  const o2 = canon((spec2.parameter_space_overrides as Override[]).find((row) => row.name === "fast"));
  expect(o1).not.toBe(o2);
  sources.push(`GET /research/runs/{run1,run2}/requested-spec: top-level fields that differ [${differ.join(", ")}]; fast ${o1} vs ${o2}`);
  assertions.push(`the two stored requested specs differ only in parameter_space_overrides (fast ${o1} → ${o2}); the read splits it as the declared variable, uncontrolled none, status ${body.status}${body.status === "INSUFFICIENT_BINDING" ? ` (missing: ${pair.missing.join(", ")})` : ""}`);
  await page.reload();
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible();
  const again = await compareOn05(session2, "intended after reload", assertions, sources);
  expect(again.status).toBe(body.status);
  persistence.push(`page.reload() on 05: Compare with baseline reads ${again.status} again (plan comparability and the persisted evidence reads)`);

  writeReceipt({
    test_id: "QE-P13b-05-baseline-intended",
    mapped_requirement_ids: ["QE-T064", "QF-05-11"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [run2, run1],
    persistence_assertion_refs: persistence,
    expected_source_refs: sources,
    limitation: "the evidence reads behind the LANE fact come from the scripted adapter's research.read_evidence calls (TEST_ADAPTER through the real gateway); A2's 'raw best vs selected' does not exist for a 1-trial p17 run",
  });
});
