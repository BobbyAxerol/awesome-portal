/**
 * Fleet board (UXM-07 S1a, hi-fi modules/board.js): the same loaded rows as the
 * table, one column per lifecycle stage in spine order.
 *
 * What it is: a different arrangement of rows the page already read. It makes
 * no request of its own, uses the table's filters, keyset "Load more" and 200
 * row cap, and says it shows loaded rows only.
 *
 * Lanes (HiFi `drawBoard`, guide 6.2.1 and 8.2): Paper, Sandbox, Canary, Live, or
 * the stages of the lens. A lane is a stage MEMBERSHIP: an alpha in two stages is a
 * card in both lanes, marked "also in" the other. R1 and R2 are spine gates, never
 * lanes (a fleet row is never placed at a gate).
 *
 * What it will not do: derive. Readiness x/7 and days in stage are not in the
 * fleet read (FE-027), so each card says so; the mini spine marks only the
 * lane's stage. A stage count is printed only when the summary states it.
 *
 * A card is a link (href = the alpha's Alpha 360 with the page's context). A
 * plain click opens the same peek the table row opens; a modified click or
 * "open in new tab" follows the href.
 */
import type { MouseEvent } from "react";
import { Link } from "react-router-dom";

import { JourneySpine } from "../../blocks";
import { Flag } from "../../Flag";
import { isOpaqueId } from "../../opaqueId";
import type { ExecStage } from "../../urlState";
import {
  BOARD_READINESS, boardColumns, notPublished, stageLabel,
  type BoardColumn, type FleetRow,
} from "./fleetModel";
import { spineStage } from "./FleetTable";
import type { AlphaFleetSummary } from "../../../api/profileRead";

import "../../css/fleet.css";

const MAX_REASONS = 2;

export interface FleetBoardProps {
  rows: readonly FleetRow[];
  summary: AlphaFleetSummary | null;
  /** The stages of the lens (empty: all four lanes). */
  stages?: readonly ExecStage[];
  selectedKey?: string | null;
  /** Where a card's link goes: the alpha's page, with the page's context. */
  hrefFor(row: FleetRow): string;
  onOpen(row: FleetRow): void;
}

/** `sharedGap`: every card in the lane carries the same readiness gap, so the lane header states it once (the card omits it). */
function Card({ row, lane, selected, href, onOpen, sharedGap }: { row: FleetRow; lane: string; selected: boolean; href: string; onOpen(row: FleetRow): void; sharedGap: boolean }) {
  const current = spineStage(lane);
  const others = row.stageCodes.filter((code) => code !== lane).map(stageLabel);
  const shown = row.attention.slice(0, MAX_REASONS);
  const hidden = row.attention.length - shown.length;
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen(row);
  };
  return (
    <li className="exec-fleet-card" data-selected={selected ? "true" : undefined} aria-current={selected ? "true" : undefined}>
      <Link className="exec-fleet-card-link" to={href} onClick={click} title={`${row.label} · ${row.version}`}>
        <span className="exec-fleet-name">{row.label}</span>
        {!isOpaqueId(row.version) ? <>{" "}<span className="exec-fleet-version">{row.version}</span></> : null}
      </Link>
      <span className="exec-fleet-card-owner" title={row.owner ? `Owner ${row.owner}` : undefined}>
        {row.owner === null
          ? <span className="exec-fleet-none">Owner {"\u2014"}</span>
          : isOpaqueId(row.owner)
            ? (row.portfolios.length > 0 ? row.portfolios.join(", ") : null)
            : <>Owner {row.owner}{row.portfolios.length > 0 ? ` · ${row.portfolios.join(", ")}` : ""}</>}
      </span>
      {others.length > 0 ? <span className="exec-fleet-also">also in {others.join(", ")}</span> : null}
      <span className="exec-fleet-card-health">
        <Flag kind={row.health.kind} label={row.health.label} size="sm" />
        {shown.length > 0 ? (
          <span className="exec-fleet-reasons" title={row.attention.map((r) => r.code).join(", ")}>
            {shown.map((r) => r.label).join(", ")}
            {hidden > 0 ? `, and ${hidden} more` : ""}
          </span>
        ) : null}
      </span>
      {current ? <JourneySpine variant="mini" current={current} label={`${row.label} lifecycle`} /> : null}
      {sharedGap ? null : <span className="exec-fleet-np exec-fleet-card-ready">Readiness: {notPublished(BOARD_READINESS)}</span>}
    </li>
  );
}

function Column({ column, headingId, selectedKey, hrefFor, onOpen }: {
  column: BoardColumn; headingId: string; selectedKey?: string | null; hrefFor(row: FleetRow): string; onOpen(row: FleetRow): void;
}) {
  const n = column.rows.length;
  // Today the fleet read publishes no readiness for any alpha, so every card in a lane carries the same gap: it is
  // stated once at the lane head, never dropped.
  const sharedGap = n > 0;
  const domain = column.code === "PAPER" || column.code === "SANDBOX" ? "simulated" : column.code === "CANARY" || column.code === "LIVE" ? "real" : null;
  return (
    <section className="exec-fleet-lane" data-stage={column.code} data-domain={domain} aria-labelledby={headingId}>
      <header className="exec-fleet-lane-head">
        <h3 id={headingId} className="exec-fleet-lane-title">{column.label}</h3>
        {/* The economic domain of the lane, in words (a hatched lane is simulated; a framed one holds real money). Never a colour alone. */}
        {domain === null ? null : <span className="exec-fleet-lane-tag" data-domain={domain}>{domain === "simulated" ? "SIMULATED" : "REAL-FUNDED"}</span>}
        <span className="exec-fleet-lane-count">{n} loaded</span>
        <span className="exec-fleet-lane-pub" title="Counted over your whole scope, not only the loaded alphas">In your scope: {column.published}</span>
        {/* Readiness is named once on the toolbar line ("Not available: ... Readiness"); here it stays for assistive tech only. */}
        {sharedGap ? (
          <span className="exec-fleet-sr exec-fleet-lane-gap">Readiness: {notPublished(BOARD_READINESS)} for every alpha here</span>
        ) : null}
      </header>
      {n === 0 ? (
        <p className="exec-fleet-lane-empty">
          No loaded alpha is in this stage.
        </p>
      ) : (
        <ul className="exec-fleet-lane-cards" aria-label={`${column.label}, ${n} loaded`}>
          {column.rows.map((row) => (
            <Card key={row.key} row={row} lane={column.code} selected={row.key === selectedKey} href={hrefFor(row)} onOpen={onOpen} sharedGap={sharedGap} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function FleetBoard({ rows, summary, stages, selectedKey, hrefFor, onOpen }: FleetBoardProps) {
  const columns = boardColumns(rows, summary, stages);
  return (
    <div className="exec-fleet-board" role="group" aria-label="Alpha fleet board">
      {columns.map((column) => (
        <Column
          key={column.code}
          column={column}
          headingId={`exec-fleet-lane-${column.code.toLowerCase()}`}
          selectedKey={selectedKey}
          hrefFor={hrefFor}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
