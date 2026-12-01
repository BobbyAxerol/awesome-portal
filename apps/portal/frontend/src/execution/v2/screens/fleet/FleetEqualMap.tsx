/**
 * Equal-size map fallback for Alpha Fleet when the Manager dataset is not published.
 *
 * Groups loaded alphas by primary portfolio with uniform tile weights (no fabricated
 * allocation sizing across unpartitioned fleet-read rows). Clicking a tile opens the Fleet drawer.
 */
import { Flag } from "../../Flag";
import type { FleetRow } from "./fleetModel";

export interface FleetEqualMapProps {
  rows: readonly FleetRow[];
  selectedKey?: string | null;
  onOpen(row: FleetRow): void;
}

export function FleetEqualMap({ rows, selectedKey, onOpen }: FleetEqualMapProps) {
  const groups = new Map<string, FleetRow[]>();
  for (const row of rows) {
    const bucket = row.portfolios[0] ?? "Unattached";
    const list = groups.get(bucket);
    if (list) list.push(row);
    else groups.set(bucket, [row]);
  }

  return (
    <section className="exec-fleet-eqmap" aria-label="Equal-size fleet map" data-testid="fleet-equal-map">
      <div className="exec-fleet-eqmap-head">
        <span className="exec-fleet-source" role="status">Equal-size map · Fleet read</span>
      </div>
      <div className="exec-fleet-eqmap-groups">
        {[...groups.entries()].map(([portfolio, items]) => (
          <section key={portfolio} className="exec-fleet-eqmap-group" aria-label={`Portfolio ${portfolio}`}>
            <header className="exec-fleet-eqmap-ghead">
              <strong>{portfolio}</strong>
              <span>{items.length}</span>
            </header>
            <div className="exec-fleet-eqmap-grid">
              {items.map((row) => (
                <button
                  key={row.key}
                  type="button"
                  className="exec-fleet-eqmap-tile"
                  data-tone={row.health.kind}
                  data-selected={selectedKey === row.alphaId ? "true" : undefined}
                  aria-pressed={selectedKey === row.alphaId}
                  onClick={() => onOpen(row)}
                >
                  <span className="exec-fleet-eqmap-name">{row.label}</span>
                  <span className="exec-fleet-eqmap-meta">
                    <span>{row.stage}</span>
                    <Flag kind={row.health.kind} label={row.health.label} size="sm" />
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
