/**
 * AI Native Loop — `Back to <focus>` on a Research screen (S12-P29 R1, A3 §7.6).
 *
 * The one link a Research screen draws when it was opened from an AI Native focus: the return context rides in history
 * state (`returnContextOf`), so a reload keeps it and a cold URL draws nothing. On a run screen (`runId`) reached from an
 * AI Native focus the link also hands that run back (`returnLinkWithRun`); the focus offers to pin it, nothing more.
 *
 * What it never does: read anything, pin a run, or build a path from a string it was sent.
 */

import { Link, useLocation } from "react-router-dom";

import { returnContextOf, returnLinkOf, returnLinkWithRun } from "../state/returnContext";

export function AiNativeReturnLink({ runId = null }: { runId?: string | null }) {
  const context = returnContextOf(useLocation().state);
  const withRun = runId ? returnLinkWithRun(context, runId) : null;
  const back = withRun ?? returnLinkOf(context);
  if (back === null) return null;
  return (
    <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]">
      <Link to={back.path} state={withRun?.state} title={back.title} data-return-link data-returned-run={withRun ? runId : undefined} style={{ color: "var(--accent)" }}>
        ← {back.label}
        {withRun ? ` · with ${runId}` : ""}
      </Link>
    </div>
  );
}
