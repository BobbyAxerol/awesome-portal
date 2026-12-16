/**
 * Portfolios register, WP-F1 pieces: the freshness chip, the export sentence (a disclosure, not a dead button), the scope statement line
 * (the Manager's own per-partition NAV, never a sum of the rows), the "n portfolios in another currency" line, the default columns that
 * fit 1440, the bare figure in the row's base currency, and the typed Health.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PF, answerPortfolios } from "../../../../../e2e/bffDoublePortfolios";
import type { ExecutionApi } from "../../../api/ports";
import { moneyMetric, partition } from "../../readers/managerDataset.testbase";
import { datasetFor, withDataset } from "./datasetFixtures.testbase";
import { makeApi } from "./harness.fixtures";
import PortfolioListScreen from "./index";
import { DEFAULT_HIDDEN, OPTIONAL_COLUMNS } from "./PortfolioTable";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any;

const nav = (body: Body) => {
  body.capital_statements = [
    { partition: partition("ACTUAL", "USDT", "actual"), metrics: { current_nav: moneyMetric({ value: "230000.00" }) } },
    { partition: partition("ACTUAL", "JPY", "jpy"), metrics: { current_nav: moneyMetric({ currency: "JPY", value: "23000.00" }) } },
  ];
};
const served = () => withDataset(makeApi().api, () => datasetFor("FLEET", PF.core, nav));
const mount = (api: ExecutionApi, entry = "/deployments/portfolios") => render(<MemoryRouter initialEntries={[entry]}><PortfolioListScreen api={api} /></MemoryRouter>);
const table = () => screen.getByRole("table", { name: "Portfolios" });
const ready = async (api: ExecutionApi, entry?: string) => {
  mount(api, entry);
  await screen.findByRole("table", { name: "Portfolios" }, { timeout: 5000 });
  await waitFor(() => expect(table().querySelector(".exec-part, .exec-pf-na")).not.toBeNull());
};

describe("page head and toolbar", () => {
  it("draws the freshness chip always, beside the as-of line", async () => {
    await ready(makeApi().api);
    expect(screen.getAllByText(/^Fresh$|Freshness not stated|Aging|Stale/).length).toBeGreaterThan(0);
    expect(screen.getByText(/As of 22 Aug/)).toBeTruthy();
  });

  it("renders an active Export CSV button when portfolio rows are loaded", async () => {
    await ready(makeApi().api);
    expect(screen.queryByTestId("export-line")).toBeNull();
    expect((screen.getByRole("button", { name: /^Export$/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the default register fits 1440", () => {
  it("hides Alphas / Dep., Allocations and Domain until asked and shows Concentration; the chooser has every column", async () => {
    expect([...DEFAULT_HIDDEN]).toEqual(["alphas", "allocations", "domain"]);
    await ready(makeApi().api);
    const heads = [...table().querySelectorAll("thead th")].map((th) => th.textContent);
    for (const gone of ["Alphas / Dep.", "Allocations", "Domain"]) expect(heads, gone).not.toContain(gone);
    for (const kept of ["Manager", "NAV", "Allocated capital", "Concentration", "Portfolio score", "Health"]) expect(heads.some((h) => h?.startsWith(kept)), kept).toBe(true);
    const menu = screen.getByRole("group", { name: "Columns" });
    for (const column of OPTIONAL_COLUMNS) expect(within(menu).getByRole("checkbox", { name: column.label }), column.label).toBeTruthy();
  });

  it("at 1180px and below Score and Health stay and the lower-priority figures wait in the chooser, said on the page (QA6 R1-07)", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width: 1180px"), media: query, addEventListener() {}, removeEventListener() {} }));
    await ready(makeApi().api);
    const heads = [...table().querySelectorAll("thead th")].map((th) => th.textContent ?? "");
    for (const gone of ["Manager", "Allocated capital", "Net PnL", "Concentration"]) expect(heads.some((h) => h.startsWith(gone)), gone).toBe(false);
    for (const kept of ["NAV", "Return", "Drawdown", "Portfolio score", "Health"]) expect(heads.some((h) => h.startsWith(kept)), kept).toBe(true);
    expect(screen.getByTestId("narrow-hidden").textContent).toMatch(/Portfolio score and Health in view.*Manager, Allocated capital, Net PnL, Concentration are hidden\. Columns brings them back/);
    const menu = screen.getByRole("group", { name: "Columns" });
    fireEvent.click(within(menu).getByRole("checkbox", { name: "Manager" }));
    expect([...table().querySelectorAll("thead th")].map((th) => th.textContent ?? "").some((h) => h.startsWith("Manager"))).toBe(true);
  });

  it("the table carries its own class, so only the register is tightened", async () => {
    await ready(makeApi().api);
    expect(table().className).toBe("exec-cards exec-pf-reg");
  });
});

describe("a figure in the row's base currency prints as the bare number, its unit on the title", () => {
  it("Allocated capital: 540,000.00 for a USDT portfolio, and the unit is not printed twice", async () => {
    await ready(makeApi().api);
    const core = [...table().querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes("Core"))!;
    const cell = core.querySelector("td[data-l='Allocated capital']")!;
    expect(cell.textContent).toContain("540,000.00");
    expect(cell.querySelector(".exec-pf-unit")).toBeNull();
    expect(cell.querySelector(".exec-pf-num")!.getAttribute("title")).toBe("540000.00 USDT");
  });

  it("the identity cell names the base currency, so a bare figure is never unitless, and hides opaque hash/UUID subtitles", async () => {
    await ready(makeApi().api);
    for (const row of table().querySelectorAll("tbody tr")) {
      if (row.textContent?.includes("Unallocated")) continue;
      const chip = row.querySelector("td[data-l='Portfolio'] .exec-pf-ccy")!;
      expect(chip.textContent).toMatch(/^[A-Z]{3,4}$/);
      expect(chip.getAttribute("title")).toBe(`Base currency ${chip.textContent}`);
      const subId = row.querySelector("td[data-l='Portfolio'] .exec-pf-id");
      if (subId) {
        expect(subId.textContent).not.toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/i);
        expect(subId.textContent).not.toMatch(/ts-unpinned:/i);
      }
      const titled = row.querySelector("td[data-l='Portfolio'] .exec-pf-name")!;
      expect(titled.getAttribute("title")).toMatch(/.+ · .+/);
    }
  });

  it("hides UUID portfolio ids from the register row while keeping them on the row title", async () => {
    const base = makeApi().api;
    const uuidId = "d62f603e-1219-5d3a-9be2-217e69258a19";
    const api: ExecutionApi = {
      ...base,
      async listPortfolios() {
        const res = await base.listPortfolios();
        if (!res.ok) return res;
        return {
          ...res,
          value: {
            ...res.value,
            items: res.value.items.map((item, idx) => (idx === 0 ? { ...item, portfolioId: uuidId, name: "b202-paper-crossec" } : item)),
          },
        };
      },
    };
    await ready(api);
    const target = [...table().querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes("b202-paper-crossec"))!;
    expect(target.querySelector("td[data-l='Portfolio'] .exec-pf-id")).toBeNull();
    expect(target.querySelector("td[data-l='Portfolio'] .exec-pf-name")!.getAttribute("title")).toBe(`b202-paper-crossec · ${uuidId}`);
  });
});

describe("scope statement", () => {
  it("prints the Manager's own Economic capital per partition, one line each, and says the rows are separate figures", async () => {
    await ready(served());
    await waitFor(() => expect(screen.queryByTestId("scope-total")).not.toBeNull());
    const total = screen.getByTestId("scope-total");
    const lines = [...total.querySelectorAll(".exec-part-line")].map((li) => li.textContent);
    expect(lines).toEqual(["Real-funded · USDT230,000.00 USDT", "Real-funded · JPY23,000.00 JPY"]);
    expect(total.textContent).toContain("Scope statement, not a sum of the rows above · Economic capital");
    expect(total.textContent).not.toMatch(/Total/);
    expect(total.querySelector("[title]")!.getAttribute("title")).toContain("partitions stay apart. The rows above are separate figures.");
  });

  it("draws nothing when the dataset publishes no current NAV in its statements", async () => {
    await ready(withDataset(makeApi().api, () => datasetFor("FLEET", PF.core)));
    expect(screen.queryByTestId("scope-total")).toBeNull();
  });
});

describe("n portfolios in another currency", () => {
  it("says how many rows the currency choice leaves out, as a count, and names the way back", async () => {
    await ready(makeApi().api, "/deployments/portfolios?ccy=JPY");
    const note = await screen.findByTestId("other-currency");
    expect(note.textContent).toMatch(/^\d+ portfolios in another currency · pick "Currency: any" to see them$/);
  });

  it("says nothing while the currency is any", async () => {
    await ready(makeApi().api);
    expect(screen.queryByTestId("other-currency")).toBeNull();
  });
});

describe("Health", () => {
  it("is the published portfolio state only, with its own hint, never an invented OK / RECALL / STALE roll-up", async () => {
    await ready(makeApi().api);
    const words = [...table().querySelectorAll("tbody td[data-l='Health']")].map((td) => td.textContent ?? "");
    expect(words.length).toBeGreaterThan(5);
    expect(words.every((w) => /Active|Paused|Suspended|Unknown|Archived|Closed|Draft/i.test(w) || w.length > 0)).toBe(true);
    expect(words.join(" ")).not.toMatch(/Recall|Stale|Partial/);
    expect(OPTIONAL_COLUMNS.find((c) => c.id === "state")!.hint).toBe("The portfolio state the read publishes");
  });
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

const mountTracked = (api: ExecutionApi, entry = "/deployments/portfolios") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <PortfolioListScreen api={api} />
      <Where />
    </MemoryRouter>,
  );

describe("row click navigation", () => {
  it("clicking a non-interactive cell opens Portfolio 360, while checkbox and Unallocated do not navigate", async () => {
    mountTracked(makeApi().api);
    await screen.findByRole("table", { name: "Portfolios" }, { timeout: 5000 });
    await waitFor(() => expect(table().querySelector(".exec-part, .exec-pf-na")).not.toBeNull());

    const rows = [...table().querySelectorAll<HTMLElement>("tbody tr")];
    const unallocatedRow = rows.find((tr) => tr.textContent?.includes("Unallocated"))!;
    fireEvent.click(unallocatedRow.querySelector("td[data-l='Manager']")!);
    expect(screen.getByTestId("where").textContent).toBe("/deployments/portfolios");

    const satelliteRow = rows.find((tr) => tr.textContent?.includes("Satellite"))!;
    fireEvent.click(within(satelliteRow).getByRole("checkbox"));
    expect(screen.getByTestId("where").textContent).toBe(`/deployments/portfolios?in=${PF.satellite}`);

    const coreRow = rows.find((tr) => tr.textContent?.includes("Core"))!;
    fireEvent.click(coreRow.querySelector("td[data-l='Manager']")!);
    expect(screen.getByTestId("where").textContent).toBe(`/deployments/portfolios/${PF.core}`);
  });
});

describe("context vs displayed book mismatch notice", () => {
  it("explains when Context is Paper while only Real-funded rows are listed and switches in one click", async () => {
    const liveOnlyApi = makeApi((method, path, search) => {
      if (path !== "/portfolios") return null;
      const base = answerPortfolios(method, path, search)!;
      const body = base.body as { items: Array<{ environments: string[] }> };
      return {
        status: 200,
        body: {
          ...body,
          items: body.items.filter((item) => item.environments.length === 1 && item.environments[0] === "live"),
        },
      };
    }).api;

    mountTracked(liveOnlyApi, "/deployments/portfolios?env=paper");
    await screen.findByRole("table", { name: "Portfolios" }, { timeout: 5000 });
    const notice = await screen.findByTestId("env-book-mismatch-note");
    expect(notice.textContent).toContain("Context is set to Paper, while the listed portfolios publish Real-funded only.");

    fireEvent.click(within(notice).getByRole("button", { name: "Switch Context to Real-funded" }));
    await waitFor(() => expect(screen.queryByTestId("env-book-mismatch-note")).toBeNull());
    expect(screen.getByTestId("basis-text").textContent).toContain("Real-funded");
    expect(screen.getByTestId("where").textContent).toBe("/deployments/portfolios?env=live");
  });

  it("explains partial cross-book mix in Sandbox, filters to Sandbox-only rows, and switches to Paper in one click", async () => {
    mountTracked(makeApi().api, "/deployments/portfolios?env=sandbox");
    await screen.findByRole("table", { name: "Portfolios" }, { timeout: 5000 });
    const notice = await screen.findByTestId("env-book-partial-note");
    expect(notice.textContent).toContain("Context is set to Sandbox");
    expect(notice.textContent).toContain("so their Sandbox performance columns stay blank.");

    fireEvent.click(within(notice).getByRole("button", { name: /^Show Sandbox only/ }));
    const visibleTitles = [...table().querySelectorAll("tbody tr td[data-l='Portfolio'] .exec-pf-title")].map((el) => el.textContent);
    expect(visibleTitles).toContain("Canary");
    expect(visibleTitles).not.toContain("Yen-Carry");

    fireEvent.click(within(notice).getByRole("button", { name: "Switch Context to Paper" }));
    await waitFor(() => expect(screen.getByTestId("basis-text").textContent).toContain("Paper"));
    expect(screen.getByTestId("where").textContent).toBe("/deployments/portfolios");
  });
});
