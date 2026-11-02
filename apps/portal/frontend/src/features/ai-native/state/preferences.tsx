/**
 * AI Native Loop — the reader's server-side preferences (S12-P4B; QF-BE-12, A2 §13.7, S12-P2B).
 *
 * One read per module mount (`GET preferences`, ETag, keyed by the actor so another identity in
 * the tab never sees this copy; the module drops every `["ai-native", actor]` query on logout),
 * one keyed save against the revision read (`POST preferences/revisions`, CAS on
 * `expected_seq`, CSRF, idempotency key per intent — a transport retry reuses it).
 *
 * A CAS miss (409 `AI_NATIVE_PREFERENCES_REVISION_CONFLICT`) re-reads and reports the revision now
 * current; nothing is written over it silently. Preferences shape display and defaults only:
 * they never grant, never widen a limit, and the model profile is only a pre-fill the session's
 * own provider route re-checks.
 *
 * Applied in this version (DX-P4B-05): `chart_view.price_scale` and `chart_view.default_range`
 * (the chart's initial display), `layout.landing` (the first screen of a module entry at the Loop
 * Map) and `layout.context_panel` (the agent column's Context tab at module entry). S12-P30B:
 * `budget_defaults` read as `budget_effective`: the analysis fields pre-fill 01 and 02
 * (`screens/AnalysisBudget`), `batch_max_nodes` is a note on the 04 composer. Saved and not
 * honoured: the values of {@link NOT_HONOURED} (no surface can; the dialog says so at the field).
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { expectSchema, MemoryApiError, newClientKey, NOT_MODIFIED, preferencesApi } from "../api/aiNativeClient";
import { toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeUserPreferences, AiNativeUserPreferenceValues } from "../api/types";
import { AI_NATIVE_ROOT } from "../routes";

interface Held {
  body: AiNativeUserPreferences;
  etag: string | null;
}

export type PreferencesSaveOutcome =
  | { kind: "saved"; preferences: AiNativeUserPreferences; replayed: boolean }
  | { kind: "conflict"; refusal: AiNativeRefusal; currentSeq: number | null; reread: AiNativeUserPreferences | null }
  | { kind: "refused"; refusal: AiNativeRefusal; fieldPath: string | null; limit: number | null };

export interface PreferencesValue {
  /** The server's head revision, or null while reading / after a refusal. */
  preferences: AiNativeUserPreferences | null;
  /** A refused read (flag off, unavailable, denied), typed. */
  refusal: AiNativeRefusal | null;
  loading: boolean;
  save: (values: AiNativeUserPreferenceValues) => Promise<PreferencesSaveOutcome>;
  refetch: () => Promise<void>;
  /** True exactly once per module mount when the mount began at the Loop Map (the `landing` preference applies there). */
  consumeLanding: () => boolean;
}

const PREFERENCES_SCHEMA = "ai_native.user_preferences.v1";

const PreferencesContext = createContext<PreferencesValue | null>(null);

export function PreferencesProvider({ actor, enabled = true, children }: { actor: string; enabled?: boolean; children: ReactNode }) {
  const client = useQueryClient();
  const key = aiNativeKeys.preferences(actor);
  const query = useQuery({
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Held> => {
      const held = client.getQueryData<Held>(key);
      const answer = await expectSchema(preferencesApi.get({ etag: held?.etag ?? null, signal }), PREFERENCES_SCHEMA);
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await expectSchema(preferencesApi.get({ signal }), PREFERENCES_SCHEMA);
      if (again === NOT_MODIFIED) throw new Error("The preferences read answered 304 with no copy held.");
      return again;
    },
  });
  const location = useLocation();
  /* The landing preference applies to an entry that begins at the Loop Map, once; in-module navigation back to it never redirects. */
  const landing = useRef(location.pathname.replace(/\/+$/, "") === AI_NATIVE_ROOT);
  /* One idempotency key per save intent (expected seq + values); a transport retry of the same intent reuses it. */
  const intentKeys = useRef(new Map<string, string>());

  const refetch = useCallback(async () => {
    await query.refetch();
  }, [query]);

  const save = useCallback(
    async (values: AiNativeUserPreferenceValues): Promise<PreferencesSaveOutcome> => {
      const held = client.getQueryData<Held>(key);
      const expected = held?.body.seq ?? 0;
      const intent = JSON.stringify([expected, values]);
      const idempotencyKey = intentKeys.current.get(intent) ?? newClientKey();
      intentKeys.current.set(intent, idempotencyKey);
      try {
        const answer = await preferencesApi.save({ expected_seq: expected, values, idempotency_key: idempotencyKey });
        intentKeys.current.delete(intent);
        /* The server's stored revision is the copy now held (no validator until the next read). */
        client.setQueryData<Held>(key, { body: answer.preferences, etag: null });
        return { kind: "saved", preferences: answer.preferences, replayed: answer.replayed };
      } catch (error) {
        const refusal = toAiNativeRefusal(error);
        if (refusal.status !== 0) intentKeys.current.delete(intent);
        const details = error instanceof MemoryApiError ? error.details : null;
        if (refusal.code === "AI_NATIVE_PREFERENCES_REVISION_CONFLICT") {
          /* Never written over: re-read the head and hand it back with the revision the server named. */
          const reread = await query.refetch();
          return {
            kind: "conflict",
            refusal,
            currentSeq: typeof details?.current_preferences_seq === "number" ? details.current_preferences_seq : null,
            reread: reread.data?.body ?? null,
          };
        }
        const fieldPath = typeof details?.field_path === "string" ? details.field_path : null;
        const limit = typeof details?.limit === "number" ? details.limit : null;
        return { kind: "refused", refusal, fieldPath, limit };
      }
    },
    [client, key, query],
  );

  const consumeLanding = useCallback(() => {
    const pending = landing.current;
    landing.current = false;
    return pending;
  }, []);

  const value = useMemo<PreferencesValue>(
    () => ({
      preferences: query.data?.body ?? null,
      refusal: query.error ? toAiNativeRefusal(query.error) : null,
      loading: query.isPending && enabled,
      save,
      refetch,
      consumeLanding,
    }),
    [query.data, query.error, query.isPending, enabled, save, refetch, consumeLanding],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

/** The preferences store, or null outside the module (a chart rendered on its own keeps its plain defaults). */
export function useOptionalPreferences(): PreferencesValue | null {
  return useContext(PreferencesContext);
}

/* ------------------------------------------------------------ applying */

/** The model-profile state the server reports (read, never set here) under which the provider switch may pre-fill the saved ref. */
export const PREFERENCE_PROFILE_ADMITTED: AiNativeUserPreferences["model_profile"]["state"] = `ADMITTED`;

/** `chart_view.default_range` as a span of time; null = all bars (or not set). */
export const RANGE_MS: Record<"1D" | "1W" | "1M" | "3M" | "1Y", number> = {
  "1D": 86_400_000,
  "1W": 7 * 86_400_000,
  "1M": 30 * 86_400_000,
  "3M": 90 * 86_400_000,
  "1Y": 365 * 86_400_000,
};

/** The first axis index inside the preferred range (anchors ascending); null = every bar (ALL, not set, or the range covers all). */
export function rangeStartIndex(anchors: readonly number[], range: AiNativeUserPreferenceValues["chart_view"]["default_range"]): number | null {
  if (range === null || range === "ALL" || anchors.length === 0) return null;
  const cutoff = anchors[anchors.length - 1] - RANGE_MS[range];
  const index = anchors.findIndex((anchor) => anchor > cutoff);
  return index <= 0 ? null : index;
}

/** The empty values (every field not set): the base of a first save. */
export const EMPTY_PREFERENCE_VALUES: AiNativeUserPreferenceValues = {
  layout: { context_panel: null, details_drawer: null, landing: null },
  chart_view: { default_range: null, price_scale: null, volume_pane: null },
  model_profile_ref: null,
  budget_defaults: { analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null, batch_max_nodes: null },
  display: { theme: null, density: null, time_zone: null, language: null },
};

/**
 * S12-P30B (QF-BE-12): the values the contract stores and no surface can honour, each with why. A value not listed is applied,
 * or is what the screens already do (`CLOSED`, `HIDDEN`, `UTC`, `en`).
 */
export const NOT_HONOURED = {
  "layout.details_drawer": { values: ["OPEN"], why: "Details is a modal dialog · opened on entry it would take focus · open it from the screen" },
  "chart_view.volume_pane": { values: ["SHOWN"], why: "this chart has no volume pane · a bar's volume reads in the Bar inspector" },
  "display.theme": { values: ["SYSTEM", "LIGHT", "DARK"], why: "the Portal Display menu sets the theme for every module" },
  "display.density": { values: ["COMFORTABLE", "COMPACT"], why: "the Portal Display menu sets density · this module has one layout" },
  "display.time_zone": { values: ["LOCAL"], why: "research times stay UTC · never shifted for display" },
} as const satisfies Record<string, { values: readonly string[]; why: string }>;

export type NotHonouredField = keyof typeof NOT_HONOURED;

/** Why this value of the field cannot be honoured, or null when it can (or nothing is chosen). */
export function notHonoured(field: NotHonouredField, value: string | null): string | null {
  const row: { values: readonly string[]; why: string } = NOT_HONOURED[field];
  return value !== null && row.values.includes(value) ? row.why : null;
}

/** The same table as lines (named in the dialog). */
export const NOT_APPLIED_FIELDS = Object.entries(NOT_HONOURED).map(([field, row]) => `${field} ${row.values.join(" / ")} (${row.why})`);
