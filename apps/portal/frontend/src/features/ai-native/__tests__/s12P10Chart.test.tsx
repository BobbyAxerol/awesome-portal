/**
 * S12-P10 · chart pan / zoom by pointer and the timeframe control (A2 §9.9, QF-SH-27), on the shared SVG renderer
 * that draws 02–06. The visible range is display state only: a wheel or a pan drag never calls onBrush, never posts,
 * never changes the scene. Gesture split: a plain drag on the price pane is the brush (it selects a range; 02 pins it
 * through `Ask this range`); Shift+drag on any pane, or a plain drag on a pane with no brush, pans; the wheel zooms.
 *
 * UI_FIXTURE / unit lane only.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChartScene, ChartSelection, ChartTimeframe } from "../chart/chartScene";
import { buildScene, withCursor } from "../chart/scene";
import { MIN_VIEW_BARS, panWindow, svgChartAdapter, TIMEFRAME_SET_ON_02, wheelWindow } from "../chart/SvgChartRenderer";
import { ANCHOR, barsPage, DIGEST, FIXTURE_SNAPSHOT, HOUR, MISSING, MKT, SLOTS } from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const iso = (at: number) => new Date(at).toISOString();

/** Target preview points over the fixture slots (no warmup), so the scene has a second pane without a brush. */
function previewPoints() {
  return Array.from({ length: SLOTS }, (_, slot) => slot)
    .filter((slot) => !MISSING.includes(slot))
    .map((slot) => ({ t_open_utc_ms: ANCHOR + slot * HOUR, index: slot, value: `${slot}.0`, state: "VALUE" as const }));
}

function scene(withPreview = false): ChartScene {
  return buildScene({
    market: { page: barsPage(), snapshot: { ref: FIXTURE_SNAPSHOT, digest: DIGEST } },
    previews: withPreview
      ? [
          {
            preview: {
              preview_id: "pv_aaaaaaaaaaaaaaaaaaa1",
              status: "SUCCEEDED",
              current: true,
              source_digest: DIGEST,
              pins_digest: `sha256:${"77".repeat(32)}`,
              reused_from_preview_id: null,
              spec: { target: { kind: "WORKSPACE_REVISION", revision_id: "dr_aaaaaaaaaaaaaaaaaaa1" }, binding_ref: MKT, plot_binding_digest: `sha256:${"b1".repeat(32)}` },
              series: [{ role: "CANDIDATE", points_page: { points: previewPoints(), next_cursor: null } }],
              failure: null,
            },
          },
        ]
      : [],
    binding: withPreview
      ? {
          schema_version: "ai_native.plot_binding.v1",
          layers: [
            {
              layer_id: "target",
              kind: "TARGET_PREVIEW",
              call_site: "entrypoint",
              output_field: "signal_notional",
              pane: 2,
              unit: "notional",
              timestamp_rule: "BAR_CLOSE",
              alignment: "SAME_BAR",
              presentation: { stroke: "solid", label: "signal_notional — target preview" },
            },
          ],
        }
      : null,
  });
}

function Host({ initial, onBrush, onCursor, timeframe }: { initial: ChartScene; onBrush?: (range: ChartSelection) => void; onCursor?: (index: number | null) => void; timeframe?: ChartTimeframe }) {
  const [current, setCurrent] = useState(initial);
  return (
    <>
      {svgChartAdapter.render(current, {
        onCursor: (index) => {
          onCursor?.(index);
          setCurrent((was) => withCursor(was, index));
        },
        onBrush: (range) => onBrush?.(range),
        onLegendAction: () => undefined,
        ...(timeframe ? { timeframe } : {}),
      })}
      <output data-host-revision>{current.scene_revision}</output>
    </>
  );
}

const plot = () => document.querySelector("[data-chart-pan]") as HTMLElement;
const visible = () => ({ from: plot().getAttribute("data-visible-from"), to: plot().getAttribute("data-visible-to") });
const shown = () => (document.querySelector("[data-view-shown]") as HTMLElement).textContent;
const hit = (pane: string, position: number) => document.querySelector(`[data-chart-pane="${pane}"] [data-hit="${position}"]`) as Element;
/* The fixture axis: 21 bars, slots 10–12 missing, so axis position p ≥ 10 is hour p + 3. */
const hourOf = (position: number) => (position >= 10 ? position + 3 : position);

/* ------------------------------------------------------------- pure */

describe("S12-P10 · wheel and pan windows (pure, display only)", () => {
  it("a wheel step zooms around the focus bar, keeps it in place, stops at MIN_VIEW_BARS and returns to all bars", () => {
    const count = 100;
    const inStep = wheelWindow(null, count, 25, -1);
    expect(inStep).not.toBeNull();
    expect(inStep!.to - inStep!.from + 1).toBeLessThan(count);
    expect(inStep!.from).toBeLessThanOrEqual(25);
    expect(inStep!.to).toBeGreaterThanOrEqual(25);
    /* the focus keeps its share of the window: a quarter in stays about a quarter in */
    expect(Math.abs((25 - inStep!.from) / (inStep!.to - inStep!.from) - 0.25)).toBeLessThan(0.05);
    let win: { from: number; to: number } | null = inStep;
    for (let step = 0; step < 40; step += 1) win = wheelWindow(win, count, 25, -1);
    expect(win!.to - win!.from + 1).toBe(MIN_VIEW_BARS);
    for (let step = 0; step < 40; step += 1) win = wheelWindow(win, count, 25, 1);
    expect(win).toBeNull();
    /* nothing to zoom when the scene has no more bars than the minimum */
    expect(wheelWindow(null, MIN_VIEW_BARS, 3, -1)).toBeNull();
  });

  it("a pan moves the window by whole bars and stops at both edges", () => {
    expect(panWindow({ from: 10, to: 19 }, 50, 5)).toEqual({ from: 15, to: 24 });
    expect(panWindow({ from: 10, to: 19 }, 50, -40)).toEqual({ from: 0, to: 9 });
    expect(panWindow({ from: 10, to: 19 }, 50, 400)).toEqual({ from: 40, to: 49 });
  });
});

/* ------------------------------------------------------------- pointer */

describe("S12-P10 · pan by drag and zoom by wheel on the chart surface (QF-SH-27)", () => {
  it("exposes the visible range as [from, to) UTC ISO on the pan surface", () => {
    render(<Host initial={scene()} />);
    expect(plot().getAttribute("data-chart-pan")).toBe("idle");
    expect(visible()).toEqual({ from: iso(ANCHOR), to: iso(ANCHOR + SLOTS * HOUR) });
  });

  it("the wheel zooms the visible range around the bar under the pointer; nothing is posted, brushed or rebuilt", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onBrush = vi.fn();
    render(<Host initial={scene()} onBrush={onBrush} />);
    const revision = (document.querySelector("[data-host-revision]") as HTMLElement).textContent;
    const candles = document.querySelectorAll("[data-candle]").length;
    fireEvent.wheel(hit("price", 4), { deltaY: -100 });
    expect(shown()).toMatch(/^bars \d+–\d+ of 21$/);
    expect(document.querySelectorAll("[data-candle]").length).toBeLessThan(candles);
    const zoomed = visible();
    expect(Date.parse(zoomed.from!)).toBeLessThanOrEqual(ANCHOR + 4 * HOUR);
    expect(Date.parse(zoomed.to!)).toBeGreaterThan(ANCHOR + 4 * HOUR);
    expect(Date.parse(zoomed.to!) - Date.parse(zoomed.from!)).toBeLessThan(SLOTS * HOUR);
    /* a step out widens it again, and enough steps show every bar */
    for (let step = 0; step < 6; step += 1) fireEvent.wheel(plot(), { deltaY: 100 });
    expect(shown()).toBe("all 21 bars");
    expect(visible()).toEqual({ from: iso(ANCHOR), to: iso(ANCHOR + SLOTS * HOUR) });
    expect(onBrush).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((document.querySelector("[data-host-revision]") as HTMLElement).textContent).toBe(revision);
  });

  it("Shift+drag on the price pane pans (grab: the pressed bar follows the pointer) and never brushes; a plain drag still brushes", () => {
    const onBrush = vi.fn();
    const onCursor = vi.fn();
    render(<Host initial={scene()} onBrush={onBrush} onCursor={onCursor} />);
    fireEvent.click(within(screen.getByRole("group", { name: "Chart view" })).getByRole("button", { name: "zoom in" }));
    const before = shown();
    const from = Number(/^bars (\d+)/.exec(before ?? "")![1]) - 1;
    const grab = from + 6;
    onCursor.mockClear();
    fireEvent.mouseDown(hit("price", grab), { shiftKey: true });
    expect(plot().getAttribute("data-chart-pan")).toBe("panning");
    fireEvent.mouseEnter(hit("price", grab - 2));
    /* dragging left by two bars shows two later bars */
    expect(shown()).toMatch(new RegExp(`^bars ${from + 3}–`));
    expect(visible().from).toBe(iso(ANCHOR + hourOf(from + 2) * HOUR));
    fireEvent.mouseUp(hit("price", grab));
    expect(plot().getAttribute("data-chart-pan")).toBe("idle");
    expect(onBrush).not.toHaveBeenCalled();
    expect(onCursor).not.toHaveBeenCalled();
    expect(document.querySelector("[data-brush-draft]")).toBeNull();
    /* the brush is unchanged: press on one bar, release on another */
    const range = shown();
    fireEvent.mouseDown(hit("price", from + 3));
    fireEvent.mouseUp(hit("price", from + 5));
    expect(onBrush).toHaveBeenCalledTimes(1);
    expect(shown()).toBe(range);
  });

  it("a plain drag on a pane without a brush (the target pane) pans; a click there still sets the cursor", () => {
    const onBrush = vi.fn();
    const onCursor = vi.fn();
    render(<Host initial={scene(true)} onBrush={onBrush} onCursor={onCursor} />);
    expect(document.querySelector('[data-chart-pane="pane-2"]')).not.toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Chart view" })).getByRole("button", { name: "zoom in" }));
    const from = Number(/^bars (\d+)/.exec(shown() ?? "")![1]) - 1;
    fireEvent.mouseDown(hit("pane-2", from + 2));
    fireEvent.mouseEnter(hit("pane-2", from + 3));
    /* dragging right by one bar shows one earlier bar */
    expect(shown()).toMatch(new RegExp(`^bars ${from}–`));
    fireEvent.mouseUp(hit("pane-2", from + 2));
    expect(onBrush).not.toHaveBeenCalled();
    onCursor.mockClear();
    fireEvent.mouseDown(hit("pane-2", from + 4));
    fireEvent.mouseUp(hit("pane-2", from + 4));
    expect(onCursor).toHaveBeenLastCalledWith(from + 4);
  });

  it("leaving the plot or releasing off the bars ends a pan; the keyboard view bar still works", () => {
    render(<Host initial={scene()} />);
    const bar = screen.getByRole("group", { name: "Chart view" });
    fireEvent.click(within(bar).getByRole("button", { name: "zoom in" }));
    const from = Number(/^bars (\d+)/.exec(shown() ?? "")![1]) - 1;
    fireEvent.mouseDown(hit("price", from + 4), { shiftKey: true });
    fireEvent.mouseLeave(plot());
    expect(plot().getAttribute("data-chart-pan")).toBe("idle");
    /* a release off the bars (on a pane head) ends it too */
    fireEvent.mouseDown(hit("price", from + 4), { shiftKey: true });
    fireEvent.mouseUp(document.querySelector('[data-chart-pane="price"] .an-cs-pane-head') as Element);
    expect(plot().getAttribute("data-chart-pan")).toBe("idle");
    fireEvent.click(within(bar).getByRole("button", { name: "all bars" }));
    expect(shown()).toBe("all 21 bars");
  });
});

/* ------------------------------------------------------------- timeframe */

describe("S12-P10 · timeframe control (QF-SH-27)", () => {
  it("without a switch from the screen it is a typed absence that says where the timeframe is set", () => {
    render(<Host initial={scene()} />);
    const control = screen.getByRole("button", { name: "Timeframe" }) as HTMLButtonElement;
    expect(control.disabled).toBe(true);
    const reason = document.getElementById(control.getAttribute("aria-describedby") ?? "") as HTMLElement;
    expect(reason.textContent).toBe(`Timeframe · ${TIMEFRAME_SET_ON_02}`);
    expect(reason.getAttribute("data-reason-kind")).toBe("PRECONDITION");
  });

  it("a switch shows the server's timeframe, sends only a chosen other one, and keeps showing the old one while pending", () => {
    const onSwitch = vi.fn();
    const base: ChartTimeframe = { kind: "SWITCH", current: "1h", options: ["1m", "5m", "15m", "30m", "1h", "4h", "1d"], state: { enabled: true, reason: null, detail: null, kind: null }, pending: false, refusal: null, onSwitch };
    const { rerender } = render(<Host initial={scene()} timeframe={base} />);
    const group = screen.getByRole("group", { name: "Timeframe" });
    expect(group.getAttribute("data-chart-timeframe")).toBe("1h");
    const select = within(group).getByRole("combobox", { name: "Timeframe" }) as HTMLSelectElement;
    expect(select.value).toBe("1h");
    const send = within(group).getByRole("button", { name: "Switch timeframe" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(select, { target: { value: "4h" } });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(onSwitch).toHaveBeenCalledWith("4h");
    rerender(<Host initial={scene()} timeframe={{ ...base, pending: true }} />);
    const pendingButton = within(screen.getByRole("group", { name: "Timeframe" })).getByRole("button", { name: "Switch timeframe" }) as HTMLButtonElement;
    expect(pendingButton.disabled).toBe(true);
    expect(pendingButton.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("group", { name: "Timeframe" }).getAttribute("data-chart-timeframe")).toBe("1h");
  });

  it("a closed gate is said in text with its kind; a refusal is said verbatim with its code and request id", () => {
    const base: ChartTimeframe = {
      kind: "SWITCH",
      current: "1h",
      options: ["1h", "4h"],
      state: { enabled: false, reason: "your role cannot do this here", detail: null, kind: "NOT_PERMITTED" },
      pending: false,
      refusal: null,
      onSwitch: () => undefined,
    };
    const { rerender } = render(<Host initial={scene()} timeframe={base} />);
    const group = screen.getByRole("group", { name: "Timeframe" });
    fireEvent.change(within(group).getByRole("combobox", { name: "Timeframe" }), { target: { value: "4h" } });
    const send = within(group).getByRole("button", { name: "Switch timeframe" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const reason = document.getElementById(send.getAttribute("aria-describedby") ?? "") as HTMLElement;
    expect(reason.textContent).toBe("Switch timeframe · your role cannot do this here");
    expect(reason.getAttribute("data-reason-kind")).toBe("NOT_PERMITTED");
    rerender(
      <Host
        initial={scene()}
        timeframe={{ ...base, state: { enabled: true, reason: null, detail: null, kind: null }, refusal: { code: "MARKET_RANGE_UNAVAILABLE", message: "The range is not available.", detail: "only 597 bars", requestId: "req_1" } }}
      />,
    );
    const alert = within(screen.getByRole("group", { name: "Timeframe" })).getByRole("alert");
    expect(alert.textContent).toBe("not switched · MARKET_RANGE_UNAVAILABLE · The range is not available. · only 597 bars · request_id req_1");
    expect(alert.getAttribute("data-timeframe-refusal")).toBe("MARKET_RANGE_UNAVAILABLE");
  });
});
