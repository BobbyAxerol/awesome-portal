/**
 * W3A (QF-02-25; A2 §9.4 Plot helper / binding / Inputs; BR-51, A3 U-R6) · one helper layer of the plot binding, as 02's
 * Plots tab writes it.
 *
 * The person names one helper call the entrypoint makes (`Indicators.sma` or a module function) and its arguments, picked from
 * the revision contract's own inputs: each required column whole or without the current bar (`close`, `close[:-1]`) and each
 * `parameter_space` name with the source's cast (`fast`, `int(fast)`, `float(fast)`). The layer is the U-R6 HELPER shape
 * (output `return`, unit `source`, bar close, same bar). The revision contract does not list the source's helper calls, so
 * the symbol is the person's words: the preview worker proves the entrypoint makes exactly this call before any value is
 * drawn, and refuses another one typed (`PREVIEW_HELPER_*`); the server refuses a malformed layer (422
 * `BINDING_HELPER_NOT_SUPPORTED`).
 *
 * What this file never does: read the source text, guess a helper or an argument, compute a value, or keep a layer the
 * binding did not have besides the one added.
 */

import type { AiNativeDraftRevisionContract, AiNativePlotBinding, AiNativePlotBindingInput } from "../api/types";

type LayerInput = AiNativePlotBindingInput["layers"][number];
type HelperArg = NonNullable<LayerInput["helper_args"]>[number];
type Column = Extract<HelperArg, { kind: "HISTORY" }>["column"];

export const PLOT_HELPER_COPY = {
  open: "Plot helper",
  save: "Save helper layer",
  addArg: "Add argument",
  removeArg: "Remove last argument",
  proof: "the preview worker proves the entrypoint makes exactly this call before it draws a value · a lookalike is refused, typed · the binding is workspace metadata, the source file is unchanged",
  notSymbol: "name the helper as the source calls it: a function or Class.method",
  entrypoint: "the entrypoint is the target layer already · name a helper it calls",
  noArgs: "pick each argument of the call, in order",
  tooManyArgs: "at most 8 arguments",
  layerTaken: "this layer id is already in the binding · pick another",
  layerGrammar: "layer id: a lower-case letter, then letters, digits or _ · at most 25",
  noContract: "the revision contract is not read · its columns and parameters are the arguments",
  readOnly: "registered bytes are read-only · Branch to edit, then bind the helper on the child draft",
  title: "drafts.save_revision · one new revision with the same source bytes and this helper layer added · Update chart then previews it",
} as const;

const SYMBOL = /^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63})?$/;
const LAYER_ID = /^[a-z][a-z0-9_]{0,24}$/;
const COLUMNS: readonly Column[] = ["open", "high", "low", "close", "volume"];
export const HELPER_ARGS_MAX = 8;

export interface HelperForm {
  callSite: string;
  /** One option value per argument, in call order (`h:<column>:full|prev`, `p:<name>:none|int|float`). */
  args: readonly string[];
  pane: number;
  layerId: string;
  /** Empty → the call in words. */
  label: string;
}

export interface ArgumentOption {
  value: string;
  label: string;
  arg: HelperArg;
}

/** The arguments a call may take, from the contract only: columns first, then parameters, each in the contract's order. */
export function argumentOptions(contract: AiNativeDraftRevisionContract | null): ArgumentOption[] {
  if (contract === null) return [];
  const columns = (contract.declaration?.required_columns ?? []).filter((column): column is Column => COLUMNS.includes(column as Column));
  const options: ArgumentOption[] = [];
  for (const column of columns) {
    options.push({ value: `h:${column}:full`, label: column, arg: { kind: "HISTORY", column, start: null, stop: null } });
    options.push({ value: `h:${column}:prev`, label: `${column}[:-1]`, arg: { kind: "HISTORY", column, start: null, stop: -1 } });
  }
  for (const parameter of contract.parameters) {
    options.push({ value: `p:${parameter.name}:none`, label: parameter.name, arg: { kind: "PIN", name: parameter.name, cast: null } });
    options.push({ value: `p:${parameter.name}:int`, label: `int(${parameter.name})`, arg: { kind: "PIN", name: parameter.name, cast: "int" } });
    options.push({ value: `p:${parameter.name}:float`, label: `float(${parameter.name})`, arg: { kind: "PIN", name: parameter.name, cast: "float" } });
  }
  return options;
}

/** The layer id a call suggests: its last name, lower-cased, cut to the grammar; `helper` when nothing is left. */
export function suggestedLayerId(callSite: string): string {
  const tail = (callSite.split(".").pop() ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").replace(/^[^a-z]+/, "").slice(0, 25);
  return tail || "helper";
}

/** The call in words (`Indicators.sma(close[:-1], int(fast))`), the default label. */
export function callWords(form: Pick<HelperForm, "callSite" | "args">, contract: AiNativeDraftRevisionContract | null): string {
  const byValue = new Map(argumentOptions(contract).map((option) => [option.value, option.label]));
  return `${form.callSite.trim()}(${form.args.map((value) => byValue.get(value) ?? "?").join(", ")})`;
}

/** Why the form cannot be saved yet, or null. */
export function helperProblem(form: HelperForm, contract: AiNativeDraftRevisionContract | null, binding: AiNativePlotBinding | null): string | null {
  if (contract === null) return PLOT_HELPER_COPY.noContract;
  const callSite = form.callSite.trim();
  if (!SYMBOL.test(callSite)) return PLOT_HELPER_COPY.notSymbol;
  if (callSite === "entrypoint" || callSite === contract.declaration?.entrypoint) return PLOT_HELPER_COPY.entrypoint;
  if (form.args.length === 0) return PLOT_HELPER_COPY.noArgs;
  if (form.args.length > HELPER_ARGS_MAX) return PLOT_HELPER_COPY.tooManyArgs;
  const known = new Set(argumentOptions(contract).map((option) => option.value));
  if (form.args.some((value) => !known.has(value))) return PLOT_HELPER_COPY.noArgs;
  if (!LAYER_ID.test(form.layerId)) return PLOT_HELPER_COPY.layerGrammar;
  if ((binding?.layers ?? []).some((layer) => layer.layer_id === form.layerId)) return PLOT_HELPER_COPY.layerTaken;
  return null;
}

/** The HELPER layer of a valid form (call `helperProblem` first); null when an argument is not one of the contract's. */
export function helperLayer(form: HelperForm, contract: AiNativeDraftRevisionContract | null): LayerInput | null {
  const byValue = new Map(argumentOptions(contract).map((option) => [option.value, option.arg]));
  const args = form.args.map((value) => byValue.get(value) ?? null);
  if (args.some((arg) => arg === null)) return null;
  return {
    layer_id: form.layerId,
    kind: "HELPER",
    call_site: form.callSite.trim(),
    output_field: "return",
    pane: form.pane,
    unit: "source",
    timestamp_rule: "BAR_CLOSE",
    alignment: "SAME_BAR",
    helper_args: args as HelperArg[],
    presentation: { stroke: "dashed", label: (form.label.trim() || callWords(form, contract)).slice(0, 80) },
  };
}

/** The target layer a binding needs when the head has none yet (the shipped default: pane 2, notional). */
const DEFAULT_TARGET: LayerInput = {
  layer_id: "target",
  kind: "TARGET_PREVIEW",
  call_site: "entrypoint",
  output_field: "signal_notional",
  pane: 2,
  unit: "notional",
  timestamp_rule: "BAR_CLOSE",
  alignment: "SAME_BAR",
  presentation: { stroke: "solid", label: "signal_notional — target preview" },
};

/** The head's binding with the helper layer added (every layer kept as the head has it); a head without one gets the default target first. */
export function bindingWithHelper(binding: AiNativePlotBinding | null, layer: LayerInput): AiNativePlotBindingInput {
  const kept = (binding?.layers ?? []).map((item) => ({ ...item }) as LayerInput);
  const layers = kept.some((item) => item.kind === "TARGET_PREVIEW") ? kept : [DEFAULT_TARGET, ...kept];
  return { schema_version: "ai_native.plot_binding.v1", layers: [...layers, layer] };
}
