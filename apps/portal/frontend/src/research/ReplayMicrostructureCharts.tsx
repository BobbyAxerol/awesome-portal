/**
 * Lazy ECharts visualizations for Execute Replay Microstructure Report.
 */
import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import { EChart } from "../charts/EChart";
import { baseOption, chartTokens } from "../charts/theme";
import type { MicrostructureEvent, ReplayMicrostructureReport } from "./replayMicrostructure";

export function ReplayMicrostructureCharts({
  events,
  report,
}: {
  events: readonly MicrostructureEvent[];
  report: ReplayMicrostructureReport;
}) {
  const tokens = chartTokens();

  const regimeOption = useMemo<EChartsOption>(() => {
    return baseOption({
      dataZoom: undefined,
      xAxis: { type: "category", data: report.byRegime.map((b) => b.key) },
      yAxis: [
        { type: "value", name: "Net PnL ($)" },
        { type: "value", name: "Win %", max: 100, min: 0, splitLine: { show: false } },
      ],
      series: [
        {
          name: "Net PnL ($)",
          type: "bar",
          yAxisIndex: 0,
          itemStyle: { color: tokens.accent },
          data: report.byRegime.map((b) => b.netPnl),
        },
        {
          name: "Win Rate %",
          type: "line",
          yAxisIndex: 1,
          itemStyle: { color: tokens.good },
          data: report.byRegime.map((b) => b.winRatePct),
        },
      ],
    });
  }, [report.byRegime, tokens.accent, tokens.good]);

  const scatterOption = useMemo<EChartsOption>(() => {
    const winners = events.filter((e) => e.netPnl > 0).map((e) => [e.maePct, e.mfePct, e.id]);
    const losers = events.filter((e) => e.netPnl <= 0).map((e) => [e.maePct, e.mfePct, e.id]);
    return baseOption({
      grid: { left: 52, right: 24, top: 34, bottom: 42, containLabel: true },
      dataZoom: undefined,
      tooltip: { trigger: "item" },
      xAxis: { type: "value", name: "MAE (%)", nameLocation: "middle", nameGap: 24 },
      yAxis: { type: "value", name: "MFE (%)", nameLocation: "middle", nameGap: 36 },
      series: [
        { name: "Winners", type: "scatter", symbolSize: 7, itemStyle: { color: tokens.good }, data: winners },
        { name: "Losers", type: "scatter", symbolSize: 7, itemStyle: { color: tokens.bad }, data: losers },
      ],
    });
  }, [events, tokens.bad, tokens.good]);

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-replay-micro-charts>
      <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
        <span className="mono mb-1 block text-[9.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
          Execution Net PnL &amp; Win% by Regime
        </span>
        <EChart option={regimeOption} height={190} />
      </div>
      <div className="rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
        <span className="mono mb-1 block text-[9.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
          Order/Fill MAE% vs MFE% Dispersion
        </span>
        <EChart option={scatterOption} height={190} />
      </div>
    </div>
  );
}
