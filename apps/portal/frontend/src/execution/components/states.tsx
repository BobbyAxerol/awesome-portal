/**
 * Panel states — DS §4g, required on every panel of every screen even where the
 * hi-fi draws only the happy path (DS §9 note 2).
 *
 * The reason each of these is separate: they are different claims about the
 * world. `empty` says the query ran and matched nothing. `unavailable` says we
 * could not ask. `denied` says you may not see it. `insufficient_data` says we
 * have rows but too few to compute honestly. Collapsing any pair of them into a
 * shared blank leaves the reader to guess, and every wrong guess here is a
 * wrong operational decision.
 */
import type { PanelStatus } from "../contracts";
import type { ReactNode } from "react";

import { soonReason, soonTitle } from "../soon";
import { plainReason } from "../v2/plainReason";
import { ExecutionPulse, SkeletonLine } from "./loading";

const TITLE: Record<Exclude<PanelStatus, "ok">, string> = {
  loading: "Loading",
  empty: "Nothing to show",
  partial: "Partial",
  stale: "Stale",
  denied: "Withheld",
  unavailable: "Unavailable",
  insufficient_data: "Insufficient data",
  terminal: "Failed",
};

/** The one plain line a neutral panel shows under its title (the reason itself stays in the tooltip and hidden text). */
const NEUTRAL_LINE: Partial<Record<Exclude<PanelStatus, "ok">, string>> = {
  unavailable: "Nothing to show right now.",
  partial: "Some of the data is missing.",
  stale: "The data may be out of date.",
  insufficient_data: "There is not enough data yet.",
};

/**
 * Layout-stable skeleton.
 *
 * The blocks are shapes, not content, so they are hidden from the
 * accessibility tree and a single `role="status"` announces the word "loading".
 * A screen reader should hear that the panel is loading, not a description of
 * three grey rectangles.
 */
export function PanelSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div className="exec-skeleton" role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      {/* The mark first, then the shape of a couple of lines. Three static grey
          bars — what this used to be — looked exactly like an empty panel, and
          that is the whole complaint: a screen mid-read read as a screen with
          nothing in it. The mark moves, and an empty panel never does. */}
      <ExecutionPulse />
      <SkeletonLine w="long" />
      <SkeletonLine w="medium" />
    </div>
  );
}

/**
 * A panel that cannot show its data, and says which kind of "cannot".
 *
 * `reason` is required for `denied`, `unavailable` and `terminal`: a withheld
 * panel with no stated reason is indistinguishable from a broken one, and the
 * role-lens contract (WF 5c) requires the required role to be named.
 *
 * `lastGood` renders a demoted last-known value for `stale` and `unavailable`.
 * It is deliberately shown rather than hidden — an operator can act on a number
 * they know is four minutes old, but not on a blank.
 */
export function PanelState({
  status,
  reason,
  lastGood,
  actions,
  title: ownTitle,
  prominentEmpty = false,
}: {
  status: Exclude<PanelStatus, "ok">;
  reason?: string;
  lastGood?: ReactNode;
  actions?: ReactNode;
  /**
   * A screen's own name for this state, when it has a better one than the
   * shared vocabulary. "Inbox zero" says something "Nothing to show" does not:
   * that the queue is clear, which is the outcome the reader wanted. The
   * shared TITLE map stays as it is — every other panel still needs the
   * neutral word.
   */
  title?: string;
  /**
   * A deliberately prominent empty result, used only where an empty list is
   * the primary answer to the operator's question (for example, Inbox zero).
   * Most empty panels name one missing fact among several; making all of those
   * display-size headings turns a dense review into a stack of blank cards.
   */
  prominentEmpty?: boolean;
}) {
  if (status === "loading") return <PanelSkeleton />;

  // A capability the source has not published yet is a schedule, not a fault:
  // it reads "Soon" and keeps its code, so nobody pages an engineer over it and
  // nobody holds a phase open waiting for it (owner ruling 2026-09-07).
  const title = ownTitle ?? soonTitle(status, reason, TITLE[status]);
  const soonLine = soonReason(reason);
  // UI review D12: a machine code in the reason never reads as the sentence. A "Soon" capability keeps its code (it is the schedule);
  // every other state shows plain words and keeps the code in `data-code`, a tooltip and the server's exact words in a closed "Details" disclosure.
  const plain = title === "Soon" || !soonLine ? null : plainReason(soonLine);
  const line = plain === null ? soonLine : plain.text;
  // Owner directive 2026-11-27: an empty, partial, stale or unavailable panel shows the neutral title only; the reason (which may name a
  // system) stays in the tooltip and as visually hidden text. `denied`, `terminal` and "Soon" keep their sentence: it tells the reader what to do.
  const neutral = title !== "Soon" && (status === "empty" || status === "partial" || status === "stale" || status === "unavailable" || status === "insufficient_data");
  const codes = plain !== null && plain.codes.length > 0 ? plain.codes : null;

  return (
    <div
      className="exec-state"
      data-status={status}
      data-soon={title === "Soon" ? "true" : undefined}
      data-prominent-empty={status === "empty" && prominentEmpty ? "true" : undefined}
      data-code={codes === null ? undefined : codes.join(" ")}
    >
      <span className="exec-state-title">{title}</span>
      {neutral && NEUTRAL_LINE[status] ? <span className="exec-state-line">{NEUTRAL_LINE[status]}</span> : null}
      {line ? <span className={neutral ? "exec-state-reason sr-only" : "exec-state-reason"} title={codes !== null ? codes.join(", ") : neutral ? line : undefined}>{line}</span> : null}
      {codes !== null ? (neutral ? <span className="exec-state-code sr-only"><code>{soonLine}</code></span> : <details className="exec-state-code"><summary>Details</summary><code>{soonLine}</code></details>) : null}
      {lastGood ? <div className="exec-state-lastgood">{lastGood}</div> : null}
      {actions}
    </div>
  );
}

/**
 * The deliberate empty state for a screen or tab that is designed but not in
 * this slice. Dashed, named, and never backfilled with sample data — a
 * commissioned surface showing invented numbers is worse than one showing
 * nothing, because the numbers get believed.
 */
export function CommissionedPanel({ what, slice }: { what: string; slice?: string }) {
  return (
    <div className="exec-state" data-status="empty">
      <span className="exec-chip" data-tone="commissioned">
        COMMISSIONED
      </span>
      <span className="exec-state-reason">
        {what} is designed but not built in this slice{slice ? ` — ${slice}` : ""}. No sample data
        is shown here on purpose.
      </span>
    </div>
  );
}

/**
 * The honest-capping label required by the scale pass (M5).
 *
 * Any ranked or truncated list states its own truncation. `total` is exact —
 * at this system's cardinality an exact count is a millisecond query, so an
 * estimate would be a choice, not a constraint.
 */
export function CapNotice({
  shown,
  total,
  href,
  noun = "items",
}: {
  shown: number;
  total: number;
  href?: string;
  noun?: string;
}) {
  if (shown >= total) return null;
  return (
    <div className="exec-fixtures-caption">
      showing top {shown} of {total} {noun}
      {href ? (
        <>
          {" · "}
          <a className="exec-evidence-link" href={href}>
            view all
          </a>
        </>
      ) : null}
    </div>
  );
}
