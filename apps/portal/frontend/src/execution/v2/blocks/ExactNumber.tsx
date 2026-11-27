/**
 * The shared number cell (owner directive, 2026-11-27): a figure is DISPLAYED at its kind's scale and the EXACT value stays on the
 * element (`data-exact`, `title`) for hover and copy, so rounding for the eye never loses the number.
 *
 *   price / fee  at most 8 decimals, trailing zeros trimmed, grouped      (rescue to 12 so a real value never prints as 0)
 *   qty          its own scale, at most 8, trimmed
 *   money        2 to 4 decimals, grouped (rescue to 8)
 *   pct / ratio  2 to 4 decimals
 *   count        integer
 *
 * Tabular figures, right-aligned, never wrapped, never ellipsised: the scale is what keeps it inside its column. An absent
 * value is `AbsentValue` (a muted dash with the reason in the tooltip), never "0" and never a sentence in the cell.
 */
import type { ReactNode } from "react";

import { formatExact, type ExactUnit } from "../../formatExact";
import { AbsentValue } from "./AbsentValue";
import "../css/blocks.css";

export interface ExactNumberProps {
  /** The exact decimal string as published; null/undefined/"" is an absence. */
  value: string | null | undefined;
  kind?: ExactUnit;
  /** Instrument step precision, when the caller knows it (overrides the kind's cap, never above 8). */
  dp?: number;
  /** Appended after the figure inside the same element (a currency). */
  unit?: ReactNode;
  /** The reason there is no value, for the dash's tooltip and accessible name. */
  reason?: string | null;
  className?: string;
}

/** What the cell prints for an exact decimal at its kind's scale; the exact original is `full`. */
export function displayNumber(value: string, kind: ExactUnit = "price", dp?: number): { display: string; full: string } {
  return formatExact(value, kind, dp === undefined ? undefined : { dp });
}

export function ExactNumber({ value, kind = "price", dp, unit, reason, className }: ExactNumberProps) {
  if (value === null || value === undefined || value === "") return <AbsentValue reason={reason} className={className} />;
  const { display, full } = displayNumber(value, kind, dp);
  return (
    <span className={className ? `exec-xnum ${className}` : "exec-xnum"} data-exact={full} data-kind={kind} title={full}>
      {display}
      {unit === undefined ? null : <> {unit}</>}
    </span>
  );
}
