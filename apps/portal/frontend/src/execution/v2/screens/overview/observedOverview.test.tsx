/**
 * Overview with the Core Observed fallback (slice 3). Same harness as overview.test.tsx (BFF double, series route unpublished).
 * Observed bodies are the canonical TEST_ONLY_SYNTHETIC fixtures. The build key is injected through the `observed` prop; with it off
 * (or unset, the default build) the screen must be identical to today and must not even ask.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetOverviewDouble, setOverviewDoubleVariants } from "../../../../../e2e/bffDoubleOverview";
import type { ExecutionApi, Result } from "../../../api/ports";
import { httpApi, serveDoubles } from "../../../../../e2e/screensV2Harness";
import { OBSERVED_CODES, readObservedOverview, type ObservedOverview } from "../../readers/observedOverview";
import { loadCanonical } from "../../testkit/loadCanonical";
import { newSeriesDouble, wrapFetch } from "../series/seriesDouble.testbase";
import { sessionOf } from "../alpha/testApi";
import OverviewScreen from "./index";
import { DASH } from "../../testkit/absent";

const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../../../auth/session", () => ({ useSession: () => session.current }));

const cases = loadCanonical<{ cases: Record<string, unknown> }>("execution-observed-read.synthetic.valid.json").cases;
const body = (name: string): ObservedOverview => readObservedOverview(cases[name]) as ObservedOverview;

beforeEach(() => {
  session.current = { ...sessionOf(["governance.r1.read"]), principal: null };
  resetOverviewDouble();
  setOverviewDoubleVariants({ fleet: "multi-currency" });
  serveDoubles();
  vi.stubGlobal("fetch", wrapFetch(globalThis.fetch, newSeriesDouble("unavailable")));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const withObserved = (answer: Result<ObservedOverview>) => {
  const getObservedOverview = vi.fn(async () => answer);
  return { api: { ...httpApi(), withReadSignal: undefined, getObservedOverview } as ExecutionApi, getObservedOverview };
};
const refused = (httpStatus: number, code: string): Result<ObservedOverview> => ({ ok: false, status: "unavailable", reason: `${code}: refused`, httpStatus, code });

const mount = (api: ExecutionApi, observed?: boolean) =>
  render(<MemoryRouter initialEntries={["/execution"]}><OverviewScreen api={api} sseFactory={null} {...(observed === undefined ? {} : { observed })} /></MemoryRouter>);
const loaded = async () => {
  await screen.findByRole("heading", { name: /^Overview/ });
  await waitFor(() => {
    expect(screen.queryByRole("status", { name: /^Loading/ })).toBeNull();
    expect(document.body.textContent).not.toContain("acknowledgement: reading");
  });
};
const kpi = (label: string) => [...screen.getByLabelText("Fund figures").querySelectorAll(".exec-blk-kpi")].find((n) => n.querySelector("dt")?.textContent === label) as HTMLElement;
const value = (label: string) => kpi(label).querySelector(".exec-blk-kpi-value")?.textContent ?? "";
const note = (label: string) => kpi(label).querySelector(".exec-blk-kpi-note")?.textContent ?? "";
const trustStrip = () => screen.queryByTestId("overview-trust-strip");
const tilesHtml = () => screen.getByLabelText("Fund figures").innerHTML + screen.getByRole("table", { name: "Capital" }).innerHTML;
const LABEL = "Observed, not TS-qualified";

describe("observed OFF (the default build)", () => {
  it("asks nothing and renders the same page whether the prop is unset or false", async () => {
    const unset = withObserved({ ok: true, value: body("paper") });
    const first = mount(unset.api);
    await loaded();
    const htmlUnset = tilesHtml();
    first.unmount();
    const off = withObserved({ ok: true, value: body("paper") });
    mount(off.api, false);
    await loaded();
    expect(unset.getObservedOverview).not.toHaveBeenCalled();
    expect(off.getObservedOverview).not.toHaveBeenCalled();
    expect(tilesHtml()).toBe(htmlUnset);
    expect(document.body.textContent).not.toContain(LABEL);
    expect(value("NAV")).toBe(DASH);
  });
});

describe("observed ON", () => {
  it("populated: NAV and cumulative Net PnL are filled and labelled once in the trust strip; the zero is a zero; Return and Drawdown stay Not available with no series", async () => {
    const { api, getObservedOverview } = withObserved({ ok: true, value: body("paper") });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(value("NAV")).toContain("20,000.00"));
    expect(getObservedOverview).toHaveBeenCalledWith({ environment: "paper" });
    expect(value("NAV")).toContain("USD");
    expect(trustStrip()?.textContent).toContain(LABEL);
    expect(value("Net PnL")).toBe("0.00 USD");
    expect(note("Net PnL")).toContain("As of");
    expect(note("Net PnL")).not.toMatch(/Window|7D|30D|90D/);
    for (const label of ["Return", "Drawdown"]) {
      expect(value(label)).toContain("—");
      expect(value(label)).not.toMatch(/\d/);
    }
    // the Capital NAV row renders the spaced money figure
    expect(screen.getByRole("table", { name: "Capital" }).textContent).toContain("20,000.00 USD");
  });

  it("partial: a PARTIAL or STALE figure carries its qualifier", async () => {
    const { api } = withObserved({ ok: true, value: body("retained") });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(trustStrip()?.textContent).toContain(LABEL));
    expect(trustStrip()?.textContent).toMatch(/Partial|Stale/);
  });

  it("unavailable census: everything is Not available, no number", async () => {
    const { api } = withObserved({ ok: true, value: body("unavailable") });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(trustStrip()?.textContent).toContain(LABEL));
    for (const label of ["NAV", "Net PnL", "Return", "Drawdown"]) { expect(value(label)).toContain("—"); expect(value(label)).not.toMatch(/\d/); }
  });

  it.each([
    ["404 lane off", refused(404, OBSERVED_CODES.laneOff)],
    ["404 not available", refused(404, OBSERVED_CODES.notAvailable)],
    ["409 SCOPED_V2", refused(409, OBSERVED_CODES.scoped)],
    ["409 access changed twice", refused(409, OBSERVED_CODES.accessChanged)],
    ["503", refused(503, "CAPABILITY_UNAVAILABLE")],
  ])("%s degrades to today's Not published with no error text", async (_name, answer) => {
    const { api, getObservedOverview } = withObserved(answer);
    mount(api, true);
    await loaded();
    await waitFor(() => expect(getObservedOverview).toHaveBeenCalled());
    expect(value("NAV")).toBe(DASH);
    expect(value("Net PnL")).toBe(DASH);
    expect(document.body.textContent).not.toContain(LABEL);
    expect(document.body.textContent).not.toMatch(/EXECUTION_OBSERVED|EXECUTION_READ_ACCESS|SCOPED/);
  });

  it("a malformed answer (the port returns unavailable) degrades the same way", async () => {
    const { api } = withObserved({ ok: false, status: "unavailable", reason: "The Core Observed overview response could not be read." });
    mount(api, true);
    await loaded();
    expect(value("NAV")).toBe(DASH);
    expect(document.body.textContent).not.toContain("could not be read");
  });

  it("a port without the method asks nothing and shows today's page", async () => {
    mount({ ...httpApi(), withReadSignal: undefined, getObservedOverview: undefined } as unknown as ExecutionApi, true);
    await loaded();
    expect(value("NAV")).toBe(DASH);
  });

  it("retries once after transient 503 ACCESS_RETRY_REQUIRED and renders figures", async () => {
    const getObservedOverview = vi
      .fn()
      .mockResolvedValueOnce(refused(503, "ACCESS_RETRY_REQUIRED"))
      .mockResolvedValueOnce({ ok: true, value: body("paper") });
    mount({ ...httpApi(), withReadSignal: undefined, getObservedOverview } as ExecutionApi, true);
    await loaded();
    await waitFor(() => expect(value("NAV")).toContain("20,000.00"), { timeout: 2000 });
    expect(trustStrip()?.textContent).toContain(LABEL);
    expect(getObservedOverview).toHaveBeenCalledTimes(2);
  });

  it("stops after one retry if transient 503 EXECUTION_READ_AUTHORITY_UNAVAILABLE persists", async () => {
    const { api, getObservedOverview } = withObserved(refused(503, "EXECUTION_READ_AUTHORITY_UNAVAILABLE"));
    mount(api, true);
    await loaded();
    await waitFor(() => expect(getObservedOverview).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(value("NAV")).toBe(DASH);
    expect(document.body.textContent).not.toContain(LABEL);
    expect(document.body.textContent).not.toMatch(/ACCESS_RETRY_REQUIRED|EXECUTION_READ_AUTHORITY_UNAVAILABLE/);
  });
});

describe("observed ON: money formatting is the qualified cells' formatter", () => {
  it("a 17-decimal source value is grouped and cut by the qualified formatter, the currency is its own unit span; the exact value is the title", async () => {
    const wide = structuredClone(cases.paper) as { figures: { figure_id: string; value: string | null }[] };
    wide.figures.find((f) => f.figure_id === "NAV")!.value = "779218.40422916799456304";
    wide.figures.find((f) => f.figure_id === "NET_PNL")!.value = "-781.59577083200543696";
    const { api } = withObserved({ ok: true, value: readObservedOverview(wide) as ObservedOverview });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(value("NAV")).toContain("779"));
    expect(value("NAV")).toBe("779,218.40 USD");
    expect(value("NAV")).not.toContain("404229");
    expect(kpi("NAV").querySelector(".exec-ov-unit")?.textContent?.trim()).toBe("USD");
    expect(value("Net PnL")).toMatch(/^-781\.\d{2,4} USD$/);
    expect(kpi("NAV").querySelector("[title]")?.getAttribute("title")).toContain("779218.40422916799456304");
  });
  it("paper fixture NAV reads like the qualified cells and a null stays Not available", async () => {
    const { api } = withObserved({ ok: true, value: body("paper") });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(value("NAV")).toContain("20,000.00"));
    expect(value("NAV")).toBe("20,000.00 USD");
    expect(value("Return")).toContain("—");
  });
});

describe("observed ON: the four TS caveats, no margin, lane off", () => {
  it("paper: test data and consolidated caveats live in the top trust strip instead of repeating inside every tile", async () => {
    const { api } = withObserved({ ok: true, value: body("paper") });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(trustStrip()?.textContent).toContain(LABEL));
    expect(trustStrip()?.textContent).toContain("Paper funds: test data");
    const stripBtn = trustStrip()?.querySelector("button[aria-expanded]");
    expect(stripBtn).toBeTruthy();
  });
  it("sandbox: the Paper-only lines are not printed", async () => {
    const sandbox = structuredClone(cases.paper) as { environment: string };
    sandbox.environment = "sandbox";
    const { api } = withObserved({ ok: true, value: readObservedOverview(sandbox) as ObservedOverview });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(trustStrip()?.textContent).toContain(LABEL));
    expect(trustStrip()?.textContent).not.toContain("Paper funds");
    expect(trustStrip()?.textContent).not.toContain("not netted");
  });
  it("no margin or buying power can render from an Observed payload: the reader refuses such a key or figure", async () => {
    const withKey = structuredClone(cases.paper) as { figures: Record<string, unknown>[] };
    withKey.figures[0].margin_initial = "0";
    expect(readObservedOverview(withKey)).toBeNull();
    const withFigure = structuredClone(cases.paper) as { figures: Record<string, unknown>[] };
    withFigure.figures[0].figure_id = "MARGIN_INITIAL";
    expect(readObservedOverview(withFigure)).toBeNull();
    const top = structuredClone(cases.paper) as Record<string, unknown>;
    top.buying_power = "1";
    expect(readObservedOverview(top)).toBeNull();
    const { api } = withObserved({ ok: true, value: body("paper") });
    mount(api, true);
    await loaded();
    await waitFor(() => expect(trustStrip()?.textContent).toContain(LABEL));
    for (const label of ["NAV", "Net PnL", "Return", "Drawdown"]) expect(kpi(label).textContent).not.toMatch(/margin|buying power/i);
    expect(screen.getByRole("table", { name: "Capital" }).textContent).not.toMatch(/margin|buying power/i);
  });
  it("key in the manifest but server lane OFF (404): the Overview renders exactly as with the key off", async () => {
    const off = withObserved({ ok: true, value: body("paper") });
    const first = mount(off.api, false);
    await loaded();
    const expected = tilesHtml() + document.body.textContent;
    first.unmount();
    const lane = withObserved(refused(404, OBSERVED_CODES.laneOff));
    mount(lane.api, true);
    await loaded();
    await waitFor(() => expect(lane.getObservedOverview).toHaveBeenCalled());
    expect(tilesHtml() + document.body.textContent).toBe(expected);
  });

  it("marks 12-char NAV as compact-responsive so it never clips and hydrates lifetime Capital rows", async () => {
    const bigNav = structuredClone(cases.paper) as { figures: Array<Record<string, unknown>> };
    bigNav.figures.find((f) => f.figure_id === "NAV")!.value = "1339547.71";
    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async () => ({ ok: true as const, value: readObservedOverview(bigNav) as ObservedOverview })),
      getObservedPortfolios: vi.fn(async () => ({
        ok: true as const,
        value: {
          environment: "paper",
          profileId: "PAPER_OKX_SWAP",
          window: "30d" as const,
          asOfMs: Date.parse("2026-12-06T12:00:00Z"),
          portfolios: [{
            portfolioId: "pf_1",
            name: "crossec-v1-paper",
            baseCurrency: "USDT",
            owner: null,
            environments: ["paper"],
            state: "ACTIVE",
            nav: "1339547.71",
            netPnl: "8648.49",
            realizedPnl: "8306.56",
            activeRealizedPnl: "-794.22",
            archivedRealizedPnl: "9100.78",
            lifetimeRealizedPnl: "8306.56",
            unrealizedPnl: "341.93",
            returnedPrincipal: "600000",
            returnedRealizedPnl: "9100.78",
            netExternalFlows: "1330899.22",
            returnFraction: "0.0036",
            maxDrawdownFraction: "-0.0053",
            concentrationFraction: "0.75",
            observedScore: { score: "72.0", band: "MODERATE" },
            allocatedTotal: "1280000",
            balanceTotal: "1339205.78",
            balanceFree: "1339205.78",
            balanceLocked: "0",
            windowDays: 30,
            sourceKind: "CORE_OBSERVED" as const,
            capitalFlow: {
              currency: "USDT",
              initialFunds: "760000",
              addedFunds: "1180000",
              returnedCapital: "609100.78",
              returnedPrincipal: "600000",
              returnedRealizedPnl: "9100.78",
              netExternalFlows: "1330899.22",
              nav: "1339547.71",
              realizedPnl: "8306.56",
              activeRealizedPnl: "-794.22",
              archivedRealizedPnl: "9100.78",
              lifetimeRealizedPnl: "8306.56",
              unrealizedPnl: "341.93",
              netPnl: "8648.49",
              budget: "1280000",
              allocatedTotal: "1280000",
              balanceTotal: "1339205.78",
              alphas: [],
            },
          }],
        },
      })),
    };
    mount(api, true);
    await loaded();
    await waitFor(() => expect(value("NAV")).toContain("1,339,547.71"));
    expect(kpi("NAV").querySelector(".exec-ov-fig")?.getAttribute("data-long")).toBe("true");
    expect(value("Realized PnL")).toContain("+8,306.56");
    expect(kpi("Realized PnL").textContent).toContain("-794.22");
    expect(kpi("Realized PnL").textContent).toContain("+9,100.78");
    expect(kpi("Unrealized PnL").textContent).toContain("+8,648.49");
    expect(kpi("Incidents & Attention")).toBeTruthy();
    const cap = screen.getByRole("table", { name: "Capital" }).textContent ?? "";
    expect(cap).toContain("760,000.00 USDT");
    expect(cap).toContain("609,100.78 USDT");
    expect(cap).toContain("1,330,899.22 USDT");
    expect(cap).toContain("+8,306.56 USDT");
    expect(cap).toContain("+8,648.49 USDT");
    expect(cap).toContain("1,339,205.78 USDT");
    expect(screen.getByLabelText("Observed capital utilization").textContent).toContain("100.0%");
    expect(kpi("NAV").getAttribute("data-accent")).toBe("nav");
  });

  it("keeps trust strip mounted without layout flicker when Refresh re-reads", async () => {
    const pending: { resolve: ((v: { ok: true; value: ObservedOverview }) => void) | null } = { resolve: null };
    let calls = 0;
    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async () => {
        calls += 1;
        if (calls === 1) return { ok: true as const, value: body("paper") };
        return new Promise<{ ok: true; value: ObservedOverview }>((resolve) => {
          pending.resolve = resolve;
        });
      }),
    };
    mount(api, true);
    await loaded();
    await waitFor(() => expect(trustStrip()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    // During in-flight re-read, the trust strip and NAV value stay mounted (zero vertical layout shift)
    expect(trustStrip()).not.toBeNull();
    expect(value("NAV")).toContain("20,000.00");
    pending.resolve?.({ ok: true, value: body("paper") });
    await waitFor(() => expect(calls).toBe(2));
  });

  it("renders signed KPI tones, live market beacon toggle, and observed capital meter", async () => {
    const signedObs = structuredClone(cases.paper) as { figures: Array<Record<string, unknown>> };
    const setFig = (id: string, val: string) => {
      const fig = signedObs.figures.find((f) => f.figure_id === id)!;
      fig.value = val;
      fig.availability = "AVAILABLE";
      fig.reason_code = null;
    };
    setFig("NET_PNL", "-768.38");
    setFig("RETURN", "0.0034");
    setFig("DRAWDOWN", "-0.0053");
    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async () => ({ ok: true as const, value: readObservedOverview(signedObs) as ObservedOverview })),
    };
    mount(api, true);
    await loaded();
    await waitFor(() => expect(value("Net PnL")).toContain("-768.38"));
    expect(kpi("Net PnL").getAttribute("data-accent")).toBe("negative");
    expect(kpi("Net PnL").querySelector(".exec-ov-num")?.getAttribute("data-tone")).toBe("negative");
    expect(kpi("Return").getAttribute("data-accent")).toBe("positive");
    expect(kpi("Return").querySelector(".exec-ov-num")?.getAttribute("data-tone")).toBe("positive");
    expect(value("Return")).toMatch(/^\+0\.34%/);
    expect(kpi("Drawdown").getAttribute("data-accent")).toBe("negative");
    expect(kpi("Drawdown").querySelector(".exec-ov-num")?.getAttribute("data-tone")).toBe("negative");

    const liveBtn = screen.getByRole("button", { name: /Auto 15 s/ });
    expect(liveBtn.querySelector(".exec-ov-beacon")?.getAttribute("data-live")).toBe("true");
    expect(document.querySelector(".exec-ov-v2")?.getAttribute("data-live-pulse")).toBe("true");
    fireEvent.click(liveBtn);
    expect(liveBtn.querySelector(".exec-ov-beacon")?.getAttribute("data-live")).toBe("false");
    expect(document.querySelector(".exec-ov-v2")?.getAttribute("data-live-pulse")).toBe("false");
  });

  it("treats fund-wide Budget & Headroom as Unbounded when any active portfolio is uncapped", async () => {
    const obs = structuredClone(cases.paper) as { figures: Array<Record<string, unknown>> };
    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async () => ({ ok: true as const, value: readObservedOverview(obs) as ObservedOverview })),
      getObservedPortfolios: vi.fn(async () => ({
        ok: true as const,
        value: {
          environment: "paper",
          profileId: "PAPER_OKX_SWAP",
          window: "90d" as const,
          asOfMs: Date.parse("2026-12-11T05:15:00Z"),
          portfolios: [
            {
              portfolioId: "pf_capped",
              name: "crossec-v1-paper",
              baseCurrency: "USDT",
              owner: null,
              environments: ["paper"],
              state: "ACTIVE",
              nav: "1260000",
              netPnl: "0",
              realizedPnl: "0",
              unrealizedPnl: "0",
              netExternalFlows: "1260000",
              returnFraction: "0",
              maxDrawdownFraction: "0",
              concentrationFraction: null,
              observedScore: null,
              approvedBudget: "1260000",
              allocatedTotal: "1260000",
              headroom: "0",
              balanceTotal: "1260000",
              balanceFree: "1260000",
              balanceLocked: "0",
              windowDays: 26,
              sourceKind: "CORE_OBSERVED" as const,
              capitalFlow: {
                currency: "USDT",
                initialFunds: "740000",
                addedFunds: "1120000",
                returnedCapital: "600000",
                netExternalFlows: "1260000",
                nav: "1260000",
                realizedPnl: "0",
                unrealizedPnl: "0",
                netPnl: "0",
                budget: "1260000",
                approvedBudget: "1260000",
                allocatedTotal: "1260000",
                headroom: "0",
                balanceTotal: "1260000",
                alphas: [],
              },
            },
            {
              portfolioId: "pf_uncapped",
              name: "dynamic-grid-v1-paper",
              baseCurrency: "USDT",
              owner: null,
              environments: ["paper"],
              state: "ACTIVE",
              nav: "80000",
              netPnl: "0",
              realizedPnl: "0",
              unrealizedPnl: "0",
              netExternalFlows: "70899.22",
              returnFraction: "0",
              maxDrawdownFraction: "0",
              concentrationFraction: null,
              observedScore: null,
              approvedBudget: null,
              allocatedTotal: "40000",
              headroom: null,
              balanceTotal: "80000",
              balanceFree: "80000",
              balanceLocked: "0",
              windowDays: 16,
              sourceKind: "CORE_OBSERVED" as const,
              capitalFlow: {
                currency: "USDT",
                initialFunds: "20000",
                addedFunds: "80000",
                returnedCapital: "29100.78",
                netExternalFlows: "70899.22",
                nav: "80000",
                realizedPnl: "0",
                unrealizedPnl: "0",
                netPnl: "0",
                budget: null,
                approvedBudget: null,
                allocatedTotal: "40000",
                headroom: null,
                balanceTotal: "80000",
                alphas: [],
              },
            },
          ],
        },
      })),
    };
    mount(api, true);
    await loaded();
    await waitFor(() => expect(screen.getByRole("table", { name: "Capital" }).textContent).toContain("1,300,000.00 USDT"));
    const capText = screen.getByRole("table", { name: "Capital" }).textContent ?? "";
    expect(capText).toContain("Unbounded");
    expect(capText).toContain("Partial cap 1,260,000.00 USDT · 1 uncapped");
    expect(screen.getByLabelText("Observed allocation ratio").textContent).toContain("Allocated vs Net funded");
  });

  it("populates Contributors from observed portfolios and active alphas when fund dataset is absent", async () => {
    const obs = structuredClone(cases.paper) as { figures: Array<Record<string, unknown>> };
    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async () => ({ ok: true as const, value: readObservedOverview(obs) as ObservedOverview })),
      getObservedPortfolios: vi.fn(async () => ({
        ok: true as const,
        value: {
          environment: "paper",
          profileId: "PAPER_OKX_SWAP",
          window: "90d" as const,
          asOfMs: Date.parse("2026-12-13T06:00:00Z"),
          portfolios: [
            {
              portfolioId: "b202-v203-paper-crossec-v1",
              name: "Crossec V1 Paper",
              baseCurrency: "USDT",
              owner: null,
              environments: ["paper"],
              state: "ACTIVE",
              nav: "999620.50",
              netPnl: "-379.50",
              returnFraction: "-0.0004",
              maxDrawdownFraction: "-0.0040",
              concentrationFraction: "1.0",
              observedScore: { score: "68.4", band: "MODERATE" },
              allocatedTotal: "750000",
              balanceTotal: "999620.50",
              balanceFree: "999620.50",
              balanceLocked: "0",
              windowDays: 90,
              sourceKind: "CORE_OBSERVED" as const,
              capitalFlow: {
                currency: "USDT",
                initialFunds: "600000",
                addedFunds: "400000",
                returnedCapital: "0",
                nav: "999620.50",
                budget: null,
                allocatedTotal: "750000",
                balanceTotal: "999620.50",
                alphas: [
                  {
                    alphaId: "crossec-ema-pfl-v2",
                    label: "Crossec EMA V2",
                    deploymentId: "dep-1",
                    accountId: "paper-okx-1",
                    venue: "OKX",
                    allocation: "500000",
                    nav: "499620.50",
                    balance: "499620.50",
                    netPnl: "-379.50",
                    initialFunds: "500000",
                    returnedCapital: "0",
                    isArchived: false,
                    stale: false,
                    effectiveAtMs: Date.parse("2026-12-13T06:00:00Z"),
                    sourceKind: "CORE_OBSERVED" as const,
                  },
                ],
              },
            },
            {
              portfolioId: "pf-secondary",
              name: "Grid Secondary",
              baseCurrency: "USDT",
              owner: null,
              environments: ["paper"],
              state: "ACTIVE",
              nav: "250120.00",
              netPnl: "120.00",
              returnFraction: "0.0005",
              maxDrawdownFraction: "0",
              concentrationFraction: "1.0",
              observedScore: null,
              allocatedTotal: "250000",
              balanceTotal: "250120.00",
              balanceFree: "250120.00",
              balanceLocked: "0",
              windowDays: 90,
              sourceKind: "CORE_OBSERVED" as const,
              capitalFlow: {
                currency: "USDT",
                initialFunds: "250000",
                addedFunds: "0",
                returnedCapital: "0",
                nav: "250120.00",
                budget: null,
                allocatedTotal: "250000",
                balanceTotal: "250120.00",
                alphas: [],
              },
            },
          ],
        },
      })),
    };
    mount(api, true);
    await loaded();
    const pfTable = await screen.findByTestId("observed-contributors-portfolios");
    expect(pfTable.textContent).toContain("Crossec V1 Paper");
    expect(pfTable.textContent).toContain("75.0% share");
    expect(pfTable.textContent).toContain("25.0% share");
    expect(pfTable.textContent).toContain("68.4");
    fireEvent.click(screen.getByRole("button", { name: "Alphas" }));
    const alphaTable = await screen.findByTestId("observed-contributors-alphas");
    expect(alphaTable.textContent).toContain("Crossec EMA V2");
    expect(alphaTable.textContent).toContain("100.0% share");
    expect(alphaTable.textContent).toContain("-379.50");
  });

  it("shows a factual banner when Sandbox has zero equity snapshots and offers a one-click switch to Paper", async () => {
    const emptySandbox = structuredClone(cases.unavailable) as {
      environment: string;
      projection: { profile_id: string };
    };
    emptySandbox.environment = "sandbox";
    emptySandbox.projection.profile_id = "SANDBOX_BINANCE_USDM";
    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async ({ environment }) => ({
        ok: true as const,
        value: readObservedOverview(environment === "sandbox" ? emptySandbox : cases.paper) as ObservedOverview,
      })),
      getObservedOverviewSeries: vi.fn(async ({ environment }) => ({
        ok: true as const,
        value: {
          environment,
          profileId: environment === "sandbox" ? "SANDBOX_BINANCE_USDM" : "PAPER_OKX_SWAP",
          window: "90d" as const,
          asOfMs: Date.parse("2026-12-16T04:32:00Z"),
          partitions: [],
        },
      })),
      getObservedPortfolios: vi.fn(async ({ environment }) => ({
        ok: true as const,
        value: {
          environment,
          profileId: environment === "sandbox" ? "SANDBOX_BINANCE_USDM" : "PAPER_OKX_SWAP",
          window: "90d" as const,
          asOfMs: Date.parse("2026-12-16T04:32:00Z"),
          portfolios: [],
        },
      })),
    };

    render(
      <MemoryRouter initialEntries={["/execution?env=sandbox"]}>
        <OverviewScreen api={api} sseFactory={null} observed={true} />
      </MemoryRouter>,
    );
    await loaded();
    const emptyNote = await screen.findByTestId("overview-empty-env-note");
    expect(emptyNote.textContent).toContain("No equity snapshots or funded accounts are published in Sandbox (SANDBOX_BINANCE_USDM) yet");
    fireEvent.click(emptyNote.querySelector("button")!);
    await waitFor(() => expect(value("NAV")).toContain("20,000.00"));
  });
});
