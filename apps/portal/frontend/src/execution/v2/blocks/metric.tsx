/**
 * One metric, printed: the single place a boundary `Metric` becomes text.
 *
 * - the digits come from `formatExact` (via `readMetric`), never from `Number`;
 * - the exact original rides on `title` and `data-full` so copy and hover see
 *   what the source published, not the display scale;
 * - an absence prints its state word and reason, never a dash and never 0;
 * - a malformed payload (`null`) says so, which is a different claim from an
 *   absence the source published;
 * - tone follows the published sign only when the caller says the figure is a
 *   signed difference, and never while the value is partial.
 */
import { Flag } from "../Flag";
import { ABSENT_WORD, type Metric } from "../boundary";
import { AbsentValue } from "./AbsentValue";
import { NaWhy } from "./notPublished";
import { plainReason } from "./StateBoundary";

/** What a reader sees when the payload could not be read at all. */
/** Owner directive 2026-11-27: an absence is a muted dash; the reason is in the tooltip (`AbsentValue`), not in the cell. */
export const UNREADABLE_COPY = "\u2014";
/** What a reader sees when nothing was passed and no reason is known. */
export const NO_VALUE_COPY = "\u2014";

export interface MetricTextProps {
  /**
   * The boundary result. `undefined` = nothing was provided; `null` = the
   * payload was malformed.
   */
  metric: Metric | null | undefined;
  /** Unit word printed after the number ("USDT"). Never abbreviates the value. */
  suffix?: string;
  /** Tone the number by its published sign. Off by default: a balance is not good or bad. */
  signed?: boolean;
  /** Reason shown when `metric` is `undefined`. */
  absentReason?: string;
}

/** Inline metric value or its absence. */
export function MetricText({ metric, suffix, signed = false, absentReason }: MetricTextProps) {
  if (metric === undefined) return <AbsentValue reason={absentReason} className="exec-blk-na" />;
  if (metric === null) return <AbsentValue reason="The value could not be read." className="exec-blk-na" />;
  if (metric.kind === "absent") {
    // The state word is the headline; the published code (and its plain wording, when one is approved) sits behind the disclosure.
    const why = plainReason(metric.reasonCode);
    return (
      <span className="exec-blk-na" data-state={metric.state}>
        <NaWhy reason={[ABSENT_WORD[metric.state], why.text ? `${why.text} · ${metric.reasonCode}` : metric.reasonCode].filter(Boolean).join(": ")} />
      </span>
    );
  }
  const { decimal } = metric;
  const tone = signed && metric.tone !== "neutral" ? metric.tone : undefined;
  return (
    <span className="exec-blk-metric">
      <span className="exec-blk-num" data-tone={tone} data-full={decimal.full} title={decimal.full}>
        {decimal.display}
      </span>
      {suffix ? <small className="exec-blk-unit"> {suffix}</small> : null}
      {metric.partial ? (
        <>
          {" "}
          <Flag kind="partial" size="sm" />
          {metric.reasonCode ? <span className="exec-blk-np-reason">{metric.reasonCode}</span> : null}
        </>
      ) : null}
    </span>
  );
}
