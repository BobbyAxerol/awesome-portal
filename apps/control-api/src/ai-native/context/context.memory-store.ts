/**
 * In-memory `AiNativeContextStore` for context / compaction tests.
 *
 * It is never registered in the Nest module and never used by a route. A
 * unit runs inside one unit of work of the in-memory session store and binds
 * the profile and experiments in-memory statement sets to it; a throw anywhere
 * restores all three states, like one PostgreSQL transaction. The context
 * reads see the session store's live rows (checkpoints, tasks, turns,
 * attempts). It never deletes.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeExperimentsMemoryStore } from "../experiments/experiments.memory-store";
import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import type { AiNativeProfileMemoryStore } from "../profile/profile.memory-store";
import type { AiNativeProfileTx } from "../profile/profile.repository";
import type { AiNativeMemoryStore as SessionMemoryStore } from "../session.memory-store";
import type { CheckpointRow } from "../session.store";
import type { AiNativeContextStore, AiNativeContextTx, AiNativeContextUnit } from "./context.store";

const clone = <T>(value: T): T => structuredClone(value);

/** The private `tx()` builder of an in-memory store (reached through a cast; it only reads and writes that store's state). */
type MemoryStatementSource<X> = { tx(): X; state: unknown };

const newestFirst = (rows: CheckpointRow[]) =>
  [...rows].sort((left, right) => right.created_at - left.created_at || (right.checkpoint_id > left.checkpoint_id ? 1 : -1));

export class AiNativeContextMemoryStore implements AiNativeContextStore {
  constructor(
    readonly sessions: SessionMemoryStore,
    readonly profiles: AiNativeProfileMemoryStore,
    readonly experiments: AiNativeExperimentsMemoryStore,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId?: string }, mode: "read" | "write", work: (unit: AiNativeContextUnit) => Promise<T>): Promise<T> {
    return this.sessions.withActor({ actorUserId: scope.actorUserId }, mode, async (session) => {
      const profiles = this.profiles as unknown as MemoryStatementSource<AiNativeProfileTx>;
      const experiments = this.experiments as unknown as MemoryStatementSource<AiNativeExperimentsTx>;
      const savedProfiles = clone(profiles.state);
      const savedExperiments = clone(experiments.state);
      try {
        if (scope.workspaceId !== undefined && !(await session.isMember(scope.workspaceId, scope.actorUserId))) {
          throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
        }
        return await work({ session, profile: profiles.tx(), experiments: experiments.tx(), context: contextMemoryStatements(this.sessions) });
      } catch (error) {
        profiles.state = savedProfiles;
        experiments.state = savedExperiments;
        throw error;
      }
    });
  }

}

/** S10-B2 (F10-04): the context reads over the in-memory session store's live rows (shared with the memory unit of a review). */
export function contextMemoryStatements(sessions: SessionMemoryStore): AiNativeContextTx {
  const s = () => sessions.state;
  const tasksOf = (sessionId: string) => new Set(Object.values(s().tasks).filter((task) => task.session_id === sessionId).map((task) => task.task_id));
  const compactions = (sessionId: string) => {
    const tasks = tasksOf(sessionId);
    return newestFirst(s().checkpoints.filter((row) => row.kind === "COMPACTION" && tasks.has(row.task_id)));
  };
  return {
    marketCutoffs: async (workspaceId, bindingRefs) => clone((s().market_cutoffs ?? []).filter((row) => row.workspace_id === workspaceId && bindingRefs.includes(row.binding_ref))
      .map(({ binding_ref, cutoff_utc_ms }) => ({ binding_ref, cutoff_utc_ms }))),
    latestCompaction: async (sessionId) => clone(compactions(sessionId)[0] ?? null),
    compactionsOf: async (sessionId, before, limit) => clone(compactions(sessionId)
      .filter((row) => !before || row.created_at < before.createdAt || (row.created_at === before.createdAt && row.checkpoint_id < before.checkpointId))
      .slice(0, limit)),
    turnToolCheckpoints: async (turnIds) => clone(s().checkpoints
      .filter((row) => turnIds.includes(row.turn_id) && (row.kind === "TOOL_REQUEST" || row.kind === "TOOL_RESULT"))
      .sort((left, right) => left.created_at - right.created_at || (left.checkpoint_id < right.checkpoint_id ? -1 : 1))),
    // S10-B2 (BR-30)
    promptExposuresOfTurn: async (turnId) => clone((s().exposures ?? []).filter((row) => row.turn_id === turnId && row.channel === "PROMPT")),
    attemptPlans: async (sessionId, limit) => {
      const turns = new Set(Object.values(s().turns).filter((turn) => turn.session_id === sessionId).map((turn) => turn.turn_id));
      return clone(Object.values(s().attempts).filter((attempt) => turns.has(attempt.turn_id)).slice(0, limit)
        .map((attempt) => ({ attempt_id: attempt.attempt_id, context_plan: attempt.context_plan })));
    },
  };
}
