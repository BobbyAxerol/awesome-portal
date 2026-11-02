/**
 * AI Native Loop — 04 batch composer form (S12-P10; A2 §9.6, QE-J06,
 * QE-T041). The person types a `FIXED_WINDOW_BATCH` plan: the probe's data
 * and seed inputs, window sets with the probe's four bounds, configs with a
 * registered version and pin rows, the baseline, a reuse choice per node
 * (S12-P11: new run, a Run Library run of that alpha, or a typed id). The
 * screen owns the write (`Check batch plan`); this form only edits inputs and
 * shows the server's answer. Nothing is pre-filled.
 */

import { useId, type ReactNode } from "react";

import { ActionRow, type ActionState } from "../shell/ActionButton";
import type { ProbeSourceRow } from "../state/verify";
import { useOptionalPreferences } from "../state/preferences"; // S12-P30B (QF-BE-12)
import { PlanDataFields, type DatasetChoices } from "./PlanDataFields"; // S12-P30A (walk-through #13)
import { WINDOW_BOUND_LABELS } from "../state/verifyInputs";
import {
  BATCH_COMPOSER_TITLE,
  COMPOSER_LIMITS,
  composerGrid,
  composerPreview,
  configName,
  emptyConfig,
  emptyPin,
  emptyReuseChoice,
  emptyWindowSet,
  nodeAlpha,
  REUSE_NONE_LABEL,
  REUSE_TYPED,
  REUSE_TYPED_LABEL,
  windowName,
  type BatchComposerInputs,
  type ComposerConfig,
  type ComposerReuseChoice,
} from "../state/verifyBatchComposer";
import { reuseCandidateLabel, reuseCandidateNote, type ReuseCandidateRead } from "../state/verifyReuseCandidates";
import type { WindowBounds } from "../state/verifyBatchInputs";

export const CTA_CHECK_BATCH = "Check batch plan";

export function BatchComposer({
  inputs,
  onChange,
  sources,
  sourcesNote,
  knownRuns,
  reuseCandidates,
  state,
  pending,
  onCheck,
  status,
  reuseLines,
  refusal,
  dataChoices = null,
}: {
  inputs: BatchComposerInputs;
  onChange: (next: BatchComposerInputs) => void;
  sources: readonly ProbeSourceRow[];
  /** The sources read's state (reading, refused, unavailable) when it has no rows to offer. */
  sourcesNote: ReactNode;
  /** Run ids the screen already lists (suggested while typing a reuse run id). */
  knownRuns: readonly string[];
  /** S12-P11: the Run Library read per alpha (completed runs), offered per node. */
  reuseCandidates: ReadonlyMap<string, ReuseCandidateRead>;
  state: ActionState;
  pending: boolean;
  onCheck: () => void;
  /** The server's answer for this composer: experiment created, last compiled revision. */
  status: string | null;
  /** S12-P11: route 4's answer for each declared reuse, verbatim (empty before a compile). */
  reuseLines: readonly { node: string; line: string; verified: boolean }[];
  refusal: string | null;
  /** S12-P30A: what the dataset catalog offers for the data fields; null draws them as plain typed fields. */
  dataChoices?: DatasetChoices | null;
}) {
  const runsList = `an-batch-runs-${useId().replace(/:/g, "")}`;
  /* S12-P30B (QF-BE-12): the reader's default, a note on the preview; the grid and the compiler stay the only counts. */
  const nodeDefault = useOptionalPreferences()?.preferences?.budget_effective.batch_max_nodes ?? null;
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
      <PlanDataFields values={inputs} onEdit={(field, value) => set({ [field]: value })} attribute="data-batch-input" choices={dataChoices} /* S12-P30A (walk-through #13) */ />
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

      {/* S12-P11 (DX-349 draft): one reuse choice per node of the grid; the runs offered are the Run Library's for that config's alpha. */}
      <fieldset className="an-lesson-as" data-batch-reuse-grid>
        <legend className="an-lbl mono">reuse · per node · optional · route 4 judges an exact reuse</legend>
        {grid.nodes.length === 0 ? <span className="mono an-note">no node yet · type config keys and window set keys</span> : null}
        {grid.nodes.map((node) => {
          const choice = inputs.reuse[node] ?? emptyReuseChoice();
          const alpha = nodeAlpha(inputs, node, sources);
          const read = alpha ? reuseCandidates.get(alpha) ?? null : null;
          const listed = read?.state === "answered" ? read.items : [];
          const note = reuseCandidateNote(read, alpha);
          const patch = (next: Partial<ComposerReuseChoice>) => set({ reuse: { ...inputs.reuse, [node]: { ...choice, ...next } } });
          /* A run picked earlier that the newest list no longer holds stays shown as the person's pick (never dropped silently). */
          const stale = choice.pick !== "" && choice.pick !== REUSE_TYPED && !listed.some((item) => item.run_id === choice.pick);
          return (
            <div key={node} className="an-verify-actions" data-batch-reuse={node}>
              <label className="an-lesson-field">
                <span className="an-lbl">reuse run for node {node}</span>
                <select className="mono" value={choice.pick} onChange={(event) => patch({ pick: event.target.value })}>
                  <option value="">{REUSE_NONE_LABEL}</option>
                  {listed.map((item) => (
                    <option key={item.run_id} value={item.run_id}>
                      {reuseCandidateLabel(item)}
                    </option>
                  ))}
                  {stale ? <option value={choice.pick}>{choice.pick} · not in the newest Run Library list</option> : null}
                  <option value={REUSE_TYPED}>{REUSE_TYPED_LABEL}</option>
                </select>
              </label>
              {choice.pick === REUSE_TYPED ? (
                <label className="an-lesson-field">
                  <span className="an-lbl">reuse run id for node {node}</span>
                  <input className="mono" list={runsList} value={choice.typed} placeholder="a completed run with the exact spec" onChange={(event) => patch({ typed: event.target.value })} />
                </label>
              ) : null}
              {note ? (
                <span className="mono an-note" data-reuse-note>
                  {note}
                </span>
              ) : null}
            </div>
          );
        })}
      </fieldset>
      <datalist id={runsList}>
        {knownRuns.map((run) => (
          <option key={run} value={run} />
        ))}
      </datalist>

      <div className="mono an-note" data-batch-preview>
        {composerPreview(inputs, nodeDefault)}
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
      {reuseLines.length > 0 ? (
        <ul className="mono an-note" aria-label="Reuse checked by the server" data-batch-composer-reuse>
          {reuseLines.map((row) => (
            <li key={row.node} data-reuse-node={row.node} data-reuse-verified={row.verified ? "true" : "false"}>
              {row.line}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
