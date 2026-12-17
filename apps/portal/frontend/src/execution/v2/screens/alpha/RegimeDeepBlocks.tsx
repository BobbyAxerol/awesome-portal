import { useState, type MouseEvent } from "react";
import type { AlphaRegimeDeep, MarketTrendState, MarketVolState } from "../../readers/observedAnalytics";
import { areaPath, fmtMoney, fmtNum, fmtShortTs, fmtSigned, minMax, polylinePath, toneForReturn } from "./deepFormat";
import "../../css/deepAnalysis.css";

const TRENDS: readonly { key: MarketTrendState; label: string; short: string; tone: "bad" | "neutral" | "good" }[] = [
  { key: "downtrend", label: "Downtrend", short: "Downtrend", tone: "bad" },
  { key: "range", label: "Range", short: "Range", tone: "neutral" },
  { key: "uptrend", label: "Uptrend", short: "Uptrend", tone: "good" },
];

const VOLS: readonly { key: MarketVolState; label: string; short: string; tone: "applied" | "neutral" | "warn" }[] = [
  { key: "low_vol", label: "Low Vol", short: "Low Vol", tone: "applied" },
  { key: "mid_vol", label: "Mid Vol", short: "Mid Vol", tone: "neutral" },
  { key: "high_vol", label: "High Vol", short: "High Vol", tone: "warn" },
];

const ZOOM_PRESETS = [
  { key: "24H", label: "24H", ms: 24 * 3_600_000 },
  { key: "3D", label: "3D", ms: 72 * 3_600_000 },
  { key: "7D", label: "7D", ms: 168 * 3_600_000 },
  { key: "14D", label: "14D", ms: 336 * 3_600_000 },
  { key: "ALL", label: "ALL", ms: Infinity },
] as const;

type TimelinePt = AlphaRegimeDeep["regimeTimeline"][number];

interface AggCandleBar {
  readonly tsMs: number;
  readonly endTsMs: number;
  readonly equity: number;
  readonly cumReturnPct: number;
  readonly drawdownPct: number;
  readonly trend: MarketTrendState;
  readonly vol: MarketVolState;
  readonly btcCumReturnPct: number | null;
  readonly btcOpen: number | null;
  readonly btcHigh: number | null;
  readonly btcLow: number | null;
  readonly btcClose: number | null;
  readonly signedEr: number | null;
  readonly realizedVolAnnPct: number | null;
  readonly volPriorRank: number | null;
  readonly efficiencyClass: string | null;
}

function aggregateTimelineBars(slice: readonly TimelinePt[], maxCandles = 84): {
  bars: AggCandleBar[];
  bucketHours: number;
  hasOhlc: boolean;
} {
  if (slice.length === 0) return { bars: [], bucketHours: 1, hasOhlc: false };
  const hasOhlc = slice.every(
    (p) =>
      typeof p.btcOpen === "number" &&
      typeof p.btcHigh === "number" &&
      typeof p.btcLow === "number" &&
      typeof p.btcClose === "number",
  );
  const step = Math.max(1, Math.ceil(slice.length / maxCandles));
  const bars: AggCandleBar[] = [];

  for (let i = 0; i < slice.length; i += step) {
    const chunk = slice.slice(i, Math.min(slice.length, i + step));
    const first = chunk[0]!;
    const last = chunk[chunk.length - 1]!;
    let hi: number | null = null;
    let lo: number | null = null;
    if (hasOhlc) {
      hi = chunk[0]!.btcHigh!;
      lo = chunk[0]!.btcLow!;
      for (const c of chunk) {
        if (c.btcHigh! > hi) hi = c.btcHigh!;
        if (c.btcLow! < lo) lo = c.btcLow!;
      }
    }
    bars.push({
      tsMs: first.tsMs,
      endTsMs: last.tsMs,
      equity: last.equity,
      cumReturnPct: last.cumReturnPct,
      drawdownPct: last.drawdownPct,
      trend: last.trend,
      vol: last.vol,
      btcCumReturnPct: last.btcCumReturnPct,
      btcOpen: hasOhlc ? first.btcOpen! : null,
      btcHigh: hi,
      btcLow: lo,
      btcClose: hasOhlc ? last.btcClose! : null,
      signedEr: typeof last.signedEr === "number" ? last.signedEr : null,
      realizedVolAnnPct: typeof last.realizedVolAnnPct === "number" ? last.realizedVolAnnPct : null,
      volPriorRank: typeof last.volPriorRank === "number" ? last.volPriorRank : null,
      efficiencyClass: last.efficiencyClass ?? null,
    });
  }
  const avgSpanHours =
    bars.length >= 2
      ? Math.max(1, Math.round((bars[bars.length - 1]!.tsMs - bars[0]!.tsMs) / Math.max(1, bars.length - 1) / 3_600_000))
      : step;
  return { bars, bucketHours: Math.max(step, avgSpanHours), hasOhlc };
}

function fmtPrice(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "Not published";
  return `$${val.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function LiveMarketRegimeBanner({ regimeDeep }: { regimeDeep: AlphaRegimeDeep }) {
  const m = regimeDeep.currentMarketState;
  const v = regimeDeep.currentFitVerdict;
  if (!m) return null;

  const regimeTone = m.trend === "uptrend" ? "good" : m.trend === "downtrend" ? "bad" : "accent";
  const verdictTone =
    v?.state === "FAVORABLE"
      ? "good"
      : v?.state === "UNFAVORABLE"
        ? "bad"
        : v?.state === "LOW_SUPPORT"
          ? "warn"
          : "accent";
  const effTag = m.efficiencyClass ? ` (${m.efficiencyClass.replace("_", " ").toLowerCase()})` : "";
  const pctTag = m.volPriorRank != null ? ` · P${Math.round(m.volPriorRank * 100)}` : "";

  return (
    <div className="exec-da-header" aria-label="Live market regime benchmark">
      <div className="exec-da-header-meta">
        <span className="exec-da-live-dot" aria-hidden="true" />
        <span className="exec-blk-kpi-label">Live Market Benchmark · {m.benchmark}</span>
        <span className="exec-da-badge" data-tone={regimeTone}>{m.trendLabel} · {m.volLabel}</span>
        <span>BTC {fmtPrice(m.btcPrice)} ({fmtSigned(m.btcChange24hPct, 2, "%")} 24h)</span>
        <span>ER {fmtSigned(m.signedEr, 2)}{effTag} · Vol {fmtNum(m.realizedVolAnnPct, 1, "%")}{pctTag}</span>
      </div>
      {v ? (
        <span className="exec-da-badge" data-tone={verdictTone}>
          {v.headline}
        </span>
      ) : null}
    </div>
  );
}

export function RegimeDeepBlocks({ regimeDeep }: { regimeDeep: AlphaRegimeDeep }) {
  const [bandMode, setBandMode] = useState<"trend" | "vol">("trend");
  const [trendFilter, setTrendFilter] = useState<MarketTrendState | null>(null);
  const [volFilter, setVolFilter] = useState<MarketVolState | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverCellKey, setHoverCellKey] = useState<string | null>(null);
  const [hoverSliceKey, setHoverSliceKey] = useState<string | null>(null);

  const tl = regimeDeep.regimeTimeline;
  const maxIdx = Math.max(0, tl.length - 1);
  const [rangeIdx, setRangeIdx] = useState<[number, number] | null>(null);
  const [activePreset, setActivePreset] = useState<string>("ALL");

  const startIdx = rangeIdx ? Math.max(0, Math.min(rangeIdx[0], maxIdx)) : 0;
  const endIdx = rangeIdx ? Math.max(startIdx, Math.min(rangeIdx[1], maxIdx)) : maxIdx;
  const visibleSlice = tl.slice(startIdx, endIdx + 1);
  const { bars, bucketHours, hasOhlc } = aggregateTimelineBars(visibleSlice, 84);

  const cellsByKey = new Map(regimeDeep.heatmapCells.map((c) => [c.key, c]));
  const maxSliceAbs = Math.max(
    0.05,
    ...regimeDeep.conditionalByRegime.map((c) => Math.abs(c.cumReturnPct ?? 0)),
  );

  const applyPreset = (key: string, ms: number) => {
    setActivePreset(key);
    setHoverIdx(null);
    if (!Number.isFinite(ms) || tl.length <= 2) {
      setRangeIdx(null);
      return;
    }
    const lastTs = tl[tl.length - 1]!.tsMs;
    const cutoff = lastTs - ms;
    const idx = tl.findIndex((p) => p.tsMs >= cutoff);
    const s = idx >= 0 ? Math.min(idx, Math.max(0, tl.length - 4)) : 0;
    setRangeIdx([s, maxIdx]);
  };

  const hasFilter = trendFilter !== null || volFilter !== null;
  const matchesFilter = (t: MarketTrendState, v: MarketVolState) =>
    (trendFilter === null || t === trendFilter) && (volFilter === null || v === volFilter);

  const toggleHeatmapFilter = (t: MarketTrendState, v: MarketVolState) => {
    if (trendFilter === t && volFilter === v) {
      setTrendFilter(null);
      setVolFilter(null);
    } else {
      setTrendFilter(t);
      setVolFilter(v);
    }
  };

  // Synchronized Dual-Pane SVG Geometry (W=760, H=370)
  // Pane 1 (Upper): BTC-USDT-SWAP OHLC Candles (or BTC Cum Return fallback) y: 18..184
  // Ribbon (Middle): Confirmed Regime Timeline Strip y: 192..204
  // Pane 2 (Lower): Cumulative Alpha Return % y: 220..338
  const W = 760;
  const H = 370;
  const PAD = { l: 58, r: 18, t: 18, b: 30 };
  const plotW = W - PAD.l - PAD.r;
  const TOP_Y1 = PAD.t;
  const TOP_Y2 = 184;
  const topH = TOP_Y2 - TOP_Y1;
  const RIBBON_Y = 192;
  const RIBBON_H = 12;
  const BOT_Y1 = 220;
  const BOT_Y2 = H - PAD.b;
  const botH = BOT_Y2 - BOT_Y1;

  const nBars = bars.length;
  const slotW = nBars > 0 ? plotW / nBars : plotW;
  const candleBodyW = Math.max(2.5, Math.min(11, slotW * 0.64));
  const xCenter = (i: number) => PAD.l + (i + 0.5) * slotW;
  const xSlotLeft = (i: number) => PAD.l + i * slotW;

  const [btcLo, btcHi] = hasOhlc
    ? minMax(
        bars.flatMap((b) => [b.btcLow!, b.btcHigh!]),
        0,
        100_000,
      )
    : minMax([...bars.map((b) => b.btcCumReturnPct ?? 0), 0], -5, 5);
  const btcPad = (btcHi - btcLo) * 0.08 || 1;
  const btcMin = btcLo - btcPad;
  const btcMax = btcHi + btcPad;
  const yBtc = (v: number) => TOP_Y1 + (1 - (v - btcMin) / Math.max(1e-9, btcMax - btcMin)) * topH;

  const cumVals = bars.map((b) => b.cumReturnPct);
  const [alphaLoRaw, alphaHiRaw] = minMax([...cumVals, 0], -0.5, 0.5);
  const alphaPad = (alphaHiRaw - alphaLoRaw) * 0.12 || 0.1;
  const alphaMin = alphaLoRaw - alphaPad;
  const alphaMax = alphaHiRaw + alphaPad;
  const yAlpha = (v: number) => BOT_Y1 + (1 - (v - alphaMin) / Math.max(1e-9, alphaMax - alphaMin)) * botH;
  const zeroAlphaY = Math.min(BOT_Y2, Math.max(BOT_Y1, yAlpha(0)));

  const alphaPts = bars.map((b, i) => ({ x: xCenter(i), y: yAlpha(b.cumReturnPct) }));
  const alphaLineD = polylinePath(alphaPts);
  const alphaFillD = areaPath(alphaPts, zeroAlphaY);
  const btcFallbackPts = !hasOhlc
    ? bars.map((b, i) => ({ x: xCenter(i), y: yBtc(b.btcCumReturnPct ?? 0) }))
    : [];

  const inspectedIdx = hoverIdx !== null && bars[hoverIdx] ? hoverIdx : Math.max(0, bars.length - 1);
  const inspectedBar = bars[inspectedIdx] ?? null;

  const handleMouseMove = (event: MouseEvent<SVGRectElement>) => {
    if (nBars <= 0) return;
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((event.clientX - rect.left) / rect.width) * W;
    const idx = Math.floor((relX - PAD.l) / Math.max(1e-6, slotW));
    setHoverIdx(Math.max(0, Math.min(nBars - 1, idx)));
  };

  const hoveredCell = hoverCellKey ? cellsByKey.get(hoverCellKey) ?? null : null;
  const hoveredSlice = hoverSliceKey
    ? regimeDeep.conditionalByRegime.find((c) => c.key === hoverSliceKey) ?? null
    : null;
  const totalSpanHours =
    tl.length >= 2 ? Math.max(1, Math.round((tl[tl.length - 1]!.tsMs - tl[0]!.tsMs) / 3_600_000)) : tl.length;

  return (
    <div className="exec-da-stack" data-testid="regime-deep-blocks">
      {/* 1. Interactive 3x3 QuantBT RI Market Trend x Prior-Percentile Vol Matrix */}
      <article className="exec-da-panel">
        <div className="exec-da-panelhead">
          <div>
            <h3 className="exec-da-paneltitle">Market Trend × Volatility Heatmap ({regimeDeep.benchmark})</h3>
            <span className="exec-da-panelnote">
              {regimeDeep.alignedHours} aligned hours · QuantBT RI Trend (ER) × Causal Prior-Percentile Vol (2-bar confirmed) · Click any cell to isolate on chart
            </span>
          </div>
          {hasFilter ? (
            <button
              type="button"
              className="exec-da-pill"
              aria-pressed="true"
              onClick={() => {
                setTrendFilter(null);
                setVolFilter(null);
              }}
            >
              Filter: {trendFilter ?? "All"} × {volFilter ? volFilter.replace("_", " ") : "All"} · Clear
            </button>
          ) : null}
        </div>
        {regimeDeep.alignedHours < 6 ? (
          <p className="exec-da-empty">
            Insufficient market-aligned hourly snapshots ({regimeDeep.alignedHours}h) to populate the 3×3 matrix.
          </p>
        ) : (
          <>
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Alpha performance by market trend and volatility matrix">
                <thead>
                  <tr>
                    <th>Trend \ Volatility</th>
                    {VOLS.map((v) => <th key={v.key}>{v.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {TRENDS.map((tr) => (
                    <tr key={tr.key}>
                      <th>{tr.label}</th>
                      {VOLS.map((vl) => {
                        const c = cellsByKey.get(`${tr.key}__${vl.key}`);
                        const isSelected = trendFilter === tr.key && volFilter === vl.key;
                        if (!c || c.periods === 0) {
                          return (
                            <td
                              key={vl.key}
                              className="exec-da-cell exec-da-cell-interactive"
                              data-current={c?.isCurrentMarket ? "true" : undefined}
                              data-selected={isSelected ? "true" : undefined}
                              onClick={() => toggleHeatmapFilter(tr.key, vl.key)}
                              onMouseEnter={() => setHoverCellKey(`${tr.key}__${vl.key}`)}
                              onMouseLeave={() => setHoverCellKey(null)}
                            >
                              <span className="exec-da-cell-main">No data</span>
                              <span className="exec-da-cell-sub">0h observed</span>
                            </td>
                          );
                        }
                        const tone = c.support === "LOW_SUPPORT" ? "warn" : toneForReturn(c.cumReturnPct);
                        return (
                          <td
                            key={vl.key}
                            className="exec-da-cell exec-da-cell-interactive"
                            data-tone={tone}
                            data-current={c.isCurrentMarket ? "true" : undefined}
                            data-selected={isSelected ? "true" : undefined}
                            onClick={() => toggleHeatmapFilter(tr.key, vl.key)}
                            onMouseEnter={() => setHoverCellKey(c.key)}
                            onMouseLeave={() => setHoverCellKey(null)}
                          >
                            <span className="exec-da-cell-main">
                              {fmtSigned(c.cumReturnPct, 2, "%")}
                              {c.isCurrentMarket ? " · LIVE" : ""}
                            </span>
                            <span className="exec-da-cell-sub">
                              {c.periods}h ({c.sharePct.toFixed(0)}%) · WR {fmtNum(c.winRatePct, 0, "%")} · SR {fmtNum(c.sharpe, 2)}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hoveredCell ? (
              <div className="exec-da-hud">
                <span><strong>{hoveredCell.trendLabel} × {hoveredCell.volLabel}</strong></span>
                <span>Hours: {hoveredCell.periods}h ({hoveredCell.sharePct.toFixed(1)}%)</span>
                <span>Net PnL: {fmtMoney(hoveredCell.netPnl, "", true)}</span>
                <span>Mean Step: {fmtSigned(hoveredCell.meanReturnBps, 2, " bps/h")}</span>
                <span>Sharpe: {fmtNum(hoveredCell.sharpe, 2)}</span>
                <span>CVaR 95%: {fmtSigned(hoveredCell.cvar95Bps, 1, " bps")}</span>
                <span>Max DD: {fmtNum(hoveredCell.maxDrawdownPct, 2, "%")}</span>
              </div>
            ) : null}
          </>
        )}
      </article>

      {/* 2. Synchronized BTC Candlestick + Regime Ribbon + Elastic Zoom Cumulative Alpha Return */}
      <article className="exec-da-panel">
        <div className="exec-da-panelhead">
          <div>
            <h3 className="exec-da-paneltitle">
              BTC Candlestick Market Regimes &amp; Cumulative Alpha Return
            </h3>
            <span className="exec-da-panelnote">
              {hasOhlc ? `${bucketHours}H BTC-USDT-SWAP OHLC` : "BTC Benchmark"} + Confirmed Regime Ribbon + Alpha Cumulative Return ({bars.length} bars shown of {tl.length})
            </span>
          </div>
          <div className="exec-da-seg" role="group" aria-label="Regime band layer">
            <button type="button" className="exec-da-segbtn" aria-pressed={bandMode === "trend"} onClick={() => setBandMode("trend")}>Trend Regimes</button>
            <button type="button" className="exec-da-segbtn" aria-pressed={bandMode === "vol"} onClick={() => setBandMode("vol")}>Volatility Regimes</button>
          </div>
        </div>

        {/* Interactive Zoom Presets + Regime Filter Pills */}
        <div className="exec-da-zoombar">
          <div className="exec-da-seg" role="group" aria-label="Time zoom preset">
            {ZOOM_PRESETS.filter((p) => p.key === "ALL" || p.ms <= totalSpanHours * 3_600_000 * 1.15).map((p) => (
              <button
                key={p.key}
                type="button"
                className="exec-da-segbtn"
                aria-pressed={activePreset === p.key}
                onClick={() => applyPreset(p.key, p.ms)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="exec-da-pills" role="group" aria-label="Highlight regime">
            {bandMode === "trend" ? (
              <>
                <button type="button" className="exec-da-pill" aria-pressed={trendFilter === null} onClick={() => setTrendFilter(null)}>All Trends</button>
                {TRENDS.map((tr) => (
                  <button
                    key={tr.key}
                    type="button"
                    className="exec-da-pill"
                    data-tone={tr.tone === "neutral" ? undefined : tr.tone}
                    aria-pressed={trendFilter === tr.key}
                    onClick={() => setTrendFilter(trendFilter === tr.key ? null : tr.key)}
                  >
                    {tr.short}
                  </button>
                ))}
              </>
            ) : (
              <>
                <button type="button" className="exec-da-pill" aria-pressed={volFilter === null} onClick={() => setVolFilter(null)}>All Vol</button>
                {VOLS.map((vl) => (
                  <button
                    key={vl.key}
                    type="button"
                    className="exec-da-pill"
                    data-tone={vl.tone === "neutral" ? undefined : vl.tone}
                    aria-pressed={volFilter === vl.key}
                    onClick={() => setVolFilter(volFilter === vl.key ? null : vl.key)}
                  >
                    {vl.short}
                  </button>
                ))}
              </>
            )}
          </div>
        </div>

        {bars.length < 3 ? (
          <p className="exec-da-empty">At least 3 hourly aligned points are needed to plot the regime candle &amp; return overlay.</p>
        ) : (
          <div className="exec-da-chartwrap">
            <svg
              className="exec-da-svg"
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label="Synchronized BTC candlestick chart, market regime ribbon, and alpha cumulative return"
            >
              {/* Vivid Full-Height Regime Shading per Bar */}
              {bars.map((b, i) => {
                const matched = matchesFilter(b.trend, b.vol);
                const regVal = bandMode === "trend" ? b.trend : b.vol;
                return (
                  <rect
                    key={`bg-${b.tsMs}`}
                    className="exec-da-band-vivid"
                    data-regime={regVal}
                    data-dim={hasFilter && !matched ? "true" : undefined}
                    data-focus={hasFilter && matched ? "true" : undefined}
                    x={xSlotLeft(i)}
                    y={TOP_Y1}
                    width={Math.max(1, slotW)}
                    height={BOT_Y2 - TOP_Y1}
                  />
                );
              })}

              {/* Upper Pane Gridlines & Y-Axis Ticks (BTC) */}
              <line className="exec-da-gridline" x1={PAD.l} y1={TOP_Y1} x2={W - PAD.r} y2={TOP_Y1} />
              <line className="exec-da-gridline" x1={PAD.l} y1={(TOP_Y1 + TOP_Y2) / 2} x2={W - PAD.r} y2={(TOP_Y1 + TOP_Y2) / 2} />
              <line className="exec-da-gridline" x1={PAD.l} y1={TOP_Y2} x2={W - PAD.r} y2={TOP_Y2} />
              <text className="exec-da-axis" x={PAD.l + 4} y={TOP_Y1 + 11} textAnchor="start">
                {hasOhlc ? `BTC-USDT-SWAP (${bucketHours}H)` : "BTC Cum Return"}
              </text>
              <text className="exec-da-axis" x={PAD.l - 6} y={TOP_Y1 + 5} textAnchor="end">
                {hasOhlc ? fmtPrice(btcMax) : fmtSigned(btcMax, 1, "%")}
              </text>
              <text className="exec-da-axis" x={PAD.l - 6} y={(TOP_Y1 + TOP_Y2) / 2 + 4} textAnchor="end">
                {hasOhlc ? fmtPrice((btcMin + btcMax) / 2) : fmtSigned((btcMin + btcMax) / 2, 1, "%")}
              </text>
              <text className="exec-da-axis" x={PAD.l - 6} y={TOP_Y2} textAnchor="end">
                {hasOhlc ? fmtPrice(btcMin) : fmtSigned(btcMin, 1, "%")}
              </text>

              {/* BTC Candlesticks (or line fallback for unit fixtures without OHLC) */}
              {hasOhlc
                ? bars.map((b, i) => {
                    const up = b.btcClose! >= b.btcOpen!;
                    const matched = matchesFilter(b.trend, b.vol);
                    const dim = hasFilter && !matched;
                    const cx = xCenter(i);
                    const yHigh = yBtc(b.btcHigh!);
                    const yLow = yBtc(b.btcLow!);
                    const yBodyTop = yBtc(Math.max(b.btcOpen!, b.btcClose!));
                    const yBodyBot = yBtc(Math.min(b.btcOpen!, b.btcClose!));
                    const bodyH = Math.max(1.5, yBodyBot - yBodyTop);
                    const isHovered = hoverIdx === i;
                    const cls = [
                      up ? "exec-da-candle-up" : "exec-da-candle-down",
                      dim ? "exec-da-candle-dim" : "",
                      isHovered ? "exec-da-candle-active" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <g key={`c-${b.tsMs}`}>
                        <line className={cls} x1={cx} y1={yHigh} x2={cx} y2={yLow} />
                        <rect
                          className={cls}
                          x={cx - candleBodyW / 2}
                          y={yBodyTop}
                          width={candleBodyW}
                          height={bodyH}
                        />
                      </g>
                    );
                  })
                : btcFallbackPts.length >= 2 ? (
                    <path className="exec-da-line-secondary" d={polylinePath(btcFallbackPts)} />
                  ) : null}

              {/* Middle Confirmed Regime Timeline Ribbon */}
              <text className="exec-da-axis" x={PAD.l - 6} y={RIBBON_Y + 9} textAnchor="end">
                {bandMode === "trend" ? "Trend" : "Vol"}
              </text>
              {bars.map((b, i) => {
                const matched = matchesFilter(b.trend, b.vol);
                return (
                  <rect
                    key={`rb-${b.tsMs}`}
                    className="exec-da-ribbon-seg"
                    data-regime={bandMode === "trend" ? b.trend : b.vol}
                    data-dim={hasFilter && !matched ? "true" : undefined}
                    x={xSlotLeft(i)}
                    y={RIBBON_Y}
                    width={Math.max(1, slotW)}
                    height={RIBBON_H}
                  />
                );
              })}

              {/* Lower Pane: Cumulative Alpha Return */}
              <line className="exec-da-gridline" x1={PAD.l} y1={BOT_Y1} x2={W - PAD.r} y2={BOT_Y1} />
              <line className="exec-da-zeroline" x1={PAD.l} y1={zeroAlphaY} x2={W - PAD.r} y2={zeroAlphaY} />
              <line className="exec-da-gridline" x1={PAD.l} y1={BOT_Y2} x2={W - PAD.r} y2={BOT_Y2} />
              <text className="exec-da-axis" x={PAD.l + 4} y={BOT_Y1 + 11} textAnchor="start">
                Alpha Cumulative Return
              </text>
              <text className="exec-da-axis" x={PAD.l - 6} y={BOT_Y1 + 5} textAnchor="end">{fmtSigned(alphaMax, 2, "%")}</text>
              <text className="exec-da-axis" x={PAD.l - 6} y={zeroAlphaY + 4} textAnchor="end">0%</text>
              <text className="exec-da-axis" x={PAD.l - 6} y={BOT_Y2} textAnchor="end">{fmtSigned(alphaMin, 2, "%")}</text>
              <text className="exec-da-axis" x={PAD.l} y={H - 8} textAnchor="start">{fmtShortTs(bars[0]!.tsMs)}</text>
              <text className="exec-da-axis" x={PAD.l + plotW / 2} y={H - 8} textAnchor="middle">
                {fmtShortTs(bars[Math.floor(bars.length / 2)]!.tsMs)}
              </text>
              <text className="exec-da-axis" x={W - PAD.r} y={H - 8} textAnchor="end">{fmtShortTs(bars[bars.length - 1]!.endTsMs)}</text>

              {alphaFillD ? (
                <path
                  className={
                    (bars[bars.length - 1]?.cumReturnPct ?? 0) >= 0 ? "exec-da-area-pos" : "exec-da-area-neg"
                  }
                  d={alphaFillD}
                />
              ) : null}
              {alphaLineD ? <path className="exec-da-line-primary" d={alphaLineD} /> : null}

              {/* Synchronized Dual-Pane Hover Crosshair */}
              {hoverIdx !== null && bars[hoverIdx] ? (
                <>
                  <line
                    className="exec-da-crosshair"
                    x1={xCenter(hoverIdx)}
                    y1={TOP_Y1}
                    x2={xCenter(hoverIdx)}
                    y2={BOT_Y2}
                  />
                  <circle
                    cx={xCenter(hoverIdx)}
                    cy={yAlpha(bars[hoverIdx]!.cumReturnPct)}
                    r={4.5}
                    className="exec-da-dot-neutral"
                  />
                </>
              ) : null}

              {/* Unified Plot Hover Surface */}
              <rect
                className="exec-da-hit"
                x={PAD.l}
                y={TOP_Y1}
                width={plotW}
                height={BOT_Y2 - TOP_Y1}
                onMouseMove={handleMouseMove}
                onMouseLeave={() => setHoverIdx(null)}
              />
            </svg>

            {/* Elastic Dual-Range Scrubber (adjusts start/end across growing history) */}
            {tl.length >= 6 ? (
              <div className="exec-da-brush" aria-label="Elastic history range scrubber">
                <label className="exec-da-brush-ctrl">
                  <span>From {fmtShortTs(tl[startIdx]!.tsMs)}</span>
                  <input
                    type="range"
                    className="exec-da-brush-range"
                    aria-label="Zoom start index"
                    min={0}
                    max={Math.max(0, endIdx - 3)}
                    value={startIdx}
                    onChange={(e) => {
                      const nextStart = Number(e.target.value);
                      setActivePreset("CUSTOM");
                      setHoverIdx(null);
                      setRangeIdx([nextStart, Math.max(nextStart + Math.min(3, maxIdx), endIdx)]);
                    }}
                  />
                </label>
                <label className="exec-da-brush-ctrl">
                  <span>To {fmtShortTs(tl[endIdx]!.tsMs)}</span>
                  <input
                    type="range"
                    className="exec-da-brush-range"
                    aria-label="Zoom end index"
                    min={Math.min(maxIdx, startIdx + 3)}
                    max={maxIdx}
                    value={endIdx}
                    onChange={(e) => {
                      const nextEnd = Number(e.target.value);
                      setActivePreset("CUSTOM");
                      setHoverIdx(null);
                      setRangeIdx([Math.min(startIdx, Math.max(0, nextEnd - 3)), nextEnd]);
                    }}
                  />
                </label>
                {rangeIdx !== null ? (
                  <button type="button" className="exec-da-pill" onClick={() => applyPreset("ALL", Infinity)}>
                    Reset Zoom
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Live Dual-Pane Synced HUD Inspector */}
            {inspectedBar ? (
              <div className="exec-da-hud" role="status" aria-label="Inspected market regime bar">
                <span>
                  <strong>{hoverIdx !== null ? "Hover" : "Latest"}</strong> · {fmtShortTs(inspectedBar.tsMs)}
                </span>
                {inspectedBar.btcClose !== null ? (
                  <span>
                    BTC O {fmtPrice(inspectedBar.btcOpen)} · H {fmtPrice(inspectedBar.btcHigh)} · L {fmtPrice(inspectedBar.btcLow)} · C {fmtPrice(inspectedBar.btcClose)}
                  </span>
                ) : (
                  <span>BTC Move {fmtSigned(inspectedBar.btcCumReturnPct, 2, "%")}</span>
                )}
                <span>
                  Regime: <strong>{inspectedBar.trend}</strong> / <strong>{inspectedBar.vol}</strong>
                  {inspectedBar.signedEr !== null ? ` (ER ${fmtSigned(inspectedBar.signedEr, 2)})` : ""}
                  {inspectedBar.realizedVolAnnPct !== null ? ` · Vol ${inspectedBar.realizedVolAnnPct.toFixed(1)}%` : ""}
                  {inspectedBar.volPriorRank !== null ? ` (P${Math.round(inspectedBar.volPriorRank * 100)})` : ""}
                </span>
                <span>
                  Alpha Return: <strong>{fmtSigned(inspectedBar.cumReturnPct, 2, "%")}</strong> · DD {fmtNum(inspectedBar.drawdownPct, 2, "%")}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </article>

      {/* 3 & 4. Interactive Conditional Return & Risk by Regime + Transitions */}
      <div className="exec-da-grid-2">
        <article className="exec-da-panel">
          <div className="exec-da-panelhead">
            <h3 className="exec-da-paneltitle">Conditional Return &amp; Risk by Regime</h3>
            <span className="exec-da-panelnote">Cumulative return, mean step (bps), Sharpe &amp; CVaR 95%</span>
          </div>
          <div className="exec-da-bars">
            {regimeDeep.conditionalByRegime.map((row) => {
              const ret = row.cumReturnPct ?? 0;
              const widthPct = row.periods > 0 ? Math.min(100, Math.max(4, (Math.abs(ret) / maxSliceAbs) * 100)) : 0;
              const tone = ret > 0 ? "good" : ret < 0 ? "bad" : "neutral";
              return (
                <div
                  key={row.key}
                  className="exec-da-barrow"
                  onMouseEnter={() => setHoverSliceKey(row.key)}
                  onMouseLeave={() => setHoverSliceKey(null)}
                >
                  <span className="exec-da-barlabel" title={`${row.periods}h · CVaR95 ${fmtNum(row.cvar95Bps, 1, " bps")}`}>
                    {row.label} ({row.periods}h)
                  </span>
                  <div className="exec-da-bartrack">
                    <div className="exec-da-barfill" data-tone={tone} style={{ width: `${widthPct.toFixed(1)}%` }} />
                  </div>
                  <span className="exec-da-barval">
                    {fmtSigned(row.cumReturnPct, 2, "%")}
                  </span>
                </div>
              );
            })}
          </div>
          {hoveredSlice ? (
            <div className="exec-da-hud">
              <span><strong>{hoveredSlice.label}</strong> ({hoveredSlice.periods}h · {hoveredSlice.sharePct.toFixed(1)}%)</span>
              <span>Mean: {fmtSigned(hoveredSlice.meanReturnBps, 2, " bps/h")}</span>
              <span>Win Rate: {fmtNum(hoveredSlice.winRatePct, 1, "%")}</span>
              <span>Sharpe: {fmtNum(hoveredSlice.sharpe, 2)}</span>
              <span>CVaR 95%: {fmtSigned(hoveredSlice.cvar95Bps, 1, " bps")}</span>
              <span>Max DD: {fmtNum(hoveredSlice.maxDrawdownPct, 2, "%")}</span>
            </div>
          ) : null}
        </article>

        <article className="exec-da-panel">
          <div className="exec-da-panelhead">
            <h3 className="exec-da-paneltitle">Regime Transition Response (6h Post-Shift)</h3>
            <span className="exec-da-panelnote">Behavior when BTC switches volatility or trend state</span>
          </div>
          <div className="exec-da-tablewrap">
            <table className="exec-da-matrix" aria-label="Regime transition scorecard">
              <thead>
                <tr>
                  <th>Transition</th>
                  <th>Shifts</th>
                  <th>Avg 6h (bps)</th>
                  <th>Hit Rate</th>
                  <th>Best 6h</th>
                  <th>Worst 6h</th>
                </tr>
              </thead>
              <tbody>
                {regimeDeep.transitions.map((tr) => (
                  <tr key={tr.key}>
                    <td>{tr.label}</td>
                    <td>{tr.count}</td>
                    <td>{tr.avgReturnBps !== null ? fmtSigned(tr.avgReturnBps, 1, " bps") : "No shifts"}</td>
                    <td>{tr.hitRatePct !== null ? fmtNum(tr.hitRatePct, 0, "%") : "N/A"}</td>
                    <td>{tr.bestBps !== null ? fmtSigned(tr.bestBps, 1, " bps") : "N/A"}</td>
                    <td>{tr.worstBps !== null ? fmtSigned(tr.worstBps, 1, " bps") : "N/A"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </div>
    </div>
  );
}
