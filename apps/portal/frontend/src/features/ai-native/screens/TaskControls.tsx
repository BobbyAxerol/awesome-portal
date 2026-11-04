/**
 * AI Native Loop — the agent task's Pause / Steer / Resume on every Activity tab (S12-P4B;
 * QF-SH-06, QF-SH-07, QF-SH-08; S12-P2A contract delta §2).
 *
 * One hook for 01–06 (04 batch keeps its own experiments.pause_dispatch / resume_dispatch /
 * steer rows). Each control is gated by the snapshot's `tasks.control` affordance and the
 * server's task axis; a click sends one `tasks.control` command through the dispatcher (CSRF,
 * idempotency key, one per click) and the line beside the controls shows the server's answer —
 * the new task state, or the `applied: false` reason code verbatim. Steer opens a note form
 * with the server's limit (1…2 000 characters); the note is cleared only after the server says
 * it was applied.
 *
 * What this never does: show PAUSED / RUNNING before the server answers, keep a note anywhere
 * but this form, or send a control the affordance does not offer.
 */

import { useId, useState, type ReactNode } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { actionState, type ActionState, type RowControl } from "../shell/ActionButton";
import { useConversation } from "../state/ConversationStore";
import { STEER_NOTE_MAX, steerNoteIssue, TASK_CONTROL_DOES, taskControlPrecondition } from "../state/taskControls";
import { useWorkspace } from "../state/WorkspaceStore";

export const STEER_FORM_LABEL = "Steer note";
export const STEER_SEND = "Send steer";
export const STEER_DOES_NOTE = "delivered once inside the next model attempt's current task · trust USER_GUIDANCE · a step already streaming finishes first";

export function useTaskControls(): { rows: RowControl[]; steerForm: ReactNode } {
  const { snapshot, sessionId } = useWorkspace();
  const conversation = useConversation();
  const [steerOpen, setSteerOpen] = useState(false);
  const [note, setNote] = useState("");
  const noteId = useId();
  const reasonId = useId();
  const selectedTask = snapshot?.selected.task_id ?? null;
  const affordance = snapshot
    ? findAffordance(snapshot.available_actions, "tasks.control", selectedTask) ?? findAffordance(snapshot.available_actions, "tasks.control")
    : null;
  const task = snapshot?.axes.task ?? null;
  const absent = sessionId === null ? "no session yet · controls act on a session's task" : "tasks.control not offered for this task";
  const pending = conversation.controlPending;
  /* The server's row speaks first (absent or disabled → its typed reason); with the row enabled, the task axis says which control applies. */
  const stateOf = (kind: "PAUSE" | "RESUME" | "STEER"): ActionState =>
    actionState(
      affordance,
      absent,
      affordance === null || !affordance.enabled ? null : pending !== null ? `${pending} sent · waiting for the server` : taskControlPrecondition(kind, task),
      { absentKind: "PRECONDITION" },
    );

  const rows: RowControl[] = [
    {
      name: "Pause",
      label: "Pause",
      state: stateOf("PAUSE"),
      variant: "quiet",
      actionId: "tasks.control",
      does: TASK_CONTROL_DOES.PAUSE,
      pending: pending === "PAUSE",
      onClick: () => void conversation.control("PAUSE"),
    },
    {
      name: "Steer",
      label: steerOpen ? "Steer ▾" : "Steer",
      ariaLabel: "Steer",
      state: stateOf("STEER"),
      variant: "quiet",
      actionId: "tasks.control",
      does: `${TASK_CONTROL_DOES.STEER} · opens a note form`,
      pending: pending === "STEER",
      onClick: () => setSteerOpen((open) => !open),
    },
    {
      name: "Resume",
      label: "Resume",
      state: stateOf("RESUME"),
      variant: "quiet",
      actionId: "tasks.control",
      does: TASK_CONTROL_DOES.RESUME,
      pending: pending === "RESUME",
      onClick: () => void conversation.control("RESUME"),
    },
  ];

  const issue = steerNoteIssue(note);
  const steerState = stateOf("STEER");
  const sendReason = !steerState.enabled ? steerState.reason : issue;
  const send = async () => {
    if (issue !== null || !steerState.enabled) return;
    const outcome = await conversation.control("STEER", note.trim());
    /* Only the server's applied answer clears the note; a refusal keeps what the reader wrote. */
    if (outcome && outcome.kind === "ok" && (outcome.value as { applied?: boolean }).applied === true) {
      setNote("");
      setSteerOpen(false);
    }
  };
  const steerForm = steerOpen ? (
    <form
      className="an-inline-form"
      aria-label={STEER_FORM_LABEL}
      data-steer-form
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={noteId} className="an-lbl">
        {STEER_FORM_LABEL}
      </label>
      <textarea
        id={noteId}
        className="mono"
        rows={3}
        maxLength={STEER_NOTE_MAX}
        value={note}
        aria-describedby={reasonId}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <span className="mono an-note" data-steer-count>
        {note.trim().length} / {STEER_NOTE_MAX}
      </span>
      <span className="an-next-action-row">
        <button type="submit" className="an-btn accent" disabled={sendReason !== null || pending !== null} aria-busy={pending === "STEER" || undefined} aria-describedby={reasonId} title={TASK_CONTROL_DOES.STEER}>
          {STEER_SEND}
        </button>
        <button type="button" className="an-btn quiet" onClick={() => setSteerOpen(false)}>
          Close
        </button>
      </span>
      <span id={reasonId} className="mono an-note" data-reason={sendReason ? "" : undefined} data-reason-kind={sendReason ? steerState.kind ?? "PRECONDITION" : undefined}>
        {sendReason ? `${STEER_SEND} · ${sendReason}` : STEER_DOES_NOTE}
      </span>
    </form>
  ) : null;

  return { rows, steerForm };
}
