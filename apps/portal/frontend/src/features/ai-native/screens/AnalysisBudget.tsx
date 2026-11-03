/**
 * AI Native Loop — the analysis budget row of 01 and 02 (S12-P30B; QF-BE-12, A2 §13.7, S12-P2B guidance).
 *
 * A form pre-fills what the reader saved in Settings, read as `budget_effective` (the saved value
 * under today's limit, never the saved one). It fills once per form mount, the first time the
 * preferences answer; a later revision does not write over the form, and an edit belongs to this
 * analysis only. Nothing saved, no row: the form sends the profile's budget, as it always did. An
 * emptied field goes back to the profile's value.
 *
 * What this never does: save a preference, raise a limit or send anything. The server re-checks
 * what the form sends; an analysis the agent asks for is capped by the same saved values on the
 * server (A3-E, `analysis/effective-budget.ts`: the lower of the model's request and the setting).
 */

import { useEffect, useRef, useState } from "react";

import type { AiNativeUserPreferences } from "../api/types";
import { useOptionalPreferences } from "../state/preferences";
import type { AnalysisBudgetChoice } from "../state/writeIndicator";

type BudgetKey = keyof AnalysisBudgetChoice;
type Field = keyof AiNativeUserPreferences["budget_effective"];

const FIELDS: readonly { key: BudgetKey; field: Field; label: string }[] = [
  { key: "cpu_ms", field: "analysis_cpu_ms", label: "cpu_ms" },
  { key: "wall_ms", field: "analysis_wall_ms", label: "wall_ms" },
  { key: "max_bars", field: "analysis_max_bars", label: "max bars" },
];

interface Filled {
  text: Partial<Record<BudgetKey, string>>;
  limits: AiNativeUserPreferences["budget_limits"] | null;
  /** The fields still holding a value the server clamped; an edit takes a field out. */
  clamped: readonly BudgetKey[];
}

function fillOf(preferences: AiNativeUserPreferences | null): Filled {
  if (preferences === null) return { text: {}, limits: null, clamped: [] };
  const set = FIELDS.filter(({ field }) => preferences.budget_effective[field] !== null);
  return {
    text: Object.fromEntries(set.map(({ key, field }) => [key, String(preferences.budget_effective[field])])),
    limits: preferences.budget_limits,
    clamped: set.filter(({ field }) => preferences.budget_clamped.includes(field)).map(({ key }) => key),
  };
}

export interface AnalysisBudget {
  filled: Filled;
  edit: (key: BudgetKey, text: string) => void;
  /** What the form sends, or why it does not; `max_bars` only when the scan has a whole binding to bound. */
  choice: (scansWhole: boolean) => { kind: "ok"; budget: AnalysisBudgetChoice } | { kind: "blocked"; reason: string };
}

export function useAnalysisBudget(onEdit: () => void): AnalysisBudget {
  const preferences = useOptionalPreferences()?.preferences ?? null;
  const [filled, setFilled] = useState(() => fillOf(preferences));
  const answered = useRef(preferences !== null);
  useEffect(() => {
    if (answered.current || preferences === null) return;
    answered.current = true;
    setFilled(fillOf(preferences));
    onEdit();
  }, [onEdit, preferences]);

  return {
    filled,
    edit: (key, text) => {
      setFilled((current) => ({ ...current, text: { ...current.text, [key]: text }, clamped: current.clamped.filter((name) => name !== key) }));
      onEdit();
    },
    choice: (scansWhole) => {
      const budget: AnalysisBudgetChoice = {};
      for (const { key, field, label } of FIELDS) {
        const text = (filled.text[key] ?? "").trim();
        if (text === "" || (key === "max_bars" && !scansWhole)) continue;
        const limit = filled.limits?.[field] ?? null;
        const value = /^[0-9]+$/.test(text) ? Number(text) : 0;
        if (value < 1 || (limit !== null && value > limit)) return { kind: "blocked", reason: `${label} · a whole number from 1${limit !== null ? ` to ${limit}` : ""}` };
        budget[key] = value;
      }
      return { kind: "ok", budget };
    },
  };
}

export function AnalysisBudgetRow({ budget, scansWhole }: { budget: AnalysisBudget; scansWhole: boolean }) {
  const shown = FIELDS.filter(({ key }) => budget.filled.text[key] !== undefined && (key !== "max_bars" || scansWhole));
  if (shown.length === 0) return null;
  const clamped = shown.filter(({ key }) => budget.filled.clamped.includes(key)).map(({ label }) => label);
  return (
    <div className="an-analysis-budget mono an-note" data-analysis-budget>
      <span>
        budget · from your preferences · for this analysis · the server re-checks it
        {clamped.length > 0 ? ` · ${clamped.join(", ")} clamped to today's limit` : ""}
      </span>
      {shown.map(({ key, label }) => (
        <label key={key}>
          {label}
          <input type="text" inputMode="numeric" className="mono" value={budget.filled.text[key] ?? ""} onChange={(event) => budget.edit(key, event.target.value)} />
        </label>
      ))}
    </div>
  );
}
