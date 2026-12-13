import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewRun } from "./NewRun";
import { FIXED_OPTIONS } from "./runSetup.s02.test";
import type { AtlasDocument } from "./atlas";
import type { DraftConstraints, RunDraft } from "./runDraft";
import {
  BINANCE_CORE_5_SYMBOLS,
  DEFAULT_Q130_ACCOUNT_CONFIG,
  DEFAULT_Q130_SELECTOR,
  OKX_SWAP_CORE_5_SYMBOLS,
  venueSymbolsForDataset,
  computeValidFirstOos,
  defaultRouteParamsFor,
  isUntouched,
  parameterEntriesFrom,
  parameterStatus,
  patchQ130AccountConfig,
  patchQ130Mode,
  patchQ130Selector,
  patchQ130Symbols,
  readQ130AccountConfig,
  readQ130Mode,
  readQ130Selector,
  readQ130Symbols,
  serializeRequestedSpec,
  validateParameters,
} from "./runDraft";
import { emptyDraft } from "./NewRunRoute";
import { researchState } from "./state";

afterEach(cleanup);

function baseDraft(overrides: Partial<RunDraft> = {}): RunDraft {
  return {
    ...emptyDraft(),
    alphaId: "v2_1_q130",
    alphaVersionId: "av_01",
    strategyId: "v2_1_q130",
    datasetId: "crypto-okx-1m",
    symbol: "BTCUSDT",
    timeframe: "1h",
    windows: {
      is: { start: "2024-01-01T00:00", endExclusive: "2024-07-01T00:00" },
      oos: { start: "2024-07-01T00:00", endExclusive: "2025-01-01T00:00" },
      holdout: { start: "2025-01-01T00:00", endExclusive: "2025-06-01T00:00" },
    },
    optimizationMode: "mode_1_decay",
    optimizationSchedule: "global",
    optunaTrials: "1",
    randomSeed: "42",
    engineReleaseId: "er_quantbt_130",
    configDigest: "a".repeat(64),
    ...overrides,
  };
}

const LIMITS: DraftConstraints = {
  declaredTimeframes: ["1h", "4h"],
  seedRequired: true,
  trialCeiling: 4000,
  entrypoint: "alpha.v21:run",
  blockedRoutes: {},
  requiredColumns: ["open", "high", "low", "close", "volume"],
  warmupBars: 120,
};

const ATLAS: AtlasDocument = {
  schema_version: "research-engine-atlas.v1",
  manifest_revision: 7,
  current_release: {
    release_id: "er_quantbt_130",
    package: "quantbt",
    expected_version: "1.3.0",
    installed_version: "1.3.0",
    verified: true,
    native_package: null,
    native_expected_version: null,
    native_installed_version: null,
    detail: null,
    trial_ceiling: 4000,
    optimizer_defaults: { schema_version: "research.optimizer-defaults.v1", groups: [] },
    submission_constraints: {
      profile_id: "p10.fixed-qualification.v1",
      optimization_overrides: "FORBIDDEN",
      accepted_trial_count: 1,
      early_stopping: "MUST_BE_NULL",
      random_seed: "MUST_BE_NULL",
      reason: "Fixture",
    },
  },
  historical_releases: [],
  routes: [
    {
      route_id: "signal_notional",
      family: "signal",
      execution_contract: "close_target_v2",
      backend: "native_vectorized",
      report_levels: ["audit"],
      default_for_new_runs: true,
      axes: {
        engine: "ENGINE_SUPPORTED",
        integration: "ADAPTER_AVAILABLE",
        evidence: "EVIDENCE_MAPPED",
        admission: "P04_BASELINE_ONLY",
      },
      reason: "Certified",
      required_input_class: "single_symbol_ohlcv_plus_signal",
    },
  ],
  modes: [],
  claims: [],
  evidence_contract: {
    schema_id: "research-run-evidence.v1",
    required_fields: ["engine_release_id"],
    writer_state: "P05_OWNED_NOT_ACTIVE",
  },
  unsupported: [],
} as unknown as AtlasDocument;

describe("QuantBT 1.3.0 multi-mode draft helpers and sparse serialization", () => {
  it("preserves empty optimizationConfigOverrides at defaults and round-trips q130 modes", () => {
    const clean = baseDraft();
    expect(readQ130Mode(clean)).toBe("standard");
    expect(serializeRequestedSpec(clean).optimization_config).toEqual({});

    const mode5Draft = { ...clean, ...patchQ130Mode(clean, "mode5_fullset") };
    expect(readQ130Mode(mode5Draft)).toBe("mode5_fullset");
    expect(serializeRequestedSpec(mode5Draft).optimization_config).toEqual({ q130_mode: "mode5_fullset" });

    const portDraft = { ...clean, ...patchQ130Mode(clean, "portfolio_multi_symbol") };
    expect(readQ130Symbols(portDraft)).toEqual([...OKX_SWAP_CORE_5_SYMBOLS]);
    expect(serializeRequestedSpec(portDraft).optimization_config).toEqual({
      q130_mode: "portfolio_multi_symbol",
      q130_symbols: OKX_SWAP_CORE_5_SYMBOLS.join(","),
    });

    const binanceClean = baseDraft({ datasetId: "crypto-binance-1m", symbol: "BTCUSDT" });
    expect(venueSymbolsForDataset(binanceClean.datasetId, binanceClean.symbol)).toEqual([...BINANCE_CORE_5_SYMBOLS]);
    expect(defaultRouteParamsFor("basket")).toEqual({ basket: { gross_notional: "20000" } });
    expect(defaultRouteParamsFor("arbitrage")).toEqual({
      arbitrage: { arb_type: "stat_arb_pair", hedge_policy: "notional_neutral", notional: "20000" },
    });

    const trimmedPort = { ...portDraft, ...patchQ130Symbols(portDraft, ["BTCUSDT", "ETHUSDT"]) };
    expect(readQ130Symbols(trimmedPort)).toEqual(["BTCUSDT", "ETHUSDT"]);

    const reset = { ...trimmedPort, ...patchQ130Mode(trimmedPort, "standard") };
    expect(serializeRequestedSpec(reset).optimization_config).toEqual({});

    const selDraft = { ...mode5Draft, ...patchQ130Selector(mode5Draft, "full_dro_cvar") };
    expect(readQ130Selector(selDraft)).toBe("full_dro_cvar");
    expect(serializeRequestedSpec(selDraft).optimization_config).toEqual({
      q130_mode: "mode5_fullset",
      q130_selector: "full_dro_cvar",
    });
    const resetDefaultSel = { ...selDraft, ...patchQ130Selector(selDraft, DEFAULT_Q130_SELECTOR) };
    expect(serializeRequestedSpec(resetDefaultSel).optimization_config).toEqual({ q130_mode: "mode5_fullset" });
    const leaveMode5 = { ...selDraft, ...patchQ130Mode(selDraft, "single_pass_replay") };
    expect(serializeRequestedSpec(leaveMode5).optimization_config).toEqual({ q130_mode: "single_pass_replay" });
  });

  it("writes only non-default account/margin settings and cleans them when reset", () => {
    const clean = baseDraft();
    expect(readQ130AccountConfig(clean)).toEqual(DEFAULT_Q130_ACCOUNT_CONFIG);

    const edited = {
      ...clean,
      ...patchQ130AccountConfig(clean, { leverage: "10", marginMode: "ISOLATED", navPct: "250" }),
    };
    expect(serializeRequestedSpec(edited).optimization_config).toEqual({
      q130_leverage: 10,
      q130_margin_mode: "ISOLATED",
      q130_nav_pct: 250,
    });

    const reverted = {
      ...edited,
      ...patchQ130AccountConfig(edited, { leverage: "5", marginMode: "CROSS", navPct: "100" }),
    };
    expect(serializeRequestedSpec(reverted).optimization_config).toEqual({});
  });
});

describe("NewRun QuantBT 1.3.0 mode strip, basket selector, and account config panel", () => {
  it("keeps [data-protocol] intact while switching [data-q130-mode] and revealing portfolio basket + account panel", () => {
    const onPatch = vi.fn();
    let current = baseDraft();
    const { rerender } = render(
      <NewRun
        draft={current}
        patch={(change) => {
          onPatch(change);
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );

    fireEvent.click(document.querySelector('[data-step-pill="windows"]') as HTMLElement);
    expect(document.querySelectorAll("[data-protocol]")).toHaveLength(2);
    expect(document.querySelectorAll("[data-q130-mode]")).toHaveLength(4);
    expect(document.querySelector("[data-q130-symbols]")).toBeNull();

    fireEvent.click(document.querySelector('[data-q130-mode="portfolio_multi_symbol"]') as HTMLElement);
    expect(onPatch).toHaveBeenCalledWith({
      optimizationConfigOverrides: {
        q130_mode: "portfolio_multi_symbol",
        q130_symbols: OKX_SWAP_CORE_5_SYMBOLS.join(","),
      },
      executionRoute: "portfolio",
      protocol: "three_window_decay",
      routeParams: { portfolio: { mode: "longshort", sizing: "target_weight" } },
      optunaTrials: "1",
      earlyStopping: "",
    });

    rerender(
      <NewRun
        draft={current}
        patch={(change) => {
          onPatch(change);
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );
    expect(document.querySelector("[data-q130-symbols]")).not.toBeNull();
    expect(document.querySelectorAll("[data-q130-symbol]")).toHaveLength(5);

    fireEvent.click(document.querySelector('[data-q130-mode="mode5_fullset"]') as HTMLElement);
    rerender(
      <NewRun
        draft={current}
        patch={(change) => {
          onPatch(change);
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );
    const selEl = document.querySelector("[data-q130-selector]") as HTMLSelectElement;
    expect(selEl).not.toBeNull();
    fireEvent.change(selEl, { target: { value: "full_dro_cvar" } });
    expect(current.optimizationConfigOverrides.q130_selector).toBe("full_dro_cvar");

    fireEvent.click(document.querySelector('[data-step-pill="optimization"]') as HTMLElement);
    const panel = document.querySelector("[data-account-config]") as HTMLElement;
    expect(panel).not.toBeNull();
    fireEvent.change(document.querySelector('[data-account-field="leverage"]') as HTMLInputElement, {
      target: { value: "8" },
    });
    expect(current.optimizationConfigOverrides.q130_leverage).toBe(8);
  });

  it("populates engine-valid defaultRouteParamsFor and makes admitted RoutePanel fields interactive", () => {
    expect(defaultRouteParamsFor("intrabar_bracket")).toEqual({
      intrabar: { level_mode: "percent_distance", same_bar_policy: "conservative", tick_size: "0.01" },
    });
    expect(defaultRouteParamsFor("portfolio")).toEqual({
      portfolio: { mode: "longshort", sizing: "target_weight" },
    });
    expect(defaultRouteParamsFor("signal_notional")).toEqual({});

    const atlasWithIntrabar: AtlasDocument = {
      ...ATLAS,
      routes: [
        ...ATLAS.routes,
        {
          route_id: "intrabar_bracket",
          family: "bracket",
          execution_contract: "intrabar_bracket_v1",
          backend: "native_intrabar",
          report_levels: ["audit"],
          default_for_new_runs: false,
          axes: {
            engine: "ENGINE_SUPPORTED",
            integration: "ADAPTER_AVAILABLE",
            evidence: "EVIDENCE_MAPPED",
            admission: "P04_BASELINE_ONLY",
          },
          reason: "Unlocked in Q130",
          required_input_class: "ohlcv_plus_intrabar",
          engine_facts: {
            description: "Intrabar bracket route",
            method: "single_pass",
            walk_forward_status: "not_listed",
            method_basis: "single_pass",
            resolved_backend: { state: "RESOLVED", value: "native_intrabar", engine_mode: "intrabar_bracket", reason: null },
            support_matrix: null,
            route_params: {
              group: "intrabar",
              fields: [
                {
                  name: "level_mode",
                  engine_field: "level_mode",
                  requested_spec_values: ["hlc_conservative", "ohlc_path", "close_only"],
                  engine_values: ["absolute_price", "price_distance", "percent_distance"],
                  accepted_by_engine: [],
                  note: "Level mode",
                  source: [],
                },
              ],
            },
            source: [],
          },
        } as unknown as AtlasDocument["routes"][number],
      ],
    };

    let current = baseDraft({
      executionRoute: "intrabar_bracket",
      routeParams: defaultRouteParamsFor("intrabar_bracket"),
    });
    const onPatch = vi.fn((change: Partial<RunDraft>) => {
      current = { ...current, ...change };
    });
    render(
      <NewRun
        draft={current}
        patch={onPatch}
        limits={LIMITS}
        atlas={atlasWithIntrabar}
        atlasState={researchState({ kind: "ok", rowCount: 2 })}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );
    fireEvent.click(document.querySelector('[data-step-pill="route"]') as HTMLElement);
    const select = document.querySelector('[data-route-param="level_mode"]') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.disabled).toBe(false);
    expect(select.textContent).not.toContain("not an engine value");
    expect(select.value).toBe("percent_distance");
    fireEvent.change(select, { target: { value: "absolute_price" } });
    expect(current.routeParams.intrabar?.level_mode).toBe("absolute_price");
  });

  it("accepts non-numeric and numeric fixed parameters without blocking preflight while refusing tampered fixed values", () => {
    const entries = parameterEntriesFrom({
      arch_id: { kind: "fixed", value: "mode5_sobol_032" },
      core_family: { kind: "fixed", value: "donchian_keltner" },
      enable_filter: { kind: "fixed", value: true },
      sl_mult: { kind: "fixed", value: 2.0 },
    } as never);

    expect(entries.every((entry) => isUntouched(entry))).toBe(true);
    for (const entry of entries) {
      const status = parameterStatus(entry);
      expect(status.tone).toBe("narrowed");
      expect(status.text).toBe(`pinned at ${entry.low} — fixed, out of sweep dims`);
    }

    const cleanDraft = baseDraft({ parameters: entries });
    expect(validateParameters(cleanDraft, LIMITS)).toBeNull();
    expect(serializeRequestedSpec(cleanDraft).parameter_space_overrides).toEqual([]);

    const tampered = { ...entries[0]!, low: "other_arch" };
    expect(parameterStatus(tampered)).toEqual({
      name: "arch_id",
      text: "pin value outside declared space — refused",
      tone: "refused",
    });
    expect(validateParameters(baseDraft({ parameters: [tampered, ...entries.slice(1)] }), LIMITS)).toBe(
      "arch_id: pin value outside declared space — refused",
    );
  });

  it("computeValidFirstOos keeps first OOS strictly inside (start, endExclusive) and aligns 1-fold Mode 5 windows", () => {
    expect(computeValidFirstOos("2020-01-01T00:00", "2025-01-01T00:00", "quarterly", 1, "2026-01-01T00:00")).toBe("2024-10-03T00:00");
    expect(computeValidFirstOos("2025-01-01T00:00", "2025-02-01T00:00", "quarterly", 1, "2026-01-01T00:00")).toBe("2025-01-24T00:00");
    expect(computeValidFirstOos("2022-01-01T00:00", "2026-01-01T00:00", "quarterly", 8, "2024-06-01T00:00")).toBe("2024-06-01T00:00");
    expect(computeValidFirstOos("2022-01-01T00:00", "2024-01-01T00:00", "quarterly", 8, "2026-01-01T00:00")).toBe("2023-04-20T00:00");

    let current = baseDraft({
      protocol: "advanced",
      walkForward: {
        start: "2020-01-01T00:00",
        endExclusive: "2026-06-01T00:00",
        splitMode: "2026-01-01T00:00",
        frequency: "quarterly",
        windowMode: "expanding",
      },
      optimizationMode: "mode_5_full_robust",
      optimizationSchedule: "global",
      optimizationConfigOverrides: { q130_mode: "mode5_fullset" },
    });
    render(
      <NewRun
        draft={current}
        patch={(change) => {
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );
    fireEvent.click(document.querySelector('[data-step-pill="windows"]') as HTMLElement);
    const endInput = document.querySelector('input[aria-label="Analysis end exclusive"]') as HTMLInputElement;
    expect(endInput).not.toBeNull();
    fireEvent.change(endInput, { target: { value: "2025-01-01" } });
    expect(current.walkForward.endExclusive).toBe("2025-01-01T00:00");
    expect(current.walkForward.splitMode < current.walkForward.endExclusive).toBe(true);
    expect(current.walkForward.splitMode > current.walkForward.start).toBe(true);
  });

  it("disables Mode 5 when served setup lacks a Mode 5 recipe and offers Auto-fix gates for stale earlyStopping / overrides", () => {
    const baseFixed = FIXED_OPTIONS.profiles[0]!;
    const setupWithoutMode5 = {
      ...structuredClone(FIXED_OPTIONS),
      context: { alpha_version_id: "av_01", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
      profiles: [
        {
          ...baseFixed,
          profile_id: "p10.fixed.v1",
          state: "ENABLED",
          reason_code: null,
          protocol: "three_window_decay",
          execution_route: "signal_notional",
          optimization_mode: "mode_1_decay",
          optimization_schedule: "global",
          trial_count: { min: 1, max: 1, default: 1 },
          seed_policy: "FORBIDDEN",
          random_seed: null,
          early_stopping_policy: "FORBIDDEN",
          recipe: { key: "fixed_3w", label: "Quick check · Three Window", rank: 1 },
        },
      ],
    };

    let current = baseDraft({
      protocol: "three_window_decay",
      executionRoute: "signal_notional",
      optimizationMode: "mode_1_decay",
      optimizationSchedule: "global",
      optunaTrials: "24",
      earlyStopping: "10",
      optimizationConfigOverrides: { q130_mode: "mode5_fullset" },
    });
    render(
      <NewRun
        draft={current}
        patch={(change) => {
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        setup={{ status: "served", options: setupWithoutMode5 as never, error: null, retry: vi.fn(), invalidate: vi.fn() }}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );
    fireEvent.click(document.querySelector('[data-step-pill="windows"]') as HTMLElement);
    const mode5Btn = document.querySelector('[data-q130-mode="mode5_fullset"]') as HTMLButtonElement;
    expect(mode5Btn.disabled).toBe(true);
    const fixBar = document.querySelector("[data-preflight-autofix-bar]") as HTMLElement;
    expect(fixBar).not.toBeNull();
    expect(Number(fixBar.getAttribute("data-gate-issues"))).toBeGreaterThanOrEqual(2);
    fireEvent.click(document.querySelector('[data-action="autofix-gates"]') as HTMLElement);
    expect(current.earlyStopping).toBe("");
    expect(current.optunaTrials).toBe("1");
    expect(current.optimizationConfigOverrides.q130_mode).toBeUndefined();
  });

  it("keeps Mode 5 enabled on imported q130.* route profiles and accepts 1–64 trials without gate mismatch", () => {
    const baseFixed = FIXED_OPTIONS.profiles[0]!;
    const setupWithQ130 = {
      ...structuredClone(FIXED_OPTIONS),
      context: { alpha_version_id: "av_imported_1", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
      profiles: [
        {
          ...baseFixed,
          profile_id: "q130.signal_notional.v1",
          state: "ENABLED",
          reason_code: null,
          protocol: "three_window_decay",
          execution_route: "signal_notional",
          optimization_mode: "mode_1_decay",
          optimization_schedule: "global",
          trial_count: { min: 1, max: 1, default: 1 },
          seed_policy: "REQUIRED",
          random_seed: 42,
          early_stopping_policy: "FORBIDDEN",
          recipe: { key: "q130_sig", label: "Q130 · Signal Notional", rank: 1 },
        },
      ],
    };

    let current = baseDraft({
      protocol: "three_window_decay",
      executionRoute: "signal_notional",
      optimizationMode: "mode_1_decay",
      optimizationSchedule: "global",
      optunaTrials: "1",
      earlyStopping: "",
    });
    const view = render(
      <NewRun
        draft={current}
        patch={(change) => {
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        setup={{ status: "served", options: setupWithQ130 as never, error: null, retry: vi.fn(), invalidate: vi.fn() }}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );
    fireEvent.click(document.querySelector('[data-step-pill="windows"]') as HTMLElement);
    const mode5Btn = document.querySelector('[data-q130-mode="mode5_fullset"]') as HTMLButtonElement;
    expect(mode5Btn.disabled).toBe(false);
    fireEvent.click(mode5Btn);
    expect(current.optimizationConfigOverrides.q130_mode).toBe("mode5_fullset");
    expect(current.optunaTrials).toBe("1");

    const propsFor = (draft: typeof current) => ({
      draft,
      patch: (change: Partial<typeof current>) => {
        current = { ...current, ...change };
      },
      limits: LIMITS,
      atlas: ATLAS,
      atlasState: researchState({ kind: "ok" as const, rowCount: 1 }),
      setup: { status: "served" as const, options: setupWithQ130 as never, error: null, retry: vi.fn(), invalidate: vi.fn() },
      preflight: null,
      preflightState: researchState({ kind: "ok" as const, rowCount: 0 }),
      onRunPreflight: vi.fn(),
      mayCreateRun: false,
      canSubmit: false,
      created: null,
      createState: researchState({ kind: "ok" as const, rowCount: 0 }),
      outcomeUnknown: false,
      onSubmit: vi.fn(),
      onRecheck: vi.fn(),
    });

    view.rerender(<NewRun {...propsFor(current)} />);
    const fixBar = document.querySelector("[data-preflight-autofix-bar]") as HTMLElement;
    expect(fixBar).not.toBeNull();
    expect(fixBar.getAttribute("data-gate-issues")).toBe("0");
    expect(fixBar.textContent).toContain("trials 1–64");

    current = { ...current, optunaTrials: "16" };
    view.rerender(<NewRun {...propsFor(current)} />);
    expect(document.querySelector("[data-preflight-autofix-bar]")?.getAttribute("data-gate-issues")).toBe("0");

    current = { ...current, optunaTrials: "99" };
    view.rerender(<NewRun {...propsFor(current)} />);
    expect(document.querySelector("[data-preflight-autofix-bar]")?.getAttribute("data-gate-issues")).toBe("1");
    fireEvent.click(document.querySelector('[data-action="autofix-gates"]') as HTMLElement);
    expect(current.optunaTrials).toBe("8");
  });

  it("renders the Q130 Route Readiness Matrix in RouteStep and supports Pin all to defaults in ParametersStep", () => {
    let current = baseDraft({
      parameters: parameterEntriesFrom({
        len_atr: { kind: "int_range", low: 10, high: 30, step: 5 },
        rvol: { kind: "float_range", low: 1.0, high: 2.0, step: 0.2 },
      }),
    });
    render(
      <NewRun
        draft={current}
        patch={(change) => {
          current = { ...current, ...change };
        }}
        limits={LIMITS}
        atlas={ATLAS}
        atlasState={researchState({ kind: "ok", rowCount: 1 })}
        preflight={null}
        preflightState={researchState({ kind: "ok", rowCount: 0 })}
        onRunPreflight={vi.fn()}
        mayCreateRun={false}
        canSubmit={false}
        created={null}
        createState={researchState({ kind: "ok", rowCount: 0 })}
        outcomeUnknown={false}
        onSubmit={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );

    fireEvent.click(document.querySelector('[data-step-pill="route"]') as HTMLElement);
    expect(document.querySelector("[data-capability-matrix]")).not.toBeNull();
    expect(document.querySelectorAll("[data-capability-row]")).toHaveLength(8);
    fireEvent.click(document.querySelector('[data-capability-select="basket"]') as HTMLElement);
    expect(current.executionRoute).toBe("basket");
    expect(current.routeParams).toEqual({ basket: { gross_notional: "20000" } });

    fireEvent.click(document.querySelector('[data-step-pill="parameters"]') as HTMLElement);
    const pinAllBtn = document.querySelector('[data-action="pin-all-defaults"]') as HTMLButtonElement;
    expect(pinAllBtn).not.toBeNull();
    fireEvent.click(pinAllBtn);
    expect(current.parameters.every((p) => p.dimension === "pin")).toBe(true);
    expect(current.parameters.find((p) => p.name === "len_atr")?.low).toBe("20");
  });
});
