/**
 * Fleet-read money is printed by the shared ExactNumber (grouping, the kind's display scale, the currency after the figure), never as the raw
 * source decimals; the exact published string stays on the element (`data-exact`, title) and the basis stays in the tooltip, not in the cell.
 * Rows come from the published fixture through the real reader.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { readAlphaFleet, type AlphaFleetItem } from "../../../api/profileRead";
import { toFleetRow } from "./fleetModel";
import { FleetTable } from "./FleetTable";

afterEach(cleanup);

const FIXTURE = resolve(__dirname, "../../../../../../../../packages/contracts/fixtures/execution-alpha-fleet-list.v2.valid.json");
const item = readAlphaFleet(JSON.parse(readFileSync(FIXTURE, "utf8")))!.page.rows[0]!;

function cells(patch: Partial<AlphaFleetItem>) {
  const { container } = render(<FleetTable rows={[toFleetRow({ ...item, ...patch })]} onOpen={() => undefined} />);
  const text = (label: string) => container.querySelector(`td[data-l="${label}"]`)?.textContent ?? "";
  const numbers = (label: string) => [...(container.querySelector(`td[data-l="${label}"]`)?.querySelectorAll(".exec-xnum") ?? [])];
  return { text, numbers, container };
}
const exact = (nodes: Element[]) => nodes.map((n) => n.getAttribute("data-exact"));

describe("fleet-read money is formatted, never raw", () => {
  it("prints the fixture's allocation, net PnL and balance through ExactNumber and keeps the exact string", () => {
    const c = cells({});
    expect(exact(c.numbers("Allocation"))).toEqual(["20000"]);
    expect(exact(c.numbers("Net PnL"))).toEqual(["123.19605"]);
    expect(exact(c.numbers("Equity 30D"))).toEqual(["20123.19605"]);
    for (const label of ["Allocation", "Net PnL", "Equity 30D"]) {
      expect(c.text(label), label).toContain("USDT");
      expect(c.text(label), label).not.toMatch(/\d\.\d{5,}/);
      expect(c.text(label), label).not.toContain("Source-reported");
    }
    // the honest basis is in the tooltip of the figure, not a line of words in the cell
    expect(c.container.querySelector("td[data-l=\"Net PnL\"] [title*=\"Source-reported, not TS-qualified\"]")).not.toBeNull();
  });

  it("a negative figure keeps its sign and no plus; an eight-decimal source value is rounded for display only", () => {
    const c = cells({
      positionPnl: [{ currency: "USDT", realized: "-1234.56789012", unrealized: "0", net: "-1234.56789012" }],
      balances: [{ currency: "USDT", total: "0.12345678", free: "0.12345678", locked: "0" }],
    });
    expect(exact(c.numbers("Net PnL"))).toEqual(["-1234.56789012"]);
    expect(c.text("Net PnL")).toMatch(/^-1,234\.\d{2,4} USDT/);
    expect(exact(c.numbers("Equity 30D"))).toEqual(["0.12345678"]);
    expect(c.text("Net PnL")).not.toMatch(/^\+/);
  });

  it("two currencies are two lines; nothing is summed", () => {
    const c = cells({ allocations: [{ currency: "USDT", value: "1000.5" }, { currency: "EUR", value: "2.25" }] });
    expect(exact(c.numbers("Allocation"))).toEqual(["1000.5", "2.25"]);
    expect(c.text("Allocation")).toContain("USDT");
    expect(c.text("Allocation")).toContain("EUR");
  });

  it("a null or absent figure is the dash, never a formatted 0", () => {
    const none = cells({ allocations: [], balances: [], positionPnl: [] });
    for (const label of ["Allocation", "Net PnL", "Equity 30D"]) {
      expect(none.text(label), label).toMatch(/^\u2014/);
      expect(none.numbers(label), label).toHaveLength(0);
    }
    const marked = cells({
      metricsAvailability: { ...item.metricsAvailability, current_position_pnl: { state: "UNAVAILABLE", reasonCode: "SOURCE_LATEST_WINDOW_NOT_PUBLISHED" } },
    });
    expect(marked.text("Net PnL")).toMatch(/^\u2014/);
    expect(marked.numbers("Net PnL")).toHaveLength(0);
  });
});
