/**
 * AI Native Loop — the session's working draft is its pinned DRAFT (S12-A3I,
 * owner's A→Z demo 2026-11-03).
 *
 * The snapshot's draft axis falls back to the session's newest draft when no
 * DRAFT is pinned, so a screen could show a draft the agent never saw: the
 * model reads the pinned refs only, so authoring answered "No draft is
 * pinned" and the gateway refused the draft tools. Every entry that makes a
 * draft the one a screen works on (01 Use template / Start blank / Open, 02
 * create / pick, 03 open a version / pick, 06 Create next draft / pick) pins
 * it here, replacing any other pinned DRAFT (the one-per-kind rule of
 * `pinPatch`), through the session's `context.update` row.
 *
 * What this never does: pin without a session, write when the draft is
 * already the pinned one, or report a pin the server refused as made.
 */

import { useCallback } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { pinPatch } from "./pinToSession";
import { useWorkspace } from "./WorkspaceStore";

/** The words of a pin that did not land, for the screen's refusal line. */
export const WORKING_DRAFT_NOT_PINNED = "not pinned as the session's draft";

/** Pins `draftId` as the session's DRAFT; resolves null when it is pinned (or there is no session), else the refusal's words. */
export function usePinWorkingDraft(): (draftId: string) => Promise<string | null> {
  const workspace = useWorkspace();
  const { sessionId, snapshot } = workspace;
  return useCallback(
    async (draftId: string) => {
      if (sessionId === null) return null;
      if (snapshot === null) return "the session is still loading";
      const patch = pinPatch(snapshot.context.pinned_refs, [{ ref_kind: "DRAFT", ref: draftId }]);
      if (patch === null) return null;
      const outcome = await workspace.dispatcher.dispatch(findAffordance(snapshot.available_actions, "context.update"), {
        action_id: "context.update",
        sessionId,
        pin: patch.pin,
        ...(patch.unpin.length > 0 ? { unpin: patch.unpin } : {}),
      });
      if (outcome.kind === "ok") {
        void workspace.refetchSnapshot();
        return null;
      }
      if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
      return outcome.kind === "refused" || outcome.kind === "conflict" ? outcome.refusal.message : "context.update is not offered here";
    },
    [sessionId, snapshot, workspace],
  );
}
