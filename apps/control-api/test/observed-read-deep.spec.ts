import { describe, expect, it, vi } from "vitest";
import {
  classifyMarketRegimes,
  computeAlphaDeepAnalysis,
  computeAlphaRegimeDeep,
  computeERatioByHorizon,
  computePortfolioDeepAnalysis,
  normalizeOkxInstId,
  pearson,
  reconstructRoundTrips,
  spearman,
  type AlphaFillInput,
  type AlphaSnapshotInput,
  type OkxCandleBar,
} from "../src/execution-v2/observed-read.deep";
import { ObservedReadError } from "../src/execution-v2/observed-read.contract";
import { ObservedReadController } from "../src/execution-v2/observed-read.controller";
import { queryArchivedAlphas } from "../src/execution-v2/observed-read.deep.queries";

const H = 3_600_000;
const T0 = Date.parse("2026-11-20T00:00:00Z");

function makeSyntheticCandles(count: number, startPrice = 90_000): OkxCandleBar[] {
  const bars: OkxCandleBar[] = [];
  let px = startPrice;
  for (let i = 0; i < count; i += 1) {
    // 3 phases: uptrend (0..49), range volatile (50..89), downtrend (90..119)
    const drift =
      i < 50 ? 0.0025 : i < 90 ? (i % 2 === 0 ? 0.004 : -0.0038) : -0.0028;
    const open = px;
    const close = px * (1 + drift);
    const high = Math.max(open, close) * (i >= 50 && i < 90 ? 1.006 : 1.002);
    const low = Math.min(open, close) * (i >= 50 && i < 90 ? 0.994 : 0.998);
    bars.push({ tsMs: T0 + i * H, open, high, low, close, volume: 1000 });
    px = close;
  }
  return bars;
}

describe("normalizeOkxInstId", () => {
  it("normalizes OKX swap instrument ids accurately", () => {
    expect(normalizeOkxInstId("ETHUSDTSWAP.OKX")).toBe("ETH-USDT-SWAP");
    expect(normalizeOkxInstId("btcusdtswap.okx")).toBe("BTC-USDT-SWAP");
    expect(normalizeOkxInstId("SOL-USDT-SWAP")).toBe("SOL-USDT-SWAP");
    expect(normalizeOkxInstId("AVAXUSDT")).toBe("AVAX-USDT-SWAP");
    expect(normalizeOkxInstId("")).toBeNull();
  });
});

describe("Market Regime classification & Alpha Regime Deep", () => {
  it("classifies BTC-USDT-SWAP into 3x3 Trend x Volatility regimes and scores alpha across cells", () => {
    const btc = makeSyntheticCandles(140, 90_000);
    const market = classifyMarketRegimes(btc, 24);
    expect(market.bars.length).toBeGreaterThan(80);
    expect(market.currentState).not.toBeNull();
    expect(market.currentState?.benchmark).toBe("BTC-USDT-SWAP");

    const snaps: AlphaSnapshotInput[] = btc.slice(24).map((bar, idx) => ({
      tsMs: bar.tsMs,
      equity: 100_000 + idx * 45 + (idx % 3 === 0 ? -15 : 30),
      netPnl: idx * 45 + (idx % 3 === 0 ? -15 : 30),
      grossPnl: idx * 50,
      realizedPnl: idx * 40,
      unrealizedPnl: 5,
      feeTotal: idx * 5,
      fundingPnl: 0,
      drawdown: idx % 10 === 4 ? -0.004 : 0,
      cashTotal: 100_000,
      cashFree: 92_000,
      cashLocked: 8_000,
      marginInitial: 8_000,
      totalNotional: 24_000,
    }));

    const reg = computeAlphaRegimeDeep(snaps, market);
    expect(reg.heatmapCells).toHaveLength(9);
    const activeCells = reg.heatmapCells.filter((c) => c.periods > 0);
    expect(activeCells.length).toBeGreaterThanOrEqual(2);
    expect(reg.regimeTimeline.length).toBeGreaterThan(50);
    expect(reg.regimeBands.length).toBeGreaterThan(0);
    expect(reg.conditionalByRegime).toHaveLength(6);
    expect(reg.transitions).toHaveLength(4);
    expect(reg.recoveryByRegime).toHaveLength(6);

    // QuantBT 1.3.0 RI fields & full BTC OHLCV candles on regimeTimeline
    expect(market.currentState?.regimeRule).toBe("quantbt.ri.quick_efficiency.v1+prior_percentile.v1+confirm2");
    expect(["EFFICIENT", "MIXED_EFFICIENCY", "CHOP_LIKE"]).toContain(market.currentState?.efficiencyClass);
    const pt = reg.regimeTimeline[reg.regimeTimeline.length - 1]!;
    expect(pt.btcHigh).toBeGreaterThanOrEqual(pt.btcLow);
    expect(pt.btcOpen).toBeGreaterThan(0);
    expect(pt.btcClose).toBeGreaterThan(0);
    expect(pt.absEr).toBeGreaterThanOrEqual(0);
    expect(pt.absEr).toBeLessThanOrEqual(1);
    if (pt.volPriorRank !== null) {
      expect(pt.volPriorRank).toBeGreaterThanOrEqual(0);
      expect(pt.volPriorRank).toBeLessThanOrEqual(1);
    }
  });

  it("enforces causal past-only volPriorRank (zero lookahead) and 2-bar consecutive confirmation", () => {
    const base = makeSyntheticCandles(70, 90_000);
    // Inject a huge volatility spike in future bars (indices 60..69)
    const futureShocked = base.map((b, idx) =>
      idx >= 60
        ? { ...b, open: b.open, high: b.high * 1.15, low: b.low * 0.85, close: idx % 2 === 0 ? b.close * 1.12 : b.close * 0.88 }
        : b,
    );
    const mBase = classifyMarketRegimes(base, 24);
    const mShock = classifyMarketRegimes(futureShocked, 24);
    // Past bar before index 60 must have bit-identical volPriorRank & vol & trend!
    const tsBeforeShock = base[55]!.tsMs;
    const barBase = mBase.byHourMs.get(tsBeforeShock)!;
    const barShock = mShock.byHourMs.get(tsBeforeShock)!;
    expect(barShock.volPriorRank).toBe(barBase.volPriorRank);
    expect(barShock.vol).toBe(barBase.vol);
    expect(barShock.trend).toBe(barBase.trend);
  });
});

describe("Round-trip trade reconstruction, MAE/MFE, and E-Ratio", () => {
  it("reconstructs LONG/SHORT trades, joins intratrade OHLCV for MAE/MFE/Edge Ratio, and computes E-Ratio curve", () => {
    const ethCandles: OkxCandleBar[] = Array.from({ length: 80 }, (_, i) => ({
      tsMs: T0 + i * H,
      open: 3000 + i * 5,
      high: 3000 + i * 5 + 35,
      low: 3000 + i * 5 - 15,
      close: 3000 + i * 5 + 10,
      volume: 500,
    }));
    const fills: AlphaFillInput[] = [
      { tsMs: T0 + 2 * H, instrumentId: "ETHUSDTSWAP.OKX", side: "BUY", price: 3010, quantity: 2, commission: 1.5, realizedPnl: 0, liquiditySide: "TAKER" },
      { tsMs: T0 + 10 * H, instrumentId: "ETHUSDTSWAP.OKX", side: "SELL", price: 3070, quantity: 2, commission: 1.5, realizedPnl: 120, liquiditySide: "MAKER" },
      { tsMs: T0 + 12 * H, instrumentId: "ETHUSDTSWAP.OKX", side: "SELL", price: 3080, quantity: 1, commission: 0.8, realizedPnl: 0, liquiditySide: "TAKER" },
      { tsMs: T0 + 18 * H, instrumentId: "ETHUSDTSWAP.OKX", side: "BUY", price: 3050, quantity: 1, commission: 0.8, realizedPnl: 30, liquiditySide: "TAKER" },
    ];
    const map = new Map<string, OkxCandleBar[]>([["ETH-USDT-SWAP", ethCandles]]);
    const { trades, makerSharePct } = reconstructRoundTrips(fills, map);
    expect(trades).toHaveLength(2);
    expect(makerSharePct).toBeCloseTo(25, 1);
    expect(trades[0]!.direction).toBe("LONG");
    expect(trades[0]!.netPnl).toBeCloseTo(117, 1);
    expect(trades[0]!.mfePct).toBeGreaterThan(0);
    expect(trades[0]!.maePct).toBeLessThanOrEqual(0);
    expect(trades[1]!.direction).toBe("SHORT");

    const eRatio = computeERatioByHorizon(trades, map);
    expect(eRatio).toHaveLength(6);
    expect(eRatio[0]!.label).toBe("1h");
    expect(eRatio[0]!.sampleCount).toBe(2);
  });

  it("handles zero-fill / capital-topup alphas without NaN or fake trades", () => {
    const btc = makeSyntheticCandles(60, 90_000);
    const map = new Map<string, OkxCandleBar[]>([
      ["BTC-USDT-SWAP", btc],
      ["ETH-USDT-SWAP", makeSyntheticCandles(60, 3000)],
    ]);
    // Simulate capital top-up from 20k -> 80k while trading netPnl remains 0 (e.g. dynamic-grid-v1)
    const snaps: AlphaSnapshotInput[] = Array.from({ length: 40 }, (_, i) => ({
      tsMs: T0 + (i + 15) * H,
      equity: i < 20 ? 20_000 : 80_000,
      netPnl: 0,
      grossPnl: 0,
      realizedPnl: 0,
      unrealizedPnl: 0,
      feeTotal: 0,
      fundingPnl: 0,
      drawdown: 0,
      cashTotal: i < 20 ? 20_000 : 80_000,
      cashFree: i < 20 ? 20_000 : 80_000,
      cashLocked: 0,
      marginInitial: 0,
      totalNotional: 0,
    }));

    const deep = computeAlphaDeepAnalysis(snaps, [], map);
    expect(deep.trades.availability).toBe("INSUFFICIENT_DATA");
    expect(deep.trades.closedTrades).toBe(0);
    expect(deep.distribution.meanBps).toBe(0);
    expect(deep.underwater.episodes).toEqual([]);
  });

  it("tracks open-leg MTM excursions and includes active entries in E-Ratio when closedTrades is 0", () => {
    const ethCandles: OkxCandleBar[] = Array.from({ length: 80 }, (_, i) => ({
      tsMs: T0 + i * H,
      open: 3000 + i * 4,
      high: 3000 + i * 4 + 30,
      low: 3000 + i * 4 - 12,
      close: 3000 + i * 4 + 10,
      volume: 400,
    }));
    const fills: AlphaFillInput[] = [
      { tsMs: T0 + 2 * H, instrumentId: "ETHUSDTSWAP.OKX", side: "BUY", price: 3010, quantity: 1.5, commission: 1.0, realizedPnl: 0, liquiditySide: "MAKER" },
      { tsMs: T0 + 6 * H, instrumentId: "ETHUSDTSWAP.OKX", side: "BUY", price: 3025, quantity: 0.5, commission: 0.5, realizedPnl: 0, liquiditySide: "TAKER" },
    ];
    const map = new Map<string, OkxCandleBar[]>([["ETH-USDT-SWAP", ethCandles]]);
    const deep = computeAlphaDeepAnalysis([], fills, map, T0 + 79 * H);
    expect(deep.trades.availability).toBe("AVAILABLE");
    expect(deep.trades.closedTrades).toBe(0);
    expect(deep.trades.openTrades).toBe(1);
    expect(deep.trades.scatterPoints).toHaveLength(1);
    expect(deep.trades.scatterPoints[0]!.isOpen).toBe(true);
    expect(deep.trades.scatterPoints[0]!.mfePct).toBeGreaterThan(0);
    expect(deep.trades.eRatioByHorizon[0]!.sampleCount).toBe(1);
    expect(deep.trades.winRatePct).toBeNull();
  });
});

describe("Alpha Deep Analysis & Portfolio APF analytics", () => {
  it("computes Pearson, Spearman, Diversification Ratio, Risk Contribution, Leave-One-Out, Co-Occurrence, and Complementarity", () => {
    const btc = makeSyntheticCandles(120, 90_000);
    const eth = makeSyntheticCandles(120, 3000);
    const map = new Map<string, OkxCandleBar[]>([
      ["BTC-USDT-SWAP", btc],
      ["ETH-USDT-SWAP", eth],
    ]);
    const market = classifyMarketRegimes(btc, 24);

    const makeSnaps = (seedSign: number, mult: number): AlphaSnapshotInput[] => {
      let pnl = 0;
      let peak = 100_000;
      return btc.slice(24).map((bar, i) => {
        const delta = seedSign * (i % 5 === 0 ? -90 : 55 * mult) + (i % 7 === 0 ? 40 : -10);
        pnl += delta;
        const eq = 100_000 + pnl;
        if (eq > peak) peak = eq;
        return {
          tsMs: bar.tsMs,
          equity: eq,
          netPnl: pnl,
          grossPnl: pnl + i * 2,
          realizedPnl: pnl * 0.9,
          unrealizedPnl: pnl * 0.1,
          feeTotal: i * 2,
          fundingPnl: 0.5,
          drawdown: (eq - peak) / peak,
          cashTotal: 100_000,
          cashFree: 85_000,
          cashLocked: 15_000,
          marginInitial: 15_000,
          totalNotional: 35_000,
        };
      });
    };

    const a1Snaps = makeSnaps(1, 1.2);
    const a2Snaps = makeSnaps(-1, 0.4); // negatively correlated / diversifying sleeve!
    const a3Snaps = makeSnaps(1, 0.8);

    const alphaDeep = computeAlphaDeepAnalysis(a1Snaps, [], map);
    expect(alphaDeep.distribution.periods).toBeGreaterThan(80);
    expect(alphaDeep.distribution.psr).not.toBeNull();
    expect(alphaDeep.benchmarks.btc.pearsonR).not.toBeNull();
    expect(alphaDeep.benchmarks.eth.spearmanRho).not.toBeNull();

    const pfDeep = computePortfolioDeepAnalysis(
      [
        { alphaId: "alpha@v1@a1", label: "a1", allocatedCapital: 100_000, snapshots: a1Snaps },
        { alphaId: "alpha@v1@a2", label: "a2", allocatedCapital: 100_000, snapshots: a2Snaps },
        { alphaId: "alpha@v1@a3", label: "a3", allocatedCapital: 100_000, snapshots: a3Snaps },
      ],
      market,
      map,
    );

    expect(pfDeep.kpis.memberCount).toBe(3);
    expect(pfDeep.kpis.diversificationRatio).not.toBeNull();
    expect(pfDeep.kpis.diversificationRatio!).toBeGreaterThan(1.0);
    expect(pfDeep.kpis.effectiveN).toBeCloseTo(3, 1);
    expect(pfDeep.correlationMatrix.rows).toHaveLength(3);
    expect(pfDeep.correlationMatrix.cols).toHaveLength(5); // 3 alphas + BTC + ETH
    expect(pfDeep.correlationMatrix.spearman[0]![0]).toBe(1);
    expect(pfDeep.allocationsVsRisk).toHaveLength(3);
    const sumRc = pfDeep.allocationsVsRisk.reduce((acc, r) => acc + (r.riskContributionPct ?? 0), 0);
    expect(sumRc).toBeCloseTo(100, 0);
    expect(pfDeep.leaveOneOut).toHaveLength(3);
    expect(pfDeep.capitalEfficiency).toHaveLength(3);
    expect(pfDeep.regimeComplementarity.rows).toHaveLength(4); // 3 alphas + Portfolio

    expect(pearson([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])).toBeCloseTo(1, 5);
    expect(spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 100])).toBeCloseTo(1, 5);
  });
});

describe("ObservedReadController deep route validation", () => {
  it("validates alphaId and portfolioId parameters on deep endpoints", async () => {
    const ctrl = new ObservedReadController(
      {
        enabled: () => true,
        alphaDeep: vi.fn(async () => ({ schema_version: "portal.execution.observed-alpha-deep.v1" })),
        portfolioDeep: vi.fn(async () => ({ schema_version: "portal.execution.observed-portfolio-deep.v1" })),
      } as never,
      { canReadExecution: vi.fn(async () => true) } as never,
      { EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: "ws_1" } as unknown as never,
    );
    const req = { portalUser: { userId: "u1" }, portalSession: {}, portalWorkspaceId: "ws_1" } as never;

    await expect(ctrl.alphaDeep(req, "../bad", { environment: "paper", window: "90d" })).rejects.toBeInstanceOf(ObservedReadError);
    await expect(ctrl.portfolioDeep(req, "bad id!", { environment: "paper", window: "90d" })).rejects.toBeInstanceOf(ObservedReadError);
    await expect(ctrl.alphaDeep(req, "alpha@v1@crossec-ema-pfl-v1", { environment: "paper", window: "90d" })).resolves.toMatchObject({
      schema_version: "portal.execution.observed-alpha-deep.v1",
    });
    await expect(ctrl.portfolioDeep(req, "pm-v220-acceptance-paper", { environment: "paper", window: "90d" })).resolves.toMatchObject({
      schema_version: "portal.execution.observed-portfolio-deep.v1",
    });
  });
});

describe("queryArchivedAlphas", () => {
  it("filters rows to ARCHIVED deployments within allowedEnvs and sorts latest first", async () => {
    const mockPool = {
      query: vi.fn(async () => ({
        rows: [
          {
            alpha_id: "alpha@v1@crossec-ema-pfl-v1",
            alpha_label: "alpha@v1@crossec-ema-pfl-v1",
            version: "v1",
            stage: "PAPER",
            health: "ATTENTION",
            owner: "Bobby",
            deployments: [
              {
                deployment_id: "dep-1",
                stage: "PAPER",
                venue: "OKX",
                account_id: "acct-1",
                portfolio_id: "pf-1",
                portfolio_name: "crossec-v1-paper",
                currency: "USDT",
                net_pnl: "9199.84",
                realized_pnl: "9199.84",
                unrealized_pnl: "0",
                balance_total: "609100.78",
                allocation: "0",
                state: "ARCHIVED",
                updated_at: "2026-12-07T09:27:34Z",
              },
            ],
          },
          {
            alpha_id: "sbx-alpha-bin-n",
            alpha_label: "sbx-alpha-bin-n",
            version: "UNVERSIONED",
            stage: "SANDBOX",
            health: "ATTENTION",
            owner: null,
            deployments: [
              {
                deployment_id: "dep-sbx",
                stage: "SANDBOX",
                venue: "BINANCE",
                account_id: "sbx-bin-n",
                portfolio_id: null,
                portfolio_name: null,
                currency: "USDT",
                net_pnl: "-0.12",
                state: "ARCHIVED",
                updated_at: "2026-12-03T04:15:17Z",
              },
            ],
          },
          {
            alpha_id: "alpha@v1@active-only",
            alpha_label: "alpha@v1@active-only",
            version: "v1",
            stage: "PAPER",
            health: "READY",
            owner: null,
            deployments: [{ deployment_id: "dep-active", stage: "PAPER", state: "ACTIVE", updated_at: "2026-12-07T09:00:00Z" }],
          },
        ],
      })),
    } as unknown as never;

    const allRes = await queryArchivedAlphas(mockPool, "ws_1", ["paper", "sandbox"]);
    expect(allRes.schema_version).toBe("portal.execution.observed-archived-alphas.v1");
    expect(allRes.count).toBe(2);
    expect(allRes.items[0]!.alpha_id).toBe("alpha@v1@crossec-ema-pfl-v1");
    expect(allRes.items[0]!.deployments[0]!.net_pnl).toBe("9199.84");
    expect(allRes.items[1]!.alpha_id).toBe("sbx-alpha-bin-n");

    const paperOnly = await queryArchivedAlphas(mockPool, "ws_1", ["paper"]);
    expect(paperOnly.count).toBe(1);
    expect(paperOnly.items[0]!.alpha_id).toBe("alpha@v1@crossec-ema-pfl-v1");
  });
});
