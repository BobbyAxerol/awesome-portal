/**
 * Alpha Fleet parity with the research portal, on the fleet-read (list) lens, from data the read already carries. Each block is one
 * parity item; nothing here invents a figure: where the read carries nothing, the cell or chip says "Not published" or is absent.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SLOW } from "../../waitsTestUtil";

import { alphaFleet } from "../../../../../e2e/bffDouble";
import type { AlphaFleetQuery, ExecutionApi } from "../../../api/ports";
import { readAlphaFleet } from "../../../api/profileRead";
import FleetScreen from "./index";
import { openFilters, openNotes } from "./datasetDouble.testbase";

afterEach(cleanup);

function makeApi(extra: Record<string, unknown> = {}) {
  const getAlphaFleet = vi.fn(async (query: AlphaFleetQuery = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(key, String(value));
    const envelope = readAlphaFleet(alphaFleet(params).body);
    return envelope ? { ok: true as const, value: envelope } : { ok: false as const, status: "unavailable" as const, reason: "UNREADABLE" };
  });
  return { api: { getAlphaFleet, ...extra } as unknown as ExecutionApi, getAlphaFleet };
}

const mount = (api: ExecutionApi, entry = "/execution/fleet") =>
  render(<MemoryRouter initialEntries={[entry]}><FleetScreen api={api} /></MemoryRouter>);
const table = () => screen.getByRole("table", { name: "Alpha fleet" });
const rows = () => within(table()).getAllByRole("row").slice(1);
const cell = (row: HTMLElement, label: string) => row.querySelector(`td[data-l='${label}']`)?.textContent ?? "";
const ready = async () => {
  await screen.findByRole("table", { name: "Alpha fleet" }, SLOW);
  openFilters();
  openNotes();
};

describe("(1) Portfolio filter beside Health", () => {
  it("is offered on the fleet read, built from the portfolios of the loaded rows", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    expect(screen.getAllByRole("button", { name: "Portfolio" }).length).toBeGreaterThan(0);
  });

  it("narrows the loaded rows to the chosen portfolio, says so in the count line, and never asks the server for it", async () => {
    const { api, getAlphaFleet } = makeApi();
    mount(api, "/execution/fleet?portfolio=Main");
    await ready();
    const shown = rows();
    expect(shown.length).toBeGreaterThan(0);
    for (const row of shown) expect(cell(row, "Portfolios")).toContain("Main");
    expect(screen.getByText(/The server has no portfolio filter, so this one narrows the loaded rows/)).toBeTruthy();
    for (const [query] of getAlphaFleet.mock.calls) expect(JSON.stringify(query)).not.toContain("portfolio");
  });

  it("a portfolio nobody is in shows the empty block with a way back, not a false zero", async () => {
    const { api } = makeApi();
    mount(api, "/execution/fleet?portfolio=No-such-portfolio");
    await ready();
    expect(screen.getByText("No alphas match these filters.")).toBeTruthy();
  });
});

describe("(2) domain legend and per-domain chips", () => {
  it("prints the legend line and one chip per domain with its alpha count and the read's own As of", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    expect(screen.getByTestId("domain-legend").textContent).toBe("Domain: REAL Real-funded · PAPER Paper · SIM Sandbox. Never added across domains.");
    const chips = within(screen.getByTestId("domain-chips"));
    for (const id of ["real", "paper", "sandbox"]) expect(chips.getByTestId(`domain-count-${id}`).textContent).toMatch(/^(~?\d+ alphas?|Not available)$/);
    // One read, one time: every chip carries the read's As of or says it is not published; never a time made up per domain.
    const times = [...screen.getByTestId("domain-chips").querySelectorAll(".exec-fleet-env-asof")].map((node) => node.textContent ?? "");
    expect(times).toHaveLength(3);
    expect(new Set(times).size).toBe(1);
    expect(times[0]).toMatch(/^(As of .+|As of \u2014)$/);
  });

  it("a count the summary does not state is Not available, never a zero", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    for (const node of screen.getAllByTestId(/^domain-count-/)) expect(node.textContent).not.toMatch(/^0\b/);
  });
});

describe("(3) In stage column", () => {
  it("is a column, and every cell is the dash with its reason in the tooltip: the fleet read carries no stage entry time", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    expect(within(table()).getAllByRole("columnheader").map((h) => h.textContent)).toContain("In stage");
    for (const row of rows()) {
      const text = cell(row, "In stage");
      expect(text).toBe("\u2014");
      expect(row.querySelector("td[data-l='In stage'] .exec-fleet-dash")?.getAttribute("title")).toContain("no stage entry time");
      expect(text).not.toMatch(/\d+ days?/);
    }
  });
});

describe("(4) FRESH / STALE chip beside Health", () => {
  it("every row carries the read's own freshness word beside its health, the same one the page prints", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    const words = rows().map((row) => cell(row, "Health"));
    for (const text of words) expect(text).toMatch(/Fresh|Stale|Unknown|Aging/);
    // One read, one freshness: no row can say Fresh while another says Stale.
    expect(new Set(rows().map((row) => /Stale/.test(cell(row, "Health")))).size).toBe(1);
  });
});

describe("(5) Equity 30D sparkline", () => {
  const alphaIds = (): string[] => readAlphaFleet(alphaFleet(new URLSearchParams()).body)!.page.rows.map((row) => row.alphaId);
  const spark = (row: HTMLElement) => row.querySelector("td[data-l='Equity 30D'] .exec-fleet-spark");

  it("draws a line only for an alpha with a published series in exactly one environment; the other rows show the dash", async () => {
    const [first] = alphaIds();
    const getEquitySparklines = vi.fn(async (environment?: string) =>
      ({ ok: true as const, value: environment === "paper" ? { [first!]: [100, 101, 103, 102] } : {} }));
    const { api } = makeApi({ getEquitySparklines });
    mount(api);
    await ready();
    await waitFor(() => expect(spark(rows()[0]!)).not.toBeNull(), SLOW);
    expect(rows().slice(1).every((row) => spark(row) === null)).toBe(true);
    expect(rows()[1]!.querySelector("td[data-l='Equity 30D'] .exec-fleet-dash")).not.toBeNull();
    // Every environment is read apart; nothing is merged.
    expect(getEquitySparklines.mock.calls.map(([environment]) => environment).sort()).toEqual(["live", "paper", "sandbox"]);
  });

  it("never draws a line from one point, from an alpha in two environments, or from a failed read", async () => {
    const [first, second] = alphaIds();
    const getEquitySparklines = vi.fn(async (environment?: string) => {
      if (environment === "live") return { ok: false as const, status: "unavailable" as const, reason: "UPSTREAM" };
      return { ok: true as const, value: environment === "paper" ? { [first!]: [100, 101], [second!]: [5] } : { [first!]: [200, 201] } };
    });
    const { api } = makeApi({ getEquitySparklines });
    mount(api);
    await ready();
    await waitFor(() => expect(rows()[0]!.querySelector("td[data-l='Equity 30D'] .exec-fleet-dash")).not.toBeNull(), SLOW);
    expect(rows().every((row) => spark(row) === null)).toBe(true);
  });

  it("makes no read, and says nothing, when the port has no sparkline read", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    expect(rows().every((row) => spark(row) === null)).toBe(true);
  });
});

describe("research layout: Manager columns and facets are present without the Manager dataset", () => {
  it("has QBTS, MDD and Winrate columns whose cells are the dash, and the facet row as disabled controls", async () => {
    const { api } = makeApi();
    mount(api);
    await ready();
    const headers = within(table()).getAllByRole("columnheader").map((h) => h.textContent);
    for (const name of ["Alpha", "Portfolios", "Stage", "In stage", "QBTS", "Allocation", "Net PnL", "MDD", "Winrate", "Equity 30D", "Health"]) expect(headers).toContain(name);
    for (const row of rows()) for (const label of ["QBTS", "MDD", "Winrate"]) {
      const dash = row.querySelector(`td[data-l='${label}'] .exec-fleet-dash`);
      expect(dash?.textContent, label).toBe("—");
      expect(dash?.getAttribute("title")).toContain("Manager dataset");
    }
    const listFacets = screen.getByTestId("list-facets");
    expect((within(listFacets).getByRole("button", { name: "Venue" }) as HTMLButtonElement).disabled).toBe(false);
    expect((within(listFacets).getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(false);
    expect((within(listFacets).getByRole("button", { name: "Source, not available" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(listFacets).getByRole("button", { name: "Ranges, not available" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(listFacets).getByRole("button", { name: "Compare selected" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
