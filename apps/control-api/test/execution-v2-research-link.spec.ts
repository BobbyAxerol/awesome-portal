import { describe, expect, it, vi } from "vitest";
import { ControlApiConfig } from "../src/config";
import { observedResearchLinkUpsertBody } from "../src/execution-v2/observed-read.contract";
import { ObservedReadService } from "../src/execution-v2/observed-read.service";
import { queryObservedAlphas } from "../src/execution-v2/observed-read.analytics";

const cfg = (overrides: Record<string, string | undefined> = {}) =>
  ({
    FEATURE_EXECUTION_OBSERVED_READ: "true",
    EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: "ws_proj",
    EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_OKX_SWAP",
    EXECUTION_SANDBOX_READ_PROFILE_ID: "SANDBOX_OKX",
    EXECUTION_LIVE_READ_PROFILE_ID: "LIVE_OKX",
    ...overrides,
  }) as unknown as ControlApiConfig;

describe("Execution V2 Alpha <-> QuantBT/R1/R2 DB research link", () => {
  it("validates upsert body contract cleanly", () => {
    const ok = observedResearchLinkUpsertBody.safeParse({
      environment: "paper",
      research_alpha_id: "v2_1_q130",
      research_alpha_version_id: "av_01",
      run_id: "rrun_01ABC",
      release_candidate_id: "rc_01XYZ",
      r1_approval_id: "apr_r1_01",
      r2_approval_id: "apr_r2_01",
      backtest_mode: "mode5_fullset",
      summary_kpis: { sharpe: 1.905, cagr_pct: 26.25, mdd_pct: 10.55 },
    });
    expect(ok.success).toBe(true);
  });

  it("upserts and reads back research link with R1/R2 statuses from controlPool", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockControlPool = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes("INSERT INTO research.execution_alpha_links_v1")) {
          return { rows: [] };
        }
        if (sql.includes("FROM research.execution_alpha_links_v1")) {
          return {
            rows: [
              {
                execution_alpha_id: "alpha@v1@v2_1_q130",
                research_alpha_id: "v2_1_q130",
                research_alpha_version_id: "av_01",
                run_id: "rrun_01ABC",
                release_candidate_id: "rc_01XYZ",
                r1_approval_id: "apr_r1_01",
                r1_status: "APPROVED",
                r2_approval_id: "apr_r2_01",
                r2_status: "PENDING",
                dataset_id: "crypto-okx-1m",
                backtest_mode: "mode5_fullset",
                summary_json: { sharpe: 1.905 },
                note: "Linked Mode 5 verified baseline",
                run_status: "COMPLETED",
                updated_at: new Date("2026-12-11T10:00:00Z"),
              },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    const service = new ObservedReadService(cfg(), undefined, undefined, mockControlPool as never);
    const res = await service.upsertAlphaResearchLink(
      {
        user: { userId: "usr_bobby", username: "bobby", role: "OWNER" } as never,
        session: { sessionId: "sess_1" } as never,
        workspaceId: "ws_proj",
        viewerWorkspaceId: "ws_proj",
      },
      "alpha@v1@v2_1_q130",
      {
        environment: "paper",
        research_alpha_id: "v2_1_q130",
        run_id: "rrun_01ABC",
        release_candidate_id: "rc_01XYZ",
        r1_approval_id: "apr_r1_01",
        r2_approval_id: "apr_r2_01",
        backtest_mode: "mode5_fullset",
      },
    );

    expect(res.state).toBe("LINKED");
    expect(res.link?.r1_status).toBe("APPROVED");
    expect(res.link?.r2_status).toBe("PENDING");
    expect(queries.some((q) => q.sql.includes("INSERT INTO research.execution_alpha_links_v1"))).toBe(true);
  });

  it("hydrates explicit DB links into queryObservedAlphas before strategy heuristic", async () => {
    const execPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM execution_alpha_fleet_projection")) {
          return {
            rows: [
              {
                alpha_id: "alpha@v1@bb_scalping",
                alpha_label: "bb_scalping",
                health: "HEALTHY",
                portfolios: [{ portfolio_id: "pf_1", name: "Core Paper" }],
                deployments: [{ deployment_id: "dep_1", account_id: "acc_1", portfolio_id: "pf_1", venue: "OKX", currency: "USDT" }],
                allocations: [{ currency: "USDT", value: "20000" }],
                balances: [{ currency: "USDT", total: "20000", free: "18000", locked: "2000" }],
                position_pnl: [],
                exposure: [],
              },
            ],
          };
        }
        return { rows: [] };
      }),
    };
    const ctrlPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM research.execution_alpha_links_v1")) {
          return {
            rows: [
              {
                execution_alpha_id: "alpha@v1@bb_scalping",
                research_alpha_id: "v2_1_q130",
                research_alpha_version_id: "av_01",
                run_id: "rrun_explicit",
                release_candidate_id: "rc_01",
                r1_approval_id: "apr_r1",
                r1_status: "APPROVED",
                r2_approval_id: "apr_r2",
                r2_status: "APPROVED",
                dataset_id: "crypto-okx-1m",
                backtest_mode: "mode5_fullset",
                summary_json: { sharpe: 2.217 },
                note: "Linked DB truth",
                run_status: "COMPLETED",
              },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    const out = await queryObservedAlphas(execPool as never, ctrlPool as never, "ws_proj", "paper", "PAPER_OKX_SWAP", "30d", Date.now());
    expect(out.items).toHaveLength(1);
    expect(out.items[0]!.research_evidence.state).toBe("LINKED");
    expect(out.items[0]!.research_evidence.run_id).toBe("rrun_explicit");
    expect(out.items[0]!.research_evidence.r1_status).toBe("APPROVED");
    expect(out.items[0]!.research_evidence.r2_status).toBe("APPROVED");
    expect(out.items[0]!.research_evidence.release_candidate_id).toBe("rc_01");
  });
});
