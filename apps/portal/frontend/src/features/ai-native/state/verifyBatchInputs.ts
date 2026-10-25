/**
 * AI Native Loop — 04 batch window-set inputs (S11-A1, C4 B5-F15-01: BR-71
 * for batches).
 *
 * An INCOMPLETE / DRAFT `FIXED_WINDOW_BATCH` plan shows each window set's
 * four contiguous bounds (IS start · OOS start · holdout start · holdout
 * end), checked with the single-probe rule the compiler applies to every set
 * under `window_sets.<key>`; `Check plan` compiles the plan's own spec with
 * only the window sets replaced. The form mirrors the server rule to explain
 * a disabled button; the compiler stays the authority. Nothing is suggested.
 */

import type { AiNativeBatchSpec } from "../api/types";
import { boundMs, PLAN_INPUTS_LIMITS, type PlanInputIssue } from "./verifyInputs";

export type WindowBounds = [string, string, string, string];

/** The bounds each window set holds (contiguous sets only; anything else starts empty, never invented). */
export function windowSetInputsOf(spec: Pick<AiNativeBatchSpec, "window_sets">): Record<string, WindowBounds> {
  return Object.fromEntries(
    spec.window_sets.map((set) => {
      const w = set.windows;
      const contiguous = w.is.end_exclusive === w.oos.start && w.oos.end_exclusive === w.holdout.start;
      return [set.window_key, (contiguous ? [w.is.start, w.oos.start, w.holdout.start, w.holdout.end_exclusive] : ["", "", "", ""]) as WindowBounds];
    }),
  );
}

/** The compiler's window issues per set, under `window_sets.<key>.…` (format, empty, span). */
export function windowSetIssues(sets: Readonly<Record<string, WindowBounds>>): PlanInputIssue[] {
  const issues: PlanInputIssue[] = [];
  for (const [key, bounds] of Object.entries(sets)) {
    const ms = bounds.map((value) => boundMs(value.trim()));
    ms.forEach((value, index) => {
      if (value === null) issues.push({ field: `window_sets.${key}.${["is.start", "oos.start", "holdout.start", "holdout.end_exclusive"][index]}`, reason_code: "PROBE_WINDOW_FORMAT_INVALID" });
    });
    if (ms.every((value) => value !== null)) {
      const [a, b, c, d] = ms as number[];
      ([["is", a, b], ["oos", b, c], ["holdout", c, d]] as const).forEach(([name, start, end]) => {
        if (end <= start) issues.push({ field: `window_sets.${key}.windows.${name}`, reason_code: "PROBE_WINDOW_EMPTY" });
      });
      if (d - a > PLAN_INPUTS_LIMITS.spanMaxDays * 86_400_000) issues.push({ field: `window_sets.${key}.windows`, reason_code: "PROBE_WINDOWS_SPAN_EXCEEDED" });
    }
  }
  return issues;
}

/** The plan's batch spec with only the window sets replaced (configs, reuse, order, data and seed as the plan holds them). */
export function batchSpecOfWindowSets(spec: AiNativeBatchSpec, sets: Readonly<Record<string, WindowBounds>>): AiNativeBatchSpec {
  return {
    ...spec,
    window_sets: spec.window_sets.map((set) => {
      const bounds = sets[set.window_key];
      if (!bounds) return set;
      const [a, b, c, d] = bounds.map((value) => value.trim());
      return { window_key: set.window_key, windows: { is: { start: a, end_exclusive: b }, oos: { start: b, end_exclusive: c }, holdout: { start: c, end_exclusive: d } } };
    }),
  };
}
