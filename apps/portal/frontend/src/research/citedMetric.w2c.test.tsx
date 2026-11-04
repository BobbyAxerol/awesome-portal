/**
 * A3-W2C F48: a finding's evidence locator opens the Hub at the metric it cites.
 *
 * The real Hub route (`EvidenceFlowRoute`) on a real Hub body (`w3bRealWfo.fixture.json`, served by the stubbed fetch;
 * every other read is refused): a HISTORICAL `metrics` or `oos_performance` locator of this run focuses that registry's
 * tile once and the line says so; a metric this Hub does not draw, a lane or registry the Summary does not show, and
 * another run's locator each say the Hub opens at the run's head and mark nothing; with no locator nothing is marked
 * or said (the finding's own button carries the fixed fallback, `NO_METRIC_LOCATOR`).
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NO_METRIC_LOCATOR } from "../features/ai-native/state/returnContext";
import type { EvidenceHub } from "./evidenceClient";
import { EvidenceFlowRoute, HUB_OPENS_AT_HEAD } from "./EvidenceFlowRoute";
import { forgetRunLabels } from "./runLabels";

const HUB = (JSON.parse(readFileSync(join(process.cwd(), "src", "research", "w3bRealWfo.fixture.json"), "utf8")) as { hub_evidence: EvidenceHub }).hub_evidence;
const RUN = HUB.run_id;
const HUB_URL = `/research/quantbt/runs/${RUN}/evidence`;
const FROM_05 = { origin: "ai_native_read", ref: "ses_w2c_f48" };
const locator = (path: string, run = RUN) => `${run}@UNREVISIONED#${path}`;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  forgetRunLabels();
  window.history.replaceState(null, "", "/");
});

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hubWith(state: unknown) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return url.split("?")[0] === `/api/v1/quantbt/runs/${RUN}/evidence` ? answer(HUB) : answer({ error: { code: "NOT_FOUND" } }, 404);
  });
  window.history.pushState({ usr: state, key: "w2cf48", idx: 1 }, "", HUB_URL);
  const mounted = render(
    <BrowserRouter>
      <Routes>
        <Route path="/research/quantbt/runs/:runId/evidence" element={<EvidenceFlowRoute />} />
      </Routes>
    </BrowserRouter>,
  );
  await waitFor(() => expect(mounted.container.querySelector("[data-metrics]")).not.toBeNull());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return mounted.container;
}

const line = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-cited-evidence]");

describe("A3-W2C F48 · the Hub opens at the cited metric", () => {
  it("a `metrics` locator of this run focuses that tile once and says so", async () => {
    const container = await hubWith({ return_context: { ...FROM_05, cited: locator("HISTORICAL/metrics/MAX_DRAWDOWN_FRACTION") } });
    const marked = container.querySelectorAll("[data-cited-focus]");
    expect(marked).toHaveLength(1);
    expect(marked[0]!.getAttribute("data-metric")).toBe("MAX_DRAWDOWN_FRACTION");
    expect(document.activeElement).toBe(marked[0]);
    expect(line(container)?.getAttribute("data-cited-state")).toBe("FOCUSED");
    expect(line(container)?.textContent).toContain("metric MAX_DRAWDOWN_FRACTION");
    expect(line(container)?.textContent).toContain("focused below");
  });

  it("an `oos_performance` locator focuses the registry-v3 tile, never a tile of another registry", async () => {
    const container = await hubWith({ return_context: { ...FROM_05, cited: locator("HISTORICAL/oos_performance/OOS_SORTINO") } });
    const marked = container.querySelectorAll("[data-cited-focus]");
    expect(marked).toHaveLength(1);
    expect(marked[0]!.getAttribute("data-metric")).toBe("OOS_SORTINO");
    expect(marked[0]!.hasAttribute("data-registry-version")).toBe(true);
    expect(line(container)?.getAttribute("data-cited-state")).toBe("FOCUSED");
  });

  it("a metric this Hub does not draw is said, with the fixed fallback, and nothing is marked", async () => {
    const container = await hubWith({ return_context: { ...FROM_05, cited: locator("HISTORICAL/metrics/NOT_A_PUBLISHED_METRIC") } });
    expect(container.querySelector("[data-cited-focus]")).toBeNull();
    expect(line(container)?.getAttribute("data-cited-state")).toBe("NOT_PLACED");
    expect(line(container)?.textContent).toContain(HUB_OPENS_AT_HEAD);
  });

  it("a lane the Summary does not draw, and another run's locator, mark nothing", async () => {
    const lane = await hubWith({ return_context: { ...FROM_05, cited: locator("CURRENT_SOURCE/metrics/MAX_DRAWDOWN_FRACTION") } });
    expect(lane.querySelector("[data-cited-focus]")).toBeNull();
    expect(line(lane)?.getAttribute("data-cited-state")).toBe("NOT_ON_SUMMARY");
    expect(line(lane)?.textContent).toContain(HUB_OPENS_AT_HEAD);
    cleanup();
    const other = await hubWith({ return_context: { ...FROM_05, cited: locator("HISTORICAL/metrics/MAX_DRAWDOWN_FRACTION", "rrun_another") } });
    expect(other.querySelector("[data-cited-focus]")).toBeNull();
    expect(line(other)?.getAttribute("data-cited-state")).toBe("OTHER_RUN");
  });

  it("with no locator the Hub opens at the run's head: nothing marked, no line; the fallback words are fixed", async () => {
    const container = await hubWith({ return_context: FROM_05 });
    expect(container.querySelector("[data-cited-focus]")).toBeNull();
    expect(line(container)).toBeNull();
    expect(NO_METRIC_LOCATOR).toBe(`this finding names no metric locator · ${HUB_OPENS_AT_HEAD}`);
  });
});
