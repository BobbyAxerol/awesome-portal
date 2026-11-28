/**
 * A3-W3C · screen 02 on a DATASET context with readable bars (A3 U-R5 / U-R6, DX-447, DX-456): the candidate preview, its stale /
 * last-good label, and a range drawn with Rectangle and pinned by Ask this range. Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER (no
 * model turn is read). Every step is the person's click on 02; each outcome is compared with the server's own read.
 *
 *  QF-02-05 · Update chart reads the head revision's contract and posts one TARGET preview on the pinned binding (202); the preview
 *             runs to SUCCEEDED on the worker; the chart's candidate layer is that preview (legend title) and the bar inspector prints,
 *             at a VALUE bar the person goes to, exactly the CANDIDATE value GET previews/{id} holds for that bar.
 *  QF-02-06 · Saving a new revision from the editor moves the head: GET previews says the old preview is no longer current, and the
 *             chart labels the same layer STALE with its reason (old preview, old revision, new head), also after a reload; a second
 *             Update chart keeps the old layer as last good while the new one runs, then draws the new preview as current.
 *  QF-02-08 · Rectangle, then a drag over bars on the price pane, then Ask this range: one PATCH context pins
 *             UI_SELECTION `range:<binding>:<start>:<end>` with the bars' own open times (end = last bar + 1h); the snapshot holds it,
 *             its binding's snapshot.digest is the pinned source revision (non-null), and after a reload the range chip is pinned and
 *             counts the GET bars inside it.
 *
 * Setup (person's path, not under test here): the session (Build), Start from template, the source with fixed parameters saved from
 * the editor (so Update chart has every pin), the DATASET context resolved on the Data context card.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATASET = "crypto-binance-1m";
const HOUR = 3_600_000;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/* Fixed parameters: Update chart then has a value for every pin (a declared range gets no invented default, BR-60). */
const SOURCE = unitWeight(TEMPLATE)
  .replace('"""Minimal valid imported alpha', `"""QE-W3C preview ${NONCE} · minimal valid imported alpha`)
  .replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "fixed", "value": 10},')
  .replace('"slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},', '"slow": {"kind": "fixed", "value": 40},')
  .replace('"gate": {"kind": "float_range", "low": 0.002, "high": 0.02, "step": 0.002},', '"gate": {"kind": "fixed", "value": 0.006},');

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Bar = { t_open_utc_ms: number; open: string; high: string; low: string; close: string; volume: string };
type Point = { t_open_utc_ms: number; index: number; value: string | null; state: "VALUE" | "WARMUP" };
type Preview = { preview_id: string; status: string; current: boolean; spec: { target: { kind: string; revision_id?: string }; binding_ref: string; pins: Record<string, unknown> };
  series: { role: string; state: string; points_page: { points: Point[] } }[]; failure: { code: string; message: string } | null };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const pathOf = (url: string) => new URL(url).pathname;
const pinsOf = async (context: BrowserContext, sessionId: string) => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as Ref[];

/** The terminal read of a preview (polled as the screen does). */
async function finished(context: BrowserContext, previewId: string): Promise<Preview> {
  let last: Preview | null = null;
  await expect.poll(async () => (last = await getJson<Preview>(context, `${API}/previews/${previewId}`)).status, { timeout: 10 * 60_000, intervals: [2_000] })
    .toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
  return last!;
}

const candidateLegend = (page: Page) => page.locator("[data-legend-layer^='target:'][data-legend-layer$=':candidate']").first();
const candidateInspector = (page: Page) => page.locator("[data-chart-inspector] [data-inspector-row^='target:'][data-inspector-row$=':candidate'] dd").first();
const priceHit = (page: Page, position: number) => page.locator(`[data-chart-pane='price'] rect[data-hit='${position}']`);

/** The cursor bar's open time, as the bar inspector prints it. */
async function cursorT(page: Page): Promise<number> {
  const row = page.locator("[data-chart-inspector] .an-cs-inspector-row").filter({ has: page.locator("dt", { hasText: /^bar$/ }) }).first();
  const stamp = /· (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/.exec(((await row.locator("dd").textContent()) ?? "").trim())?.[1];
  return stamp ? Date.parse(`${stamp}:00Z`) : Number.NaN;
}

async function goTo(page: Page, at: number) {
  await page.getByRole("textbox", { name: "Go to date (UTC)" }).fill(utc(at));
  await page.getByRole("form", { name: "Go to date" }).getByRole("button", { name: "Go to date", exact: true }).click();
  await expect.poll(async () => cursorT(page)).toBe(at);
}

/** One Update chart click: the contract read, then the POST previews it causes. */
async function updateChart(page: Page, draftId: string, revisionId: string) {
  const update = page.getByRole("group", { name: "Editor toolbar" }).getByRole("button", { name: "Update chart", exact: true });
  await expect(update).toBeEnabled({ timeout: 60_000 });
  const contract = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/drafts/${draftId}/revisions/${revisionId}/contract`);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/previews`);
  await update.click();
  expect((await contract).status()).toBe(200);
  const response = await posted;
  const body = (await response.json()) as Preview;
  return { status: response.status(), body, sent: response.request().postDataJSON() as Record<string, any> };
}

test("QE-W3C-preview-02: Update chart previews the head on DATASET bars, the old preview goes STALE on a new revision, and Rectangle › Ask this range pins the drawn bars", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* Setup: session, draft, source, data — the person's path on 02. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-W3C ${NONCE}: a preview on dataset bars.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const made = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts`);
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await made).json()).draft_id as string;
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  const save = async (text: string) => {
    await editor.fill(text);
    const button = page.getByRole("button", { name: "Save", exact: true });
    await expect(button).toBeEnabled({ timeout: 20_000 });
    const written = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/drafts/${draftId}/revisions`);
    await button.click();
    const response = await written;
    expect(response.status(), await response.text()).toBeLessThan(300);
    await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible({ timeout: 30_000 });
    return (await response.json()).revision.revision_id as string;
  };
  const rev1 = await save(SOURCE);

  const data = page.getByRole("form", { name: "Data context" });
  await expect(data).toBeVisible({ timeout: 60_000 });
  await data.locator("select").first().selectOption(`DATASET:${DATASET}`);
  await data.getByLabel(/^start/).fill(utc(START));
  await data.getByLabel(/^end/).fill(utc(END));
  const resolved = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/market-context/resolve"));
  await data.getByRole("button", { name: "Resolve", exact: true }).click();
  expect((await resolved).status()).toBe(201);
  await expect.poll(async () => (await pinsOf(context, sessionId)).filter((ref) => ref.ref_kind === "MARKET").length, { timeout: 30_000 }).toBe(1);
  const binding = (await pinsOf(context, sessionId)).find((ref) => ref.ref_kind === "MARKET")!.ref;
  const market = await getJson(context, `${API}/market-context/${binding}`);
  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 60_000 });
  const bars = (await getJson<{ bars: Bar[] }>(context, `${API}/market-context/${binding}/bars?limit=2048`)).bars;
  assertions.push(`setup on 02: session ${sessionId} (Build), Start from template → ${draftId}, the fixed-parameter source saved → ${rev1}; Data context › DATASET ${DATASET} BTCUSDT 1h [${utc(START)}, ${utc(END)}) → MARKET ${binding}, ${bars.length} bars`);

  /* QF-02-05 · Update chart. */
  const first = await updateChart(page, draftId, rev1);
  expect(first.status, JSON.stringify(first.body).slice(0, 300)).toBe(202);
  expect(first.sent).toMatchObject({ draft_id: draftId, session_id: sessionId, target: { kind: "WORKSPACE_REVISION", revision_id: rev1 }, mode: "TARGET", binding_ref: binding });
  const pv1 = await finished(context, first.body.preview_id);
  expect(pv1.status, JSON.stringify(pv1.failure)).toBe("SUCCEEDED");
  expect(pv1.spec.binding_ref).toBe(binding);
  expect(Object.keys(pv1.spec.pins).sort()).toEqual(Object.keys(first.sent.pins as Record<string, unknown>).sort());
  const candidate = pv1.series.find((series) => series.role === "CANDIDATE")!;
  expect(candidate?.state).toBe("READY");
  const values = candidate.points_page.points.filter((point) => point.state === "VALUE" && point.value !== null);
  expect(values.length).toBeGreaterThan(10);
  await expect(candidateLegend(page)).toHaveAttribute("data-display-status", "CURRENT", { timeout: 120_000 });
  expect(await candidateLegend(page).locator(".an-cs-chip-label").getAttribute("title")).toContain(pv1.preview_id);
  const probe = values[values.length - 1]!;
  await goTo(page, probe.t_open_utc_ms);
  await expect(candidateInspector(page)).toHaveText(probe.value!);
  const mid = values[Math.floor(values.length / 2)]!;
  await goTo(page, mid.t_open_utc_ms);
  await expect(candidateInspector(page)).toHaveText(mid.value!);
  assertions.push(`QF-02-05: Update chart → GET contract of ${rev1}, POST previews 202 ${pv1.preview_id} (TARGET on ${rev1}, binding ${binding}) → SUCCEEDED, CANDIDATE READY with ${values.length} VALUE points; the legend's candidate layer is ${pv1.preview_id} CURRENT; at ${utc(probe.t_open_utc_ms)} and ${utc(mid.t_open_utc_ms)} the inspector prints ${probe.value} and ${mid.value} = GET previews/${pv1.preview_id}`);

  /* QF-02-06 · a new revision: the old preview is labelled stale, never drawn as current. */
  const rev2 = await save(`# QE-W3C ${NONCE}: a second revision\n${SOURCE}`);
  await expect.poll(async () => (await getJson(context, `${API}/drafts/${draftId}/previews`)).current_preview_id, { timeout: 30_000 }).toBeNull();
  expect((await getJson<Preview>(context, `${API}/previews/${pv1.preview_id}`)).current).toBe(false);
  const staleReason = `${pv1.preview_id} ran on ${rev1} · head is ${rev2}`;
  const staleShown = async (label: string) => {
    await expect(candidateLegend(page)).toHaveAttribute("data-display-status", "STALE", { timeout: 60_000 });
    await expect(candidateLegend(page).locator("[data-legend-badge='STALE']")).toBeVisible();
    await expect(candidateLegend(page).locator("[data-legend-reason]")).toContainText(staleReason);
    await expect(page.locator("[data-pane-badge='stale']").first()).toContainText(staleReason);
    assertions.push(`QF-02-06 ${label}: GET drafts/${draftId}/previews current_preview_id null, GET previews/${pv1.preview_id} current false; the candidate layer reads STALE with "${staleReason}" (legend badge and pane badge)`);
  };
  await staleShown(`after Save → ${rev2}`);
  await page.reload();
  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 60_000 });
  await staleShown("after page.reload()");
  persistence.push(`page.reload(): the candidate layer still reads STALE "${staleReason}" (the server's list and head)`);

  const second = await updateChart(page, draftId, rev2);
  expect(second.status, JSON.stringify(second.body).slice(0, 300)).toBe(202);
  expect(second.sent.target).toEqual({ kind: "WORKSPACE_REVISION", revision_id: rev2 });
  const statuses = new Set<string>();
  let pv2: Preview | null = null;
  await expect.poll(async () => {
    statuses.add((await candidateLegend(page).getAttribute("data-display-status")) ?? "none");
    pv2 = await getJson<Preview>(context, `${API}/previews/${second.body.preview_id}`);
    return pv2.status;
  }, { timeout: 10 * 60_000, intervals: [500] }).toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
  expect(pv2!.status, JSON.stringify(pv2!.failure)).toBe("SUCCEEDED");
  expect([...statuses].every((status) => status === "RUNNING_LAST_GOOD" || status === "CURRENT" || status === "STALE"), `statuses seen while running: ${[...statuses].join(", ")}`).toBe(true);
  await expect(candidateLegend(page)).toHaveAttribute("data-display-status", "CURRENT", { timeout: 60_000 });
  expect(await candidateLegend(page).locator(".an-cs-chip-label").getAttribute("title")).toContain(pv2!.preview_id);
  await expect(page.locator("[data-pane-badge='stale']")).toHaveCount(0);
  expect((await getJson(context, `${API}/drafts/${draftId}/previews`)).current_preview_id).toBe(pv2!.preview_id);
  assertions.push(`QF-02-06: a second Update chart → POST previews 202 ${pv2!.preview_id} on ${rev2}; while it ran the layer read ${[...statuses].join(" / ")} (the old one kept as last good, never CURRENT for ${pv1.preview_id}); then CURRENT on ${pv2!.preview_id} = GET drafts/${draftId}/previews current_preview_id, no stale badge`);

  /* QF-02-08 · Rectangle, a drag over bars, Ask this range. */
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await expect(page.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute("aria-pressed", "true");
  const hits = (await page.locator("[data-chart-pane='price'] rect[data-hit]").evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("data-hit"))))).sort((x, y) => x - y);
  expect(hits.length).toBeGreaterThan(30);
  const [from, to] = [hits[10]!, hits[25]!];
  await priceHit(page, from).hover();
  const tFrom = await cursorT(page);
  await priceHit(page, to).hover();
  const tTo = await cursorT(page);
  expect(tTo).toBeGreaterThan(tFrom);
  const a = (await priceHit(page, from).boundingBox())!;
  const b = (await priceHit(page, to).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
  await page.mouse.up();
  const chip = page.locator("[data-selected-range]");
  await expect(chip).toContainText("not pinned", { timeout: 10_000 });
  const expectedRef = { ref_kind: "UI_SELECTION", ref: `range:${binding}:${tFrom}:${tTo + HOUR}` };
  const inside = bars.filter((bar) => bar.t_open_utc_ms >= tFrom && bar.t_open_utc_ms < tTo + HOUR).length;
  const ask = page.getByRole("button", { name: "Ask this range", exact: true });
  await expect(ask).toBeEnabled();
  expect(await ask.getAttribute("title")).toContain(`snapshot ${market.snapshot.ref}`);
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await ask.click();
  const patch = await patched;
  expect(patch.status(), await patch.text()).toBeLessThan(300);
  expect(patch.request().postDataJSON().pin).toEqual([expectedRef]);
  await expect.poll(async () => (await pinsOf(context, sessionId)).some((ref) => ref.ref_kind === expectedRef.ref_kind && ref.ref === expectedRef.ref), { timeout: 30_000 }).toBe(true);
  const bound = await getJson(context, `${API}/market-context/${binding}`);
  expect(bound.snapshot.digest, "the range's binding pins its source revision").toMatch(/^sha256:[0-9a-f]{64}$/);
  await expect(chip).not.toContainText("not pinned", { timeout: 30_000 });
  assertions.push(`QF-02-08: Rectangle → drag from the bar ${utc(tFrom)} to ${utc(tTo)} on the price pane → "@selected-range · … · not pinned"; Ask this range → PATCH context pin [${expectedRef.ref}] ${patch.status()}; the snapshot holds it; GET market-context/${binding} snapshot ${bound.snapshot.ref} · ${bound.snapshot.digest}`);

  await page.reload();
  await expect(page.locator("[data-selected-range]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-selected-range]")).not.toContainText("not pinned");
  await expect(page.locator("[data-selected-range]")).toContainText(`${inside} bars`);
  persistence.push(`page.reload(): the range chip is drawn from the pin ${expectedRef.ref}, pinned, ${inside} bars = the GET bars inside [${utc(tFrom)}, ${utc(tTo + HOUR)})`);

  writeReceipt({
    test_id: "QE-W3C-preview-02",
    mapped_requirement_ids: ["QF-02-05", "QF-02-06", "QF-02-08"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/previews/{id} (status, current, CANDIDATE points)`, `GET ${API}/drafts/{id}/previews (current_preview_id)`, `GET ${API}/market-context/{ref} and /bars`, `GET ${API}/sessions/{id}/snapshot pinned_refs`, "POST previews and PATCH context request bodies"],
    limitation: "the range ref is the UI_SELECTION `range:` form (the binding names the snapshot; no bar index is stored in the ref); RUNNING_LAST_GOOD is recorded when the poll sees it, a fast worker may finish first",
  });
  await context.close();
});
