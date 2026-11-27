import "../css/charts.css";
import { Flag } from "../Flag";
import { plainReason } from "../plainReason";
import type { ChartState } from "./types";

/** Flags for PARTIAL and STALE data; nothing for ready or unavailable (the latter replaces the plot). */
export function ChartStateFlags({ state }: { state: ChartState }) {
  if (state.kind === "partial") return <Flag kind="partial" label={`Partial · ${state.reason}`} size="sm" />;
  if (state.kind === "stale") return <Flag kind="stale" label={`Stale · ${state.reason}`} size="sm" />;
  return null;
}

export interface ChartUnavailableProps {
  /** Accessible name of the chart that is not drawn. */
  label: string;
  /** `Not published (FE-xxx)`, `Not available`, ... exactly as the caller decided. */
  copy: string;
  /** Why, in the caller's words (a published reason code, a source name). */
  reason?: string;
  /** Plot height in px so the layout does not jump. */
  height?: number;
}

/** A generic absence word ("Not available", "Not published (FE-xxx)"): shown as a neutral dash, the words and the reason kept in the tooltip and aria. */
const GENERIC_ABSENCE = /^Not (available|published)/i;

/**
 * The absent state: hatched, never an empty plot and never a flat zero line. A generic absence is a muted dash (owner directive
 * 2026-11-27); the words the caller decided and the reason are in the tooltip and the accessible name, not printed. A caller's own
 * sentence ("Pick two alphas") is the content and stays visible.
 */
export function ChartUnavailable({ label, copy, reason, height = 200 }: ChartUnavailableProps) {
  // The reason may carry the server's code (`SERIES_SOURCE_NOT_PUBLISHED`): the sentence is plain, the code stays in `data-code`.
  const plain = reason ? plainReason(reason) : null;
  const name = plain ? `${label}: ${copy}. ${plain.text}` : `${label}: ${copy}`;
  const generic = GENERIC_ABSENCE.test(copy);
  const tip = generic ? [copy, plain?.text].filter(Boolean).join(". ") : undefined;
  return (
    <div className="exec-c2-na" role="img" aria-label={name} title={tip} style={{ minHeight: height }} data-testid="chart-unavailable" data-code={plain !== null && plain.codes.length > 0 ? plain.codes.join(" ") : undefined}>
      {generic ? (
        <>
          <span className="exec-c2-na-copy" aria-hidden="true">{"\u2014"}</span>
          <span className="sr-only">{copy}</span>
          {plain ? <span className="exec-c2-na-reason sr-only" title={plain.codes.length > 0 ? plain.codes.join(", ") : undefined}>{plain.text}</span> : null}
        </>
      ) : (
        <>
          <span className="exec-c2-na-copy">{copy}</span>
          {plain ? <span className="exec-c2-na-reason" title={plain.codes.length > 0 ? plain.codes.join(", ") : undefined}>{plain.text}</span> : null}
        </>
      )}
    </div>
  );
}
