/**
 * A3-W2C F48 (A3 §12.2): the Hub's focus key for the metric a finding cites.
 *
 * A finding opened from AI Native carries its evidence locator
 * `<run>@<revision>#<lane>/<registry>/<metric>` in the entry's `return_context`
 * (A3-G). The Hub reads it as a key of this run: the HISTORICAL lane's
 * `metrics` and `oos_performance` registries are the Summary tiles, keyed by the
 * metric's registry key. The tile it names is scrolled to, focused once and
 * marked (`data-cited-focus`) when it is on screen; the line above the Hub says
 * whether it was placed. Anything else is the fixed fallback: the Hub opens at
 * the run's head, with the reason (no locator, another run, a lane or registry
 * the Summary does not draw, a metric this run's Hub does not draw on screen).
 *
 * What it never does: move the cursor, read anything, put the locator in the
 * address, or mark a tile of another registry with the same key.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { citedEvidenceOf, type CitedEvidence } from "../features/ai-native/state/returnContext";

export type CitedRegistry = "metrics" | "oos_performance";

/** The Summary tile a locator names, or why the Hub opens at the run's head instead. */
export type CitedMetricTarget =
  | { kind: "TILE"; registry: CitedRegistry; metric: string }
  | { kind: "OTHER_RUN" }
  | { kind: "NOT_ON_SUMMARY" };

export function citedMetricTarget(cited: CitedEvidence, runId: string): CitedMetricTarget {
  if (cited.run_id !== runId) return { kind: "OTHER_RUN" };
  if (cited.lane !== "HISTORICAL" || (cited.registry !== "metrics" && cited.registry !== "oos_performance")) return { kind: "NOT_ON_SUMMARY" };
  return { kind: "TILE", registry: cited.registry, metric: cited.metric };
}

interface CitedMetricState {
  target: { registry: CitedRegistry; metric: string } | null;
  /** The target tile reported itself on screen. */
  placed: boolean;
  onPlaced: () => void;
  /** True once the target tile took focus; it is not taken again on a remount. */
  focused: { current: boolean };
}

const CitedMetricContext = createContext<CitedMetricState | null>(null);

/** Wraps one run's Hub (keyed with it): reads the entry's locator and holds whether its tile was placed. */
export function CitedMetricScope({ runId, children }: { runId: string; children: ReactNode }) {
  const cited = citedEvidenceOf(useLocation().state);
  const found = cited !== null ? citedMetricTarget(cited, runId) : null;
  const registry = found?.kind === "TILE" ? found.registry : null;
  const metric = found?.kind === "TILE" ? found.metric : null;
  const [placed, setPlaced] = useState(false);
  const onPlaced = useCallback(() => setPlaced(true), []);
  const focused = useRef(false);
  const value = useMemo(() => ({ target: registry !== null && metric !== null ? { registry, metric } : null, placed, onPlaced, focused }), [registry, metric, placed, onPlaced]);
  return <CitedMetricContext.Provider value={value}>{children}</CitedMetricContext.Provider>;
}

/** Whether the cited tile is on screen (false outside a scope). */
export function useCitedPlaced(): boolean {
  return useContext(CitedMetricContext)?.placed ?? false;
}

/** A tile hidden with its window body (another window chosen) is not on screen. */
function onScreen(element: HTMLElement): boolean {
  const body = element.closest<HTMLElement>("[data-window-body]");
  return !(body && body.style.display === "none");
}

/**
 * For one Summary tile: a ref and the attributes that make it the cited one (spread after the tile's own style, they
 * replace it with `base` plus the focus ring). Only the tile of the same registry and key matches; it reports itself
 * placed when it mounts on screen and takes focus once (scrolled into view).
 */
export function useCitedTile(registry: CitedRegistry, metric: string, base: CSSProperties): { ref: (element: HTMLDivElement | null) => void; attrs: Record<string, unknown> } {
  const state = useContext(CitedMetricContext);
  const match = state !== null && state.target !== null && state.target.registry === registry && state.target.metric === metric;
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const onPlaced = state?.onPlaced;
  const focused = state?.focused;
  useEffect(() => {
    if (!match || element === null || !onPlaced || !focused || !onScreen(element)) return;
    onPlaced();
    if (focused.current) return;
    focused.current = true;
    if (typeof element.scrollIntoView === "function") element.scrollIntoView({ block: "center" });
    element.focus({ preventScroll: true });
  }, [match, element, onPlaced, focused]);
  const ref = useCallback((next: HTMLDivElement | null) => setElement(next), []);
  return match
    ? { ref, attrs: { "data-cited-focus": "true", tabIndex: -1, style: { ...base, borderColor: "var(--accent)", boxShadow: "var(--focus-ring)" } } }
    : { ref, attrs: {} };
}
