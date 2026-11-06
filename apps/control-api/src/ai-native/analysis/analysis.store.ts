/**
 * S3-B1 analysis persistence port (`AiNativeAnalysisStore`), its row shapes
 * and the in-memory fake used by tests. The PostgreSQL implementation over
 * migration 148 is `analysis.repository.ts`.
 *
 * Every unit of work is one short transaction. Actor units re-check
 * workspace membership before the work runs (neutral 404); system units
 * (dispatcher, worker ingress, lease sweep) are never reachable from a
 * browser route.
 *
 * What this port never does: update or delete a binding, an analysis, an
 * attempt state or an artifact manifest (append-only; a transition is a new
 * state row), release a reservation twice (the release reports whether it
 * changed anything), expose a storage path to a caller other than the
 * artifact reader, or hold a transaction across a worker run.
 */

import type { ComputeOccupancyCounts } from "../../research/compute-occupancy"; // W2A U-R4
import type { AnalysisBudgetBasis } from "./effective-budget"; // A3-E
import { AiNativeError } from "../ai-native.error";
import { isPreviewAnalysis } from "./analysis.ports"; // S11-B3 (F7-09)
import { type WorkerFenceRow, workerFenceRefusal } from "./worker-fence"; // A4-D
import type {
  AiNativeAnalysisEstimate,
  AiNativeAnalysisKind,
  AiNativeAnalysisSpec,
  AiNativeAnalysisStatus,
  AiNativeArtifactKind,
  AiNativeArtifactRow,
  AiNativeArtifactState,
  AiNativeContextRef,
  AiNativeMarketBinding,
} from "../session.contract";
import type { AuditRow } from "../session.store";

export const AI_NATIVE_ANALYSIS_STORE = Symbol("AI_NATIVE_ANALYSIS_STORE");

export const TERMINAL_ANALYSIS_STATUSES: ReadonlySet<AiNativeAnalysisStatus> = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);

export interface MarketBindingRow {
  binding_ref: string;
  workspace_id: string;
  actor_user_id: string;
  source_kind: AiNativeMarketBinding["source_kind"];
  body: AiNativeMarketBinding;
  idempotency_key: string;
  request_digest: string;
  created_at_utc_ms: number;
}

export interface AnalysisRow {
  analysis_id: string;
  workspace_id: string;
  session_id: string;
  task_id: string | null;
  actor_user_id: string;
  origin: "USER" | "AGENT" | "APPROVAL";
  kind: AiNativeAnalysisKind;
  definition_version: string;
  spec: AiNativeAnalysisSpec;
  spec_digest: string;
  code_digest: string;
  binding_ref: string | null;
  source_kind: "REAL" | "FIXTURE";
  labels_allowed: boolean;
  estimate: AiNativeAnalysisEstimate;
  allowance_grant_ref: string | null;
  idempotency_key: string | null;
  created_at_utc_ms: number;
  /* A3-E (A3 §11.3, migration 196): the effective budget the request was pinned to; absent (older rows, unwired) or null = none recorded. */
  budget_ref?: string | null;
  budget_basis?: AnalysisBudgetBasis | null;
}

/** One row of the append-only attempt state log; seq 1 (QUEUED) names the attempt. */
export interface AttemptStateRow {
  attempt_id: string;
  seq: number;
  analysis_id: string;
  ordinal: number;
  runner: "WORKER" | "IN_PROCESS_TS";
  fencing_token: number;
  status: AiNativeAnalysisStatus;
  reason_code: string | null;
  detail: Record<string, unknown> | null;
  at_utc_ms: number;
}

export interface ArtifactManifestRow {
  artifact_id: string;
  workspace_id: string;
  analysis_id: string;
  attempt_id: string;
  artifact_key: string;
  kind: AiNativeArtifactKind;
  schema_version: string;
  title: string;
  state: AiNativeArtifactState;
  columns: string[] | null;
  rows_count: number | null;
  digest: string | null;
  size_bytes: number | null;
  storage_ref: string | null;
  inline_rows: AiNativeArtifactRow[] | null;
  coverage: "COMPLETE" | "PARTIAL";
  truncated: boolean;
  not_persisted_reason: string | null;
  created_at_utc_ms: number;
  /** S11-B3 (F14-01): rows the output cap cut; absent / null when the worker did not count (rows written before migration 160). */
  rows_dropped?: number | null;
}

/**
 * S11-B3 (F14-04, migration 160): a durable cancel request of one attempt,
 * read by every runner that holds the attempt (any replica, any transport).
 * The request, never the outcome: the attempt state log records CANCELLED.
 */
export interface CancelRequestRow {
  attempt_id: string;
  analysis_id: string;
  workspace_id: string;
  actor_user_id: string;
  reason_code: string;
  requested_at_utc_ms: number;
}

export interface ReservationRow {
  reservation_id: string;
  profile: "analysis_v1";
  workspace_id: string;
  analysis_id: string;
  attempt_id: string;
  memory_bytes: number;
  cpu_ms: number;
  wall_ms: number;
  state: "ACTIVE" | "RELEASED";
  acquired_at_utc_ms: number;
  lease_expires_utc_ms: number;
  released_at_utc_ms: number | null;
  release_reason: "TERMINAL_RESULT" | "LEASE_EXPIRED" | "DISPATCH_FAILED" | null;
}

export interface JobOutboxRow {
  outbox_id: string;
  workspace_id: string;
  analysis_id: string;
  attempt_id: string;
  subject: "ai_native.analysis.v1";
  payload: Record<string, string | number>;
  created_at_utc_ms: number;
  claimed_at_utc_ms: number | null;
  claim_owner: string | null;
  acked_at_utc_ms: number | null;
}

export interface AnalysisSessionFacts {
  session_id: string;
  workspace_id: string;
  owner_user_id: string;
  pinned_refs: AiNativeContextRef[];
  /** S11-K4: the session's context revision the pins belong to (the per-analysis affordance names it); absent → 0, as drafts / capsules rows. */
  context_revision?: number;
}

export interface AnalysisListBoundary {
  createdAtUtcMs: number;
  analysisId: string;
}

/** A QUEUED attempt of the cell, in queue order (dispatched first, then oldest). */
export interface QueuedAttempt {
  attempt_id: string;
  analysis_id: string;
  workspace_id: string;
  queued_at_utc_ms: number;
  reserved: boolean;
  /** S11-B3 (F7-09): an internal ALPHA_PREVIEW attempt (it shares the analysis_v1 slot, S4 Q-04). */
  preview?: boolean;
  /** S11-C4 (BR-12): the person who created the analysis (fair share by person); absent from an older store → the attempt is its own owner. */
  actor_user_id?: string;
}

export interface AiNativeAnalysisTx {
  isMember(workspaceId: string, userId: string): Promise<boolean>;
  sessionFacts(sessionId: string): Promise<AnalysisSessionFacts | null>;

  insertBinding(row: MarketBindingRow): Promise<void>;
  getBinding(bindingRef: string): Promise<MarketBindingRow | null>;
  findBindingByKey(workspaceId: string, actorUserId: string, idempotencyKey: string): Promise<MarketBindingRow | null>;

  insertAnalysis(row: AnalysisRow): Promise<void>;
  getAnalysis(analysisId: string): Promise<AnalysisRow | null>;
  findAnalysisByKey(workspaceId: string, actorUserId: string, idempotencyKey: string): Promise<AnalysisRow | null>;
  /** Newest first, strictly after `before` when given. */
  listAnalyses(sessionId: string, before: AnalysisListBoundary | null, limit: number): Promise<AnalysisRow[]>;
  /** Every analysis of a session that counts toward its allowance (no grant ref), bounded. */
  allowanceAnalyses(sessionId: string, limit: number): Promise<AnalysisRow[]>;
  /** A3 §9.3 (Resume summary): per session, how many analyses of another kind than `excludedKind` it has and the newest one's id (a session with none is left out). */
  analysisTalliesOfSessions(sessionIds: readonly string[], excludedKind: string): Promise<{ session_id: string; count: number; newest_analysis_id: string }[]>;

  insertAttemptState(row: AttemptStateRow): Promise<void>;
  /** Every state row of the given analyses, ordered by attempt then seq. */
  attemptStates(analysisIds: readonly string[]): Promise<AttemptStateRow[]>;
  attemptStatesOf(attemptId: string): Promise<AttemptStateRow[]>;

  insertArtifact(row: ArtifactManifestRow): Promise<void>;
  artifacts(analysisId: string): Promise<ArtifactManifestRow[]>;
  getArtifact(artifactId: string): Promise<ArtifactManifestRow | null>;

  /** Serializes governor decisions for the profile (PostgreSQL: a transaction advisory lock). */
  lockGovernor(): Promise<void>;
  activeReservations(): Promise<ReservationRow[]>;
  insertReservation(row: ReservationRow): Promise<void>;
  reservationOf(attemptId: string): Promise<ReservationRow | null>;
  /** ACTIVE → RELEASED once; false when it was already released (idempotent). */
  releaseReservation(attemptId: string, reason: NonNullable<ReservationRow["release_reason"]>, at: number): Promise<boolean>;
  queuedAttempts(limit: number): Promise<QueuedAttempt[]>;
  /** S11-C4 (BR-12): who was served most recently: the newest analysis_v1 reservations (any state), newest first, bounded; optional for older stores. */
  recentAcquisitions?(limit: number): Promise<Array<{ workspace_id: string; actor_user_id: string; acquired_at_utc_ms: number }>>;
  /**
   * W2A U-R4 (A3 §6.2, §11.2): the workspace's compute occupancy under the Research scheduler lock of that workspace
   * (taken here, after `lockGovernor`; Research never takes the governor lock): HEAVY jobs and analyses holding a live
   * lease and the live HEAVY places (`research/compute-occupancy.ts`). Optional: an older store (the in-memory harness)
   * has no Research tables and keeps the S12 behaviour (the governor's cell cap only).
   */
  computeOccupancy?(workspaceId: string, nowUtcMs: number): Promise<ComputeOccupancyCounts>;

  insertOutbox(row: JobOutboxRow): Promise<void>;
  /** Oldest unacked rows whose claim is absent or older than `staleBefore`; marks them claimed by `owner`. */
  claimOutbox(owner: string, limit: number, staleBefore: number, now: number): Promise<JobOutboxRow[]>;
  /** Give a claim back without acking (no capacity); the row is claimable again at once. */
  unclaimOutbox(outboxId: string): Promise<void>;
  ackOutbox(outboxId: string, now: number): Promise<void>;
  outboxOf(attemptId: string): Promise<JobOutboxRow | null>;

  insertAudit(row: AuditRow): Promise<void>;
  /** S11-B3 (F14-04): one request per attempt; false when the attempt already has one (idempotent, nothing written). */
  insertCancelRequest(row: CancelRequestRow): Promise<boolean>;
  /** S11-B3 (F14-04): the requests of the given attempts (bounded by the caller's list). */
  cancelRequestsOf(attemptIds: readonly string[]): Promise<CancelRequestRow[]>;
  /** `ai_native.command_receipts` (the rerun key, API_AND_TOOL §1 rule). */
  findCommandReceipt(workspaceId: string, idempotencyKey: string): Promise<CommandReceiptRow | null>;
  insertCommandReceipt(row: CommandReceiptRow): Promise<void>;
  /**
   * S12-P2A (QF-00-07): the actor's own analysis jobs whose latest attempt is QUEUED / RUNNING, split into jobs that back a preview
   * (`ai_native.previews.analysis_id`) and the rest. Optional (absent = the Loop Map part is not readable here).
   */
  loopJobCounts?(workspaceId: string, actorUserId: string): Promise<{ analyses: number; previews: number }>;
  /** A4-D (migration 205): the claim fence rows of one attempt, oldest first. Optional (absent = no fence; the transport keeps the S11 path). */
  workerFences?(attemptId: string): Promise<WorkerFenceRow[]>;
  /** A4-D: append one fence row; false when the guard (compare-and-set) or a unique key refuses it, nothing written. */
  insertWorkerFence?(row: WorkerFenceRow): Promise<boolean>;
  /** A4-D: the newest fence rows of every attempt, newest first, bounded (the ADMIN workers read). */
  recentWorkerFences?(limit: number): Promise<WorkerFenceRow[]>;
}

/** One stored receipt of a keyed write (the same table as the session writes). */
export interface CommandReceiptRow {
  workspace_id: string;
  idempotency_key: string;
  operation_id: string;
  actor_user_id: string;
  request_digest: string;
  response: Record<string, unknown>;
  created_at_utc_ms: number;
}

export interface AiNativeAnalysisStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T>;
  /** Dispatcher, ingress and sweep units; never reachable from a browser route. */
  withSystem<T>(work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T>;
}

export function analysisNotReadable(): AiNativeError {
  return new AiNativeError("ANALYSIS_NOT_READABLE", "AI Native resource was not found.", 404);
}

// ------------------------------------------------------------ memory fake

interface MemoryState {
  members: Set<string>;
  sessions: Map<string, AnalysisSessionFacts>;
  bindings: MarketBindingRow[];
  analyses: AnalysisRow[];
  states: AttemptStateRow[];
  artifacts: ArtifactManifestRow[];
  reservations: ReservationRow[];
  outbox: JobOutboxRow[];
  audit: AuditRow[];
  receipts: CommandReceiptRow[];
  cancelRequests: CancelRequestRow[]; // S11-B3 (F14-04)
  fences: WorkerFenceRow[]; // A4-D (migration 205)
}

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

/**
 * In-memory `AiNativeAnalysisStore` for tests: the same invariants as the
 * migration (append-only rows, each status once per attempt, one terminal
 * row, transitions only from a non-terminal state, release once). A failed
 * unit of work leaves no trace (copy-on-write per unit).
 */
export class AiNativeAnalysisMemoryStore implements AiNativeAnalysisStore {
  state: MemoryState = {
    members: new Set(), sessions: new Map(), bindings: [], analyses: [], states: [], artifacts: [], reservations: [], outbox: [], audit: [], receipts: [],
    cancelRequests: [], // S11-B3
    fences: [], // A4-D
  };
  private queue: Promise<unknown> = Promise.resolve();
  /** S12-P2A (QF-00-07) test hook: analysis ids that back a preview (the repository joins `ai_native.previews`). */
  readonly previewAnalysisIds = new Set<string>();

  addMember(workspaceId: string, userId: string): void {
    this.state.members.add(`${workspaceId}\u0000${userId}`);
  }

  addSession(facts: AnalysisSessionFacts): void {
    this.state.sessions.set(facts.session_id, clone(facts));
  }

  /** Replace the pins of a session (tests mirror a context patch). */
  setPins(sessionId: string, pins: AiNativeContextRef[]): void {
    const facts = this.state.sessions.get(sessionId);
    if (facts) facts.pinned_refs = clone(pins);
  }

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, _mode: "read" | "write", work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T> {
    return this.unit(async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) throw analysisNotReadable();
      return work(tx);
    });
  }

  withSystem<T>(work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T> {
    return this.unit(work);
  }

  private unit<T>(work: (tx: AiNativeAnalysisTx) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const draft: MemoryState = {
        members: new Set(this.state.members),
        sessions: new Map([...this.state.sessions].map(([key, value]) => [key, clone(value)])),
        bindings: clone(this.state.bindings),
        analyses: clone(this.state.analyses),
        states: clone(this.state.states),
        artifacts: clone(this.state.artifacts),
        reservations: clone(this.state.reservations),
        outbox: clone(this.state.outbox),
        audit: clone(this.state.audit),
        receipts: clone(this.state.receipts),
        cancelRequests: clone(this.state.cancelRequests ?? []), // S11-B3
        fences: clone(this.state.fences ?? []), // A4-D
      };
      const result = await work(this.tx(draft));
      this.state = draft;
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private tx(s: MemoryState): AiNativeAnalysisTx {
    const latest = (attemptId: string) => s.states.filter((row) => row.attempt_id === attemptId).sort((a, b) => b.seq - a.seq)[0] ?? null;
    return {
      isMember: async (workspaceId, userId) => s.members.has(`${workspaceId}\u0000${userId}`),
      sessionFacts: async (sessionId) => clone(s.sessions.get(sessionId) ?? null),
      insertBinding: async (row) => {
        if (s.bindings.some((item) => item.binding_ref === row.binding_ref
          || (item.workspace_id === row.workspace_id && item.actor_user_id === row.actor_user_id && item.idempotency_key === row.idempotency_key))) {
          throw new Error("unique violation");
        }
        s.bindings.push(clone(row));
      },
      getBinding: async (ref) => clone(s.bindings.find((item) => item.binding_ref === ref) ?? null),
      findBindingByKey: async (workspaceId, actorUserId, key) =>
        clone(s.bindings.find((item) => item.workspace_id === workspaceId && item.actor_user_id === actorUserId && item.idempotency_key === key) ?? null),
      insertAnalysis: async (row) => {
        if (s.analyses.some((item) => item.analysis_id === row.analysis_id
          || (row.idempotency_key !== null && item.workspace_id === row.workspace_id && item.actor_user_id === row.actor_user_id && item.idempotency_key === row.idempotency_key)
          || (row.allowance_grant_ref !== null && item.allowance_grant_ref === row.allowance_grant_ref))) {
          throw new Error("unique violation");
        }
        s.analyses.push(clone(row));
      },
      getAnalysis: async (id) => clone(s.analyses.find((item) => item.analysis_id === id) ?? null),
      findAnalysisByKey: async (workspaceId, actorUserId, key) =>
        clone(s.analyses.find((item) => item.workspace_id === workspaceId && item.actor_user_id === actorUserId && item.idempotency_key === key) ?? null),
      listAnalyses: async (sessionId, before, limit) => clone(s.analyses
        .filter((item) => item.session_id === sessionId)
        .sort((a, b) => b.created_at_utc_ms - a.created_at_utc_ms || (a.analysis_id < b.analysis_id ? 1 : -1))
        .filter((item) => before === null || item.created_at_utc_ms < before.createdAtUtcMs
          || (item.created_at_utc_ms === before.createdAtUtcMs && item.analysis_id < before.analysisId))
        .slice(0, limit)),
      allowanceAnalyses: async (sessionId, limit) =>
        clone(s.analyses.filter((item) => item.session_id === sessionId && item.allowance_grant_ref === null).slice(0, limit)),
      analysisTalliesOfSessions: async (sessionIds, excludedKind) => sessionIds.flatMap((sessionId) => { // A3 §9.3
        const own = s.analyses.filter((item) => item.session_id === sessionId && item.kind !== excludedKind)
          .sort((a, b) => b.created_at_utc_ms - a.created_at_utc_ms || (a.analysis_id < b.analysis_id ? 1 : -1));
        return own[0] ? [{ session_id: sessionId, count: own.length, newest_analysis_id: own[0].analysis_id }] : [];
      }),
      insertAttemptState: async (row) => {
        if (s.states.some((item) => item.attempt_id === row.attempt_id && (item.seq === row.seq || item.status === row.status))) {
          throw new Error("unique violation");
        }
        if ((row.seq === 1) !== (row.status === "QUEUED")) throw new Error("check violation");
        if (row.seq > 1) {
          const previous = latest(row.attempt_id);
          if (!previous || previous.seq !== row.seq - 1 || TERMINAL_ANALYSIS_STATUSES.has(previous.status)
            || previous.fencing_token !== row.fencing_token || previous.analysis_id !== row.analysis_id) {
            throw new Error("transition guard");
          }
        } else if (s.states.some((item) => item.analysis_id === row.analysis_id && item.ordinal === row.ordinal && item.seq === 1)) {
          throw new Error("unique violation");
        }
        s.states.push(clone(row));
      },
      attemptStates: async (ids) => clone(s.states.filter((item) => ids.includes(item.analysis_id))
        .sort((a, b) => (a.attempt_id === b.attempt_id ? a.seq - b.seq : 0))),
      attemptStatesOf: async (attemptId) => clone(s.states.filter((item) => item.attempt_id === attemptId).sort((a, b) => a.seq - b.seq)),
      insertArtifact: async (row) => {
        if (s.artifacts.some((item) => item.artifact_id === row.artifact_id || (item.attempt_id === row.attempt_id && item.artifact_key === row.artifact_key))) {
          throw new Error("unique violation");
        }
        s.artifacts.push(clone(row));
      },
      artifacts: async (analysisId) => clone(s.artifacts.filter((item) => item.analysis_id === analysisId)),
      getArtifact: async (artifactId) => clone(s.artifacts.find((item) => item.artifact_id === artifactId) ?? null),
      lockGovernor: async () => undefined,
      activeReservations: async () => clone(s.reservations.filter((item) => item.state === "ACTIVE")),
      insertReservation: async (row) => {
        if (s.reservations.some((item) => item.attempt_id === row.attempt_id)) throw new Error("unique violation");
        s.reservations.push(clone(row));
      },
      reservationOf: async (attemptId) => clone(s.reservations.find((item) => item.attempt_id === attemptId) ?? null),
      releaseReservation: async (attemptId, reason, at) => {
        const row = s.reservations.find((item) => item.attempt_id === attemptId && item.state === "ACTIVE");
        if (!row) return false;
        row.state = "RELEASED";
        row.released_at_utc_ms = at;
        row.release_reason = reason;
        return true;
      },
      queuedAttempts: async (limit) => {
        const queued: QueuedAttempt[] = [];
        const attemptIds = [...new Set(s.states.map((item) => item.attempt_id))];
        for (const attemptId of attemptIds) {
          const current = latest(attemptId);
          if (!current || current.status !== "QUEUED") continue;
          const analysis = s.analyses.find((item) => item.analysis_id === current.analysis_id);
          const reserved = s.reservations.some((item) => item.attempt_id === attemptId && item.state === "ACTIVE");
          queued.push({ attempt_id: attemptId, analysis_id: current.analysis_id, workspace_id: analysis?.workspace_id ?? "", queued_at_utc_ms: current.at_utc_ms, reserved,
            preview: analysis !== undefined && isPreviewAnalysis(analysis), // S11-B3 (F7-09)
            ...(analysis ? { actor_user_id: analysis.actor_user_id } : {}) }); // S11-C4 (BR-12)
        }
        return queued
          .sort((a, b) => Number(b.reserved) - Number(a.reserved) || a.queued_at_utc_ms - b.queued_at_utc_ms || (a.attempt_id < b.attempt_id ? -1 : 1))
          .slice(0, limit);
      },
      // S11-C4 (BR-12)
      recentAcquisitions: async (limit) => s.reservations
        .map((item) => ({ item, analysis: s.analyses.find((row) => row.analysis_id === item.analysis_id) }))
        .filter((row) => row.analysis !== undefined)
        .sort((l, r) => r.item.acquired_at_utc_ms - l.item.acquired_at_utc_ms)
        .slice(0, limit)
        .map((row) => ({ workspace_id: row.analysis!.workspace_id, actor_user_id: row.analysis!.actor_user_id, acquired_at_utc_ms: row.item.acquired_at_utc_ms })),
      insertOutbox: async (row) => {
        if (s.outbox.some((item) => item.outbox_id === row.outbox_id || item.attempt_id === row.attempt_id)) throw new Error("unique violation");
        s.outbox.push(clone(row));
      },
      claimOutbox: async (owner, limit, staleBefore, now) => {
        const rows = s.outbox
          .filter((item) => item.acked_at_utc_ms === null && (item.claimed_at_utc_ms === null || item.claimed_at_utc_ms < staleBefore))
          .sort((a, b) => a.created_at_utc_ms - b.created_at_utc_ms || (a.outbox_id < b.outbox_id ? -1 : 1))
          .slice(0, limit);
        for (const row of rows) {
          row.claimed_at_utc_ms = now;
          row.claim_owner = owner;
        }
        return clone(rows);
      },
      unclaimOutbox: async (outboxId) => {
        const row = s.outbox.find((item) => item.outbox_id === outboxId);
        if (row && row.acked_at_utc_ms === null) {
          row.claimed_at_utc_ms = null;
          row.claim_owner = null;
        }
      },
      ackOutbox: async (outboxId, now) => {
        const row = s.outbox.find((item) => item.outbox_id === outboxId);
        if (row && row.acked_at_utc_ms === null) row.acked_at_utc_ms = now;
      },
      outboxOf: async (attemptId) => clone(s.outbox.find((item) => item.attempt_id === attemptId) ?? null),
      insertAudit: async (row) => {
        s.audit.push(clone(row));
      },
      findCommandReceipt: async (workspaceId, key) =>
        clone(s.receipts.find((item) => item.workspace_id === workspaceId && item.idempotency_key === key) ?? null),
      insertCommandReceipt: async (row) => {
        if (s.receipts.some((item) => item.workspace_id === row.workspace_id && item.idempotency_key === row.idempotency_key)) throw new Error("unique violation");
        s.receipts.push(clone(row));
      },
      // S11-B3 (F14-04): the migration 160 rules — one request per attempt, an attempt of its analysis in its workspace.
      insertCancelRequest: async (row) => {
        if (s.cancelRequests.some((item) => item.attempt_id === row.attempt_id)) return false;
        const analysis = s.analyses.find((item) => item.analysis_id === row.analysis_id);
        if (!analysis || analysis.workspace_id !== row.workspace_id
          || !s.states.some((item) => item.attempt_id === row.attempt_id && item.analysis_id === row.analysis_id && item.seq === 1)) {
          throw new Error("check violation");
        }
        s.cancelRequests.push(clone(row));
        return true;
      },
      cancelRequestsOf: async (attemptIds) => clone(s.cancelRequests.filter((item) => attemptIds.includes(item.attempt_id))),
      // A4-D: the migration 205 guard (`workerFenceRefusal`), append-only.
      workerFences: async (attemptId) => clone(s.fences.filter((item) => item.attempt_id === attemptId)),
      insertWorkerFence: async (row) => {
        if (workerFenceRefusal(s.fences, row, s.states) !== null) return false;
        s.fences.push(clone(row));
        return true;
      },
      recentWorkerFences: async (limit) => clone([...s.fences].reverse().slice(0, limit)),
      // S12-P2A (QF-00-07): the latest attempt (highest ordinal) of each own analysis, its latest state (highest seq).
      loopJobCounts: async (workspaceId, actorUserId) => {
        const counts = { analyses: 0, previews: 0 };
        for (const analysis of s.analyses) {
          if (analysis.workspace_id !== workspaceId || analysis.actor_user_id !== actorUserId) continue;
          const rows = s.states.filter((row) => row.analysis_id === analysis.analysis_id);
          const ordinal = Math.max(0, ...rows.map((row) => row.ordinal));
          const latest = rows.filter((row) => row.ordinal === ordinal).sort((left, right) => right.seq - left.seq)[0];
          if (latest?.status !== "QUEUED" && latest?.status !== "RUNNING") continue;
          if (this.previewAnalysisIds.has(analysis.analysis_id)) counts.previews += 1;
          else counts.analyses += 1;
        }
        return counts;
      },
    };
  }
}
