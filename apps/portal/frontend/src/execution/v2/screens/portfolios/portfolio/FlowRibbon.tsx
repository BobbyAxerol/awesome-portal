/**
 * The event ribbon of Portfolio 360 (concept C3), under the equity panel.
 *
 * It draws what the published capital ledger can honestly place and nothing
 * more:
 * - `flow`: one mark per ledger entry that moved allocated capital, titled with
 *   the published movement word and the exact amount in its own currency. No
 *   amount is added to another, within a currency or across currencies;
 * - `stage`, `decision`, `incident`, `recall`: no source is published (FE-031,
 *   FE-032), so they are not drawn; the screen's "Not available" line says so once.
 *   The ledger carries no movement word for a recall, so recall is among them.
 *
 * The ledger read is bounded to the latest entries and has no older page, so
 * the caption says "latest N of total" with the exact numbers. The ribbon is a
 * picture; the same entries are in the table under "Flow events as a table".
 */
import { useState } from "react";

import type { CapitalLedger, LedgerEntry, LedgerMovement } from "../../../../analytics";
import { formatExact } from "../../../../formatExact";
import { EventKindChips, EventRibbon, type ChartDomain, type ChartEvent, type EventKind, type FlowPin } from "../../../charts";
import { CardsTable, type CardsColumn } from "../../../cardsTable";
import { readUtcEpochMs } from "../../../../screenDataContract";
import type { ObservedCapitalFlowEvent, ObservedPortfolioItem } from "../../../readers/observedAnalytics";
import { Money, envWord } from "../format";
import type { TabCtx } from "./ctx";
import { RIBBON_KINDS, ledgerFlow, unreadEntries, type LedgerRowView } from "./model";
import { ReadGate } from "./parts";

import "../../../css/portfolios.css";
import { formatInstant, readDecimal } from "../../../boundary";

const TABLE_CAP = 200;
const count = (n: number): string => formatExact(String(n), "count").display;

const OBS_KIND_WORD: Record<ObservedCapitalFlowEvent["kind"], { movement: string; movementType: LedgerMovement; direction: "INCREASE" | "DECREASE" }> = {
  INITIAL: { movement: "Initial funding", movementType: "INITIAL_ALLOCATE", direction: "INCREASE" },
  ADDED: { movement: "Added funding", movementType: "ALLOCATE", direction: "INCREASE" },
  RETURNED: { movement: "Returned capital", movementType: "WITHDRAW", direction: "DECREASE" },
};

/**
 * Derive timeline ribbon events, table rows, and chart flow pins from Core Observed
 * capital flow events when the formal allocation ledger has no published entries.
 */
export function observedCapitalFlowView(
  observedPortfolio: ObservedPortfolioItem | null | undefined,
  currency: string | null,
): { events: ChartEvent[]; rows: LedgerRowView[]; pins: FlowPin[] } {
  const rawEvents = observedPortfolio?.capitalFlow?.events ?? [];
  if (rawEvents.length === 0) return { events: [], rows: [], pins: [] };
  const baseCcy = observedPortfolio?.baseCurrency ?? currency ?? "USDT";
  if (currency !== null && baseCcy.toUpperCase() !== currency.toUpperCase()) {
    return { events: [], rows: [], pins: [] };
  }
  const events: ChartEvent[] = [];
  const rows: LedgerRowView[] = [];
  const pins: FlowPin[] = [];
  const sorted = [...rawEvents]
    .map((e, index) => ({ e, index }))
    .filter(({ e }) => Number.isFinite(e.tsMs))
    .sort((a, b) => b.e.tsMs - a.e.tsMs);

  for (const { e, index } of sorted) {
    const t = readUtcEpochMs(e.tsMs);
    if (t === null) continue;
    const unsigned = e.amount.trim().replace(/^[+-]/, "");
    const parsed = readDecimal(unsigned, { unit: "money" });
    if (parsed === null || !/[1-9]/.test(unsigned)) continue;
    const meta = OBS_KIND_WORD[e.kind];
    const dirWord = meta.direction === "DECREASE" ? "decrease" : "increase";
    const id = `obs-flow-${index}-${e.tsMs}`;
    events.push({
      id,
      t,
      kind: "flow",
      title: `${meta.movement}, ${dirWord}: ${parsed.display} ${baseCcy}`,
      detail: e.detail || `${e.accountId ?? e.alphaLabel ?? "Observed portfolio"} · snapshot flow`,
    });
    pins.push({
      id,
      t,
      value: meta.direction === "DECREASE" ? `-${unsigned}` : unsigned,
    });
    rows.push({
      key: id,
      movement: `${meta.movement} (observed)`,
      direction: meta.direction === "DECREASE" ? "Decrease" : "Increase",
      currency: baseCcy,
      entry: {
        ledgerId: id,
        allocationId: e.alphaId ?? "observed",
        accountId: e.accountId ?? e.alphaLabel ?? "Portfolio",
        movementType: meta.movementType,
        direction: meta.direction,
        amount: unsigned as LedgerEntry["amount"],
        beforeAllocated: "0" as LedgerEntry["beforeAllocated"],
        afterAllocated: "0" as LedgerEntry["afterAllocated"],
        occurredAt: new Date(e.tsMs).toISOString(),
      },
    });
  }
  return { events, rows, pins };
}

/** `Latest 1,500 of 4,180 entries, no older page`; the exact numbers the server published, never a guess. */
export function boundedCaption(ledger: CapitalLedger): string {
  const { total, returned, hasMore } = ledger.bounded;
  if (returned === null) return "The ledger read did not publish how many entries it returned";
  if (total === null) return `Latest ${count(returned)} entries; the total is not published${hasMore ? ", no older page" : ""}`;
  if (hasMore || returned < total) return `Latest ${count(returned)} of ${count(total)} entries, no older page`;
  return `${count(returned)} of ${count(total)} entries`;
}

function tableColumns(): readonly CardsColumn<LedgerRowView>[] {
  return [
    { key: "time", label: "Time · UTC", render: (row) => (row.entry.occurredAt === null ? "Time not published" : formatInstant(row.entry.occurredAt)) },
    { key: "event", label: "Event", render: (row) => row.movement },
    { key: "direction", label: "Direction", render: (row) => row.direction },
    { key: "account", label: "Account", render: (row) => row.entry.accountId },
    { key: "amount", label: "Amount", numeric: true, render: (row) => <Money value={row.entry.amount} currency={row.currency} /> },
  ];
}

export interface FlowRibbonProps {
  ctx: TabCtx;
  /** The window the equity panel draws; without one there is no axis to hang the ribbon on. */
  domain: ChartDomain | null;
  lanes: Partial<Record<EventKind, boolean>>;
  currency?: string | null;
}

/** The lanes, for `EquityPanel`'s `ribbon` slot. */
export function FlowRibbonLanes({ ctx, domain, lanes, currency = null }: FlowRibbonProps) {
  const env = ctx.reads.selected;
  const read = ctx.reads.ledgers[env];
  const obs = observedCapitalFlowView(ctx.observedPortfolio, currency);
  return (
    <ReadGate state={read} idle={<p className="exec-pf-note">The capital ledger is read once the portfolio resolves.</p>}>
      {(value) => {
        const formal = ledgerFlow(value.ledger);
        const events = formal.events.length > 0 ? formal.events : obs.events;
        const totalRows = formal.rows.length > 0 ? formal.rows.length : obs.rows.length;
        if (domain === null) {
          return (
            <p className="exec-pf-note" role="status">
              The ribbon needs the equity time axis, and the chart read published none. The {totalRows} flow
              entries read are in the table below.
            </p>
          );
        }
        if (events.length === 0) return null;
        return (
          <EventRibbon
            label={formal.events.length > 0 ? `Capital flow events, ${envWord(env)}` : `Capital flow events, ${envWord(env)} (observed)`}
            events={events}
            domain={domain}
            enabled={lanes}
            kinds={RIBBON_KINDS}
          />
        );
      }}
    </ReadGate>
  );
}

/** The lane filter, shown only once the ledger has answered. */
export function FlowRibbonChips({ ctx, domain, lanes, onToggle, currency = null }: FlowRibbonProps & { onToggle(kind: EventKind): void }) {
  const read = ctx.reads.ledgers[ctx.reads.selected];
  const ledger = read.phase === "ready" ? read.value.ledger : read.phase === "loading" || read.phase === "error" ? read.last?.ledger ?? null : null;
  if (ledger === null || domain === null) return null;
  const formal = ledgerFlow(ledger).events;
  const events = formal.length > 0 ? formal : observedCapitalFlowView(ctx.observedPortfolio, currency).events;
  if (events.length === 0) return null;
  return <EventKindChips events={events} domain={domain} enabled={lanes} onToggle={onToggle} kinds={RIBBON_KINDS} />;
}

function Notes({ ledger, env, observedPortfolio, currency }: { ledger: CapitalLedger; env: string; observedPortfolio?: ObservedPortfolioItem | null; currency?: string | null }) {
  const flow = ledgerFlow(ledger);
  const obs = observedCapitalFlowView(observedPortfolio, currency ?? null);
  const useObserved = flow.rows.length === 0 && obs.rows.length > 0;
  const effectiveRows = useObserved ? obs.rows : flow.rows;
  const unread = unreadEntries(ledger);
  const shown = effectiveRows.slice(0, TABLE_CAP);
  return (
    <div className="exec-pf-ribbon-notes">
      <p className="exec-pf-caption">
        <span title={`Flow lane: allocation ledger entries in ${envWord(env)}, per currency, never added together`}>Bounded: {boundedCaption(ledger)}</span>
      </p>

      {flow.undated > 0 ? (
        <p className="exec-pf-note" role="status">
          {count(flow.undated)} {flow.undated === 1 ? "entry has" : "entries have"} no readable time and {flow.undated === 1 ? "is" : "are"} not on the ribbon.
        </p>
      ) : null}
      {flow.unchanged > 0 ? (
        <p className="exec-pf-note">
          {count(flow.unchanged)} {flow.unchanged === 1 ? "entry" : "entries"} left the allocation unchanged and {flow.unchanged === 1 ? "is" : "are"} not drawn as a flow. They are in the Allocations ledger.
        </p>
      ) : null}
      {unread !== null && unread > 0 ? (
        <p className="exec-pf-banner" role="status">
          {count(unread)} returned {unread === 1 ? "entry" : "entries"} could not be read and {unread === 1 ? "is" : "are"} not shown. The ribbon is incomplete.
        </p>
      ) : null}
      {flow.read === 0 ? (
        <p className="exec-pf-note">
          The ledger published no entry in {envWord(env)}. An empty ledger is a fact, not a zero balance.
          {useObserved ? ` Showing ${count(obs.rows.length)} observed capital flow ${obs.rows.length === 1 ? "event" : "events"} inferred from snapshots.` : ""}
        </p>
      ) : null}
      <details className="exec-pf-ribbon-alt">
        <summary>Flow events as a table ({count(effectiveRows.length)})</summary>
        {effectiveRows.length === 0 ? (
          <p className="exec-pf-note">No flow entry with a readable time in the ledger read.</p>
        ) : (
          <>
            <CardsTable label={`Capital flow events in ${envWord(env)}`} columns={tableColumns()} rows={shown} rowKey={(row) => row.key} />
            {effectiveRows.length > shown.length ? (
              <p className="exec-pf-note" role="status">Showing the first {TABLE_CAP} of {count(effectiveRows.length)} flow events. The Allocations tab holds the ledger.</p>
            ) : null}
          </>
        )}
      </details>
    </div>
  );
}

/** Caption, the honest absences and the table alternative, under the equity panel. */
export function FlowRibbonNotes({ ctx, currency = null }: { ctx: TabCtx; currency?: string | null }) {
  const env = ctx.reads.selected;
  return (
    <ReadGate state={ctx.reads.ledgers[env]} idle={null}>
      {(value) => <Notes ledger={value.ledger} env={env} observedPortfolio={ctx.observedPortfolio} currency={currency} />}
    </ReadGate>
  );
}

/** Local lane toggles, kept by the caller so the chips and the ribbon agree. */
export function useRibbonLanes(): [Partial<Record<EventKind, boolean>>, (kind: EventKind) => void] {
  const [lanes, setLanes] = useState<Partial<Record<EventKind, boolean>>>({});
  return [lanes, (kind) => setLanes((prev) => ({ ...prev, [kind]: prev[kind] === false }))];
}
