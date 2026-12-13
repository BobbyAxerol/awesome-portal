import { useState, type MouseEvent } from "react";
import { SectionPanel } from "../../blocks";
import { PanelState } from "../../../components/states";
import type { ObservedAlphaItem, ObservedAlphaDeep } from "../../readers/observedAnalytics";
import type { ObservedAsync } from "../../readers/useObservedAnalytics";
import { areaPath, fmtMoney, fmtNum, fmtShortTs, fmtSigned, minMax, polylinePath } from "./deepFormat";
import "../../css/deepAnalysis.css";

interface Props {
  alphaLabel: string;
  observedDeep: ObservedAsync<ObservedAlphaDeep>;
  observedAlpha: ObservedAlphaItem | null;
}

function hoverIndexFromEvent(
  event: MouseEvent<SVGRectElement>,
  viewW: number,
  padL: number,
  plotW: number,
  count: number,
): number | null {
  if (count <= 0) return null;
  const svg = event.currentTarget.ownerSVGElement;
  if (!svg) return null;
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0) return null;
  const relX = ((event.clientX - rect.left) / rect.width) * viewW;
  const ratio = Math.max(0, Math.min(1, (relX - padL) / Math.max(1e-6, plotW)));
  return Math.max(0, Math.min(count - 1, Math.round(ratio * Math.max(0, count - 1))));
}

export function AlphaDeepAnalysisTab({ alphaLabel, observedDeep, observedAlpha }: Props) {
  const [benchMode, setBenchMode] = useState<"corr" | "beta">("corr");
  const [showBtc, setShowBtc] = useState(true);
  const [showEth, setShowEth] = useState(true);
  const [tradeFilter, setTradeFilter] = useState<"all" | "win" | "loss">("all");
  const [hoverTrade, setHoverTrade] = useState<number | null>(null);
  const [hoverHorizon, setHoverHorizon] = useState<number | null>(null);
  const [hoverRollIdx, setHoverRollIdx] = useState<number | null>(null);
  const [hoverUwIdx, setHoverUwIdx] = useState<number | null>(null);
  const [hoverEpisodeRank, setHoverEpisodeRank] = useState<number | null>(null);
  const [hoverBinIdx, setHoverBinIdx] = useState<number | null>(null);
  const [hoverDur, setHoverDur] = useState<number | null>(null);

  if (observedDeep.phase === "idle" || (observedDeep.phase === "loading" && observedDeep.value === null)) {
    return (
      <SectionPanel title="Deep Analysis" aside="QuantBT 1.3.0 diagnostics">
        <PanelState status="loading" />
      </SectionPanel>
    );
  }

  const data = observedDeep.value;
  if (!data) {
    return (
      <SectionPanel title="Deep Analysis" aside="QuantBT 1.3.0 diagnostics">
        <PanelState status="empty" reason={`Observed deep analytics could not be loaded for ${alphaLabel}.`} />
      </SectionPanel>
    );
  }

  const { trades, benchmarks, underwater, distribution, costsAndAttribution } = data.deepAnalysis;
  const currency = data.currency || observedAlpha?.currency || "USDT";

  // Chart 1: MAE vs MFE scatter (360 x 235)
  const SW = 360;
  const SH = 235;
  const SP = { l: 46, r: 16, t: 16, b: 30 };
  const sPlotW = SW - SP.l - SP.r;
  const sPlotH = SH - SP.t - SP.b;
  const allScatterTrades = trades.scatterPoints.filter((t) => t.maePct !== null && t.mfePct !== null);
  const winTradeCount = allScatterTrades.filter((t) => t.netPnl >= 0).length;
  const lossTradeCount = allScatterTrades.length - winTradeCount;
  const scatterTrades = allScatterTrades.filter((t) =>
    tradeFilter === "win" ? t.netPnl >= 0 : tradeFilter === "loss" ? t.netPnl < 0 : true,
  );
  const maxAbsMae = Math.max(0.25, ...allScatterTrades.map((t) => Math.abs(t.maePct ?? 0)));
  const maxMfe = Math.max(0.25, ...allScatterTrades.map((t) => t.mfePct ?? 0));
  const axisCeil = Math.max(maxAbsMae, maxMfe) * 1.1;
  const sx = (absMae: number) => SP.l + (absMae / axisCeil) * sPlotW;
  const sy = (mfe: number) => SP.t + (1 - mfe / axisCeil) * sPlotH;

  // Chart 2: E-Ratio by Horizon
  const eBars = trades.eRatioByHorizon;
  const maxEr = Math.max(1.5, ...eBars.map((b) => b.edgeRatio ?? 0));
  const hoveredBar = hoverHorizon !== null && eBars[hoverHorizon] ? eBars[hoverHorizon]! : null;

  // Chart 3: Rolling Benchmark Correlation / Beta (520 x 232)
  const RW = 520;
  const RH = 232;
  const RP = { l: 46, r: 16, t: 16, b: 34 };
  const rPlotW = RW - RP.l - RP.r;
  const rPlotH = RH - RP.t - RP.b;
  const roll = benchmarks.rollingSeries;
  const rollVals = roll.flatMap((p) => {
    const vals: (number | null)[] = [];
    if (showBtc) vals.push(benchMode === "corr" ? p.corrBtc : p.betaBtc);
    if (showEth) vals.push(benchMode === "corr" ? p.corrEth : p.betaEth);
    return vals.filter((v): v is number => v !== null);
  });
  const [rLo, rHi] = benchMode === "corr" ? [-1, 1] : minMax([...rollVals, 0], -1, 1);
  const rx = (idx: number) => RP.l + (roll.length > 1 ? (idx / (roll.length - 1)) * rPlotW : rPlotW / 2);
  const ry = (val: number) => RP.t + (1 - (val - rLo) / Math.max(1e-6, rHi - rLo)) * rPlotH;
  const btcLinePts = roll.flatMap((p, idx) => {
    const v = benchMode === "corr" ? p.corrBtc : p.betaBtc;
    return v !== null ? [{ x: rx(idx), y: ry(v) }] : [];
  });
  const ethLinePts = roll.flatMap((p, idx) => {
    const v = benchMode === "corr" ? p.corrEth : p.betaEth;
    return v !== null ? [{ x: rx(idx), y: ry(v) }] : [];
  });
  const activeRoll = hoverRollIdx !== null && roll[hoverRollIdx] ? roll[hoverRollIdx]! : roll[roll.length - 1] ?? null;

  // Chart 4: Underwater Drawdown (460 x 210)
  const UW = 460;
  const UH = 210;
  const UP = { l: 46, r: 14, t: 14, b: 26 };
  const uPlotW = UW - UP.l - UP.r;
  const uPlotH = UH - UP.t - UP.b;
  const uwPtsRaw = underwater.series;
  const minDd = Math.min(-0.2, ...uwPtsRaw.map((u) => u.drawdownPct));
  const ux = (idx: number) => UP.l + (uwPtsRaw.length > 1 ? (idx / (uwPtsRaw.length - 1)) * uPlotW : 0);
  const uy = (dd: number) => UP.t + (Math.min(0, dd) / minDd) * uPlotH;
  const uwLinePts = uwPtsRaw.map((u, i) => ({ x: ux(i), y: uy(u.drawdownPct) }));
  const activeUw = hoverUwIdx !== null && uwPtsRaw[hoverUwIdx] ? uwPtsRaw[hoverUwIdx]! : null;
  const activeEp = hoverEpisodeRank !== null
    ? underwater.episodes.find((ep) => ep.rank === hoverEpisodeRank) ?? null
    : null;
  const uwIdxClosestTo = (tsMs: number): number | null => {
    if (uwPtsRaw.length === 0) return null;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < uwPtsRaw.length; i += 1) {
      const d = Math.abs(uwPtsRaw[i]!.tsMs - tsMs);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };
  const highlightedTroughIdx = activeEp ? uwIdxClosestTo(activeEp.troughTsMs) : null;

  // Chart 5: Mode 5 Return Distribution Histogram (460 x 210)
  const hist = distribution.histogram;
  const maxBin = Math.max(1, ...hist.map((h) => h.count));
  const activeBin = hoverBinIdx !== null && hist[hoverBinIdx] ? hist[hoverBinIdx]! : null;
  const var95X = (() => {
    if (hist.length === 0 || distribution.var95Bps === null) return null;
    const minB = hist[0]!.binStartBps;
    const maxB = hist[hist.length - 1]!.binEndBps;
    if (distribution.var95Bps < minB || distribution.var95Bps > maxB || maxB <= minB) return null;
    return UP.l + ((distribution.var95Bps - minB) / (maxB - minB)) * uPlotW;
  })();

  // Chart 6: Holding Duration vs Net PnL (360 x 235)
  const durPts = trades.scatterPoints;
  const maxHold = Math.max(1, ...durPts.map((t) => t.holdingHours));
  const [pnlLo, pnlHi] = minMax([...durPts.map((t) => t.netPnl), 0], -10, 10);
  const dx = (hrs: number) => SP.l + (hrs / maxHold) * sPlotW;
  const dy = (pnl: number) => SP.t + (1 - (pnl - pnlLo) / Math.max(1e-6, pnlHi - pnlLo)) * sPlotH;

  return (
    <SectionPanel
      title="Deep Analysis"
      aside={`${alphaLabel} · ${data.sampleSummary.snapshots.toLocaleString("en-US")} snaps · ${data.sampleSummary.fills.toLocaleString("en-US")} fills · Benchmarks: BTC & ETH`}
    >
      <div className="exec-da-stack" data-testid="alpha-deep-analysis">
        {/* 6 High-Contrast KPI Cards */}
        <div className="exec-da-kpis" aria-label="Alpha deep KPI summary">
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Edge Ratio</span>
            <span className="exec-da-kpi-val" data-tone={trades.edgeRatioMean !== null && trades.edgeRatioMean >= 1 ? "good" : "neutral"}>
              {trades.edgeRatioMean !== null ? `${trades.edgeRatioMean.toFixed(2)}×` : "N/A"}
            </span>
            <span className="exec-da-kpi-sub">
              {trades.openTrades && trades.openTrades > 0
                ? `${trades.closedTrades} closed · ${trades.openTrades} open MTM`
                : `${trades.closedTrades} closed round-trips`}
            </span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Profit Factor</span>
            <span className="exec-da-kpi-val" data-tone={trades.profitFactor !== null ? (trades.profitFactor >= 1.2 ? "good" : trades.profitFactor < 1 ? "bad" : "warn") : "neutral"}>
              {fmtNum(trades.profitFactor, 2)}
            </span>
            <span className="exec-da-kpi-sub">Payoff {fmtNum(trades.payoffRatio, 2)}× · WR {fmtNum(trades.winRatePct, 1, "%")}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Beta vs BTC</span>
            <span className="exec-da-kpi-val">
              {fmtSigned(benchmarks.btc.beta, 2)}
            </span>
            <span className="exec-da-kpi-sub">r BTC {fmtSigned(benchmarks.btc.pearsonR, 2)} · r ETH {fmtSigned(benchmarks.eth.pearsonR, 2)}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">CVaR 95% (1h)</span>
            <span className="exec-da-kpi-val" data-tone={distribution.cvar95Bps !== null ? "bad" : "neutral"}>
              {fmtSigned(distribution.cvar95Bps, 1, " bps")}
            </span>
            <span className="exec-da-kpi-sub">VaR 95% {fmtSigned(distribution.var95Bps, 1, " bps")}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Prob. Sharpe (PSR)</span>
            <span className="exec-da-kpi-val" data-tone={distribution.psr !== null && distribution.psr >= 0.85 ? "good" : "neutral"}>
              {distribution.psr !== null ? `${(distribution.psr * 100).toFixed(1)}%` : "N/A"}
            </span>
            <span className="exec-da-kpi-sub">SR {fmtNum(distribution.annualizedSharpe, 2)} · Sortino {fmtNum(distribution.sortino, 2)}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Fee Drag</span>
            <span className="exec-da-kpi-val" data-tone={costsAndAttribution.feeDragPct !== null && costsAndAttribution.feeDragPct > 40 ? "warn" : "neutral"}>
              {fmtNum(costsAndAttribution.feeDragPct, 1, "%")}
            </span>
            <span className="exec-da-kpi-sub">Fees {fmtMoney(costsAndAttribution.feeTotal, currency)}</span>
          </div>
        </div>

        {/* Row 1: MAE vs MFE Scatter + Edge Ratio by Horizon */}
        <div className="exec-da-grid-2">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <div>
                <h3 className="exec-da-paneltitle">MAE vs MFE Trade Excursion</h3>
                <span className="exec-da-panelnote">
                  {trades.closedTrades === 0 && (trades.openTrades ?? 0) > 0
                    ? `Open MTM legs (${trades.openTrades} active · ${trades.totalFills} fills) · dashed = 1.0 Edge Ratio`
                    : "MFE (%) vs |MAE| (%) · dashed = 1.0 Edge Ratio"}
                </span>
              </div>
              {allScatterTrades.length > 0 ? (
                <div className="exec-da-pills" role="group" aria-label="Filter trades">
                  <button
                    type="button"
                    className="exec-da-pill"
                    aria-pressed={tradeFilter === "all"}
                    onClick={() => { setTradeFilter("all"); setHoverTrade(null); }}
                  >
                    All ({allScatterTrades.length})
                  </button>
                  <button
                    type="button"
                    className="exec-da-pill"
                    data-tone="good"
                    aria-pressed={tradeFilter === "win"}
                    onClick={() => { setTradeFilter("win"); setHoverTrade(null); }}
                  >
                    Win ({winTradeCount})
                  </button>
                  <button
                    type="button"
                    className="exec-da-pill"
                    data-tone="bad"
                    aria-pressed={tradeFilter === "loss"}
                    onClick={() => { setTradeFilter("loss"); setHoverTrade(null); }}
                  >
                    Loss ({lossTradeCount})
                  </button>
                </div>
              ) : null}
            </div>
            {scatterTrades.length === 0 ? (
              <p className="exec-da-empty">No closed round-trip trades match this filter ({trades.totalFills} fills total).</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${SW} ${SH}`} role="img" aria-label="Trade MAE versus MFE scatter plot">
                  <line className="exec-da-gridline" x1={SP.l} y1={SP.t} x2={SP.l} y2={SP.t + sPlotH} />
                  <line className="exec-da-gridline" x1={SP.l} y1={SP.t + sPlotH} x2={SW - SP.r} y2={SP.t + sPlotH} />
                  <line className="exec-da-zeroline" x1={sx(0)} y1={sy(0)} x2={sx(axisCeil)} y2={sy(axisCeil)} />
                  <text className="exec-da-axis" x={SP.l - 6} y={SP.t + 6} textAnchor="end">{axisCeil.toFixed(1)}%</text>
                  <text className="exec-da-axis" x={SP.l - 6} y={SP.t + sPlotH} textAnchor="end">0%</text>
                  <text className="exec-da-axis" x={SW - SP.r} y={SH - 8} textAnchor="end">|MAE| {axisCeil.toFixed(1)}%</text>
                  {hoverTrade !== null && scatterTrades[hoverTrade] ? (
                    <>
                      <line
                        className="exec-da-crosshair"
                        x1={sx(Math.abs(scatterTrades[hoverTrade]!.maePct ?? 0))}
                        y1={SP.t}
                        x2={sx(Math.abs(scatterTrades[hoverTrade]!.maePct ?? 0))}
                        y2={SP.t + sPlotH}
                      />
                      <line
                        className="exec-da-crosshair"
                        x1={SP.l}
                        y1={sy(scatterTrades[hoverTrade]!.mfePct ?? 0)}
                        x2={SW - SP.r}
                        y2={sy(scatterTrades[hoverTrade]!.mfePct ?? 0)}
                      />
                    </>
                  ) : null}
                  {scatterTrades.map((t, i) => (
                    <circle
                      key={i}
                      cx={sx(Math.abs(t.maePct ?? 0))}
                      cy={sy(t.mfePct ?? 0)}
                      r={hoverTrade === i ? 5.5 : 3.4}
                      className={t.netPnl >= 0 ? "exec-da-dot-win" : "exec-da-dot-loss"}
                      onMouseEnter={() => setHoverTrade(i)}
                      onMouseLeave={() => setHoverTrade(null)}
                    />
                  ))}
                </svg>
                {hoverTrade !== null && scatterTrades[hoverTrade] ? (
                  <div className="exec-da-hud">
                    <span><strong>{scatterTrades[hoverTrade]!.direction}</strong> {scatterTrades[hoverTrade]!.instrumentId}{scatterTrades[hoverTrade]!.isOpen ? " (OPEN MTM)" : ""}</span>
                    <span>Hold {scatterTrades[hoverTrade]!.holdingHours.toFixed(1)}h</span>
                    <span>MAE {fmtSigned(scatterTrades[hoverTrade]!.maePct, 2, "%")} · MFE {fmtSigned(scatterTrades[hoverTrade]!.mfePct, 2, "%")}</span>
                    <span>E-Ratio {fmtNum(scatterTrades[hoverTrade]!.edgeRatio, 2)}×</span>
                    <span>Net {fmtMoney(scatterTrades[hoverTrade]!.netPnl, currency, true)}</span>
                  </div>
                ) : null}
              </div>
            )}
          </article>

          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Edge Ratio (E-Ratio) by Horizon</h3>
              <span className="exec-da-panelnote">Avg MFE / Avg |MAE| across 1h–72h post-entry</span>
            </div>
            {eBars.every((b) => b.sampleCount === 0) ? (
              <p className="exec-da-empty">Needs closed round-trip entries with matching venue OHLCV candles to score E-Ratio decay.</p>
            ) : (
              <>
                <div className="exec-da-bars">
                  {eBars.map((b, idx) => {
                    const er = b.edgeRatio ?? 0;
                    const widthPct = b.edgeRatio !== null ? Math.min(100, Math.max(4, (er / maxEr) * 100)) : 0;
                    const tone = er >= 1.1 ? "good" : er > 0 && er < 0.9 ? "bad" : "neutral";
                    return (
                      <div
                        key={b.label}
                        className="exec-da-barrow"
                        onMouseEnter={() => setHoverHorizon(idx)}
                        onMouseLeave={() => setHoverHorizon(null)}
                      >
                        <span className="exec-da-barlabel">{b.label} (n={b.sampleCount})</span>
                        <div className="exec-da-bartrack" title={`Avg MFE +${fmtNum(b.avgMfePct, 2, "%")} / Avg |MAE| ${fmtNum(b.avgMaeAbsPct, 2, "%")}`}>
                          <div className="exec-da-barfill" data-tone={tone} style={{ width: `${widthPct.toFixed(1)}%` }} />
                        </div>
                        <span className="exec-da-barval">{b.edgeRatio !== null ? `${b.edgeRatio.toFixed(2)}×` : "N/A"}</span>
                      </div>
                    );
                  })}
                </div>
                {hoveredBar ? (
                  <div className="exec-da-hud">
                    <span><strong>{hoveredBar.label} horizon</strong> (n={hoveredBar.sampleCount})</span>
                    <span>Avg MFE +{fmtNum(hoveredBar.avgMfePct, 2, "%")}</span>
                    <span>Avg |MAE| {fmtNum(hoveredBar.avgMaeAbsPct, 2, "%")}</span>
                    <span>Edge Ratio {hoveredBar.edgeRatio !== null ? `${hoveredBar.edgeRatio.toFixed(2)}×` : "N/A"}</span>
                  </div>
                ) : null}
              </>
            )}
          </article>
        </div>

        {/* Row 2: Rolling Corr/Beta vs BTC & ETH + Dependence Table */}
        <div className="exec-da-grid-asymmetric">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <div>
                <h3 className="exec-da-paneltitle">Rolling {benchmarks.rollingWindowHours}h Benchmark Dependence</h3>
                <div className="exec-da-legend">
                  <button
                    type="button"
                    className="exec-da-legbtn"
                    aria-pressed={showBtc}
                    onClick={() => setShowBtc((v) => !v)}
                  >
                    <span className="exec-da-swatch" /> BTC-USDT-SWAP
                  </button>
                  <button
                    type="button"
                    className="exec-da-legbtn"
                    aria-pressed={showEth}
                    onClick={() => setShowEth((v) => !v)}
                  >
                    <span className="exec-da-swatch" data-series="2" /> ETH-USDT-SWAP
                  </button>
                </div>
              </div>
              <div className="exec-da-seg" role="group" aria-label="Benchmark chart metric">
                <button type="button" className="exec-da-segbtn" aria-pressed={benchMode === "corr"} onClick={() => setBenchMode("corr")}>Correlation</button>
                <button type="button" className="exec-da-segbtn" aria-pressed={benchMode === "beta"} onClick={() => setBenchMode("beta")}>Beta</button>
              </div>
            </div>
            {roll.length < 3 ? (
              <p className="exec-da-empty">Insufficient aligned history ({data.sampleSummary.alignedHours}h) for rolling {benchmarks.rollingWindowHours}h benchmark window.</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${RW} ${RH}`} role="img" aria-label="Rolling benchmark correlation and beta against BTC and ETH">
                  <line className="exec-da-gridline" x1={RP.l} y1={RP.t} x2={RW - RP.r} y2={RP.t} />
                  <line className="exec-da-zeroline" x1={RP.l} y1={ry(0)} x2={RW - RP.r} y2={ry(0)} />
                  <line className="exec-da-gridline" x1={RP.l} y1={RP.t + rPlotH} x2={RW - RP.r} y2={RP.t + rPlotH} />
                  <text className="exec-da-axis" x={RP.l - 6} y={RP.t + 5} textAnchor="end">{rHi.toFixed(1)}</text>
                  {Math.abs(ry(0) - RP.t) >= 14 && Math.abs(ry(0) - (RP.t + rPlotH)) >= 14 ? (
                    <text className="exec-da-axis" x={RP.l - 6} y={ry(0) + 4} textAnchor="end">0</text>
                  ) : null}
                  <text className="exec-da-axis" x={RP.l - 6} y={RP.t + rPlotH} textAnchor="end">{rLo.toFixed(1)}</text>
                  <text className="exec-da-axis" x={RP.l} y={RH - 10} textAnchor="start">{fmtShortTs(roll[0]!.tsMs)}</text>
                  <text className="exec-da-axis" x={RP.l + rPlotW / 2} y={RH - 10} textAnchor="middle">{fmtShortTs(roll[Math.floor(roll.length / 2)]!.tsMs)}</text>
                  <text className="exec-da-axis" x={RW - RP.r} y={RH - 10} textAnchor="end">{fmtShortTs(roll[roll.length - 1]!.tsMs)}</text>
                  {showBtc && btcLinePts.length >= 2 ? <path className="exec-da-line-primary" d={polylinePath(btcLinePts)} /> : null}
                  {showEth && ethLinePts.length >= 2 ? <path className="exec-da-line-secondary" d={polylinePath(ethLinePts)} /> : null}
                  {hoverRollIdx !== null && roll[hoverRollIdx] ? (
                    <>
                      <line className="exec-da-crosshair" x1={rx(hoverRollIdx)} y1={RP.t} x2={rx(hoverRollIdx)} y2={RP.t + rPlotH} />
                      {showBtc && (benchMode === "corr" ? roll[hoverRollIdx]!.corrBtc : roll[hoverRollIdx]!.betaBtc) !== null ? (
                        <circle
                          cx={rx(hoverRollIdx)}
                          cy={ry((benchMode === "corr" ? roll[hoverRollIdx]!.corrBtc : roll[hoverRollIdx]!.betaBtc)!)}
                          r={4}
                          className="exec-da-dot-neutral"
                        />
                      ) : null}
                      {showEth && (benchMode === "corr" ? roll[hoverRollIdx]!.corrEth : roll[hoverRollIdx]!.betaEth) !== null ? (
                        <circle
                          cx={rx(hoverRollIdx)}
                          cy={ry((benchMode === "corr" ? roll[hoverRollIdx]!.corrEth : roll[hoverRollIdx]!.betaEth)!)}
                          r={4}
                          className="exec-da-dot-win"
                        />
                      ) : null}
                    </>
                  ) : null}
                  <rect
                    className="exec-da-hit"
                    x={RP.l}
                    y={RP.t}
                    width={rPlotW}
                    height={rPlotH}
                    onMouseMove={(e) => setHoverRollIdx(hoverIndexFromEvent(e, RW, RP.l, rPlotW, roll.length))}
                    onMouseLeave={() => setHoverRollIdx(null)}
                  />
                </svg>
                {activeRoll ? (
                  <div className="exec-da-hud">
                    <span><strong>{hoverRollIdx !== null ? "Hover" : "Latest"}</strong> · {fmtShortTs(activeRoll.tsMs)}</span>
                    <span>BTC: r {fmtSigned(activeRoll.corrBtc, 2)} · β {fmtSigned(activeRoll.betaBtc, 2)}</span>
                    <span>ETH: r {fmtSigned(activeRoll.corrEth, 2)} · β {fmtSigned(activeRoll.betaEth, 2)}</span>
                  </div>
                ) : null}
              </div>
            )}
          </article>

          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">BTC vs ETH Dependence Profile</h3>
              <span className="exec-da-panelnote">Aligned hourly returns · {benchmarks.btc.alignedHours}h</span>
            </div>
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Alpha benchmark dependence metrics">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>BTC-USDT-SWAP</th>
                    <th>ETH-USDT-SWAP</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td>Pearson r</td><td>{fmtSigned(benchmarks.btc.pearsonR, 3)}</td><td>{fmtSigned(benchmarks.eth.pearsonR, 3)}</td></tr>
                  <tr><td>Spearman ρ</td><td>{fmtSigned(benchmarks.btc.spearmanRho, 3)}</td><td>{fmtSigned(benchmarks.eth.spearmanRho, 3)}</td></tr>
                  <tr><td>Downside Tail Corr</td><td>{fmtSigned(benchmarks.btc.downsideTailCorr, 3)}</td><td>{fmtSigned(benchmarks.eth.downsideTailCorr, 3)}</td></tr>
                  <tr><td>Beta</td><td>{fmtSigned(benchmarks.btc.beta, 3)}</td><td>{fmtSigned(benchmarks.eth.beta, 3)}</td></tr>
                  <tr><td>Up / Down Capture</td><td>{fmtNum(benchmarks.btc.upCapturePct, 0, "%")} / {fmtNum(benchmarks.btc.downCapturePct, 0, "%")}</td><td>{fmtNum(benchmarks.eth.upCapturePct, 0, "%")} / {fmtNum(benchmarks.eth.downCapturePct, 0, "%")}</td></tr>
                </tbody>
              </table>
            </div>
          </article>
        </div>

        {/* Row 3: Underwater Drawdown + Top-5 Episodes & Mode 5 Distribution */}
        <div className="exec-da-grid-2">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Underwater Drawdown &amp; Top Episodes</h3>
              <span className="exec-da-panelnote">Peak-to-trough duration &amp; recovery · Hover table rows to highlight trough</span>
            </div>
            {uwLinePts.length < 2 ? (
              <p className="exec-da-empty">Insufficient equity steps to plot underwater drawdown.</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${UW} ${UH}`} role="img" aria-label="Alpha underwater drawdown curve">
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t} x2={UW - UP.r} y2={UP.t} />
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t + uPlotH / 2} x2={UW - UP.r} y2={UP.t + uPlotH / 2} />
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t + uPlotH} x2={UW - UP.r} y2={UP.t + uPlotH} />
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + 5} textAnchor="end">0%</text>
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + uPlotH / 2 + 4} textAnchor="end">{(minDd / 2).toFixed(1)}%</text>
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + uPlotH} textAnchor="end">{minDd.toFixed(1)}%</text>
                  <text className="exec-da-axis" x={UP.l} y={UH - 6} textAnchor="start">{fmtShortTs(uwPtsRaw[0]!.tsMs)}</text>
                  <text className="exec-da-axis" x={UW - UP.r} y={UH - 6} textAnchor="end">{fmtShortTs(uwPtsRaw[uwPtsRaw.length - 1]!.tsMs)}</text>
                  <path className="exec-da-area-dd" d={areaPath(uwLinePts, UP.t)} />
                  <path className="exec-da-line-dd" d={polylinePath(uwLinePts)} />
                  {highlightedTroughIdx !== null && uwLinePts[highlightedTroughIdx] ? (
                    <>
                      <line className="exec-da-crosshair" x1={uwLinePts[highlightedTroughIdx]!.x} y1={UP.t} x2={uwLinePts[highlightedTroughIdx]!.x} y2={UP.t + uPlotH} />
                      <circle cx={uwLinePts[highlightedTroughIdx]!.x} cy={uwLinePts[highlightedTroughIdx]!.y} r={4.5} className="exec-da-dot-loss" />
                    </>
                  ) : null}
                  {hoverUwIdx !== null && uwLinePts[hoverUwIdx] ? (
                    <>
                      <line className="exec-da-crosshair" x1={uwLinePts[hoverUwIdx]!.x} y1={UP.t} x2={uwLinePts[hoverUwIdx]!.x} y2={UP.t + uPlotH} />
                      <circle cx={uwLinePts[hoverUwIdx]!.x} cy={uwLinePts[hoverUwIdx]!.y} r={4} className="exec-da-dot-loss" />
                    </>
                  ) : null}
                  <rect
                    className="exec-da-hit"
                    x={UP.l}
                    y={UP.t}
                    width={uPlotW}
                    height={uPlotH}
                    onMouseMove={(e) => setHoverUwIdx(hoverIndexFromEvent(e, UW, UP.l, uPlotW, uwPtsRaw.length))}
                    onMouseLeave={() => setHoverUwIdx(null)}
                  />
                </svg>
                {activeUw ? (
                  <div className="exec-da-hud">
                    <span><strong>{fmtShortTs(activeUw.tsMs)}</strong></span>
                    <span>Underwater Drawdown: {activeUw.drawdownPct.toFixed(2)}%</span>
                  </div>
                ) : null}
                {underwater.episodes.length > 0 ? (
                  <div className="exec-da-tablewrap">
                    <table className="exec-da-matrix" aria-label="Top drawdown episodes">
                      <thead>
                        <tr><th>#</th><th>Trough UTC</th><th>Depth</th><th>To Trough</th><th>Recovery</th></tr>
                      </thead>
                      <tbody>
                        {underwater.episodes.map((ep) => (
                          <tr
                            key={ep.rank}
                            className={hoverEpisodeRank === ep.rank ? "exec-da-rowhighlight" : undefined}
                            onMouseEnter={() => setHoverEpisodeRank(ep.rank)}
                            onMouseLeave={() => setHoverEpisodeRank(null)}
                          >
                            <td>{ep.rank}</td>
                            <td>{fmtShortTs(ep.troughTsMs)}</td>
                            <td>{ep.depthPct.toFixed(2)}%</td>
                            <td>{ep.timeToTroughHours.toFixed(0)}h</td>
                            <td>{ep.recovered && ep.recoveryHours !== null ? `${ep.recoveryHours.toFixed(0)}h` : "Open"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            )}
          </article>

          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Return Distribution &amp; Tail Risk (Mode 5)</h3>
              <span className="exec-da-panelnote">Hourly step returns ({distribution.periods}h) · red = tail ≤ VaR 95%</span>
            </div>
            {hist.length === 0 ? (
              <p className="exec-da-empty">Requires at least 5 hourly return observations to build the Mode 5 distribution.</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${UW} ${UH}`} role="img" aria-label="Hourly return distribution histogram">
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t + uPlotH} x2={UW - UP.r} y2={UP.t + uPlotH} />
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + 5} textAnchor="end">{maxBin}</text>
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + uPlotH} textAnchor="end">0</text>
                  {var95X !== null ? (
                    <>
                      <line className="exec-da-refline-bad" x1={var95X} y1={UP.t} x2={var95X} y2={UP.t + uPlotH} />
                      <text className="exec-da-axis" x={var95X + 3} y={UP.t + 10} textAnchor="start">VaR95</text>
                    </>
                  ) : null}
                  {hist.map((bin, idx) => {
                    const barW = Math.max(4, uPlotW / hist.length - 2);
                    const bx = UP.l + idx * (uPlotW / hist.length) + 1;
                    const bh = (bin.count / maxBin) * uPlotH;
                    const by = UP.t + uPlotH - bh;
                    return (
                      <rect
                        key={idx}
                        x={bx}
                        y={by}
                        width={barW}
                        height={Math.max(2, bh)}
                        className={`exec-da-bar-rect${hoverBinIdx === idx ? " exec-da-candle-active" : ""}`}
                        data-tone={bin.isTailLoss ? "bad" : undefined}
                        onMouseEnter={() => setHoverBinIdx(idx)}
                        onMouseLeave={() => setHoverBinIdx(null)}
                      />
                    );
                  })}
                  <text className="exec-da-axis" x={UP.l} y={UH - 6} textAnchor="start">{hist[0]!.binStartBps.toFixed(0)} bps</text>
                  <text className="exec-da-axis" x={UW - UP.r} y={UH - 6} textAnchor="end">+{hist[hist.length - 1]!.binEndBps.toFixed(0)} bps</text>
                </svg>
                {activeBin ? (
                  <div className="exec-da-hud">
                    <span>Bin [{activeBin.binStartBps.toFixed(1)} .. {activeBin.binEndBps.toFixed(1)}] bps</span>
                    <span>Count: {activeBin.count}h ({distribution.periods > 0 ? ((activeBin.count / distribution.periods) * 100).toFixed(1) : "0"}%)</span>
                    <span>{activeBin.isTailLoss ? "≤ VaR 95% Tail Loss" : "Core Return Body"}</span>
                  </div>
                ) : null}
                <div className="exec-da-header-meta">
                  <span>Mean {fmtSigned(distribution.meanBps, 2, " bps")}</span>
                  <span>Stdev {fmtNum(distribution.stdevBps, 2, " bps")}</span>
                  <span>Skew {fmtSigned(distribution.skewness, 2)}</span>
                  <span>ExKurt {fmtSigned(distribution.excessKurtosis, 2)}</span>
                  <span>Tail Ratio {fmtNum(distribution.tailRatio, 2)}</span>
                </div>
              </div>
            )}
          </article>
        </div>

        {/* Row 4: Holding Duration vs Net PnL + Cost & Streak Attribution */}
        <div className="exec-da-grid-2">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Holding Duration vs Net PnL</h3>
              <span className="exec-da-panelnote">Median hold {fmtNum(trades.medianHoldingHours, 1, "h")} · Top-3 win share {fmtNum(trades.top3ProfitSharePct, 0, "%")}</span>
            </div>
            {durPts.length === 0 ? (
              <p className="exec-da-empty">No closed trades to analyze holding duration sensitivity.</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${SW} ${SH}`} role="img" aria-label="Trade holding duration versus net PnL scatter">
                  <line className="exec-da-gridline" x1={SP.l} y1={SP.t} x2={SP.l} y2={SP.t + sPlotH} />
                  <line className="exec-da-zeroline" x1={SP.l} y1={dy(0)} x2={SW - SP.r} y2={dy(0)} />
                  <text className="exec-da-axis" x={SP.l - 6} y={SP.t + 6} textAnchor="end">{pnlHi.toFixed(0)}</text>
                  {Math.abs(dy(0) - SP.t) >= 14 && Math.abs(dy(0) - (SP.t + sPlotH)) >= 14 ? (
                    <text className="exec-da-axis" x={SP.l - 6} y={dy(0) + 4} textAnchor="end">0</text>
                  ) : null}
                  <text className="exec-da-axis" x={SP.l - 6} y={SP.t + sPlotH} textAnchor="end">{pnlLo.toFixed(0)}</text>
                  <text className="exec-da-axis" x={SW - SP.r} y={SH - 8} textAnchor="end">{maxHold.toFixed(1)}h hold</text>
                  {hoverDur !== null && durPts[hoverDur] ? (
                    <>
                      <line className="exec-da-crosshair" x1={dx(durPts[hoverDur]!.holdingHours)} y1={SP.t} x2={dx(durPts[hoverDur]!.holdingHours)} y2={SP.t + sPlotH} />
                      <line className="exec-da-crosshair" x1={SP.l} y1={dy(durPts[hoverDur]!.netPnl)} x2={SW - SP.r} y2={dy(durPts[hoverDur]!.netPnl)} />
                    </>
                  ) : null}
                  {durPts.map((t, i) => (
                    <circle
                      key={i}
                      cx={dx(t.holdingHours)}
                      cy={dy(t.netPnl)}
                      r={hoverDur === i ? 5.5 : 3.4}
                      className={t.netPnl >= 0 ? "exec-da-dot-win" : "exec-da-dot-loss"}
                      onMouseEnter={() => setHoverDur(i)}
                      onMouseLeave={() => setHoverDur(null)}
                    />
                  ))}
                </svg>
                {hoverDur !== null && durPts[hoverDur] ? (
                  <div className="exec-da-hud">
                    <span><strong>{durPts[hoverDur]!.direction}</strong> {durPts[hoverDur]!.instrumentId}{durPts[hoverDur]!.isOpen ? " (OPEN MTM)" : ""}</span>
                    <span>Hold {durPts[hoverDur]!.holdingHours.toFixed(2)}h</span>
                    <span>Return {fmtSigned(durPts[hoverDur]!.returnPct, 2, "%")}</span>
                    <span>Net {fmtMoney(durPts[hoverDur]!.netPnl, currency, true)}</span>
                  </div>
                ) : null}
              </div>
            )}
          </article>

          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Cost Attribution &amp; Trade Execution Streaks</h3>
              <span className="exec-da-panelnote">Gross vs fee drag vs funding &amp; streak resilience</span>
            </div>
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Alpha cost attribution and streak metrics">
                <tbody>
                  <tr><td>Gross PnL</td><td>{fmtMoney(costsAndAttribution.grossPnl, currency, true)}</td></tr>
                  <tr><td>Total Commission / Fees</td><td>{fmtMoney(costsAndAttribution.feeTotal, currency)} ({fmtNum(costsAndAttribution.feeDragPct, 1, "%")} drag)</td></tr>
                  <tr><td>Funding PnL</td><td>{fmtMoney(costsAndAttribution.fundingPnl, currency, true)}</td></tr>
                  <tr><td>Net PnL (Realized / Unrealized)</td><td>{fmtMoney(costsAndAttribution.netPnl, currency, true)} ({fmtMoney(costsAndAttribution.realizedPnl, currency)} / {fmtMoney(costsAndAttribution.unrealizedPnl, currency)})</td></tr>
                  <tr><td>Expectancy per Trade</td><td>{fmtMoney(trades.expectancyUsd, currency, true)}</td></tr>
                  <tr><td>Max Win / Loss Streaks</td><td>{trades.maxWinStreak} wins · {trades.maxLossStreak} losses (Maker {fmtNum(trades.makerSharePct, 0, "%")})</td></tr>
                </tbody>
              </table>
            </div>
          </article>
        </div>
      </div>
    </SectionPanel>
  );
}
