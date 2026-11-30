/**
 * AI Native Loop — shared chart geometry (extracted from the S3 `MarketPane`,
 * S4-A3). One UTC slot per bar interval, so a gap is an empty stretch of
 * slots; a price or value is read as a number for placement only and is
 * never printed from here (every printed value is the source's own string).
 *
 * What this file never does: format a number, fill or interpolate a gap,
 * place an absent value at 0.
 */

/** Width of one bar slot in viewBox units. */
export const SLOT = 6;
/** Height of the market pane in viewBox units (the S3 pane). */
export const MARKET_HEIGHT = 240;
/** Inner padding of a pane in viewBox units. */
export const PAD = 8;

/** A published decimal string as a number, for placement only. Non-finite → null. */
export function placement(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The UTC slot axis: `first` = anchor of slot 0, one slot per `interval`. */
export interface SlotAxis {
  first: number;
  interval: number;
  slots: number;
  /** Slot number of a UTC time (floor). */
  slotOf(at: number): number;
  /** Left edge of the slot that holds `at`. */
  x(at: number): number;
  width: number;
}

export function slotAxis(first: number, last: number, interval: number): SlotAxis {
  const slotOf = (at: number) => Math.floor((at - first) / interval);
  const slots = slotOf(last) + 1;
  return {
    first,
    interval,
    slots,
    slotOf,
    x: (at: number) => PAD + slotOf(at) * SLOT,
    width: PAD * 2 + slots * SLOT,
  };
}

/** Linear y placement of a value between `low` and `high` inside `height` (top = high). */
export function valueScale(low: number, high: number, height: number): (value: number) => number {
  const span = high > low ? high - low : 1;
  return (value: number) => PAD + ((high - value) / span) * (height - 2 * PAD);
}

/** Low and high of the bars, for placement. */
export function barsExtent(bars: readonly { low: string; high: string }[]): { low: number; high: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const bar of bars) {
    low = Math.min(low, Number(bar.low));
    high = Math.max(high, Number(bar.high));
  }
  return { low, high };
}

/** Width of a gap band: at least one slot. */
export function gapWidth(gap: { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number }, interval: number): number {
  return Math.max(SLOT, Math.floor((gap.end_exclusive_utc_ms - gap.start_inclusive_utc_ms) / interval) * SLOT);
}

/** x and width of a `[start, end)` range overlay clipped to the first slot: at least one slot. */
export function rangeBand(
  range: { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number },
  axis: Pick<SlotAxis, "first" | "interval" | "x">,
): { x: number; width: number } {
  const start = Math.max(range.start_inclusive_utc_ms, axis.first);
  return { x: axis.x(start), width: Math.max(SLOT, Math.ceil((range.end_exclusive_utc_ms - start) / axis.interval) * SLOT) };
}

/** Candle placement inside its slot. */
export function candle(
  bar: { open: string; high: string; low: string; close: string },
  left: number,
  y: (value: number) => number,
): { up: boolean; top: number; body: number; wickX: number; wickTop: number; wickBottom: number } {
  const open = Number(bar.open);
  const close = Number(bar.close);
  const top = y(Math.max(open, close));
  return {
    up: close >= open,
    top,
    body: Math.max(1, y(Math.min(open, close)) - top),
    wickX: left + SLOT / 2,
    wickTop: y(Number(bar.high)),
    wickBottom: y(Number(bar.low)),
  };
}

/**
 * Runs of drawable points: consecutive slots that carry a value. A null value
 * (WARMUP) or a missing slot (gap) ends the run; nothing is bridged or drawn at 0.
 */
export function valueRuns<T extends { anchor_utc_ms: number; value: string | null }>(
  points: readonly T[],
  interval: number,
  sampled: { gaps: readonly { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number }[] } | null = null,
): T[][] {
  const runs: T[][] = [];
  let run: T[] = [];
  let last: number | null = null;
  /* A sampled layer skips rows on purpose: only a published gap between two kept rows ends its run. */
  const gapBetween = (from: number, to: number) => (sampled?.gaps ?? []).some((gap) => gap.start_inclusive_utc_ms > from && gap.start_inclusive_utc_ms < to);
  for (const point of [...points].sort((a, b) => a.anchor_utc_ms - b.anchor_utc_ms)) {
    const drawable = placement(point.value) !== null;
    const contiguous = last !== null && (sampled ? !gapBetween(last, point.anchor_utc_ms) : point.anchor_utc_ms - last === interval);
    if (!drawable || !contiguous) {
      if (run.length > 0) runs.push(run);
      run = [];
    }
    if (drawable) run.push(point);
    last = point.anchor_utc_ms;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** SVG path of a step line over one run: each value holds across its slot, then steps to the next. */
export function stepPath(run: readonly { anchor_utc_ms: number; value: string | null }[], x: (at: number) => number, y: (value: number) => number): string {
  return run
    .map((point, at) => {
      const left = x(point.anchor_utc_ms);
      const top = y(placement(point.value) as number);
      return `${at === 0 ? `M${left} ${top}` : `H${left} V${top}`} H${left + SLOT}`;
    })
    .join(" ");
}

/** SVG path of a plain line over one run, through the slot centres. */
export function linePath(run: readonly { anchor_utc_ms: number; value: string | null }[], x: (at: number) => number, y: (value: number) => number): string {
  return run.map((point, at) => `${at === 0 ? "M" : "L"}${x(point.anchor_utc_ms) + SLOT / 2} ${y(placement(point.value) as number)}`).join(" ");
}
