import { useState, type MouseEvent } from "react";
import { SectionPanel } from "../../../blocks";
import { PanelState } from "../../../../components/states";
import type { ObservedPortfolioDeep } from "../../../readers/observedAnalytics";
import type { ObservedAsync } from "../../../readers/useObservedAnalytics";
import { areaPath, fmtMoney, fmtNum, fmtShortTs, fmtSigned, minMax, polylinePath, toneForCorr, toneForReturn } from "../../alpha/deepFormat";
import "../../../css/deepAnalysis.css";

interface Props {
  portfolioLabel: string;
  observedDeep: ObservedAsync<ObservedPortfolioDeep>;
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

export function PortfolioDeepAnalysis({ portfolioLabel, observedDeep }: Props) {
  const [corrMethod, setCorrMethod] = useState<"spearman" | "pearson" | "downsideTail">("spearman");
  const [rollMode, setRollMode] = useState<"div" | "bench">("div");
  const [showLineA, setShowLineA] = useState(true);
  const [showLineB, setShowLineB] = useState(true);
  const [selectedAlphaId, setSelectedAlphaId] = useState<string | null>(null);
  const [hoverPair, setHoverPair] = useState<{ i: number; j: number } | null>(null);
  const [hoverRollIdx, setHoverRollIdx] = useState<number | null>(null);
  const [hoverUwIdx, setHoverUwIdx] = useState<number | null>(null);
  const [hoverTroughRank, setHoverTroughRank] = useState<number | null>(null);
  const [hoverComp, setHoverComp] = useState<{ rowId: string; colKey: string } | null>(null);

  if (observedDeep.phase === "idle" || (observedDeep.phase === "loading" && observedDeep.value === null)) {
    return (
      <SectionPanel title="Portfolio Deep Analysis" aside="QuantBT 1.3.0 APF attribution">
        <PanelState status="loading" />
      </SectionPanel>
    );
  }

  const data = observedDeep.value;
  if (!data || data.kpis.memberCount === 0) {
    return (
      <SectionPanel title="Portfolio Deep Analysis" aside="QuantBT 1.3.0 APF attribution">
        <PanelState status="empty" reason={`No active member alpha snapshots found for ${portfolioLabel} in this environment/window.`} />
      </SectionPanel>
    );
  }

  const {
    kpis,
    correlationMatrix,
    allocationsVsRisk,
    leaveOneOut,
    rollingSeries,
    underwater,
    coOccurrence,
    capitalEfficiency,
    regimeComplementarity,
  } = data;

  const matrix = correlationMatrix[corrMethod];
  const maxLooSharpeAbs = Math.max(0.1, ...leaveOneOut.map((l) => Math.abs(l.deltaSharpe ?? 0)));

  // Rolling SVG geometry (520 x 232)
  const RW = 520;
  const RH = 232;
  const RP = { l: 46, r: 16, t: 16, b: 34 };
  const rPlotW = RW - RP.l - RP.r;
  const rPlotH = RH - RP.t - RP.b;
  const rollVals = rollingSeries.flatMap((p) => {
    const vals: (number | null)[] = [];
    if (showLineA) vals.push(rollMode === "div" ? p.diversificationRatio : p.corrBtc);
    if (showLineB) vals.push(rollMode === "div" ? p.avgPairwiseCorr : p.corrEth);
    return vals.filter((v): v is number => v !== null);
  });
  const [rLo, rHi] = rollMode === "bench" ? [-1, 1] : minMax([...rollVals, 0, 1], -0.5, 2.0);
  const rx = (i: number) => RP.l + (rollingSeries.length > 1 ? (i / (rollingSeries.length - 1)) * rPlotW : rPlotW / 2);
  const ry = (v: number) => RP.t + (1 - (v - rLo) / Math.max(1e-6, rHi - rLo)) * rPlotH;
  const lineA = rollingSeries.flatMap((p, i) => {
    const v = rollMode === "div" ? p.diversificationRatio : p.corrBtc;
    return v !== null ? [{ x: rx(i), y: ry(v) }] : [];
  });
  const lineB = rollingSeries.flatMap((p, i) => {
    const v = rollMode === "div" ? p.avgPairwiseCorr : p.corrEth;
    return v !== null ? [{ x: rx(i), y: ry(v) }] : [];
  });
  const activeRoll = hoverRollIdx !== null && rollingSeries[hoverRollIdx]
    ? rollingSeries[hoverRollIdx]!
    : rollingSeries[rollingSeries.length - 1] ?? null;

  // Underwater SVG geometry (520 x 180)
  const UW = 520;
  const UH = 180;
  const UP = { l: 46, r: 14, t: 14, b: 24 };
  const uPlotW = UW - UP.l - UP.r;
  const uPlotH = UH - UP.t - UP.b;
  const minDd = Math.min(-0.2, ...underwater.map((u) => u.drawdownPct));
  const uwPts = underwater.map((u, i) => ({
    x: UP.l + (underwater.length > 1 ? (i / (underwater.length - 1)) * uPlotW : 0),
    y: UP.t + (Math.min(0, u.drawdownPct) / minDd) * uPlotH,
  }));
  const uwIdxClosestTo = (tsMs: number): number | null => {
    if (underwater.length === 0) return null;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < underwater.length; i += 1) {
      const d = Math.abs(underwater[i]!.tsMs - tsMs);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };
  const troughMarkers = coOccurrence.map((c) => ({
    rank: c.rank,
    troughTsMs: c.troughTsMs,
    idx: uwIdxClosestTo(c.troughTsMs),
    ddPct: c.portfolioDdPct,
  }));
  const activeUw = hoverUwIdx !== null && underwater[hoverUwIdx] ? underwater[hoverUwIdx]! : null;

  const regimeBadgeTone = data.marketState?.trend === "uptrend"
    ? "good"
    : data.marketState?.trend === "downtrend"
      ? "bad"
      : "accent";

  const hoveredCompCell = hoverComp
    ? (() => {
        const row = regimeComplementarity.rows.find((r) => r.id === hoverComp.rowId);
        const col = regimeComplementarity.columns.find((c) => c.key === hoverComp.colKey);
        const cellIdx = regimeComplementarity.columns.findIndex((c) => c.key === hoverComp.colKey);
        const cell = row && cellIdx >= 0 ? row.cells[cellIdx] : undefined;
        return row && col && cell ? { row, col, cell } : null;
      })()
    : null;

  return (
    <SectionPanel
      title="Portfolio Deep Analysis"
      aside={`${portfolioLabel} · ${kpis.memberCount} alphas (${kpis.activeMemberCount} active) · Primary benchmark: ${data.benchmark}`}
    >
      <div className="exec-da-stack" data-testid="portfolio-deep-analysis">
        {data.marketState ? (
          <div className="exec-da-header">
            <div className="exec-da-header-meta">
              <span className="exec-da-live-dot" aria-hidden="true" />
              <span className="exec-blk-kpi-label">Current Market Regime · {data.marketState.benchmark}</span>
              <span className="exec-da-badge" data-tone={regimeBadgeTone}>{data.marketState.trendLabel} · {data.marketState.volLabel}</span>
              <span>BTC ${data.marketState.btcPrice.toLocaleString("en-US", { maximumFractionDigits: 0 })} ({fmtSigned(data.marketState.btcChange24hPct, 2, "%")} 24h)</span>
            </div>
            <span className="exec-da-panelnote">Net PnL {fmtMoney(kpis.totalNetPnl, data.currency, true)} · RoAC {fmtSigned(kpis.returnOnAllocatedPct, 2, "%")}</span>
          </div>
        ) : null}

        {/* 6 APF KPIs */}
        <div className="exec-da-kpis" aria-label="Portfolio APF KPIs">
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Diversification Ratio</span>
            <span className="exec-da-kpi-val" data-tone={kpis.diversificationRatio !== null ? (kpis.diversificationRatio >= 1.25 ? "good" : kpis.diversificationRatio >= 1.05 ? "accent" : "warn") : "neutral"}>
              {fmtNum(kpis.diversificationRatio, 2)}
            </span>
            <span className="exec-da-kpi-sub">{kpis.diversificationRatio !== null && kpis.diversificationRatio >= 1.2 ? "Healthy multi-alpha spread" : "Weights vs vol dispersion"}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Effective N</span>
            <span className="exec-da-kpi-val">{fmtNum(kpis.effectiveN, 2)}</span>
            <span className="exec-da-kpi-sub">Risk Eff-N {fmtNum(kpis.riskEffectiveN, 2)}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Avg Pairwise Spearman</span>
            <span className="exec-da-kpi-val" data-tone={kpis.avgPairwiseSpearman !== null && kpis.avgPairwiseSpearman >= 0.7 ? "bad" : "neutral"}>
              {fmtSigned(kpis.avgPairwiseSpearman, 3)}
            </span>
            <span className="exec-da-kpi-sub">Pearson {fmtSigned(kpis.avgPairwisePearson, 3)}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Portfolio CVaR 95%</span>
            <span className="exec-da-kpi-val" data-tone={kpis.portfolioCvar95Pct !== null ? "bad" : "neutral"}>
              {fmtSigned(kpis.portfolioCvar95Pct, 3, "%")}
            </span>
            <span className="exec-da-kpi-sub">VaR 95% {fmtSigned(kpis.portfolioVar95Pct, 3, "%")}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Portfolio Beta (BTC)</span>
            <span className="exec-da-kpi-val">{fmtSigned(kpis.portfolioBetaBtc, 2)}</span>
            <span className="exec-da-kpi-sub">r BTC {fmtSigned(kpis.portfolioCorrBtc, 2)} · r ETH {fmtSigned(kpis.portfolioCorrEth, 2)}</span>
          </div>
          <div className="exec-da-kpi">
            <span className="exec-blk-kpi-label">Capital Utilization</span>
            <span className="exec-da-kpi-val">{fmtNum(kpis.activeCapitalUtilizationPct, 1, "%")}</span>
            <span className="exec-da-kpi-sub">Alloc {fmtMoney(kpis.totalAllocated, data.currency)}</span>
          </div>
        </div>

        {correlationMatrix.highCorrPairs.length > 0 ? (
          <p className="exec-da-warnbanner" role="status">
            Correlation cluster warning (|ρ| ≥ 0.70):{" "}
            {correlationMatrix.highCorrPairs.map((p) => `${p.aLabel} ↔ ${p.bLabel} (${fmtSigned(p.value, 2)})`).join(" · ")}
          </p>
        ) : null}

        {/* Row 1: Alpha-to-Alpha Correlation Matrix + Non-truncated Leave-One-Out Marginal Impact */}
        <div className="exec-da-grid-asymmetric">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <div>
                <h3 className="exec-da-paneltitle">Alpha Dependence Matrix (+ BTC &amp; ETH)</h3>
                <span className="exec-da-panelnote">Pairwise return dependence over aligned hourly snapshots · Hover cells for full breakdown</span>
              </div>
              <div className="exec-da-seg" role="group" aria-label="Correlation metric">
                <button type="button" className="exec-da-segbtn" aria-pressed={corrMethod === "spearman"} onClick={() => setCorrMethod("spearman")}>Spearman</button>
                <button type="button" className="exec-da-segbtn" aria-pressed={corrMethod === "pearson"} onClick={() => setCorrMethod("pearson")}>Pearson</button>
                <button type="button" className="exec-da-segbtn" aria-pressed={corrMethod === "downsideTail"} onClick={() => setCorrMethod("downsideTail")}>Downside Tail</button>
              </div>
            </div>
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Alpha correlation matrix">
                <thead>
                  <tr>
                    <th>Alpha \ Target</th>
                    {correlationMatrix.cols.map((col, j) => (
                      <th key={col.key} className={hoverPair?.j === j ? "exec-da-rowhighlight" : undefined}>{col.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {correlationMatrix.rows.map((row, i) => (
                    <tr key={row.alphaId} className={selectedAlphaId === row.alphaId || hoverPair?.i === i ? "exec-da-rowhighlight" : undefined}>
                      <th>{row.label}</th>
                      {correlationMatrix.cols.map((col, j) => {
                        const val = matrix[i]?.[j] ?? null;
                        const nPts = correlationMatrix.overlapCounts[i]?.[j] ?? 0;
                        const isSelf = col.kind === "alpha" && i === j;
                        const tone = isSelf ? "self" : toneForCorr(val);
                        return (
                          <td
                            key={col.key}
                            className="exec-da-cell exec-da-cell-interactive"
                            data-tone={tone}
                            data-selected={hoverPair?.i === i && hoverPair?.j === j ? "true" : undefined}
                            title={`${row.label} vs ${col.label}: ${val !== null ? val : "not published"} (n=${nPts}h)`}
                            onMouseEnter={() => setHoverPair({ i, j })}
                            onMouseLeave={() => setHoverPair(null)}
                          >
                            {isSelf ? "1.00" : val !== null ? fmtSigned(val, 2) : "N/A"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hoverPair && correlationMatrix.rows[hoverPair.i] && correlationMatrix.cols[hoverPair.j] ? (
              <div className="exec-da-hud">
                <span><strong>{correlationMatrix.rows[hoverPair.i]!.label}</strong> ↔ <strong>{correlationMatrix.cols[hoverPair.j]!.label}</strong></span>
                <span>Spearman {fmtSigned(correlationMatrix.spearman[hoverPair.i]?.[hoverPair.j] ?? null, 3)}</span>
                <span>Pearson {fmtSigned(correlationMatrix.pearson[hoverPair.i]?.[hoverPair.j] ?? null, 3)}</span>
                <span>Downside Tail {fmtSigned(correlationMatrix.downsideTail[hoverPair.i]?.[hoverPair.j] ?? null, 3)}</span>
                <span>Overlap {correlationMatrix.overlapCounts[hoverPair.i]?.[hoverPair.j] ?? 0}h</span>
              </div>
            ) : null}
          </article>

          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <div>
                <h3 className="exec-da-paneltitle">Leave-One-Out Marginal Impact</h3>
                <span className="exec-da-panelnote">ΔSharpe &amp; DD improvement contributed by each alpha · Click card to highlight alpha</span>
              </div>
              {selectedAlphaId ? (
                <button type="button" className="exec-da-pill" aria-pressed="true" onClick={() => setSelectedAlphaId(null)}>
                  Clear Highlight
                </button>
              ) : null}
            </div>
            <div className="exec-da-bars">
              {leaveOneOut.map((l) => {
                const ds = l.deltaSharpe ?? 0;
                const widthPct = l.deltaSharpe !== null ? Math.min(100, Math.max(4, (Math.abs(ds) / maxLooSharpeAbs) * 100)) : 0;
                const tone = l.verdict === "DIVERSIFIER" ? "good" : l.verdict === "DRAG" ? "bad" : l.verdict === "ACCENTUATES" ? "warn" : "neutral";
                const isSelected = selectedAlphaId === l.alphaId;
                return (
                  <div
                    key={l.alphaId}
                    className="exec-da-loocard"
                    data-selected={isSelected ? "true" : undefined}
                    onClick={() => setSelectedAlphaId(isSelected ? null : l.alphaId)}
                  >
                    <div className="exec-da-loocard-top">
                      <span className="exec-da-loocard-name">{l.label}</span>
                      <span className="exec-da-badge" data-tone={tone === "neutral" ? "accent" : tone}>
                        {fmtSigned(l.deltaSharpe, 2)} · {l.verdict}
                      </span>
                    </div>
                    <div className="exec-da-bartrack">
                      <div className="exec-da-barfill" data-tone={tone} style={{ width: `${widthPct.toFixed(1)}%` }} />
                    </div>
                    <div className="exec-da-header-meta">
                      <span>ΔRet {fmtSigned(l.deltaReturnPct, 2, "%")}</span>
                      <span>DD Saved {fmtSigned(l.ddImprovementPct, 2, "%")}</span>
                      <span>ΔVol {fmtSigned(l.deltaVolAnnPct, 2, "%")}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </article>
        </div>

        {/* Row 2: Weight vs Risk Contribution vs PnL + Rolling Diversification / BTC-ETH Corr */}
        <div className="exec-da-grid-2">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Capital Weight vs Risk Contribution &amp; PnL</h3>
              <span className="exec-da-panelnote">Euler marginal vol share (%) vs Capital (%)</span>
            </div>
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Weight versus risk contribution table">
                <thead>
                  <tr>
                    <th>Alpha</th>
                    <th>Capital %</th>
                    <th>Risk Contrib %</th>
                    <th>PnL ({data.currency})</th>
                    <th>Ann. Vol</th>
                    <th>Sharpe</th>
                  </tr>
                </thead>
                <tbody>
                  {allocationsVsRisk.map((row) => (
                    <tr
                      key={row.alphaId}
                      className={selectedAlphaId === row.alphaId ? "exec-da-rowhighlight" : undefined}
                      onClick={() => setSelectedAlphaId(selectedAlphaId === row.alphaId ? null : row.alphaId)}
                    >
                      <td>{row.label}</td>
                      <td>{row.capitalWeightPct.toFixed(1)}%</td>
                      <td>{row.riskContributionPct !== null ? `${row.riskContributionPct.toFixed(1)}%` : "N/A"}</td>
                      <td>{fmtMoney(row.pnlContributionUsd, "", true)}</td>
                      <td>{fmtNum(row.standaloneVolAnnPct, 1, "%")}</td>
                      <td>{fmtNum(row.standaloneSharpe, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>

          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <div>
                <h3 className="exec-da-paneltitle">Rolling Portfolio Diversification &amp; Beta Stability</h3>
                <div className="exec-da-legend">
                  <button
                    type="button"
                    className="exec-da-legbtn"
                    aria-pressed={showLineA}
                    onClick={() => setShowLineA((v) => !v)}
                  >
                    <span className="exec-da-swatch" /> {rollMode === "div" ? "Diversification Ratio" : "Corr vs BTC"}
                  </button>
                  <button
                    type="button"
                    className="exec-da-legbtn"
                    aria-pressed={showLineB}
                    onClick={() => setShowLineB((v) => !v)}
                  >
                    <span className="exec-da-swatch" data-series="2" /> {rollMode === "div" ? "Avg Pairwise Corr" : "Corr vs ETH"}
                  </button>
                </div>
              </div>
              <div className="exec-da-seg" role="group" aria-label="Rolling diversification metric">
                <button type="button" className="exec-da-segbtn" aria-pressed={rollMode === "div"} onClick={() => setRollMode("div")}>Diversification</button>
                <button type="button" className="exec-da-segbtn" aria-pressed={rollMode === "bench"} onClick={() => setRollMode("bench")}>BTC &amp; ETH</button>
              </div>
            </div>
            {rollingSeries.length < 3 ? (
              <p className="exec-da-empty">Insufficient multi-day common hours to compute rolling diversification series.</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${RW} ${RH}`} role="img" aria-label="Rolling portfolio diversification and BTC/ETH correlation">
                  <line className="exec-da-gridline" x1={RP.l} y1={RP.t} x2={RW - RP.r} y2={RP.t} />
                  <line className="exec-da-gridline" x1={RP.l} y1={RP.t + rPlotH / 2} x2={RW - RP.r} y2={RP.t + rPlotH / 2} />
                  <line className="exec-da-zeroline" x1={RP.l} y1={ry(rollMode === "div" ? 1 : 0)} x2={RW - RP.r} y2={ry(rollMode === "div" ? 1 : 0)} />
                  <line className="exec-da-gridline" x1={RP.l} y1={RP.t + rPlotH} x2={RW - RP.r} y2={RP.t + rPlotH} />
                  <text className="exec-da-axis" x={RP.l - 6} y={RP.t + 5} textAnchor="end">{rHi.toFixed(2)}</text>
                  <text className="exec-da-axis" x={RP.l - 6} y={RP.t + rPlotH / 2 + 4} textAnchor="end">{((rLo + rHi) / 2).toFixed(2)}</text>
                  <text className="exec-da-axis" x={RP.l - 6} y={RP.t + rPlotH} textAnchor="end">{rLo.toFixed(2)}</text>
                  <text className="exec-da-axis" x={RP.l} y={RH - 10} textAnchor="start">{fmtShortTs(rollingSeries[0]!.tsMs)}</text>
                  <text className="exec-da-axis" x={RP.l + rPlotW / 2} y={RH - 10} textAnchor="middle">{fmtShortTs(rollingSeries[Math.floor(rollingSeries.length / 2)]!.tsMs)}</text>
                  <text className="exec-da-axis" x={RW - RP.r} y={RH - 10} textAnchor="end">{fmtShortTs(rollingSeries[rollingSeries.length - 1]!.tsMs)}</text>
                  {showLineA && lineA.length >= 2 ? <path className="exec-da-line-primary" d={polylinePath(lineA)} /> : null}
                  {showLineB && lineB.length >= 2 ? <path className="exec-da-line-secondary" d={polylinePath(lineB)} /> : null}
                  {hoverRollIdx !== null && rollingSeries[hoverRollIdx] ? (
                    <>
                      <line className="exec-da-crosshair" x1={rx(hoverRollIdx)} y1={RP.t} x2={rx(hoverRollIdx)} y2={RP.t + rPlotH} />
                      {showLineA && (rollMode === "div" ? rollingSeries[hoverRollIdx]!.diversificationRatio : rollingSeries[hoverRollIdx]!.corrBtc) !== null ? (
                        <circle
                          cx={rx(hoverRollIdx)}
                          cy={ry((rollMode === "div" ? rollingSeries[hoverRollIdx]!.diversificationRatio : rollingSeries[hoverRollIdx]!.corrBtc)!)}
                          r={4}
                          className="exec-da-dot-neutral"
                        />
                      ) : null}
                      {showLineB && (rollMode === "div" ? rollingSeries[hoverRollIdx]!.avgPairwiseCorr : rollingSeries[hoverRollIdx]!.corrEth) !== null ? (
                        <circle
                          cx={rx(hoverRollIdx)}
                          cy={ry((rollMode === "div" ? rollingSeries[hoverRollIdx]!.avgPairwiseCorr : rollingSeries[hoverRollIdx]!.corrEth)!)}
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
                    onMouseMove={(e) => setHoverRollIdx(hoverIndexFromEvent(e, RW, RP.l, rPlotW, rollingSeries.length))}
                    onMouseLeave={() => setHoverRollIdx(null)}
                  />
                </svg>
                {activeRoll ? (
                  <div className="exec-da-hud">
                    <span><strong>{hoverRollIdx !== null ? "Hover" : "Latest"}</strong> · {fmtShortTs(activeRoll.tsMs)}</span>
                    {rollMode === "div" ? (
                      <>
                        <span>Div Ratio: {fmtNum(activeRoll.diversificationRatio, 2)}</span>
                        <span>Avg Pairwise Corr: {fmtSigned(activeRoll.avgPairwiseCorr, 3)}</span>
                      </>
                    ) : (
                      <>
                        <span>BTC r: {fmtSigned(activeRoll.corrBtc, 2)}</span>
                        <span>ETH r: {fmtSigned(activeRoll.corrEth, 2)}</span>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </article>
        </div>

        {/* Row 3: Portfolio Underwater & Drawdown Co-Occurrence + Capital Efficiency & Regime Complementarity */}
        <div className="exec-da-grid-2">
          <article className="exec-da-panel">
            <div className="exec-da-panelhead">
              <h3 className="exec-da-paneltitle">Portfolio Underwater &amp; Drawdown Co-Occurrence</h3>
              <span className="exec-da-panelnote">Concurrent member drawdowns at Top-3 troughs · Hover rows or curve</span>
            </div>
            {uwPts.length < 2 ? (
              <p className="exec-da-empty">Insufficient aligned history for portfolio underwater curve.</p>
            ) : (
              <div className="exec-da-chartwrap">
                <svg className="exec-da-svg" viewBox={`0 0 ${UW} ${UH}`} role="img" aria-label="Portfolio underwater drawdown curve">
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t} x2={UW - UP.r} y2={UP.t} />
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t + uPlotH / 2} x2={UW - UP.r} y2={UP.t + uPlotH / 2} />
                  <line className="exec-da-gridline" x1={UP.l} y1={UP.t + uPlotH} x2={UW - UP.r} y2={UP.t + uPlotH} />
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + 5} textAnchor="end">0%</text>
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + uPlotH / 2 + 4} textAnchor="end">{(minDd / 2).toFixed(2)}%</text>
                  <text className="exec-da-axis" x={UP.l - 6} y={UP.t + uPlotH} textAnchor="end">{minDd.toFixed(2)}%</text>
                  <text className="exec-da-axis" x={UP.l} y={UH - 6} textAnchor="start">{fmtShortTs(underwater[0]!.tsMs)}</text>
                  <text className="exec-da-axis" x={UW - UP.r} y={UH - 6} textAnchor="end">{fmtShortTs(underwater[underwater.length - 1]!.tsMs)}</text>
                  <path className="exec-da-area-dd" d={areaPath(uwPts, UP.t)} />
                  <path className="exec-da-line-dd" d={polylinePath(uwPts)} />
                  {troughMarkers.map((tm) =>
                    tm.idx !== null && uwPts[tm.idx] ? (
                      <g key={tm.rank}>
                        {hoverTroughRank === tm.rank ? (
                          <line className="exec-da-crosshair" x1={uwPts[tm.idx]!.x} y1={UP.t} x2={uwPts[tm.idx]!.x} y2={UP.t + uPlotH} />
                        ) : null}
                        <circle
                          cx={uwPts[tm.idx]!.x}
                          cy={uwPts[tm.idx]!.y}
                          r={hoverTroughRank === tm.rank ? 5 : 3}
                          className="exec-da-dot-loss"
                        />
                        <text className="exec-da-axis" x={uwPts[tm.idx]!.x} y={Math.max(UP.t + 10, uwPts[tm.idx]!.y - 6)} textAnchor="middle">
                          #{tm.rank}
                        </text>
                      </g>
                    ) : null,
                  )}
                  {hoverUwIdx !== null && uwPts[hoverUwIdx] ? (
                    <>
                      <line className="exec-da-crosshair" x1={uwPts[hoverUwIdx]!.x} y1={UP.t} x2={uwPts[hoverUwIdx]!.x} y2={UP.t + uPlotH} />
                      <circle cx={uwPts[hoverUwIdx]!.x} cy={uwPts[hoverUwIdx]!.y} r={4} className="exec-da-dot-loss" />
                    </>
                  ) : null}
                  <rect
                    className="exec-da-hit"
                    x={UP.l}
                    y={UP.t}
                    width={uPlotW}
                    height={uPlotH}
                    onMouseMove={(e) => setHoverUwIdx(hoverIndexFromEvent(e, UW, UP.l, uPlotW, underwater.length))}
                    onMouseLeave={() => setHoverUwIdx(null)}
                  />
                </svg>
                {activeUw ? (
                  <div className="exec-da-hud">
                    <span><strong>{fmtShortTs(activeUw.tsMs)}</strong></span>
                    <span>Portfolio Drawdown: {activeUw.drawdownPct.toFixed(2)}%</span>
                  </div>
                ) : null}
                {coOccurrence.length > 0 ? (
                  <div className="exec-da-tablewrap">
                    <table className="exec-da-matrix" aria-label="Drawdown co-occurrence at portfolio troughs">
                      <thead>
                        <tr>
                          <th>Trough</th>
                          <th>Portfolio DD</th>
                          {coOccurrence[0]!.members.map((m) => <th key={m.alphaId}>{m.label}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {coOccurrence.map((c) => (
                          <tr
                            key={c.rank}
                            className={hoverTroughRank === c.rank ? "exec-da-rowhighlight" : undefined}
                            onMouseEnter={() => setHoverTroughRank(c.rank)}
                            onMouseLeave={() => setHoverTroughRank(null)}
                          >
                            <td>#{c.rank} · {fmtShortTs(c.troughTsMs)}</td>
                            <td>{c.portfolioDdPct.toFixed(2)}%</td>
                            {c.members.map((m) => (
                              <td key={m.alphaId} className="exec-da-cell" data-tone={m.concurrentDdPct !== null && m.concurrentDdPct <= -0.5 ? "neg-strong" : "neutral"}>
                                {fmtNum(m.concurrentDdPct, 2, "%")}
                              </td>
                            ))}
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
              <h3 className="exec-da-paneltitle">Regime Complementarity &amp; Capital Efficiency</h3>
              <span className="exec-da-panelnote">Cross-alpha return complementarity by {data.benchmark} regime</span>
            </div>
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Portfolio regime complementarity matrix">
                <thead>
                  <tr>
                    <th>Member / Book</th>
                    {regimeComplementarity.columns.map((col) => <th key={col.key}>{col.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {regimeComplementarity.rows.map((r) => (
                    <tr key={r.id} className={selectedAlphaId === r.id ? "exec-da-rowhighlight" : undefined}>
                      <th>{r.label}</th>
                      {r.cells.map((cell) => (
                        <td
                          key={cell.key}
                          className="exec-da-cell exec-da-cell-interactive"
                          data-tone={toneForReturn(cell.cumReturnPct)}
                          data-selected={hoverComp?.rowId === r.id && hoverComp?.colKey === cell.key ? "true" : undefined}
                          onMouseEnter={() => setHoverComp({ rowId: r.id, colKey: cell.key })}
                          onMouseLeave={() => setHoverComp(null)}
                        >
                          {cell.periods > 0 ? fmtSigned(cell.cumReturnPct, 2, "%") : "N/A"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hoveredCompCell ? (
              <div className="exec-da-hud">
                <span><strong>{hoveredCompCell.row.label}</strong> in <strong>{hoveredCompCell.col.label}</strong></span>
                <span>Hours: {hoveredCompCell.cell.periods}h</span>
                <span>Cum Return: {fmtSigned(hoveredCompCell.cell.cumReturnPct, 2, "%")}</span>
                <span>Sharpe: {fmtNum(hoveredCompCell.cell.sharpe, 2)}</span>
              </div>
            ) : null}
            <div className="exec-da-tablewrap">
              <table className="exec-da-matrix" aria-label="Capital efficiency by alpha">
                <thead>
                  <tr>
                    <th>Alpha</th>
                    <th>Allocated</th>
                    <th>Gross Notional</th>
                    <th>RoAC</th>
                    <th>Fee Drag</th>
                  </tr>
                </thead>
                <tbody>
                  {capitalEfficiency.map((c) => (
                    <tr
                      key={c.alphaId}
                      className={selectedAlphaId === c.alphaId ? "exec-da-rowhighlight" : undefined}
                      onClick={() => setSelectedAlphaId(selectedAlphaId === c.alphaId ? null : c.alphaId)}
                    >
                      <td>{c.label}</td>
                      <td>{fmtMoney(c.allocated, "")}</td>
                      <td>{fmtMoney(c.grossNotional, "")}</td>
                      <td>{fmtSigned(c.returnOnAllocatedPct, 2, "%")}</td>
                      <td>{fmtNum(c.feeDragPct, 1, "%")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </div>
      </div>
    </SectionPanel>
  );
}
