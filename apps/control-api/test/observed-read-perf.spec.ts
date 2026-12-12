import { describe, expect, it, vi } from "vitest";
import type { ControlApiConfig } from "../src/config";
import { ObservedReadService } from "../src/execution-v2/observed-read.service";
import { queryObservedPortfolios } from "../src/execution-v2/observed-read.analytics";

const WS = "ws_perf";
const NOW = Date.parse("2026-12-10T10:00:00Z");

function config(): ControlApiConfig {
  return {
    FEATURE_EXECUTION_OBSERVED_READ: "true",
    EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: WS,
    EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_OKX_SWAP",
    EXECUTION_EDGE_SANDBOX_PROFILE_ID: "SANDBOX_BINANCE_USDM",
    EXECUTION_EDGE_LIVE_PROFILE_ID: "LIVE_BINANCE_USDM",
  } as unknown as ControlApiConfig;
}

describe("ObservedReadService analytics micro-cache and deduplicated queries", () => {
  it("coalesces concurrent requests, hits cache within TTL, and invalidates on projectionSequence or TTL expiry", async () => {
    let currentSeq = 10;
    let currentNow = NOW;
    let seriesCalls = 0;

    const query = vi.fn(async (sql: string) => {
      if (sql.includes("manager.accounts:accounts")) {
        seriesCalls += 1;
        return { rows: [{ fields: { account_id: "acc_1", base_currency: "USDT" } }] };
      }
      if (sql.includes("manager.performance:account_equity_snapshots")) {
        return {
          rows: [
            {
              account_id: "acc_1",
              strategy_id: "s1",
              ts: new Date(NOW - 3_600_000),
              fields: { account_id: "acc_1", currency: "USDT", equity: "100000", net_pnl: "0", drawdown: "0" },
            },
            {
              account_id: "acc_1",
              strategy_id: "s1",
              ts: new Date(NOW - 60_000),
              fields: { account_id: "acc_1", currency: "USDT", equity: "101000", net_pnl: "1000", drawdown: "0" },
            },
          ],
        };
      }
      return { rows: [] };
    });

    const scopes = {
      selectionMode: vi.fn(async () => "LEGACY_COMPATIBILITY"),
      authorize: vi.fn(async () => ({ mode: "LEGACY_COMPATIBILITY" })),
      deliver: vi.fn(async (_scope: unknown, fn: () => Promise<unknown>) => fn()),
    };
    const repository = {
      pool: { query },
      snapshotMetadata: vi.fn(async () => ({
        payloadDigest: `sha256:${"a".repeat(64)}`,
        projectionEpoch: "epoch-1",
        projectionSequence: currentSeq,
        sourceCatalogueSha256: `sha256:${"b".repeat(64)}`,
        sourceEpoch: "se",
        sourceContractRevision: "r1",
        sourceAsOf: new Date(NOW - 10_000),
        receivedAt: new Date(NOW - 10_000),
        lastSuccessfulRefreshAt: new Date(NOW - 5_000),
        completeness: "COMPLETE",
      })),
    };

    const service = new ObservedReadService(config(), scopes as never, repository as never);
    service.clock = () => currentNow;

    const u1 = { user: { userId: "usr_1" } as never, session: { sessionId: "s1" } as never, workspaceId: WS };
    const u2 = { user: { userId: "usr_2" } as never, session: { sessionId: "s2" } as never, workspaceId: WS };

    // Concurrent calls for the same principal & revision coalesce into 1 query batch
    const [a, b] = await Promise.all([
      service.overviewSeries(u1, "paper", "7d"),
      service.overviewSeries(u1, "paper", "7d"),
    ]);
    expect(a).toEqual(b);
    expect(seriesCalls).toBe(1);

    // Cache hit within 2s TTL for u1
    currentNow = NOW + 1_000;
    await service.overviewSeries(u1, "paper", "7d");
    expect(seriesCalls).toBe(1);

    // Different user does NOT share cached read
    await service.overviewSeries(u2, "paper", "7d");
    expect(seriesCalls).toBe(2);

    // Advance projectionSequence -> invalidates cache immediately
    currentSeq = 11;
    await service.overviewSeries(u1, "paper", "7d");
    expect(seriesCalls).toBe(3);

    // Advance clock past 2s TTL -> invalidates cache
    currentNow = NOW + 4_000;
    await service.overviewSeries(u1, "paper", "7d");
    expect(seriesCalls).toBe(4);
  });

  it("queryObservedPortfolios queries account_balances only once and skips unused research links", async () => {
    const executedSql: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        executedSql.push(sql);
        if (sql.includes("execution_portfolio_projection")) {
          return {
            rows: [
              {
                portfolio_id: "pf_1",
                name: "Test Portfolio",
                owner: "bobby",
                state: "ACTIVE",
                base_currency: "USDT",
                environments: ["paper"],
                allocated_by_currency: [{ currency: "USDT", value: "100000" }],
              },
            ],
          };
        }
        if (sql.includes("manager.accounts:account_balances")) {
          return {
            rows: [{ account_id: "acc_1", fields: { account_id: "acc_1", total: "100500", free: "100500", locked: "0" } }],
          };
        }
        return { rows: [] };
      }),
    };
    const controlPool = {
      query: vi.fn(async (sql: string) => {
        executedSql.push(sql);
        return { rows: [] };
      }),
    };

    const res = await queryObservedPortfolios(pool as never, controlPool as never, WS, "paper", "PAPER_OKX_SWAP", "30d", NOW);
    expect(res.portfolios).toHaveLength(1);
    const balanceQueries = executedSql.filter((s) => s.includes("manager.accounts:account_balances"));
    expect(balanceQueries).toHaveLength(1);
    expect(controlPool.query).not.toHaveBeenCalled();
  });
});
