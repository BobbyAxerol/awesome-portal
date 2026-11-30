/**
 * AI Native Loop — ChartScene builders and pure scene operations (S4-A3;
 * guide §18.1–§18.4, DX-117 Plot Binding V1, DX-121 preview points).
 *
 * Inputs are typed reads only: the S3 bars page (`GET market-context/{ref}/bars`),
 * the preview read model (`series[].points_page.points`, DX-121) and the plot
 * binding (one layer per binding entry and series). The preview input is a
 * structural subset of the frozen `AiNativePreview` (S4_COMMON), so the
 * generated type can be passed as is once it lands.
 *
 * What this file never does: compute or round a value, turn a WARMUP or
 * missing point into 0, fill a gap, label a target as a fill or a position,
 * or let a presentation patch touch `input_digest`. Downsampling keeps the
 * original rows (timestamps, flags, indexes) and marks the layer `sampled`.
 */

import type { components } from "@portal/contracts-ai-native-session";
import type { AiNativeBarsPage } from "../api/types";
import { utcText } from "../state/writeIndicator";
import type {
  ChartBar,
  ChartDisplayStatus,
  ChartGap,
  ChartLayer,
  ChartPane,
  ChartPoint,
  ChartPresentationPatch,
  ChartRole,
  ChartScene,
  ChartSelection,
  ChartStroke,
} from "./chartScene";

type AiNativePlotBinding = components["schemas"]["AiNativePlotBinding"];
type AiNativePreview = components["schemas"]["AiNativePreview"]; // S4-A1

/* ------------------------------------------------------------ copy */

export const TARGET_LABEL = "signal_notional — target preview";
export const PREVIEW_LABEL = "Preview — not a QuantBT result";
export const WARMUP_TEXT = "warmup · not evaluated";
export const GAP_TEXT = "no value · gap";
export const ABSENT_TEXT = "not in this layer";
export const HELPER_REASON = "helper plots need a reviewed helper binding (BR-51)";
/** A3 U-R6: a bound helper layer the worker did not compute for this preview (refused call site, failed run, or not run yet). */
export const HELPER_NOT_IN_PREVIEW = "helper layer not computed by this preview";
export const MARKET_PANE_ID = "price";

/* ------------------------------------------------------------ inputs */

/** A DX-121 point as the preview read model sends it. */
export interface PreviewPointInput {
  t_open_utc_ms: number;
  index: number;
  value: string | null;
  state: "VALUE" | "WARMUP";
  /* S4-A1: the generated AiNativePreviewPoint publishes `boolean | null`. */
  history_spans_gap?: boolean | null;
}

/** The fields of the frozen `AiNativePreview` the scene reads (S4-A1: the generated `AiNativePreview` is passed as is; see `asPreviewInput`). */
export interface PreviewInput {
  preview_id: string;
  status: string;
  current: boolean;
  source_digest: string;
  pins_digest: string;
  reused_from_preview_id: string | null;
  spec: {
    target: { kind: string; revision_id?: string; proposal_id?: string; alpha_version_id?: string };
    binding_ref: string;
    plot_binding_digest: string;
  };
  /* A3 U-R6: a HELPER series names its binding layer (`layer_id`). */
  series: { role: string; layer_id?: string; points_page: { points: PreviewPointInput[]; next_cursor: string | null } }[];
  failure: { code: string; message: string } | null;
}

// S4-A1: the generated preview read model is a PreviewInput (compile-time check, no copy, no cast).
export function asPreviewInput(preview: AiNativePreview): PreviewInput {
  return preview;
}

export interface PreviewLayerInput {
  preview: PreviewInput;
  /** `running_preview_id` of the preview list: a newer request still running keeps this one as last good. */
  running_preview_id?: string | null;
  /** Set when the source, data or clock changed since this preview (§18.3): the layer stays, marked STALE. */
  stale_reason?: string | null;
  author?: ChartLayer["author"];
}

/** A helper layer the hi-fi draws (`SMA 12`, `mean_abs_return`): never computed in V1 (D-3, BR-51). */
export interface HelperLayerInput {
  layer_id: string;
  label: string;
  pane: number;
  source_ref: string;
}

export interface BuildSceneInput {
  previous?: ChartScene | null;
  market?: { page: AiNativeBarsPage; snapshot: { ref: string; digest: string | null } } | null;
  previews?: PreviewLayerInput[];
  binding?: AiNativePlotBinding | null;
  helpers?: HelperLayerInput[];
  /** Display cap per layer; beyond it the layer keeps every k-th original row and says `sampled`. */
  max_display_rows?: number;
  /** Bar interval when no market page is given (preview-only scene); the market page wins otherwise. */
  interval_ms?: number;
  /** Layers the reader removed from the chart (presentation): kept out of every rebuild. */
  removed_layer_ids?: readonly string[];
}

/* ------------------------------------------------------------ builders */

/** The market layer from one bars page: values verbatim, gaps carried, sampling flag from the page. */
export function marketLayer(page: AiNativeBarsPage, snapshot: { ref: string; digest: string | null }): ChartLayer {
  const bars: ChartBar[] = page.bars.map((bar, index) => ({
    index,
    anchor_utc_ms: bar.t_open_utc_ms,
    canonical_utc_ms: bar.t_open_utc_ms,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }));
  return {
    layer_id: `market:${page.binding_ref}`,
    kind: "MARKET_BARS",
    pane_id: MARKET_PANE_ID,
    source_ref: page.binding_ref,
    data_binding_ref: page.binding_ref,
    input_digest: snapshot.digest === null ? null : `snapshot ${snapshot.digest}`,
    unit: "price",
    alignment: { timestamp_rule: "BAR_OPEN", rule: "REFERENCE" },
    resolution: { interval_ms: page.interval_ms, sampled: page.sampling !== "NONE" },
    display_status: "CURRENT",
    author: "SYSTEM",
    role: "MARKET",
    stroke: "SOLID",
    bars,
    points: null,
    annotations: null,
    label: `${page.symbol} ${page.timeframe} candles`,
    receipt_chip: null,
    status_reason: page.reason_code,
    gaps: page.gaps.map((gap) => ({ ...gap })),
    source_kind: page.source_kind,
    snapshot_ref: snapshot.ref,
    hidden: false,
  };
}

const STROKES: readonly ChartStroke[] = ["SOLID", "DASHED", "DOTTED"];

function strokeOf(value: string | undefined): ChartStroke | null {
  const upper = (value ?? "").toUpperCase();
  return (STROKES as readonly string[]).includes(upper) ? (upper as ChartStroke) : null;
}

/** A bound label, unless it would call the target a fill or a position (I04): then the fixed target label. */
function targetLabel(label: string | undefined): string {
  if (!label || /\b(fill|fills|filled|position|positions)\b/i.test(label)) return TARGET_LABEL;
  return label;
}

function targetRef(preview: PreviewInput): string {
  const target = preview.spec.target;
  return target.revision_id ?? target.proposal_id ?? target.alpha_version_id ?? preview.preview_id;
}

function previewStatus(input: PreviewLayerInput): { status: ChartDisplayStatus; reason: string | null } {
  const { preview } = input;
  if (input.stale_reason) return { status: "STALE", reason: input.stale_reason };
  if (preview.status === "SUCCEEDED" || preview.status === "PARTIAL") {
    const running = input.running_preview_id ?? null;
    if (running !== null && running !== preview.preview_id) return { status: "RUNNING_LAST_GOOD", reason: `${running} running · last good ${preview.preview_id} kept` };
    return { status: "CURRENT", reason: preview.status === "PARTIAL" ? "preview PARTIAL · output cap" : null };
  }
  if (preview.status === "FAILED" || preview.status === "TIMED_OUT" || preview.status === "CANCELLED") {
    return { status: "FAILED", reason: `preview ${preview.status}${preview.failure ? ` · ${preview.failure.code}` : ""}` };
  }
  return { status: "NOT_COMPUTED", reason: `preview ${preview.preview_id} ${preview.status} · nothing drawn yet` };
}

function receiptChip(input: PreviewLayerInput, status: ChartDisplayStatus): string {
  const { preview } = input;
  const ref = targetRef(preview);
  if (status === "RUNNING_LAST_GOOD") return `${input.running_preview_id} running · showing ${preview.preview_id}`;
  if (preview.reused_from_preview_id) return `${ref} · preview reused`;
  if (preview.spec.target.kind === "PROPOSAL") return `${preview.preview_id} · proposal digest`;
  if (status === "CURRENT") return `${preview.preview_id} · ${ref} · current`;
  return `${preview.preview_id} · ${ref}`;
}

function previewPoints(points: readonly PreviewPointInput[], interval: number): ChartPoint[] {
  return points.map((point) => ({
    index: point.index,
    anchor_utc_ms: point.t_open_utc_ms,
    /* BAR_CLOSE (DX-117): the value is known when the bar closes. */
    canonical_utc_ms: point.t_open_utc_ms + interval,
    value: point.state === "WARMUP" ? null : point.value,
    state: point.state,
    history_spans_gap: point.history_spans_gap === true,
  }));
}

/**
 * Target layers: one per binding entry × preview series. Baseline and candidate
 * always get different strokes (spec 03 §8.1: baseline dotted, candidate dashed
 * unless the binding asks for another candidate stroke).
 */
export function previewLayers(
  inputs: readonly PreviewLayerInput[],
  binding: AiNativePlotBinding | null,
  interval: number,
  gaps: readonly ChartGap[],
  sourceKind: ChartLayer["source_kind"],
  snapshotRef: string | null,
): ChartLayer[] {
  const entries: ReadonlyArray<{ layer_id: string; kind?: string; call_site?: string; pane: number; presentation: { stroke: string; label: string } }> =
    binding?.layers ?? [{ layer_id: "target", pane: 2, presentation: { stroke: "", label: TARGET_LABEL } }];
  const layers: ChartLayer[] = [];
  for (const entry of entries) {
    for (const input of inputs) {
      const { preview } = input;
      const { status, reason } = previewStatus(input);
      if (entry.kind === "HELPER") {
        layers.push(boundHelperLayer(entry, input, status, reason, interval, gaps, sourceKind, snapshotRef));
        continue;
      }
      for (const series of preview.series) {
        if (series.role === "HELPER") continue; // A3 U-R6: drawn by its own binding layer only
        const role: ChartRole = series.role === "BASELINE" ? "BASELINE" : "CANDIDATE";
        const asked = strokeOf(entry.presentation.stroke);
        const candidateStroke: ChartStroke = asked !== null && asked !== "DOTTED" ? asked : "DASHED";
        const stroke: ChartStroke = role === "BASELINE" ? "DOTTED" : candidateStroke;
        const drawn = status !== "NOT_COMPUTED" && !(status === "FAILED" && series.points_page.points.length === 0);
        layers.push({
          layer_id: `target:${entry.layer_id}:${role.toLowerCase()}`,
          kind: "TARGET_PREVIEW",
          pane_id: `pane-${entry.pane}`,
          source_ref: preview.preview_id,
          data_binding_ref: preview.spec.binding_ref,
          input_digest: `source ${preview.source_digest} · pins ${preview.pins_digest} · binding ${preview.spec.plot_binding_digest}`,
          unit: "notional",
          alignment: { timestamp_rule: "BAR_CLOSE", rule: "SAME_BAR" },
          resolution: { interval_ms: interval, sampled: false },
          display_status: status,
          author: input.author ?? "SYSTEM",
          role,
          stroke,
          bars: null,
          points: drawn ? previewPoints(series.points_page.points, interval) : null,
          annotations: null,
          label: targetLabel(entry.presentation.label),
          receipt_chip: receiptChip(input, status),
          status_reason: reason,
          gaps: gaps.map((gap) => ({ ...gap })),
          source_kind: sourceKind,
          snapshot_ref: snapshotRef,
          hidden: false,
        });
      }
    }
  }
  return layers;
}

/**
 * A3 U-R6 (BR-51): a bound HELPER layer, drawn from the preview's HELPER
 * series of the same `layer_id` (the worker's values at bar close, verbatim).
 * No such series → NOT_COMPUTED with the reason; the target status (stale,
 * running last good, failed) applies to it as to the target layer.
 */
function boundHelperLayer(
  entry: { layer_id: string; call_site?: string; pane: number; presentation: { stroke: string; label: string } },
  input: PreviewLayerInput,
  status: ChartDisplayStatus,
  reason: string | null,
  interval: number,
  gaps: readonly ChartGap[],
  sourceKind: ChartLayer["source_kind"],
  snapshotRef: string | null,
): ChartLayer {
  const { preview } = input;
  const series = preview.series.find((item) => item.role === "HELPER" && item.layer_id === entry.layer_id) ?? null;
  const computed = series !== null && status !== "NOT_COMPUTED" && series.points_page.points.length > 0;
  const shown: ChartDisplayStatus = computed ? status : "NOT_COMPUTED";
  return {
    layer_id: `helper:${entry.layer_id}:candidate`,
    kind: "STUDY_SERIES",
    pane_id: entry.pane === 1 ? MARKET_PANE_ID : `pane-${entry.pane}`,
    source_ref: preview.preview_id,
    data_binding_ref: preview.spec.binding_ref,
    input_digest: `source ${preview.source_digest} · pins ${preview.pins_digest} · binding ${preview.spec.plot_binding_digest}`,
    unit: entry.pane === 1 ? "price" : "ratio",
    alignment: { timestamp_rule: "BAR_CLOSE", rule: "SAME_BAR" },
    resolution: { interval_ms: interval, sampled: false },
    display_status: shown,
    author: input.author ?? "SYSTEM",
    role: "CANDIDATE",
    stroke: strokeOf(entry.presentation.stroke) ?? "SOLID",
    bars: null,
    points: computed ? previewPoints(series.points_page.points, interval) : null,
    annotations: null,
    label: `${entry.presentation.label}${entry.call_site ? ` · ${entry.call_site}` : ""}`,
    receipt_chip: computed ? receiptChip(input, status) : null,
    status_reason: computed ? reason : (status === "NOT_COMPUTED" || status === "FAILED" ? reason ?? HELPER_NOT_IN_PREVIEW : HELPER_NOT_IN_PREVIEW),
    gaps: gaps.map((gap) => ({ ...gap })),
    source_kind: sourceKind,
    snapshot_ref: snapshotRef,
    hidden: false,
  };
}

/** Helper layers: a legend row with the BR-51 reason, nothing drawn (D-3). */
export function helperLayers(helpers: readonly HelperLayerInput[], interval: number): ChartLayer[] {
  return helpers.map((helper) => ({
    layer_id: `helper:${helper.layer_id}`,
    kind: "STUDY_SERIES",
    pane_id: helper.pane === 1 ? MARKET_PANE_ID : `pane-${helper.pane}`,
    source_ref: helper.source_ref,
    data_binding_ref: "",
    input_digest: null,
    unit: helper.pane === 1 ? "price" : "ratio",
    alignment: { timestamp_rule: "BAR_CLOSE", rule: "SAME_BAR" },
    resolution: { interval_ms: interval, sampled: false },
    display_status: "NOT_COMPUTED",
    author: "SYSTEM",
    role: "CANDIDATE",
    stroke: "SOLID",
    bars: null,
    points: null,
    annotations: null,
    label: helper.label,
    receipt_chip: null,
    status_reason: HELPER_REASON,
    gaps: [],
    source_kind: null,
    snapshot_ref: null,
    hidden: false,
  }));
}

/** Keep every k-th original row (and the last) when a layer exceeds `max`: original timestamps and flags kept, `sampled` set. */
export function downsampleLayer(layer: ChartLayer, max: number): ChartLayer {
  const rows = layer.bars ?? layer.points;
  if (rows === null || max < 2 || rows.length <= max) return layer;
  const stride = Math.ceil(rows.length / max);
  const keep = <T>(list: readonly T[]) => list.filter((_, at) => at % stride === 0 || at === list.length - 1);
  return {
    ...layer,
    bars: layer.bars ? keep(layer.bars) : null,
    points: layer.points ? keep(layer.points) : null,
    resolution: { ...layer.resolution, sampled: true },
  };
}

function paneFor(layer: ChartLayer, label: string): ChartPane {
  if (layer.pane_id === MARKET_PANE_ID) return { pane_id: MARKET_PANE_ID, unit: "price", label, height_px: 240 };
  return { pane_id: layer.pane_id, unit: layer.unit, label, height_px: 110 };
}

/**
 * The scene from typed reads. Carries the previous scene's cursor, selection
 * and per-layer presentation (stroke, pane, hidden) for layers that keep
 * their id, and bumps `scene_revision`.
 */
export function buildScene(input: BuildSceneInput): ChartScene {
  const market = input.market ? marketLayer(input.market.page, input.market.snapshot) : null;
  const interval = market?.resolution.interval_ms ?? input.interval_ms ?? 0;
  const targets = previewLayers(
    input.previews ?? [],
    input.binding ?? null,
    interval,
    market?.gaps ?? [],
    market?.source_kind ?? null,
    market?.snapshot_ref ?? null,
  );
  let layers: ChartLayer[] = [...(market ? [market] : []), ...targets, ...helperLayers(input.helpers ?? [], interval)];
  if (input.max_display_rows !== undefined) layers = layers.map((layer) => downsampleLayer(layer, input.max_display_rows as number));
  const removed = new Set(input.removed_layer_ids ?? []);
  layers = layers.filter((layer) => !removed.has(layer.layer_id));
  const previous = input.previous ?? null;
  if (previous) {
    const before = new Map(previous.layers.map((layer) => [layer.layer_id, layer]));
    layers = layers.map((layer) => {
      const old = before.get(layer.layer_id);
      return old ? { ...layer, stroke: old.stroke, pane_id: old.pane_id, hidden: old.hidden } : layer;
    });
  }
  const previews = new Map((input.previews ?? []).map((item) => [item.preview.preview_id, item.preview]));
  const panes: ChartPane[] = [];
  for (const layer of layers) {
    if (panes.some((pane) => pane.pane_id === layer.pane_id)) continue;
    const preview = previews.get(layer.source_ref);
    const label =
      layer.kind === "MARKET_BARS"
        ? layer.label
        : layer.kind === "TARGET_PREVIEW" && preview
          ? `target · ${targetRef(preview)} · step`
          : `pane · ${layer.label}`;
    panes.push(paneFor(layer, label));
  }
  panes.sort((a, b) => (a.pane_id === MARKET_PANE_ID ? -1 : b.pane_id === MARKET_PANE_ID ? 1 : a.pane_id.localeCompare(b.pane_id)));
  return {
    scene_revision: (previous?.scene_revision ?? 0) + 1,
    panes,
    layers,
    cursor: previous ? { index: previous.cursor.index } : { index: null },
    selection: previous?.selection ?? null,
  };
}

/* ------------------------------------------------------------ operations */

/** Apply one allowlisted presentation patch: scene revision +1, every `input_digest` untouched (02-A20). */
export function applyPresentation(scene: ChartScene, patch: ChartPresentationPatch): ChartScene {
  let layers = scene.layers;
  switch (patch.op) {
    case "SET_STROKE":
      layers = layers.map((layer) => (layer.layer_id === patch.layer_id ? { ...layer, stroke: patch.stroke } : layer));
      break;
    case "MOVE_TO_PANE":
      layers = layers.map((layer) => (layer.layer_id === patch.layer_id ? { ...layer, pane_id: patch.pane_id } : layer));
      break;
    case "SET_HIDDEN":
      layers = layers.map((layer) => (layer.layer_id === patch.layer_id ? { ...layer, hidden: patch.hidden } : layer));
      break;
    case "REMOVE_LAYER":
      layers = layers.filter((layer) => layer.layer_id !== patch.layer_id);
      break;
  }
  const used = new Set(layers.map((layer) => layer.pane_id));
  const panes = scene.panes.filter((pane) => used.has(pane.pane_id));
  for (const layer of layers) {
    if (!panes.some((pane) => pane.pane_id === layer.pane_id)) panes.push(paneFor(layer, `pane · ${layer.label}`));
  }
  return { ...scene, scene_revision: scene.scene_revision + 1, layers, panes };
}

/** One axis entry: the anchor of a cursor position and the row index it shows. */
export interface AxisEntry {
  anchor_utc_ms: number;
  index: number;
}

/** The cursor axis: bars of the first MARKET_BARS layer, else the sorted union of point anchors. */
export function sceneAxis(scene: ChartScene): AxisEntry[] {
  const market = scene.layers.find((layer) => layer.kind === "MARKET_BARS" && layer.bars !== null);
  if (market?.bars) return market.bars.map((bar) => ({ anchor_utc_ms: bar.anchor_utc_ms, index: bar.index }));
  const seen = new Map<number, number>();
  for (const layer of scene.layers) for (const point of layer.points ?? []) if (!seen.has(point.anchor_utc_ms)) seen.set(point.anchor_utc_ms, point.index);
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([anchor_utc_ms, index]) => ({ anchor_utc_ms, index }));
}

/** The interval of the scene axis (market layer first). */
export function sceneInterval(scene: ChartScene): number {
  const market = scene.layers.find((layer) => layer.kind === "MARKET_BARS");
  return (market ?? scene.layers.find((layer) => layer.points !== null))?.resolution.interval_ms ?? 0;
}

/** The cursor clamped to the axis (null clears). View state: the revision does not change. */
export function withCursor(scene: ChartScene, index: number | null): ChartScene {
  const count = sceneAxis(scene).length;
  const next = index === null || count === 0 ? null : Math.min(Math.max(index, 0), count - 1);
  return next === scene.cursor.index ? scene : { ...scene, cursor: { index: next } };
}

/** The selection a brush produced: a new view context, so the revision bumps (§18.3). */
export function withSelection(scene: ChartScene, selection: ChartSelection | null): ChartScene {
  return { ...scene, scene_revision: scene.scene_revision + 1, selection };
}

/** A stable `[start, end)` UTC range between two axis positions, with the market snapshot; null when none is known. */
export function brushRange(scene: ChartScene, from: number, to: number): ChartSelection | null {
  const axis = sceneAxis(scene);
  const market = scene.layers.find((layer) => layer.kind === "MARKET_BARS");
  const snapshot = market?.snapshot_ref ?? null;
  const a = axis[Math.min(from, to)];
  const b = axis[Math.max(from, to)];
  if (!a || !b || snapshot === null) return null;
  return { start_inclusive_utc_ms: a.anchor_utc_ms, end_exclusive_utc_ms: b.anchor_utc_ms + sceneInterval(scene), snapshot_ref: snapshot };
}

function inGap(gaps: readonly ChartGap[], at: number): boolean {
  return gaps.some((gap) => at >= gap.start_inclusive_utc_ms && at < gap.end_exclusive_utc_ms);
}

/** One inspector row: a key and the value text exactly as the read model sent it (or a typed absence). */
export interface InspectorRow {
  layer_id: string | null;
  key: string;
  text: string;
  absent: boolean;
}

/** The inspector rows at a cursor position, for every visible layer. */
export function inspectAt(scene: ChartScene, index: number | null): InspectorRow[] {
  const axis = sceneAxis(scene);
  const entry = index === null ? undefined : axis[index];
  if (!entry) return [];
  const rows: InspectorRow[] = [{ layer_id: null, key: "bar", text: `#${entry.index} · ${utcText(entry.anchor_utc_ms)}`, absent: false }];
  for (const layer of scene.layers) {
    if (layer.hidden) continue;
    if (layer.bars) {
      const bar = layer.bars.find((item) => item.anchor_utc_ms === entry.anchor_utc_ms);
      rows.push(
        bar
          ? { layer_id: layer.layer_id, key: "ohlc", text: `${bar.open} / ${bar.high} / ${bar.low} / ${bar.close}`, absent: false }
          : { layer_id: layer.layer_id, key: "ohlc", text: inGap(layer.gaps, entry.anchor_utc_ms) ? GAP_TEXT : ABSENT_TEXT, absent: true },
      );
      if (bar) rows.push({ layer_id: layer.layer_id, key: "volume", text: bar.volume, absent: false });
      continue;
    }
    if (layer.points === null) {
      rows.push({ layer_id: layer.layer_id, key: layer.label, text: `${layer.display_status} · ${layer.status_reason ?? "no reason published"}`, absent: true });
      continue;
    }
    const point = layer.points.find((item) => item.anchor_utc_ms === entry.anchor_utc_ms);
    const text = !point ? (inGap(layer.gaps, entry.anchor_utc_ms) ? GAP_TEXT : ABSENT_TEXT) : point.state === "WARMUP" || point.value === null ? WARMUP_TEXT : point.value;
    rows.push({ layer_id: layer.layer_id, key: `${layer.label} · ${layer.role.toLowerCase()}`, text, absent: !point || point.value === null });
  }
  return rows;
}

const STATUS_WORD: Record<ChartDisplayStatus, string> = {
  CURRENT: "current",
  RUNNING_LAST_GOOD: "running · last good kept",
  STALE: "stale",
  FAILED: "failed",
  NOT_COMPUTED: "not computed",
};

export function statusWord(status: ChartDisplayStatus): string {
  return STATUS_WORD[status];
}

/** The plot's text alternative: panes, layers (role, stroke, status) and the cursor bar. */
export function sceneText(scene: ChartScene): string {
  const axis = sceneAxis(scene);
  const panes = scene.panes.map((pane) => `${pane.label} (${pane.unit})`).join(", ");
  const layers = scene.layers
    .filter((layer) => !layer.hidden)
    .map((layer) => `${layer.label} · ${layer.role.toLowerCase()} · ${layer.stroke.toLowerCase()} · ${statusWord(layer.display_status)}${layer.resolution.sampled ? " · sampled" : ""}`)
    .join("; ");
  const entry = scene.cursor.index === null ? undefined : axis[scene.cursor.index];
  const cursor = entry ? `cursor bar #${entry.index} · ${utcText(entry.anchor_utc_ms)}` : "no cursor";
  return `chart · ${scene.panes.length} panes: ${panes} · layers: ${layers || "none"} · ${cursor}`;
}
