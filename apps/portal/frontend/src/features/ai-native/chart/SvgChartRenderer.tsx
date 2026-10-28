/**
 * AI Native Loop — SVG renderer behind `ChartAdapter` (S4-A3; Q-03 / DX-130:
 * no chart library, grown from the S3 `MarketPane`, jsdom-testable, tokens only).
 *
 * Draws a `ChartScene` as stacked panes on one UTC slot axis: candles on the
 * market pane (S3 geometry from `geometry.ts`), the target preview as a step
 * line whose WARMUP points and gaps are absences (never drawn at 0), gaps as
 * hatched bands across every pane, warmup as a labelled band, the selection
 * band, and one crosshair per pane from the single shared cursor. Baseline
 * and candidate differ by stroke (dotted / dashed / solid) and by the legend
 * words, never by colour alone. `RUNNING_LAST_GOOD` keeps drawing the old
 * layer with a `running` badge; `STALE` prints its badge text; `NOT_COMPUTED`
 * appears as a legend row with its reason.
 *
 * Interaction: hover moves the cursor (`onCursor`); press on one market bar
 * and release on another emits a brush `[start, end)` UTC range with the
 * snapshot ref (`onBrush`), a press and release on the same bar sets the
 * cursor. Keyboard (no tab-order attribute): native buttons `previous bar`, `next bar`,
 * `clear cursor`, `range from this bar`, `range to this bar`; legend actions
 * are buttons. The plot is `role="img"` with a text alternative naming panes,
 * layers and the cursor bar; the inspector prints values verbatim.
 *
 * What this file never does: compute, round or format a value; animate;
 * mutate the scene (every change goes through the handlers); render markup or
 * script from a scene field.
 */

import { useEffect, useId, useRef, useState } from "react";
import { rangeStartIndex, useOptionalPreferences } from "../state/preferences"; // S12-P4B (QF-BE-12): chart_view preferences

import { FIXTURE_BADGE } from "../state/writeIndicator";
import type { ChartAdapter, ChartGap, ChartHandlers, ChartLayer, ChartPane, ChartScene } from "./chartScene";
import { candle, gapWidth, linePath, placement, rangeBand, SLOT, slotAxis, stepPath, valueRuns, valueScale, type SlotAxis } from "./geometry";
import { Legend } from "./Legend";
import { brushRange, GAP_TEXT, inspectAt, MARKET_PANE_ID, PREVIEW_LABEL, sceneAxis, sceneInterval, sceneText, WARMUP_TEXT } from "./scene";
import "./chart.css";
import { fitPaneHeights } from "./fit"; // S4-A1 F-05a
import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S9-F12

function allGaps(layers: readonly ChartLayer[]): ChartGap[] {
  const seen = new Map<number, ChartGap>();
  for (const layer of layers) for (const gap of layer.gaps) if (!seen.has(gap.start_inclusive_utc_ms)) seen.set(gap.start_inclusive_utc_ms, gap);
  return [...seen.values()];
}

/** Anchors of every drawn row, for the slot domain. */
function domain(layers: readonly ChartLayer[]): { first: number; last: number } | null {
  let first = Infinity;
  let last = -Infinity;
  for (const layer of layers) {
    for (const row of [...(layer.bars ?? []), ...(layer.points ?? [])]) {
      first = Math.min(first, row.anchor_utc_ms);
      last = Math.max(last, row.anchor_utc_ms);
    }
  }
  return Number.isFinite(first) ? { first, last } : null;
}

/** Contiguous WARMUP stretches of a point layer (drawn as a labelled band, never as a value). */
function warmupBands(layer: ChartLayer, interval: number): { start: number; end: number }[] {
  const bands: { start: number; end: number }[] = [];
  for (const point of layer.points ?? []) {
    if (point.state !== "WARMUP") continue;
    const last = bands[bands.length - 1];
    if (last && point.anchor_utc_ms === last.end) last.end = point.anchor_utc_ms + interval;
    else bands.push({ start: point.anchor_utc_ms, end: point.anchor_utc_ms + interval });
  }
  return bands;
}

interface Extremes {
  low: number;
  high: number;
  lowText: string;
  highText: string;
}

function widen(best: Extremes | null, low: number | null, lowText: string, high: number | null, highText: string): Extremes | null {
  if (low === null || high === null) return best;
  if (best === null) return { low, high, lowText, highText };
  return {
    low: low < best.low ? low : best.low,
    lowText: low < best.low ? lowText : best.lowText,
    high: high > best.high ? high : best.high,
    highText: high > best.high ? highText : best.highText,
  };
}

/** Extremes of the pane's drawn values (placement), with the texts the source printed for them. */
function paneExtremes(layers: readonly ChartLayer[]): Extremes | null {
  let best: Extremes | null = null;
  for (const layer of layers) {
    for (const bar of layer.bars ?? []) best = widen(best, placement(bar.low), bar.low, placement(bar.high), bar.high);
    for (const point of layer.points ?? []) {
      if (point.value !== null) best = widen(best, placement(point.value), point.value, placement(point.value), point.value);
    }
  }
  return best;
}

// S12-P4A (QF-SH-27, A2 §9.9): display-only view controls — a visible window of the slot axis (zoom / pan / Go to date)
// and the market pane's scale (price / % / log). Nothing is recomputed: bars are re-placed, printed values stay verbatim.
export type ScaleMode = "PRICE" | "PERCENT" | "LOG";
/** The smallest window a zoom keeps (bars). */
export const MIN_VIEW_BARS = 8;
export const LOG_NEEDS_POSITIVE = "log scale needs every drawn value above 0 · price scale kept";

/** The first drawn close of the market pane (the % base) — the source's own value. */
function firstClose(layers: readonly ChartLayer[]): number | null {
  for (const layer of layers) for (const bar of layer.bars ?? []) return placement(bar.close);
  return null;
}

/** A monotonic placement transform for the market pane, or null for the price scale (or when the mode cannot apply). */
export function scaleTransform(mode: ScaleMode, layers: readonly ChartLayer[]): ((value: number) => number) | null {
  if (mode === "PRICE") return null;
  if (mode === "PERCENT") {
    const base = firstClose(layers);
    return base !== null && base > 0 ? (value: number) => (value / base - 1) * 100 : null;
  }
  return logApplies(layers) ? (value: number) => Math.log(value) : null;
}

/** Log placement applies only when every drawn low is above 0. */
export function logApplies(layers: readonly ChartLayer[]): boolean {
  const extremes = paneExtremes(layers);
  return extremes !== null && extremes.low > 0;
}

/** The layers cut to the visible window (rows outside it are not drawn; nothing else changes). */
function windowed(layers: readonly ChartLayer[], first: number, last: number): ChartLayer[] {
  const inside = (row: { anchor_utc_ms: number }) => row.anchor_utc_ms >= first && row.anchor_utc_ms <= last;
  return layers.map((layer) => ({
    ...layer,
    ...(layer.bars ? { bars: layer.bars.filter(inside) } : {}),
    ...(layer.points ? { points: layer.points.filter(inside) } : {}),
    ...(layer.annotations ? { annotations: layer.annotations.filter(inside) } : {}),
  }));
}

/** `YYYY-MM-DD` or `YYYY-MM-DDTHH:MMZ` (UTC) → epoch ms, else null. */
export function parseGoToDate(text: string): number | null {
  const value = text.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})Z?)?$/.exec(value);
  if (!match) return null;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0));
  return Number.isFinite(at) ? at : null;
}

interface PaneProps {
  pane: ChartPane;
  layers: ChartLayer[];
  scene: ChartScene;
  axis: SlotAxis;
  gaps: ChartGap[];
  hatchId: string;
  positions: Map<number, number>;
  anchors: number[];
  draft: { from: number; to: number } | null;
  /** S12-P4A: every axis anchor (global positions); `anchors` holds the visible ones only. */
  allAnchors: number[];
  onEnter: (position: number) => void;
  onDown: (position: number) => void;
  onUp: (position: number) => void;
  /** S4-A1 F-05a: the fitted height of this pane (null = the scene's nominal height). */
  fitHeight: number | null;
  /** S12-P4A (QF-SH-27): the market pane's display scale (placement only; printed values stay verbatim). */
  scale: ScaleMode;
}

function Pane({ pane, layers, scene, axis, gaps, hatchId, positions, anchors, allAnchors, draft, onEnter, onDown, onUp, fitHeight, scale }: PaneProps) {
  const height = fitHeight ?? pane.height_px;
  const visible = layers.filter((layer) => !layer.hidden);
  const extremes = paneExtremes(visible);
  const market = pane.pane_id === MARKET_PANE_ID;
  /* S12-P4A (QF-SH-27): % and log re-place the market pane only (a formula / non-price pane keeps its own scale). */
  const transform = market ? scaleTransform(scale, visible) : null;
  const y = extremes
    ? transform
      ? (() => {
          const base = valueScale(transform(extremes.low), transform(extremes.high), height);
          return (value: number) => base(transform(value));
        })()
      : valueScale(extremes.low, extremes.high, height)
    : null;
  const cursorAnchor = scene.cursor.index === null ? null : (allAnchors[scene.cursor.index] ?? null);
  const previews = layers.filter((layer) => layer.kind === "TARGET_PREVIEW");
  const running = layers.find((layer) => layer.display_status === "RUNNING_LAST_GOOD");
  const stale = layers.find((layer) => layer.display_status === "STALE");
  const selection = scene.selection ? rangeBand(scene.selection, axis) : null;
  const draftBand =
    draft && allAnchors[draft.from] !== undefined && allAnchors[draft.to] !== undefined
      ? rangeBand({ start_inclusive_utc_ms: allAnchors[Math.min(draft.from, draft.to)], end_exclusive_utc_ms: allAnchors[Math.max(draft.from, draft.to)] + axis.interval }, axis)
      : null;
  return (
    <div className="an-cs-pane" data-chart-pane={pane.pane_id}>
      <div className="an-cs-pane-head mono">
        <span className="an-cs-pane-label">{pane.label}</span>
        {previews.length > 0 ? <span className="an-cs-preview-label">{PREVIEW_LABEL}</span> : null}
        {running ? (
          <span className="an-chip teal" data-pane-badge="running" title={running.status_reason ?? undefined}>
            running
          </span>
        ) : null}
        {stale ? (
          <span className="an-chip gold" data-pane-badge="stale">
            stale · {stale.status_reason ?? "no reason published"}
          </span>
        ) : null}
        {extremes ? (
          <span className="an-cs-extremes">
            high {extremes.highText} · low {extremes.lowText}
          </span>
        ) : (
          <span className="an-absent">nothing drawn in this pane</span>
        )}
      </div>
      <svg className={`an-cs-svg ${market ? "market" : ""}`.trim()} viewBox={`0 0 ${axis.width} ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden="true">
        {gaps.map((gap) => (
          <rect key={`gap-${gap.start_inclusive_utc_ms}`} className="an-cs-gap" x={axis.x(gap.start_inclusive_utc_ms)} y={0} width={gapWidth(gap, axis.interval)} height={height} fill={`url(#${hatchId})`} data-gap={gap.start_inclusive_utc_ms}>
            <title>{`gap · ${gap.missing_bars} missing bars · ${GAP_TEXT} · never filled`}</title>
          </rect>
        ))}
        {visible.flatMap((layer) =>
          warmupBands(layer, axis.interval).map((band) => (
            <rect key={`warm-${layer.layer_id}-${band.start}`} className="an-cs-warmup" x={axis.x(band.start)} y={0} width={Math.max(SLOT, ((band.end - band.start) / axis.interval) * SLOT)} height={height} data-warmup={layer.layer_id}>
              <title>{WARMUP_TEXT}</title>
            </rect>
          )),
        )}
        {selection ? <rect className="an-market-range" x={selection.x} y={0} width={selection.width} height={height} data-chart-selection /> : null}
        {draftBand ? <rect className="an-cs-brush" x={draftBand.x} y={0} width={draftBand.width} height={height} data-brush-draft /> : null}
        {y
          ? visible.map((layer) => {
              if (layer.bars) {
                return (
                  <g key={layer.layer_id} data-layer={layer.layer_id}>
                    {layer.bars.map((bar) => {
                      const left = axis.x(bar.anchor_utc_ms);
                      const shape = candle(bar, left, y);
                      return (
                        <g key={bar.anchor_utc_ms} className={`an-candle ${shape.up ? "up" : "down"}`} data-candle={bar.index}>
                          <line className="wick" x1={shape.wickX} x2={shape.wickX} y1={shape.wickTop} y2={shape.wickBottom} />
                          <rect className="body" x={left + 1} y={shape.top} width={SLOT - 2} height={shape.body} />
                        </g>
                      );
                    })}
                  </g>
                );
              }
              if (layer.points) {
                const runs = valueRuns(layer.points, layer.resolution.interval_ms || axis.interval, layer.resolution.sampled ? { gaps: layer.gaps } : null);
                const path = layer.kind === "TARGET_PREVIEW" ? stepPath : linePath;
                return (
                  <g key={layer.layer_id} data-layer={layer.layer_id} data-stroke={layer.stroke} data-role={layer.role}>
                    {runs.map((run, at) => (
                      <path key={at} className={`an-cs-line an-cs-stroke-${layer.stroke.toLowerCase()} ${layer.display_status === "STALE" || layer.display_status === "RUNNING_LAST_GOOD" ? "held" : ""}`.trim()} d={path(run, axis.x, y)} data-run={at} />
                    ))}
                  </g>
                );
              }
              if (layer.annotations) {
                return (
                  <g key={layer.layer_id} data-layer={layer.layer_id}>
                    {layer.annotations.map((note) => (
                      <line key={note.annotation_id} className="an-cs-annotation" x1={axis.x(note.anchor_utc_ms) + SLOT / 2} x2={axis.x(note.anchor_utc_ms) + SLOT / 2} y1={0} y2={height}>
                        <title>{note.text}</title>
                      </line>
                    ))}
                  </g>
                );
              }
              return null;
            })
          : null}
        {cursorAnchor !== null ? <line className="an-cs-crosshair" x1={axis.x(cursorAnchor) + SLOT / 2} x2={axis.x(cursorAnchor) + SLOT / 2} y1={0} y2={height} data-crosshair={pane.pane_id} /> : null}
        {anchors.map((anchor) => {
          const position = positions.get(anchor) as number;
          return (
            <rect
              key={anchor}
              className="an-cs-hit"
              x={axis.x(anchor)}
              y={0}
              width={SLOT}
              height={height}
              data-hit={position}
              onMouseEnter={() => onEnter(position)}
              onMouseDown={market ? () => onDown(position) : undefined}
              onMouseUp={market ? () => onUp(position) : () => onEnter(position)}
            />
          );
        })}
      </svg>
    </div>
  );
}

export function SvgChartRenderer({ scene, handlers }: { scene: ChartScene; handlers: ChartHandlers }) {
  const hatchId = `an-cs-hatch-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [pressed, setPressed] = useState<number | null>(null);
  const [keyAnchor, setKeyAnchor] = useState<number | null>(null);
  // S12-P4A (QF-SH-27): the visible window (indices into the axis; null = all bars) and the market pane's display scale.
  const [view, setView] = useState<{ from: number; to: number } | null>(null);
  const [scale, setScale] = useState<ScaleMode>("PRICE");
  const [goTo, setGoTo] = useState("");
  const [goToNote, setGoToNote] = useState<string | null>(null);
  // S12-P4B (QF-BE-12, DX-P4B-05): the reader's chart_view preference sets the initial window and market scale once per mount;
  // any click on the view bar is the reader's own choice from then on. Display only: nothing is read, pinned or recomputed.
  const chartView = useOptionalPreferences()?.preferences?.values.chart_view ?? null;
  const touched = useRef(false);
  const [preferenceNote, setPreferenceNote] = useState<string | null>(null);
  const userView = (next: { from: number; to: number } | null) => {
    touched.current = true;
    setView(next);
  };
  const userScale = (next: ScaleMode) => {
    touched.current = true;
    setScale(next);
  };
  // S4-A1 F-05a: the plot region's measured height; the panes fit it (fixed 240 / 110 clipped at 1280 / 1440, PV8).
  const plotRef = useRef<HTMLDivElement | null>(null);
  const [plotPx, setPlotPx] = useState<number | null>(null);
  const [chromePx, setChromePx] = useState<number | null>(null);
  useEffect(() => {
    const element = plotRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      /* S11-F2: a pane head that re-wraps reports here too; only the plot's own entry sets the plot height. */
      const own = entries.find((entry) => entry.target === element || entry.target === undefined);
      if (own) {
        const height = Math.floor(own.contentRect.height);
        setPlotPx(height > 0 ? height : null);
      }
      /* S4-A1 F-06: the pane heads as laid out (they wrap at 1280), so the minimums are checked against the real room. */
      const heads = [...element.querySelectorAll<HTMLElement>(".an-cs-pane-head")].reduce((sum, head) => sum + head.offsetHeight, 0);
      setChromePx(heads > 0 ? heads + Math.max(0, element.children.length - 1) * 4 + 4 * element.children.length /* plot gap 4 · head→svg gap 2 + svg border 2 per pane */ : null);
    });
    observer.observe(element);
    /* S11-F2: a head that grows when a preview arrives (more chips, one more wrapped row) re-fits the panes; a stale
       head height let the panes overflow the plot, which then scrolled with no focusable content (axe scrollable-region-focusable). */
    element.querySelectorAll<HTMLElement>(".an-cs-pane-head").forEach((head) => observer.observe(head));
    return () => observer.disconnect();
  }, [scene.scene_revision]);
  // S12-P4B (QF-BE-12): apply chart_view once, when the preference has answered and the reader has not touched the view bar.
  const preferredRange = chartView?.default_range ?? null;
  const preferredScale = chartView?.price_scale ?? null;
  const sceneAnchors = sceneAxis(scene).map((entry) => entry.anchor_utc_ms);
  const lastAnchor = sceneAnchors.length > 0 ? sceneAnchors[sceneAnchors.length - 1] : null;
  const marketLogOk = logApplies(scene.layers.filter((layer) => layer.pane_id === MARKET_PANE_ID && !layer.hidden));
  useEffect(() => {
    if (touched.current || chartView === null) return;
    const notes: string[] = [];
    const start = rangeStartIndex(sceneAnchors, preferredRange);
    if (start !== null) {
      const from = Math.max(0, Math.min(start, sceneAnchors.length - MIN_VIEW_BARS));
      setView({ from, to: sceneAnchors.length - 1 });
      notes.push(`range ${preferredRange}`);
    } else if (preferredRange !== null) {
      setView(null);
      notes.push(`range ${preferredRange} · all bars shown`);
    }
    if (preferredScale === "LOG") {
      setScale(marketLogOk ? "LOG" : "PRICE");
      notes.push(marketLogOk ? "scale log" : `scale log · ${LOG_NEEDS_POSITIVE}`);
    } else if (preferredScale === "LINEAR") {
      setScale("PRICE");
      notes.push("scale price");
    }
    setPreferenceNote(notes.length > 0 ? `from your preferences · ${notes.join(" · ")}` : null);
  }, [chartView, preferredRange, preferredScale, lastAnchor, sceneAnchors.length, marketLogOk]);
  const fit = plotPx === null ? null : fitPaneHeights(scene.panes, plotPx, chromePx);
  // end S4-A1 F-05a
  const axisEntries = sceneAxis(scene);
  const anchors = axisEntries.map((entry) => entry.anchor_utc_ms);
  const positions = new Map(anchors.map((anchor, at) => [anchor, at]));
  const interval = sceneInterval(scene);
  const span = domain(scene.layers);
  const fixture = scene.layers.some((layer) => layer.source_kind === "FIXTURE");
  const cursor = scene.cursor.index;
  const rows = inspectAt(scene, cursor);
  const count = anchors.length;

  const brush = (from: number, to: number) => {
    const range = brushRange(scene, from, to);
    if (range) handlers.onBrush(range);
  };

  const legend = <Legend scene={scene} onLegendAction={handlers.onLegendAction} />;
  if (span === null || interval <= 0) {
    return (
      <div className="an-cs" data-chart-scene data-scene-revision={scene.scene_revision} data-renderer="SVG">
        {legend}
        <div className="an-chart-empty">
          <span className="an-absent">nothing to draw · no bars or points in this scene</span>
        </div>
      </div>
    );
  }
  /* S12-P4A (QF-SH-27): a window past the scene (a new, shorter scene) falls back to all bars. */
  const win = view !== null && view.to < count && view.from >= 0 && view.from < view.to ? view : null;
  const firstShown = win ? anchors[win.from] : span.first;
  const lastShown = win ? anchors[win.to] : span.last;
  const axis = slotAxis(firstShown, lastShown, interval);
  const shownLayers = win ? windowed(scene.layers, firstShown, lastShown) : scene.layers;
  const shownAnchors = win ? anchors.slice(win.from, win.to + 1) : anchors;
  const gaps = allGaps(scene.layers).filter((gap) => gap.start_inclusive_utc_ms <= lastShown);
  const width = win ? win.to - win.from + 1 : count;
  const center = cursor !== null && cursor >= (win?.from ?? 0) && cursor <= (win?.to ?? count - 1) ? cursor : Math.floor(((win?.from ?? 0) + (win?.to ?? count - 1)) / 2);
  const windowAround = (middle: number, size: number) => {
    const span2 = Math.max(MIN_VIEW_BARS, Math.min(count, size));
    if (span2 >= count) return null;
    const from = Math.max(0, Math.min(count - span2, middle - Math.floor(span2 / 2)));
    return { from, to: from + span2 - 1 };
  };
  const pan = (direction: -1 | 1) => {
    if (win === null) return;
    const step = Math.max(1, Math.floor(width / 4));
    const from = Math.max(0, Math.min(count - width, win.from + direction * step));
    userView({ from, to: from + width - 1 });
  };
  const marketLayers = shownLayers.filter((layer) => layer.pane_id === MARKET_PANE_ID && !layer.hidden);
  const logBlocked = !logApplies(marketLayers);
  const goToDate = () => {
    const at = parseGoToDate(goTo);
    if (at === null) {
      setGoToNote("a UTC date · YYYY-MM-DD or YYYY-MM-DDTHH:MMZ");
      return;
    }
    const index = anchors.findIndex((anchor) => anchor >= at);
    if (index < 0) {
      setGoToNote("after the last bar of this scene · nothing moved");
      return;
    }
    setGoToNote(null);
    userView(windowAround(index, width));
    handlers.onCursor(index);
  };
  const draft = pressed !== null && cursor !== null && cursor !== pressed ? { from: pressed, to: cursor } : null;

  return (
    <div className="an-cs" data-chart-scene data-scene-revision={scene.scene_revision} data-renderer="SVG">
      {legend}
      <svg className="an-cs-defs" aria-hidden="true" width={0} height={0}>
        <defs>
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
            <rect className="an-cs-hatch-bg" width={6} height={6} />
            <line className="an-cs-hatch" x1={0} y1={0} x2={0} y2={6} />
          </pattern>
        </defs>
      </svg>
      {/* S12-P4A (QF-SH-27): display-only view bar — zoom, pan, Go to date (UTC) and the market pane's scale; nothing is read or pinned. */}
      <div className="an-cs-viewbar mono" role="group" aria-label="Chart view" data-chart-viewbar>
        <button type="button" className="an-btn quiet mono" disabled={count <= MIN_VIEW_BARS || width <= MIN_VIEW_BARS} title={count <= MIN_VIEW_BARS || width <= MIN_VIEW_BARS ? `at most ${MIN_VIEW_BARS} bars shown · nothing to zoom` : "shows half as many bars around the cursor · display only"} onClick={() => userView(windowAround(center, Math.floor(width / 2)))}>
          zoom in
        </button>
        <button type="button" className="an-btn quiet mono" disabled={win === null} title={win === null ? "all bars shown" : "shows twice as many bars · display only"} onClick={() => userView(windowAround(center, width * 2))}>
          zoom out
        </button>
        <button type="button" className="an-btn quiet mono" disabled={win === null || win.from === 0} title={win === null ? "all bars shown" : win.from === 0 ? LOCAL_DISABLED_REASON.firstBar : "moves the window earlier · display only"} onClick={() => pan(-1)}>
          earlier
        </button>
        <button type="button" className="an-btn quiet mono" disabled={win === null || win.to === count - 1} title={win === null ? "all bars shown" : win.to === count - 1 ? LOCAL_DISABLED_REASON.lastBar : "moves the window later · display only"} onClick={() => pan(1)}>
          later
        </button>
        <button type="button" className="an-btn quiet mono" disabled={win === null} title={win === null ? "all bars shown" : "shows every bar again"} onClick={() => userView(null)}>
          all bars
        </button>
        <span className="an-cs-view-shown" data-view-shown>
          {win ? `bars ${win.from + 1}–${win.to + 1} of ${count}` : `all ${count} bars`}
        </span>
        <form
          className="an-cs-goto"
          aria-label="Go to date"
          onSubmit={(event) => {
            event.preventDefault();
            goToDate();
          }}
        >
          <label>
            <span className="an-sr">Go to date (UTC)</span>
            <input type="text" className="mono" value={goTo} placeholder="YYYY-MM-DD" aria-label="Go to date (UTC)" onChange={(event) => setGoTo(event.target.value)} />
          </label>
          <button type="submit" className="an-btn quiet mono">
            Go to date
          </button>
        </form>
        <span className="an-seg" role="group" aria-label="Price scale">
          {(["PRICE", "PERCENT", "LOG"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className="an-btn quiet mono"
              aria-pressed={scale === mode}
              disabled={mode === "LOG" && logBlocked && scale !== "LOG"}
              title={mode === "LOG" && logBlocked ? LOG_NEEDS_POSITIVE : `${mode === "PRICE" ? "price" : mode === "PERCENT" ? "% from the first close shown" : "log"} placement of the market pane · values printed verbatim`}
              onClick={() => userScale(mode)}
            >
              {mode === "PRICE" ? "price" : mode === "PERCENT" ? "%" : "log"}
            </button>
          ))}
        </span>
        {preferenceNote ? (
          <span className="mono an-note" data-chart-preference>
            {preferenceNote}
          </span>
        ) : null}
        {goToNote ? (
          <span className="an-reason mono" role="status" data-goto-note>
            Go to date · {goToNote}
          </span>
        ) : null}
      </div>
      <div
        className="an-cs-plot"
        role="img"
        aria-label={sceneText(scene)}
        data-chart-plot
        data-chart-fit={fit === null ? "nominal" : fit.scroll ? "scroll" : "fit"}
        ref={plotRef}
        onMouseLeave={() => setPressed(null)}
      >
        {scene.panes.map((pane) => (
          <Pane
            key={pane.pane_id}
            pane={pane}
            layers={shownLayers.filter((layer) => layer.pane_id === pane.pane_id)}
            scene={scene}
            axis={axis}
            gaps={gaps}
            hatchId={hatchId}
            positions={positions}
            anchors={shownAnchors}
            allAnchors={anchors}
            draft={draft}
            fitHeight={fit?.heights[pane.pane_id] ?? null}
            scale={scale}
            onEnter={(position) => handlers.onCursor(position)}
            onDown={(position) => setPressed(position)}
            onUp={(position) => {
              if (pressed !== null && pressed !== position) brush(pressed, position);
              else handlers.onCursor(position);
              setPressed(null);
            }}
          />
        ))}
      </div>
      <div className="an-cs-inspector mono" data-chart-inspector>
        <span className="an-cs-inspector-title">Bar inspector</span>
        <span className="an-cs-inspector-keys">
          <button type="button" className="an-btn quiet mono" disabled={count === 0 || cursor === 0} title={count === 0 ? LOCAL_DISABLED_REASON.noBars : cursor === 0 ? LOCAL_DISABLED_REASON.firstBar : undefined} onClick={() => handlers.onCursor(cursor === null ? count - 1 : cursor - 1)}>
            previous bar
          </button>
          <button type="button" className="an-btn quiet mono" disabled={count === 0 || cursor === count - 1} title={count === 0 ? LOCAL_DISABLED_REASON.noBars : cursor === count - 1 ? LOCAL_DISABLED_REASON.lastBar : undefined} onClick={() => handlers.onCursor(cursor === null ? 0 : cursor + 1)}>
            next bar
          </button>
          <button
            type="button"
            className="an-btn quiet mono"
            disabled={cursor === null}
            title={cursor === null ? LOCAL_DISABLED_REASON.noCursor : undefined}
            onClick={() => {
              setKeyAnchor(null);
              handlers.onCursor(null);
            }}
          >
            clear cursor
          </button>
          <button type="button" className="an-btn quiet mono" disabled={cursor === null} aria-pressed={keyAnchor !== null && keyAnchor === cursor} title="marks the cursor bar as the first bar of a range" onClick={() => setKeyAnchor(cursor)}>
            range from this bar
          </button>
          <button
            type="button"
            className="an-btn quiet mono"
            disabled={cursor === null || keyAnchor === null}
            title={keyAnchor === null ? "mark the first bar with range from this bar" : "closes the range at the cursor bar · [start, end) UTC with the snapshot ref"}
            onClick={() => {
              if (cursor === null || keyAnchor === null) return;
              brush(keyAnchor, cursor);
              setKeyAnchor(null);
            }}
          >
            range to this bar
          </button>
        </span>
        {rows.length === 0 ? (
          <span className="an-absent" data-inspector-empty>
            no bar under the cursor · hover a bar or use previous bar / next bar
          </span>
        ) : (
          <dl className="an-cs-inspector-rows">
            {rows.map((row) => (
              <div key={`${row.layer_id ?? "axis"}-${row.key}`} className="an-cs-inspector-row" data-inspector-row={row.layer_id ?? "bar"}>
                <dt>{row.key}</dt>
                <dd className={row.absent ? "an-absent" : undefined}>{row.text}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {fixture ? (
        <div className="an-cs-footer mono">
          <span className="an-chip grey" data-fixture-badge>
            {FIXTURE_BADGE}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** The SVG renderer as a `ChartAdapter` (Q-03): screens 02/03 render through this, never the component directly. */
export const svgChartAdapter: ChartAdapter = {
  renderer: "SVG",
  render: (scene, handlers) => <SvgChartRenderer scene={scene} handlers={handlers} />,
};
