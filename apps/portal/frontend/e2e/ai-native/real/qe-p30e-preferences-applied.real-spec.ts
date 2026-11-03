/**
 * QF-BE-12: the preference groups that used to be saved and never read (S12-P30B, DX-P30B-1…3). Lane BROWSER_DOMAIN_REAL. Actor `cell-researcher`, whose preferences no other real lane reads but QE-P20A;
 * the test ends by writing the revision it found back as a new revision.
 *
 * Saved budget defaults pre-fill 01 `Analyze a formula` and 02 `Analyze this` from `budget_effective`: a reader's edit wins for that analysis, an analysis the form sends reaches the server with those
 * numbers (POST body and GET analyses/{id}). `batch_max_nodes` is a note on the 04 composer preview and stops nothing. `details_drawer OPEN` opens no dialog on entry and the saved theme changes nothing
 * on the page. Settings says at each field `saved <value> · not honoured · <why>`, and for a choice not yet saved `not saved · <value> would not be honoured · <why>`.
 *
 * Setup through the API (not under test): the revision under test, one registered version in the person's workspace, the cleanup revision.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const URL_ = `${API}/preferences`;
const NONCE = `${Date.now().toString(36)}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const CPU = 20_000;
const WALL = 40_000;
const WALL_EDITED = 30_000;
/* The words of `NOT_HONOURED` (state/preferences.tsx). */
const WHY: Record<string, string> = {
  "layout.details_drawer": "Details is a modal dialog · opened on entry it would take focus · open it from the screen",
  "chart_view.volume_pane": "this chart has no volume pane · a bar's volume reads in the Bar inspector",
  "display.theme": "the Portal Display menu sets the theme for every module",
  "display.density": "the Portal Display menu sets density · this module has one layout",
  "display.time_zone": "research times stay UTC · never shifted for display",
};

test.setTimeout(10 * 60_000);

type Values = {
  layout: { context_panel: string | null; details_drawer: string | null; landing: string | null };
  chart_view: { default_range: string | null; price_scale: string | null; volume_pane: string | null };
  model_profile_ref: string | null;
  budget_defaults: { analysis_cpu_ms: number | null; analysis_wall_ms: number | null; analysis_max_bars: number | null; batch_max_nodes: number | null };
  display: { theme: string | null; density: string | null; time_zone: string | null; language: string | null };
};
type Preferences = { seq: number; values: Values; budget_limits: Record<string, number>; budget_effective: Record<string, number | null>; budget_clamped: string[] };
type Spec = { budget: { cpu_ms: number; wall_ms: number; memory_bytes: number; output_bytes: number } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function runFormula(page: Page, form: Locator, button: string): Promise<{ id: string; sent: Spec }> {
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: button, exact: true }).click();
  const response = await created;
  const body = await response.json();
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(202);
  return { id: body.analysis_id as string, sent: (response.request().postDataJSON() as { spec: Spec }).spec };
}

/** Setup (not under test): one version in the person's own workspace, for the composer's source list. */
async function registerVersion(context: BrowserContext, sessionId: string): Promise<string> {
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p30e-pref-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P30e ${NONCE} · minimal valid imported alpha`), idempotency_key: `p30e-pref-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p30e-pref-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: `qe-p30e-pref-${NONCE}`, idempotency_key: `p30e-pref-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  return (await registration.json()).alpha_version_id as string;
}

test("QE-P30B-preferences-applied: saved budgets pre-fill the two forms and reach the server, batch nodes is a note that stops nothing, and each value no surface can honour says so at its field", async ({ browser }) => {
  const actor = "cell-researcher" as const;
  const context = await signedIn(browser, actor);
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const analysed: [string, number][] = [];
  const found = await getJson<Preferences>(context, URL_);
  expect(found.budget_limits.analysis_cpu_ms!, "the numbers under test are inside today's limit").toBeGreaterThanOrEqual(CPU);
  expect(found.budget_limits.analysis_wall_ms!).toBeGreaterThanOrEqual(WALL);

  /* Theme before anything is saved, read from the page the shell drew. */
  await page.goto(ROOT);
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const pageTheme = () => page.evaluate(() => ({ theme: document.documentElement.getAttribute("data-theme"), density: document.documentElement.getAttribute("data-density") }));
  const themeBefore = await pageTheme();

  const wanted: Values = {
    ...found.values,
    layout: { ...found.values.layout, details_drawer: "OPEN", landing: null, context_panel: null },
    chart_view: { ...found.values.chart_view, volume_pane: "SHOWN" },
    budget_defaults: { ...found.values.budget_defaults, analysis_cpu_ms: CPU, analysis_wall_ms: WALL, analysis_max_bars: null, batch_max_nodes: 1 },
    display: { ...found.values.display, theme: "DARK", density: "COMPACT", time_zone: "LOCAL" },
  };
  const stored = await context.request.post(`${URL_}/revisions`, { headers: await headers(context), data: { expected_seq: found.seq, values: wanted, idempotency_key: `p30e-pref-set-${NONCE}` } });
  expect(stored.status(), await stored.text()).toBe(201);

  try {
    const head = await getJson<Preferences>(context, URL_);
    expect(head.budget_effective.analysis_cpu_ms).toBe(CPU);
    expect(head.budget_effective.analysis_wall_ms).toBe(WALL);
    expect(head.budget_clamped).toEqual([]);
    assertions.push(`setup (API, not under test): revision ${head.seq} saves analysis_cpu_ms ${CPU}, analysis_wall_ms ${WALL}, batch_max_nodes 1, details_drawer OPEN, volume_pane SHOWN, theme DARK, density COMPACT, time_zone LOCAL; GET preferences budget_effective ${CPU} / ${WALL}, nothing clamped`);

    /* 01: the form reads the saved numbers; an edit is this analysis's own. */
    await page.goto(`${ROOT}/start`);
    await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("textbox", { name: "Message" }).fill(`QE-P30e ${NONCE}: my analysis budget.`);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
    const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
    await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
    await page.getByRole("button", { name: "Actions", exact: true }).click();
    await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
    const form = page.getByRole("form", { name: "Analyze a formula" });
    const row = form.locator("[data-analysis-budget]");
    await expect(row).toContainText("budget · from your preferences · for this analysis · the server re-checks it");
    await expect(row.getByRole("textbox", { name: "cpu_ms" })).toHaveValue(String(CPU));
    await expect(row.getByRole("textbox", { name: "wall_ms" })).toHaveValue(String(WALL));
    await expect(row.getByRole("textbox", { name: "max bars" }), "no market input on 01").toHaveCount(0);
    await form.getByRole("textbox", { name: "question" }).fill(`QE-P30e ${NONCE}: a budget from preferences`);
    await form.getByRole("textbox", { name: "formula" }).fill("2*3+1");

    /* Above today's limit: stopped in the form, in words, nothing sent. */
    const posts = () => network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/ai-native/analyses")).length;
    const postsBefore = posts();
    await row.getByRole("textbox", { name: "wall_ms" }).fill(String(head.budget_limits.analysis_wall_ms! + 1));
    await form.getByRole("button", { name: "Run formula", exact: true }).click();
    await expect(form.locator("[data-reason]")).toHaveText(`Run formula · wall_ms · a whole number from 1 to ${head.budget_limits.analysis_wall_ms}`);
    expect(posts()).toBe(postsBefore);
    assertions.push(`01 Analyze a formula: the row reads cpu_ms ${CPU}, wall_ms ${WALL} = budget_effective, no max bars field; wall_ms above the published limit ${head.budget_limits.analysis_wall_ms} stops in words: "Run formula · wall_ms · a whole number from 1 to ${head.budget_limits.analysis_wall_ms}", no POST`);

    await row.getByRole("textbox", { name: "wall_ms" }).fill(String(WALL_EDITED));
    const first = await runFormula(page, form, "Run formula");
    expect([first.sent.budget.cpu_ms, first.sent.budget.wall_ms]).toEqual([CPU, WALL_EDITED]);
    const firstRead = await getJson<{ spec: Spec }>(context, `${API}/analyses/${first.id}`);
    expect([firstRead.spec.budget.cpu_ms, firstRead.spec.budget.wall_ms]).toEqual([CPU, WALL_EDITED]);
    expect((await getJson<Preferences>(context, URL_)).seq, "an edit in the form saves nothing").toBe(head.seq);
    analysed.push([first.id, WALL_EDITED]);
    assertions.push(`wall_ms edited to ${WALL_EDITED}, Run formula → POST analyses 202 ${first.id} with cpu_ms ${CPU}, wall_ms ${WALL_EDITED}; GET analyses/${first.id} reads the same; GET preferences still revision ${head.seq}`);

    /* 02: the same numbers on the other form; nothing edited, so the saved ones go out. */
    await page.goto(`${ROOT}/write/${sessionId}`);
    await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.getByRole("dialog").count(), { timeout: 5_000 }).toBe(0);
    await page.waitForTimeout(1_500);
    await expect(page.getByRole("dialog"), "details_drawer OPEN opens nothing on entry").toHaveCount(0);
    await page.getByRole("button", { name: "Actions", exact: true }).click();
    await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
    const form02 = page.getByRole("form", { name: "Analyze this" });
    const row02 = form02.locator("[data-analysis-budget]");
    await expect(row02.getByRole("textbox", { name: "cpu_ms" })).toHaveValue(String(CPU));
    await expect(row02.getByRole("textbox", { name: "wall_ms" })).toHaveValue(String(WALL));
    await form02.getByRole("textbox", { name: "question" }).fill(`QE-P30e ${NONCE}: 02 budget`);
    await form02.locator("select").first().selectOption("FORMULA");
    await form02.getByRole("textbox", { name: "formula" }).fill("2+2");
    await form02.getByRole("textbox", { name: "output name" }).fill("four");
    const second = await runFormula(page, form02, "Analyze this");
    expect([second.sent.budget.cpu_ms, second.sent.budget.wall_ms]).toEqual([CPU, WALL]);
    const secondRead = await getJson<{ spec: Spec }>(context, `${API}/analyses/${second.id}`);
    expect([secondRead.spec.budget.cpu_ms, secondRead.spec.budget.wall_ms]).toEqual([CPU, WALL]);
    analysed.push([second.id, WALL]);
    assertions.push(`02 entered with details_drawer OPEN: no dialog; Analyze this reads cpu_ms ${CPU}, wall_ms ${WALL}; unedited, POST analyses 202 ${second.id} and GET analyses/${second.id} read cpu_ms ${CPU}, wall_ms ${WALL}`);

    /* 04: the note, and the compile it does not stop. */
    const versionId = await registerVersion(context, sessionId);
    await page.goto(`${ROOT}/verify/${sessionId}`);
    await expect(page.getByRole("button", { name: "Compose batch plan" })).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1_500);
    await expect(page.getByRole("dialog"), "details_drawer OPEN opens nothing on entry").toHaveCount(0);
    await page.getByRole("button", { name: "Compose batch plan" }).click();
    const composer = page.getByRole("form", { name: "Batch composer" });
    await expect(composer).toBeVisible();
    await composer.getByLabel("question", { exact: true }).fill(`QE-P30e ${NONCE}: two configs on one window`);
    await composer.getByLabel("dataset_id", { exact: true }).fill("crypto-binance-1m");
    await composer.getByLabel("symbol", { exact: true }).fill("BTCUSDT");
    await composer.getByLabel("timeframe", { exact: true }).fill("1h");
    await composer.getByLabel("random seed", { exact: true }).fill("7");
    await composer.getByLabel("window set 1 key", { exact: true }).fill("w1");
    for (const [at, label] of ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"].entries()) await composer.getByLabel(`window w1 ${label}`, { exact: true }).fill(["2026-05-01", "2026-05-15", "2026-06-01", "2026-06-08"][at]!);
    for (const [index, [key, label, fast]] of ([["a", "fast 10", "10"], ["b", "fast 8", "8"]] as const).entries()) {
      await composer.getByLabel(`config ${index + 1} key`, { exact: true }).fill(key);
      await composer.getByLabel(`config ${index + 1} label`, { exact: true }).fill(label);
      const select = composer.getByRole("combobox", { name: `config ${key} source`, exact: true });
      await expect(select.locator("option")).not.toHaveCount(1, { timeout: 60_000 });
      const value = await select.evaluate((element, version) => [...(element as HTMLSelectElement).options].find((option) => option.text.includes(version))?.value ?? null, versionId);
      expect(value, `registered version ${versionId} offered as a source`).toBeTruthy();
      await select.selectOption(value!);
      for (const [at, [name, pinValue]] of Object.entries({ fast, slow: "40", gate: "0.002" }).entries()) {
        await composer.getByRole("button", { name: `Add pin to config ${key}` }).click();
        await composer.getByLabel(`config ${key} pin ${at + 1} name`, { exact: true }).fill(name);
        await composer.getByLabel(`config ${key} pin ${at + 1} value`, { exact: true }).fill(pinValue);
      }
    }
    await composer.getByRole("combobox", { name: "baseline config", exact: true }).selectOption("a");
    const preview = composer.locator("[data-batch-preview]");
    await expect(preview).toContainText("2 nodes");
    await expect(preview).toContainText("above your default of 1 node · a note, not a limit");
    const compiled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
    const check = composer.getByRole("button", { name: "Check batch plan" });
    await expect(check, "the note stops nothing").toBeEnabled();
    await check.click();
    const response = await compiled;
    const plan = await response.json();
    expect(response.status(), JSON.stringify(plan).slice(0, 300)).toBeLessThan(300);
    const nodes = (plan.nodes ?? []) as unknown[];
    expect(plan.plan_revision_id, "a plan revision was written").toBeTruthy();
    expect(nodes.length, "the compiler counted 2 nodes past a default of 1").toBe(2);
    assertions.push(`04 Compose batch plan, 2 configs × 1 window: preview "${((await preview.textContent()) ?? "").trim()}"; Check batch plan enabled; POST plans ${response.status()} ${plan.plan_revision_id} ${plan.compilation_status ?? ""} with ${nodes.length} nodes: a default of 1 stopped nothing; no dialog on entry to 04`);

    /* Settings: the five values, at their fields. */
    await page.goto(ROOT);
    await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
    const themeAfter = await pageTheme();
    expect(themeAfter, "a saved theme and density change nothing on this page").toEqual(themeBefore);
    await page.locator("[data-open-settings]").first().click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog.locator("[data-preferences-form]")).toBeVisible({ timeout: 60_000 });
    const savedValue: Record<string, string> = { "layout.details_drawer": "OPEN", "chart_view.volume_pane": "SHOWN", "display.theme": "DARK", "display.density": "COMPACT", "display.time_zone": "LOCAL" };
    await expect(dialog.locator("[data-not-honoured]")).toHaveCount(5);
    for (const [name, value] of Object.entries(savedValue)) await expect(dialog.locator(`[data-not-honoured='${name}']`)).toHaveText(`saved ${value} · not honoured · ${WHY[name]}`);
    await expect(dialog.locator("[data-would-not-honour]")).toHaveCount(0);
    assertions.push(`Settings: five notices, each "saved <value> · not honoured · <why>", the value being GET preferences' (${Object.entries(savedValue).map(([name, value]) => `${name} ${value}`).join(", ")}); no would-not line while the form equals the saved revision; <html> data-theme ${themeAfter.theme} and data-density ${themeAfter.density} are what they were before the save`);

    const select = (label: string) => dialog.locator(".an-kv").filter({ has: page.locator("label.k", { hasText: new RegExp(`^${label}$`) }) }).locator("select");
    await select("density").selectOption("COMFORTABLE");
    await expect(dialog.locator("[data-would-not-honour='display.density']")).toHaveText(`not saved · COMFORTABLE would not be honoured · ${WHY["display.density"]}`);
    await expect(dialog.locator("[data-not-honoured='display.density']"), "the saved line keeps the saved value").toHaveText(`saved COMPACT · not honoured · ${WHY["display.density"]}`);
    await select("time zone").selectOption("UTC");
    await expect(dialog.locator("[data-would-not-honour='display.time_zone']"), "UTC can be honoured").toHaveCount(0);
    await expect(dialog.locator("[data-not-honoured='display.time_zone']")).toHaveText(`saved LOCAL · not honoured · ${WHY["display.time_zone"]}`);
    expect((await getJson<Preferences>(context, URL_)).seq, "picking saves nothing").toBe(head.seq);
    await expect(dialog.locator("[data-preferences-applied]")).toContainText("analysis budget as a form pre-fill · batch nodes as a note");
    await expect(dialog).toContainText("not honoured in this version");
    assertions.push(`picking density COMFORTABLE, unsaved: "not saved · COMFORTABLE would not be honoured · …" under a saved line that still names COMPACT; picking time zone UTC, which can be honoured: no would-not line, the saved LOCAL line stays; GET preferences still revision ${head.seq}`);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.reload();
    await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
    await page.locator("[data-open-settings]").first().click();
    await expect(dialog.locator("[data-not-honoured='display.density']")).toHaveText(`saved COMPACT · not honoured · ${WHY["display.density"]}`, { timeout: 60_000 });
    await expect(dialog.locator("[data-would-not-honour]")).toHaveCount(0);
    persistence.push("page.reload(): Settings reads the five saved values from the server; the unsaved picks are gone");
    await page.keyboard.press("Escape");
  } finally {
    const current = await getJson<Preferences>(context, URL_);
    const restored = await context.request.post(`${URL_}/revisions`, { headers: await headers(context), data: { expected_seq: current.seq, values: found.values, idempotency_key: `p30e-pref-restore-${NONCE}` } });
    expect(restored.status(), await restored.text()).toBe(201);
  }
  const last = await getJson<Preferences>(context, URL_);
  expect(last.values).toEqual(found.values);
  assertions.push(`cleanup (API, not under test): revision ${last.seq} holds the values this test found`);
  /* An analysis keeps the budget it was sent with, whatever the preference says afterwards. */
  for (const [id, wall] of analysed) {
    const kept = await getJson<{ spec: Spec }>(context, `${API}/analyses/${id}`);
    expect([kept.spec.budget.cpu_ms, kept.spec.budget.wall_ms]).toEqual([CPU, wall]);
  }
  persistence.push(`after the cleanup revision GET analyses/{id} still reads the budget sent: ${analysed.map(([id, wall]) => `${id} ${CPU} / ${wall}`).join(", ")}`);

  writeReceipt({
    test_id: "QE-P30B-preferences-applied", mapped_requirement_ids: ["QF-BE-12"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: [actor], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET preferences (seq, values, budget_effective, budget_limits, budget_clamped)", "POST analyses request bodies", "GET analyses/{id} spec.budget", "POST experiments/{id}/plans response"],
    blocked_by: "R5 · analysis_max_bars and the `at most N bars` scope line need a readable whole binding, and a candle-kind form needs bars",
    limitation: "analysis_max_bars, the `at most N bars` scope line and any candle-kind form are unit only (R5, no bars); a clamped budget needs a limit lowered on the cell, so the `clamped to today's limit` note is unit only; an emptied field going back to the profile value and a late preferences answer starting a new idempotency key are unit only; the agent's own analysis capped by the saved budget (A3-E, unit and DB lanes) is not driven here; the batch note was read on a plan a non-ADMIN cannot run, so a run past the default is not shown; `no dialog` is read 1.5 s after entry, a dialog opened later would not show; the theme check reads <html> attributes on 00, not every screen; the why words are compared with the spec's copy of the table in state/preferences.tsx, not with a server read",
  });
  await context.close();
});
