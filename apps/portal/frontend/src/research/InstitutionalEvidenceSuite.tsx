/**
 * QuantBT 1.3.0 Consolidated Institutional Evidence Suite.
 *
 * Uses ECharts via Chart wrapper and pure derived analytics from real run
 * equity points, trades/transitions, symbol returns, and declared config.
 */
import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { EChart } from "../charts/EChart";
import { baseOption, chartTokens } from "../charts/theme";
import {
  deriveInstitutionalAnalytics,
  type InstitutionalAnalyticsInput,
  type Q130DetectedMode,
} from "./institutionalAnalytics";

export type Q130HubView =
  | "summary_tv"
  | "account_margin"
  | "regime"
  | "portfolio"
  | "diagnostics";

const VIEW_ITEMS: ReadonlyArray<{ id: Q130HubView; label: string }> = [
  { id: "summary_tv", label: "TradingView & MAE/MFE" },
  { id: "account_margin", label: "Account & Leverage Frontier" },
  { id: "regime", label: "Regime Intelligence" },
  { id: "portfolio", label: "Portfolio & Multi-Symbol" },
  { id: "diagnostics", label: "Params, Freeze & Kernel" },
];

const MODE_BADGE: Record<Q130DetectedMode, { title: string; subtitle: string }> = {
  three_window_decay: { title: "Three-Window Decay", subtitle: "IS / OOS / Sealed Holdout" },
  advanced: { title: "Advanced Walk-Forward", subtitle: "Expanding / Rolling OOS Folds" },
  mode5_fullset: { title: "Mode 5 Full-Set", subtitle: "Development Calibration (No Sealed OOS Claim)" },
  single_pass_replay: { title: "Single-Pass Replay", subtitle: "Full Chronological Fixed-Param Replay" },
  portfolio_multi_symbol: { title: "Portfolio Multi-Symbol", subtitle: "Shared-Account Cross-Symbol Allocation" },
};

const fmtUsd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtPct = (v: number, digits = 2) => `${v >= 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(digits)}%`;
const fmtNum = (v: number, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : "0.00");

function formatParamSpec(v: unknown): string {
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if ((o.kind === "int_range" || o.kind === "float_range") && o.low !== undefined && o.high !== undefined) {
      return `${String(o.low)} .. ${String(o.high)}${o.step !== undefined ? ` · step ${String(o.step)}` : ""}`;
    }
    if (o.kind === "fixed" && o.value !== undefined) {
      return `fixed: ${String(o.value)}`;
    }
    if (o.kind === "categorical" && Array.isArray(o.choices)) {
      return `choices: ${o.choices.map((c) => String(c)).join(", ")}`;
    }
    return JSON.stringify(v);
  }
  return String(v);
}

function KpiTile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div
      className="flex min-w-[125px] flex-1 flex-col gap-0.5 rounded-[5px] border px-2.5 py-1.5"
      style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}
    >
      <span className="mono text-[9px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
        {label}
      </span>
      <span className="mono text-[13px] font-semibold" style={{ color: tone ?? "var(--ink)" }}>
        {value}
      </span>
    </div>
  );
}

export interface WindowBandHighlight {
  label: string;
  startMs: number;
  endMs: number;
  color?: string;
}

export function InstitutionalEvidenceSuite({
  input,
  bands,
}: {
  input: InstitutionalAnalyticsInput;
  bands?: readonly WindowBandHighlight[];
}) {
  const analytics = useMemo(() => deriveInstitutionalAnalytics(input), [input]);
  const [view, setView] = useState<Q130HubView>("summary_tv");
  const [logScale, setLogScale] = useState(false);
  const [corrMetric, setCorrMetric] = useState<"spearman" | "pearson">("spearman");
  const [selectedRegime, setSelectedRegime] = useState<string | null>(null);

  const tokens = chartTokens();
  const modeInfo = MODE_BADGE[analytics.detectedMode];

  const equityOption = useMemo<EChartsOption>(() => {
    const { rollingSeries } = analytics;
    const seriesData = rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.equity[i]]);
    const ddData = rollingSeries.tsMs.map((ts, i) => [ts, -(rollingSeries.drawdownPct[i] ?? 0)]);
    const markAreas = (bands ?? [])
      .filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs) && b.endMs > b.startMs)
      .map((b) => [
        { name: b.label, xAxis: b.startMs, itemStyle: { color: b.color ?? "rgba(70,130,180,0.08)" } },
        { xAxis: b.endMs },
      ]);

    return baseOption({
      grid: { left: 60, right: 56, top: 36, bottom: 48, containLabel: true },
      xAxis: { type: "time" },
      yAxis: [
        { type: logScale ? "log" : "value", name: "Equity ($)", scale: true },
        { type: "value", name: "DD %", max: 0, splitLine: { show: false } },
      ],
      series: [
        {
          name: "Equity",
          type: "line",
          yAxisIndex: 0,
          showSymbol: false,
          smooth: false,
          lineStyle: { width: 2, color: tokens.accent },
          data: seriesData,
          markArea: markAreas.length > 0 ? { silent: true, data: markAreas as never } : undefined,
        },
        {
          name: "Drawdown %",
          type: "line",
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 1.2, color: tokens.bad, type: "dashed" },
          areaStyle: { opacity: 0.08, color: tokens.bad },
          data: ddData,
        },
      ],
    });
  }, [analytics, bands, logScale, tokens.accent, tokens.bad]);

  const rollingOption = useMemo<EChartsOption>(() => {
    const { rollingSeries } = analytics;
    return baseOption({
      xAxis: { type: "time" },
      yAxis: [
        { type: "value", name: "Sharpe" },
        { type: "value", name: "Ann Vol %", splitLine: { show: false } },
      ],
      series: [
        {
          name: "Rolling Sharpe",
          type: "line",
          yAxisIndex: 0,
          showSymbol: false,
          lineStyle: { width: 1.8, color: tokens.good },
          data: rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.rollingSharpe[i]]),
        },
        {
          name: "Rolling Vol %",
          type: "line",
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 1.4, color: tokens.inkFaint },
          data: rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.rollingVolPct[i]]),
        },
      ],
    });
  }, [analytics, tokens.good, tokens.inkFaint]);

  const maeMfeOption = useMemo<EChartsOption>(() => {
    const winners = analytics.maeMfe.points.filter((p) => p.netPnl > 0).map((p) => [p.maePct, p.mfePct, p.id]);
    const losers = analytics.maeMfe.points.filter((p) => p.netPnl <= 0).map((p) => [p.maePct, p.mfePct, p.id]);
    return baseOption({
      dataZoom: undefined,
      xAxis: { type: "value", name: "MAE (%)" },
      yAxis: { type: "value", name: "MFE (%)" },
      tooltip: { trigger: "item" },
      series: [
        { name: "Winners", type: "scatter", symbolSize: 7, itemStyle: { color: tokens.good }, data: winners },
        { name: "Losers", type: "scatter", symbolSize: 7, itemStyle: { color: tokens.bad }, data: losers },
      ],
    });
  }, [analytics.maeMfe.points, tokens.bad, tokens.good]);

  const frontierOption = useMemo<EChartsOption>(() => {
    const lvls = analytics.leverageMarginFrontier.levels;
    return baseOption({
      dataZoom: undefined,
      xAxis: { type: "category", data: lvls.map((l) => `${l.navPct}%`) },
      yAxis: [
        { type: "value", name: "CAGR / MDD %" },
        { type: "value", name: "Peak IM %", splitLine: { show: false } },
      ],
      series: [
        { name: "CAGR %", type: "bar", yAxisIndex: 0, itemStyle: { color: tokens.good }, data: lvls.map((l) => l.cagrPct) },
        { name: "Intraday MDD %", type: "line", yAxisIndex: 0, itemStyle: { color: tokens.bad }, data: lvls.map((l) => l.intradayMddPct) },
        {
          name: "Peak IM %",
          type: "line",
          yAxisIndex: 1,
          lineStyle: { type: "dashed", width: 2, color: tokens.accent },
          data: lvls.map((l) => l.peakImPct),
          markLine: {
            silent: true,
            symbol: "none",
            data: [{ yAxis: analytics.leverageMarginFrontier.imrCapPct, name: "IMR Cap" }],
            lineStyle: { color: tokens.bad, type: "dotted" },
          },
        },
      ],
    });
  }, [analytics.leverageMarginFrontier, tokens.accent, tokens.bad, tokens.good]);

  const regimeOption = useMemo<EChartsOption>(() => {
    const regs = analytics.regimeAnalytics;
    return baseOption({
      dataZoom: undefined,
      xAxis: { type: "category", data: regs.map((r) => r.regime) },
      yAxis: [
        { type: "value", name: "Cum Return %" },
        { type: "value", name: "Fit Score", max: 100, min: 0, splitLine: { show: false } },
      ],
      series: [
        { name: "Cum Return %", type: "bar", yAxisIndex: 0, itemStyle: { color: tokens.accent }, data: regs.map((r) => r.cumReturnPct) },
        { name: "Fit Score", type: "line", yAxisIndex: 1, itemStyle: { color: tokens.good }, data: regs.map((r) => r.fitScore) },
      ],
    });
  }, [analytics.regimeAnalytics, tokens.accent, tokens.good]);

  const corrHeatmapOption = useMemo<EChartsOption>(() => {
    const syms = analytics.portfolioAttribution.symbols.map((s) => s.symbol);
    const cells = corrMetric === "spearman" ? analytics.portfolioAttribution.spearmanMatrix : analytics.portfolioAttribution.pearsonMatrix;
    const idxMap = new Map(syms.map((s, i) => [s, i]));
    return baseOption({
      dataZoom: undefined,
      tooltip: { position: "top", trigger: "item" },
      xAxis: { type: "category", data: syms, splitArea: { show: true } },
      yAxis: { type: "category", data: syms, splitArea: { show: true } },
      visualMap: { min: -1, max: 1, calculable: true, orient: "horizontal", left: "center", bottom: 0 },
      series: [
        {
          name: corrMetric === "spearman" ? "Spearman" : "Pearson",
          type: "heatmap",
          data: cells.map((c) => [idxMap.get(c.col) ?? 0, idxMap.get(c.row) ?? 0, c.value]),
          label: { show: syms.length <= 6 },
        },
      ],
    });
  }, [analytics.portfolioAttribution, corrMetric]);

  const { summaryKpis, accountConfig, diagnostics } = analytics;

  return (
    <section
      className="flex flex-col gap-3 rounded-[8px] border px-4 py-3.5"
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)" }}
      data-q130-hub
      data-q130-detected-mode={analytics.detectedMode}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: "var(--line-soft)" }}>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="mono text-[10px] font-semibold uppercase tracking-[.08em]" style={{ color: "var(--accent)" }}>
            QuantBT 1.3.0 Institutional Hub
          </span>
          <span className="mono rounded-[4px] border px-2 py-0.5 text-[10px]" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>
            {modeInfo.title} · {modeInfo.subtitle}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="QuantBT 1.3.0 Institutional Analytics Views">
          {VIEW_ITEMS.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-q130-view={item.id}
                data-selected={active}
                onClick={() => setView(item.id)}
                className="mono rounded-[5px] border px-2.5 py-1 text-[10px]"
                style={{
                  borderColor: active ? "var(--accent)" : "var(--line)",
                  background: active ? "var(--accent-soft)" : "var(--paper)",
                  color: active ? "var(--accent)" : "var(--ink-soft)",
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {!analytics.hasEquityCurve && view !== "diagnostics" && view !== "account_margin" ? (
        <p className="mono rounded-[6px] border border-dashed px-3 py-4 text-[11px]" style={{ borderColor: "var(--line)", color: "var(--ink-faint)" }} data-q130-empty>
          No equity points published yet for this run — institutional charts activate once series telemetry is emitted.
        </p>
      ) : null}

      {view === "summary_tv" && analytics.hasEquityCurve ? (
        <div className="flex flex-col gap-3" data-q130-panel="summary_tv">
          <div className="flex flex-wrap gap-2" data-tv-kpis>
            <KpiTile label="Final Equity" value={fmtUsd(summaryKpis.finalEquityUsd)} />
            <KpiTile label="Total Return" value={fmtPct(summaryKpis.totalReturnPct)} tone={summaryKpis.totalReturnPct >= 0 ? "var(--good)" : "var(--bad)"} />
            <KpiTile label="CAGR" value={fmtPct(summaryKpis.cagrPct)} />
            <KpiTile label="Sharpe / Sortino" value={`${fmtNum(summaryKpis.sharpe, 2)} / ${fmtNum(summaryKpis.sortino, 2)}`} />
            <KpiTile label="Calmar / Omega" value={`${fmtNum(summaryKpis.calmar, 2)} / ${fmtNum(summaryKpis.omega, 2)}`} />
            <KpiTile label="Max Drawdown" value={`${summaryKpis.maxDrawdownPct.toFixed(2)}%`} tone="var(--bad)" />
            <KpiTile label="VaR95 / CVaR95" value={`${fmtPct(summaryKpis.var95Pct)} / ${fmtPct(summaryKpis.cvar95Pct)}`} />
            <KpiTile label="Win Rate / PF" value={`${summaryKpis.winRatePct.toFixed(1)}% · ${fmtNum(summaryKpis.profitFactor, 2)}`} />
          </div>

          <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="mono text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                Adaptive Equity &amp; Drawdown Curve ({modeInfo.title})
              </span>
              <button
                type="button"
                data-scale-toggle
                onClick={() => setLogScale((v) => !v)}
                className="mono rounded-[4px] border px-2 py-0.5 text-[9.5px]"
                style={{ borderColor: "var(--line)", color: "var(--ink-soft)" }}
              >
                {logScale ? "Scale: Log" : "Scale: Linear"}
              </button>
            </div>
            <EChart option={equityOption} height={260} group="q130-summary" />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
              <span className="mono text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                Rolling Sharpe &amp; Volatility
              </span>
              <EChart option={rollingOption} height={210} group="q130-summary" />
            </div>
            <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
              <div className="mb-1 flex items-center justify-between">
                <span className="mono text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                  MAE% vs MFE% Excursions ({analytics.maeMfe.summary.count} trades)
                </span>
                <span className="mono text-[9.5px]" style={{ color: "var(--ink-soft)" }}>
                  Edge Ratio {fmtNum(analytics.maeMfe.summary.edgeRatio, 2)} · Capture {(analytics.maeMfe.summary.captureEfficiency * 100).toFixed(0)}%
                </span>
              </div>
              {analytics.maeMfe.points.length > 0 ? (
                <EChart option={maeMfeOption} height={210} />
              ) : (
                <p className="mono py-12 text-center text-[10px]" style={{ color: "var(--ink-faint)" }}>
                  No closed trade excursion telemetry emitted for this run.
                </p>
              )}
            </div>
          </div>

          {analytics.monthlyReturns.years.length > 0 ? (
            <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }} data-q130-monthly>
              <span className="mono mb-1.5 block text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                Monthly Return Attribution (%)
              </span>
              <table className="w-full border-collapse text-right font-mono text-[10px]">
                <thead>
                  <tr style={{ color: "var(--ink-faint)" }}>
                    <th className="py-1 text-left">Year</th>
                    {["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m) => (
                      <th key={m} className="px-1.5 py-1">{m}</th>
                    ))}
                    <th className="px-1.5 py-1">YTD</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.monthlyReturns.years.map((yr) => (
                    <tr key={yr.year} className="border-t" style={{ borderColor: "var(--line-soft)" }}>
                      <td className="py-1 text-left font-semibold">{yr.year}</td>
                      {["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m) => {
                        const val = yr.months[m];
                        return (
                          <td key={m} className="px-1.5 py-1" style={{ color: val === undefined ? "var(--ink-faint)" : val >= 0 ? "var(--good)" : "var(--bad)" }}>
                            {val === undefined ? "—" : val.toFixed(1)}
                          </td>
                        );
                      })}
                      <td className="px-1.5 py-1 font-semibold" style={{ color: yr.ytdPct >= 0 ? "var(--good)" : "var(--bad)" }}>
                        {fmtPct(yr.ytdPct, 1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {view === "account_margin" ? (
        <div className="flex flex-col gap-3" data-q130-panel="account_margin">
          <div className="flex flex-wrap gap-2">
            <KpiTile label="Initial Capital" value={fmtUsd(accountConfig.initialCapitalUsd)} />
            <KpiTile label="Margin / Leverage" value={`${accountConfig.marginMode} ${accountConfig.leverage}x`} />
            <KpiTile label="NAV Alloc / OMS" value={`${accountConfig.navPct}% · ${accountConfig.omsMode}`} />
            <KpiTile label="Exec Mode" value={accountConfig.execMode} />
            <KpiTile label="Maker / Taker / Slip" value={`${accountConfig.makerFeeBps} / ${accountConfig.takerFeeBps} / ${accountConfig.slippageBps} bps`} />
            <KpiTile label="Recommended NAV" value={`${analytics.leverageMarginFrontier.recommendedNavPct}%`} tone="var(--accent)" />
          </div>
          {analytics.hasEquityCurve ? (
            <>
              <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
                <span className="mono mb-1 block text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                  Leverage &amp; Margin Frontier (50% → 400% NAV · IMR Cap {analytics.leverageMarginFrontier.imrCapPct}%)
                </span>
                <EChart option={frontierOption} height={240} />
              </div>
              <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
                <table className="w-full border-collapse text-right font-mono text-[10px]">
                  <thead>
                    <tr style={{ color: "var(--ink-faint)" }}>
                      <th className="py-1 text-left">NAV%</th>
                      <th className="px-2 py-1">Final Equity</th>
                      <th className="px-2 py-1">CAGR%</th>
                      <th className="px-2 py-1">Sharpe</th>
                      <th className="px-2 py-1">Calmar</th>
                      <th className="px-2 py-1">1h MDD%</th>
                      <th className="px-2 py-1">P99 / Peak IM%</th>
                      <th className="px-2 py-1">MMR Cushion</th>
                      <th className="px-2 py-1">Scaled AUM</th>
                      <th className="px-2 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.leverageMarginFrontier.levels.map((lvl) => (
                      <tr key={lvl.navPct} className="border-t" style={{ borderColor: "var(--line-soft)" }}>
                        <td className="py-1 text-left font-semibold">{lvl.navPct}%</td>
                        <td className="px-2 py-1">{fmtUsd(lvl.finalEquity)}</td>
                        <td className="px-2 py-1">{fmtPct(lvl.cagrPct)}</td>
                        <td className="px-2 py-1">{fmtNum(lvl.sharpe, 3)}</td>
                        <td className="px-2 py-1">{fmtNum(lvl.calmar, 2)}</td>
                        <td className="px-2 py-1">{lvl.intradayMddPct.toFixed(2)}%</td>
                        <td className="px-2 py-1">{lvl.p99ImPct.toFixed(1)}% / {lvl.peakImPct.toFixed(1)}%</td>
                        <td className="px-2 py-1">{lvl.mmrCushionX.toFixed(2)}x</td>
                        <td className="px-2 py-1">{fmtUsd(lvl.scaledAumCapacityUsd)}</td>
                        <td className="px-2 py-1" style={{ color: lvl.liquidated ? "var(--bad)" : lvl.safeWithinImrCap ? "var(--good)" : "var(--accent)" }}>
                          {lvl.liquidated ? "LIQUIDATED" : lvl.safeWithinImrCap ? "SAFE" : "OVER_CAP"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {view === "regime" && analytics.hasEquityCurve ? (
        <div className="flex flex-col gap-3" data-q130-panel="regime">
          <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
            <span className="mono mb-1 block text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
              QuantBT Regime Intelligence Breakdown
            </span>
            <EChart option={regimeOption} height={220} />
          </div>
          <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
            <table className="w-full border-collapse text-right font-mono text-[10px]">
              <thead>
                <tr style={{ color: "var(--ink-faint)" }}>
                  <th className="py-1 text-left">Regime</th>
                  <th className="px-2 py-1">Bars (Share)</th>
                  <th className="px-2 py-1">Cum Return</th>
                  <th className="px-2 py-1">Sharpe</th>
                  <th className="px-2 py-1">Win%</th>
                  <th className="px-2 py-1">Avg bps</th>
                  <th className="px-2 py-1">Max DD%</th>
                  <th className="px-2 py-1">Fit Score</th>
                </tr>
              </thead>
              <tbody>
                {analytics.regimeAnalytics.map((reg) => (
                  <tr
                    key={reg.regime}
                    onClick={() => setSelectedRegime((prev) => (prev === reg.regime ? null : reg.regime))}
                    className="cursor-pointer border-t"
                    style={{
                      borderColor: "var(--line-soft)",
                      background: selectedRegime === reg.regime ? "var(--accent-soft)" : undefined,
                    }}
                  >
                    <td className="py-1 text-left font-semibold">{reg.regime}</td>
                    <td className="px-2 py-1">{reg.bars} ({reg.sharePct.toFixed(1)}%)</td>
                    <td className="px-2 py-1" style={{ color: reg.cumReturnPct >= 0 ? "var(--good)" : "var(--bad)" }}>
                      {fmtPct(reg.cumReturnPct)}
                    </td>
                    <td className="px-2 py-1">{fmtNum(reg.sharpe, 2)}</td>
                    <td className="px-2 py-1">{reg.winRatePct.toFixed(1)}%</td>
                    <td className="px-2 py-1">{reg.avgReturnBps.toFixed(2)}</td>
                    <td className="px-2 py-1">{reg.maxDrawdownPct.toFixed(2)}%</td>
                    <td className="px-2 py-1 font-semibold">{reg.fitScore.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {view === "portfolio" && analytics.hasEquityCurve ? (
        <div className="flex flex-col gap-3" data-q130-panel="portfolio">
          <div className="flex flex-wrap gap-2">
            <KpiTile label="Symbols Active" value={String(analytics.portfolioAttribution.symbols.length)} />
            <KpiTile label="Effective-N" value={fmtNum(analytics.portfolioAttribution.effectiveN, 2)} />
            <KpiTile label="Diversification Ratio" value={fmtNum(analytics.portfolioAttribution.diversificationRatio, 2)} />
            <KpiTile label="Avg Pairwise Spearman" value={fmtNum(analytics.portfolioAttribution.avgPairwiseSpearman, 3)} />
          </div>
          <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="mono text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                Cross-Symbol Return Dependence Heatmap
              </span>
              <div className="flex gap-1">
                {(["spearman", "pearson"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-corr-metric={m}
                    onClick={() => setCorrMetric(m)}
                    className="mono rounded-[4px] border px-2 py-0.5 text-[9.5px] uppercase"
                    style={{
                      borderColor: corrMetric === m ? "var(--accent)" : "var(--line)",
                      color: corrMetric === m ? "var(--accent)" : "var(--ink-soft)",
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <EChart option={corrHeatmapOption} height={220} />
          </div>
          <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
            <table className="w-full border-collapse text-right font-mono text-[10px]">
              <thead>
                <tr style={{ color: "var(--ink-faint)" }}>
                  <th className="py-1 text-left">Symbol</th>
                  <th className="px-2 py-1">Weight%</th>
                  <th className="px-2 py-1">Risk Contrib%</th>
                  <th className="px-2 py-1">Return%</th>
                  <th className="px-2 py-1">Sharpe</th>
                  <th className="px-2 py-1">Max DD%</th>
                  <th className="px-2 py-1">Ann Vol%</th>
                </tr>
              </thead>
              <tbody>
                {analytics.portfolioAttribution.symbols.map((sym) => (
                  <tr key={sym.symbol} className="border-t" style={{ borderColor: "var(--line-soft)" }}>
                    <td className="py-1 text-left font-semibold">{sym.symbol}</td>
                    <td className="px-2 py-1">{sym.weightPct.toFixed(1)}%</td>
                    <td className="px-2 py-1">{sym.riskContributionPct.toFixed(1)}%</td>
                    <td className="px-2 py-1" style={{ color: sym.totalReturnPct >= 0 ? "var(--good)" : "var(--bad)" }}>{fmtPct(sym.totalReturnPct)}</td>
                    <td className="px-2 py-1">{fmtNum(sym.sharpe, 2)}</td>
                    <td className="px-2 py-1">{sym.maxDrawdownPct.toFixed(2)}%</td>
                    <td className="px-2 py-1">{sym.annVolPct.toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {view === "diagnostics" ? (
        <div className="flex flex-col gap-3" data-q130-panel="diagnostics">
          <div className="flex flex-wrap gap-2">
            <KpiTile label="Engine Version" value={diagnostics.engineVersion} />
            <KpiTile label="Protocol / Mode" value={diagnostics.detectedMode} />
            <KpiTile label="Params Declared" value={String(diagnostics.paramCount)} />
            <KpiTile label="Config Overrides" value={String(diagnostics.overrideKeys.length)} />
            <KpiTile label="Recon Error" value={diagnostics.reconciliationError.toFixed(4)} />
            <KpiTile label="Rejected Fills" value={String(diagnostics.rejectedFills)} />
            <KpiTile label="Freeze Digest" value={diagnostics.freezeDigest ? diagnostics.freezeDigest.slice(0, 14) : "unset"} />
          </div>
          {diagnostics.paramCount > 0 ? (
            <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
              <span className="mono mb-1 block text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
                Declared / Frozen Parameter Set
              </span>
              <table className="w-full border-collapse text-left font-mono text-[10px]">
                <tbody>
                  {Object.entries(diagnostics.declaredParams).map(([k, v]) => (
                    <tr key={k} className="border-t" style={{ borderColor: "var(--line-soft)" }}>
                      <th className="py-1 pr-3 font-medium" style={{ color: "var(--ink-faint)" }}>{k}</th>
                      <td className="py-1">{formatParamSpec(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
