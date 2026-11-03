/**
 * In-memory `AiNativeExperimentsStore` for experiments service / controller /
 * tool tests and for S5-B2 / S5-D1 unit specs. It is never registered in the
 * Nest module and never used by a route.
 *
 * Units of work are serialized (the experiment and command locks are
 * therefore implicit) and roll back on a throw (the state is cloned at the
 * start), like one PostgreSQL transaction. It keeps the migration 151 rules a
 * test can observe: every table is append-only except the three lease columns
 * of a command (CAS on the fencing token, never backwards); `(experiment_id,
 * seq)`, `plan_revision_id` per approval, `node_id` per command,
 * `(workspace_id, client_intent_id)`, `(command_id, seq)`, one run per
 * command and per workspace, `(command_id, ordinal)` and `(attempt_id, late)`
 * are unique and a revision's parent is the previous head (a violation raises
 * the same `AiNativeExperimentsConcurrentWrite` as the PostgreSQL unique
 * key); command receipts are unique per `(workspace_id, idempotency_key)`.
 * `concurrent = true` runs units without the queue to exercise the keys.
 *
 * S6-B1 (migration 152): reuse verifications, experiment controls (gapless
 * `(experiment_id, seq)`), approval revocations (`UNIQUE(approval_id)`),
 * pacing receipts and run cancel receipts are append-only; a command is
 * minted only for an EXECUTE node (the 152 trigger, 23514 → unavailable);
 * a CARRIED node names an earlier EXECUTE node of the same key with a command.
 */

import { AiNativeError } from "../ai-native.error";
import type { AuditRow } from "../session.store";
import {
  AiNativeExperimentsConcurrentWrite,
  experimentNotReadable,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type ApprovalRow,
  type CommandRow,
  type CommandStateRow,
  type DispatchAttemptRow,
  type DispatchOutcomeRow,
  type ExperimentRow,
  type ExperimentSessionFacts,
  type ExperimentsCommandReceiptRow,
  type PlanNodeRow,
  type PlanRevisionRow,
  type ReconcileRow,
  type ApprovalRevocationRow,
  type ExperimentControlRow,
  type PacingReceiptRow,
  type ReuseVerificationRow,
  type RunCancelRow,
  type ViewSelectionRow,
  type BatchContinuationRow, // S11-B5
  type FullVerificationRow, // A3 W2D
  type LoopExperimentCounts, // S12-P2A
  type PreflightRefusalRow, // A3-D F41
} from "./experiments.store";
import type { RunnerInstanceRow, RunnerLeaseRow } from "./dispatch/runner.store"; // S12-P2A

export interface ExperimentsMemoryState {
  members: string[];
  sessions: Record<string, ExperimentSessionFacts>;
  experiments: ExperimentRow[];
  revisions: PlanRevisionRow[];
  nodes: PlanNodeRow[];
  approvals: ApprovalRow[];
  commands: CommandRow[];
  states: CommandStateRow[];
  attempts: DispatchAttemptRow[];
  outcomes: DispatchOutcomeRow[];
  reconciles: ReconcileRow[];
  receipts: ExperimentsCommandReceiptRow[];
  audit: AuditRow[];
  /* S6-B1 (migration 152). */
  verifications: ReuseVerificationRow[];
  controls: ExperimentControlRow[];
  revocations: ApprovalRevocationRow[];
  pacing: PacingReceiptRow[];
  cancels: RunCancelRow[];
  // A3-D F41 (migration 193): preflight refusal receipts (append-only).
  refusals?: PreflightRefusalRow[];
  /* S10-B1 (F9-03, migration 157): creation order of each reuse verification (the identity of `reuse_verification_order`). */
  verificationSeq?: Record<string, number>;
  /* S10-B1 (BR-78, migration 157): persisted view-context selections (append-only). */
  selections?: ViewSelectionRow[];
  // S11-B5 (BR-76, migration 162): batch continuation rows (append-only).
  continuations?: BatchContinuationRow[];
  // S12-P2A (QF-04-14, migration 171): batch runner instances and per-experiment leases (`runner.memory-store.ts` writes them).
  runnerInstances?: RunnerInstanceRow[];
  runnerLeases?: RunnerLeaseRow[];
  // S12-P2A (QF-00-07): run status observations a test records (command id → terminal?), the repository's `run_status_observations`.
  runObservations?: Record<string, boolean>;
  // A3 W2D (migration 204): full verifications recorded on experiments (append-only).
  fullVerifications?: FullVerificationRow[];
}

const clone = <T>(value: T): T => structuredClone(value);

const newestFirst = <T extends { created_at_utc_ms: number }>(rows: T[], id: (row: T) => string) =>
  [...rows].sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (id(right) > id(left) ? 1 : id(right) < id(left) ? -1 : 0));

export class AiNativeExperimentsMemoryStore implements AiNativeExperimentsStore {
  state: ExperimentsMemoryState = {
    members: [], sessions: {}, experiments: [], revisions: [], nodes: [], approvals: [], commands: [], states: [], attempts: [], outcomes: [],
    reconciles: [], receipts: [], audit: [], verifications: [], controls: [], revocations: [], pacing: [], cancels: [],
    /* S10-B1 */ verificationSeq: {}, selections: [],
    /* S11-B5 */ continuations: [],
  };
  private queue: Promise<unknown> = Promise.resolve();
  /** Test hook: when set, units of work are not serialized (to exercise the unique keys instead of the locks). */
  concurrent = false;

  /** S11-F1 (Q1-OBS-3): `joinedAtUtcMs` is when this membership began (default 0, before any row a test writes). */
  addMember(workspaceId: string, userId: string, joinedAtUtcMs = 0): void {
    this.state.members.push(`${workspaceId}\u0000${userId}`);
    this.joinedAt.set(`${workspaceId}\u0000${userId}`, joinedAtUtcMs); // S11-F1
  }

  removeMember(workspaceId: string, userId: string): void {
    this.state.members = this.state.members.filter((key) => key !== `${workspaceId}\u0000${userId}`);
    this.joinedAt.delete(`${workspaceId}\u0000${userId}`); // S11-F1
  }

  /** S11-F1 (Q1-OBS-3): when each current membership began (the `workspace_members.joined_at` of the repository). */
  private readonly joinedAt = new Map<string, number>();

  addSession(facts: ExperimentSessionFacts): void {
    this.state.sessions[facts.session_id] = { ...facts };
  }

  /**
   * S12-P2A: run `work` on the state inside the same unit queue as `withActor` (rolled back on a throw), for the runner memory store;
   * never reachable from a route.
   */
  exclusive<T>(work: (state: ExperimentsMemoryState) => T | Promise<T>): Promise<T> {
    const unit = async () => {
      const saved = clone(this.state);
      try {
        return await work(this.state);
      } catch (error) {
        if (!this.concurrent) this.state = saved;
        throw error;
      }
    };
    if (this.concurrent) return unit();
    const run = this.queue.then(unit);
    this.queue = run.catch(() => undefined);
    return run;
  }

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, _mode: "read" | "write", work: (tx: AiNativeExperimentsTx) => Promise<T>): Promise<T> {
    const unit = async () => {
      const saved = clone(this.state);
      try {
        const tx = this.tx();
        if (!scope.actorUserId?.trim() || !(await tx.isMember(scope.workspaceId, scope.actorUserId))) throw experimentNotReadable();
        return await work(tx);
      } catch (error) {
        if (!this.concurrent) this.state = saved;
        throw error;
      }
    };
    if (this.concurrent) return unit();
    const run = this.queue.then(unit);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private tx(): AiNativeExperimentsTx {
    const s = () => this.state;
    const conflict = () => new AiNativeExperimentsConcurrentWrite();
    // Migration 151 target guard (23514 → `unavailable` in the repository): a row never carries a token the command has not issued.
    const fenced = (row: { command_id: string; fencing_token: number }) => {
      const command = s().commands.find((item) => item.command_id === row.command_id);
      if (command && command.fencing_token < row.fencing_token) throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
    };
    const latestState = (commandId: string) => s().states.filter((row) => row.command_id === commandId).sort((l, r) => r.seq - l.seq)[0] ?? null;
    // S6-B1: the read-only joins of a CARRIED node (origin revision, origin command).
    const withCarried = (row: PlanNodeRow): PlanNodeRow => {
      if (row.carried_from_node_id === null) return { ...row, carried_from_plan_revision_id: null, carried_from_command_id: null };
      const origin = s().nodes.find((item) => item.node_id === row.carried_from_node_id);
      return { ...row, carried_from_plan_revision_id: origin?.plan_revision_id ?? null,
        carried_from_command_id: s().commands.find((command) => command.node_id === row.carried_from_node_id)?.command_id ?? null };
    };
    return {
      isMember: async (workspaceId, userId) => s().members.includes(`${workspaceId}\u0000${userId}`),
      // S11-F1 (Q1-OBS-3): a member without a recorded join time joined at 0.
      memberSince: async (workspaceId, userId) =>
        s().members.includes(`${workspaceId}\u0000${userId}`) ? this.joinedAt.get(`${workspaceId}\u0000${userId}`) ?? 0 : null,
      sessionFacts: async (sessionId) => clone(s().sessions[sessionId] ?? null),
      lockExperiment: async () => undefined,
      lockCommand: async () => undefined,

      insertExperiment: async (row) => {
        if (s().experiments.some((item) => item.experiment_id === row.experiment_id)) throw conflict();
        s().experiments.push(clone(row));
      },
      getExperiment: async (experimentId) => clone(s().experiments.find((row) => row.experiment_id === experimentId) ?? null),
      listExperiments: async (workspaceId, filter, before, limit) =>
        clone(newestFirst(s().experiments.filter((row) => row.workspace_id === workspaceId
          && (filter.sessionId === undefined || row.session_id === filter.sessionId)), (row) => row.experiment_id)
          .filter((row) => !before || row.created_at_utc_ms < before.createdAtUtcMs
            || (row.created_at_utc_ms === before.createdAtUtcMs && row.experiment_id < before.id))
          .slice(0, limit)),
      latestExperimentOfSession: async (workspaceId, sessionId) =>
        clone(newestFirst(s().experiments.filter((row) => row.workspace_id === workspaceId && row.session_id === sessionId), (row) => row.experiment_id)[0] ?? null),
      // A3 §9.3 (Resume summary)
      latestExperimentsOfSessions: async (workspaceId, sessionIds) => clone(sessionIds.flatMap((sessionId) =>
        newestFirst(s().experiments.filter((row) => row.workspace_id === workspaceId && row.session_id === sessionId), (row) => row.experiment_id).slice(0, 1))),
      headPlanRevisionFacts: async (experimentIds) => experimentIds.flatMap((experimentId) =>
        s().revisions.filter((row) => row.experiment_id === experimentId).sort((l, r) => r.seq - l.seq).slice(0, 1)
          .map((row) => ({ experiment_id: row.experiment_id, plan_revision_id: row.plan_revision_id, seq: row.seq, compilation_status: row.compilation_status }))),
      approvalsOfPlanRevisions: async (planRevisionIds) => clone(s().approvals.filter((row) => planRevisionIds.includes(row.plan_revision_id))),

      insertPlanRevision: async (row) => {
        const own = s().revisions.filter((item) => item.experiment_id === row.experiment_id);
        if (s().revisions.some((item) => item.plan_revision_id === row.plan_revision_id) || own.some((item) => item.seq === row.seq)) throw conflict();
        const previous = own.find((item) => item.seq === row.seq - 1);
        if (row.seq > 1 && (!previous || previous.plan_revision_id !== row.parent_plan_revision_id)) throw conflict();
        s().revisions.push(clone(row));
      },
      getPlanRevision: async (planRevisionId) => clone(s().revisions.find((row) => row.plan_revision_id === planRevisionId) ?? null),
      headPlanRevision: async (experimentId) =>
        clone(s().revisions.filter((row) => row.experiment_id === experimentId).sort((l, r) => r.seq - l.seq)[0] ?? null),
      listPlanRevisions: async (experimentId, limit) =>
        clone(s().revisions.filter((row) => row.experiment_id === experimentId).sort((l, r) => r.seq - l.seq).slice(0, limit)),
      insertPlanNode: async (row) => {
        if (s().nodes.some((item) => item.node_id === row.node_id || (item.plan_revision_id === row.plan_revision_id
          && (item.node_key === row.node_key || item.dispatch_order === row.dispatch_order)))) {
          throw conflict();
        }
        // S6-B1 (152 guard): a CARRIED node keeps the command of an earlier EXECUTE node of the same key and experiment.
        if (row.carried_from_node_id !== null) {
          const origin = s().nodes.find((item) => item.node_id === row.carried_from_node_id);
          const originRevision = origin ? s().revisions.find((item) => item.plan_revision_id === origin.plan_revision_id) : undefined;
          const own = s().revisions.find((item) => item.plan_revision_id === row.plan_revision_id);
          if (!origin || origin.disposition !== "EXECUTE" || origin.node_key !== row.node_key || !originRevision || !own
            || originRevision.experiment_id !== own.experiment_id || originRevision.seq >= own.seq
            || !s().commands.some((command) => command.node_id === origin.node_id)) {
            throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
          }
        }
        const { carried_from_plan_revision_id: _revision, carried_from_command_id: _command, ...stored } = row;
        s().nodes.push(clone(stored));
      },
      planNodes: async (planRevisionIds) => clone(s().nodes.filter((row) => planRevisionIds.includes(row.plan_revision_id))
        .sort((l, r) => (l.plan_revision_id === r.plan_revision_id ? l.dispatch_order - r.dispatch_order : l.plan_revision_id < r.plan_revision_id ? -1 : 1))
        .map(withCarried)),
      getPlanNode: async (nodeId) => {
        const row = s().nodes.find((item) => item.node_id === nodeId);
        return row ? clone(withCarried(row)) : null;
      },

      insertApproval: async (row) => {
        if (s().approvals.some((item) => item.approval_id === row.approval_id || item.plan_revision_id === row.plan_revision_id)) throw conflict();
        s().approvals.push(clone(row));
      },
      getApproval: async (approvalId) => clone(s().approvals.find((row) => row.approval_id === approvalId) ?? null),
      approvalOfPlanRevision: async (planRevisionId) => clone(s().approvals.find((row) => row.plan_revision_id === planRevisionId) ?? null),
      approvalsOfExperiment: async (experimentId, limit) =>
        clone(s().approvals.filter((row) => row.experiment_id === experimentId)
          .sort((l, r) => r.issued_at_utc_ms - l.issued_at_utc_ms || (r.approval_id > l.approval_id ? 1 : -1)).slice(0, limit)),
      sessionProbeUsage: async (workspaceId, sessionId) =>
        s().approvals.filter((approval) => approval.workspace_id === workspaceId && approval.session_id === sessionId).filter((approval) => {
          const refunded = s().commands.some((command) => command.approval_id === approval.approval_id
            && latestState(command.command_id)?.state === "FAILED_BEFORE_ADMISSION"
            && !s().attempts.some((attempt) => attempt.command_id === command.command_id && attempt.sent_at_utc_ms !== null));
          return !refunded;
        }).length,

      insertCommand: async (row) => {
        // S6-B1 (152 trigger): a command is minted only for an EXECUTE node.
        if (s().nodes.find((node) => node.node_id === row.node_id)?.disposition !== "EXECUTE") {
          throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
        }
        if (s().commands.some((item) => item.command_id === row.command_id || item.node_id === row.node_id
          || (item.workspace_id === row.workspace_id && item.client_intent_id === row.client_intent_id))) throw conflict();
        s().commands.push(clone(row));
      },
      getCommand: async (commandId) => clone(s().commands.find((row) => row.command_id === commandId) ?? null),
      commandOfNode: async (nodeId) => clone(s().commands.find((row) => row.node_id === nodeId) ?? null),
      commandsOfApprovals: async (approvalIds) =>
        clone(newestFirst(s().commands.filter((row) => approvalIds.includes(row.approval_id)), (row) => row.command_id)),
      commandsOfSession: async (workspaceId, sessionId) => {
        const approvals = new Set(s().approvals.filter((row) => row.workspace_id === workspaceId && row.session_id === sessionId).map((row) => row.approval_id));
        return clone(s().commands.filter((row) => approvals.has(row.approval_id)));
      },
      casLease: async (commandId, expectedToken, next) => {
        const row = s().commands.find((item) => item.command_id === commandId);
        if (!row || row.fencing_token !== expectedToken) return false;
        if (next.fencing_token < row.fencing_token) throw new Error("ai_native.dispatch_commands fencing token never goes back");
        row.lease_owner = next.lease_owner;
        row.lease_expires_at_utc_ms = next.lease_expires_at_utc_ms;
        row.fencing_token = next.fencing_token;
        return true;
      },

      insertCommandState: async (row) => {
        fenced(row);
        const own = s().states.filter((item) => item.command_id === row.command_id);
        if (own.some((item) => item.seq === row.seq)) throw conflict();
        if (row.run_id !== null && (own.some((item) => item.run_id !== null)
          || s().states.some((item) => item.workspace_id === row.workspace_id && item.run_id === row.run_id))) throw conflict();
        s().states.push(clone(row));
      },
      commandStates: async (commandIds) =>
        clone(s().states.filter((row) => commandIds.includes(row.command_id))
          .sort((l, r) => (l.command_id === r.command_id ? l.seq - r.seq : l.command_id < r.command_id ? -1 : 1))),
      insertAttempt: async (row) => {
        fenced(row);
        if (s().attempts.some((item) => item.attempt_id === row.attempt_id || (item.command_id === row.command_id && item.ordinal === row.ordinal))) {
          throw conflict();
        }
        s().attempts.push(clone(row));
      },
      attemptsOfCommand: async (commandId) => clone(s().attempts.filter((row) => row.command_id === commandId).sort((l, r) => l.ordinal - r.ordinal)),
      insertOutcome: async (row) => {
        fenced(row);
        if (s().outcomes.some((item) => item.attempt_id === row.attempt_id && item.late === row.late)) throw conflict();
        s().outcomes.push(clone(row));
      },
      outcomesOfCommand: async (commandId) =>
        clone(s().outcomes.filter((row) => row.command_id === commandId).sort((l, r) => l.at_utc_ms - r.at_utc_ms || Number(l.late) - Number(r.late))),
      insertReconcile: async (row) => {
        if (s().reconciles.some((item) => item.reconcile_id === row.reconcile_id)) throw conflict();
        s().reconciles.push(clone(row));
      },
      reconcilesOfCommand: async (commandId, limit) =>
        clone(s().reconciles.filter((row) => row.command_id === commandId).sort((l, r) => r.at_utc_ms - l.at_utc_ms).slice(0, limit)),

      findCommandReceipt: async (workspaceId, key) =>
        clone(s().receipts.find((row) => row.workspace_id === workspaceId && row.idempotency_key === key) ?? null),
      insertCommandReceipt: async (row) => {
        if (s().receipts.some((item) => item.workspace_id === row.workspace_id && item.idempotency_key === row.idempotency_key)) throw conflict();
        s().receipts.push(clone(row));
      },
      insertAudit: async (row) => { s().audit.push(clone(row)); },

      // ------------------------------------------------------------ S6-B1 (migration 152)
      insertReuseVerification: async (row) => {
        if (s().verifications.some((item) => item.verification_id === row.verification_id)) throw conflict();
        s().verifications.push(clone(row));
        // S10-B1 (F9-03): the creation order, like the identity column of migration 157.
        const order = (s().verificationSeq ??= {});
        order[row.verification_id] = Object.keys(order).length + 1;
      },
      latestReuseVerifications: async (workspaceId, pairs) => {
        const out: ReuseVerificationRow[] = [];
        // S10-B1 (F9-03): checks in the same millisecond follow creation order; the random id breaks a tie only for rows without one.
        const seqOf = (row: ReuseVerificationRow) => s().verificationSeq?.[row.verification_id] ?? 0;
        for (const pair of pairs) {
          const latest = s().verifications.filter((row) => row.workspace_id === workspaceId && row.run_id === pair.run_id
            && row.expected_requested_spec_digest === pair.requested_spec_digest)
            .sort((l, r) => r.checked_at_utc_ms - l.checked_at_utc_ms || seqOf(r) - seqOf(l) || (r.verification_id > l.verification_id ? 1 : -1))[0];
          if (latest && !out.includes(latest)) out.push(latest);
        }
        return clone(out);
      },
      insertControl: async (row) => {
        const own = s().controls.filter((item) => item.experiment_id === row.experiment_id);
        if (s().controls.some((item) => item.control_id === row.control_id) || own.some((item) => item.seq === row.seq)) throw conflict();
        if (row.seq > 1 && !own.some((item) => item.seq === row.seq - 1)) throw conflict();
        s().controls.push(clone(row));
      },
      controlsOfExperiment: async (experimentId, limit) =>
        clone(s().controls.filter((row) => row.experiment_id === experimentId).sort((l, r) => r.seq - l.seq).slice(0, limit)),
      insertRevocation: async (row) => {
        if (s().revocations.some((item) => item.revocation_id === row.revocation_id || item.approval_id === row.approval_id)) throw conflict();
        s().revocations.push(clone(row));
      },
      revocationsOfApprovals: async (approvalIds) => clone(s().revocations.filter((row) => approvalIds.includes(row.approval_id))),
      insertPacingReceipt: async (row) => {
        if (s().pacing.some((item) => item.pacing_id === row.pacing_id)) throw conflict();
        s().pacing.push(clone(row));
      },
      pacingReceiptsOfExperiment: async (experimentId, limit) =>
        clone(s().pacing.filter((row) => row.experiment_id === experimentId).sort((l, r) => r.at_utc_ms - l.at_utc_ms).slice(0, limit)),
      insertRunCancel: async (row) => {
        if (s().cancels.some((item) => item.cancel_id === row.cancel_id)) throw conflict();
        s().cancels.push(clone(row));
      },
      runCancelsOfCommands: async (commandIds) =>
        clone(s().cancels.filter((row) => commandIds.includes(row.command_id)).sort((l, r) => r.at_utc_ms - l.at_utc_ms)),
      // A3-D F41 (migration 193): append-only, the command's workspace and node revision (the DB target guard).
      insertPreflightRefusal: async (row) => {
        const refusals = (s().refusals ??= []);
        const command = s().commands.find((item) => item.command_id === row.command_id);
        const node = command ? s().nodes.find((item) => item.node_id === command.node_id) : undefined;
        if (refusals.some((item) => item.refusal_id === row.refusal_id) || !command || command.workspace_id !== row.workspace_id
          || node?.plan_revision_id !== row.plan_revision_id) throw conflict();
        refusals.push(clone(row));
      },
      preflightRefusalsOfCommand: async (commandId, limit) =>
        clone((s().refusals ?? []).filter((row) => row.command_id === commandId)
          .sort((l, r) => r.at_utc_ms - l.at_utc_ms || (r.refusal_id > l.refusal_id ? 1 : -1)).slice(0, limit)),
      activeAiCommandsOfActor: async (workspaceId, actorUserId) => {
        const approvals = new Set(s().approvals.filter((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId).map((row) => row.approval_id));
        return clone(s().commands.filter((row) => approvals.has(row.approval_id)
          && ["DISPATCHING", "OUTCOME_UNKNOWN", "ADMITTED"].includes(latestState(row.command_id)?.state ?? "")));
      },
      // S6-B2-F1 (BR-79)
      leasedReadyAiCommandsOfActor: async (workspaceId, actorUserId, nowUtcMs) => {
        const approvals = new Set(s().approvals.filter((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId).map((row) => row.approval_id));
        return clone(s().commands.filter((row) => approvals.has(row.approval_id) && row.lease_owner !== null && row.lease_expires_at_utc_ms !== null
          && row.lease_expires_at_utc_ms > nowUtcMs && latestState(row.command_id)?.state === "READY"));
      },
      commandsOfNodes: async (nodeIds) => clone(s().commands.filter((row) => nodeIds.includes(row.node_id))),
      sentCommandIds: async (commandIds) =>
        [...new Set(s().attempts.filter((row) => commandIds.includes(row.command_id) && row.sent_at_utc_ms !== null).map((row) => row.command_id))],
      runBudgetFacts: async (workspaceId, scope) => {
        const approvals = s().approvals.filter((row) => row.workspace_id === workspaceId
          && ("sessionId" in scope ? row.session_id === scope.sessionId : row.experiment_id === scope.experimentId));
        const ids = new Set(approvals.map((row) => row.approval_id));
        const commands = s().commands.filter((row) => ids.has(row.approval_id));
        return clone({
          approvals: approvals.map((row) => {
            const head = s().revisions.filter((item) => item.experiment_id === row.experiment_id).sort((l, r) => r.seq - l.seq)[0];
            const revocation = s().revocations.find((item) => item.approval_id === row.approval_id);
            return { approval_id: row.approval_id, plan_revision_id: row.plan_revision_id, node_ids: row.node_ids, expires_at_utc_ms: row.expires_at_utc_ms,
              revoked_at_utc_ms: revocation?.at_utc_ms ?? null, is_head: head?.plan_revision_id === row.plan_revision_id,
              executable_node_ids: s().nodes.filter((node) => row.node_ids.includes(node.node_id) && node.disposition === "EXECUTE").map((node) => node.node_id) };
          }),
          commands: commands.map((row) => ({ command_id: row.command_id, approval_id: row.approval_id, node_id: row.node_id,
            latest_state: latestState(row.command_id)?.state ?? "READY",
            sent: s().attempts.some((attempt) => attempt.command_id === row.command_id && attempt.sent_at_utc_ms !== null) })),
        });
      },
      experimentOrdinal: async (workspaceId, experimentId) => {
        const experiment = s().experiments.find((row) => row.experiment_id === experimentId && row.workspace_id === workspaceId);
        if (!experiment || experiment.session_id === null) return null;
        return s().experiments.filter((row) => row.workspace_id === workspaceId && row.session_id === experiment.session_id
          && (row.created_at_utc_ms < experiment.created_at_utc_ms || (row.created_at_utc_ms === experiment.created_at_utc_ms && row.experiment_id <= experiment.experiment_id))).length;
      },
      linkedRunsOfExperiment: async (experimentId) => {
        const approvals = new Set(s().approvals.filter((row) => row.experiment_id === experimentId).map((row) => row.approval_id));
        return s().commands.filter((row) => approvals.has(row.approval_id)).flatMap((row) => {
          const linked = s().states.find((state) => state.command_id === row.command_id && state.run_id !== null);
          return linked?.run_id ? [{ command_id: row.command_id, requested_spec_digest: row.requested_spec_digest, run_id: linked.run_id }] : [];
        });
      },

      // ------------------------------------------------------------ S10-B1 (migration 157)
      insertViewSelection: async (row) => {
        const own = (s().selections ??= []).filter((item) => item.session_id === row.session_id && item.view_context_id === row.view_context_id);
        if (s().selections!.some((item) => item.selection_id === row.selection_id) || own.some((item) => item.seq === row.seq)) throw conflict();
        if (row.seq !== own.length + 1) throw conflict();
        s().selections!.push(clone(row));
      },
      latestViewSelection: async (sessionId, viewContextId) => {
        // One view context: the highest seq. The whole session: the newest row, then the highest seq, then the id (the repository's order).
        const newer = (row: ViewSelectionRow, best: ViewSelectionRow) => viewContextId !== null ? row.seq > best.seq
          : row.created_at_utc_ms - best.created_at_utc_ms || row.seq - best.seq || (row.selection_id > best.selection_id ? 1 : -1);
        let best: ViewSelectionRow | null = null;
        for (const row of s().selections ?? []) {
          if (row.session_id !== sessionId || (viewContextId !== null && row.view_context_id !== viewContextId)) continue;
          if (!best || Number(newer(row, best)) > 0) best = row;
        }
        return clone(best);
      },

      // ------------------------------------------------------------ S11-B5 (migration 162)
      insertContinuation: async (row) => {
        const own = (s().continuations ??= []).filter((item) => item.experiment_id === row.experiment_id);
        if (s().continuations!.some((item) => item.continuation_id === row.continuation_id) || own.some((item) => item.seq === row.seq)) throw conflict();
        if (row.seq !== own.length + 1) throw conflict();
        s().continuations!.push(clone(row));
      },
      continuationsOfExperiment: async (experimentId, limit) =>
        clone((s().continuations ?? []).filter((row) => row.experiment_id === experimentId).sort((left, right) => right.seq - left.seq).slice(0, limit)),

      // ------------------------------------------------------------ S12-P2A (migration 171)
      runnerLeaseHolds: async (experimentId, runnerId, token, nowUtcMs) =>
        (s().runnerLeases ?? []).some((row) => row.experiment_id === experimentId && row.runner_id === runnerId && row.fencing_token === token
          && row.lease_expires_at_utc_ms > nowUtcMs),
      loopExperimentCounts: async (workspaceId, actorUserId, nowUtcMs) => loopCountsOf(s(), workspaceId, actorUserId, nowUtcMs, latestState),
      // A3-G (B1): the repository's join, over the memory rows.
      runOrigins: async (workspaceId, runIds) => s().states.flatMap((state) => {
        if (state.workspace_id !== workspaceId || state.run_id === null || !runIds.includes(state.run_id)) return [];
        const command = s().commands.find((row) => row.command_id === state.command_id && row.runtime === "REAL");
        const approval = command ? s().approvals.find((row) => row.approval_id === command.approval_id) : undefined;
        const experiment = approval ? s().experiments.find((row) => row.experiment_id === approval.experiment_id) : undefined;
        if (!command || !experiment) return [];
        const session = experiment.session_id === null ? null : s().sessions[experiment.session_id] ?? null;
        return [{ run_id: state.run_id, command_id: command.command_id, experiment_id: experiment.experiment_id,
          session_id: experiment.session_id, session_owner_user_id: session?.owner_user_id ?? null }];
      }),
      // A3 W2D (migration 204): one row per (experiment, run); the repository's UNIQUE is a conflict here too.
      insertFullVerification: async (row) => {
        const rows = (s().fullVerifications ??= []);
        if (rows.some((item) => item.verification_id === row.verification_id || (item.experiment_id === row.experiment_id && item.run_id === row.run_id))) throw conflict();
        rows.push(clone(row));
      },
      fullVerificationsOfExperiments: async (experimentIds, limit) => clone(experimentIds.flatMap((experimentId) => (s().fullVerifications ?? [])
        .filter((row) => row.experiment_id === experimentId)
        .sort((left, right) => right.recorded_at_utc_ms - left.recorded_at_utc_ms || (left.verification_id < right.verification_id ? 1 : -1))
        .slice(0, limit))),
    };
  }
}

/**
 * S12-P2A (QF-00-07): the actor's experiment counts over the memory state, the same definitions as the repository's SQL
 * (`loop/loop-summary.service.ts` header): own approvals / experiments only, head revisions for failed / expired / plans ready.
 */
function loopCountsOf(state: ExperimentsMemoryState, workspaceId: string, actorUserId: string, nowUtcMs: number,
  latestState: (commandId: string) => CommandStateRow | null): LoopExperimentCounts {
  const counts: LoopExperimentCounts = { experiment_nodes: 0, experiment_nodes_unobserved: 0, plans_ready: 0, failed: 0, expired: 0, needs_action: 0 };
  const heads = new Map<string, PlanRevisionRow>();
  for (const revision of state.revisions) {
    if (revision.workspace_id !== workspaceId) continue;
    const head = heads.get(revision.experiment_id);
    if (!head || revision.seq > head.seq) heads.set(revision.experiment_id, revision);
  }
  const headIds = new Set([...heads.values()].map((row) => row.plan_revision_id));
  const own = state.approvals.filter((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId);
  const ownIds = new Set(own.map((row) => row.approval_id));
  const observed = state.runObservations ?? {};
  for (const command of state.commands) {
    if (!ownIds.has(command.approval_id)) continue;
    const latest = latestState(command.command_id);
    const approval = own.find((row) => row.approval_id === command.approval_id)!;
    if (latest?.state === "DISPATCHING") counts.experiment_nodes += 1;
    if (latest?.state === "ADMITTED" && observed[command.command_id] !== true) {
      counts.experiment_nodes += 1;
      if (!(command.command_id in observed)) counts.experiment_nodes_unobserved += 1;
    }
    if (latest?.state === "OUTCOME_UNKNOWN") counts.needs_action += 1;
    if ((latest?.state === "FAILED_BEFORE_ADMISSION" || latest?.state === "RUN_LINK_MISMATCH") && headIds.has(approval.plan_revision_id)) counts.failed += 1;
  }
  for (const head of heads.values()) {
    const experiment = state.experiments.find((row) => row.experiment_id === head.experiment_id);
    if (!experiment || experiment.owner_user_id !== actorUserId) continue;
    const approval = state.approvals.find((row) => row.plan_revision_id === head.plan_revision_id) ?? null;
    if (head.compilation_status === "READY_TO_APPROVE" && approval === null) counts.plans_ready += 1;
    if (approval && approval.actor_user_id === actorUserId && approval.expires_at_utc_ms <= nowUtcMs
      && !state.revocations.some((row) => row.approval_id === approval.approval_id)
      && approval.node_ids.some((nodeId) => !state.commands.some((command) => command.node_id === nodeId))) counts.expired += 1;
  }
  return counts;
}
