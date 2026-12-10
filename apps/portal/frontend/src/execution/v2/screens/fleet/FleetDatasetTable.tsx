/**
 * Fleet rows read from the Manager DATASET (guide M03 section 8.1), on the shared CardsTable.
 *
 * One row is an alpha version in a portfolio (in one environment, when the read is ALL). The columns are the guide's: Alpha / Version,
 * Owner / Portfolio (a badge with the deployments when there are several), Stage Presence, Alloc, PNL Amount, MDD, Winrate,
 * Equity 30D (a scalar the reader chooses, and a sparkline from the series port), Health / Source State, QBTS; the optional ones (Unrealized PNL,
 * Account balance, Owner, Source, Venue ...) live in the Columns menu. A money column is the row's `economic_partitions`, one cell per partition, never summed or merged across currencies or economic
 * domains (`PartitionFigures`). QBTS is read as published: value, band, evidence, provisional, policy; the client computes none of them.
 * Every absence is a statement: no owner is "Not available"; no single stage names why; days in stage is `Not published (FE-027)`, never a dash
 * and never 0. Sorting is the server's: a header is a sort control only for a field the dataset offers (money fields: with a basis pinned).
 */
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { CardsTable, type CardsColumn } from "../../cardsTable";
import { GapWhy, JourneySpine, NaWhy } from "../../blocks";
import { Spark } from "../../charts";
import { Flag } from "../../Flag";
import type { ManagerGroup, ManagerGroupField, ManagerRow, ManagerSortField } from "../../readers/managerDataset";
import type { ManagerMetricRead } from "../../readers/managerMetric";
import type { ObservedAlphaItem } from "../../readers/observedAnalytics";
import type { FlagKind } from "../../flagKinds";
import { MetricValue, metricTitle } from "../manager/MetricValue";
import { FE, healthView, humanize, type UnpublishedFact } from "./fleetModel";
import { ENVIRONMENT_LABEL, findGroup, groupEntries, groupLabel, inStageOf, lifecycleFlagOf, sourceFlagOf, stageViewOf, type GroupedEntry } from "./fleetDatasetModel";
import {
  DATASET_COLUMNS, equityScalarOf, fixedDecimals, isMoneyField, qbtsOf, qbtsRows, sortFieldOf, type EquityScalar, type SortKey,
} from "./fleetMetricsModel";
import { DOMAIN_LABEL, PartitionFigures, partitionTag } from "./PartitionFigures";
import { spineStage } from "./FleetTable";
import { sparkKey, type SparkEntry } from "./useFleetSparks";

import "../../css/fleet.css";
import "./partitionFigures.css";
import "./fleetMetrics.css";
import { formatInstant } from "../../boundary";
import { isOpaqueId } from "../../opaqueId";
import { findObservedAlpha } from "./FleetQuickBrief";

function StageCell({ row }: { row: ManagerRow }) {
  const view = stageViewOf(row);
  if (view.kind === "single") {
    // The six-node mini spine is drawn from the published current stage alone: no history is inferred (guide section 4, JourneySpine).
    const current = view.code === null ? null : spineStage(view.code);
    return (
      <span className="exec-fleet-stagecell">
        <span className="exec-fleet-stageline">
          <span className="exec-fleet-stage" data-stage={view.code ?? undefined}>{view.label}</span>
        </span>
        {current ? <JourneySpine variant="mini" current={current} label={`${row.name ?? row.alphaId} lifecycle`} /> : null}
      </span>
    );
  }
  if (view.kind === "unpublished") {
    return <NaWhy className="exec-fleet-np" text={view.label} reason={view.reason} />;
  }
  return (
    <span className="exec-fleet-stagecell">
      <span className="exec-fleet-stageline">
        <NaWhy className="exec-fleet-none" text={view.label} reason={view.reason} />
        {view.presence.length > 0 ? <span className="exec-fleet-also">in {view.presence.join(", ")}</span> : null}
      </span>
    </span>
  );
}

function InStageCell({ row }: { row: ManagerRow }) {
  const view = inStageOf(row, formatInstant);
  return view.published
    ? <span title={view.detail}>{view.text}</span>
    : <NaWhy className="exec-fleet-np" text={view.text} reason={view.detail} />;
}

/** The portfolio, and a badge with the deployments behind the row when there are several (guide 8.1: "badge + children"). */
function PortfolioCell({ row, owner }: { row: ManagerRow; owner: boolean }) {
  const n = row.children.length;
  const showOwnerLine = owner && (row.ownerUserId === null || !isOpaqueId(row.ownerUserId));
  return (
    <span className="exec-fleet-portfolio" title={row.ownerUserId ? `Portfolio ${row.portfolioId} · Owner ${row.ownerUserId}` : `Portfolio ${row.portfolioId}`}>
      <span className="exec-fleet-portfolio-line">
        <Link className="exec-fleet-trunc" title={row.ownerUserId ? `Portfolio ${row.portfolioId} · Owner ${row.ownerUserId}` : `Portfolio ${row.portfolioId}`} to={`/deployments/portfolios/${encodeURIComponent(row.portfolioId)}`} onClick={(event) => event.stopPropagation()}>{row.portfolioId}</Link>
        {n > 1 ? (
          <span className="exec-fleet-badge" title={`${n} deployments: ${row.children.map((child) => `${child.deploymentId} (${child.stage})`).join(", ")}`}>{n}</span>
        ) : null}
      </span>
      {showOwnerLine ? (
        row.ownerUserId === null
          ? <NaWhy className="exec-fleet-np" text="Owner not available" reason="The dataset row publishes no owner." />
          : <span className="exec-fleet-owner-line" title={`Owner ${row.ownerUserId}`}>{row.ownerUserId}</span>
      ) : null}
    </span>
  );
}

function lookupObservedAlpha(row: ManagerRow, map?: ReadonlyMap<string, ObservedAlphaItem> | null): ObservedAlphaItem | undefined {
  return findObservedAlpha(map, { alphaId: row.alphaId, name: row.name, portfolioId: row.portfolioId });
}

function obsMoneyNode(value: string | null | undefined, currency: string, signed = false, showCurrency = false): ReactNode {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const abs = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
  const prefix = n < 0 ? "-" : signed && n > 0 ? "+" : "";
  const tone = signed ? (n > 0 ? "positive" : n < 0 ? "negative" : undefined) : undefined;
  return (
    <span className="exec-fleet-part" title={`${prefix}${abs} ${currency} · Derived from observed execution data`}>
      <span className="exec-mgr-num" data-tone={tone} data-zero={n === 0 ? "true" : undefined}>
        {prefix}{abs}
        {showCurrency ? <small className="exec-fleet-owner-line"> {currency}</small> : null}
      </span>
    </span>
  );
}

function obsPctNode(raw: string | null | undefined, isAlreadyPct: boolean, signed = false, decimals = 2): ReactNode {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const pct = isAlreadyPct ? n : n * 100;
  const tone = signed ? (pct > 0 ? "positive" : pct < 0 ? "negative" : undefined) : undefined;
  const text = `${signed && pct > 0 ? "+" : ""}${pct.toFixed(decimals)}%`;
  return (
    <span className="exec-fleet-part" title={`${text} · Derived from observed execution data`}>
      <span className="exec-mgr-num" data-tone={tone} data-zero={pct === 0 ? "true" : undefined}>{text}</span>
    </span>
  );
}

const OBS_SCORE_FLAG: Readonly<Record<string, FlagKind>> = {
  STRONG: "ok",
  MODERATE: "neutral",
  WATCH: "attention",
  WEAK: "rejected",
};

/** QBTS as published by S7, falling back to observed score; keeps reason behind tooltip instead of repeating inline. */
export function QbtsCell({ row, carried, observed }: { row: ManagerRow; carried: boolean; observed?: ObservedAlphaItem }) {
  const view = carried ? qbtsOf(row) : null;
  if (view && view.kind === "value") {
    return (
      <span className="exec-fleet-qbts" data-state="value" data-band={view.band?.code}>
        <span className="exec-mgr-num" title={`${view.exact === "0" ? "A published score of zero (a missing score reads Not available) · " : ""}${view.policy === null ? (view.exact ?? "") : `${view.exact} · policy ${view.policy}`}`} data-zero={view.exact === "0" ? "true" : undefined}>{view.exact === null ? null : fixedDecimals(view.exact, 2)}</span>
        {view.band ? <Flag kind={view.band.kind} label={view.band.label} size="sm" /> : <span className="exec-fleet-np" title="The dataset names no band for this score.">No band</span>}
        {view.provisional ? <Flag kind="pending" label="Provisional" size="sm" /> : null}
        <GapWhy name={`QBTS details, ${row.name ?? row.alphaId}`} rows={qbtsRows(view)} next={null} />
      </span>
    );
  }
  if (observed?.observedScore) {
    const sc = observed.observedScore;
    const tip = `Observed score ${sc.score} (${sc.band}) · Return ${sc.components.returnComponent} · DD ${sc.components.drawdownComponent} · Winrate ${sc.components.winrateComponent} · Sample ${sc.components.sampleComponent}`;
    return (
      <span className="exec-fleet-qbts" data-state="observed" title={tip}>
        <span className="exec-mgr-num">{Number(sc.score).toFixed(2)}</span>
        <Flag kind={OBS_SCORE_FLAG[sc.band] ?? "neutral"} label={humanize(sc.band)} size="sm" />
      </span>
    );
  }
  if (!carried) return <NaWhy className="exec-fleet-np" reason="The Manager dataset does not carry score in its published metric set." />;
  if (view === null) return <NaWhy className="exec-fleet-np" reason="This row publishes no score." />;
  return (
    <span className="exec-fleet-qbts" data-state="absent">
      <NaWhy className="exec-fleet-np" reason={qbtsRows(view).join(" ")} />
    </span>
  );
}

/** The requests that publish a money column when the dataset does not carry its metric key. */
const ALLOCATION_GAP: UnpublishedFact = { fe: "BQ-FLEET-ALLOC", what: "Allocation" };
const EQUITY_GAP: UnpublishedFact = { fe: "FE-013", what: "Equity" };
const BALANCE_GAP: UnpublishedFact = { fe: "FE-CAT-7", what: "Account balance" };
const UNREALIZED_GAP: UnpublishedFact = { fe: "FE-CAT-7", what: "Unrealized PNL" };

export interface FleetDatasetTableProps {
  rows: readonly ManagerRow[];
  /** `query_options.metric_keys` of the dataset the rows came from; `null` when unknown. */
  metricKeys?: readonly string[] | null;
  /** FE-CAT-3: an ALL read. Every row names its environment, and the table says it in its own column (never inferred from a stage). */
  showEnvironment?: boolean;
  /** Optional columns the reader switched on (the Columns menu). */
  shownOptional?: ReadonlySet<string>;
  /** Default columns the reader switched off. `alpha` is always shown. */
  hidden?: ReadonlySet<string>;
  /** The fields the dataset offers for sorting (`query_options.sort_fields`), or `null` when unknown. */
  offeredSorts?: readonly ManagerSortField[] | null;
  /** Whether one economic partition is pinned (a money order needs it). */
  basisPinned?: boolean;
  /** The ordered sort keys (priority = position). */
  sorts?: readonly SortKey[];
  onSort?(field: ManagerSortField): void;
  equityScalar?: EquityScalar;
  /** The portfolio NAV series per `sparkKey`, from the series port. */
  sparks?: ReadonlyMap<string, SparkEntry>;
  datasetEnvironment?: string;
  /** The Alpha 360 of the row's alpha, with the context the Fleet carries. */
  hrefFor(row: ManagerRow): string;
  empty?: ReactNode;
  /** The group levels the read asked for (`group`, `then`): the rows are placed under a header row per group. */
  groupFields?: readonly ManagerGroupField[];
  /** The server's groups (the whole filtered query): the header's count and partition money. */
  groups?: readonly ManagerGroup[];
  /** The row's `sel` value when its peek is open. */
  selectedKey?: string | null;
  /** A click or Enter on the row opens the peek; the name stays a link to the alpha. */
  onOpen?(row: ManagerRow): void;
  /** Row selection for Compare: when `onToggleAlpha` is given, active checkboxes drive Compare selected. */
  selectionReasonId?: string;
  selectedAlphas?: ReadonlySet<string>;
  onToggleAlpha?(alphaId: string): void;
  maxCompare?: number;
  /** The table's accessible name. The Fleet's own is "Alpha fleet"; a list of one portfolio or account names its scope. */
  label?: string;
  /** Core Observed alpha analytics fallback when S7 metrics/health are missing. */
  observedByAlpha?: ReadonlyMap<string, ObservedAlphaItem> | null;
}

export function FleetDatasetTable({
  rows, metricKeys = null, showEnvironment = false, shownOptional, hidden, offeredSorts = null, basisPinned = false, sorts = [], onSort,
  equityScalar = "value", sparks, datasetEnvironment, hrefFor, empty, selectedKey, onOpen, selectionReasonId, selectedAlphas, onToggleAlpha, maxCompare = 4, groupFields = [], groups = [], label = "Alpha fleet", observedByAlpha = null,
}: FleetDatasetTableProps) {
  const scalar = equityScalarOf(equityScalar);
  const carried = metricKeys === null || metricKeys.includes("score");
  const singleBook = !showEnvironment;
  const fallbackOf = (key: string, row: ManagerRow): ReactNode | undefined => {
    const obs = lookupObservedAlpha(row, observedByAlpha);
    if (!obs) return undefined;
    switch (key) {
      case "allocation": return obsMoneyNode(obs.allocation, obs.currency, false, showEnvironment) ?? undefined;
      case "net_pnl": return obsMoneyNode(obs.netPnl, obs.currency, true, showEnvironment) ?? undefined;
      case "unrealized_pnl": return obsMoneyNode(obs.unrealizedPnl, obs.currency, true, showEnvironment) ?? undefined;
      case "balance_total": return obsMoneyNode(obs.balance ?? obs.nav, obs.currency, false, showEnvironment) ?? undefined;
      case "max_drawdown_pct":
      case "equity_30d_max_drawdown_pct":
        return obsPctNode(obs.maxDrawdownFraction, false, true, 2) ?? undefined;
      case "win_rate_pct":
        if (obs.winRatePct != null) return obsPctNode(obs.winRatePct, true, false, 1) ?? undefined;
        if ((obs.closedTradesCount ?? 0) === 0 && obs.fillsCount > 0) {
          return <span className="exec-fleet-np" title="Open position(s) only — no closed round-trip trades yet">Open</span>;
        }
        return undefined;
      case "equity_30d_end_value": return obsMoneyNode(obs.equityEndValue, obs.currency, false, showEnvironment) ?? undefined;
      case "return_30d_pct":
      case "equity_30d_return_pct":
        return obsPctNode(obs.returnFraction, false, true, 2) ?? undefined;
      case "equity_30d_pnl": return obsMoneyNode(obs.netPnl, obs.currency, true, showEnvironment) ?? undefined;
      default: return undefined;
    }
  };
  const money = (key: string, gap: UnpublishedFact, signed = false, keys: readonly string[] | null = metricKeys) =>
    (row: ManagerRow) => <PartitionFigures partitions={row.economicPartitions} metricKey={key} metricKeys={keys} gap={gap} signed={signed} singleBook={singleBook} datasetEnvironment={row.environment ?? datasetEnvironment} fallback={fallbackOf(key, row)} />;

  /** A win rate is a fraction of closed trades that won: one decimal and a % sign, rounded for display only (the exact string stays on the title). */
  const winRate = (metric: ManagerMetricRead | null) => metric !== null && metric.kind === "value" && metric.unit === "PERCENT"
    ? <span className="exec-mgr-num" title={`${metric.exact} · ${metricTitle(metric)}`} data-zero={metric.zero ? "true" : undefined}>{fixedDecimals(metric.exact, 1)}%</span>
    : <MetricValue metric={metric} />;

  const render: Readonly<Record<string, CardsColumn<ManagerRow>["render"]>> = {
    alpha: (row) => {
      const showVer = !isOpaqueId(row.alphaVersionId);
      const envTag = showEnvironment && row.environment !== undefined ? (
        <span className="exec-fleet-env-tag" data-environment={row.environment}>{ENVIRONMENT_LABEL[row.environment]}</span>
      ) : null;
      return (
        <span className="exec-fleet-alpha" title={`${row.name ?? row.alphaId} · ${row.alphaVersionId}`}>
          <Link className="exec-fleet-name exec-fleet-trunc" title={`${row.name ?? row.alphaId} · ${row.alphaVersionId}`} to={hrefFor(row)} onClick={(event) => event.stopPropagation()}>{row.name ?? row.alphaId}</Link>
          {showVer || envTag ? (
            <span className="exec-fleet-version">
              {showVer ? row.alphaVersionId : null}
              {showVer && envTag ? " " : null}
              {envTag}
            </span>
          ) : null}
        </span>
      );
    },
    owner: (row) => (row.ownerUserId === null ? null : isOpaqueId(row.ownerUserId) ? <span className="exec-mgr-na" title={`Owner id: ${row.ownerUserId}`}>—</span> : <span title={row.ownerUserId}>{row.ownerUserId}</span>),
    portfolio: (row) => <PortfolioCell row={row} owner={!(shownOptional?.has("owner") ?? false)} />,
    stage: (row) => <StageCell row={row} />,
    "in-stage": (row) => <InStageCell row={row} />,
    allocation: money("allocation", ALLOCATION_GAP),
    pnl: money("net_pnl", FE.window, true),
    unrealized: money("unrealized_pnl", UNREALIZED_GAP, true),
    balance: money("balance_total", BALANCE_GAP),
    equity: (row) => {
      const environment = row.environment ?? (datasetEnvironment === "ALL" || datasetEnvironment === undefined ? null : datasetEnvironment);
      const obs = lookupObservedAlpha(row, observedByAlpha);
      const published = row.economicPartitions.some((entry) => entry.metrics.get(scalar.key)?.kind === "value");
      const s7Spark = !published || environment === null || sparks === undefined ? undefined : sparks.get(sparkKey(environment as "paper" | "sandbox" | "live", row.portfolioId));
      const obsSparkValues = obs && obs.spark.length >= 2 ? obs.spark.map((n) => String(n)) : null;
      return (
        <span className="exec-fleet-equity">
          <PartitionFigures
            partitions={row.economicPartitions}
            metricKey={scalar.key}
            metricKeys={scalar.id === "drawdown" ? null : metricKeys}
            gap={scalar.id === "value" ? EQUITY_GAP : { fe: "FE-013", what: scalar.label }}
            singleBook={singleBook}
            datasetEnvironment={environment ?? undefined}
            fallback={fallbackOf(scalar.key, row)}
          />
          {s7Spark !== undefined && s7Spark.kind === "series" ? (
            <span className="exec-fleet-spark" title={`Portfolio ${row.portfolioId} NAV, 30 days (${s7Spark.basis}); the series port has portfolio and fund subjects only, not the alpha version`}>
              <Spark values={s7Spark.values} unit="money" label={`Portfolio ${row.portfolioId} NAV, 30 days`} width={64} height={16} />
            </span>
          ) : obsSparkValues !== null ? (
            <span className="exec-fleet-spark" title={`${row.name ?? row.alphaId} observed equity series (${obsSparkValues.length} samples)`}>
              <Spark values={obsSparkValues} unit="money" label={`${row.name ?? row.alphaId} observed equity`} width={64} height={16} />
            </span>
          ) : null}
        </span>
      );
    },
    health: (row) => {
      const obs = lookupObservedAlpha(row, observedByAlpha);
      const rawHealth = row.health ?? obs?.health ?? null;
      const view = rawHealth === null ? null : healthView(rawHealth);
      const lifecycle = lifecycleFlagOf(row.lifecycle);
      const source = shownOptional?.has("source") ?? false ? null : row.sourceState;
      if (view === null && lifecycle === null && source === null) return null;
      const lifecycleLabel = lifecycle?.label === "Materialized halted" ? "Halted" : lifecycle?.label;
      return (
        <span className="exec-fleet-healthcell">
          <span className="exec-fleet-healthbadges" title={lifecycle?.label}>
            {view ? <Flag kind={view.kind} label={view.label} size="sm" /> : null}
            {lifecycle && lifecycleLabel ? <Flag kind={lifecycle.kind} label={lifecycleLabel} size="sm" /> : null}
          </span>
          {source !== null ? <span className="exec-fleet-source-line" title={`Source state ${source}`}><Flag kind={sourceFlagOf(source).kind} label={sourceFlagOf(source).label} size="sm" /></span> : null}
        </span>
      );
    },
    source: (row) => (row.sourceState === null ? null : <Flag kind={sourceFlagOf(row.sourceState).kind} label={sourceFlagOf(row.sourceState).label} size="sm" />),
    qbts: (row) => <QbtsCell row={row} carried={carried} observed={lookupObservedAlpha(row, observedByAlpha)} />,
    venue: (row) => row.venue,
    lifecycle: (row) => (row.lifecycle === null ? null : humanize(row.lifecycle)),
    version: (row) => <span className="exec-fleet-trunc" title={row.alphaVersionId}>{row.alphaVersionId}</span>,
    domain: (row) => (row.economicPartitions.length === 0 ? null : (
      <span className="exec-fleet-parts">
        {row.economicPartitions.map((entry) => (
          <span key={`${entry.partition.economicDomain}|${entry.partition.currency}|${entry.partition.nativeProfileRef}`} className="exec-fleet-part-tag" title={`${entry.partition.basis} · ${entry.partition.nativeProfileRef}`}>
            {DOMAIN_LABEL[entry.partition.economicDomain]} · {entry.partition.currency}
          </span>
        ))}
      </span>
    )),
    // MDD and Winrate are partition-open metrics (`economic_partitions[].metrics`), not in `query_options.metric_keys`: the key list is not consulted
    // (`null`), so an absent value keeps its own typed reason through MetricValue and is never printed as 0.
    drawdown: money("max_drawdown_pct", { fe: "FE-013", what: "MDD" }, false, null),
    winrate: (row) => <PartitionFigures partitions={row.economicPartitions} metricKey="win_rate_pct" metricKeys={null} gap={{ fe: "FE-013", what: "Winrate" }} cell={winRate} singleBook={singleBook} datasetEnvironment={row.environment ?? datasetEnvironment} fallback={fallbackOf("win_rate_pct", row)} />,
    coverage: (row) => {
      const view = qbtsOf(row);
      if (view === null) return <NaWhy className="exec-fleet-np" text={"Not published"} reason="No score on this row, so no coverage." />;
      return <span>{view.evidence === null ? "Evidence not published" : humanize(view.evidence)}</span>;
    },
  };

  const columns: CardsColumn<ManagerRow>[] = [];
  if ((onToggleAlpha !== undefined || selectionReasonId !== undefined) && !(hidden?.has("select") ?? false)) {
    columns.push({
      key: "select",
      label: "Select",
      render: (row) => {
        if (onToggleAlpha === undefined) {
          return <input type="checkbox" disabled aria-describedby={selectionReasonId} aria-label={`Select ${row.name ?? row.alphaId} for compare`} />;
        }
        const checked = selectedAlphas?.has(row.alphaId) ?? false;
        const full = !checked && (selectedAlphas?.size ?? 0) >= maxCompare;
        return (
          <input
            type="checkbox"
            className="exec-fleet-check"
            checked={checked}
            disabled={full}
            title={full ? `At most ${maxCompare} alphas can be compared` : undefined}
            aria-label={`Select ${row.name ?? row.alphaId} for compare`}
            onClick={(event) => event.stopPropagation()}
            onChange={() => onToggleAlpha(row.alphaId)}
          />
        );
      },
    });
  }
  for (const spec of DATASET_COLUMNS) {
    if (spec.key === "select") continue;
    if (spec.key === "environment") {
      if (showEnvironment && (shownOptional?.has("environment") ?? false)) {
        columns.push({
          key: "environment", label: "Environment",
          render: (row) => row.environment === undefined
            ? <NaWhy className="exec-fleet-np" reason="This row does not name its environment." />
            : <span className="exec-fleet-env-tag" data-environment={row.environment}>{ENVIRONMENT_LABEL[row.environment]}</span>,
        });
      }
      continue;
    }
    if (spec.optional ? !(shownOptional?.has(spec.key) ?? false) : spec.key !== "alpha" && (hidden?.has(spec.key) ?? false)) continue;
    const field = sortFieldOf(spec, scalar);
    const offered = field !== null && offeredSorts !== null && offeredSorts.includes(field);
    const askable = offered && (!isMoneyField(field) || basisPinned);
    columns.push({
      key: spec.key,
      label: spec.key === "equity" ? `Equity 30D` : spec.label,
      numeric: spec.numeric && spec.key !== "qbts" ? true : undefined,
      ...(onSort !== undefined && askable ? { sortKey: field } : {}),
      ...(!askable ? { sortOffReason: field === null ? "This column is not a published sort field." : !offered ? "The dataset does not offer this field for sorting." : "A money order needs one economic partition: choose a Basis." } : {}),
      render: render[spec.key]!,
    });
  }
  const entries = useMemo(() => groupEntries(rows, groupFields, groups), [rows, groupFields, groups]);
  const entryColumns: CardsColumn<GroupedEntry>[] = columns.map((column) => ({ ...column, render: (entry) => column.render(entry.row) }));
  const groupHeader = (entry: GroupedEntry, index: number): ReactNode => {
    if (entry.group === null) return null;
    const previous = index === 0 ? null : entries[index - 1]!;
    const at = (candidate: GroupedEntry | null) => (candidate === null || candidate.group === null ? "" : JSON.stringify(candidate.group));
    if (at(previous) === at(entry)) return null;
    const published = findGroup(groups, entry.group);
    const loaded = entries.filter((candidate) => at(candidate) === at(entry)).length;
    const label = groupLabel({ key: entry.group, uniqueRowCount: 0, totalsScope: "FULL_AUTHORIZED_FILTERED_QUERY", economicPartitions: [] });
    return (
      <span className="exec-fleet-grouphead" data-testid="group-header">
        <strong className="exec-fleet-groupname">{label}</strong>
        <span className="exec-fleet-groupcount">
          {published === null
            ? `${loaded} loaded rows`
            : `${published.uniqueRowCount} ${published.uniqueRowCount === 1 ? "row" : "rows"}${loaded !== published.uniqueRowCount ? ` (${loaded} loaded)` : ""}`}
        </span>
        {published === null || published.economicPartitions.length === 0 ? null : (
          <span className="exec-fleet-groupmoney">
            {published.economicPartitions.map((part) => (
              <span key={`${part.partition.economicDomain}|${part.partition.currency}|${part.partition.basis}|${part.partition.nativeProfileRef}`} className="exec-fleet-groupmoney-part">
                <span className="exec-fleet-part-tag">{partitionTag(part)}</span>
                Alloc <MetricValue metric={part.metrics.get("allocation") ?? null} />
                PNL <MetricValue metric={part.metrics.get("net_pnl") ?? null} signed />
              </span>
            ))}
          </span>
        )}
      </span>
    );
  };
  return (
    <CardsTable
      label={label}
      className={(onToggleAlpha !== undefined || selectionReasonId !== undefined) && !(hidden?.has("select") ?? false) ? "exec-fleet-dataset exec-fleet-sel" : "exec-fleet-dataset"}
      columns={entryColumns}
      rows={entries}
      rowKey={(entry) => entry.key}
      groupBefore={groupFields.length === 0 ? undefined : groupHeader}
      selectedKey={selectedKey === null || selectedKey === undefined ? selectedKey : entries.find((entry) => entry.row.rowKey === selectedKey)?.key ?? null}
      onRowOpen={onOpen === undefined ? undefined : (entry) => onOpen(entry.row)}
      empty={empty}
      sorts={sorts.map((key) => ({ key: key.field, dir: key.dir }))}
      {...(onSort !== undefined ? { onSort: (key: string) => onSort(key as ManagerSortField) } : {})}
    />
  );
}
