/**
 * W3A (QF-SH-26) · the brushed range on 03 Refine and 04 Verify.
 *
 * A brush (a plain drag on the price pane, or `range from this bar` /
 * `range to this bar`) is the reader's selection: a band on the chart and
 * the `@selected-range` chip of the composer (hi-fi 03 / 04 composers list
 * it). It is view state until the person sends a message that names the
 * chip: the composer then pins it through the same `context.update` the
 * other chips use (S12-A3I, QF-SH-16), as the RANGE ref 02 pins
 * (`rangeRef`, UI_SELECTION `range:<binding>:<start>:<end>`), replacing the
 * range the session pinned before. A range the session already pins on this
 * binding is drawn when the reader has not brushed one, so a reload shows the
 * server's own pin.
 *
 * What this file never does: write anything itself, pin on a brush, or name a
 * range of another binding.
 */

import type { AiNativeMarketBinding, ContextRef } from "../api/types";
import type { ComposerChip } from "../screens/StartResearch";
import { pinnedRangeOf, rangeRef, rangeShort, rangeText } from "../state/writeIndicator";
import type { ChartSelection } from "./chartScene";

export const SELECTED_RANGE_NONE = "@selected-range · no selection · drag on the price pane, or range from / to this bar";

/** The range drawn: the reader's brush, else the one the session pins on this binding; null without a binding. */
export function shownRange(brushed: ChartSelection | null, pins: readonly ContextRef[], binding: AiNativeMarketBinding | null): { range: ChartSelection; pinned: boolean } | null {
  if (binding === null) return null;
  if (brushed !== null) {
    const pinned = pinnedRangeOf(pins, binding.binding_ref);
    return { range: brushed, pinned: pinned !== null && pinned.start_inclusive_utc_ms === brushed.start_inclusive_utc_ms && pinned.end_exclusive_utc_ms === brushed.end_exclusive_utc_ms };
  }
  const pinned = pinnedRangeOf(pins, binding.binding_ref);
  return pinned ? { range: { ...pinned, snapshot_ref: binding.snapshot.ref }, pinned: true } : null;
}

/** The composer chip: on when a range is drawn; Send pins it first (the composer's own chip path). */
export function selectedRangeChip(brushed: ChartSelection | null, pins: readonly ContextRef[], binding: AiNativeMarketBinding | null): ComposerChip {
  const shown = shownRange(brushed, pins, binding);
  return {
    label: "@selected-range",
    title: () =>
      shown && binding
        ? `@selected-range → ${rangeText(shown.range)} · snapshot ${binding.snapshot.ref} · ${shown.pinned ? "pinned in this session" : "not pinned · Send with @selected-range pins it first · context.update"}`
        : SELECTED_RANGE_NONE,
    on: () => shown !== null,
    resolve: () => (shown && binding ? [rangeRef(binding.binding_ref, shown.range)] : []),
  };
}

/** The line under the chart status: the range in words, pinned or not, and `Clear selection` for a brush (view state only). */
export function SelectedRangeLine({ brushed, pins, binding, onClear }: {
  brushed: ChartSelection | null;
  pins: readonly ContextRef[];
  binding: AiNativeMarketBinding | null;
  onClear: () => void;
}) {
  const shown = shownRange(brushed, pins, binding);
  if (shown === null) return null;
  return (
    <span className="inline-flex items-center mono" style={{ gap: 4 }} data-selected-range-line={shown.pinned ? "pinned" : "brushed"}>
      <span className={`an-chip ${shown.pinned ? "teal" : "gold"}`} data-selected-range title={selectedRangeChip(brushed, pins, binding).title(null, pins)}>
        @selected-range · {rangeShort(shown.range)}
        {shown.pinned ? " · pinned" : " · not pinned"}
      </span>
      {brushed !== null ? (
        <button type="button" className="an-btn quiet" title="clears the brushed range on this chart · view state · a pinned range stays pinned" onClick={onClear}>
          Clear selection
        </button>
      ) : null}
    </span>
  );
}
