/**
 * Performance: the actual equity path, the simulated paths apart from it, and
 * the research frame.
 *
 * Three facets, as in the hi-fi, and they never share an axis:
 *  - Actual: the book's own equity series, exact decimals, per currency
 *    partition. Paper and Sandbox books are drawn hatched and worded as
 *    simulated. Windowed return is not published (FE-006), so the panel
 *    prints the words, not a figure derived from the line. The drawdown pane
 *    under the chart is the published DRAWDOWN series of the alpha (WP-K,
 *    FE-025), a ratio at or below zero in the source's own scale; while the
 *    source does not publish it the pane keeps the typed absence.
 *  - Forward simulated: each stage's own daily closes (stage drift), one row
 *    each, "never stitched into actual". Returns per stage are FE-006.
 *  - Research OOS: the bound run is not published (FE-029).
 */
import type { ReactNode } from "react";

import { PanelState } from "../../../components/states";
import type { ObservedTimeline } from "../../../api/observedTimeline";
import type { EventKind } from "../../charts";
import type { ManagerMetricRead } from "../../readers/managerMetric";
import type { ObservedAlphaDetail, ObservedAlphaItem } from "../../readers/observedAnalytics";
import { shortDeploymentId } from "../../opaqueId";
import type { FinancialChartPayload } from "../../../api/financialChart";
import type { StageDrift } from "../../../hifiInsight";
import { CardsTable, type CardsColumn } from "../../cardsTable";
import { Flag } from "../../Flag";
import { NaWhy, NotAvailableLine, SectionPanel } from "../../blocks";
import { ChartTools, DivBars, EquityPanel, Spark, type DivBarRow, type SeriesPoint } from "../../charts";
import { ENV_LABEL, type ExecEnv } from "../../urlState";
import { readUtcEpochMs } from "../../../screenDataContract";
import { chartPointsOf, seriesCaptionShort, shiftDecimalTwo, unavailableChart } from "../series/seriesModel";
import type { SeriesReadState } from "../series/useManagerSeries";
import type { DrawdownInput } from "../../charts/EquityPanel";
import type { EvidenceSection } from "../../readers/approvalEvidence";
import type { LifecycleVenuePnl } from "../../readers/alphaLifecycle";
import { compareDecimal } from "../../charts";
import { Na } from "./cells";
import { DaysValue, RowFigure, WindowedFigures, type DatasetReadState } from "./DatasetFigures";

const NO_NAMES: ReadonlyMap<string, string> = new Map();
import { ROW_CAP, stageWord, type DeploymentRow, type EquityPanelInput, type StagePath } from "./model";
import { Np } from "./np";
import type { PagedRead, Read } from "./useAlphaReads";
import { useRibbon, type RibbonData } from "./ribbonModel";
import type { LifeEvent, StageSpan } from "./lifecycleModel";

export type PerformanceView = "act" | "sim" | "oos";
export const PERFORMANCE_VIEWS: readonly { id: PerformanceView; label: string }[] = [
  { id: "act", label: "Actual" },
  { id: "sim", label: "Forward simulated" },
  { id: "oos", label: "Research OOS" },
];

export interface PerformanceTabProps {
  /** The read's published as-of (ms), printed once beside the equity and drawdown readouts. */
  readAsOf?: number;
  /** The deployment rows of the read, either variant. */
  rows: readonly DeploymentRow[];
  /** Set on a SCOPED_V2 read: the body's reason for stating no money total (then no bar is drawn from a row). */
  noTotals?: string | null;
  /** The Manager dataset read for this alpha and Book (windowed figures); absent when the caller does not read it. */
  dataset?: DatasetReadState;
  /** Portfolio display names by id (from the alpha body); an id with no stated name prints as the id. */
  names?: ReadonlyMap<string, string>;
  env: ExecEnv;
  equity: Read<FinancialChartPayload>;
  drift: Read<StageDrift>;
  inputs: readonly EquityPanelInput[];
  paths: readonly StagePath[];
  view: PerformanceView;
  onView: (view: PerformanceView) => void;
  /** The observed timeline (decisions) and the dataset's lifecycle events: the ribbon pinned on the chart is the same one the Activity tab draws. */
  timeline?: PagedRead<ObservedTimeline>;
  /** The alpha's DRAWDOWN series read (`execution-manager-series.v1`, subject ALPHA). Absent when the caller does not ask for it: the pane keeps its typed absence. */
  drawdown?: SeriesReadState;
  /** Observed snapshot drawdown fallback (`/views/equity-chart?metric=drawdown`) used only when Manager DRAWDOWN fails (e.g., 503 while source-dark). */
  observedDrawdown?: Read<FinancialChartPayload>;
  /** Net PnL per venue from the lifecycle read (WP-K); `null`/absent keeps the section off. */
  venues?: EvidenceSection<readonly LifecycleVenuePnl[]> | null;
  life?: { events: readonly LifeEvent[]; missing: readonly EventKind[]; spans?: readonly StageSpan[]; future?: number };
  /** Core Observed time series fallback when `FinancialChart` has no equity inputs for this book. */
  observedSeries?: ObservedAlphaDetail["series"] | null;
  observedCurrency?: string | null;
  /** Observed alpha analytics fallback (position breakdown, cost drag, forward observation, windowed figures). */
  observedAlpha?: ObservedAlphaItem | null;
}

const NO_LIFE = { events: [] as readonly LifeEvent[], missing: ["stage", "decision", "incident", "recall", "flow"] as readonly EventKind[] };
const NO_TIMELINE: PagedRead<ObservedTimeline> = { read: { phase: "idle" }, loadingMore: false, moreError: null, hasMore: false, loadMore: () => undefined };

const NO_DRAWDOWN: DrawdownInput = { kind: "absent", copy: "Not available", reason: "The source publishes no drawdown series for this book; the windowed maximum is the tile above when it is published." };

/** The pane under the chart and the caption under it, by what the DRAWDOWN read said. Nothing is derived from the equity line. */
function drawdownOf(read: SeriesReadState | undefined): { input: DrawdownInput; caption: string | null } {
  if (read === undefined) return { input: NO_DRAWDOWN, caption: null };
  const series = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
  if (series === null) {
    return read.phase === "error"
      ? { input: { kind: "absent", copy: "Not available", reason: `The drawdown series could not be read (${read.reason}). Nothing is drawn.` }, caption: null }
      : { input: { kind: "absent", copy: "Loading the drawdown" }, caption: null };
  }
  const entry = series.series[0]!;
  if (entry.state === "UNAVAILABLE") {
    const { copy, reason } = unavailableChart(entry, "FE-025");
    return { input: { kind: "absent", copy, reason }, caption: null };
  }
  if (entry.state === "EMPTY") return { input: { kind: "absent", copy: "No points in this window", reason: "The source published a drawdown series with no point in the window." }, caption: seriesCaptionShort(series.metric, entry) };
  return { input: { kind: "series", points: chartPointsOf(entry) }, caption: seriesCaptionShort(series.metric, entry) };
}

/** Convert an observed snapshot drawdown fraction (`0.00044873` = 0.044873%) into a non-positive percent string for `EquityPanel` (`<= 0`). */
function observedDrawdownPercent(exact: string): string | null {
  const shifted = shiftDecimalTwo(exact);
  if (shifted === null) return null;
  if (!/[1-9]/.test(shifted)) return "0";
  return shifted.startsWith("-") ? shifted : `-${shifted}`;
}

/** Observed drawdown fallback from `account_equity_snapshots` when Manager DRAWDOWN is unavailable. Never fabricates from equity. */
function observedDrawdownOf(read: Read<FinancialChartPayload> | undefined, preferredCurrency: string | null): { input: DrawdownInput; caption: string } | null {
  if (read === undefined || read.phase !== "ready" || read.value.metric !== "drawdown" || read.value.series.length === 0) return null;
  const candidates = read.value.series.map((s) => {
    const points: SeriesPoint[] = [];
    let drawable = 0;
    for (const [t, raw] of s.points) {
      const ms = readUtcEpochMs(t);
      if (ms === null) continue;
      if (raw === null) {
        points.push({ t: ms, v: null });
        continue;
      }
      const pct = observedDrawdownPercent(raw);
      if (pct !== null) drawable += 1;
      points.push({ t: ms, v: pct });
    }
    return { currency: s.currency, points, drawable };
  }).filter((c) => c.drawable >= 2);
  if (candidates.length === 0) return null;
  const chosen = candidates.find((c) => preferredCurrency !== null && c.currency === preferredCurrency) ?? candidates[0]!;
  return {
    input: { kind: "series", points: chosen.points },
    caption: `Observed snapshots · not TS-qualified (account_equity_snapshots${chosen.currency ? ` · ${chosen.currency}` : ""})`,
  };
}

/** The lowest point of the published DRAWDOWN series, as the pane draws it; `null` when the series is not ready or has no readable point. */
export function drawdownLowOf(read: SeriesReadState | undefined): string | null {
  if (read === undefined || read.phase !== "ready") return null;
  const entry = read.value.series[0];
  if (entry === undefined || entry.state !== "AVAILABLE") return null;
  let low: string | null = null;
  for (const point of chartPointsOf(entry)) {
    if (point.v === null) continue;
    if (low === null || compareDecimal(point.v, low) < 0) low = point.v;
  }
  return low;
}

function ActualFacet({ env, equity, inputs, drift, rb, drawdown, observedDrawdown, readAsOf, observedSeries, observedCurrency }: Pick<PerformanceTabProps, "env" | "equity" | "inputs" | "drift" | "drawdown" | "observedDrawdown" | "readAsOf" | "observedSeries" | "observedCurrency"> & { rb: RibbonData }) {
  const observedDd = drawdown?.phase === "error" ? observedDrawdownOf(observedDrawdown, inputs[0]?.currency ?? null) : null;
  const dd = observedDd ?? drawdownOf(drawdown);
  const loading = equity.phase === "loading" || equity.phase === "idle" || (inputs.length === 0 && drift.phase === "loading");
  if (loading) return <PanelState status="loading" />;
  if (inputs.length === 0) {
    if (observedSeries && observedSeries.length >= 2) {
      const currency = observedCurrency ?? "USDT";
      const points: SeriesPoint[] = observedSeries.flatMap((pt) => {
        const t = readUtcEpochMs(pt.tsMs);
        return t === null ? [] : [{ t, v: pt.equity }];
      });
      const ddPoints: SeriesPoint[] = observedSeries.flatMap((pt) => {
        const t = readUtcEpochMs(pt.tsMs);
        return t === null ? [] : [{ t, v: observedDrawdownPercent(pt.drawdownFraction) ?? "0" }];
      });
      if (points.length >= 2) {
        const ddInput: DrawdownInput = dd.input.kind === "series"
          ? dd.input
          : { kind: "series", points: ddPoints };
        const from = points[0]!.t;
        const to = points[points.length - 1]!.t;
        const segments = env !== "live" ? [{ kind: "simulated" as const, from, to }] : undefined;
        return (
          <div className="exec-alp2-equity-stack" data-testid="alpha-observed-equity">
            <div className="exec-alp2-equity">
              {rb.chips}
              <ChartTools
                label={`Equity, ${ENV_LABEL[env]}, ${currency}`}
                columns={[{ key: "observed-equity", label: `${ENV_LABEL[env]} · ${currency}`, points, currency }]}
              >
                <EquityPanel
                  label={`Equity, ${ENV_LABEL[env]}, ${currency}`}
                  seriesName="Observed account equity"
                  points={points}
                  currency={currency}
                  state={{ kind: "partial", reason: "Observed snapshots (account_equity_snapshots)" }}
                  segments={segments}
                  height={240}
                  ribbon={rb.ribbon}
                  domain={rb.domain ?? { from, to }}
                  drawdown={ddInput}
                  readAsOf={to}
                />
              </ChartTools>
            </div>
          </div>
        );
      }
    }
    // Both typed causes are said: the equity read's own, and the stage-drift read's when that is the one that failed.
    const reason = equity.phase === "error" ? (drift.phase === "error" ? `${equity.reason} Stage drift: ${drift.reason}` : equity.reason)
      : drift.phase === "error" ? `No equity series is published for this book. Stage drift: ${drift.reason}`
      : "No equity series is published for this book.";
    return (
      <EquityPanel
        label={`Equity, ${ENV_LABEL[env]}`}
        points={[]}
        state={{ kind: "unavailable", copy: "Not available", reason }}
      />
    );
  }
  return (
    <div className="exec-alp2-equity-stack">
      {inputs.map((input, index) => (
        <div key={input.key} className="exec-alp2-equity">
          {index === 0 ? rb.chips : null}
          <ChartTools
            label={`Equity, ${ENV_LABEL[env]}${input.currency ? `, ${input.currency}` : ""}`}
            columns={input.state.kind === "unavailable" ? [] : [{ key: input.key, label: input.label, points: input.points, currency: input.currency ?? undefined }]}
          >
            <EquityPanel
              label={`Equity, ${ENV_LABEL[env]}${input.currency ? `, ${input.currency}` : ""}`}
              seriesName={input.label}
              points={input.points}
              currency={input.currency ?? undefined}
              state={input.state}
              segments={input.segments}
              height={240}
              {...(index === 0 ? { ribbon: rb.ribbon, domain: rb.domain ?? undefined, drawdown: dd.input, ...(readAsOf === undefined ? {} : { readAsOf }) } : {})}
            />
          </ChartTools>
          {/* The book is the segmented control above, the sampling is the chart's own envelope line, and the windowed figures are the one "Not available" line of the screen. */}
          {index === 0 && rb.gaps !== null ? <p className="exec-alp2-cap">{rb.gaps}</p> : null}
          {index === 0 && dd.caption !== null ? <p className="exec-alp2-cap" data-testid="drawdown-caption"><span>{dd.caption}</span></p> : null}
          {input.gapCount > 0 ? <p className="exec-alp2-cap"><span>{input.gapCount} {input.gapCount === 1 ? "gap" : "gaps"} the source declared</span></p> : null}
        </div>
      ))}
    </div>
  );
}

function SimulatedFacet({ paths, drift }: Pick<PerformanceTabProps, "paths" | "drift">) {
  if (drift.phase === "loading" || drift.phase === "idle") return <PanelState status="loading" />;
  if (drift.phase === "error") return <PanelState status={drift.status} reason={drift.reason} />;
  const columns: CardsColumn<StagePath>[] = [
    { key: "stage", label: "Stage", render: (p) => stageWord(p.stage) },
    {
      key: "domain",
      label: "Domain",
      render: (p) => <Flag kind={p.stage === "live" ? "ok" : "na"} label={p.stage === "live" ? "Real-funded" : "Simulated"} size="sm" />,
    },
    { key: "closes", label: "Closes", numeric: true, render: (p) => (p.deployed ? String(p.closes) : <Na why={p.reason ?? undefined} />) },
    { key: "gaps", label: "Gap days", numeric: true, render: (p) => (p.deployed ? String(p.gapDays) : null) },
    {
      key: "path",
      label: "Path",
      render: (p) =>
        p.deployed && p.closes > 0 ? <Spark values={p.values} label={`${stageWord(p.stage)} daily closes`} tone={p.stage === "live" ? "series" : "sim"} width={96} height={20} /> : null,
    },
  ];
  return (
    <>
      <CardsTable columns={columns} rows={paths} rowKey={(p) => p.stage} label="Equity path per stage" />
      <p className="exec-alp2-cap">
        <span>Own path per stage</span>
        <span>Never stitched into actual</span>
        <span>Daily closes; a gap day is a close the source did not publish</span>
      </p>
    </>
  );
}

function OosFacet() {
  return <NotAvailableLine facts={[{ label: "Bound run", id: "FE-029" }, { label: "OOS return", id: "FE-029" }, { label: "Artifact available", id: "FE-029" }]} />;
}

function fmtObsMoney(value: string | null | undefined, currency: string, signed = false): string {
  if (value === null || value === undefined) return "\u2014";
  const n = Number(value);
  if (!Number.isFinite(n)) return "\u2014";
  const sign = n < 0 ? "-" : signed && n > 0 ? "+" : "";
  return `${sign}${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n))} ${currency}`;
}

function toneOfStr(value: string | null | undefined): "positive" | "negative" | undefined {
  if (value === null || value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return undefined;
  return n > 0 ? "positive" : "negative";
}

/** Current net PnL by deployment or observed position breakdown; partitions are never merged. */
function Contribution({
  rows,
  noTotals,
  observedAlpha = null,
  env,
}: {
  rows: readonly DeploymentRow[];
  noTotals: string | null;
  observedAlpha?: ObservedAlphaItem | null;
  env: ExecEnv;
}) {
  const obsPositions = observedAlpha?.positionContributions ?? [];
  const hasObsPositions = obsPositions.length > 0;
  const hasObsNet = observedAlpha?.netPnl != null;

  if (noTotals !== null && !hasObsPositions && !hasObsNet) {
    // SCOPED_V2: the body states no per-deployment money and a total would be implied. Say so once; draw nothing.
    return (
      <p className="exec-alp2-line">
        <Np id="FE-005">Net PnL by deployment</Np>
        <span className="exec-alp2-why">{noTotals}</span>
      </p>
    );
  }

  if (hasObsPositions && observedAlpha) {
    const ccy = observedAlpha.currency || "USDT";
    const bars: DivBarRow[] = obsPositions.slice(0, ROW_CAP).map((p) => ({
      id: p.instrumentId,
      label: `${p.instrumentId}${p.side ? ` · ${p.side}` : ""}`,
      value: p.netPnl,
    }));
    const bookWord = env === "live" ? "Real-funded" : "Simulated";
    return (
      <div className="exec-alp2-contrib">
        <DivBars
          label={`Observed PnL by instrument, ${bookWord}, ${ccy}`}
          rows={bars}
          currency={ccy}
          total={obsPositions.length}
        />
        <p className="exec-alp2-cap">
          <span>Account Net PnL: <strong data-tone={toneOfStr(observedAlpha.netPnl)}>{fmtObsMoney(observedAlpha.netPnl, ccy, true)}</strong></span>
          <span>Realized (net): {fmtObsMoney(observedAlpha.realizedPnl, ccy, true)}</span>
          <span>Unrealized: {fmtObsMoney(observedAlpha.unrealizedPnl, ccy, true)}</span>
          {observedAlpha.actualFees != null ? <span>Fees: {fmtObsMoney(observedAlpha.actualFees, ccy)}</span> : null}
          {observedAlpha.funding != null ? <span>Funding: {fmtObsMoney(observedAlpha.funding, ccy, true)}</span> : null}
        </p>
      </div>
    );
  }

  if (rows.length === 0) {
    if (hasObsNet && observedAlpha) {
      const ccy = observedAlpha.currency || "USDT";
      return (
        <div className="exec-alp2-contrib">
          <DivBars
            label={`Observed net PnL, ${ENV_LABEL[env]}, ${ccy}`}
            rows={[{ id: observedAlpha.deploymentId || observedAlpha.alphaId, label: `${observedAlpha.label}${observedAlpha.venue ? ` · ${observedAlpha.venue}` : ""}`, value: observedAlpha.netPnl }]}
            currency={ccy}
          />
        </div>
      );
    }
    return <Na why="No deployment is published." />;
  }

  if (noTotals !== null && hasObsNet && observedAlpha) {
    const ccy = observedAlpha.currency || "USDT";
    return (
      <div className="exec-alp2-contrib">
        <DivBars
          label={`Observed net PnL, ${ENV_LABEL[env]}, ${ccy}`}
          rows={[{ id: observedAlpha.deploymentId || observedAlpha.alphaId, label: `${observedAlpha.label}${observedAlpha.venue ? ` · ${observedAlpha.venue}` : ""}`, value: observedAlpha.netPnl }]}
          currency={ccy}
        />
      </div>
    );
  }

  // One chart per book AND currency: Paper and Sandbox are Simulated, Canary and Live Real-funded, and the two are never drawn on one axis (QA6 R2-02/R2-03).
  const bookOf = (r: DeploymentRow) => (r.stage === "paper" || r.stage === "sandbox" ? "Simulated" : r.stage === "canary" || r.stage === "live" ? "Real-funded" : "Book not stated");
  const groups = [...new Set(rows.map((r) => `${bookOf(r)}|${r.currency ?? ""}`))].sort();
  return (
    <div className="exec-alp2-contrib">
      {groups.map((group) => {
        const [book, currency] = group.split("|") as [string, string];
        const mine = rows.filter((r) => bookOf(r) === book && (r.currency ?? "") === currency);
        const bars: DivBarRow[] = mine.slice(0, ROW_CAP).map((r) => ({ id: r.id, label: `${r.stageLabel} · ${shortDeploymentId(r.id, r.venue)}`, value: r.netPnl }));
        return <DivBars key={group} label={`Current net PnL by deployment, ${book}, ${currency}`} rows={bars} currency={currency} total={mine.length} />;
      })}
    </div>
  );
}

/** Net PnL by venue as the source states it: one row per venue, book and currency; nothing is added across venues or currencies. */
function VenueContribution({ venues }: { venues: readonly LifecycleVenuePnl[] }) {
  return (
    <SectionPanel title="Contribution by venue" aside="Per venue, never summed">
      {venues.length === 0 ? <Na why="No venue figure is published." /> : (
        <>
        {/* One bar chart per book and currency (never one axis across currencies). Each bar prints its own exact figure: a second table of the same
            figures drew every venue twice (QA6 R2-13). */}
        <div data-testid="venue-pnl">
        {[...new Set(venues.map((v) => `${v.economicDomain}|${v.currency}`))].sort().map((group) => {
          const mine = venues.filter((v) => `${v.economicDomain}|${v.currency}` === group);
          return <DivBars key={group} label={`Net PnL by venue, ${mine[0]!.economicDomain === "ACTUAL" ? "Real-funded" : "Simulated"}, ${mine[0]!.currency}`} rows={mine.map((v) => ({ id: v.venue, label: v.venue, value: v.exact }))} currency={mine[0]!.currency} />;
        })}
        </div>
        </>
      )}
    </SectionPanel>
  );
}

export function PerformanceTab(props: PerformanceTabProps) {
  const { rows, env, view, onView } = props;
  const rb = useRibbon(props.timeline ?? NO_TIMELINE, props.life ?? NO_LIFE, props.paths, props.inputs[0] ?? null);
  const obs = props.observedAlpha ?? null;
  const obsCcy = obs?.currency || props.observedCurrency || "USDT";
  const hasDatasetMetric = (metricKey: string): boolean =>
    props.dataset?.phase === "ready" && props.dataset.value.items.some((r) => r.economicPartitions.some((p) => p.metrics.has(metricKey)));
  // Cost drag and forward days are keys the Manager dataset may carry per row; without them, fall back to observed when available, else keep Not published request id.
  const fig = (metricKey: string, fallback: ReactNode, cell?: (metric: ManagerMetricRead | null) => ReactNode): ReactNode =>
    props.dataset ? <RowFigure read={props.dataset} names={props.names ?? NO_NAMES} metricKey={metricKey} fallback={fallback} cell={cell} /> : fallback;
  const costFeesNode = hasDatasetMetric("cost_drag_fees")
    ? fig("cost_drag_fees", <Np id="FE-025" />)
    : hasDatasetMetric("actual_fees")
      ? fig("actual_fees", <Np id="FE-025" />)
      : obs?.actualFees != null
        ? (
            <span className="exec-mgr-num" title={`Observed commission fees across ${obs.fillsCount} fills${obs.avgFeeBps ? ` · avg ${obs.avgFeeBps} bps` : ""}`}>
              {fmtObsMoney(obs.actualFees, obsCcy)}
              <small className="exec-alp2-dim"> · {obs.fillsCount} fills{obs.avgFeeBps ? ` · ${obs.avgFeeBps} bps` : ""}</small>
            </span>
          )
        : fig("cost_drag_fees", <Np id="FE-025" />);
  const costFundingNode = hasDatasetMetric("cost_drag_funding")
    ? fig("cost_drag_funding", <Np id="FE-025" />)
    : hasDatasetMetric("funding")
      ? fig("funding", <Np id="FE-025" />)
      : obs?.funding != null
        ? (
            <span className="exec-mgr-num" data-tone={toneOfStr(obs.funding)} title="Cumulative funding PnL observed from snapshots">
              {fmtObsMoney(obs.funding, obsCcy, true)}
            </span>
          )
        : fig("cost_drag_funding", <Np id="FE-025" />);
  const costSlippageNode = hasDatasetMetric("cost_drag_slippage")
    ? fig("cost_drag_slippage", <NaWhy reason="Fill benchmark not published" />)
    : obs
      ? <NaWhy reason={obs.makerSharePct != null ? `Fill benchmark not published · ${obs.makerSharePct}% maker fills` : "Fill benchmark not published"} />
      : fig("cost_drag_slippage", <NaWhy reason="Fill benchmark not published" />);
  const fwdDaysNode = hasDatasetMetric("forward_observation_days")
    ? fig("forward_observation_days", <Np id="FE-029" />, (metric) => <DaysValue metric={metric} />)
    : obs && (obs.activeDays ?? 0) > 0
      ? <span className="exec-mgr-num" title={`Observed active span in ${ENV_LABEL[env]}`}>{`${obs.activeDays} ${obs.activeDays === 1 ? "day" : "days"}`} <small className="exec-alp2-dim">({ENV_LABEL[env]})</small></span>
      : fig("forward_observation_days", <Np id="FE-029" />, (metric) => <DaysValue metric={metric} />);
  const actualDaysNode = obs
    ? env === "live" && (obs.activeDays ?? 0) > 0
      ? <span className="exec-mgr-num">{`${obs.activeDays} ${obs.activeDays === 1 ? "day" : "days"}`}</span>
      : <span className="exec-mgr-num" title="No Live-funded deployment observed for this alpha">0 days <small className="exec-alp2-dim">({ENV_LABEL[env]} only)</small></span>
    : <Np id="FE-029" />;
  const mixedReturnNode = obs?.returnFraction != null
    ? (
        <span className="exec-mgr-num" data-tone={toneOfStr(obs.returnFraction)} title={`Observed return in ${ENV_LABEL[env]} (${obs.returnFraction})`}>
          {Number(obs.returnFraction) > 0 ? "+" : ""}{(Number(obs.returnFraction) * 100).toFixed(2)}%
        </span>
      )
    : <Np id="FE-029" />;
  const mixedScoreNode = obs?.observedScore != null
    ? (
        <span className="exec-mgr-num" title={`Observed QBTS score in ${ENV_LABEL[env]} (${obs.observedScore.band})`}>
          {Number(obs.observedScore.score).toFixed(2)} <small className="exec-alp2-dim">({obs.observedScore.band})</small>
        </span>
      )
    : <Np id="FE-011" />;
  return (
    <div className="exec-alp2-stack">
      <SectionPanel
        title="Equity"
        aside={
          <span className="exec-alp2-seg" role="group" aria-label="Series">
            {PERFORMANCE_VIEWS.map((v) => (
              <button key={v.id} type="button" className="exec-alp2-segbtn" aria-pressed={view === v.id} onClick={() => onView(v.id)}>
                {v.label}
              </button>
            ))}
          </span>
        }
      >
        {view === "act" ? <ActualFacet env={env} equity={props.equity} inputs={props.inputs} drift={props.drift} rb={rb} drawdown={props.drawdown} observedDrawdown={props.observedDrawdown} readAsOf={props.readAsOf} observedSeries={props.observedSeries} observedCurrency={props.observedCurrency} /> : null}
        {view === "sim" ? <SimulatedFacet paths={props.paths} drift={props.drift} /> : null}
        {view === "oos" ? <OosFacet /> : null}
      </SectionPanel>

      <SectionPanel title="Contribution" aside={obs?.positionContributions?.length ? `Observed · ${obs.positionContributions.length} instruments` : "Current"}>
        <Contribution rows={rows} noTotals={props.noTotals ?? null} observedAlpha={obs} env={env} />
      </SectionPanel>

      {props.venues && props.venues.state === "PUBLISHED" ? <VenueContribution venues={props.venues.value} /> : null}

      {props.dataset ? <WindowedFigures read={props.dataset} names={props.names ?? NO_NAMES} observedAlpha={obs} /> : null}

      {/* Hi-fi keeps Cost drag and Forward observation as panels; every row falls back to observed execution data when S7 omits it, or keeps Not published. */}
      <div className="exec-alp2-pair">
        <SectionPanel title="Cost drag" aside={obs ? "Observed execution fees & funding" : "Dataset window; a deployment page totals its own period"}>
          <table className="exec-alp2-gaptable" aria-label="Cost drag">
            <tbody>
              <tr><th scope="row">Fees</th><td>{costFeesNode}</td></tr>
              <tr><th scope="row">Funding</th><td>{costFundingNode}</td></tr>
              <tr><th scope="row">Slippage</th><td>{costSlippageNode}</td></tr>
            </tbody>
          </table>
        </SectionPanel>
        <SectionPanel title="Forward observation" aside={<Flag kind="partial" label="Not an actual track record" size="sm" />}>
          <table className="exec-alp2-gaptable" aria-label="Forward observation">
            <tbody>
              <tr><th scope="row">Forward days</th><td>{fwdDaysNode}</td></tr>
              <tr><th scope="row">Actual days</th><td>{actualDaysNode}</td></tr>
              <tr><th scope="row">Mixed return</th><td>{mixedReturnNode}</td></tr>
              <tr><th scope="row">Mixed score</th><td>{mixedScoreNode}</td></tr>
            </tbody>
          </table>
          <details className="exec-alp2-more">
            <summary>Manifest conditions</summary>
            <p className="exec-alp2-line">
              {obs ? `Observed ${ENV_LABEL[env]} track record (${obs.fillsCount} fills, ${obs.activeDays ?? 0}d) — simulated/forward stage only.` : <Np id="FE-029">Continuity manifest conditions</Np>}
            </p>
          </details>
        </SectionPanel>
      </div>
      <NotAvailableLine
        facts={[
          { label: "Rolling correlation", id: "FE-029" },
          { label: "Return histogram", id: "FE-029" },
          { label: "Risk utilization", id: "FE-029" },
          { label: "Paper versus live drift", id: "FE-029" },
        ]}
      />
    </div>
  );
}
