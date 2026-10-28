/**
 * AI Native Loop — task controls PAUSE / RESUME / STEER (S12-P4B; QF-SH-06, QF-SH-07, QF-SH-08)
 * and the question-card cancel (QF-SH-13), the pure part.
 *
 * The server contract (S12-P2A, `tasks.control` unchanged route): PAUSE from RUNNING, RESUME from
 * PAUSED, STEER on RUNNING / PAUSED / WAITING_INPUT with a note (1…2 000 characters). A refused
 * control answers `applied: false` with one of five reason codes, shown verbatim here with words
 * beside them. The state a control shows afterwards is the server's answer and the snapshot read
 * that follows it — never a guess made at click time.
 *
 * What this file never does: decide that a control is allowed (the `tasks.control` affordance and
 * the server do), keep a note anywhere but the form that sends it, or translate a code it does not
 * know into a sentence (an unknown code is shown as it came).
 */

import type { TaskControl, TaskState } from "../api/types";

/** The server's limit on a STEER note (`AiNativeTaskControlRequestSchema.note`: 1…2 000). */
export const STEER_NOTE_MAX = 2_000;

/** What each control does, for the title and the Activity copy. */
export const TASK_CONTROL_DOES: Record<"PAUSE" | "RESUME" | "STEER", string> = {
  PAUSE: "tasks.control PAUSE · the model step in flight finishes · the next step is held at its safe point · never cancels a QuantBT run",
  RESUME: "tasks.control RESUME · the held step goes on with the same attempt and tool receipts · nothing re-runs · never auto-approves",
  STEER: "tasks.control STEER · stores your note for the next model attempt of this session · no side effect · no state change",
};

/** The task states each control is offered from (the server's rule; a stale snapshot still gets the server's typed refusal). */
const ACCEPTED_FROM: Record<"PAUSE" | "RESUME" | "STEER", readonly TaskState[]> = {
  PAUSE: ["RUNNING"],
  RESUME: ["PAUSED"],
  STEER: ["RUNNING", "PAUSED", "WAITING_INPUT"],
};

/** The precondition a control waits for, from the snapshot's task axis; null when the axis allows it. */
export function taskControlPrecondition(control: "PAUSE" | "RESUME" | "STEER", task: TaskState | null | undefined): string | null {
  if (task === null || task === undefined) return "no task in this session yet";
  if (ACCEPTED_FROM[control].includes(task)) return null;
  if (control === "PAUSE") return `task ${task} · Pause applies to a RUNNING task`;
  if (control === "RESUME") return `task ${task} · nothing to resume · Resume applies to a PAUSED task`;
  return `task ${task} · Steer applies to a RUNNING, PAUSED or WAITING_INPUT task`;
}

/** Words for the five `applied: false` reasons of S12-P2A (and BRANCH's two); the code itself is always shown too. */
export const TASK_CONTROL_REASON_WORDS: Record<string, string> = {
  TASK_NOT_RUNNING: "the task is not running · nothing changed",
  TASK_NOT_PAUSED: "the task is not paused · nothing to resume",
  STEER_NOTE_REQUIRED: "a steer needs a note · nothing was stored",
  TASK_NOT_STEERABLE: "this task cannot take a note now · nothing was stored",
  TASK_ALREADY_TERMINAL: "the task already ended · nothing changed",
  BRANCH_USE_BRANCHES_CREATE: "a branch starts on 06 Next · nothing changed here",
  BRANCH_NOT_AVAILABLE: "branches are not available here · nothing changed",
};

/** The line a control's answer leaves beside the controls: the server's state, or its refusal code verbatim with words. */
export function controlAnswerLine(kind: TaskControl, answer: { applied: boolean; reason_code: string | null; task: { state: string } }): string {
  if (!answer.applied) {
    const code = answer.reason_code ?? "no reason given";
    const words = answer.reason_code ? TASK_CONTROL_REASON_WORDS[answer.reason_code] : undefined;
    return `${kind} not applied · ${code}${words ? ` · ${words}` : ""}`;
  }
  if (kind === "STEER") return `STEER applied · note stored · delivered once with the next model attempt · task ${answer.task.state}`;
  return `${kind} applied · task ${answer.task.state}`;
}

/** The note a STEER form may send: trimmed, 1…2 000 characters; else the reason in words. */
export function steerNoteIssue(note: string): string | null {
  const text = note.trim();
  if (text.length === 0) return "write a note first";
  if (text.length > STEER_NOTE_MAX) return `at most ${STEER_NOTE_MAX} characters`;
  return null;
}

/* ---------------------------------------------------------------- QF-SH-13 */

/** What the question-card cancel does (S12-P2A §3), for the title and the confirmation. */
export const CANCEL_QUESTION_DOES =
  "interactions cancel · closes this question with no answer · no default action · nothing is granted · the agent task stops";
export const CANCEL_QUESTION_CONFIRM = "Cancel this question? The agent task stops. No answer or default is recorded and nothing is granted.";
/** The closed-card line of a CANCELLED card (the server's row). */
export const CANCELLED_LABEL = "cancelled · no answer recorded · the task stopped";
