import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CurrentSourceObservation } from "./replayClient";
import {
  buildReplayMicrostructureReport,
  classifyReplayRegimes,
  computeBollingerBands,
  computeEma,
  computeRsi,
  computeVwap,
  extractMicrostructureEvents,
  filterMicrostructureEvents,
  FULLSET_MICRO_FILTER,
} from "./replayMicrostructure";
import { ReplayMicrostructurePanel } from "./ReplayMicrostructurePanel";

afterEach(cleanup);

function makeRows(count = 40): CurrentSourceObservation[] {
  const start = Date.UTC(2025, 0, 1, 0, 0);
  const out: CurrentSourceObservation[] = [];
  let eq = 20000;
  let price = 60000;
  for (let i = 0; i < count; i++) {
    const ret = i % 5 === 0 ? -0.008 : 0.005;
    eq = Number((eq * (1 + ret)).toFixed(2));
    price = Number((price * (1 + ret)).toFixed(2));
    const isTransition = i === 4 || i === 12 || i === 22 || i === 32;
    const posAfter = i >= 32 ? 0 : i >= 22 ? -0.5 : i >= 12 ? 0.5 : i >= 4 ? 1 : 0;
    const posBefore = i === 0 ? 0 : Number(out[i - 1]!.accepted_position);
    out.push({
      source_ordinal: i,
      source_index_utc: new Date(start + i * 3600_000).toISOString(),
      at_utc_ms: start + i * 3600_000,
      equity: String(eq),
      return_fraction: String(ret),
      accepted_position: String(posAfter),
      drawdown_fraction: String(ret < 0 ? 0.06 : 0.01),
      signal_target: String(posAfter),
      bar: {
        candle: {
          open: String(price - 50),
          high: String(price + 120),
          low: String(price - 110),
          close: String(price),
          volume: String(100 + i * 5),
        },
        fee: isTransition ? "2.50" : "0",
        turnover: isTransition ? "5000" : "0",
        funding: "0",
        rejected_orders: 0,
        position_before: String(posBefore),
        transition: isTransition,
        fold_id: i < 20 ? "fold_001" : "fold_002",
        checkpoint: { cumulative_fee: "10", cumulative_turnover: "20000", cumulative_funding: "0" },
      },
      playback_cursor: `cur_${i}`,
    } as unknown as CurrentSourceObservation);
  }
  return out;
}

describe("TradingView indicators and regime/microstructure calculators", () => {
  it("computes EMA, Bollinger Bands, VWAP, and RSI cleanly over observation rows", () => {
    const rows = makeRows(40);
    const ema = computeEma(rows, 20);
    expect(ema).toHaveLength(40);
    const bb = computeBollingerBands(rows, 20, 2);
    expect(bb.middle).toHaveLength(21);
    expect(bb.upper[0]!.value).toBeGreaterThan(bb.middle[0]!.value);
    expect(bb.lower[0]!.value).toBeLessThan(bb.middle[0]!.value);
    const vwap = computeVwap(rows);
    expect(vwap).toHaveLength(40);
    const rsi = computeRsi(rows, 14);
    expect(rsi.length).toBeGreaterThan(10);
    expect(rsi.every((p) => p.value >= 0 && p.value <= 100)).toBe(true);
  });

  it("extracts fullset events, filters by multi-axis criteria, and aggregates report", () => {
    const rows = makeRows(40);
    const regimes = classifyReplayRegimes(rows);
    expect(regimes.size).toBe(40);

    const events = extractMicrostructureEvents(rows, null, null);
    expect(events).toHaveLength(4);
    expect(filterMicrostructureEvents(events, FULLSET_MICRO_FILTER)).toHaveLength(4);

    const longsOnly = filterMicrostructureEvents(events, { ...FULLSET_MICRO_FILTER, side: "LONG" });
    expect(longsOnly.every((e) => e.side === "LONG")).toBe(true);

    const report = buildReplayMicrostructureReport(rows, events, { fee: "10.00", turnover: "20000" });
    expect(report.totalEvents).toBe(4);
    expect(report.totalFees).toBeCloseTo(10, 2);
    expect(report.bySide.length).toBeGreaterThanOrEqual(2);
    expect(report.byRegime.length).toBeGreaterThanOrEqual(1);
  });
});

describe("ReplayMicrostructurePanel UI", () => {
  it("defaults to fullset, filters by side/regime, resets, and calls onSeekBar on row click", () => {
    const rows = makeRows(40);
    const onSeekBar = vi.fn();
    render(
      <ReplayMicrostructurePanel
        rows={rows}
        modeLabel="Mode 5 Full-Set"
        onSeekBar={onSeekBar}
      />,
    );

    expect(document.querySelectorAll("[data-micro-row]")).toHaveLength(4);
    expect(document.querySelector("[data-replay-micro-report]")).not.toBeNull();

    fireEvent.change(document.querySelector('[data-micro-filter="side"]') as HTMLSelectElement, {
      target: { value: "SHORT" },
    });
    expect(document.querySelectorAll("[data-micro-row]")).toHaveLength(1);

    fireEvent.click(document.querySelector('[data-action="reset-micro-fullset"]') as HTMLElement);
    expect(document.querySelectorAll("[data-micro-row]")).toHaveLength(4);

    fireEvent.click(document.querySelector("[data-micro-row]") as HTMLElement);
    expect(onSeekBar).toHaveBeenCalledTimes(1);
    expect(onSeekBar).toHaveBeenCalledWith(4);
  });
});
