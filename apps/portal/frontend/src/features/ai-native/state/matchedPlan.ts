/**
 * AI Native Loop — 03 `Align and re-check` · matched plan (A3-I, QF-03-16;
 * spec 03 §5 row `Align and re-check` = `experiments.prepare` (matched plan),
 * ACTION_TRACEABILITY 03-recover·8, UXB-T036, 03-A19, HF-V11-08; reopens
 * DX-P4A-15 / DX-400).
 *
 * The session's head plan is a probe the experiment compiler marked
 * CONFOUNDED against its baseline run (`comparability.uncontrolled_differences`).
 * Of those differences, the probe inputs (data binding, the three windows,
 * the seed) can be aligned: the person chooses which, the values are read
 * from the baseline run's own requested spec (`GET research/runs/{id}/requested-spec`,
 * the same read the compiler made), and one new plan revision is compiled on
 * the same experiment (`POST experiments/{id}/plans`, CAS on the head). The
 * compiler then says again whether the pair is comparable; compute is
 * approved on 04, never here.
 *
 * What this never does: align an axis the probe does not set (route, route
 * params, engine release, optimisation: they are listed as staying
 * different), re-pin or touch an existing run, guess a baseline value it did
 * not read, approve, or call the new plan comparable before the compiler does.
 *
 * A4-C (QA-05, the hi-fi's `sizing notional 1.0 vs 1.5`): on the imported
 * route the run's own scale is fixed by the profile (`route_params` is `{}` on
 * every probe), so sizing differs between two runs only through the source's
 * parameters, which the requested spec carries as pin rows
 * (`parameter_space_overrides.<name>`; the template's `weight`). Those are a
 * probe input: the `pins` group aligns them on the baseline's own pin rows. A
 * pin the source declares FIXED cannot move (run admission and the compiler
 * refuse another value, ALPHA_PARAMETER_OUTSIDE_DECLARATION); it is listed as
 * staying different with that reason when the contract of these bytes is
 * read, and the compiler says it otherwise. A pin is the tested variable by
 * default, so the group starts unchecked unless a pin difference is uncontrolled.
 */

import type { AiNativeDraftRevisionContract, AiNativePlanRevision, AiNativeProbeSpec } from "../api/types";
import type { RunRequestedSpec } from "../../../research/progressClient";

export const MATCHED_LABEL = "Align and re-check";
export const MATCHED_DOES = "experiments.prepare · matched plan: the chosen inputs from the baseline run's requested spec · a new plan revision on this experiment · existing runs never re-pinned · compute approved on 04";
export const MATCHED_NEXT = "Next: prepare the matched plan → approve on 04 Verify";
export const MATCHED_NOT_OFFERED = "experiments.prepare is not offered in this session";
export const MATCHED_BASELINE_READING = "reading the baseline run's requested spec";
export const MATCHED_NONE_CHOSEN = "choose at least one input to align";
export const MATCHED_COMPILING = "compiling · one plan revision per click";
export const MATCHED_STAYS = "stays different · not a probe input · set by the route or the engine";
/** A4-C: why an axis cannot be aligned, by where its value comes from (one line per reason on the card). */
export const STAYS_FIXED = "stays different · fixed by the source's contract · changes only with the source bytes, never through a probe pin";
export const STAYS_ENGINE = "stays different · not a probe input · set by the engine release";

export type AlignGroup = "data" | "windows" | "random_seed" | "pins";
const GROUP_AXES: Readonly<Record<Exclude<AlignGroup, "pins">, readonly string[]>> = {
  data: ["data.dataset_id", "data.symbol", "data.timeframe"],
  windows: ["windows.is", "windows.oos", "windows.holdout"],
  random_seed: ["random_seed"],
};
export const ALIGN_GROUPS: readonly AlignGroup[] = ["data", "windows", "random_seed", "pins"];
export const GROUP_WORD: Readonly<Record<AlignGroup, string>> = { data: "data binding", windows: "windows", random_seed: "seed", pins: "pins" };
const PIN_AXIS = "parameter_space_overrides.";

type Comparability = NonNullable<AiNativePlanRevision["comparability"]>;

/** The head plan when it is a probe the compiler marked CONFOUNDED; null otherwise (a batch, no comparator, comparable). */
export function confoundedProbe(plan: AiNativePlanRevision | null): { plan: AiNativePlanRevision; spec: AiNativeProbeSpec; comparability: Comparability } | null {
  if (plan === null || "kind" in plan.spec) return null;
  const comparability = plan.comparability;
  if (comparability === null || comparability.status !== "CONFOUNDED") return null;
  return { plan, spec: plan.spec as AiNativeProbeSpec, comparability };
}

/**
 * A4-C: the names the plan's own source declares FIXED, when the contract read describes these bytes (the same draft revision, or
 * a registered version with the same source digest); empty when it does not, and the compiler then refuses a moved FIXED pin.
 */
export function fixedPinsOf(spec: AiNativeProbeSpec, contract: AiNativeDraftRevisionContract | null): ReadonlySet<string> {
  if (contract === null || contract.parse.state !== "PARSED") return new Set();
  const source = spec.source as { kind?: string; draft_id?: string; revision_id?: string; digest?: string };
  const bare = (digest: string | undefined) => (digest ?? "").replace(/^sha256:/, "");
  const same = source.kind === "WORKSPACE_REVISION"
    ? source.draft_id === contract.draft_id && source.revision_id === contract.revision_id
    : source.kind === "REGISTERED_ALPHA_VERSION" && bare(source.digest) !== "" && bare(source.digest) === bare(contract.source_digest);
  return same ? new Set(contract.parameters.filter((row) => row.role === "FIXED").map((row) => row.name)) : new Set();
}

export type StayReason = "ROUTE" | "ENGINE" | "FIXED";
export const STAY_WORDS: Readonly<Record<StayReason, string>> = { ROUTE: MATCHED_STAYS, ENGINE: STAYS_ENGINE, FIXED: STAYS_FIXED };
export interface Alignment {
  /** Groups a probe can align, in card order. */
  groups: AlignGroup[];
  /** Groups checked when the card opens: those with an uncontrolled axis (a pin is the tested variable unless it is uncontrolled). */
  initial: AlignGroup[];
  /** The pin names the `pins` group aligns (differing, not FIXED by the source). */
  pins: string[];
  /** Axes no probe input moves, each with its reason. */
  stays: Array<{ axis: string; reason: StayReason }>;
}

/** The differing axes split into the groups a probe can align and the axes it cannot (with why). */
export function alignmentOf(comparability: Comparability, fixed: ReadonlySet<string> = new Set()): Alignment {
  const differing = comparability.uncontrolled_differences;
  const pinAxes = [...comparability.intended_differences, ...differing].filter((axis) => axis.startsWith(PIN_AXIS));
  const pins = [...new Set(pinAxes.map((axis) => axis.slice(PIN_AXIS.length)))].filter((name) => !fixed.has(name)).sort();
  const groups = ALIGN_GROUPS.filter((group) => (group === "pins" ? pins.length > 0 : GROUP_AXES[group].some((axis) => differing.includes(axis))));
  const initial = groups.filter((group) => group !== "pins" || differing.some((axis) => axis.startsWith(PIN_AXIS) && pins.includes(axis.slice(PIN_AXIS.length))));
  const covered = new Set(groups.flatMap((group) => (group === "pins" ? pins.map((name) => `${PIN_AXIS}${name}`) : GROUP_AXES[group])));
  const fixedAxes = pinAxes.filter((axis) => fixed.has(axis.slice(PIN_AXIS.length)));
  const stays = [...new Set([...differing.filter((axis) => !covered.has(axis)), ...fixedAxes])].map((axis) => ({
    axis,
    reason: (axis.startsWith(PIN_AXIS) ? "FIXED" : axis.startsWith("client.") ? "ENGINE" : "ROUTE") as StayReason,
  }));
  return { groups, initial, pins, stays };
}

/** The stays lines, one per reason, in the order ROUTE, ENGINE, FIXED: `<axes> · <reason words>`. */
export function staysLines(stays: Alignment["stays"]): Array<{ reason: StayReason; text: string }> {
  return (["ROUTE", "ENGINE", "FIXED"] as const)
    .map((reason) => ({ reason, axes: stays.filter((row) => row.reason === reason).map((row) => row.axis) }))
    .filter((row) => row.axes.length > 0)
    .map((row) => ({ reason: row.reason, text: `${row.axes.join(" · ")} · ${STAY_WORDS[row.reason]}` }));
}

/** The baseline's probe inputs as its requested spec publishes them; a field it does not publish stays null (never guessed). */
export interface BaselineInputs {
  data: AiNativeProbeSpec["data"];
  windows: AiNativeProbeSpec["windows"];
  random_seed: number | null;
  /** A4-C: the baseline's pin rows (`parameter_space_overrides`, kind `pin`) as probe pin values; null when it publishes no list. */
  pins: Record<string, AiNativeProbeSpec["pins"][string]> | null;
}

/** A requested-spec pin value as a probe pin: an integer stays a number, a plain decimal becomes `{ decimal }`; anything else null. */
function probePin(value: unknown): AiNativeProbeSpec["pins"][string] | null {
  if (typeof value === "string") return value;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return value;
  const decimal = String(value);
  return /^-?\d{1,15}\.\d{1,15}$/.test(decimal) ? { decimal } : null;
}

function baselinePins(spec: Record<string, unknown> | null): BaselineInputs["pins"] {
  const rows = spec?.parameter_space_overrides;
  if (!Array.isArray(rows)) return null;
  const pins: Record<string, AiNativeProbeSpec["pins"][string]> = {};
  for (const row of rows as Array<Record<string, unknown>>) {
    const value = row?.kind === "pin" && typeof row.name === "string" ? probePin(row.value) : null;
    if (value === null) return null; // a row this probe cannot carry: never guessed
    pins[row.name as string] = value;
  }
  return pins;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

export function baselineInputsOf(read: RunRequestedSpec | null): BaselineInputs {
  const spec = (read?.requested_spec ?? null) as Record<string, unknown> | null;
  const data = (spec?.data ?? null) as Record<string, unknown> | null;
  const windows = (spec?.windows ?? null) as Record<string, unknown> | null;
  const interval = (key: string) => {
    const value = (windows?.[key] ?? null) as Record<string, unknown> | null;
    const start = text(value?.start);
    const end = text(value?.end_exclusive);
    return start && end ? { start, end_exclusive: end } : null;
  };
  const dataset = text(data?.dataset_id);
  const symbol = text(data?.symbol);
  const timeframe = text(data?.timeframe);
  const is = interval("is");
  const oos = interval("oos");
  const holdout = interval("holdout");
  const seed = spec?.random_seed;
  return {
    data: dataset && symbol && timeframe ? { dataset_id: dataset, symbol, timeframe } : null,
    windows: is && oos && holdout ? { is, oos, holdout } : null,
    random_seed: typeof seed === "number" && Number.isInteger(seed) && seed >= 0 ? seed : null,
    pins: baselinePins(spec),
  };
}

const pinWords = (value: AiNativeProbeSpec["pins"][string] | undefined) => (value === undefined ? "unpinned" : typeof value === "object" ? value.decimal : String(value));

/** What a group would take from the baseline, in words; null when the baseline does not publish it. */
export function baselineWords(group: AlignGroup, inputs: BaselineInputs, pins: { names: readonly string[]; spec: AiNativeProbeSpec } | null = null): string | null {
  if (group === "pins") {
    if (inputs.pins === null || pins === null) return null;
    return pins.names.map((name) => `${name} ${pinWords(inputs.pins![name])} (here ${pinWords(pins.spec.pins[name])})`).join(" · ");
  }
  if (group === "data") return inputs.data ? `${inputs.data.dataset_id} · ${inputs.data.symbol} · ${inputs.data.timeframe}` : null;
  if (group === "windows") return inputs.windows ? `IS ${inputs.windows.is.start} → OOS ${inputs.windows.oos.start} → holdout ${inputs.windows.holdout.start} … ${inputs.windows.holdout.end_exclusive}` : null;
  return inputs.random_seed !== null ? `seed ${inputs.random_seed}` : null;
}

/**
 * The matched probe spec: the head plan's own spec (source, pins, baseline run
 * kept) with each chosen group taken from the baseline. A chosen group the
 * baseline does not publish refuses the whole spec with its name.
 */
export function matchedSpec(spec: AiNativeProbeSpec, inputs: BaselineInputs, chosen: readonly AlignGroup[], pinNames: readonly string[] = []): { spec: AiNativeProbeSpec } | { missing: AlignGroup } {
  let next: AiNativeProbeSpec = { ...spec };
  for (const group of chosen) {
    if (group === "pins") {
      // A4-C: each differing pin takes the baseline's row; a pin the baseline does not carry is dropped (the compiler then says
      // whether the source needs it). FIXED pins are never in `pinNames`.
      if (inputs.pins === null) return { missing: group };
      const pins = { ...next.pins };
      for (const name of pinNames) {
        if (inputs.pins[name] === undefined) delete pins[name];
        else pins[name] = inputs.pins[name]!;
      }
      next = { ...next, pins };
    } else if (group === "data") {
      if (inputs.data === null) return { missing: group };
      next = { ...next, data: inputs.data };
    } else if (group === "windows") {
      if (inputs.windows === null) return { missing: group };
      next = { ...next, windows: inputs.windows };
    } else {
      if (inputs.random_seed === null) return { missing: group };
      next = { ...next, random_seed: inputs.random_seed };
    }
  }
  return { spec: next };
}
