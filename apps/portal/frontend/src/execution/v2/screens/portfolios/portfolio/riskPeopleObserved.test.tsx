import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PF, answerPortfolios } from "../../../../../../e2e/bffDoublePortfolios";
import type { ExecutionApi } from "../../../../api/ports";
import type { UtcEpochMs } from "../../../../screenDataContract";
import type { ObservedPortfolioDeep, ObservedPortfolios } from "../../../readers/observedAnalytics";
import { makeApi } from "../harness.fixtures";
import PortfolioScreen from "./index";

afterEach(cleanup);

describe("Portfolio 360 Risk & Health and People & Activity observed fallbacks", () => {
  it("populates Risk & Health (drawdown, exposure, margin, utilization, correlation) and People & Activity (activity, approvals, audit)", async () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z") as UtcEpochMs;
    const t1 = Date.parse("2026-12-10T10:00:00Z") as UtcEpochMs;
    const base = makeApi().api;

    const obsPortfolios: ObservedPortfolios = {
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      portfolios: [
        {
          portfolioId: PF.core,
          name: "Core",
          baseCurrency: "USDT",
          owner: null,
          environments: ["paper"],
          state: "ACTIVE",
          nav: "1009100.78",
          netPnl: "9100.78",
          realizedPnl: "8800.00",
          unrealizedPnl: "300.78",
          returnFraction: "0.0091",
          maxDrawdownFraction: "-0.0099",
          currentDrawdownFraction: "-0.0012",
          concentrationFraction: "0.5",
          grossExposure: "425000.00",
          exposureCap: "1000000.00",
          marginInitial: "42500.00",
          marginMaintenance: "21250.00",
          marginUtilization: "0.0425",
          observedScore: { score: "75.20", band: "GOOD" },
          allocatedTotal: "1000000",
          balanceTotal: "1008800.00",
          balanceFree: "966300.00",
          balanceLocked: "42500.00",
          windowDays: 30,
          sourceKind: "CORE_OBSERVED",
          capitalFlow: {
            currency: "USDT",
            initialFunds: "600000",
            addedFunds: "400000",
            returnedCapital: "0",
            nav: "1009100.78",
            budget: "1000000",
            allocatedTotal: "1000000",
            balanceTotal: "1008800.00",
            events: [
              {
                tsMs: t0,
                kind: "INITIAL",
                amount: "600000",
                alphaId: "alpha_core_1",
                alphaLabel: "BTC-Trend",
                accountId: "OKX-01",
                detail: "Initial launch capital",
              },
            ],
            alphas: [
              {
                alphaId: "alpha_core_1",
                label: "BTC-Trend",
                deploymentId: "dep-core-1",
                accountId: "Paper-Binance",
                venue: "OKX",
                allocation: "500000",
                nav: "509100.78",
                balance: "508800.00",
                netPnl: "9100.78",
                initialFunds: "500000",
                returnedCapital: "0",
                stale: false,
                effectiveAtMs: t1,
                sourceKind: "CORE_OBSERVED",
                grossExposure: "225000.00",
                marginInitial: "22500.00",
                marginMaintenance: "11250.00",
                marginUtilization: "0.0450",
              },
            ],
          },
        },
      ],
    };

    const obsDeep: ObservedPortfolioDeep = {
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      window: "90d",
      asOfMs: t1,
      benchmark: "BTC-USDT-SWAP",
      secondaryBenchmark: "ETH-USDT-SWAP",
      portfolioId: PF.core,
      label: "Core",
      currency: "USDT",
      marketState: null,
      kpis: {
        memberCount: 2,
        activeMemberCount: 2,
        diversificationRatio: 1.2,
        effectiveN: 1.8,
        riskEffectiveN: 1.7,
        avgPairwisePearson: 0.15,
        avgPairwiseSpearman: 0.18,
        portfolioVar95Pct: -0.02,
        portfolioCvar95Pct: -0.04,
        portfolioBetaBtc: 0.05,
        portfolioCorrBtc: -0.25,
        portfolioCorrEth: -0.21,
        activeCapitalUtilizationPct: 42.5,
        totalAllocated: 1000000,
        totalNetPnl: 9100.78,
        returnOnAllocatedPct: 0.91,
      },
      correlationMatrix: {
        rows: [
          { alphaId: "alpha_core_1", label: "BTC-Trend" },
          { alphaId: "alpha_core_2", label: "ETH-Mean" },
        ],
        cols: [
          { key: "alpha_core_1", label: "BTC-Trend", kind: "alpha" },
          { key: "alpha_core_2", label: "ETH-Mean", kind: "alpha" },
          { key: "BTC", label: "BTC", kind: "benchmark" },
        ],
        pearson: [
          [1, 0.21, -0.35],
          [0.21, 1, 0.12],
        ],
        spearman: [
          [1, 0.24, -0.39],
          [0.24, 1, 0.15],
        ],
        downsideTail: [
          [1, 0.18, -0.3],
          [0.18, 1, 0.1],
        ],
        overlapCounts: [
          [48, 48, 48],
          [48, 48, 48],
        ],
        highCorrPairs: [],
      },
      allocationsVsRisk: [],
      leaveOneOut: [],
      rollingSeries: [],
      underwater: [],
      drawdownEpisodes: [],
      coOccurrence: [],
      capitalEfficiency: [],
      regimeComplementarity: { columns: [], rows: [] },
    };

    const api: ExecutionApi = {
      ...base,
      withReadSignal: undefined,
      getObservedPortfolios: vi.fn(async () => ({ ok: true as const, value: obsPortfolios })),
      getObservedPortfolioDeep: vi.fn(async () => ({ ok: true as const, value: obsDeep })),
      listApprovals: vi.fn(async () => ({
        ok: true as const,
        value: {
          readAt: t1,
          counts: { pending: 1, overdue: 0, dueSoon: 0 },
          page: {
            limit: 50,
            totalCount: 1,
            filteredCount: 1,
            returnedCount: 1,
            nextCursor: null,
            previousCursor: null,
            rows: [
              {
                id: "AP-901",
                gate: "R1" as const,
                subject: "BTC-Trend -> Core",
                target: "paper · OKX",
                blockerCount: 0,
                blockerSummary: null,
                sla: { ageMinutes: 120, budgetMinutes: 1440, dueAt: "2026-12-12T00:00:00Z", state: "ON_TRACK" as const },
                quorumMet: 1,
                quorumRequired: 1,
                inert: null,
                needsYou: true,
              },
            ],
          },
          decided: null,
        },
      })),
      getOperationsAudit: vi.fn(async () => ({
        ok: true as const,
        value: {
          workspaceId: "ws_1",
          readAtMs: t1,
          hasMore: false,
          nextCursor: null,
          items: [
            {
              auditId: "aud_1",
              atMs: t1,
              actor: "bobby",
              action: "PORTFOLIO_BUDGET_SET",
              subject: { type: "PORTFOLIO" as const, id: PF.core },
              receiptRef: "rcpt_1",
            },
          ],
        },
      })),
    };

    render(
      <MemoryRouter initialEntries={[`/deployments/portfolios/${PF.core}`]}>
        <PortfolioScreen api={api} portfolioId={PF.core} />
      </MemoryRouter>,
    );

    await screen.findByRole("tablist", { name: "Portfolio sections" });

    fireEvent.click(screen.getByRole("tab", { name: "Risk and Health" }));
    const panel = () => screen.getByRole("tabpanel");
    await waitFor(() => expect(panel().textContent).toContain("425,000.00"));
    expect(panel().textContent).toContain("-0.99 %");
    expect(panel().textContent).toContain("-0.12 %");
    expect(panel().textContent).toContain("1,000,000.00");
    expect(panel().textContent).toContain("22,500.00");
    expect(panel().textContent).toContain("4.50");

    const corrTable = await screen.findByRole("table", { name: "Strongest correlations" });
    expect(corrTable.textContent).toContain("-0.390");
    expect(corrTable.textContent).toContain("+0.240");

    fireEvent.click(screen.getByRole("tab", { name: "People and Activity" }));
    const actTable = await screen.findByRole("table", { name: "Portfolio activity" });
    expect(actTable.textContent).toContain("Initial launch capital");
    const appTable = await screen.findByRole("table", { name: "Portfolio approvals" });
    expect(appTable.textContent).toContain("AP-901");
    const audTable = await screen.findByRole("table", { name: "Configuration log" });
    expect(within(audTable).getByText("bobby")).toBeTruthy();
  });

  it("uses the portfolio book (paper) for Deep Analysis when ?env=sandbox is carried and honors delivered PAPER_OKX_SWAP profile", async () => {
    const t1 = Date.parse("2026-12-10T10:00:00Z") as UtcEpochMs;
    const baseYen = makeApi((method, path, search) => {
      if (path !== `/resources/portfolios/${PF.yen}`) return null;
      const ans = answerPortfolios(method, path, search)!;
      const body = structuredClone(ans.body) as { data: { profile_coverage?: Record<string, unknown> } };
      body.data.profile_coverage = { paper: { state: "FOUND", profile_id: "PAPER_OKX_SWAP" } };
      return { status: 200, body };
    }).api;

    const getObservedPortfolioDeep = vi.fn(async () => ({
      ok: true as const,
      value: {
        environment: "paper",
        profileId: "PAPER_OKX_SWAP",
        window: "90d" as const,
        asOfMs: t1,
        benchmark: "BTC-USDT-SWAP",
        secondaryBenchmark: "ETH-USDT-SWAP",
        portfolioId: PF.yen,
        label: "Yen-Carry",
        currency: "JPY",
        marketState: null,
        kpis: {
          memberCount: 1,
          activeMemberCount: 1,
          diversificationRatio: 1.0,
          effectiveN: 1.0,
          riskEffectiveN: 1.0,
          avgPairwisePearson: null,
          avgPairwiseSpearman: null,
          portfolioVar95Pct: -0.01,
          portfolioCvar95Pct: -0.02,
          portfolioBetaBtc: 0.02,
          portfolioCorrBtc: 0.1,
          portfolioCorrEth: 0.08,
          activeCapitalUtilizationPct: 30,
          totalAllocated: 100000,
          totalNetPnl: 1200,
          returnOnAllocatedPct: 1.2,
        },
        correlationMatrix: {
          rows: [{ alphaId: "alpha_yen_1", label: "Yen-Alpha" }],
          cols: [{ key: "alpha_yen_1", label: "Yen-Alpha", kind: "alpha" as const }],
          pearson: [[1]],
          spearman: [[1]],
          downsideTail: [[1]],
          overlapCounts: [[24]],
          highCorrPairs: [],
        },
        allocationsVsRisk: [],
        leaveOneOut: [],
        rollingSeries: [],
        underwater: [],
        drawdownEpisodes: [],
        coOccurrence: [],
        capitalEfficiency: [],
        regimeComplementarity: { columns: [], rows: [] },
      },
    }));

    const api2: ExecutionApi = {
      ...baseYen,
      withReadSignal: undefined,
      getObservedPortfolioDeep,
    };

    render(
      <MemoryRouter initialEntries={[`/deployments/portfolios/${PF.yen}?env=sandbox&tab=deep`]}>
        <PortfolioScreen api={api2} portfolioId={PF.yen} />
      </MemoryRouter>,
    );

    await screen.findByTestId("portfolio-deep-analysis");
    expect(getObservedPortfolioDeep).toHaveBeenCalledWith(PF.yen, { environment: "paper", window: "90d" });
    expect(screen.getByTestId("paper-profile-shown").textContent).toBe("Paper OKX Swap");
    expect(screen.queryByTestId("paper-profile-pending")).toBeNull();
  });
});
