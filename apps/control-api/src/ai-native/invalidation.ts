/**
 * `snapshot.invalidated` (API_AND_TOOL §5, F2-04 / SC-01): the one event that
 * tells a browser its session snapshot is out of date.
 *
 * Both stores call `invalidationFor` inside `appendEvents`, under the session
 * row lock, so the event lands in the same append as the change it announces
 * and carries the snapshot revision that append produces. A context patch, an
 * interaction created, answered or superseded (F3 N3), a Task-axis move and
 * the end of a model attempt invalidate; a text delta, a usage receipt or a
 * tool step on its own do not.
 *
 * What this never does: carry the new state itself (the browser reads the
 * snapshot again), name a component that did not change, or emit an
 * invalidation for an append that holds no invalidating event or change.
 */

import type { AiNativeContextComponentKey, AiNativeInvalidationReason } from "./session.contract";
import type { EventDraft } from "./session.store";

export type InvalidationReason = AiNativeInvalidationReason;

const ATTEMPT_END: ReadonlySet<EventDraft["type"]> = new Set(["turn.failed", "turn.cancelled"]);
const NOT_AN_END = new Set(["AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION"]);
const INTERACTION_EVENTS: ReadonlySet<EventDraft["type"]> = new Set(["interaction.requested", "interaction.answered"]);

function endsAttempt(draft: EventDraft): boolean {
  if (ATTEMPT_END.has(draft.type)) return true;
  return draft.type === "turn.completed" && !NOT_AN_END.has(String(draft.payload.terminal_reason));
}

/**
 * The trailing `snapshot.invalidated` draft for one append, or null. The
 * reason is the first that applies in the order context → interaction → task
 * → attempt; `components` is set only when a context change names them.
 * `interactionChanged` is the store's record that the same transaction wrote
 * an interaction row (created, answered or superseded) — a supersede has no
 * event of its own, so the drafts alone cannot tell.
 */
export function invalidationFor(
  drafts: readonly EventDraft[],
  nextSnapshotRevision: number,
  interactionChanged = false,
): EventDraft | null {
  if (drafts.length === 0 || drafts.some((draft) => draft.type === "snapshot.invalidated")) return null;
  const context = drafts.find((draft) => draft.type === "context.updated");
  const interactionEvent = drafts.find((draft) => INTERACTION_EVENTS.has(draft.type));
  const interaction = interactionChanged || interactionEvent !== undefined;
  const task = drafts.find((draft) => draft.type === "task.state_changed");
  const ended = drafts.find(endsAttempt);
  const last = drafts[drafts.length - 1];
  const cause = context ?? interactionEvent ?? task ?? ended ?? (interaction ? last : undefined);
  if (!cause) return null;
  const reason: InvalidationReason = context
    ? "CONTEXT_UPDATED"
    : interaction
      ? "INTERACTION_CHANGED"
      : task
        ? "TASK_STATE_CHANGED"
        : "ATTEMPT_ENDED";
  const components = context ? (context.payload.changed_components as AiNativeContextComponentKey[] | undefined) ?? [] : null;
  return {
    task_id: cause.task_id ?? last.task_id,
    turn_id: cause.turn_id ?? last.turn_id,
    attempt_id: cause.attempt_id ?? last.attempt_id,
    type: "snapshot.invalidated",
    payload: {
      snapshot_revision: nextSnapshotRevision,
      reason_code: reason,
      ...(components && components.length > 0 ? { components } : {}),
    },
  };
}
