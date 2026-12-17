/**
 * Fleet table (UXM-07 S1a): identity columns only, on the shared CardsTable so
 * it is a real table above 660px and stacked cards at or below it.
 *
 * Every empty cell is a statement. A missing owner is "Not available" (the
 * read published no owner), and no cell ever prints a dash or a made-up zero.
 * Readiness x/7 (FE-027, FE-028) and Compare (FE-033) are not columns: their
 * "Not published" reasons are stated once, above the table and in the drawer.
 */
import type { ReactNode } from "react";

import { AbsentValue, ExactNumber, JourneySpine, SPINE_STAGE_IDS, type SpineStageId } from "../../blocks";
import { Spark } from "../../charts";
import { showDecimal } from "../../charts/decimal";
import type { EquitySpark } from "./useFleetEquitySparks";
import { CardsTable, type CardsColumn } from "../../cardsTable";
import { Flag } from "../../Flag";
import type { FlagKind } from "../../flagKinds";
import { FE_STAGE_ENTRY } from "./fleetDatasetModel";
import { isOpaqueId } from "../../opaqueId";
import type { ObservedAlphaItem } from "../../readers/observedAnalytics";
import { findObservedAlpha } from "./FleetQuickBrief";
import { MANAGER_COLUMN_WHY, MONEY_COLUMN_WHY, MONEY_FIGURE_BASIS, humanize, notPublished, type FleetColumnKey, type FleetMoney, type FleetRow } from "./fleetModel";

import "../../css/fleet.css";
import "./fleetMetrics.css";

const MAX_REASONS = 2;

export function NotPublishedText({ fact }: { fact: { fe: string; what: string } }) {
  return <span className="exec-fleet-np">{notPublished(fact)}</span>;
}

/**
 * An absent figure: a muted dash on screen, the reason only in the tooltip and the accessible name (design standard of the fixture look:
 * a cell never explains itself in words). This is the one place the Fleet table draws absence, so the shared absence primitive swaps in here.
 */
export function Dash({ why }: { why: string }) {
  return <AbsentValue reason={why} className="exec-fleet-np exec-fleet-dash" />;
}

function MoneyGap({ why }: { why: string }) {
  return <Dash why={why} />;
}

/**
 * A money cell from the fleet read: one line per currency (never summed across currencies), the figure verbatim, and the
 * honest basis under it. A figure the register does not give is the typed "Not available" with its reason, never a 0.
 */
/** One fleet-read figure as the rest of the Fleet money cells print it: the boundary formatter (grouping, fixed precision), the currency after a space; the exact published string stays on the title. */
export function moneyText(value: string, currency: string, signed: boolean): string {
  return showDecimal(value, { unit: "money", currency, signed });
}

function MoneyCell({ money, basis, gap }: { money: FleetMoney; basis: string; gap: string; signed?: boolean }) {
  if (money.state === "absent") return <MoneyGap why={money.reason ? `${gap} The register says: ${humanize(money.reason)}.` : gap} />;
  return (
    <span className="exec-fleet-alpha" data-money="source-reported">
      {money.lines.map((line) => (
        <span
          key={line.currency}
          className="exec-fleet-name exec-mgr-num"
          title={[`${line.value} ${line.currency}`, ...(line.detail ?? []).map((d) => `${d.label} ${moneyText(d.value, line.currency, false)}`), basis].join(" · ")}
        >
          <ExactNumber value={line.value} kind="money" unit={line.currency} />
        </span>
      ))}
    </span>
  );
}

/** The economic domain of the alpha's current stage, in the tabs' own words (Canary and Live are Real-funded). No stage, no tag. */
function domainOf(stageCode: string): { id: string; label: string } | null {
  const code = stageCode.toUpperCase();
  return code === "LIVE" || code === "CANARY" ? { id: "real", label: "Real-funded" } : code === "PAPER" ? { id: "paper", label: "Paper" } : code === "SANDBOX" ? { id: "sandbox", label: "Sandbox" } : null;
}

function AlphaCell({ row }: { row: FleetRow }) {
  const showVer = !isOpaqueId(row.version);
  const dom = domainOf(row.stageCode);
  return (
    <span className="exec-fleet-alpha" title={`${row.label} · ${row.version}`}>
      <span className="exec-fleet-name">{row.label}</span>
      {showVer || dom ? (
        <span className="exec-fleet-version">
          {showVer ? row.version : null}
          {dom ? <span className="exec-fleet-domaintag" data-domain={dom.id}>{showVer ? " " : ""}{"\u25a0"} {dom.label}</span> : null}
        </span>
      ) : null}
    </span>
  );
}

/** The published current stage as a spine id; Research (and any word the spine does not know) has no lifecycle node. */
export function spineStage(code: string): SpineStageId | null {
  const id = code.toLowerCase();
  return (SPINE_STAGE_IDS as readonly string[]).includes(id) ? (id as SpineStageId) : null;
}

/** Stage hue square, the stage word, and the six-node mini spine drawn from the current stage alone (no history is inferred). */
function StageCell({ row }: { row: FleetRow }) {
  const current = spineStage(row.stageCode);
  return (
    <span className="exec-fleet-stagecell">
      <span className="exec-fleet-stageline">
        <span className="exec-fleet-stage" data-stage={row.stageCode}>{row.stage}</span>
        {row.otherStages.length > 0 ? <span className="exec-fleet-also">also {row.otherStages.join(", ")}</span> : null}
      </span>
      {current ? <JourneySpine variant="mini" current={current} label={`${row.label} lifecycle`} /> : null}
    </span>
  );
}

/** The freshness of the read this row came from (one read, one freshness): the same word the page prints for the whole table. */
export interface RowFreshness { kind: FlagKind; label: string }

function HealthCell({ row, freshness }: { row: FleetRow; freshness?: RowFreshness | null }) {
  const shown = row.attention.slice(0, MAX_REASONS);
  const hidden = row.attention.length - shown.length;
  return (
    <span className="exec-fleet-stagecell">
      <span className="exec-fleet-stageline">
        <Flag kind={row.health.kind} label={row.health.label} size="sm" />
        {freshness ? <Flag kind={freshness.kind} label={freshness.label} size="sm" /> : null}
      </span>
      {shown.length > 0 ? (
        <span className="exec-fleet-reasons" title={row.attention.map((r) => r.code).join(", ")}>
          {shown.map((r) => r.label).join(", ")}
          {hidden > 0 ? `, and ${hidden} more` : ""}
        </span>
      ) : null}
    </span>
  );
}

function DeploymentsCell({ row }: { row: FleetRow }) {
  const { count, worst } = row.deployments;
  if (count === 0) return <span className="exec-fleet-none">None deployed</span>;
  // The alpha's own health is the Health column; a deployment flag is only added when it says something else.
  const differs = worst !== null && (worst.kind !== row.health.kind || worst.label !== row.health.label);
  return (
    <span className="exec-fleet-deps">
      <span className="exec-fleet-count">{count === 1 ? "1 deployment" : `${count} deployments`}</span>
      {worst && differs ? <Flag kind={worst.kind} label={worst.label} size="sm" /> : null}
    </span>
  );
}

/** The 30-day equity line of one row: drawn only from a published series, otherwise a typed "Not published" with the reason; nothing while no read was made. */
function SparkCell({ spark }: { spark: EquitySpark | undefined }) {
  if (spark === undefined) return null;
  if (spark.kind === "absent") return <Dash why={`The 30-day equity series is not published for this row (${spark.reason}).`} />;
  return (
    <span className="exec-fleet-spark" title={`30-day equity, daily closes of the ${spark.environment} book (Portal history mirror); other books are never drawn into it`}>
      <Spark values={spark.values} unit="money" label={`Equity, 30 days, ${spark.environment}`} width={64} height={16} />
    </span>
  );
}

export interface FleetTableProps {
  rows: readonly FleetRow[];
  selectedKey?: string | null;
  onOpen(row: FleetRow): void;
  empty?: ReactNode;
  /** Columns the reader switched off in the Columns menu; Alpha is always shown. */
  hidden?: ReadonlySet<FleetColumnKey>;
  /** The read's freshness, drawn beside Health on every row; null while the read has not stated one. */
  freshness?: RowFreshness | null;
  /** The Equity 30D series per alpha id once the read settled (`null`: no read was made, so nothing is said). */
  sparks?: ReadonlyMap<string, EquitySpark> | null;
  /** Row checkboxes for Alpha Compare (2 to 4 alphas). */
  selectedAlphas?: ReadonlySet<string>;
  onToggleAlpha?(alphaId: string): void;
  maxCompare?: number;
  /** Optional observed metrics per alpha (active live fallback when projection omits MDD/Winrate/QBTS). */
  observedByAlpha?: ReadonlyMap<string, ObservedAlphaItem> | null;
}

const OBS_BAND_FLAG: Readonly<Record<string, FlagKind>> = {
  STRONG: "ok",
  MODERATE: "neutral",
  WATCH: "attention",
  WEAK: "rejected",
};

function ObsMoneyCell({ value, currency, signed = false, title }: { value: string; currency: string; signed?: boolean; title?: string }) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const tone = signed ? (n > 0 ? "positive" : n < 0 ? "negative" : undefined) : undefined;
  return (
    <span className="exec-fleet-alpha" title={title ?? `${value} ${currency} · Observed`}>
      <span className="exec-fleet-name exec-mgr-num" data-tone={tone} data-zero={n === 0 ? "true" : undefined}>
        <span title={`${value} ${currency}`}>{moneyText(value, currency, signed)}</span>
      </span>
    </span>
  );
}

export function FleetTable({ rows, selectedKey, onOpen, empty, hidden, freshness, sparks = null, selectedAlphas, onToggleAlpha, maxCompare = 4, observedByAlpha = null }: FleetTableProps) {
  const obsOf = (row: FleetRow) => findObservedAlpha(observedByAlpha, { alphaId: row.alphaId, name: row.label, portfolioId: row.portfolios[0] });
  const all: readonly (CardsColumn<FleetRow> & { key: "alpha" | FleetColumnKey })[] = [
    {
      key: "alpha",
      label: "Alpha",
      render: (row) => {
        if (onToggleAlpha === undefined) return <AlphaCell row={row} />;
        const checked = selectedAlphas?.has(row.alphaId) ?? false;
        const full = !checked && (selectedAlphas?.size ?? 0) >= maxCompare;
        return (
          <span className="exec-fleet-alphacell">
            <input
              type="checkbox"
              className="exec-fleet-check"
              checked={checked}
              disabled={full}
              title={full ? `At most ${maxCompare} alphas can be compared` : undefined}
              aria-label={`Select ${row.label} for compare`}
              onClick={(event) => event.stopPropagation()}
              onChange={() => onToggleAlpha(row.alphaId)}
            />
            <AlphaCell row={row} />
          </span>
        );
      },
    },
    { key: "owner", label: "Owner", render: (row) => (row.owner === null || row.owner === "Not available" ? <Dash why="The read published no owner for this alpha." /> : <span title={row.owner}>{row.owner}</span>) },
    {
      key: "portfolios",
      label: "Portfolios",
      render: (row) => (row.portfolios.length > 0 ? row.portfolios.join(", ") : <Dash why="No portfolio is attached to this alpha." />),
    },
    { key: "stage", label: "Stage", render: (row) => <StageCell row={row} /> },
    {
      key: "instage",
      quiet: true,
      label: "In stage",
      // The fleet read carries no stage entry time (only the alpha's last update), so days in stage is not stated here: never derived from
      // `updated_at`. The Manager dataset publishes it (FE-027).
      render: () => <Dash why={`${notPublished(FE_STAGE_ENTRY)}. The fleet read carries no stage entry time (STAGE_ENTRY_TIME_NOT_PUBLISHED); days in stage is never worked out from the last update.`} />,
    },
    {
      key: "qbts",
      quiet: true,
      label: "QBTS",
      render: (row) => {
        const obs = obsOf(row);
        if (obs?.observedScore) {
          const sc = obs.observedScore;
          return (
            <span className="exec-fleet-qbts" data-state="observed" title={`Observed QBTS ${sc.score} (${sc.band}) · Ret ${sc.components.returnComponent} · DD ${sc.components.drawdownComponent} · WR ${sc.components.winrateComponent} · Sample ${sc.components.sampleComponent}`}>
              <span className="exec-mgr-num">{Number(sc.score).toFixed(2)}</span>
              <Flag kind={OBS_BAND_FLAG[sc.band] ?? "neutral"} label={humanize(sc.band)} size="sm" />
            </span>
          );
        }
        return <Dash why={MANAGER_COLUMN_WHY.qbts} />;
      },
    },
    {
      key: "allocation",
      label: "Allocation",
      numeric: true,
      render: (row) => {
        if (row.allocation.state === "absent") {
          const obs = obsOf(row);
          if (obs?.allocation != null) return <ObsMoneyCell value={obs.allocation} currency={obs.currency} title={`${obs.allocation} ${obs.currency} · Observed allocation`} />;
        }
        return <MoneyCell money={row.allocation} basis={MONEY_FIGURE_BASIS.allocation} gap={MONEY_COLUMN_WHY.allocation} />;
      },
    },
    {
      key: "pnl",
      label: "Net PnL",
      numeric: true,
      render: (row) => {
        const obs = obsOf(row);
        if (row.netPnl.state === "absent" && obs?.netPnl != null) {
          return (
            <ObsMoneyCell
              value={obs.netPnl}
              currency={obs.currency}
              signed
              title={`Observed Net PnL ${obs.netPnl} ${obs.currency} (Realized ${obs.realizedPnl ?? "not published"} · Unrealized ${obs.unrealizedPnl ?? "not published"})`}
            />
          );
        }
        return <MoneyCell money={row.netPnl} basis={MONEY_FIGURE_BASIS.pnl} gap={MONEY_COLUMN_WHY.pnl} signed />;
      },
    },
    {
      key: "mdd",
      quiet: true,
      label: "MDD",
      numeric: true,
      render: (row) => {
        const obs = obsOf(row);
        if (obs?.maxDrawdownFraction != null) {
          const mddPct = Number(obs.maxDrawdownFraction) * 100;
          if (Number.isFinite(mddPct)) {
            return (
              <span className="exec-mgr-num" data-tone={mddPct < 0 ? "negative" : undefined} title={`Peak-to-trough max drawdown (${obs.maxDrawdownFraction})`}>
                {mddPct.toFixed(2)}%
              </span>
            );
          }
        }
        return <Dash why={MANAGER_COLUMN_WHY.mdd} />;
      },
    },
    {
      key: "winrate",
      quiet: true,
      label: "Winrate",
      numeric: true,
      render: (row) => {
        const obs = obsOf(row);
        if (obs?.winRatePct != null) {
          const wr = Number(obs.winRatePct);
          if (Number.isFinite(wr)) {
            const trades = obs.closedTradesCount ?? 0;
            return (
              <span className="exec-mgr-num" title={trades > 0 ? `Winrate ${wr.toFixed(1)}% across ${trades} closed round-trips` : `Observed winrate ${wr.toFixed(1)}%`}>
                {wr.toFixed(1)}%
              </span>
            );
          }
        }
        if (obs && (obs.closedTradesCount ?? 0) === 0 && obs.fillsCount > 0) {
          return <span className="exec-fleet-np" title="Open position(s) only — no closed round-trip trades yet">Open</span>;
        }
        return <Dash why={MANAGER_COLUMN_WHY.winrate} />;
      },
    },
    {
      key: "equity",
      label: "Equity 30D",
      // No equity figure is published; a balance is shown only as a balance, with the equity series' own reason kept in the disclosure.
      render: (row) => {
        const obs = obsOf(row);
        const publishedSpark = sparks === null ? undefined : sparks.get(row.alphaId);
        const obsSpark = (publishedSpark === undefined || publishedSpark.kind === "absent") && obs && obs.spark.length >= 2 ? obs.spark.map(String) : null;
        return (
          <span className="exec-fleet-equity">
            {row.balance.state === "absent" && obs?.nav != null ? (
              <ObsMoneyCell value={obs.nav} currency={obs.currency} title={`${obs.nav} ${obs.currency} · Observed MTM equity`} />
            ) : (
              <MoneyCell
                money={row.balance}
                basis={MONEY_FIGURE_BASIS.balance}
                gap={row.equityReason ? `${MONEY_COLUMN_WHY.equity} The register says: ${humanize(row.equityReason)}.` : MONEY_COLUMN_WHY.equity}
              />
            )}
            {obsSpark !== null ? (
              <span className="exec-fleet-spark" title={`${row.label} observed equity series (${obsSpark.length} samples)`}>
                <Spark values={obsSpark} unit="money" label={`${row.label} observed equity`} width={64} height={16} />
              </span>
            ) : (
              <SparkCell spark={sparks === null ? undefined : publishedSpark ?? { kind: "absent", reason: "NO_SERIES_PUBLISHED_FOR_THIS_ALPHA" }} />
            )}
          </span>
        );
      },
    },
    { key: "health", label: "Health", render: (row) => <HealthCell row={row} freshness={freshness} /> },
    { key: "deployments", label: "Deployments", render: (row) => <DeploymentsCell row={row} /> },
  ];
  const columns = all.filter((column) => column.key === "alpha" || !hidden?.has(column.key));
  return (
    <CardsTable
      label="Alpha fleet"
      className="exec-fleet-table"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.key}
      selectedKey={selectedKey}
      onRowOpen={onOpen}
      empty={empty}
    />
  );
}
