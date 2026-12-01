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
  return (
    <span className="exec-fleet-alpha">
      <span className="exec-fleet-name">{row.label}</span>
      <span className="exec-fleet-version">
        {row.version}
        {domainOf(row.stageCode) ? <span className="exec-fleet-domaintag" data-domain={domainOf(row.stageCode)!.id}> {"\u25a0"} {domainOf(row.stageCode)!.label}</span> : null}
      </span>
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
}

export function FleetTable({ rows, selectedKey, onOpen, empty, hidden, freshness, sparks = null, selectedAlphas, onToggleAlpha, maxCompare = 4 }: FleetTableProps) {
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
    { key: "qbts", quiet: true, label: "QBTS", render: () => <Dash why={MANAGER_COLUMN_WHY.qbts} /> },
    { key: "allocation", label: "Allocation", numeric: true, render: (row) => <MoneyCell money={row.allocation} basis={MONEY_FIGURE_BASIS.allocation} gap={MONEY_COLUMN_WHY.allocation} /> },
    { key: "pnl", label: "Net PnL", numeric: true, render: (row) => <MoneyCell money={row.netPnl} basis={MONEY_FIGURE_BASIS.pnl} gap={MONEY_COLUMN_WHY.pnl} signed /> },
    { key: "mdd", quiet: true, label: "MDD", numeric: true, render: () => <Dash why={MANAGER_COLUMN_WHY.mdd} /> },
    { key: "winrate", quiet: true, label: "Winrate", numeric: true, render: () => <Dash why={MANAGER_COLUMN_WHY.winrate} /> },
    {
      key: "equity",
      label: "Equity 30D",
      // No equity figure is published; a balance is shown only as a balance, with the equity series' own reason kept in the disclosure.
      render: (row) => (
        <span className="exec-fleet-equity">
          <MoneyCell
            money={row.balance}
            basis={MONEY_FIGURE_BASIS.balance}
            gap={row.equityReason ? `${MONEY_COLUMN_WHY.equity} The register says: ${humanize(row.equityReason)}.` : MONEY_COLUMN_WHY.equity}
          />
          <SparkCell spark={sparks === null ? undefined : sparks.get(row.alphaId) ?? { kind: "absent", reason: "NO_SERIES_PUBLISHED_FOR_THIS_ALPHA" }} />
        </span>
      ),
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
