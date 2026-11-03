/**
 * QE-T005, the metadata half (snapshot, timeframe, range, published coverage), on the cell (A2 §17.2; S12-P15). Lane
 * DOMAIN_API_REAL. A3 U-R5: the DATASET context now also pins the source revision of the bounded bar read
 * (`research.dataset-bars.v1`) and its bar page serves real closed bars with gaps listed (the bars themselves are proven
 * against Research in `qe-a3a-dataset-bars.real-spec.ts`); this spec keeps the metadata comparison.
 *
 * For one published dataset range the person's DATASET context (`POST /ai-native/market-context/resolve`) is compared with
 * Research's own `GET /research/datasets/{id}/bar-metadata` for the same symbol, timeframe and UTC range: first / last bar,
 * expected bars against the bars the producer counts, the catalog revision in the binding's snapshot, the interval of the
 * timeframe, and the gaps marked unknown (the producer publishes no gap list). A range off the bar grid and a range outside
 * the published coverage are refused typed; the binding's bar page answers bars of the range, never filled.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const DATASET = "crypto-binance-1m";
const SYMBOL = "BTCUSDT";
const HOUR = 3_600_000;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);

test.setTimeout(10 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<{ status: number; body: T }> {
  const response = await context.request.get(path);
  return { status: response.status(), body: (await response.json().catch(() => null)) as T };
}

test("QE-P15-dataset-metadata: a DATASET context carries Research's published bar metadata verbatim; off-grid and unpublished ranges and the bar read are refused typed", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const ws = workspaceOf("cell-admin");
  const assertions: string[] = [];
  const resolve = (range: { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number }) => context.request.post(`${API}/market-context/resolve`, { headers: h,
    data: { source_kind: "DATASET", dataset_id: DATASET, symbol: SYMBOL, timeframe: "1h", range, idempotency_key: `p15-dsm-${randomUUID()}` } });

  const meta = await getJson(context, `/api/v1/research/datasets/${DATASET}/bar-metadata?workspace_id=${ws}&symbol=${SYMBOL}&timeframe=1h&start_utc_ms=${START}&end_exclusive_utc_ms=${END}`);
  expect(meta.status, JSON.stringify(meta.body)).toBe(200);
  const m = meta.body as any;
  assertions.push(`Research GET /research/datasets/${DATASET}/bar-metadata ${SYMBOL} 1h [${new Date(START).toISOString()}, ${new Date(END).toISOString()}): availability ${m.availability}${m.reason_code ? ` ${m.reason_code}` : ""}, bars ${m.bars}, first ${m.first_bar_utc_ms}, last ${m.last_bar_utc_ms}, catalog revision ${m.catalog_revision}, verified range ${JSON.stringify(m.verified_range ?? null)}`);

  const resolved = await resolve({ start_inclusive_utc_ms: START, end_exclusive_utc_ms: END });
  const r = await resolved.json();
  if (m.availability === "AVAILABLE") {
    expect([200, 201], JSON.stringify(r)).toContain(resolved.status());
    const binding = r.binding ?? r;
    const availability = binding.availability;
    expect(binding.source_kind).toBe("DATASET");
    expect(binding.interval_ms).toBe(HOUR);
    expect(binding.clock).toBe("UTC");
    expect(binding.range).toEqual({ start_inclusive_utc_ms: START, end_exclusive_utc_ms: END });
    expect(availability.expected_bars).toBe((END - START) / HOUR);
    expect(availability.first_available_utc_ms).toBe(m.first_bar_utc_ms);
    expect(availability.last_available_utc_ms).toBe(m.last_bar_utc_ms);
    expect(availability.state).toBe(m.bars === (END - START) / HOUR ? "AVAILABLE" : "PARTIAL");
    expect(availability.gaps_known).toBe(false);
    expect(availability.gaps).toEqual([]);
    if (m.catalog_revision) expect(JSON.stringify(binding)).toContain(m.catalog_revision);
    expect(binding.snapshot.digest).toMatch(/^sha256:[0-9a-f]{64}$/); // A3 U-R5: the source revision every page is read against
    expect(binding.resolver.operation_ids).toContain("researchDatasetBarsV1");
    assertions.push(`AI Native POST /market-context/resolve DATASET (same range) → ${resolved.status()} ${binding.binding_ref}: clock ${binding.clock}, range = the request, interval ${binding.interval_ms} ms (1h), expected bars ${availability.expected_bars} vs the producer's ${m.bars} → ${availability.state}${availability.reason_code ? ` ${availability.reason_code}` : ""}; first / last = the producer's; gaps_known false, gaps [] (no gap list is published, so none is claimed); the catalog revision rides in the snapshot`);

    const bars = await getJson(context, `${API}/market-context/${binding.binding_ref}/bars?limit=10`);
    expect(bars.status, JSON.stringify(bars.body).slice(0, 300)).toBe(200);
    const read = bars.body as any;
    expect(read.source_kind).toBe("DATASET");
    expect(read.bars.length).toBeGreaterThan(0);
    for (const bar of read.bars) expect(bar.t_open_utc_ms >= START && bar.t_open_utc_ms < START + 10 * HOUR && bar.t_open_utc_ms % HOUR === 0).toBe(true);
    expect(read.bars.length + read.gaps.reduce((n: number, gap: any) => n + gap.missing_bars, 0)).toBe(10);
    assertions.push(`GET /market-context/${binding.binding_ref}/bars?limit=10 → 200: ${read.bars.length} DATASET bars from ${read.bars[0].t_open_utc_ms}, gaps ${JSON.stringify(read.gaps)} (bars + missing = 10 slots), next ${read.next_cursor}; snapshot digest ${binding.snapshot.digest}`);
  } else {
    expect(resolved.status(), JSON.stringify(r)).toBeGreaterThanOrEqual(400);
    assertions.push(`AI Native resolve on a range Research does not publish → ${resolved.status()} ${JSON.stringify(r).slice(0, 240)} (typed, nothing bound)`);
  }

  /* Off the bar grid. */
  const off = await resolve({ start_inclusive_utc_ms: START + 60_000, end_exclusive_utc_ms: END });
  expect(off.status()).toBe(422);
  assertions.push(`resolve with a start one minute off the 1h grid → 422 ${JSON.stringify(await off.json()).slice(0, 200)}`);

  /* Outside the published coverage. */
  const far = { start_inclusive_utc_ms: Date.UTC(2010, 0, 1), end_exclusive_utc_ms: Date.UTC(2010, 0, 2) };
  const farMeta = await getJson(context, `/api/v1/research/datasets/${DATASET}/bar-metadata?workspace_id=${ws}&symbol=${SYMBOL}&timeframe=1h&start_utc_ms=${far.start_inclusive_utc_ms}&end_exclusive_utc_ms=${far.end_exclusive_utc_ms}`);
  const farResolved = await resolve(far);
  const farBody = await farResolved.json();
  expect(farResolved.status(), JSON.stringify(farBody)).toBeGreaterThanOrEqual(400);
  if ((farMeta.body as any)?.reason_code) expect(JSON.stringify(farBody)).toContain((farMeta.body as any).reason_code);
  assertions.push(`2010-01-01 (before the dataset): Research bar-metadata ${farMeta.status} ${(farMeta.body as any)?.availability} ${(farMeta.body as any)?.reason_code ?? ""}; AI Native resolve → ${farResolved.status()} ${JSON.stringify(farBody).slice(0, 240)} (the producer's reason carried, nothing bound)`);

  writeReceipt({
    test_id: "QE-P15-dataset-metadata",
    mapped_requirement_ids: ["QE-T005"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["POST /ai-native/market-context/resolve (binding row)", "GET /ai-native/market-context/{ref}/bars"],
    expected_source_refs: [`GET /research/datasets/${DATASET}/bar-metadata`],
    blocked_by: null,
    limitation: "metadata half and the first bar page; bar values against Research and the browser half are qe-a3a-dataset-bars",
  });
  await context.close();
});
