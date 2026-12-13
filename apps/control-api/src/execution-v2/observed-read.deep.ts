/**
 * Execution Loop V2 Deep Analytics Layer (QuantBT 1.3.0 RI / APF / Mode 5 aligned).
 *
 * Computes real-market regime classification, trade excursion (MAE/MFE/Edge Ratio),
 * tail moments, benchmark correlations vs BTC-USDT-SWAP & ETH-USDT-SWAP, and
 * multi-alpha APF portfolio decomposition strictly from mirrored TS snapshots, fills,
 * and cached public OKX candles. Emits explicit `null` / `INSUFFICIENT_DATA` flags
 * whenever sample support is too small; never fabricates placeholder zeroes.
 */

export type MarketTrendState = "downtrend" | "range" | "uptrend";
export type MarketVolState = "low_vol" | "mid_vol" | "high_vol";
export type MarketEfficiencyClass = "EFFICIENT" | "MIXED_EFFICIENCY" | "CHOP_LIKE";
export type SupportState = "AVAILABLE" | "LOW_SUPPORT" | "NO_DATA";

export interface OkxCandleBar {
  readonly tsMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

export interface AlphaSnapshotInput {
  readonly tsMs: number;
  readonly equity: number;
  readonly netPnl: number | null;
  readonly grossPnl: number | null;
  readonly realizedPnl: number | null;
  readonly unrealizedPnl: number | null;
  readonly feeTotal: number | null;
  readonly fundingPnl: number | null;
  readonly drawdown: number | null;
  readonly cashTotal: number | null;
  readonly cashFree: number | null;
  readonly cashLocked: number | null;
  readonly marginInitial: number | null;
  readonly totalNotional: number | null;
}

export interface AlphaFillInput {
  readonly tsMs: number;
  readonly instrumentId: string;
  readonly side: string;
  readonly price: number;
  readonly quantity: number;
  readonly commission: number;
  readonly realizedPnl: number | null;
  readonly liquiditySide: string | null;
}

export type CandleFetchFn = (
  instId: string,
  bar: "1H" | "4H",
  fromMs: number,
  toMs: number,
) => Promise<OkxCandleBar[]>;

const HOUR_MS = 3_600_000;
const BAR_MS: Readonly<Record<"1H" | "4H", number>> = {
  "1H": HOUR_MS,
  "4H": 4 * HOUR_MS,
};

/** Normalize a Trading System instrument id (e.g. ETHUSDTSWAP.OKX) into OKX instId (ETH-USDT-SWAP). */
export function normalizeOkxInstId(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\.OKX$/, "");
  if (!cleaned) return null;
  if (/^[A-Z0-9]+-(USDT|USDC|USD)-SWAP$/.test(cleaned)) return cleaned;
  const swapMatch = cleaned.match(/^([A-Z0-9]+)(USDT|USDC|USD)SWAP$/);
  if (swapMatch) return `${swapMatch[1]}-${swapMatch[2]}-SWAP`;
  const spotHyphen = cleaned.match(/^([A-Z0-9]+)-(USDT|USDC|USD)$/);
  if (spotHyphen) return `${spotHyphen[1]}-${spotHyphen[2]}-SWAP`;
  const spotConcat = cleaned.match(/^([A-Z0-9]+)(USDT|USDC|USD)$/);
  if (spotConcat) return `${spotConcat[1]}-${spotConcat[2]}-SWAP`;
  return null;
}

/** 5-minute TTL public OKX candle cache with bounded history pagination and silent network fallback. */
export class OkxMarketCandleCache {
  private readonly cache = new Map<string, { fetchedAt: number; bars: OkxCandleBar[] }>();
  private readonly inflight = new Map<string, Promise<OkxCandleBar[]>>();

  constructor(private readonly ttlMs = 5 * 60_000) {}

  async getCandles(instId: string, bar: "1H" | "4H", fromMs: number, toMs: number): Promise<OkxCandleBar[]> {
    const key = `${instId}:${bar}`;
    const cached = this.cache.get(key);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < this.ttlMs) {
      if (cached.bars.length === 0 || cached.bars[0]!.tsMs <= fromMs + BAR_MS[bar]) {
        return cached.bars;
      }
    }
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = this.fetchPaginated(instId, bar, fromMs)
      .then((bars) => {
        this.cache.set(key, { fetchedAt: Date.now(), bars });
        return bars;
      })
      .catch(() => cached?.bars ?? [])
      .finally(() => {
        this.inflight.delete(key);
      });
    this.inflight.set(key, promise);
    return promise;
  }

  private async fetchPaginated(instId: string, bar: "1H" | "4H", fromMs: number): Promise<OkxCandleBar[]> {
    const byTs = new Map<number, OkxCandleBar>();
    const addRows = (rows: unknown): number => {
      if (!Array.isArray(rows)) return 0;
      let added = 0;
      for (const row of rows) {
        if (!Array.isArray(row) || row.length < 6) continue;
        const tsMs = Number(row[0]);
        const open = Number(row[1]);
        const high = Number(row[2]);
        const low = Number(row[3]);
        const close = Number(row[4]);
        const volume = Number(row[5]);
        if (
          Number.isFinite(tsMs) &&
          Number.isFinite(open) &&
          Number.isFinite(high) &&
          Number.isFinite(low) &&
          Number.isFinite(close) &&
          close > 0
        ) {
          byTs.set(tsMs, { tsMs, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
          added += 1;
        }
      }
      return added;
    };

    const fetchPage = async (endpoint: "candles" | "history-candles", afterTs?: number): Promise<number> => {
      const qs = new URLSearchParams({ instId, bar, limit: "300" });
      if (afterTs !== undefined) qs.set("after", String(afterTs));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch(`https://www.okx.com/api/v5/market/${endpoint}?${qs.toString()}`, {
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!res.ok) return 0;
        const json = (await res.json()) as { code?: string; data?: unknown };
        if (json.code !== "0") return 0;
        return addRows(json.data);
      } catch {
        return 0;
      } finally {
        clearTimeout(timer);
      }
    };

    await fetchPage("candles");
    let pages = 0;
    while (pages < 4) {
      const timestamps = [...byTs.keys()].sort((a, b) => a - b);
      if (timestamps.length === 0 || timestamps[0]! <= fromMs - 24 * HOUR_MS) break;
      const beforeSize = byTs.size;
      const count = await fetchPage("history-candles", timestamps[0]!);
      if (count === 0 || byTs.size === beforeSize) break;
      pages += 1;
    }

    return [...byTs.values()].sort((a, b) => a.tsMs - b.tsMs);
  }
}

export const sharedOkxCandleCache = new OkxMarketCandleCache();

/* ───────────────────────── Pure Numerical Helpers ────────────────────────── */

function finite(n: unknown): number | null {
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function roundOrNull(n: number | null, digits = 4): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const factor = 10 ** digits;
  const rounded = Math.round(n * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function mean(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  let sum = 0;
  for (const x of xs) sum += x;
  return sum / xs.length;
}

function sampleStdev(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let ss = 0;
  for (const x of xs) ss += (x - m) ** 2;
  return Math.sqrt(ss / (xs.length - 1));
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, Math.ceil(pos));
  const weight = pos - lo;
  return sorted[lo]! * (1 - weight) + sorted[hi]! * weight;
}

export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return null;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i += 1) {
    const vx = xs[i]! - mx;
    const vy = ys[i]! - my;
    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }
  const denom = Math.sqrt(dx * dy);
  if (denom <= 1e-12) return null;
  return Math.max(-1, Math.min(1, num / denom));
}

function averageRanks(values: readonly number[]): number[] {
  const indexed = values.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1]!.v === indexed[i]!.v) j += 1;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[indexed[k]!.idx] = avgRank;
    i = j + 1;
  }
  return ranks;
}

export function spearman(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return null;
  return pearson(averageRanks(xs.slice(0, n)), averageRanks(ys.slice(0, n)));
}

function betaCoeff(xs: readonly number[], bench: readonly number[]): number | null {
  const n = Math.min(xs.length, bench.length);
  if (n < 5) return null;
  const mx = mean(xs.slice(0, n));
  const mb = mean(bench.slice(0, n));
  let cov = 0;
  let vb = 0;
  for (let i = 0; i < n; i += 1) {
    const db = bench[i]! - mb;
    cov += (xs[i]! - mx) * db;
    vb += db * db;
  }
  if (vb <= 1e-12) return null;
  return cov / vb;
}

/** Standard normal CDF approximation (Abramowitz & Stegun 7.1.26) for Probabilistic Sharpe Ratio. */
function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

function computeDistributionMoments(returns: readonly number[]): {
  periods: number;
  meanBps: number | null;
  medianBps: number | null;
  stdevBps: number | null;
  skewness: number | null;
  excessKurtosis: number | null;
  var95Bps: number | null;
  cvar95Bps: number | null;
  tailRatio: number | null;
  annualizedSharpe: number | null;
  sortino: number | null;
  psr: number | null;
  histogram: Array<{ binStartBps: number; binEndBps: number; count: number; isTailLoss: boolean }>;
} {
  const n = returns.length;
  if (n < 5) {
    return {
      periods: n,
      meanBps: null,
      medianBps: null,
      stdevBps: null,
      skewness: null,
      excessKurtosis: null,
      var95Bps: null,
      cvar95Bps: null,
      tailRatio: null,
      annualizedSharpe: null,
      sortino: null,
      psr: null,
      histogram: [],
    };
  }
  const m = mean(returns);
  const sd = sampleStdev(returns);
  const sorted = [...returns].sort((a, b) => a - b);
  const med = quantile(sorted, 0.5);
  const p05 = quantile(sorted, 0.05);
  const p95 = quantile(sorted, 0.95);
  const tailSlice = returns.filter((r) => r <= p05);
  const cvar95 = tailSlice.length > 0 ? mean(tailSlice) : p05;

  let m3 = 0;
  let m4 = 0;
  let downSq = 0;
  for (const r of returns) {
    const d = r - m;
    if (sd > 1e-12) {
      const z = d / sd;
      m3 += z ** 3;
      m4 += z ** 4;
    }
    if (r < 0) downSq += r * r;
  }
  const skew = sd > 1e-12 && n >= 8 ? m3 / n : null;
  const exKurt = sd > 1e-12 && n >= 8 ? m4 / n - 3 : null;
  const downDev = Math.sqrt(downSq / n);
  const srPerPeriod = sd > 1e-12 ? m / sd : null;
  const annFactor = Math.sqrt(24 * 365);
  const annSharpe = srPerPeriod !== null ? srPerPeriod * annFactor : null;
  const sortino = downDev > 1e-12 ? (m / downDev) * annFactor : null;
  const tailRatio = Math.abs(p05) > 1e-9 ? p95 / Math.abs(p05) : null;

  let psr: number | null = null;
  if (srPerPeriod !== null && n >= 10) {
    const sk = skew ?? 0;
    const ek = exKurt ?? 0;
    const denomSq = Math.max(1e-6, 1 - sk * srPerPeriod + ((ek + 2) / 4) * srPerPeriod * srPerPeriod);
    const zPsr = (srPerPeriod * Math.sqrt(n - 1)) / Math.sqrt(denomSq);
    psr = Math.max(0, Math.min(1, normCdf(zPsr)));
  }

  // 16-bin histogram in bps
  const bpsSorted = sorted.map((r) => r * 10_000);
  let lo = bpsSorted[0]!;
  let hi = bpsSorted[bpsSorted.length - 1]!;
  if (hi - lo < 1e-6) {
    lo -= 5;
    hi += 5;
  }
  const bins = 16;
  const step = (hi - lo) / bins;
  const var95BpsVal = p05 * 10_000;
  const histogram = Array.from({ length: bins }, (_, idx) => ({
    binStartBps: roundOrNull(lo + idx * step, 2) ?? 0,
    binEndBps: roundOrNull(lo + (idx + 1) * step, 2) ?? 0,
    count: 0,
    isTailLoss: lo + (idx + 1) * step <= var95BpsVal + 1e-9,
  }));
  for (const b of bpsSorted) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((b - lo) / step)));
    histogram[idx]!.count += 1;
  }

  return {
    periods: n,
    meanBps: roundOrNull(m * 10_000, 2),
    medianBps: roundOrNull(med * 10_000, 2),
    stdevBps: roundOrNull(sd * 10_000, 2),
    skewness: roundOrNull(skew, 3),
    excessKurtosis: roundOrNull(exKurt, 3),
    var95Bps: roundOrNull(var95BpsVal, 2),
    cvar95Bps: roundOrNull(cvar95 * 10_000, 2),
    tailRatio: roundOrNull(tailRatio, 2),
    annualizedSharpe: roundOrNull(annSharpe, 2),
    sortino: roundOrNull(sortino, 2),
    psr: roundOrNull(psr, 4),
    histogram,
  };
}

function computeMaxDrawdownFromReturns(returns: readonly number[]): number {
  let eq = 1;
  let peak = 1;
  let worst = 0;
  for (const r of returns) {
    eq *= 1 + Math.max(-0.99, r);
    if (eq > peak) peak = eq;
    const dd = (eq - peak) / peak;
    if (dd < worst) worst = dd;
  }
  return worst;
}

function downsample<T>(items: readonly T[], cap: number): T[] {
  if (items.length <= cap) return [...items];
  const out: T[] = [];
  const lastIdx = items.length - 1;
  for (let i = 0; i < cap; i += 1) {
    const idx = Math.round((i / (cap - 1)) * lastIdx);
    out.push(items[idx]!);
  }
  return out;
}

/* ────────────────────── 1. Market Regime Classification ───────────────────── */

export interface MarketRegimeBar {
  readonly tsMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly hourlyReturn: number;
  readonly signedEr: number;
  readonly absEr: number;
  readonly efficiencyClass: MarketEfficiencyClass;
  readonly realizedVolAnnPct: number;
  readonly volPriorRank: number | null;
  readonly trend: MarketTrendState;
  readonly vol: MarketVolState;
}

export interface MarketRegimeModel {
  readonly benchmark: "BTC-USDT-SWAP";
  readonly bars: MarketRegimeBar[];
  readonly byHourMs: Map<number, MarketRegimeBar>;
  readonly currentState: {
    readonly benchmark: "BTC-USDT-SWAP";
    readonly trend: MarketTrendState;
    readonly vol: MarketVolState;
    readonly trendLabel: string;
    readonly volLabel: string;
    readonly signedEr: number;
    readonly absEr: number;
    readonly efficiencyClass: MarketEfficiencyClass;
    readonly realizedVolAnnPct: number;
    readonly volPriorRank: number | null;
    readonly btcPrice: number;
    readonly btcChange24hPct: number;
    readonly asOfMs: number;
    readonly regimeRule: "quantbt.ri.quick_efficiency.v1+prior_percentile.v1+confirm2";
  } | null;
}

export const TREND_LABELS: Readonly<Record<MarketTrendState, string>> = {
  downtrend: "Downtrend",
  range: "Range / Sideways",
  uptrend: "Uptrend",
};

export const VOL_LABELS: Readonly<Record<MarketVolState, string>> = {
  low_vol: "Low Vol",
  mid_vol: "Mid Vol",
  high_vol: "High Vol",
};

const PRIOR_PERCENTILE_WINDOW_BARS = 168;
const PRIOR_PERCENTILE_MIN_VALID = 6;

/** Classify BTC-USDT-SWAP hourly OHLCV bars into QuantBT 1.3.0 RI Trend (ER) x Causal Prior-Percentile Volatility regimes with 2-bar consecutive confirmation. */
export function classifyMarketRegimes(candles: readonly OkxCandleBar[], lookback = 24): MarketRegimeModel {
  const sorted = [...candles].sort((a, b) => a.tsMs - b.tsMs);
  const byHourMs = new Map<number, MarketRegimeBar>();
  if (sorted.length < lookback + 2) {
    return { benchmark: "BTC-USDT-SWAP", bars: [], byHourMs, currentState: null };
  }

  const rawBars: Array<{
    tsMs: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    hourlyReturn: number;
    signedEr: number;
    absEr: number;
    efficiencyClass: MarketEfficiencyClass;
    realizedVolAnnPct: number;
    rawTrend: MarketTrendState;
  }> = [];

  for (let i = lookback; i < sorted.length; i += 1) {
    const cur = sorted[i]!;
    const prev = sorted[i - 1]!;
    const hourlyReturn = prev.close > 0 ? cur.close / prev.close - 1 : 0;

    let pathLen = 0;
    const logRets: number[] = [];
    for (let k = i - lookback + 1; k <= i; k += 1) {
      const c1 = sorted[k]!.close;
      const c0 = sorted[k - 1]!.close;
      pathLen += Math.abs(c1 - c0);
      if (c0 > 0 && c1 > 0) logRets.push(Math.log(c1 / c0));
    }
    const netChange = cur.close - sorted[i - lookback]!.close;
    const signedEr = pathLen > 1e-12 ? netChange / pathLen : 0;
    const absEr = Math.min(1, pathLen > 1e-12 ? Math.abs(netChange) / pathLen : 0);
    const efficiencyClass: MarketEfficiencyClass =
      absEr <= 0.18 ? "CHOP_LIKE" : absEr >= 0.30 ? "EFFICIENT" : "MIXED_EFFICIENCY";
    const volAnnPct = sampleStdev(logRets) * Math.sqrt(24 * 365) * 100;
    const rawTrend: MarketTrendState =
      signedEr >= 0.25 ? "uptrend" : signedEr <= -0.25 ? "downtrend" : "range";

    rawBars.push({
      tsMs: cur.tsMs,
      open: cur.open,
      high: cur.high,
      low: cur.low,
      close: cur.close,
      volume: cur.volume,
      hourlyReturn,
      signedEr,
      absEr,
      efficiencyClass,
      realizedVolAnnPct: volAnnPct,
      rawTrend,
    });
  }

  // Past-only causal prior-percentile volatility ranking (quantbt.ri.prior_percentile.v1):
  // compares current realized vol strictly against trailing prior bars [idx - 168 .. idx - 1].
  const rawWithVol = rawBars.map((b, idx) => {
    const start = Math.max(0, idx - PRIOR_PERCENTILE_WINDOW_BARS);
    const historyCount = idx - start;
    if (historyCount < PRIOR_PERCENTILE_MIN_VALID) {
      return { ...b, volPriorRank: null as number | null, rawVol: "mid_vol" as MarketVolState };
    }
    let lower = 0;
    let equal = 0;
    for (let k = start; k < idx; k += 1) {
      const prevVol = rawBars[k]!.realizedVolAnnPct;
      if (prevVol < b.realizedVolAnnPct) lower += 1;
      else if (prevVol === b.realizedVolAnnPct) equal += 1;
    }
    const volPriorRank = (lower + 0.5 * equal) / historyCount;
    const rawVol: MarketVolState =
      volPriorRank <= 0.333 ? "low_vol" : volPriorRank >= 0.667 ? "high_vol" : "mid_vol";
    return { ...b, volPriorRank, rawVol };
  });

  // 2-bar consecutive confirmation (quantbt.ri.consecutive_confirmation.v1, confirmations = 2)
  const bars: MarketRegimeBar[] = [];
  let confirmedTrend: MarketTrendState = rawWithVol[0]!.rawTrend;
  let confirmedVol: MarketVolState = rawWithVol[0]!.rawVol;

  for (let i = 0; i < rawWithVol.length; i += 1) {
    const b = rawWithVol[i]!;
    if (i >= 1) {
      const prev = rawWithVol[i - 1]!;
      if (b.rawTrend === prev.rawTrend) confirmedTrend = b.rawTrend;
      if (b.rawVol === prev.rawVol) confirmedVol = b.rawVol;
    }
    const row: MarketRegimeBar = {
      tsMs: b.tsMs,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      hourlyReturn: b.hourlyReturn,
      signedEr: b.signedEr,
      absEr: b.absEr,
      efficiencyClass: b.efficiencyClass,
      realizedVolAnnPct: b.realizedVolAnnPct,
      volPriorRank: b.volPriorRank,
      trend: confirmedTrend,
      vol: confirmedVol,
    };
    const hourKey = Math.floor(b.tsMs / HOUR_MS) * HOUR_MS;
    byHourMs.set(hourKey, row);
    bars.push(row);
  }

  const latest = bars[bars.length - 1]!;
  const prev24 = sorted[Math.max(0, sorted.length - 1 - 24)]!;
  const btcChange24hPct = prev24.close > 0 ? ((latest.close - prev24.close) / prev24.close) * 100 : 0;

  return {
    benchmark: "BTC-USDT-SWAP",
    bars,
    byHourMs,
    currentState: {
      benchmark: "BTC-USDT-SWAP",
      trend: latest.trend,
      vol: latest.vol,
      trendLabel: TREND_LABELS[latest.trend],
      volLabel: VOL_LABELS[latest.vol],
      signedEr: roundOrNull(latest.signedEr, 3) ?? 0,
      absEr: roundOrNull(latest.absEr, 3) ?? 0,
      efficiencyClass: latest.efficiencyClass,
      realizedVolAnnPct: roundOrNull(latest.realizedVolAnnPct, 1) ?? 0,
      volPriorRank: roundOrNull(latest.volPriorRank, 3),
      btcPrice: roundOrNull(latest.close, 2) ?? 0,
      btcChange24hPct: roundOrNull(btcChange24hPct, 2) ?? 0,
      asOfMs: latest.tsMs,
      regimeRule: "quantbt.ri.quick_efficiency.v1+prior_percentile.v1+confirm2",
    },
  };
}

/* ────────────────────── 2. Alpha Hourly Flow-Free Returns ─────────────────── */

export interface AlphaHourlyStep {
  readonly hourMs: number;
  readonly equity: number;
  readonly stepPnl: number;
  readonly ret: number;
  readonly cumNetPnl: number;
  readonly cumReturnPct: number;
  readonly drawdownPct: number;
}

export function buildAlphaHourlySeries(snapshots: readonly AlphaSnapshotInput[]): {
  hourlyClose: Map<number, AlphaSnapshotInput>;
  steps: AlphaHourlyStep[];
  byHourStep: Map<number, AlphaHourlyStep>;
} {
  const sorted = [...snapshots].sort((a, b) => a.tsMs - b.tsMs);
  const hourlyClose = new Map<number, AlphaSnapshotInput>();
  for (const s of sorted) {
    const h = Math.floor(s.tsMs / HOUR_MS) * HOUR_MS;
    hourlyClose.set(h, s);
  }
  const hours = [...hourlyClose.keys()].sort((a, b) => a - b);
  const steps: AlphaHourlyStep[] = [];
  const byHourStep = new Map<number, AlphaHourlyStep>();
  if (hours.length < 2) return { hourlyClose, steps, byHourStep };

  let cumFactor = 1;
  let peakFactor = 1;
  const first = hourlyClose.get(hours[0]!)!;
  const hasNetPnl = first.netPnl !== null && hourlyClose.get(hours[hours.length - 1]!)!.netPnl !== null;
  const startNetPnl = first.netPnl ?? 0;

  for (let i = 1; i < hours.length; i += 1) {
    const h0 = hours[i - 1]!;
    const h1 = hours[i]!;
    const s0 = hourlyClose.get(h0)!;
    const s1 = hourlyClose.get(h1)!;
    const gapHours = Math.max(1, Math.round((h1 - h0) / HOUR_MS));
    // Skip multi-day completely silent restarts when assigning individual hourly returns
    const baseCap = Math.max(s0.equity, s0.cashTotal ?? 0, 1);

    let stepPnl: number;
    let rawRet: number;
    if (hasNetPnl && s0.netPnl !== null && s1.netPnl !== null) {
      stepPnl = s1.netPnl - s0.netPnl;
      rawRet = stepPnl / baseCap;
    } else {
      stepPnl = s1.equity - s0.equity;
      rawRet = baseCap > 0 ? stepPnl / baseCap : 0;
      // Ignore synthetic >40% capital deposit/withdrawal jump when netPnl was missing
      if (Math.abs(rawRet) > 0.4) {
        stepPnl = 0;
        rawRet = 0;
      }
    }

    // Clamp pathological single-step outlier for stability
    const clampedRet = Math.max(-0.5, Math.min(0.5, rawRet));
    cumFactor *= 1 + clampedRet;
    if (cumFactor > peakFactor) peakFactor = cumFactor;
    const ddPct = s1.drawdown !== null ? s1.drawdown * 100 : ((cumFactor - peakFactor) / peakFactor) * 100;

    // Only include steps <= 6h gap into single-hour return bins, or attribute normally for timeline
    const step: AlphaHourlyStep = {
      hourMs: h1,
      equity: s1.equity,
      stepPnl: gapHours <= 6 ? stepPnl : 0,
      ret: gapHours <= 6 ? clampedRet : 0,
      cumNetPnl: (s1.netPnl ?? 0) - startNetPnl,
      cumReturnPct: (cumFactor - 1) * 100,
      drawdownPct: ddPct,
    };
    steps.push(step);
    byHourStep.set(h1, step);
  }

  return { hourlyClose, steps, byHourStep };
}

/* ────────────────────── 3. Alpha Regime Deep Analytics ──────────────────── */

export interface AlphaRegimeDeepResult {
  readonly benchmark: "BTC-USDT-SWAP";
  readonly alignedHours: number;
  readonly currentMarketState: MarketRegimeModel["currentState"];
  readonly currentFitVerdict: {
    readonly state: "FAVORABLE" | "UNFAVORABLE" | "NEUTRAL" | "LOW_SUPPORT";
    readonly headline: string;
    readonly currentCellPeriods: number;
    readonly currentCellCumReturnPct: number | null;
  } | null;
  readonly heatmapCells: Array<{
    readonly key: string;
    readonly trend: MarketTrendState;
    readonly vol: MarketVolState;
    readonly trendLabel: string;
    readonly volLabel: string;
    readonly periods: number;
    readonly sharePct: number;
    readonly netPnl: number;
    readonly meanReturnBps: number | null;
    readonly cumReturnPct: number | null;
    readonly winRatePct: number | null;
    readonly sharpe: number | null;
    readonly maxDrawdownPct: number | null;
    readonly cvar95Bps: number | null;
    readonly support: SupportState;
    readonly isCurrentMarket: boolean;
  }>;
  readonly regimeTimeline: Array<{
    readonly tsMs: number;
    readonly equity: number;
    readonly cumReturnPct: number;
    readonly drawdownPct: number;
    readonly trend: MarketTrendState;
    readonly vol: MarketVolState;
    readonly btcCumReturnPct: number | null;
    readonly btcOpen: number;
    readonly btcHigh: number;
    readonly btcLow: number;
    readonly btcClose: number;
    readonly btcVolume: number;
    readonly signedEr: number;
    readonly absEr: number;
    readonly efficiencyClass: MarketEfficiencyClass;
    readonly realizedVolAnnPct: number;
    readonly volPriorRank: number | null;
  }>;
  readonly regimeBands: Array<{
    readonly startTsMs: number;
    readonly endTsMs: number;
    readonly trend: MarketTrendState;
    readonly vol: MarketVolState;
  }>;
  readonly conditionalByRegime: Array<{
    readonly key: string;
    readonly label: string;
    readonly group: "trend" | "vol";
    readonly periods: number;
    readonly sharePct: number;
    readonly meanReturnBps: number | null;
    readonly cumReturnPct: number | null;
    readonly winRatePct: number | null;
    readonly sharpe: number | null;
    readonly cvar95Bps: number | null;
    readonly maxDrawdownPct: number | null;
    readonly support: SupportState;
  }>;
  readonly transitions: Array<{
    readonly key: string;
    readonly label: string;
    readonly count: number;
    readonly avgReturnBps: number | null;
    readonly hitRatePct: number | null;
    readonly bestBps: number | null;
    readonly worstBps: number | null;
  }>;
  readonly recoveryByRegime: Array<{
    readonly key: string;
    readonly label: string;
    readonly episodes: number;
    readonly avgRecoveryHours: number | null;
    readonly maxDepthPct: number | null;
  }>;
}

const TRENDS: readonly MarketTrendState[] = ["downtrend", "range", "uptrend"];
const VOLS: readonly MarketVolState[] = ["low_vol", "mid_vol", "high_vol"];

export function computeAlphaRegimeDeep(
  snapshots: readonly AlphaSnapshotInput[],
  market: MarketRegimeModel,
): AlphaRegimeDeepResult {
  const { steps } = buildAlphaHourlySeries(snapshots);
  const aligned: Array<{ step: AlphaHourlyStep; regime: MarketRegimeBar }> = [];
  for (const st of steps) {
    const reg = market.byHourMs.get(st.hourMs);
    if (reg) aligned.push({ step: st, regime: reg });
  }

  const totalPeriods = aligned.length;
  const curTrend = market.currentState?.trend ?? null;
  const curVol = market.currentState?.vol ?? null;

  const summarizeGroup = (rows: ReadonlyArray<{ step: AlphaHourlyStep; regime: MarketRegimeBar }>) => {
    const periods = rows.length;
    const support: SupportState = periods >= 6 ? "AVAILABLE" : periods >= 1 ? "LOW_SUPPORT" : "NO_DATA";
    if (periods === 0) {
      return {
        periods: 0,
        sharePct: 0,
        netPnl: 0,
        meanReturnBps: null,
        cumReturnPct: null,
        winRatePct: null,
        sharpe: null,
        maxDrawdownPct: null,
        cvar95Bps: null,
        support,
      };
    }
    const rets = rows.map((r) => r.step.ret);
    const pnls = rows.map((r) => r.step.stepPnl);
    const activeRets = rets.filter((r) => Math.abs(r) > 1e-10);
    const wins = activeRets.filter((r) => r > 0).length;
    const winRatePct = activeRets.length > 0 ? (wins / activeRets.length) * 100 : null;
    let cum = 1;
    for (const r of rets) cum *= 1 + Math.max(-0.99, r);
    const m = mean(rets);
    const sd = sampleStdev(rets);
    const sharpe = periods >= 5 && sd > 1e-12 ? (m / sd) * Math.sqrt(24 * 365) : null;
    const maxDd = computeMaxDrawdownFromReturns(rets) * 100;
    const sortedRets = [...rets].sort((a, b) => a - b);
    const p05 = quantile(sortedRets, 0.05);
    const tail = sortedRets.filter((r) => r <= p05);
    const cvar95 = periods >= 5 ? (tail.length > 0 ? mean(tail) : p05) * 10_000 : null;

    return {
      periods,
      sharePct: totalPeriods > 0 ? roundOrNull((periods / totalPeriods) * 100, 1) ?? 0 : 0,
      netPnl: roundOrNull(pnls.reduce((acc, v) => acc + v, 0), 2) ?? 0,
      meanReturnBps: roundOrNull(m * 10_000, 2),
      cumReturnPct: roundOrNull((cum - 1) * 100, 3),
      winRatePct: roundOrNull(winRatePct, 1),
      sharpe: roundOrNull(sharpe, 2),
      maxDrawdownPct: roundOrNull(maxDd, 2),
      cvar95Bps: roundOrNull(cvar95, 2),
      support,
    };
  };

  // 3x3 Heatmap
  const heatmapCells = [];
  for (const trend of TRENDS) {
    for (const vol of VOLS) {
      const subset = aligned.filter((a) => a.regime.trend === trend && a.regime.vol === vol);
      const stats = summarizeGroup(subset);
      heatmapCells.push({
        key: `${trend}__${vol}`,
        trend,
        vol,
        trendLabel: TREND_LABELS[trend],
        volLabel: VOL_LABELS[vol],
        ...stats,
        isCurrentMarket: trend === curTrend && vol === curVol,
      });
    }
  }

  // Current market verdict
  let currentFitVerdict: AlphaRegimeDeepResult["currentFitVerdict"] = null;
  if (curTrend && curVol) {
    const cell = heatmapCells.find((c) => c.trend === curTrend && c.vol === curVol);
    if (cell) {
      const ret = cell.cumReturnPct;
      if (cell.periods < 6 || ret === null) {
        currentFitVerdict = {
          state: "LOW_SUPPORT",
          headline: `${cell.trendLabel} · ${cell.volLabel} (${cell.periods}h observed — limited history)`,
          currentCellPeriods: cell.periods,
          currentCellCumReturnPct: ret,
        };
      } else if (ret > 0.02 && (cell.sharpe === null || cell.sharpe > 0.3)) {
        currentFitVerdict = {
          state: "FAVORABLE",
          headline: `Favorable regime: ${cell.trendLabel} · ${cell.volLabel} (+${ret.toFixed(2)}% across ${cell.periods}h)`,
          currentCellPeriods: cell.periods,
          currentCellCumReturnPct: ret,
        };
      } else if (ret < -0.02) {
        currentFitVerdict = {
          state: "UNFAVORABLE",
          headline: `Headwind regime: ${cell.trendLabel} · ${cell.volLabel} (${ret.toFixed(2)}% across ${cell.periods}h)`,
          currentCellPeriods: cell.periods,
          currentCellCumReturnPct: ret,
        };
      } else {
        currentFitVerdict = {
          state: "NEUTRAL",
          headline: `Neutral regime: ${cell.trendLabel} · ${cell.volLabel} (${ret >= 0 ? "+" : ""}${ret.toFixed(2)}% across ${cell.periods}h)`,
          currentCellPeriods: cell.periods,
          currentCellCumReturnPct: ret,
        };
      }
    }
  }

  // Timeline + contiguous regime bands
  const btcStart = aligned.length > 0 ? aligned[0]!.regime.close : null;
  const fullTimeline = aligned.map((a) => ({
    tsMs: a.step.hourMs,
    equity: roundOrNull(a.step.equity, 2) ?? a.step.equity,
    cumReturnPct: roundOrNull(a.step.cumReturnPct, 3) ?? 0,
    drawdownPct: roundOrNull(a.step.drawdownPct, 3) ?? 0,
    trend: a.regime.trend,
    vol: a.regime.vol,
    btcCumReturnPct: btcStart && btcStart > 0 ? roundOrNull(((a.regime.close / btcStart) - 1) * 100, 2) : null,
    btcOpen: roundOrNull(a.regime.open, 2) ?? a.regime.open,
    btcHigh: roundOrNull(a.regime.high, 2) ?? a.regime.high,
    btcLow: roundOrNull(a.regime.low, 2) ?? a.regime.low,
    btcClose: roundOrNull(a.regime.close, 2) ?? a.regime.close,
    btcVolume: roundOrNull(a.regime.volume, 2) ?? a.regime.volume,
    signedEr: roundOrNull(a.regime.signedEr, 3) ?? 0,
    absEr: roundOrNull(a.regime.absEr, 3) ?? 0,
    efficiencyClass: a.regime.efficiencyClass,
    realizedVolAnnPct: roundOrNull(a.regime.realizedVolAnnPct, 1) ?? 0,
    volPriorRank: roundOrNull(a.regime.volPriorRank, 3),
  }));
  const regimeTimeline = downsample(fullTimeline, 720);

  const regimeBands: Array<{ startTsMs: number; endTsMs: number; trend: MarketTrendState; vol: MarketVolState }> = [];
  for (const pt of fullTimeline) {
    const last = regimeBands[regimeBands.length - 1];
    if (last && last.trend === pt.trend && last.vol === pt.vol) {
      regimeBands[regimeBands.length - 1] = { ...last, endTsMs: pt.tsMs };
    } else {
      regimeBands.push({ startTsMs: pt.tsMs, endTsMs: pt.tsMs, trend: pt.trend, vol: pt.vol });
    }
  }

  // 6 conditional slices
  const conditionalByRegime = [
    ...TRENDS.map((t) => ({
      key: t,
      label: TREND_LABELS[t],
      group: "trend" as const,
      ...summarizeGroup(aligned.filter((a) => a.regime.trend === t)),
    })),
    ...VOLS.map((v) => ({
      key: v,
      label: VOL_LABELS[v],
      group: "vol" as const,
      ...summarizeGroup(aligned.filter((a) => a.regime.vol === v)),
    })),
  ];

  // Regime Transitions (6h post-transition alpha return response)
  const transitionSpecs = [
    { key: "low_to_high_vol", label: "Low Vol → High Vol", match: (p: MarketRegimeBar, c: MarketRegimeBar) => p.vol !== "high_vol" && c.vol === "high_vol" },
    { key: "high_to_low_vol", label: "High Vol → Low/Mid Vol", match: (p: MarketRegimeBar, c: MarketRegimeBar) => p.vol === "high_vol" && c.vol !== "high_vol" },
    { key: "range_to_trend", label: "Range → Trend", match: (p: MarketRegimeBar, c: MarketRegimeBar) => p.trend === "range" && c.trend !== "range" },
    { key: "trend_to_range", label: "Trend → Range", match: (p: MarketRegimeBar, c: MarketRegimeBar) => p.trend !== "range" && c.trend === "range" },
  ];
  const transitions = transitionSpecs.map((spec) => {
    const postReturnsBps: number[] = [];
    for (let i = 1; i < aligned.length; i += 1) {
      if (!spec.match(aligned[i - 1]!.regime, aligned[i]!.regime)) continue;
      let winFactor = 1;
      const end = Math.min(aligned.length, i + 6);
      for (let k = i; k < end; k += 1) winFactor *= 1 + aligned[k]!.step.ret;
      postReturnsBps.push((winFactor - 1) * 10_000);
    }
    const count = postReturnsBps.length;
    if (count === 0) {
      return { key: spec.key, label: spec.label, count: 0, avgReturnBps: null, hitRatePct: null, bestBps: null, worstBps: null };
    }
    const hits = postReturnsBps.filter((v) => v > 0).length;
    return {
      key: spec.key,
      label: spec.label,
      count,
      avgReturnBps: roundOrNull(mean(postReturnsBps), 2),
      hitRatePct: roundOrNull((hits / count) * 100, 1),
      bestBps: roundOrNull(Math.max(...postReturnsBps), 2),
      worstBps: roundOrNull(Math.min(...postReturnsBps), 2),
    };
  });

  // Drawdown episodes attributed by regime where peak/trough started
  const episodes = extractDrawdownEpisodes(steps.map((s) => ({ tsMs: s.hourMs, ddPct: s.drawdownPct })));
  const recoveryByRegime = [
    ...TRENDS.map((t) => ({ key: t, label: TREND_LABELS[t], match: (r: MarketRegimeBar) => r.trend === t })),
    ...VOLS.map((v) => ({ key: v, label: VOL_LABELS[v], match: (r: MarketRegimeBar) => r.vol === v })),
  ].map((slice) => {
    const matched = episodes.filter((ep) => {
      const reg = market.byHourMs.get(Math.floor(ep.troughTsMs / HOUR_MS) * HOUR_MS);
      return reg ? slice.match(reg) : false;
    });
    const recHours = matched.map((ep) => ep.recoveryHours).filter((v): v is number => v !== null);
    return {
      key: slice.key,
      label: slice.label,
      episodes: matched.length,
      avgRecoveryHours: recHours.length > 0 ? roundOrNull(mean(recHours), 1) : null,
      maxDepthPct: matched.length > 0 ? roundOrNull(Math.min(...matched.map((e) => e.depthPct)), 2) : null,
    };
  });

  return {
    benchmark: "BTC-USDT-SWAP",
    alignedHours: totalPeriods,
    currentMarketState: market.currentState,
    currentFitVerdict,
    heatmapCells,
    regimeTimeline,
    regimeBands,
    conditionalByRegime,
    transitions,
    recoveryByRegime,
  };
}

/* ────────────────────── 4. Trade Reconstruction + MAE/MFE ───────────────── */

export interface ReconstructedTrade {
  readonly instrumentId: string;
  readonly okxInstId: string | null;
  readonly direction: "LONG" | "SHORT";
  readonly entryTsMs: number;
  readonly exitTsMs: number;
  readonly holdingHours: number;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly quantity: number;
  readonly grossPnl: number;
  readonly fee: number;
  readonly netPnl: number;
  readonly returnPct: number;
  readonly maePct: number | null;
  readonly mfePct: number | null;
  readonly edgeRatio: number | null;
  readonly isOpen?: boolean;
}

function windowHighLow(
  candles: readonly OkxCandleBar[],
  startMs: number,
  endMs: number,
  entryPrice: number,
  exitPrice: number,
): { maxHigh: number; minLow: number; hasBar: boolean } {
  let maxHigh = Math.max(entryPrice, exitPrice);
  let minLow = Math.min(entryPrice, exitPrice);
  let hasBar = false;
  const padStart = Math.floor(startMs / HOUR_MS) * HOUR_MS;
  for (const c of candles) {
    if (c.tsMs + HOUR_MS < padStart) continue;
    if (c.tsMs > endMs) break;
    if (c.high > maxHigh) maxHigh = c.high;
    if (c.low < minLow) minLow = c.low;
    hasBar = true;
  }
  return { maxHigh, minLow, hasBar };
}

/** Reconstruct FIFO/average-cost closed round-trip trades from TS fills and measure MAE/MFE from OKX candles. */
export function reconstructRoundTrips(
  fills: readonly AlphaFillInput[],
  candlesByOkxInst: ReadonlyMap<string, readonly OkxCandleBar[]>,
  asOfMs = Date.now(),
): {
  trades: ReconstructedTrade[];
  openPositions: ReconstructedTrade[];
  makerSharePct: number | null;
} {
  if (fills.length === 0) return { trades: [], openPositions: [], makerSharePct: null };

  const makerKnown = fills.filter((f) => f.liquiditySide === "MAKER" || f.liquiditySide === "TAKER");
  const makerCount = makerKnown.filter((f) => f.liquiditySide === "MAKER").length;
  const makerSharePct = makerKnown.length > 0 ? (makerCount / makerKnown.length) * 100 : null;

  const byInst = new Map<string, AlphaFillInput[]>();
  for (const f of fills) {
    const arr = byInst.get(f.instrumentId) ?? [];
    arr.push(f);
    byInst.set(f.instrumentId, arr);
  }

  const trades: ReconstructedTrade[] = [];
  const openPositions: ReconstructedTrade[] = [];

  for (const [instrumentId, instFills] of byInst.entries()) {
    const okxInstId = normalizeOkxInstId(instrumentId);
    const candles = okxInstId ? (candlesByOkxInst.get(okxInstId) ?? []) : [];
    const sorted = [...instFills].sort((a, b) => a.tsMs - b.tsMs);

    let netQty = 0; // + = LONG, - = SHORT
    let avgEntryPrice = 0;
    let entryTsMs = 0;
    let openFee = 0;

    for (const f of sorted) {
      if (f.quantity <= 0 || f.price <= 0) continue;
      const sideUpper = f.side.trim().toUpperCase();
      const signedQty = sideUpper === "SELL" || sideUpper === "SHORT" || sideUpper === "S" || sideUpper === "ASK"
        ? -f.quantity
        : f.quantity;

      if (Math.abs(netQty) < 1e-10) {
        netQty = signedQty;
        avgEntryPrice = f.price;
        entryTsMs = f.tsMs;
        openFee = f.commission;
        continue;
      }

      if (Math.sign(netQty) === Math.sign(signedQty)) {
        // Increasing same-side position -> update weighted average entry
        const totalAbs = Math.abs(netQty) + Math.abs(signedQty);
        avgEntryPrice = (avgEntryPrice * Math.abs(netQty) + f.price * Math.abs(signedQty)) / totalAbs;
        netQty += signedQty;
        openFee += f.commission;
        continue;
      }

      // Closing or flipping position
      const closeQty = Math.min(Math.abs(netQty), Math.abs(signedQty));
      const closeRatio = Math.abs(netQty) > 1e-10 ? closeQty / Math.abs(netQty) : 1;
      const allocOpenFee = openFee * closeRatio;
      const exitFeeShare = f.commission * (closeQty / Math.abs(signedQty));
      const fee = allocOpenFee + exitFeeShare;
      const direction: "LONG" | "SHORT" = netQty > 0 ? "LONG" : "SHORT";
      const grossPnl =
        f.realizedPnl !== null && Math.abs(f.realizedPnl) > 0
          ? f.realizedPnl * (closeQty / Math.abs(signedQty))
          : direction === "LONG"
            ? (f.price - avgEntryPrice) * closeQty
            : (avgEntryPrice - f.price) * closeQty;
      const netPnl = grossPnl - fee;
      const notional = avgEntryPrice * closeQty;
      const returnPct = notional > 0 ? (netPnl / notional) * 100 : 0;

      const { maxHigh, minLow } = windowHighLow(candles, entryTsMs, f.tsMs, avgEntryPrice, f.price);
      let maePct: number | null = null;
      let mfePct: number | null = null;
      if (avgEntryPrice > 0) {
        if (direction === "LONG") {
          mfePct = Math.max(0, ((maxHigh - avgEntryPrice) / avgEntryPrice) * 100);
          maePct = Math.min(0, ((minLow - avgEntryPrice) / avgEntryPrice) * 100);
        } else {
          mfePct = Math.max(0, ((avgEntryPrice - minLow) / avgEntryPrice) * 100);
          maePct = Math.min(0, ((avgEntryPrice - maxHigh) / avgEntryPrice) * 100);
        }
      }
      const edgeRatio =
        mfePct !== null && maePct !== null && Math.abs(maePct) > 1e-4 ? mfePct / Math.abs(maePct) : null;

      trades.push({
        instrumentId,
        okxInstId,
        direction,
        entryTsMs,
        exitTsMs: f.tsMs,
        holdingHours: roundOrNull(Math.max(0.01, (f.tsMs - entryTsMs) / HOUR_MS), 2) ?? 0.01,
        entryPrice: roundOrNull(avgEntryPrice, 6) ?? avgEntryPrice,
        exitPrice: roundOrNull(f.price, 6) ?? f.price,
        quantity: roundOrNull(closeQty, 6) ?? closeQty,
        grossPnl: roundOrNull(grossPnl, 4) ?? grossPnl,
        fee: roundOrNull(fee, 4) ?? fee,
        netPnl: roundOrNull(netPnl, 4) ?? netPnl,
        returnPct: roundOrNull(returnPct, 4) ?? returnPct,
        maePct: roundOrNull(maePct, 3),
        mfePct: roundOrNull(mfePct, 3),
        edgeRatio: roundOrNull(edgeRatio, 3),
      });

      const remaining = netQty + signedQty;
      if (Math.abs(remaining) < 1e-10) {
        netQty = 0;
        avgEntryPrice = 0;
        entryTsMs = 0;
        openFee = 0;
      } else if (Math.sign(remaining) === Math.sign(netQty)) {
        netQty = remaining;
        openFee = Math.max(0, openFee - allocOpenFee);
      } else {
        // Flipped through zero
        netQty = remaining;
        avgEntryPrice = f.price;
        entryTsMs = f.tsMs;
        openFee = Math.max(0, f.commission - exitFeeShare);
      }
    }

    if (Math.abs(netQty) >= 1e-10 && avgEntryPrice > 0 && entryTsMs > 0) {
      const lastCandle = candles.length > 0 ? candles[candles.length - 1]! : null;
      const markTsMs = Math.max(entryTsMs, lastCandle ? lastCandle.tsMs + HOUR_MS : asOfMs);
      const markPrice = lastCandle && lastCandle.close > 0 ? lastCandle.close : avgEntryPrice;
      const absQty = Math.abs(netQty);
      const direction: "LONG" | "SHORT" = netQty > 0 ? "LONG" : "SHORT";
      const grossPnl = direction === "LONG" ? (markPrice - avgEntryPrice) * absQty : (avgEntryPrice - markPrice) * absQty;
      const netPnl = grossPnl - openFee;
      const notional = avgEntryPrice * absQty;
      const returnPct = notional > 0 ? (netPnl / notional) * 100 : 0;
      const { maxHigh, minLow } = windowHighLow(candles, entryTsMs, markTsMs, avgEntryPrice, markPrice);
      const mfePct = direction === "LONG"
        ? Math.max(0, ((maxHigh - avgEntryPrice) / avgEntryPrice) * 100)
        : Math.max(0, ((avgEntryPrice - minLow) / avgEntryPrice) * 100);
      const maePct = direction === "LONG"
        ? Math.min(0, ((minLow - avgEntryPrice) / avgEntryPrice) * 100)
        : Math.min(0, ((avgEntryPrice - maxHigh) / avgEntryPrice) * 100);
      const edgeRatio = Math.abs(maePct) > 1e-4 ? mfePct / Math.abs(maePct) : null;
      openPositions.push({
        instrumentId,
        okxInstId,
        direction,
        entryTsMs,
        exitTsMs: markTsMs,
        holdingHours: roundOrNull(Math.max(0.01, (markTsMs - entryTsMs) / HOUR_MS), 2) ?? 0.01,
        entryPrice: roundOrNull(avgEntryPrice, 6) ?? avgEntryPrice,
        exitPrice: roundOrNull(markPrice, 6) ?? markPrice,
        quantity: roundOrNull(absQty, 6) ?? absQty,
        grossPnl: roundOrNull(grossPnl, 4) ?? grossPnl,
        fee: roundOrNull(openFee, 4) ?? openFee,
        netPnl: roundOrNull(netPnl, 4) ?? netPnl,
        returnPct: roundOrNull(returnPct, 4) ?? returnPct,
        maePct: roundOrNull(maePct, 3),
        mfePct: roundOrNull(mfePct, 3),
        edgeRatio: roundOrNull(edgeRatio, 3),
        isOpen: true,
      });
    }
  }

  trades.sort((a, b) => a.exitTsMs - b.exitTsMs);
  openPositions.sort((a, b) => a.entryTsMs - b.entryTsMs);
  return { trades, openPositions, makerSharePct: roundOrNull(makerSharePct, 1) };
}

const HORIZONS = [1, 4, 12, 24, 48, 72] as const;

export function computeERatioByHorizon(
  trades: readonly ReconstructedTrade[],
  candlesByOkxInst: ReadonlyMap<string, readonly OkxCandleBar[]>,
): Array<{
  readonly horizonHours: number;
  readonly label: string;
  readonly avgMfePct: number | null;
  readonly avgMaeAbsPct: number | null;
  readonly edgeRatio: number | null;
  readonly sampleCount: number;
}> {
  return HORIZONS.map((h) => {
    const mfes: number[] = [];
    const maes: number[] = [];
    for (const t of trades) {
      if (!t.okxInstId) continue;
      const candles = candlesByOkxInst.get(t.okxInstId);
      if (!candles || candles.length === 0) continue;
      const windowEnd = t.entryTsMs + h * HOUR_MS;
      const { maxHigh, minLow, hasBar } = windowHighLow(candles, t.entryTsMs, windowEnd, t.entryPrice, t.entryPrice);
      if (!hasBar || t.entryPrice <= 0) continue;
      if (t.direction === "LONG") {
        mfes.push(Math.max(0, ((maxHigh - t.entryPrice) / t.entryPrice) * 100));
        maes.push(Math.max(0, ((t.entryPrice - minLow) / t.entryPrice) * 100));
      } else {
        mfes.push(Math.max(0, ((t.entryPrice - minLow) / t.entryPrice) * 100));
        maes.push(Math.max(0, ((maxHigh - t.entryPrice) / t.entryPrice) * 100));
      }
    }
    if (mfes.length === 0) {
      return { horizonHours: h, label: `${h}h`, avgMfePct: null, avgMaeAbsPct: null, edgeRatio: null, sampleCount: 0 };
    }
    const avgMfe = mean(mfes);
    const avgMae = mean(maes);
    return {
      horizonHours: h,
      label: `${h}h`,
      avgMfePct: roundOrNull(avgMfe, 3),
      avgMaeAbsPct: roundOrNull(avgMae, 3),
      edgeRatio: avgMae > 1e-6 ? roundOrNull(avgMfe / avgMae, 3) : null,
      sampleCount: mfes.length,
    };
  });
}

/* ────────────────────── 5. Underwater Drawdown Episodes ─────────────────── */

export interface DrawdownEpisode {
  readonly rank: number;
  readonly peakTsMs: number;
  readonly troughTsMs: number;
  readonly recoveryTsMs: number | null;
  readonly recovered: boolean;
  readonly depthPct: number;
  readonly timeToTroughHours: number;
  readonly recoveryHours: number | null;
  readonly durationHours: number;
}

export function extractDrawdownEpisodes(series: ReadonlyArray<{ tsMs: number; ddPct: number }>): DrawdownEpisode[] {
  if (series.length < 2) return [];
  const raw: Omit<DrawdownEpisode, "rank">[] = [];
  let inDd = false;
  let peakTs = series[0]!.tsMs;
  let troughTs = series[0]!.tsMs;
  let troughDd = 0;

  for (let i = 0; i < series.length; i += 1) {
    const pt = series[i]!;
    if (!inDd) {
      if (pt.ddPct < -0.01) {
        inDd = true;
        peakTs = i > 0 ? series[i - 1]!.tsMs : pt.tsMs;
        troughTs = pt.tsMs;
        troughDd = pt.ddPct;
      } else {
        peakTs = pt.tsMs;
      }
    } else {
      if (pt.ddPct < troughDd) {
        troughDd = pt.ddPct;
        troughTs = pt.tsMs;
      }
      if (pt.ddPct >= -0.005) {
        const recHours = Math.max(0, (pt.tsMs - troughTs) / HOUR_MS);
        const durHours = Math.max(0, (pt.tsMs - peakTs) / HOUR_MS);
        raw.push({
          peakTsMs: peakTs,
          troughTsMs: troughTs,
          recoveryTsMs: pt.tsMs,
          recovered: true,
          depthPct: roundOrNull(troughDd, 2) ?? troughDd,
          timeToTroughHours: roundOrNull(Math.max(0, (troughTs - peakTs) / HOUR_MS), 1) ?? 0,
          recoveryHours: roundOrNull(recHours, 1),
          durationHours: roundOrNull(durHours, 1) ?? 0,
        });
        inDd = false;
        peakTs = pt.tsMs;
        troughDd = 0;
      }
    }
  }
  if (inDd) {
    const endTs = series[series.length - 1]!.tsMs;
    raw.push({
      peakTsMs: peakTs,
      troughTsMs: troughTs,
      recoveryTsMs: null,
      recovered: false,
      depthPct: roundOrNull(troughDd, 2) ?? troughDd,
      timeToTroughHours: roundOrNull(Math.max(0, (troughTs - peakTs) / HOUR_MS), 1) ?? 0,
      recoveryHours: null,
      durationHours: roundOrNull(Math.max(0, (endTs - peakTs) / HOUR_MS), 1) ?? 0,
    });
  }

  return raw
    .sort((a, b) => a.depthPct - b.depthPct)
    .slice(0, 5)
    .map((ep, idx) => ({ rank: idx + 1, ...ep }));
}

/* ────────────────────── 6. Alpha Deep Analysis Assembly ─────────────────── */

function computeBenchmarkStats(
  alphaRets: readonly number[],
  benchRets: readonly number[],
): {
  alignedHours: number;
  pearsonR: number | null;
  spearmanRho: number | null;
  beta: number | null;
  alphaAnnPct: number | null;
  downsideTailCorr: number | null;
  upCapturePct: number | null;
  downCapturePct: number | null;
} {
  const n = Math.min(alphaRets.length, benchRets.length);
  if (n < 5) {
    return {
      alignedHours: n,
      pearsonR: null,
      spearmanRho: null,
      beta: null,
      alphaAnnPct: null,
      downsideTailCorr: null,
      upCapturePct: null,
      downCapturePct: null,
    };
  }
  const rP = pearson(alphaRets, benchRets);
  const rS = spearman(alphaRets, benchRets);
  const b = betaCoeff(alphaRets, benchRets);
  const alphaAnnPct = b !== null ? (mean(alphaRets) - b * mean(benchRets)) * 24 * 365 * 100 : null;

  // Downside tail correlation on benchmark's worst 20% hours
  const sortedBench = [...benchRets].sort((a, b2) => a - b2);
  const cut = quantile(sortedBench, 0.2);
  const tailA: number[] = [];
  const tailB: number[] = [];
  const upA: number[] = [];
  const upB: number[] = [];
  const dnA: number[] = [];
  const dnB: number[] = [];

  for (let i = 0; i < n; i += 1) {
    if (benchRets[i]! <= cut) {
      tailA.push(alphaRets[i]!);
      tailB.push(benchRets[i]!);
    }
    if (benchRets[i]! > 0) {
      upA.push(alphaRets[i]!);
      upB.push(benchRets[i]!);
    } else if (benchRets[i]! < 0) {
      dnA.push(alphaRets[i]!);
      dnB.push(benchRets[i]!);
    }
  }
  const downsideTailCorr = tailA.length >= 5 ? pearson(tailA, tailB) : null;
  const meanUpB = upB.length >= 3 ? mean(upB) : 0;
  const meanDnB = dnB.length >= 3 ? mean(dnB) : 0;
  const upCapturePct = Math.abs(meanUpB) > 1e-8 ? (mean(upA) / meanUpB) * 100 : null;
  const downCapturePct = Math.abs(meanDnB) > 1e-8 ? (mean(dnA) / meanDnB) * 100 : null;

  return {
    alignedHours: n,
    pearsonR: roundOrNull(rP, 3),
    spearmanRho: roundOrNull(rS, 3),
    beta: roundOrNull(b, 3),
    alphaAnnPct: roundOrNull(alphaAnnPct, 2),
    downsideTailCorr: roundOrNull(downsideTailCorr, 3),
    upCapturePct: roundOrNull(upCapturePct, 1),
    downCapturePct: roundOrNull(downCapturePct, 1),
  };
}

export function buildHourlyReturnLookup(candles: readonly OkxCandleBar[]): Map<number, number> {
  const sorted = [...candles].sort((a, b) => a.tsMs - b.tsMs);
  const out = new Map<number, number>();
  for (let i = 1; i < sorted.length; i += 1) {
    const c0 = sorted[i - 1]!;
    const c1 = sorted[i]!;
    if (c0.close > 0 && c1.tsMs - c0.tsMs <= 2 * HOUR_MS) {
      const h = Math.floor(c1.tsMs / HOUR_MS) * HOUR_MS;
      out.set(h, c1.close / c0.close - 1);
    }
  }
  return out;
}

export interface AlphaDeepAnalysisResult {
  readonly trades: {
    readonly availability: "AVAILABLE" | "INSUFFICIENT_DATA";
    readonly closedTrades: number;
    readonly openTrades?: number;
    readonly totalFills: number;
    readonly makerSharePct: number | null;
    readonly winRatePct: number | null;
    readonly profitFactor: number | null;
    readonly payoffRatio: number | null;
    readonly expectancyUsd: number | null;
    readonly edgeRatioMean: number | null;
    readonly medianHoldingHours: number | null;
    readonly maxWinStreak: number;
    readonly maxLossStreak: number;
    readonly top3ProfitSharePct: number | null;
    readonly eRatioByHorizon: ReturnType<typeof computeERatioByHorizon>;
    readonly scatterPoints: ReconstructedTrade[];
  };
  readonly benchmarks: {
    readonly btc: ReturnType<typeof computeBenchmarkStats>;
    readonly eth: ReturnType<typeof computeBenchmarkStats>;
    readonly rollingWindowHours: number;
    readonly rollingSeries: Array<{
      readonly tsMs: number;
      readonly corrBtc: number | null;
      readonly corrEth: number | null;
      readonly betaBtc: number | null;
      readonly betaEth: number | null;
    }>;
  };
  readonly underwater: {
    readonly series: Array<{ readonly tsMs: number; readonly drawdownPct: number }>;
    readonly episodes: DrawdownEpisode[];
  };
  readonly distribution: ReturnType<typeof computeDistributionMoments>;
  readonly costsAndAttribution: {
    readonly availability: "AVAILABLE" | "INSUFFICIENT_DATA";
    readonly grossPnl: number | null;
    readonly feeTotal: number | null;
    readonly fundingPnl: number | null;
    readonly netPnl: number | null;
    readonly realizedPnl: number | null;
    readonly unrealizedPnl: number | null;
    readonly feeDragPct: number | null;
  };
}

export function computeAlphaDeepAnalysis(
  snapshots: readonly AlphaSnapshotInput[],
  fills: readonly AlphaFillInput[],
  candlesByOkxInst: ReadonlyMap<string, readonly OkxCandleBar[]>,
  asOfMs = Date.now(),
): AlphaDeepAnalysisResult {
  const { steps } = buildAlphaHourlySeries(snapshots);
  const btcRetsLookup = buildHourlyReturnLookup(candlesByOkxInst.get("BTC-USDT-SWAP") ?? []);
  const ethRetsLookup = buildHourlyReturnLookup(candlesByOkxInst.get("ETH-USDT-SWAP") ?? []);

  // Reconstructed trades (closed round-trips + open MTM legs) + all-entry E-Ratio
  const { trades, openPositions, makerSharePct } = reconstructRoundTrips(fills, candlesByOkxInst, asOfMs);
  const allExcursions = [...trades, ...openPositions];
  const eRatioByHorizon = computeERatioByHorizon(allExcursions, candlesByOkxInst);

  let tradesSummary: AlphaDeepAnalysisResult["trades"];
  if (allExcursions.length === 0) {
    tradesSummary = {
      availability: "INSUFFICIENT_DATA",
      closedTrades: 0,
      openTrades: 0,
      totalFills: fills.length,
      makerSharePct,
      winRatePct: null,
      profitFactor: null,
      payoffRatio: null,
      expectancyUsd: null,
      edgeRatioMean: null,
      medianHoldingHours: null,
      maxWinStreak: 0,
      maxLossStreak: 0,
      top3ProfitSharePct: null,
      eRatioByHorizon,
      scatterPoints: [],
    };
  } else if (trades.length === 0) {
    const edges = openPositions.map((t) => t.edgeRatio).filter((v): v is number => v !== null);
    const edgeRatioMean = edges.length > 0 ? mean(edges) : null;
    const holdingsSorted = openPositions.map((t) => t.holdingHours).sort((a, b) => a - b);
    const medianHoldingHours = quantile(holdingsSorted, 0.5);
    tradesSummary = {
      availability: "AVAILABLE",
      closedTrades: 0,
      openTrades: openPositions.length,
      totalFills: fills.length,
      makerSharePct,
      winRatePct: null,
      profitFactor: null,
      payoffRatio: null,
      expectancyUsd: null,
      edgeRatioMean: roundOrNull(edgeRatioMean, 2),
      medianHoldingHours: roundOrNull(medianHoldingHours, 2),
      maxWinStreak: 0,
      maxLossStreak: 0,
      top3ProfitSharePct: null,
      eRatioByHorizon,
      scatterPoints: downsample(openPositions, 160),
    };
  } else {
    const winners = trades.filter((t) => t.netPnl > 0);
    const losers = trades.filter((t) => t.netPnl < 0);
    const grossWins = winners.reduce((acc, t) => acc + t.netPnl, 0);
    const grossLosses = Math.abs(losers.reduce((acc, t) => acc + t.netPnl, 0));
    const profitFactor = grossLosses > 1e-6 ? grossWins / grossLosses : null;
    const avgWin = winners.length > 0 ? grossWins / winners.length : null;
    const avgLoss = losers.length > 0 ? grossLosses / losers.length : null;
    const payoffRatio = avgWin !== null && avgLoss !== null && avgLoss > 1e-6 ? avgWin / avgLoss : null;
    const expectancyUsd = mean(trades.map((t) => t.netPnl));
    const edges = allExcursions.map((t) => t.edgeRatio).filter((v): v is number => v !== null);
    const edgeRatioMean = edges.length > 0 ? mean(edges) : null;
    const holdingsSorted = trades.map((t) => t.holdingHours).sort((a, b) => a - b);
    const medianHoldingHours = quantile(holdingsSorted, 0.5);

    let maxWinStreak = 0;
    let maxLossStreak = 0;
    let curW = 0;
    let curL = 0;
    for (const t of trades) {
      if (t.netPnl > 0) {
        curW += 1;
        curL = 0;
        if (curW > maxWinStreak) maxWinStreak = curW;
      } else if (t.netPnl < 0) {
        curL += 1;
        curW = 0;
        if (curL > maxLossStreak) maxLossStreak = curL;
      }
    }
    const top3Wins = winners.map((w) => w.netPnl).sort((a, b) => b - a).slice(0, 3).reduce((acc, v) => acc + v, 0);
    const top3ProfitSharePct = grossWins > 1e-6 ? Math.min(100, (top3Wins / grossWins) * 100) : null;

    tradesSummary = {
      availability: "AVAILABLE",
      closedTrades: trades.length,
      openTrades: openPositions.length,
      totalFills: fills.length,
      makerSharePct,
      winRatePct: roundOrNull((winners.length / trades.length) * 100, 1),
      profitFactor: roundOrNull(profitFactor, 2),
      payoffRatio: roundOrNull(payoffRatio, 2),
      expectancyUsd: roundOrNull(expectancyUsd, 2),
      edgeRatioMean: roundOrNull(edgeRatioMean, 2),
      medianHoldingHours: roundOrNull(medianHoldingHours, 2),
      maxWinStreak,
      maxLossStreak,
      top3ProfitSharePct: roundOrNull(top3ProfitSharePct, 1),
      eRatioByHorizon,
      scatterPoints: downsample(allExcursions, 160),
    };
  }

  // Benchmarks BTC & ETH
  const btcAlignedHours: Array<{ tsMs: number; a: number; b: number }> = [];
  const ethAlignedHours: Array<{ tsMs: number; a: number; b: number }> = [];
  for (const st of steps) {
    const rb = btcRetsLookup.get(st.hourMs);
    if (rb !== undefined) btcAlignedHours.push({ tsMs: st.hourMs, a: st.ret, b: rb });
    const re = ethRetsLookup.get(st.hourMs);
    if (re !== undefined) ethAlignedHours.push({ tsMs: st.hourMs, a: st.ret, b: re });
  }

  const btcStats = computeBenchmarkStats(btcAlignedHours.map((x) => x.a), btcAlignedHours.map((x) => x.b));
  const ethStats = computeBenchmarkStats(ethAlignedHours.map((x) => x.a), ethAlignedHours.map((x) => x.b));

  const rollingWindow = Math.max(12, Math.min(48, Math.floor(steps.length / 3)));
  const fullRolling: Array<{
    tsMs: number;
    corrBtc: number | null;
    corrEth: number | null;
    betaBtc: number | null;
    betaEth: number | null;
  }> = [];
  if (steps.length >= rollingWindow && rollingWindow >= 8) {
    for (let i = rollingWindow - 1; i < steps.length; i += 1) {
      const win = steps.slice(i - rollingWindow + 1, i + 1);
      const bA: number[] = [];
      const bB: number[] = [];
      const eA: number[] = [];
      const eE: number[] = [];
      for (const st of win) {
        const rb = btcRetsLookup.get(st.hourMs);
        if (rb !== undefined) {
          bA.push(st.ret);
          bB.push(rb);
        }
        const re = ethRetsLookup.get(st.hourMs);
        if (re !== undefined) {
          eA.push(st.ret);
          eE.push(re);
        }
      }
      fullRolling.push({
        tsMs: steps[i]!.hourMs,
        corrBtc: roundOrNull(pearson(bA, bB), 3),
        corrEth: roundOrNull(pearson(eA, eE), 3),
        betaBtc: roundOrNull(betaCoeff(bA, bB), 3),
        betaEth: roundOrNull(betaCoeff(eA, eE), 3),
      });
    }
  }

  // Underwater curve & episodes
  const fullUw = steps.map((s) => ({
    tsMs: s.hourMs,
    ddPct: s.drawdownPct,
  }));
  const episodes = extractDrawdownEpisodes(fullUw);

  // Return distribution (Mode 5)
  const distribution = computeDistributionMoments(steps.map((s) => s.ret));

  // Cost & PnL attribution
  const sortedSnaps = [...snapshots].sort((a, b) => a.tsMs - b.tsMs);
  const firstSnap = sortedSnaps[0] ?? null;
  const lastSnap = sortedSnaps[sortedSnaps.length - 1] ?? null;
  let costsAndAttribution: AlphaDeepAnalysisResult["costsAndAttribution"] = {
    availability: "INSUFFICIENT_DATA",
    grossPnl: null,
    feeTotal: null,
    fundingPnl: null,
    netPnl: null,
    realizedPnl: null,
    unrealizedPnl: null,
    feeDragPct: null,
  };
  if (firstSnap && lastSnap) {
    const netPnl = finite(lastSnap.netPnl) !== null ? lastSnap.netPnl! - (firstSnap.netPnl ?? 0) : null;
    const feeFromFills = fills.reduce((acc, f) => acc + f.commission, 0);
    const feeTotal = finite(lastSnap.feeTotal) !== null
      ? Math.abs(lastSnap.feeTotal! - (firstSnap.feeTotal ?? 0))
      : fills.length > 0
        ? feeFromFills
        : null;
    const fundingPnl = finite(lastSnap.fundingPnl) !== null ? lastSnap.fundingPnl! - (firstSnap.fundingPnl ?? 0) : null;
    const grossPnl =
      finite(lastSnap.grossPnl) !== null
        ? lastSnap.grossPnl! - (firstSnap.grossPnl ?? 0)
        : netPnl !== null && feeTotal !== null
          ? netPnl + feeTotal - (fundingPnl ?? 0)
          : null;
    const feeDragPct =
      feeTotal !== null && grossPnl !== null && Math.abs(grossPnl) > 1
        ? (Math.abs(feeTotal) / Math.abs(grossPnl)) * 100
        : null;

    costsAndAttribution = {
      availability: netPnl !== null || feeTotal !== null ? "AVAILABLE" : "INSUFFICIENT_DATA",
      grossPnl: roundOrNull(grossPnl, 2),
      feeTotal: roundOrNull(feeTotal, 2),
      fundingPnl: roundOrNull(fundingPnl, 2),
      netPnl: roundOrNull(netPnl, 2),
      realizedPnl: roundOrNull(lastSnap.realizedPnl, 2),
      unrealizedPnl: roundOrNull(lastSnap.unrealizedPnl, 2),
      feeDragPct: roundOrNull(feeDragPct, 2),
    };
  }

  return {
    trades: tradesSummary,
    benchmarks: {
      btc: btcStats,
      eth: ethStats,
      rollingWindowHours: rollingWindow,
      rollingSeries: downsample(fullRolling, 150),
    },
    underwater: {
      series: downsample(fullUw, 180).map((u) => ({ tsMs: u.tsMs, drawdownPct: roundOrNull(u.ddPct, 3) ?? 0 })),
      episodes,
    },
    distribution,
    costsAndAttribution,
  };
}

/* ────────────────────── 7. Portfolio Deep Analysis (APF) ────────────────── */

export interface PortfolioMemberInput {
  readonly alphaId: string;
  readonly label: string;
  readonly allocatedCapital: number | null;
  readonly snapshots: readonly AlphaSnapshotInput[];
}

export interface PortfolioDeepAnalysisResult {
  readonly kpis: {
    readonly memberCount: number;
    readonly activeMemberCount: number;
    readonly diversificationRatio: number | null;
    readonly effectiveN: number | null;
    readonly riskEffectiveN: number | null;
    readonly avgPairwiseSpearman: number | null;
    readonly avgPairwisePearson: number | null;
    readonly portfolioCvar95Pct: number | null;
    readonly portfolioVar95Pct: number | null;
    readonly portfolioBetaBtc: number | null;
    readonly portfolioCorrBtc: number | null;
    readonly portfolioCorrEth: number | null;
    readonly activeCapitalUtilizationPct: number | null;
    readonly totalAllocated: number;
    readonly totalNetPnl: number | null;
    readonly returnOnAllocatedPct: number | null;
  };
  readonly correlationMatrix: {
    readonly rows: Array<{ readonly alphaId: string; readonly label: string }>;
    readonly cols: Array<{ readonly key: string; readonly label: string; readonly kind: "alpha" | "benchmark" }>;
    readonly pearson: Array<Array<number | null>>;
    readonly spearman: Array<Array<number | null>>;
    readonly downsideTail: Array<Array<number | null>>;
    readonly overlapCounts: Array<Array<number>>;
    readonly highCorrPairs: Array<{ readonly aLabel: string; readonly bLabel: string; readonly value: number }>;
  };
  readonly allocationsVsRisk: Array<{
    readonly alphaId: string;
    readonly label: string;
    readonly capitalWeightPct: number;
    readonly riskContributionPct: number | null;
    readonly pnlContributionUsd: number | null;
    readonly pnlSharePct: number | null;
    readonly standaloneVolAnnPct: number | null;
    readonly standaloneSharpe: number | null;
    readonly standaloneMaxDdPct: number | null;
  }>;
  readonly leaveOneOut: Array<{
    readonly alphaId: string;
    readonly label: string;
    readonly deltaSharpe: number | null;
    readonly deltaReturnPct: number | null;
    readonly ddImprovementPct: number | null;
    readonly deltaVolAnnPct: number | null;
    readonly verdict: "DIVERSIFIER" | "ACCENTUATES" | "DRAG" | "NEUTRAL" | "INSUFFICIENT_DATA";
  }>;
  readonly rollingSeries: Array<{
    readonly tsMs: number;
    readonly diversificationRatio: number | null;
    readonly avgPairwiseCorr: number | null;
    readonly corrBtc: number | null;
    readonly corrEth: number | null;
  }>;
  readonly underwater: Array<{ readonly tsMs: number; readonly drawdownPct: number }>;
  readonly drawdownEpisodes: DrawdownEpisode[];
  readonly coOccurrence: Array<{
    readonly rank: number;
    readonly troughTsMs: number;
    readonly portfolioDdPct: number;
    readonly members: Array<{ readonly alphaId: string; readonly label: string; readonly concurrentDdPct: number | null }>;
  }>;
  readonly capitalEfficiency: Array<{
    readonly alphaId: string;
    readonly label: string;
    readonly allocated: number;
    readonly activeDeployed: number;
    readonly grossNotional: number;
    readonly idleCash: number;
    readonly utilizationPct: number | null;
    readonly netPnl: number | null;
    readonly returnOnAllocatedPct: number | null;
    readonly feeDragPct: number | null;
  }>;
  readonly regimeComplementarity: {
    readonly columns: Array<{ readonly key: string; readonly label: string }>;
    readonly rows: Array<{
      readonly id: string;
      readonly label: string;
      readonly isPortfolio: boolean;
      readonly cells: Array<{
        readonly key: string;
        readonly cumReturnPct: number | null;
        readonly sharpe: number | null;
        readonly periods: number;
      }>;
    }>;
  };
}

function downsideTailCorr(xs: readonly number[], ys: readonly number[], portRef?: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 10) return null;
  const driver = portRef && portRef.length >= n ? portRef.slice(0, n) : xs.slice(0, n).map((v, i) => v + ys[i]!);
  const cut = quantile([...driver].sort((a, b) => a - b), 0.2);
  const subX: number[] = [];
  const subY: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (driver[i]! <= cut) {
      subX.push(xs[i]!);
      subY.push(ys[i]!);
    }
  }
  return subX.length >= 5 ? pearson(subX, subY) : null;
}

export function computePortfolioDeepAnalysis(
  members: readonly PortfolioMemberInput[],
  market: MarketRegimeModel,
  candlesByOkxInst: ReadonlyMap<string, readonly OkxCandleBar[]>,
): PortfolioDeepAnalysisResult {
  const btcRetsLookup = buildHourlyReturnLookup(candlesByOkxInst.get("BTC-USDT-SWAP") ?? []);
  const ethRetsLookup = buildHourlyReturnLookup(candlesByOkxInst.get("ETH-USDT-SWAP") ?? []);

  const prepared = members.map((m) => {
    const sorted = [...m.snapshots].sort((a, b) => a.tsMs - b.tsMs);
    const first = sorted[0] ?? null;
    const last = sorted[sorted.length - 1] ?? null;
    const { steps, byHourStep } = buildAlphaHourlySeries(sorted);
    const allocated =
      m.allocatedCapital !== null && m.allocatedCapital > 0
        ? m.allocatedCapital
        : last
          ? Math.max(last.equity, last.cashTotal ?? 0)
          : 0;
    const activeDeployed = last
      ? Math.max(
          last.marginInitial ?? 0,
          last.cashLocked ?? 0,
          last.cashFree !== null && last.equity > last.cashFree ? last.equity - last.cashFree : 0,
        )
      : 0;
    const grossNotional = last?.totalNotional ?? 0;
    const netPnl = last?.netPnl !== null && last?.netPnl !== undefined
      ? last.netPnl - (first?.netPnl ?? 0)
      : first && last
        ? last.equity - first.equity
        : null;
    const feeTotal = last?.feeTotal !== null && last?.feeTotal !== undefined
      ? Math.abs(last.feeTotal - (first?.feeTotal ?? 0))
      : null;
    const grossPnl =
      last?.grossPnl !== null && last?.grossPnl !== undefined
        ? last.grossPnl - (first?.grossPnl ?? 0)
        : netPnl !== null && feeTotal !== null
          ? netPnl + feeTotal
          : null;
    const feeDragPct =
      feeTotal !== null && grossPnl !== null && Math.abs(grossPnl) > 1
        ? (feeTotal / Math.abs(grossPnl)) * 100
        : null;

    return {
      ...m,
      sorted,
      steps,
      byHourStep,
      allocated,
      activeDeployed,
      grossNotional,
      idleCash: Math.max(0, allocated - activeDeployed),
      netPnl,
      feeDragPct,
    };
  });

  const totalAllocated = prepared.reduce((acc, m) => acc + Math.max(0, m.allocated), 0);
  const weights = prepared.map((m) =>
    totalAllocated > 0 ? Math.max(0, m.allocated) / totalAllocated : prepared.length > 0 ? 1 / prepared.length : 0,
  );
  const effectiveN =
    weights.reduce((acc, w) => acc + w * w, 0) > 1e-9
      ? 1 / weights.reduce((acc, w) => acc + w * w, 0)
      : null;

  // Common hour union across all active members
  const allHourSet = new Set<number>();
  for (const m of prepared) {
    for (const s of m.steps) allHourSet.add(s.hourMs);
  }
  const commonHours = [...allHourSet].sort((a, b) => a - b);

  // Portfolio composite hourly return stream + underwater
  let portFactor = 1;
  let portPeak = 1;
  const portfolioSeries: Array<{ tsMs: number; ret: number; ddPct: number }> = [];
  const portByHour = new Map<number, number>();
  for (const h of commonHours) {
    let wRet = 0;
    let activeW = 0;
    for (let i = 0; i < prepared.length; i += 1) {
      const st = prepared[i]!.byHourStep.get(h);
      if (st) {
        wRet += weights[i]! * st.ret;
        activeW += weights[i]!;
      }
    }
    const r = activeW > 1e-6 ? wRet : 0;
    portFactor *= 1 + Math.max(-0.99, r);
    if (portFactor > portPeak) portPeak = portFactor;
    const ddPct = ((portFactor - portPeak) / portPeak) * 100;
    portfolioSeries.push({ tsMs: h, ret: r, ddPct });
    portByHour.set(h, r);
  }

  const portRets = portfolioSeries.map((p) => p.ret);
  const portMoments = computeDistributionMoments(portRets);
  const portBtcA: number[] = [];
  const portBtcB: number[] = [];
  const portEthA: number[] = [];
  const portEthE: number[] = [];
  for (const p of portfolioSeries) {
    const rb = btcRetsLookup.get(p.tsMs);
    if (rb !== undefined) {
      portBtcA.push(p.ret);
      portBtcB.push(rb);
    }
    const re = ethRetsLookup.get(p.tsMs);
    if (re !== undefined) {
      portEthA.push(p.ret);
      portEthE.push(re);
    }
  }

  // Pairwise Correlation Matrix (Pearson, Spearman, Downside Tail) + BTC/ETH columns
  const cols: PortfolioDeepAnalysisResult["correlationMatrix"]["cols"] = [
    ...prepared.map((m) => ({ key: m.alphaId, label: m.label, kind: "alpha" as const })),
    { key: "BTC-USDT-SWAP", label: "BTC", kind: "benchmark" as const },
    { key: "ETH-USDT-SWAP", label: "ETH", kind: "benchmark" as const },
  ];
  const pearsonMat: Array<Array<number | null>> = [];
  const spearmanMat: Array<Array<number | null>> = [];
  const tailMat: Array<Array<number | null>> = [];
  const overlapCounts: Array<Array<number>> = [];
  const pairwiseSpearmans: number[] = [];
  const pairwisePearsons: number[] = [];
  const highCorrPairs: Array<{ aLabel: string; bLabel: string; value: number }> = [];

  for (let i = 0; i < prepared.length; i += 1) {
    const rowP: Array<number | null> = [];
    const rowS: Array<number | null> = [];
    const rowT: Array<number | null> = [];
    const rowN: number[] = [];
    const mi = prepared[i]!;

    for (let j = 0; j < cols.length; j += 1) {
      const col = cols[j]!;
      if (col.kind === "alpha" && i === j) {
        rowP.push(1);
        rowS.push(1);
        rowT.push(1);
        rowN.push(mi.steps.length);
        continue;
      }
      const xs: number[] = [];
      const ys: number[] = [];
      const prefs: number[] = [];
      for (const s of mi.steps) {
        const y = col.kind === "alpha"
          ? prepared[j]!.byHourStep.get(s.hourMs)?.ret
          : col.key === "BTC-USDT-SWAP"
            ? btcRetsLookup.get(s.hourMs)
            : ethRetsLookup.get(s.hourMs);
        if (y !== undefined) {
          xs.push(s.ret);
          ys.push(y);
          prefs.push(portByHour.get(s.hourMs) ?? s.ret);
        }
      }
      const rp = roundOrNull(pearson(xs, ys), 3);
      const rs = roundOrNull(spearman(xs, ys), 3);
      const rt = roundOrNull(downsideTailCorr(xs, ys, prefs), 3);
      rowP.push(rp);
      rowS.push(rs);
      rowT.push(rt);
      rowN.push(xs.length);

      if (col.kind === "alpha" && j > i) {
        if (rs !== null) pairwiseSpearmans.push(rs);
        if (rp !== null) pairwisePearsons.push(rp);
        const hiVal = rs ?? rp;
        if (hiVal !== null && Math.abs(hiVal) >= 0.7) {
          highCorrPairs.push({ aLabel: mi.label, bLabel: prepared[j]!.label, value: hiVal });
        }
      }
    }
    pearsonMat.push(rowP);
    spearmanMat.push(rowS);
    tailMat.push(rowT);
    overlapCounts.push(rowN);
  }

  // Covariance matrix & Euler risk contributions on overlapping hours
  const nM = prepared.length;
  const sigmas = prepared.map((m) => sampleStdev(m.steps.map((s) => s.ret)));
  const cov: number[][] = Array.from({ length: nM }, () => new Array<number>(nM).fill(0));
  for (let i = 0; i < nM; i += 1) {
    for (let j = i; j < nM; j += 1) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const s of prepared[i]!.steps) {
        const o = prepared[j]!.byHourStep.get(s.hourMs);
        if (o !== undefined) {
          xs.push(s.ret);
          ys.push(o.ret);
        }
      }
      let c = 0;
      if (xs.length >= 5) {
        const mx = mean(xs);
        const my = mean(ys);
        let sum = 0;
        for (let k = 0; k < xs.length; k += 1) sum += (xs[k]! - mx) * (ys[k]! - my);
        c = sum / (xs.length - 1);
      } else if (i === j) {
        c = sigmas[i]! ** 2;
      }
      cov[i]![j] = c;
      cov[j]![i] = c;
    }
  }

  const sigmaW = Array.from({ length: nM }, (_, i) => {
    let s = 0;
    for (let j = 0; j < nM; j += 1) s += cov[i]![j]! * weights[j]!;
    return s;
  });
  let portVar = 0;
  for (let i = 0; i < nM; i += 1) portVar += weights[i]! * sigmaW[i]!;
  const portVol = portVar > 1e-16 ? Math.sqrt(portVar) : 0;
  const riskContributions = Array.from({ length: nM }, (_, i) =>
    portVol > 1e-12 ? (weights[i]! * sigmaW[i]!) / portVar : null,
  );
  const rcValid = riskContributions.filter((r): r is number => r !== null && r > 0);
  const riskEffectiveN =
    rcValid.length > 0 && rcValid.reduce((acc, v) => acc + v * v, 0) > 1e-9
      ? 1 / rcValid.reduce((acc, v) => acc + v * v, 0)
      : null;

  const weightedAvgSigma = weights.reduce((acc, w, i) => acc + w * Math.sqrt(Math.max(0, cov[i]![i]!)), 0);
  const diversificationRatio =
    nM >= 2 && portVol > 1e-12 && weightedAvgSigma > 1e-12 ? weightedAvgSigma / portVol : null;

  const totalAbsPnl = prepared.reduce((acc, m) => acc + Math.abs(m.netPnl ?? 0), 0);
  const totalNetPnl = prepared.some((m) => m.netPnl !== null)
    ? prepared.reduce((acc, m) => acc + (m.netPnl ?? 0), 0)
    : null;

  const allocationsVsRisk = prepared.map((m, i) => {
    const rets = m.steps.map((s) => s.ret);
    const sd = sampleStdev(rets);
    const annVol = rets.length >= 5 ? sd * Math.sqrt(24 * 365) * 100 : null;
    const sharpe = rets.length >= 5 && sd > 1e-12 ? (mean(rets) / sd) * Math.sqrt(24 * 365) : null;
    const mdd = rets.length >= 2 ? computeMaxDrawdownFromReturns(rets) * 100 : null;
    return {
      alphaId: m.alphaId,
      label: m.label,
      capitalWeightPct: roundOrNull(weights[i]! * 100, 1) ?? 0,
      riskContributionPct: riskContributions[i] !== null ? roundOrNull(riskContributions[i]! * 100, 1) : null,
      pnlContributionUsd: roundOrNull(m.netPnl, 2),
      pnlSharePct: totalAbsPnl > 1e-6 && m.netPnl !== null ? roundOrNull((m.netPnl / totalAbsPnl) * 100, 1) : null,
      standaloneVolAnnPct: roundOrNull(annVol, 2),
      standaloneSharpe: roundOrNull(sharpe, 2),
      standaloneMaxDdPct: roundOrNull(mdd, 2),
    };
  });

  // Leave-One-Out Marginal Impact
  const fullCumReturnPct = (portFactor - 1) * 100;
  const fullMddPct = computeMaxDrawdownFromReturns(portRets) * 100;
  const fullPortSd = sampleStdev(portRets);
  const fullSharpe = portRets.length >= 5 && fullPortSd > 1e-12 ? (mean(portRets) / fullPortSd) * Math.sqrt(24 * 365) : null;

  const leaveOneOut = prepared.map((m, dropIdx) => {
    if (prepared.length < 2 || commonHours.length < 5) {
      return { alphaId: m.alphaId, label: m.label, deltaSharpe: null, deltaReturnPct: null, ddImprovementPct: null, deltaVolAnnPct: null, verdict: "INSUFFICIENT_DATA" as const };
    }
    const remW = 1 - weights[dropIdx]!;
    if (remW <= 1e-6) {
      return { alphaId: m.alphaId, label: m.label, deltaSharpe: null, deltaReturnPct: null, ddImprovementPct: null, deltaVolAnnPct: null, verdict: "INSUFFICIENT_DATA" as const };
    }
    const looRets: number[] = [];
    let looFactor = 1;
    for (const h of commonHours) {
      let sumR = 0;
      for (let j = 0; j < prepared.length; j += 1) {
        if (j === dropIdx) continue;
        const st = prepared[j]!.byHourStep.get(h);
        if (st) sumR += (weights[j]! / remW) * st.ret;
      }
      looRets.push(sumR);
      looFactor *= 1 + Math.max(-0.99, sumR);
    }
    const looSd = sampleStdev(looRets);
    const looSharpe = looSd > 1e-12 ? (mean(looRets) / looSd) * Math.sqrt(24 * 365) : 0;
    const looCumPct = (looFactor - 1) * 100;
    const looMddPct = computeMaxDrawdownFromReturns(looRets) * 100;

    const deltaSharpe = fullSharpe !== null ? fullSharpe - looSharpe : null;
    const deltaReturnPct = fullCumReturnPct - looCumPct;
    const ddImprovementPct = Math.abs(looMddPct) - Math.abs(fullMddPct); // >0 => alpha reduced DD
    const deltaVolAnnPct = (fullPortSd - looSd) * Math.sqrt(24 * 365) * 100;

    let verdict: "DIVERSIFIER" | "ACCENTUATES" | "DRAG" | "NEUTRAL" = "NEUTRAL";
    if (deltaSharpe !== null) {
      if (deltaSharpe > 0.05 && ddImprovementPct >= -0.05) verdict = "DIVERSIFIER";
      else if (deltaSharpe > 0.05) verdict = "ACCENTUATES";
      else if (deltaSharpe < -0.05) verdict = "DRAG";
    }

    return {
      alphaId: m.alphaId,
      label: m.label,
      deltaSharpe: roundOrNull(deltaSharpe, 2),
      deltaReturnPct: roundOrNull(deltaReturnPct, 3),
      ddImprovementPct: roundOrNull(ddImprovementPct, 3),
      deltaVolAnnPct: roundOrNull(deltaVolAnnPct, 2),
      verdict,
    };
  });

  // Rolling diversification & BTC/ETH correlation
  const rollWin = Math.max(12, Math.min(48, Math.floor(commonHours.length / 3)));
  const rollingFull: PortfolioDeepAnalysisResult["rollingSeries"] = [];
  if (commonHours.length >= rollWin && rollWin >= 8) {
    for (let i = rollWin - 1; i < commonHours.length; i += 1) {
      const slice = portfolioSeries.slice(i - rollWin + 1, i + 1);
      const bA: number[] = [];
      const bB: number[] = [];
      const eA: number[] = [];
      const eE: number[] = [];
      for (const pt of slice) {
        const rb = btcRetsLookup.get(pt.tsMs);
        if (rb !== undefined) {
          bA.push(pt.ret);
          bB.push(rb);
        }
        const re = ethRetsLookup.get(pt.tsMs);
        if (re !== undefined) {
          eA.push(pt.ret);
          eE.push(re);
        }
      }
      let drWin: number | null = null;
      const pairCorrs: number[] = [];
      if (nM >= 2) {
        const pSd = sampleStdev(slice.map((p) => p.ret));
        let wSigSum = 0;
        for (let a = 0; a < nM; a += 1) {
          const rs = slice.map((p) => prepared[a]!.byHourStep.get(p.tsMs)?.ret ?? 0);
          wSigSum += weights[a]! * sampleStdev(rs);
          for (let b = a + 1; b < nM; b += 1) {
            const rsB = slice.map((p) => prepared[b]!.byHourStep.get(p.tsMs)?.ret ?? 0);
            const c = pearson(rs, rsB);
            if (c !== null) pairCorrs.push(c);
          }
        }
        if (pSd > 1e-12 && wSigSum > 1e-12) drWin = wSigSum / pSd;
      }
      rollingFull.push({
        tsMs: commonHours[i]!,
        diversificationRatio: roundOrNull(drWin, 3),
        avgPairwiseCorr: pairCorrs.length > 0 ? roundOrNull(mean(pairCorrs), 3) : null,
        corrBtc: roundOrNull(pearson(bA, bB), 3),
        corrEth: roundOrNull(pearson(eA, eE), 3),
      });
    }
  }

  // Portfolio underwater + Drawdown co-occurrence at Top-3 troughs
  const drawdownEpisodes = extractDrawdownEpisodes(portfolioSeries.map((p) => ({ tsMs: p.tsMs, ddPct: p.ddPct })));
  const coOccurrence = drawdownEpisodes.slice(0, 3).map((ep) => ({
    rank: ep.rank,
    troughTsMs: ep.troughTsMs,
    portfolioDdPct: ep.depthPct,
    members: prepared.map((m) => {
      const exact = m.byHourStep.get(ep.troughTsMs);
      let dd = exact?.drawdownPct ?? null;
      if (dd === null && m.steps.length > 0) {
        const nearest = m.steps.reduce((best, cur) =>
          Math.abs(cur.hourMs - ep.troughTsMs) < Math.abs(best.hourMs - ep.troughTsMs) ? cur : best,
        );
        if (Math.abs(nearest.hourMs - ep.troughTsMs) <= 3 * HOUR_MS) dd = nearest.drawdownPct;
      }
      return { alphaId: m.alphaId, label: m.label, concurrentDdPct: roundOrNull(dd, 2) };
    }),
  }));

  // Capital efficiency per alpha
  const totalActive = prepared.reduce((acc, m) => acc + m.activeDeployed, 0);
  const capitalEfficiency = prepared.map((m) => ({
    alphaId: m.alphaId,
    label: m.label,
    allocated: roundOrNull(m.allocated, 2) ?? 0,
    activeDeployed: roundOrNull(m.activeDeployed, 2) ?? 0,
    grossNotional: roundOrNull(m.grossNotional, 2) ?? 0,
    idleCash: roundOrNull(m.idleCash, 2) ?? 0,
    utilizationPct: m.allocated > 0 ? roundOrNull((m.activeDeployed / m.allocated) * 100, 1) : null,
    netPnl: roundOrNull(m.netPnl, 2),
    returnOnAllocatedPct: m.allocated > 0 && m.netPnl !== null ? roundOrNull((m.netPnl / m.allocated) * 100, 2) : null,
    feeDragPct: roundOrNull(m.feeDragPct, 2),
  }));

  // Regime Complementarity Matrix (Alphas + Portfolio across Uptrend / Range / Downtrend / Low Vol / High Vol)
  const regCols = [
    { key: "uptrend", label: "Uptrend", pred: (r: MarketRegimeBar) => r.trend === "uptrend" },
    { key: "range", label: "Range", pred: (r: MarketRegimeBar) => r.trend === "range" },
    { key: "downtrend", label: "Downtrend", pred: (r: MarketRegimeBar) => r.trend === "downtrend" },
    { key: "low_vol", label: "Low Vol", pred: (r: MarketRegimeBar) => r.vol === "low_vol" },
    { key: "high_vol", label: "High Vol", pred: (r: MarketRegimeBar) => r.vol === "high_vol" },
  ];
  const scoreRegimeCells = (rows: ReadonlyArray<{ tsMs: number; ret: number }>) =>
    regCols.map((col) => {
      const rets: number[] = [];
      for (const r of rows) {
        const reg = market.byHourMs.get(r.tsMs);
        if (reg && col.pred(reg)) rets.push(r.ret);
      }
      if (rets.length === 0) return { key: col.key, cumReturnPct: null, sharpe: null, periods: 0 };
      let cum = 1;
      for (const x of rets) cum *= 1 + x;
      const sd = sampleStdev(rets);
      const sharpe = rets.length >= 5 && sd > 1e-12 ? (mean(rets) / sd) * Math.sqrt(24 * 365) : null;
      return {
        key: col.key,
        cumReturnPct: roundOrNull((cum - 1) * 100, 2),
        sharpe: roundOrNull(sharpe, 2),
        periods: rets.length,
      };
    });

  const regimeComplementarity = {
    columns: regCols.map((c) => ({ key: c.key, label: c.label })),
    rows: [
      ...prepared.map((m) => ({
        id: m.alphaId,
        label: m.label,
        isPortfolio: false,
        cells: scoreRegimeCells(m.steps.map((s) => ({ tsMs: s.hourMs, ret: s.ret }))),
      })),
      {
        id: "__portfolio__",
        label: "Portfolio",
        isPortfolio: true,
        cells: scoreRegimeCells(portfolioSeries.map((p) => ({ tsMs: p.tsMs, ret: p.ret }))),
      },
    ],
  };

  return {
    kpis: {
      memberCount: prepared.length,
      activeMemberCount: prepared.filter((m) => m.steps.length >= 2).length,
      diversificationRatio: roundOrNull(diversificationRatio, 3),
      effectiveN: roundOrNull(effectiveN, 2),
      riskEffectiveN: roundOrNull(riskEffectiveN, 2),
      avgPairwiseSpearman: pairwiseSpearmans.length > 0 ? roundOrNull(mean(pairwiseSpearmans), 3) : null,
      avgPairwisePearson: pairwisePearsons.length > 0 ? roundOrNull(mean(pairwisePearsons), 3) : null,
      portfolioCvar95Pct: portMoments.cvar95Bps !== null ? roundOrNull(portMoments.cvar95Bps / 100, 3) : null,
      portfolioVar95Pct: portMoments.var95Bps !== null ? roundOrNull(portMoments.var95Bps / 100, 3) : null,
      portfolioBetaBtc: roundOrNull(betaCoeff(portBtcA, portBtcB), 3),
      portfolioCorrBtc: roundOrNull(pearson(portBtcA, portBtcB), 3),
      portfolioCorrEth: roundOrNull(pearson(portEthA, portEthE), 3),
      activeCapitalUtilizationPct: totalAllocated > 0 ? roundOrNull((totalActive / totalAllocated) * 100, 1) : null,
      totalAllocated: roundOrNull(totalAllocated, 2) ?? 0,
      totalNetPnl: roundOrNull(totalNetPnl, 2),
      returnOnAllocatedPct: totalAllocated > 0 && totalNetPnl !== null ? roundOrNull((totalNetPnl / totalAllocated) * 100, 2) : null,
    },
    correlationMatrix: {
      rows: prepared.map((m) => ({ alphaId: m.alphaId, label: m.label })),
      cols,
      pearson: pearsonMat,
      spearman: spearmanMat,
      downsideTail: tailMat,
      overlapCounts,
      highCorrPairs,
    },
    allocationsVsRisk,
    leaveOneOut,
    rollingSeries: downsample(rollingFull, 150),
    underwater: downsample(portfolioSeries, 180).map((u) => ({ tsMs: u.tsMs, drawdownPct: roundOrNull(u.ddPct, 3) ?? 0 })),
    drawdownEpisodes,
    coOccurrence,
    capitalEfficiency,
    regimeComplementarity,
  };
}
