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
 * reads those cursors and keeps the chart drawn; a re-read gives the same ETag. A3-W3C (QF-SH-27): then the person's wheel zoom, Shift-drag
 * pan, Go to date and % / log on the same chart, each checked by the bar inspector's printed OHLCV against GET bars at that timestamp, and
 * Switch timeframe (resolve at 4h, the MARKET pin moved by context.update, the same source revision) with the 4h values against its GET bars.
 *
 * A3-W3C (QF-02-16): QE-A3A-region-counterexamples then clicks Find counterexamples on the region's analysis card and in 02's Actions; each
 * scan the click posts is compared with GET analyses and with the same scan asked without a session (nothing persisted).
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

  /* A3-W3C (QF-02-16): the person's two controls on 02 — the region card's Find counterexamples, then Actions › Find counterexamples. */
  const negated: Record<string, string> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">" };
  const clicked = async (what: string, of: { analysis_id: string; predicate: { op: string } }, click: () => Promise<void>) => {
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/market-context/${binding}/episodes`, { timeout: 60_000 });
    await click();
    const response = await posted;
    const set = await response.json();
    expect(response.status(), JSON.stringify(set).slice(0, 300)).toBeLessThan(300);
    const sent = response.request().postDataJSON() as Record<string, any>;
    expect(sent).toMatchObject({ counter_of_analysis_id: of.analysis_id, session_id: sessionId, predicate: { ...predicate, op: negated[of.predicate.op] }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS",
      scan: { binding_ref: binding, ...region } });
    expect(set.analysis_id).toMatch(/^an_/);
    /* The server's own read of what it persisted. */
    const read = await getJson(context, `${API}/analyses/${set.analysis_id}`);
    expect(read.status).toBe("SUCCEEDED");
    expect(read.episode_set.counts).toEqual(set.counts);
    expect(read.episode_set.scanned_range).toEqual(set.scanned_range);
    expect(read.episode_set.events.map((event: any) => event.t_utc_ms)).toEqual(set.events.map((event: any) => event.t_utc_ms));
    /* The same scan asked without a session (not persisted, no counterexample gate): the same events on the same bars. */
    const { session_id: _session, idempotency_key: _key, counter_of_analysis_id: _of, ...plain } = sent;
    const again = await context.request.post(`${API}/market-context/${binding}/episodes`, { headers: h, data: plain });
    expect(again.status(), await again.text()).toBeLessThan(300);
    const independent = await again.json();
    expect(independent.analysis_id ?? null).toBeNull();
    expect(independent.scanned_range).toEqual(set.scanned_range);
    expect(independent.counts).toEqual(set.counts);
    expect(independent.events.map((event: any) => [event.t_utc_ms, event.feature_value])).toEqual(set.events.map((event: any) => [event.t_utc_ms, event.feature_value]));
    assertions.push(`${what} → POST episodes counter_of ${of.analysis_id}, op "${sent.predicate.op}" on the region → ${set.analysis_id} ${response.status()}: GET analyses SUCCEEDED with the same counts ${JSON.stringify(set.counts)}, range and events; the same scan without a session answers the same ${set.events.length} events`);
    return { analysis_id: set.analysis_id as string, predicate: sent.predicate as { op: string } };
  };

  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  const firstCard = page.locator(`[data-analysis-card='${first.analysis_id}']`);
  await expect(firstCard).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  const cardButton = firstCard.getByRole("group", { name: `Actions of ${first.analysis_id}` }).getByRole("button", { name: "Find counterexamples", exact: true });
  await expect(cardButton).toBeEnabled({ timeout: 30_000 });
  const fromCard = await clicked(`the card of ${first.analysis_id} › Find counterexamples`, { analysis_id: first.analysis_id, predicate }, () => cardButton.click());

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  const row = async () => ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).available_actions as any[]).find((item) => item.action_id === "analysis.find_counterexamples");
  await expect.poll(async () => (await row())?.target_ref, { timeout: 30_000 }).toBe(fromCard.analysis_id);
  expect((await row()).enabled).toBe(true);
  await expect(page.locator(`[data-analysis-card='${fromCard.analysis_id}']`)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const actionsRow = page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Find counterexamples", exact: true });
  await expect(actionsRow).toBeEnabled();
  const fromActions = await clicked(`02 Actions › Find counterexamples (the snapshot row names ${fromCard.analysis_id}, the newest finished episode analysis)`, fromCard, () => actionsRow.click());

  await page.reload();
  for (const id of [fromCard.analysis_id, fromActions.analysis_id]) await expect(page.locator(`[data-analysis-card='${id}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  const listed = ((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[]).map((item) => item.analysis_id);
  expect(listed).toEqual(expect.arrayContaining([first.analysis_id, counter.analysis_id, fromCard.analysis_id, fromActions.analysis_id]));
  const persisted = `page.reload(): the cards of ${fromCard.analysis_id} and ${fromActions.analysis_id} read SUCCEEDED; GET analyses?session_id lists all four scans`;

  writeReceipt({ test_id: "QE-A3A-region-counterexamples", mapped_requirement_ids: ["QF-02-16"], lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: [`GET ${API}/sessions/{id}/snapshot (available_actions)`, persisted],
    expected_source_refs: [`POST ${API}/market-context/{ref}/episodes`, `GET ${API}/analyses/{id} (episode_set)`, "the same scan without a session (POST episodes, not persisted)"],
    limitation: "the region is given as cursor + max_bars through the API (setup of the first two scans); drawing a range with Rectangle on 02 is QE-W3C-preview-02" });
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

  /* A3-W3C (QF-SH-27): the person's view gestures on the same chart; every printed value per timestamp stays the GET bars value. */
  const reference = await barsByT(context, binding);
  const allBars = page.getByRole("group", { name: "Chart view", exact: true }).getByRole("button", { name: "all bars", exact: true });
  if (await allBars.isEnabled()) await allBars.click(); // a saved chart_view range (QF-BE-12) may open the chart zoomed
  await expect.poll(async () => shownText(page)).toMatch(/^all \d+ bars$/);
  const count = /^all (\d+) bars$/.exec(await shownText(page))![1]!;
  expect(Number(count), "the chart draws every bar GET bars returned").toBe(reference.size);
  const checked = async (what: string, position?: number) => {
    if (position !== undefined) await priceHit(page, position).hover();
    const seen = await inspected(page);
    const bar = reference.get(seen.t);
    expect(bar, `${what}: the bar under the cursor ${utc(seen.t)} is a GET bars timestamp`).toBeTruthy();
    expect(seen.ohlc, `${what}: OHLC at ${utc(seen.t)}`).toBe(`${bar!.open} / ${bar!.high} / ${bar!.low} / ${bar!.close}`);
    expect(seen.volume, `${what}: volume at ${utc(seen.t)}`).toBe(bar!.volume);
    return seen.t;
  };
  const visibleHits = async () => (await page.locator("[data-chart-pane='price'] rect[data-hit]").evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("data-hit"))))).sort((a, b) => a - b);

  /* Wheel zoom: the plot keeps the plain wheel for scrolling when its panes scroll, so Ctrl+wheel zooms there (the gesture note says so). */
  const box = (await plot(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(80, box.height / 3));
  const scrolls = (await plot(page).getAttribute("data-chart-fit")) === "scroll";
  if (scrolls) await page.keyboard.down("Control");
  for (let notch = 0; notch < 2; notch += 1) await page.mouse.wheel(0, -100);
  if (scrolls) await page.keyboard.up("Control");
  await expect.poll(async () => shownText(page)).toMatch(new RegExp(`^bars \\d+–\\d+ of ${count}$`));
  const zoomed = /^bars (\d+)–(\d+)/.exec(await shownText(page))!;
  const zoomWidth = Number(zoomed[2]) - Number(zoomed[1]);
  expect(zoomWidth + 1).toBeLessThan(Number(count));
  const hits = await visibleHits();
  const zoomT = await checked("after wheel zoom", hits[Math.floor(hits.length / 2)]);
  assertions.push(`wheel zoom (2 notches${scrolls ? " with Ctrl, the panes scroll" : ""}) → "${await shownText(page)}"; the bar under the cursor ${utc(zoomT)} prints the GET bars OHLCV`);

  /* Shift-drag pan: dragging the grabbed bar right moves the window earlier, same width. */
  const fromBefore = (await plot(page).getAttribute("data-visible-from"))!;
  const grab = hits[Math.floor(hits.length / 2)]!;
  const target = hits[Math.min(hits.length - 1, Math.floor(hits.length / 2) + 6)]!;
  const a = (await priceHit(page, grab).boundingBox())!;
  const b = (await priceHit(page, target).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(plot(page)).toHaveAttribute("data-chart-pan", "idle");
  const fromAfter = (await plot(page).getAttribute("data-visible-from"))!;
  expect(Date.parse(fromAfter), `Shift-drag right from ${fromBefore}`).toBeLessThan(Date.parse(fromBefore));
  const panned = /^bars (\d+)–(\d+)/.exec(await shownText(page))!;
  expect(Number(panned[2]) - Number(panned[1])).toBe(zoomWidth);
  expect(await page.locator("[data-selected-range]").count(), "a Shift-drag pans, it selects no range").toBe(0);
  const panT = await checked("after Shift-drag pan", (await visibleHits())[0]);
  assertions.push(`Shift-drag on the price pane → visible from ${fromBefore} to ${fromAfter} ("${await shownText(page)}", same width, no range selected); the first visible bar ${utc(panT)} prints the GET bars OHLCV`);

  /* Go to date (UTC): the cursor lands on that bar. */
  const goal = [...reference.keys()].sort((x, y) => x - y)[40]!;
  await page.getByRole("textbox", { name: "Go to date (UTC)" }).fill(utc(goal));
  await page.getByRole("form", { name: "Go to date" }).getByRole("button", { name: "Go to date", exact: true }).click();
  await expect.poll(async () => (await inspected(page)).t).toBe(goal);
  await checked("after Go to date");
  expect(Date.parse((await plot(page).getAttribute("data-visible-from"))!)).toBeLessThanOrEqual(goal);
  expect(Date.parse((await plot(page).getAttribute("data-visible-to"))!)).toBeGreaterThan(goal);
  assertions.push(`Go to date ${utc(goal)} → the cursor bar is ${utc(goal)}, inside the visible window, and prints the GET bars OHLCV`);

  /* % and log re-place the market pane only: the printed values and the pane's high / low text stay the source's. */
  const extremes = async () => ((await page.locator("[data-chart-pane='price'] .an-cs-extremes").textContent()) ?? "").trim();
  const priceExtremes = await extremes();
  const scaleButton = (name: string) => page.getByRole("group", { name: "Price scale", exact: true }).getByRole("button", { name, exact: true });
  for (const mode of ["%", "log"]) {
    if (await scaleButton(mode).isDisabled()) {
      assertions.push(`${mode}: disabled (${await scaleButton(mode).getAttribute("title")})`);
      continue;
    }
    await scaleButton(mode).click();
    await expect(scaleButton(mode)).toHaveAttribute("aria-pressed", "true");
    expect(await extremes()).toBe(priceExtremes);
    expect((await inspected(page)).t).toBe(goal);
    await checked(`on ${mode}`);
    assertions.push(`${mode} pressed: the pane still prints "${priceExtremes}" and the cursor bar ${utc(goal)} the GET bars OHLCV`);
  }
  await scaleButton("price").click();
  await expect(scaleButton("price")).toHaveAttribute("aria-pressed", "true");

  /* Switch timeframe: market-context/resolve at 4h, then the MARKET pin moves to it (context.update). */
  const old = await getJson(context, `${API}/market-context/${binding}`);
  const timeframe = page.getByRole("group", { name: "Timeframe", exact: true });
  await expect(timeframe).toHaveAttribute("data-chart-timeframe", "1h");
  await timeframe.getByRole("combobox", { name: "Timeframe" }).selectOption("4h");
  const resolve = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/market-context/resolve"));
  const repin = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await timeframe.getByRole("button", { name: "Switch timeframe", exact: true }).click();
  const resolved = await resolve;
  expect([200, 201], await resolved.text()).toContain(resolved.status());
  const resolveBody = resolved.request().postDataJSON() as { source_kind: string; dataset_id: string; symbol: string; timeframe: string; range: unknown };
  expect(resolveBody).toMatchObject({ source_kind: "DATASET", dataset_id: DATASET, symbol: SYMBOL, timeframe: "4h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END } });
  const fourHour = (await resolved.json()).binding_ref as string;
  const pinned = await repin;
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  expect(pinned.request().postDataJSON()).toMatchObject({ pin: [{ ref_kind: "MARKET", ref: fourHour }], unpin: expect.arrayContaining([{ ref_kind: "MARKET", ref: binding }]) });
  const markets = ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "MARKET");
  expect(markets).toEqual([{ ref_kind: "MARKET", ref: fourHour }]);
  const now4h = await getJson(context, `${API}/market-context/${fourHour}`);
  expect(now4h.timeframe).toBe("4h");
  expect(now4h.snapshot.digest, "the same pinned source revision").toBe(old.snapshot.digest);
  await expect(page.getByRole("group", { name: "Timeframe", exact: true })).toHaveAttribute("data-chart-timeframe", "4h", { timeout: 60_000 });
  const reference4h = await barsByT(context, fourHour);
  expect([...reference4h.keys()].every((t) => t % (4 * HOUR) === 0)).toBe(true);
  /* The chart redraws once the 4h page is read: hover until the cursor bar is one of the 4h binding's own bars. */
  await expect.poll(async () => {
    const hits4h = await visibleHits();
    if (hits4h.length === 0 || hits4h.length > reference4h.size) return false;
    await priceHit(page, hits4h[Math.floor(hits4h.length / 2)]!).hover();
    return reference4h.has((await inspected(page)).t);
  }, { timeout: 60_000 }).toBe(true);
  const seen4h = await inspected(page);
  const bar4h = reference4h.get(seen4h.t)!;
  expect(seen4h.ohlc, `4h OHLC at ${utc(seen4h.t)}`).toBe(`${bar4h.open} / ${bar4h.high} / ${bar4h.low} / ${bar4h.close}`);
  expect(seen4h.volume).toBe(bar4h.volume);
  const fourT = seen4h.t;
  await page.reload();
  await expect(page.getByRole("group", { name: "Timeframe", exact: true })).toHaveAttribute("data-chart-timeframe", "4h", { timeout: 60_000 });
  assertions.push(`Switch timeframe 1h → 4h → POST resolve ${resolved.status()} ${fourHour} (same dataset, symbol and UTC range), PATCH context pins MARKET ${fourHour} and unpins ${binding}; snapshot pins only ${fourHour}; GET market-context/${fourHour}: 4h, source revision ${now4h.snapshot.digest} = the 1h binding's; the 4h bar ${utc(fourT)} prints the GET bars OHLCV of ${fourHour}; after page.reload() the chart is 4h`);

  writeReceipt({ test_id: "QE-A3A-chart-pan", mapped_requirement_ids: ["QE-T045", "QF-02-11", "QF-SH-27"], lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["re-read ETag", `GET ${API}/sessions/{id}/snapshot: the MARKET pin after Switch timeframe`, "page.reload(): the chart reads the 4h pin"],
    expected_source_refs: [`GET ${API}/market-context/{ref}/bars (three cursors; every page of the 1h and the 4h binding)`, `GET ${API}/market-context/{ref}`, "POST market-context/resolve and PATCH context bodies"],
    limitation: "zoom, pan, Go to date and the price scale are display only (nothing is written); the 01 RANGE presets of QF-SH-27 are QE-P19D-chart-absence" });
  await context.close();
});

/* A3-W3C (QF-SH-27) · the chart's own words, read as a person reads them. */
async function barsByT(context: BrowserContext, binding: string): Promise<Map<number, Bar>> {
  const all = await walk(context, binding, 2048);
  return new Map(all.bars.map((bar) => [bar.t_open_utc_ms, bar]));
}
const plot = (page: Page) => page.locator("[data-chart-plot]");
const shownText = async (page: Page) => ((await page.locator("[data-view-shown]").textContent()) ?? "").trim();
const priceHit = (page: Page, position: number) => page.locator(`[data-chart-pane='price'] rect[data-hit='${position}']`);

/** The bar inspector under the chart: the cursor bar's open time and the market layer's OHLC / volume, as printed. */
async function inspected(page: Page): Promise<{ t: number; ohlc: string | null; volume: string | null }> {
  const rows = page.locator("[data-chart-inspector] .an-cs-inspector-row");
  const value = async (key: string) => {
    const row = rows.filter({ has: page.locator("dt", { hasText: new RegExp(`^${key}$`) }) }).first();
    return (await row.count()) === 0 ? null : ((await row.locator("dd").textContent()) ?? "").trim();
  };
  const bar = (await value("bar")) ?? "";
  const stamp = /· (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/.exec(bar)?.[1];
  return { t: stamp ? Date.parse(`${stamp}:00Z`) : Number.NaN, ohlc: await value("ohlc"), volume: await value("volume") };
}
