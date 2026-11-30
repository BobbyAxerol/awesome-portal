/**
 * A3 U-R5 · `research.dataset-bars.v1`, one bounded bar read of the private
 * portal-api adapter (`GET /internal/research/dataset-bars`).
 *
 * Crypto UTC only: `t_open_utc_ms` is the bar open, a bar covers
 * `[t, t + interval_ms)` and is selected by its open time in the section's
 * `[start, end)`. Bars are closed (interval end at or before `as_of`), strictly
 * increasing and aligned; gaps are listed, never filled; the unclosed tail is
 * named, not called missing. Warmup is its own section that ends where the
 * viewport starts. The schema re-checks every one of these, so a drifted
 * adapter is refused rather than shown.
 */

import { z } from "zod";

const Ms = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const Decimal = z.string().min(1).max(64).regex(/^-?[0-9]+(\.[0-9]+)?$/);
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const DATASET_BARS_SECTION_MAX = 2_048;

const Bar = z.object({ t_open_utc_ms: Ms, open: Decimal, high: Decimal, low: Decimal, close: Decimal, volume: Decimal }).strict();
const Gap = z.object({ start_inclusive_utc_ms: Ms, end_exclusive_utc_ms: Ms, missing_bars: z.number().int().min(1).max(10_000_000) }).strict();
const Section = { start_utc_ms: Ms, end_exclusive_utc_ms: Ms, bars: z.array(Bar).max(DATASET_BARS_SECTION_MAX), gaps: z.array(Gap).max(DATASET_BARS_SECTION_MAX) };

export const ResearchDatasetBarsSchema = z.object({
  schema_version: z.literal("research.dataset-bars.v1"),
  dataset_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/),
  symbol: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/),
  timeframe: z.string().regex(/^[1-9][0-9]*(?:m|min|h|d|D)$/),
  interval_ms: z.number().int().min(60_000).max(86_400_000),
  clock: z.object({
    basis: z.literal("UTC_FIXED_INTERVAL_OPEN_TIME_V1"),
    interval_convention: z.literal("OPEN_TIME_HALF_OPEN_V1"),
    closed_bar_policy: z.literal("INTERVAL_END_AT_OR_BEFORE_AS_OF_V1"),
    as_of_utc_ms: Ms,
  }).strict(),
  source: z.object({
    source_digest: Digest,
    dataset_release_id: z.string().min(1).max(128).nullable(),
    reader_version: z.string().min(1).max(64).nullable(),
  }).strict(),
  units: z.object({
    state: z.literal("NOT_PUBLISHED"),
    reason_code: z.literal("HMD_READER_UNITS_NOT_PUBLISHED"),
    value_encoding: z.literal("FLOAT64_SHORTEST_DECIMAL_V1"),
  }).strict(),
  warmup: z.object({ ...Section, requested_bars: z.number().int().min(0).max(DATASET_BARS_SECTION_MAX) }).strict(),
  viewport: z.object({
    ...Section,
    truncated: z.boolean(),
    next_start_utc_ms: Ms.nullable(),
    unclosed_from_utc_ms: Ms.nullable(),
  }).strict(),
  reason_code: z.literal("DATASET_BARS_NONE_IN_WINDOW").nullable(),
  content_digest: Digest,
}).strict().superRefine((value, context) => {
  const bad = (message: string) => context.addIssue({ code: z.ZodIssueCode.custom, message });
  const step = value.interval_ms;
  const { warmup, viewport } = value;
  if (warmup.end_exclusive_utc_ms !== viewport.start_utc_ms || warmup.start_utc_ms > warmup.end_exclusive_utc_ms
    || viewport.start_utc_ms >= viewport.end_exclusive_utc_ms
    || (warmup.end_exclusive_utc_ms - warmup.start_utc_ms) !== warmup.requested_bars * step) bad("sections do not tile");
  if ((viewport.next_start_utc_ms !== null) !== viewport.truncated
    || viewport.next_start_utc_ms !== null && viewport.next_start_utc_ms !== viewport.end_exclusive_utc_ms) bad("continuation is inconsistent");
  const closedEnd = viewport.unclosed_from_utc_ms ?? viewport.end_exclusive_utc_ms;
  if (viewport.unclosed_from_utc_ms !== null && (viewport.unclosed_from_utc_ms >= viewport.end_exclusive_utc_ms
    || viewport.unclosed_from_utc_ms > value.clock.as_of_utc_ms)) bad("unclosed tail is inconsistent");
  for (const [section, start, end] of [[warmup, warmup.start_utc_ms, Math.min(warmup.end_exclusive_utc_ms, closedEnd)], [viewport, viewport.start_utc_ms, closedEnd]] as const) {
    if (start % step !== 0 || section.end_exclusive_utc_ms % step !== 0) bad("section edges are not on the interval");
    let previous = -1;
    const present = new Set<number>();
    for (const bar of section.bars) {
      if (bar.t_open_utc_ms <= previous || bar.t_open_utc_ms % step !== 0 || bar.t_open_utc_ms < start || bar.t_open_utc_ms + step > end
        || bar.t_open_utc_ms + step > value.clock.as_of_utc_ms) bad("bars are not ordered, unique, aligned and closed inside their section");
      previous = bar.t_open_utc_ms;
      present.add(bar.t_open_utc_ms);
    }
    // The gaps are exactly the missing slots of the closed range: no fill, no hidden hole.
    let missing = 0;
    for (const gap of section.gaps) {
      if (gap.start_inclusive_utc_ms < start || gap.end_exclusive_utc_ms > end
        || gap.end_exclusive_utc_ms - gap.start_inclusive_utc_ms !== gap.missing_bars * step) bad("gap is inconsistent");
      for (let t = gap.start_inclusive_utc_ms; t < gap.end_exclusive_utc_ms; t += step) if (present.has(t)) bad("a gap covers a bar");
      missing += gap.missing_bars;
    }
    if (end > start && section.bars.length + missing !== (end - start) / step) bad("bars and gaps do not cover the closed range");
  }
  if (value.reason_code !== null && viewport.bars.length > 0) bad("an empty-read reason with bars");
});

export type ResearchDatasetBars = z.infer<typeof ResearchDatasetBarsSchema>;

export interface ResearchDatasetBarsQuery {
  dataset_id: string;
  symbol: string;
  timeframe: string;
  start_utc_ms: number;
  end_exclusive_utc_ms: number;
  warmup_bars: number;
  max_bars: number;
  expected_source_digest: string | null;
}
