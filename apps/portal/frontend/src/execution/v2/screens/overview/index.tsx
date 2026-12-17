/**
 * Overview, the Command Center (UXM-07 S2, flag key `overview`).
 *
 * Triage first, fleet second, on the V2 anatomy: a KPI strip, the performance
 * and capital blocks, what needs attention, the digest and the contributors.
 *
 * What the Manager has published is shown; what it has not is a sentence with
 * its request ids, in the place the figure will go, so the structure of the
 * page is already the final one:
 *
 * - NAV (FE-013): the fund's published NAV series through `getManagerSeries` (BE-P4). AVAILABLE draws the line and the KPI is
 *   its latest point, exact, with the methodology and window; EMPTY says "No points in this window"; UNAVAILABLE prints the
 *   typed reason (a source that is not published keeps `Not published (FE-005/006/013/025)`). Nothing is computed here;
 * - windowed Net PnL: the fund dataset's `net_pnl` per economic partition (`getManagerDataset`, FUND) where a partition publishes
 *   it, else Not published (FE-005/025); Return and Drawdown: Not published (FE-006/013/025);
 * - the capital block: Balance total and Allocated per economic partition from the dataset's `capital_statements` (one line each,
 *   never totalled); Initial, Added, Returned and Budget used: Not published (FE-017);
 * - "Since your last visit": no comparison baseline is published, so a typed absence (FE-024); never computed from dates;
 * - Contributors (FE-CAT-5): a second read of the same FUND dataset grouped by `alpha_id` (same environment and window), the
 *   server's groups with `net_pnl` per economic partition; no sum, no join, no re-sort; typed absence (FE-025) when not offered.
 *
 * Published here: the ranked triage list, its counts with their exactness,
 * operations awaiting acknowledgement, stage counts, the Command Centre fleet
 * cells, today's items, source health, and the CURRENT allocation, exposure and
 * open-position PnL per currency from the Fleet register summary (one row per
 * currency, never added across currencies, never called a window).
 *
 * The session's capabilities narrow nothing (RK-1, DEBT-UXM07-005): every read is asked, the server
 * scopes it, and a refusal is shown with its typed reason. Which fields a researcher may see is
 * undecided (FE-026), so nothing researcher specific is added.
 *
 * Scale and degradation (evidence/UXM07/README.md 2b):
 *
 * | cardinality | break point | degradation | server contract | invariant | perf budget |
 * |---|---|---|---|---|---|
 * | triage list limit 10 of up to hundreds; 50 alphas read; a few currencies | 200 rows in the DOM | the server ranks and truncates ("10 of ~214 seen"); alphas capped at 50 with the total named | `command-center.triage-rank.v1`, Fleet page limit 50 and its summary | counts keep `~` and "at least"; null is never 0; no sum across currencies | three reads per 15 s tick; no per-row requests |
 *
 * No URL state beyond the shared context params. Links carry them (`withContext`).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { OverviewDeskGreeting } from "./OverviewDeskGreeting";
import type { ExecutionApi } from "../../../api/ports";
import { streamGate } from "../../../commandCenter";
import { canonicalHref } from "../../../links";
import { PanelSkeleton, PanelState } from "../../../components/states";
import type { SseFactory } from "../../../sse";
import { AbsentValue, ExactNumber, NaWhy, GapWhy, SectionPanel, gapTitle, notPublishedText } from "../../blocks";
import { CardsTable, type CardsColumn } from "../../cardsTable";
import { Flag } from "../../Flag";
import type { FlagKind } from "../../flagKinds";
import { profileLabel } from "../../profileLabel";
import { isInternalPath, useExecUrlState, withContext } from "../../urlState";
import {
  FE_CAPITAL_EVENTS, FE_DIGEST, FE_MONEY, KIND_FLAG, currencyFacts, fleetCellGroups, groupedTodayRows, humanize, modeOf,
  needsAttention, openIncidents, stageCounts, streamSentence, triageRows, type CurrencyFact,
} from "./overviewModel";
import type { ObservedCapitalFlowEvent, ObservedPortfolioItem } from "../../readers/observedAnalytics";
import type { ManagerSeriesQuery } from "../../readers/managerSeries";
import { ManagerSeriesPanel } from "../series/ManagerSeriesPanel";
import { drawdownInputOf } from "../series/drawdownInput";
import { isDescribed, latestPoint, seriesValueText, shiftDecimalTwo, UNAVAILABLE_SENTENCE } from "../series/seriesModel";
import { useManagerSeries, type SeriesReadState } from "../series/useManagerSeries";
import { ChartTools, EquityPanel, domainOfSeries, type DrawdownInput, type SeriesPoint, type UtcEpochMs } from "../../charts";
import { useObservedOverviewSeries, useObservedPortfolios } from "../../readers/useObservedAnalytics";
import { MeasureSeg, type FundMeasure } from "./MeasureSeg";
import type { ManagerDatasetQuery } from "../../../api/managerDatasetQuery";
import type { ManagerPartitionedMetrics } from "../../readers/managerMetric";
import { useManagerDataset } from "../manager/useManagerDataset";
import { PartitionFigures, figureSource, publishes, servesDataset } from "../portfolios/PartitionFigures";
import { useOverviewReads } from "./useOverviewReads";
import { useVisitDigest } from "./useVisitDigest";
import { VisitDigestPanel } from "./VisitDigestPanel";
import { ContributorsBody } from "./Contributors";
import { CONTRIBUTORS_GROUP_LIMIT, CONTRIBUTORS_GROUP_FIELD, CONTRIBUTORS_PORTFOLIO_FIELD, alphaGroupOffered, contributorsView, type ContributorsField } from "./contributorsModel";
import { BudgetBar } from "../portfolios/CapitalBlocks";

import "../../css/blocks.css";
import "../../css/overview.css";
import { formatInstant } from "../../boundary";
import { isV2Screen } from "../../flags";
import { isOpaqueId } from "../../opaqueId";
import { NAV_NOT_NETTED, OBSERVED_LABEL, OBSERVED_TITLE, PAPER_TEST_DATA, PNL_NOT_ADJUSTED, observedCell, type ObservedCellView } from "./observedModel";
import { useObservedOverview } from "./useObservedOverview";
import { OBSERVED_ENVIRONMENTS, type ObservedOverviewEnvironment } from "../../readers/observedOverview";

export const OVERVIEW_SCREEN_KEY = "overview" as const;

// The drawdown strip under the performance chart reads the port's DRAWDOWN series (`series/drawdownInput.ts`); a drawdown is never worked out from the NAV line here.

export interface OverviewScreenProps {
  api: ExecutionApi;
  workspaceId?: string;
  /** Injected so a test can prove nothing connects; `undefined` uses the browser's EventSource when it exists. */
  sseFactory?: SseFactory | null;
  /** Where "My access" lives. A denied read links there; without it a denied panel offers nothing to follow. */
  accessHref?: string;
  /** Core Observed fallback (build-time key `observed`, OFF by default). Injected so a test can switch it without a rebuild; unset reads the key. */
  observed?: boolean;
}

type CellAccent = "nav" | "positive" | "negative" | "alert" | "warn" | "ok";
type TileFlash = "up" | "down" | "beat";

function signTone(exact: string | number | null | undefined): "positive" | "negative" | undefined {
  if (exact === null || exact === undefined) return undefined;
  const n = typeof exact === "number" ? exact : Number(exact);
  if (!Number.isFinite(n) || n === 0) return undefined;
  return n > 0 ? "positive" : "negative";
}

function withPlus(text: string, tone: "positive" | "negative" | undefined): string {
  if (tone !== "positive" || text.startsWith("+") || text.startsWith("-")) return text;
  return `+${text}`;
}

interface ObsCapitalBucket {
  initial: number; hasInitial: boolean;
  added: number; hasAdded: boolean;
  returned: number; hasReturned: boolean;
  returnedPrincipal: number; hasReturnedPrincipal: boolean;
  returnedRealized: number; hasReturnedRealized: boolean;
  netExternal: number; hasNetExternal: boolean;
  nav: number; hasNav: boolean;
  realized: number; hasRealized: boolean;
  activeRealized: number; hasActiveRealized: boolean;
  unrealized: number; hasUnrealized: boolean;
  netPnl: number; hasNetPnl: boolean;
  archivedRealized: number; hasArchivedRealized: boolean;
  budget: number; hasBudget: boolean;
  balance: number; hasBalance: boolean;
  balanceFree: number; hasBalanceFree: boolean;
  cashLocked: number; hasCashLocked: boolean;
  allocated: number; hasAllocated: boolean;
  recalling: number; hasRecalling: boolean;
  headroom: number; hasHeadroom: boolean;
  archivedResidual: number; hasArchivedResidual: boolean;
  cappedPortfolioCount: number;
  uncappedPortfolioCount: number;
  uncappedPortfolioNames: string[];
  events: ObservedCapitalFlowEvent[];
}

function aggregateObservedCapital(portfolios: readonly ObservedPortfolioItem[] | undefined): Map<string, ObsCapitalBucket> {
  const obsByCcy = new Map<string, ObsCapitalBucket>();
  for (const p of portfolios ?? []) {
    const ccy = p.capitalFlow.currency || p.baseCurrency || "USDT";
    const cur = obsByCcy.get(ccy) ?? {
      initial: 0, hasInitial: false,
      added: 0, hasAdded: false,
      returned: 0, hasReturned: false,
      returnedPrincipal: 0, hasReturnedPrincipal: false,
      returnedRealized: 0, hasReturnedRealized: false,
      netExternal: 0, hasNetExternal: false,
      nav: 0, hasNav: false,
      realized: 0, hasRealized: false,
      activeRealized: 0, hasActiveRealized: false,
      unrealized: 0, hasUnrealized: false,
      netPnl: 0, hasNetPnl: false,
      archivedRealized: 0, hasArchivedRealized: false,
      budget: 0, hasBudget: false,
      balance: 0, hasBalance: false,
      balanceFree: 0, hasBalanceFree: false,
      cashLocked: 0, hasCashLocked: false,
      allocated: 0, hasAllocated: false,
      recalling: 0, hasRecalling: false,
      headroom: 0, hasHeadroom: false,
      archivedResidual: 0, hasArchivedResidual: false,
      cappedPortfolioCount: 0,
      uncappedPortfolioCount: 0,
      uncappedPortfolioNames: [],
      events: [],
    };
    const addM = (
      raw: string | null | undefined,
      sumKey: "initial" | "added" | "returned" | "returnedPrincipal" | "returnedRealized" | "netExternal" | "nav" | "realized" | "activeRealized" | "unrealized" | "netPnl" | "archivedRealized" | "budget" | "balance" | "balanceFree" | "cashLocked" | "allocated" | "recalling" | "headroom" | "archivedResidual",
      flagKey: "hasInitial" | "hasAdded" | "hasReturned" | "hasReturnedPrincipal" | "hasReturnedRealized" | "hasNetExternal" | "hasNav" | "hasRealized" | "hasActiveRealized" | "hasUnrealized" | "hasNetPnl" | "hasArchivedRealized" | "hasBudget" | "hasBalance" | "hasBalanceFree" | "hasCashLocked" | "hasAllocated" | "hasRecalling" | "hasHeadroom" | "hasArchivedResidual",
    ) => {
      if (raw !== null && raw !== undefined && raw !== "" && Number.isFinite(Number(raw))) {
        cur[sumKey] += Number(raw);
        cur[flagKey] = true;
      }
    };
    addM(p.capitalFlow.initialFunds, "initial", "hasInitial");
    addM(p.capitalFlow.addedFunds, "added", "hasAdded");
    addM(p.capitalFlow.returnedCapital, "returned", "hasReturned");
    addM(p.capitalFlow.returnedPrincipal ?? p.returnedPrincipal, "returnedPrincipal", "hasReturnedPrincipal");
    addM(p.capitalFlow.returnedRealizedPnl ?? p.returnedRealizedPnl, "returnedRealized", "hasReturnedRealized");
    addM(p.capitalFlow.netExternalFlows ?? p.netExternalFlows, "netExternal", "hasNetExternal");
    addM(p.capitalFlow.nav ?? p.nav, "nav", "hasNav");
    addM(p.capitalFlow.realizedPnl ?? p.realizedPnl, "realized", "hasRealized");
    addM(p.capitalFlow.activeRealizedPnl ?? p.activeRealizedPnl, "activeRealized", "hasActiveRealized");
    addM(p.capitalFlow.unrealizedPnl ?? p.unrealizedPnl, "unrealized", "hasUnrealized");
    addM(p.capitalFlow.netPnl ?? p.netPnl, "netPnl", "hasNetPnl");
    addM(p.capitalFlow.archivedRealizedPnl ?? p.archivedRealizedPnl, "archivedRealized", "hasArchivedRealized");
    // Explicit approved cap only — never fabricate budget = allocated
    const budgetRaw = p.capitalFlow.approvedBudget ?? p.approvedBudget ?? p.capitalFlow.budget;
    addM(budgetRaw, "budget", "hasBudget");
    const allocRawNum = Number(p.allocatedTotal ?? p.capitalFlow.allocatedTotal ?? 0);
    if (budgetRaw !== null && budgetRaw !== undefined && budgetRaw !== "" && Number.isFinite(Number(budgetRaw))) {
      cur.cappedPortfolioCount += 1;
    } else if (Number.isFinite(allocRawNum) && allocRawNum > 0) {
      cur.uncappedPortfolioCount += 1;
      cur.uncappedPortfolioNames.push(p.name);
    }
    addM(p.balanceTotal ?? p.capitalFlow.balanceTotal, "balance", "hasBalance");
    addM(p.balanceFree ?? p.capitalFlow.balanceFree, "balanceFree", "hasBalanceFree");
    addM(p.cashLocked ?? p.balanceLocked ?? p.capitalFlow.cashLocked, "cashLocked", "hasCashLocked");
    addM(p.allocatedTotal ?? p.capitalFlow.allocatedTotal, "allocated", "hasAllocated");
    addM(p.recallingCapital ?? p.capitalFlow.recallingCapital, "recalling", "hasRecalling");
    addM(p.headroom ?? p.capitalFlow.headroom, "headroom", "hasHeadroom");
    addM(p.archivedResidualBalance ?? p.capitalFlow.archivedResidualBalance, "archivedResidual", "hasArchivedResidual");
    if (p.capitalFlow.events && p.capitalFlow.events.length > 0) {
      cur.events.push(...p.capitalFlow.events);
    }
    obsByCcy.set(ccy, cur);
  }
  for (const bucket of obsByCcy.values()) {
    bucket.events.sort((a, b) => a.tsMs - b.tsMs);
  }
  return obsByCcy;
}

function flowEventMeta(events: readonly ObservedCapitalFlowEvent[], kind: ObservedCapitalFlowEvent["kind"]): { short: string | null; title: string | null } {
  const rows = events.filter((e) => e.kind === kind);
  if (rows.length === 0) return { short: null, title: null };
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmtDate = (tsMs: number) => {
    const d = new Date(tsMs);
    return `${String(d.getUTCDate()).padStart(2, "0")} ${mon[d.getUTCMonth()] ?? ""}`;
  };
  const first = fmtDate(rows[0]!.tsMs);
  const last = fmtDate(rows[rows.length - 1]!.tsMs);
  const short = first === last ? `${first}${rows.length > 1 ? ` · ${rows.length}` : ""}` : `${first}..${last} · ${rows.length}`;
  const title = rows.map((e) => `${formatInstant(e.tsMs)}: ${e.detail} (${e.amount})`).join(" | ");
  return { short, title };
}

function numericSignature(exact: string | number | null | undefined): number | null {
  if (exact === null || exact === undefined) return null;
  const n = typeof exact === "number" ? exact : Number(exact);
  return Number.isFinite(n) ? n : null;
}

function seriesLatestNumeric(read: SeriesReadState): number | null {
  const series = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
  const entry = series?.series[0];
  if (entry === undefined || entry.state === "UNAVAILABLE" || !isDescribed(entry)) return null;
  const last = latestPoint(entry);
  return last ? numericSignature(last.exact) : null;
}

function partitionMetricExact(list: readonly ManagerPartitionedMetrics[] | null, key: string): string | null {
  if (!list) return null;
  for (const entry of list) {
    const metric = entry.metrics.get(key);
    if (metric?.kind === "value") return metric.exact;
  }
  return null;
}

function partitionMetricTone(list: readonly ManagerPartitionedMetrics[] | null, key: string): "positive" | "negative" | undefined {
  if (!list) return undefined;
  for (const entry of list) {
    const metric = entry.metrics.get(key);
    if (metric?.kind === "value") {
      const tone = signTone(metric.exact);
      if (tone !== undefined) return tone;
    }
  }
  return undefined;
}

function observedNumeric(body: ReturnType<typeof observedCell>): number | null {
  const first = body?.lines.find((l) => l.kind === "value");
  return first && first.kind === "value" ? numericSignature(first.exact) : null;
}

function useTileFlash(value: number | null, liveNonce: number, autoRefresh: boolean): TileFlash | undefined {
  const prevRef = useRef<{ value: number | null; nonce: number } | null>(null);
  const [flash, setFlash] = useState<TileFlash | undefined>(undefined);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { value, nonce: liveNonce };
    if (prev === null) return;
    let next: TileFlash | undefined;
    if (prev.value !== null && value !== null && value !== prev.value) {
      next = value > prev.value ? "up" : "down";
    } else if (liveNonce !== prev.nonce && autoRefresh && value !== null) {
      next = "beat";
    }
    if (!next) return;
    setFlash(next);
    const timer = window.setTimeout(() => setFlash(undefined), 950);
    return () => window.clearTimeout(timer);
  }, [value, liveNonce, autoRefresh]);
  return flash;
}

/**
 * The Observed fallback of one cell: shown ONLY where the qualified read has nothing (the caller decides), one line per currency, never summed.
 * It always carries `Observed, not TS-qualified`; a null is `Not available` with its code (never 0); NET_PNL is cumulative and never under a window.
 */
function ObservedCell({ label, view, signed = false, accent, flash }: { label: string; view: ObservedCellView; signed?: boolean; accent?: CellAccent; flash?: TileFlash }) {
  const details: string[] = [OBSERVED_TITLE];
  if (view.environment === "paper") details.push(PAPER_TEST_DATA);
  if (view.environment === "paper" && label === "NAV") details.push(NAV_NOT_NETTED);
  if (label === "Net PnL") details.push(PNL_NOT_ADJUSTED);
  const firstVal = view.lines.find((l) => l.kind === "value");
  const derivedAccent: CellAccent | undefined = accent ?? (signed && firstVal?.kind === "value" ? signTone(firstVal.exact) : label === "NAV" ? "nav" : undefined);
  return (
    <Cell
      label={label}
      accent={derivedAccent}
      flash={flash}
      note={view.asOfMs !== null ? <span title={details.join(" · ")}>As of {formatInstant(view.asOfMs)}</span> : <span title={details.join(" · ")}>Observed</span>}
    >
      <ObservedLines view={view} signed={signed} />
    </Cell>
  );
}

/** The same formatter as the qualified cells (`seriesValueText`): grouped, 2 decimals, currency after a space; the exact string stays in the title. */
function observedText(line: { exact: string; unit: "MONEY" | "FRACTION"; currency: string }): string {
  return line.unit === "MONEY"
    ? seriesValueText({ unit: "MONEY", ratioScale: null, currency: line.currency }, line.exact)
    : seriesValueText({ unit: "RATIO", ratioScale: "FRACTION", currency: null }, line.exact);
}

function ObservedLines({ view, signed = false }: { view: ObservedCellView; signed?: boolean }) {
  return (
    <>
      {view.lines.map((line) => {
        if (line.kind === "absent") {
          return <span key={line.key} style={{ display: "block" }}><AbsentValue className="exec-ov-na" reason={line.code} /></span>;
        }
        const tone = signed ? signTone(line.exact) : undefined;
        return (
          <span key={line.key} style={{ display: "block" }}>
            <span
              className="exec-ov-num"
              data-tone={tone}
              title={`${line.exact} ${line.currency}${line.accounts ? ` · ${line.accounts}` : ""}${line.reasons.length > 0 ? ` · ${line.reasons.join(", ")}` : ""}`}
            >
              <FigureUnit text={withPlus(observedText(line), tone)} />
            </span>
          </span>
        );
      })}
    </>
  );
}

/** `Not published`, the request ids in the tooltip only (never in the text). Blocks' table does not carry these composites yet. */
function Gap({ ids, children }: { ids: string; children?: string }) {
  return (
    <span className="exec-blk-np" data-gap={ids}>
      <AbsentValue reason={gapTitle(ids)} gap={ids} />
      {children ? <> {children}</> : null}
    </span>
  );
}

/** Capital-statement keys the dataset publishes and the Capital panel has a row for (one line per economic partition, never totalled). */
const STATEMENT_ROWS: readonly { key: string; label: string }[] = [
  { key: "balance_total", label: "Balance total" },
  { key: "allocation", label: "Allocated" },
];

/**
 * The capital block (hi-fi): every row stays. A row with a `key` reads that metric of the dataset's `capital_statements`, one line
 * per economic partition (the populated fixture lane publishes initial_funds, added_funds, returned_capital, current_budget);
 * where no partition publishes it the row says Not published with its id.
 */
const CAPITAL_ROWS: readonly { label: string; ids: string; key?: string }[] = [
  { label: "Initial funds", ids: "FE-017", key: "initial_funds" },
  { label: "Added funds", ids: "FE-017", key: "added_funds" },
  { label: "Returned", ids: "FE-017", key: "returned_capital" },
  { label: "NAV", ids: "FE-013" },
  { label: "Budget", ids: "FE-017", key: "current_budget" },
];

/**
 * The NAV cell: the latest point of the fund's published NAV series, exactly as sent, with when it is from and the
 * methodology. No point is `No points in this window`; a series that is not published (or a read that has not answered) keeps
 * the request ids; any other typed reason is printed with its code. Never a derived or defaulted number.
 */
function SeriesCell({ label, read, window, gapIds, observed = null, signed = false, flash }: { label: string; read: SeriesReadState; window: string; gapIds: string; observed?: ObservedCellView | null; cumulative?: boolean; signed?: boolean; flash?: TileFlash }) {
  const series = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
  const entry = series?.series[0];
  if (series === null || entry === undefined || (entry.state === "UNAVAILABLE" && entry.reasonCode === "SERIES_SOURCE_NOT_PUBLISHED")) {
    // Not published by the qualified source: the Observed read (when the build offers it and it answered) fills the cell, labelled. Else today's wording.
    if (observed !== null) return <ObservedCell label={label} view={observed} signed={signed} flash={flash} />;
    return <Cell label={label}><Gap ids={gapIds} /></Cell>;
  }
  if (entry.state === "UNAVAILABLE") {
    return <Cell label={label}><AbsentValue className="exec-ov-na" reason={`${UNAVAILABLE_SENTENCE[entry.reasonCode]} (${entry.reasonCode})`} /></Cell>;
  }
  if (!isDescribed(entry)) return null;
  const last = latestPoint(entry);
  if (last === null) return <Cell label={label} note={<span title={`Methodology ${entry.methodologyRef}, window ${window}`}>Window {window}</span>}><AbsentValue className="exec-ov-na" reason="No points in this window" /></Cell>;
  const tone = signed ? signTone(last.exact) : undefined;
  const shown = withPlus(seriesValueText(entry, last.exact), tone);
  const accent: CellAccent | undefined = signed ? tone : label === "NAV" ? "nav" : undefined;
  return (
    <Cell label={label} accent={accent} flash={flash} note={<span title={`Latest published point, ${formatInstant(last.tsMs)} · methodology ${entry.methodologyRef} · window ${window}`}>As of {formatInstant(last.tsMs)}</span>}>
      <span className="exec-ov-num" data-tone={tone} title={last.exact}><FigureUnit text={shown} /></span>
    </Cell>
  );
}

/** A figure with its unit as a small suffix; the figure never breaks across lines (QA2 R1-04). A text without a trailing unit word is printed whole. */
function FigureUnit({ text }: { text: string }) {
  const match = /^(.*\S) ([A-Z][A-Z0-9]{1,5})$/.exec(text);
  if (match === null) return <span className="exec-ov-fig">{text}</span>;
  return <><span className="exec-ov-fig" data-long={match[1].length > 9 ? "true" : undefined}>{match[1]}</span><span className="exec-ov-unit">{" "}{match[2]}</span></>;
}

/** The Capital panel's NAV row: the same latest published NAV point as the NAV tile, or the same gap. Nothing is computed. */
function CapitalNav({ read, observed = null }: { read: SeriesReadState; observed?: ObservedCellView | null }) {
  const series = read.phase === "ready" ? read.value : read.phase === "loading" || read.phase === "error" ? read.last : null;
  const entry = series?.series[0];
  if (entry === undefined || entry.state === "UNAVAILABLE" || !isDescribed(entry)) {
    if (observed !== null && (entry === undefined || (entry.state === "UNAVAILABLE" && entry.reasonCode === "SERIES_SOURCE_NOT_PUBLISHED"))) {
      return <ObservedLines view={observed} />;
    }
    return <Gap ids="FE-013" />;
  }
  const last = latestPoint(entry);
  if (last === null) return <span className="exec-ov-na">No points in this window</span>;
  return <span className="exec-ov-num" title={last.exact}>{seriesValueText(entry, last.exact)}</span>;
}

/**
 * A count sentence ("at least 1", "3 of 214") with ONE figure size: the number is the KPI figure, the words around it are captions
 * (QA1 OV-01: a prose phrase was the largest thing in the strip). The text stays whole, so a reader hears the same sentence.
 */
function KpiCount({ text }: { text: string }) {
  const match = /^(\D*?)(\d[\d,.]*)(.*)$/.exec(text);
  if (match === null) return <span className="exec-ov-kpi-words">{text}</span>;
  const [, before, number, after] = match;
  return (
    <span className="exec-ov-kpi-count">
      {before ? <span className="exec-ov-kpi-words">{before}</span> : null}
      <span className="exec-ov-kpi">{number}</span>
      {after ? <span className="exec-ov-kpi-words">{after}</span> : null}
    </span>
  );
}

function Cell({ label, children, note, accent, flash }: { label: string; children: ReactNode; note?: ReactNode; accent?: CellAccent; flash?: TileFlash }) {
  return (
    <div className="exec-blk-kpi" data-accent={accent} data-flash={flash}>
      <dt className="exec-blk-kpi-label">{label}</dt>
      <dd className="exec-blk-kpi-body">
        <span className="exec-blk-kpi-value">{children}</span>
        {note ? <span className="exec-blk-kpi-note">{note}</span> : null}
      </dd>
    </div>
  );
}

/** `signed` is for a P&L column only: allocation and exposure are sizes, and a green size reads as a gain. */
function MoneyCell({ value, signed = false }: { value: CurrencyFact["allocation"]; signed?: boolean }) {
  if (value === null) return <AbsentValue className="exec-ov-na" />;
  return <span className="exec-ov-num" data-tone={signed && value.tone !== "neutral" ? value.tone : undefined}><ExactNumber value={value.full} kind="money" /></span>;
}

const ENV_WORD: Readonly<Record<string, string>> = { live: "Real-funded", paper: "Paper", sandbox: "Sandbox" };

function opStatusFlag(sourceStatus: string, verificationResult: string): { kind: FlagKind; label: string } {
  if (verificationResult === "FAILED" || sourceStatus === "FAILED") return { kind: "incident", label: "Failed" };
  if (sourceStatus === "BLOCKED" || verificationResult === "DENIED") return { kind: "rejected", label: humanize(sourceStatus) };
  if (sourceStatus === "UNCERTAIN" || verificationResult === "UNCERTAIN" || sourceStatus === "EXPIRED" || verificationResult === "EXPIRED") {
    return { kind: "stale", label: humanize(sourceStatus) };
  }
  if (sourceStatus === "RUNNING" || sourceStatus === "PENDING" || verificationResult === "PENDING") {
    return { kind: "pending", label: humanize(sourceStatus) };
  }
  if (sourceStatus === "SUCCEEDED" && verificationResult === "SUCCEEDED") return { kind: "ok", label: "Verified" };
  return { kind: "neutral", label: humanize(sourceStatus) };
}

function gateReviewPath(gate: string, approvalId: string): string {
  const enc = encodeURIComponent(approvalId);
  switch (gate) {
    case "R1": return `/governance/approvals/${enc}/r1`;
    case "R2": return `/governance/approvals/${enc}/r2`;
    case "PAPER_EXIT": return `/governance/exit-reviews/${enc}`;
    case "LIVE_GATE": return `/governance/approvals/${enc}/live`;
    default: return `/governance/approvals?sel=${enc}`;
  }
}

function compactSubject(id: string): string {
  if (id.startsWith("alpha@v1@")) return id.slice("alpha@v1@".length);
  if (!isOpaqueId(id)) return id;
  if (id.length <= 22) return id;
  return `${id.slice(0, 12)}…${id.slice(-6)}`;
}

/** The three kinds of line the hi-fi digest lists. The frame is drawn; no line is, because no baseline is published (FE-024). */
const DIGEST_KINDS = ["Approval", "Operation", "NAV"] as const;

/** `HH:MMZ` of an ISO instant the server published; the full instant is in the title elsewhere. */
function formatClock(iso: string): string {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? "time not readable" : `${new Date(at).toISOString().slice(11, 16)}Z`;
}

const STATE_FLAG: Record<string, { kind: FlagKind; label: string }> = {
  busy: { kind: "attention", label: "Busy" },
  quiet: { kind: "ok", label: "Quiet" },
  degraded: { kind: "partial", label: "Degraded" },
  unknown: { kind: "unknown", label: "State not stated" },
};

function freshnessFlag(state: string | null): { kind: FlagKind; label: string } {
  switch ((state ?? "").toUpperCase()) {
    case "OK": return { kind: "ok", label: "Fresh" };
    case "AGING": return { kind: "pending", label: "Aging" };
    case "STALE": return { kind: "stale", label: "Stale" };
    case "PAUSED": return { kind: "paused", label: "Paused" };
    default: return { kind: "unknown", label: "Freshness not stated" };
  }
}

/** The one thing to do about a read that was refused: see what the session may open (D9). */
function deniedActions(status: string, accessHref: string | undefined, to: (href: string) => string): ReactNode {
  return status === "denied" && accessHref ? <Link className="exec-ov-link" to={to(accessHref)}>See what you can access</Link> : undefined;
}

function fmtSignedMoney(exact: string | null | undefined, ccy: string): { text: string | null; tone?: "positive" | "negative"; num: number | null } {
  if (exact === null || exact === undefined || exact === "") return { text: null, num: null };
  const n = Number(exact);
  if (!Number.isFinite(n)) return { text: null, num: null };
  const base = seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, exact);
  const tone = signTone(n);
  return { text: withPlus(base, tone), tone, num: n };
}

function sharePercent(value: number, totalPositive: number): number | null {
  if (totalPositive <= 0 || !Number.isFinite(value) || value <= 0) return null;
  return Math.max(0, Math.min(100, (value / totalPositive) * 100));
}

function ContributorAllocCell({ exact, ccy, sharePct }: { exact: string | null | undefined; ccy: string; sharePct: number | null }) {
  return (
    <td className="exec-ov-contrib-num">
      {exact ? <span>{seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, exact)}</span> : <AbsentValue reason="Not published" />}
      {sharePct !== null ? (
        <>
          <span className="exec-ov-sub exec-ov-contrib-id">{sharePct.toFixed(1)}% share</span>
          <span className="exec-ov-bar-track" aria-hidden="true">
            <span className="exec-ov-bar" style={{ width: `${sharePct.toFixed(1)}%` }} />
          </span>
        </>
      ) : null}
    </td>
  );
}

function ContributorPnlCell({ exact, ccy, maxAbs }: { exact: string | null | undefined; ccy: string; maxAbs: number }) {
  const pnl = fmtSignedMoney(exact, ccy);
  const barPct = maxAbs > 0 && pnl.num !== null ? Math.min(100, Math.round((Math.abs(pnl.num) / maxAbs) * 100)) : 0;
  return (
    <td className="exec-ov-contrib-num" data-tone={pnl.tone}>
      {pnl.text !== null ? <span title={exact ?? undefined}>{pnl.text}</span> : <AbsentValue reason="Not published" />}
      {maxAbs > 0 && pnl.num !== null ? (
        <span className="exec-ov-bar-track" aria-hidden="true">
          <span className="exec-ov-bar" data-neg={pnl.num < 0 ? "true" : undefined} style={{ width: `${barPct}%` }} />
        </span>
      ) : null}
    </td>
  );
}

function groupAndRank<T>(
  items: readonly T[],
  currencyOf: (item: T) => string,
  allocOf: (item: T) => number,
  pnlOf: (item: T) => number,
) {
  const byCcy = new Map<string, T[]>();
  for (const item of items) {
    const ccy = currencyOf(item);
    byCcy.set(ccy, [...(byCcy.get(ccy) ?? []), item]);
  }
  return [...byCcy.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ccy, list]) => {
      const sorted = [...list].sort((a, b) => Math.abs(allocOf(b)) - Math.abs(allocOf(a)));
      const totalAlloc = sorted.reduce((acc, item) => {
        const v = allocOf(item);
        return acc + (Number.isFinite(v) && v > 0 ? v : 0);
      }, 0);
      const maxAbsPnl = sorted.reduce((acc, item) => {
        const v = pnlOf(item);
        return Number.isFinite(v) ? Math.max(acc, Math.abs(v)) : acc;
      }, 0);
      return { ccy, sorted, totalAlloc, maxAbsPnl };
    });
}

function ObservedOverviewContributors({
  portfolios,
  tab,
  linkOf,
}: {
  portfolios: readonly ObservedPortfolioItem[];
  tab: "portfolios" | "alphas";
  linkOf: (href: string) => string;
}) {
  if (tab === "portfolios") {
    const groups = groupAndRank(
      portfolios,
      (p) => p.baseCurrency || p.capitalFlow.currency || "USDT",
      (p) => Number(p.allocatedTotal ?? 0),
      (p) => Number(p.netPnl ?? 0),
    );
    return (
      <div className="exec-ov-contrib-wrap" data-testid="observed-contributors-portfolios">
        <table className="exec-ov-contrib" aria-label="Observed contributors by portfolio">
          <thead>
            <tr>
              <th scope="col">Portfolio</th>
              <th scope="col">Basis</th>
              <th scope="col" className="exec-ov-contrib-num">Allocated / Share</th>
              <th scope="col" className="exec-ov-contrib-num">Net PnL</th>
              <th scope="col" className="exec-ov-contrib-num">Return</th>
              <th scope="col" className="exec-ov-contrib-num">Score</th>
            </tr>
          </thead>
          <tbody>
            {groups.flatMap(({ ccy, sorted, totalAlloc, maxAbsPnl }) =>
              sorted.map((p) => {
                const retNum = p.returnFraction !== null && p.returnFraction !== "" ? Number(p.returnFraction) : NaN;
                const retTone = Number.isFinite(retNum) ? signTone(retNum) : undefined;
                const retText = Number.isFinite(retNum) ? `${retNum > 0 ? "+" : ""}${(retNum * 100).toFixed(2)}%` : null;
                return (
                  <tr key={p.portfolioId}>
                    <th scope="row">
                      <Link className="exec-ov-link" to={linkOf(`/deployments/portfolios/${encodeURIComponent(p.portfolioId)}`)}>
                        {p.name}
                      </Link>
                      {!isOpaqueId(p.portfolioId) && p.portfolioId !== p.name ? (
                        <span className="exec-ov-sub exec-ov-contrib-id">{p.portfolioId}</span>
                      ) : null}
                    </th>
                    <td className="exec-ov-contrib-part">{ccy} · {p.environments.map((e) => ENV_WORD[e] ?? humanize(e)).join("/")}</td>
                    <ContributorAllocCell exact={p.allocatedTotal} ccy={ccy} sharePct={sharePercent(Number(p.allocatedTotal ?? 0), totalAlloc)} />
                    <ContributorPnlCell exact={p.netPnl} ccy={ccy} maxAbs={maxAbsPnl} />
                    <td className="exec-ov-contrib-num" data-tone={retTone}>{retText ?? <AbsentValue reason="Not published" />}</td>
                    <td className="exec-ov-contrib-num">
                      {p.observedScore ? `${p.observedScore.score} · ${humanize(p.observedScore.band)}` : humanize(p.state)}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    );
  }

  const alphaEntries = portfolios.flatMap((p) => {
    const ccy = p.baseCurrency || p.capitalFlow.currency || "USDT";
    return (p.capitalFlow.alphas ?? [])
      .filter((a) => !a.isArchived)
      .map((a) => ({ alpha: a, portfolio: p, ccy }));
  });
  if (alphaEntries.length === 0) {
    return <p className="exec-ov-na">No active alpha allocations reported in this environment.</p>;
  }
  const groups = groupAndRank(
    alphaEntries,
    (item) => item.ccy,
    (item) => Number(item.alpha.allocation ?? 0),
    (item) => Number(item.alpha.netPnl ?? 0),
  );
  return (
    <div className="exec-ov-contrib-wrap" data-testid="observed-contributors-alphas">
      <table className="exec-ov-contrib" aria-label="Observed contributors by alpha">
        <thead>
          <tr>
            <th scope="col">Alpha</th>
            <th scope="col">Portfolio · Basis</th>
            <th scope="col" className="exec-ov-contrib-num">Allocated / Share</th>
            <th scope="col" className="exec-ov-contrib-num">Net PnL</th>
            <th scope="col" className="exec-ov-contrib-num">State</th>
          </tr>
        </thead>
        <tbody>
          {groups.flatMap(({ ccy, sorted, totalAlloc, maxAbsPnl }) =>
            sorted.map(({ alpha, portfolio }) => (
              <tr key={`${portfolio.portfolioId}:${alpha.deploymentId}`}>
                <th scope="row">
                  <Link className="exec-ov-link" to={linkOf(`/deployments/alphas/${encodeURIComponent(alpha.alphaId)}`)}>
                    {alpha.label || alpha.alphaId}
                  </Link>
                  {!isOpaqueId(alpha.alphaId) && alpha.alphaId !== alpha.label ? (
                    <span className="exec-ov-sub exec-ov-contrib-id">{alpha.alphaId}</span>
                  ) : null}
                </th>
                <td className="exec-ov-contrib-part">{portfolio.name} · {ccy}</td>
                <ContributorAllocCell exact={alpha.allocation} ccy={ccy} sharePct={sharePercent(Number(alpha.allocation ?? 0), totalAlloc)} />
                <ContributorPnlCell exact={alpha.netPnl} ccy={ccy} maxAbs={maxAbsPnl} />
                <td className="exec-ov-contrib-num">{alpha.stale ? "Stale" : "Active"}{alpha.venue ? ` · ${alpha.venue}` : ""}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

export default function OverviewScreen({ api, workspaceId, sseFactory, accessHref, observed }: OverviewScreenProps) {
  const [params] = useSearchParams();
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Every read is asked and scoped by the server; a refusal is shown with its own typed reason (no pre-narrowing from the session's capabilities, RK-1).
  const reads = useOverviewReads(api, workspaceId, sseFactory, autoRefresh);
  // FE-013: the fund's NAV series for the URL's environment and window, through the port.
  const url = useExecUrlState();
  const [seriesNonce, setSeriesNonce] = useState(0);
  const liveNonce = seriesNonce + reads.pollTick;
  const navQuery = useMemo<ManagerSeriesQuery>(
    () => ({ environment: url.value.env, metric: "NAV", window: url.value.window, subjects: [{ subjectType: "FUND" }], ...(workspaceId ? { workspaceId } : {}) }),
    [url.value.env, url.value.window, workspaceId],
  );
  const nav = useManagerSeries(api, true, navQuery, seriesNonce, reads.pollTick);
  // Core Observed (build-time key `observed`, OFF by default): one fund-level read, a labelled FALLBACK for the cells the qualified read does not publish.
  const observedOn = observed ?? isV2Screen("observed");
  const observedEnv = (OBSERVED_ENVIRONMENTS as readonly string[]).includes(url.value.env) ? (url.value.env as ObservedOverviewEnvironment) : null;
  const observedRead = useObservedOverview(api, observedOn, observedEnv, liveNonce);
  const observedBody = observedRead.phase === "ready" ? observedRead.value : observedRead.phase === "loading" ? observedRead.last : null;
  const observedSeriesRead = useObservedOverviewSeries(api, observedOn, url.value.env, url.value.window, liveNonce);
  const observedPortfoliosRead = useObservedPortfolios(api, observedOn, url.value.env, url.value.window, liveNonce);
  const obsByCcy = useMemo(
    () => aggregateObservedCapital(observedPortfoliosRead.value?.portfolios),
    [observedPortfoliosRead],
  );
  const obsEntries = useMemo(() => [...obsByCcy.entries()].sort(([a], [b]) => a.localeCompare(b)), [obsByCcy]);
  const obsSeriesPart = observedSeriesRead.value?.partitions[0] ?? null;
  const obsChartAvailable = obsSeriesPart !== null && obsSeriesPart.points.length >= 2;
  // Net PnL and Return are enabled only when S7 series or Core Observed series is available.
  const navBody = nav.phase === "ready" ? nav.value : nav.phase === "loading" || nav.phase === "error" ? nav.last : null;
  const serves = navBody !== null && navBody.seriesSource.state === "PUBLISHED";
  const chartServes = serves || obsChartAvailable;
  // Net PnL is the hi-fi default once the series is served; the chart then draws the same read the Net PnL tile asks for.
  const [measure, setMeasure] = useState<FundMeasure | null>(null);
  const metric: FundMeasure = chartServes ? (measure ?? "NET_PNL") : "NAV";
  // The Net PnL and Return tiles ask the same port for the same fund once the NAV read says the series is served; a typed refusal keeps its ids.
  const pnlQuery = useMemo<ManagerSeriesQuery>(() => ({ ...navQuery, metric: "NET_PNL" }), [navQuery]);
  const returnQuery = useMemo<ManagerSeriesQuery>(() => ({ ...navQuery, metric: "RETURN" }), [navQuery]);
  const pnlRead = useManagerSeries(api, serves, pnlQuery, seriesNonce, reads.pollTick);
  const returnRead = useManagerSeries(api, serves, returnQuery, seriesNonce, reads.pollTick);
  // The drawdown strip: the same fund, window and environment, metric DRAWDOWN (WP-K), asked once the port serves the fund.
  const drawdownQuery = useMemo<ManagerSeriesQuery>(() => ({ ...navQuery, metric: "DRAWDOWN" }), [navQuery]);
  const drawdownRead = useManagerSeries(api, serves, drawdownQuery, seriesNonce, reads.pollTick);
  const measureRead = metric === "NAV" ? nav : metric === "NET_PNL" ? pnlRead : returnRead;
  // The fund's Manager dataset for the same environment and window: capital statements per economic partition (and Net PnL where a
  // partition publishes it). A refusal or a missing surface leaves every cell on its own `Not published`.
  const fundQuery = useMemo<ManagerDatasetQuery>(
    () => ({ surface: "FUND", environment: url.value.env, window: url.value.window, ...(workspaceId ? { workspaceId } : {}) }),
    [url.value.env, url.value.window, workspaceId],
  );
  const fundRead = useManagerDataset(api, servesDataset(api), fundQuery, liveNonce);
  const fund = fundRead.phase === "ready" ? fundRead.value : fundRead.phase === "loading" || fundRead.phase === "error" ? fundRead.last : null;
  const statements = fund?.capitalStatements ?? [];
  const netPnlList = figureSource(fund, "net_pnl");
  const returnList = figureSource(fund, "return_30d_pct");
  const drawdownList = figureSource(fund, "max_drawdown_pct");
  const financialQuestionKey = `${url.value.env}|${url.value.window}|${workspaceId ?? ""}`;
  const financialStillLoading =
    (nav.phase === "loading" && navBody === null)
    || (servesDataset(api) && fundRead.phase === "loading" && fund === null)
    || (observedOn && observedEnv !== null && (
      (observedRead.phase === "loading" && observedBody === null)
      || (observedSeriesRead.phase === "loading" && observedSeriesRead.value === null)
      || (observedPortfoliosRead.phase === "loading" && observedPortfoliosRead.value === null)
    ));
  const settledFinancialRef = useRef<string | null>(null);
  if (settledFinancialRef.current !== financialQuestionKey && !financialStillLoading) {
    settledFinancialRef.current = financialQuestionKey;
  }
  const financialInitialLoading = settledFinancialRef.current !== financialQuestionKey && financialStillLoading;
  const navFlash = useTileFlash(
    financialInitialLoading ? null : (seriesLatestNumeric(nav) ?? observedNumeric(observedCell(observedBody, "NAV"))),
    liveNonce,
    autoRefresh,
  );
  const pnlFlash = useTileFlash(
    financialInitialLoading ? null : (numericSignature(partitionMetricExact(netPnlList, "net_pnl")) ?? seriesLatestNumeric(pnlRead) ?? observedNumeric(observedCell(observedBody, "NET_PNL"))),
    liveNonce,
    autoRefresh,
  );
  const retFlash = useTileFlash(
    financialInitialLoading ? null : (numericSignature(partitionMetricExact(returnList, "return_30d_pct")) ?? numericSignature(obsSeriesPart?.summary.returnFraction) ?? seriesLatestNumeric(returnRead) ?? observedNumeric(observedCell(observedBody, "RETURN"))),
    liveNonce,
    autoRefresh,
  );
  const ddFlash = useTileFlash(
    financialInitialLoading ? null : (numericSignature(partitionMetricExact(drawdownList, "max_drawdown_pct")) ?? observedNumeric(observedCell(observedBody, "DRAWDOWN")) ?? numericSignature(obsSeriesPart?.summary.maxDrawdownFraction)),
    liveNonce,
    autoRefresh,
  );
  // Contributors: the same fund, environment and window, grouped by alpha by the server. Asked once the fund read has said it
  // offers `alpha_id`; limit 1 because only `groups` (the whole filtered query) is read, never the page of rows.
  // Package 5: a bounded group page (never the 1 MiB budget raised, never a silent cut); the cursors are the opaque ones of the answer on screen and
  // are dropped the moment the workspace, environment, window, grouping, filter, sort or limit changes (the question key below).
  const [contribBy, setContribBy] = useState<ContributorsField>(CONTRIBUTORS_GROUP_FIELD);
  const [obsContribTab, setObsContribTab] = useState<"portfolios" | "alphas">("portfolios");
  const pageKey = JSON.stringify([workspaceId ?? null, url.value.env, url.value.window, contribBy, CONTRIBUTORS_GROUP_LIMIT]);
  const [groupCursor, setGroupCursor] = useState<{ key: string; direction: "after" | "before"; cursor: string } | null>(null);
  // A cursor never outlives its question: leaving it (and coming back) starts at the first page.
  useEffect(() => { setGroupCursor(null); }, [pageKey]);
  const activeCursor = groupCursor !== null && groupCursor.key === pageKey ? groupCursor : null;
  const pagedAsk = { groupLimit: CONTRIBUTORS_GROUP_LIMIT, ...(activeCursor === null ? {} : activeCursor.direction === "after" ? { groupAfter: activeCursor.cursor } : { groupBefore: activeCursor.cursor }) };
  const contributorsQuery = useMemo<ManagerDatasetQuery>(() => ({ ...fundQuery, groupBy: [CONTRIBUTORS_GROUP_FIELD], limit: 1, ...pagedAsk }), [fundQuery, activeCursor?.direction, activeCursor?.cursor]); // eslint-disable-line react-hooks/exhaustive-deps
  const contributorsRead = useManagerDataset(api, servesDataset(api) && fund !== null && alphaGroupOffered(fund) === true, contributorsQuery, liveNonce);
  // The hi-fi's second tab: the same read grouped by portfolio, asked only once the fund says it offers `portfolio_id` and the tab is open.
  const portfolioOffered = fund !== null && alphaGroupOffered(fund, CONTRIBUTORS_PORTFOLIO_FIELD) === true;
  const portfolioQuery = useMemo<ManagerDatasetQuery>(() => ({ ...fundQuery, groupBy: [CONTRIBUTORS_PORTFOLIO_FIELD], limit: 1, ...pagedAsk }), [fundQuery, activeCursor?.direction, activeCursor?.cursor]); // eslint-disable-line react-hooks/exhaustive-deps
  const portfolioRead = useManagerDataset(api, servesDataset(api) && portfolioOffered && contribBy === CONTRIBUTORS_PORTFOLIO_FIELD, portfolioQuery, liveNonce);
  const contributors = contribBy === CONTRIBUTORS_PORTFOLIO_FIELD && portfolioOffered
    ? contributorsView({ served: servesDataset(api), fundRead, fund, grouped: portfolioRead, field: CONTRIBUTORS_PORTFOLIO_FIELD })
    : contributorsView({ served: servesDataset(api), fundRead, fund, grouped: contributorsRead });
  const shownGroups = contribBy === CONTRIBUTORS_PORTFOLIO_FIELD && portfolioOffered ? portfolioRead : contributorsRead;
  const shownDataset = shownGroups.phase === "ready" ? shownGroups.value : null;
  const contributorsPager = shownDataset?.groupPage === undefined || shownDataset === null ? undefined : {
    hasPrevious: shownDataset.groupPage.previousCursor !== null,
    hasNext: shownDataset.groupPage.nextCursor !== null,
    busy: shownGroups.phase !== "ready",
    onPrevious: () => { const c = shownDataset.groupPage?.previousCursor; if (c) setGroupCursor({ key: pageKey, direction: "before", cursor: c }); },
    onNext: () => { const c = shownDataset.groupPage?.nextCursor; if (c) setGroupCursor({ key: pageKey, direction: "after", cursor: c }); },
  };
  const refresh = () => { setGroupCursor(null); reads.reload(); setSeriesNonce((n) => n + 1); };
  // The visit digest: one read on open and on Refresh (the same nonce), never polled; it is written only by its own button.
  const visit = useVisitDigest(api, workspaceId, liveNonce);

  const { snapshot } = reads;
  const fleet = reads.fleet.phase === "ready" ? reads.fleet.value : null;
  const facts = useMemo(() => currencyFacts(fleet?.summary ?? null), [fleet]);
  const stages = useMemo(() => stageCounts(fleet?.summary ?? null), [fleet]);
  const triage = useMemo(() => triageRows(snapshot?.needsYou ?? null, formatInstant, reads.composition.phase === "ready" ? reads.composition.value.readAt : null), [snapshot, reads.composition]);
  const gate = streamGate(snapshot);
  const live = reads.stream.live;

  /* ── page-level states ─────────────────────────────────────────────── */
  const heading = "Overview";
  if (reads.composition.phase === "loading") {
    return (
      <div className="exec-ov-v2" data-screen="overview-v2">
        <OverviewDeskGreeting environment={url.value.env} autoRefresh={autoRefresh} />
        <h1 className="exec-ov-title">{heading}</h1>
        <PanelSkeleton label="Loading the overview" />
      </div>
    );
  }
  if (reads.composition.phase === "error") {
    return (
      <div className="exec-ov-v2" data-screen="overview-v2">
        <OverviewDeskGreeting environment={url.value.env} autoRefresh={autoRefresh} />
        <h1 className="exec-ov-title">{heading}</h1>
        <PanelState
          status={reads.composition.status}
          reason={reads.composition.reason}
          actions={<>{deniedActions(reads.composition.status, accessHref, (href) => withContext(href, params))}<button type="button" className="exec-ov-btn" onClick={reads.reload}>Try again</button></>}
        />
      </div>
    );
  }
  if (reads.snapshotUnreadable) {
    return (
      <div className="exec-ov-v2" data-screen="overview-v2">
        <OverviewDeskGreeting environment={url.value.env} autoRefresh={autoRefresh} />
        <h1 className="exec-ov-title">{heading}</h1>
        <PanelState status="unavailable" reason="The command-center snapshot could not be read." actions={<button type="button" className="exec-ov-btn" onClick={reads.reload}>Try again</button>} />
      </div>
    );
  }

  const composition = reads.composition.phase === "ready" ? reads.composition.value : null;
  const stale = reads.composition.phase === "ready" ? reads.composition.stale : null;
  const needs = snapshot?.needsYou ?? null;
  const mode = modeOf(needs, snapshot?.mode ?? null);
  const incidents = openIncidents(needs);
  const attention = needsAttention(needs);
  const flag = STATE_FLAG[mode]!;
  const streamNote = live === null
    ? (gate.allowed ? `${reads.stream.reason} Not connected; values are as read.` : "No live stream is published for this profile. Values are as read; Refresh re-reads them.")
    : null;
  const fresh = freshnessFlag(needs?.freshness ?? null);
  const operations = reads.operations.phase === "ready" ? reads.operations.value : null;
  const unacknowledged = operations !== null && operations !== "unsupported" ? operations.page.filteredCount : null;
  const { deployments: cells, issues } = fleetCellGroups(snapshot?.fleet ?? null);
  const today = groupedTodayRows(snapshot?.today ?? null);
  const ctx = (href: string) => withContext(canonicalHref(href) ?? href, params);
  // A href the server published is data, not ours: anything that is not an app path (absolute URL, scheme,
  // protocol-relative, control characters) is dropped and its row renders as plain text, never as a link.
  const serverTo = (href: string): string | null => {
    const target = canonicalHref(href) ?? href;
    return isInternalPath(target) ? withContext(target, params) : null;
  };
  const NOT_AN_APP_LINK = "The link published for this item is not a path inside this app, so it is not offered";

  const currencyColumns: readonly CardsColumn<CurrencyFact>[] = [
    { key: "ccy", label: "Currency", render: (r) => r.currency },
    { key: "allocation", label: "Allocation", numeric: true, render: (r) => <MoneyCell value={r.allocation} /> },
    { key: "exposure", label: "Exposure", numeric: true, render: (r) => <MoneyCell value={r.exposure} /> },
    { key: "pnl", label: "Open-position PnL, net", numeric: true, render: (r) => <MoneyCell value={r.netPositionPnl} signed /> },
  ];

  const needsPanel = (
    <SectionPanel title="Needs attention" aside={needs ? `${needs.counts.limit !== null && needs.items.length >= needs.counts.limit ? `top ${needs.counts.limit}, ` : ""}${attention.text ?? "not counted"}` : undefined} flush>
    {needs === null || needs.state === "unavailable" ? (
      <PanelState status="unavailable" reason={needs?.state === "unavailable" ? "The triage sources did not answer." : "The snapshot carries no triage panel."} />
    ) : mode === "quiet" || (triage.length === 0 && needs.state === "empty") ? (
      <div className="exec-ov-quiet">
        <p className="exec-ov-what-title">Nothing needs you.</p>
        <p className="exec-ov-sub">Quiet as of {snapshot?.readAt ? formatInstant(snapshot.readAt) : "a time the server did not publish"}</p>
      </div>
    ) : (
      <>
        {needs.state === "partial" || needs.state === "stale" ? <p className="exec-ov-banner" role="status"><Flag kind={needs.state === "stale" ? "stale" : "partial"} label={needs.state === "stale" ? "Stale" : "Partial"} size="sm" /> <span>The list may be missing items</span><GapWhy name="Why the list may be missing items" rows={["Some triage sources did not answer"]} next={null} /></p> : null}
        <ol className="exec-ov-items" aria-label="Ranked triage list">
          {triage.map((r) => (
            <li key={r.id} className="exec-ov-item" data-sla={r.slaVisual ?? undefined}>
              <div className="exec-ov-item-t">
                <span className="exec-ov-item-what">
                  <span className="exec-ov-item-rank" title={r.rank === null ? "Not ranked" : `Rank ${r.rank}`}>{r.rank === null ? "Not ranked" : r.rank}</span>
                  {r.kind ? <Flag kind={KIND_FLAG[r.kind].kind} label={KIND_FLAG[r.kind].label} size="sm" /> : <Flag kind="unknown" label="Kind not stated" size="sm" />}
                  <span className="exec-ov-what-title">{r.title}</span>
                </span>
                {r.href ? (serverTo(r.href) !== null ? <Link className="exec-ov-link" to={serverTo(r.href)!} title={r.actionLabel}>{r.actionLabel}</Link> : <NaWhy className="exec-ov-na" text="No link published" reason={NOT_AN_APP_LINK} />) : <NaWhy className="exec-ov-na" text="No link published" reason="The owning screen for this item was not published" />}
              </div>
              {r.summary ? <div className="exec-ov-sub">{r.summary}</div> : null}
              <div className="exec-ov-sub exec-ov-item-sla" title={r.sla}>{r.slaShort}</div>
              <span className="exec-ov-sla-stripe" data-sla={r.slaVisual ?? "none"} aria-hidden="true" />
            </li>
          ))}
        </ol>
        {needs.counts.truncated !== false ? <p className="exec-ov-note"><Link className="exec-ov-link" to={ctx("/execution/operations")} title={`${attention.text ?? "More"} in total; the rest are ranked behind these`}>All in Operations</Link></p> : null}
      </>
    )}
  </SectionPanel>
  );

  return (
    <div className="exec-ov-v2" data-screen="overview-v2" data-live-pulse={autoRefresh ? "true" : "false"}>
      <OverviewDeskGreeting environment={url.value.env} autoRefresh={autoRefresh} />
      <header className="exec-ov-head">
        <div>
          <h1 className="exec-ov-title">{heading}</h1>
          <p className="exec-ov-scope" data-testid="overview-scope">
            Environment and window apply to fund series and chart; lists are current.{" "}
            <GapWhy
              name="Scope & basis"
              rows={[
                "Scope: every portfolio you may see.",
                "Basis: each currency on its own, never converted or summed.",
                "NAV is the fund series the server publishes for one currency, not a sum of the Portfolios rows.",
              ]}
              next={null}
            />
          </p>
        </div>
        <div className="exec-ov-chips">
          <Flag kind={flag.kind} label={mode === "busy" ? `Busy, ${needs?.items.length ?? 0} ranked` : flag.label} size="sm" />
          <Flag kind={fresh.kind} label={fresh.kind === "ok" && composition?.readAt ? `${fresh.label} · ${formatClock(composition.readAt)}` : fresh.label} size="sm" />
          <span className="exec-ov-meta" data-pulse={autoRefresh && liveNonce > 0 ? String(liveNonce % 2) : undefined} title={streamNote ?? undefined}>{composition?.readAt ? `Read ${formatInstant(composition.readAt)}` : "Read time not published"}{streamNote ? " · Not live" : ""}</span>
          <button type="button" className="exec-ov-btn exec-ov-livebtn" aria-pressed={autoRefresh} onClick={() => setAutoRefresh((v) => !v)} title="Automatically re-read live projections every 15 seconds"><span className="exec-ov-beacon" data-live={autoRefresh ? "true" : "false"} aria-hidden="true" />{autoRefresh ? "Auto 15 s: On" : "Auto 15 s: Paused"}</button>
          <button type="button" className="exec-ov-btn" onClick={refresh}>Refresh</button>
        </div>
      </header>

      {!financialInitialLoading && !serves && statements.length === 0 && observedBody === null && obsEntries.length === 0 && fundRead.phase !== "loading" && nav.phase !== "loading" && observedRead.phase !== "loading" && observedPortfoliosRead.phase !== "loading" && observedSeriesRead.phase !== "loading" ? (() => {
        const activeBooks = (["paper", "sandbox", "live"] as const)
          .filter((envKey) => envKey !== url.value.env && (fleet?.summary?.stageCounts[envKey.toUpperCase()] ?? 0) > 0)
          .map((envKey) => ({ env: envKey, label: ENV_WORD[envKey] ?? envKey, count: fleet!.summary!.stageCounts[envKey.toUpperCase()] ?? 0 }));
        if (activeBooks.length === 0) return null;
        return (
          <div className="exec-ov-banner" role="status" data-testid="overview-book-notice">
            <Flag kind="neutral" label={ENV_WORD[url.value.env] ?? url.value.env} size="sm" />
            <span>No published manager data for {ENV_WORD[url.value.env] ?? url.value.env}. Active books: {activeBooks.map((b) => `${b.label} (${b.count})`).join(", ")}.</span>
            {activeBooks.map((b) => (
              <button key={b.env} type="button" className="exec-ov-btn" onClick={() => url.set({ env: b.env })}>Switch to {b.label}</button>
            ))}
          </div>
        );
      })() : null}

      {live !== null ? (
        <p className="exec-ov-stream" role="status" data-stream={live.phase} data-tone={streamSentence(live).tone}>
          {streamSentence(live).text}
        </p>
      ) : null}

      {stale ? <div className="exec-ov-banner" role="status"><Flag kind="stale" label="Stale" size="sm" /><span>Showing the last good read</span><GapWhy name="Why the read is stale" rows={[`The last refresh failed (${stale}).`]} next={null} /></div> : null}
      {!financialInitialLoading && (observedBody !== null || (composition && composition.sourceHealth.profiles.some((p) => (p.state ?? "").toUpperCase() !== "AVAILABLE"))) ? (() => {
        const partialProfiles = composition?.sourceHealth.profiles.filter((p) => (p.state ?? "").toUpperCase() !== "AVAILABLE").map((p) => `${p.profile || "Profile"}: ${humanize(p.state ?? "partial")}`) ?? [];
        const obsFigurePartial = observedBody?.figures.some((f) => f.availability === "PARTIAL" || f.quality.completeness !== "COMPLETE" || f.quality.freshness === "STALE") ?? false;
        const obsStale = observedBody?.quality.freshness === "STALE" || (observedBody?.figures.some((f) => f.quality.freshness === "STALE") ?? false);
        const obsPartial = observedBody?.quality.completeness !== "COMPLETE" ? observedBody?.quality.reasons ?? [] : [];
        const hasPartial = partialProfiles.length > 0 || obsPartial.length > 0 || obsFigurePartial;
        const asOf = observedBody?.as_of.snapshot_source_as_of_ms ?? observedSeriesRead.value?.asOfMs ?? null;
        return (
          <div className="exec-ov-trust-strip" role="status" data-testid="overview-trust-strip">
            {observedBody !== null ? <Flag kind="neutral" label={OBSERVED_LABEL} size="sm" /> : null}
            {hasPartial ? <Flag kind="partial" label="Partial" size="sm" /> : null}
            {obsStale ? <Flag kind="stale" label="Stale" size="sm" /> : null}
            <span>
              {ENV_WORD[url.value.env] ?? url.value.env}
              {asOf !== null ? ` · As of ${formatInstant(asOf)}` : ""}
              {observedBody?.environment === "paper" ? ` · ${PAPER_TEST_DATA}` : ""}
            </span>
            <GapWhy
              name="Data provenance & caveats"
              rows={[
                ...(observedBody ? [OBSERVED_TITLE, PNL_NOT_ADJUSTED, ...(observedBody.environment === "paper" ? [NAV_NOT_NETTED] : [])] : []),
                ...partialProfiles,
                ...obsPartial,
              ]}
              next={null}
            />
          </div>
        );
      })() : null}
      {snapshot && snapshot.warnings.length > 0 ? (
        <ul className="exec-ov-warnings" role="status">
          {snapshot.warnings.map((w) => <li key={w.code}><b>{w.code}</b> {w.message}</li>)}
        </ul>
      ) : null}

      {financialInitialLoading ? (
        <div className="exec-blk-kpis exec-ov-kpis" style={{ "--exec-kpi-n": 5, minHeight: 82 } as CSSProperties}>
          <PanelSkeleton label="Loading fund figures" />
        </div>
      ) : (() => {
        const navPublished = (() => {
          const s = nav.phase === "ready" ? nav.value : nav.phase === "loading" || nav.phase === "error" ? nav.last : null;
          const e = s?.series[0];
          return e !== undefined && e.state !== "UNAVAILABLE" && isDescribed(e) && latestPoint(e) !== null;
        })();
        const hasActiveObsNav = !navPublished && obsEntries.some(([, v]) => v.hasNav);
        const hasActiveObsPnl = netPnlList === null && obsEntries.some(([, v]) => v.hasRealized || v.hasUnrealized);
        const kpiCols = hasActiveObsPnl ? 6 : 5;
        const obsRealizedItems = obsEntries.filter(([, v]) => v.hasRealized);
        const obsUnrealizedItems = obsEntries.filter(([, v]) => v.hasUnrealized);
        const obsNavItems = obsEntries.filter(([, v]) => v.hasNav);
        const realizedTopTone = obsRealizedItems.length > 0 ? signTone(obsRealizedItems[0]![1].realized) : undefined;
        const unrealizedTopTone = obsUnrealizedItems.length > 0 ? signTone(obsUnrealizedItems[0]![1].unrealized) : undefined;
        const incidentText = incidents.value === null ? "\u2014" : incidents.atLeast ? (incidents.value === 0 ? "None seen" : `at least ${incidents.value}`) : String(incidents.value);
        const combinedAccent: CellAccent | undefined =
          (incidents.value !== null && incidents.value > 0)
            ? "alert"
            : (needs !== null && needs.items.length > 0) || (unacknowledged !== null && unacknowledged > 0)
              ? "warn"
              : attention.text !== null || incidents.value === 0
                ? "ok"
                : undefined;
        const noEnvSnapshots =
          observedBody !== null
          && observedSeriesRead.phase === "ready"
          && observedPortfoliosRead.phase === "ready"
          && !navPublished
          && !hasActiveObsNav
          && !obsChartAvailable;
        return (
      <>
      {noEnvSnapshots ? (
        <div className="exec-ov-banner" role="status" data-testid="overview-empty-env-note">
          <Flag kind="neutral" label={ENV_WORD[url.value.env] ?? url.value.env} size="sm" />
          <span>
            No equity snapshots or funded accounts are published in {ENV_WORD[url.value.env] ?? url.value.env}
            {observedBody?.projection.profile_id ? ` (${observedBody.projection.profile_id})` : ""} yet — KPIs and performance charts stay blank until Edge publishes snapshots.
          </span>
          {url.value.env !== "paper" ? (
            <button type="button" className="exec-ov-btn" onClick={() => url.set({ env: "paper" }, { replace: true })}>
              Switch Context to Paper
            </button>
          ) : null}
        </div>
      ) : null}
      <dl className="exec-blk-kpis exec-ov-kpis" aria-label="Fund figures" style={{ "--exec-kpi-n": kpiCols } as CSSProperties}>
        {hasActiveObsNav ? (
          <Cell
            label="NAV"
            accent="nav"
            flash={navFlash}
            note={<span title="Active book mark-to-market equity (net external flows + lifetime net PnL)">Active book · live MTM</span>}
          >
            {obsNavItems.map(([ccy, v]) => (
              <span key={ccy} style={{ display: "block" }}>
                <span className="exec-ov-num" title={`${v.nav} ${ccy} · Active portfolios MTM NAV`}>
                  <FigureUnit text={seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.nav))} />
                </span>
              </span>
            ))}
          </Cell>
        ) : (
          <SeriesCell label="NAV" read={nav} window={url.value.window} gapIds={FE_MONEY} observed={observedCell(observedBody, "NAV")} flash={navFlash} />
        )}
        {netPnlList !== null ? (
          <Cell label="Net PnL" accent={partitionMetricTone(netPnlList, "net_pnl")} flash={pnlFlash} note={<span title={`Fund dataset, window ${url.value.window}`}>Window {url.value.window}</span>}><PartitionFigures list={netPnlList} metricKey="net_pnl" signed unit="caption" /></Cell>
        ) : hasActiveObsPnl ? (
          <>
            <Cell
              label="Realized PnL"
              accent={realizedTopTone}
              flash={pnlFlash}
              note={(() => {
                const withSplit = obsEntries.filter(([, v]) => v.hasArchivedRealized);
                if (withSplit.length > 0) {
                  const [c, v] = withSplit[0]!;
                  const activePart = v.hasActiveRealized ? v.activeRealized : v.realized - v.archivedRealized;
                  return (
                    <span title={`Lifetime realized = Active (${activePart.toFixed(2)}) + Archived (${v.archivedRealized.toFixed(2)}) = ${v.realized.toFixed(2)} ${c}`}>
                      Active {withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: c }, String(activePart)), signTone(activePart))} · Arch. {withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: c }, String(v.archivedRealized)), signTone(v.archivedRealized))}
                    </span>
                  );
                }
                return <span title="Cumulative lifetime realized PnL net of fees and funding">Lifetime cumulative · net of fees</span>;
              })()}
            >
              {obsRealizedItems.map(([ccy, v]) => {
                const t = signTone(v.realized);
                return (
                  <span key={ccy} style={{ display: "block" }}>
                    <span className="exec-ov-num" data-tone={t} title={`Lifetime realized ${v.realized} ${ccy}`}>
                      <FigureUnit text={withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.realized)), t)} />
                    </span>
                  </span>
                );
              })}
            </Cell>
            <Cell
              label="Unrealized PnL"
              accent={unrealizedTopTone}
              note={(() => {
                const netItem = obsEntries.find(([, v]) => v.hasNetPnl);
                if (netItem) {
                  const [c, v] = netItem;
                  return (
                    <span title={`Realized + Unrealized = Lifetime Net PnL (${v.netPnl.toFixed(2)} ${c})`}>
                      Net PnL {withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: c }, String(v.netPnl)), signTone(v.netPnl))}
                    </span>
                  );
                }
                return <span title="Live open positions mark-to-market unrealized PnL">Open positions · MTM</span>;
              })()}
            >
              {obsUnrealizedItems.map(([ccy, v]) => {
                const t = signTone(v.unrealized);
                return (
                  <span key={ccy} style={{ display: "block" }}>
                    <span className="exec-ov-num" data-tone={t} title={`Open unrealized ${v.unrealized} ${ccy}`}>
                      <FigureUnit text={withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.unrealized)), t)} />
                    </span>
                  </span>
                );
              })}
            </Cell>
          </>
        ) : (
          <SeriesCell label="Net PnL" read={pnlRead} window={url.value.window} gapIds="FE-005, FE-025" observed={observedCell(observedBody, "NET_PNL")} signed flash={pnlFlash} />
        )}
        {returnList !== null ? (
          <Cell label="Return" accent={partitionMetricTone(returnList, "return_30d_pct")} flash={retFlash} note={<span title={`Fund dataset, window ${url.value.window}`}>Window {url.value.window}</span>}><PartitionFigures list={returnList} metricKey="return_30d_pct" signed unit="caption" /></Cell>
        ) : obsSeriesPart?.summary.returnFraction != null && observedCell(observedBody, "RETURN")?.lines.every((l) => l.kind === "absent") !== false ? (() => {
          const retTone = signTone(obsSeriesPart.summary.returnFraction);
          return (
            <Cell label="Return" accent={retTone} flash={retFlash} note={<span title="Flow-adjusted TWR across observed equity snapshots">{obsSeriesPart.summary.windowDays}D · Flow-adjusted</span>}>
              <span className="exec-ov-num" data-tone={retTone} title={`Exact: ${obsSeriesPart.summary.returnFraction}`}>
                <FigureUnit text={withPlus(seriesValueText({ unit: "RATIO", ratioScale: "FRACTION", currency: null }, obsSeriesPart.summary.returnFraction), retTone)} />
              </span>
            </Cell>
          );
        })() : (
          <SeriesCell label="Return" read={returnRead} window={url.value.window} gapIds="FE-006, FE-025" observed={observedCell(observedBody, "RETURN")} signed flash={retFlash} />
        )}
        {drawdownList !== null ? (
          <Cell label="Drawdown" accent={partitionMetricTone(drawdownList, "max_drawdown_pct")} flash={ddFlash} note={<span title={`Fund dataset, window ${url.value.window}`}>Dataset max, window {url.value.window} (the chart draws its own series)</span>}><PartitionFigures list={drawdownList} metricKey="max_drawdown_pct" signed unit="caption" /></Cell>
        ) : observedCell(observedBody, "DRAWDOWN")?.lines.some((l) => l.kind === "value") ? (
          <ObservedCell label="Drawdown" view={observedCell(observedBody, "DRAWDOWN") as ObservedCellView} signed flash={ddFlash} />
        ) : obsSeriesPart?.summary.maxDrawdownFraction != null ? (() => {
          const ddTone = signTone(obsSeriesPart.summary.maxDrawdownFraction);
          return (
            <Cell label="Drawdown" accent={ddTone} flash={ddFlash} note={<span title="Peak-to-trough on observed equity index">{obsSeriesPart.summary.windowDays}D · Peak-to-trough</span>}>
              <span className="exec-ov-num" data-tone={ddTone} title={`Exact: ${obsSeriesPart.summary.maxDrawdownFraction}`}>
                <FigureUnit text={seriesValueText({ unit: "RATIO", ratioScale: "FRACTION", currency: null }, obsSeriesPart.summary.maxDrawdownFraction)} />
              </span>
            </Cell>
          );
        })() : observedCell(observedBody, "DRAWDOWN") !== null ? (
          <ObservedCell label="Drawdown" view={observedCell(observedBody, "DRAWDOWN") as ObservedCellView} signed flash={ddFlash} />
        ) : (
          <Cell label="Drawdown"><Gap ids="FE-013, FE-025" /></Cell>
        )}
        <Cell
          label="Incidents & Attention"
          accent={combinedAccent}
          note={
            <>
              <span>Open incidents: <b className="exec-ov-num" data-testid="ov-incidents-count">{incidentText}</b></span>
              {" · "}
              {reads.operations.phase === "loading" ? "Awaiting acknowledgement: reading" : unacknowledged === null ? <>Awaiting acknowledgement: <AbsentValue className="exec-ov-na" /></> : <>Awaiting acknowledgement: <b className="exec-ov-num">{unacknowledged}</b></>}
              {" · "}
              <Link className="exec-ov-link" to={ctx("/execution/operations")} title="Incidents and operations queue">Operations</Link>
            </>
          }
        >
          {attention.text === null ? <AbsentValue className="exec-ov-na" /> : <KpiCount text={attention.text} />}
        </Cell>
      </dl>
      </>
        );
      })()}

      <div className="exec-ov-grid2 exec-ov-top">
        <SectionPanel title="Performance" lead={<MeasureSeg serves={chartServes} selected={metric} onSelect={setMeasure} />} aside={<span className="exec-ov-markers">{!serves && obsChartAvailable ? `${obsSeriesPart.summary.windowDays}D observed · ${obsSeriesPart.currency}` : <>Capital markers: <AbsentValue gap={FE_CAPITAL_EVENTS} reason={[gapTitle(FE_CAPITAL_EVENTS, null, "NO_FUND_CAPITAL_EVENTS"), "No fund-level capital event list is published, so no added or returned marker is drawn. The ledger is per portfolio."].join(" \u00b7 ")} /></>}</span>}>
          {financialInitialLoading ? (
            <div style={{ minHeight: 340 }}>
              <PanelSkeleton label="Loading performance series" />
            </div>
          ) : !serves && obsChartAvailable ? (() => {
            const pts: SeriesPoint[] = obsSeriesPart.points.map((pt) => ({
              t: pt.tsMs as UtcEpochMs,
              v: metric === "NAV" ? pt.nav : metric === "NET_PNL" ? pt.netPnl : (shiftDecimalTwo(pt.returnFraction) ?? pt.returnFraction),
            }));
            const ddPts: SeriesPoint[] = obsSeriesPart.points.map((pt) => ({
              t: pt.tsMs as UtcEpochMs,
              v: shiftDecimalTwo(pt.drawdownFraction) ?? pt.drawdownFraction,
            }));
            const ddInput: DrawdownInput = { kind: "series", points: ddPts };
            const label = metric === "NAV" ? "Fund NAV" : `Fund ${metric === "NET_PNL" ? "Net PnL" : "Return"}`;
            return (
              <ChartTools label={label} columns={[{ key: metric, label, points: pts, currency: obsSeriesPart.currency }]}>
                <EquityPanel
                  label={label}
                  seriesName={label}
                  points={pts}
                  unit={metric === "RETURN" ? "pct" : "money"}
                  currency={metric === "RETURN" ? undefined : obsSeriesPart.currency}
                  signed={metric !== "NAV"}
                  state={{ kind: "ready" }}
                  domain={domainOfSeries(pts) ?? undefined}
                  drawdown={ddInput}
                  height={340}
                  readAsOf={observedSeriesRead.value?.asOfMs}
                />
              </ChartTools>
            );
          })() : (
            <ManagerSeriesPanel
              label={metric === "NAV" ? "Fund performance" : `Fund ${metric === "NET_PNL" ? "Net PnL" : "Return"}`}
              read={measureRead}
              gapCopy={notPublishedText(FE_MONEY)}
              tools
              height={340}
              drawdown={drawdownInputOf(drawdownRead)}
            />
          )}
        </SectionPanel>
        <SectionPanel title="Capital" aside={ENV_WORD[url.value.env] ?? url.value.env}>
          {financialInitialLoading ? (
            <div style={{ minHeight: 220 }}>
              <PanelSkeleton label="Loading capital statement" />
            </div>
          ) : (() => {
            const renderObsCapital = (
              flagKey: "hasInitial" | "hasAdded" | "hasReturned" | "hasNetExternal" | "hasNav" | "hasRealized" | "hasUnrealized" | "hasNetPnl" | "hasBudget" | "hasBalance" | "hasCashLocked" | "hasAllocated" | "hasRecalling" | "hasHeadroom",
              sumKey: "initial" | "added" | "returned" | "netExternal" | "nav" | "realized" | "unrealized" | "netPnl" | "budget" | "balance" | "cashLocked" | "allocated" | "recalling" | "headroom",
              opts?: { signed?: boolean; eventKind?: ObservedCapitalFlowEvent["kind"]; extraHint?: (b: ObsCapitalBucket, ccy: string) => string | null },
            ) => {
              const items = obsEntries.filter(([, v]) => v[flagKey]);
              if (items.length === 0) return null;
              return (
                <div className="exec-ov-lines">
                  {items.map(([ccy, v]) => {
                    const val = v[sumKey];
                    const tone = opts?.signed ? signTone(val) : undefined;
                    const formatted = withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(val)), tone);
                    const ev = opts?.eventKind ? flowEventMeta(v.events, opts.eventKind) : { short: null, title: null };
                    const extra = opts?.extraHint ? opts.extraHint(v, ccy) : null;
                    const titleParts = [`${val} ${ccy}`, ev.title, extra].filter(Boolean);
                    return (
                      <span key={ccy} className="exec-ov-cap-cell">
                        <span className="exec-ov-num" data-tone={tone} title={titleParts.join(" · ")}>
                          <FigureUnit text={formatted} />
                        </span>
                        {ev.short || extra ? (
                          <span className="exec-ov-cap-sub" title={titleParts.join(" · ")}>{ev.short ?? extra}</span>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              );
            };
            const obsRowForKey = (key: string | undefined) => {
              switch (key) {
                case "initial_funds": return renderObsCapital("hasInitial", "initial", { eventKind: "INITIAL" });
                case "added_funds": return renderObsCapital("hasAdded", "added", { eventKind: "ADDED" });
                case "returned_capital": return renderObsCapital("hasReturned", "returned", {
                  eventKind: "RETURNED",
                  extraHint: (b, ccy) => b.hasReturnedPrincipal && b.hasReturnedRealized
                    ? `Princ. ${seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(b.returnedPrincipal))} · Realized ${withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(b.returnedRealized)), signTone(b.returnedRealized))}`
                    : null,
                });
                case "net_external_flows": return renderObsCapital("hasNetExternal", "netExternal", { extraHint: () => "Initial + Added - Returned" });
                case "realized_pnl": return renderObsCapital("hasRealized", "realized", {
                  signed: true,
                  extraHint: (b, ccy) => {
                    if (!b.hasArchivedRealized) return null;
                    const activePart = b.hasActiveRealized ? b.activeRealized : b.realized - b.archivedRealized;
                    return `Active ${withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(activePart)), signTone(activePart))} · Arch. ${withPlus(seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(b.archivedRealized)), signTone(b.archivedRealized))}`;
                  },
                });
                case "unrealized_pnl": return renderObsCapital("hasUnrealized", "unrealized", { signed: true });
                case "net_pnl": return renderObsCapital("hasNetPnl", "netPnl", {
                  signed: true,
                  extraHint: () => "Realized + Unrealized",
                });
                case "current_budget": {
                  const partialUncapped = obsEntries.filter(([, v]) => v.uncappedPortfolioCount > 0);
                  if (partialUncapped.length > 0) {
                    return (
                      <div className="exec-ov-lines">
                        {obsEntries.map(([ccy, v]) => {
                          if (v.uncappedPortfolioCount === 0 && v.hasBudget) {
                            const formatted = seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.budget));
                            return (
                              <span key={ccy} className="exec-ov-cap-cell">
                                <span className="exec-ov-num" title={`${v.budget} ${ccy}`}><FigureUnit text={formatted} /></span>
                              </span>
                            );
                          }
                          const partialCapHint = v.hasBudget && v.budget > 0
                            ? `Partial cap ${seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.budget))} · ${v.uncappedPortfolioCount} uncapped`
                            : `${v.uncappedPortfolioCount} uncapped`;
                          const tip = `Uncapped portfolios: ${v.uncappedPortfolioNames.join(", ")}`;
                          return (
                            <span key={ccy} className="exec-ov-cap-cell">
                              <span className="exec-ov-na" title={tip}>Unbounded</span>
                              <span className="exec-ov-cap-sub" title={tip}>{partialCapHint}</span>
                            </span>
                          );
                        })}
                      </div>
                    );
                  }
                  return renderObsCapital("hasBudget", "budget");
                }
                case "balance_total": return renderObsCapital("hasBalance", "balance", {
                  extraHint: (b, ccy) => b.hasArchivedResidual ? `Active only · Arch. ${seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(b.archivedResidual))}` : null,
                });
                case "cash_locked": return renderObsCapital("hasCashLocked", "cashLocked", {
                  extraHint: (b, ccy) => b.hasBalanceFree ? `Free ${seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(b.balanceFree))}` : null,
                });
                case "allocation": return renderObsCapital("hasAllocated", "allocated");
                case "recalling": return renderObsCapital("hasRecalling", "recalling");
                case "headroom": {
                  if (obsEntries.some(([, v]) => v.uncappedPortfolioCount > 0)) {
                    return null;
                  }
                  return renderObsCapital("hasHeadroom", "headroom");
                }
                default: return null;
              }
            };
            const hasObsActive = obsEntries.length > 0;
            const obsNavNode = hasObsActive ? renderObsCapital("hasNav", "nav") : null;
            const navPublishedS7 = (() => {
              const s = nav.phase === "ready" ? nav.value : nav.phase === "loading" || nav.phase === "error" ? nav.last : null;
              const e = s?.series[0];
              return e !== undefined && e.state !== "UNAVAILABLE" && isDescribed(e) && latestPoint(e) !== null;
            })();
            const extraObservedRows: readonly { key: string; label: string }[] = hasObsActive
              ? [
                  { key: "net_external_flows", label: "Net external flows" },
                  { key: "realized_pnl", label: "Realized PnL" },
                  { key: "unrealized_pnl", label: "Unrealized PnL" },
                  { key: "net_pnl", label: "Net PnL" },
                  { key: "cash_locked", label: "Cash locked" },
                  { key: "recalling", label: "Recalling" },
                  { key: "headroom", label: "Headroom" },
                ]
              : [];
            return (
              <>
                <table className="exec-ov-cap" aria-label="Capital">
                  <tbody>
                    {CAPITAL_ROWS.map((row) => {
                      const obsNode = row.label === "NAV" || publishes(statements, row.key ?? "") ? null : obsRowForKey(row.key);
                      const showUnboundedBudget = row.key === "current_budget" && !publishes(statements, "current_budget") && obsNode === null && hasObsActive;
                      return (
                        <tr key={row.label}>
                          <th scope="row">{row.label}</th>
                          <td>
                            {row.label === "NAV" ? (
                              navPublishedS7 ? <CapitalNav read={nav} observed={observedCell(observedBody, "NAV")} />
                                : obsNavNode !== null ? obsNavNode
                                  : <CapitalNav read={nav} observed={observedCell(observedBody, "NAV")} />
                            ) : row.key !== undefined && publishes(statements, row.key) ? (
                              <PartitionFigures list={statements} metricKey={row.key} />
                            ) : obsNode !== null ? (
                              obsNode
                            ) : showUnboundedBudget ? (
                              <span className="exec-ov-na" title="Portfolio allocations do not specify a hard max_capital cap">Unbounded</span>
                            ) : (
                              <Gap ids={row.ids} />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {STATEMENT_ROWS.map((row) => {
                      if (publishes(statements, row.key)) {
                        return (
                          <tr key={row.key}>
                            <th scope="row">{row.label}</th>
                            <td><PartitionFigures list={statements} metricKey={row.key} /></td>
                          </tr>
                        );
                      }
                      const obsNode = obsRowForKey(row.key);
                      if (obsNode === null) return null;
                      return (
                        <tr key={`obs-${row.key}`}>
                          <th scope="row">{row.label}</th>
                          <td>{obsNode}</td>
                        </tr>
                      );
                    })}
                    {extraObservedRows.map((row) => {
                      if (publishes(statements, row.key)) return null;
                      const obsNode = obsRowForKey(row.key);
                      if (row.key === "headroom" && obsNode === null) {
                        return (
                          <tr key={`obs-${row.key}`}>
                            <th scope="row">{row.label}</th>
                            <td><span className="exec-ov-na" title="No max_capital budget cap set">Unbounded</span></td>
                          </tr>
                        );
                      }
                      if (obsNode === null) return null;
                      return (
                        <tr key={`obs-${row.key}`} data-total={row.key === "net_external_flows" || row.key === "net_pnl" ? "true" : undefined}>
                          <th scope="row">{row.label}</th>
                          <td>{obsNode}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <BudgetBar list={statements} />
                {!publishes(statements, "current_budget") && obsEntries.some(([, v]) => v.hasBudget && v.uncappedPortfolioCount === 0 && v.hasAllocated && v.budget > 0) ? (
                  <div className="exec-ov-cap-meters" aria-label="Observed capital utilization">
                    {obsEntries.filter(([, v]) => v.hasBudget && v.uncappedPortfolioCount === 0 && v.hasAllocated && v.budget > 0).map(([ccy, v]) => {
                      const meterUsed = v.allocated;
                      const pct = Math.max(0, Math.min(100, Math.round((meterUsed / v.budget) * 1000) / 10));
                      const allocText = seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(meterUsed));
                      const budgetText = seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.budget));
                      return (
                        <div key={`cap-meter-${ccy}`} className="exec-ov-cap-meter">
                          <div className="exec-ov-cap-meter-head">
                            <span>Allocated of budget ({ccy})</span>
                            <span className="exec-ov-cap-meter-pct">{pct.toFixed(1)}%</span>
                          </div>
                          <div className="exec-ov-cap-meter-track" role="meter" aria-label={`Allocated of budget (${ccy})`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${allocText} of ${budgetText}`}>
                            <span className="exec-ov-cap-meter-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="exec-ov-cap-meter-sub">{allocText} of {budgetText}</div>
                        </div>
                      );
                    })}
                  </div>
                ) : !publishes(statements, "current_budget") && obsEntries.some(([, v]) => (!v.hasBudget || v.uncappedPortfolioCount > 0) && v.hasAllocated && v.hasNetExternal && v.netExternal > 0) ? (
                  <div className="exec-ov-cap-meters" aria-label="Observed allocation ratio">
                    {obsEntries.filter(([, v]) => (!v.hasBudget || v.uncappedPortfolioCount > 0) && v.hasAllocated && v.hasNetExternal && v.netExternal > 0).map(([ccy, v]) => {
                      const meterUsed = v.allocated;
                      const pct = Math.max(0, Math.min(100, Math.round((meterUsed / v.netExternal) * 1000) / 10));
                      const allocText = seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(meterUsed));
                      const fundedText = seriesValueText({ unit: "MONEY", ratioScale: null, currency: ccy }, String(v.netExternal));
                      return (
                        <div key={`cap-funded-${ccy}`} className="exec-ov-cap-meter">
                          <div className="exec-ov-cap-meter-head">
                            <span>Allocated vs Net funded ({ccy})</span>
                            <span className="exec-ov-cap-meter-pct">{pct.toFixed(1)}%</span>
                          </div>
                          <div className="exec-ov-cap-meter-track" role="meter" aria-label={`Allocated vs Net funded (${ccy})`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${allocText} of ${fundedText}`}>
                            <span className="exec-ov-cap-meter-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="exec-ov-cap-meter-sub">{allocText} allocated of {fundedText} net funded · no budget cap</div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </>
            );
          })()}
        </SectionPanel>
      </div>

      <div className="exec-ov-grid3">
        {needsPanel}
        {visit.ui.phase === "ready" ? (
          <SectionPanel title="Since your last visit" aside={visit.ui.digest.state === "NO_BASELINE" ? "First visit" : visit.ui.digest.state === "EMPTY" ? "Nothing changed" : `${visit.ui.digest.unseenCount} to look at`}>
            <VisitDigestPanel ui={visit.ui} onMark={visit.markSeen} to={serverTo} />
          </SectionPanel>
        ) : (
          <SectionPanel title="Since your last visit" aside="No baseline">
            <p className="exec-ov-na"><Gap ids={FE_DIGEST} /></p>
            <ul className="exec-ov-digest" aria-label="What the digest will list">
              {DIGEST_KINDS.map((kind) => (
                <li key={kind}><Flag kind="neutral" label={kind} size="sm" /><span className="exec-ov-digest-line" /></li>
              ))}
            </ul>
            <p className="exec-ov-note" data-digest-absence="NO_COMPARISON_BASELINE">
              No comparison baseline is published yet.
              <GapWhy
                name="Why there is no comparison baseline"
                rows={[
                  gapTitle(FE_DIGEST, null, "NO_COMPARISON_BASELINE"),
                  "It needs a persisted, user-scoped baseline (what this user last saw) and the current source facts to compare it with.",
                  "Nothing is estimated from fixture dates or from this browser's clock.",
                ]}
              />
            </p>
          </SectionPanel>
        )}
        {(() => {
          const obsPortfolios = observedPortfoliosRead.value?.portfolios ?? [];
          const useObservedContributors = contributors.kind !== "ready" && obsPortfolios.length > 0;
          return (
            <SectionPanel
              title="Contributors"
              lead={portfolioOffered ? (
                <span className="exec-ov-seg" role="group" aria-label="Contributors grouping">
                  <button type="button" className="exec-ov-segbtn" aria-pressed={contribBy === CONTRIBUTORS_GROUP_FIELD ? "true" : "false"} onClick={() => setContribBy(CONTRIBUTORS_GROUP_FIELD)}>Amount</button>
                  <button type="button" className="exec-ov-segbtn" aria-pressed={contribBy === CONTRIBUTORS_PORTFOLIO_FIELD ? "true" : "false"} onClick={() => setContribBy(CONTRIBUTORS_PORTFOLIO_FIELD)}>Portfolios</button>
                </span>
              ) : useObservedContributors ? (
                <span className="exec-ov-seg" role="group" aria-label="Contributors grouping">
                  <button type="button" className="exec-ov-segbtn" aria-pressed={obsContribTab === "portfolios" ? "true" : "false"} onClick={() => setObsContribTab("portfolios")}>Portfolios</button>
                  <button type="button" className="exec-ov-segbtn" aria-pressed={obsContribTab === "alphas" ? "true" : "false"} onClick={() => setObsContribTab("alphas")}>Alphas</button>
                </span>
              ) : undefined}
              aside={contributors.kind === "ready" ? `Net PnL by ${contribBy === CONTRIBUTORS_PORTFOLIO_FIELD && portfolioOffered ? "portfolio" : "alpha"} · window ${url.value.window}` : useObservedContributors ? "Allocated share · Net PnL · Return · Score · Observed" : "Amount · Return · Score"}
            >
              {useObservedContributors ? (
                <ObservedOverviewContributors portfolios={obsPortfolios} tab={obsContribTab} linkOf={ctx} />
              ) : (
                <ContributorsBody view={contributors} pager={contributorsPager} linkOf={(field, id) => ctx(field === "portfolio_id" ? `/deployments/portfolios/${encodeURIComponent(id)}` : `/deployments/alphas/${encodeURIComponent(id)}`)} />
              )}
            </SectionPanel>
          );
        })()}
      </div>

      <SectionPanel title="Current by currency" aside="Fleet summary, current, not narrowed by the environment or window above" flush>
        {reads.fleet.phase === "loading" ? (
          <PanelSkeleton label="Loading the fleet register" />
        ) : reads.fleet.phase === "error" ? (
          <PanelState status={reads.fleet.status} reason={reads.fleet.reason} actions={deniedActions(reads.fleet.status, accessHref, ctx)} />
        ) : facts.length === 0 ? (
          <PanelState status="empty" reason={fleet?.summary ? "The fleet summary lists no currency." : "The fleet read carried no summary, so no allocation or exposure is shown."} />
        ) : (
          <CardsTable columns={currencyColumns} rows={facts} rowKey={(r) => r.currency} label="Current allocation and exposure by currency" />
        )}
      </SectionPanel>

      <div className="exec-ov-grid2">
        <SectionPanel title="Fleet by stage">
          {stages.length === 0 && cells.length === 0 && issues.length === 0 ? (
            <PanelState status={snapshot?.fleet?.state === "unavailable" ? "unavailable" : "empty"} reason="No stage counts are published." />
          ) : (
            <>
              {stages.length > 0 ? (
                <>
                  <p className="exec-ov-cells-cap" id="exec-ov-cap-alphas" title="Count of alphas, from the Fleet summary. An alpha in two stages is counted in each. Alphas and deployments are different units from different reads, so the rows are not expected to match.">Alphas by stage</p>
                  <ul className="exec-ov-cells" aria-labelledby="exec-ov-cap-alphas">
                    {stages.map((s) => <li key={s.stage}><span className="exec-ov-cell-label">{s.label}</span>{s.count === null ? <AbsentValue className="exec-ov-na" /> : <span className="exec-ov-kpi">{s.count}</span>}</li>)}
                  </ul>
                </>
              ) : null}
              {cells.length > 0 ? (
                <>
                  <p className="exec-ov-cells-cap" id="exec-ov-cap-deployments" title="Count of deployments, from the Command Centre snapshot. One alpha can have several deployments.">Deployments by state</p>
                  <ul className="exec-ov-cells" aria-labelledby="exec-ov-cap-deployments">
                    {cells.map((c) => (
                      <li key={c.label}>
                        <span className="exec-ov-cell-label">{c.label}</span>
                        {c.value === null ? <AbsentValue className="exec-ov-na" /> : c.href && serverTo(c.href) !== null ? <Link className="exec-ov-kpi exec-ov-link" to={serverTo(c.href)!}>{c.value}</Link> : <span className="exec-ov-kpi">{c.value}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {issues.length > 0 ? (
                <>
                  <p className="exec-ov-cells-cap" id="exec-ov-cap-issues" title="Issues, not deployments">Open issues</p>
                  <ul className="exec-ov-cells" aria-labelledby="exec-ov-cap-issues">
                    {issues.map((c) => (
                      <li key={c.label}>
                        <span className="exec-ov-cell-label">{c.label}</span>
                        {c.value === null ? <AbsentValue className="exec-ov-na" /> : c.href && serverTo(c.href) !== null ? <Link className="exec-ov-kpi exec-ov-link" to={serverTo(c.href)!}>{c.value}</Link> : <span className="exec-ov-kpi">{c.value}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {snapshot?.fleet ? <p className="exec-ov-note" title="Counts only; amounts live on the 360 screens">Deployments: {snapshot.fleet.totalDeployments === null ? "not counted" : `${snapshot.fleet.exactTotal ? "" : "~"}${snapshot.fleet.totalDeployments}`}</p> : null}
            </>
          )}
        </SectionPanel>
        <SectionPanel title="Today" aside={snapshot?.today && snapshot.today.state !== "ok" ? snapshot.today.state : undefined}>
          {today.length === 0 ? (
            <p className="exec-ov-na">{snapshot?.today ? "Nothing is scheduled for today." : "No schedule was published."}</p>
          ) : (
            <ul className="exec-ov-list">
              {today.map((item) => (
                <li key={item.id} title={item.label}>
                  <span className="exec-ov-sub">{item.kind ? humanize(item.kind) : <AbsentValue reason="The schedule published no kind for this item." />}</span>{" "}
                  {item.href && (item.kind === "CONDITION_EXPIRY" || serverTo(item.href) !== null) ? <Link className="exec-ov-link" to={item.kind === "CONDITION_EXPIRY" ? ctx("/governance/waivers") : serverTo(item.href)!} title={item.label}>{item.label}</Link> : item.label}
                  {item.count > 1 ? <span className="exec-ov-sub"> {"\u00d7"}{item.count}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </SectionPanel>
      </div>

      <div className="exec-ov-grid2 exec-ov-live-cols">
        <SectionPanel
          title="Recent operations & audit"
          aside={(() => {
            const q = reads.recentOperations.phase === "ready" && reads.recentOperations.value !== "unsupported" ? reads.recentOperations.value : null;
            const a = reads.audit.phase === "ready" && reads.audit.value !== "unsupported" ? reads.audit.value : null;
            const n = (q?.page.rows.length ?? 0) + (a?.items.length ?? 0);
            return q || a ? `${n} recent` : undefined;
          })()}
          flush
        >
          {(() => {
            const recentOps = reads.recentOperations.phase === "ready" && reads.recentOperations.value !== "unsupported" ? reads.recentOperations.value.page.rows : [];
            const auditItems = reads.audit.phase === "ready" && reads.audit.value !== "unsupported" ? reads.audit.value.items : [];
            const rows: { key: string; ms: number; flag: { kind: FlagKind; label: string }; title: string; rawTitle: string; sub: string; href: string }[] = [
              ...recentOps.map((op) => ({
                key: `op:${op.operationId}`,
                ms: op.updatedAt.ms,
                flag: opStatusFlag(op.sourceStatus, op.verificationResult),
                title: `${humanize(op.commandKey)} · ${compactSubject(op.targetId)}`,
                rawTitle: `${op.operationId} · ${op.targetType} ${op.targetId}`,
                sub: `${ENV_WORD[op.environment] ?? op.environment} · ${humanize(op.triageState)} · ${formatInstant(op.updatedAt.ms)}`,
                href: ctx(`/execution/operations?operation=${encodeURIComponent(op.operationId)}`),
              })),
              ...auditItems.map((entry) => ({
                key: `audit:${entry.auditId}`,
                ms: entry.atMs,
                flag: { kind: "neutral" as FlagKind, label: "Audit" },
                title: `${humanize(entry.action)} · ${compactSubject(entry.subject.id)}`,
                rawTitle: `${entry.auditId} · ${entry.subject.type} ${entry.subject.id}`,
                sub: `${entry.actor} · ${formatInstant(entry.atMs)}`,
                href: ctx("/execution/operations?tab=audit"),
              })),
            ].sort((a, b) => b.ms - a.ms).slice(0, 6);

            if (reads.recentOperations.phase === "loading" && reads.audit.phase === "loading") {
              return <PanelSkeleton label="Loading recent operations and audit" />;
            }
            if (rows.length === 0) {
              const denied = reads.recentOperations.phase === "error" && reads.recentOperations.status === "denied";
              return (
                <div className="exec-ov-quiet">
                  <p className="exec-ov-na">{denied ? "Operations log requires operator read access." : "No recent operations or audit events published in this snapshot."}</p>
                </div>
              );
            }
            return (
              <>
                <ol className="exec-ov-items" aria-label="Recent operations and audit">
                  {rows.map((item) => (
                    <li key={item.key} className="exec-ov-feed-item" title={item.rawTitle}>
                      <div className="exec-ov-item-t">
                        <span className="exec-ov-item-what">
                          <Flag kind={item.flag.kind} label={item.flag.label} size="sm" />
                          <span className="exec-ov-what-title">{item.title}</span>
                        </span>
                        <Link className="exec-ov-link" to={item.href}>Open</Link>
                      </div>
                      <div className="exec-ov-sub">{item.sub}</div>
                    </li>
                  ))}
                </ol>
                <p className="exec-ov-note"><Link className="exec-ov-link" to={ctx("/execution/operations")}>View Operations & audit</Link></p>
              </>
            );
          })()}
        </SectionPanel>

        <SectionPanel
          title="Approvals queue"
          aside={reads.approvals.phase === "ready" && reads.approvals.value !== "unsupported" && reads.approvals.value.counts !== null ? `${reads.approvals.value.counts.pending} pending` : undefined}
          flush
        >
          {(() => {
            if (reads.approvals.phase === "loading") return <PanelSkeleton label="Loading approvals queue" />;
            if (reads.approvals.phase === "error") {
              return (
                <div className="exec-ov-quiet">
                  <p className="exec-ov-na">{reads.approvals.status === "denied" ? "Approvals queue requires governance read access." : "Approvals queue is not available right now."}</p>
                </div>
              );
            }
            if (reads.approvals.value === "unsupported") {
              return <div className="exec-ov-quiet"><p className="exec-ov-na">Approvals feed is not enabled on this read.</p></div>;
            }
            const { page, decided } = reads.approvals.value;
            const pendingRows = page.rows.slice(0, 6);
            const decidedRows = (decided?.rows ?? []).slice(0, 4);
            if (pendingRows.length === 0 && decidedRows.length === 0) {
              return (
                <div className="exec-ov-quiet">
                  <p className="exec-ov-what-title">No pending approvals.</p>
                  <p className="exec-ov-sub"><Link className="exec-ov-link" to={ctx("/governance/approvals")}>Open Approvals history</Link></p>
                </div>
              );
            }
            return (
              <>
                <ol className="exec-ov-items" aria-label="Approvals queue">
                  {pendingRows.map((row) => (
                    <li key={row.id} className="exec-ov-feed-item" data-sla={row.sla.state}>
                      <div className="exec-ov-item-t">
                        <span className="exec-ov-item-what">
                          <Flag kind={row.sla.state === "OVERDUE" || row.sla.state === "EXPIRED" ? "incident" : row.inert ? "neutral" : "approval"} label={row.gate} size="sm" />
                          <span className="exec-ov-what-title">{row.subject}</span>
                        </span>
                        <Link className="exec-ov-link" to={ctx(gateReviewPath(row.gate, row.id))}>{row.needsYou ? "Review" : "Open"}</Link>
                      </div>
                      <div className="exec-ov-sub">
                        {row.target}
                        {row.blockerCount > 0 ? ` · ${row.blockerCount} ${row.blockerCount === 1 ? "blocker" : "blockers"}` : ""}
                        {row.quorumRequired !== null ? ` · Quorum ${row.quorumMet ?? 0}/${row.quorumRequired}` : ""}
                        {row.inert ? ` · ${humanize(row.inert)}` : ""}
                      </div>
                    </li>
                  ))}
                  {pendingRows.length === 0 && decidedRows.map((row) => (
                    <li key={row.id} className="exec-ov-feed-item">
                      <div className="exec-ov-item-t">
                        <span className="exec-ov-item-what">
                          <Flag kind={row.outcome === "DENIED" ? "rejected" : row.outcome === "CHANGES_REQUESTED" ? "attention" : "ok"} label={row.gate} size="sm" />
                          <span className="exec-ov-what-title">{row.subject}</span>
                        </span>
                        <Link className="exec-ov-link" to={ctx(gateReviewPath(row.gate, row.id))}>Open</Link>
                      </div>
                      <div className="exec-ov-sub">{humanize(row.outcome)} · {row.decidedBy} · {formatInstant(row.decidedAt)}</div>
                    </li>
                  ))}
                </ol>
                <p className="exec-ov-note"><Link className="exec-ov-link" to={ctx("/governance/approvals")}>All approvals</Link></p>
              </>
            );
          })()}
        </SectionPanel>
      </div>

      {composition ? (
        <SectionPanel title="Source health">
          {composition.sourceHealth.profiles.length === 0 ? (
            <p className="exec-ov-na">No profile published</p>
          ) : (
            <ul className="exec-ov-list" aria-label="Source health by profile">
              {composition.sourceHealth.profiles.map((p) => (
                <li key={p.profile}>
                  <Flag kind={(p.state ?? "").toUpperCase() === "AVAILABLE" ? "ok" : (p.state ?? "").toUpperCase() === "PARTIAL" ? "partial" : "unknown"} label={p.state ? humanize(p.state) : "State not stated"} size="sm" />{" "}
                  <span>{profileLabel(p.profile)}</span>{p.reasonCode ? <GapWhy name={`Reason code for ${profileLabel(p.profile)}`} rows={[p.reasonCode]} next={null} /> : null}
                </li>
              ))}
            </ul>
          )}
        </SectionPanel>
      ) : null}
    </div>
  );
}
