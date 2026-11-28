/**
 * S4-A3 · ChartAdapter slice: scene builders (warmup null never 0, gaps
 * carried and hatched, baseline/candidate strokes differ, target never a fill
 * or position, downsampling keeps timestamps), presentation patches keep every
 * `input_digest` and bump `scene_revision` only, linked cursor across panes and
 * the inspector, brush `[start, end)` UTC refs with the snapshot ref,
 * RUNNING_LAST_GOOD / STALE / NOT_COMPUTED in text, and the static rules
 * (no raw colour, no tabindex, no chart library import).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChartLegendAction, ChartScene, ChartSelection } from "../chart/chartScene";
import { linePath, stepPath, valueRuns } from "../chart/geometry";
import {
  applyPresentation,
  brushRange,
  buildScene,
  downsampleLayer,
  GAP_TEXT,
  HELPER_REASON,
  inspectAt,
  PREVIEW_LABEL,
  sceneAxis,
  sceneText,
  TARGET_LABEL,
  WARMUP_TEXT,
  withCursor,
  type PreviewInput,
  type PreviewLayerInput,
} from "../chart/scene";
import { svgChartAdapter } from "../chart/SvgChartRenderer";
import { ANCHOR, barsPage, DIGEST, FIXTURE_SNAPSHOT, HOUR, MISSING, MKT, SLOTS } from "./fixtures";

afterEach(cleanup);

const PV1 = "pv_aaaaaaaaaaaaaaaaaaa1";
const PV2 = "pv_aaaaaaaaaaaaaaaaaaa2";
const DR1 = "dr_aaaaaaaaaaaaaaaaaaa1";
const PP1 = "pp_aaaaaaaaaaaaaaaaaaa1";
const WARMUP = 4;

/** DX-121 points over the fixture slots: WARMUP null for the first bars, slots 10–12 absent (gap), decimal strings otherwise. */
function points(offset = 0) {
  const list = [];
  for (let slot = 0; slot < SLOTS; slot += 1) {
    if (MISSING.includes(slot)) continue;
    list.push(
      slot < WARMUP
        ? { t_open_utc_ms: ANCHOR + slot * HOUR, index: slot, value: null, state: "WARMUP" as const }
        : { t_open_utc_ms: ANCHOR + slot * HOUR, index: slot, value: slot % 5 === 0 ? "0.0" : `${slot * 10 + offset}.0`, state: "VALUE" as const },
    );
  }
  return list;
}

function preview(patch: Partial<PreviewInput> = {}, roles: string[] = ["CANDIDATE"]): PreviewInput {
  return {
    preview_id: PV1,
    status: "SUCCEEDED",
    current: true,
    source_digest: DIGEST,
    pins_digest: `sha256:${"77".repeat(32)}`,
    reused_from_preview_id: null,
    spec: { target: { kind: "WORKSPACE_REVISION", revision_id: DR1 }, binding_ref: MKT, plot_binding_digest: `sha256:${"b1".repeat(32)}` },
    series: roles.map((role, at) => ({ role, points_page: { points: points(at), next_cursor: null } })),
    failure: null,
    ...patch,
  };
}

const BINDING = {
  schema_version: "ai_native.plot_binding.v1" as const,
  layers: [
    {
      layer_id: "target",
      kind: "TARGET_PREVIEW" as const,
      call_site: "entrypoint" as const,
      output_field: "signal_notional" as const,
      pane: 2,
      unit: "notional" as const,
      timestamp_rule: "BAR_CLOSE" as const,
      alignment: "SAME_BAR" as const,
      presentation: { stroke: "solid", label: TARGET_LABEL },
    },
  ],
};

function scene(previews: PreviewLayerInput[] = [{ preview: preview() }], extra: Partial<Parameters<typeof buildScene>[0]> = {}): ChartScene {
  return buildScene({ market: { page: barsPage(), snapshot: { ref: FIXTURE_SNAPSHOT, digest: DIGEST } }, previews, binding: BINDING, ...extra });
}

/** A screen-like host: owns the scene, applies cursor / brush / legend through the pure operations. */
function Host({ initial, onBrush, onLegend }: { initial: ChartScene; onBrush?: (range: ChartSelection) => void; onLegend?: (id: string, action: ChartLegendAction) => void }) {
  const [current, setCurrent] = useState(initial);
  return (
    <div>
      {svgChartAdapter.render(current, {
        onCursor: (index) => setCurrent((s) => withCursor(s, index)),
        onBrush: (range) => onBrush?.(range),
        onLegendAction: (id, action) => {
          onLegend?.(id, action);
          if (action === "hide" || action === "show") setCurrent((s) => applyPresentation(s, { op: "SET_HIDDEN", layer_id: id, hidden: action === "hide" }));
          if (action === "remove") setCurrent((s) => applyPresentation(s, { op: "REMOVE_LAYER", layer_id: id }));
        },
      })}
      <output data-host-revision>{current.scene_revision}</output>
    </div>
  );
}

describe("scene builders", () => {
  it("keeps WARMUP as null with its state, never 0, and BAR_CLOSE canonical time apart from the anchor", () => {
    const s = scene();
    const target = s.layers.find((layer) => layer.kind === "TARGET_PREVIEW")!;
    const warm = target.points!.filter((point) => point.state === "WARMUP");
    expect(warm).toHaveLength(WARMUP);
    expect(warm.every((point) => point.value === null)).toBe(true);
    expect(target.points![0].canonical_utc_ms - target.points![0].anchor_utc_ms).toBe(HOUR);
    expect(target.alignment).toEqual({ timestamp_rule: "BAR_CLOSE", rule: "SAME_BAR" });
    // a real 0.0 stays the server string, and a warmup point never becomes one
    expect(target.points!.find((point) => point.index === 5)!.value).toBe("0.0");
    const runs = valueRuns(target.points!, HOUR);
    expect(runs.flat().some((point) => point.state === "WARMUP")).toBe(false);
    // the gap at slots 10–12 splits the line: 4–9 and 13–23
    expect(runs.map((run) => run.length)).toEqual([6, 11]);
  });

  it("carries the binding gaps on every layer and the market facts verbatim", () => {
    const s = scene();
    for (const layer of s.layers) expect(layer.gaps).toEqual([{ start_inclusive_utc_ms: ANCHOR + 10 * HOUR, end_exclusive_utc_ms: ANCHOR + 13 * HOUR, missing_bars: 3 }]);
    const market = s.layers[0];
    expect(market.kind).toBe("MARKET_BARS");
    expect(market.source_ref).toBe(MKT);
    expect(market.snapshot_ref).toBe(FIXTURE_SNAPSHOT);
    expect(market.bars![0].open).toBe(barsPage().bars[0].open);
    expect(s.panes.map((pane) => [pane.pane_id, pane.label])).toEqual([
      ["price", "BTCUSDT 1h candles"],
      ["pane-2", `target · ${DR1} · step`],
    ]);
  });

  it("gives baseline and candidate different strokes and names the role in words", () => {
    const s = scene([{ preview: preview({}, ["BASELINE", "CANDIDATE"]) }]);
    const [baseline, candidate] = s.layers.filter((layer) => layer.kind === "TARGET_PREVIEW");
    expect(baseline.role).toBe("BASELINE");
    expect(candidate.role).toBe("CANDIDATE");
    expect(baseline.stroke).toBe("DOTTED");
    expect(candidate.stroke).toBe("SOLID");
    expect(baseline.stroke).not.toBe(candidate.stroke);
    // a binding that asks the candidate for dotted still yields two strokes
    const dotted = buildScene({ previews: [{ preview: preview({}, ["BASELINE", "CANDIDATE"]) }], binding: { ...BINDING, layers: [{ ...BINDING.layers[0], presentation: { stroke: "dotted", label: TARGET_LABEL } }] } });
    expect(new Set(dotted.layers.map((layer) => layer.stroke)).size).toBe(2);
  });

  it("never labels the target a fill or a position", () => {
    const s = buildScene({ previews: [{ preview: preview() }], binding: { ...BINDING, layers: [{ ...BINDING.layers[0], presentation: { stroke: "solid", label: "position size" } }] } });
    expect(s.layers[0].label).toBe(TARGET_LABEL);
  });

  it("maps status: running keeps last good, stale keeps the layer, queued is not computed, helpers carry BR-51", () => {
    const running = scene([{ preview: preview(), running_preview_id: PV2 }]).layers[1];
    expect(running.display_status).toBe("RUNNING_LAST_GOOD");
    expect(running.points).not.toBeNull();
    expect(running.receipt_chip).toBe(`${PV2} running · showing ${PV1}`);
    const stale = scene([{ preview: preview(), stale_reason: "source changed since this preview" }]).layers[1];
    expect(stale.display_status).toBe("STALE");
    expect(stale.points).not.toBeNull();
    const queued = scene([{ preview: preview({ status: "QUEUED" }) }]).layers[1];
    expect(queued.display_status).toBe("NOT_COMPUTED");
    expect(queued.points).toBeNull();
    expect(scene().layers[1].receipt_chip).toBe(`${PV1} · ${DR1} · current`);
    expect(scene([{ preview: preview({ spec: { ...preview().spec, target: { kind: "PROPOSAL", proposal_id: PP1 } } }) }]).layers[1].receipt_chip).toBe(`${PV1} · proposal digest`);
    expect(scene([{ preview: preview({ reused_from_preview_id: PV2 }) }]).layers[1].receipt_chip).toBe(`${DR1} · preview reused`);
    const helper = scene(undefined, { helpers: [{ layer_id: "sma12", label: "SMA 12", pane: 1, source_ref: DR1 }] }).layers.at(-1)!;
    expect(helper.display_status).toBe("NOT_COMPUTED");
    expect(helper.status_reason).toBe(HELPER_REASON);
  });

  it("downsampling keeps original timestamps, indexes and flags and marks the layer sampled", () => {
    const target = scene().layers[1];
    const sampled = downsampleLayer(target, 5);
    expect(sampled.resolution.sampled).toBe(true);
    expect(sampled.resolution.interval_ms).toBe(HOUR);
    for (const point of sampled.points!) expect(target.points).toContainEqual(point);
    expect(sampled.points!.at(-1)).toEqual(target.points!.at(-1));
    expect(downsampleLayer(target, 1000)).toBe(target);
    // a sampled run is split only at a published gap
    expect(valueRuns(sampled.points!, HOUR, { gaps: sampled.gaps }).length).toBeGreaterThan(0);
  });

  it("draws a step line (hold, then step) and a plain line through slot centres", () => {
    const run = [
      { anchor_utc_ms: 0, value: "1" },
      { anchor_utc_ms: 10, value: "2" },
    ];
    const x = (at: number) => at;
    const y = (value: number) => 100 - value;
    expect(stepPath(run, x, y)).toBe("M0 99 H6 H10 V98 H16");
    expect(linePath(run, x, y)).toBe("M3 99 L13 98");
  });
});

describe("presentation patches", () => {
  it("keep every input_digest and bump scene_revision only", () => {
    const before = scene([{ preview: preview({}, ["BASELINE", "CANDIDATE"]) }]);
    const digests = before.layers.map((layer) => [layer.layer_id, layer.input_digest]);
    let after = applyPresentation(before, { op: "SET_STROKE", layer_id: "target:target:candidate", stroke: "DASHED" });
    after = applyPresentation(after, { op: "MOVE_TO_PANE", layer_id: "target:target:baseline", pane_id: "pane-3" });
    after = applyPresentation(after, { op: "SET_HIDDEN", layer_id: "target:target:candidate", hidden: true });
    expect(after.scene_revision).toBe(before.scene_revision + 3);
    expect(after.layers.map((layer) => [layer.layer_id, layer.input_digest])).toEqual(digests);
    expect(after.panes.map((pane) => pane.pane_id)).toContain("pane-3");
    // a rebuild from fresh reads keeps the reader's presentation and digests
    const rebuilt = scene([{ preview: preview({}, ["BASELINE", "CANDIDATE"]) }], { previous: after });
    expect(rebuilt.scene_revision).toBe(after.scene_revision + 1);
    expect(rebuilt.layers.find((layer) => layer.layer_id === "target:target:candidate")!.stroke).toBe("DASHED");
    expect(rebuilt.layers.map((layer) => [layer.layer_id, layer.input_digest])).toEqual(digests);
    const removed = applyPresentation(before, { op: "REMOVE_LAYER", layer_id: "target:target:baseline" });
    expect(removed.layers.map((layer) => layer.input_digest)).toEqual(digests.filter(([id]) => id !== "target:target:baseline").map(([, d]) => d));
    expect(scene([{ preview: preview({}, ["BASELINE", "CANDIDATE"]) }], { removed_layer_ids: ["target:target:baseline"] }).layers).toHaveLength(2);
  });

  it("does not bump the revision on a cursor move", () => {
    const s = scene();
    expect(withCursor(s, 3).scene_revision).toBe(s.scene_revision);
    expect(withCursor(s, 999).cursor.index).toBe(sceneAxis(s).length - 1);
  });
});

describe("SVG renderer through the adapter", () => {
  it("renders panes, hatched gaps, warmup as absence and the fixture/preview labels", () => {
    render(<Host initial={scene()} />);
    expect(svgChartAdapter.renderer).toBe("SVG");
    expect(document.querySelectorAll("[data-chart-pane]")).toHaveLength(2);
    const gaps = document.querySelectorAll("[data-gap]");
    expect(gaps).toHaveLength(2); // one band per pane
    expect(gaps[0].getAttribute("fill")).toMatch(/^url\(#an-cs-hatch-/);
    expect(document.querySelector("pattern")).not.toBeNull();
    expect(document.querySelectorAll("[data-warmup]")).toHaveLength(1);
    expect(document.querySelector("[data-warmup] title")?.textContent).toBe(WARMUP_TEXT);
    expect(document.querySelectorAll("[data-candle]")).toHaveLength(SLOTS - MISSING.length);
    expect(document.querySelectorAll('[data-layer="target:target:candidate"] path')).toHaveLength(2);
    expect(screen.getByText(PREVIEW_LABEL)).toBeTruthy();
    expect(screen.getByText("FIXTURE BARS · synthetic")).toBeTruthy();
    const plot = screen.getByRole("img");
    expect(plot.getAttribute("aria-label")).toBe(sceneText(scene()));
    expect(plot.getAttribute("aria-label")).toContain("BTCUSDT 1h candles (price)");
    expect(plot.getAttribute("aria-label")).toContain("no cursor");
  });

  it("links one cursor across every pane, the inspector and the text alternative", () => {
    render(<Host initial={scene()} />);
    expect(document.querySelectorAll("[data-crosshair]")).toHaveLength(0);
    fireEvent.mouseEnter(document.querySelectorAll('[data-chart-pane="pane-2"] [data-hit]')[2]);
    const crosshairs = document.querySelectorAll("[data-crosshair]");
    expect(crosshairs).toHaveLength(2);
    expect(crosshairs[0].getAttribute("x1")).toBe(crosshairs[1].getAttribute("x1"));
    expect(within(document.querySelector("[data-chart-inspector]") as HTMLElement).getByText(WARMUP_TEXT)).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("cursor bar #2");
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    // position 4 = slot 4: first evaluated bar
    const inspector = document.querySelector("[data-chart-inspector]") as HTMLElement;
    expect(within(inspector).getByText("40.0")).toBeTruthy();
    expect(within(inspector).getByText(`${barsPage().bars[4].open} / ${barsPage().bars[4].high} / ${barsPage().bars[4].low} / ${barsPage().bars[4].close}`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "clear cursor" }));
    expect(document.querySelectorAll("[data-crosshair]")).toHaveLength(0);
    expect(document.querySelector("[data-inspector-empty]")).not.toBeNull();
  });

  it("names a gap and a warmup bar as typed absences in the inspector", () => {
    const s = scene([{ preview: preview() }], {});
    const targetOnly = { ...s, layers: s.layers.filter((layer) => layer.kind !== "MARKET_BARS"), panes: s.panes.filter((pane) => pane.pane_id !== "price") };
    const rows = inspectAt(targetOnly, 0);
    expect(rows.find((row) => row.layer_id === "target:target:candidate")!.text).toBe(WARMUP_TEXT);
    const withGapLayer = scene([{ preview: preview({ series: [{ role: "CANDIDATE", points_page: { points: points().filter((p) => p.index !== 14), next_cursor: null } }] }) }]);
    const at = sceneAxis(withGapLayer).findIndex((entry) => entry.anchor_utc_ms === ANCHOR + 14 * HOUR);
    expect(inspectAt(withGapLayer, at).find((row) => row.layer_id === "target:target:candidate")!.text).toBe("not in this layer");
    expect(GAP_TEXT).toBe("no value · gap");
  });

  it("brushes a stable [start, end) UTC range with the snapshot ref, by pointer and by keyboard", () => {
    const onBrush = vi.fn();
    render(<Host initial={scene()} onBrush={onBrush} />);
    const hits = document.querySelectorAll('[data-chart-pane="price"] [data-hit]');
    fireEvent.mouseDown(hits[5]);
    fireEvent.mouseEnter(hits[1]);
    expect(document.querySelector("[data-brush-draft]")).not.toBeNull();
    fireEvent.mouseUp(hits[1]);
    expect(onBrush).toHaveBeenLastCalledWith({ start_inclusive_utc_ms: ANCHOR + HOUR, end_exclusive_utc_ms: ANCHOR + 6 * HOUR, snapshot_ref: FIXTURE_SNAPSHOT });
    // keyboard: cursor → range from → next ×2 → range to
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    fireEvent.click(screen.getByRole("button", { name: "range from this bar" }));
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    fireEvent.click(screen.getByRole("button", { name: "next bar" }));
    fireEvent.click(screen.getByRole("button", { name: "range to this bar" }));
    const range = onBrush.mock.calls.at(-1)![0] as ChartSelection;
    expect(range.end_exclusive_utc_ms - range.start_inclusive_utc_ms).toBe(3 * HOUR);
    expect(range.snapshot_ref).toBe(FIXTURE_SNAPSHOT);
    // a range across the gap ends at the last bar's slot + one interval
    const s = scene();
    const across = brushRange(s, 8, 12)!;
    expect(across.end_exclusive_utc_ms).toBe(sceneAxis(s)[12].anchor_utc_ms + HOUR);
  });

  it("prints RUNNING_LAST_GOOD, STALE and NOT_COMPUTED as text, never colour alone", () => {
    const { unmount } = render(<Host initial={scene([{ preview: preview(), running_preview_id: PV2 }])} />);
    expect(document.querySelector('[data-pane-badge="running"]')?.textContent).toBe("running");
    expect(screen.getByText(`${PV2} running · showing ${PV1}`)).toBeTruthy();
    expect(document.querySelectorAll('[data-layer="target:target:candidate"] path').length).toBeGreaterThan(0);
    unmount();
    const second = render(<Host initial={scene([{ preview: preview(), stale_reason: "source changed since this preview" }])} />);
    expect(document.querySelector('[data-pane-badge="stale"]')?.textContent).toBe("stale · source changed since this preview");
    expect(document.querySelector('[data-legend-badge="STALE"]')?.textContent).toBe("stale");
    second.unmount();
    render(<Host initial={scene(undefined, { helpers: [{ layer_id: "sma12", label: "SMA 12", pane: 1, source_ref: DR1 }] })} />);
    const row = document.querySelector('[data-legend-layer="helper:sma12"]') as HTMLElement;
    expect(within(row).getByText("not computed")).toBeTruthy();
    expect(within(row).getByText(HELPER_REASON)).toBeTruthy();
  });

  it("legend: role and stroke in words, hide / inputs / remove from chart as buttons, digests unchanged", () => {
    const onLegend = vi.fn();
    const initial = scene([{ preview: preview({}, ["BASELINE", "CANDIDATE"]) }]);
    render(<Host initial={initial} onLegend={onLegend} />);
    const baseline = document.querySelector('[data-legend-layer="target:target:baseline"]') as HTMLElement;
    expect(within(baseline).getByText("baseline · dotted")).toBeTruthy();
    expect(within(document.querySelector('[data-legend-layer="target:target:candidate"]') as HTMLElement).getByText("candidate · solid")).toBeTruthy();
    fireEvent.click(within(baseline).getByRole("button", { name: "inputs" }));
    expect(onLegend).toHaveBeenLastCalledWith("target:target:baseline", "inputs");
    fireEvent.click(within(baseline).getByRole("button", { name: "hide" }));
    expect(document.querySelector('[data-layer="target:target:baseline"]')).toBeNull();
    expect(document.querySelector("[data-host-revision]")?.textContent).toBe(String(initial.scene_revision + 1));
    fireEvent.click(within(document.querySelector('[data-legend-layer="target:target:baseline"]') as HTMLElement).getByRole("button", { name: "show" }));
    fireEvent.click(within(document.querySelector('[data-legend-layer="target:target:candidate"]') as HTMLElement).getByRole("button", { name: "remove from chart" }));
    expect(document.querySelector('[data-legend-layer="target:target:candidate"]')).toBeNull();
    expect(within(document.querySelector('[data-legend-layer="market:' + MKT + '"]') as HTMLElement).queryByRole("button", { name: "remove from chart" })).toBeNull();
  });
});

describe("static rules for chart/**", () => {
  const dir = join(process.cwd(), "src", "features", "ai-native", "chart");
  const files = readdirSync(dir).map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));

  it("has no raw colour, no tabindex, no scrollIntoView, no number formatting", () => {
    for (const file of files) {
      expect(file.text, file.name).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
      expect(file.text, file.name).not.toMatch(/tabindex|tabIndex|scrollIntoView/);
      expect(file.text, file.name).not.toMatch(/\.toFixed\(|\bIntl\.|toLocaleString|parseFloat/);
    }
  });

  it("imports no chart library (Q-03: SVG behind the adapter)", () => {
    for (const file of files) expect(file.text, file.name).not.toMatch(/from "(echarts|lightweight-charts|uplot)[^"]*"/);
  });
});
