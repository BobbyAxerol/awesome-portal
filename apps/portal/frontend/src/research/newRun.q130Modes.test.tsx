import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewRun } from "./NewRun";
import type { AtlasDocument } from "./atlas";
import type { DraftConstraints, RunDraft } from "./runDraft";
import {
  DEFAULT_Q130_ACCOUNT_CONFIG,
  OKX_CORE_5_SYMBOLS,
  patchQ130AccountConfig,
  patchQ130Mode,
  patchQ130Symbols,
  readQ130AccountConfig,
  readQ130Mode,
  readQ130Symbols,
  serializeRequestedSpec,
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
    expect(readQ130Symbols(portDraft)).toEqual([...OKX_CORE_5_SYMBOLS]);
    expect(serializeRequestedSpec(portDraft).optimization_config).toEqual({
      q130_mode: "portfolio_multi_symbol",
      q130_symbols: OKX_CORE_5_SYMBOLS.join(","),
    });

    const trimmedPort = { ...portDraft, ...patchQ130Symbols(portDraft, ["BTCUSDT", "ETHUSDT"]) };
    expect(readQ130Symbols(trimmedPort)).toEqual(["BTCUSDT", "ETHUSDT"]);

    const reset = { ...trimmedPort, ...patchQ130Mode(trimmedPort, "standard") };
    expect(serializeRequestedSpec(reset).optimization_config).toEqual({});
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
        q130_symbols: OKX_CORE_5_SYMBOLS.join(","),
      },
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

    fireEvent.click(document.querySelector('[data-step-pill="optimization"]') as HTMLElement);
    const panel = document.querySelector("[data-account-config]") as HTMLElement;
    expect(panel).not.toBeNull();
    fireEvent.change(document.querySelector('[data-account-field="leverage"]') as HTMLInputElement, {
      target: { value: "8" },
    });
    expect(current.optimizationConfigOverrides.q130_leverage).toBe(8);
  });
});
