/**
 * S10-B1 (BR-68 / F8-14, DX-293, DX-S10-B1-2) · live state of commands and
 * experiments: one `snapshot.invalidated` (`EXPERIMENT_CHANGED`) with the
 * optional `subject` on the session that owns the command's approval, after
 * a command state row commits outside the write that already announced it —
 * the dispatch outcome of an approve / retry / Run the rest (admitted,
 * waiting resource, failed before admission, outcome unknown, run link
 * mismatch), a late upstream answer after the dispatch timeout and a
 * reconcile replay's settle. Batch node states derive from these command
 * states, so the experiment id in `parent_id` tells a client which detail to
 * re-read. The upstream run's own status after admission is read live on
 * `GET commands/{id}` and never stored, so there is no transition of it to
 * announce.
 *
 * What it never does: fail the write it follows (best effort; the next read
 * is right anyway), append to a session the actor does not own, copy a read
 * into the event, poll or start a timer.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { AiNativeEventsFanout } from "../events.fanout";
import { toPublicEvent } from "../projection";
import type { AiNativeInvalidationReason, AiNativeInvalidationSubject } from "../session.contract";
import type { AiNativeStore } from "../session.store";
import { latestStateOf } from "./experiments.logic";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore } from "./experiments.store";

export interface ExperimentEventsActor {
  actorUserId: string;
  workspaceId: string;
}

/** The subject of an experiment-level write (no revision of its own is published). */
export function experimentSubject(experimentId: string): AiNativeInvalidationSubject {
  return { kind: "EXPERIMENT", id: experimentId, parent_id: null, revision: null, state: null };
}

@Injectable()
export class AiNativeExperimentEvents {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
  ) {}

  /** Announce the latest state of one command on its approval's session; returns the new snapshot revision or null. */
  async commandChanged(actor: ExperimentEventsActor, commandId: string): Promise<number | null> {
    if (!this.sessions) return null;
    try {
      const facts = await this.store.withActor(actor, "read", async (tx) => {
        const command = await tx.getCommand(commandId);
        if (!command || command.workspace_id !== actor.workspaceId) return null;
        const approval = await tx.getApproval(command.approval_id);
        const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
        return approval && latest ? { approval, latest } : null;
      });
      if (!facts || !facts.approval.session_id) return null;
      return await this.invalidate(actor, facts.approval.session_id, "EXPERIMENT_CHANGED", {
        kind: "COMMAND", id: commandId, parent_id: facts.approval.experiment_id, revision: facts.latest.seq, state: facts.latest.state,
      });
    } catch {
      return null;
    }
  }

  /** One `snapshot.invalidated` on the actor's own session (best effort); returns the new snapshot revision or null. */
  async invalidate(actor: ExperimentEventsActor, sessionId: string, reason: Extract<AiNativeInvalidationReason, "EXPERIMENT_CHANGED" | "SELECTION_CHANGED">,
    subject: AiNativeInvalidationSubject | null): Promise<number | null> {
    if (!this.sessions) return null;
    try {
      const outcome = await this.sessions.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
        const session = await tx.lockSession(sessionId);
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
        const revision = session.snapshot_revision + 1;
        const appended = await tx.appendEvents(sessionId, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: revision, reason_code: reason, ...(subject ? { subject } : {}) },
        }], this.clock.now());
        return { revision, events: appended.map(toPublicEvent) };
      });
      if (!outcome) return null;
      this.fanout?.publish(sessionId, outcome.events);
      return outcome.revision;
    } catch {
      return null;
    }
  }
}
