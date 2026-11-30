/**
 * A4-C · QA-05 / QF-03-16 · one sizing from the instruction to the run request, on the imported signal-notional route (p17).
 *
 * The chain (as-built `SP/a4/C_ASBUILT.md` §1): the default template `sma-regime-example@1.1.0` declares `weight` FIXED at 1 and
 * returns ±weight as `signal_notional`; the runtime pack 1.2.0 says the engine holds weight × alloc_per_trade (2 000 USD); the p17
 * child builds its QuantBT endpoint with `alloc_per_trade=2_000`; the plan's requested spec carries the weight as the pin row
 * `parameter_space_overrides.weight`, and run admission accepts a FIXED pin only at its declared value. The route itself adds no
 * sizing input: `route_params` is `{}` on every probe, so sizing never differs between two p17 runs except through the source.
 *
 * Proves: the pack, the template, the producer constant and the compiled plan carry the same unit and value; the compiler refuses a
 * FIXED pin at another value with the admission's own code (before A4-C it compiled READY_TO_APPROVE and the run was refused at
 * admission), so a sizing the source fixes cannot be "aligned" through a probe pin; a declared non-fixed sizing pin is an ordinary
 * probe input and compiles.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { packByRef } from "../src/ai-native/context/packs/registry";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { compileProbePlan, type CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";

const repoRoot = resolve(__dirname, "../../..");
const PACK = "runtime:imported_signal_notional_v1:1.2.0";
const TEMPLATE = "sma-regime-example@1.1.0";
const ALPHA = { alpha_id: "a_a4c_weight", alpha_version_id: "av_a4c_weight_1_0_0" };
const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const data = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const p17 = {
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
};

/** The literal parameter_space of a template's ALPHA_CONTRACT, read from its bytes (int / float ranges and fixed values only). */
function declaredSpace(text: string): Record<string, Record<string, unknown>> {
  const rows = [...text.matchAll(/"([a-z_]+)": (\{"kind": "[a-z_]+"[^}]*\})/g)];
  return Object.fromEntries(rows.map((row) => [row[1]!, JSON.parse(row[2]!) as Record<string, unknown>]));
}

const templateText = new AiNativeDraftTemplates().load(TEMPLATE).source_text;
const space = declaredSpace(templateText);
const compile = (pins: x.AiNativeProbeSpecInput["pins"], parameterSpace: Record<string, Record<string, unknown>> = space) => compileProbePlan({
  experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa", planRevisionId: "pl_aaaaaaaaaaaaaaaaaaaa",
  spec: x.AiNativeProbeSpecSchema.parse({ source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
    data, windows, pins, random_seed: 7, baseline_run_id: null }),
  facts: { source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17] } as never,
    parameterSpace: parameterSpace as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null },
});
const BASE_PINS = { fast: 10, slow: 40, gate: { decimal: "0.006" } };

describe("A4-C · QF-03-16 sizing: pack, template, producer and plan agree", () => {
  it("the template's weight is FIXED at 1, the pack's unit is weight × 2 000 USD, and the p17 child builds that allocation", () => {
    expect(space.weight).toEqual({ kind: "fixed", value: 1 });
    expect(templateText).toContain('"signal_notional": target');
    expect(templateText).toContain("weight x alloc_per_trade (2 000 USD)");
    const pack = packByRef(PACK)!;
    expect(pack.content).toContain("signal_notional is a weight, not a currency amount");
    expect(pack.content).toContain("weight × alloc_per_trade (2 000 USD)");
    expect(pack.content).toContain("A weight of 1 is 2 000 USD");
    const child = readFileSync(resolve(repoRoot, "apps/portal/backend/src/portal_api/workers/research_child.py"), "utf8");
    const p17Body = child.slice(child.indexOf("def _run_p17_imported_signal_notional"), child.indexOf("def _wfo_output_root"));
    expect(p17Body).toMatch(/signal_notional_endpoint\(\s*initial_capital=20_000,\s*leverage=3,\s*alloc_per_trade=2_000,/);
  });

  it("the compiled plan carries the template's weight as the pin row the run admits, and the route adds no sizing input", () => {
    const pinned = compile({ ...BASE_PINS, weight: 1 });
    expect(pinned.compilation_status).toBe("READY_TO_APPROVE");
    expect(pinned.requested_spec?.parameter_space_overrides).toContainEqual({ name: "weight", kind: "pin", value: 1 });
    expect(pinned.requested_spec?.route_params).toEqual({});
    const unpinned = compile(BASE_PINS);
    expect(unpinned.compilation_status).toBe("READY_TO_APPROVE"); // a FIXED parameter needs no pin: admission binds the declared 1
    expect(unpinned.requested_spec?.parameter_space_overrides.map((row) => row.name)).not.toContain("weight");
    expect(unpinned.requested_spec?.route_params).toEqual({});
  });

  it("a FIXED weight pinned at another value is refused with the admission's code; a declared range weight is an ordinary pin", () => {
    const moved = compile({ ...BASE_PINS, weight: { decimal: "1.5" } });
    expect(moved.compilation_status).toBe("INCOMPLETE");
    expect(moved.refusals).toContainEqual({ reason_code: "ALPHA_PARAMETER_OUTSIDE_DECLARATION", field_path: ["parameter_space_overrides", "weight"] });
    expect(moved.execution_manifest_digest).toBeNull();
    const ranged = compile({ ...BASE_PINS, weight: { decimal: "1.5" } }, { ...space, weight: { kind: "float_range", low: 0.5, high: 3, step: 0.5 } });
    expect(ranged.compilation_status).toBe("READY_TO_APPROVE");
    expect(ranged.requested_spec?.parameter_space_overrides).toContainEqual({ name: "weight", kind: "pin", value: 1.5 });
  });
});
