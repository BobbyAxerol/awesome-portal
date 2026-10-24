/**
 * S7-B1 memory persistence port (migration 153): review attempts and review
 * outputs, plus the one unit of work the memory services run in. A unit
 * binds the session (145), profile (147 + 153 retractions / relations),
 * experiments (151 / 152) and memory (153) statement sets to one client and
 * one transaction, so a review request commits its task, turns, attempt,
 * outbox row and review attempt together, a finding submission commits its
 * records, relations and output together, and the readout reads one
 * consistent snapshot of every table it derives from.
 *
 * What this port never does: update or delete a row (append-only; a review
 * state is derived on read), take a relation name or SQL from a caller, read
 * `research.*`, hold a transaction across an upstream or provider call, or
 * keep a Portal user.
 */

import type { AiNativeContextTx } from "../context/context.store";
import type { AiNativeExperimentsTx } from "../experiments/experiments.store";
import type { AiNativeProfileTx } from "../profile/profile.repository";
import type { AiNativeTx } from "../session.store";
import type { AiNativeReviewEvidenceRead, AiNativeReviewOutput, AiNativeReviewScope } from "./memory.contract";

/** DI token of the memory unit-of-work port: the composite PostgreSQL repository in the app, an in-memory composite in tests. */
export const AI_NATIVE_MEMORY_STORE = Symbol("AI_NATIVE_MEMORY_STORE");

/** One review attempt (DX-202); `scope_key` names the (session, scope) the attempt cap counts. */
export interface ReviewAttemptRow {
  review_id: string;
  workspace_id: string;
  session_id: string;
  task_id: string;
  turn_id: string;
  scope: AiNativeReviewScope;
  scope_key: string;
  ordinal: number;
  evidence_read: AiNativeReviewEvidenceRead[];
  actor_user_id: string;
  created_at_utc_ms: number;
}

/** The one accepted finding submission of an attempt (DX-204). */
export interface ReviewOutputRow {
  review_id: string;
  workspace_id: string;
  body: AiNativeReviewOutput;
  created_at_utc_ms: number;
}

export interface AiNativeMemoryTx {
  insertReviewAttempt(row: ReviewAttemptRow): Promise<void>;
  getReviewAttempt(reviewId: string): Promise<ReviewAttemptRow | null>;
  /** The attempt bound to an AGENT turn (`reviews.submit` resolves its attempt from the live turn, never from arguments). */
  reviewAttemptOfTurn(turnId: string): Promise<ReviewAttemptRow | null>;
  /** Attempts of one (session, scope), ordinal ascending. */
  reviewAttemptsOfScope(sessionId: string, scopeKey: string): Promise<ReviewAttemptRow[]>;
  /** Attempts of one session, newest first. */
  reviewAttemptsOfSession(sessionId: string, limit: number): Promise<ReviewAttemptRow[]>;
  insertReviewOutput(row: ReviewOutputRow): Promise<void>;
  reviewOutputsOf(reviewIds: readonly string[]): Promise<ReviewOutputRow[]>;
}

/** One unit of work over every statement set the memory services use, on one client. */
export interface AiNativeMemoryUnit {
  session: AiNativeTx;
  profile: AiNativeProfileTx;
  experiments: AiNativeExperimentsTx;
  memory: AiNativeMemoryTx;
  /** S10-B2 (F10-04): the context statements, so a review turn evaluates and commits compaction like a chat turn (same client). */
  context: AiNativeContextTx;
}

export interface AiNativeMemoryStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeMemoryUnit) => Promise<T>): Promise<T>;
}

/** Bounds of the memory reads (DX-200 [SUY RA]). */
export const AI_NATIVE_MEMORY_READ_LIMITS = Object.freeze({
  attemptsPerSession: 50,
  recordsPerScope: 64,
  exposuresPerScope: 256,
  eventsScanned: 2_000,
  eventsPage: 500,
});
