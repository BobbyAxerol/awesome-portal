/**
 * AI Native Loop — screen 04 Verify with QuantBT, the person's plan inputs
 * for a single probe (S11-B5; BR-71 / F8-01): data, three contiguous fixed
 * windows typed as four bounds, the pins the compiler asked for (plus the
 * pins the plan already holds) and the seed. `Check plan` sends them through
 * `experiments.prepare` (the compile route) with the expected head; no model
 * and no draft is involved, and the compiler stays the authority (it answers
 * the same typed issues this file mirrors before a click).
 *
 * The window rules mirror the server's (`compiler.ts`, BR-71): a bound is an
 * ISO date (`2024-01-01`, UTC midnight) or a date-time with an explicit zone;
 * each window is non-empty; IS, OOS and holdout follow each other without a
 * gap or an overlap (four bounds); the span is at most 18 300 days [SUY RA].
 *
 * What this file never does: suggest a window, a pin value or a seed (BR-65:
 * setup options stay a proposal), read a value from model text, or accept a
 * plan the server did not compile.
 */

import type { AiNativePlanRevision, AiNativePreviewPinValue, AiNativeProbeSpec } from "../api/types";
import type { AiNativeDraftRevisionContract } from "../api/types"; // S11-C4 (B5-F15-02)

export const PLAN_INPUTS_TITLE = "experiments.prepare · your windows, pins and seed · compiles a new revision · no preflight, no run, no model";
export const PLAN_INPUTS_LIMITS = Object.freeze({ spanMaxDays: 18_300, pinsMax: 12 });
export const WINDOW_BOUND_LABELS = ["IS start", "OOS start", "holdout start", "holdout end (exclusive)"] as const;

export interface PlanInputs {
  dataset_id: string;
  symbol: string;
  timeframe: string;
  /** IS start, OOS start, holdout start, holdout end (exclusive). */
  bounds: [string, string, string, string];
  pins: Record<string, string>;
  seed: string;
}

export interface PlanInputIssue {
  field: string;
  reason_code: string;
}

const WINDOW_BOUND = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** Epoch ms of a bound, or null (calendar checked: `2024-02-30` is refused); the server's rule. */
export function boundMs(value: string): number | null {
  if (!WINDOW_BOUND.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day ? ms : null;
}

/**
 * The pin names the plan asks for (`parameter_space_overrides.<name>` missing) then the ones it already holds, in that order, at most 12.
 * S11-C4 (B5-F15-02): with the B1 contract read of the plan's own workspace revision, its `required_pins` come first.
 */
export function pinNamesOf(plan: Pick<AiNativePlanRevision, "missing" | "spec">, contract: AiNativeDraftRevisionContract | null = null): string[] {
  const asked = plan.missing.filter((row) => row.field_path[0] === "parameter_space_overrides" && row.field_path.length === 2).map((row) => row.field_path[1]);
  const held = Object.keys(((plan.spec as Partial<AiNativeProbeSpec>).pins ?? {}) as Record<string, unknown>);
  const required = contractOfPlan(plan, contract)?.required_pins ?? []; // S11-C4 (B5-F15-02)
  return [...new Set([...required, ...asked, ...held])].slice(0, PLAN_INPUTS_LIMITS.pinsMax);
}

// S11-C4 (B5-F15-02)
/**
 * The B1 revision contract read (`GET drafts/{id}/revisions/{rev}/contract`)
 * when it describes the plan's own source: a WORKSPACE_REVISION source of the
 * same draft and revision whose static parse succeeded. Anything else (a
 * registered alpha, another revision, NO_CONTRACT / PARSE_FAILED, no read)
 * → null, and the inputs stay the S11-B5 ones.
 */
export function contractOfPlan(plan: Pick<AiNativePlanRevision, "spec">, contract: AiNativeDraftRevisionContract | null): AiNativeDraftRevisionContract | null {
  if (contract === null || contract.parse.state !== "PARSED") return null;
  const source = (plan.spec as Partial<AiNativeProbeSpec>).source as { kind?: string; draft_id?: string; revision_id?: string } | undefined;
  return source?.kind === "WORKSPACE_REVISION" && source.draft_id === contract.draft_id && source.revision_id === contract.revision_id ? contract : null;
}

/** A declared FIXED parameter's value as pin text (the source's own declaration; never a suggestion, never a range default). */
function declaredFixedText(contract: AiNativeDraftRevisionContract | null, name: string): string {
  const parameter = contract?.parameters.find((row) => row.name === name);
  if (!parameter || parameter.role !== "FIXED" || parameter.fixed === null || parameter.fixed.value === null) return "";
  return pinText(parameter.fixed.value as AiNativePreviewPinValue);
}
// end S11-C4

/**
 * S12-A3I (A3 §13.2): the pins the plan's own source fixes (a FIXED declaration with a value in the contract read of these bytes).
 * They are contract values, drawn read-only beside the pins a person enters; `planInputsOf` still carries their value into the
 * spec, so the binding is unchanged.
 */
export function fixedPinNames(plan: Pick<AiNativePlanRevision, "spec">, contract: AiNativeDraftRevisionContract | null): ReadonlySet<string> {
  const own = contractOfPlan(plan, contract);
  return new Set((own?.parameters ?? []).filter((row) => row.role === "FIXED" && row.fixed !== null && row.fixed.value !== null).map((row) => row.name));
}
export const FIXED_PIN_WORDS = "fixed by the source's contract · bound as declared";

function pinText(value: AiNativePreviewPinValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "object" && value !== null && "decimal" in value) return value.decimal;
  return String(value);
}

/** The form as the plan holds it today (nothing invented: an absent value stays empty). */
export function planInputsOf(plan: Pick<AiNativePlanRevision, "missing" | "spec">, contract: AiNativeDraftRevisionContract | null = null): PlanInputs { // S11-C4 (B5-F15-02): + contract
  const spec = plan.spec as Partial<AiNativeProbeSpec>;
  const windows = spec.windows ?? null;
  const contiguous = windows !== null && windows.is.end_exclusive === windows.oos.start && windows.oos.end_exclusive === windows.holdout.start;
  const pins = (spec.pins ?? {}) as Record<string, AiNativePreviewPinValue>;
  return {
    dataset_id: spec.data?.dataset_id ?? "",
    symbol: spec.data?.symbol ?? "",
    timeframe: spec.data?.timeframe ?? "",
    bounds: windows && contiguous ? [windows.is.start, windows.oos.start, windows.holdout.start, windows.holdout.end_exclusive] : ["", "", "", ""],
    /* S11-C4 (B5-F15-02): a held pin first, else the contract's declared FIXED value, else empty. */
    pins: Object.fromEntries(pinNamesOf(plan, contract).map((name) => [name, pinText(pins[name]) || declaredFixedText(contractOfPlan(plan, contract), name)])),
    seed: spec.random_seed === null || spec.random_seed === undefined ? "" : String(spec.random_seed),
  };
}

/** A typed pin value: an integer, a decimal carried as `{ decimal }`, else the text as a string. */
export function pinValue(text: string): AiNativePreviewPinValue {
  const trimmed = text.trim();
  if (/^-?\d{1,15}$/.test(trimmed)) return Number(trimmed);
  if (/^-?\d{1,15}\.\d{1,15}$/.test(trimmed)) return { decimal: trimmed };
  return trimmed;
}

/** The issues the compiler would answer for these inputs (empty: ready to send). */
export function planInputIssues(inputs: PlanInputs): PlanInputIssue[] {
  const issues: PlanInputIssue[] = [];
  for (const field of ["dataset_id", "symbol", "timeframe"] as const) if (inputs[field].trim() === "") issues.push({ field: `data.${field}`, reason_code: "PROBE_DATA_REQUIRED" });
  const ms = inputs.bounds.map((value) => boundMs(value.trim()));
  ms.forEach((value, index) => {
    if (value === null) issues.push({ field: WINDOW_BOUND_LABELS[index], reason_code: "PROBE_WINDOW_FORMAT_INVALID" });
  });
  if (ms.every((value) => value !== null)) {
    const [a, b, c, d] = ms as number[];
    ([["windows.is", a, b], ["windows.oos", b, c], ["windows.holdout", c, d]] as const).forEach(([field, start, end]) => {
      if (end <= start) issues.push({ field, reason_code: "PROBE_WINDOW_EMPTY" });
    });
    if (d - a > PLAN_INPUTS_LIMITS.spanMaxDays * 86_400_000) issues.push({ field: "windows", reason_code: "PROBE_WINDOWS_SPAN_EXCEEDED" });
  }
  for (const [name, text] of Object.entries(inputs.pins)) if (text.trim() === "") issues.push({ field: `pins.${name}`, reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" });
  if (!/^\d{1,9}$/.test(inputs.seed.trim())) issues.push({ field: "random_seed", reason_code: "ALPHA_RANDOM_SEED_REQUIRED" });
  return issues;
}

/** The probe spec these inputs send (the source and the baseline as the plan holds them). */
export function probeSpecOfInputs(plan: Pick<AiNativePlanRevision, "spec">, inputs: PlanInputs): AiNativeProbeSpec {
  const spec = plan.spec as AiNativeProbeSpec;
  const [a, b, c, d] = inputs.bounds.map((value) => value.trim());
  return {
    source: spec.source,
    data: { dataset_id: inputs.dataset_id.trim(), symbol: inputs.symbol.trim(), timeframe: inputs.timeframe.trim() },
    windows: { is: { start: a, end_exclusive: b }, oos: { start: b, end_exclusive: c }, holdout: { start: c, end_exclusive: d } },
    pins: Object.fromEntries(Object.entries(inputs.pins).map(([name, text]) => [name, pinValue(text)])),
    random_seed: Number(inputs.seed.trim()),
    baseline_run_id: spec.baseline_run_id ?? null,
  };
}

/** One line of issues for the disabled reason (codes verbatim). */
export function planInputsReason(issues: readonly PlanInputIssue[]): string | null {
  if (issues.length === 0) return null;
  const shown = issues.slice(0, 4).map((issue) => `${issue.field} · ${issue.reason_code}`).join(" · ");
  return issues.length > 4 ? `${shown} · ${issues.length - 4} more` : shown;
}
