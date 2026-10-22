/**
 * AI Native Loop — chart fit (S4-A1 F-05a, PV8 #2). Pure: the pane heights
 * the SVG renderer draws when the plot region is smaller or larger than the
 * scene's nominal heights (240 / 110). Weights are the scene heights; a pane
 * never drops below a readable minimum — below that the plot scrolls while
 * the legend row and the keyboard cursor buttons stay outside the scroll.
 *
 * What this file never does: touch the scene (no revision bump, no digest),
 * or measure anything itself (the renderer passes the measured height).
 */

export const PANE_HEAD_PX = 18;
export const PANE_GAP_PX = 4;
export const PANE_MIN_PX: Record<string, number> = { price: 72, ratio: 40, notional: 40 };

export function fitPaneHeights(
  panes: readonly { pane_id: string; unit: string; height_px: number }[],
  availablePx: number,
  /** F-06: the measured pane head rows + gaps (heads wrap at 1280); the estimate when not measured. */
  chromePx: number | null = null,
): { heights: Record<string, number>; scroll: boolean } {
  const chrome = chromePx ?? panes.length * PANE_HEAD_PX + Math.max(0, panes.length - 1) * PANE_GAP_PX;
  const room = Math.floor(availablePx - chrome);
  const mins = panes.map((pane) => PANE_MIN_PX[pane.unit] ?? 40);
  const minSum = mins.reduce((a, b) => a + b, 0);
  const heights: Record<string, number> = {};
  if (room < minSum) {
    panes.forEach((pane, at) => (heights[pane.pane_id] = mins[at]));
    return { heights, scroll: true };
  }
  const weight = panes.reduce((a, pane) => a + pane.height_px, 0) || 1;
  let left = room;
  panes.forEach((pane, at) => {
    const share = at === panes.length - 1 ? left : Math.floor((room * pane.height_px) / weight);
    const height = Math.max(mins[at], share);
    heights[pane.pane_id] = height;
    left -= height;
  });
  /* A minimum taken from a later pane's share: give it back from the largest pane. */
  const total = Object.values(heights).reduce((a, b) => a + b, 0);
  if (total > room) {
    const largest = panes.reduce((best, pane) => (heights[pane.pane_id] > heights[best.pane_id] ? pane : best), panes[0]);
    heights[largest.pane_id] -= total - room;
  }
  return { heights, scroll: false };
}

/** The chrome around the plot region inside `.an-chart` (one legend row, the inspector, two gaps), for layout checks. */
export const LEGEND_ROW_PX = 26;
export const INSPECTOR_PX = 54;
export const CHART_GAP_PX = 6;

/** The plot region a chart container of `containerPx` leaves (the renderer measures it; tests use this estimate). */
export function plotRoomOf(containerPx: number): number {
  return containerPx - LEGEND_ROW_PX - INSPECTOR_PX - 2 * CHART_GAP_PX;
}
