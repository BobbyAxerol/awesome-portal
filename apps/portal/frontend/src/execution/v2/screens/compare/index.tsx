/**
 * Compare, portfolios side by side (UXM-07 S2, flag key `compare`,
 * route `/deployments/compare`).
 *
 * Two to four portfolios from the URL param `in` (`ids` is read as an alias).
 * Identity and scalars come from the portfolio list read: name, owner, state,
 * domain, counts and `allocatedByCurrency`, each portfolio in its own currency.
 * The metric rows NAV and Net PnL are the Manager dataset of each comparable portfolio (`getManagerDataset`, PORTFOLIO surface):
 * exact, one cell per economic partition, only the basis currency drawn (`DatasetCells.tsx`). Score is policy words, never a number.
 *
 * What it refuses, and says so:
 * - the overlay (FE-013/033, BE-P4 manager series): the comparable picks (two to four, one basis) are asked for as ONE series
 *   read through the port. ALIGNED draws every series on `axis_ms` exactly as published (no fill, no rebase, no conversion);
 *   INCOMPARABLE lists each subject apart with the mismatch reason (`CURRENCY_MIXED`: different currencies are never converted
 *   or summed); UNAVAILABLE says why per subject (a source that is not published keeps `Not published (FE-013/033)`);
 *   a failed read is "Not available". It still lists who was left out of the basis before the read;
 * - mixing: the basis is the currency and domain of the first portfolio
 *   picked. Another currency, a Simulated book beside a Real-funded one, or a
 *   portfolio whose single allocation figure spans both domains is listed
 *   apart with the reason. Nothing is converted, summed or ranked across them;
 * - a best-in-row mark: it would need a number that is not published.
 *
 * Alphas are the same screen on another kind; their compare needs the
 * multi-subject read, so that choice is off with FE-033.
 *
 * URL: `in` (the picks), `from` (where Back goes: `portfolios`,
 * `portfolio:<id>`, `fleet`), `q` (filter the chips), `window` (shared).
 *
 * | Cell | Value |
 * |---|---|
 * | Cardinality | hi-fi 6 candidates and 3 picks; real 10 to 100 candidates, 2 to 4 picks |
 * | Break point | 100 candidate chips; 4 columns under 660px |
 * | Degradation | candidate chips filtered by `q` and capped at 100; the table stacks as cards at or below 660px; a fifth pick is refused |
 * | Server contract | the list read, plus one series read (`getManagerSeries`, 2 to 4 subjects, ALIGNED / INCOMPARABLE / UNAVAILABLE derived and re-checked by the reader); requested: `IN` filter (FE-033), windowed metrics (FE-005, FE-006, FE-025) |
 * | Invariant | no cross-currency or cross-domain figure, ever; basis caption always printed; unresolved ids named, not dropped |
 * | Perf budget | two reads (the list, one series); at most 100 chips, 4 table columns and 4 x 2000 points |
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { ExecutionApi } from "../../../api/ports";
import { PanelSkeleton, PanelState } from "../../../components/states";
import { CompactGaps, ExactNumber, GapWhy, SectionPanel } from "../../blocks";
import { CardsTable, type CardsColumn } from "../../cardsTable";
import { ChartTools, CompareOverlay, type CompareSeries, type NotComparable, type UtcEpochMs } from "../../charts";
import { Flag } from "../../Flag";
import { useContextFacts } from "../../shell/contextFacts";
import { holds, V2_NAV_TOKEN } from "../../shell/roleNav";
import type { ManagerSeriesMetric, ManagerSeriesQuery } from "../../readers/managerSeries";
import { METRIC_WORD, MISMATCH_SENTENCE, UNAVAILABLE_SENTENCE, chartPointsOf, chartStateOf, chartUnit, commonCaption, isSigned, shiftDecimalTwo, sourceNotPublished } from "../series/seriesModel";
import { useManagerSeries } from "../series/useManagerSeries";
import { useExecUrlState, withContext } from "../../urlState";
import { PF_FE, type Unpublished } from "../portfolios/fe";

const npText = (_gap: Unpublished): string => "Not published";
import { Absent, MoneyList, freshnessFlag } from "../portfolios/format";
import { toRows, type PortfolioRow } from "../portfolios/listModel";
import { DEFAULT_ROUTES, type PortfolioRoutes } from "../portfolios/routes";
import { COMPARE_MAX, selectionFrom, withSelection } from "../portfolios/selection";
import { useRead } from "../portfolios/useRead";
import { backTarget, basisOf, bestIndexes, noBasisReason, partnerBlock, resolveSelection, selectionHint, selectionState } from "./model";
import { bandOf, measureValue, scoreOf, SCORE_KEYS, truncateDecimal } from "../portfolios/registerMetrics";
import { ScoreBandChip } from "../portfolios/ScoreCell";
import { AlphaCompare } from "./AlphaCompare";
import { CompareCharts, type CompareChartSubject } from "./CompareCharts";
import { DrawdownCell, NavCell, NetPnlCell, onBasis, ReturnCell, ScoreCell, type DatasetCellContext } from "./DatasetCells";
import { useCompareDatasets } from "./useCompareDatasets";
import type { ObservedPortfolioItem } from "../../readers/observedAnalytics";
import { useObservedPortfolios } from "../../readers/useObservedAnalytics";

import "../../css/portfolios.css";
import "../../css/compare.css";
import { formatInstant } from "../../boundary";

export const COMPARE_SCREEN_KEY = "compare" as const;

export interface CompareScreenProps {
  api: ExecutionApi;
  /** A portfolio to start from (the 360's "Compare with"); used only while the URL names no pick. */
  portfolioId?: string;
  /** The session's capability list; without `nav:EXECUTION_PORTFOLIOS` (menu token) the screen is the denial. */
  capabilities?: ReadonlySet<string>;
  routes?: PortfolioRoutes;
}

const CHIP_CAP = 100;
const TONES = ["series", "series-2", "series-3", "series-4"] as const;
const GLYPHS = ["circle", "square", "diamond", "triangle"] as const;
const SEARCH_DEBOUNCE_MS = 300;

/** The basis' domain in words. Only a published domain is named; the basis never takes an unknown one. */
const domainWord = (domain: PortfolioRow["domain"] | null): string =>
  domain === "simulated" ? "Simulated" : domain === "mixed" ? "Real-funded and Simulated" : "Real-funded";

interface MetricRow { id: string; label: string; cell(row: PortfolioRow, ctx: DatasetCellContext): ReactNode }

/**
 * The hi-fi order: the measures first, then what the list read does publish. The five measures keep their rows (hi-fi and the "Source
 * not qualified" frame). NAV and Net PnL are the Manager dataset's exact figures per economic partition; Score is the policy words of
 * `scores.*` (never a number). Return and Max drawdown read the portfolio's own dataset group (`return_30d_pct`, `max_drawdown_pct`); a
 * group that does not carry the key says Not available with the request that will publish it behind the cell's disclosure.
 */

const METRICS: readonly MetricRow[] = [
  { id: "nav", label: "NAV", cell: (r, ctx) => <NavCell id={r.portfolioId} ctx={ctx} /> },
  { id: "netpnl", label: "Net PnL", cell: (r, ctx) => <NetPnlCell id={r.portfolioId} ctx={ctx} /> },
  { id: "return", label: "Return", cell: (r, ctx) => <ReturnCell id={r.portfolioId} ctx={ctx} /> },
  { id: "drawdown", label: "Max drawdown", cell: (r, ctx) => <DrawdownCell id={r.portfolioId} ctx={ctx} /> },
  { id: "score", label: "Score", cell: (r, ctx) => <ScoreCell id={r.portfolioId} ctx={ctx} /> },
  { id: "currency", label: "Base currency", cell: (r) => r.baseCurrency },
  { id: "owner", label: "Owner", cell: (r) => r.owner ?? <Absent reason="owner not published" /> },
  { id: "state", label: "State", cell: (r) => <Flag kind={r.stateKind} label={r.stateLabel} size="sm" /> },
  { id: "domain", label: "Domain", cell: (r) => r.domainLabel },
  { id: "allocations", label: "Allocations", cell: (r) => String(r.allocationCount) },
  { id: "deployments", label: "Deployments", cell: (r) => String(r.deploymentCount) },
  { id: "allocated", label: "Allocated capital", cell: (r) => <MoneyList entries={r.allocated} empty={<Absent reason="no allocation published" />} /> },
];

export default function CompareScreen(props: CompareScreenProps) {
  return <CompactGaps><CompareBody {...props} /></CompactGaps>;
}

function CompareBody({ api, portfolioId, capabilities, routes = DEFAULT_ROUTES }: CompareScreenProps) {
  const url = useExecUrlState();
  const [params, setParams] = useSearchParams();
  const partsId = useId();
  const permitted = capabilities === undefined || holds(capabilities, { allOf: [V2_NAV_TOKEN.portfolios] });
  const read = useRead(api, permitted, "list", (scoped) => scoped.listPortfolios());
  const envelope = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;

  const { q, window: windowLabel, from } = url.value;
  const picked = selectionFrom(params);
  const all = useMemo(() => (envelope ? toRows(envelope.items) : []), [envelope]);
  const { rows: chosen, unresolved } = useMemo(() => resolveSelection(all, picked.ids), [all, picked.ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const basis = useMemo(() => basisOf(chosen), [chosen]);
  // The bar shows the basis currency the screen computes in, and none when there is none (a `ccy` left in the URL is not this screen's).
  useContextFacts({ ccy: basis.currency });
  const kindWanted = params.get("kind");
  // Portfolios / Alphas (hi-fi subject tabs): `kind=alpha` is the Alphas tab; a pick of one kind is not a pick of the other, so switching clears `in`.
  const alphaMode = kindWanted === "alpha" || kindWanted === "alphas";
  const setMode = (alpha: boolean) => {
    const next = new URLSearchParams(params);
    next.delete("in");
    next.delete("ids");
    if (alpha) next.set("kind", "alpha"); else next.delete("kind");
    setParams(next, { replace: true });
  };

  // FE-013/033: the comparable picks (two to four, one basis) are asked for as one series read through the port.
  const [measure, setMeasure] = useState<ManagerSeriesMetric>("NAV");
  const comparableIds = useMemo(() => basis.comparable.map((row) => row.portfolioId), [basis]);
  const seriesQuery = useMemo<ManagerSeriesQuery | null>(
    () => (comparableIds.length < 2 ? null : { environment: url.value.env, metric: measure, window: url.value.window, subjects: comparableIds.map((subjectId) => ({ subjectType: "PORTFOLIO" as const, subjectId })) }),
    [comparableIds, measure, url.value.env, url.value.window],
  );
  const seriesRead = useManagerSeries(api, permitted && seriesQuery !== null, seriesQuery);
  // The metric rows (NAV, Net PnL, Score) are the Manager dataset of each portfolio on the basis: one read per pick, exact and per partition.
  const datasetReads = useCompareDatasets(api, permitted, comparableIds, url.value.env, url.value.window);
  const datasetCtx = useMemo<DatasetCellContext>(() => ({ reads: datasetReads, currency: basis.currency }), [datasetReads, basis.currency]);
  const observedPortfoliosRead = useObservedPortfolios(api, permitted && !alphaMode, url.value.env, url.value.window);
  const obsPortfolioMap = useMemo(() => {
    const items = observedPortfoliosRead.phase === "ready" ? observedPortfoliosRead.value.portfolios : [];
    return new Map<string, ObservedPortfolioItem>(items.map((item) => [item.portfolioId, item]));
  }, [observedPortfoliosRead]);

  // The 360 hands over one id. It becomes the first pick once, as a replace.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || portfolioId === undefined || picked.ids.length > 0) return;
    seeded.current = true;
    setParams(withSelection(params, [portfolioId]), { replace: true });
  }, [portfolioId, picked.ids.length, params, setParams]);

  const setPicks = (ids: readonly string[]) => setParams(withSelection(params, ids.slice(0, COMPARE_MAX)), { replace: true });
  const toggle = (id: string) => setPicks(picked.ids.includes(id) ? picked.ids.filter((x) => x !== id) : [...picked.ids, id]);

  const [partsOpen, setPartsOpen] = useState(false);
  const [text, setText] = useState(q ?? "");
  const setUrl = useRef(url.set);
  setUrl.current = url.set;
  useEffect(() => setText(q ?? ""), [q]);
  useEffect(() => {
    const next = text.trim() === "" ? null : text.trim();
    if (next === q) return;
    const timer = setTimeout(() => setUrl.current({ q: next }, { replace: true }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, q]);

  if (!permitted) {
    return (
      <div className="exec-cmpr-v2" data-screen="compare-v2">
        <header className="exec-pf-head"><h1 className="exec-pf-h1">Compare</h1></header>
        <section className="exec-pf-denied" aria-label="Access">
          <PanelState status="denied" reason="Portfolios is not listed in your navigation read." />
          <Link to={routes.access}>See what you can access</Link>
        </section>
      </div>
    );
  }

  const state = selectionState(picked.ids.length);
  const hint = selectionHint(state);
  const needle = q?.trim().toLowerCase() ?? "";
  const candidates = all.filter((row) => needle === "" || [row.label, row.portfolioId, row.owner ?? ""].some((part) => part.toLowerCase().includes(needle)));
  const chips = candidates.slice(0, CHIP_CAP);
  const repeats = new Set(all.filter((row) => row.key !== row.portfolioId).map((row) => row.key));
  // G1: a chip is offered only while it can share a basis with what is already picked. With one pick that has no basis of its own (a
  // mixed book), or a pick on another currency or book, a second pick could only end in "Fewer than two picks share one basis": the chip
  // stays visible, disabled, with the reason beside it. A pick that is already on is never blocked, so it can always be taken off.
  const anchor = chosen[0];
  const established = basis.comparable[0];
  const anchorWhy = anchor !== undefined && established === undefined ? noBasisReason(anchor) : null;
  const partnerWhy = (row: PortfolioRow): string | null => {
    if (anchor === undefined) return null;
    if (established === undefined) return anchorWhy === null ? null : `Nothing can be compared with ${anchor.label}: ${anchorWhy}`;
    return partnerBlock({ currency: established.baseCurrency, domain: established.domain, domainLabel: domainWord(established.domain) }, row);
  };
  const blockWord = (row: PortfolioRow): string =>
    row.mixedBooks || row.domain === "unknown" ? " · no single basis"
      : established === undefined ? " · no shared basis"
        : row.baseCurrency !== established.baseCurrency ? " · other currency" : " · other book";
  const back = backTarget(from);
  const backHref = back.kind === "portfolio" ? routes.portfolio(back.portfolioId) : back.kind === "fleet" ? routes.fleet : routes.list;
  const backLabel = back.kind === "portfolio" ? "← Portfolio" : back.kind === "fleet" ? "← Alpha Fleet" : "← Portfolios";
  const fresh = envelope ? freshnessFlag(envelope.freshness) : null;
  const toneOf = (id: string) => picked.ids.indexOf(id);

  const apart: NotComparable[] = [
    ...basis.apart.map(({ row, reason }) => ({ id: row.portfolioId, label: row.label, reason })),
    ...unresolved.map((id) => ({ id, label: id, reason: "Not in the loaded portfolios" })),
  ];
  const partsSummary = [
    basis.currency === null ? (chosen.length === 0 && unresolved.length === 0 ? "Nothing picked" : "No comparable basis") : `${basis.currency} · ${domainWord(basis.domain)} basis`,
    apart.length > 0 ? `${apart.length} listed apart` : null,
  ].filter((part): part is string => part !== null).join(" · ");
  const series = seriesRead.phase === "ready" ? seriesRead.value : seriesRead.phase === "loading" || seriesRead.phase === "error" ? seriesRead.last : null;
  const labelOf = (id: string): string => chosen.find((r) => r.portfolioId === id)?.label ?? id;
  const comparison = series?.comparison ?? null;
  // The overlay, by what the server said. Nothing is rebased, filled, converted or combined here.
  const entryNotes: NotComparable[] = series === null ? [] : series.series.map((entry) => ({
    id: entry.subject.subjectId,
    label: labelOf(entry.subject.subjectId),
    reason: entry.state === "UNAVAILABLE"
      ? `${UNAVAILABLE_SENTENCE[entry.reasonCode]} (${entry.reasonCode})`
      : `${entry.currency ?? `ratio, scale ${entry.ratioScale ?? "not stated"}`} · basis ${entry.basis} · methodology ${entry.methodologyRef} · ${entry.partition.economicDomain.toLowerCase()} book, ${entry.partition.nativeProfileRef}${entry.state === "EMPTY" ? " · no points in this window" : ""}`,
  }));
  const noBasisText = basis.currency === null ? "No comparable portfolio picked yet" : "No aligned series: the common basis is not established";
  const stripPlus = (s: string) => (s.startsWith("+") ? s.slice(1) : s);
  const obsReadyOnBasis = (id: string): ObservedPortfolioItem | null => {
    if (!basis.comparable.some((c) => c.portfolioId === id)) return null;
    const obs = obsPortfolioMap.get(id);
    if (!obs) return null;
    if (basis.currency !== null && obs.baseCurrency !== basis.currency) return null;
    return obs;
  };
  const overlay: { series: CompareSeries[]; notComparable: NotComparable[]; state: Parameters<typeof CompareOverlay>[0]["state"]; basis: string; unit: Parameters<typeof CompareOverlay>[0]["unit"]; currency?: string; isObserved?: boolean } = (() => {
    const none = (copy: string, reason: string, notComparable: NotComparable[] = apart) => ({ series: [], notComparable, state: { kind: "unavailable" as const, copy, reason }, basis: noBasisText, unit: "pct" as const });
    if (seriesQuery === null) {
      // Two or more picks but fewer than two on one basis (QA1 CM-01): say that, and why each left-out pick is left out, instead of asking for what was already done.
      if (picked.ids.length >= 2) {
        const why = apart.map((entry) => `${entry.label}: ${entry.reason}`).join(" · ");
        return none("Fewer than two picks share one basis", `${why === "" ? "" : `${why}. `}Pick another portfolio on the same basis. Nothing is rebased, converted or worked out here.`);
      }
      return none("Pick two comparable portfolios", "Aligned series need two to four portfolios on one basis. Nothing is rebased or worked out here.");
    }
    if (series !== null && comparison?.state === "ALIGNED") {
      const drawn = series.series.flatMap((entry) => (entry.state === "AVAILABLE" ? [{ entry, id: entry.subject.subjectId }] : []));
      const states = drawn.map(({ entry }) => chartStateOf(entry));
      const worst = states.find((st) => st.kind !== "ready") ?? { kind: "ready" as const };
      return {
        series: drawn.map(({ entry, id }) => ({ id, label: labelOf(id), points: chartPointsOf(entry) })),
        notComparable: apart,
        state: worst,
        basis: commonCaption(series.metric, comparison),
        unit: chartUnit(drawn[0]!.entry),
        currency: comparison.common.currency ?? undefined,
      };
    }
    // Fallback to Core Observed portfolio series when Manager series has not yet published or aligned.
    const obsDrawn = comparableIds.flatMap((id) => {
      const obs = obsReadyOnBasis(id);
      if (!obs || !obs.series || obs.series.length < 2) return [];
      const sorted = [...obs.series].sort((a, b) => a.tsMs - b.tsMs);
      return [{
        id,
        label: labelOf(id),
        points: sorted.map((pt) => {
          const raw =
            measure === "NAV"
              ? pt.nav
              : measure === "NET_PNL"
                ? pt.netPnl
                : measure === "RETURN"
                  ? (shiftDecimalTwo(stripPlus(pt.returnFraction)) ?? "0")
                  : (shiftDecimalTwo(stripPlus(pt.drawdownFraction)) ?? "0");
          return { t: pt.tsMs as UtcEpochMs, v: stripPlus(raw) };
        }),
      }];
    });
    if (obsDrawn.length >= 2) {
      return {
        series: obsDrawn,
        notComparable: apart,
        state: { kind: "ready" as const },
        basis: `Core Observed · ${METRIC_WORD[measure]} in ${basis.currency ?? "ratio"} (${windowLabel})`,
        unit: measure === "NAV" || measure === "NET_PNL" ? "money" : "pct",
        currency: basis.currency ?? undefined,
        isObserved: true,
      };
    }
    if (series === null || comparison === null) return none("Not available", `The series could not be read${seriesRead.phase === "error" ? ` (${seriesRead.reason})` : ""}. Nothing is rebased or worked out here.`);
    if (comparison.state === "INCOMPARABLE") {
      return none("Not comparable", `${MISMATCH_SENTENCE[comparison.reasonCode]} (${comparison.reasonCode}). Each series is listed apart; none is converted, rebased or combined.`, [...entryNotes, ...apart]);
    }
    const missing = series.series.find((entry) => entry.state === "UNAVAILABLE");
    return none(
      // FE-013: a return whose source states no scale is a request id too (the source has not published what a return needs).
      sourceNotPublished(series) || (missing !== undefined && missing.state === "UNAVAILABLE" && missing.reasonCode === "RATIO_SCALE_NOT_PUBLISHED") ? "Not available" : "Not available",
      missing !== undefined && missing.state === "UNAVAILABLE"
        ? `At least one pick has no series: ${UNAVAILABLE_SENTENCE[missing.reasonCode]} (${missing.reasonCode}). Nothing is drawn from the rest.`
        : "At least one pick has no points in this window, so the picks are not aligned. Nothing is drawn from the rest.",
      [...entryNotes, ...apart],
    );
  })();
  const basisText = overlay.basis;
  // QA2 R1-10: two picks that cannot share a basis open with the reason (above) and ONE click to a pair that can: the first comparable pick (or the first comparable
  // portfolio) with the first other portfolio on its basis: same currency, same domain, no mixed books.
  const suggestion = (() => {
    if (seriesQuery !== null || picked.ids.length < 2) return null;
    const shares = (a: PortfolioRow, b: PortfolioRow) => a.baseCurrency === b.baseCurrency && a.domain === b.domain;
    // R1-09: never offer a pair this page already knows is empty: a portfolio with no published allocation, or one whose dataset read came
    // back with no economic partition, has no figure to put beside another.
    const knownEmpty = (row: PortfolioRow) => {
      if (row.allocated.length === 0) return true;
      const state = datasetReads.get(row.portfolioId);
      return state !== undefined && state.phase === "ready" && !state.value.groups.some((entry) => entry.economicPartitions.length > 0);
    };
    const clean = (row: PortfolioRow) => row.comparable && !row.mixedBooks && row.domain !== "unknown" && !knownEmpty(row);
    const anchor = basis.comparable.find(clean) ?? all.find(clean);
    const partner = anchor === undefined ? undefined : all.find((row) => clean(row) && row.portfolioId !== anchor.portfolioId && shares(anchor, row));
    return anchor === undefined || partner === undefined ? null : { ids: [anchor.portfolioId, partner.portfolioId], names: [anchor.label, partner.label] as const };
  })();

  // Square marks the best published value of a row, only among the picks on the basis (one currency, one domain): the server's strings
  // compared as decimals, nothing added or converted. A row with fewer than two published values marks nothing.
  const bestOf = (read: (id: string) => string | null): ReadonlySet<string> => {
    const ids = basis.comparable.map((row) => row.portfolioId);
    const picked = bestIndexes(ids.map(read));
    return new Set(ids.filter((_, index) => picked.has(index)));
  };
  const groupOf = (id: string) => {
    const state = datasetReads.get(id);
    return state !== undefined && state.phase === "ready" ? state.value.groups.find((entry) => entry.key.length === 1 && entry.key[0]!.field === "portfolio_id" && entry.key[0]!.value === id)?.economicPartitions : undefined;
  };
  const hasDatasetNav = (id: string): boolean => {
    const state = datasetReads.get(id);
    return state !== undefined && state.phase === "ready" && onBasis(state.value.capitalStatements, basis.currency).shown.some((e) => e.metrics.has("current_nav"));
  };
  const datasetNavValue = (id: string): string | null => {
    const state = datasetReads.get(id);
    if (state === undefined || state.phase !== "ready") return null;
    const entry = onBasis(state.value.capitalStatements, basis.currency).shown.find((e) => e.metrics.has("current_nav"));
    const metric = entry?.metrics.get("current_nav");
    return metric?.kind === "value" ? metric.exact : null;
  };
  const hasDatasetScore = (id: string): boolean => {
    const state = datasetReads.get(id);
    if (state === undefined || state.phase !== "ready") return false;
    const own = state.value.groups.find((entry) => entry.key.length === 1 && entry.key[0]!.field === "portfolio_id" && entry.key[0]!.value === id);
    if (own !== undefined && own.economicPartitions.some((entry) => entry.metrics.has(SCORE_KEYS.score))) return true;
    const sc = state.value.scores;
    return sc.raw.kind === "value" || sc.composition.kind === "value" || sc.directNav.kind === "value";
  };
  const pctFromFraction = (frac: string | null | undefined, signed: boolean) => {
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
  const moneyObserved = (val: string | null | undefined, ccy: string, signed: boolean) => {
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
  const bests: Readonly<Record<string, ReadonlySet<string>>> = {
    netpnl: bestOf((id) => measureValue(groupOf(id), "net_pnl", basis.currency) ?? (obsReadyOnBasis(id)?.netPnl ? stripPlus(obsReadyOnBasis(id)!.netPnl!) : null)),
    return: bestOf((id) => measureValue(groupOf(id), "return_30d_pct", basis.currency) ?? (obsReadyOnBasis(id)?.returnFraction ? (shiftDecimalTwo(stripPlus(obsReadyOnBasis(id)!.returnFraction!)) ?? null) : null)),
    drawdown: bestOf((id) => measureValue(groupOf(id), "max_drawdown_pct", basis.currency) ?? (obsReadyOnBasis(id)?.maxDrawdownFraction ? (shiftDecimalTwo(stripPlus(obsReadyOnBasis(id)!.maxDrawdownFraction!)) ?? null) : null)),
    score: bestOf((id) => { const read = scoreOf(groupOf(id), basis.currency); return read.kind === "value" ? read.exact : (obsReadyOnBasis(id)?.observedScore?.score ?? null); }),
    realized: bestOf((id) => obsReadyOnBasis(id)?.realizedPnl ? stripPlus(obsReadyOnBasis(id)!.realizedPnl!) : null),
    unrealized: bestOf((id) => obsReadyOnBasis(id)?.unrealizedPnl ? stripPlus(obsReadyOnBasis(id)!.unrealizedPnl!) : null),
    winrate: bestOf((id) => obsReadyOnBasis(id)?.winRatePct ?? null),
  };
  const anyObservedChosen = chosen.some((row) => obsPortfolioMap.has(row.portfolioId));
  const metricCellWithObs = (m: MetricRow, r: PortfolioRow): ReactNode => {
    const obs = obsReadyOnBasis(r.portfolioId);
    if (obs) {
      if (m.id === "nav" && !hasDatasetNav(r.portfolioId) && obs.nav !== null) return moneyObserved(obs.nav, obs.baseCurrency, false);
      if (m.id === "netpnl" && measureValue(groupOf(r.portfolioId), "net_pnl", basis.currency) === null && obs.netPnl !== null) return moneyObserved(obs.netPnl, obs.baseCurrency, true);
      if (m.id === "return" && measureValue(groupOf(r.portfolioId), "return_30d_pct", basis.currency) === null && obs.returnFraction !== null) return pctFromFraction(obs.returnFraction, true);
      if (m.id === "drawdown" && measureValue(groupOf(r.portfolioId), "max_drawdown_pct", basis.currency) === null && obs.maxDrawdownFraction !== null) return pctFromFraction(obs.maxDrawdownFraction, false);
      if (m.id === "score" && !hasDatasetScore(r.portfolioId) && obs.observedScore !== null) {
        return (
          <span className="exec-cmpr-line" title={`${obs.observedScore.score} · Core observed`}>
            <span className="exec-mgr-num">{truncateDecimal(obs.observedScore.score)}</span>{" "}
            <ScoreBandChip band={bandOf(obs.observedScore.score)} />
          </span>
        );
      }
      if (m.id === "realized") return moneyObserved(obs.realizedPnl, obs.baseCurrency, true) ?? <Absent reason="Core observed had no realized PnL." />;
      if (m.id === "unrealized") return moneyObserved(obs.unrealizedPnl, obs.baseCurrency, true) ?? <Absent reason="Core observed had no unrealized PnL." />;
      if (m.id === "winrate") return obs.winRatePct ? <ExactNumber value={obs.winRatePct} kind="pct" unit="%" /> : <Absent reason="No closed trade fills yet." />;
    }
    return m.cell(r, datasetCtx);
  };
  const tableRows: readonly MetricRow[] = anyObservedChosen
    ? [
        ...METRICS,
        { id: "realized", label: "Realized PnL", cell: () => <Absent reason="Not published in dataset" /> },
        { id: "unrealized", label: "Unrealized PnL", cell: () => <Absent reason="Not published in dataset" /> },
        { id: "winrate", label: "Winrate", cell: () => <Absent reason="Not published in dataset" /> },
      ]
    : METRICS;
  const chartSubjects: CompareChartSubject[] = basis.comparable.flatMap((row) => {
    const obs = obsReadyOnBasis(row.portfolioId);
    const toneIndex = Math.max(0, toneOf(row.portfolioId));
    const navStr = datasetNavValue(row.portfolioId) ?? obs?.nav ?? null;
    const netStr = measureValue(groupOf(row.portfolioId), "net_pnl", basis.currency) ?? obs?.netPnl ?? null;
    const retStr = measureValue(groupOf(row.portfolioId), "return_30d_pct", basis.currency);
    const ddStr = measureValue(groupOf(row.portfolioId), "max_drawdown_pct", basis.currency);
    const scStr = (() => { const r = scoreOf(groupOf(row.portfolioId), basis.currency); return r.kind === "value" ? r.exact : obs?.observedScore?.score ?? null; })();
    const allocVal = row.allocated[0]?.value ? Number(row.allocated[0].value) : obs?.allocatedTotal ? Number(obs.allocatedTotal) : null;
    const navVal = navStr !== null && Number.isFinite(Number(navStr)) ? Number(navStr) : null;
    const netVal = netStr !== null && Number.isFinite(Number(netStr)) ? Number(netStr) : null;
    const retPct = retStr !== null && Number.isFinite(Number(retStr))
      ? Number(retStr)
      : obs?.returnFraction !== null && obs?.returnFraction !== undefined && Number.isFinite(Number(obs.returnFraction))
        ? Number(obs.returnFraction) * 100
        : null;
    const ddPct = ddStr !== null && Number.isFinite(Number(ddStr))
      ? Number(ddStr)
      : obs?.maxDrawdownFraction !== null && obs?.maxDrawdownFraction !== undefined && Number.isFinite(Number(obs.maxDrawdownFraction))
        ? Number(obs.maxDrawdownFraction) * 100
        : null;
    const scVal = scStr !== null && Number.isFinite(Number(scStr)) ? Number(scStr) : null;
    const wrVal = obs?.winRatePct !== null && obs?.winRatePct !== undefined && Number.isFinite(Number(obs.winRatePct)) ? Number(obs.winRatePct) : null;
    const pts = (obs?.series ?? [])
      .map((pt) => ({
        tsMs: pt.tsMs,
        value: Number(pt.nav),
        returnPct: Number.isFinite(Number(pt.returnFraction)) ? Number(pt.returnFraction) * 100 : null,
        drawdownPct: Number.isFinite(Number(pt.drawdownFraction)) ? Number(pt.drawdownFraction) * 100 : 0,
      }))
      .filter((p) => Number.isFinite(p.value));
    if (navVal === null && retPct === null && pts.length === 0) return [];
    return [{
      id: row.portfolioId,
      label: row.label,
      toneIndex,
      currency: row.baseCurrency,
      nav: navVal,
      allocation: allocVal,
      netPnl: netVal,
      returnPct: retPct,
      maxDrawdownPct: ddPct,
      score: scVal,
      winRatePct: wrVal,
      points: pts,
    }];
  });
  const tableColumns: CardsColumn<MetricRow>[] = [
    { key: "metric", label: "Metric", render: (m) => m.label },
    ...chosen.map<CardsColumn<MetricRow>>((row) => {
      const tone = Math.max(0, toneOf(row.portfolioId));
      // K-B5: the column head wears the series swatch of its chip (shape as well as colour), and the figures sit right.
      return { key: row.portfolioId, label: row.label, numeric: true, head: <i className="exec-cmpr-sw" data-tone={TONES[tone]} data-glyph={GLYPHS[tone]} />, render: (m) => (
        <>
          {bests[m.id]?.has(row.portfolioId) ? <i className="exec-cmpr-best" role="img" aria-label="Best in this row" title="Best in this row" /> : null}
          {metricCellWithObs(m, row)}
        </>
      ) };
    }),
  ];

  return (
    <div className="exec-cmpr-v2" data-screen="compare-v2">
      <header className="exec-pf-head">
        <div>
          <h1 className="exec-pf-h1">Compare</h1>
          {/* Hi-fi subtitle "2 to 4 · one currency · <methodology>": printed only when the series read published a common basis; the words are its own. */}
          {!alphaMode && comparison?.state === "ALIGNED" ? (
            <p className="exec-pf-sub">2 to 4 · {comparison.common.currency ?? "ratio"} · {comparison.common.methodologyRef}</p>
          ) : null}
        </div>
        <div className="exec-pf-ctrls">
          {fresh ? <Flag kind={fresh.kind} label={fresh.label} size="sm" /> : null}
          {envelope ? <span className="exec-pf-dim">{envelope.sourceAsOf ? `As of ${formatInstant(envelope.sourceAsOf)}` : "As of \u2014"}</span> : null}
          <Link to={withContext(backHref, params)}>{backLabel}</Link>
        </div>
      </header>

      <div className="exec-cmpr-modes" role="group" aria-label="Compare">
        <button type="button" className="exec-pf-segbtn" aria-pressed={!alphaMode} onClick={() => setMode(false)}>Portfolios</button>
        <button type="button" className="exec-pf-segbtn" aria-pressed={alphaMode} onClick={() => setMode(true)}>Alphas</button>
      </div>

      {alphaMode ? <AlphaCompare api={api} enabled={permitted} env={url.value.env} picks={picked.ids} onPicks={setPicks} windowLabel={windowLabel} window={url.value.window} /> : null}
      {!alphaMode && read.phase === "loading" && envelope === null ? <PanelState status="loading" /> : null}
      {!alphaMode && read.phase === "error" ? <PanelState status={read.status} reason={read.reason} /> : null}

      {!alphaMode && envelope ? (
        <>
          <section className="exec-pf-panel" aria-label="Choose portfolios">
            <div className="exec-pf-tool">
              <label className="exec-pf-field">
                <span className="exec-pf-sr">Filter portfolios</span>
                <input className="exec-pf-input" type="search" placeholder="Filter portfolios" value={text} onChange={(event) => setText(event.target.value)} />
              </label>
              <span className="exec-pf-dim">Window {windowLabel}</span>
            </div>
            {kindWanted !== null && !alphaMode && kindWanted !== "portfolio" && kindWanted !== "pf" ? (
              <p className="exec-pf-banner" role="status">Comparing that kind is not available. Showing portfolios.<GapWhy name="Why comparing alphas is not available" gap={PF_FE.compareSeries.fe} rows={[npText(PF_FE.compareSeries)]} next={null} /></p>
            ) : null}
            <div className="exec-cmpr-pick" role="group" aria-label="Portfolios to compare">
              {chips.map((row) => {
                // A list that repeats an id has two rows for it, but a pick is an id: the first row stands for it, the repeat is refused, so no chip looks picked that the table does not show.
                const repeat = repeats.has(row.key);
                const tone = repeat ? -1 : toneOf(row.portfolioId);
                const on = tone >= 0;
                const noPartner = on || repeat || !row.comparable ? null : partnerWhy(row);
                const blocked = repeat || !row.comparable || (!on && state.kind === "full") || noPartner !== null;
                const why = repeat ? "Same id as an earlier portfolio in the read; the first one is used" : !row.comparable ? row.notComparableReason : !on && state.kind === "full" ? `At most ${COMPARE_MAX}` : noPartner;
                return (
                  <button
                    key={row.key}
                    type="button"
                    className="exec-cmpr-chip"
                    data-tone={on ? TONES[tone] : undefined}
                    aria-pressed={on}
                    disabled={blocked}
                    title={why ?? undefined}
                    onClick={() => toggle(row.portfolioId)}
                  >
                    <i className="exec-cmpr-sw" data-glyph={on ? GLYPHS[tone] : undefined} aria-hidden="true" />
                    {row.label}
                    <small>
                      {row.baseCurrency}
                      {!row.comparable ? " · not comparable" : noPartner === null ? "" : blockWord(row)}
                    </small>
                  </button>
                );
              })}
              {candidates.length > chips.length ? <span className="exec-pf-note">Showing {chips.length} of {candidates.length} portfolios. Filter to see the rest.</span> : null}
              {envelope.truncated ? <span className="exec-pf-note">The portfolio read is the top {all.length} / {envelope.totalPortfolios}; the rest cannot be chosen yet.</span> : null}
            </div>
            <p className="exec-pf-note" role="status">{hint}</p>
            {anchorWhy !== null ? <p className="exec-pf-note" role="status" data-testid="no-partner">No other portfolio can be offered: {anchorWhy}. Take it off to choose another pair.</p> : null}
            {picked.dropped > 0 ? <p className="exec-pf-note">{picked.dropped} entries in the address were not used: not a clean id, a repeat, or past the fourth.</p> : null}
          </section>

          <SectionPanel
            title="Series"
            aside={
              <>
                <button
                  type="button"
                  className="exec-cmpr-sum"
                  aria-expanded={partsOpen}
                  aria-controls={partsId}
                  data-excluded={apart.length > 0 ? "true" : undefined}
                  onClick={() => setPartsOpen((open) => !open)}
                >
                  <span title="Money is never converted or combined">{partsSummary}</span>
                  {/* Constant name; aria-expanded carries the state and the glyph is CSS alt-text-empty, so it never enters the name. */}
                  <span className="exec-cmpr-sum-more">Partitions</span>
                </button>
                <span className="exec-pf-seg" role="group" aria-label="Series measure">
                  {(["NAV", "NET_PNL", "RETURN", "DRAWDOWN"] as const).map((metric) => (
                    <button key={metric} type="button" className="exec-pf-segbtn" aria-pressed={measure === metric} onClick={() => setMeasure(metric)}>
                      {METRIC_WORD[metric]}
                    </button>
                  ))}
                </span>
                {comparison?.state === "ALIGNED" ? <Flag kind="neutral" label="Published series" size="sm" /> : null}
              </>
            }
          >
            <div id={partsId} className="exec-cmpr-parts" role="group" hidden={!partsOpen} aria-label="Partitions">
              {chosen.length === 0 && unresolved.length === 0 ? (
                <p className="exec-pf-note">Nothing is picked, so there is nothing to partition.</p>
              ) : (
                <>
                  <p className="exec-pf-note" data-testid="basis-line">
                    {basis.currency === null ? "No comparable portfolio picked yet." : `Basis: ${basis.currency}, ${domainWord(basis.domain)}, set by the first portfolio picked.`}
                  </p>
                  <ul className="exec-pf-list" aria-label="Partitions">
                    {basis.partitions.map((part) => (
                      <li key={part.key} data-testid="partition">
                        <strong>{part.currency} · {part.domainLabel}</strong>
                        <span className="exec-pf-dim"> · {part.ids.map((id) => chosen.find((r) => r.portfolioId === id)?.label ?? id).join(", ")}</span>
                      </li>
                    ))}
                  </ul>
                  {apart.length > 0 ? (
                    <p className="exec-pf-note" data-testid="refusal">
                      {apart.length === 1 ? "One pick is" : `${apart.length} picks are`} listed apart and left out of the basis, never converted or added to it. The reason is beside each name below.
                    </p>
                  ) : null}
                </>
              )}
            </div>
            {seriesQuery !== null && seriesRead.phase === "loading" && series === null ? (
              <PanelSkeleton label="Loading the series" />
            ) : (
              <ChartTools
                label="Comparison"
                columns={overlay.state?.kind === "unavailable" ? [] : overlay.series.slice(0, 4).map((s) => ({ key: s.id, label: s.label, points: s.points, unit: overlay.unit, currency: overlay.currency, signed: isSigned(measure) }))}
              >
                <CompareOverlay
                  label="Comparison"
                  series={overlay.series}
                  notComparable={overlay.notComparable}
                  basis={basisText}
                  unit={overlay.unit}
                  currency={overlay.currency}
                  signed={isSigned(measure)}
                  state={overlay.state}
                />
              </ChartTools>
            )}
            {suggestion !== null ? (
              <p className="exec-pf-banner" role="status" data-testid="compare-suggest">
                These picks cannot be read on one basis. <button type="button" className="exec-pf-segbtn" onClick={() => setPicks(suggestion.ids)}>Compare {suggestion.names[0]} with {suggestion.names[1]}</button> (same currency, same domain, both with a published allocation).
              </p>
            ) : seriesQuery === null && picked.ids.length >= 2 ? (
              <p className="exec-pf-banner" role="status" data-testid="compare-no-suggestion">
                These picks cannot be read on one basis, and no other pair on one basis has a published allocation, so none is suggested.
              </p>
            ) : null}
            {/* The overlay prints its own "Basis:" line under the chart; this one is visible only when no chart is drawn (it stays for assistive tech either way). */}
            <p className={overlay.series.length > 0 && overlay.state?.kind !== "unavailable" ? "exec-blk-sr" : "exec-pf-note"} data-testid="basis-caption">Basis: {basisText}</p>
          </SectionPanel>

          <SectionPanel title="Metrics" aside={chosen.length > 1 ? "Square marks the best in a row" : undefined}>
            {chosen.length === 0 ? (
              <p className="exec-pf-note">Pick portfolios above to see their identity and allocation side by side.</p>
            ) : (
              <CardsTable label="Metrics" columns={tableColumns} rows={tableRows} rowKey={(m) => m.id} />
            )}
          </SectionPanel>

          {chartSubjects.length >= 2 ? (
            <SectionPanel title="Comparative analytics" aside={basis.currency ? `${basis.currency} · ${url.value.window}` : url.value.window}>
              <CompareCharts subjects={chartSubjects} />
            </SectionPanel>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
