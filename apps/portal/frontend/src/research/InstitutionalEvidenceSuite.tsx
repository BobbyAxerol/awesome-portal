/**
 * QuantBT 1.3.0 Consolidated Institutional Evidence Suite.
 *
 * Uses ECharts via Chart wrapper and pure derived analytics from real run
 * equity points, benchmark curves, trades/campaigns, symbol/cohort returns,
 * and declared run metadata.
 */
import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { EChart } from "../charts/EChart";
import { baseOption, chartTokens } from "../charts/theme";
import { withAlpha } from "../styles/tokens";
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

const REGIME_ALPHA: Record<string, { role: "good" | "inkFaint" | "bad"; alpha: number }> = {
  trend_up_low_vol: { role: "good", alpha: 0.14 },
  trend_up_high_vol: { role: "good", alpha: 0.22 },
  range_low_vol: { role: "inkFaint", alpha: 0.14 },
  trend_down_high_vol: { role: "bad", alpha: 0.18 },
  stress_drawdown: { role: "bad", alpha: 0.26 },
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
      className="flex min-w-[122px] flex-1 flex-col gap-0.5 rounded-[5px] border px-2.5 py-1.5"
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

function ChartCard({
  title,
  badge,
  rightControl,
  children,
}: {
  title: string;
  badge?: string;
  rightControl?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="mono text-[10px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
          {title}
        </span>
        <div className="flex items-center gap-2">
          {badge ? (
            <span className="mono text-[9.5px]" style={{ color: "var(--ink-soft)" }}>
              {badge}
            </span>
          ) : null}
          {rightControl}
        </div>
      </div>
      {children}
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
  const [seasonMode, setSeasonMode] = useState<"weekday" | "hour">("weekday");
  const [corrMetric, setCorrMetric] = useState<"spearman" | "pearson">("spearman");
  const [selectedRegime, setSelectedRegime] = useState<string | null>(null);

  const tokens = chartTokens();
  const modeInfo = MODE_BADGE[analytics.detectedMode];

  // ============================ TAB 1 OPTIONS ============================
  const equityOption = useMemo<EChartsOption>(() => {
    const { rollingSeries } = analytics;
    const seriesData = rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.equity[i]]);
    const benchData = rollingSeries.tsMs
      .map((ts, i) => (rollingSeries.benchmarkEquity[i] !== null ? [ts, rollingSeries.benchmarkEquity[i]] : null))
      .filter((pt): pt is [number, number] => pt !== null);
    const ddData = rollingSeries.tsMs.map((ts, i) => [ts, -(rollingSeries.drawdownPct[i] ?? 0)]);
    const markAreas = (bands ?? [])
      .filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs) && b.endMs > b.startMs)
      .map((b) => [
        { name: b.label, xAxis: b.startMs, itemStyle: { color: b.color ?? withAlpha(tokens.accent, 0.08) } },
        { xAxis: b.endMs },
      ]);

    const series: EChartsOption["series"] = [
      {
        name: "Strategy Equity",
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
    ];
    if (benchData.length >= 2) {
      series.splice(1, 0, {
        name: "Benchmark (Rebased)",
        type: "line",
        yAxisIndex: 0,
        showSymbol: false,
        lineStyle: { width: 1.3, color: tokens.inkFaint, type: "dotted" },
        data: benchData,
      });
    }

    return baseOption({
      grid: { left: 60, right: 58, top: 48, bottom: 46, containLabel: true },
      xAxis: { type: "time", axisLabel: { hideOverlap: true, margin: 10 } },
      yAxis: [
        { type: logScale ? "log" : "value", name: "Equity ($)", scale: true },
        { type: "value", name: "DD %", max: 0, splitLine: { show: false } },
      ],
      series,
    });
  }, [analytics, bands, logScale, tokens.accent, tokens.bad, tokens.inkFaint]);

  const rollingOption = useMemo<EChartsOption>(() => {
    const { rollingSeries } = analytics;
    return baseOption({
      grid: { left: 56, right: 56, top: 48, bottom: 42, containLabel: true },
      xAxis: { type: "time", axisLabel: { hideOverlap: true, margin: 10 } },
      yAxis: [
        { type: "value", name: "Sharpe / Sortino" },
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
          name: "Rolling Sortino",
          type: "line",
          yAxisIndex: 0,
          showSymbol: false,
          lineStyle: { width: 1.4, color: tokens.accent, type: "dotted" },
          data: rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.rollingSortino[i]]),
        },
        {
          name: "Rolling Vol %",
          type: "line",
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 1.3, color: tokens.inkFaint },
          data: rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.rollingVolPct[i]]),
        },
      ],
    });
  }, [analytics, tokens.accent, tokens.good, tokens.inkFaint]);

  const maeMfeOption = useMemo<EChartsOption>(() => {
    const winners = analytics.maeMfe.points.filter((p) => p.netPnl > 0).map((p) => [p.maePct, p.mfePct, p.id]);
    const losers = analytics.maeMfe.points.filter((p) => p.netPnl <= 0).map((p) => [p.maePct, p.mfePct, p.id]);
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 24, top: 38, bottom: 42, containLabel: true },
      xAxis: { type: "value", name: "MAE (%)", nameLocation: "middle", nameGap: 25 },
      yAxis: { type: "value", name: "MFE (%)", nameLocation: "middle", nameGap: 38 },
      tooltip: { trigger: "item" },
      series: [
        { name: "Positive", type: "scatter", symbolSize: 8, itemStyle: { color: tokens.good }, data: winners },
        { name: "Negative", type: "scatter", symbolSize: 8, itemStyle: { color: tokens.bad }, data: losers },
      ],
    });
  }, [analytics.maeMfe.points, tokens.bad, tokens.good]);

  const edgeHorizonOption = useMemo<EChartsOption>(() => {
    const rows = analytics.edgeRatioByHorizon;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 56, top: 48, bottom: 38, containLabel: true },
      xAxis: { type: "category", data: rows.map((r) => r.label) },
      yAxis: [
        { type: "value", name: "E-Ratio" },
        { type: "value", name: "Mean MFE / MAE %", splitLine: { show: false } },
      ],
      series: [
        {
          name: "Edge Ratio",
          type: "bar",
          yAxisIndex: 0,
          itemStyle: { color: tokens.accent },
          data: rows.map((r) => r.edgeRatio),
          markLine: {
            silent: true,
            symbol: "none",
            data: [{ yAxis: 1, name: "Parity 1.0" }],
            lineStyle: { color: tokens.inkFaint, type: "dashed" },
          },
        },
        { name: "Mean MFE %", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.good }, data: rows.map((r) => r.meanMfePct) },
        { name: "Mean |MAE| %", type: "line", yAxisIndex: 1, lineStyle: { width: 1.6, color: tokens.bad, type: "dashed" }, data: rows.map((r) => r.meanMaePct) },
      ],
    });
  }, [analytics.edgeRatioByHorizon, tokens.accent, tokens.bad, tokens.good, tokens.inkFaint]);

  const returnDistOption = useMemo<EChartsOption>(() => {
    const bins = analytics.returnDistribution.bins;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 54, right: 20, top: 38, bottom: 46, containLabel: true },
      xAxis: { type: "category", data: bins.map((b) => b.label), axisLabel: { rotate: 30 } },
      yAxis: { type: "value", name: "Bars" },
      series: [
        {
          name: "Bar Count",
          type: "bar",
          data: bins.map((b) => ({
            value: b.count,
            itemStyle: { color: b.isNeutral ? tokens.inkFaint : b.isNegative ? tokens.bad : tokens.good },
          })),
        },
      ],
    });
  }, [analytics.returnDistribution.bins, tokens.bad, tokens.good, tokens.inkFaint]);

  const ddEpisodesOption = useMemo<EChartsOption>(() => {
    const eps = analytics.drawdownEpisodes.slice(0, 8);
    return baseOption({
      dataZoom: undefined,
      grid: { left: 54, right: 54, top: 48, bottom: 38, containLabel: true },
      xAxis: { type: "category", data: eps.map((_, i) => `DD#${i + 1}`) },
      yAxis: [
        { type: "value", name: "Depth %" },
        { type: "value", name: "Duration (bars)", splitLine: { show: false } },
      ],
      series: [
        { name: "Depth %", type: "bar", yAxisIndex: 0, itemStyle: { color: tokens.bad }, data: eps.map((e) => e.depthPct) },
        { name: "Duration Bars", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.accent }, data: eps.map((e) => e.durationBars) },
      ],
    });
  }, [analytics.drawdownEpisodes, tokens.accent, tokens.bad]);

  const seasonalityOption = useMemo<EChartsOption>(() => {
    const buckets = seasonMode === "weekday" ? analytics.seasonality.byWeekday : analytics.seasonality.byHourUtc;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 54, right: 54, top: 48, bottom: 40, containLabel: true },
      xAxis: { type: "category", data: buckets.map((b) => b.key), axisLabel: seasonMode === "hour" ? { rotate: 45 } : undefined },
      yAxis: [
        { type: "value", name: "Avg bps" },
        { type: "value", name: "Win %", min: 0, max: 100, splitLine: { show: false } },
      ],
      series: [
        {
          name: "Avg bps",
          type: "bar",
          yAxisIndex: 0,
          data: buckets.map((b) => ({ value: b.avgBps, itemStyle: { color: b.avgBps >= 0 ? tokens.good : tokens.bad } })),
        },
        { name: "Win %", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.accent }, data: buckets.map((b) => b.winPct) },
      ],
    });
  }, [analytics.seasonality, seasonMode, tokens.accent, tokens.bad, tokens.good]);

  // ============================ TAB 2 OPTIONS ============================
  const frontierOption = useMemo<EChartsOption>(() => {
    const lvls = analytics.leverageMarginFrontier.levels;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 56, top: 50, bottom: 38, containLabel: true },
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

  const frontierEfficiencyOption = useMemo<EChartsOption>(() => {
    const lvls = analytics.leverageMarginFrontier.levels;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 56, top: 50, bottom: 38, containLabel: true },
      xAxis: { type: "category", data: lvls.map((l) => `${l.navPct}%`) },
      yAxis: [
        { type: "value", name: "Calmar" },
        { type: "value", name: "MMR Cushion (x)", splitLine: { show: false } },
      ],
      series: [
        { name: "Calmar Ratio", type: "line", yAxisIndex: 0, lineStyle: { width: 2.2, color: tokens.good }, data: lvls.map((l) => l.calmar) },
        { name: "MMR Cushion (x)", type: "bar", yAxisIndex: 1, itemStyle: { color: tokens.accent }, data: lvls.map((l) => l.mmrCushionX) },
      ],
    });
  }, [analytics.leverageMarginFrontier.levels, tokens.accent, tokens.good]);

  const costSensitivityOption = useMemo<EChartsOption>(() => {
    const rows = analytics.costSensitivity;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 56, top: 50, bottom: 38, containLabel: true },
      xAxis: { type: "category", data: rows.map((r) => `${r.feeSlipBps} bps`) },
      yAxis: [
        { type: "value", name: "CAGR %" },
        { type: "value", name: "Sharpe", splitLine: { show: false } },
      ],
      series: [
        { name: "Net CAGR %", type: "bar", yAxisIndex: 0, itemStyle: { color: tokens.accent }, data: rows.map((r) => r.cagrPct) },
        { name: "Sharpe", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.good }, data: rows.map((r) => r.sharpe) },
      ],
    });
  }, [analytics.costSensitivity, tokens.accent, tokens.good]);

  const marginTimelineOption = useMemo<EChartsOption>(() => {
    const mt = analytics.marginTimeline;
    return baseOption({
      grid: { left: 56, right: 56, top: 50, bottom: 42, containLabel: true },
      xAxis: { type: "time", axisLabel: { hideOverlap: true, margin: 10 } },
      yAxis: [
        { type: "value", name: "IM %" },
        { type: "value", name: "MMR Cushion (x)", splitLine: { show: false } },
      ],
      series: [
        { name: "Current IM %", type: "line", yAxisIndex: 0, showSymbol: false, lineStyle: { width: 1.8, color: tokens.accent }, data: mt.tsMs.map((ts, i) => [ts, mt.currentImPct[i]]) },
        { name: "Safe Rec IM %", type: "line", yAxisIndex: 0, showSymbol: false, lineStyle: { width: 1.5, color: tokens.good, type: "dashed" }, data: mt.tsMs.map((ts, i) => [ts, mt.recommendedImPct[i]]) },
        { name: "MMR Cushion (x)", type: "line", yAxisIndex: 1, showSymbol: false, lineStyle: { width: 1.3, color: tokens.inkFaint }, data: mt.tsMs.map((ts, i) => [ts, mt.mmrCushionX[i]]) },
      ],
    });
  }, [analytics.marginTimeline, tokens.accent, tokens.good, tokens.inkFaint]);

  // ============================ TAB 3 OPTIONS ============================
  const regimePaintedEquityOption = useMemo<EChartsOption>(() => {
    const { rollingSeries, regimeSpans } = analytics;
    const areas = regimeSpans.map((sp) => {
      const highlighted = selectedRegime === null || selectedRegime === sp.regime;
      const spec = REGIME_ALPHA[sp.regime];
      const baseColor = spec ? withAlpha(tokens[spec.role], spec.alpha) : withAlpha(tokens.inkFaint, 0.12);
      return [
        { xAxis: sp.startMs, itemStyle: { color: highlighted ? baseColor : withAlpha(tokens.ink, 0.015) } },
        { xAxis: sp.endMs },
      ];
    });
    return baseOption({
      grid: { left: 58, right: 24, top: 48, bottom: 42, containLabel: true },
      xAxis: { type: "time", axisLabel: { hideOverlap: true, margin: 10 } },
      yAxis: { type: "value", name: "Equity ($)", scale: true },
      series: [
        {
          name: selectedRegime ? `Equity · Highlighting ${selectedRegime}` : "Equity (Regime Painted)",
          type: "line",
          showSymbol: false,
          lineStyle: { width: 2, color: tokens.accent },
          data: rollingSeries.tsMs.map((ts, i) => [ts, rollingSeries.equity[i]]),
          markArea: areas.length > 0 ? { silent: true, data: areas as never } : undefined,
        },
      ],
    });
  }, [analytics, selectedRegime, tokens.accent, tokens.bad, tokens.good, tokens.ink, tokens.inkFaint]);

  const regimeOption = useMemo<EChartsOption>(() => {
    const regs = analytics.regimeAnalytics;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 56, top: 48, bottom: 42, containLabel: true },
      xAxis: { type: "category", data: regs.map((r) => r.regime) },
      yAxis: [
        { type: "value", name: "Cum Return %" },
        { type: "value", name: "Fit Score", max: 100, min: 0, splitLine: { show: false } },
      ],
      series: [
        {
          name: "Cum Return %",
          type: "bar",
          yAxisIndex: 0,
          data: regs.map((r) => ({ value: r.cumReturnPct, itemStyle: { color: r.cumReturnPct >= 0 ? tokens.good : tokens.bad } })),
        },
        { name: "Fit Score", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.accent }, data: regs.map((r) => r.fitScore) },
      ],
    });
  }, [analytics.regimeAnalytics, tokens.accent, tokens.bad, tokens.good]);

  const regimeBubbleOption = useMemo<EChartsOption>(() => {
    const regs = analytics.regimeAnalytics;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 24, top: 38, bottom: 44, containLabel: true },
      xAxis: { type: "value", name: "Regime Max DD %", nameLocation: "middle", nameGap: 25 },
      yAxis: { type: "value", name: "Regime Sharpe", nameLocation: "middle", nameGap: 38 },
      tooltip: { trigger: "item" },
      series: [
        {
          name: "Regimes (size = share%)",
          type: "scatter",
          symbolSize: (val: unknown) => {
            const arr = val as number[];
            return Math.max(14, Math.min(48, (arr[2] ?? 10) * 1.1));
          },
          data: regs.map((r) => ({
            name: r.regime,
            value: [r.maxDrawdownPct, r.sharpe, r.sharePct, r.cumReturnPct],
            itemStyle: { color: r.sharpe >= 0 ? tokens.good : tokens.bad, opacity: 0.8 },
          })),
        },
      ],
    });
  }, [analytics.regimeAnalytics, tokens.bad, tokens.good]);

  const regimeTransitionOption = useMemo<EChartsOption>(() => {
    const regs = analytics.regimeTransitions.regimes;
    const idxMap = new Map(regs.map((r, i) => [r, i]));
    return baseOption({
      dataZoom: undefined,
      grid: { left: 118, right: 28, top: 24, bottom: 82, containLabel: true },
      tooltip: { position: "top", trigger: "item" },
      xAxis: { type: "category", data: regs, axisLabel: { rotate: 20 } },
      yAxis: { type: "category", data: regs },
      visualMap: { min: 0, max: 100, calculable: true, orient: "horizontal", left: "center", bottom: 0 },
      series: [
        {
          name: "Transition Prob %",
          type: "heatmap",
          data: analytics.regimeTransitions.matrix.map((c) => [idxMap.get(c.to) ?? 0, idxMap.get(c.from) ?? 0, c.probPct]),
          label: { show: regs.length <= 6, formatter: "{@[2]}%" },
        },
      ],
    });
  }, [analytics.regimeTransitions]);

  // ============================ TAB 4 OPTIONS ============================
  const corrHeatmapOption = useMemo<EChartsOption>(() => {
    const syms = analytics.portfolioAttribution.symbols.map((s) => s.symbol);
    const cells = corrMetric === "spearman" ? analytics.portfolioAttribution.spearmanMatrix : analytics.portfolioAttribution.pearsonMatrix;
    const idxMap = new Map(syms.map((s, i) => [s, i]));
    return baseOption({
      dataZoom: undefined,
      grid: { left: 72, right: 24, top: 24, bottom: 52, containLabel: true },
      tooltip: { position: "top", trigger: "item" },
      xAxis: { type: "category", data: syms, splitArea: { show: true } },
      yAxis: { type: "category", data: syms, splitArea: { show: true } },
      visualMap: { min: -1, max: 1, calculable: true, orient: "horizontal", left: "center", bottom: 0 },
      series: [
        {
          name: corrMetric === "spearman" ? "Spearman" : "Pearson",
          type: "heatmap",
          data: cells.map((c) => [idxMap.get(c.col) ?? 0, idxMap.get(c.row) ?? 0, c.value]),
          label: { show: syms.length <= 8 },
        },
      ],
    });
  }, [analytics.portfolioAttribution, corrMetric]);

  const sleeveWeightsOption = useMemo<EChartsOption>(() => {
    const rows = analytics.portfolioAttribution.symbols;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 54, right: 20, top: 48, bottom: 38, containLabel: true },
      xAxis: { type: "category", data: rows.map((r) => r.symbol) },
      yAxis: { type: "value", name: "Allocation / Risk %" },
      series: [
        { name: "Equal Weight %", type: "bar", itemStyle: { color: tokens.inkFaint }, data: rows.map((r) => r.weightPct) },
        { name: "ERC Risk Parity %", type: "bar", itemStyle: { color: tokens.good }, data: rows.map((r) => r.ercWeightPct) },
        { name: "Risk Contrib %", type: "line", lineStyle: { width: 2, color: tokens.accent }, data: rows.map((r) => r.riskContributionPct) },
      ],
    });
  }, [analytics.portfolioAttribution.symbols, tokens.accent, tokens.good, tokens.inkFaint]);

  const sleevePerfOption = useMemo<EChartsOption>(() => {
    const bm = analytics.benchmarkMetrics;
    if (bm.available && bm.rollingTsMs.length >= 4) {
      return baseOption({
        grid: { left: 54, right: 54, top: 48, bottom: 42, containLabel: true },
        xAxis: { type: "time" },
        yAxis: [
          { type: "value", name: "Rolling Corr", min: -1, max: 1 },
          { type: "value", name: "Rolling Beta", splitLine: { show: false } },
        ],
        series: [
          { name: "Rolling Corr", type: "line", yAxisIndex: 0, showSymbol: false, lineStyle: { width: 1.8, color: tokens.accent }, data: bm.rollingTsMs.map((ts, i) => [ts, bm.rollingCorr[i]]) },
          { name: "Rolling Beta", type: "line", yAxisIndex: 1, showSymbol: false, lineStyle: { width: 1.5, color: tokens.good, type: "dashed" }, data: bm.rollingTsMs.map((ts, i) => [ts, bm.rollingBeta[i]]) },
        ],
      });
    }
    const rows = analytics.portfolioAttribution.symbols;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 54, right: 54, top: 48, bottom: 38, containLabel: true },
      xAxis: { type: "category", data: rows.map((r) => r.symbol) },
      yAxis: [
        { type: "value", name: "Total Return %" },
        { type: "value", name: "Sharpe", splitLine: { show: false } },
      ],
      series: [
        { name: "Return %", type: "bar", yAxisIndex: 0, data: rows.map((r) => ({ value: r.totalReturnPct, itemStyle: { color: r.totalReturnPct >= 0 ? tokens.good : tokens.bad } })) },
        { name: "Sharpe", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.accent }, data: rows.map((r) => r.sharpe) },
      ],
    });
  }, [analytics.benchmarkMetrics, analytics.portfolioAttribution.symbols, tokens.accent, tokens.bad, tokens.good]);

  const tailCaptureOption = useMemo<EChartsOption>(() => {
    const bm = analytics.benchmarkMetrics;
    if (bm.available) {
      return baseOption({
        dataZoom: undefined,
        grid: { left: 54, right: 20, top: 38, bottom: 38, containLabel: true },
        xAxis: { type: "category", data: ["Upside Capture %", "Downside Capture %", "Left-Tail Corr×100", "Right-Tail Corr×100"] },
        yAxis: { type: "value", name: "Value" },
        series: [
          {
            name: "Capture & Tail",
            type: "bar",
            data: [
              { value: bm.upsideCapturePct, itemStyle: { color: tokens.good } },
              { value: bm.downsideCapturePct, itemStyle: { color: tokens.bad } },
              { value: Number((bm.leftTailCorr * 100).toFixed(1)), itemStyle: { color: tokens.accent } },
              { value: Number((bm.rightTailCorr * 100).toFixed(1)), itemStyle: { color: tokens.inkFaint } },
            ],
          },
        ],
      });
    }
    const rows = analytics.portfolioAttribution.symbols;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 56, right: 24, top: 40, bottom: 44, containLabel: true },
      xAxis: { type: "value", name: "Max DD %", nameLocation: "middle", nameGap: 25 },
      yAxis: { type: "value", name: "Ann Vol %", nameLocation: "middle", nameGap: 38 },
      tooltip: { trigger: "item" },
      series: [
        {
          name: "Sleeves",
          type: "scatter",
          symbolSize: 14,
          data: rows.map((r) => ({
            name: r.symbol,
            value: [r.maxDrawdownPct, r.annVolPct, r.totalReturnPct],
            itemStyle: { color: r.totalReturnPct >= 0 ? tokens.good : tokens.bad },
          })),
        },
      ],
    });
  }, [analytics.benchmarkMetrics, analytics.portfolioAttribution.symbols, tokens.accent, tokens.bad, tokens.good, tokens.inkFaint]);

  // ============================ TAB 5 OPTIONS ============================
  const paramSpaceOption = useMemo<EChartsOption>(() => {
    const params = analytics.paramSpaceAnalysis;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 88, right: 24, top: 44, bottom: 42, containLabel: true },
      xAxis: { type: "value", name: "Grid Levels", nameLocation: "middle", nameGap: 24 },
      yAxis: { type: "category", data: params.map((p) => p.name) },
      series: [
        {
          name: "Discrete Levels",
          type: "bar",
          data: params.map((p) => ({ value: p.levels ?? 1, itemStyle: { color: p.boundaryRisk ? tokens.bad : tokens.accent } })),
        },
      ],
    });
  }, [analytics.paramSpaceAnalysis, tokens.accent, tokens.bad]);

  const robustnessRadarOption = useMemo<EChartsOption>(() => {
    const axes = analytics.robustnessRadar;
    return {
      backgroundColor: "transparent",
      animation: false,
      tooltip: { trigger: "item" },
      radar: {
        indicator: axes.map((a) => ({ name: a.axis, max: 100 })),
        center: ["50%", "53%"],
        radius: "60%",
        axisName: { color: tokens.inkFaint, fontSize: 10, fontFamily: "JetBrains Mono, monospace" },
      },
      series: [
        {
          type: "radar",
          data: [
            {
              value: axes.map((a) => a.score),
              name: "Institutional Profile",
              areaStyle: { color: withAlpha(tokens.accent, 0.18) },
              lineStyle: { width: 2, color: tokens.accent },
              itemStyle: { color: tokens.accent },
            },
          ],
        },
      ],
    };
  }, [analytics.robustnessRadar, tokens.accent, tokens.inkFaint]);

  const quarterlyOption = useMemo<EChartsOption>(() => {
    const qs = analytics.quarterlyStability;
    return baseOption({
      dataZoom: undefined,
      grid: { left: 54, right: 54, top: 48, bottom: 48, containLabel: true },
      xAxis: { type: "category", data: qs.map((q) => q.quarter), axisLabel: { rotate: 30 } },
      yAxis: [
        { type: "value", name: "Return %" },
        { type: "value", name: "Sharpe", splitLine: { show: false } },
      ],
      series: [
        { name: "Q Return %", type: "bar", yAxisIndex: 0, data: qs.map((q) => ({ value: q.returnPct, itemStyle: { color: q.returnPct >= 0 ? tokens.good : tokens.bad } })) },
        { name: "Q Sharpe", type: "line", yAxisIndex: 1, lineStyle: { width: 2, color: tokens.accent }, data: qs.map((q) => q.sharpe) },
      ],
    });
  }, [analytics.quarterlyStability, tokens.accent, tokens.bad, tokens.good]);

  const { summaryKpis, accountConfig, diagnostics, maeMfe, returnDistribution, regimeSummary } = analytics;
  const minCushion = analytics.leverageMarginFrontier.levels.reduce((m, l) => Math.min(m, l.mmrCushionX), 99);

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

      {/* ======================= TAB 1: TRADINGVIEW & MAE/MFE ======================= */}
      {view === "summary_tv" && analytics.hasEquityCurve ? (
        <div className="flex flex-col gap-3" data-q130-panel="summary_tv">
          <div className="flex flex-wrap gap-2" data-tv-kpis>
            <KpiTile label="Final Equity" value={fmtUsd(summaryKpis.finalEquityUsd)} />
            <KpiTile label="Total Return" value={fmtPct(summaryKpis.totalReturnPct)} tone={summaryKpis.totalReturnPct >= 0 ? "var(--good)" : "var(--bad)"} />
            <KpiTile label="CAGR / Ulcer" value={`${fmtPct(summaryKpis.cagrPct)} · ${fmtNum(summaryKpis.ulcerIndex, 2)}`} />
            <KpiTile label="Sharpe / Sortino" value={`${fmtNum(summaryKpis.sharpe, 2)} / ${fmtNum(summaryKpis.sortino, 2)}`} />
            <KpiTile label="Calmar / Omega" value={`${fmtNum(summaryKpis.calmar, 2)} / ${fmtNum(summaryKpis.omega, 2)}`} />
            <KpiTile label="Max Drawdown" value={`${summaryKpis.maxDrawdownPct.toFixed(2)}%`} tone="var(--bad)" />
            <KpiTile label="VaR95 / CVaR95" value={`${fmtPct(summaryKpis.var95Pct)} / ${fmtPct(summaryKpis.cvar95Pct)}`} />
            <KpiTile label="Edge Ratio / Capture" value={`${fmtNum(maeMfe.summary.edgeRatio, 2)} · ${(maeMfe.summary.captureEfficiency * 100).toFixed(0)}%`} />
          </div>

          <ChartCard
            title={`Adaptive Equity, Benchmark & Drawdown Curve (${modeInfo.title})`}
            rightControl={
              <button
                type="button"
                data-scale-toggle
                onClick={() => setLogScale((v) => !v)}
                className="mono rounded-[4px] border px-2 py-0.5 text-[9.5px]"
                style={{ borderColor: "var(--line)", color: "var(--ink-soft)" }}
              >
                {logScale ? "Scale: Log" : "Scale: Linear"}
              </button>
            }
          >
            <EChart option={equityOption} height={260} group="q130-summary" />
          </ChartCard>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChartCard title="Rolling Sharpe, Sortino & Annualized Vol">
              <EChart option={rollingOption} height={220} group="q130-summary" />
            </ChartCard>
            <ChartCard
              title={`MAE% vs MFE% Excursions (${maeMfe.summary.count} ${maeMfe.source === "trades" ? "trades" : "derived campaigns"})`}
              badge={`Edge ${fmtNum(maeMfe.summary.edgeRatio, 2)} · Capture ${(maeMfe.summary.captureEfficiency * 100).toFixed(0)}%`}
            >
              <EChart option={maeMfeOption} height={220} />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChartCard title="Multi-Horizon Edge Ratio (Forward E-Ratio)" badge="MFE / |MAE| forward horizon">
              <EChart option={edgeHorizonOption} height={220} />
            </ChartCard>
            <ChartCard
              title="Bar Return Distribution & Tail Risk"
              badge={`Win bars ${returnDistribution.positiveBarPct.toFixed(1)}% · Skew ${returnDistribution.skew.toFixed(2)} · Kurt ${returnDistribution.excessKurtosis.toFixed(1)}`}
            >
              <EChart option={returnDistOption} height={220} />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChartCard title={`Top Drawdown Episodes (${analytics.drawdownEpisodes.length} observed)`} badge={`Worst 24h ${fmtPct(summaryKpis.worst24hPct)}`}>
              <EChart option={ddEpisodesOption} height={210} />
            </ChartCard>
            <ChartCard
              title="UTC Seasonality Edge (Avg bps & Win%)"
              rightControl={
                <div className="flex gap-1">
                  {(["weekday", "hour"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-season-mode={m}
                      onClick={() => setSeasonMode(m)}
                      className="mono rounded-[4px] border px-2 py-0.5 text-[9.5px] uppercase"
                      style={{ borderColor: seasonMode === m ? "var(--accent)" : "var(--line)", color: seasonMode === m ? "var(--accent)" : "var(--ink-soft)" }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              }
            >
              <EChart option={seasonalityOption} height={210} />
            </ChartCard>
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

      {/* ======================= TAB 2: ACCOUNT & LEVERAGE FRONTIER ======================= */}
      {view === "account_margin" ? (
        <div className="flex flex-col gap-3" data-q130-panel="account_margin">
          <div className="flex flex-wrap gap-2">
            <KpiTile label="Initial Capital" value={fmtUsd(accountConfig.initialCapitalUsd)} />
            <KpiTile label="Margin / Leverage" value={`${accountConfig.marginMode} ${accountConfig.leverage}x`} />
            <KpiTile label="NAV Alloc / OMS" value={`${accountConfig.navPct}% · ${accountConfig.omsMode}`} />
            <KpiTile label="Exec Mode" value={accountConfig.execMode} />
            <KpiTile label="Maker / Taker / Slip" value={`${accountConfig.makerFeeBps} / ${accountConfig.takerFeeBps} / ${accountConfig.slippageBps} bps`} />
            <KpiTile label="Recommended Safe NAV" value={`${analytics.leverageMarginFrontier.recommendedNavPct}%`} tone="var(--accent)" />
            <KpiTile label="Min MMR Cushion" value={`${minCushion.toFixed(2)}x`} tone={minCushion >= 2 ? "var(--good)" : "var(--bad)"} />
          </div>
          {analytics.hasEquityCurve ? (
            <>
              <ChartCard title={`Leverage & Margin Frontier (50% → 400% NAV · IMR Cap ${analytics.leverageMarginFrontier.imrCapPct}%)`}>
                <EChart option={frontierOption} height={240} />
              </ChartCard>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <ChartCard title="Calmar Efficiency & Liquidation Cushion by NAV%" badge="Optimal risk-adjusted sizing">
                  <EChart option={frontierEfficiencyOption} height={220} />
                </ChartCard>
                <ChartCard title="Fee & Slippage Cost Sensitivity (0 → 20 bps)" badge="Stress decay across execution friction">
                  <EChart option={costSensitivityOption} height={220} />
                </ChartCard>
              </div>
              <ChartCard title="Dynamic IMR Utilization & Liquidation Cushion Timeline">
                <EChart option={marginTimelineOption} height={220} />
              </ChartCard>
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

      {/* ======================= TAB 3: REGIME INTELLIGENCE ======================= */}
      {view === "regime" && analytics.hasEquityCurve ? (
        <div className="flex flex-col gap-3" data-q130-panel="regime">
          <div className="flex flex-wrap gap-2">
            <KpiTile label="Dominant Regime" value={regimeSummary.dominantRegime} />
            <KpiTile label="Best Alpha Regime" value={regimeSummary.bestRegime} tone="var(--good)" />
            <KpiTile label="Worst Regime Drag" value={regimeSummary.worstRegime} tone="var(--bad)" />
            <KpiTile label="Regime HHI" value={fmtNum(regimeSummary.concentrationHhi, 3)} />
            <KpiTile label="Weighted RI Fit" value={`${regimeSummary.weightedFitScore.toFixed(1)} / 100`} tone="var(--accent)" />
          </div>

          <ChartCard
            title="Equity Curve Painted by QuantBT Market Regimes"
            badge={selectedRegime ? `Filtered focus: ${selectedRegime} (click row again to reset)` : "Click a regime row below to isolate"}
          >
            <EChart option={regimePaintedEquityOption} height={240} />
          </ChartCard>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChartCard title="QuantBT Regime Attribution (Cum Return % & Fit Score)">
              <EChart option={regimeOption} height={230} />
            </ChartCard>
            <ChartCard title="Regime Risk-Return Bubble Matrix (Size = Share %)" badge="Top-left = highest Sharpe, lowest DD">
              <EChart option={regimeBubbleOption} height={230} />
            </ChartCard>
          </div>

          <ChartCard title="Regime Markov Transition Matrix P(Next | Current)" badge="Empirical bar-to-bar transition probability %">
            <EChart option={regimeTransitionOption} height={275} />
          </ChartCard>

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

      {/* ======================= TAB 4: PORTFOLIO & MULTI-SYMBOL ======================= */}
      {view === "portfolio" && analytics.hasEquityCurve ? (
        <div className="flex flex-col gap-3" data-q130-panel="portfolio">
          <div className="flex flex-wrap gap-2">
            <KpiTile label="Sleeves Active" value={`${analytics.portfolioAttribution.symbols.length} (${analytics.portfolioAttribution.sleeveBasis === "symbols" ? "symbols" : "annual cohorts"})`} />
            <KpiTile label="Effective-N" value={fmtNum(analytics.portfolioAttribution.effectiveN, 2)} />
            <KpiTile label="Diversification Ratio" value={fmtNum(analytics.portfolioAttribution.diversificationRatio, 2)} />
            <KpiTile label="Avg Pairwise Spearman" value={fmtNum(analytics.portfolioAttribution.avgPairwiseSpearman, 3)} />
            <KpiTile
              label={analytics.benchmarkMetrics.available ? "Beta / Info Ratio" : "Strategy vs Bench"}
              value={analytics.benchmarkMetrics.available ? `${fmtNum(analytics.benchmarkMetrics.beta, 2)} · IR ${fmtNum(analytics.benchmarkMetrics.infoRatio, 2)}` : "Single-sleeve cohort mode"}
            />
            <KpiTile
              label={analytics.benchmarkMetrics.available ? "Upside / Downside Cap" : "Risk Parity Spread"}
              value={
                analytics.benchmarkMetrics.available
                  ? `${analytics.benchmarkMetrics.upsideCapturePct.toFixed(0)}% / ${analytics.benchmarkMetrics.downsideCapturePct.toFixed(0)}%`
                  : `${Math.min(...analytics.portfolioAttribution.symbols.map((s) => s.ercWeightPct)).toFixed(0)}%–${Math.max(...analytics.portfolioAttribution.symbols.map((s) => s.ercWeightPct)).toFixed(0)}%`
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChartCard
              title="Dependence Matrix Heatmap"
              rightControl={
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
              }
            >
              <EChart option={corrHeatmapOption} height={230} />
            </ChartCard>
            <ChartCard title="Equal Weight vs ERC Risk Parity & Risk Contribution %" badge="Inverse-vol ERC target weights">
              <EChart option={sleeveWeightsOption} height={230} />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChartCard title={analytics.benchmarkMetrics.available ? "Rolling Benchmark Correlation & Beta" : "Sleeve Total Return % vs Sharpe"}>
              <EChart option={sleevePerfOption} height={220} />
            </ChartCard>
            <ChartCard title={analytics.benchmarkMetrics.available ? "Upside / Downside Capture & Tail Correlation" : "Sleeve Risk-Return Frontier (Max DD vs Vol)"}>
              <EChart option={tailCaptureOption} height={220} />
            </ChartCard>
          </div>

          {analytics.detectedMode === "portfolio_multi_symbol" || input.executionRoute === "arbitrage" ? (
            <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }} data-q130-arb-note>
              <div className="mono text-[10px] font-semibold uppercase tracking-[.08em]" style={{ color: "var(--ink-soft)" }}>
                Multi-Symbol & Spread Attribution Status ({analytics.portfolioAttribution.sleeveBasis === "symbols" ? "Per-Symbol Returns Published" : "Aggregated Cohort View"})
              </div>
              <div className="mt-1 text-[11px]" style={{ color: "var(--ink-faint)" }}>
                {analytics.portfolioAttribution.sleeveBasis === "symbols"
                  ? `Showing exact pairwise Spearman/Pearson dependence, equal-weight vs Inverse-Vol ERC target weights, and risk contribution across ${analytics.portfolioAttribution.symbols.length} symbols.`
                  : "Per-symbol sleeve curves were not attached in this run's projection, so annual cohorts are displayed while cross-symbol allocation awaits sleeve-level series export."}
              </div>
            </div>
          ) : null}
          <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
            <table className="w-full border-collapse text-right font-mono text-[10px]">
              <thead>
                <tr style={{ color: "var(--ink-faint)" }}>
                  <th className="py-1 text-left">Sleeve</th>
                  <th className="px-2 py-1">Eq Weight%</th>
                  <th className="px-2 py-1">ERC Target%</th>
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
                    <td className="px-2 py-1" style={{ color: "var(--accent)" }}>{sym.ercWeightPct.toFixed(1)}%</td>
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

      {/* ======================= TAB 5: PARAMS, FREEZE & KERNEL ======================= */}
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

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {analytics.paramSpaceAnalysis.length > 0 ? (
              <ChartCard title="Declared Parameter Space Complexity (Levels / Dim)" badge={`${analytics.paramSpaceAnalysis.length} dimensions`}>
                <EChart option={paramSpaceOption} height={230} />
              </ChartCard>
            ) : null}
            <ChartCard title="QuantBT 6-Axis Institutional Quality Radar" badge="Normalized 0 → 100">
              <EChart option={robustnessRadarOption} height={230} />
            </ChartCard>
          </div>

          {analytics.quarterlyStability.length > 0 ? (
            <ChartCard title="Quarterly Return & Sharpe Stability Strip" badge={`${analytics.quarterlyStability.length} quarters`}>
              <EChart option={quarterlyOption} height={220} />
            </ChartCard>
          ) : null}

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
