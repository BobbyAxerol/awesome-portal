/**
 * Overview: identity KPIs from published facts, the equity series, capital as
 * current facts, concentration and what needs attention.
 *
 * NAV (FE-013) is the portfolio's published NAV series (`getManagerSeries`, BE-P4): AVAILABLE draws the line and the NAV
 * cells are its latest point exactly as sent, with the methodology and window in the caption; EMPTY says "No points in this
 * window"; UNAVAILABLE prints the typed reason (a source that is not published keeps `Not published (FE-013)`).
 * Net PnL, Return and Drawdown are cells that name the request that will publish them. The equity series is the retained
 * snapshot series the EDS-07 chart route serves: it is account equity, not
 * NAV, and the caption says so; a drawdown pane is absent for the same reason
 * the KPI is.
 */
import { useState, type ReactNode } from "react";

import { ChartTools, EquityPanel, domainOfSeries, type ChartDomain, type FlowPin, type SeriesPoint } from "../../../charts";
import { snapshotEquitySeries, snapshotPartialReason } from "../../../charts/snapshotEquity";
import { AbsentValue, GapWhy, SectionPanel, type UnavailableFact } from "../../../blocks";
import { PfNotAvailableLine } from "../PfNotAvailableLine";
import { Flag } from "../../../Flag";
import { formatAsOf, formatInstant } from "../../../boundary";
import { readUtcEpochMs } from "../../../../screenDataContract";
import { PF_FE } from "../fe";
import type { ManagerPartitionedMetrics } from "../../../readers/managerMetric";
import type { ManagerGroup } from "../../../readers/managerDataset";
import type { ObservedCapitalFlowAlpha, ObservedCapitalFlowEvent, ObservedPortfolioItem } from "../../../readers/observedAnalytics";
import { PartitionFigures, figureSource, publishes } from "../PartitionFigures";
import { ScoreBandChip, ScoreList } from "../ScoreCell";
import { bandOf, SCORE_KEYS } from "../registerMetrics";
import { ContributorsBody } from "../../overview/Contributors";
import { contributorsView } from "../../overview/contributorsModel";
import { isDescribed, latestPoint, seriesValueText, UNAVAILABLE_SENTENCE } from "../../series/seriesModel";
import { Absent, Money, MoneyList, Np } from "../format";
import { BudgetBar, ShareBar } from "../CapitalBlocks";
import { flowPins as ledgerFlowPins, PerformanceCard } from "./Performance";
import type { TabCtx } from "./ctx";
import { FlowRibbonChips, FlowRibbonLanes, FlowRibbonNotes, observedCapitalFlowView, useRibbonLanes } from "./FlowRibbon";
import { NO_DEPLOYMENT_IN_PROFILE, capitalRows, chartState, equitySeries, serverEnvelope } from "./model";
import { ENVIRONMENT_LABEL } from "../../fleet/fleetDatasetModel";
import { InternalLink, PfKpi, PfKpiStrip, ReadGate } from "./parts";

import "../../../css/portfolios.css";
import "../../../css/overview.css";

/**
 * The NAV figure: the latest point of the portfolio's published NAV series, exactly as sent, with its methodology. EMPTY is `No points
 * in this window`; a series whose source is not published (or a read that has not answered) keeps `Not published (FE-013)`; any other
 * typed reason is printed with its code. Never a derived or defaulted number, never added across Real-funded and Simulated.
 */
function ObservedFraction({ fraction, signed = false, mode = "pct" }: { fraction: string; signed?: boolean; mode?: "pct" | "ratio" }) {
  const n = Number(fraction);
  if (!Number.isFinite(n)) return <Absent reason="unreadable value" />;
  const text = mode === "pct"
    ? `${signed && n > 0 ? "+" : ""}${(n * 100).toFixed(2)}%`
    : n.toFixed(2);
  const tone = signed ? (n > 0 ? "positive" : n < 0 ? "negative" : undefined) : undefined;
  return (
    <span className="exec-pf-num" data-tone={tone} title={`Derived from observed execution data (${fraction})`}>
      {text}
    </span>
  );
}

function NavFigure({ ctx, withNote = true }: { ctx: TabCtx; withNote?: boolean }) {
  const read = ctx.reads.nav;
  const series = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
  const entry = series?.series[0];
  if (series === null || entry === undefined || (entry.state === "UNAVAILABLE" && entry.reasonCode === "SERIES_SOURCE_NOT_PUBLISHED")) {
    if (ctx.observedPortfolio?.nav) {
      return <Money value={ctx.observedPortfolio.nav} currency={ctx.observedPortfolio.baseCurrency} />;
    }
    return <Np fact={PF_FE.nav} />;
  }
  if (entry.state === "UNAVAILABLE") return <Absent reason={`${UNAVAILABLE_SENTENCE[entry.reasonCode]} (${entry.reasonCode})`} />;
  if (!isDescribed(entry)) return null;
  const last = latestPoint(entry);
  if (last === null) return <span className="exec-pf-dim">No points in this window</span>;
  return (
    <span title={last.exact}>
      {seriesValueText({ ...entry, currency: null }, last.exact)}
      {entry.currency ? <small className="exec-pf-unit">{entry.currency}</small> : null}
      {withNote ? <small className="exec-pf-dim exec-pf-stamp">{formatInstant(last.tsMs)}</small> : null}
    </span>
  );
}

function formatEquitySeriesLabel(rawLabel: string, currency: string | null): string {
  const trimmed = rawLabel.trim() || "Portfolio equity";
  const normalized = trimmed === "Scope"
    ? "Portfolio equity"
    : trimmed.startsWith("Scope · ")
      ? `Portfolio equity · ${trimmed.slice("Scope · ".length)}`
      : trimmed;
  if (!currency) return normalized;
  const ccy = currency.trim();
  if (!ccy) return normalized;
  if (
    normalized.toUpperCase().endsWith(` · ${ccy.toUpperCase()}`) ||
    normalized.toUpperCase().endsWith(` ${ccy.toUpperCase()}`)
  ) {
    return normalized;
  }
  return `${normalized} · ${ccy}`;
}

const hasNonZeroDigits = (raw: string | null | undefined): boolean =>
  typeof raw === "string" && /[1-9]/.test(raw);

function equityFlowContext(
  ctx: TabCtx,
  currency: string | null,
  domain: ChartDomain | null,
  points: readonly SeriesPoint[],
): {
  pins: readonly FlowPin[];
  changeLabel: string | undefined;
  decomposition: ReactNode;
} {
  const ledgerRead = ctx.reads.ledgers[ctx.reads.selected];
  const ledger = ledgerRead.phase === "ready"
    ? ledgerRead.value.ledger
    : ledgerRead.phase === "loading" || ledgerRead.phase === "error"
      ? ledgerRead.last?.ledger ?? null
      : null;
  const formalPins = ledgerFlowPins(ledger, currency);
  const obs = observedCapitalFlowView(ctx.observedPortfolio, currency);
  const allPins = formalPins.length > 0 ? formalPins : obs.pins;
  const pins = domain === null ? allPins : allPins.filter((p) => p.t >= domain.from && p.t <= domain.to);
  const firstT = points.find((p) => p.v !== null)?.t ?? domain?.from ?? null;
  const cf = ctx.observedPortfolio?.capitalFlow;
  const ccy = ctx.observedPortfolio?.baseCurrency ?? currency ?? "USDT";
  const sameCurrency = currency === null || ccy.toUpperCase() === currency.toUpperCase();
  const hasAddedOrReturned = sameCurrency && (hasNonZeroDigits(cf?.addedFunds) || hasNonZeroDigits(cf?.returnedCapital));
  const pinsAfterStart = firstT === null ? pins : pins.filter((p) => p.t > firstT);
  const hasFlowDelta = pinsAfterStart.length > 0 || hasAddedOrReturned;

  const decomposition = hasFlowDelta && sameCurrency && cf ? (
    <p className="exec-pf-note" data-testid="equity-flow-breakdown">
      External capital movements included in equity delta: Initial{" "}
      {cf.initialFunds ? <Money value={cf.initialFunds} currency={ccy} /> : <AbsentValue reason="Not published" />}
      {hasNonZeroDigits(cf.addedFunds) ? <> · Added <Money value={cf.addedFunds} currency={ccy} /></> : null}
      {hasNonZeroDigits(cf.returnedCapital) ? <> · Returned <Money value={cf.returnedCapital} currency={ccy} /></> : null}
      {cf.netPnl || ctx.observedPortfolio?.netPnl ? <> · Trading Net PnL <Money value={cf.netPnl ?? ctx.observedPortfolio?.netPnl ?? "0"} currency={ccy} signed /></> : null}
    </p>
  ) : null;

  return {
    pins,
    changeLabel: hasFlowDelta ? "Gross equity delta (incl. capital flows)" : undefined,
    decomposition,
  };
}

function EquityCard({ ctx }: { ctx: TabCtx }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [lanes, toggleLane] = useRibbonLanes();
  const snapshotFallback = (exactReason: string | null) => {
    const portfolioSnaps = snapshotEquitySeries(ctx.resource.data.portfolio_equity, { environment: ctx.reads.selected, sourceName: "portfolio_equity_snapshots" });
    const series = portfolioSnaps.length > 0
      ? portfolioSnaps
      : snapshotEquitySeries(ctx.resource.data.account_equity, { environment: ctx.reads.selected, sourceName: "account_equity_snapshots" });
    if (series.length === 0) return null;
    const shown = series.find((s) => s.id === picked) ?? series[0]!;
    const label = formatEquitySeriesLabel(shown.label, shown.currency);
    const axis = domainOfSeries(shown.points);
    const flowCtx = equityFlowContext(ctx, shown.currency, axis, shown.points);
    const ribbon = <FlowRibbonLanes ctx={ctx} domain={axis} lanes={lanes} currency={shown.currency} />;
    const segments = ctx.reads.selected !== "live" && shown.points.length > 0
      ? [{ kind: "simulated" as const, from: shown.points[0]!.t, to: shown.points[shown.points.length - 1]!.t }]
      : undefined;
    const scopeCaption = shown.sourceName === "portfolio_equity_snapshots"
      ? "Portfolio equity snapshots (includes capital flows, not time-weighted NAV)"
      : "Account equity snapshots (not time-weighted NAV)";
    return (
      <div className="exec-pf-chart" data-testid="portfolio-snapshot-equity">
        {series.length > 1 ? (
          <label className="exec-pf-field">
            <span className="exec-pf-sr">Equity series</span>
            <select className="exec-pf-select" value={shown.id} onChange={(event) => setPicked(event.target.value)}>
              {series.map((s) => <option key={`${s.id}:${s.currency ?? ""}`} value={s.id}>{formatEquitySeriesLabel(s.label, s.currency)}</option>)}
            </select>
          </label>
        ) : null}
        {series.length > 1 ? (
          <p className="exec-pf-note">
            {series.length} series are published, in {[...new Set(series.map((s) => s.currency ?? "no currency"))].join(", ")}. Each is drawn on its own and none is combined with another.
          </p>
        ) : null}
        <FlowRibbonChips ctx={ctx} domain={axis} lanes={lanes} onToggle={toggleLane} currency={shown.currency} />
        <ChartTools label={label} columns={[{ key: shown.id, label, points: shown.points, currency: shown.currency ?? undefined }]}>
          <EquityPanel
            label={label}
            seriesName={label}
            points={shown.points}
            currency={shown.currency ?? undefined}
            changeLabel={flowCtx.changeLabel}
            flows={flowCtx.pins}
            state={{ kind: "partial", reason: snapshotPartialReason(exactReason, shown) }}
            segments={segments}
            domain={axis ?? undefined}
            ribbon={ribbon}
          />
        </ChartTools>
        {flowCtx.decomposition}
        <FlowRibbonNotes ctx={ctx} currency={shown.currency} />
        <div className="exec-pf-caption">
          <Flag kind="neutral" label="Observed snapshots · not TS-qualified" size="sm" />
          <span>{scopeCaption}</span>
          {shown.asOfMs !== null ? <span>As of {formatAsOf(shown.asOfMs)}</span> : null}
        </div>
      </div>
    );
  };
  if (ctx.reads.chart.phase === "error") {
    const fallback = snapshotFallback(ctx.reads.chart.reason);
    if (fallback !== null) {
      return (
        <SectionPanel title="Equity" aside={ctx.window === "ALL" ? "All history · observed snapshots" : `Last ${ctx.window} · observed snapshots`}>
          {fallback}
        </SectionPanel>
      );
    }
  }
  return (
    <SectionPanel title="Equity" aside={ctx.window === "ALL" ? "All history" : `Last ${ctx.window}`}>
      <ReadGate state={ctx.reads.chart} idle={<p className="exec-pf-note">The equity series is read once the portfolio resolves.</p>}>
        {(payload, stale) => {
          const series = equitySeries(payload);
          if (series.length === 0) {
            const fallback = snapshotFallback(payload.reasonCode ?? null);
            if (fallback !== null) return fallback;
          }
          const shown = series.find((s) => s.id === picked) ?? series[0];
          const envelope = serverEnvelope(payload);
          const from = readUtcEpochMs(payload.coverage.fromMs);
          const to = readUtcEpochMs(payload.coverage.toMs);
          const state = chartState(payload);
          const label = shown ? formatEquitySeriesLabel(shown.label, shown.currency) : "Portfolio equity";
          // One window for the equity and the ribbon: the chart's own coverage, else the drawn series' extent.
          const stated: ChartDomain | null = from !== null && to !== null ? { from, to } : null;
          // QA2 R1-11: points that all lie outside the stated coverage would draw no line under an axis that does not hold them, while the readout names
          // their own dates. The axis then follows the points that were published, and the page says the coverage does not hold them.
          const own = shown ? domainOfSeries(shown.points) : null;
          const outside = stated !== null && own !== null && shown !== undefined && shown.points.length > 0 && shown.points.every((point) => point.t < stated.from || point.t > stated.to);
          const axis: ChartDomain | null = outside ? own : stated ?? own;
          const flowCtx = equityFlowContext(ctx, shown?.currency ?? null, axis, shown?.points ?? []);
          const ribbon = <FlowRibbonLanes ctx={ctx} domain={axis} lanes={lanes} currency={shown?.currency ?? null} />;
          const isAccountSeries = Boolean(shown?.accountId);
          const scopeCaption = isAccountSeries
            ? "Account equity snapshots (not time-weighted NAV)"
            : "Portfolio equity snapshots (includes capital flows, not time-weighted NAV)";
          return (
            <div className="exec-pf-chart" data-stale={stale ? "true" : undefined}>
              {series.length > 1 ? (
                <label className="exec-pf-field">
                  <span className="exec-pf-sr">Equity series</span>
                  <select className="exec-pf-select" value={shown?.id ?? ""} onChange={(event) => setPicked(event.target.value)}>
                    {series.map((s) => <option key={s.id} value={s.id}>{formatEquitySeriesLabel(s.label, s.currency)}</option>)}
                  </select>
                </label>
              ) : null}
              {series.length > 1 ? (
                <p className="exec-pf-note">
                  {series.length} series are published, in {[...new Set(series.map((s) => s.currency ?? "no currency"))].join(", ")}. Each is drawn on its own and none is combined with another.
                </p>
              ) : null}
              <FlowRibbonChips ctx={ctx} domain={axis} lanes={lanes} onToggle={toggleLane} currency={shown?.currency ?? null} />
              {shown === undefined ? (
                <EquityPanel
                  label="Portfolio equity"
                  points={[]}
                  state={state.kind === "unavailable" ? state : { kind: "unavailable", copy: "Not available", reason: "The chart read published no series." }}
                  ribbon={ribbon}
                />
              ) : (
                <ChartTools label={label} columns={state.kind === "unavailable" ? [] : [{ key: shown.id, label, points: shown.points, currency: shown.currency ?? undefined }]}>
                  <EquityPanel
                    label={label}
                    seriesName={label}
                    points={shown.points}
                    currency={shown.currency ?? undefined}
                    changeLabel={flowCtx.changeLabel}
                    flows={flowCtx.pins}
                    state={state}
                    domain={axis ?? undefined}
                    ribbon={ribbon}
                    serverEnvelope={envelope ?? undefined}
                  />
                </ChartTools>
              )}
              {outside ? <p className="exec-pf-note" data-testid="equity-outside-coverage">The published points lie outside the coverage window the read states, so the axis follows the points.</p> : null}
              {shown && shown.unreadable > 0 ? <p className="exec-pf-note">{shown.unreadable} points could not be read and were not drawn.</p> : null}
              {flowCtx.decomposition}
              <FlowRibbonNotes ctx={ctx} currency={shown?.currency ?? null} />
              <div className="exec-pf-caption">
                <Flag kind="neutral" label="Retained snapshots" size="sm" />
                <span>{scopeCaption}</span><GapWhy name="Why there is no benchmark" rows={["Benchmark: not available"]} next={null} />
                {payload.clocks.asOfMs !== null && readUtcEpochMs(payload.clocks.asOfMs) !== null ? <span>As of {formatAsOf(readUtcEpochMs(payload.clocks.asOfMs)!)}</span> : null}
              </div>
            </div>
          );
        }}
      </ReadGate>
    </SectionPanel>
  );
}

/** What the Overview does not carry and has no tile or panel for, said once (ids and reasons in the line's title). */
const UNPUBLISHED_OVERVIEW: readonly UnavailableFact[] = [
  { label: "Funding source", id: "FE-032", why: "No per-source attribution" },
  { label: "Stage, decision, incident and recall lanes", id: "FE-031", why: "No source is published (receipt state and amounts as well); the chart draws the Flow lane only" },
  { label: "Score", id: "FE-011", why: "Policy not set" },
];
const OTHER_GAPS: readonly UnavailableFact[] = UNPUBLISHED_OVERVIEW.filter((fact) => fact.label !== "Score");

/**
 * Capital statements (hi-fi right column): "Cash flows" (initial, added, returned, net external flows, Net PnL, NAV) and "Budget, not cash"
 * (approved, allocated, recalling, headroom), one line per economic partition and never totalled; then the allocation bar. A row no
 * partition publishes says so with its id (FE-017); nothing is summed or derived from another figure here.
 */
const CASH_ROWS: readonly { label: string; key?: string; altKeys?: readonly string[]; nav?: true; total?: true; signed?: true }[] = [
  { label: "Initial funds", key: "initial_funds" },
  { label: "Added funds", key: "added_funds" },
  { label: "Returned", key: "returned_capital" },
  { label: "Net external flows", key: "net_external_flows", altKeys: ["net_economic_assignments"], total: true },
  { label: "Net PnL", key: "net_pnl", signed: true },
  { label: "NAV", nav: true, total: true },
];
const BUDGET_ROWS: readonly { label: string; key: string; altKeys?: readonly string[] }[] = [
  { label: "Approved", key: "current_budget" },
  { label: "Allocated", key: "allocation" },
  { label: "Recalling", key: "recalling", altKeys: ["recall_applied", "pending_amount"] },
  { label: "Headroom", key: "headroom" },
];
/** Statement keys the dataset publishes beyond the hi-fi rows, each with a row of its own (one line per economic partition, never totalled). */
const STATEMENT_ROWS: readonly { key: string; label: string }[] = [
  { key: "balance_total", label: "Balance total" },
];

/** The portfolio's dataset: the last good read while a refresh runs; `null` until one answered (or when the surface is not served). */
const datasetOf = (ctx: TabCtx) => {
  const read = ctx.reads.dataset;
  return read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
};

const partKey = (p: ManagerPartitionedMetrics["partition"]) =>
  `${p.economicDomain}|${p.currency}|${p.basis}|${p.nativeProfileRef}`;

function mergeAllocationStatements(
  statements: readonly ManagerPartitionedMetrics[],
  fallbackAlloc: readonly ManagerPartitionedMetrics[] | null,
): readonly ManagerPartitionedMetrics[] {
  if (publishes(statements, "allocation") || fallbackAlloc === null) return statements;
  const allocByPart = new Map<string, ManagerPartitionedMetrics>();
  for (const entry of fallbackAlloc) allocByPart.set(partKey(entry.partition), entry);
  const seen = new Set<string>();
  const merged = statements.map((entry) => {
    const key = partKey(entry.partition);
    seen.add(key);
    if (entry.metrics.has("allocation")) return entry;
    const allocMetric = allocByPart.get(key)?.metrics.get("allocation");
    if (!allocMetric) return entry;
    const nextMetrics = new Map(entry.metrics);
    nextMetrics.set("allocation", allocMetric);
    return { ...entry, metrics: nextMetrics };
  });
  for (const entry of fallbackAlloc) {
    const key = partKey(entry.partition);
    if (!seen.has(key) && entry.metrics.has("allocation")) merged.push(entry);
  }
  return merged;
}

const hasPublishedValue = (list: readonly ManagerPartitionedMetrics[] | null, key: string): boolean =>
  list !== null && list.some((entry) => entry.metrics.get(key)?.kind === "value");

function formatObsDateShort(tsMs: number): string {
  const d = new Date(tsMs);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()] ?? "";
  return `${String(d.getUTCDate()).padStart(2, "0")} ${mon}`;
}

function summarizePfFlowEvents(events: readonly ObservedCapitalFlowEvent[] | undefined, kind: ObservedCapitalFlowEvent["kind"]): { short: string | null; title: string | null } {
  const list = (events ?? []).filter((e) => e.kind === kind).sort((a, b) => a.tsMs - b.tsMs);
  if (list.length === 0) return { short: null, title: null };
  const dates = list.map((e) => `${formatObsDateShort(e.tsMs)}${e.alphaLabel ? ` · ${e.alphaLabel}` : ""}`);
  const short = list.length === 1 ? dates[0]! : `${formatObsDateShort(list[0]!.tsMs)}..${formatObsDateShort(list[list.length - 1]!.tsMs)} (${list.length})`;
  const title = list.map((e) => `${formatInstant(e.tsMs)}: ${e.detail} (${e.amount})`).join(" | ");
  return { short, title };
}

const SHARE_PALETTE = ["var(--accent)", "var(--series)", "var(--good)", "var(--series-3)", "var(--series-sim)", "var(--series-4)"] as const;

function ObservedShareBar({ alphas, currency }: { alphas: readonly ObservedCapitalFlowAlpha[]; currency: string }) {
  const active = alphas
    .filter((a) => !a.isArchived)
    .map((a) => ({ alpha: a, w: Number(a.nav ?? a.allocation ?? 0) }))
    .filter((x) => Number.isFinite(x.w) && x.w > 0);
  const total = active.reduce((s, x) => s + x.w, 0);
  if (active.length === 0 || total <= 0) return null;
  const items = active.map((x, idx) => ({
    alphaId: x.alpha.alphaId,
    label: x.alpha.label,
    pct: (x.w / total) * 100,
    amount: x.w,
    color: SHARE_PALETTE[idx % SHARE_PALETTE.length]!,
  }));
  const ariaLabel = items.map((i) => `${i.label} ${i.pct.toFixed(2)}%`).join(", ");
  return (
    <div className="exec-pf-obsshare">
      <div className="exec-pf-obsshare-bar" role="img" aria-label={ariaLabel} title={`Active NAV share (${currency}): ${ariaLabel}`}>
        {items.map((item) => (
          <span key={item.alphaId} style={{ width: `${item.pct}%`, backgroundColor: item.color, height: "100%" }} title={`${item.label}: ${item.pct.toFixed(1)}%`} />
        ))}
      </div>
      <div className="exec-pf-obsshare-legend">
        {items.map((item) => (
          <span key={item.alphaId}>
            <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, backgroundColor: item.color, marginRight: 5 }} />
            <strong>{item.label}</strong> {item.pct.toFixed(1)}%
          </span>
        ))}
      </div>
    </div>
  );
}

function ObservedPortfolioContributors({
  alphas,
  currency,
  routes,
  search,
}: {
  alphas: readonly ObservedCapitalFlowAlpha[];
  currency: string;
  routes: TabCtx["routes"];
  search: URLSearchParams;
}) {
  const sorted = [...alphas].sort((a, b) => {
    if ((a.isArchived ? 1 : 0) !== (b.isArchived ? 1 : 0)) return a.isArchived ? 1 : -1;
    return Math.abs(Number(b.netPnl ?? 0)) - Math.abs(Number(a.netPnl ?? 0));
  });
  const maxAbs = Math.max(1e-9, ...sorted.map((a) => Math.abs(Number(a.netPnl ?? 0))));
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="exec-pf-contrib-table" aria-label="Observed alpha contributors">
        <thead>
          <tr>
            <th scope="col">Alpha</th>
            <th scope="col">Status</th>
            <th scope="col" data-num="true">Alloc</th>
            <th scope="col" data-num="true">Realized PnL</th>
            <th scope="col" data-num="true">Unrealized PnL</th>
            <th scope="col" data-num="true">Net PnL</th>
            <th scope="col" data-num="true">Share</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((a) => {
            const netNum = Number(a.netPnl ?? 0);
            const widthPct = Math.min(100, (Math.abs(netNum) / maxAbs) * 100);
            const tone = netNum > 0 ? "positive" : netNum < 0 ? "negative" : "neutral";
            const metaTip = [
              a.inceptionTsMs ? `Started ${formatInstant(a.inceptionTsMs)}` : null,
              a.returnedTsMs && a.isArchived ? `Archived ${formatInstant(a.returnedTsMs)}` : null,
              a.actualFees ? `Fees ${a.actualFees}` : null,
              a.funding ? `Funding ${a.funding}` : null,
            ].filter(Boolean).join(" · ");
            return (
              <tr key={a.alphaId} title={metaTip || undefined}>
                <td>
                  <InternalLink to={routes.alpha(a.alphaId)} search={search}>{a.label}</InternalLink>
                  {a.venue ? <span className="exec-pf-dim"> · {a.venue}</span> : null}
                </td>
                <td>
                  <Flag kind={a.isArchived ? "neutral" : "ok"} label={a.isArchived ? "Archived" : "Active"} size="sm" />
                </td>
                <td data-num="true">
                  {a.allocation != null ? <Money value={a.allocation} currency={currency} /> : a.initialFunds != null ? <Money value={a.initialFunds} currency={currency} /> : <span className="exec-pf-dim">{"\u2014"}</span>}
                </td>
                <td data-num="true">
                  {a.realizedPnl != null ? <Money value={a.realizedPnl} currency={currency} signed /> : <span className="exec-pf-dim">{"\u2014"}</span>}
                </td>
                <td data-num="true">
                  {a.unrealizedPnl != null ? <Money value={a.unrealizedPnl} currency={currency} signed /> : <span className="exec-pf-dim">{"\u2014"}</span>}
                </td>
                <td data-num="true">
                  {a.netPnl != null ? <Money value={a.netPnl} currency={currency} signed /> : <span className="exec-pf-dim">{"\u2014"}</span>}
                </td>
                <td data-num="true">
                  <span className="exec-pf-contrib-barwrap">
                    <span className="exec-pf-contrib-track" aria-hidden="true">
                      <span className="exec-pf-contrib-fill" data-tone={tone} style={{ width: `${widthPct.toFixed(1)}%` }} />
                    </span>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CapitalCard({ ctx }: { ctx: TabCtx }) {
  const dataset = datasetOf(ctx);
  const statements = dataset?.capitalStatements ?? [];
  const hasStatementAlloc = publishes(statements, "allocation");
  const fallbackAlloc = hasStatementAlloc ? null : figureSource(dataset, "allocation", ctx.identity.portfolioId);
  const barStatements = mergeAllocationStatements(statements, fallbackAlloc);
  const obs: ObservedPortfolioItem | null = ctx.observedPortfolio ?? null;
  const ccy = obs?.capitalFlow.currency || obs?.baseCurrency || ctx.identity.baseCurrency || "USDT";

  const obsValNode = (key: string | undefined): { node: ReactNode; found: boolean } => {
    if (!obs) return { node: null, found: false };
    const cf = obs.capitalFlow;
    switch (key) {
      case "initial_funds": {
        if (cf.initialFunds == null) return { node: null, found: false };
        const ev = summarizePfFlowEvents(cf.events, "INITIAL");
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title={ev.title ?? undefined}>
              <Money value={cf.initialFunds} currency={ccy} />
              {ev.short ? <span className="exec-pf-capsub">{ev.short}</span> : null}
            </span>
          ),
        };
      }
      case "added_funds": {
        if (cf.addedFunds == null) return { node: null, found: false };
        const ev = summarizePfFlowEvents(cf.events, "ADDED");
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title={ev.title ?? undefined}>
              <Money value={cf.addedFunds} currency={ccy} />
              {ev.short ? <span className="exec-pf-capsub">{ev.short}</span> : null}
            </span>
          ),
        };
      }
      case "returned_capital": {
        if (cf.returnedCapital == null) return { node: null, found: false };
        const ev = summarizePfFlowEvents(cf.events, "RETURNED");
        const firstRetTs = cf.events?.filter((e) => e.kind === "RETURNED").sort((a, b) => a.tsMs - b.tsMs)[0]?.tsMs ?? null;
        const princ = cf.returnedPrincipal ?? obs.returnedPrincipal;
        const rPnl = cf.returnedRealizedPnl ?? obs.returnedRealizedPnl;
        const rNum = rPnl != null ? Number(rPnl) : NaN;
        const splitSub = princ != null && rPnl != null && Number.isFinite(rNum) && Math.abs(rNum) > 0.01
          ? `${firstRetTs !== null ? `${formatObsDateShort(firstRetTs)} · ` : ""}Princ. ${Number(princ).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${rNum >= 0 ? "+" : ""}${rNum.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : ev.short;
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title={[ev.title, princ != null && rPnl != null ? `Principal ${princ} + Realized ${rPnl}` : null].filter(Boolean).join(" · ") || undefined}>
              <Money value={cf.returnedCapital} currency={ccy} />
              {splitSub ? <span className="exec-pf-capsub">{splitSub}</span> : null}
            </span>
          ),
        };
      }
      case "net_external_flows": {
        const val = cf.netExternalFlows ?? obs.netExternalFlows;
        if (val == null) return { node: null, found: false };
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title="Initial funds + Added funds - Returned">
              <Money value={val} currency={ccy} />
            </span>
          ),
        };
      }
      case "realized_pnl": {
        const val = cf.realizedPnl ?? obs.lifetimeRealizedPnl ?? obs.realizedPnl;
        if (val == null) return { node: null, found: false };
        const arch = cf.archivedRealizedPnl ?? obs.archivedRealizedPnl;
        const actRaw = cf.activeRealizedPnl ?? obs.activeRealizedPnl ?? (arch != null ? String(Number(val) - Number(arch)) : null);
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title={arch != null ? `Lifetime realized ${val} = Active (${actRaw ?? "0"}) + Archived (${arch})` : "Cumulative lifetime net realized PnL"}>
              <Money value={val} currency={ccy} signed />
              {arch != null && actRaw != null ? (
                <span className="exec-pf-capsub">
                  Active {Number(actRaw) >= 0 ? "+" : ""}{Number(actRaw).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Arch. {Number(arch) >= 0 ? "+" : ""}{Number(arch).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              ) : null}
            </span>
          ),
        };
      }
      case "unrealized_pnl": {
        const val = cf.unrealizedPnl ?? obs.unrealizedPnl;
        if (val == null) return { node: null, found: false };
        return {
          found: true,
          node: <Money value={val} currency={ccy} signed />,
        };
      }
      case "net_pnl": {
        if (obs.netPnl == null) return { node: null, found: false };
        return { found: true, node: <Money value={obs.netPnl} currency={ccy} signed /> };
      }
      case "balance_total": {
        const val = obs.balanceTotal ?? cf.balanceTotal;
        if (val == null) return { node: null, found: false };
        const archBal = obs.archivedResidualBalance ?? cf.archivedResidualBalance;
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title={archBal != null ? `Active accounts balance (excludes archived account residual ${archBal} ${ccy})` : "Active accounts balance total"}>
              <Money value={val} currency={ccy} />
              {archBal != null ? <span className="exec-pf-capsub">Active only</span> : null}
            </span>
          ),
        };
      }
      case "cash_locked": {
        const locked = obs.cashLocked ?? obs.balanceLocked ?? cf.cashLocked;
        if (locked == null) return { node: null, found: false };
        const free = obs.balanceFree ?? cf.balanceFree;
        return {
          found: true,
          node: (
            <span className="exec-pf-capval" title={free != null ? `Free cash available: ${free} ${ccy}` : undefined}>
              <Money value={locked} currency={ccy} />
              {free != null ? <span className="exec-pf-capsub">Free {Number(free).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> : null}
            </span>
          ),
        };
      }
      case "current_budget": {
        const budget = obs.approvedBudget ?? cf.approvedBudget ?? cf.budget;
        if (budget != null) return { found: true, node: <Money value={budget} currency={ccy} /> };
        return { found: true, node: <span className="exec-pf-dim" title="Portfolio allocations specify no hard max_capital cap">Unbounded</span> };
      }
      case "allocation": {
        const alloc = obs.allocatedTotal ?? cf.allocatedTotal;
        if (alloc == null) return { node: null, found: false };
        return { found: true, node: <Money value={alloc} currency={ccy} /> };
      }
      case "recalling": {
        const rec = obs.recallingCapital ?? cf.recallingCapital;
        if (rec == null) return { node: null, found: false };
        return { found: true, node: <Money value={rec} currency={ccy} /> };
      }
      case "headroom": {
        const hr = obs.headroom ?? cf.headroom;
        if (hr != null) return { found: true, node: <Money value={hr} currency={ccy} /> };
        return { found: true, node: <span className="exec-pf-dim" title="No max_capital budget cap set">Unbounded</span> };
      }
      default:
        return { node: null, found: false };
    }
  };

  const row = (label: string, key: string | undefined, altKeys: readonly string[] | undefined, nav: boolean, total: boolean, signed: boolean) => {
    const resolvedKey = key === undefined ? undefined : publishes(statements, key) ? key : altKeys?.find((k) => publishes(statements, k));
    const useAllocFallback = resolvedKey === undefined && key === "allocation" && !hasStatementAlloc && fallbackAlloc !== null;
    const obsFallback = resolvedKey === undefined && !useAllocFallback && !hasPublishedValue(statements, key ?? "") ? obsValNode(key) : { node: null, found: false };
    return (
      <tr key={label} data-total={total ? "true" : undefined}>
        <th scope="row">{label}</th>
        <td>
          {nav ? <NavFigure ctx={ctx} withNote={false} />
            : resolvedKey !== undefined ? <PartitionFigures list={statements} metricKey={resolvedKey} signed={signed} labels="several" unit="caption" />
              : useAllocFallback ? <PartitionFigures list={fallbackAlloc!} metricKey="allocation" signed={signed} labels="several" unit="caption" />
                : obsFallback.found ? obsFallback.node
                  : <Np fact={PF_FE.statements} />}
        </td>
      </tr>
    );
  };

  const budgetNum = Number(obs?.approvedBudget ?? obs?.capitalFlow.approvedBudget ?? obs?.capitalFlow.budget ?? NaN);
  const allocNum = Number(obs?.allocatedTotal ?? obs?.capitalFlow.allocatedTotal ?? NaN);
  const netFundedNum = Number(obs?.netExternalFlows ?? obs?.capitalFlow.netExternalFlows ?? NaN);
  const budgetCapPct = Number.isFinite(budgetNum) && budgetNum > 0 && Number.isFinite(allocNum)
    ? Math.max(0, Math.min(100, (allocNum / budgetNum) * 100))
    : null;
  const fundedUtilPct = budgetCapPct === null && Number.isFinite(netFundedNum) && netFundedNum > 0 && Number.isFinite(allocNum)
    ? Math.max(0, Math.min(100, (allocNum / netFundedNum) * 100))
    : null;

  return (
    <SectionPanel title="Capital" aside={obs ? "Observed & statements" : "Statements"}>
      <table className="exec-pf-captable exec-pf-statements" aria-label="Capital statements">
        <tbody>
          <tr className="exec-pf-grp"><th scope="colgroup" colSpan={2}>Cash flows</th></tr>
          {CASH_ROWS.filter((r) => r.key !== "net_pnl" && !r.nav).map((r) => row(r.label, r.key, r.altKeys, false, r.total === true, r.signed === true))}
          {obs && !hasPublishedValue(statements, "realized_pnl") ? row("Realized PnL", "realized_pnl", undefined, false, false, true) : null}
          {obs && !hasPublishedValue(statements, "unrealized_pnl") ? row("Unrealized PnL", "unrealized_pnl", undefined, false, false, true) : null}
          {CASH_ROWS.filter((r) => r.key === "net_pnl" || r.nav).map((r) => row(r.label, r.key, r.altKeys, r.nav === true, r.total === true, r.signed === true))}
          {STATEMENT_ROWS.filter((r) => publishes(statements, r.key) || obs != null).map((r) => row(r.label, r.key, undefined, false, false, false))}
          {obs && !publishes(statements, "cash_locked") ? row("Cash locked", "cash_locked", undefined, false, false, false) : null}
          <tr className="exec-pf-grp"><th scope="colgroup" colSpan={2}>Budget, not cash</th></tr>
          {BUDGET_ROWS.map((r) => row(r.label, r.key, r.altKeys, false, false, false))}
        </tbody>
      </table>
      <BudgetBar list={barStatements} title="Allocated of approved budget" />
      {!publishes(barStatements, "current_budget") && budgetCapPct !== null && obs ? (
        <div className="exec-pf-cap-meter" aria-label="Allocated of approved budget">
          <div className="exec-pf-cap-meter-head">
            <span>Allocated of approved budget ({ccy})</span>
            <strong>{budgetCapPct.toFixed(1)}%</strong>
          </div>
          <div className="exec-pf-cap-meter-track" role="meter" aria-label="Allocated of approved budget" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(budgetCapPct.toFixed(1))}>
            <span className="exec-pf-cap-meter-fill" style={{ width: `${budgetCapPct}%` }} />
          </div>
          <div className="exec-pf-cap-meter-sub">
            <Money value={obs.allocatedTotal!} currency={ccy} /> / <Money value={obs.approvedBudget ?? obs.capitalFlow.budget!} currency={ccy} />
          </div>
        </div>
      ) : !publishes(barStatements, "current_budget") && fundedUtilPct !== null && obs ? (
        <div className="exec-pf-cap-meter" aria-label="Allocated vs Net funded">
          <div className="exec-pf-cap-meter-head">
            <span>Allocated vs Net funded ({ccy})</span>
            <strong>{fundedUtilPct.toFixed(1)}%</strong>
          </div>
          <div className="exec-pf-cap-meter-track" role="meter" aria-label="Allocated vs Net funded" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(fundedUtilPct.toFixed(1))}>
            <span className="exec-pf-cap-meter-fill" style={{ width: `${fundedUtilPct}%` }} />
          </div>
          <div className="exec-pf-cap-meter-sub">
            <Money value={obs.allocatedTotal!} currency={ccy} /> allocated of <Money value={obs.netExternalFlows ?? obs.capitalFlow.netExternalFlows!} currency={ccy} /> net funded · no cap set
          </div>
        </div>
      ) : null}
      {obs?.capitalFlow.events && obs.capitalFlow.events.length > 0 ? (
        <details className="exec-pf-events">
          <summary>Capital flow timeline ({obs.capitalFlow.events.length} events)</summary>
          <ul className="exec-pf-events-list">
            {obs.capitalFlow.events.map((ev, idx) => (
              <li key={`${ev.tsMs}-${ev.kind}-${idx}`} className="exec-pf-events-item">
                <span className="exec-pf-dim">{formatInstant(ev.tsMs)}</span>
                <Flag kind={ev.kind === "RETURNED" ? "neutral" : ev.kind === "ADDED" ? "applied" : "ok"} label={ev.kind === "INITIAL" ? "Initial" : ev.kind === "ADDED" ? "Added" : "Returned"} size="sm" />
                <span>{ev.detail}</span>
                <Money value={ev.kind === "RETURNED" ? `-${ev.amount}` : ev.amount} currency={ccy} signed />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="exec-pf-note exec-pf-source">
        By funding source: <GapWhy className="exec-blk-np-word" gap="FE-032" text={"\u2014"} name="No value, reason (funding source)" rows={["No per-source attribution is published for the portfolio's capital (owner: TS/Edge capital statements)."]} />
      </p>
    </SectionPanel>
  );
}

/**
 * Concentration: the HHI the dataset publishes, and the stacked bar of the alpha shares the server publishes
 * (`allocation_share_pct` of the groups by `alpha_id`; a width is that published number, never a share worked out here).
 */
function ConcentrationCard({ list, groups, observedPortfolio = null }: { list: readonly ManagerPartitionedMetrics[] | null; groups: readonly ManagerGroup[]; observedPortfolio?: ObservedPortfolioItem | null }) {
  const observedConcentration = observedPortfolio?.concentrationFraction ?? null;
  const obsAlphas = observedPortfolio?.capitalFlow.alphas ?? [];
  const ccy = observedPortfolio?.baseCurrency ?? "USDT";
  return (
    <SectionPanel title="Concentration" aside="HHI">
      {list !== null ? <PartitionFigures list={list} metricKey="concentration_hhi" /> : observedConcentration !== null ? <p className="exec-pf-note"><ObservedFraction fraction={observedConcentration} mode="ratio" /> <span className="exec-pf-dim">· observed max single-alpha share (active)</span></p> : <p className="exec-pf-note"><Np fact={PF_FE.concentration} /></p>}
      {groups.length > 0 ? <ShareBar groups={groups} /> : obsAlphas.some((a) => !a.isArchived && Number(a.nav ?? a.allocation ?? 0) > 0) ? (
        <ObservedShareBar alphas={obsAlphas} currency={ccy} />
      ) : (
        <p className="exec-pf-note"><AbsentValue gap="FE-005" reason="Alpha shares are not published for this portfolio, so no bar is drawn (owner: TS/Edge manager dataset)." /></p>
      )}
    </SectionPanel>
  );
}

function Attention({ ctx }: { ctx: TabCtx }) {
  const deployments = ctx.deployments.filter((d) => d.healthKind !== "ok");
  const accounts = ctx.accounts.filter((a) => a.syncKind !== "ok" || (a.openFindings !== null && a.openFindings > 0));
  return (
    <SectionPanel title="Needs attention" aside={<InternalLink to={ctx.routes.operations} search={ctx.search}>Operations</InternalLink>}>
      {deployments.length === 0 && accounts.length === 0 ? (
        <p className="exec-pf-note" title="Every deployment reports Ready and every account Synced in the projection. This is the published state, not a guarantee.">No deployment or account is flagged in the projection. Incidents linked to this portfolio's operations are on the People tab.</p>
      ) : (
        <ul className="exec-pf-attn">
          {deployments.map((d) => (
            <li key={d.deploymentId}>
              <span className="exec-pf-attn-head">
                <Flag kind={d.healthKind} label={d.healthLabel} size="sm" />
                <InternalLink to={ctx.routes.deployment(d.deploymentId, d.stage)} search={ctx.search}>{d.deploymentId}</InternalLink>
              </span>
              <span className="exec-pf-dim">{d.alphaLabel} · {d.stageLabel}</span>
            </li>
          ))}
          {accounts.map((a) => (
            <li key={a.accountId}>
              <span className="exec-pf-attn-head">
                <Flag kind={a.syncKind === "ok" ? "attention" : a.syncKind} label={a.syncKind === "ok" ? "Open findings" : a.syncLabel} size="sm" />
                {ctx.mayOpenAccounts ? <InternalLink to={ctx.routes.account(a.accountId)} search={ctx.search}>{a.accountId}</InternalLink> : a.accountId}
              </span>
              {a.openFindings !== null && a.openFindings > 0 ? <span className="exec-pf-dim">{a.openFindings} open {a.openFindings === 1 ? "finding" : "findings"}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </SectionPanel>
  );
}

export function Overview({ ctx }: { ctx: TabCtx }) {
  const { identity, deployments, accounts, environments } = ctx;
  const alphaCount = new Set(deployments.map((d) => d.strategyId ?? d.alphaLabel)).size;
  const simulated = environments.some((env) => env !== "live");
  const netPnlList = figureSource(datasetOf(ctx), "net_pnl", identity.portfolioId);
  const returnList = figureSource(datasetOf(ctx), "return_30d_pct", identity.portfolioId);
  const drawdownList = figureSource(datasetOf(ctx), "max_drawdown_pct", identity.portfolioId);
  const hhiList = figureSource(datasetOf(ctx), "concentration_hhi", identity.portfolioId);
  const scoreList = figureSource(datasetOf(ctx), SCORE_KEYS.score, identity.portfolioId);
  const contributorsRead = ctx.reads.contributors;
  const contributorGroups = (contributorsRead.phase === "ready" ? contributorsRead.value : contributorsRead.phase === "loading" || contributorsRead.phase === "error" ? contributorsRead.last : null)?.groups ?? [];
  const contributors = contributorsView({
    served: ctx.reads.dataset.phase !== "idle",
    fundRead: ctx.reads.dataset,
    fund: datasetOf(ctx),
    grouped: contributorsRead,
  });
  const selectedCapital = ctx.reads.capital[ctx.reads.selected];
  const capitalAllocations = identity.allocationByCurrency.length === 0 && selectedCapital.phase === "ready" && selectedCapital.value.data !== null
    ? capitalRows(selectedCapital.value.data).flatMap((row) => (row.allocated !== null ? [{ currency: row.currency, value: row.allocated }] : []))
    : [];
  return (
    <div className="exec-pf-stack">
      {simulated ? <p className="exec-pf-banner" data-tone="info">Part of this portfolio is simulated capital (Paper and Sandbox). That part is never added to the Real-funded figures.</p> : null}
      <PfKpiStrip label="Portfolio identity">
        <PfKpi label="NAV"><NavFigure ctx={ctx} /></PfKpi>
        {!hasPublishedValue(netPnlList, "net_pnl") && ctx.observedPortfolio && (ctx.observedPortfolio.realizedPnl != null || ctx.observedPortfolio.unrealizedPnl != null) ? (
          <>
            <PfKpi
              label="Realized PnL"
              note={(() => {
                const arch = ctx.observedPortfolio.archivedRealizedPnl;
                const totalR = ctx.observedPortfolio.lifetimeRealizedPnl ?? ctx.observedPortfolio.realizedPnl;
                if (arch == null) return "Lifetime cumulative · net of fees & funding";
                const act = ctx.observedPortfolio.activeRealizedPnl ?? String(Number(totalR ?? 0) - Number(arch));
                return (
                  <span title={`Lifetime realized ${totalR ?? "0"} = Active (${act}) + Archived (${arch})`}>
                    Active <Money value={act} currency={ctx.observedPortfolio.baseCurrency} signed /> · Arch. <Money value={arch} currency={ctx.observedPortfolio.baseCurrency} signed />
                  </span>
                );
              })()}
            >
              {(ctx.observedPortfolio.lifetimeRealizedPnl ?? ctx.observedPortfolio.realizedPnl) != null
                ? <Money value={(ctx.observedPortfolio.lifetimeRealizedPnl ?? ctx.observedPortfolio.realizedPnl)!} currency={ctx.observedPortfolio.baseCurrency} signed />
                : <Np fact={PF_FE.netPnl} />}
            </PfKpi>
            <PfKpi
              label="Unrealized PnL"
              note={ctx.observedPortfolio.netPnl != null
                ? <span title={`Realized + Unrealized = Net PnL (${ctx.observedPortfolio.netPnl} ${ctx.observedPortfolio.baseCurrency})`}>Net PnL <Money value={ctx.observedPortfolio.netPnl} currency={ctx.observedPortfolio.baseCurrency} signed /></span>
                : "Open positions · live mark-to-market"}
            >
              {ctx.observedPortfolio.unrealizedPnl != null
                ? <Money value={ctx.observedPortfolio.unrealizedPnl} currency={ctx.observedPortfolio.baseCurrency} signed />
                : <Money value="0" currency={ctx.observedPortfolio.baseCurrency} />}
            </PfKpi>
          </>
        ) : (
          <PfKpi label="Net PnL" note={hasPublishedValue(netPnlList, "net_pnl") || ctx.observedPortfolio?.netPnl || netPnlList !== null ? `Window ${ctx.window}` : "Windowed; needs the window"}>
            {hasPublishedValue(netPnlList, "net_pnl") ? <PartitionFigures list={netPnlList!} metricKey="net_pnl" signed unit="caption" /> : ctx.observedPortfolio?.netPnl ? <Money value={ctx.observedPortfolio.netPnl} currency={ctx.observedPortfolio.baseCurrency} signed /> : netPnlList !== null ? <PartitionFigures list={netPnlList} metricKey="net_pnl" signed unit="caption" /> : <Np fact={PF_FE.netPnl} />}
          </PfKpi>
        )}
        <PfKpi label="Return" note={hasPublishedValue(returnList, "return_30d_pct") || ctx.observedPortfolio?.returnFraction || returnList !== null ? `Window ${ctx.window}` : "Windowed; methodology per source"}>
          {hasPublishedValue(returnList, "return_30d_pct") ? <PartitionFigures list={returnList!} metricKey="return_30d_pct" signed unit="caption" /> : ctx.observedPortfolio?.returnFraction ? <ObservedFraction fraction={ctx.observedPortfolio.returnFraction} signed /> : returnList !== null ? <PartitionFigures list={returnList} metricKey="return_30d_pct" signed unit="caption" /> : <Np fact={PF_FE.ret} />}
        </PfKpi>
        <PfKpi label="Drawdown" note={hasPublishedValue(drawdownList, "max_drawdown_pct") ? `Dataset max, window ${ctx.window} (the chart draws its own series)` : ctx.observedPortfolio?.maxDrawdownFraction ? `Observed max, window ${ctx.window}` : drawdownList !== null ? `Dataset max, window ${ctx.window} (the chart draws its own series)` : "Needs the NAV series"}>
          {hasPublishedValue(drawdownList, "max_drawdown_pct") ? <PartitionFigures list={drawdownList!} metricKey="max_drawdown_pct" signed unit="caption" /> : ctx.observedPortfolio?.maxDrawdownFraction ? <ObservedFraction fraction={ctx.observedPortfolio.maxDrawdownFraction} signed /> : drawdownList !== null ? <PartitionFigures list={drawdownList} metricKey="max_drawdown_pct" signed unit="caption" /> : <Np fact={PF_FE.drawdown} />}
        </PfKpi>
        <PfKpi label="Portfolio score" note={hasPublishedValue(scoreList, SCORE_KEYS.score) ? `Direct from NAV, window ${ctx.window}` : ctx.observedPortfolio?.observedScore ? `Observed, window ${ctx.window}` : scoreList !== null ? `Direct from NAV, window ${ctx.window}` : "Direct from the portfolio NAV"}>
          {hasPublishedValue(scoreList, SCORE_KEYS.score) ? (
            <span className="exec-pf-kpi-score"><ScoreList list={scoreList!} full /></span>
          ) : ctx.observedPortfolio?.observedScore ? (
            <span className="exec-pf-kpi-score">
              {(() => {
                const obsBand = bandOf(ctx.observedPortfolio.observedScore.score);
                return (
                  <span className="exec-pf-score" data-band={obsBand}>
                    <span className="exec-pf-score-top">
                      <span className="exec-pf-score-val">{Number(ctx.observedPortfolio.observedScore.score).toFixed(2)}</span>
                      <ScoreBandChip band={obsBand} />
                    </span>
                  </span>
                );
              })()}
            </span>
          ) : scoreList !== null ? (
            <span className="exec-pf-kpi-score"><ScoreList list={scoreList} full /></span>
          ) : (
            <Np fact={PF_FE.score} />
          )}
        </PfKpi>
        {publishes(datasetOf(ctx)?.capitalStatements ?? [], "allocation") ? (
          <PfKpi label="Allocated (current)" note="Of the approved budget · same statement as Capital">
            <PartitionFigures list={datasetOf(ctx)?.capitalStatements ?? []} metricKey="allocation" labels="several" unit="caption" />
          </PfKpi>
        ) : ctx.observedPortfolio?.allocatedTotal ? (
          <PfKpi label={`Allocated, ${ENVIRONMENT_LABEL[ctx.reads.selected]}`} note="Active allocations · matches Capital">
            <Money value={ctx.observedPortfolio.allocatedTotal} currency={ctx.observedPortfolio.baseCurrency} />
          </PfKpi>
        ) : identity.allocationByCurrency.length > 0 || capitalAllocations.length === 0 ? (
          <PfKpi label="Allocated, all books" note="Real-funded and Simulated together: the resource's own figure">
            <MoneyList entries={identity.allocationByCurrency} empty={<Absent reason="no allocation published" />} />
          </PfKpi>
        ) : (
          <PfKpi label={`Allocated, ${ENVIRONMENT_LABEL[ctx.reads.selected]}`} note="Per currency from server capital derivation (multi-allocation portfolio)">
            <MoneyList entries={capitalAllocations} empty={<Absent reason="no allocation published" />} />
          </PfKpi>
        )}
        <PfKpi label="Deployments" note={`${alphaCount} ${alphaCount === 1 ? "alpha" : "alphas"} · ${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}${identity.holdingsCount !== null ? ` · ${identity.holdingsCount} holdings` : ""}`}>{deployments.length === 0 && ctx.resource.unavailableBranches.includes(NO_DEPLOYMENT_IN_PROFILE)
          ? <Absent reason="none linked in the Paper profile this page reads" />
          : deployments.length}</PfKpi>
      </PfKpiStrip>
      <PfNotAvailableLine facts={scoreList !== null ? OTHER_GAPS : UNPUBLISHED_OVERVIEW} className="exec-pf-na-line" />
      <div className="exec-pf-grid2 exec-pf-perf-grid">
        <PerformanceCard ctx={ctx} />
        <CapitalCard ctx={ctx} />
      </div>
      <EquityCard ctx={ctx} />
      <SectionPanel title="Contributors" aside={contributors.kind === "ready" ? `By alpha · window ${ctx.window}` : ctx.observedPortfolio?.capitalFlow.alphas.length ? `Observed · ${ctx.observedPortfolio.capitalFlow.alphas.length} members` : "Amount · Return · Score"}>
        {contributors.kind === "ready" || !ctx.observedPortfolio?.capitalFlow.alphas.length ? (
          <ContributorsBody view={contributors} />
        ) : (
          <ObservedPortfolioContributors
            alphas={ctx.observedPortfolio.capitalFlow.alphas}
            currency={ctx.observedPortfolio.baseCurrency}
            routes={ctx.routes}
            search={ctx.search}
          />
        )}
      </SectionPanel>
      <div className="exec-pf-grid2">
        <Attention ctx={ctx} />
        <ConcentrationCard list={hhiList} groups={contributorGroups} observedPortfolio={ctx.observedPortfolio ?? null} />
      </div>
    </div>
  );
}
