/**
 * A cell with no value (owner directive, 2026-11-27): a neutral muted dash the width of a figure. The reason, when the source gave
 * one, is in the tooltip and the accessible name ONLY; no "Not available", "Not published" or system name is printed in the cell.
 * It is never "0" and never an invented number.
 */
import { withOwner } from "./notPublished";
import "../css/blocks.css";

export interface AbsentValueProps {
  reason?: string | null;
  className?: string;
  /** `data-gap` passthrough (the request id of the gap). */
  gap?: string;
}

export function AbsentValue({ reason, className, gap }: AbsentValueProps) {
  const ownedReason = reason ? withOwner(reason, gap) : gap ? withOwner("Not published", gap) : null;
  const name = ownedReason ? `Not available: ${ownedReason}` : "Not available";
  return (
    <span className={className ? `exec-absent ${className}` : "exec-absent"} data-gap={gap} role="img" aria-label={name} title={ownedReason ?? undefined}>
      {"\u2014"}
    </span>
  );
}
