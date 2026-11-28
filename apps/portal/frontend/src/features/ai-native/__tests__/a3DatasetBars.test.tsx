/**
 * A3 U-R5 · DATASET bars on the AI Native surfaces.
 *
 * Proves: a DATASET binding whose resolve pinned the source revision
 * (`researchDatasetBarsV1`, snapshot digest) is read and drawn like any other
 * market context (02 chart asks for its bars page and draws it, the candle
 * form builds a spec on it, bar columns are declared inputs); a DATASET
 * binding bound before bars were readable keeps the typed "metadata only"
 * absence and asks for no bars. The bars here are the shared FIXTURE-shaped
 * test rows relabelled DATASET (unit test only).
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiNativeModule } from "../AiNativeModule";
import { barsKindText, barsReadable, buildSpec, EMPTY_FORM, formulaHelp, scansWholeBinding } from "../state/writeIndicator";
import { barsPage, json, listPage, marketBinding, MKT, readFixture, session, SID } from "./fixtures";

const DIGEST = `sha256:${"a".repeat(64)}`;
const READABLE = marketBinding({ source_kind: "DATASET", dataset_id: "crypto-binance-1m",
  snapshot: { ref: "dataset crypto-binance-1m binance_perpetual_spot_quarterly · index not published", digest: DIGEST },
  resolver: { operation_ids: ["researchDatasetBarMetadataV1", "researchDatasetBarsV1"] } });
const LEGACY = marketBinding({ source_kind: "DATASET", dataset_id: "crypto-binance-1m", snapshot: { ref: "dataset crypto-binance-1m", digest: null },
  resolver: { operation_ids: ["researchDatasetBarMetadataV1"] } });
const DATASET_PAGE = barsPage({ source_kind: "DATASET", bars: barsPage().bars.map((bar) => ({ ...bar, source_kind: "DATASET" as const })) });

let urls: string[] = [];

function serve(binding: typeof READABLE) {
  urls = [];
  const fixture = readFixture("historical");
  const withMarket = { ...fixture, snapshot: { ...fixture.snapshot, context: { ...fixture.snapshot.context,
    pinned_refs: [...fixture.snapshot.context.pinned_refs, { ref_kind: "MARKET" as const, ref: MKT }] } } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.includes(`/market-context/${MKT}/bars`)) return json(200, DATASET_PAGE);
    if (url.includes(`/market-context/${MKT}`)) return json(200, binding);
    if (url.includes("/exposures")) return json(200, withMarket.exposures);
    if (url.includes("/profiles/")) return json(200, withMarket.profile);
    if (url.includes("/snapshot")) return json(200, withMarket.snapshot);
    if (url.includes("/activity")) return json(200, { schema_version: "ai_native.activity_page.v1", session_id: SID, items: [], next_after_seq: null, has_more: false, event_cursor: 0, as_of_utc_ms: 1 });
    if (url.startsWith("/api/v1/quantbt/runs") || url.startsWith("/api/v1/research/runs")) return json(404, { code: "NOT_FOUND" });
    return json(200, listPage([session()]));
  }));
}

function renderRead() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/research/quantbt/ai-native/read-results/${SID}`]}>
        <Routes><Route path="/research/quantbt/ai-native/*" element={<AiNativeModule />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("A3 U-R5 · which bindings have readable bars", () => {
  it("a DATASET binding is readable only when its resolve pinned the source revision", () => {
    expect(barsReadable(marketBinding())).toBe(true);
    expect(barsReadable(READABLE)).toBe(true);
    expect(barsReadable(LEGACY)).toBe(false);
    expect(barsReadable({ ...READABLE, snapshot: { ...READABLE.snapshot, digest: null } })).toBe(false);
    expect(barsKindText(READABLE)).toBe("dataset bars");
    expect(barsKindText(LEGACY)).toBe("dataset metadata only");
  });

  it("the candle form builds a spec on a readable DATASET context and declares its bar columns; a legacy one stays blocked", () => {
    const built = buildSpec({ ...EMPTY_FORM, question: "q", value: "0.5" }, READABLE, null);
    expect(built.kind).toBe("ok");
    expect(built.kind === "ok" && built.spec.inputs.binding_ref).toBe(MKT);
    expect(formulaHelp(READABLE).inputs).toContain("open high low close volume");
    expect(scansWholeBinding(READABLE, null)).toBe(true);
    expect(buildSpec({ ...EMPTY_FORM, question: "q", value: "0.5" }, LEGACY, null)).toEqual({ kind: "blocked", reason: "dataset bindings are metadata only here · choose a VENUE or FIXTURE context" });
    expect(scansWholeBinding(LEGACY, null)).toBe(false);
  });
});

describe("A3 U-R5 · 02 chart on a DATASET context", () => {
  it("reads the bars page of a readable DATASET binding and draws it", async () => {
    serve(READABLE);
    renderRead();
    await waitFor(() => expect(document.querySelector("[data-read-chart]")).not.toBeNull());
    expect(urls.some((url) => url.includes(`/market-context/${MKT}/bars`))).toBe(true);
    expect(document.querySelector("[data-chart-bound]")?.textContent).toMatch(/^BTCUSDT 1h · \d+ bars · dataset$/);
  });

  it("a DATASET binding bound before bars were readable keeps the metadata-only absence and asks for no bars", async () => {
    serve(LEGACY);
    renderRead();
    await waitFor(() => expect(document.querySelector("[data-chart-status]")?.textContent).toContain("chart · dataset metadata only · bars are not read here"));
    expect(urls.some((url) => url.includes(`/market-context/${MKT}/bars`))).toBe(false);
    expect(document.querySelector("[data-read-chart]")).toBeNull();
  });
});
