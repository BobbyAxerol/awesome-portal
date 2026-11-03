/**
 * AI Native Loop — Settings: the reader's own preferences (S12-P4B; QF-BE-12, A2 §13.7).
 *
 * A `Settings` button (the shell header and the Loop Map head) opens the module's drawer dialog
 * with every field the S12-P2B contract has. A field the reader never set reads `not set`, never a
 * default as if chosen. Save sends the whole set against the revision read (CAS); the dialog then
 * shows the server's stored revision. A CAS miss re-reads and shows the revision now current with
 * its typed message — the reader's unsaved choices are not written over it. Out-of-limit budget
 * values name the field and today's limit from the refusal's details.
 *
 * What this never does: grant anything, raise a limit, select a provider for a session (the model
 * profile is a pre-fill the session's provider switch re-checks), or keep values in storage.
 */

import { useEffect, useId, useState, type ReactNode } from "react";

import type { AiNativeUserPreferences, AiNativeUserPreferenceValues } from "../api/types";
import { EMPTY_PREFERENCE_VALUES, NOT_APPLIED_FIELDS, notHonoured, useOptionalPreferences, type NotHonouredField, type PreferencesSaveOutcome } from "../state/preferences";
import { Drawer, DrawerSection } from "./Drawer";
import { StateNotice } from "./StateNotice";
import { aiNativeRefusalState } from "../api/aiNativeRefusal";
import { researchState } from "../../../research/state";

export const SETTINGS_LABEL = "Settings";
export const SETTINGS_DOES = "your own AI Native preferences · display and defaults only · never a permission or a limit";
export const PREFERENCES_GRANT_NOTE = "grants NONE · preferences never grant a permission, raise a limit or pick a provider by themselves";
const NOT_SET = "";
const BUDGET_FIELDS = ["analysis_cpu_ms", "analysis_wall_ms", "analysis_max_bars", "batch_max_nodes"] as const;
type BudgetField = (typeof BUDGET_FIELDS)[number];
const MODEL_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

/** The Settings opener: one button; the dialog lives with it so focus returns to it on close. */
export function SettingsButton({ className = "an-btn quiet" }: { className?: string }) {
  const store = useOptionalPreferences();
  const [open, setOpen] = useState(false);
  if (store === null) return null;
  return (
    <>
      <button type="button" className={className} style={{ fontSize: 11 }} title={SETTINGS_DOES} onClick={() => setOpen(true)} data-open-settings>
        {SETTINGS_LABEL}
      </button>
      {open ? <PreferencesDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function EnumField<T extends string>({ label, value, saved, options, onChange, field }: { label: string; value: T | null; saved?: T | null; options: readonly T[]; onChange: (next: T | null) => void; field?: NotHonouredField }) {
  const id = useId();
  const savedId = useId();
  const choiceId = useId();
  /* S12-P30B (QF-BE-12): a value nothing can honour says so here, not only in the list at the end: the stored value as stored, an unsaved choice as not saved. */
  const stored = saved ?? null;
  const savedWhy = field ? notHonoured(field, stored) : null;
  const choiceWhy = field && value !== stored ? notHonoured(field, value) : null;
  const described = [savedWhy ? savedId : null, choiceWhy ? choiceId : null].filter(Boolean).join(" ");
  return (
    <>
      <div className="an-kv">
        <label className="k" style={{ width: 150 }} htmlFor={id}>
          {label}
        </label>
        <select id={id} className="mono" aria-describedby={described || undefined} value={value ?? NOT_SET} onChange={(event) => onChange(event.target.value === NOT_SET ? null : (event.target.value as T))}>
          <option value={NOT_SET}>not set</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      {savedWhy ? (
        <span id={savedId} className="mono an-note" data-not-honoured={field}>
          saved {stored} · not honoured · {savedWhy}
        </span>
      ) : null}
      {choiceWhy ? (
        <span id={choiceId} className="mono an-note" data-would-not-honour={field}>
          not saved · {value} would not be honoured · {choiceWhy}
        </span>
      ) : null}
    </>
  );
}

function outcomeLine(outcome: PreferencesSaveOutcome, overLimit: { fieldPath: string; limit: number } | null): { tone: "ok" | "alert"; text: string } {
  if (outcome.kind === "saved") return { tone: "ok", text: `saved · revision ${outcome.preferences.seq}${outcome.replayed ? " · replayed (the same save was already stored)" : ""}` };
  if (outcome.kind === "conflict") {
    return {
      tone: "alert",
      text: `${outcome.refusal.message} · revision now ${outcome.reread?.seq ?? outcome.currentSeq ?? "not published"} · the form shows it · your unsaved choices were not applied`,
    };
  }
  /* S12-P20: nothing was admitted before and no switch was asked: the provider panel's sentence does not fit a save. */
  if (outcome.refusal.code === "PROVIDER_PROFILE_NOT_ADMITTED") return { tone: "alert", text: "PROVIDER_PROFILE_NOT_ADMITTED · this model profile is not admitted for you in this workspace · nothing was saved" };
  /* S12-P22B (QF-BE-12): the 400 above a schema ceiling names no field, so the field and limit are the ones this form read; the 422 names its own. */
  const fieldPath = outcome.fieldPath ?? (outcome.refusal.code === "AI_NATIVE_PREFERENCES_INVALID" ? overLimit?.fieldPath ?? null : null);
  const limit = outcome.fieldPath ? outcome.limit : overLimit?.limit ?? null;
  const where = fieldPath ? ` · ${fieldPath}${limit !== null ? ` · today's limit ${limit}` : ""}` : "";
  /* The refusal copy of these codes already opens with the code. */
  const code = outcome.refusal.code ?? "refused";
  return { tone: "alert", text: `${outcome.refusal.message.startsWith(code) ? outcome.refusal.message : `${code} · ${outcome.refusal.message}`}${where}` };
}

export function PreferencesDialog({ onClose }: { onClose: () => void }) {
  const store = useOptionalPreferences();
  const preferences = store?.preferences ?? null;
  const [draft, setDraft] = useState<AiNativeUserPreferenceValues | null>(preferences?.values ?? null);
  const [budgetText, setBudgetText] = useState<Record<BudgetField, string>>(() => budgetTextOf(preferences?.values ?? EMPTY_PREFERENCE_VALUES));
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<PreferencesSaveOutcome | null>(null);
  const modelId = useId();
  /* The first answer (the dialog may open before the read lands) fills the form once; a later re-read fills it only through a conflict. */
  useEffect(() => {
    if (draft === null && preferences !== null) {
      setDraft(preferences.values);
      setBudgetText(budgetTextOf(preferences.values));
    }
  }, [draft, preferences]);
  if (store === null) return null;

  const resetTo = (head: AiNativeUserPreferences) => {
    setDraft(head.values);
    setBudgetText(budgetTextOf(head.values));
  };
  const budgetIssue = draft ? budgetIssueOf(budgetText) : null;
  const modelIssue = draft && draft.model_profile_ref !== null && !MODEL_REF.test(draft.model_profile_ref) ? "model profile · letters, digits and _ . : - only (1…200)" : null;
  const issue = budgetIssue ?? modelIssue;
  const save = async () => {
    if (draft === null || issue !== null || saving) return;
    setSaving(true);
    setOutcome(null);
    try {
      const values: AiNativeUserPreferenceValues = { ...draft, budget_defaults: budgetValuesOf(budgetText) };
      const answer = await store.save(values);
      setOutcome(answer);
      if (answer.kind === "saved") resetTo(answer.preferences);
      if (answer.kind === "conflict" && answer.reread) resetTo(answer.reread);
    } finally {
      setSaving(false);
    }
  };
  const set = (patch: (current: AiNativeUserPreferenceValues) => AiNativeUserPreferenceValues) => {
    setOutcome(null);
    setDraft((current) => (current ? patch(current) : current));
  };

  let body: ReactNode;
  if (store.refusal) {
    body = (
      <StateNotice
        title="Preferences"
        state={aiNativeRefusalState(store.refusal)}
        recovery={
          store.refusal.mayRetry ? (
            <button type="button" className="an-btn" onClick={() => void store.refetch()}>
              Read again
            </button>
          ) : undefined
        }
      />
    );
  } else if (preferences === null || draft === null) {
    body = <StateNotice title="Preferences" state={researchState({ kind: "in-flight", hasAcceptedResponse: false })} />;
  } else {
    const line = outcome ? outcomeLine(outcome, overLimitOf(budgetText, preferences.budget_limits)) : null;
    body = (
      <form
        aria-label="Preferences"
        data-preferences-form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <span className="mono an-note" data-preferences-revision>
          revision {preferences.seq}
          {preferences.seq === 0 ? " · never saved · every field not set" : ""}
          {preferences.updated_at_utc_ms !== null ? ` · saved ${new Date(preferences.updated_at_utc_ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}
        </span>
        <span className="mono an-note" data-preferences-grants>
          {PREFERENCES_GRANT_NOTE}
        </span>
        <DrawerSection title="layout">
          <EnumField label="context panel" value={draft.layout.context_panel} options={["OPEN", "COLLAPSED"] as const} onChange={(next) => set((v) => ({ ...v, layout: { ...v.layout, context_panel: next } }))} />
          <EnumField label="details drawer" field="layout.details_drawer" saved={preferences.values.layout.details_drawer} value={draft.layout.details_drawer} options={["OPEN", "CLOSED"] as const} onChange={(next) => set((v) => ({ ...v, layout: { ...v.layout, details_drawer: next } }))} />
          <EnumField label="landing" value={draft.layout.landing} options={["LOOP_MAP", "LAST_SESSION"] as const} onChange={(next) => set((v) => ({ ...v, layout: { ...v.layout, landing: next } }))} />
        </DrawerSection>
        <DrawerSection title="chart view">
          <EnumField label="default range" value={draft.chart_view.default_range} options={["1D", "1W", "1M", "3M", "1Y", "ALL"] as const} onChange={(next) => set((v) => ({ ...v, chart_view: { ...v.chart_view, default_range: next } }))} />
          <EnumField label="price scale" value={draft.chart_view.price_scale} options={["LINEAR", "LOG"] as const} onChange={(next) => set((v) => ({ ...v, chart_view: { ...v.chart_view, price_scale: next } }))} />
          <EnumField label="volume pane" field="chart_view.volume_pane" saved={preferences.values.chart_view.volume_pane} value={draft.chart_view.volume_pane} options={["SHOWN", "HIDDEN"] as const} onChange={(next) => set((v) => ({ ...v, chart_view: { ...v.chart_view, volume_pane: next } }))} />
        </DrawerSection>
        <DrawerSection title="model profile">
          <div className="an-kv">
            <label className="k" style={{ width: 150 }} htmlFor={modelId}>
              default model profile
            </label>
            <input
              id={modelId}
              type="text"
              className="mono"
              maxLength={200}
              placeholder="not set"
              value={draft.model_profile_ref ?? ""}
              onChange={(event) => set((v) => ({ ...v, model_profile_ref: event.target.value.trim() === "" ? null : event.target.value.trim() }))}
            />
          </div>
          <span className="mono an-note" data-model-profile-state>
            {preferences.model_profile.state}
            {preferences.model_profile.reason ? ` · ${preferences.model_profile.reason}` : ""} · a pre-fill for a session's provider switch only · the server re-checks it there
          </span>
        </DrawerSection>
        <DrawerSection title="budget defaults">
          {BUDGET_FIELDS.map((field) => (
            <BudgetInput
              key={field}
              field={field}
              text={budgetText[field]}
              limit={preferences.budget_limits[field]}
              effective={preferences.budget_effective[field]}
              clamped={preferences.budget_clamped.includes(field)}
              onChange={(text) => {
                setOutcome(null);
                setBudgetText((current) => ({ ...current, [field]: text }));
              }}
            />
          ))}
          <span className="mono an-note" data-budget-use>
            analysis_cpu_ms, analysis_wall_ms and analysis_max_bars pre-fill the Analyze forms on 01 and 02 and cap an analysis the agent asks for (the lower value wins; the server pins it on the request) · a change applies from the next analysis · batch_max_nodes is a note on the 04 batch composer
          </span>
        </DrawerSection>
        <DrawerSection title="display">
          <EnumField label="theme" field="display.theme" saved={preferences.values.display.theme} value={draft.display.theme} options={["SYSTEM", "LIGHT", "DARK"] as const} onChange={(next) => set((v) => ({ ...v, display: { ...v.display, theme: next } }))} />
          <EnumField label="density" field="display.density" saved={preferences.values.display.density} value={draft.display.density} options={["COMFORTABLE", "COMPACT"] as const} onChange={(next) => set((v) => ({ ...v, display: { ...v.display, density: next } }))} />
          <EnumField label="time zone" field="display.time_zone" saved={preferences.values.display.time_zone} value={draft.display.time_zone} options={["UTC", "LOCAL"] as const} onChange={(next) => set((v) => ({ ...v, display: { ...v.display, time_zone: next } }))} />
          <EnumField label="language" value={draft.display.language} options={["en"] as const} onChange={(next) => set((v) => ({ ...v, display: { ...v.display, language: next } }))} />
        </DrawerSection>
        <DrawerSection title="applied in this version">
          <span className="mono an-note" data-preferences-applied>
            chart view price scale and default range · landing · context panel · model profile as a provider-switch pre-fill · analysis budget as a form pre-fill · batch nodes as a note · language en, the only one
          </span>
          {NOT_APPLIED_FIELDS.map((field) => (
            <span key={field} className="mono an-note" data-not-applied>
              not honoured in this version · {field}
            </span>
          ))}
        </DrawerSection>
        <span className="an-next-action-row">
          <button type="submit" className="an-btn accent" disabled={issue !== null || saving} aria-busy={saving || undefined} aria-describedby="an-preferences-reason" title="POST preferences/revisions · the whole set against the revision read">
            Save preferences
          </button>
        </span>
        <span id="an-preferences-reason" className="mono an-note" data-reason={issue ? "" : undefined} data-reason-kind={issue ? "PRECONDITION" : undefined}>
          {issue ? `Save preferences · ${issue}` : `saves revision ${preferences.seq + 1} against revision ${preferences.seq} · nothing is applied before the server answers`}
        </span>
        {line ? (
          <span className={line.tone === "alert" ? "an-reason mono" : "mono an-note"} role={line.tone === "alert" ? "alert" : "status"} data-preferences-outcome={outcome?.kind}>
            {line.text}
          </span>
        ) : null}
      </form>
    );
  }
  return (
    <Drawer label={SETTINGS_LABEL} title={`${SETTINGS_LABEL} · your preferences`} onClose={onClose}>
      {body}
    </Drawer>
  );
}

function BudgetInput({ field, text, limit, effective, clamped, onChange }: { field: BudgetField; text: string; limit: number; effective: number | null; clamped: boolean; onChange: (text: string) => void }) {
  const id = useId();
  return (
    <div className="an-kv" data-budget-field={field}>
      <label className="k" style={{ width: 150 }} htmlFor={id}>
        {field}
      </label>
      {/* S12-P22B (QF-BE-12): no `max`: the browser would stop the submit, and the limit is the server's to refuse (the note shows it). */}
      <input id={id} type="number" className="mono" min={1} step={1} placeholder="not set" value={text} onChange={(event) => onChange(event.target.value)} />
      <span className="mono an-note">
        limit {limit} · in use {effective ?? "not set"}
        {clamped ? " · clamped to today's limit" : ""}
      </span>
    </div>
  );
}

function budgetTextOf(values: AiNativeUserPreferenceValues): Record<BudgetField, string> {
  return Object.fromEntries(BUDGET_FIELDS.map((field) => [field, values.budget_defaults[field] === null ? "" : String(values.budget_defaults[field])])) as Record<BudgetField, string>;
}

function budgetValuesOf(text: Record<BudgetField, string>): AiNativeUserPreferenceValues["budget_defaults"] {
  return Object.fromEntries(BUDGET_FIELDS.map((field) => [field, text[field].trim() === "" ? null : Number(text[field])])) as AiNativeUserPreferenceValues["budget_defaults"];
}

/** S12-P22B (QF-BE-12): the first value above the limit the form read, spelled as the 422 spells it; null when none is. */
function overLimitOf(text: Record<BudgetField, string>, limits: AiNativeUserPreferences["budget_limits"]): { fieldPath: string; limit: number } | null {
  const field = BUDGET_FIELDS.find((name) => text[name].trim() !== "" && Number(text[name]) > limits[name]);
  return field ? { fieldPath: `budget_defaults.${field}`, limit: limits[field] } : null;
}

/** A local check only for the shape (a whole number ≥ 1); the limit itself is the server's (422 names it). */
function budgetIssueOf(text: Record<BudgetField, string>): string | null {
  for (const field of BUDGET_FIELDS) {
    const value = text[field].trim();
    if (value === "") continue;
    if (!/^[0-9]+$/.test(value) || Number(value) < 1) return `${field} · a whole number from 1`;
  }
  return null;
}
