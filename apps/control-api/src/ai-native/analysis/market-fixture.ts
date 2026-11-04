/**
 * S3-B1 (DX-92) · the FIXTURE market source `fixture-600 · seed 20261008`
 * (the snapshot the hi-fi names). Served only behind
 * `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`, labelled `source_kind: FIXTURE` on
 * every bar, binding and receipt; it is synthetic and never presented as a
 * market's history.
 *
 * 600 bar slots of the binding's timeframe from 2024-02-01T00:00:00Z
 * (1706745600000); slots 300, 301 and 302 are missing on purpose (a known
 * gap, so the gap path is exercised). Prices are integer ticks of 0.01 from a
 * seeded mulberry32 walk starting at 42000.00, printed as exact decimal
 * strings; volume is integer thousandths. Pure and deterministic: the same
 * timeframe always yields byte-identical bars and the same digest.
 */

import { sha256Digest } from "../context/canonical";
import type { AiNativeBar } from "../session.contract";

export const FIXTURE_SNAPSHOT_REF = "fixture-600 · seed 20261008";
export const FIXTURE_SEED = 20261008;
export const FIXTURE_ANCHOR_UTC_MS = 1_706_745_600_000;
export const FIXTURE_SLOTS = 600;
export const FIXTURE_MISSING_SLOTS: readonly number[] = Object.freeze([300, 301, 302]);

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function ticks(value: number): string {
  const whole = Math.floor(value / 100);
  const cents = value % 100;
  return `${whole}.${cents < 10 ? "0" : ""}${cents}`;
}

function thousandths(value: number): string {
  const whole = Math.floor(value / 1000);
  const rest = value % 1000;
  return `${whole}.${String(rest).padStart(3, "0")}`;
}

const cache = new Map<number, { bars: AiNativeBar[]; digest: string }>();

/** Every bar of the fixture snapshot at one interval (597 bars: 600 slots minus the known gap). */
export function fixtureBars(intervalMs: number): { bars: AiNativeBar[]; digest: string } {
  const hit = cache.get(intervalMs);
  if (hit) return hit;
  const random = mulberry32(FIXTURE_SEED);
  const missing = new Set(FIXTURE_MISSING_SLOTS);
  const bars: AiNativeBar[] = [];
  let close = 4_200_000;
  for (let slot = 0; slot < FIXTURE_SLOTS; slot += 1) {
    const open = close;
    const drift = (random() - 0.5) * 0.02;
    close = Math.max(100, Math.round(open * (1 + drift)));
    const high = Math.max(open, close) + Math.floor(random() * 0.004 * open);
    const low = Math.max(1, Math.min(open, close) - Math.floor(random() * 0.004 * open));
    const volume = 100_000 + Math.floor(random() * 900_000);
    if (missing.has(slot)) continue;
    bars.push({
      t_open_utc_ms: FIXTURE_ANCHOR_UTC_MS + slot * intervalMs,
      open: ticks(open),
      high: ticks(high),
      low: ticks(low),
      close: ticks(close),
      volume: thousandths(volume),
      source_kind: "FIXTURE",
    });
  }
  const value = { bars, digest: sha256Digest(bars) };
  cache.set(intervalMs, value);
  return value;
}

/** First and last available open time of the fixture at one interval. */
export function fixtureAvailability(intervalMs: number): { first: number; lastOpen: number; endExclusive: number } {
  return {
    first: FIXTURE_ANCHOR_UTC_MS,
    lastOpen: FIXTURE_ANCHOR_UTC_MS + (FIXTURE_SLOTS - 1) * intervalMs,
    endExclusive: FIXTURE_ANCHOR_UTC_MS + FIXTURE_SLOTS * intervalMs,
  };
}
