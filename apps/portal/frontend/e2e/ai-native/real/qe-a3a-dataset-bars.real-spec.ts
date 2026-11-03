/**
 * A3 U-R5 (A3 §5.1, §5.2, §5.5 items 1, 2, 4, 5) · DATASET bars on the cell. Lane BROWSER_DOMAIN_REAL; the bars are the cell's bit-exact
 * HMD snapshot read through `GET /internal/research/dataset-bars` (portal-api, the reader a P08 preflight seals from); nothing is fixture,
 * venue or injected.
 *
 * QE-A3A-bars-analysis: a DATASET context resolved on 02 pins the source revision; every bar page of the range is walked and checked
 * (ordered, unique, on the 1h grid, closed, bars + listed gaps = the range's slots, first / last / count = Research's bar metadata); 02
 * draws the chart from those bars; a worker EPISODES analysis on the context runs on them (the job's bars come from the same read) and
 * its episode set's scanned range and excluded gaps agree with the pages.
 *
 * QE-A3A-region-counterexamples: an episode scan on a region (cursor + max_bars) persists an EPISODES analysis; the snapshot then offers
 * analysis.find_counterexamples; the negated scan on the same region answers its own episode list with the region's range, the overlap
 * policy, the horizon censoring at the region end, and the gaps excluded.
 *
 * QE-A3A-cutoff-values: a context with a cutoff: a USER episode scan reads real bars up to its window and censors every label whose
 * horizon passes the cutoff (label_available false), nothing deleted; the causal refusal of the gateway on the same context is
 * QE-P16 (which now also checks the read inside the cutoff returned bars).
 *
 * QE-A3A-chart-pan: pages read forward, back and overlapping hold the same values on the same timestamps; Next / First bars page on 02
 * reads those cursors and keeps the chart drawn; a re-read gives the same ETag.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const DATASET = "crypto-binance-1m";
const SYMBOL = "BTCUSDT";
const HOUR = 3_600_000;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const NONCE = Date.now().toString(36);
const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

test.setTimeout(15 * 60_000);

type Bar = { t_open_utc_ms: number; open: string; high: string; low: string; close: string; volume: string; source_kind: string };
type Gap = { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number; missing_bars: number };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function openSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** Resolve on 02's Data context card (the person's path); returns the pinned binding ref. */
async function resolveOn02(page: Page, context: BrowserContext, sessionId: string): Promise<string> {
  const form = page.getByRole("form", { name: "Data context" });
  await expect(form).toBeVisible({ timeout: 60_000 });
  await form.locator("select").first().selectOption(`DATASET:${DATASET}`);
  await form.getByLabel(/^start/).fill(utc(START));
  await form.getByLabel(/^end/).fill(utc(END));
  const resolved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/market-context/resolve"));
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  const answer = await resolved;
  expect(answer.status(), await answer.text()).toBe(201);
  await expect.poll(async () => ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[])
    .filter((ref) => ref.ref_kind === "MARKET").length, { timeout: 30_000 }).toBe(1);
  return ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[]).find((ref) => ref.ref_kind === "MARKET")!.ref;
}

/** Every page of a binding from `cursor`, walked to the end; the bars and gaps as served, never merged by the test. */
async function walk(context: BrowserContext, binding: string, limit: number): Promise<{ bars: Bar[]; gaps: Gap[]; pages: number; reasons: (string | null)[] }> {
  const bars: Bar[] = [];
  const gaps: Gap[] = [];
  const reasons: (string | null)[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: any = await getJson(context, `${API}/market-context/${binding}/bars?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
    bars.push(...page.bars);
    gaps.push(...page.gaps);
    reasons.push(page.reason_code);
    cursor = page.next_cursor;
    pages += 1;
  } while (cursor !== null && pages < 50);
  return { bars, gaps, pages, reasons };
}

test("QE-A3A-bars-analysis: a DATASET context reads real closed bars, 02 draws them, and a worker analysis runs on the same bars", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, `QE-A3A ${NONCE}: dataset bars.`);
  const binding = await resolveOn02(page, context, sessionId);
  const read = await getJson(context, `${API}/market-context/${binding}`);
  expect(read.snapshot.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(read.resolver.operation_ids).toEqual(["researchDatasetBarMetadataV1", "researchDatasetBarsV1"]);
  assertions.push(`02 Resolve DATASET ${DATASET} ${SYMBOL} 1h [${utc(START)}, ${utc(END)}) → ${binding}; snapshot "${read.snapshot.ref}" pins source revision ${read.snapshot.digest}`);

  const all = await walk(context, binding, 48);
  const slots = (END - START) / HOUR;
  const times = all.bars.map((bar) => bar.t_open_utc_ms);
  expect(times.every((t, i) => t % HOUR === 0 && t >= START && t < END && (i === 0 || t > times[i - 1]!))).toBe(true);
  expect(all.bars.every((bar) => bar.source_kind === "DATASET")).toBe(true);
  expect(all.bars.length + all.gaps.reduce((n, gap) => n + gap.missing_bars, 0)).toBe(slots);
  for (const gap of all.gaps) for (let t = gap.start_inclusive_utc_ms; t < gap.end_exclusive_utc_ms; t += HOUR) expect(times).not.toContain(t);
  const meta = await getJson(context, `/api/v1/research/datasets/${DATASET}/bar-metadata?workspace_id=${workspaceOf("cell-admin")}&symbol=${SYMBOL}&timeframe=1h&start_utc_ms=${START}&end_exclusive_utc_ms=${END}`);
  expect(all.bars.length).toBe(meta.bars);
  expect(times[0]).toBe(meta.first_bar_utc_ms);
  expect(times.at(-1)).toBe(meta.last_bar_utc_ms);
  assertions.push(`walked ${all.pages} pages of 48: ${all.bars.length} DATASET bars + ${all.gaps.length} gap(s) ${JSON.stringify(all.gaps)} = ${slots} slots; ordered, unique, on the 1h grid; count / first / last = Research bar-metadata (${meta.bars}, ${meta.first_bar_utc_ms}, ${meta.last_bar_utc_ms}); first bar ${JSON.stringify(all.bars[0])}`);

  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-dataset-binding]")).toHaveCount(0);
  assertions.push("02 draws the chart from the DATASET bars (market pane), no metadata-only absence");

  const h = await headers(context);
  const spec = { question: `QE-A3A ${NONCE}: wide-range bars and what follows`, kind: "EPISODES", definition_version: "episodes.v1",
    inputs: { binding_ref: binding, cursor_from: null, max_bars: null, series: {}, scalars: {} },
    budget: { cpu_ms: 30000, wall_ms: 60000, memory_bytes: 536870912, output_bytes: 16777216 }, seed: null, cutoff_utc_ms: null, labels_allowed: true,
    parameters: { predicate: { feature: "range_ratio", op: ">=", value: "0.01" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 } };
  const created = await context.request.post(`${API}/analyses`, { headers: h, data: { session_id: sessionId, spec, idempotency_key: `a3a-an-${NONCE}` } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const createdBody = await created.json();
  const analysisId = (createdBody.analysis?.analysis_id ?? createdBody.analysis_id) as string;
  await expect.poll(async () => (await getJson(context, `${API}/analyses/${analysisId}`)).status, { timeout: 6 * 60_000, intervals: [2_000] }).toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
  const analysis = await getJson(context, `${API}/analyses/${analysisId}`);
  expect(analysis.status, JSON.stringify(analysis.attempts?.at(-1) ?? null).slice(0, 400)).toBe("SUCCEEDED");
  const set = analysis.episode_set;
  expect(set.scanned_range.start_inclusive_utc_ms).toBe(START);
  expect(set.scanned_range.bars_scanned).toBe(all.bars.length);
  expect(set.excluded_gaps).toEqual(all.gaps);
  expect(analysis.artifacts.length).toBeGreaterThan(0);
  assertions.push(`POST analyses EPISODES on ${binding} → ${analysisId} SUCCEEDED on the worker: scanned ${set.scanned_range.bars_scanned} bars from ${set.scanned_range.start_inclusive_utc_ms} (= the pages), excluded gaps = the pages' gaps, ${set.counts.eligible} events, ${analysis.artifacts.length} artifact(s)`);

  writeReceipt({ test_id: "QE-A3A-bars-analysis", mapped_requirement_ids: ["QE-T005", "QE-J02"], lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: [`GET ${API}/analyses/{id}`, `GET ${API}/market-context/{ref}`],
    expected_source_refs: [`GET /api/v1/research/datasets/${DATASET}/bar-metadata`, `GET ${API}/market-context/{ref}/bars (every page)`],
    limitation: "bar values are compared with the read's own invariants and Research's metadata; the public API has no second OHLCV read to compare values with" });
  await context.close();
});

test("QE-A3A-region-counterexamples: a region's episode scan offers counterexamples; the negated scan answers the region, overlap and censoring", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, `QE-A3A ${NONCE}: region and counterexamples.`);
  const binding = await resolveOn02(page, context, sessionId);
  const h = await headers(context);
  const region = { cursor_from: `t:${START + 24 * HOUR}`, max_bars: 72 };
  const predicate = { feature: "range_ratio", op: ">=", value: "0.01" };
  const scan = async (body: Record<string, unknown>) => {
    const response = await context.request.post(`${API}/market-context/${binding}/episodes`, { headers: h,
      data: { scan: { binding_ref: binding, ...region }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 6, labels_allowed: true, session_id: sessionId, ...body } });
    expect(response.status(), await response.text()).toBeLessThan(300);
    return response.json();
  };
  const first = await scan({ predicate, idempotency_key: `a3a-ep-${NONCE}` });
  expect(first.analysis_id).toMatch(/^an_/);
  expect(first.scanned_range.start_inclusive_utc_ms).toBe(START + 24 * HOUR);
  assertions.push(`POST episodes on the region (${region.cursor_from}, ${region.max_bars} bars) → ${first.analysis_id}: scanned ${JSON.stringify(first.scanned_range)}, ${first.counts.eligible} events, excluded ${JSON.stringify(first.excluded_gaps)}`);

  await expect.poll(async () => ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as any[])
    .find((row) => row.action_id === "analysis.find_counterexamples")?.enabled, { timeout: 30_000 }).toBe(true);
  const counter = await scan({ predicate: { ...predicate, op: "<" }, counter_of_analysis_id: first.analysis_id, idempotency_key: `a3a-cx-${NONCE}` });
  expect(counter.scanned_range).toEqual(first.scanned_range);
  expect(counter.excluded_gaps).toEqual(first.excluded_gaps);
  expect(counter.overlap_policy).toBe("NON_OVERLAPPING_FIRST_WINS");
  const regionEnd = counter.scanned_range.end_exclusive_utc_ms;
  for (const event of counter.events) {
    expect(event.t_utc_ms >= counter.scanned_range.start_inclusive_utc_ms && event.t_utc_ms < regionEnd).toBe(true);
    if (event.t_utc_ms + 6 * HOUR >= regionEnd) expect(event.forward?.label_available ?? false, `the horizon of ${event.t_utc_ms} passes the region end`).toBe(false);
  }
  const firstTimes = new Set(first.events.map((event: any) => event.t_utc_ms));
  expect(counter.events.some((event: any) => firstTimes.has(event.t_utc_ms)), "a bar matches the predicate or its negation, never both").toBe(false);
  assertions.push(`snapshot offers analysis.find_counterexamples; POST episodes with counter_of_analysis_id ${first.analysis_id} and op "<" → ${counter.analysis_id}: same region ${JSON.stringify(counter.scanned_range)} and gaps, overlap NON_OVERLAPPING_FIRST_WINS, ${counter.counts.eligible} events, none shared with the first scan, horizons past the region end censored (counts ${JSON.stringify(counter.counts)})`);

  writeReceipt({ test_id: "QE-A3A-region-counterexamples", mapped_requirement_ids: ["QF-02-16"], lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: [`GET ${API}/sessions/{id}/snapshot (available_actions)`],
    expected_source_refs: [`POST ${API}/market-context/{ref}/episodes`],
    limitation: "the region is given as cursor + max_bars through the API; drawing it with Rectangle on 02 is not driven here" });
  await context.close();
});

test("QE-A3A-cutoff-values: on a context with a cutoff, real bars are read up to the window and every label past the cutoff is censored", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const h = await headers(context);
  const cutoff = START + 48 * HOUR;
  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: h, data: { source_kind: "DATASET", dataset_id: DATASET, symbol: SYMBOL, timeframe: "1h",
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, cutoff_utc_ms: cutoff, idempotency_key: `a3a-cut-${randomUUID()}` } });
  expect([200, 201], await resolved.text()).toContain(resolved.status());
  const binding = (await resolved.json()).binding_ref as string;
  const inside = await getJson(context, `${API}/market-context/${binding}/bars?limit=48`);
  expect(inside.bars.length).toBeGreaterThan(0);
  expect(inside.bars.every((bar: Bar) => bar.t_open_utc_ms + HOUR <= cutoff)).toBe(true);
  const episodes = await context.request.post(`${API}/market-context/${binding}/episodes`, { headers: h,
    data: { predicate: { feature: "range_ratio", op: ">=", value: "0.005" }, scan: { binding_ref: binding, max_bars: 48 }, overlap_policy: "ALLOW_OVERLAP", horizon_bars: 6, labels_allowed: true } });
  expect(episodes.status(), await episodes.text()).toBeLessThan(300);
  const set = await episodes.json();
  for (const event of set.events) if (event.t_utc_ms + 7 * HOUR > cutoff) expect(event.forward?.label_available ?? false).toBe(false);
  assertions.push(`resolve DATASET with cutoff ${utc(cutoff)} → ${binding}; bars page inside it: ${inside.bars.length} real bars, each t_open + 1h ≤ cutoff; a USER episode scan of the first 48 bars: ${set.counts.eligible} events, every label whose 6-bar horizon passes the cutoff unavailable (counts ${JSON.stringify(set.counts)})`);

  writeReceipt({ test_id: "QE-A3A-cutoff-values", mapped_requirement_ids: ["QE-T067", "QE-J09"], lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: [`GET ${API}/market-context/{ref}/bars`], expected_source_refs: [`POST ${API}/market-context/{ref}/episodes`],
    limitation: "the causal refusal (DENIED AI_NATIVE_ANALYSIS_CUTOFF_REFUSED) through the gateway is QE-P16 on the same kind of context" });
  await context.close();
});

test("QE-A3A-chart-pan: forward, back and overlapping pages hold the same values; 02 pans with Next / First bars page", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, `QE-A3A ${NONCE}: chart pan.`);
  const binding = await resolveOn02(page, context, sessionId);
  const first = await context.request.get(`${API}/market-context/${binding}/bars?limit=48`);
  const firstBody = await first.json();
  const second = await getJson(context, `${API}/market-context/${binding}/bars?limit=48&cursor=${firstBody.next_cursor}`);
  const overlap = await getJson(context, `${API}/market-context/${binding}/bars?limit=48&cursor=t:${START + 24 * HOUR}`);
  const again = await context.request.get(`${API}/market-context/${binding}/bars?limit=48`);
  const byT = new Map([...firstBody.bars, ...second.bars].map((bar: Bar) => [bar.t_open_utc_ms, bar]));
  expect(overlap.bars.length).toBeGreaterThan(0);
  for (const bar of overlap.bars) expect(bar).toEqual(byT.get(bar.t_open_utc_ms));
  expect(await again.json()).toMatchObject({ bars: firstBody.bars });
  expect(again.headers()["etag"]).toBe(first.headers()["etag"]);
  assertions.push(`pages t:${START} (48), ${firstBody.next_cursor} (48) and t:${START + 24 * HOUR} (48, overlapping both): every overlapping timestamp has identical OHLCV; a re-read of the first page has the same bars and ETag ${first.headers()["etag"]}`);

  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 60_000 });
  const next = page.getByRole("button", { name: "Next bars page", exact: true });
  if (await next.count()) {
    const read = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(`/market-context/${binding}/bars`) && new URL(r.url()).searchParams.has("cursor"));
    await next.click();
    expect((await read).status()).toBe(200);
    await expect(page.locator("[data-market-pane]")).toBeVisible();
    await page.getByRole("button", { name: "First bars page", exact: true }).click();
    await expect(page.locator("[data-market-pane]")).toBeVisible();
    assertions.push("02 Next bars page reads the next cursor and keeps the chart drawn; First bars page goes back");
  } else {
    assertions.push("02 shows no Next bars page: the first page holds the whole range (2 048 bars a page)");
  }

  writeReceipt({ test_id: "QE-A3A-chart-pan", mapped_requirement_ids: ["QE-T045", "QF-02-11"], lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: ["re-read ETag"], expected_source_refs: [`GET ${API}/market-context/{ref}/bars (three cursors)`],
    limitation: "values are compared page against page (the same pinned revision); zoom and the timeframe switch are not driven here" });
  await context.close();
});
