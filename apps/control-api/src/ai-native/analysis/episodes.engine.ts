/**
 * S3-B1 · candle_features.v1 and episodes.v1 in TypeScript, for the
 * synchronous `POST market-context/{ref}/episodes` path and the
 * `market.find_episodes` tool (bounded ≤ 8 192 bars per call, cursor beyond).
 * The Python worker implements the same definitions (documented on
 * `AI_NATIVE_CANDLE_FEATURES` in `session.contract.ts`).
 *
 * Pure functions: no clock, no I/O, no randomness. Prices are parsed from the
 * published decimal strings into doubles only to evaluate a feature; the bars
 * themselves are never rewritten, and a feature value leaves as the shortest
 * round-trip decimal string of the double. A feature that is undefined (a
 * zero range, a gap, a missing window) is `null`, never 0, and its bar is not
 * a candidate event.
 *
 * Episode rules (V11 §15.4, DX-98): candidate = a scanned bar whose feature
 * is defined; matched = a candidate meeting the predicate; overlap
 * NON_OVERLAPPING_FIRST_WINS drops a match whose binding index is within
 * `horizon_bars` (1 when no horizon) of the last kept event; censored = a kept
 * event whose forward bar (index + horizon) is not a scanned bar (censoring at
 * the scanned range end or at a gap); labeled = a kept, uncensored event whose
 * label is allowed (labels_allowed and the forward bar has closed by the
 * cutoff: t_open + interval_ms <= cutoff, so no label leaks the bar that
 * straddles the cutoff). Forward return = close[index + h] / close[index] - 1
 * (CLOSE_TO_CLOSE). A bar whose prices are inconsistent (low above the open or
 * close, high below them, negative volume) fails the scan typed
 * (`INPUT_BARS_INVALID`), as the worker does.
 */

import type {
  AiNativeBar,
  AiNativeBarGap,
  AiNativeCandleFeature,
  AiNativeEpisodeCounts,
  AiNativeEpisodeEvent,
  AiNativeEpisodePredicate,
  AiNativeOverlapPolicy,
  AiNativePredicateOp,
} from "../session.contract";

export const DEFAULT_FEATURE_WINDOW = 20;

interface NumericBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** True when the previous array element is the immediately preceding bar (no gap). */
  contiguous: boolean;
}

/** The shortest round-trip decimal of a finite double, or null (NaN / ±Infinity never leave). */
export function decimalOf(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Object.is(value, -0) ? "0" : String(value);
}

function numeric(bars: readonly AiNativeBar[], intervalMs: number): NumericBar[] {
  return bars.map((bar, index) => ({
    t: bar.t_open_utc_ms,
    o: Number(bar.open),
    h: Number(bar.high),
    l: Number(bar.low),
    c: Number(bar.close),
    v: Number(bar.volume),
    contiguous: index > 0 && bar.t_open_utc_ms - bars[index - 1]!.t_open_utc_ms === intervalMs,
  }));
}

/** Number of contiguous bars ending at `index` (inclusive). */
function runLengths(rows: readonly NumericBar[]): number[] {
  const out: number[] = [];
  for (let index = 0; index < rows.length; index += 1) out.push(rows[index]!.contiguous ? out[index - 1]! + 1 : 1);
  return out;
}

function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

/** One feature over every bar of a scan (same length as `bars`); null where undefined. */
export function computeFeature(
  feature: AiNativeCandleFeature,
  bars: readonly AiNativeBar[],
  intervalMs: number,
  window: number = DEFAULT_FEATURE_WINDOW,
): (number | null)[] {
  const rows = numeric(bars, intervalMs);
  const runs = runLengths(rows);
  const prevClose = (index: number): number | null => (rows[index]!.contiguous ? rows[index - 1]!.c : null);
  const ratio = (numerator: number, denominator: number): number | null => (denominator === 0 ? null : finite(numerator / denominator));
  const ret = (index: number): number | null => {
    const previous = prevClose(index);
    return previous === null ? null : ratio(rows[index]!.c, previous) === null ? null : rows[index]!.c / previous - 1;
  };
  const mean = (values: number[]): number => values.reduce((total, value) => total + value, 0) / values.length;
  return rows.map((row, index) => {
    const range = row.h - row.l;
    switch (feature) {
      case "body":
        return finite(row.c - row.o);
      case "range":
        return finite(range);
      case "body_ratio":
        return ratio(Math.abs(row.c - row.o), range);
      case "upper_wick_ratio":
        return ratio(row.h - Math.max(row.o, row.c), range);
      case "lower_wick_ratio":
        return ratio(Math.min(row.o, row.c) - row.l, range);
      case "return":
        return ret(index);
      case "gap": {
        const previous = prevClose(index);
        return previous === null ? null : finite(row.o - previous);
      }
      case "gap_pct": {
        const previous = prevClose(index);
        if (previous === null || previous === 0) return null;
        return finite(row.o / previous - 1);
      }
      case "true_range": {
        const previous = prevClose(index);
        return previous === null ? null : finite(Math.max(row.h, previous) - Math.min(row.l, previous));
      }
      case "rolling_volatility": {
        // `window` returns ending at the bar need `window + 1` contiguous bars.
        if (runs[index]! < window + 1) return null;
        const values: number[] = [];
        for (let k = index - window + 1; k <= index; k += 1) {
          const value = ret(k);
          if (value === null) return null;
          values.push(value);
        }
        const mu = mean(values);
        return finite(Math.sqrt(values.reduce((total, value) => total + (value - mu) ** 2, 0) / values.length));
      }
      case "rolling_volume_mean": {
        if (runs[index]! < window) return null;
        return finite(mean(rows.slice(index - window + 1, index + 1).map((item) => item.v)));
      }
      case "volume_ratio": {
        if (runs[index]! < window + 1) return null;
        return ratio(row.v, mean(rows.slice(index - window, index).map((item) => item.v)));
      }
      case "range_ratio": {
        if (runs[index]! < window + 1) return null;
        return ratio(range, mean(rows.slice(index - window, index).map((item) => item.h - item.l)));
      }
      default:
        return null;
    }
  });
}

export function comparePredicate(value: number, op: AiNativePredicateOp, threshold: number): boolean {
  switch (op) {
    case ">": return value > threshold;
    case "<": return value < threshold;
    case ">=": return value >= threshold;
    case "<=": return value <= threshold;
    case "==": return value === threshold;
    default: return false;
  }
}

/** The `window` param of a predicate (default 20, 2…512), or a typed refusal reason. */
export function predicateWindow(predicate: AiNativeEpisodePredicate): number | "INVALID_WINDOW" {
  const raw = predicate.params?.window;
  if (raw === undefined) return DEFAULT_FEATURE_WINDOW;
  const value = typeof raw === "number" ? raw : /^[0-9]{1,3}$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isInteger(value) && value >= 2 && value <= 512 ? value : "INVALID_WINDOW";
}

export interface EpisodeScanInput {
  bars: readonly AiNativeBar[];
  intervalMs: number;
  rangeStartUtcMs: number;
  predicate: AiNativeEpisodePredicate;
  window: number;
  overlapPolicy: AiNativeOverlapPolicy;
  horizonBars: number | null;
  labelsAllowed: boolean;
  cutoffUtcMs: number | null;
  /** Stop listing at this many kept events; the scan then ends at the bar after the last kept event. */
  eventsMax: number;
}

export interface EpisodeScanOutput {
  counts: AiNativeEpisodeCounts;
  events: AiNativeEpisodeEvent[];
  /** Bars actually scanned (a prefix of the input when the event cap stopped the scan). */
  barsScanned: number;
  /** True when the event cap stopped the scan before the last input bar. */
  stoppedEarly: boolean;
}

/** The first bar whose OHLCV is inconsistent, or null (same rule as the worker's INPUT_BARS_INVALID). */
export function firstInvalidBar(bars: readonly AiNativeBar[]): AiNativeBar | null {
  for (const bar of bars) {
    const o = Number(bar.open), h = Number(bar.high), l = Number(bar.low), c = Number(bar.close), v = Number(bar.volume);
    if (![o, h, l, c, v].every(Number.isFinite) || l > Math.min(o, c) || h < Math.max(o, c) || l > h || v < 0) return bar;
  }
  return null;
}

export class InvalidBarsError extends Error {
  constructor(readonly tOpenUtcMs: number) {
    super("INPUT_BARS_INVALID");
    this.name = "InvalidBarsError";
  }
}

/** episodes.v1 over one bounded scan. Deterministic for the same input; throws `InvalidBarsError` on an inconsistent bar. */
export function scanEpisodes(input: EpisodeScanInput): EpisodeScanOutput {
  const invalidBar = firstInvalidBar(input.bars);
  if (invalidBar) throw new InvalidBarsError(invalidBar.t_open_utc_ms);
  const values = computeFeature(input.predicate.feature, input.bars, input.intervalMs, input.window);
  const threshold = Number(input.predicate.value);
  const indexOf = (t: number) => Math.round((t - input.rangeStartUtcMs) / input.intervalMs);
  const span = input.horizonBars ?? 1;
  let candidate = 0;
  let matched = 0;
  let overlapDropped = 0;
  let lastKept: number | null = null;
  const kept: { position: number; index: number; value: number }[] = [];
  let scanned = input.bars.length;
  for (let position = 0; position < input.bars.length; position += 1) {
    const value = values[position];
    if (value === null || value === undefined) continue;
    candidate += 1;
    if (!comparePredicate(value, input.predicate.op, threshold)) continue;
    matched += 1;
    const index = indexOf(input.bars[position]!.t_open_utc_ms);
    if (input.overlapPolicy === "NON_OVERLAPPING_FIRST_WINS" && lastKept !== null && index < lastKept + span) {
      overlapDropped += 1;
      continue;
    }
    kept.push({ position, index, value });
    lastKept = index;
    if (kept.length >= input.eventsMax && position < input.bars.length - 1) {
      scanned = position + 1;
      break;
    }
  }
  // Forward labels only look inside the scanned prefix (censoring at the scanned range end, DX-98).
  const scannedByIndex = new Map<number, AiNativeBar>();
  for (const bar of input.bars.slice(0, scanned)) scannedByIndex.set(indexOf(bar.t_open_utc_ms), bar);
  let censored = 0;
  let labeled = 0;
  const events: AiNativeEpisodeEvent[] = kept.map((item) => {
    const bar = input.bars[item.position]!;
    const event: AiNativeEpisodeEvent = { t_utc_ms: bar.t_open_utc_ms, index: item.index, feature_value: decimalOf(item.value)! };
    if (input.horizonBars === null) return event;
    const forwardBar = scannedByIndex.get(item.index + input.horizonBars);
    if (!forwardBar) {
      censored += 1;
      return { ...event, forward: { horizon_bars: input.horizonBars, price_definition: "CLOSE_TO_CLOSE", return: null, label_available: false } };
    }
    const allowed = input.labelsAllowed && (input.cutoffUtcMs === null || forwardBar.t_open_utc_ms + input.intervalMs <= input.cutoffUtcMs);
    const start = Number(bar.close);
    const value = allowed && start !== 0 ? decimalOf(Number(forwardBar.close) / start - 1) : null;
    if (value !== null) labeled += 1;
    return { ...event, forward: { horizon_bars: input.horizonBars, price_definition: "CLOSE_TO_CLOSE", return: value, label_available: value !== null } };
  });
  return {
    counts: { candidate, matched, eligible: kept.length, labeled, censored, overlap_dropped: overlapDropped },
    events,
    barsScanned: scanned,
    stoppedEarly: scanned < input.bars.length,
  };
}

/** Gaps between consecutive bars of a scan and before / after it inside `[start, end)`. */
export function gapsWithin(bars: readonly AiNativeBar[], intervalMs: number, startUtcMs: number, endExclusiveUtcMs: number): AiNativeBarGap[] {
  const gaps: AiNativeBarGap[] = [];
  let expected = startUtcMs;
  for (const bar of bars) {
    if (bar.t_open_utc_ms > expected) {
      gaps.push({ start_inclusive_utc_ms: expected, end_exclusive_utc_ms: bar.t_open_utc_ms, missing_bars: Math.round((bar.t_open_utc_ms - expected) / intervalMs) });
    }
    expected = bar.t_open_utc_ms + intervalMs;
  }
  if (expected < endExclusiveUtcMs) {
    gaps.push({ start_inclusive_utc_ms: expected, end_exclusive_utc_ms: endExclusiveUtcMs, missing_bars: Math.round((endExclusiveUtcMs - expected) / intervalMs) });
  }
  return gaps.slice(0, 256);
}
