/**
 * AI Native Loop — 02 market-only candle pane (spec 02 §6 `bars, selected
 * range`, §8.1 gaps shown as absence; S3-B1 bars page).
 *
 * A minimal SVG pane under Portal tokens: one candle per bar of the page at
 * its own UTC slot, so a gap is an empty stretch with a hatched band and a
 * title naming the missing bars (never filled, never interpolated). Why not
 * the Research candle chart: `FixedCandleChart` / `WindowFillCandles` are
 * bound to the replay transport and its observation rows (playhead, fills,
 * protective levels) and load the canvas chart library lazily; this pane has
 * none of those facts, only bars (Reuse report, S3-A1).
 *
 * Geometry only: prices are read as numbers to place a candle on the y axis;
 * every printed value (inspector, title, text alternative) is the bar's own
 * decimal string. The `#index` alias is display only; the range the reader
 * picks is two UTC times `[start inclusive, end exclusive)`.
 *
 * Picking a range (rail `Rectangle`): with the tool on, the first click
 * anchors a bar and the second closes the range; the screen pins it through
 * `context.update`. Hover sets the inspector bar. Nothing here writes.
 */

import type { AiNativeBar, AiNativeBarsPage, AiNativeUtcRange } from "../api/types";
import { rangeText } from "../state/writeIndicator";

const SLOT = 6;
const HEIGHT = 240;
const PAD = 8;

function num(value: string): number {
  return Number(value);
}

export function MarketPane({
  page,
  range,
  anchor,
  selecting,
  onBar,
  onHover,
}: {
  page: AiNativeBarsPage;
  /** The range drawn as the selection overlay (pinned, or the one being picked). */
  range: AiNativeUtcRange | null;
  /** The first bar of a range being picked. */
  anchor: AiNativeBar | null;
  selecting: boolean;
  onBar: (bar: AiNativeBar) => void;
  onHover: (bar: AiNativeBar | null) => void;
}) {
  const bars = page.bars;
  if (bars.length === 0) {
    return (
      <div className="an-chart-empty" data-market-empty>
        <span className="an-absent">no bars in this page · {page.reason_code ?? "the source published none for this range"}</span>
      </div>
    );
  }
  const first = bars[0].t_open_utc_ms;
  const interval = page.interval_ms;
  const slots = Math.floor((bars[bars.length - 1].t_open_utc_ms - first) / interval) + 1;
  const x = (at: number) => PAD + Math.floor((at - first) / interval) * SLOT;
  let low = Infinity;
  let high = -Infinity;
  for (const bar of bars) {
    low = Math.min(low, num(bar.low));
    high = Math.max(high, num(bar.high));
  }
  const span = high > low ? high - low : 1;
  const y = (price: number) => PAD + ((high - price) / span) * (HEIGHT - 2 * PAD);
  const width = PAD * 2 + slots * SLOT;
  const alt = `${page.symbol} ${page.timeframe} · ${bars.length} bars · ${rangeText(page.range)} · ${page.gaps.length} gaps listed · ${page.source_kind} · coverage ${page.coverage}`;

  return (
    <svg
      className={`an-market-svg ${selecting ? "selecting" : ""}`.trim()}
      viewBox={`0 0 ${width} ${HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={alt}
      data-market-pane
      onMouseLeave={() => onHover(null)}
    >
      <title>{alt}</title>
      {page.gaps.map((gap) => (
        <rect
          key={`gap-${gap.start_inclusive_utc_ms}`}
          className="an-market-gap"
          x={x(gap.start_inclusive_utc_ms)}
          y={0}
          width={Math.max(SLOT, Math.floor((gap.end_exclusive_utc_ms - gap.start_inclusive_utc_ms) / interval) * SLOT)}
          height={HEIGHT}
          data-gap={gap.start_inclusive_utc_ms}
        >
          <title>{`gap · ${rangeText(gap)} · ${gap.missing_bars} missing bars · never filled`}</title>
        </rect>
      ))}
      {range ? (
        <rect
          className="an-market-range"
          x={x(Math.max(range.start_inclusive_utc_ms, first))}
          y={0}
          width={Math.max(SLOT, Math.ceil((range.end_exclusive_utc_ms - Math.max(range.start_inclusive_utc_ms, first)) / interval) * SLOT)}
          height={HEIGHT}
          data-range-overlay
        />
      ) : null}
      {bars.map((bar, index) => {
        const open = num(bar.open);
        const close = num(bar.close);
        const up = close >= open;
        const left = x(bar.t_open_utc_ms);
        const top = y(Math.max(open, close));
        const body = Math.max(1, y(Math.min(open, close)) - top);
        return (
          <g
            key={bar.t_open_utc_ms}
            className={`an-candle ${up ? "up" : "down"} ${anchor?.t_open_utc_ms === bar.t_open_utc_ms ? "anchor" : ""}`.trim()}
            data-bar-index={index}
            onMouseEnter={() => onHover(bar)}
            onClick={() => onBar(bar)}
          >
            <rect className="hit" x={left} y={0} width={SLOT} height={HEIGHT} />
            <line className="wick" x1={left + SLOT / 2} x2={left + SLOT / 2} y1={y(num(bar.high))} y2={y(num(bar.low))} />
            <rect className="body" x={left + 1} y={top} width={SLOT - 2} height={body} />
          </g>
        );
      })}
    </svg>
  );
}
