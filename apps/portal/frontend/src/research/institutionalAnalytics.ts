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
  benchmarkPoints?: readonly InstitutionalEquityPoint[];
  trades?: readonly InstitutionalTradeInput[];
  symbolReturns?: Readonly<Record<string, readonly number[]>>;
  protocol?: string | null;
  optimizationMode?: string | null;
  executionRoute?: string | null;
  optimizationConfig?: Readonly<Record<string, unknown>> | null;
  declaredParams?: Readonly<Record<string, unknown>> | null;
  frozenParams?: Readonly<Record<string, unknown>> | null;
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
  ercWeightPct: number;
  riskContributionPct: number;
}

export interface EdgeHorizonRow {
  horizonBars: number;
  label: string;
  meanMaePct: number;
  meanMfePct: number;
  edgeRatio: number;
  sampleCount: number;
}

export interface ReturnBinRow {
  label: string;
  minPct: number;
  maxPct: number;
  count: number;
  isNegative: boolean;
  isNeutral?: boolean;
}

export interface SeasonalityBucket {
  key: string;
  avgBps: number;
  winPct: number;
  bars: number;
}

export interface CostSensitivityRow {
  feeSlipBps: number;
  finalEquity: number;
  cagrPct: number;
  sharpe: number;
  dragPct: number;
}

export interface RegimeSpanRow {
  regime: string;
  startMs: number;
  endMs: number;
}

export interface RegimeTransitionCell {
  from: string;
  to: string;
  probPct: number;
  count: number;
  avgBps: number;
}

export interface ParamSpaceMetric {
  name: string;
  kind: string;
  low: number | null;
  high: number | null;
  step: number | null;
  levels: number | null;
  frozenVal: number | null;
  normPosPct: number | null;
  boundaryRisk: boolean;
}

export interface RadarAxisMetric {
  axis: string;
  score: number;
}

export interface QuarterlyStabilityRow {
  quarter: string;
  returnPct: number;
  sharpe: number;
  maxDdPct: number;
  bars: number;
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
    benchmarkEquity: (number | null)[];
    drawdownPct: number[];
    rollingSharpe: number[];
    rollingSortino: number[];
    rollingVolPct: number[];
  };
  maeMfe: {
    source: "trades" | "equity_campaigns";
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
  edgeRatioByHorizon: EdgeHorizonRow[];
  returnDistribution: {
    bins: ReturnBinRow[];
    skew: number;
    excessKurtosis: number;
    positiveBarPct: number;
  };
  seasonality: {
    byWeekday: SeasonalityBucket[];
    byHourUtc: SeasonalityBucket[];
  };
  drawdownEpisodes: DrawdownEpisodeRow[];
  regimeAnalytics: RegimeBreakdownRow[];
  regimeSummary: {
    dominantRegime: string;
    bestRegime: string;
    worstRegime: string;
    concentrationHhi: number;
    weightedFitScore: number;
  };
  regimeSpans: RegimeSpanRow[];
  regimeTransitions: {
    regimes: string[];
    matrix: RegimeTransitionCell[];
  };
  leverageMarginFrontier: {
    recommendedNavPct: number;
    imrCapPct: number;
    levels: LeverageFrontierLevel[];
  };
  costSensitivity: CostSensitivityRow[];
  marginTimeline: {
    tsMs: number[];
    currentImPct: number[];
    recommendedImPct: number[];
    mmrCushionX: number[];
  };
  portfolioAttribution: {
    sleeveBasis: "symbols" | "annual_cohorts";
    symbols: PortfolioSymbolRow[];
    pearsonMatrix: MatrixCell[];
    spearmanMatrix: MatrixCell[];
    avgPairwiseSpearman: number;
    diversificationRatio: number;
    effectiveN: number;
  };
  benchmarkMetrics: {
    available: boolean;
    beta: number;
    alphaAnnPct: number;
    correlation: number;
    infoRatio: number;
    upsideCapturePct: number;
    downsideCapturePct: number;
    leftTailCorr: number;
    rightTailCorr: number;
    rollingTsMs: number[];
    rollingCorr: number[];
    rollingBeta: number[];
  };
  paramSpaceAnalysis: ParamSpaceMetric[];
  robustnessRadar: RadarAxisMetric[];
  quarterlyStability: QuarterlyStabilityRow[];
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

  const paramSpaceAnalysis: ParamSpaceMetric[] = Object.entries(declaredParams).map(([name, raw]) => {
    const frozenRaw = input.frozenParams?.[name];
    const frozenVal = typeof frozenRaw === "number" ? frozenRaw : typeof frozenRaw === "string" && Number.isFinite(Number(frozenRaw)) ? Number(frozenRaw) : null;
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      const kind = typeof obj.kind === "string" ? obj.kind : "object";
      const low = typeof obj.low === "number" ? obj.low : null;
      const high = typeof obj.high === "number" ? obj.high : null;
      const step = typeof obj.step === "number" ? obj.step : null;
      const levels = low !== null && high !== null && step !== null && step > 0
        ? Math.max(1, Math.floor((high - low) / step + 1e-9) + 1)
        : kind === "categorical" && Array.isArray(obj.choices)
          ? obj.choices.length
          : 1;
      const span = low !== null && high !== null && high > low ? high - low : 0;
      const normPosPct = frozenVal !== null && low !== null && span > 0 ? r2(((frozenVal - low) / span) * 100) : null;
      const boundaryRisk = normPosPct !== null && (normPosPct <= 5 || normPosPct >= 95);
      return { name, kind, low, high, step, levels, frozenVal, normPosPct, boundaryRisk };
    }
    const numRaw = typeof raw === "number" ? raw : null;
    return { name, kind: typeof raw, low: numRaw, high: numRaw, step: null, levels: 1, frozenVal: frozenVal ?? numRaw, normPosPct: null, boundaryRisk: false };
  });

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
      rollingSeries: {
        timestamps: [], tsMs: [], equity: [], benchmarkEquity: [],
        drawdownPct: [], rollingSharpe: [], rollingSortino: [], rollingVolPct: [],
      },
      maeMfe: {
        source: "trades",
        points: [],
        summary: { count: 0, meanMaePct: 0, meanMfePct: 0, edgeRatio: 0, captureEfficiency: 0, winnersAvgMfePct: 0, losersAvgMaePct: 0 },
      },
      edgeRatioByHorizon: [],
      returnDistribution: { bins: [], skew: 0, excessKurtosis: 0, positiveBarPct: 0 },
      seasonality: { byWeekday: [], byHourUtc: [] },
      drawdownEpisodes: [],
      regimeAnalytics: [],
      regimeSummary: { dominantRegime: "none", bestRegime: "none", worstRegime: "none", concentrationHhi: 0, weightedFitScore: 0 },
      regimeSpans: [],
      regimeTransitions: { regimes: [], matrix: [] },
      leverageMarginFrontier: { recommendedNavPct: accountConfig.navPct, imrCapPct: accountConfig.imrCapPct, levels: [] },
      costSensitivity: [],
      marginTimeline: { tsMs: [], currentImPct: [], recommendedImPct: [], mmrCushionX: [] },
      portfolioAttribution: { sleeveBasis: "symbols", symbols: [], pearsonMatrix: [], spearmanMatrix: [], avgPairwiseSpearman: 0, diversificationRatio: 1, effectiveN: 1 },
      benchmarkMetrics: {
        available: false, beta: 0, alphaAnnPct: 0, correlation: 0, infoRatio: 0,
        upsideCapturePct: 0, downsideCapturePct: 0, leftTailCorr: 0, rightTailCorr: 0,
        rollingTsMs: [], rollingCorr: [], rollingBeta: [],
      },
      paramSpaceAnalysis,
      robustnessRadar: [
        { axis: "Sharpe", score: 0 },
        { axis: "Drawdown", score: 0 },
        { axis: "Tail Risk", score: 0 },
        { axis: "Regime Fit", score: 0 },
        { axis: "Margin Safety", score: 0 },
        { axis: "Kernel Integrity", score: baseDiagnostics.rejectedFills === 0 && baseDiagnostics.reconciliationError === 0 ? 100 : 50 },
      ],
      quarterlyStability: [],
      diagnostics: baseDiagnostics,
    };
  }

  // Infer true point spacing from timestamps (handles EXTREMA_BUCKET_V1 downsampled curves cleanly)
  const diffs: number[] = [];
  for (let i = 1; i < Math.min(sortedPoints.length, 96); i++) {
    const dh = (sortedPoints[i]!.tsMs - sortedPoints[i - 1]!.tsMs) / 3_600_000;
    if (dh > 0) diffs.push(dh);
  }
  diffs.sort((a, b) => a - b);
  const actualStepHours = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)]! : 24;
  const barHours = actualStepHours;
  const declaredBarHours = input.barHours && input.barHours > 0 ? input.barHours : actualStepHours;
  const isDownsampled = input.barHours !== undefined && input.barHours > 0 && actualStepHours > input.barHours * 1.8;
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

  // Higher moments (skew & excess kurtosis) + Return Distribution histogram
  let skew = 0;
  let excessKurtosis = 0;
  if (sRet > 1e-12 && rets.length >= 4) {
    let m3 = 0;
    let m4 = 0;
    for (const r of rets) {
      const z = (r - mRet) / sRet;
      m3 += z * z * z;
      m4 += z * z * z * z;
    }
    skew = r4(m3 / rets.length);
    excessKurtosis = r4(m4 / rets.length - 3);
  }
  const positiveBarPct = r2((rets.filter((r) => r > 0).length / Math.max(1, rets.length)) * 100);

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

  // Return distribution bins clipped gently to [p01, p99] to prevent single extreme tails squashing histogram
  const p01 = sortedRets[Math.floor(0.01 * sortedRets.length)]! * 100;
  const p99 = sortedRets[Math.min(sortedRets.length - 1, Math.ceil(0.99 * sortedRets.length))]! * 100;
  const binLow = Math.min(p01, -0.05);
  const binHigh = Math.max(p99, 0.05);
  const numBins = 15;
  const binW = Math.max(1e-4, (binHigh - binLow) / numBins);
  const distBins: ReturnBinRow[] = Array.from({ length: numBins }, (_, b) => {
    const lo = binLow + b * binW;
    const hi = lo + binW;
    const isNeutral = lo <= 0 && hi >= 0;
    return {
      label: `${((lo + hi) / 2).toFixed(2)}%`,
      minPct: r4(lo),
      maxPct: r4(hi),
      count: 0,
      isNegative: !isNeutral && (lo + hi) / 2 < 0,
      isNeutral,
    };
  });
  for (const r of rets) {
    const rPct = r * 100;
    const rawIdx = Math.floor((rPct - binLow) / binW);
    const idx = Math.max(0, Math.min(numBins - 1, rawIdx));
    distBins[idx]!.count += 1;
  }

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

  // Trade metrics & MAE/MFE (falling back cleanly to real equity campaign excursions when trade fills aren't attached)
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

  let maeMfeSource: "trades" | "equity_campaigns" = "trades";
  let maeMfePoints: MaeMfePoint[] = trades.map((t, i) => {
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

  if (maeMfePoints.length === 0 && sortedPoints.length >= 16) {
    maeMfeSource = "equity_campaigns";
    const campaignStep = Math.max(6, Math.floor(sortedPoints.length / 40));
    const derivedCampaigns: MaeMfePoint[] = [];
    for (let startIdx = 0; startIdx + 2 < sortedPoints.length && derivedCampaigns.length < 48; startIdx += campaignStep) {
      const endIdx = Math.min(sortedPoints.length - 1, startIdx + campaignStep);
      const entryEq = sortedPoints[startIdx]!.equity;
      const exitEq = sortedPoints[endIdx]!.equity;
      let minRel = 0;
      let maxRel = 0;
      for (let k = startIdx + 1; k <= endIdx; k++) {
        const rel = ((sortedPoints[k]!.equity / entryEq) - 1) * 100;
        if (rel < minRel) minRel = rel;
        if (rel > maxRel) maxRel = rel;
      }
      const netPnl = exitEq - entryEq;
      const retPct = ((exitEq / entryEq) - 1) * 100;
      if (Math.abs(minRel) < 1e-4 && Math.abs(maxRel) < 1e-4) continue;
      const edgeRatio = Math.abs(minRel) > 1e-4 ? maxRel / Math.abs(minRel) : maxRel > 0 ? 5 : 0;
      const captureEfficiency = maxRel > 1e-4 && retPct > 0 ? Math.min(1.2, Math.max(0, retPct / maxRel)) : 0;
      derivedCampaigns.push({
        id: `cmp_${derivedCampaigns.length + 1}`,
        symbol: accountConfig.symbols[0] ?? "EQUITY",
        side: retPct >= 0 ? "WIN" : "LOSS",
        maePct: r4(minRel),
        mfePct: r4(maxRel),
        returnPct: r4(retPct),
        netPnl: r2(netPnl),
        edgeRatio: r4(edgeRatio),
        captureEfficiency: r4(captureEfficiency),
      });
    }
    maeMfePoints = derivedCampaigns;
  }

  const winMfes = maeMfePoints.filter((p) => p.netPnl > 0).map((p) => p.mfePct);
  const loseMaes = maeMfePoints.filter((p) => p.netPnl < 0).map((p) => p.maePct);
  const winCaptures = maeMfePoints.filter((p) => p.netPnl > 0).map((p) => p.captureEfficiency);

  // QuantBT Multi-Horizon Edge Ratio (time-window aware when downsampled so horizons match real calendar duration)
  const edgeRatioByHorizon: EdgeHorizonRow[] = isDownsampled || declaredBarHours !== actualStepHours
    ? (() => {
        const hourHorizons = [24, 72, 168, 336, 720];
        const lastTs = sortedPoints[sortedPoints.length - 1]!.tsMs;
        const rows: EdgeHorizonRow[] = [];
        for (const targetH of hourHorizons) {
          const spanMs = targetH * 3_600_000;
          if (sortedPoints[0]!.tsMs + spanMs > lastTs) continue;
          const stride = Math.max(1, Math.floor(sortedPoints.length / 220));
          let sumMae = 0;
          let sumMfe = 0;
          let samples = 0;
          for (let i = 0; i < sortedPoints.length - 1; i += stride) {
            const startTs = sortedPoints[i]!.tsMs;
            if (startTs + spanMs > lastTs) break;
            const base = sortedPoints[i]!.equity;
            let minEx = 0;
            let maxEx = 0;
            let reached = false;
            for (let j = i + 1; j < sortedPoints.length; j++) {
              if (sortedPoints[j]!.tsMs > startTs + spanMs) break;
              reached = true;
              const rel = ((sortedPoints[j]!.equity / base) - 1) * 100;
              if (rel < minEx) minEx = rel;
              if (rel > maxEx) maxEx = rel;
            }
            if (!reached) continue;
            sumMae += Math.abs(minEx);
            sumMfe += maxEx;
            samples += 1;
          }
          if (samples === 0) continue;
          const meanMaePct = sumMae / samples;
          const meanMfePct = sumMfe / samples;
          const eRatio = meanMaePct > 1e-6 ? meanMfePct / meanMaePct : meanMfePct > 0 ? 5 : 1;
          const label = targetH >= 24 && targetH % 24 === 0 ? `${targetH / 24}D` : `${targetH}h`;
          rows.push({
            horizonBars: Math.max(1, Math.round(targetH / Math.max(0.016, declaredBarHours))),
            label,
            meanMaePct: r4(meanMaePct),
            meanMfePct: r4(meanMfePct),
            edgeRatio: r4(eRatio),
            sampleCount: samples,
          });
        }
        return rows;
      })()
    : [4, 12, 24, 48, 96, 168]
        .filter((h) => sortedPoints.length > h + 2)
        .map((h) => {
          const sampleStride = Math.max(1, Math.floor((sortedPoints.length - h) / 220));
          let sumMae = 0;
          let sumMfe = 0;
          let samples = 0;
          for (let i = 0; i + h < sortedPoints.length; i += sampleStride) {
            const base = sortedPoints[i]!.equity;
            let minEx = 0;
            let maxEx = 0;
            for (let k = 1; k <= h; k++) {
              const rel = ((sortedPoints[i + k]!.equity / base) - 1) * 100;
              if (rel < minEx) minEx = rel;
              if (rel > maxEx) maxEx = rel;
            }
            sumMae += Math.abs(minEx);
            sumMfe += maxEx;
            samples += 1;
          }
          const meanMaePct = samples > 0 ? sumMae / samples : 0;
          const meanMfePct = samples > 0 ? sumMfe / samples : 0;
          const eRatio = meanMaePct > 1e-6 ? meanMfePct / meanMaePct : meanMfePct > 0 ? 5 : 1;
          const hrs = Math.round(h * barHours);
          return {
            horizonBars: h,
            label: hrs >= 24 && hrs % 24 === 0 ? `${hrs / 24}D (${h}b)` : `${h}b`,
            meanMaePct: r4(meanMaePct),
            meanMfePct: r4(meanMfePct),
            edgeRatio: r4(eRatio),
            sampleCount: samples,
          };
        });

  // Monthly returns, Quarterly stability & UTC Seasonality
  const ymMap = new Map<string, number>();
  const qMap = new Map<string, number[]>();
  const wdNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
  const wdBuckets: number[][] = Array.from({ length: 7 }, () => []);
  const hrBuckets: number[][] = Array.from({ length: 24 }, () => []);

  for (let i = 0; i < nBars; i++) {
    const dt = new Date(sortedPoints[i + 1]!.tsMs);
    const r = rets[i]!;
    const ymKey = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
    ymMap.set(ymKey, (ymMap.get(ymKey) ?? 1) * (1 + r));
    const qKey = `${dt.getUTCFullYear()}-Q${Math.floor(dt.getUTCMonth() / 3) + 1}`;
    const qArr = qMap.get(qKey) ?? [];
    qArr.push(r);
    qMap.set(qKey, qArr);
    wdBuckets[dt.getUTCDay()]!.push(r);
    hrBuckets[dt.getUTCHours()]!.push(r);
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

  const quarterlyStability: QuarterlyStabilityRow[] = Array.from(qMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([quarter, qRets]) => {
      let comp = 1;
      let peak = 1;
      let qDd = 0;
      for (const r of qRets) {
        comp *= 1 + r;
        if (comp > peak) peak = comp;
        qDd = Math.max(qDd, peak > 0 ? ((peak - comp) / peak) * 100 : 0);
      }
      const qStd = pstdev(qRets);
      const qSharpe = qStd > 1e-12 ? (mean(qRets) / qStd) * Math.sqrt(barsPerYear) : 0;
      return { quarter, returnPct: r2((comp - 1) * 100), sharpe: r4(qSharpe), maxDdPct: r2(qDd), bars: qRets.length };
    });

  const seasonality = {
    byWeekday: [1, 2, 3, 4, 5, 6, 0].map((wdIdx) => {
      const vals = wdBuckets[wdIdx]!;
      return {
        key: wdNames[wdIdx]!,
        avgBps: r2(mean(vals) * 10_000),
        winPct: r2((vals.filter((v) => v > 0).length / Math.max(1, vals.length)) * 100),
        bars: vals.length,
      };
    }),
    byHourUtc: hrBuckets.map((vals, hr) => ({
      key: `${String(hr).padStart(2, "0")}:00`,
      avgBps: r2(mean(vals) * 10_000),
      winPct: r2((vals.filter((v) => v > 0).length / Math.max(1, vals.length)) * 100),
      bars: vals.length,
    })).filter((b) => b.bars > 0),
  };

  // Align optional benchmark curve onto equity timestamps
  const sortedBench = (input.benchmarkPoints ?? [])
    .filter((p) => Number.isFinite(p.tsMs) && Number.isFinite(p.equity) && p.equity > 0)
    .slice()
    .sort((a, b) => a.tsMs - b.tsMs);

  const alignBenchmarkAt = (tsMs: number): number | null => {
    if (sortedBench.length < 2) return null;
    const b0 = sortedBench[0]!.equity;
    if (tsMs <= sortedBench[0]!.tsMs) return r2(initCap);
    const last = sortedBench[sortedBench.length - 1]!;
    if (tsMs >= last.tsMs) return r2((last.equity / b0) * initCap);
    let lo = 0;
    let hi = sortedBench.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedBench[mid]!.tsMs <= tsMs) lo = mid;
      else hi = mid;
    }
    const p1 = sortedBench[lo]!;
    const p2 = sortedBench[hi]!;
    const frac = p2.tsMs > p1.tsMs ? (tsMs - p1.tsMs) / (p2.tsMs - p1.tsMs) : 0;
    const eq = p1.equity + frac * (p2.equity - p1.equity);
    return r2((eq / b0) * initCap);
  };

  // Rolling series (Sharpe, Sortino, Volatility)
  const rollWin = Math.max(2, Math.min(nBars, Math.max(12, Math.round(barsPerYear / 12))));
  const rollSharpe: number[] = [];
  const rollSortino: number[] = [];
  const rollVol: number[] = [];
  for (let i = 0; i < nBars; i++) {
    const win = rets.slice(Math.max(0, i - rollWin + 1), i + 1);
    if (win.length < 2) {
      rollSharpe.push(0);
      rollSortino.push(0);
      rollVol.push(0);
    } else {
      const wm = mean(win);
      const ws = pstdev(win);
      const wDown = Math.sqrt(mean(win.map((r) => (r < 0 ? r * r : 0))));
      rollVol.push(r2(ws * Math.sqrt(barsPerYear) * 100));
      rollSharpe.push(ws > 1e-12 ? r4((wm / ws) * Math.sqrt(barsPerYear)) : 0);
      rollSortino.push(wDown > 1e-12 ? r4((wm / wDown) * Math.sqrt(barsPerYear)) : wm > 0 ? 5 : 0);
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
    benchmarkEquity: sampledIndices.map((i) => alignBenchmarkAt(sortedPoints[i]!.tsMs)),
    drawdownPct: sampledIndices.map((i) => r4(ddPct[i]!)),
    rollingSharpe: sampledIndices.map((i) => rollSharpe[Math.min(i, nBars - 1)]!),
    rollingSortino: sampledIndices.map((i) => rollSortino[Math.min(i, nBars - 1)]!),
    rollingVolPct: sampledIndices.map((i) => rollVol[Math.min(i, nBars - 1)]!),
  };

  // QuantBT RI Regime Classification + Contiguous Timeline Spans + Markov Transition Matrix
  const absSorted = rets.map((r) => Math.abs(r)).sort((a, b) => a - b);
  const volThreshold = (absSorted[Math.floor(absSorted.length / 2)] ?? 0) * 1.25;
  const regMap = new Map<string, number[]>();
  const barRegimes: string[] = [];
  for (let i = 0; i < nBars; i++) {
    const dd = ddPct[i + 1] ?? 0;
    const r = rets[i]!;
    const label = dd >= 5 ? "stress_drawdown"
      : Math.abs(r) > volThreshold ? (r >= 0 ? "trend_up_high_vol" : "trend_down_high_vol")
      : r > 0 ? "trend_up_low_vol" : "range_low_vol";
    barRegimes.push(label);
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

  const sortedByShare = [...regimeAnalytics].sort((a, b) => b.bars - a.bars);
  const sortedByRet = [...regimeAnalytics].sort((a, b) => b.cumReturnPct - a.cumReturnPct);
  const concentrationHhi = r4(regimeAnalytics.reduce((acc, r) => acc + Math.pow(r.sharePct / 100, 2), 0));
  const weightedFitScore = r2(regimeAnalytics.reduce((acc, r) => acc + (r.fitScore * r.sharePct) / 100, 0));
  const regimeSummary = {
    dominantRegime: sortedByShare[0]?.regime ?? "none",
    bestRegime: sortedByRet[0]?.regime ?? "none",
    worstRegime: sortedByRet[sortedByRet.length - 1]?.regime ?? "none",
    concentrationHhi,
    weightedFitScore,
  };

  // Sampled regime background spans for painting equity chart cleanly (max ~90 spans)
  const rawSpans: RegimeSpanRow[] = [];
  for (let i = 0; i < sampledIndices.length - 1; i++) {
    const idxA = sampledIndices[i]!;
    const idxB = sampledIndices[i + 1]!;
    const reg = barRegimes[Math.min(idxA, barRegimes.length - 1)]!;
    const tsA = sortedPoints[idxA]!.tsMs;
    const tsB = sortedPoints[idxB]!.tsMs;
    const prev = rawSpans[rawSpans.length - 1];
    if (prev && prev.regime === reg) {
      prev.endMs = tsB;
    } else {
      rawSpans.push({ regime: reg, startMs: tsA, endMs: tsB });
    }
  }
  const regimeSpans = rawSpans.slice(0, 120);

  // Empirical Markov Transition Matrix
  const regimeNames = regimeAnalytics.map((r) => r.regime);
  const transCounts = new Map<string, { count: number; sumRet: number }>();
  const rowTotals = new Map<string, number>();
  for (let i = 0; i + 1 < barRegimes.length; i++) {
    const from = barRegimes[i]!;
    const to = barRegimes[i + 1]!;
    const k = `${from}=>${to}`;
    const prev = transCounts.get(k) ?? { count: 0, sumRet: 0 };
    prev.count += 1;
    prev.sumRet += rets[i + 1]!;
    transCounts.set(k, prev);
    rowTotals.set(from, (rowTotals.get(from) ?? 0) + 1);
  }
  const transitionCells: RegimeTransitionCell[] = [];
  for (const from of regimeNames) {
    const tot = rowTotals.get(from) ?? 0;
    for (const to of regimeNames) {
      const cell = transCounts.get(`${from}=>${to}`) ?? { count: 0, sumRet: 0 };
      transitionCells.push({
        from,
        to,
        probPct: tot > 0 ? r2((cell.count / tot) * 100) : 0,
        count: cell.count,
        avgBps: cell.count > 0 ? r2((cell.sumRet / cell.count) * 10_000) : 0,
      });
    }
  }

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

  // Fee & Slippage Cost Sensitivity (0 .. 20 bps round-trip drag per active regime shift / episode)
  const activeMoves = Math.max(12, Math.min(nBars, maeMfePoints.length > 0 ? maeMfePoints.length : Math.round(nBars * 0.08)));
  const costPerActiveBar = activeMoves / Math.max(1, nBars);
  const costSensitivity: CostSensitivityRow[] = [0, 2, 5, 10, 15, 20].map((bps) => {
    const dragPerBar = (bps / 10_000) * costPerActiveBar;
    let cEq = initCap;
    const cRets = rets.map((r) => r - (Math.abs(r) > 1e-7 ? dragPerBar : 0));
    for (const r of cRets) cEq = Math.max(1e-6, cEq * (1 + r));
    const cCagr = (Math.pow(cEq / initCap, 1 / years) - 1) * 100;
    const cStd = pstdev(cRets);
    const cSharpe = cStd > 1e-12 ? (mean(cRets) / cStd) * Math.sqrt(barsPerYear) : 0;
    const zeroBaseEq = frontierLevels.find((l) => l.navPct === 100)?.finalEquity ?? finalEq;
    const dragPct = zeroBaseEq > 0 ? ((finalEq - cEq) / initCap) * 100 : 0;
    return { feeSlipBps: bps, finalEquity: r2(cEq), cagrPct: r2(cCagr), sharpe: r4(cSharpe), dragPct: r2(dragPct) };
  });

  const recScale = recommendedNavPct / accountConfig.navPct;
  const marginTimeline = {
    tsMs: rollingSeries.tsMs,
    currentImPct: rollingSeries.drawdownPct.map((dd) => r2(Math.min(150, baseIm * 100 * (1 + dd / 100)))),
    recommendedImPct: rollingSeries.drawdownPct.map((dd) => r2(Math.min(150, recScale * baseIm * 100 * (1 + dd / 100)))),
    mmrCushionX: rollingSeries.drawdownPct.map((dd) => {
      const im = baseIm * 100 * (1 + dd / 100);
      const usage = im * accountConfig.mmr * accountConfig.leverage * 10;
      return r2(usage > 1e-6 ? Math.min(99, 100 / usage) : 99);
    }),
  };

  // Portfolio Attribution (explicit multi-symbol returns if > 1, else transparent annual return cohorts + benchmark when available)
  const hasMultiSymbols = input.symbolReturns && Object.keys(input.symbolReturns).length > 1;
  let sleeveBasis: "symbols" | "annual_cohorts" = "symbols";
  let symMap: Record<string, readonly number[]>;

  if (hasMultiSymbols) {
    symMap = input.symbolReturns!;
  } else {
    const yearSeriesMap = new Map<string, number[]>();
    for (let i = 0; i < nBars; i++) {
      const yrLabel = `Y${new Date(sortedPoints[i + 1]!.tsMs).getUTCFullYear()}`;
      const bucket = yearSeriesMap.get(yrLabel) ?? [];
      bucket.push(rets[i]!);
      yearSeriesMap.set(yrLabel, bucket);
    }
    const validYears = Array.from(yearSeriesMap.entries()).filter(([, vals]) => vals.length >= 24);
    if (validYears.length >= 2) {
      sleeveBasis = "annual_cohorts";
      const minLen = Math.min(...validYears.map(([, vals]) => vals.length));
      symMap = {};
      for (const [label, vals] of validYears) {
        symMap[label] = vals.slice(0, minLen);
      }
    } else {
      symMap = input.symbolReturns && Object.keys(input.symbolReturns).length > 0
        ? input.symbolReturns
        : { PRIMARY: rets };
    }
  }

  const symKeys = Object.keys(symMap).sort();
  const rawVols: number[] = [];
  const rawInvVols: number[] = [];
  const symRows: PortfolioSymbolRow[] = symKeys.map((sym) => {
    const sr = symMap[sym]!;
    const sMean = mean(sr);
    const sStd = pstdev(sr);
    const annVol = sStd * Math.sqrt(barsPerYear) * 100;
    rawVols.push(Math.max(1e-6, annVol));
    rawInvVols.push(1 / Math.max(0.1, annVol));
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
      ercWeightPct: r2(100 / symKeys.length),
      riskContributionPct: 0,
    };
  });
  const totalVol = rawVols.reduce((a, b) => a + b, 0) || 1;
  const totalInvVol = rawInvVols.reduce((a, b) => a + b, 0) || 1;
  symRows.forEach((row, idx) => {
    row.riskContributionPct = r2((rawVols[idx]! / totalVol) * 100);
    row.ercWeightPct = r2((rawInvVols[idx]! / totalInvVol) * 100);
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

  // Benchmark Metrics (only marked available when genuine >= 12 benchmark observations were supplied)
  const hasRealBench = sortedBench.length >= 12;
  let benchmarkMetrics = {
    available: false,
    beta: 0,
    alphaAnnPct: 0,
    correlation: 0,
    infoRatio: 0,
    upsideCapturePct: 0,
    downsideCapturePct: 0,
    leftTailCorr: 0,
    rightTailCorr: 0,
    rollingTsMs: [] as number[],
    rollingCorr: [] as number[],
    rollingBeta: [] as number[],
  };
  if (hasRealBench) {
    const benchEqAligned = sortedPoints.map((pt) => alignBenchmarkAt(pt.tsMs) ?? initCap);
    const bRets: number[] = [];
    for (let i = 0; i < nBars; i++) {
      const prev = benchEqAligned[i]!;
      const cur = benchEqAligned[i + 1]!;
      bRets.push(prev > 0 ? cur / prev - 1 : 0);
    }
    const corr = pearson(rets, bRets);
    const bStd = pstdev(bRets);
    const beta = bStd > 1e-12 ? corr * (sRet / bStd) : 0;
    const bCagr = ((benchEqAligned[benchEqAligned.length - 1]! / benchEqAligned[0]!) ** (1 / years) - 1) * 100;
    const alphaAnnPct = cagrPct - beta * bCagr;
    const activeRets = rets.map((r, i) => r - bRets[i]!);
    const actStd = pstdev(activeRets);
    const infoRatio = actStd > 1e-12 ? (mean(activeRets) / actStd) * Math.sqrt(barsPerYear) : 0;

    const upPairs = rets.map((r, i) => [r, bRets[i]!] as const).filter(([, b]) => b > 0);
    const dnPairs = rets.map((r, i) => [r, bRets[i]!] as const).filter(([, b]) => b < 0);
    const upsideCapturePct = upPairs.length > 0 && Math.abs(mean(upPairs.map((p) => p[1]))) > 1e-9
      ? (mean(upPairs.map((p) => p[0])) / mean(upPairs.map((p) => p[1]))) * 100 : 100;
    const downsideCapturePct = dnPairs.length > 0 && Math.abs(mean(dnPairs.map((p) => p[1]))) > 1e-9
      ? (mean(dnPairs.map((p) => p[0])) / mean(dnPairs.map((p) => p[1]))) * 100 : 100;

    const bSorted = bRets.slice().sort((a, b) => a - b);
    const q25 = bSorted[Math.floor(bSorted.length * 0.25)] ?? 0;
    const q75 = bSorted[Math.floor(bSorted.length * 0.75)] ?? 0;
    const leftIdx = bRets.map((b, i) => (b <= q25 ? i : -1)).filter((i) => i >= 0);
    const rightIdx = bRets.map((b, i) => (b >= q75 ? i : -1)).filter((i) => i >= 0);
    const leftTailCorr = pearson(leftIdx.map((i) => rets[i]!), leftIdx.map((i) => bRets[i]!));
    const rightTailCorr = pearson(rightIdx.map((i) => rets[i]!), rightIdx.map((i) => bRets[i]!));

    const rollingCorr: number[] = [];
    const rollingBeta: number[] = [];
    for (const idx of sampledIndices) {
      const end = Math.min(nBars, Math.max(rollWin, idx));
      const start = Math.max(0, end - rollWin);
      const rs = rets.slice(start, end);
      const bs = bRets.slice(start, end);
      const c = pearson(rs, bs);
      const bsStd = pstdev(bs);
      rollingCorr.push(r4(c));
      rollingBeta.push(r4(bsStd > 1e-12 ? c * (pstdev(rs) / bsStd) : 0));
    }

    benchmarkMetrics = {
      available: true,
      beta: r4(beta),
      alphaAnnPct: r2(alphaAnnPct),
      correlation: r4(corr),
      infoRatio: r4(infoRatio),
      upsideCapturePct: r2(upsideCapturePct),
      downsideCapturePct: r2(downsideCapturePct),
      leftTailCorr: r4(leftTailCorr),
      rightTailCorr: r4(rightTailCorr),
      rollingTsMs: rollingSeries.tsMs,
      rollingCorr,
      rollingBeta,
    };
  }

  // 6-Axis QuantBT Institutional Quality & Robustness Radar (0..100)
  const level100 = frontierLevels.find((l) => l.navPct === 100);
  const sharpeScore = Math.max(0, Math.min(100, r2(50 + sharpe * 20)));
  const ddScore = Math.max(0, Math.min(100, r2(100 - maxDd * 4)));
  const tailScore = Math.max(0, Math.min(100, r2(100 - Math.abs(cvar95Pct) * 18)));
  const marginScore = level100 ? Math.max(0, Math.min(100, r2(Math.min(100, level100.mmrCushionX * 5)))) : 75;
  const kernelScore = baseDiagnostics.rejectedFills === 0 && baseDiagnostics.reconciliationError === 0 ? 100 : 50;
  const robustnessRadar: RadarAxisMetric[] = [
    { axis: "Sharpe", score: sharpeScore },
    { axis: "Drawdown", score: ddScore },
    { axis: "Tail Risk", score: tailScore },
    { axis: "Regime Fit", score: weightedFitScore },
    { axis: "Margin Safety", score: marginScore },
    { axis: "Kernel Integrity", score: kernelScore },
  ];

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
      source: maeMfeSource,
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
    edgeRatioByHorizon,
    returnDistribution: {
      bins: distBins,
      skew,
      excessKurtosis,
      positiveBarPct,
    },
    seasonality,
    drawdownEpisodes: episodes,
    regimeAnalytics,
    regimeSummary,
    regimeSpans,
    regimeTransitions: {
      regimes: regimeNames,
      matrix: transitionCells,
    },
    leverageMarginFrontier: {
      recommendedNavPct,
      imrCapPct: accountConfig.imrCapPct,
      levels: frontierLevels,
    },
    costSensitivity,
    marginTimeline,
    portfolioAttribution: {
      sleeveBasis,
      symbols: symRows,
      pearsonMatrix,
      spearmanMatrix,
      avgPairwiseSpearman: r4(avgPairwiseSpearman),
      diversificationRatio: r4(diversificationRatio),
      effectiveN: r4(effectiveN),
    },
    benchmarkMetrics,
    paramSpaceAnalysis,
    robustnessRadar,
    quarterlyStability,
    diagnostics: baseDiagnostics,
  };
}
