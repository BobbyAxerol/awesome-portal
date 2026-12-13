import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ResearchRequestedSpecSchema } from "../src/research/preflight.contract";
import { declarationConditions } from "../src/research/declaration-conditions";
import { hasNonQ130OptimizationConfig } from "../src/research/run-admission.service";
import { DeclarationEstimateSchema } from "../src/research/dataset-index.contract";

const root = resolve(process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts"), "fixtures");
const read = (name: string) => JSON.parse(readFileSync(resolve(root, name), "utf8"));
const example = read("research-declaration-estimate.v1.available.valid.json");
const profiles = read("research-foundation.atlas-current.valid.json").portal_admission.profiles;

const baseFullWindowSpec = {
  schema_version: "research.requested-spec.v2" as const,
  alpha_binding: { alpha_id: "v2_1_q130", alpha_version_id: "av_01" },
  not_publishable: false,
  strategy_id: "v2_1_q130",
  execution_route: "signal_notional" as const,
  route_params: {},
  data: { dataset_id: "crypto-okx-1m", symbol: "BTCUSDT", timeframe: "1h" },
  protocol: "mode5_fullset" as const,
  full_window: { start: "2024-01-01T00:00:00Z", end_exclusive: "2025-01-01T00:00:00Z" },
  optimization_mode: "mode_1_decay",
  optimization_schedule: "global",
  parameter_space_overrides: [],
  optuna_trials: 1,
  early_stopping: null,
  random_seed: 42,
  optimization_config: {
    q130_mode: "mode5_fullset",
    q130_margin_mode: "CROSS",
    q130_leverage: 5,
    q130_nav_pct: 250,
  },
  client: { engine_release_id: "er_quantbt_130", config_digest: "a".repeat(64) },
};

describe("QuantBT 1.3.0 multi-mode protocols and account config overrides", () => {
  it.each(["mode5_fullset", "single_pass_replay", "portfolio_multi_symbol"] as const)(
    "accepts %s with full_window and optional symbols basket",
    (protocol) => {
      const parsed = ResearchRequestedSpecSchema.safeParse({
        ...baseFullWindowSpec,
        protocol,
        ...(protocol === "portfolio_multi_symbol"
          ? { symbols: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "DOGEUSDT", "BNBUSDT"] }
          : {}),
      });
      expect(parsed.success).toBe(true);
    },
  );

  it("forbids walk_forward or missing windows on new QuantBT 1.3.0 full-sample protocols", () => {
    const missingWindow = ResearchRequestedSpecSchema.safeParse({
      ...baseFullWindowSpec,
      full_window: undefined,
    });
    expect(missingWindow.success).toBe(false);

    const withWalkForward = ResearchRequestedSpecSchema.safeParse({
      ...baseFullWindowSpec,
      walk_forward: {
        start: "2024-01-01T00:00:00Z",
        end_exclusive: "2025-01-01T00:00:00Z",
        split_mode: "2024-06-01T00:00:00Z",
        frequency: "weekly",
        window_mode: "expanding",
      },
    });
    expect(withWalkForward.success).toBe(false);
  });

  it("admits q130_* optimization_config keys only for er_quantbt_130 while keeping legacy profiles strict", () => {
    const compatibleProfile = {
      ...profiles[0],
      state: "ENABLED",
      dataset_id: undefined,
      protocol: "three_window_decay",
      execution_route: "signal_notional",
      optimization_mode: "mode_1_decay",
      optimization_schedule: "global",
      requested_spec_versions: ["research.requested-spec.v1", "research.requested-spec.v2"],
      engine_release_id: "er_quantbt_111",
      timeframe: "1h",
      trial_count: { min: 1, max: 10 },
      seed_policy: "REQUIRED",
      early_stopping_policy: "FORBIDDEN",
    };

    const q130Res = declarationConditions(baseFullWindowSpec, example.metadata, [compatibleProfile], ["1h"]);
    expect(DeclarationEstimateSchema.safeParse(q130Res).success).toBe(true);
    expect(q130Res.conditions.find((c) => c.key === "optimizer_overrides")?.state).toBe("PASS");

    const nonQ130Res = declarationConditions(
      { ...baseFullWindowSpec, client: { engine_release_id: "er_quantbt_111", config_digest: "a".repeat(64) }, protocol: "three_window_decay", full_window: undefined, windows: {
        is: { start: "2024-01-01T00:00:00Z", end_exclusive: "2024-05-01T00:00:00Z" },
        oos: { start: "2024-05-01T00:00:00Z", end_exclusive: "2024-09-01T00:00:00Z" },
        holdout: { start: "2024-09-01T00:00:00Z", end_exclusive: "2025-01-01T00:00:00Z" },
      } },
      example.metadata,
      [compatibleProfile],
      ["1h"],
    );
    expect(nonQ130Res.conditions.find((c) => c.key === "optimizer_overrides")?.state).toBe("FAIL");
  });

  it("run-admission helper allows q130_* overrides only on er_quantbt_130 and refuses foreign keys", () => {
    const q130ThreeWinSpec = {
      ...baseFullWindowSpec,
      protocol: "three_window_decay" as const,
      full_window: undefined,
      windows: {
        is: { start: "2024-01-01T00:00:00Z", end_exclusive: "2024-02-01T00:00:00Z" },
        oos: { start: "2024-02-01T00:00:00Z", end_exclusive: "2024-03-01T00:00:00Z" },
        holdout: { start: "2024-03-01T00:00:00Z", end_exclusive: "2024-04-01T00:00:00Z" },
      },
      optimization_config: {
        q130_mode: "mode5_fullset",
        q130_initial_capital_usd: 20000,
        q130_margin_mode: "CROSS",
        q130_leverage: 5,
        q130_oms_mode: "NETTING",
      },
    };
    expect(hasNonQ130OptimizationConfig(q130ThreeWinSpec as any)).toBe(false);
    expect(
      hasNonQ130OptimizationConfig({
        ...q130ThreeWinSpec,
        optimization_config: { ...q130ThreeWinSpec.optimization_config, pruner: "median" },
      } as any),
    ).toBe(true);
    expect(
      hasNonQ130OptimizationConfig({
        ...q130ThreeWinSpec,
        client: { engine_release_id: "er_quantbt_111", config_digest: "a".repeat(64) },
      } as any),
    ).toBe(true);
  });

  it("accepts engine-native QuantBT 1.3.0 route_params enums in schema and declarationConditions", () => {
    const cases = [
      {
        execution_route: "intrabar_bracket" as const,
        route_params: { intrabar: { level_mode: "percent_distance", same_bar_policy: "conservative", tick_size: "0.01" } },
      },
      {
        execution_route: "portfolio" as const,
        route_params: { portfolio: { mode: "longshort", sizing: "target_weight" } },
      },
      {
        execution_route: "reactive" as const,
        route_params: { reactive: { runtime: "numeric_block_intent_v1", audit_mode: "native_trace" } },
      },
      {
        execution_route: "dca_ladder" as const,
        route_params: { dca: { base_order_usd: "1000", safety_orders: 3, step_scale: "1.5" } },
      },
      {
        execution_route: "basket" as const,
        route_params: { basket: { gross_notional: "15000", freeze_hedge: true } },
      },
      {
        execution_route: "arbitrage" as const,
        route_params: { arbitrage: { arb_type: "stat_arb_pair", hedge_policy: "notional_neutral", notional: "12000", leg_b_symbol: "ETH-USDT-SWAP" } },
      },
    ];
    for (const c of cases) {
      const candidate = { ...baseFullWindowSpec, ...c };
      expect(ResearchRequestedSpecSchema.safeParse(candidate).success, c.execution_route).toBe(true);
      const profile = {
        ...profiles[0],
        profile_id: `q130.${c.execution_route}.v1`,
        state: "ENABLED" as const,
        dataset_id: undefined,
        protocol: "three_window_decay",
        execution_route: c.execution_route,
        optimization_mode: "mode_1_decay",
        optimization_schedule: "global",
        requested_spec_versions: ["research.requested-spec.v1", "research.requested-spec.v2"],
        engine_release_id: "er_quantbt_130",
        timeframe: "1h",
        trial_count: { min: 1, max: 400 },
        seed_policy: "OPTIONAL" as const,
        early_stopping_policy: "OPTIONAL" as const,
      };
      const cond = declarationConditions(candidate as any, example.metadata, [profile], ["1h"]);
      expect(cond.conditions.find((row) => row.key === "route_params")?.state, c.execution_route).toBe("PASS");
    }
  });

  it("allows omitted route_params on optional multi-symbol routes (portfolio, basket, arbitrage)", () => {
    for (const route of ["portfolio", "basket", "arbitrage"] as const) {
      const parsed = ResearchRequestedSpecSchema.safeParse({
        ...baseFullWindowSpec,
        execution_route: route,
        route_params: {},
      });
      expect(parsed.success, route).toBe(true);
    }
  });
});
