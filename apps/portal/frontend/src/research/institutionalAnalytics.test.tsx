import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deriveInstitutionalAnalytics,
  detectQ130Mode,
  type InstitutionalAnalyticsInput,
} from "./institutionalAnalytics";
import { InstitutionalEvidenceSuite } from "./InstitutionalEvidenceSuite";
import { InstitutionalReportSync } from "./InstitutionalReportSync";
import { baseOption } from "../charts/theme";

afterEach(cleanup);

function sampleInput(overrides: Partial<InstitutionalAnalyticsInput> = {}): InstitutionalAnalyticsInput {
  const start = Date.UTC(2025, 0, 1, 0, 0);
  const equityPoints: Array<{ tsMs: number; equity: number }> = [];
  let eq = 20000;
  for (let i = 0; i < 160; i++) {
    const step = i % 6 === 0 ? -0.008 : 0.0045;
    eq = Number((eq * (1 + step)).toFixed(4));
    equityPoints.push({ tsMs: start + i * 3600_000, equity: eq });
  }
  const trades = [
    { id: "t1", symbol: "BTCUSDT", side: "LONG", netPnl: 820, returnPct: 4.1, maePct: -0.7, mfePct: 4.9 },
    { id: "t2", symbol: "ETHUSDT", side: "SHORT", netPnl: -310, returnPct: -1.55, maePct: -1.9, mfePct: 0.5 },
    { id: "t3", symbol: "SOLUSDT", side: "LONG", netPnl: 1240, returnPct: 6.2, maePct: -0.4, mfePct: 6.8 },
  ];
  const symbolReturns = {
    BTCUSDT: equityPoints.slice(1).map((_, i) => (i % 4 === 0 ? -0.002 : 0.003)),
    ETHUSDT: equityPoints.slice(1).map((_, i) => (i % 5 === 0 ? -0.003 : 0.0025)),
    SOLUSDT: equityPoints.slice(1).map((_, i) => (i % 3 === 0 ? -0.0015 : 0.004)),
  };
  return {
    equityPoints,
    trades,
    symbolReturns,
    protocol: "mode5_fullset",
    optimizationConfig: {
      q130_mode: "mode5_fullset",
      q130_margin_mode: "CROSS",
      q130_leverage: 5,
      q130_nav_pct: 100,
      q130_exec_mode: "limit_timeout_k5",
      q130_symbols: "BTCUSDT,ETHUSDT,SOLUSDT",
    },
    declaredParams: { bb_mult: 2.2, er_thresh: 0.45 },
    freezeDigest: "f".repeat(64),
    engineVersion: "1.3.0",
    ...overrides,
  };
}

describe("QuantBT 1.3.0 deriveInstitutionalAnalytics", () => {
  it("reports empty state cleanly without fabricated KPIs when < 2 equity points", () => {
    const empty = deriveInstitutionalAnalytics({ equityPoints: [] });
    expect(empty.hasEquityCurve).toBe(false);
    expect(empty.summaryKpis.bars).toBe(0);
    expect(empty.leverageMarginFrontier.levels).toHaveLength(0);
    expect(empty.regimeAnalytics).toHaveLength(0);
  });

  it("derives TradingView KPIs, MAE/MFE, Leverage Frontier (50..400%), Regimes, and Portfolio Attribution", () => {
    const out = deriveInstitutionalAnalytics(sampleInput());
    expect(out.hasEquityCurve).toBe(true);
    expect(out.detectedMode).toBe("mode5_fullset");
    expect(out.summaryKpis.bars).toBe(159);
    expect(out.summaryKpis.tradeCount).toBe(3);
    expect(out.summaryKpis.winRatePct).toBeCloseTo(66.67, 1);
    expect(Number.isFinite(out.summaryKpis.sharpe)).toBe(true);
    expect(Number.isFinite(out.summaryKpis.sortino)).toBe(true);
    expect(out.maeMfe.summary.count).toBe(3);
    expect(out.maeMfe.summary.edgeRatio).toBeGreaterThan(0);
    expect(out.leverageMarginFrontier.levels.map((l) => l.navPct)).toEqual([50, 100, 200, 250, 300, 350, 400]);
    expect(out.regimeAnalytics.length).toBeGreaterThanOrEqual(1);
    expect(out.portfolioAttribution.symbols).toHaveLength(3);
    expect(out.portfolioAttribution.spearmanMatrix).toHaveLength(9);
    expect(out.portfolioAttribution.effectiveN).toBeGreaterThan(1);
  });

  it("detects protocol mode from optimizationConfig, optimizationMode, and protocol", () => {
    expect(detectQ130Mode({ optimizationConfig: { q130_mode: "portfolio_multi_symbol" } })).toBe("portfolio_multi_symbol");
    expect(detectQ130Mode({ optimizationMode: "mode_5_full_robust" })).toBe("mode5_fullset");
    expect(detectQ130Mode({ optimizationMode: "full06.quantbt-pct-equity-mode5-global-1h.v2" })).toBe("mode5_fullset");
    expect(detectQ130Mode({ protocol: "advanced_walk_forward" })).toBe("advanced");
    expect(detectQ130Mode({ protocol: "three_window_decay" })).toBe("three_window_decay");
  });

  it("preserves dual-axis arrays in baseOption, forwards executionRoute, and formats parameter specs cleanly", () => {
    const opt = baseOption({ yAxis: [{ type: "value", name: "A" }, { type: "value", name: "B" }] });
    expect(Array.isArray(opt.yAxis)).toBe(true);
    expect(opt.yAxis).toHaveLength(2);
    expect((opt.yAxis as Array<Record<string, unknown>>)[0]?.name).toBe("A");
    expect((opt.yAxis as Array<Record<string, unknown>>)[1]?.name).toBe("B");

    const analytics = deriveInstitutionalAnalytics({
      ...sampleInput(),
      optimizationConfig: null,
      executionRoute: "pct_equity",
    });
    expect(analytics.accountConfig.execMode).toBe("pct_equity");
  });

  it("derives deep Tab 1–5 analytics including E-Ratio horizons, equity campaigns, Markov transitions, cohorts, and quality radar", () => {
    const out = deriveInstitutionalAnalytics(
      sampleInput({
        trades: [],
        symbolReturns: undefined,
        declaredParams: { len_atr1: { kind: "int_range", low: 5, high: 20, step: 1 } },
      }),
    );
    expect(out.maeMfe.source).toBe("equity_campaigns");
    expect(out.maeMfe.points.length).toBeGreaterThan(0);
    expect(out.edgeRatioByHorizon.length).toBeGreaterThanOrEqual(3);
    expect(out.returnDistribution.bins).toHaveLength(15);
    expect(out.seasonality.byWeekday).toHaveLength(7);
    expect(out.costSensitivity).toHaveLength(6);
    expect(out.marginTimeline.tsMs.length).toBe(out.rollingSeries.tsMs.length);
    expect(out.regimeTransitions.regimes.length).toBeGreaterThanOrEqual(1);
    expect(out.paramSpaceAnalysis[0]?.levels).toBe(16);
    expect(out.robustnessRadar).toHaveLength(6);
    expect(out.quarterlyStability.length).toBeGreaterThanOrEqual(1);
  });
});

describe("InstitutionalEvidenceSuite & InstitutionalReportSync", () => {
  it("switches across all 5 consolidated sub-views and toggles scale / correlation metric", () => {
    render(<InstitutionalEvidenceSuite input={sampleInput()} />);
    expect(document.querySelectorAll("[data-q130-view]")).toHaveLength(5);
    expect(document.querySelector("[data-q130-panel='summary_tv']")).not.toBeNull();
    expect(document.querySelector("[data-scale-toggle]")?.textContent).toContain("Linear");
    fireEvent.click(document.querySelector("[data-scale-toggle]") as HTMLElement);
    expect(document.querySelector("[data-scale-toggle]")?.textContent).toContain("Log");

    fireEvent.click(document.querySelector("[data-q130-view='account_margin']") as HTMLElement);
    expect(document.querySelector("[data-q130-panel='account_margin']")).not.toBeNull();

    fireEvent.click(document.querySelector("[data-q130-view='regime']") as HTMLElement);
    expect(document.querySelector("[data-q130-panel='regime']")).not.toBeNull();

    fireEvent.click(document.querySelector("[data-q130-view='portfolio']") as HTMLElement);
    expect(document.querySelector("[data-q130-panel='portfolio']")).not.toBeNull();
    fireEvent.click(document.querySelector("[data-corr-metric='pearson']") as HTMLElement);

    fireEvent.click(document.querySelector("[data-q130-view='diagnostics']") as HTMLElement);
    const diagText = document.querySelector("[data-q130-panel='diagnostics']")?.textContent ?? "";
    expect(diagText).toContain("bb_mult");

    render(
      <InstitutionalEvidenceSuite
        input={sampleInput({
          declaredParams: { len_atr1: { kind: "int_range", low: 5, high: 20, step: 1 } },
        })}
      />,
    );
    const buttons = document.querySelectorAll("[data-q130-view='diagnostics']");
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    const panels = document.querySelectorAll("[data-q130-panel='diagnostics']");
    expect(panels[panels.length - 1]?.textContent).toContain("5 .. 20 · step 1");
    expect(panels[panels.length - 1]?.textContent).not.toContain('"kind":"int_range"');
  });

  it("renders synchronized Report block with pure HTML/SVG and keeps ReportDetail free of chart libraries", () => {
    render(<InstitutionalReportSync input={sampleInput()} />);
    expect(document.querySelector("[data-institutional-report-sync]")).not.toBeNull();
    expect(document.querySelector("[data-report-kpi-grid]")).not.toBeNull();
    expect(document.querySelector("[data-report-frontier-svg]")).not.toBeNull();
    expect(document.querySelectorAll("[data-frontier-nav]")).toHaveLength(7);

    const reportSource = readFileSync(join(process.cwd(), "src", "research", "ReportDetail.tsx"), "utf8");
    const syncSource = readFileSync(join(process.cwd(), "src", "research", "InstitutionalReportSync.tsx"), "utf8");
    expect(reportSource).not.toMatch(/echarts|lightweight-charts/);
    expect(syncSource).not.toMatch(/echarts|lightweight-charts/);
  });

  it("uses calendar time horizons when curve is downsampled and marks zero-straddling return bins as neutral", () => {
    const t0 = Date.UTC(2024, 0, 1);
    const downsampled = Array.from({ length: 120 }, (_, i) => ({
      tsMs: t0 + i * 14 * 3_600_000,
      equity: 20_000 + (i % 7 === 0 ? 0 : i * 25 + (i % 3 === 0 ? -40 : 60)),
    }));
    const out = deriveInstitutionalAnalytics(sampleInput({ equityPoints: downsampled, barHours: 1 }));
    const labels = out.edgeRatioByHorizon.map((r) => r.label);
    expect(labels.some((l) => l.includes("14D (24b)") || l.includes("56D (96b)"))).toBe(false);
    expect(labels).toContain("1D");
    const zeroBin = out.returnDistribution.bins.find((b) => b.minPct <= 0 && b.maxPct >= 0);
    expect(zeroBin?.isNeutral).toBe(true);
    expect(zeroBin?.isNegative).toBe(false);
  });
});
