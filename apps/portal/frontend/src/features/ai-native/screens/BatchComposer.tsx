/**
 * AI Native Loop — 04 batch composer form (S12-P10; A2 §9.6, QE-J06,
 * QE-T041). The person types a `FIXED_WINDOW_BATCH` plan: the probe's data
 * and seed inputs, window sets with the probe's four bounds, configs with a
 * registered version and pin rows, the baseline, optional reuse rows. The
 * screen owns the write (`Check batch plan`); this form only edits inputs and
 * shows the server's answer. Nothing is pre-filled.
 */

import { useId, type ReactNode } from "react";

import { ActionRow, type ActionState } from "../shell/ActionButton";
import type { ProbeSourceRow } from "../state/verify";
import { WINDOW_BOUND_LABELS } from "../state/verifyInputs";
import {
  BATCH_COMPOSER_TITLE,
  COMPOSER_LIMITS,
  composerGrid,
  composerPreview,
  configName,
  emptyConfig,
  emptyPin,
  emptyReuse,
  emptyWindowSet,
  windowName,
  type BatchComposerInputs,
  type ComposerConfig,
} from "../state/verifyBatchComposer";
import type { WindowBounds } from "../state/verifyBatchInputs";

export const CTA_CHECK_BATCH = "Check batch plan";

export function BatchComposer({
  inputs,
  onChange,
  sources,
  sourcesNote,
  knownRuns,
  state,
  pending,
  onCheck,
  status,
  refusal,
}: {
  inputs: BatchComposerInputs;
  onChange: (next: BatchComposerInputs) => void;
  sources: readonly ProbeSourceRow[];
  /** The sources read's state (reading, refused, unavailable) when it has no rows to offer. */
  sourcesNote: ReactNode;
  /** Run ids the screen already lists (picked into a reuse row; typing stays open). */
  knownRuns: readonly string[];
  state: ActionState;
  pending: boolean;
  onCheck: () => void;
  /** The server's answer for this composer: experiment created, last compiled revision. */
  status: string | null;
  refusal: string | null;
}) {
  const runsList = `an-batch-runs-${useId().replace(/:/g, "")}`;
  const grid = composerGrid(inputs);
  const set = (patch: Partial<BatchComposerInputs>) => onChange({ ...inputs, ...patch });
  const setConfig = (index: number, patch: Partial<ComposerConfig>) => set({ configs: inputs.configs.map((row, at) => (at === index ? { ...row, ...patch } : row)) });
  const bindable = sources.filter((row) => row.versionId !== null && row.digest !== null);
  return (
    <form className="an-lesson-as" aria-label="Batch composer" data-batch-composer onSubmit={(event) => event.preventDefault()}>
      <div className="an-lbl">batch plan · your inputs · no model</div>
      <label className="an-lesson-field">
        <span className="an-lbl">question</span>
        <input value={inputs.question} onChange={(event) => set({ question: event.target.value })} data-batch-input="question" />
      </label>
      {(["dataset_id", "symbol", "timeframe"] as const).map((field) => (
        <label key={field} className="an-lesson-field">
          <span className="an-lbl">{field}</span>
          <input className="mono" value={inputs[field]} onChange={(event) => set({ [field]: event.target.value })} data-batch-input={field} />
        </label>
      ))}
      <label className="an-lesson-field">
        <span className="an-lbl">random seed</span>
        <input className="mono" inputMode="numeric" value={inputs.seed} onChange={(event) => set({ seed: event.target.value })} data-batch-input="seed" />
      </label>

      {inputs.windowSets.map((row, index) => {
        const name = windowName(row, index);
        const patch = (next: Partial<typeof row>) => set({ windowSets: inputs.windowSets.map((item, at) => (at === index ? { ...item, ...next } : item)) });
        return (
          <fieldset key={row.id} className="an-lesson-as" data-batch-window-set={index + 1}>
            <legend className="an-lbl mono">window set {index + 1}</legend>
            <label className="an-lesson-field">
              <span className="an-lbl">window set {index + 1} key</span>
              <input className="mono" value={row.key} placeholder="a-z, 0-9, _ · starts with a letter" onChange={(event) => patch({ key: event.target.value })} />
            </label>
            {WINDOW_BOUND_LABELS.map((label, bound) => (
              <label key={label} className="an-lesson-field">
                <span className="an-lbl">
                  window {name} {label}
                </span>
                <input
                  className="mono"
                  value={row.bounds[bound]}
                  placeholder="YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ"
                  onChange={(event) => {
                    const bounds = [...row.bounds] as WindowBounds;
                    bounds[bound] = event.target.value;
                    patch({ bounds });
                  }}
                />
              </label>
            ))}
            {inputs.windowSets.length > 1 ? (
              <button type="button" className="an-btn quiet" aria-label={`Remove window set ${index + 1}`} onClick={() => set({ windowSets: inputs.windowSets.filter((_, at) => at !== index) })}>
                Remove
              </button>
            ) : null}
          </fieldset>
        );
      })}
      <button type="button" className="an-btn quiet" disabled={inputs.windowSets.length >= COMPOSER_LIMITS.windowSetsMax} title={`at most ${COMPOSER_LIMITS.windowSetsMax} window sets`} onClick={() => set({ windowSets: [...inputs.windowSets, emptyWindowSet()] })}>
        Add window set
      </button>

      {inputs.configs.map((config, index) => {
        const name = configName(config, index);
        return (
          <fieldset key={config.id} className="an-lesson-as" data-batch-config={index + 1}>
            <legend className="an-lbl mono">config {index + 1}</legend>
            <label className="an-lesson-field">
              <span className="an-lbl">config {index + 1} key</span>
              <input className="mono" value={config.key} placeholder="a-z, 0-9, _ · starts with a letter" onChange={(event) => setConfig(index, { key: event.target.value })} />
            </label>
            <label className="an-lesson-field">
              <span className="an-lbl">config {index + 1} label</span>
              <input value={config.label} placeholder="optional · presentation only" onChange={(event) => setConfig(index, { label: event.target.value })} />
            </label>
            <label className="an-lesson-field">
              <span className="an-lbl">config {name} source</span>
              <select className="mono" value={config.source} onChange={(event) => setConfig(index, { source: event.target.value })}>
                <option value="">choose a registered version</option>
                {bindable.map((row) => (
                  <option key={row.key} value={row.key}>
                    {row.alphaId} · {row.versionId} · {row.label} · {row.lifecycle}
                  </option>
                ))}
              </select>
            </label>
            {config.pins.map((pin, pinIndex) => {
              const patchPin = (next: Partial<typeof pin>) => setConfig(index, { pins: config.pins.map((item, at) => (at === pinIndex ? { ...item, ...next } : item)) });
              return (
                <div key={pin.id} className="an-verify-actions" data-batch-pin={`${index + 1}.${pinIndex + 1}`}>
                  <label className="an-lesson-field">
                    <span className="an-lbl">
                      config {name} pin {pinIndex + 1} name
                    </span>
                    <input className="mono" value={pin.name} onChange={(event) => patchPin({ name: event.target.value })} />
                  </label>
                  <label className="an-lesson-field">
                    <span className="an-lbl">
                      config {name} pin {pinIndex + 1} value
                    </span>
                    <input className="mono" value={pin.value} onChange={(event) => patchPin({ value: event.target.value })} />
                  </label>
                  <button type="button" className="an-btn quiet" aria-label={`Remove pin ${pinIndex + 1} from config ${name}`} onClick={() => setConfig(index, { pins: config.pins.filter((_, at) => at !== pinIndex) })}>
                    Remove
                  </button>
                </div>
              );
            })}
            <span className="an-verify-actions">
              <button type="button" className="an-btn quiet" disabled={config.pins.length >= COMPOSER_LIMITS.pinsMax} title={`at most ${COMPOSER_LIMITS.pinsMax} pins · integer, decimal or text`} onClick={() => setConfig(index, { pins: [...config.pins, emptyPin()] })}>
                Add pin to config {name}
              </button>
              {inputs.configs.length > COMPOSER_LIMITS.configsMin ? (
                <button type="button" className="an-btn quiet" aria-label={`Remove config ${index + 1}`} onClick={() => set({ configs: inputs.configs.filter((_, at) => at !== index) })}>
                  Remove
                </button>
              ) : null}
            </span>
          </fieldset>
        );
      })}
      {bindable.length === 0 ? sourcesNote : null}
      <button type="button" className="an-btn quiet" disabled={inputs.configs.length >= COMPOSER_LIMITS.configsMax} title={`two configs at least, ${COMPOSER_LIMITS.configsMax} at most`} onClick={() => set({ configs: [...inputs.configs, emptyConfig()] })}>
        Add config
      </button>

      <label className="an-lesson-field">
        <span className="an-lbl">baseline config</span>
        <select className="mono" value={inputs.baseline} onChange={(event) => set({ baseline: event.target.value })}>
          <option value="">choose a config</option>
          {grid.configs.map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </select>
      </label>

      {inputs.reuse.map((row, index) => {
        const patch = (next: Partial<typeof row>) => set({ reuse: inputs.reuse.map((item, at) => (at === index ? { ...item, ...next } : item)) });
        return (
          <div key={row.id} className="an-verify-actions" data-batch-reuse={index + 1}>
            <label className="an-lesson-field">
              <span className="an-lbl">reuse {index + 1} node</span>
              <select className="mono" value={row.node} onChange={(event) => patch({ node: event.target.value })}>
                <option value="">choose a node</option>
                {grid.nodes.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </label>
            <label className="an-lesson-field">
              <span className="an-lbl">reuse {index + 1} run id</span>
              <input className="mono" list={runsList} value={row.run} placeholder="a completed run with the exact spec" onChange={(event) => patch({ run: event.target.value })} />
            </label>
            <button type="button" className="an-btn quiet" aria-label={`Remove reuse ${index + 1}`} onClick={() => set({ reuse: inputs.reuse.filter((_, at) => at !== index) })}>
              Remove
            </button>
          </div>
        );
      })}
      <datalist id={runsList}>
        {knownRuns.map((run) => (
          <option key={run} value={run} />
        ))}
      </datalist>
      <button type="button" className="an-btn quiet" disabled={inputs.reuse.length >= COMPOSER_LIMITS.reuseMax} title="declares an exact reuse · the server verifies the run's spec and completion" onClick={() => set({ reuse: [...inputs.reuse, emptyReuse()] })}>
        Add reuse
      </button>

      <div className="mono an-note" data-batch-preview>
        {composerPreview(inputs)}
      </div>
      <div data-batch-composer-actions>
        <ActionRow
          className="an-verify-actions"
          label="Batch composer actions"
          trail={[{ name: CTA_CHECK_BATCH, label: CTA_CHECK_BATCH, actionId: "experiments.prepare", state, pending, variant: "quiet", does: BATCH_COMPOSER_TITLE, onClick: onCheck }]}
        />
      </div>
      {refusal ? (
        <span className="an-reason mono" role="alert" data-batch-composer-refusal>
          {refusal}
        </span>
      ) : null}
      {status ? (
        <span className="mono an-note" role="status" data-batch-composer-status>
          {status}
        </span>
      ) : null}
    </form>
  );
}
