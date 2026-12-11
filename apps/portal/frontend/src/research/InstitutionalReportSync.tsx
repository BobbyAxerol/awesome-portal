/**
 * Pure HTML + inline SVG Institutional Report block synchronized with
 * InstitutionalEvidenceSuite. Uses zero external chart libraries so the
 * printable Run Report stays deterministic and lightweight.
 */
import { useMemo } from "react";
import {
  deriveInstitutionalAnalytics,
  type InstitutionalAnalyticsInput,
  type Q130DetectedMode,
} from "./institutionalAnalytics";

const MODE_LABEL: Record<Q130DetectedMode, string> = {
  three_window_decay: "Three-Window Decay",
  advanced: "Advanced Walk-Forward",
  mode5_fullset: "Mode 5 Full-Set Calibration",
  single_pass_replay: "Single-Pass Full Replay",
  portfolio_multi_symbol: "Portfolio Multi-Symbol",
};

function fmtNum(v: number, digits = 2): string {
  return Number.isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "0.00";
}

function fmtUsd(v: number): string {
  return `$${fmtNum(v, 2)}`;
}

function fmtSignedPct(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return "0.00%";
  return `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(digits)}%`;
}

function FrontierSvgChart({
  levels,
  imrCapPct,
}: {
  levels: ReturnType<typeof deriveInstitutionalAnalytics>["leverageMarginFrontier"]["levels"];
  imrCapPct: number;
}) {
  if (levels.length < 2) return null;
  const width = 620;
  const height = 148;
  const padL = 44;
  const padR = 44;
  const padT = 16;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxCagr = Math.max(10, ...levels.map((l) => Math.max(0, l.cagrPct)));
  const maxIm = Math.max(imrCapPct + 10, ...levels.map((l) => l.peakImPct));

  const xOf = (idx: number) => padL + (idx / Math.max(1, levels.length - 1)) * plotW;
  const yCagr = (val: number) => padT + plotH - (Math.max(0, val) / maxCagr) * plotH;
  const yIm = (val: number) => padT + plotH - (Math.max(0, val) / maxIm) * plotH;

  const cagrPath = levels.map((l, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yCagr(l.cagrPct).toFixed(1)}`).join(" ");
  const imPath = levels.map((l, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yIm(l.peakImPct).toFixed(1)}`).join(" ");
  const capY = yIm(imrCapPct);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full"
      style={{ height: 148 }}
      role="img"
      aria-label="Leverage and Margin Frontier (50% to 400% NAV)"
      data-report-frontier-svg
    >
      <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} stroke="var(--line)" strokeWidth="1" />
      <line x1={padL} y1={capY} x2={width - padR} y2={capY} stroke="var(--bad)" strokeDasharray="4 3" strokeWidth="1" />
      <text x={width - padR - 2} y={Math.max(10, capY - 3)} textAnchor="end" fontSize="8.5" fill="var(--bad)" fontFamily="var(--font-mono)">
        IMR cap {imrCapPct.toFixed(0)}%
      </text>
      <path d={cagrPath} fill="none" stroke="var(--role-oos)" strokeWidth="2" />
      <path d={imPath} fill="none" stroke="var(--accent)" strokeDasharray="3 2" strokeWidth="1.5" />
      {levels.map((l, i) => (
        <g key={l.navPct}>
          <circle cx={xOf(i)} cy={yCagr(l.cagrPct)} r="3" fill="var(--role-oos)" />
          <circle cx={xOf(i)} cy={yIm(l.peakImPct)} r="2.5" fill={l.safeWithinImrCap ? "var(--accent)" : "var(--bad)"} />
          <text x={xOf(i)} y={height - 6} textAnchor="middle" fontSize="8.5" fill="var(--ink-faint)" fontFamily="var(--font-mono)">
            {l.navPct}%
          </text>
        </g>
      ))}
    </svg>
  );
}

export function InstitutionalReportSync({ input }: { input: InstitutionalAnalyticsInput }) {
  const analytics = useMemo(() => deriveInstitutionalAnalytics(input), [input]);
  const { accountConfig, summaryKpis, maeMfe, regimeAnalytics, leverageMarginFrontier, portfolioAttribution, diagnostics } = analytics;

  return (
    <section
      className="rr-section rr-keep"
      style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}
      data-institutional-report-sync
      data-q130-mode={analytics.detectedMode}
    >
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <h2 style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-faint)", margin: 0 }}>
          QuantBT 1.3.0 Institutional Analytics Sync · {MODE_LABEL[analytics.detectedMode]}
        </h2>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, color: "var(--ink-soft)" }}>
          {accountConfig.marginMode} {accountConfig.leverage}x · {accountConfig.navPct}% NAV · {accountConfig.execMode} · {accountConfig.omsMode}
        </span>
      </header>

      {!analytics.hasEquityCurve ? (
        <p style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-faint)", margin: 0 }} data-institutional-report-empty>
          No equity points published yet — Summary KPIs, Leverage Frontier, and Regime analytics appear once equity telemetry is attached.
        </p>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(115px, 1fr))",
              gap: 6,
              padding: 8,
              border: "1px solid var(--line-soft)",
              borderRadius: 4,
              background: "var(--paper)",
            }}
            data-report-kpi-grid
          >
            {[
              ["Final Equity", fmtUsd(summaryKpis.finalEquityUsd)],
              ["Total Return", fmtSignedPct(summaryKpis.totalReturnPct)],
              ["CAGR", fmtSignedPct(summaryKpis.cagrPct)],
              ["Sharpe", fmtNum(summaryKpis.sharpe, 3)],
              ["Sortino", fmtNum(summaryKpis.sortino, 3)],
              ["Calmar", fmtNum(summaryKpis.calmar, 2)],
              ["Max Drawdown", `${summaryKpis.maxDrawdownPct.toFixed(2)}%`],
              ["Ulcer Index", fmtNum(summaryKpis.ulcerIndex, 2)],
              ["VaR 95%", fmtSignedPct(summaryKpis.var95Pct)],
              ["CVaR 95%", fmtSignedPct(summaryKpis.cvar95Pct)],
              ["Worst 24h", fmtSignedPct(summaryKpis.worst24hPct)],
              ["Win Rate", `${summaryKpis.winRatePct.toFixed(1)}% (${summaryKpis.tradeCount})`],
              ["Profit Factor", fmtNum(summaryKpis.profitFactor, 2)],
              ["Edge Ratio", maeMfe.summary.count > 0 ? fmtNum(maeMfe.summary.edgeRatio, 2) : "N/A"],
              ["Mean MAE / MFE", maeMfe.summary.count > 0 ? `${maeMfe.summary.meanMaePct.toFixed(2)}% / ${maeMfe.summary.meanMfePct.toFixed(2)}%` : "N/A"],
            ].map(([label, val]) => (
              <div key={label} style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <span style={{ fontSize: 8.5, textTransform: "uppercase", letterSpacing: ".06em", color: "var(--ink-faint)" }}>{label}</span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}>{val}</span>
              </div>
            ))}
          </div>

          <div style={{ border: "1px solid var(--line-soft)", borderRadius: 4, padding: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, textTransform: "uppercase", letterSpacing: ".06em", color: "var(--ink-faint)" }}>
                Leverage &amp; Margin Frontier (50% → 400% NAV @ {accountConfig.leverage}x · Safe Cap {leverageMarginFrontier.imrCapPct.toFixed(0)}% IMR · Recommended {leverageMarginFrontier.recommendedNavPct}% NAV)
              </span>
            </div>
            <FrontierSvgChart levels={leverageMarginFrontier.levels} imrCapPct={leverageMarginFrontier.imrCapPct} />
            <table className="rr-at-table" style={{ marginTop: 4 }}>
              <thead>
                <tr>
                  <th>NAV</th>
                  <th>Final Equity</th>
                  <th>CAGR%</th>
                  <th>Sharpe</th>
                  <th>Calmar</th>
                  <th>Intraday MDD%</th>
                  <th>Peak IM%</th>
                  <th>MMR 5% Cushion</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {leverageMarginFrontier.levels.map((lvl) => (
                  <tr key={lvl.navPct} data-frontier-nav={lvl.navPct}>
                    <td>{lvl.navPct}%</td>
                    <td>{fmtUsd(lvl.finalEquity)}</td>
                    <td>{fmtSignedPct(lvl.cagrPct)}</td>
                    <td>{fmtNum(lvl.sharpe, 3)}</td>
                    <td>{fmtNum(lvl.calmar, 2)}</td>
                    <td>{lvl.intradayMddPct.toFixed(2)}%</td>
                    <td>{lvl.peakImPct.toFixed(2)}%</td>
                    <td>{lvl.mmrCushionX.toFixed(2)}x</td>
                    <td style={{ color: lvl.liquidated ? "var(--bad)" : lvl.safeWithinImrCap ? "var(--role-oos)" : "var(--accent-2)" }}>
                      {lvl.liquidated ? "LIQUIDATED" : lvl.safeWithinImrCap ? "SAFE" : "IMR_OVER_CAP"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 8 }}>
            <div style={{ border: "1px solid var(--line-soft)", borderRadius: 4, padding: 8 }}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, textTransform: "uppercase", letterSpacing: ".06em", color: "var(--ink-faint)" }}>
                QuantBT RI Regime Attribution
              </span>
              <table className="rr-at-table" style={{ marginTop: 4 }}>
                <thead>
                  <tr>
                    <th>Regime</th>
                    <th>Bars</th>
                    <th>Return%</th>
                    <th>Sharpe</th>
                    <th>Fit</th>
                  </tr>
                </thead>
                <tbody>
                  {regimeAnalytics.map((reg) => (
                    <tr key={reg.regime}>
                      <td>{reg.regime}</td>
                      <td>{reg.bars} ({reg.sharePct.toFixed(0)}%)</td>
                      <td>{fmtSignedPct(reg.cumReturnPct)}</td>
                      <td>{fmtNum(reg.sharpe, 2)}</td>
                      <td>{reg.fitScore.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ border: "1px solid var(--line-soft)", borderRadius: 4, padding: 8 }}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, textTransform: "uppercase", letterSpacing: ".06em", color: "var(--ink-faint)" }}>
                Portfolio Attribution &amp; Kernel Audit
              </span>
              <dl style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 10px", margin: "6px 0 0", fontFamily: "var(--font-mono)", fontSize: 9.5 }}>
                <div><dt style={{ color: "var(--ink-faint)" }}>Engine / Mode</dt><dd style={{ margin: 0 }}>{diagnostics.engineVersion} · {diagnostics.detectedMode}</dd></div>
                <div><dt style={{ color: "var(--ink-faint)" }}>Effective-N / Div Ratio</dt><dd style={{ margin: 0 }}>{portfolioAttribution.effectiveN.toFixed(2)} / {portfolioAttribution.diversificationRatio.toFixed(2)}</dd></div>
                <div><dt style={{ color: "var(--ink-faint)" }}>Avg Spearman</dt><dd style={{ margin: 0 }}>{portfolioAttribution.avgPairwiseSpearman.toFixed(3)}</dd></div>
                <div><dt style={{ color: "var(--ink-faint)" }}>Recon Error / Rejected</dt><dd style={{ margin: 0 }}>{diagnostics.reconciliationError.toFixed(4)} / {diagnostics.rejectedFills}</dd></div>
                <div><dt style={{ color: "var(--ink-faint)" }}>Params / Overrides</dt><dd style={{ margin: 0 }}>{diagnostics.paramCount} / {diagnostics.overrideKeys.length}</dd></div>
                <div><dt style={{ color: "var(--ink-faint)" }}>Freeze Digest</dt><dd style={{ margin: 0 }}>{diagnostics.freezeDigest ? diagnostics.freezeDigest.slice(0, 12) : "unset"}</dd></div>
              </dl>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
