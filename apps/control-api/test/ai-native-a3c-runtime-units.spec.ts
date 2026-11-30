/**
 * A3-C item 4 (A3 §7.4, F10a / F10b, DX-342) · one unit from the runtime contract to the template and the instructions, on the
 * imported signal-notional route (p17) only.
 *
 * Measured first (receipt `a3/C_logs/item4_f10_probes.log`, the cell's installed QuantBT 1.1.1 through the constructor
 * `_run_p17_imported_signal_notional` uses): `signal_notional` is a weight; weight 1 holds 2 000 USD (alloc_per_trade) from the
 * close of the change bar; an order of 60 000 USD or more (initial capital 20 000 × leverage 3) is refused for margin on every bar
 * and the run ends flat. The shipped template 1.0.0 (fixed 1 000) was refused on all 504 exposed bars of the probe tape; the
 * weight template 1.1.0 on none, first entry exactly 2 000 USD.
 *
 * Proves: the 1.2.0 runtime pack (selected for AUTHORING on the route) states that unit, timing and refusal, and forbids reading
 * a flat run as "no signal"; 1.1.0 stays resolvable; template 1.1.0 is served by digest, sizes inside the route's margin and differs
 * from the upstream example only on its declared lines; 1.0.0 stays byte-identical to the upstream example (historical drafts pin
 * it) and is the one whose fixed value is past the margin.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { packByRef, RUNTIME_PACKS } from "../src/ai-native/context/packs/registry";
import { selectPacks } from "../src/ai-native/context/packs/select";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const repoRoot = resolve(__dirname, "../../..");
const CURRENT = "runtime:imported_signal_notional_v1:1.2.0";
/** The p17 account (`_run_p17_imported_signal_notional`): alloc per weight 1, and the notional the margin refuses. */
const ALLOC_PER_TRADE_USD = 2_000;
const MARGIN_REFUSED_USD = 20_000 * 3;

/** The fixed sizing parameter of a template's literal ALPHA_CONTRACT (`"<name>": {"kind": "fixed", "value": <n>}`). */
function fixedSizing(text: string): { name: string; value: number } {
  const match = /"(notional|weight)": \{"kind": "fixed", "value": ([0-9.]+)\}/.exec(text);
  if (!match) throw new Error("no fixed sizing parameter");
  return { name: match[1]!, value: Number(match[2]) };
}

describe("A3-C · F10 the imported route's unit in the runtime pack", () => {
  it("1.2.0 is selected for AUTHORING on the route and states unit, timing and refusal; 1.1.0 stays resolvable, never selected", () => {
    expect(selectPacks({ contextV1: true, taskKind: "AUTHORING", route: "IMPORTED_SIGNAL_NOTIONAL_V1", hasOutcomeUnknownCommand: false }).runtime?.ref).toBe(CURRENT);
    const pack = packByRef(CURRENT)!;
    expect(pack.content).toContain("signal_notional is a weight, not a currency amount");
    expect(pack.content).toContain("weight × alloc_per_trade (2 000 USD)");
    expect(pack.content).toContain("filled at that bar's close");
    expect(pack.content).toContain("60 000 USD of notional or more");
    expect(pack.content).toContain("not an absence of signal");
    expect(pack.forbidden_claims).toContain("a run with flat equity had no signal, when its orders may have been refused for margin");
    expect(pack.source_basis.some((basis) => basis.includes("A3-C F10"))).toBe(true);
    const retired = packByRef("runtime:imported_signal_notional_v1:1.1.0")!;
    expect(retired.applies_to.condition).toBe("NOT_AUTO_SELECTED");
    expect(RUNTIME_PACKS.filter((item) => item.applies_to.condition === "ALWAYS" && item.applies_to.route === "IMPORTED_SIGNAL_NOTIONAL_V1").map((item) => item.ref)).toEqual([CURRENT]);
  });
});

describe("A3-C · F10 the template sized by weight", () => {
  const templates = new AiNativeDraftTemplates();
  const upstream = readFileSync(resolve(repoRoot, "upgrade/ai_native_loop/examples/sma_regime_example.py"), "utf8");

  it("1.1.0 is served by digest, holds weight 1 = 2 000 USD, inside the margin; 1.0.0 is the upstream bytes and past it", () => {
    const next = templates.load("sma-regime-example@1.1.0");
    const previous = templates.load("sma-regime-example@1.0.0");
    expect(previous.source_text).toBe(upstream);
    expect(fixedSizing(next.source_text)).toEqual({ name: "weight", value: 1 });
    expect(fixedSizing(next.source_text).value * ALLOC_PER_TRADE_USD).toBeLessThan(MARGIN_REFUSED_USD);
    expect(fixedSizing(previous.source_text)).toEqual({ name: "notional", value: 1000 });
    expect(fixedSizing(previous.source_text).value * ALLOC_PER_TRADE_USD).toBeGreaterThanOrEqual(MARGIN_REFUSED_USD);
    const index = JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/templates/index.json"), "utf8")) as { templates: Array<{ template_id: string; origin_path: string }> };
    expect(index.templates.map((entry) => entry.template_id)).toEqual(["sma-regime-example@1.0.0", "sma-regime-example@1.1.0"]);
  });

  it("1.1.0 differs from the upstream example only on its declared lines (docstring note, the parameter, its read and the two targets)", () => {
    const next = templates.load("sma-regime-example@1.1.0").source_text;
    const lines = (text: string) => text.split("\n");
    const removed = lines(upstream).filter((line) => !lines(next).includes(line));
    const added = lines(next).filter((line) => !lines(upstream).includes(line));
    expect(removed).toEqual([
      '"""Minimal valid imported alpha: SMA crossover with a volatility gate (illustrative template)."""',
      '        "notional": {"kind": "fixed", "value": 1000},',
      '    notional = float(parameters["notional"])',
      "                target = notional",
      "                target = -notional",
    ]);
    expect(added).toEqual([
      '"""Minimal valid imported alpha: SMA crossover with a volatility gate (illustrative template).',
      "signal_notional is a weight on the imported signal-notional route (p17, QuantBT 1.1.1): the engine targets",
      "weight x alloc_per_trade (2 000 USD) at the close of the bar where the signal changes, on a 20 000 USD account",
      "at leverage 3. An order of 60 000 USD or more is refused for margin and the run stays flat.",
      '"""',
      '        "weight": {"kind": "fixed", "value": 1},',
      '    weight = float(parameters["weight"])',
      "                target = weight",
      "                target = -weight",
    ]);
  });
});
