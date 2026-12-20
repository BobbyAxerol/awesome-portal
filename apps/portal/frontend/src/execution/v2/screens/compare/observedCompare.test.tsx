import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PF, answerPortfolios } from "../../../../../e2e/bffDoublePortfolios";
import type { ExecutionApi } from "../../../api/ports";
import type { ObservedAlphaDetail, ObservedAlphas, ObservedPortfolios } from "../../readers/observedAnalytics";
import { makeApi, type Override } from "../portfolios/harness.fixtures";
import { startPreviewLane, endPreviewLane } from "../alpha/previewLane.testbase";
import CompareScreen from "./index";

afterEach(() => {
  cleanup();
  endPreviewLane();
});

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
};

const ORBIT = "pf_TEST_ONLY_orbit";
const withOrbit: Override = (method, path) => {
  if (method !== "GET" || path !== "/portfolios") return undefined;
  const answer = structuredClone(answerPortfolios("GET", "/portfolios")!) as {
    status: number;
    body: { items: Record<string, unknown>[] };
  };
  const satellite = answer.body.items.find((item) => item.portfolio_id === PF.satellite)!;
  answer.body.items.push({ ...satellite, portfolio_id: ORBIT, name: "Orbit" });
  return answer;
};

describe("Compare observed fallbacks and CompareCharts", () => {
  it("falls back to Core Observed portfolio series & scalars and renders all 3 analytical charts", async () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const t1 = Date.parse("2026-12-10T00:00:00Z");
    const base = makeApi(withOrbit).api;
    const obsPortfolios: ObservedPortfolios = {
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      portfolios: [
        {
          portfolioId: PF.satellite,
          name: "Satellite",
          baseCurrency: "USDT",
          owner: null,
          environments: ["paper"],
          state: "ACTIVE",
          nav: "1339547.71",
          netPnl: "8648.49",
          realizedPnl: "8306.56",
          unrealizedPnl: "341.93",
          returnFraction: "0.0092",
          maxDrawdownFraction: "-0.0053",
          concentrationFraction: "0.65",
          winRatePct: "77.8",
          observedScore: { score: "72.04", band: "MODERATE" },
          allocatedTotal: "1280000",
          balanceTotal: "1339205.78",
          balanceFree: "1339205.78",
          balanceLocked: "0",
          windowDays: 30,
          sourceKind: "CORE_OBSERVED",
          capitalFlow: {
            currency: "USDT",
            initialFunds: "760000",
            addedFunds: "1180000",
            returnedCapital: "609100.78",
            nav: "1339547.71",
            budget: "1280000",
            allocatedTotal: "1280000",
            balanceTotal: "1339205.78",
            alphas: [],
          },
          series: [
            { tsMs: t0, nav: "1330899.22", netPnl: "0", returnFraction: "0", drawdownFraction: "0" },
            { tsMs: t1, nav: "1339547.71", netPnl: "8648.49", returnFraction: "0.0092", drawdownFraction: "-0.0053" },
          ],
        },
        {
          portfolioId: ORBIT,
          name: "Orbit",
          baseCurrency: "USDT",
          owner: null,
          environments: ["paper"],
          state: "ACTIVE",
          nav: "82000.00",
          netPnl: "2000.00",
          realizedPnl: "1500.00",
          unrealizedPnl: "500.00",
          returnFraction: "0.0250",
          maxDrawdownFraction: "-0.0120",
          concentrationFraction: "1.0",
          winRatePct: "60.0",
          observedScore: { score: "81.50", band: "STRONG" },
          allocatedTotal: "80000",
          balanceTotal: "81500.00",
          balanceFree: "81500.00",
          balanceLocked: "0",
          windowDays: 30,
          sourceKind: "CORE_OBSERVED",
          capitalFlow: {
            currency: "USDT",
            initialFunds: "80000",
            addedFunds: "0",
            returnedCapital: "0",
            nav: "82000.00",
            budget: "80000",
            allocatedTotal: "80000",
            balanceTotal: "81500.00",
            alphas: [],
          },
          series: [
            { tsMs: t0, nav: "80000.00", netPnl: "0", returnFraction: "0", drawdownFraction: "0" },
            { tsMs: t1, nav: "82000.00", netPnl: "2000.00", returnFraction: "0.0250", drawdownFraction: "-0.0120" },
          ],
        },
      ],
    };

    const api: ExecutionApi = {
      ...base,
      getManagerSeries: vi.fn(async () => ({ ok: false as const, status: "unavailable" as const, reason: "UNPUBLISHED" })),
      getManagerDataset: vi.fn(async () => ({ ok: false as const, status: "unavailable" as const, reason: "UNPUBLISHED" })),
      getObservedPortfolios: vi.fn(async () => ({ ok: true as const, value: obsPortfolios })),
    };

    render(
      <MemoryRouter initialEntries={[`/deployments/compare?in=${PF.satellite},${ORBIT}`]}>
        <CompareScreen api={api} />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getAllByTestId("compare-line")).toHaveLength(2));
    await waitFor(() => {
      expect(api.getManagerSeries).toHaveBeenCalled();
      expect(api.getManagerDataset).toHaveBeenCalled();
    });
    await settle();
    expect(screen.getByTestId("basis-caption").textContent).toContain("Core Observed");

    const metrics = screen.getByRole("table", { name: "Metrics" });
    expect(metrics.textContent).toContain("1,339,547.71");
    expect(metrics.textContent).toContain("+8,648.49");
    expect(metrics.textContent).toContain("Realized PnL");
    expect(metrics.textContent).toContain("Winrate");
    expect(metrics.textContent).toContain("77.8");

    expect(screen.getByTestId("compare-frontier-chart")).toBeTruthy();
    expect(screen.getByTestId("compare-normalized-chart")).toBeTruthy();
    expect(screen.getByTestId("compare-fingerprint-chart")).toBeTruthy();

    fireEvent.click(within(screen.getByTestId("compare-normalized-chart")).getByRole("button", { name: "Underwater DD" }));
    expect(screen.getByRole("heading", { name: "Underwater Drawdown" })).toBeTruthy();
    await settle();
  });

  it("wires AlphaCompare observed series/metrics when Manager dataset has no rows and suppresses alpha-idle", async () => {
    const lane = startPreviewLane();
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const t1 = Date.parse("2026-12-10T00:00:00Z");
    const mkAlpha = (alphaId: string, label: string, netPnl: string, retFrac: string, ddFrac: string, score: string): ObservedAlphas["alphas"][number] => ({
      alphaId,
      label,
      portfolioId: PF.satellite,
      portfolioName: "Satellite",
      deploymentId: `dep-${alphaId}`,
      accountId: `acc-${alphaId}`,
      venue: "OKX",
      currency: "USDT",
      lifecycle: "ACTIVE",
      health: "HEALTHY",
      healthSource: "CORE_OBSERVED",
      allocation: "50000",
      nav: "52000",
      netPnl,
      realizedPnl: netPnl,
      unrealizedPnl: "0",
      actualFees: "5",
      funding: "1",
      exposure: "1000",
      initialFunds: "50000",
      returnedCapital: "0",
      maxDrawdownFraction: ddFrac,
      returnFraction: retFrac,
      winRatePct: "70.0",
      equityEndValue: "52000",
      windowDays: 30,
      fillsCount: 10,
      ordersCount: 10,
      observedScore: {
        score,
        band: "STRONG",
        components: { returnComponent: "80", drawdownComponent: "80", winrateComponent: "70", sampleComponent: "60" },
      },
      regimeFit: null,
      researchEvidence: { state: "UNLINKED", runId: null, datasetId: null, status: null, note: "" },
      spark: [50000, 52000],
      metricSources: {},
    });

    const obsAlphas: ObservedAlphas = {
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      s7Sequence: 1,
      alphas: [
        mkAlpha("alpha_scale_001", "Alpha One", "2000.00", "0.0400", "-0.0100", "82.10"),
        mkAlpha("alpha_scale_002", "Alpha Two", "1200.00", "0.0240", "-0.0050", "76.50"),
      ],
    };

    const mkDetail = (alpha: ObservedAlphas["alphas"][number]): ObservedAlphaDetail => ({
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      s7Sequence: 1,
      alpha,
      series: [
        { tsMs: t0, equity: "50000", netPnl: "0", drawdownFraction: "0" },
        { tsMs: t1, equity: "52000", netPnl: alpha.netPnl ?? "0", drawdownFraction: alpha.maxDrawdownFraction ?? "0" },
      ],
    });

    const api: ExecutionApi = {
      ...lane.api,
      withReadSignal: undefined,
      getManagerSeries: vi.fn(async () => ({ ok: false as const, status: "unavailable" as const, reason: "UNPUBLISHED" })),
      getObservedAlphas: vi.fn(async () => ({ ok: true as const, value: obsAlphas })),
      getObservedAlphaDetail: vi.fn(async (alphaId: string) => {
        const hit = obsAlphas.alphas.find((a) => a.alphaId === alphaId) ?? obsAlphas.alphas[0]!;
        return { ok: true as const, value: mkDetail(hit) };
      }),
    };

    render(
      <MemoryRouter initialEntries={["/deployments/compare?kind=alpha&env=live&in=alpha_scale_001,alpha_scale_002"]}>
        <CompareScreen api={api} />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getAllByTestId("compare-line")).toHaveLength(2), { timeout: 4000 });
    expect(screen.queryByTestId("alpha-idle")).toBeNull();
    const table = within(screen.getByRole("table", { name: "Alpha metrics" }));
    expect(table.getAllByText(/1,200\.00/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("compare-frontier-chart")).toBeTruthy();
    expect(screen.getByTestId("compare-normalized-chart")).toBeTruthy();
    expect(screen.getByTestId("compare-fingerprint-chart")).toBeTruthy();
    await settle();
  });

  it("renders Core Observed alpha picker and charts even when getAlphaFleet returns unavailable", async () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const t1 = Date.parse("2026-12-11T00:00:00Z");
    const lane = startPreviewLane();
    const obsAlphas: ObservedAlphas = {
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      s7Sequence: null,
      alphas: [
        {
          alphaId: "alpha@v1@crossec-ema-pfl-v2",
          label: "crossec-ema-pfl-v2",
          portfolioId: "b202-v203-paper-crossec-v1",
          portfolioName: "crossec-v1-paper",
          deploymentId: "dep-v2",
          accountId: "acc-v2",
          venue: "OKX",
          currency: "USDT",
          lifecycle: "ACTIVE",
          health: "HEALTHY",
          healthSource: "CORE_OBSERVED",
          allocation: "1000000",
          nav: "1000499.29",
          balance: "999995.31",
          netPnl: "499.29",
          realizedPnl: "-4.69",
          unrealizedPnl: "503.98",
          actualFees: "6.71",
          funding: "1.74",
          exposure: "6500",
          initialFunds: "1000000",
          returnedCapital: "0",
          maxDrawdownFraction: "-0.0009",
          returnFraction: "0.0005",
          winRatePct: "62.5",
          equityEndValue: "1000499.29",
          windowDays: 6,
          fillsCount: 18,
          ordersCount: 18,
          observedScore: {
            score: "78.40",
            band: "STRONG",
            components: { returnComponent: "20", drawdownComponent: "29", winrateComponent: "15", sampleComponent: "14.4" },
          },
          regimeFit: null,
          researchEvidence: { state: "UNLINKED", runId: null, datasetId: null, status: null, note: "" },
          spark: [1000000, 1000499.29],
          metricSources: {},
        },
        {
          alphaId: "alpha@v1@dynamic-grid-v1",
          label: "dynamic-grid-v1",
          portfolioId: "b202-v203-paper-dynamic-grid-v1",
          portfolioName: "dynamic-grid-v1-paper",
          deploymentId: "dep-grid",
          accountId: "acc-grid",
          venue: "OKX",
          currency: "USDT",
          lifecycle: "ACTIVE",
          health: "HEALTHY",
          healthSource: "CORE_OBSERVED",
          allocation: "20000",
          nav: "60000",
          balance: "60000",
          netPnl: "185.00",
          realizedPnl: "185.00",
          unrealizedPnl: "0",
          actualFees: "4.00",
          funding: "0",
          exposure: "0",
          initialFunds: "20000",
          returnedCapital: "20000",
          maxDrawdownFraction: "-0.0040",
          returnFraction: "0.0031",
          winRatePct: "68.0",
          equityEndValue: "60000",
          windowDays: 15,
          fillsCount: 22,
          ordersCount: 22,
          observedScore: {
            score: "75.00",
            band: "STRONG",
            components: { returnComponent: "19", drawdownComponent: "28", winrateComponent: "16", sampleComponent: "12" },
          },
          regimeFit: null,
          researchEvidence: { state: "UNLINKED", runId: null, datasetId: null, status: null, note: "" },
          spark: [20000, 60000],
          metricSources: {},
        },
      ],
    };

    const mkDetail = (alpha: ObservedAlphas["alphas"][number]): ObservedAlphaDetail => ({
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      s7Sequence: null,
      alpha,
      series: [
        { tsMs: t0, equity: alpha.initialFunds ?? "20000", netPnl: "0", drawdownFraction: "0" },
        { tsMs: t1, equity: alpha.nav ?? "20000", netPnl: alpha.netPnl ?? "0", drawdownFraction: alpha.maxDrawdownFraction ?? "0" },
      ],
    });

    const api: ExecutionApi = {
      ...lane.api,
      withReadSignal: undefined,
      getAlphaFleet: vi.fn(async () => ({ ok: false as const, status: "unavailable" as const, reason: "EXECUTION_READ_AUTHORITY_UNAVAILABLE" })),
      getManagerSeries: vi.fn(async () => ({ ok: false as const, status: "unavailable" as const, reason: "UNPUBLISHED" })),
      getObservedAlphas: vi.fn(async () => ({ ok: true as const, value: obsAlphas })),
      getObservedAlphaDetail: vi.fn(async (alphaId: string) => {
        const hit = obsAlphas.alphas.find((a) => a.alphaId === alphaId) ?? obsAlphas.alphas[0]!;
        return { ok: true as const, value: mkDetail(hit) };
      }),
    };

    render(
      <MemoryRouter initialEntries={["/deployments/compare?kind=alpha&env=paper"]}>
        <CompareScreen api={api} />
      </MemoryRouter>,
    );

    const group = await screen.findByRole("group", { name: "Alphas to compare" });
    expect(within(group).getByRole("button", { name: /crossec-ema-pfl-v2/ })).toBeTruthy();
    expect(within(group).getByRole("button", { name: /dynamic-grid-v1/ })).toBeTruthy();

    fireEvent.click(within(group).getByRole("button", { name: /crossec-ema-pfl-v2/ }));
    fireEvent.click(within(group).getByRole("button", { name: /dynamic-grid-v1/ }));

    await waitFor(() => expect(screen.getAllByTestId("compare-line")).toHaveLength(2), { timeout: 4000 });
    expect(screen.getByTestId("compare-frontier-chart")).toBeTruthy();
    await settle();
  });
});
