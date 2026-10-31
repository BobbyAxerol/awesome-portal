/**
 * The composer Actions rows of 01, 02 and 04 that only route or steer once a session has a run, a draft and an approved batch (S12-P20). Lane BROWSER_QUANTBT_REAL: the batch's
 * first node runs (the setup's approval dispatches it); the rows under test open screens, except Steer.
 *
 *  QF-01-13 · 01 Actions: Compare with baseline, Keep this, Run this batch, Save lesson, Send to full verification. In a bare session each is disabled with its reason; on the
 *             set-up session each opens its target on the session, New Run bound to the plan's registered version.
 *  QF-02-30 · 02 Actions: Compare with baseline, Keep this, Run this batch, Send to full verification, the same two states; `Indicators` and `Snapshot` are gone from the chart toolbar.
 *             Send to full verification on a first version: a template draft the person Registers on 03 with an alpha id, so GET drafts/{id} has alpha_id null; New Run opens bound to the
 *             registration's alpha and version, nothing submitted.
 *  QF-04-24 · 04 Ask follow-up: focus in the composer, nothing sent; the words the person then sends are stored.
 *  QF-04-22 · 04 Actions: Quick QuantBT probe is gone, Find counterexamples says the server's reason, Send to full verification opens New Run bound; Activity › Steer on the batch
 *             is experiments.steer: a new plan revision read back from the server, also after a reload.
 *
 * Setup through the API (not under test): a session, a version already on the cell (QE-P20A-seed or another spec's, no new admission), its 2-node batch plan, the approval, the pins. A
 * positive Find counterexamples needs a finished episode analysis, which needs bars (R5).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const W1 = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-06-01T00:00:00Z" }, oos: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, holdout: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.002" } };
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const AXES = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "src", "features", "ai-native", "state", "axes.ts"), "utf8");
const VERSION = `1.61.${Number.parseInt(NONCE, 36) % 100000}`;
const FIRST_ALPHA = `qe-p20a-first-${NONCE}`;
const FIRST_BYTES = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P20A first ${NONCE} · minimal valid imported alpha`);
const CONSENT = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false };

test.setTimeout(25 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Row = { action_id: string; enabled: boolean; reason_code: string | null; target_ref: string | null };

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

const pathOf = (url: string) => new URL(url).pathname;
const snapshotRow = async (context: BrowserContext, sessionId: string, actionId: string) => ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as Row[]).find((row) => row.action_id === actionId) ?? null;

async function reasonOf(page: Page, control: Locator): Promise<string> {
  const id = await control.getAttribute("aria-describedby");
  expect(id, "a disabled row names its reason").toBeTruthy();
  return ((await page.locator(`[id="${id}"]`).textContent()) ?? "").trim();
}

/** The screen's words for a server reason code (`state/axes.ts`, the map the disabled rows read). */
function reasonWordsOf(code: string): string {
  const words = new RegExp(`\\b${code}: "([^"]+)"`).exec(AXES)?.[1];
  expect(words, `${code} has words in state/axes.ts`).toBeTruthy();
  return words!;
}

async function openActions(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const list = page.getByRole("group", { name: "Actions list" });
  await expect(list).toBeVisible();
  return list;
}

async function newRunBound(page: Page, alphaId: string, versionId: string) {
  await page.waitForURL((url) => url.pathname === "/research/quantbt/runs/new", { timeout: 30_000 });
  const query = new URL(page.url()).searchParams;
  expect(query.get("alpha")).toBe(alphaId);
  expect(query.get("av")).toBe(versionId);
  await expect(page.locator("[data-screen='new-run']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Alpha", { exact: true })).toHaveValue(alphaId, { timeout: 60_000 });
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(versionId, { timeout: 60_000 });
}

const noRunSubmitted = (entries: { method: string; path: string }[]) => entries.filter((entry) => entry.method === "POST" && /\/(research|quantbt)\/runs(\/|$)/.test(entry.path));

interface Setup { sessionId: string; experimentId: string; plan: { plan_revision_id: string; seq: number; execution_manifest_digest: string }; draftId: string; alphaId: string; versionId: string; runId: string; lines: string[]; runs: string[]; }
let shared: Setup | null = null;

/* Setup (API, not under test). */
async function setup(context: BrowserContext): Promise<Setup> {
  if (shared) return shared;
  const lines: string[] = [];
  const created = await postJson(context, "/sessions", { title: `QE-P20A ${NONCE} rows`, mode: "ASK", idempotency_key: `p20a-rows-${NONCE}` });
  const sessionId = created.session.session_id as string;
  const sources = await getJson<{ drafts: { entries: { draft_id: string; registration: { state: string; alpha_version_id?: string } }[] }; registered: { entries: { alpha_id: string; alpha_version_id: string; source_digest: string; run_admission?: { may_create_run: boolean } }[] } }>(context, `${API}/authoring/sources`);
  const candidates = sources.registered.entries.filter((entry) => /^qe-(?!p20b)/.test(entry.alpha_id) && entry.run_admission?.may_create_run && sources.drafts.entries.some((draft) => draft.registration.alpha_version_id === entry.alpha_version_id));
  let version: (typeof candidates)[number] | undefined;
  let runs: { run_id: string }[] = [];
  for (const candidate of candidates) {
    runs = (await getJson<{ items: { run_id: string }[] }>(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${encodeURIComponent(candidate.alpha_id)}&status=COMPLETED&limit=50`)).items;
    if (runs.length > 0) { version = candidate; break; }
  }
  expect(version, "a registered version with its draft in the sources list and a completed run").toBeTruthy();
  const draft = sources.drafts.entries.find((row) => row.registration.alpha_version_id === version!.alpha_version_id)!;
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: version!.alpha_id, alpha_version_id: version!.alpha_version_id, digest: version!.source_digest.startsWith("sha256:") ? version!.source_digest : `sha256:${version!.source_digest}` };
  const experiment = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-P20A ${NONCE}: does fast 8 beat fast 10?`, idempotency_key: `p20a-x-${NONCE}` });
  const experimentId = experiment.experiment.experiment_id as string;
  const plan = await postJson(context, `/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: experiment.experiment.head_plan_revision_id ?? null,
    spec: { kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 7, window_sets: [{ window_key: "w1", windows: W1 }], baseline_config_key: "a",
      configs: [{ config_key: "a", source, pins: PINS, label: "fast 10" }, { config_key: "b", source, pins: { ...PINS, fast: 8 }, label: "fast 8" }], reuse: [], dispatch_order: null, derive_from: null },
    idempotency_key: `p20a-plan-${NONCE}` });
  expect(plan.compilation_status, JSON.stringify(plan).slice(0, 400)).toBe("READY_TO_APPROVE");
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision,
    pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "ALPHA", ref: version!.alpha_id }, { ref_kind: "DRAFT", ref: draft.draft_id }, { ref_kind: "RUN", ref: runs[0]!.run_id }] satisfies Ref[] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await postJson(context, `/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest,
    node_ids: plan.nodes.map((node: { node_id: string }) => node.node_id), consent: CONSENT, idempotency_key: `p20a-approve-${NONCE}` });
  await expect.poll(async () => (await snapshotRow(context, sessionId, "experiments.dispatch_remaining"))?.enabled, { timeout: 20 * 60_000, intervals: [5_000] }).toBe(true);
  lines.push(`setup (API, not under test): session ${sessionId}; version ${version!.alpha_version_id} of ${version!.alpha_id} already on the cell (picked from GET authoring/sources); 2-node batch ${experimentId} ${plan.plan_revision_id} approved, first node dispatched by the approval; pins EXPERIMENT, ALPHA, DRAFT ${draft.draft_id}, RUN ${runs[0]!.run_id}; the snapshot row experiments.dispatch_remaining is enabled`);
  const detail = await getJson(context, `${API}/experiments/${experimentId}`);
  shared = { sessionId, experimentId, plan, draftId: draft.draft_id, alphaId: version!.alpha_id, versionId: version!.alpha_version_id, runId: runs[0]!.run_id, lines, runs: [...new Set(JSON.stringify(detail).match(/rrun_[0-9a-f]{32}/g) ?? [])] };
  return shared;
}

test("QE-P20A-start-actions: the five routed Actions rows of 01 are disabled with their reason in a bare session and open their target on a session that has the facts", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const s = await setup(context);
  assertions.push(...s.lines);

  /* A bare session. */
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20A ${NONCE}: a bare session.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const bare = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${bare}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await page.reload();
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  const batchRow = await snapshotRow(context, bare, "experiments.dispatch_remaining");
  expect(batchRow?.enabled, "no experiment in a bare session").toBe(false);
  const list = await openActions(page);
  const expected: [string, RegExp][] = [["Compare with baseline", /no run to compare · pin a run first/], ["Keep this, try another direction", /nothing to keep yet · no draft or version on this session/], ["Run this batch", /Run this batch · no experiment yet · pick a registered version or Prepare experiment on 03/], ["Save lesson", /no alpha pinned · a record belongs to an alpha profile/], ["Send to full verification", /registered/]];
  for (const [label, reason] of expected) {
    const row = list.getByRole("button", { name: label });
    await expect(row).toBeDisabled();
    const said = await reasonOf(page, row);
    expect(said).toMatch(reason);
    assertions.push(`bare session ${bare}: ${label} disabled, "${said}"`);
  }

  /* The session with the facts. */
  const rows: [string, RegExp, string][] = [
    ["Compare with baseline", new RegExp(`/read-results/${s.sessionId}$`), "05 Read Results"],
    ["Keep this, try another direction", new RegExp(`/next/${s.sessionId}$`), "06 Next Version"],
    ["Run this batch", new RegExp(`/verify/${s.sessionId}$`), "04 Verify with QuantBT"],
    ["Save lesson", new RegExp(`/read-results/${s.sessionId}$`), "05 Read Results"],
  ];
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  for (const [label, url, screen] of rows) {
    await page.goto(`${ROOT}/s/${s.sessionId}`);
    await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
    const actions = await openActions(page);
    const row = actions.getByRole("button", { name: label });
    await expect(row).toBeEnabled({ timeout: 30_000 });
    await row.click();
    await page.waitForURL(url, { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`${s.sessionId}: ${label} → ${screen} on the session`);
  }
  await page.goto(`${ROOT}/s/${s.sessionId}`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  const axis = (await getJson(context, `${API}/sessions/${s.sessionId}/snapshot`)).axes.plan as { registered_source: { alpha_id: string; alpha_version_id: string } | null };
  expect(axis.registered_source).toMatchObject({ alpha_id: s.alphaId, alpha_version_id: s.versionId });
  const actions = await openActions(page);
  const send = actions.getByRole("button", { name: "Send to full verification" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await newRunBound(page, s.alphaId, s.versionId);
  await page.reload();
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(s.versionId, { timeout: 60_000 });
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the rows only navigate").toBe(writesBefore);
  assertions.push(`${s.sessionId}: Send to full verification → New Run ?alpha=${s.alphaId}&av=${s.versionId} (GET snapshot axes.plan.registered_source), the form's Alpha and Alpha version selected to those, also after a reload; no write sent by the five rows, nothing submitted`);

  writeReceipt({ test_id: "QE-P20A-start-actions", mapped_requirement_ids: ["QF-01-13"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: s.runs,
    persistence_assertion_refs: ["page.reload() on New Run: the binding is in the address and the form reads it again", "each row was clicked from a fresh load of the session: its enabled state comes from GET snapshot"],
    expected_source_refs: ["GET sessions/{id}/snapshot (axes.plan.registered_source, available_actions, pinned_refs)"],
    limitation: "session facts through the API (setup); the rows open the screen where the action runs, the action there is other rows' evidence; navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});

test("QE-P20A-write-actions: the routed Actions rows of 02 say their reason in a bare session and open their target with the facts; Indicators and Snapshot are gone from the chart toolbar", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const s = await setup(context);
  assertions.push(...s.lines);

  const created = await postJson(context, "/sessions", { title: `QE-P20A ${NONCE} bare 02`, mode: "ASK", idempotency_key: `p20a-bare-${NONCE}` });
  const bare = created.session.session_id as string;
  assertions.push(`setup (API, not under test): bare session ${bare}`);
  await page.goto(`${ROOT}/write/${bare}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  const toolbar = page.locator("[data-chart-toolbar]");
  await expect(toolbar).toHaveCount(1);
  await expect(toolbar.getByRole("button", { name: "Indicators" })).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: "Snapshot" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Snapshot" })).toHaveCount(0);
  assertions.push("the chart toolbar is drawn, with no Indicators and no Snapshot button; no Snapshot anywhere on 02");
  const bareBatch = await snapshotRow(context, bare, "experiments.dispatch_remaining");
  expect(bareBatch?.enabled, "the server closes the row in a bare session").toBe(false);
  expect(bareBatch?.reason_code).toBe("AI_NATIVE_REASON_NO_EXPERIMENT");
  const openBatch = await snapshotRow(context, s.sessionId, "experiments.dispatch_remaining");
  expect(openBatch?.enabled, "the server opens the row on the set-up session").toBe(true);
  assertions.push(`GET snapshot experiments.dispatch_remaining: bare session disabled ${bareBatch!.reason_code}; set-up session enabled`);
  const list = await openActions(page);
  for (const [label, reason] of [["Compare with baseline", /no run to compare · pin a run first/], ["Keep this, try another direction", /nothing to keep yet/], ["Run this batch", /Run this batch · no experiment yet · pick a registered version or Prepare experiment on 03/], ["Send to full verification", /needs a registered version · register the draft on 03 first/]] as const) {
    const row = list.getByRole("button", { name: label });
    await expect(row).toBeDisabled();
    const said = await reasonOf(page, row);
    expect(said).toMatch(reason);
    assertions.push(`bare session: ${label} disabled, "${said}"`);
  }

  const writesRoutes = network.entries.filter((entry) => entry.method !== "GET").length;
  for (const [label, url, screen] of [
    ["Compare with baseline", new RegExp(`/read-results/${s.sessionId}$`), "05 Read Results"],
    ["Keep this, try another direction", new RegExp(`/next/${s.sessionId}$`), "06 Next Version"],
    ["Run this batch", new RegExp(`/verify/${s.sessionId}$`), "04 Verify with QuantBT"],
  ] as const) {
    await page.goto(`${ROOT}/write/${s.sessionId}`);
    await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
    const actions = await openActions(page);
    const row = actions.getByRole("button", { name: label });
    await expect(row).toBeEnabled({ timeout: 30_000 });
    await row.click();
    await page.waitForURL(url, { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`${s.sessionId}: ${label} → ${screen} on the session`);
  }
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the rows only navigate").toBe(writesRoutes);

  /* A first version: the person writes a template draft and Registers it on 03 with an alpha id; the draft row keeps alpha_id null. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20A ${NONCE}: a first version.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const firstSession = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const createdDraft = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const firstDraft = (await (await createdDraft).json()).draft_id as string;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible({ timeout: 60_000 });
  await page.locator("textarea[name='Source']").fill(FIRST_BYTES);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(pathOf(r.url())));
  await save.click();
  expect((await written).status()).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  await page.goto(`${ROOT}/refine/${firstSession}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const validation = await (await checked).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(FIRST_ALPHA);
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/authoring/registrations"), { timeout: 120_000 });
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const registration = await registered;
  const receipt = await registration.json();
  expect(registration.status(), JSON.stringify(receipt).slice(0, 300)).toBeLessThan(300);
  const firstVersion = receipt.alpha_version_id as string;
  await expect(page.locator("[data-refine-card='registered']")).toContainText(firstVersion, { timeout: 30_000 });
  const firstRead = await getJson<{ alpha_id: string | null; origin: { kind: string }; registration: { state: string; alpha_version_id?: string; locked?: boolean } }>(context, `${API}/drafts/${firstDraft}`);
  expect(firstRead.alpha_id, "the draft row carries no alpha id").toBeNull();
  expect(firstRead.origin.kind).toBe("TEMPLATE");
  expect(firstRead.registration.alpha_version_id).toBe(firstVersion);
  assertions.push(`the person, on 02 and 03: template draft ${firstDraft}, Check PASS, Register DRAFT with alpha id ${FIRST_ALPHA} → ${firstVersion}; GET drafts/${firstDraft} alpha_id null, origin TEMPLATE, registration ${firstRead.registration.alpha_version_id}`);

  /* Nothing may be submitted: the run total of the workspace before the click, read again after it. */
  const runTotal = async () => {
    let count = 0; let cursor: string | null = null;
    do {
      const body: { items: unknown[]; page: { next_cursor: string | null } } = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      count += body.items.length; cursor = body.page.next_cursor;
    } while (cursor);
    return count;
  };
  await page.goto(`${ROOT}/write/${firstSession}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator("textarea[name='Source']")).toBeVisible({ timeout: 60_000 });
  const send = (await openActions(page)).getByRole("button", { name: "Send to full verification" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  const postsBefore = noRunSubmitted(network.entries).length;
  const runsBefore = await runTotal();
  await send.click();
  await newRunBound(page, FIRST_ALPHA, firstVersion);
  await page.reload();
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(firstVersion, { timeout: 60_000 });
  expect(noRunSubmitted(network.entries).length, "no POST to a run route").toBe(postsBefore);
  const runsAfter = await runTotal();
  expect(runsAfter, "no run was made").toBe(runsBefore);
  assertions.push(`Actions › Send to full verification enabled → New Run ?alpha=${FIRST_ALPHA}&av=${firstVersion}, the form selected to those, also after a reload; no POST to a run route; GET runs total ${runsBefore} before the click, ${runsAfter} after`);

  writeReceipt({ test_id: "QE-P20A-write-actions", mapped_requirement_ids: ["QF-02-30"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: s.runs,
    persistence_assertion_refs: ["page.reload() on New Run; each row clicked from a fresh load of the session; GET /quantbt/runs total after the reload"],
    expected_source_refs: ["GET sessions/{id}/snapshot available_actions", "GET drafts/{id} alpha_id and registration", "the POST registrations response", "GET /quantbt/runs total before and after the click"],
    limitation: "the batch session's facts through the API (setup); the first version is the person's on 02 and 03; the rows open the screen where the action runs; navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});

test("QE-P20A-ask-follow-up: Ask follow-up moves focus to the composer and sends nothing; the words the person then sends are stored", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const s = await setup(context);
  assertions.push(...s.lines);
  const follow = page.locator("[data-ask-follow-up]");
  const composer = page.getByRole("textbox", { name: "Message" });

  await page.goto(`${ROOT}/verify/${s.sessionId}`);
  await expect(follow).toBeVisible({ timeout: 60_000 });
  await expect(composer).not.toBeFocused();
  const messagesBefore = network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/messages")).length;
  /* The setup's experiment keeps moving on its own (EXPERIMENT_CHANGED on its command); those events are not the click's. */
  const activityOf = async () => (await getJson<{ items: { sequence: number; type: string; payload?: { reason_code?: string } }[] }>(context, `${API}/sessions/${s.sessionId}/activity?limit=200`)).items.filter((item) => item.payload?.reason_code !== "EXPERIMENT_CHANGED").length;
  const activityBefore = await activityOf();
  await follow.click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("");
  expect(network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/messages")).length).toBe(messagesBefore);
  expect(await activityOf(), "no event written by the click").toBe(activityBefore);
  assertions.push(`Ask follow-up on the experiment card of ${s.experimentId}: the composer takes the focus, stays empty; no POST messages, GET activity still ${activityBefore} events other than the setup's EXPERIMENT_CHANGED`);

  const text = `QE-P20A ${NONCE}: a follow-up on this plan.`;
  await page.keyboard.type(text);
  await expect(composer).toHaveValue(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions/${s.sessionId}/messages`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  expect((response.request().postDataJSON() as { text: string }).text).toBe(text);
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${s.sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await page.reload();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: text })).toHaveCount(1, { timeout: 60_000 });
  assertions.push(`typing with the keyboard went into the composer; Send → POST messages with those words; after page.reload() the turn reads from the server`);

  writeReceipt({ test_id: "QE-P20A-ask-follow-up", mapped_requirement_ids: ["QF-04-24"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: s.runs,
    persistence_assertion_refs: ["page.reload(): the sent turn is drawn from the server; GET activity count before and after the click"],
    expected_source_refs: ["GET sessions/{id}/activity", "the POST messages body"],
    limitation: "focus has no server side; the receipt proves the click sends nothing and the next words reach the session" });
  await context.close();
});

test("QE-P20A-verify-actions: on 04 Quick probe is gone, Find counterexamples says the server's reason, Send to full verification opens New Run bound; Activity Steer is experiments.steer", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const s = await setup(context);
  assertions.push(...s.lines);

  await page.goto(`${ROOT}/verify/${s.sessionId}`);
  await expect(page.locator("[data-ask-follow-up]")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  let list = await openActions(page);
  await expect(list.getByRole("button", { name: "Quick QuantBT probe" })).toHaveCount(0);
  assertions.push("04 Actions: no Quick QuantBT probe row (removed by design: the plan on screen is the probe)");
  const counterRow = await snapshotRow(context, s.sessionId, "analysis.find_counterexamples");
  expect(counterRow?.enabled, "no episode analysis on the cell").toBe(false);
  expect(counterRow?.reason_code).toBe("AI_NATIVE_REASON_NO_EPISODE_ANALYSIS");
  const counter = list.getByRole("button", { name: "Find counterexamples" });
  await expect(counter).toBeDisabled();
  const counterSaid = await reasonOf(page, counter);
  /* The drawn reason is the words the screen holds for the code the server answered on this row, read from the map, not a copy of the sentence. */
  const counterWords = reasonWordsOf(counterRow!.reason_code!);
  expect(counterSaid).toBe(`Find counterexamples · ${counterWords}`);
  assertions.push(`04 Actions: Find counterexamples disabled, "${counterSaid}" = the words of ${counterRow!.reason_code} in state/axes.ts, the code of the GET snapshot row (disabled); its positive run needs a finished episode analysis, which needs bars (R5)`);

  const send = list.getByRole("button", { name: "Send to full verification" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await newRunBound(page, s.alphaId, s.versionId);
  await page.reload();
  await expect(page.getByLabel("Alpha version", { exact: true })).toHaveValue(s.versionId, { timeout: 60_000 });
  expect(noRunSubmitted(network.entries)).toEqual([]);
  assertions.push(`Send to full verification → New Run ?alpha=${s.alphaId}&av=${s.versionId}, the form selected to those, also after a reload; nothing submitted`);

  /* Activity › Steer: experiments.steer. */
  await page.goto(`${ROOT}/verify/${s.sessionId}`);
  await expect(page.locator("[data-ask-follow-up]")).toBeVisible({ timeout: 60_000 });
  const before = await getJson<{ experiment: { head_plan_revision_id: string } }>(context, `${API}/experiments/${s.experimentId}`);
  expect(before.experiment.head_plan_revision_id).toBe(s.plan.plan_revision_id);
  const steerRow = await snapshotRow(context, s.sessionId, "experiments.steer");
  expect(steerRow?.enabled, "the server offers experiments.steer on the batch").toBe(true);
  await page.getByRole("tab", { name: "Activity" }).click();
  const steer = page.getByRole("button", { name: "Steer", exact: true });
  await expect(steer).toBeEnabled({ timeout: 60_000 });
  const steered = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/experiments/${s.experimentId}/steer`, { timeout: 120_000 });
  await steer.click();
  const response = await steered;
  const body = await response.json();
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBeLessThan(300);
  expect((response.request().postDataJSON() as { steer: { kind: string }; expected_head_plan_revision_id: string })).toMatchObject({ steer: { kind: "CHEAPEST_ONLY" }, expected_head_plan_revision_id: s.plan.plan_revision_id });
  await expect.poll(async () => (await getJson<typeof before>(context, `${API}/experiments/${s.experimentId}`)).experiment.head_plan_revision_id, { timeout: 60_000 }).not.toBe(s.plan.plan_revision_id);
  const after = await getJson<typeof before>(context, `${API}/experiments/${s.experimentId}`);
  const revision = await getJson<{ plan_revision_id: string; seq: number }>(context, `${API}/plans/${after.experiment.head_plan_revision_id}`);
  expect(revision.seq).toBeGreaterThan(s.plan.seq);
  await page.reload();
  await page.getByRole("tab", { name: "Conversation" }).click();
  await expect(page.locator("main")).toContainText(revision.plan_revision_id, { timeout: 60_000 });
  assertions.push(`Activity › Steer (snapshot row enabled) → POST steer ${response.status()} CHEAPEST_ONLY against ${s.plan.plan_revision_id}; GET experiment head ${after.experiment.head_plan_revision_id} rev ${revision.seq}; 04 draws that revision after page.reload()`);

  writeReceipt({ test_id: "QE-P20A-verify-actions", mapped_requirement_ids: ["QF-04-22"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: s.runs,
    persistence_assertion_refs: ["page.reload() on New Run and on 04 after Steer", "GET experiments/{id} head_plan_revision_id before and after Steer"],
    expected_source_refs: ["GET sessions/{id}/snapshot (analysis.find_counterexamples, experiments.steer)", "POST steer response", "GET experiments/{id}", "GET plans/{id}"],
    blocked_by: "R5 · a positive Find counterexamples needs a finished episode analysis, which needs readable bars",
    limitation: "Find counterexamples is proven only as the typed refusal; registration, plan, approval and pins through the API (setup)" });
  await context.close();
});
