/**
 * AI Native Loop — ViewStateStore (01_IA §19.1, §19.2).
 *
 * Focus chat, the selected agent / dock / left tab, and pane widths. These are
 * reader preferences: they live in `localStorage` under the actor, survive a
 * reload, and have no effect on compute, context or permission.
 *
 * What this store never holds: a pin, a mode, a draft revision, a selected
 * run, or anything a request is authorised by. Storage can be edited by the
 * reader and can be absent (private window, blocked site data), so every read
 * and write is guarded and the screen renders the same without it.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type AgentTab = "conversation" | "activity" | "context";
/** `results` is 05's `QuantBT Results`; a screen draws only the dock tabs it has (the shell falls back to its first). */
export type DockTab = "results" | "source" | "inputs" | "problems" | "plots" | "console";
export type LeftTab = "layers" | "tools";

export interface ViewState {
  agentTab: AgentTab;
  dockTab: DockTab;
  leftTab: LeftTab;
  /** Focus chat (`Expand`): the conversation over the main column. */
  focusChat: boolean;
  /** Pane widths in px; spec 01 §8 defaults. */
  layersWidth: number;
  agentWidth: number;
  dockHeight: number;
}

export const DEFAULT_VIEW: ViewState = {
  agentTab: "conversation",
  dockTab: "source",
  leftTab: "layers",
  focusChat: false,
  layersWidth: 232,
  agentWidth: 380,
  dockHeight: 300,
};

const AGENT_TABS: readonly AgentTab[] = ["conversation", "activity", "context"];
const DOCK_TABS: readonly DockTab[] = ["results", "source", "inputs", "problems", "plots", "console"];
const LEFT_TABS: readonly LeftTab[] = ["layers", "tools"];

export function viewStorageKey(actor: string): string {
  return `ai-native:view:${actor}`;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Reads a stored preference, keeping only values this version recognises. */
export function readViewState(actor: string): ViewState {
  let raw: unknown = null;
  try {
    const text = window.localStorage.getItem(viewStorageKey(actor));
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  if (raw === null || typeof raw !== "object") return DEFAULT_VIEW;
  const value = raw as Record<string, unknown>;
  return {
    agentTab: AGENT_TABS.includes(value.agentTab as AgentTab) ? (value.agentTab as AgentTab) : DEFAULT_VIEW.agentTab,
    dockTab: DOCK_TABS.includes(value.dockTab as DockTab) ? (value.dockTab as DockTab) : DEFAULT_VIEW.dockTab,
    leftTab: LEFT_TABS.includes(value.leftTab as LeftTab) ? (value.leftTab as LeftTab) : DEFAULT_VIEW.leftTab,
    /* Focus is a moment, not a preference: a reload opens the layout. */
    focusChat: false,
    layersWidth: clamp(value.layersWidth, 180, 360, DEFAULT_VIEW.layersWidth),
    agentWidth: clamp(value.agentWidth, 320, 560, DEFAULT_VIEW.agentWidth),
    dockHeight: clamp(value.dockHeight, 160, 480, DEFAULT_VIEW.dockHeight),
  };
}

function writeViewState(actor: string, view: ViewState): void {
  try {
    const { focusChat: _focus, ...kept } = view;
    void _focus;
    window.localStorage.setItem(viewStorageKey(actor), JSON.stringify(kept));
  } catch {
    /* storage unavailable: the preference lasts for this page only */
  }
}

interface ViewStateValue {
  view: ViewState;
  update: (patch: Partial<ViewState>) => void;
}

const ViewStateContext = createContext<ViewStateValue | null>(null);

export function ViewStateProvider({ actor, children }: { actor: string; children: ReactNode }) {
  const [view, setView] = useState<ViewState>(() => readViewState(actor));

  useEffect(() => {
    setView(readViewState(actor));
  }, [actor]);

  const update = useCallback(
    (patch: Partial<ViewState>) => {
      setView((current) => {
        const next = { ...current, ...patch };
        writeViewState(actor, next);
        return next;
      });
    },
    [actor],
  );

  const value = useMemo(() => ({ view, update }), [view, update]);
  return <ViewStateContext.Provider value={value}>{children}</ViewStateContext.Provider>;
}

export function useViewState(): ViewStateValue {
  const value = useContext(ViewStateContext);
  if (!value) throw new Error("useViewState must be used inside ViewStateProvider");
  return value;
}
