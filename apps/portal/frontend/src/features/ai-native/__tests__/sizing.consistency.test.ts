/**
 * A4-C · QA-05 / QF-03-16 · one sizing on the imported signal-notional route (p17), from the template 01 and 02 offer to the plan 04
 * sends and the matched plan 03 compiles.
 *
 * The chain (as-built `SP/a4/C_ASBUILT.md` §1): the default template declares `weight` FIXED at 1 and returns ±weight as
 * `signal_notional`; the runtime pack the agent reads for AUTHORING on this route says the engine holds weight × alloc_per_trade
 * (2 000 USD); 04 draws the FIXED weight read-only and still sends it as the pin `weight: 1`; 03's matched plan can align a pin
 * (`parameter_space_overrides.<name>`) on the baseline's own row, never a pin the source fixes and never the route, whose
 * `route_params` is `{}` on every probe. The hi-fi's `sizing notional 1.0 vs 1.5 · sizing = run binding scale` has no run-binding
 * axis to align on this route; sizing lives in the source.
 * [UI_FIXTURE lane: no fetch] — pure state and repository bytes, never a real-lane receipt.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { AiNativeDraftRevisionContract, AiNativePlanRevision, AiNativeProbeSpec } from "../api/types";
import { TEMPLATE_ID } from "../state/drafts";
import {
  alignmentOf,
  baselineInputsOf,
  baselineWords,
  fixedPinsOf,
  matchedSpec,
  MATCHED_STAYS,
  staysLines,
  STAYS_FIXED,
} from "../state/matchedPlan";
import { FIXED_PIN_WORDS, fixedPinNames, planInputsOf, probeSpecOfInputs } from "../state/verifyInputs";
import { COLD_TITLES } from "../state/writeIndicator";

const REPO = join(process.cwd(), "..", "..", "..");
const TEMPLATES = join(REPO, "packages", "contracts", "ai-native", "templates");
const read = (...path: string[]) => readFileSync(join(REPO, ...path), "utf8");

const DFT = "dft_a4csizingaaaaaaaaaaa";
const REV = "drv_a4csizingaaaaaaaaaaa";
const DIGEST = `sha256:${"5".repeat(64)}`;

function contract(weight: { role: "FIXED"; value: number } | { role: "RANGE" }): AiNativeDraftRevisionContract {
  const range = (name: string) => ({ name, declaration: { kind: "int_range" }, role: "RANGE", fixed: null, default: { state: "NOT_DECLARED" } });
  return {
    schema_version: "ai_native.draft_revision_contract.v1",
    draft_id: DFT,
    revision_id: REV,
    source_digest: DIGEST,
    parse: { state: "PARSED", reason_code: null, message: null, line: null },
    version_label: null,
    declaration: null,
    parameters: [range("fast"), range("slow"), range("gate"),
      weight.role === "FIXED"
        ? { name: "weight", declaration: { kind: "fixed", value: weight.value }, role: "FIXED", fixed: { value: weight.value }, default: { state: "NOT_DECLARED" } }
        : range("weight")],
    required_pins: ["fast", "slow", "gate", "weight"], // the server lists every declared name (drafts.service.ts), FIXED ones included
  } as unknown as AiNativeDraftRevisionContract;
}

const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const probe = (pins: AiNativeProbeSpec["pins"], source: "WORKSPACE_REVISION" | "REGISTERED_ALPHA_VERSION" = "WORKSPACE_REVISION"): AiNativeProbeSpec => ({
  source: source === "WORKSPACE_REVISION"
    ? { kind: "WORKSPACE_REVISION", draft_id: DFT, revision_id: REV }
    : { kind: "REGISTERED_ALPHA_VERSION", alpha_id: "a_a4c", alpha_version_id: "av_a4c_1_0_0", digest: DIGEST },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  windows,
  pins,
  random_seed: 7,
  baseline_run_id: "rrun_baselineaaaaaaaaaaaa",
} as unknown as AiNativeProbeSpec);

const comparability = (intended: string[], uncontrolled: string[]) => ({
  status: "CONFOUNDED" as const,
  baseline_run_id: "rrun_baselineaaaaaaaaaaaa",
  same_axes: ["data.dataset_id"],
  intended_differences: ["alpha_binding", ...intended],
  uncontrolled_differences: uncontrolled,
  missing_axes: [],
  interpretation_limits: [],
});

/** A baseline requested spec as Research publishes it: the pins as `parameter_space_overrides` rows, the route without params. */
const baseline = (weight: number | null) => ({
  requested_spec: {
    random_seed: 7,
    route_params: {},
    parameter_space_overrides: [
      { name: "fast", kind: "pin", value: 10 },
      { name: "gate", kind: "pin", value: 0.006 },
      { name: "slow", kind: "pin", value: 40 },
      ...(weight === null ? [] : [{ name: "weight", kind: "pin", value: weight }]),
    ],
  },
}) as never;

describe("A4-C · QF-03-16 one sizing: template, pack, 04 plan, 03 matched plan", () => {
  it("the default template is the weight template: weight FIXED 1, ±weight as signal_notional, the pack's unit in its note", () => {
    const index = JSON.parse(readFileSync(join(TEMPLATES, "index.json"), "utf8")) as { templates: Array<{ template_id: string; file: string }> };
    const entry = index.templates.find((row) => row.template_id === TEMPLATE_ID)!;
    expect(TEMPLATE_ID).toBe("sma-regime-example@1.1.0");
    expect(COLD_TITLES.template).toContain("sma-regime-example 1.1.0");
    const text = readFileSync(join(TEMPLATES, entry.file), "utf8");
    expect(text).toContain('"weight": {"kind": "fixed", "value": 1}');
    expect(text).toContain("target = weight");
    expect(text).toContain("weight x alloc_per_trade (2 000 USD)");
    /* The runtime pack the agent is given on this route states the same unit and value (control-api skills.ts, pack 1.2.0). */
    const pack = read("apps", "control-api", "src", "ai-native", "context", "packs", "skills.ts");
    expect(pack).toContain("signal_notional is a weight, not a currency amount: the engine holds weight × alloc_per_trade (2 000 USD)");
    expect(pack).toContain("A weight of 1 is 2 000 USD");
  });

  it("04 draws the FIXED weight read-only and the plan payload carries it as the pin weight 1 (the value the run admits)", () => {
    const plan = { spec: probe({ fast: 10, slow: 40, gate: { decimal: "0.006" } }), missing: [] } as unknown as AiNativePlanRevision;
    const held = contract({ role: "FIXED", value: 1 });
    expect([...fixedPinNames(plan, held)]).toEqual(["weight"]);
    expect(FIXED_PIN_WORDS).toBe("fixed by the source's contract · bound as declared");
    const inputs = planInputsOf(plan, held);
    expect(inputs.pins.weight).toBe("1");
    const sent = probeSpecOfInputs(plan, inputs);
    expect(sent.pins.weight).toBe(1);
  });

  it("03 · a sizing pin the source fixes stays different with its reason; the route stays different as the route", () => {
    const spec = probe({ fast: 10, slow: 40, gate: { decimal: "0.006" }, weight: { decimal: "1.5" } });
    const fixed = fixedPinsOf(spec, contract({ role: "FIXED", value: 1.5 }));
    expect([...fixed]).toEqual(["weight"]);
    const shown = alignmentOf(comparability(["parameter_space_overrides.weight"], ["random_seed", "route_params"]), fixed);
    expect(shown.groups).toEqual(["random_seed"]);
    expect(shown.pins).toEqual([]);
    expect(staysLines(shown.stays)).toEqual([
      { reason: "ROUTE", text: `route_params · ${MATCHED_STAYS}` },
      { reason: "FIXED", text: `parameter_space_overrides.weight · ${STAYS_FIXED}` },
    ]);
    /* The registered source of the same bytes reads the same contract (digest equality); another digest reads none. */
    expect([...fixedPinsOf(probe(spec.pins, "REGISTERED_ALPHA_VERSION"), contract({ role: "FIXED", value: 1.5 }))]).toEqual(["weight"]);
    expect([...fixedPinsOf({ ...spec, source: { ...spec.source, kind: "WORKSPACE_REVISION", revision_id: "drv_otheraaaaaaaaaaaaaaaa" } } as AiNativeProbeSpec,
      contract({ role: "FIXED", value: 1.5 }))]).toEqual([]);
  });

  it("03 · a declared (not FIXED) sizing pin aligns on the baseline's row through the probe's pins; unchecked while it is the tested variable", () => {
    const spec = probe({ fast: 10, slow: 40, gate: { decimal: "0.006" }, weight: { decimal: "1.5" } });
    const fixed = fixedPinsOf(spec, contract({ role: "RANGE" }));
    const shown = alignmentOf(comparability(["parameter_space_overrides.weight"], ["random_seed"]), fixed);
    expect(shown.groups).toEqual(["random_seed", "pins"]);
    expect(shown.initial).toEqual(["random_seed"]); // the pin is the intended difference: the person opts in
    expect(shown.pins).toEqual(["weight"]);
    const inputs = baselineInputsOf(baseline(1));
    expect(baselineWords("pins", inputs, { names: shown.pins, spec })).toBe("weight 1 (here 1.5)");
    const built = matchedSpec(spec, inputs, ["pins"], shown.pins);
    expect("spec" in built && built.spec.pins).toEqual({ fast: 10, slow: 40, gate: { decimal: "0.006" }, weight: 1 });
    /* An uncontrolled pin difference (the baseline pins a weight this plan leaves unpinned) starts checked. */
    const loose = alignmentOf(comparability([], ["parameter_space_overrides.weight"]), new Set());
    expect(loose.initial).toEqual(["pins"]);
    /* A baseline that pins no weight drops this plan's pin (the compiler then says whether the source needs it). */
    const dropped = matchedSpec(spec, baselineInputsOf(baseline(null)), ["pins"], ["weight"]);
    expect("spec" in dropped && dropped.spec.pins).toEqual({ fast: 10, slow: 40, gate: { decimal: "0.006" } });
    /* A baseline that publishes no pin rows has nothing to align on: refused with the group's name, never guessed. */
    expect(matchedSpec(spec, baselineInputsOf({ requested_spec: { random_seed: 7 } } as never), ["pins"], ["weight"])).toEqual({ missing: "pins" });
  });
});
