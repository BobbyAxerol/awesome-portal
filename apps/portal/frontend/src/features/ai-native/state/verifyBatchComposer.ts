/**
 * AI Native Loop — 04 batch composer (S12-P10; A2 §9.6, QE-J06, QE-T041):
 * the person's `FIXED_WINDOW_BATCH` plan typed by hand, no model. Shared data
 * and seed, one to three window sets (key + the probe's four contiguous
 * bounds), two or three configs (key, label, a registered version from the
 * sources read, pins typed like the probe's), the baseline among the configs
 * and optional exact-reuse declarations on the config × window grid.
 *
 * The issues mirror the compiler's rules (`experiments.contract.ts`
 * `refineBatchSpec`, `AiNativeBatchKeySchema`, BR-71 windows) only to explain
 * a disabled `Check batch plan`; route 4 stays the authority and its answer
 * (status, budget, refusals) is what the screen shows. The grid count is a
 * local preview and says so.
 *
 * What this file never does: suggest a key, a window, a pin, a seed, a
 * source or a run (everything starts empty), or count runs for the plan.
 */

import type { AiNativeBatchSpec } from "../api/types";
import type { ProbeSourceRow } from "./verify";
import { windowSetIssues, type WindowBounds } from "./verifyBatchInputs";
import { pinValue, type PlanInputIssue } from "./verifyInputs";

export const BATCH_COMPOSER_TITLE = "experiments.prepare · your batch: data, seed, window sets, configs, baseline, reuse · creates this composer's experiment once, then compiles a revision · no preflight, no run, no model";
/** `AI_NATIVE_EXPERIMENT_LIMITS` (configsMax 3, windowSetsMax 3, nodesMax 9, pinsMax 12); two configs make a comparison (A2 §10). */
export const COMPOSER_LIMITS = Object.freeze({ windowSetsMax: 3, configsMin: 2, configsMax: 3, pinsMax: 12, reuseMax: 9 });
/** `AiNativeBatchKeySchema`. */
const BATCH_KEY = /^[a-z][a-z0-9_]{0,31}$/;
/** `PinNameSchema`. */
const PIN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export interface ComposerWindowSet {
  id: string;
  key: string;
  bounds: WindowBounds;
}
export interface ComposerPin {
  id: string;
  name: string;
  value: string;
}
export interface ComposerConfig {
  id: string;
  key: string;
  label: string;
  /** The `ProbeSourceRow.key` of the registered version picked; empty until picked. */
  source: string;
  pins: ComposerPin[];
}
export interface ComposerReuse {
  id: string;
  /** `<config_key>.<window_key>` picked from the grid; empty until picked. */
  node: string;
  run: string;
}
export interface BatchComposerInputs {
  question: string;
  dataset_id: string;
  symbol: string;
  timeframe: string;
  seed: string;
  windowSets: ComposerWindowSet[];
  configs: ComposerConfig[];
  baseline: string;
  reuse: ComposerReuse[];
}

let rowSeq = 0;
/** A React row id (never sent). */
export function composerRowId(prefix: string): string {
  rowSeq += 1;
  return `${prefix}-${rowSeq}`;
}

export const emptyWindowSet = (): ComposerWindowSet => ({ id: composerRowId("w"), key: "", bounds: ["", "", "", ""] });
export const emptyConfig = (): ComposerConfig => ({ id: composerRowId("c"), key: "", label: "", source: "", pins: [] });
export const emptyPin = (): ComposerPin => ({ id: composerRowId("p"), name: "", value: "" });
export const emptyReuse = (): ComposerReuse => ({ id: composerRowId("r"), node: "", run: "" });

/** One window set and two configs, nothing typed. */
export function emptyComposer(): BatchComposerInputs {
  return { question: "", dataset_id: "", symbol: "", timeframe: "", seed: "", windowSets: [emptyWindowSet()], configs: [emptyConfig(), emptyConfig()], baseline: "", reuse: [] };
}

/** The name a row is labelled by: its typed key, else its position (`set 1` / `1`). */
export function windowName(set: ComposerWindowSet, index: number): string {
  return set.key.trim() || `set ${index + 1}`;
}
export function configName(config: ComposerConfig, index: number): string {
  return config.key.trim() || String(index + 1);
}

const distinct = (keys: string[]) => [...new Set(keys.filter((key) => BATCH_KEY.test(key)))];

/** The grid of the typed keys (well-formed, first occurrence), config-major like the compiler's node order. */
export function composerGrid(inputs: BatchComposerInputs): { configs: string[]; windows: string[]; nodes: string[] } {
  const configs = distinct(inputs.configs.map((row) => row.key.trim()));
  const windows = distinct(inputs.windowSets.map((row) => row.key.trim()));
  return { configs, windows, nodes: configs.flatMap((config) => windows.map((window) => `${config}.${window}`)) };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The local grid preview line; the compiled plan's budget is the count that matters. */
export function composerPreview(inputs: BatchComposerInputs): string {
  const grid = composerGrid(inputs);
  if (grid.configs.length === 0 && grid.windows.length === 0) return "preview · no keys typed yet · the compiled plan's budget is the count";
  return `preview · ${plural(grid.configs.length, "config", "configs")} × ${plural(grid.windows.length, "window set", "window sets")} = ${plural(grid.nodes.length, "node", "nodes")} · counted here from your keys · the compiled plan's budget is the count`;
}

/** Duplicate positions of a key list (the second and later occurrences). */
function repeats(keys: string[]): Set<number> {
  const seen = new Set<string>();
  const out = new Set<number>();
  keys.forEach((key, index) => {
    if (key === "") return;
    if (seen.has(key)) out.add(index);
    seen.add(key);
  });
  return out;
}

/** The issues route 4 would answer for these inputs (empty: ready to send). Local reason codes are [SUY RA]. */
export function composerIssues(inputs: BatchComposerInputs, sources: readonly ProbeSourceRow[]): PlanInputIssue[] {
  const issues: PlanInputIssue[] = [];
  const push = (field: string, reason_code: string) => issues.push({ field, reason_code });
  if (inputs.question.trim() === "") push("question", "QUESTION_REQUIRED");
  for (const field of ["dataset_id", "symbol", "timeframe"] as const) if (inputs[field].trim() === "") push(`data.${field}`, "PROBE_DATA_REQUIRED");
  if (!/^\d{1,9}$/.test(inputs.seed.trim())) push("random_seed", "ALPHA_RANDOM_SEED_REQUIRED");

  const windowKeys = inputs.windowSets.map((row) => row.key.trim());
  const windowRepeats = repeats(windowKeys);
  inputs.windowSets.forEach((set, index) => {
    if (!BATCH_KEY.test(windowKeys[index])) push(`window_sets.${index + 1}.window_key`, "BATCH_KEY_INVALID");
    else if (windowRepeats.has(index)) push(`window_sets.${index + 1}.window_key`, "BATCH_KEY_REPEATED");
    issues.push(...windowSetIssues({ [windowName(set, index)]: set.bounds }));
  });

  const configKeys = inputs.configs.map((row) => row.key.trim());
  const configRepeats = repeats(configKeys);
  if (inputs.configs.length < COMPOSER_LIMITS.configsMin) push("configs", "BATCH_CONFIGS_MIN");
  inputs.configs.forEach((config, index) => {
    const at = `configs.${index + 1}`;
    if (!BATCH_KEY.test(configKeys[index])) push(`${at}.config_key`, "BATCH_KEY_INVALID");
    else if (configRepeats.has(index)) push(`${at}.config_key`, "BATCH_KEY_REPEATED");
    if (sourceOf(config, sources) === null) push(`${at}.source`, "BATCH_SOURCE_REQUIRED");
    const names = config.pins.map((pin) => pin.name.trim());
    const nameRepeats = repeats(names);
    config.pins.forEach((pin, pinIndex) => {
      if (!PIN_NAME.test(names[pinIndex])) push(`${at}.pins.${pinIndex + 1}.name`, "PIN_NAME_INVALID");
      else if (nameRepeats.has(pinIndex)) push(`${at}.pins.${pinIndex + 1}.name`, "PIN_NAME_REPEATED");
      if (pin.value.trim() === "") push(`${at}.pins.${pinIndex + 1}.value`, "IMPORTED_PARAMETER_PIN_REQUIRED");
    });
  });

  const grid = composerGrid(inputs);
  if (!grid.configs.includes(inputs.baseline)) push("baseline_config_key", "BATCH_BASELINE_REQUIRED");
  const reuseRepeats = repeats(inputs.reuse.map((row) => row.node));
  inputs.reuse.forEach((row, index) => {
    if (!grid.nodes.includes(row.node)) push(`reuse.${index + 1}.node_key`, "REUSE_NODE_REQUIRED");
    else if (reuseRepeats.has(index)) push(`reuse.${index + 1}.node_key`, "REUSE_NODE_REPEATED");
    if (row.run.trim() === "") push(`reuse.${index + 1}.run_id`, "REUSE_RUN_REQUIRED");
  });
  return issues;
}

/** The REGISTERED_ALPHA_VERSION source a config picked, from the sources read (a row without version or digest cannot bind). */
export function sourceOf(config: ComposerConfig, sources: readonly ProbeSourceRow[]): AiNativeBatchSpec["configs"][number]["source"] | null {
  const row = sources.find((item) => item.key === config.source);
  if (!row || row.versionId === null || row.digest === null) return null;
  return { kind: "REGISTERED_ALPHA_VERSION", alpha_id: row.alphaId, alpha_version_id: row.versionId, digest: row.digest };
}

/** The route 4 spec these inputs send (call only with no issues): no dispatch order, no derivation. */
export function batchSpecOfComposer(inputs: BatchComposerInputs, sources: readonly ProbeSourceRow[]): AiNativeBatchSpec {
  return {
    kind: "FIXED_WINDOW_BATCH",
    data: { dataset_id: inputs.dataset_id.trim(), symbol: inputs.symbol.trim(), timeframe: inputs.timeframe.trim() },
    random_seed: Number(inputs.seed.trim()),
    window_sets: inputs.windowSets.map((set) => {
      const [a, b, c, d] = set.bounds.map((value) => value.trim());
      return { window_key: set.key.trim(), windows: { is: { start: a, end_exclusive: b }, oos: { start: b, end_exclusive: c }, holdout: { start: c, end_exclusive: d } } };
    }),
    baseline_config_key: inputs.baseline,
    configs: inputs.configs.map((config) => ({
      config_key: config.key.trim(),
      source: sourceOf(config, sources) as AiNativeBatchSpec["configs"][number]["source"],
      pins: Object.fromEntries(config.pins.map((pin) => [pin.name.trim(), pinValue(pin.value)])),
      label: config.label.trim() === "" ? null : config.label.trim(),
    })),
    reuse: inputs.reuse.map((row) => ({ node_key: row.node, run_id: row.run.trim() })),
    dispatch_order: null,
    derive_from: null,
  };
}
