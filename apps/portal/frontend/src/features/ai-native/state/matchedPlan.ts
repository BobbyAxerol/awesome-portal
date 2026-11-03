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
 */

import type { AiNativePlanRevision, AiNativeProbeSpec } from "../api/types";
import type { RunRequestedSpec } from "../../../research/progressClient";

export const MATCHED_LABEL = "Align and re-check";
export const MATCHED_DOES = "experiments.prepare · matched plan: the chosen inputs from the baseline run's requested spec · a new plan revision on this experiment · existing runs never re-pinned · compute approved on 04";
export const MATCHED_NEXT = "Next: prepare the matched plan → approve on 04 Verify";
export const MATCHED_NOT_OFFERED = "experiments.prepare is not offered in this session";
export const MATCHED_BASELINE_READING = "reading the baseline run's requested spec";
export const MATCHED_NONE_CHOSEN = "choose at least one input to align";
export const MATCHED_COMPILING = "compiling · one plan revision per click";
export const MATCHED_STAYS = "stays different · not a probe input · set by the route or the engine";

export type AlignGroup = "data" | "windows" | "random_seed";
const GROUP_AXES: Readonly<Record<AlignGroup, readonly string[]>> = {
  data: ["data.dataset_id", "data.symbol", "data.timeframe"],
  windows: ["windows.is", "windows.oos", "windows.holdout"],
  random_seed: ["random_seed"],
};
export const ALIGN_GROUPS: readonly AlignGroup[] = ["data", "windows", "random_seed"];
export const GROUP_WORD: Readonly<Record<AlignGroup, string>> = { data: "data binding", windows: "windows", random_seed: "seed" };

type Comparability = NonNullable<AiNativePlanRevision["comparability"]>;

/** The head plan when it is a probe the compiler marked CONFOUNDED; null otherwise (a batch, no comparator, comparable). */
export function confoundedProbe(plan: AiNativePlanRevision | null): { plan: AiNativePlanRevision; spec: AiNativeProbeSpec; comparability: Comparability } | null {
  if (plan === null || "kind" in plan.spec) return null;
  const comparability = plan.comparability;
  if (comparability === null || comparability.status !== "CONFOUNDED") return null;
  return { plan, spec: plan.spec as AiNativeProbeSpec, comparability };
}

/** The differing axes split into the groups a probe can align and the axes it cannot. */
export function alignmentOf(comparability: Comparability): { groups: AlignGroup[]; stays: string[] } {
  const differing = comparability.uncontrolled_differences;
  const groups = ALIGN_GROUPS.filter((group) => GROUP_AXES[group].some((axis) => differing.includes(axis)));
  const covered = new Set(groups.flatMap((group) => GROUP_AXES[group]));
  return { groups, stays: differing.filter((axis) => !covered.has(axis)) };
}

/** The baseline's probe inputs as its requested spec publishes them; a field it does not publish stays null (never guessed). */
export interface BaselineInputs {
  data: AiNativeProbeSpec["data"];
  windows: AiNativeProbeSpec["windows"];
  random_seed: number | null;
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
  };
}

/** What a group would take from the baseline, in words; null when the baseline does not publish it. */
export function baselineWords(group: AlignGroup, inputs: BaselineInputs): string | null {
  if (group === "data") return inputs.data ? `${inputs.data.dataset_id} · ${inputs.data.symbol} · ${inputs.data.timeframe}` : null;
  if (group === "windows") return inputs.windows ? `IS ${inputs.windows.is.start} → OOS ${inputs.windows.oos.start} → holdout ${inputs.windows.holdout.start} … ${inputs.windows.holdout.end_exclusive}` : null;
  return inputs.random_seed !== null ? `seed ${inputs.random_seed}` : null;
}

/**
 * The matched probe spec: the head plan's own spec (source, pins, baseline run
 * kept) with each chosen group taken from the baseline. A chosen group the
 * baseline does not publish refuses the whole spec with its name.
 */
export function matchedSpec(spec: AiNativeProbeSpec, inputs: BaselineInputs, chosen: readonly AlignGroup[]): { spec: AiNativeProbeSpec } | { missing: AlignGroup } {
  let next: AiNativeProbeSpec = { ...spec };
  for (const group of chosen) {
    if (group === "data") {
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
