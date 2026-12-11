import { UnauthorizedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { ControlApiConfig } from "../src/config";
import { HttpErrorFilter } from "../src/http-error.filter";
import { CurrentSourceProxyError, nextAdaptiveManagerRelationPagePath } from "../src/execution/current-source.proxy";
import { initialSourcePageLimit } from "../src/execution/profile-projection.worker";
import {
  computeObservedAlphaScore,
  computeObservedRegimeFit,
  computeOverviewTimeSeries,
  queryObservedAlphas,
  queryObservedPortfolios,
} from "../src/execution-v2/observed-read.analytics";
import { ObservedReadError } from "../src/execution-v2/observed-read.contract";
import { ObservedReadController } from "../src/execution-v2/observed-read.controller";

const H = 3_600_000;
const DAY_OFFSET_H = 24;
const T0 = Date.parse("2026-11-20T00:00:00Z");

describe("observed read analytics math", () => {
  it("computes flow-adjusted TWR return and peak-to-trough drawdown without deposit/exit spikes", () => {
    const rows = [
      // Account 1: 600,000 earns +6,000 (+1%) over first 2h, then exits after T0 + 2h
      { accountId: "a1", strategyId: "s1", currency: "USDT", tsMs: T0, equity: 600_000, netPnl: 0, drawdown: 0 },
      { accountId: "a1", strategyId: "s1", currency: "USDT", tsMs: T0 + H, equity: 603_000, netPnl: 3_000, drawdown: 0 },
      { accountId: "a1", strategyId: "s1", currency: "USDT", tsMs: T0 + 2 * H, equity: 606_000, netPnl: 6_000, drawdown: 0 },
      // Account 2: starts at T0 + 1h with 100,000, loses -1,000 (-1%) between +2h and +15h
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0 + H, equity: 100_000, netPnl: 0, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0 + 2 * H, equity: 100_000, netPnl: 0, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0 + 15 * H, equity: 99_000, netPnl: -1_000, drawdown: -0.01 },
    ];
    const parts = computeOverviewTimeSeries(rows, "30d", T0 + 16 * H, new Map([["USDT", 2]]));
    expect(parts).toHaveLength(1);
    const usdt = parts[0]!;
    expect(usdt.summary.nav).toBe("99000");
    // Lifetime Net PnL retains retired Account 1 (+6,000) + active Account 2 (-1,000) = +5,000,
    // matching positive flow-adjusted TWR return without a cliff-drop on archive.
    expect(usdt.summary.net_pnl).toBe("5000");
    // Deposit of 100k and exit of 600k must NOT cause a -85% return spike!
    const ret = Number(usdt.summary.return_fraction);
    const dd = Number(usdt.summary.max_drawdown_fraction);
    expect(ret).toBeGreaterThan(-0.02);
    expect(ret).toBeLessThan(0.02);
    expect(dd).toBeLessThanOrEqual(0);
    expect(dd).toBeGreaterThan(-0.02);
    expect(usdt.points.length).toBeGreaterThanOrEqual(3);
  });

  it("captures retiring account's final-interval PnL in TWR return and carries prior retired PnL across shorter windows", () => {
    // 90d window (4h step): a1 starts at T0 with 600,000, is +3,000 at T0+4h, gains +3,000 more at T0+5h and retires before T0+8h.
    // a2 is active through T0 + 24h with 100,000 (0 PnL).
    const rows90d = [
      { accountId: "a1", strategyId: "s1", currency: "USDT", tsMs: T0, equity: 600_000, netPnl: 0, drawdown: 0 },
      { accountId: "a1", strategyId: "s1", currency: "USDT", tsMs: T0 + 4 * H, equity: 603_000, netPnl: 3_000, drawdown: 0 },
      { accountId: "a1", strategyId: "s1", currency: "USDT", tsMs: T0 + 5 * H, equity: 606_000, netPnl: 6_000, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0, equity: 100_000, netPnl: 0, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0 + 4 * H, equity: 100_000, netPnl: 0, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0 + 8 * H, equity: 100_000, netPnl: 0, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: T0 + 24 * H, equity: 100_000, netPnl: 0, drawdown: 0 },
    ];
    const parts90d = computeOverviewTimeSeries(rows90d, "90d", T0 + 24 * H, new Map([["USDT", 2]]));
    const usdt90d = parts90d[0]!;
    expect(usdt90d.summary.net_pnl).toBe("6000");
    // Expected compound TWR: (1 + 3000/700000) * (1 + 3000/703000) - 1 ≈ +0.008571
    const ret90d = Number(usdt90d.summary.return_fraction);
    expect(ret90d).toBeGreaterThan(0.0085);
    expect(ret90d).toBeLessThan(0.0087);

    // Shorter 7d window starting after a1 already retired carries a1's +6,000 retired Net PnL via priorRetiredNetPnlByCurrency
    const afterStart = T0 + 10 * DAY_OFFSET_H;
    const rows7d = [
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: afterStart, equity: 100_000, netPnl: 250, drawdown: 0 },
      { accountId: "a2", strategyId: "s2", currency: "USDT", tsMs: afterStart + 24 * H, equity: 100_400, netPnl: 650, drawdown: 0 },
    ];
    const parts7d = computeOverviewTimeSeries(rows7d, "7d", afterStart + 24 * H, new Map([["USDT", 2]]), new Map([["USDT", 6_000]]));
    expect(parts7d[0]!.summary.net_pnl).toBe("6650");
  });

  it("keeps empty partition summary null (never fabricates zero)", () => {
    const parts = computeOverviewTimeSeries([], "30d", T0 + H, new Map([["USDT", 1]]));
    expect(parts[0]?.summary).toMatchObject({
      nav: null,
      net_pnl: null,
      return_fraction: null,
      max_drawdown_fraction: null,
    });
    expect(parts[0]?.points).toEqual([]);
  });

  it("evaluates observed QBTS score and Regime Fit only when real history exists", () => {
    expect(computeObservedAlphaScore({
      snapshotsCount: 1, fillsCount: 0, activeDays: 1,
      returnFraction: 0.01, maxDrawdownFraction: -0.005, winRatePct: null, netPnl: 100,
    })).toBeNull();
    expect(computeObservedRegimeFit({
      stage: "PAPER", snapshots: [{ tsMs: T0, equity: 20000 }, { tsMs: T0 + H, equity: 20010 }],
      fillsCount: 0, totalCommission: 0, totalNotional: 0,
      netPnl: 10, returnFraction: 0.0005, maxDrawdownFraction: 0, winRatePct: null,
    })).toBeNull();

    const score = computeObservedAlphaScore({
      snapshotsCount: 100, fillsCount: 133, activeDays: 18,
      returnFraction: 0.015, maxDrawdownFraction: -0.009, winRatePct: 77.8, netPnl: 9100,
    });
    expect(score).not.toBeNull();
    expect(Number(score!.score)).toBeGreaterThan(60);

    const regime = computeObservedRegimeFit({
      stage: "PAPER",
      snapshots: [
        { tsMs: T0, equity: 20000 },
        { tsMs: T0 + H, equity: 20030 },
        { tsMs: T0 + 2 * H, equity: 20060 },
        { tsMs: T0 + 3 * H, equity: 20080 },
      ],
      fillsCount: 12,
      totalCommission: 1.2,
      totalNotional: 20000,
      netPnl: 80,
      returnFraction: 0.004,
      maxDrawdownFraction: -0.001,
      winRatePct: 75,
    });
    expect(regime).not.toBeNull();
    expect(regime!.status).toBe("EVALUATED_OBSERVED");
    expect(regime!.outcome_by_stage.stage).toBe("PAPER");
  });
});

describe("projection limit and adaptive halving bounds", () => {
  it("uses restored limit=200 for account_equity_snapshots after IDR-652 facade PASS and 200 otherwise", () => {
    expect(initialSourcePageLimit("account_equity_snapshots")).toBe(200);
    expect(initialSourcePageLimit("performance_snapshots")).toBe(200);
    expect(initialSourcePageLimit("orders")).toBe(200);
  });

  it("halves limit=4 -> 2 -> 1 on N17B_SOURCE_RESPONSE_TOO_LARGE", () => {
    const err = new CurrentSourceProxyError("N17B_SOURCE_RESPONSE_TOO_LARGE", 413, {
      availability: "DEGRADED", reason_code: "MANAGER_V2_SOURCE_RESPONSE_TOO_LARGE", retryable: false,
    });
    const p1 = nextAdaptiveManagerRelationPagePath("/internal/v2/manager/relations/public/account_equity_snapshots?limit=4&cursor=abc", err);
    expect(p1).toBe("/internal/v2/manager/relations/public/account_equity_snapshots?limit=2&cursor=abc");
    const p2 = nextAdaptiveManagerRelationPagePath(p1!, err);
    expect(p2).toBe("/internal/v2/manager/relations/public/account_equity_snapshots?limit=1&cursor=abc");
    expect(nextAdaptiveManagerRelationPagePath(p2!, err)).toBeNull();
  });
});

describe("observed analytics controller routes and cache headers", () => {
  const WS = "ws_proj";
  function makeController() {
    const service = {
      enabled: () => true,
      overviewSeries: vi.fn(async () => ({ ok: "series" })),
      portfolios: vi.fn(async () => ({ ok: "portfolios" })),
      alphas: vi.fn(async () => ({ ok: "alphas" })),
      alphaDetail: vi.fn(async () => ({ ok: "alphaDetail" })),
    };
    const workspaces = { canReadExecution: vi.fn(async () => true) };
    const cfg = { EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: WS } as unknown as ControlApiConfig;
    return { instance: new ObservedReadController(service as never, workspaces as never, cfg), service };
  }
  const req = { portalUser: { userId: "u1" }, portalSession: { sessionId: "s1" }, portalWorkspaceId: WS } as never;

  it("serves overview/series, portfolios, alphas, and alphas/:alphaId and validates params", async () => {
    const { instance, service } = makeController();
    await expect(instance.overviewSeries(req, { environment: "paper", window: "30d" })).resolves.toEqual({ ok: "series" });
    await expect(instance.portfolios(req, { environment: "paper", window: "7d" })).resolves.toEqual({ ok: "portfolios" });
    await expect(instance.alphas(req, { environment: "paper", window: "90d" })).resolves.toEqual({ ok: "alphas" });
    await expect(instance.alphaDetail(req, "alpha@v1@crossec-ema-pfl-v1", { environment: "paper" })).resolves.toEqual({ ok: "alphaDetail" });
    expect(service.alphaDetail).toHaveBeenCalledWith(expect.anything(), "paper", "alpha@v1@crossec-ema-pfl-v1", "30d");
    await expect(instance.alphaDetail(req, "bad id with space!", {})).rejects.toBeInstanceOf(ObservedReadError);
    await expect(instance.overviewSeries(req, { window: "bad" })).rejects.toBeInstanceOf(ObservedReadError);
  });

  it("sets Cache-Control private, no-store on valid observed routes but NOT unknown routes", () => {
    const check = (url: string) => {
      const reply = { header: vi.fn(), status: vi.fn(), send: vi.fn() };
      reply.header.mockReturnValue(reply);
      reply.status.mockReturnValue(reply);
      const host = { switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ method: "GET", url, headers: {} }) }) };
      new HttpErrorFilter().catch(new UnauthorizedException(), host as never);
      return reply.header;
    };
    for (const url of [
      "/api/v1/execution/observed/overview?environment=paper",
      "/api/v1/execution/observed/overview/series?environment=paper&window=30d",
      "/api/v1/execution/observed/portfolios?environment=paper",
      "/api/v1/execution/observed/alphas?environment=paper",
      "/api/v1/execution/observed/alphas/alpha%40v1%40probe?environment=paper",
    ]) {
      expect(check(url)).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    }
    expect(check("/api/v1/execution/observed/not-a-route")).not.toHaveBeenCalledWith("Cache-Control", "private, no-store");
  });
});

describe("queryObservedPortfolios & queryObservedAlphas financial accounting", () => {
  it("overrides stale S7, splits active vs archived PnL/balance, detects late launches & intra-account jumps, reconstructs winrate and positions_v2 contributions", async () => {
    const tArchStart = Date.parse("2026-11-13T00:00:00Z");
    const tLateStart = Date.parse("2026-12-05T13:39:00Z");
    const tArchEnd = Date.parse("2026-12-07T09:27:00Z");
    const tS7 = Date.parse("2026-12-09T00:09:55Z");
    const tLive = Date.parse("2026-12-10T05:52:16Z");
    const tGridStart = Date.parse("2026-11-26T00:00:00Z");
    const tGridJump = Date.parse("2026-12-02T11:15:00Z");

    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("execution_manager_model_revisions")) {
          return {
            rows: [{
              source_sequence: 1024,
              created_at: new Date(tS7),
              payload: {
                as_of_ms: tS7,
                members: [
                  {
                    tuple: { alpha_id: "alpha@v1@crossec-ema-pfl-v1", portfolio_id: "b202-v203-paper-crossec-v1", account_id: "acc-v1", deployment_id: "dep-v1" },
                    name: "crossec-ema-pfl-v1",
                    lifecycle: "MATERIALIZED_HALTED",
                    health: "HEALTHY",
                  },
                  {
                    tuple: { alpha_id: "alpha@v1@crossec-ema-pfl-v2", portfolio_id: "b202-v203-paper-crossec-v1", account_id: "acc-v2", deployment_id: "dep-v2" },
                    name: "crossec-ema-pfl-v2",
                    lifecycle: "ACTIVE",
                    health: "HEALTHY",
                  },
                  {
                    tuple: { alpha_id: "alpha@v1@dynamic-grid-v1", portfolio_id: "b202-v203-paper-dynamic-grid-v1", account_id: "acc-grid", deployment_id: "dep-grid" },
                    name: "dynamic-grid-v1",
                    lifecycle: "ACTIVE",
                    health: "HEALTHY",
                  },
                ],
                facts: [
                  { kind: "initial_funds", tuple: { alpha_id: "alpha@v1@crossec-ema-pfl-v1" }, metric: { availability: "AVAILABLE", value: "600000" }, effective_at_ms: tS7 },
                  { kind: "returned_capital", tuple: { alpha_id: "alpha@v1@crossec-ema-pfl-v1" }, metric: { availability: "AVAILABLE", value: "600000" }, effective_at_ms: tArchEnd },
                  { kind: "net_pnl", tuple: { alpha_id: "alpha@v1@crossec-ema-pfl-v2" }, metric: { availability: "AVAILABLE", value: "289.67" }, effective_at_ms: tS7 },
                  { kind: "current_nav", tuple: { alpha_id: "alpha@v1@crossec-ema-pfl-v2" }, metric: { availability: "AVAILABLE", value: "1000289.67" }, effective_at_ms: tS7 },
                ],
              },
            }],
          };
        }
        if (sql.includes("execution_portfolio_projection")) {
          return {
            rows: [
              { portfolio_id: "b202-v203-paper-crossec-v1", name: "crossec-v1-paper", owner: null, state: "ACTIVE", base_currency: "USDT", environments: ["paper"], allocated_by_currency: [] },
              { portfolio_id: "b202-v203-paper-dynamic-grid-v1", name: "dynamic-grid-v1-paper", owner: null, state: "ACTIVE", base_currency: "USDT", environments: ["paper"], allocated_by_currency: [] },
            ],
          };
        }
        if (sql.includes("execution_alpha_fleet_projection")) return { rows: [] };
        if (sql.includes("'manager.portfolios:portfolio_allocations'")) {
          return {
            rows: [
              { strategy_id: "crossec-ema-pfl-v1", portfolio_id: "b202-v203-paper-crossec-v1", deployment_id: "dep-v1", account_id: "acc-v1", fields: { allocated_capital: "0", state: "RECALLED", max_capital: null } },
              { strategy_id: "crossec-ema-pfl-v2", portfolio_id: "b202-v203-paper-crossec-v1", deployment_id: "dep-v2", account_id: "acc-v2", fields: { allocated_capital: "1000000", state: "ACTIVE", max_capital: null } },
              { strategy_id: "dynamic-grid-v1", portfolio_id: "b202-v203-paper-dynamic-grid-v1", deployment_id: "dep-grid", account_id: "acc-grid", fields: { allocated_capital: "20000", state: "ACTIVE", max_capital: "100000" } },
            ],
          };
        }
        if (sql.includes("'manager.accounts:account_balances'")) {
          return {
            rows: [
              { account_id: "acc-v1", fields: { total: "609100.78", free: "609100.78", locked: "0" } },
              { account_id: "acc-v2", fields: { total: "999995.02", free: "998000", locked: "1995.02" } },
              { account_id: "acc-grid", fields: { total: "80000", free: "80000", locked: "0" } },
            ],
          };
        }
        if (sql.includes("'manager.accounts:accounts'")) return { rows: [] };
        if (sql.includes("manager.positions:positions_v2")) {
          return {
            rows: [
              {
                relation_key: "manager.positions:positions_v2",
                strategy_id: "crossec-ema-pfl-v2",
                account_id: "acc-v2",
                fields: { instrument_id: "BNBUSDTSWAP.OKX", side: "SHORT", signed_qty: "-10", notional: "6500", realized_pnl: "0", unrealized_pnl: "248.41", net_pnl: "248.41" },
              },
            ],
          };
        }
        if (sql.includes("'manager.orders:orders'")) return { rows: [] };
        if (sql.includes("'manager.fills:fills'")) {
          const fills: Array<{ account_id: string; strategy_id: string; ts: Date; fields: Record<string, unknown> }> = [];
          // 2 closed round-trips for crossec-ema-pfl-v1 (1 win, 1 loss -> 50% winrate)
          fills.push({ account_id: "acc-v1", strategy_id: "crossec-ema-pfl-v1", ts: new Date(tArchStart + 1000), fields: { trade_time: new Date(tArchStart + 1000).toISOString(), instrument_id: "BTCUSDTSWAP.OKX", side: "BUY", price: "90000", quantity: "0.1", commission: "0", liquidity_side: "MAKER" } });
          fills.push({ account_id: "acc-v1", strategy_id: "crossec-ema-pfl-v1", ts: new Date(tArchStart + 5000), fields: { trade_time: new Date(tArchStart + 5000).toISOString(), instrument_id: "BTCUSDTSWAP.OKX", side: "SELL", price: "92000", quantity: "0.1", commission: "0", liquidity_side: "MAKER" } });
          fills.push({ account_id: "acc-v1", strategy_id: "crossec-ema-pfl-v1", ts: new Date(tArchStart + 9000), fields: { trade_time: new Date(tArchStart + 9000).toISOString(), instrument_id: "ETHUSDTSWAP.OKX", side: "BUY", price: "3500", quantity: "1", commission: "0", liquidity_side: "TAKER" } });
          fills.push({ account_id: "acc-v1", strategy_id: "crossec-ema-pfl-v1", ts: new Date(tArchStart + 12000), fields: { trade_time: new Date(tArchStart + 12000).toISOString(), instrument_id: "ETHUSDTSWAP.OKX", side: "SELL", price: "3400", quantity: "1", commission: "0", liquidity_side: "TAKER" } });
          return { rows: fills };
        }
        if (sql.includes("WITH ordered AS")) {
          return {
            rows: [
              { acc_id: "acc-v1", strat_id: "crossec-ema-pfl-v1", ts: new Date(tArchStart), rn: "1", rn_desc: "2", eq: "600000", prev_eq: null, flow_delta: null, fields: { equity: "600000", net_pnl: "0" } },
              { acc_id: "acc-v1", strat_id: "crossec-ema-pfl-v1", ts: new Date(tArchEnd), rn: "2", rn_desc: "1", eq: "609100.78", prev_eq: "600000", flow_delta: "0", fields: { equity: "609100.78", realized_pnl: "9199.84", fee_total: "163.09", funding_pnl: "64.03", unrealized_pnl: "0", net_pnl: "9100.78", drawdown: "-0.009882", cash_total: "609100.78" } },
              { acc_id: "acc-v2", strat_id: "crossec-ema-pfl-v2", ts: new Date(tLateStart), rn: "1", rn_desc: "2", eq: "1000000", prev_eq: null, flow_delta: null, fields: { equity: "1000000", net_pnl: "0" } },
              { acc_id: "acc-v2", strat_id: "crossec-ema-pfl-v2", ts: new Date(tLive), rn: "2", rn_desc: "1", eq: "1000243.43", prev_eq: "1000000", flow_delta: "0", fields: { equity: "1000243.43", realized_pnl: "0", fee_total: "6.71", funding_pnl: "1.74", unrealized_pnl: "248.41", net_pnl: "243.43", drawdown: "-0.000863", cash_total: "999995.02", margin_initial: "1950", margin_maintenance: "975", total_notional: "6500" } },
              { acc_id: "acc-grid", strat_id: "dynamic-grid-v1", ts: new Date(tGridStart), rn: "1", rn_desc: "2", eq: "20000", prev_eq: null, flow_delta: null, fields: { equity: "20000", net_pnl: "0" } },
              { acc_id: "acc-grid", strat_id: "dynamic-grid-v1", ts: new Date(tGridJump), rn: "2", rn_desc: "1", eq: "80000", prev_eq: "20000", flow_delta: "60000", fields: { equity: "80000", realized_pnl: "0", unrealized_pnl: "0", net_pnl: "0", cash_total: "80000" } },
            ],
          };
        }
        if (sql.includes("'manager.performance:account_equity_snapshots'")) {
          return {
            rows: [
              { account_id: "acc-v1", strategy_id: "crossec-ema-pfl-v1", ts: new Date(tArchStart), fields: { equity: "600000", net_pnl: "0", drawdown: "0" } },
              { account_id: "acc-v1", strategy_id: "crossec-ema-pfl-v1", ts: new Date(tArchEnd), fields: { equity: "609100.78", realized_pnl: "9199.84", fee_total: "163.09", funding_pnl: "64.03", unrealized_pnl: "0", net_pnl: "9100.78", drawdown: "-0.009882", cash_total: "609100.78" } },
              { account_id: "acc-v2", strategy_id: "crossec-ema-pfl-v2", ts: new Date(tLateStart), fields: { equity: "1000000", net_pnl: "0", drawdown: "0" } },
              { account_id: "acc-v2", strategy_id: "crossec-ema-pfl-v2", ts: new Date(tLive), fields: { equity: "1000243.43", realized_pnl: "0", fee_total: "6.71", funding_pnl: "1.74", unrealized_pnl: "248.41", net_pnl: "243.43", drawdown: "-0.000863", cash_total: "999995.02", margin_initial: "1950", margin_maintenance: "975", total_notional: "6500" } },
              { account_id: "acc-grid", strategy_id: "dynamic-grid-v1", ts: new Date(tGridStart), fields: { equity: "20000", net_pnl: "0" } },
              { account_id: "acc-grid", strategy_id: "dynamic-grid-v1", ts: new Date(tGridJump), fields: { equity: "80000", net_pnl: "0", cash_total: "80000" } },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    const res = await queryObservedPortfolios(mockPool as never, undefined, "ws_proj", "paper", "PAPER_OKX_SWAP", "90d", tLive);
    expect(res.portfolios).toHaveLength(2);

    const crossec = res.portfolios.find((p) => p.portfolio_id === "b202-v203-paper-crossec-v1")!;
    expect(Number(crossec.capital_flow.initial_funds)).toBeCloseTo(600_000, 2);
    expect(Number(crossec.capital_flow.added_funds)).toBeCloseTo(1_000_000, 2);
    // Cash returned includes archived principal (600,000) + archived realized profit (9,100.78)
    expect(Number(crossec.capital_flow.returned_capital)).toBeCloseTo(609_100.78, 2);
    expect(Number(crossec.returned_principal)).toBeCloseTo(600_000, 2);
    expect(Number(crossec.returned_realized_pnl)).toBeCloseTo(9_100.78, 2);
    expect(Number(crossec.net_external_flows)).toBeCloseTo(990_899.22, 2);
    // Lifetime identity: Net external flows (990,899.22) + Net PnL (+9,344.21) === Active NAV (1,000,243.43)
    expect(Number(crossec.nav)).toBeCloseTo(1_000_243.43, 2);
    expect(Number(crossec.balance_total)).toBeCloseTo(999_995.02, 2);
    expect(Number(crossec.cash_locked)).toBeCloseTo(1_995.02, 2);
    expect(Number(crossec.archived_residual_balance)).toBeCloseTo(609_100.78, 2);
    expect(Number(crossec.active_realized_pnl)).toBeCloseTo(-4.97, 2);
    expect(Number(crossec.archived_realized_pnl)).toBeCloseTo(9_100.78, 2);
    expect(Number(crossec.realized_pnl)).toBeCloseTo(9_095.81, 2);
    expect(Number(crossec.unrealized_pnl)).toBeCloseTo(248.41, 2);
    expect(Number(crossec.net_pnl)).toBeCloseTo(9_344.21, 2);
    expect(Number(crossec.net_external_flows) + Number(crossec.net_pnl)).toBeCloseTo(Number(crossec.nav), 2);
    expect(Number(crossec.gross_exposure)).toBeCloseTo(6_500, 2);
    expect(Number(crossec.margin_initial)).toBeCloseTo(1_950, 2);
    expect(Number(crossec.margin_maintenance)).toBeCloseTo(975, 2);
    expect(Number(crossec.current_drawdown_fraction)).toBeLessThanOrEqual(0);
    // Uncapped allocations must NOT fake budget = allocated
    expect(crossec.approved_budget).toBeNull();
    expect(crossec.headroom).toBeNull();

    const grid = res.portfolios.find((p) => p.portfolio_id === "b202-v203-paper-dynamic-grid-v1")!;
    expect(Number(grid.capital_flow.initial_funds)).toBeCloseTo(20_000, 2);
    expect(Number(grid.capital_flow.added_funds)).toBeCloseTo(60_000, 2);
    expect(Number(grid.approved_budget)).toBeCloseTo(100_000, 2);
    expect(Number(grid.headroom)).toBeCloseTo(80_000, 2);

    const alphaRes = await queryObservedAlphas(mockPool as never, undefined, "ws_proj", "paper", "PAPER_OKX_SWAP", "90d", tLive);
    const v1 = alphaRes.items.find((a) => a.label === "crossec-ema-pfl-v1")!;
    const v2 = alphaRes.items.find((a) => a.label === "crossec-ema-pfl-v2")!;
    expect(v1.is_archived).toBe(true);
    expect(Number(v1.win_rate_pct)).toBeCloseTo(50, 1);
    expect(v1.closed_trades_count).toBe(2);
    expect(v2.is_archived).toBe(false);
    expect(v2.metric_sources.net_pnl).toBe("CORE_OBSERVED");
    expect(v2.position_contributions).toHaveLength(1);
    expect(v2.position_contributions[0]!.instrument_id).toBe("BNBUSDTSWAP.OKX");
    expect(Number(v2.actual_fees)).toBeCloseTo(6.71, 2);
    expect(Number(v2.funding)).toBeCloseTo(1.74, 2);
  });

  it("reconciles archived losses into lifetime Realized/Net PnL and reduced cash returned", async () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const t1 = Date.parse("2026-12-04T00:00:00Z");
    const mockLossPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("execution_manager_model_revisions")) {
          return {
            rows: [{
              source_sequence: 12,
              created_at: new Date(t1),
              payload: {
                as_of_ms: t1,
                members: [
                  {
                    tuple: { alpha_id: "alpha@v1@loss-v1", portfolio_id: "pf-loss", account_id: "acc-loss", deployment_id: "dep-loss" },
                    name: "loss-v1",
                    lifecycle: "MATERIALIZED_HALTED",
                    health: "HEALTHY",
                  },
                ],
                facts: [
                  { kind: "initial_funds", tuple: { alpha_id: "alpha@v1@loss-v1" }, metric: { availability: "AVAILABLE", value: "100000" }, effective_at_ms: t0 },
                  { kind: "returned_capital", tuple: { alpha_id: "alpha@v1@loss-v1" }, metric: { availability: "AVAILABLE", value: "100000" }, effective_at_ms: t1 },
                ],
              },
            }],
          };
        }
        if (sql.includes("execution_portfolio_projection")) {
          return { rows: [{ portfolio_id: "pf-loss", name: "loss-pf", owner: null, state: "ACTIVE", base_currency: "USDT", environments: ["paper"], allocated_by_currency: [] }] };
        }
        if (sql.includes("'manager.portfolios:portfolio_allocations'")) {
          return { rows: [{ strategy_id: "loss-v1", portfolio_id: "pf-loss", deployment_id: "dep-loss", account_id: "acc-loss", fields: { allocated_capital: "0", state: "RECALLED" } }] };
        }
        if (sql.includes("'manager.accounts:account_balances'")) {
          return { rows: [{ account_id: "acc-loss", fields: { total: "95000", free: "95000", locked: "0" } }] };
        }
        if (sql.includes("WITH ordered AS")) {
          return {
            rows: [
              { acc_id: "acc-loss", strat_id: "loss-v1", ts: new Date(t0), rn: "1", rn_desc: "2", eq: "100000", prev_eq: null, flow_delta: null, fields: { equity: "100000", net_pnl: "0" } },
              { acc_id: "acc-loss", strat_id: "loss-v1", ts: new Date(t1), rn: "2", rn_desc: "1", eq: "95000", prev_eq: "100000", flow_delta: "0", fields: { equity: "95000", realized_pnl: "-4900", fee_total: "100", funding_pnl: "0", unrealized_pnl: "0", net_pnl: "-5000", cash_total: "95000" } },
            ],
          };
        }
        if (sql.includes("'manager.performance:account_equity_snapshots'")) {
          return {
            rows: [
              { account_id: "acc-loss", strategy_id: "loss-v1", ts: new Date(t0), fields: { equity: "100000", net_pnl: "0" } },
              { account_id: "acc-loss", strategy_id: "loss-v1", ts: new Date(t1), fields: { equity: "95000", realized_pnl: "-4900", fee_total: "100", unrealized_pnl: "0", net_pnl: "-5000" } },
            ],
          };
        }
        return { rows: [] };
      }),
    };
    const res = await queryObservedPortfolios(mockLossPool as never, undefined, "ws_loss", "paper", "PAPER_OKX_SWAP", "90d", t1);
    const pf = res.portfolios[0]!;
    expect(Number(pf.capital_flow.initial_funds)).toBeCloseTo(100_000, 2);
    expect(Number(pf.capital_flow.returned_capital)).toBeCloseTo(95_000, 2);
    expect(Number(pf.returned_realized_pnl)).toBeCloseTo(-5_000, 2);
    expect(Number(pf.net_external_flows)).toBeCloseTo(5_000, 2);
    expect(Number(pf.realized_pnl)).toBeCloseTo(-5_000, 2);
    expect(Number(pf.net_pnl)).toBeCloseTo(-5_000, 2);
  });

  it("captures intra-account withdrawal jumps on active accounts even when S7 published returned_capital=0", async () => {
    const t0 = Date.parse("2026-11-26T12:16:00Z");
    const tAdd = Date.parse("2026-12-02T11:15:00Z");
    const tS7 = Date.parse("2026-12-09T00:10:00Z");
    const tW1 = Date.parse("2026-12-10T16:07:29Z");
    const tW2 = Date.parse("2026-12-10T16:07:46Z");
    const tLive = Date.parse("2026-12-11T05:15:00Z");

    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("execution_manager_model_revisions")) {
          return {
            rows: [{
              source_sequence: 1024,
              created_at: new Date(tS7),
              payload: {
                as_of_ms: tS7,
                members: [
                  {
                    tuple: { alpha_id: "alpha@v1@dynamic-grid-v1", portfolio_id: "pf-grid", account_id: "acc-grid", deployment_id: "dep-grid" },
                    name: "dynamic-grid-v1",
                    lifecycle: "ACTIVE",
                    health: "HEALTHY",
                  },
                ],
                facts: [
                  { kind: "initial_funds", tuple: { alpha_id: "alpha@v1@dynamic-grid-v1" }, metric: { availability: "AVAILABLE", value: "20000" }, effective_at_ms: tS7 },
                  { kind: "returned_capital", tuple: { alpha_id: "alpha@v1@dynamic-grid-v1" }, metric: { availability: "AVAILABLE", value: "0" }, effective_at_ms: tS7 },
                ],
              },
            }],
          };
        }
        if (sql.includes("execution_portfolio_projection")) {
          return { rows: [{ portfolio_id: "pf-grid", name: "dynamic-grid-v1-paper", owner: null, state: "ACTIVE", base_currency: "USDT", environments: ["paper"], allocated_by_currency: [] }] };
        }
        if (sql.includes("'manager.portfolios:portfolio_allocations'")) {
          return {
            rows: [
              { strategy_id: "dynamic-grid-v1", portfolio_id: "pf-grid", deployment_id: "dep-grid", account_id: "acc-grid", fields: { allocated_capital: "20000", state: "ACTIVE" } },
              { strategy_id: "dynamic-grid-standalone-1h", portfolio_id: "pf-grid", deployment_id: "dep-s1h", account_id: "acc-s1h", fields: { allocated_capital: "10000", state: "ACTIVE" } },
              { strategy_id: "dynamic-grid-tier2-1h2h", portfolio_id: "pf-grid", deployment_id: "dep-t2", account_id: "acc-t2", fields: { allocated_capital: "10000", state: "ACTIVE" } },
            ],
          };
        }
        if (sql.includes("execution_alpha_fleet_projection")) {
          return {
            rows: [
              { alpha_id: "alpha@v1@dynamic-grid-standalone-1h", alpha_label: "dynamic-grid-standalone-1h", health: "HEALTHY", portfolios: [{ portfolio_id: "pf-grid", name: "dynamic-grid-v1-paper" }], deployments: [{ deployment_id: "dep-s1h", account_id: "acc-s1h", portfolio_id: "pf-grid", portfolio_name: "dynamic-grid-v1-paper", currency: "USDT", state: "ACTIVE", allocation: "10000" }], allocations: [{ currency: "USDT", value: "10000" }], balances: [], position_pnl: [], exposure: [] },
              { alpha_id: "alpha@v1@dynamic-grid-tier2-1h2h", alpha_label: "dynamic-grid-tier2-1h2h", health: "HEALTHY", portfolios: [{ portfolio_id: "pf-grid", name: "dynamic-grid-v1-paper" }], deployments: [{ deployment_id: "dep-t2", account_id: "acc-t2", portfolio_id: "pf-grid", portfolio_name: "dynamic-grid-v1-paper", currency: "USDT", state: "ACTIVE", allocation: "10000" }], allocations: [{ currency: "USDT", value: "10000" }], balances: [], position_pnl: [], exposure: [] },
            ],
          };
        }
        if (sql.includes("'manager.accounts:account_balances'")) {
          return {
            rows: [
              { account_id: "acc-grid", fields: { total: "60000", free: "60000", locked: "0" } },
              { account_id: "acc-s1h", fields: { total: "10000", free: "10000", locked: "0" } },
              { account_id: "acc-t2", fields: { total: "10000", free: "10000", locked: "0" } },
            ],
          };
        }
        if (sql.includes("WITH ordered AS")) {
          return {
            rows: [
              { acc_id: "acc-grid", strat_id: "dynamic-grid-v1", ts: new Date(t0), rn: "1", rn_desc: "4", eq: "20000", prev_eq: null, flow_delta: null, fields: { equity: "20000", net_pnl: "0" } },
              { acc_id: "acc-grid", strat_id: "dynamic-grid-v1", ts: new Date(tAdd), rn: "2", rn_desc: "3", eq: "80000", prev_eq: "20000", flow_delta: "60000", fields: { equity: "80000", net_pnl: "0" } },
              { acc_id: "acc-grid", strat_id: "dynamic-grid-v1", ts: new Date(tW1), rn: "3", rn_desc: "2", eq: "70000", prev_eq: "80000", flow_delta: "-10000", fields: { equity: "70000", net_pnl: "0" } },
              { acc_id: "acc-grid", strat_id: "dynamic-grid-v1", ts: new Date(tW2), rn: "4", rn_desc: "1", eq: "60000", prev_eq: "70000", flow_delta: "-10000", fields: { equity: "60000", realized_pnl: "0", unrealized_pnl: "0", net_pnl: "0", cash_total: "60000" } },
              { acc_id: "acc-s1h", strat_id: "dynamic-grid-standalone-1h", ts: new Date(tW1 - 3600_000), rn: "1", rn_desc: "2", eq: "0", prev_eq: null, flow_delta: null, fields: { equity: "0", net_pnl: "0" } },
              { acc_id: "acc-s1h", strat_id: "dynamic-grid-standalone-1h", ts: new Date(tW2 + 3600_000), rn: "2", rn_desc: "1", eq: "10000", prev_eq: "0", flow_delta: "10000", fields: { equity: "10000", realized_pnl: "0", unrealized_pnl: "0", net_pnl: "0", cash_total: "10000" } },
              { acc_id: "acc-t2", strat_id: "dynamic-grid-tier2-1h2h", ts: new Date(tW2 + 20_000), rn: "1", rn_desc: "1", eq: "10000", prev_eq: null, flow_delta: null, fields: { equity: "10000", realized_pnl: "0", unrealized_pnl: "0", net_pnl: "0", cash_total: "10000" } },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    const res = await queryObservedPortfolios(mockPool as never, undefined, "ws_grid", "paper", "PAPER_OKX_SWAP", "90d", tLive);
    const grid = res.portfolios[0]!;
    expect(Number(grid.capital_flow.initial_funds)).toBeCloseTo(20_000, 2);
    expect(Number(grid.capital_flow.added_funds)).toBeCloseTo(80_000, 2);
    expect(Number(grid.capital_flow.returned_capital)).toBeCloseTo(20_000, 2);
    expect(Number(grid.net_external_flows)).toBeCloseTo(80_000, 2);
    expect(Number(grid.balance_total)).toBeCloseTo(80_000, 2);
    expect(Number(grid.nav)).toBeCloseTo(80_000, 2);
    expect(Number(grid.net_external_flows) + Number(grid.net_pnl)).toBeCloseTo(Number(grid.nav), 2);
  });
});
