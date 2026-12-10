import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import AlphaScreen from "./index";
import PortfolioScreen from "../portfolios/portfolio/index";
import FleetScreen from "../fleet/index";
import type { ExecutionApi } from "../../../api/ports";
import type { ObservedAlphaDeep, ObservedPortfolioDeep } from "../../readers/observedAnalytics";
import { makeApi as makePfApi } from "../portfolios/harness.fixtures";
import { PF } from "../../../../../e2e/bffDoublePortfolios";
import { endPreviewLane, startPreviewLane } from "./previewLane.testbase";

afterEach(() => {
  cleanup();
  endPreviewLane();
});

const T0 = Date.parse("2026-12-01T00:00:00Z");
const H = 3_600_000;

function sampleAlphaDeep(): ObservedAlphaDeep {
  return {
    environment: "paper",
    profileId: "PAPER_OKX_SWAP",
    window: "90d",
    asOfMs: T0 + 24 * H,
    benchmark: "BTC-USDT-SWAP",
    secondaryBenchmark: "ETH-USDT-SWAP",
    alphaId: "alpha_a",
    label: "Carry A",
    currency: "USDT",
    sampleSummary: { snapshots: 120, fills: 18, alignedHours: 24 },
    regimeDeep: {
      benchmark: "BTC-USDT-SWAP",
      alignedHours: 24,
      currentMarketState: {
        benchmark: "BTC-USDT-SWAP",
        trend: "uptrend",
        vol: "low_vol",
        trendLabel: "Uptrend",
        volLabel: "Low Vol",
        signedEr: 0.42,
        realizedVolAnnPct: 28.5,
        btcPrice: 97400,
        btcChange24hPct: 2.4,
        asOfMs: T0 + 24 * H,
      },
      currentFitVerdict: {
        state: "FAVORABLE",
        headline: "Favorable regime: Uptrend · Low Vol (+1.20% across 8h)",
        currentCellPeriods: 8,
        currentCellCumReturnPct: 1.2,
      },
      heatmapCells: [
        { key: "downtrend__low_vol", trend: "downtrend", vol: "low_vol", trendLabel: "Downtrend", volLabel: "Low Vol", periods: 2, sharePct: 8, netPnl: -40, meanReturnBps: -2, cumReturnPct: -0.04, winRatePct: 50, sharpe: -0.2, maxDrawdownPct: -0.1, cvar95Bps: -10, support: "LOW_SUPPORT", isCurrentMarket: false },
        { key: "downtrend__mid_vol", trend: "downtrend", vol: "mid_vol", trendLabel: "Downtrend", volLabel: "Mid Vol", periods: 0, sharePct: 0, netPnl: 0, meanReturnBps: null, cumReturnPct: null, winRatePct: null, sharpe: null, maxDrawdownPct: null, cvar95Bps: null, support: "NO_DATA", isCurrentMarket: false },
        { key: "downtrend__high_vol", trend: "downtrend", vol: "high_vol", trendLabel: "Downtrend", volLabel: "High Vol", periods: 6, sharePct: 25, netPnl: 120, meanReturnBps: 4, cumReturnPct: 0.24, winRatePct: 67, sharpe: 1.4, maxDrawdownPct: -0.2, cvar95Bps: -8, support: "AVAILABLE", isCurrentMarket: false },
        { key: "range__low_vol", trend: "range", vol: "low_vol", trendLabel: "Range", volLabel: "Low Vol", periods: 3, sharePct: 12, netPnl: 45, meanReturnBps: 3, cumReturnPct: 0.09, winRatePct: 66, sharpe: 1.1, maxDrawdownPct: -0.05, cvar95Bps: -5, support: "LOW_SUPPORT", isCurrentMarket: false },
        { key: "range__mid_vol", trend: "range", vol: "mid_vol", trendLabel: "Range", volLabel: "Mid Vol", periods: 3, sharePct: 12, netPnl: 30, meanReturnBps: 2, cumReturnPct: 0.06, winRatePct: 66, sharpe: 0.8, maxDrawdownPct: -0.08, cvar95Bps: -6, support: "LOW_SUPPORT", isCurrentMarket: false },
        { key: "range__high_vol", trend: "range", vol: "high_vol", trendLabel: "Range", volLabel: "High Vol", periods: 2, sharePct: 8, netPnl: -10, meanReturnBps: -1, cumReturnPct: -0.02, winRatePct: 50, sharpe: -0.1, maxDrawdownPct: -0.05, cvar95Bps: -7, support: "LOW_SUPPORT", isCurrentMarket: false },
        { key: "uptrend__low_vol", trend: "uptrend", vol: "low_vol", trendLabel: "Uptrend", volLabel: "Low Vol", periods: 8, sharePct: 33, netPnl: 600, meanReturnBps: 15, cumReturnPct: 1.2, winRatePct: 87.5, sharpe: 3.1, maxDrawdownPct: -0.12, cvar95Bps: -4, support: "AVAILABLE", isCurrentMarket: true },
        { key: "uptrend__mid_vol", trend: "uptrend", vol: "mid_vol", trendLabel: "Uptrend", volLabel: "Mid Vol", periods: 0, sharePct: 0, netPnl: 0, meanReturnBps: null, cumReturnPct: null, winRatePct: null, sharpe: null, maxDrawdownPct: null, cvar95Bps: null, support: "NO_DATA", isCurrentMarket: false },
        { key: "uptrend__high_vol", trend: "uptrend", vol: "high_vol", trendLabel: "Uptrend", volLabel: "High Vol", periods: 0, sharePct: 0, netPnl: 0, meanReturnBps: null, cumReturnPct: null, winRatePct: null, sharpe: null, maxDrawdownPct: null, cvar95Bps: null, support: "NO_DATA", isCurrentMarket: false },
      ],
      regimeTimeline: [
        { tsMs: T0, equity: 50000, cumReturnPct: 0, drawdownPct: 0, trend: "range", vol: "mid_vol", btcCumReturnPct: 0, btcOpen: 95000, btcHigh: 95400, btcLow: 94800, btcClose: 95200, btcVolume: 1000, signedEr: 0.12, absEr: 0.12, efficiencyClass: "CHOP_LIKE", realizedVolAnnPct: 24.0, volPriorRank: 0.45 },
        { tsMs: T0 + 4 * H, equity: 50120, cumReturnPct: 0.24, drawdownPct: -0.05, trend: "range", vol: "mid_vol", btcCumReturnPct: 0.5, btcOpen: 95200, btcHigh: 95700, btcLow: 95100, btcClose: 95600, btcVolume: 1100, signedEr: 0.18, absEr: 0.18, efficiencyClass: "MIXED_EFFICIENCY", realizedVolAnnPct: 25.0, volPriorRank: 0.48 },
        { tsMs: T0 + 12 * H, equity: 50300, cumReturnPct: 0.6, drawdownPct: -0.1, trend: "uptrend", vol: "low_vol", btcCumReturnPct: 1.5, btcOpen: 95600, btcHigh: 96600, btcLow: 95500, btcClose: 96500, btcVolume: 1300, signedEr: 0.36, absEr: 0.36, efficiencyClass: "EFFICIENT", realizedVolAnnPct: 22.0, volPriorRank: 0.22 },
        { tsMs: T0 + 18 * H, equity: 50520, cumReturnPct: 1.04, drawdownPct: -0.02, trend: "uptrend", vol: "low_vol", btcCumReturnPct: 2.0, btcOpen: 96500, btcHigh: 97100, btcLow: 96400, btcClose: 97000, btcVolume: 1200, signedEr: 0.41, absEr: 0.41, efficiencyClass: "EFFICIENT", realizedVolAnnPct: 21.5, volPriorRank: 0.19 },
        { tsMs: T0 + 24 * H, equity: 50745, cumReturnPct: 1.49, drawdownPct: 0, trend: "uptrend", vol: "low_vol", btcCumReturnPct: 2.4, btcOpen: 97000, btcHigh: 97600, btcLow: 96900, btcClose: 97400, btcVolume: 1400, signedEr: 0.42, absEr: 0.42, efficiencyClass: "EFFICIENT", realizedVolAnnPct: 28.5, volPriorRank: 0.25 },
      ],
      regimeBands: [
        { startTsMs: T0, endTsMs: T0 + 10 * H, trend: "range", vol: "mid_vol" },
        { startTsMs: T0 + 11 * H, endTsMs: T0 + 24 * H, trend: "uptrend", vol: "low_vol" },
      ],
      conditionalByRegime: [
        { key: "uptrend", label: "Uptrend", group: "trend", periods: 8, sharePct: 33, meanReturnBps: 15, cumReturnPct: 1.2, winRatePct: 87.5, sharpe: 3.1, cvar95Bps: -4, maxDrawdownPct: -0.12, support: "AVAILABLE" },
        { key: "range", label: "Range", group: "trend", periods: 8, sharePct: 33, meanReturnBps: 1.5, cumReturnPct: 0.13, winRatePct: 62.5, sharpe: 0.7, cvar95Bps: -6, maxDrawdownPct: -0.08, support: "AVAILABLE" },
        { key: "downtrend", label: "Downtrend", group: "trend", periods: 8, sharePct: 33, meanReturnBps: 2.5, cumReturnPct: 0.2, winRatePct: 62.5, sharpe: 0.9, cvar95Bps: -10, maxDrawdownPct: -0.2, support: "AVAILABLE" },
      ],
      transitions: [
        { key: "low_to_high_vol", label: "Low Vol → High Vol", count: 2, avgReturnBps: 12.5, hitRatePct: 100, bestBps: 18, worstBps: 7 },
      ],
      recoveryByRegime: [
        { key: "uptrend", label: "Uptrend", episodes: 1, avgRecoveryHours: 3.5, maxDepthPct: -0.12 },
      ],
    },
    deepAnalysis: {
      trades: {
        availability: "AVAILABLE",
        closedTrades: 6,
        totalFills: 18,
        makerSharePct: 44.4,
        winRatePct: 83.3,
        profitFactor: 2.85,
        payoffRatio: 1.9,
        expectancyUsd: 124.2,
        edgeRatioMean: 2.15,
        medianHoldingHours: 4.5,
        maxWinStreak: 4,
        maxLossStreak: 1,
        top3ProfitSharePct: 64.2,
        eRatioByHorizon: [
          { horizonHours: 1, label: "1h", avgMfePct: 0.45, avgMaeAbsPct: 0.2, edgeRatio: 2.25, sampleCount: 6 },
          { horizonHours: 4, label: "4h", avgMfePct: 0.85, avgMaeAbsPct: 0.35, edgeRatio: 2.43, sampleCount: 6 },
        ],
        scatterPoints: [
          { instrumentId: "ETHUSDTSWAP.OKX", okxInstId: "ETH-USDT-SWAP", direction: "LONG", entryTsMs: T0, exitTsMs: T0 + 4 * H, holdingHours: 4, entryPrice: 3000, exitPrice: 3040, quantity: 10, grossPnl: 400, fee: 8, netPnl: 392, returnPct: 1.31, maePct: -0.3, mfePct: 1.5, edgeRatio: 5.0 },
        ],
      },
      benchmarks: {
        btc: { alignedHours: 24, pearsonR: 0.32, spearmanRho: 0.29, beta: 0.18, alphaAnnPct: 14.5, downsideTailCorr: 0.12, upCapturePct: 42, downCapturePct: 11 },
        eth: { alignedHours: 24, pearsonR: 0.28, spearmanRho: 0.24, beta: 0.14, alphaAnnPct: 13.8, downsideTailCorr: 0.09, upCapturePct: 38, downCapturePct: 9 },
        rollingWindowHours: 12,
        rollingSeries: [
          { tsMs: T0 + 12 * H, corrBtc: 0.3, corrEth: 0.25, betaBtc: 0.16, betaEth: 0.12 },
          { tsMs: T0 + 18 * H, corrBtc: 0.34, corrEth: 0.28, betaBtc: 0.19, betaEth: 0.14 },
          { tsMs: T0 + 24 * H, corrBtc: 0.31, corrEth: 0.26, betaBtc: 0.17, betaEth: 0.13 },
        ],
      },
      underwater: {
        series: [
          { tsMs: T0, drawdownPct: 0 },
          { tsMs: T0 + 12 * H, drawdownPct: -0.35 },
          { tsMs: T0 + 24 * H, drawdownPct: 0 },
        ],
        episodes: [
          { rank: 1, peakTsMs: T0, troughTsMs: T0 + 12 * H, recoveryTsMs: T0 + 24 * H, recovered: true, depthPct: -0.35, timeToTroughHours: 12, recoveryHours: 12, durationHours: 24 },
        ],
      },
      distribution: {
        periods: 24,
        meanBps: 6.2,
        medianBps: 4.8,
        stdevBps: 11.4,
        skewness: 0.45,
        excessKurtosis: 1.2,
        var95Bps: -12.5,
        cvar95Bps: -18.2,
        tailRatio: 1.85,
        annualizedSharpe: 2.95,
        sortino: 4.1,
        psr: 0.962,
        histogram: [
          { binStartBps: -20, binEndBps: -10, count: 2, isTailLoss: true },
          { binStartBps: -10, binEndBps: 0, count: 5, isTailLoss: false },
          { binStartBps: 0, binEndBps: 10, count: 11, isTailLoss: false },
          { binStartBps: 10, binEndBps: 20, count: 6, isTailLoss: false },
        ],
      },
      costsAndAttribution: {
        availability: "AVAILABLE",
        grossPnl: 800,
        feeTotal: 64,
        fundingPnl: 12,
        netPnl: 748,
        realizedPnl: 700,
        unrealizedPnl: 48,
        feeDragPct: 8.0,
      },
    },
  };
}

function samplePortfolioDeep(): ObservedPortfolioDeep {
  return {
    environment: "paper",
    profileId: "PAPER_OKX_SWAP",
    window: "90d",
    asOfMs: T0 + 24 * H,
    benchmark: "BTC-USDT-SWAP",
    secondaryBenchmark: "ETH-USDT-SWAP",
    portfolioId: PF.core,
    label: "Core",
    currency: "USDT",
    marketState: {
      benchmark: "BTC-USDT-SWAP",
      trend: "uptrend",
      vol: "low_vol",
      trendLabel: "Uptrend",
      volLabel: "Low Vol",
      signedEr: 0.42,
      realizedVolAnnPct: 28.5,
      btcPrice: 97400,
      btcChange24hPct: 2.4,
      asOfMs: T0 + 24 * H,
    },
    kpis: {
      memberCount: 2,
      activeMemberCount: 2,
      diversificationRatio: 1.38,
      effectiveN: 1.95,
      riskEffectiveN: 1.88,
      avgPairwiseSpearman: 0.14,
      avgPairwisePearson: 0.18,
      portfolioCvar95Pct: -0.22,
      portfolioVar95Pct: -0.14,
      portfolioBetaBtc: 0.15,
      portfolioCorrBtc: 0.24,
      portfolioCorrEth: 0.19,
      activeCapitalUtilizationPct: 34.5,
      totalAllocated: 100000,
      totalNetPnl: 1450,
      returnOnAllocatedPct: 1.45,
    },
    correlationMatrix: {
      rows: [
        { alphaId: "alpha@v1@a1", label: "a1" },
        { alphaId: "alpha@v1@a2", label: "a2" },
      ],
      cols: [
        { key: "alpha@v1@a1", label: "a1", kind: "alpha" },
        { key: "alpha@v1@a2", label: "a2", kind: "alpha" },
        { key: "BTC-USDT-SWAP", label: "BTC", kind: "benchmark" },
        { key: "ETH-USDT-SWAP", label: "ETH", kind: "benchmark" },
      ],
      pearson: [[1, 0.18, 0.26, 0.21], [0.18, 1, -0.08, -0.05]],
      spearman: [[1, 0.14, 0.22, 0.17], [0.14, 1, -0.11, -0.06]],
      downsideTail: [[1, 0.05, 0.1, 0.08], [0.05, 1, -0.22, -0.18]],
      overlapCounts: [[24, 24, 24, 24], [24, 24, 24, 24]],
      highCorrPairs: [],
    },
    allocationsVsRisk: [
      { alphaId: "alpha@v1@a1", label: "a1", capitalWeightPct: 60, riskContributionPct: 68.5, pnlContributionUsd: 950, pnlSharePct: 65.5, standaloneVolAnnPct: 14.2, standaloneSharpe: 2.1, standaloneMaxDdPct: -0.9 },
      { alphaId: "alpha@v1@a2", label: "a2", capitalWeightPct: 40, riskContributionPct: 31.5, pnlContributionUsd: 500, pnlSharePct: 34.5, standaloneVolAnnPct: 9.8, standaloneSharpe: 1.6, standaloneMaxDdPct: -0.4 },
    ],
    leaveOneOut: [
      { alphaId: "alpha@v1@a1", label: "crossec-ema-pfl-v1", deltaSharpe: 0.55, deltaReturnPct: 0.45, ddImprovementPct: 0.12, deltaVolAnnPct: -0.8, verdict: "DIVERSIFIER" },
      { alphaId: "alpha@v1@a2", label: "crossec-ema-pfl-v2", deltaSharpe: 0.32, deltaReturnPct: 0.15, ddImprovementPct: 0.35, deltaVolAnnPct: -1.4, verdict: "DIVERSIFIER" },
    ],
    rollingSeries: [
      { tsMs: T0, diversificationRatio: 1.32, avgPairwiseCorr: 0.18, corrBtc: 0.22, corrEth: 0.18 },
      { tsMs: T0 + 12 * H, diversificationRatio: 1.38, avgPairwiseCorr: 0.14, corrBtc: 0.24, corrEth: 0.19 },
      { tsMs: T0 + 24 * H, diversificationRatio: 1.42, avgPairwiseCorr: 0.11, corrBtc: 0.21, corrEth: 0.16 },
    ],
    underwater: [
      { tsMs: T0, drawdownPct: 0 },
      { tsMs: T0 + 12 * H, drawdownPct: -0.42 },
      { tsMs: T0 + 24 * H, drawdownPct: 0 },
    ],
    drawdownEpisodes: [
      { rank: 1, peakTsMs: T0, troughTsMs: T0 + 12 * H, recoveryTsMs: T0 + 24 * H, recovered: true, depthPct: -0.42, timeToTroughHours: 12, recoveryHours: 12, durationHours: 24 },
    ],
    coOccurrence: [
      { rank: 1, troughTsMs: T0 + 12 * H, portfolioDdPct: -0.42, members: [{ alphaId: "alpha@v1@a1", label: "a1", concurrentDdPct: -0.55 }, { alphaId: "alpha@v1@a2", label: "a2", concurrentDdPct: -0.18 }] },
    ],
    capitalEfficiency: [
      { alphaId: "alpha@v1@a1", label: "a1", allocated: 60000, activeDeployed: 22000, grossNotional: 54000, idleCash: 38000, utilizationPct: 36.7, netPnl: 950, returnOnAllocatedPct: 1.58, feeDragPct: 9.2 },
      { alphaId: "alpha@v1@a2", label: "a2", allocated: 40000, activeDeployed: 12500, grossNotional: 28000, idleCash: 27500, utilizationPct: 31.3, netPnl: 500, returnOnAllocatedPct: 1.25, feeDragPct: 6.4 },
    ],
    regimeComplementarity: {
      columns: [
        { key: "uptrend", label: "Uptrend" },
        { key: "range", label: "Range" },
        { key: "downtrend", label: "Downtrend" },
        { key: "low_vol", label: "Low Vol" },
        { key: "high_vol", label: "High Vol" },
      ],
      rows: [
        { id: "alpha@v1@a1", label: "a1", isPortfolio: false, cells: [{ key: "uptrend", cumReturnPct: 1.1, sharpe: 2.2, periods: 10 }, { key: "range", cumReturnPct: 0.2, sharpe: 0.8, periods: 8 }, { key: "downtrend", cumReturnPct: -0.3, sharpe: -0.9, periods: 6 }, { key: "low_vol", cumReturnPct: 0.8, sharpe: 2.0, periods: 12 }, { key: "high_vol", cumReturnPct: 0.2, sharpe: 0.5, periods: 12 }] },
        { id: "alpha@v1@a2", label: "a2", isPortfolio: false, cells: [{ key: "uptrend", cumReturnPct: 0.3, sharpe: 1.1, periods: 10 }, { key: "range", cumReturnPct: 0.4, sharpe: 1.5, periods: 8 }, { key: "downtrend", cumReturnPct: 0.5, sharpe: 1.8, periods: 6 }, { key: "low_vol", cumReturnPct: 0.3, sharpe: 1.2, periods: 12 }, { key: "high_vol", cumReturnPct: 0.7, sharpe: 1.9, periods: 12 }] },
        { id: "__portfolio__", label: "Portfolio", isPortfolio: true, cells: [{ key: "uptrend", cumReturnPct: 0.78, sharpe: 2.4, periods: 10 }, { key: "range", cumReturnPct: 0.28, sharpe: 1.4, periods: 8 }, { key: "downtrend", cumReturnPct: 0.02, sharpe: 0.2, periods: 6 }, { key: "low_vol", cumReturnPct: 0.6, sharpe: 2.2, periods: 12 }, { key: "high_vol", cumReturnPct: 0.4, sharpe: 1.3, periods: 12 }] },
      ],
    },
  };
}

describe("Alpha 360 Deep Analysis & Upgraded Regime Fit", () => {
  it("places Deep Analysis tab beside Research Evidence and renders QuantBT 1.3.0 charts", async () => {
    const lane = startPreviewLane();
    const api: ExecutionApi = {
      ...lane.api,
      withReadSignal: undefined,
      getObservedAlphaDeep: vi.fn(async () => ({ ok: true as const, value: sampleAlphaDeep() })),
    };
    render(
      <MemoryRouter initialEntries={["/deployments/alphas/alpha_a"]}>
        <AlphaScreen api={api} alphaId="alpha_a" />
      </MemoryRouter>,
    );

    const tabs = await screen.findAllByRole("tab");
    const labels = tabs.map((t) => t.textContent);
    expect(labels.indexOf("Deep Analysis")).toBe(labels.indexOf("Research Evidence") + 1);

    fireEvent.click(screen.getByRole("tab", { name: "Deep Analysis" }));
    const panel = await screen.findByTestId("alpha-deep-analysis");
    expect(panel.textContent).toContain("2.15×"); // Edge Ratio
    expect(panel.textContent).toContain("96.2%"); // PSR
    expect(panel.textContent).toContain("MAE vs MFE Trade Excursion");
    expect(panel.textContent).toContain("Edge Ratio (E-Ratio) by Horizon");
    expect(panel.textContent).toContain("BTC-USDT-SWAP");
    expect(panel.textContent).toContain("ETH-USDT-SWAP");

    fireEvent.click(screen.getByRole("tab", { name: "Regime Fit" }));
    const regBlocks = await screen.findByTestId("regime-deep-blocks");
    expect(regBlocks.textContent).toContain("Market Trend × Volatility Heatmap");
    expect(regBlocks.textContent).toContain("LIVE");
    expect(screen.getByText(/Favorable regime: Uptrend · Low Vol/)).toBeTruthy();

    // Upgraded dual-pane candlestick + zoom presets + regime filter pills + synced HUD
    expect(regBlocks.querySelectorAll(".exec-da-candle-up, .exec-da-candle-down").length).toBeGreaterThan(0);
    expect(regBlocks.textContent).toContain("BTC Candlestick Market Regimes & Cumulative Alpha Return");
    const hud = screen.getByRole("status", { name: "Inspected market regime bar" });
    expect(hud.textContent).toContain("$97,400");
    const uptrendPill = screen.getByRole("button", { name: "Uptrend" });
    fireEvent.click(uptrendPill);
    expect(uptrendPill.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Portfolio 360 Deep Analysis", () => {
  it("places Deep Analysis tab beside Allocations and renders APF correlation, LOO, Risk Contrib, Co-Occurrence, and Regime Complementarity", async () => {
    const base = makePfApi().api;
    const api: ExecutionApi = {
      ...base,
      withReadSignal: undefined,
      getObservedPortfolioDeep: vi.fn(async () => ({ ok: true as const, value: samplePortfolioDeep() })),
    };
    render(
      <MemoryRouter initialEntries={[`/deployments/portfolios/${PF.core}?tab=deep&env=paper`]}>
        <PortfolioScreen api={api} portfolioId={PF.core} />
      </MemoryRouter>,
    );

    const tablist = await screen.findByRole("tablist", { name: "Portfolio sections" });
    const labels = within(tablist).getAllByRole("tab").map((t) => t.textContent);
    expect(labels.indexOf("Deep Analysis")).toBe(labels.indexOf("Allocations") + 1);

    const panel = await screen.findByTestId("portfolio-deep-analysis");
    expect(panel.textContent).toContain("1.38"); // Diversification Ratio
    expect(panel.textContent).toContain("1.95"); // Effective N
    expect(panel.textContent).toContain("DIVERSIFIER");
    expect(panel.textContent).toContain("crossec-ema-pfl-v1");
    expect(panel.textContent).toContain("crossec-ema-pfl-v2");

    // Toggle Pearson matrix
    fireEvent.click(screen.getByRole("button", { name: "Pearson" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Pearson" }).getAttribute("aria-pressed")).toBe("true"));
  });
});

describe("Alpha Fleet Archived Alphas Screen", () => {
  it("renders live archived alphas table and count when getObservedArchivedAlphas is wired", async () => {
    const base = makePfApi().api;
    const api: ExecutionApi = {
      ...base,
      withReadSignal: undefined,
      getObservedArchivedAlphas: vi.fn(async () => ({
        ok: true as const,
        value: {
          schema_version: "portal.execution.observed-archived-alphas.v1" as const,
          as_of_ms: T0,
          count: 1,
          items: [
            {
              alpha_id: "alpha@v1@crossec-ema-pfl-v1",
              alpha_label: "alpha@v1@crossec-ema-pfl-v1",
              label: "crossec-ema-pfl-v1",
              version: "v1",
              owner: "Bobby",
              stage: "PAPER",
              health: "ATTENTION",
              archived_at: "2026-12-07T09:27:34.493Z",
              active_deployment_count: 0,
              deployments: [
                {
                  deployment_id: "dep-1",
                  stage: "PAPER",
                  environment: "paper" as const,
                  venue: "OKX",
                  account_id: "acct-1",
                  portfolio_id: "b202-v203-paper-crossec-v1",
                  portfolio_name: "crossec-v1-paper",
                  currency: "USDT",
                  net_pnl: "9199.84",
                  realized_pnl: "9199.84",
                  unrealized_pnl: "0",
                  balance_total: "609100.78",
                  allocation: "0",
                  state: "ARCHIVED" as const,
                  updated_at: "2026-12-07T09:27:34.493Z",
                },
              ],
            },
          ],
        },
      })),
    };

    render(
      <MemoryRouter initialEntries={["/execution/fleet?tab=archived"]}>
        <FleetScreen api={api} />
      </MemoryRouter>,
    );

    const archivedPanel = await screen.findByTestId("archived-alphas-panel");
    expect(archivedPanel.textContent).toContain("crossec-ema-pfl-v1");
    expect(archivedPanel.textContent).toContain("PAPER · OKX");
    expect(archivedPanel.textContent).toContain("+9,199.84 USDT");
    expect(archivedPanel.textContent).toContain("609,100.78 USDT");
  });
});
