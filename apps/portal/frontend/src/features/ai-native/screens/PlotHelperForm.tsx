/**
 * W3A (QF-02-25) · `Plot helper` on 02 Plots: one HELPER layer, saved as a new revision through `drafts.save_revision`
 * (the head's bytes unchanged, the binding plus this layer). The rules and words are `state/plotHelper.ts`; the save and
 * its gate are the screen's (`WritePathA`), so this form never writes by itself. Hi-fi 02 draws no such control
 * (VD-V50-02-8 ABSENT): its place and words follow the Plots tab rows.
 */

import { useState } from "react";

import type { AiNativeDraftRevisionContract, AiNativePlotBinding, AiNativePlotBindingInput } from "../api/types";
import { argumentOptions, bindingWithHelper, callWords, HELPER_ARGS_MAX, helperLayer, helperProblem, PLOT_HELPER_COPY, suggestedLayerId, type HelperForm } from "../state/plotHelper";

export interface PlotHelperSave {
  /** Resolves the line to show: the saved revision, or the refusal verbatim. */
  (binding: AiNativePlotBindingInput): Promise<string>;
}

export function PlotHelperForm({ contract, binding, blocked, onSave }: {
  contract: AiNativeDraftRevisionContract | null;
  binding: AiNativePlotBinding | null;
  /** The save gate's reason (read-only head, save not offered, a write in flight), or null. */
  blocked: string | null;
  onSave: PlotHelperSave;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<HelperForm>({ callSite: "", args: [], pane: 1, layerId: "", label: "" });
  const [layerEdited, setLayerEdited] = useState(false);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const options = argumentOptions(contract);
  const problem = helperProblem(form, contract, binding);
  const reason = blocked ?? problem;
  const set = (patch: Partial<HelperForm>) => setForm((current) => ({ ...current, ...patch }));

  if (!open) {
    return (
      <span className="an-action">
        <button type="button" className="an-btn quiet" aria-expanded={false} disabled={blocked !== null} title={PLOT_HELPER_COPY.title} onClick={() => setOpen(true)}>
          {PLOT_HELPER_COPY.open}
        </button>
        {blocked ? <span className="an-reason mono" data-reason data-reason-kind="PRECONDITION">{`${PLOT_HELPER_COPY.open} · ${blocked}`}</span> : null}
      </span>
    );
  }
  const save = async () => {
    const layer = problem === null ? helperLayer(form, contract) : null;
    if (layer === null || pending) return;
    setPending(true);
    try {
      setNote(await onSave(bindingWithHelper(binding, layer)));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="an-card" role="group" aria-label={PLOT_HELPER_COPY.open} data-plot-helper>
      <div className="an-card-head">
        <span className="an-card-title">{PLOT_HELPER_COPY.open}</span>
        <span className="mono an-note">{form.callSite.trim() ? callWords(form, contract) : "helper layer · output return · unit source · bar close"}</span>
      </div>
      <label className="mono an-note">
        Helper{" "}
        <input className="mono" aria-label="Helper" value={form.callSite} placeholder="Indicators.sma" maxLength={129}
          onChange={(event) => set({ callSite: event.target.value, ...(layerEdited ? {} : { layerId: suggestedLayerId(event.target.value) }) })} />
      </label>
      {form.args.map((value, index) => (
        <label key={index} className="mono an-note">
          {`Argument ${index + 1}`}{" "}
          <select aria-label={`Argument ${index + 1}`} value={value} onChange={(event) => set({ args: form.args.map((item, at) => (at === index ? event.target.value : item)) })}>
            {options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      ))}
      {options.length === 0 ? <span className="mono an-absent">{PLOT_HELPER_COPY.noContract}</span> : null}
      <span className="an-refine-pick-links">
        <button type="button" className="an-btn quiet" disabled={options.length === 0 || form.args.length >= HELPER_ARGS_MAX}
          title={options.length === 0 ? PLOT_HELPER_COPY.noContract : form.args.length >= HELPER_ARGS_MAX ? `Maximum ${HELPER_ARGS_MAX} helper arguments reached.` : undefined}
          onClick={() => set({ args: [...form.args, options[0]!.value] })}>
          {PLOT_HELPER_COPY.addArg}
        </button>
        <button type="button" className="an-btn quiet" disabled={form.args.length === 0} title={form.args.length === 0 ? "There are no helper arguments to remove." : undefined} onClick={() => set({ args: form.args.slice(0, -1) })}>
          {PLOT_HELPER_COPY.removeArg}
        </button>
      </span>
      <label className="mono an-note">
        Pane{" "}
        <select aria-label="Pane" value={form.pane} onChange={(event) => set({ pane: Number(event.target.value) })}>
          <option value={1}>pane 1 · over the price</option>
          <option value={3}>pane 3 · its own pane</option>
        </select>
      </label>
      <label className="mono an-note">
        Layer id{" "}
        <input className="mono" aria-label="Layer id" value={form.layerId} maxLength={25} onChange={(event) => { setLayerEdited(true); set({ layerId: event.target.value }); }} />
      </label>
      <label className="mono an-note">
        Label{" "}
        <input className="mono" aria-label="Label" value={form.label} maxLength={80} placeholder={form.callSite.trim() ? callWords(form, contract) : "the call in words"} onChange={(event) => set({ label: event.target.value })} />
      </label>
      <span className="mono an-note">{PLOT_HELPER_COPY.proof}</span>
      <span className="an-action">
        <button type="button" className="an-btn" disabled={reason !== null || pending} aria-busy={pending || undefined} title={PLOT_HELPER_COPY.title} onClick={() => void save()}>
          {PLOT_HELPER_COPY.save}
        </button>
        {reason ? <span className="an-reason mono" data-reason data-reason-kind="PRECONDITION">{`${PLOT_HELPER_COPY.save} · ${reason}`}</span> : null}
      </span>
      {note ? (
        <span className="mono an-note" role="status" data-plot-helper-note>
          {note}
        </span>
      ) : null}
    </div>
  );
}
