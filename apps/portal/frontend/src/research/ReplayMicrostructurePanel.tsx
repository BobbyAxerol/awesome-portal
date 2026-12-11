/**
 * Execute Replay Order/Fill/Arm/Leg Microstructure Panel + Report.
 * Defaults to FULLSET (all sides, order types, arms, legs, and regimes).
 */
import { lazy, Suspense, useMemo, useState } from "react";
import type { ChildAuditRecord, CurrentSourceObservation, TransitionRow } from "./replayClient";
import {
  buildReplayMicrostructureReport,
  extractMicrostructureEvents,
  filterMicrostructureEvents,
  FULLSET_MICRO_FILTER,
  type MicrostructureBucketRow,
  type MicrostructureFilter,
} from "./replayMicrostructure";
import { iso } from "./utcMinute";

const ReplayMicrostructureCharts = lazy(() =>
  import("./ReplayMicrostructureCharts").then((m) => ({ default: m.ReplayMicrostructureCharts })),
);

function BucketTable({ title, rows }: { title: string; rows: readonly MicrostructureBucketRow[] }) {
  return (
    <div className="overflow-x-auto rounded-[6px] border p-2.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
      <span className="mono mb-1 block text-[9.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
        {title}
      </span>
      <table className="w-full border-collapse text-right font-mono text-[10px]">
        <thead>
          <tr style={{ color: "var(--ink-faint)" }}>
            <th className="py-1 text-left">Key</th>
            <th className="px-1.5 py-1">Count</th>
            <th className="px-1.5 py-1">Win%</th>
            <th className="px-1.5 py-1">Net PnL</th>
            <th className="px-1.5 py-1">Fees</th>
            <th className="px-1.5 py-1">Avg MAE%</th>
            <th className="px-1.5 py-1">Avg MFE%</th>
            <th className="px-1.5 py-1">Hold</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t" style={{ borderColor: "var(--line-soft)" }}>
              <td className="py-1 text-left font-semibold">{r.key}</td>
              <td className="px-1.5 py-1">{r.count}</td>
              <td className="px-1.5 py-1">{r.winRatePct.toFixed(1)}%</td>
              <td className="px-1.5 py-1" style={{ color: r.netPnl >= 0 ? "var(--good)" : "var(--bad)" }}>
                {r.netPnl >= 0 ? "+" : "\u2212"}${Math.abs(r.netPnl).toFixed(2)}
              </td>
              <td className="px-1.5 py-1">${r.totalFee.toFixed(2)}</td>
              <td className="px-1.5 py-1">{r.avgMaePct.toFixed(2)}%</td>
              <td className="px-1.5 py-1">{r.avgMfePct.toFixed(2)}%</td>
              <td className="px-1.5 py-1">{r.avgHoldBars.toFixed(1)}b</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReplayMicrostructurePanel({
  rows,
  transitions,
  childAudit,
  totals,
  modeLabel = "Adaptive Replay",
  onSeekBar,
}: {
  rows: readonly CurrentSourceObservation[];
  transitions?: readonly TransitionRow[] | null;
  childAudit?: readonly ChildAuditRecord[] | null;
  totals?: { fee?: string | null; turnover?: string | null } | null;
  modeLabel?: string;
  onSeekBar?: (barIndex: number) => void;
}) {
  const [filter, setFilter] = useState<MicrostructureFilter>(FULLSET_MICRO_FILTER);
  const allEvents = useMemo(
    () => extractMicrostructureEvents(rows, transitions, childAudit),
    [rows, transitions, childAudit],
  );
  const filtered = useMemo(() => filterMicrostructureEvents(allEvents, filter), [allEvents, filter]);
  const report = useMemo(() => buildReplayMicrostructureReport(rows, filtered, totals), [rows, filtered, totals]);

  const distinct = useMemo(() => {
    const uniq = (fn: (e: (typeof allEvents)[number]) => string) => ["ALL", ...Array.from(new Set(allEvents.map(fn))).sort()];
    return {
      side: uniq((e) => e.side),
      orderType: uniq((e) => e.orderType),
      arm: uniq((e) => e.arm),
      leg: uniq((e) => e.leg),
      regime: uniq((e) => e.regime),
    };
  }, [allEvents]);

  const isFiltered = Object.values(filter).some((v) => v !== "ALL");

  return (
    <section
      className="flex flex-col gap-3 rounded-[8px] border px-4 py-3"
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)" }}
      data-replay-microstructure
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" style={{ borderColor: "var(--line-soft)" }}>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="mono text-[10px] font-semibold uppercase tracking-[.07em]" style={{ color: "var(--accent)" }}>
            Execute Microstructure · Orders / Fills / Arms / Legs
          </span>
          <span className="mono rounded-[4px] border px-2 py-0.5 text-[9.5px]" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>
            {modeLabel} · Showing {filtered.length} / {allEvents.length} ({isFiltered ? "Filtered" : "Fullset"})
          </span>
        </div>
        {isFiltered ? (
          <button
            type="button"
            data-action="reset-micro-fullset"
            onClick={() => setFilter(FULLSET_MICRO_FILTER)}
            className="mono rounded-[4px] border px-2 py-0.5 text-[9.5px]"
            style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
          >
            Reset to Fullset
          </button>
        ) : null}
      </header>

      <div className="flex flex-wrap gap-2" data-replay-micro-filters>
        {([
          ["side", "Side", distinct.side],
          ["orderType", "Order Type", distinct.orderType],
          ["arm", "Arm", distinct.arm],
          ["leg", "Leg", distinct.leg],
          ["regime", "Regime", distinct.regime],
        ] as const).map(([key, label, options]) => (
          <label key={key} className="flex flex-col gap-0.5">
            <span className="mono text-[9px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
              {label}
            </span>
            <select
              aria-label={`Filter ${label}`}
              data-micro-filter={key}
              value={filter[key]}
              onChange={(e) => setFilter((prev) => ({ ...prev, [key]: e.target.value }))}
              className="mono rounded-[5px] border px-2 py-1 text-[10px]"
              style={{ borderColor: "var(--line)", background: "var(--paper)", color: "var(--ink)" }}
            >
              {options.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </label>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="mono text-[10.5px] italic" style={{ color: "var(--ink-faint)" }} data-replay-micro-empty>
          No execution transitions match the active microstructure filter in this window.
        </p>
      ) : (
        <div className="max-h-[260px] overflow-auto rounded-[6px] border" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
          <table className="w-full border-collapse text-right font-mono text-[10px]" data-replay-micro-table>
            <thead>
              <tr style={{ color: "var(--ink-faint)" }}>
                <th className="px-2 py-1.5 text-left">Bar (UTC)</th>
                <th className="px-2 py-1.5 text-left">Side</th>
                <th className="px-2 py-1.5 text-left">Order Type</th>
                <th className="px-2 py-1.5 text-left">Arm / Leg</th>
                <th className="px-2 py-1.5 text-left">Regime</th>
                <th className="px-2 py-1.5">Price</th>
                <th className="px-2 py-1.5">Net PnL</th>
                <th className="px-2 py-1.5">MAE / MFE</th>
                <th className="px-2 py-1.5">Hold</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((evt) => (
                <tr
                  key={evt.id}
                  data-micro-row={evt.id}
                  onClick={() => onSeekBar?.(evt.barIndex)}
                  className="cursor-pointer border-t hover:opacity-90"
                  style={{ borderColor: "var(--line-soft)" }}
                >
                  <td className="px-2 py-1 text-left">{iso(evt.tsMs)}</td>
                  <td className="px-2 py-1 text-left" style={{ color: evt.side === "SHORT" ? "var(--bad)" : "var(--good)" }}>{evt.side}</td>
                  <td className="px-2 py-1 text-left">{evt.orderType}</td>
                  <td className="px-2 py-1 text-left">{evt.arm} · {evt.leg}</td>
                  <td className="px-2 py-1 text-left">{evt.regime}</td>
                  <td className="px-2 py-1">{evt.price.toFixed(2)}</td>
                  <td className="px-2 py-1" style={{ color: evt.netPnl >= 0 ? "var(--good)" : "var(--bad)" }}>
                    {evt.netPnl >= 0 ? "+" : "\u2212"}${Math.abs(evt.netPnl).toFixed(2)}
                  </td>
                  <td className="px-2 py-1">{evt.maePct.toFixed(2)}% / {evt.mfePct.toFixed(2)}%</td>
                  <td className="px-2 py-1">{evt.holdBars}b</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-col gap-2.5 border-t pt-2.5" style={{ borderColor: "var(--line-soft)" }} data-replay-micro-report>
        <span className="mono text-[10px] font-semibold uppercase tracking-[.07em]" style={{ color: "var(--ink-faint)" }}>
          Execute Replay Microstructure Report
        </span>
        <div className="flex flex-wrap gap-2">
          {[
            ["Events", String(report.totalEvents)],
            ["Maker / Taker", `${report.makerRatioPct.toFixed(0)}% / ${report.takerRatioPct.toFixed(0)}%`],
            ["Net PnL", `$${report.totalNetPnl.toFixed(2)}`],
            ["Total Fees", `$${report.totalFees.toFixed(2)}`],
            ["Avg Hold", `${report.avgHoldBars.toFixed(1)} bars`],
            ["Mean MAE / MFE", `${report.avgMaePct.toFixed(2)}% / ${report.avgMfePct.toFixed(2)}%`],
            ["Edge Ratio", report.edgeRatio.toFixed(2)],
            ["Capture Eff.", `${(report.captureEfficiency * 100).toFixed(0)}%`],
          ].map(([k, v]) => (
            <div key={k} className="flex min-w-[115px] flex-1 flex-col rounded-[5px] border px-2.5 py-1.5" style={{ borderColor: "var(--line-soft)", background: "var(--paper)" }}>
              <span className="mono text-[8.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>{k}</span>
              <span className="mono text-[12px] font-semibold">{v}</span>
            </div>
          ))}
        </div>

        {filtered.length > 0 ? (
          <>
            <Suspense fallback={null}>
              <ReplayMicrostructureCharts events={filtered} report={report} />
            </Suspense>
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              <BucketTable title="By Regime" rows={report.byRegime} />
              <BucketTable title="By Order Type &amp; Arm" rows={[...report.byOrderType, ...report.byArm]} />
              <BucketTable title="By Side" rows={report.bySide} />
              <BucketTable title="By Leg" rows={report.byLeg} />
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
