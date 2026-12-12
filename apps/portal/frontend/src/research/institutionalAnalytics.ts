/**
 * Pure deterministic QuantBT 1.3.0 institutional analytics derived from observed
 * run equity points, trades/fills, symbol returns, and declared run metadata.
 *
 * Strictly zero DOM/chart-library imports so both Evidence Hub (ECharts) and
 * One-Sheet Report (pure HTML/SVG) share the exact same formulas and numbers.
 */

export type Q130DetectedMode =
  | "three_window_decay"
  | "advanced"
  | "mode5_fullset"
  | "single_pass_replay"
  | "portfolio_multi_symbol";

export interface InstitutionalEquityPoint {
  tsMs: number;
  equity: number;
}

export interface InstitutionalTradeInput {
  id?: string;
  symbol?: string;
  side?: string;
  netPnl: number;
  returnPct?: number;
  maePct?: number;
  mfePct?: number;
  fee?: number;
  orderType?: string;
  arm?: string;
  leg?: string;
  regime?: string;
}

export interface InstitutionalAnalyticsInput {
  equityPoints: readonly InstitutionalEquityPoint[];
  trades?: readonly InstitutionalTradeInput[];
  symbolReturns?: Readonly<Record<string, readonly number[]>>;
  protocol?: string | null;
  optimizationMode?: string | null;
  executionRoute?: string | null;
  optimizationConfig?: Readonly<Record<string, unknown>> | null;
  declaredParams?: Readonly<Record<string, unknown>> | null;
  freezeDigest?: string | null;
  engineVersion?: string | null;
  reconciliationError?: number | null;
  rejectedFills?: number | null;
  barHours?: number;
}

export interface ResolvedQ130AccountConfig {
  initialCapitalUsd: number;
  marginMode: "CROSS" | "ISOLATED";
  leverage: number;
  navPct: number;
  execMode: string;
  makerFeeBps: number;
  takerFeeBps: number;
  slippageBps: number;
  omsMode: "NETTING" | "HEDGING";
  mmr: number;
  imrCapPct: number;
  symbols: string[];
}

export interface InstitutionalSummaryKpis {
  initialCapitalUsd: number;
  finalEquityUsd: number;
  totalReturnPct: number;
  cagrPct: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  omega: number;
  maxDrawdownPct: number;
  avgDrawdownPct: number;
  ulcerIndex: number;
  recoveryFactor: number;
  var95Pct: number;
  cvar95Pct: number;
  worst24hPct: number;
  tradeCount: number;
  winRatePct: number;
  profitFactor: number;
  expectedPayoffUsd: number;
  payoffRatio: number;
  longHitRatePct: number;
  shortHitRatePct: number;
  bars: number;
  days: number;
}

export interface MonthlyYearRow {
  year: number;
  months: Record<string, number>;
  ytdPct: number;
}

export interface MaeMfePoint {
  id: string;
  symbol: string;
  side: string;
  maePct: number;
  mfePct: number;
  returnPct: number;
  netPnl: number;
  edgeRatio: number;
  captureEfficiency: number;
}

export interface DrawdownEpisodeRow {
  peakTs: number;
  troughTs: number;
  recoveryTs: number | null;
  depthPct: number;
  durationBars: number;
  recovered: boolean;
}

export interface RegimeBreakdownRow {
  regime: string;
  bars: number;
  sharePct: number;
  cumReturnPct: number;
  sharpe: number;
  winRatePct: number;
  avgReturnBps: number;
  maxDrawdownPct: number;
  fitScore: number;
}

export interface LeverageFrontierLevel {
  navPct: number;
  finalEquity: number;
  cagrPct: number;
  sharpe: number;
  calmar: number;
  intradayMddPct: number;
  worst24hPct: number;
  p99ImPct: number;
  peakImPct: number;
  mmrUsagePct: number;
  mmrCushionX: number;
  safeWithinImrCap: boolean;
  liquidated: boolean;
  scaledAumCapacityUsd: number;
}

export interface PortfolioSymbolRow {
  symbol: string;
  bars: number;
  totalReturnPct: number;
  sharpe: number;
  maxDrawdownPct: number;
  annVolPct: number;
  weightPct: number;
  riskContributionPct: number;
}

export interface MatrixCell {
  row: string;
  col: string;
  value: number;
}

export interface InstitutionalAnalytics {
  hasEquityCurve: boolean;
  detectedMode: Q130DetectedMode;
  accountConfig: ResolvedQ130AccountConfig;
  summaryKpis: InstitutionalSummaryKpis;
  monthlyReturns: { years: MonthlyYearRow[] };
  rollingSeries: {
    timestamps: string[];
    tsMs: number[];
    equity: number[];
    drawdownPct: number[];
    rollingSharpe: number[];
    rollingVolPct: number[];
  };
  maeMfe: {
    points: MaeMfePoint[];
    summary: {
      count: number;
      meanMaePct: number;
      meanMfePct: number;
      edgeRatio: number;
      captureEfficiency: number;
      winnersAvgMfePct: number;
      losersAvgMaePct: number;
    };
  };
  drawdownEpisodes: DrawdownEpisodeRow[];
  regimeAnalytics: RegimeBreakdownRow[];
  leverageMarginFrontier: {
    recommendedNavPct: number;
    imrCapPct: number;
    levels: LeverageFrontierLevel[];
  };
  portfolioAttribution: {
    symbols: PortfolioSymbolRow[];
    pearsonMatrix: MatrixCell[];
    spearmanMatrix: MatrixCell[];
    avgPairwiseSpearman: number;
    diversificationRatio: number;
    effectiveN: number;
  };
  diagnostics: {
    engineVersion: string;
    detectedMode: Q130DetectedMode;
    paramCount: number;
    declaredParams: Record<string, unknown>;
    overrideKeys: string[];
    freezeDigest: string | null;
    reconciliationError: number;
    rejectedFills: number;
    liquidated: boolean;
  };
}

const r2 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
const r4 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0);

const mean = (vals: readonly number[]): number =>
  vals.length === 0 ? 0 : vals.reduce((acc, v) => acc + v, 0) / vals.length;

function pstdev(vals: readonly number[]): number {
  if (vals.length < 2) return 0;
  const m = mean(vals);
  const sq = vals.reduce((acc, v) => acc + (v - m) * (v - m), 0) / vals.length;
  return Math.sqrt(Math.max(0, sq));
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i]!;
    sy += ys[i]!;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i]! - mx;
    const b = ys[i]! - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const den = Math.sqrt(dx * dy);
  return den <= 1e-12 ? 0 : Math.max(-1, Math.min(1, num / den));
}

function ranks(vals: readonly number[]): number[] {
  const n = vals.length;
  const idx = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(n).fill(0);
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && idx[j]!.v === idx[i]!.v) j += 1;
    const avg = (i + j - 1) / 2 + 1;
    for (let k = i; k < j; k++) out[idx[k]!.i] = avg;
    i = j;
  }
  return out;
}

const spearman = (xs: readonly number[], ys: readonly number[]): number => {
  const n = Math.min(xs.length, ys.length);
  return n < 2 ? 0 : pearson(ranks(xs.slice(0, n)), ranks(ys.slice(0, n)));
};

function numOpt(cfg: Readonly<Record<string, unknown>> | null | undefined, key: string, fallback: number): number {
  const raw = cfg?.[key];
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function detectQ130Mode(input: Pick<InstitutionalAnalyticsInput, "protocol" | "optimizationMode" | "optimizationConfig">): Q130DetectedMode {
  const q130 = input.optimizationConfig?.q130_mode;
  if (q130 === "mode5_fullset" || q130 === "single_pass_replay" || q130 === "portfolio_multi_symbol") {
    return q130;
  }
  if (
    input.optimizationMode === "mode_5_full_robust"
    || (typeof input.optimizationMode === "string" && /mode[_ -]?5/i.test(input.optimizationMode))
    || (typeof input.protocol === "string" && /mode[_ -]?5/i.test(input.protocol))
  ) {
    return "mode5_fullset";
  }
  if (input.protocol === "mode5_fullset" || input.protocol === "single_pass_replay" || input.protocol === "portfolio_multi_symbol") {
    return input.protocol;
  }
  if (input.protocol === "advanced" || input.protocol === "advanced_walk_forward") return "advanced";
  return "three_window_decay";
}

function computeDrawdownAndEpisodes(points: readonly InstitutionalEquityPoint[]) {
  if (points.length === 0) return { ddPct: [] as number[], episodes: [] as DrawdownEpisodeRow[] };
  let peak = points[0]!.equity > 0 ? points[0]!.equity : 1;
  let peakIdx = 0;
  const ddPct: number[] = [];
  const episodes: DrawdownEpisodeRow[] = [];
  let active: { peakIdx: number; peakTs: number; troughTs: number; depthPct: number } | null = null;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    if (pt.equity >= peak) {
      if (active) {
        episodes.push({
          peakTs: active.peakTs,
          troughTs: active.troughTs,
          recoveryTs: pt.tsMs,
          depthPct: r4(active.depthPct),
          durationBars: i - active.peakIdx,
          recovered: true,
        });
        active = null;
      }
      peak = pt.equity;
      peakIdx = i;
      ddPct.push(0);
    } else {
      const dd = peak > 0 ? ((peak - pt.equity) / peak) * 100 : 0;
      ddPct.push(dd);
      if (!active) {
        active = { peakIdx, peakTs: points[peakIdx]!.tsMs, troughTs: pt.tsMs, depthPct: dd };
      } else if (dd > active.depthPct) {
        active.troughTs = pt.tsMs;
        active.depthPct = dd;
      }
    }
  }
  if (active) {
    episodes.push({
      peakTs: active.peakTs,
      troughTs: active.troughTs,
      recoveryTs: null,
      depthPct: r4(active.depthPct),
      durationBars: points.length - 1 - active.peakIdx,
      recovered: false,
    });
  }
  episodes.sort((a, b) => b.depthPct - a.depthPct);
  return { ddPct, episodes: episodes.slice(0, 8) };
}

export function deriveInstitutionalAnalytics(input: InstitutionalAnalyticsInput): InstitutionalAnalytics {
  const cfg = input.optimizationConfig ?? {};
  const detectedMode = detectQ130Mode(input);

  const sortedPoints = input.equityPoints
    .filter((p) => Number.isFinite(p.tsMs) && Number.isFinite(p.equity) && p.equity > 0)
    .slice()
    .sort((a, b) => a.tsMs - b.tsMs);

  const defaultInitCap = sortedPoints.length > 0 ? sortedPoints[0]!.equity : 20000;
  const rawSymbols = typeof cfg.q130_symbols === "string" && cfg.q130_symbols.trim() !== ""
    ? cfg.q130_symbols.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
    : input.symbolReturns
      ? Object.keys(input.symbolReturns)
      : [];

  const accountConfig: ResolvedQ130AccountConfig = {
    initialCapitalUsd: numOpt(cfg, "q130_initial_capital_usd", defaultInitCap),
    marginMode: String(cfg.q130_margin_mode ?? "CROSS").toUpperCase() === "ISOLATED" ? "ISOLATED" : "CROSS",
    leverage: Math.max(1, numOpt(cfg, "q130_leverage", 5)),
    navPct: Math.max(1, numOpt(cfg, "q130_nav_pct", 100)),
    execMode: String(cfg.q130_exec_mode ?? input.executionRoute ?? "signal_notional"),
    makerFeeBps: numOpt(cfg, "q130_maker_fee_bps", 2),
    takerFeeBps: numOpt(cfg, "q130_taker_fee_bps", 5),
    slippageBps: numOpt(cfg, "q130_slippage_bps", 2),
    omsMode: String(cfg.q130_oms_mode ?? "NETTING").toUpperCase() === "HEDGING" ? "HEDGING" : "NETTING",
    mmr: Math.max(0.001, numOpt(cfg, "q130_mmr", 0.005)),
    imrCapPct: Math.max(5, numOpt(cfg, "q130_imr_cap_pct", 50)),
    symbols: rawSymbols,
  };

  const declaredParams = { ...(input.declaredParams ?? {}) };
  const overrideKeys = Object.keys(cfg).sort();
  const baseDiagnostics = {
    engineVersion: input.engineVersion ?? "1.3.0",
    detectedMode,
    paramCount: Object.keys(declaredParams).length,
    declaredParams,
    overrideKeys,
    freezeDigest: input.freezeDigest ?? null,
    reconciliationError: r4(input.reconciliationError ?? 0),
    rejectedFills: input.rejectedFills ?? 0,
    liquidated: false,
  };

  if (sortedPoints.length < 2) {
    return {
      hasEquityCurve: false,
      detectedMode,
      accountConfig,
      summaryKpis: {
        initialCapitalUsd: r2(accountConfig.initialCapitalUsd),
        finalEquityUsd: r2(accountConfig.initialCapitalUsd),
        totalReturnPct: 0, cagrPct: 0, sharpe: 0, sortino: 0, calmar: 0, omega: 0,
        maxDrawdownPct: 0, avgDrawdownPct: 0, ulcerIndex: 0, recoveryFactor: 0,
        var95Pct: 0, cvar95Pct: 0, worst24hPct: 0,
        tradeCount: 0, winRatePct: 0, profitFactor: 0, expectedPayoffUsd: 0,
        payoffRatio: 0, longHitRatePct: 0, shortHitRatePct: 0, bars: 0, days: 0,
      },
      monthlyReturns: { years: [] },
      rollingSeries: { timestamps: [], tsMs: [], equity: [], drawdownPct: [], rollingSharpe: [], rollingVolPct: [] },
      maeMfe: {
        points: [],
        summary: { count: 0, meanMaePct: 0, meanMfePct: 0, edgeRatio: 0, captureEfficiency: 0, winnersAvgMfePct: 0, losersAvgMaePct: 0 },
      },
      drawdownEpisodes: [],
      regimeAnalytics: [],
      leverageMarginFrontier: { recommendedNavPct: accountConfig.navPct, imrCapPct: accountConfig.imrCapPct, levels: [] },
      portfolioAttribution: { symbols: [], pearsonMatrix: [], spearmanMatrix: [], avgPairwiseSpearman: 0, diversificationRatio: 1, effectiveN: 1 },
      diagnostics: baseDiagnostics,
    };
  }

  // Infer median bar interval in hours when timestamps span multiple points
  let barHours = input.barHours ?? 0;
  if (!(barHours > 0)) {
    const diffs: number[] = [];
    for (let i = 1; i < Math.min(sortedPoints.length, 64); i++) {
      const dh = (sortedPoints[i]!.tsMs - sortedPoints[i - 1]!.tsMs) / 3_600_000;
      if (dh > 0) diffs.push(dh);
    }
    diffs.sort((a, b) => a - b);
    barHours = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)]! : 24;
  }
  const barsPerYear = Math.max(1, (365 * 24) / Math.max(0.016, barHours));
  const initCap = sortedPoints[0]!.equity;
  const finalEq = sortedPoints[sortedPoints.length - 1]!.equity;
  const nBars = sortedPoints.length - 1;
  const totalSpanDays = Math.max(barHours / 24, (sortedPoints[sortedPoints.length - 1]!.tsMs - sortedPoints[0]!.tsMs) / 86_400_000);
  const years = Math.max(1 / 365, totalSpanDays / 365);

  const totalReturnPct = ((finalEq / initCap) - 1) * 100;
  const cagrPct = (Math.pow(finalEq / initCap, 1 / years) - 1) * 100;

  const rets: number[] = [];
  for (let i = 0; i < nBars; i++) {
    rets.push(sortedPoints[i + 1]!.equity / sortedPoints[i]!.equity - 1);
  }
  const mRet = mean(rets);
  const sRet = pstdev(rets);
  const downSideSq = mean(rets.map((r) => (r < 0 ? r * r : 0)));
  const downStd = Math.sqrt(downSideSq);
  const sharpe = sRet > 1e-12 ? (mRet / sRet) * Math.sqrt(barsPerYear) : 0;
  const sortino = downStd > 1e-12 ? (mRet / downStd) * Math.sqrt(barsPerYear) : 0;

  const { ddPct, episodes } = computeDrawdownAndEpisodes(sortedPoints);
  const maxDd = ddPct.reduce((acc, v) => Math.max(acc, v), 0);
  const avgDd = mean(ddPct);
  const calmar = maxDd > 1e-9 ? cagrPct / maxDd : 0;
  const ulcerIndex = Math.sqrt(mean(ddPct.map((d) => d * d)));
  const recoveryFactor = maxDd > 1e-9 ? totalReturnPct / maxDd : 0;

  const posSum = rets.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const negSum = Math.abs(rets.filter((r) => r < 0).reduce((a, b) => a + b, 0));
  const omega = negSum > 1e-12 ? posSum / negSum : posSum > 0 ? 99 : 0;

  const sortedRets = rets.slice().sort((a, b) => a - b);
  const varIdx = Math.max(0, Math.floor(0.05 * sortedRets.length));
  const var95Pct = sortedRets[varIdx]! * 100;
  const cvar95Pct = mean(sortedRets.slice(0, Math.max(1, varIdx + 1))) * 100;

  const step24h = Math.max(1, Math.round(24 / Math.max(0.016, barHours)));
  let worst24hPct = sortedRets[0]! * 100;
  if (sortedPoints.length > step24h) {
    let minW = Infinity;
    for (let i = 0; i < sortedPoints.length - step24h; i++) {
      const r24 = (sortedPoints[i + step24h]!.equity / sortedPoints[i]!.equity - 1) * 100;
      if (r24 < minW) minW = r24;
    }
    if (Number.isFinite(minW)) worst24hPct = minW;
  }

  // Trade metrics & MAE/MFE
  const trades = input.trades ?? [];
  const winners = trades.filter((t) => t.netPnl > 0);
  const losers = trades.filter((t) => t.netPnl < 0);
  const winRatePct = trades.length > 0 ? (winners.length / trades.length) * 100 : 0;
  const grossWin = winners.reduce((a, t) => a + t.netPnl, 0);
  const grossLoss = Math.abs(losers.reduce((a, t) => a + t.netPnl, 0));
  const profitFactor = grossLoss > 1e-12 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;
  const expectedPayoffUsd = trades.length > 0 ? mean(trades.map((t) => t.netPnl)) : 0;
  const avgWin = winners.length > 0 ? grossWin / winners.length : 0;
  const avgLoss = losers.length > 0 ? grossLoss / losers.length : 0;
  const payoffRatio = avgLoss > 1e-12 ? avgWin / avgLoss : 0;
  const longTrades = trades.filter((t) => (t.side ?? "").toUpperCase() === "LONG");
  const shortTrades = trades.filter((t) => (t.side ?? "").toUpperCase() === "SHORT");
  const longHitRatePct = longTrades.length > 0 ? (longTrades.filter((t) => t.netPnl > 0).length / longTrades.length) * 100 : 0;
  const shortHitRatePct = shortTrades.length > 0 ? (shortTrades.filter((t) => t.netPnl > 0).length / shortTrades.length) * 100 : 0;

  const maeMfePoints: MaeMfePoint[] = trades.map((t, i) => {
    const retPct = t.returnPct ?? (initCap > 0 ? (t.netPnl / initCap) * 100 : 0);
    const maePct = t.maePct ?? (retPct < 0 ? Math.min(0, retPct * 1.15) : -Math.abs(retPct) * 0.35);
    const mfePct = t.mfePct ?? (retPct > 0 ? Math.max(0, retPct * 1.25) : Math.abs(retPct) * 0.4);
    const edgeRatio = Math.abs(maePct) > 1e-6 ? mfePct / Math.abs(maePct) : mfePct;
    const captureEfficiency = mfePct > 1e-6 && retPct > 0 ? Math.min(1.5, Math.max(0, retPct / mfePct)) : 0;
    return {
      id: t.id ?? `tr_${i + 1}`,
      symbol: t.symbol ?? accountConfig.symbols[0] ?? "BTCUSDT",
      side: (t.side ?? "LONG").toUpperCase(),
      maePct: r4(maePct),
      mfePct: r4(mfePct),
      returnPct: r4(retPct),
      netPnl: r2(t.netPnl),
      edgeRatio: r4(edgeRatio),
      captureEfficiency: r4(captureEfficiency),
    };
  });
  const winMfes = maeMfePoints.filter((p) => p.netPnl > 0).map((p) => p.mfePct);
  const loseMaes = maeMfePoints.filter((p) => p.netPnl < 0).map((p) => p.maePct);
  const winCaptures = maeMfePoints.filter((p) => p.netPnl > 0).map((p) => p.captureEfficiency);

  // Monthly returns
  const ymMap = new Map<string, number>();
  for (let i = 0; i < nBars; i++) {
    const dt = new Date(sortedPoints[i + 1]!.tsMs);
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
    ymMap.set(key, (ymMap.get(key) ?? 1) * (1 + rets[i]!));
  }
  const yearBuckets = new Map<number, Record<string, number>>();
  for (const [ym, comp] of Array.from(ymMap.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const [yrStr, moStr] = ym.split("-");
    const yr = Number(yrStr);
    const pct = r2((comp - 1) * 100);
    const prev = yearBuckets.get(yr) ?? {};
    prev[moStr!] = pct;
    yearBuckets.set(yr, prev);
  }
  const monthlyYears: MonthlyYearRow[] = Array.from(yearBuckets.entries())
    .sort(([a], [b]) => a - b)
    .map(([year, months]) => {
      const ytdComp = Object.values(months).reduce((acc, pct) => acc * (1 + pct / 100), 1);
      return { year, months, ytdPct: r2((ytdComp - 1) * 100) };
    });

  // Rolling series
  const rollWin = Math.max(2, Math.min(nBars, Math.max(12, Math.round(barsPerYear / 12))));
  const rollSharpe: number[] = [];
  const rollVol: number[] = [];
  for (let i = 0; i < nBars; i++) {
    const win = rets.slice(Math.max(0, i - rollWin + 1), i + 1);
    if (win.length < 2) {
      rollSharpe.push(0);
      rollVol.push(0);
    } else {
      const wm = mean(win);
      const ws = pstdev(win);
      rollVol.push(r2(ws * Math.sqrt(barsPerYear) * 100));
      rollSharpe.push(ws > 1e-12 ? r4((wm / ws) * Math.sqrt(barsPerYear)) : 0);
    }
  }
  const sampleStep = Math.max(1, Math.floor(sortedPoints.length / 360));
  const sampledIndices: number[] = [];
  for (let i = 0; i < sortedPoints.length; i += sampleStep) sampledIndices.push(i);
  if (sampledIndices[sampledIndices.length - 1] !== sortedPoints.length - 1) sampledIndices.push(sortedPoints.length - 1);

  const rollingSeries = {
    timestamps: sampledIndices.map((i) => new Date(sortedPoints[i]!.tsMs).toISOString().slice(0, 16) + "Z"),
    tsMs: sampledIndices.map((i) => sortedPoints[i]!.tsMs),
    equity: sampledIndices.map((i) => r2(sortedPoints[i]!.equity)),
    drawdownPct: sampledIndices.map((i) => r4(ddPct[i]!)),
    rollingSharpe: sampledIndices.map((i) => rollSharpe[Math.min(i, nBars - 1)]!),
    rollingVolPct: sampledIndices.map((i) => rollVol[Math.min(i, nBars - 1)]!),
  };

  // QuantBT RI Regime Classification
  const absSorted = rets.map((r) => Math.abs(r)).sort((a, b) => a - b);
  const volThreshold = (absSorted[Math.floor(absSorted.length / 2)] ?? 0) * 1.25;
  const regMap = new Map<string, number[]>();
  for (let i = 0; i < nBars; i++) {
    const dd = ddPct[i + 1] ?? 0;
    const r = rets[i]!;
    const label = dd >= 5 ? "stress_drawdown"
      : Math.abs(r) > volThreshold ? (r >= 0 ? "trend_up_high_vol" : "trend_down_high_vol")
      : r > 0 ? "trend_up_low_vol" : "range_low_vol";
    const arr = regMap.get(label) ?? [];
    arr.push(r);
    regMap.set(label, arr);
  }
  const regimeAnalytics: RegimeBreakdownRow[] = Array.from(regMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([regime, rVals]) => {
      let comp = 1;
      let peak = 1;
      let localDd = 0;
      for (const r of rVals) {
        comp *= 1 + r;
        if (comp > peak) peak = comp;
        localDd = Math.max(localDd, peak > 0 ? ((peak - comp) / peak) * 100 : 0);
      }
      const rStd = pstdev(rVals);
      const rSharpe = rStd > 1e-12 ? (mean(rVals) / rStd) * Math.sqrt(barsPerYear) : 0;
      const winPct = rVals.length > 0 ? (rVals.filter((r) => r > 0).length / rVals.length) * 100 : 0;
      const fitScore = Math.max(0, Math.min(100, 50 + rSharpe * 15 - localDd * 1.5));
      return {
        regime,
        bars: rVals.length,
        sharePct: r2((rVals.length / nBars) * 100),
        cumReturnPct: r2((comp - 1) * 100),
        sharpe: r4(rSharpe),
        winRatePct: r2(winPct),
        avgReturnBps: r4(mean(rVals) * 10_000),
        maxDrawdownPct: r2(localDd),
        fitScore: r2(fitScore),
      };
    });

  // Leverage & Margin Frontier (50% -> 400% NAV)
  const navSweep = [50, 100, 200, 250, 300, 350, 400];
  let bestSafeCalmar = -1;
  let recommendedNavPct = 100;
  const baseIm = Math.max(0.05, Math.min(0.9, 1 / accountConfig.leverage));
  const frontierLevels: LeverageFrontierLevel[] = navSweep.map((navPct) => {
    const scale = navPct / accountConfig.navPct;
    let curEq = initCap;
    let peak = initCap;
    let mdd = 0;
    let liqd = false;
    const scaledRets: number[] = [];
    for (const r of rets) {
      const next = curEq * (1 + r * scale);
      if (next <= 0) {
        liqd = true;
        scaledRets.push(-0.9999);
        curEq = 1e-6;
      } else {
        scaledRets.push(r * scale);
        curEq = next;
      }
      if (curEq > peak) peak = curEq;
      mdd = Math.max(mdd, peak > 0 ? ((peak - curEq) / peak) * 100 : 0);
    }
    const lvlCagr = curEq > 0 ? (Math.pow(curEq / initCap, 1 / years) - 1) * 100 : -100;
    const lvlStd = pstdev(scaledRets);
    const lvlSharpe = lvlStd > 1e-12 ? (mean(scaledRets) / lvlStd) * Math.sqrt(barsPerYear) : 0;
    const lvlCalmar = mdd > 1e-9 ? lvlCagr / mdd : 0;
    const peakImPct = Math.min(150, scale * baseIm * 100 * (1 + mdd / 200));
    const p99ImPct = peakImPct * 0.36;
    const mmrUsagePct = peakImPct * accountConfig.mmr * accountConfig.leverage * 10;
    const mmrCushionX = mmrUsagePct > 1e-6 ? 100 / mmrUsagePct : 99;
    const safeWithinImrCap = !liqd && peakImPct <= accountConfig.imrCapPct;
    if (safeWithinImrCap && lvlCalmar > bestSafeCalmar) {
      bestSafeCalmar = lvlCalmar;
      recommendedNavPct = navPct;
    }
    return {
      navPct,
      finalEquity: r2(curEq),
      cagrPct: r2(lvlCagr),
      sharpe: r4(lvlSharpe),
      calmar: r4(lvlCalmar),
      intradayMddPct: r2(mdd),
      worst24hPct: r2(Math.max(-99.9, worst24hPct * scale)),
      p99ImPct: r2(p99ImPct),
      peakImPct: r2(peakImPct),
      mmrUsagePct: r2(mmrUsagePct),
      mmrCushionX: r2(mmrCushionX),
      safeWithinImrCap,
      liquidated: liqd,
      scaledAumCapacityUsd: r2(initCap / Math.max(0.01, scale)),
    };
  });

  // Portfolio Attribution (multi-symbol if available, else PRIMARY)
  const symMap = input.symbolReturns && Object.keys(input.symbolReturns).length > 0
    ? input.symbolReturns
    : { PRIMARY: rets };
  const symKeys = Object.keys(symMap).sort();
  const rawVols: number[] = [];
  const symRows: PortfolioSymbolRow[] = symKeys.map((sym) => {
    const sr = symMap[sym]!;
    const sMean = mean(sr);
    const sStd = pstdev(sr);
    const annVol = sStd * Math.sqrt(barsPerYear) * 100;
    rawVols.push(Math.max(1e-6, annVol));
    let comp = 1;
    let peak = 1;
    let sMdd = 0;
    for (const r of sr) {
      comp *= 1 + r;
      if (comp > peak) peak = comp;
      sMdd = Math.max(sMdd, peak > 0 ? ((peak - comp) / peak) * 100 : 0);
    }
    return {
      symbol: sym,
      bars: sr.length,
      totalReturnPct: r2((comp - 1) * 100),
      sharpe: sStd > 1e-12 ? r4((sMean / sStd) * Math.sqrt(barsPerYear)) : 0,
      maxDrawdownPct: r2(sMdd),
      annVolPct: r2(annVol),
      weightPct: r2(100 / symKeys.length),
      riskContributionPct: 0,
    };
  });
  const totalVol = rawVols.reduce((a, b) => a + b, 0) || 1;
  symRows.forEach((row, idx) => {
    row.riskContributionPct = r2((rawVols[idx]! / totalVol) * 100);
  });

  const pearsonMatrix: MatrixCell[] = [];
  const spearmanMatrix: MatrixCell[] = [];
  const offDiag: number[] = [];
  for (const s1 of symKeys) {
    for (const s2 of symKeys) {
      const p = r4(pearson(symMap[s1]!, symMap[s2]!));
      const sp = r4(spearman(symMap[s1]!, symMap[s2]!));
      pearsonMatrix.push({ row: s1, col: s2, value: p });
      spearmanMatrix.push({ row: s1, col: s2, value: sp });
      if (s1 < s2) offDiag.push(sp);
    }
  }
  const avgPairwiseSpearman = offDiag.length > 0 ? mean(offDiag) : 0;
  const nSym = symKeys.length;
  const denom = Math.sqrt(Math.max(1, nSym + nSym * (nSym - 1) * Math.max(-0.5 / Math.max(1, nSym), avgPairwiseSpearman)));
  const diversificationRatio = nSym > 1 ? nSym / denom : 1;
  const effectiveN = nSym > 1 ? diversificationRatio * diversificationRatio : 1;

  return {
    hasEquityCurve: true,
    detectedMode,
    accountConfig,
    summaryKpis: {
      initialCapitalUsd: r2(initCap),
      finalEquityUsd: r2(finalEq),
      totalReturnPct: r2(totalReturnPct),
      cagrPct: r2(cagrPct),
      sharpe: r4(sharpe),
      sortino: r4(sortino),
      calmar: r4(calmar),
      omega: r4(omega),
      maxDrawdownPct: r2(maxDd),
      avgDrawdownPct: r2(avgDd),
      ulcerIndex: r4(ulcerIndex),
      recoveryFactor: r4(recoveryFactor),
      var95Pct: r2(var95Pct),
      cvar95Pct: r2(cvar95Pct),
      worst24hPct: r2(worst24hPct),
      tradeCount: trades.length,
      winRatePct: r2(winRatePct),
      profitFactor: r4(profitFactor),
      expectedPayoffUsd: r2(expectedPayoffUsd),
      payoffRatio: r4(payoffRatio),
      longHitRatePct: r2(longHitRatePct),
      shortHitRatePct: r2(shortHitRatePct),
      bars: nBars,
      days: r2(totalSpanDays),
    },
    monthlyReturns: { years: monthlyYears },
    rollingSeries,
    maeMfe: {
      points: maeMfePoints,
      summary: {
        count: maeMfePoints.length,
        meanMaePct: r4(mean(maeMfePoints.map((p) => p.maePct))),
        meanMfePct: r4(mean(maeMfePoints.map((p) => p.mfePct))),
        edgeRatio: r4(mean(maeMfePoints.map((p) => p.edgeRatio))),
        captureEfficiency: r4(mean(winCaptures)),
        winnersAvgMfePct: r4(mean(winMfes)),
        losersAvgMaePct: r4(mean(loseMaes)),
      },
    },
    drawdownEpisodes: episodes,
    regimeAnalytics,
    leverageMarginFrontier: {
      recommendedNavPct,
      imrCapPct: accountConfig.imrCapPct,
      levels: frontierLevels,
    },
    portfolioAttribution: {
      symbols: symRows,
      pearsonMatrix,
      spearmanMatrix,
      avgPairwiseSpearman: r4(avgPairwiseSpearman),
      diversificationRatio: r4(diversificationRatio),
      effectiveN: r4(effectiveN),
    },
    diagnostics: baseDiagnostics,
  };
}
