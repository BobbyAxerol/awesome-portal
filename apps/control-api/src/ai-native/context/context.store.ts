/**
 * S7-B2 context persistence port: the reads the context v1 planner, the
 * compaction page (S7-9) and the usage widening (DX-219) need, bound to one
 * unit of work with the session (145), profile (147 + 153) and experiments
 * (151 / 152) statement sets, so a send commits its task, turns, attempt,
 * COMPACTION checkpoint and SUMMARY exposure rows in one transaction (the
 * checkpoint and the rows themselves are written through the session
 * statements, `insertCheckpoint` / `insertExposure`).
 *
 * What this port never does: update or delete a checkpoint (migration 154
 * makes COMPACTION rows append-only), read `research.*`, take SQL or a
 * relation name from a caller, hold a transaction across a network call, or
 * keep a Portal user.
 */

import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import type { AiNativeProfileTx } from "../profile/profile.repository";
import type { AiNativeTx, CheckpointRow, ExposureRow } from "../session.store";

/** DI token of the context unit-of-work port (PostgreSQL composite in the app, in-memory composite in tests). */
export const AI_NATIVE_CONTEXT_STORE = Symbol("AI_NATIVE_CONTEXT_STORE");

/** Keyset boundary of the compaction page (newest first). */
export interface CompactionBoundary {
  createdAt: number;
  checkpointId: string;
}

/** The context plan of one attempt of a session, as stored (never recompiled). */
export interface AttemptPlanRow {
  attempt_id: string;
  context_plan: Record<string, unknown> | null;
}

export interface AiNativeContextTx {
  /** S12-P16 (F29): the bound cutoff of each named MARKET binding of the workspace (a binding not listed is not readable). */
  marketCutoffs?(workspaceId: string, bindingRefs: readonly string[]): Promise<Array<{ binding_ref: string; cutoff_utc_ms: number | null }>>;
  /** The newest COMPACTION checkpoint of any task of the session, or null. */
  latestCompaction(sessionId: string): Promise<CheckpointRow | null>;
  /** COMPACTION checkpoints of the session, newest first, strictly after `before`. */
  compactionsOf(sessionId: string, before: CompactionBoundary | null, limit: number): Promise<CheckpointRow[]>;
  /** TOOL_REQUEST and TOOL_RESULT checkpoints of `turnIds` (any attempt). */
  turnToolCheckpoints(turnIds: readonly string[]): Promise<CheckpointRow[]>;
  /** The stored context plans of the session's attempts (bounded). */
  attemptPlans(sessionId: string, limit: number): Promise<AttemptPlanRow[]>;
  /** S10-B2 (BR-30): the PROMPT exposure rows of one turn (a retry of the turn never writes the same source twice). */
  promptExposuresOfTurn(turnId: string): Promise<ExposureRow[]>;
}

export interface AiNativeContextUnit {
  session: AiNativeTx;
  profile: AiNativeProfileTx;
  experiments: AiNativeExperimentsTx;
  context: AiNativeContextTx;
}

export interface AiNativeContextStore {
  /** With `workspaceId`, membership is checked before `work` runs (neutral 404); without, the caller's owner check decides. */
  withActor<T>(scope: { actorUserId: string; workspaceId?: string }, mode: "read" | "write", work: (unit: AiNativeContextUnit) => Promise<T>): Promise<T>;
}

/** Bounds of the context reads. */
export const AI_NATIVE_CONTEXT_READ_LIMITS = Object.freeze({
  /** Turns a v1 compile reads to find the turns a plan drops since the latest checkpoint. */
  turnsWindow: 240,
  compactionPage: 50,
  attemptPlans: 400,
  exposuresScanned: 1_000,
});
