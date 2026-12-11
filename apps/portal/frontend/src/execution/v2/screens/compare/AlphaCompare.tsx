/**
 * Compare, Alphas tab (hi-fi "Portfolios / Alphas"). Same screen, another subject kind.
 *
 * Identity comes from the Alpha Fleet read (the alphas the Fleet publishes). The metric rows are the Manager dataset of each picked alpha
 * (`getManagerDataset({surface: "ALPHA", id})`): one line per dataset row (an alpha version in one portfolio) and per economic partition,
 * exactly as the dataset publishes them. Nothing is added across rows, partitions, currencies or the Real-funded and Simulated books,
 * and a currency is never converted; a Return or a score is the server's figure. The overlay chart is the manager series port asked for
 * ALPHA subjects (`execution-manager-series.v1` subject_type ALPHA, WP-K): 2 to 4 alphas, one measure (NAV, Net PnL, Return or Drawdown), and the
 * server's own `comparison` (ALIGNED / INCOMPARABLE / UNAVAILABLE) decides whether a line is drawn. Nothing is rebased, summed or converted here, and
 * a series the port does not publish stays the typed absence it answers with.
 */
import { useMemo, useState, type ReactNode } from "react";

import type { ManagerDatasetWindowQuery } from "../../../api/managerDatasetQuery";
import type { ExecutionApi } from "../../../api/ports";
import { PanelSkeleton, PanelState } from "../../../components/states";
import { NaWhy, SectionPanel, ExactNumber, notPublishedText } from "../../blocks";
import { CardsTable, type CardsColumn } from "../../cardsTable";
import { ChartTools, CompareOverlay, type CompareSeries, type NotComparable, type UtcEpochMs } from "../../charts";
import { ChartUnavailable } from "../../charts/ChartStateView";
import type { ManagerRow } from "../../readers/managerDataset";
import type { ManagerEnvironment } from "../../readers/managerDataset";
import type { ManagerMetricRead } from "../../readers/managerMetric";
import type { ManagerSeriesMetric, ManagerSeriesQuery } from "../../readers/managerSeries";
import { METRIC_WORD, MISMATCH_SENTENCE, UNAVAILABLE_SENTENCE, chartPointsOf, chartStateOf, chartUnit, commonCaption, isSigned, shiftDecimalTwo, sourceNotPublished } from "../series/seriesModel";
import { useManagerSeries } from "../series/useManagerSeries";
import { PartitionFigures } from "../fleet/PartitionFigures";
import { PercentValue } from "../alpha/DatasetFigures";
import { useManagerDataset, type DatasetReadState } from "../manager/useManagerDataset";
import { PF_FE } from "../portfolios/fe";
import { Absent } from "../portfolios/format";
import { ScoreBandChip } from "../portfolios/ScoreCell";
import { bandOf, truncateDecimal } from "../portfolios/registerMetrics";
import { useRead } from "../portfolios/useRead";
import { COMPARE_MAX } from "../portfolios/selection";
import { bestIndexes } from "./model";
import { CompareCharts, type CompareChartSubject } from "./CompareCharts";
import type { ObservedAlphaDetail, ObservedAlphaItem } from "../../readers/observedAnalytics";
import { useObservedAlphaDetail, useObservedAlphas, type ObservedAsync } from "../../readers/useObservedAnalytics";

const TONES = ["series", "series-2", "series-3", "series-4"] as const;
const GLYPHS = ["circle", "square", "diamond", "triangle"] as const;
const CHIP_CAP = 100;

const queryFor = (id: string | undefined, environment: ManagerEnvironment, window?: ManagerDatasetWindowQuery) =>
  (id === undefined ? null : ({ surface: "ALPHA" as const, id, environment, ...(window !== undefined ? { window } : {}), limit: 50 }));

/** Four fixed slots (a compare holds at most four picks), as the portfolio side does: a slot with no id makes no request. */
function useAlphaDatasets(
  api: ExecutionApi,
  enabled: boolean,
  ids: readonly string[],
  environment: ManagerEnvironment,
  window?: ManagerDatasetWindowQuery,
): ReadonlyMap<string, DatasetReadState> {
  const a = useManagerDataset(api, enabled && ids[0] !== undefined, queryFor(ids[0], environment, window));
  const b = useManagerDataset(api, enabled && ids[1] !== undefined, queryFor(ids[1], environment, window));
  const c = useManagerDataset(api, enabled && ids[2] !== undefined, queryFor(ids[2], environment, window));
  const d = useManagerDataset(api, enabled && ids[3] !== undefined, queryFor(ids[3], environment, window));
  return useMemo(() => {
    const out = new Map<string, DatasetReadState>();
    [a, b, c, d].forEach((state, index) => { const id = ids[index]; if (id !== undefined) out.set(id, state); });
    return out;
  }, [a, b, c, d, ids]);
}

interface MetricRow { id: string; label: string; cell(id: string, read: DatasetReadState | undefined): ReactNode }

function rowsOf(read: DatasetReadState | undefined): { rows: readonly ManagerRow[]; keys: readonly string[] } | ReactNode {
  if (read === undefined || read.phase === "idle" || read.phase === "loading") return <span className="exec-pf-dim">Loading</span>;
  if (read.phase === "error") return <Absent reason={`The Manager dataset could not be read (${read.reason}).`} />;
  if (read.value.items.length === 0) return <Absent reason="The dataset has no row for this alpha in this book." />;
  return { rows: read.value.items, keys: read.value.queryOptions.metricKeys };
}
const isRows = (value: unknown): value is { rows: readonly ManagerRow[]; keys: readonly string[] } => typeof value === "object" && value !== null && "rows" in value && "keys" in value;

/** A partition-level key of every dataset row: one line per row, named by its portfolio, one cell per partition inside it. */
function perRow(read: DatasetReadState | undefined, metricKey: string, gap: { fe: string; what: string }, cell?: (metric: ManagerMetricRead | null) => ReactNode, signed = false): ReactNode {
  const got = rowsOf(read);
  if (!isRows(got)) return got;
  const having = got.rows.filter((row) => row.economicPartitions.some((entry) => entry.metrics.has(metricKey)));
  if (having.length === 0) return <Absent reason={`${notPublishedText(gap.fe, gap.what)}: the dataset publishes no ${metricKey} for this alpha.`} />;
  return (
    <span className="exec-cmpr-lines">
      {having.map((row) => (
        <span key={row.rowKey} className="exec-cmpr-line">
          {got.rows.length > 1 ? <span className="exec-pf-dim">{row.portfolioId} </span> : null}
          <PartitionFigures partitions={row.economicPartitions} metricKey={metricKey} metricKeys={null} gap={gap} cell={cell} signed={signed} />
        </span>
      ))}
    </span>
  );
}

function ScoreOf({ read }: { read: DatasetReadState | undefined }): ReactNode {
  const got = rowsOf(read);
  if (!isRows(got)) return got;
  const scored = got.rows.filter((row) => row.metrics.score !== undefined);
  if (scored.length === 0) return <NaWhy reason={`${notPublishedText(PF_FE.score.fe, PF_FE.score.what)}: the dataset carries no score for this alpha.`} text="Not scored" className="exec-pf-dim" />;
  return (
    <span className="exec-cmpr-lines">
      {scored.map((row) => {
        const metric = row.metrics.score!;
        if (metric.kind === "absent") return <NaWhy key={row.rowKey} reason={`${metric.copy}`} text="Not scored" className="exec-pf-dim" />;
        return (
          <span key={row.rowKey} className="exec-cmpr-line" title={`${metric.exact} · ${metric.policyRevision}`}>
            <span className="exec-mgr-num">{truncateDecimal(metric.exact)}</span> <ScoreBandChip band={bandOf(metric.exact)} />
          </span>
        );
      })}
    </span>
  );
}

const METRICS: readonly MetricRow[] = [
  { id: "netpnl", label: "Net PnL", cell: (_id, read) => perRow(read, "net_pnl", PF_FE.netPnl, undefined, true) },
  { id: "return", label: "Return", cell: (_id, read) => perRow(read, "return_30d_pct", PF_FE.ret, (metric) => <PercentValue metric={metric} />) },
  { id: "drawdown", label: "Max drawdown", cell: (_id, read) => perRow(read, "max_drawdown_pct", PF_FE.drawdown, (metric) => <PercentValue metric={metric} signed={false} />) },
  { id: "score", label: "Score", cell: (_id, read) => <ScoreOf read={read} /> },
  { id: "allocation", label: "Allocation", cell: (_id, read) => perRow(read, "allocation", { fe: "BQ-FLEET-ALLOC", what: "Allocation" }) },
];

export interface AlphaCompareProps {
  api: ExecutionApi;
  enabled: boolean;
  env: ManagerEnvironment;
  picks: readonly string[];
  onPicks: (ids: readonly string[]) => void;
  windowLabel: string;
  /** The window the series is asked for (the address's window preset). Without it the overlay stays the typed absence. */
  window?: "7D" | "30D" | "90D" | "ALL";
}

/** The four measures the alpha overlay offers (WP-K: DRAWDOWN is a published series kind, never worked out from NAV here). */
const OVERLAY_MEASURES = ["NAV", "NET_PNL", "RETURN", "DRAWDOWN"] as const satisfies readonly ManagerSeriesMetric[];

export function AlphaCompare({ api, enabled, env, picks, onPicks, windowLabel, window }: AlphaCompareProps) {
  const [measure, setMeasure] = useState<ManagerSeriesMetric>("NAV");
  const seriesQuery = useMemo<ManagerSeriesQuery | null>(
    () => (window === undefined || picks.length < 2 ? null : { environment: env, metric: measure, window, subjects: picks.map((subjectId) => ({ subjectType: "ALPHA" as const, subjectId })) }),
    [picks, measure, env, window],
  );
  const seriesRead = useManagerSeries(api, enabled && seriesQuery !== null, seriesQuery);
  const fleet = useRead(api, enabled, `compare-alpha-fleet|${env}`, (scoped) => scoped.getAlphaFleet({ environment: env, limit: CHIP_CAP }));
  const items = fleet.phase === "ready" ? fleet.value.page.rows : fleet.phase === "loading" || fleet.phase === "error" ? fleet.last?.page.rows ?? null : null;
  const reads = useAlphaDatasets(api, enabled, picks, env, window);
  const obsWin = window ?? "90D";
  const obsAlphas = useObservedAlphas(api, enabled, env, obsWin);
  const obsDetail0 = useObservedAlphaDetail(api, enabled && picks[0] !== undefined, env, picks[0] ?? null, obsWin);
  const obsDetail1 = useObservedAlphaDetail(api, enabled && picks[1] !== undefined, env, picks[1] ?? null, obsWin);
  const obsDetail2 = useObservedAlphaDetail(api, enabled && picks[2] !== undefined, env, picks[2] ?? null, obsWin);
  const obsDetail3 = useObservedAlphaDetail(api, enabled && picks[3] !== undefined, env, picks[3] ?? null, obsWin);
  const obsDetails = useMemo<ReadonlyMap<string, ObservedAsync<ObservedAlphaDetail>>>(() => {
    const out = new Map<string, ObservedAsync<ObservedAlphaDetail>>();
    [obsDetail0, obsDetail1, obsDetail2, obsDetail3].forEach((st, idx) => {
      const id = picks[idx];
      if (id !== undefined) out.set(id, st);
    });
    return out;
  }, [obsDetail0, obsDetail1, obsDetail2, obsDetail3, picks]);
  const obsItems = obsAlphas.phase === "ready" ? obsAlphas.value.alphas : [];
  const pickerItems = items !== null && items.length > 0
    ? items
    : obsItems.map((a) => ({
        alphaId: a.alphaId,
        alphaLabel: a.label,
        owner: null,
        version: a.portfolioName ?? a.currency,
      }));
  const [filter, setFilter] = useState("");
  if (pickerItems.length === 0) {
    if (fleet.phase === "loading" || fleet.phase === "idle" || obsAlphas.phase === "loading" || obsAlphas.phase === "idle") {
      return <PanelSkeleton label="Loading the alphas" />;
    }
    if (fleet.phase === "error") return <PanelState status={fleet.status} reason={fleet.reason} />;
    if (items === null) return <PanelSkeleton label="Loading the alphas" />;
  }

  const stripPlus = (s: string) => (s.startsWith("+") ? s.slice(1) : s);
  const bareId = (s: string) => (s.includes("@") ? s.split("@").pop() ?? s : s);
  const obsAlphaOf = (id: string): ObservedAlphaItem | undefined => {
    const bare = bareId(id);
    const byList = obsItems.find((a) => a.alphaId === id || a.label === id || bareId(a.alphaId) === bare || a.label === bare);
    if (byList) return byList;
    const det = obsDetails.get(id);
    return det?.phase === "ready" ? det.value.alpha ?? undefined : undefined;
  };
  const hasDatasetKey = (read: DatasetReadState | undefined, metricKey: string): boolean => {
    if (read === undefined || read.phase !== "ready" || read.value.items.length === 0) return false;
    return read.value.items.some((row) => row.economicPartitions.some((entry) => entry.metrics.has(metricKey)));
  };
  const firstDatasetVal = (read: DatasetReadState | undefined, metricKey: string): string | null => {
    if (read === undefined || read.phase !== "ready") return null;
    for (const row of read.value.items) {
      for (const entry of row.economicPartitions) {
        const m = entry.metrics.get(metricKey);
        if (m?.kind === "value") return m.exact;
      }
    }
    return null;
  };
  const labelOf = (id: string): string => pickerItems.find((item) => item.alphaId === id)?.alphaLabel ?? obsAlphaOf(id)?.label ?? id;
  // A pick whose dataset has no row in this book (it runs in no stage of it): named, so a column of "Not available" is explained once (QA1 CA-01).
  const idle = picks.filter((id) => {
    const state = reads.get(id);
    return obsAlphaOf(id) === undefined && state !== undefined && state.phase === "ready" && state.value.items.length === 0;
  });
  const needle = filter.trim().toLowerCase();
  const shown = pickerItems.filter((item) => needle === "" || [item.alphaLabel, item.alphaId, item.owner ?? ""].some((part) => part.toLowerCase().includes(needle))).slice(0, CHIP_CAP);
  const toggle = (id: string) => onPicks(picks.includes(id) ? picks.filter((x) => x !== id) : [...picks, id].slice(0, COMPARE_MAX));
  const moneyObs = (val: string | null | undefined, ccy: string, signed: boolean) => {
    if (val === null || val === undefined) return null;
    const n = Number(val);
    const tone = signed && Number.isFinite(n) ? (n > 0 ? "pos" : n < 0 ? "neg" : "neutral") : "neutral";
    return (
      <span className="exec-mgr-num" data-tone={tone === "neutral" ? undefined : tone} title={`${val} · Core observed`}>
        {signed && Number.isFinite(n) && n > 0 && !val.startsWith("+") ? "+" : null}
        <ExactNumber value={stripPlus(val)} kind="money" unit={<span className="exec-pf-unit">{ccy}</span>} />
      </span>
    );
  };
  const pctObs = (frac: string | null | undefined, signed: boolean) => {
    if (frac === null || frac === undefined) return null;
    const n = Number(frac);
    if (!Number.isFinite(n)) return null;
    const pct = shiftDecimalTwo(stripPlus(frac)) ?? (n * 100).toFixed(2);
    const tone = signed && n > 0 ? "pos" : n < 0 ? "neg" : "neutral";
    return (
      <span className="exec-pf-num" data-tone={tone === "neutral" ? undefined : tone} title={`${frac} · Core observed`}>
        <ExactNumber value={pct} kind="pct" unit="%" />
      </span>
    );
  };
  const metricCellWithObs = (m: MetricRow, id: string): ReactNode => {
    const read = reads.get(id);
    const obs = obsAlphaOf(id);
    if (obs) {
      if (m.id === "netpnl" && !hasDatasetKey(read, "net_pnl") && obs.netPnl !== null) return moneyObs(obs.netPnl, obs.currency, true);
      if (m.id === "return" && !hasDatasetKey(read, "return_30d_pct") && obs.returnFraction !== null) return pctObs(obs.returnFraction, true);
      if (m.id === "drawdown" && !hasDatasetKey(read, "max_drawdown_pct") && obs.maxDrawdownFraction !== null) return pctObs(obs.maxDrawdownFraction, false);
      if (m.id === "allocation" && !hasDatasetKey(read, "allocation") && obs.allocation !== null) return moneyObs(obs.allocation, obs.currency, false);
      if (m.id === "score") {
        const hasDsScore = read?.phase === "ready" && read.value.items.some((r) => r.metrics.score?.kind === "value");
        if (!hasDsScore && obs.observedScore !== null) {
          return (
            <span className="exec-cmpr-line" title={`${obs.observedScore.score} · Core observed`}>
              <span className="exec-mgr-num">{truncateDecimal(obs.observedScore.score)}</span>{" "}
              <ScoreBandChip band={bandOf(obs.observedScore.score)} />
            </span>
          );
        }
      }
      if (m.id === "realized") return moneyObs(obs.realizedPnl, obs.currency, true) ?? <Absent reason="Not published" />;
      if (m.id === "unrealized") return moneyObs(obs.unrealizedPnl, obs.currency, true) ?? <Absent reason="Not published" />;
      if (m.id === "winrate") return obs.winRatePct ? <ExactNumber value={obs.winRatePct} kind="pct" unit="%" /> : <Absent reason="No closed fills yet." />;
    }
    return m.cell(id, read);
  };
  const bestAlphaOf = (readMetric: (id: string) => string | null): ReadonlySet<string> => {
    const picked = bestIndexes(picks.map(readMetric));
    return new Set(picks.filter((_, idx) => picked.has(idx)));
  };
  const bests: Readonly<Record<string, ReadonlySet<string>>> = {
    netpnl: bestAlphaOf((id) => firstDatasetVal(reads.get(id), "net_pnl") ?? (obsAlphaOf(id)?.netPnl ? stripPlus(obsAlphaOf(id)!.netPnl!) : null)),
    return: bestAlphaOf((id) => firstDatasetVal(reads.get(id), "return_30d_pct") ?? (obsAlphaOf(id)?.returnFraction ? (shiftDecimalTwo(stripPlus(obsAlphaOf(id)!.returnFraction!)) ?? null) : null)),
    drawdown: bestAlphaOf((id) => firstDatasetVal(reads.get(id), "max_drawdown_pct") ?? (obsAlphaOf(id)?.maxDrawdownFraction ? (shiftDecimalTwo(stripPlus(obsAlphaOf(id)!.maxDrawdownFraction!)) ?? null) : null)),
    score: bestAlphaOf((id) => {
      const read = reads.get(id);
      if (read?.phase === "ready") {
        for (const r of read.value.items) {
          if (r.metrics.score?.kind === "value") return r.metrics.score.exact;
        }
      }
      return obsAlphaOf(id)?.observedScore?.score ?? null;
    }),
    winrate: bestAlphaOf((id) => obsAlphaOf(id)?.winRatePct ?? null),
  };
  const anyObserved = picks.some((id) => obsAlphaOf(id) !== undefined);
  const tableRows: readonly MetricRow[] = anyObserved
    ? [
        ...METRICS,
        { id: "realized", label: "Realized PnL", cell: () => <Absent reason="Not published in dataset" /> },
        { id: "unrealized", label: "Unrealized PnL", cell: () => <Absent reason="Not published in dataset" /> },
        { id: "winrate", label: "Winrate", cell: () => <Absent reason="Not published in dataset" /> },
      ]
    : METRICS;
  const chartSubjects: CompareChartSubject[] = picks.flatMap((id, idx) => {
    const obs = obsAlphaOf(id);
    const det = obsDetails.get(id);
    const rawSeries = det?.phase === "ready" ? det.value.series : [];
    const baseEq = rawSeries.length > 0 && Number.isFinite(Number(rawSeries[0]!.equity)) && Math.abs(Number(rawSeries[0]!.equity)) > 1e-6
      ? Number(rawSeries[0]!.equity)
      : null;
    const pts = [...rawSeries]
      .sort((a, b) => a.tsMs - b.tsMs)
      .map((pt) => {
        const eq = Number(pt.equity);
        return {
          tsMs: pt.tsMs,
          value: eq,
          returnPct: baseEq !== null ? ((eq - baseEq) / baseEq) * 100 : null,
          drawdownPct: Number.isFinite(Number(pt.drawdownFraction)) ? Number(pt.drawdownFraction) * 100 : 0,
        };
      })
      .filter((p) => Number.isFinite(p.value));
    const retDs = firstDatasetVal(reads.get(id), "return_30d_pct");
    const ddDs = firstDatasetVal(reads.get(id), "max_drawdown_pct");
    const netDs = firstDatasetVal(reads.get(id), "net_pnl");
    const allocDs = firstDatasetVal(reads.get(id), "allocation");
    const retPct = retDs !== null && Number.isFinite(Number(retDs))
      ? Number(retDs)
      : obs?.returnFraction !== null && obs?.returnFraction !== undefined && Number.isFinite(Number(obs.returnFraction))
        ? Number(obs.returnFraction) * 100
        : null;
    const ddPct = ddDs !== null && Number.isFinite(Number(ddDs))
      ? Number(ddDs)
      : obs?.maxDrawdownFraction !== null && obs?.maxDrawdownFraction !== undefined && Number.isFinite(Number(obs.maxDrawdownFraction))
        ? Number(obs.maxDrawdownFraction) * 100
        : null;
    const netVal = netDs ?? obs?.netPnl ?? null;
    const allocVal = allocDs ?? obs?.allocation ?? obs?.initialFunds ?? null;
    const navVal = obs?.nav !== null && obs?.nav !== undefined && Number.isFinite(Number(obs.nav)) ? Number(obs.nav) : (pts.length > 0 ? pts[pts.length - 1]!.value : null);
    const scVal = obs?.observedScore?.score !== undefined && Number.isFinite(Number(obs.observedScore.score)) ? Number(obs.observedScore.score) : null;
    const wrVal = obs?.winRatePct !== null && obs?.winRatePct !== undefined && Number.isFinite(Number(obs.winRatePct)) ? Number(obs.winRatePct) : null;
    if (retPct === null && navVal === null && pts.length === 0) return [];
    return [{
      id,
      label: labelOf(id),
      toneIndex: idx,
      currency: obs?.currency ?? "USDT",
      nav: navVal,
      allocation: allocVal !== null && Number.isFinite(Number(allocVal)) ? Number(allocVal) : null,
      netPnl: netVal !== null && Number.isFinite(Number(netVal)) ? Number(netVal) : null,
      returnPct: retPct,
      maxDrawdownPct: ddPct,
      score: scVal,
      winRatePct: wrVal,
      points: pts,
    }];
  });
  const columns: CardsColumn<MetricRow>[] = [
    { key: "metric", label: "Metric", render: (m) => m.label },
    ...picks.map<CardsColumn<MetricRow>>((id, index) => ({
      key: id, label: labelOf(id), numeric: true,
      head: <i className="exec-cmpr-sw" data-tone={TONES[index]} data-glyph={GLYPHS[index]} />,
      render: (m) => (
        <>
          {bests[m.id]?.has(id) ? <i className="exec-cmpr-best" role="img" aria-label="Best in this row" title="Best in this row" /> : null}
          {metricCellWithObs(m, id)}
        </>
      ),
    })),
  ];
  return (
    <>
      <section className="exec-pf-panel" aria-label="Choose alphas">
        <div className="exec-pf-tool">
          <label className="exec-pf-field">
            <span className="exec-pf-sr">Filter alphas</span>
            <input className="exec-pf-input" type="search" placeholder="Filter alphas" value={filter} onChange={(event) => setFilter(event.target.value)} />
          </label>
          <span className="exec-pf-dim">Window {windowLabel}</span>
        </div>
        <div className="exec-cmpr-pick" role="group" aria-label="Alphas to compare">
          {shown.map((item) => {
            const at = picks.indexOf(item.alphaId);
            const on = at >= 0;
            const full = !on && picks.length >= COMPARE_MAX;
            return (
              <button key={item.alphaId} type="button" className="exec-cmpr-chip" data-tone={on ? TONES[at] : undefined} aria-pressed={on} disabled={full} title={full ? `At most ${COMPARE_MAX}` : undefined} onClick={() => toggle(item.alphaId)}>
                <i className="exec-cmpr-sw" data-glyph={on ? GLYPHS[at] : undefined} aria-hidden="true" />
                {item.alphaLabel}
                <small>{item.version}</small>
              </button>
            );
          })}
        </div>
        <p className="exec-pf-note" role="status">{picks.length < 2 ? "Pick two to four alphas to put them side by side." : `${picks.length} alphas picked.`}</p>
        {idle.length > 0 ? (
          <p className="exec-pf-banner" role="status" data-testid="alpha-idle">
            {idle.map(labelOf).join(", ")} {idle.length === 1 ? "has" : "have"} no deployment in this book, so there is no figure to put beside the others. Pick an alpha that runs here or change the book in the context bar.
          </p>
        ) : null}
      </section>

      <SectionPanel
        title="Series"
        aside={
          <span className="exec-pf-seg" role="group" aria-label="Series measure">
            {OVERLAY_MEASURES.map((metric) => (
              <button key={metric} type="button" className="exec-pf-segbtn" aria-pressed={measure === metric} onClick={() => setMeasure(metric)}>{METRIC_WORD[metric]}</button>
            ))}
          </span>
        }
      >
        {seriesQuery === null ? (
          <ChartUnavailable
            label="Alpha comparison"
            copy={window === undefined ? "Not available" : "Pick two alphas"}
            reason={window === undefined ? "The series window is not known here. Nothing is drawn from other data, and nothing is rebased or added here." : "An aligned series needs two to four alphas. Nothing is rebased or worked out here."}
            height={160}
          />
        ) : (
          <AlphaOverlay seriesRead={seriesRead} measure={measure} labelOf={labelOf} picks={picks} obsDetails={obsDetails} obsAlphaOf={obsAlphaOf} windowLabel={windowLabel} />
        )}
      </SectionPanel>

      <SectionPanel title="Metrics" aside={picks.length > 1 ? "Square marks the best in a row" : undefined}>
        {picks.length === 0 ? (
          <p className="exec-pf-note">Pick alphas above to see their figures side by side.</p>
        ) : (
          <CardsTable label="Alpha metrics" columns={columns} rows={tableRows} rowKey={(m) => m.id} />
        )}
      </SectionPanel>

      {chartSubjects.length >= 2 ? (
        <SectionPanel title="Comparative analytics" aside={windowLabel}>
          <CompareCharts subjects={chartSubjects} />
        </SectionPanel>
      ) : null}
    </>
  );
}

/** The overlay of one alpha series read, by what the server said (its comparison and each entry's typed state). */
function AlphaOverlay({
  seriesRead,
  measure,
  labelOf,
  picks,
  obsDetails,
  obsAlphaOf,
  windowLabel,
}: {
  seriesRead: ReturnType<typeof useManagerSeries>;
  measure: ManagerSeriesMetric;
  labelOf: (id: string) => string;
  picks: readonly string[];
  obsDetails: ReadonlyMap<string, ObservedAsync<ObservedAlphaDetail>>;
  obsAlphaOf: (id: string) => ObservedAlphaItem | undefined;
  windowLabel: string;
}) {
  const series = seriesRead.phase === "ready" ? seriesRead.value : seriesRead.phase === "loading" || seriesRead.phase === "error" ? seriesRead.last : null;
  const obsSeriesEntries = picks.flatMap((id) => {
    const det = obsDetails.get(id);
    const pts = det?.phase === "ready" ? det.value.series : [];
    if (pts.length < 2) return [];
    const sorted = [...pts].sort((a, b) => a.tsMs - b.tsMs);
    const alpha = obsAlphaOf(id);
    const baseEq = Number(sorted[0]!.equity);
    const strip = (s: string) => (s.startsWith("+") ? s.slice(1) : s);
    return [{
      id,
      label: labelOf(id),
      currency: alpha?.currency ?? "USDT",
      points: sorted.map((pt) => {
        const t = pt.tsMs as UtcEpochMs;
        if (measure === "NAV") return { t, v: strip(pt.equity) };
        if (measure === "NET_PNL") return { t, v: strip(pt.netPnl) };
        if (measure === "DRAWDOWN") return { t, v: strip(shiftDecimalTwo(strip(pt.drawdownFraction)) ?? "0") };
        const eq = Number(pt.equity);
        const pct = Number.isFinite(baseEq) && Math.abs(baseEq) > 1e-6 && Number.isFinite(eq) ? (((eq - baseEq) / baseEq) * 100).toFixed(4) : "0";
        return { t, v: pct };
      }),
    }];
  });
  const obsUnit = measure === "NAV" || measure === "NET_PNL" ? "money" : "pct";
  const sameCurrency = obsSeriesEntries.length >= 2 && obsSeriesEntries.every((e) => e.currency === obsSeriesEntries[0]!.currency);
  if (series === null) {
    if (sameCurrency) {
      const ccy = obsSeriesEntries[0]!.currency;
      return (
        <>
          <ChartTools label="Alpha comparison" columns={obsSeriesEntries.slice(0, 4).map((s) => ({ key: s.id, label: s.label, points: s.points, unit: obsUnit, currency: ccy, signed: isSigned(measure) }))}>
            <CompareOverlay label="Alpha comparison" series={obsSeriesEntries} notComparable={[]} basis={`Core Observed · ${METRIC_WORD[measure]} in ${ccy} (${windowLabel})`} unit={obsUnit} currency={ccy} signed={isSigned(measure)} state={{ kind: "ready" }} />
          </ChartTools>
          <p className="exec-blk-sr" data-testid="basis-caption">Basis: Core Observed · {METRIC_WORD[measure]} in {ccy} ({windowLabel})</p>
        </>
      );
    }
    if (seriesRead.phase === "loading") return <PanelSkeleton label="Loading the series" />;
    return <ChartUnavailable label="Alpha comparison" copy="Not available" reason={`The series could not be read${seriesRead.phase === "error" ? ` (${seriesRead.reason})` : ""}. Nothing is rebased or worked out here.`} height={160} />;
  }
  const comparison = series.comparison;
  const notes: NotComparable[] = series.series.map((entry) => ({
    id: entry.subject.subjectId,
    label: labelOf(entry.subject.subjectId),
    reason: entry.state === "UNAVAILABLE"
      ? `${UNAVAILABLE_SENTENCE[entry.reasonCode]} (${entry.reasonCode})`
      : `${entry.currency ?? `ratio, scale ${entry.ratioScale ?? "not stated"}`} · basis ${entry.basis} · methodology ${entry.methodologyRef} · ${entry.partition.economicDomain.toLowerCase()} book, ${entry.partition.nativeProfileRef}${entry.state === "EMPTY" ? " · no points in this window" : ""}`,
  }));
  if (comparison.state === "ALIGNED") {
    const drawn = series.series.flatMap((entry) => (entry.state === "AVAILABLE" ? [{ entry, id: entry.subject.subjectId }] : []));
    const worst = drawn.map(({ entry }) => chartStateOf(entry)).find((state) => state.kind !== "ready") ?? { kind: "ready" as const };
    const overlay: CompareSeries[] = drawn.map(({ entry, id }) => ({ id, label: labelOf(id), points: chartPointsOf(entry) }));
    const unit = chartUnit(drawn[0]!.entry);
    const currency = comparison.common.currency ?? undefined;
    const basis = commonCaption(series.metric, comparison);
    return (
      <>
        <ChartTools label="Alpha comparison" columns={overlay.slice(0, 4).map((s) => ({ key: s.id, label: s.label, points: s.points, unit, currency, signed: isSigned(measure) }))}>
          <CompareOverlay label="Alpha comparison" series={overlay} notComparable={[]} basis={basis} unit={unit} currency={currency} signed={isSigned(measure)} state={worst} />
        </ChartTools>
        <p className="exec-blk-sr" data-testid="basis-caption">Basis: {basis}</p>
      </>
    );
  }
  if (sameCurrency) {
    const ccy = obsSeriesEntries[0]!.currency;
    return (
      <>
        <ChartTools label="Alpha comparison" columns={obsSeriesEntries.slice(0, 4).map((s) => ({ key: s.id, label: s.label, points: s.points, unit: obsUnit, currency: ccy, signed: isSigned(measure) }))}>
          <CompareOverlay label="Alpha comparison" series={obsSeriesEntries} notComparable={[]} basis={`Core Observed · ${METRIC_WORD[measure]} in ${ccy} (${windowLabel})`} unit={obsUnit} currency={ccy} signed={isSigned(measure)} state={{ kind: "ready" }} />
        </ChartTools>
        <p className="exec-blk-sr" data-testid="basis-caption">Basis: Core Observed · {METRIC_WORD[measure]} in {ccy} ({windowLabel})</p>
      </>
    );
  }
  const none = (copy: string, reason: string) => (
    <CompareOverlay label="Alpha comparison" series={[]} notComparable={notes} basis="No aligned series" unit="pct" state={{ kind: "unavailable", copy, reason }} />
  );
  if (comparison.state === "INCOMPARABLE") return none("Not comparable", `${MISMATCH_SENTENCE[comparison.reasonCode]} (${comparison.reasonCode}). Each series is listed apart; none is converted, rebased or combined.`);
  const missing = series.series.find((entry) => entry.state === "UNAVAILABLE");
  return none(
    sourceNotPublished(series) || (missing !== undefined && missing.state === "UNAVAILABLE" && missing.reasonCode === "RATIO_SCALE_NOT_PUBLISHED") ? "Not available" : "Not available",
    missing !== undefined && missing.state === "UNAVAILABLE"
      ? `At least one pick has no series: ${UNAVAILABLE_SENTENCE[missing.reasonCode]} (${missing.reasonCode}). Nothing is drawn from the rest.`
      : "At least one pick has no points in this window, so the picks are not aligned. Nothing is drawn from the rest.",
  );
}
