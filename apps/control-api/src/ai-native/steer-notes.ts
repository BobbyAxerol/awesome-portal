/**
 * S12-P2A (QF-SH-07, A2 §12.2 Control) · STEER notes.
 *
 * `tasks.control STEER` stores the person's note (migration 171
 * `task_steer_notes`) and nothing else: no state change, no tool, no run.
 * The next model attempt compiled in the same session (a send, or a context
 * v1 retry) carries every pending note in its current task block as
 * `steer_notes: [{ steer_id, task_id, note, trust: "USER_GUIDANCE" }]`
 * (compiled by `context/compiler.ts`, re-rendered to the same digest by the
 * provider materializer from the plan's recorded `steer_notes`), and the
 * notes are marked delivered to that attempt in the same unit of work, so a
 * note reaches exactly one attempt. A model step already in flight never
 * receives a note mid-step (the bridge has no channel for it; the next
 * attempt does).
 */

import type { DeliveredSteerNote } from "./context/compiler";
import type { AiNativeTx, AttemptRow } from "./session.store";

/** Notes one attempt carries at most (the oldest first; the rest wait for the next attempt). */
export const STEER_NOTES_PER_ATTEMPT = 8;

/** The session's pending notes as the current task block carries them; [] when the store has no notes table. */
export async function pendingSteerGuidance(tx: Pick<AiNativeTx, "pendingSteerNotes">, sessionId: string): Promise<DeliveredSteerNote[]> {
  if (!tx.pendingSteerNotes) return [];
  const notes = await tx.pendingSteerNotes(sessionId, STEER_NOTES_PER_ATTEMPT);
  return notes.map((row) => ({ steer_id: row.steer_id, task_id: row.task_id, note: row.note, trust: "USER_GUIDANCE" as const }));
}

/** After the attempt row is inserted: mark the notes its plan recorded as delivered to it (once). */
export async function markSteerNotesOf(tx: Pick<AiNativeTx, "markSteerNotesDelivered">, attempt: Pick<AttemptRow, "attempt_id" | "context_plan">, atUtcMs: number)
  : Promise<void> {
  const notes = (attempt.context_plan as { steer_notes?: unknown } | null)?.steer_notes;
  if (!Array.isArray(notes) || notes.length === 0 || !tx.markSteerNotesDelivered) return;
  const ids = notes.map((note) => (note as { steer_id?: unknown }).steer_id).filter((id): id is string => typeof id === "string");
  if (ids.length > 0) await tx.markSteerNotesDelivered(ids, attempt.attempt_id, atUtcMs);
}
