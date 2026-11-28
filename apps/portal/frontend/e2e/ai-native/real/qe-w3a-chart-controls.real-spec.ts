/**
 * W3A · QF-SH-25 (legend hide / show / remove, Bar inspector) and QF-SH-26 (brush, keyboard range) on 04 Verify and 03 Refine, on a
 * DATASET chart (A3 U-R5: the cell's bars are readable). Lane BROWSER_DOMAIN_REAL; no run is made, no model is called.
 *
 * QE-W3A-chart-legend (QF-SH-25): on 04, the legend `hide` takes the candles off the price pane and `show` puts them back, with no write
 * (the session's context revision is unchanged on the server); the market layer offers no `remove from chart` (a market layer is never
 * removed; preview layers are, on 02 / 03 / 06). A click on a bar sets the cursor; the left Bar inspector prints that bar's OHLC exactly as
 * the server's bars page (GET market-context/{ref}/bars) sends it; `clear cursor` empties it.
 *
 * QE-W3A-chart-brush (QF-SH-26): on 04 a drag on the price pane draws the band, and the composer's `@selected-range` names the
 * `[start, end)` of the two bars it spans, computed here from the server's bars page; nothing is written by the brush; a message naming
 * `@selected-range` is sent and the server's snapshot then pins exactly that RANGE ref (UI_SELECTION `range:<binding>:<start>:<end>`);
 * after a reload 04 draws it as pinned. `range from this bar` / `next bar` / `range to this bar` brush the same way by keyboard. On 03 a
 * new brush sent the same way replaces the pin: the snapshot holds the new range and not the old one.
 *
 * Setup through the API (not under test, A2 §11.3): the session (the first Send on /write), a template draft checked and registered as a
 * DRAFT version, a single-probe experiment pinned to the session (04 draws its chart once an experiment is open), the DATASET context
 * and its MARKET pin. FE unit lane: `w3aChartControls.test.tsx`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA_ID = `qe-w3a-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const HOUR = 3_600_000;
const START = Date.UTC(2026, 4, 1);
const END = START + 7 * 24 * HOUR; // 168 bars: one bars page, below the 600-row display cap (no sampling)
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-05-15T00:00:00Z" }, oos: { start: "2026-05-15T00:00:00Z", end_exclusive: "2026-05-22T00:00:00Z" }, holdout: { start: "2026-05-22T00:00:00Z", end_exclusive: "2026-05-25T00:00:00Z" } };

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Bar = { t_open_utc_ms: number; open: string; high: string; low: string; close: string };
type Snapshot = { context: { revision: number; pinned_refs: Ref[] } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
/* Closing 3: both tests run setup(); the same key with another session_id is AI_NATIVE_IDEMPOTENCY_CONFLICT (409), so each setup salts its keys. */
const key = (label: string, salt = "") => `qe-w3a-${label}${salt}-${NONCE}`.slice(0, 64);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function postJson<T = any>(context: BrowserContext, path: string, data: unknown): Promise<T> {
  const response = await context.request.post(path, { headers: await headers(context), data });
  expect(response.status(), `POST ${path}: ${(await response.text()).slice(0, 300)}`).toBeLessThan(300);
  return (await response.json()) as T;
}
async function pin(context: BrowserContext, sessionId: string, refs: Ref[]) {
  const snapshot = await getJson<Snapshot>(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** Setup: session, registered template version, single-probe experiment, DATASET context; every ref pinned to the session. */
async function setup(page: Page, context: BrowserContext): Promise<{ sessionId: string; bindingRef: string; bars: Bar[]; assertions: string[] }> {
  await page.goto(`${ROOT}/write`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-W3A ${NONCE}: chart controls.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  /* Closing 3 rerun: the closing already registered these bytes (J03: same bytes → the same version, REGISTERED_BYTES); a comment line makes this run's bytes its own. */
  const salt = `-${Date.now().toString(36)}`;
  /* Closing 3 rerun: the same alpha id with other bytes is RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT (409); each setup registers its own alpha. */
  const alphaId = `${ALPHA_ID}${salt}`;
  const made = await postJson(context, `${API}/drafts`, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: key("draft", salt) });
  const saved = await postJson(context, `${API}/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, source_text: `${unitWeight(TEMPLATE)}\n# qe-w3a ${salt}\n`, idempotency_key: key("save", salt) });
  const validation = await postJson(context, `${API}/authoring/validations`, { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: key("check", salt) });
  expect(validation.outcome).toBe("PASS");
  const registration = await postJson(context, `${API}/authoring/registrations`, { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: key("reg", salt) });
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id as string, digest: validation.source_digest as string };
  const experiment = await postJson(context, `${API}/experiments`, { session_id: sessionId, question: `QE-W3A ${NONCE}`,
    spec: { source, data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { fast: "10", slow: "40", gate: "0.004" } }, idempotency_key: key("probe", salt) });
  const resolved = await postJson(context, `${API}/market-context/resolve`, { source_kind: "DATASET", dataset_id: DATA.dataset_id, symbol: DATA.symbol, timeframe: DATA.timeframe,
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key("ctx", salt) });
  const bindingRef = (resolved.binding_ref ?? resolved.binding?.binding_ref) as string;
  await pin(context, sessionId, [{ ref_kind: "EXPERIMENT", ref: experiment.experiment.experiment_id }, { ref_kind: "MARKET", ref: bindingRef }]);
  const page1 = await getJson(context, `${API}/market-context/${bindingRef}/bars?cursor=${encodeURIComponent(`t:${START}`)}&limit=2048`);
  const bars = (page1.bars as Bar[]).slice().sort((a, b) => a.t_open_utc_ms - b.t_open_utc_ms);
  expect(bars.length, "the DATASET context has readable bars").toBeGreaterThan(20);
  return {
    sessionId, bindingRef, bars,
    assertions: [`setup (API, not under test): session ${sessionId}, ${alphaId} ${source.alpha_version_id} registered, experiment ${experiment.experiment.experiment_id}, DATASET context ${bindingRef} (${DATA.dataset_id} ${DATA.symbol} ${DATA.timeframe}, ${bars.length} bars on GET bars), EXPERIMENT and MARKET pinned`],
  };
}

const price = (scope: Locator) => scope.locator("[data-chart-pane='price']");
/** The axis position of the n-th drawn hit rect (the visible window), read from the page. */
async function hitAt(scope: Locator, n: number): Promise<{ hit: Locator; position: number }> {
  const hit = price(scope).locator("[data-hit]").nth(n);
  return { hit, position: Number(await hit.getAttribute("data-hit")) };
}
async function drag(page: Page, from: Locator, to: Locator) {
  await from.hover();
  await page.mouse.down();
  await to.hover();
  await page.mouse.up();
}
const rangeRef = (bindingRef: string, bars: Bar[], a: number, b: number) => `range:${bindingRef}:${bars[Math.min(a, b)]!.t_open_utc_ms}:${bars[Math.max(a, b)]!.t_open_utc_ms + HOUR}`;
const pinsOf = async (context: BrowserContext, sessionId: string) => (await getJson<Snapshot>(context, `${API}/sessions/${sessionId}/snapshot`)).context;
const sendMessage = async (page: Page, sessionId: string, text: string) => {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  const sent = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/messages`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await patched).status()).toBeLessThan(300);
  expect((await sent).status()).toBeLessThan(300);
};

test("QE-W3A-chart-legend: on 04 the legend hides and shows the candles with no write, the market layer is never removed, and a click sets the cursor the Bar inspector prints verbatim", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const { sessionId, bindingRef, bars, assertions } = await setup(page, context);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  const chart = page.locator("[data-verify-chart]");
  const legend = chart.locator(`[data-legend-layer='market:${bindingRef}']`);
  await expect(legend).toBeVisible({ timeout: 60_000 });
  const before = await pinsOf(context, sessionId);
  const candles = chart.locator("[data-candle]");
  await expect.poll(() => candles.count()).toBeGreaterThan(0);
  await legend.getByRole("button", { name: "hide" }).click();
  await expect(candles).toHaveCount(0);
  await expect(legend.getByRole("button", { name: "show" })).toHaveAttribute("aria-pressed", "true");
  await legend.getByRole("button", { name: "show" }).click();
  await expect.poll(() => candles.count()).toBeGreaterThan(0);
  await expect(legend.getByRole("button", { name: "remove from chart" })).toHaveCount(0);
  expect((await pinsOf(context, sessionId)).revision, "hide / show write nothing").toBe(before.revision);
  assertions.push(`04 legend market:${bindingRef}: hide → 0 candles, show (aria-pressed) → candles back; no remove from chart on the market layer; GET snapshot context revision ${before.revision} unchanged`);

  const { hit, position } = await hitAt(chart, 5);
  await hit.click();
  const rail = page.locator("[data-bar-inspector]");
  const bar = bars[position]!;
  await expect(rail).toContainText(`${bar.open} / ${bar.high} / ${bar.low} / ${bar.close}`, { timeout: 30_000 });
  await page.getByRole("button", { name: "clear cursor" }).click();
  await expect(rail).toHaveCount(0);
  expect((await pinsOf(context, sessionId)).revision).toBe(before.revision);
  assertions.push(`click on bar #${position} (${new Date(bar.t_open_utc_ms).toISOString()}) → left Bar inspector "${bar.open} / ${bar.high} / ${bar.low} / ${bar.close}" = GET market-context/${bindingRef}/bars; clear cursor empties it; still no write`);

  writeReceipt({
    test_id: "QE-W3A-chart-legend", mapped_requirement_ids: ["QF-SH-25"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["GET sessions/{id}/snapshot context.revision before and after (view state writes nothing)"],
    expected_source_refs: [`GET ${API}/market-context/{ref}/bars`, `GET ${API}/sessions/{id}/snapshot`],
    limitation: "04 draws market candles only (no preview layer), so remove from chart is asserted absent there; hide / show / remove of preview layers is the same handler on 02 / 03 / 06 (unit lane)",
  });
  await context.close();
});

test("QE-W3A-chart-brush: a brush on 04 and 03 becomes the @selected-range the server pins on Send; the keyboard range brushes the same way; a new brush replaces the pin", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const { sessionId, bindingRef, bars, assertions } = await setup(page, context);
  const persistence: string[] = [];
  const chip = page.getByRole("button", { name: "@selected-range" });

  /* 04: pointer brush. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const verify = page.locator("[data-verify-chart]");
  await expect(verify.locator(`[data-legend-layer='market:${bindingRef}']`)).toBeVisible({ timeout: 60_000 });
  const before = await pinsOf(context, sessionId);
  const a = await hitAt(verify, 3);
  const b = await hitAt(verify, 8);
  await drag(page, a.hit, b.hit);
  await expect(verify.locator("[data-chart-selection]")).toBeVisible();
  const first = rangeRef(bindingRef, bars, a.position, b.position);
  await expect(chip).toHaveAttribute("data-chip-refs", `UI_SELECTION:${first}`);
  await expect(page.locator("[data-selected-range-line='brushed']")).toBeVisible();
  expect((await pinsOf(context, sessionId)).revision, "the brush writes nothing").toBe(before.revision);
  await sendMessage(page, sessionId, `@selected-range QE-W3A ${NONCE}: what happens in these bars?`);
  await expect.poll(async () => (await pinsOf(context, sessionId)).pinned_refs.filter((ref) => ref.ref_kind === "UI_SELECTION").map((ref) => ref.ref), { timeout: 30_000 }).toEqual([first]);
  assertions.push(`04 drag bar #${a.position} → #${b.position}: band drawn, @selected-range → UI_SELECTION ${first} (from GET bars: [${bars[a.position]!.t_open_utc_ms}, ${bars[b.position]!.t_open_utc_ms + HOUR})); nothing written by the brush; Send with @selected-range → PATCH context then POST messages; GET snapshot pins exactly that range`);
  await page.reload();
  await expect(page.locator("[data-selected-range-line='pinned']")).toBeVisible({ timeout: 60_000 });
  await expect(verify.locator("[data-chart-selection]")).toBeVisible();
  persistence.push(`page.reload() of 04: the range is drawn from the server's pin (${first})`);

  /* 04: keyboard range (no write until a Send names it). */
  const c = await hitAt(verify, 10);
  await c.hit.click();
  await page.getByRole("button", { name: "range from this bar" }).click();
  await page.getByRole("button", { name: "next bar" }).click();
  await page.getByRole("button", { name: "next bar" }).click();
  await page.getByRole("button", { name: "range to this bar" }).click();
  await expect(chip).toHaveAttribute("data-chip-refs", `UI_SELECTION:${rangeRef(bindingRef, bars, c.position, c.position + 2)}`);
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(chip).toHaveAttribute("data-chip-refs", `UI_SELECTION:${first}`); // back to the pinned one
  assertions.push(`04 keyboard: bar #${c.position}, range from this bar, next bar ×2, range to this bar → @selected-range [#${c.position}, #${c.position + 2}]; Clear selection → the pinned range again; nothing written`);

  /* 03: a new brush replaces the pin. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  const refine = page.locator("[data-refine-chart]");
  await expect(refine.locator(`[data-legend-layer='market:${bindingRef}']`)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-selected-range-line='pinned']")).toBeVisible();
  const d = await hitAt(refine, 12);
  const e = await hitAt(refine, 15);
  await drag(page, d.hit, e.hit);
  const second = rangeRef(bindingRef, bars, d.position, e.position);
  await expect(chip).toHaveAttribute("data-chip-refs", `UI_SELECTION:${second}`);
  await sendMessage(page, sessionId, `@selected-range QE-W3A ${NONCE}: and these?`);
  await expect.poll(async () => (await pinsOf(context, sessionId)).pinned_refs.filter((ref) => ref.ref_kind === "UI_SELECTION").map((ref) => ref.ref), { timeout: 30_000 }).toEqual([second]);
  assertions.push(`03 drag bar #${d.position} → #${e.position} → @selected-range ${second}; Send → GET snapshot pins ${second} and no longer ${first} (one range pin)`);
  await page.reload();
  await expect(page.locator("[data-selected-range-line='pinned']")).toBeVisible({ timeout: 60_000 });
  persistence.push(`page.reload() of 03: the range is drawn from the server's pin (${second})`);

  writeReceipt({
    test_id: "QE-W3A-chart-brush", mapped_requirement_ids: ["QF-SH-26"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/market-context/{ref}/bars (range bounds)`, `GET ${API}/sessions/{id}/snapshot (pinned_refs)`],
    limitation: "the turn the Send starts is not read here (TEST_ADAPTER); the pin before it is the row's outcome",
  });
  await context.close();
});
