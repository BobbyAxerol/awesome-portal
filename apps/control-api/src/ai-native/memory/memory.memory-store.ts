/**
 * In-memory `AiNativeMemoryStore` for memory service / tool tests.
 *
 * It is never registered in the Nest module and never used by a route. A
 * unit nests one unit of work of each in-memory store (session, profile,
 * experiments) around its own review tables, so a throw anywhere rolls every
 * store back, like one PostgreSQL transaction. It keeps the migration 153
 * rules a test can observe: attempts unique per (session, scope_key, ordinal)
 * and per turn, one output per attempt, append-only rows. It never deletes.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeExperimentsMemoryStore } from "../experiments/experiments.memory-store";
import type { AiNativeProfileMemoryStore } from "../profile/profile.memory-store";
import { AiNativeProfileConcurrentWrite } from "../profile/profile.repository";
import type { AiNativeMemoryStore as SessionMemoryStore } from "../session.memory-store";
import type { AiNativeMemoryStore, AiNativeMemoryTx, AiNativeMemoryUnit, ReviewAttemptRow, ReviewOutputRow } from "./memory.store";
import { contextMemoryStatements } from "../context/context.memory-store"; // S10-B2 (F10-04)

interface MemoryTablesState {
  attempts: ReviewAttemptRow[];
  outputs: ReviewOutputRow[];
}

const clone = <T>(value: T): T => structuredClone(value);

export class AiNativeMemoryTablesMemoryStore implements AiNativeMemoryStore {
  state: MemoryTablesState = { attempts: [], outputs: [] };

  constructor(
    readonly sessions: SessionMemoryStore,
    readonly profiles: AiNativeProfileMemoryStore,
    readonly experiments: AiNativeExperimentsMemoryStore,
  ) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeMemoryUnit) => Promise<T>): Promise<T> {
    // Membership is checked by the profile and experiments stores (both keep the workspace member list).
    return this.profiles.withActor(scope, mode, (profile) =>
      this.experiments.withActor(scope, mode, (experiments) =>
        this.sessions.withActor({ actorUserId: scope.actorUserId }, mode, async (session) => {
          const saved = clone(this.state);
          try {
            return await work({ session, profile, experiments, memory: this.tx(), context: contextMemoryStatements(this.sessions) });
          } catch (error) {
            this.state = saved;
            throw error;
          }
        })));
  }

  private tx(): AiNativeMemoryTx {
    const s = () => this.state;
    return {
      insertReviewAttempt: async (row) => {
        if (s().attempts.some((item) => item.review_id === row.review_id || item.turn_id === row.turn_id || item.task_id === row.task_id
          || (item.session_id === row.session_id && item.scope_key === row.scope_key && item.ordinal === row.ordinal))) {
          throw new AiNativeProfileConcurrentWrite();
        }
        s().attempts.push(clone(row));
      },
      getReviewAttempt: async (reviewId) => clone(s().attempts.find((row) => row.review_id === reviewId) ?? null),
      reviewAttemptOfTurn: async (turnId) => clone(s().attempts.find((row) => row.turn_id === turnId) ?? null),
      reviewAttemptsOfScope: async (sessionId, scopeKey) =>
        clone(s().attempts.filter((row) => row.session_id === sessionId && row.scope_key === scopeKey).sort((l, r) => l.ordinal - r.ordinal)),
      reviewAttemptsOfSession: async (sessionId, limit) =>
        clone(s().attempts.filter((row) => row.session_id === sessionId)
          .sort((l, r) => r.created_at_utc_ms - l.created_at_utc_ms || (r.review_id > l.review_id ? 1 : -1)).slice(0, limit)),
      insertReviewOutput: async (row) => {
        if (s().outputs.some((item) => item.review_id === row.review_id)) throw new AiNativeProfileConcurrentWrite();
        if (!s().attempts.some((item) => item.review_id === row.review_id && item.workspace_id === row.workspace_id)) {
          throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
        }
        s().outputs.push(clone(row));
      },
      reviewOutputsOf: async (reviewIds) => clone(s().outputs.filter((row) => reviewIds.includes(row.review_id))),
    };
  }
}
