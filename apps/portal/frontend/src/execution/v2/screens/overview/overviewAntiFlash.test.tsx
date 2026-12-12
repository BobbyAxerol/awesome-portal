import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetOverviewDouble, setOverviewDoubleVariants } from "../../../../../e2e/bffDoubleOverview";
import { httpApi, serveDoubles } from "../../../../../e2e/screensV2Harness";
import type { ExecutionApi, Result } from "../../../api/ports";
import { useObservedOverviewSeries, useObservedPortfolios } from "../../readers/useObservedAnalytics";
import { readObservedOverview, type ObservedOverview } from "../../readers/observedOverview";
import type { ObservedPortfolios } from "../../readers/observedAnalytics";
import { loadCanonical } from "../../testkit/loadCanonical";
import { newSeriesDouble, wrapFetch } from "../series/seriesDouble.testbase";
import { sessionOf } from "../alpha/testApi";
import OverviewScreen from "./index";

const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../../../auth/session", () => ({ useSession: () => session.current }));

const cases = loadCanonical<{ cases: Record<string, unknown> }>("execution-observed-read.synthetic.valid.json").cases;

beforeEach(() => {
  session.current = { ...sessionOf(["governance.r1.read"]), principal: null };
  resetOverviewDouble();
  setOverviewDoubleVariants({ fleet: "multi-currency" });
  serveDoubles();
  vi.stubGlobal("fetch", wrapFetch(globalThis.fetch, newSeriesDouble("unavailable")));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (val: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("useObservedAnalytics anti-flash & transient retry", () => {
  it("clears stale value immediately on env or window switch and preserves value on nonce refresh", async () => {
    const getObservedPortfolios = vi.fn(async ({ environment }: { environment: string; window: string }) => {
      if (environment === "paper") {
        return {
          ok: true as const,
          value: {
            environment: "paper",
            profileId: "PAPER_OKX_SWAP",
            window: "30d" as const,
            asOfMs: 1000,
            portfolios: [],
          },
        };
      }
      return await new Promise<Result<ObservedPortfolios>>(() => {});
    });
    const api = { ...httpApi(), withReadSignal: undefined, getObservedPortfolios } as ExecutionApi;

    const { result, rerender } = renderHook(
      ({ env, win, nonce }: { env: "paper" | "sandbox"; win: "30D" | "7D"; nonce: number }) =>
        useObservedPortfolios(api, true, env, win, nonce),
      { initialProps: { env: "paper" as "paper" | "sandbox", win: "30D" as "30D" | "7D", nonce: 0 } },
    );

    await waitFor(() => expect(result.current.phase).toBe("ready"));
    expect(result.current.value?.environment).toBe("paper");

    // Nonce increment (background poll) keeps value while loading
    rerender({ env: "paper", win: "30D", nonce: 1 });
    await waitFor(() => expect(result.current.phase).toBe("ready"));

    // Environment switch immediately clears stale Paper value to null during loading
    rerender({ env: "sandbox", win: "30D", nonce: 1 });
    expect(result.current.phase).toBe("loading");
    expect(result.current.value).toBeNull();
  });

  it("retries once automatically on initial 503 failure before settling", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const getObservedOverviewSeries = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false as const, status: "unavailable" as const, reason: "503", httpStatus: 503 };
      }
      return {
        ok: true as const,
        value: {
          environment: "paper",
          profileId: "PAPER_OKX_SWAP",
          window: "30d" as const,
          asOfMs: 1000,
          partitions: [],
        },
      };
    });
    const api = { ...httpApi(), withReadSignal: undefined, getObservedOverviewSeries } as ExecutionApi;

    const { result } = renderHook(() => useObservedOverviewSeries(api, true, "paper", "30D", 0));

    await act(async () => {
      await Promise.resolve();
    });
    expect(calls).toBe(1);
    expect(result.current.phase).toBe("loading");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
      await Promise.resolve();
    });

    expect(calls).toBe(2);
    expect(result.current.phase).toBe("ready");
  });
});

describe("OverviewScreen financialInitialLoading gate", () => {
  it("gates KPI strip, Chart, and Capital behind skeletons until all observed reads settle, preventing raw-snapshot flash", async () => {
    const rawOverview = structuredClone(cases.paper) as { figures: { figure_id: string; value: string | null }[] };
    rawOverview.figures.find((f) => f.figure_id === "NAV")!.value = "900000.00";
    const slowPortfolios = deferred<Result<ObservedPortfolios>>();
    const slowSeries = deferred<Result<{ environment: string; profileId: string; window: "90d"; asOfMs: number; partitions: never[] }>>();

    const api: ExecutionApi = {
      ...httpApi(),
      withReadSignal: undefined,
      getObservedOverview: vi.fn(async () => ({ ok: true as const, value: readObservedOverview(rawOverview) as ObservedOverview })),
      getObservedPortfolios: vi.fn(() => slowPortfolios.promise),
      getObservedOverviewSeries: vi.fn(() => slowSeries.promise),
    };

    render(
      <MemoryRouter initialEntries={["/execution"]}>
        <OverviewScreen api={api} sseFactory={null} observed />
      </MemoryRouter>,
    );

    // Composition + raw overview arrive, while portfolios & series are still in flight:
    // Skeletons must hold KPI, chart, and capital and NEVER flash raw 900,000.00 or empty Gap rows.
    await screen.findByRole("status", { name: "Loading fund figures" });
    expect(screen.getByRole("status", { name: "Loading performance series" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "Loading capital statement" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("900,000.00");

    // Settle remaining observed reads -> canonical active book figure lands cleanly with no false flash
    slowSeries.resolve({
      ok: true,
      value: {
        environment: "paper",
        profileId: "PAPER_OKX_SWAP",
        window: "90d",
        asOfMs: Date.parse("2026-12-10T10:00:00Z"),
        partitions: [],
      },
    });
    slowPortfolios.resolve({
      ok: true,
      value: {
        environment: "paper",
        profileId: "PAPER_OKX_SWAP",
        window: "90d",
        asOfMs: Date.parse("2026-12-10T10:00:00Z"),
        portfolios: [{
          portfolioId: "pf_1",
          name: "crossec-v1-paper",
          baseCurrency: "USDT",
          owner: null,
          environments: ["paper"],
          state: "ACTIVE",
          nav: "1000432.10",
          netPnl: "9532.88",
          realizedPnl: "9089.10",
          unrealizedPnl: "443.78",
          activeRealizedPnl: "-4.69",
          archivedRealizedPnl: "9093.79",
          lifetimeRealizedPnl: "9089.10",
          returnFraction: "0.0095",
          maxDrawdownFraction: "-0.0012",
          concentrationFraction: "1",
          observedScore: null,
          allocatedTotal: "1000000",
          balanceTotal: "999988.32",
          balanceFree: "999988.32",
          balanceLocked: "0",
          windowDays: 90,
          sourceKind: "CORE_OBSERVED",
          capitalFlow: {
            currency: "USDT",
            initialFunds: "600000",
            addedFunds: "1000000",
            returnedCapital: "609100",
            netExternalFlows: "990900",
            nav: "1000432.10",
            realizedPnl: "9089.10",
            unrealizedPnl: "443.78",
            netPnl: "9532.88",
            budget: null,
            allocatedTotal: "1000000",
            balanceTotal: "999988.32",
            events: [],
            alphas: [],
          },
          series: [],
        }],
      },
    });

    await waitFor(() => {
      expect(screen.queryByRole("status", { name: /^Loading/ })).toBeNull();
    });
    expect(screen.getByLabelText("Fund figures").textContent).toContain("1,000,432.10");
    expect(document.body.textContent).not.toContain("900,000.00");
    const flashTiles = [...document.querySelectorAll("[data-flash]")].filter((el) => el.getAttribute("data-flash"));
    expect(flashTiles).toHaveLength(0);
  });
});
