/**
 * AI Native Loop — ChartScene and ChartAdapter (FROZEN, S4-A3; guide §18.1–§18.4,
 * spec 02 §8.1 / §8.4 "Chart shell", spec 03 §8.1, DX-117, DX-121, DX-130, Q-03).
 *
 * The one chart model screens 02 and 03 hand to a renderer. A renderer sits
 * behind `ChartAdapter` (SVG today; another library later behind the same
 * interface); a screen never talks to a renderer directly.
 *
 * What this file never does: it never computes a value, never formats a
 * number, never carries executable payload (no function, script or markup in
 * a scene: the scene is built only from typed reads in `scene.ts`), never
 * labels a target as a fill or a position, and never lets a presentation
 * change (stroke, pane, hide, remove) touch `input_digest` (02-A20): such a
 * change bumps `scene_revision` only.
 *
 * Time: every bar and point keeps its canonical time (`canonical_utc_ms`, the
 * moment the value is known — bar close for a `BAR_CLOSE` target) apart from
 * its render anchor (`anchor_utc_ms`, the UTC slot it is drawn in). Zoom,
 * downsampling and coarse slots never rewrite either; a sampled layer says so
 * in `resolution.sampled`.
 *
 * Cursor: `cursor.index` is a position in the scene axis — the bars of the
 * first MARKET_BARS layer, else the union of point anchors (`sceneAxis` in
 * `scene.ts`). One cursor drives every pane (linked crosshair) and the
 * inspector. Cursor moves are view state and do not bump `scene_revision`.
 */

import type { ReactNode } from "react";

import type { AiNativeRefusal } from "../api/aiNativeRefusal"; // S12-P10
import type { ActionState } from "../shell/ActionButton"; // S12-P10

export type ChartPaneUnit = "price" | "ratio" | "notional";
export type ChartLayerKind = "MARKET_BARS" | "TARGET_PREVIEW" | "STUDY_SERIES" | "ANNOTATION";
export type ChartDisplayStatus = "CURRENT" | "RUNNING_LAST_GOOD" | "STALE" | "FAILED" | "NOT_COMPUTED";
export type ChartAuthor = "USER" | "AGENT" | "SYSTEM";
/** With `stroke`, what makes baseline and candidate distinguishable without colour (spec 03 §8.1). */
export type ChartRole = "BASELINE" | "CANDIDATE" | "MARKET";
export type ChartStroke = "SOLID" | "DASHED" | "DOTTED";
export type ChartSourceKind = "VENUE" | "DATASET" | "FIXTURE";

export interface ChartPane {
  pane_id: string;
  unit: ChartPaneUnit;
  label: string;
  height_px: number;
}

/** §18.1 temporal alignment: when a value is stamped, and how it lines up with the market bars. */
export interface ChartAlignment {
  timestamp_rule: "BAR_OPEN" | "BAR_CLOSE";
  rule: "REFERENCE" | "SAME_BAR";
}

/** §18.1 resolution/sampling: the source interval, and whether the display keeps only some of its rows. */
export interface ChartResolution {
  interval_ms: number;
  sampled: boolean;
}

export interface ChartGap {
  start_inclusive_utc_ms: number;
  end_exclusive_utc_ms: number;
  missing_bars: number;
}

/** One bar, values as the source published them (decimal strings, printed verbatim). */
export interface ChartBar {
  /** Position of the bar in its source page (kept through downsampling). */
  index: number;
  anchor_utc_ms: number;
  canonical_utc_ms: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

/** One series point. `WARMUP` carries `value: null` and is drawn as absence, never at 0 (G:1305, DX-121). */
export interface ChartPoint {
  /** The point's own index as the read model sent it. */
  index: number;
  anchor_utc_ms: number;
  canonical_utc_ms: number;
  value: string | null;
  state: "VALUE" | "WARMUP";
  history_spans_gap: boolean;
}

/** A typed annotation (§18.3 drawings): geometry/time only, never entry or exit logic. */
export interface ChartAnnotation {
  annotation_id: string;
  anchor_utc_ms: number;
  canonical_utc_ms: number;
  text: string;
  created_at_utc_ms: number;
  known_at_utc_ms: number;
}

export interface ChartLayer {
  layer_id: string;
  kind: ChartLayerKind;
  pane_id: string;
  /** dr_ / pp_ / pv_ / an_ / mkt_ ref the values come from. */
  source_ref: string;
  /** The data binding (mkt_) the values were computed on. */
  data_binding_ref: string;
  /** Verbatim digests of the inputs; null = not published. Presentation never changes it. */
  input_digest: string | null;
  unit: ChartPaneUnit;
  alignment: ChartAlignment;
  resolution: ChartResolution;
  display_status: ChartDisplayStatus;
  author: ChartAuthor;
  role: ChartRole;
  stroke: ChartStroke;
  bars: ChartBar[] | null;
  points: ChartPoint[] | null;
  annotations: ChartAnnotation[] | null;
  /* --- read-model facts the legend and badges print (additive to the brief list) --- */
  /** Layer name as bound (target: `signal_notional — target preview`). */
  label: string;
  /** Receipt chip text composed from the read model (e.g. `<pv> · <dr> · current`). */
  receipt_chip: string | null;
  /** Why the layer is STALE / FAILED / NOT_COMPUTED, or what RUNNING_LAST_GOOD waits for. */
  status_reason: string | null;
  /** Gaps carried from the binding, never filled. */
  gaps: ChartGap[];
  source_kind: ChartSourceKind | null;
  /** Snapshot ref of the data binding (brush ranges cite it). */
  snapshot_ref: string | null;
  /** Presentation only. */
  hidden: boolean;
}

/** A stable range `[start inclusive, end exclusive)` in UTC plus the snapshot it was picked on (§18.3 select). */
export interface ChartSelection {
  start_inclusive_utc_ms: number;
  end_exclusive_utc_ms: number;
  snapshot_ref: string;
}

export interface ChartScene {
  /** Local counter: bumps on every data or presentation change, never on a cursor move. */
  scene_revision: number;
  panes: ChartPane[];
  layers: ChartLayer[];
  cursor: { index: number | null };
  selection: ChartSelection | null;
}

/** Allowlisted presentation patches (§18.3 "Change color/pane": scene revision only). */
export type ChartPresentationPatch =
  | { op: "SET_STROKE"; layer_id: string; stroke: ChartStroke }
  | { op: "MOVE_TO_PANE"; layer_id: string; pane_id: string }
  | { op: "SET_HIDDEN"; layer_id: string; hidden: boolean }
  | { op: "REMOVE_LAYER"; layer_id: string };

/** Legend buttons (spec 02 §8.4 `hide` `inputs` `remove from chart`; `show` undoes `hide`). */
export type ChartLegendAction = "hide" | "show" | "inputs" | "remove";

// S12-P10 (A2 §9.9, QF-SH-27): the view bar's timeframe control. Another timeframe is another market binding, so a
// switch is the screen's own writes (resolve, then the MARKET pin through context.update); the renderer shows the
// server's timeframe, the gate, the pending state and the refusal verbatim — never the choice as if it were applied.
export type ChartTimeframe =
  | {
      kind: "SWITCH";
      /** The timeframe of the binding the chart draws (server truth). */
      current: string;
      options: readonly string[];
      /** The gate of the write (the session's context.update affordance, or open before a session). */
      state: ActionState;
      pending: boolean;
      /** The refusal of the last switch, printed verbatim (code, words, server detail, request id). */
      refusal: Pick<AiNativeRefusal, "code" | "message" | "detail" | "requestId"> | null;
      onSwitch(timeframe: string): void;
    }
  | { kind: "ABSENT"; current: string | null; reason: string };

export interface ChartHandlers {
  onCursor(index: number | null): void;
  onBrush(range: ChartSelection): void;
  onLegendAction(layer_id: string, action: ChartLegendAction): void;
  /** S12-P10: absent → the typed absence `TIMEFRAME_SET_ON_02` (the screen offers no switch). */
  timeframe?: ChartTimeframe;
}

export interface ChartAdapter {
  /** Renderer id, for Details and tests (`SVG`). */
  readonly renderer: string;
  render(scene: ChartScene, handlers: ChartHandlers): ReactNode;
}
