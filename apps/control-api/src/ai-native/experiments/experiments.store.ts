/**
 * S5-B1 experiments persistence port (`AiNativeExperimentsStore`) and its row
 * shapes over migration 151. The PostgreSQL implementation is
 * `experiments.repository.ts`; the in-memory fake for tests is
 * `experiments.memory-store.ts`. S5-B2 (dispatch, reconcile, command read)
 * writes commands' leases, states, attempts, outcomes and reconcile receipts
 * through this same port; it never opens its own SQL on these tables.
 *
 * Every unit of work is one short transaction that re-checks workspace
 * membership before the work runs (one neutral 404 `EXPERIMENT_NOT_READABLE`).
 * A unit that moves a plan head takes the experiment lock first
 * (`lockExperiment`: a transaction advisory lock), reads the head, compares
 * and inserts `seq + 1`; a concurrent insert that slips past the lock hits
 * `UNIQUE(experiment_id, seq)` or the parent-is-previous-head guard and
 * surfaces as `AiNativeExperimentsConcurrentWrite` (the service answers 409
 * `PLAN_HEAD_CONFLICT`). An approval of a plan revision that already has one
 * hits `UNIQUE(plan_revision_id)` the same way (the service answers with the
 * existing approval: natural dedupe). A lease move is a compare-and-set on
 * the command's fencing token (`casLease`).
 *
 * What this port never does: update or delete anything but the three lease
 * columns of a command, store a Portal user, take a relation or column name
 * from a caller, or hold a transaction across a network call.
 */

import { AiNativeError } from "../ai-native.error";
import type {
  AiNativeCommandState,
  AiNativeExperimentRuntime,
  AiNativePlanCompilationStatus,
} from "../session.contract";
import type { AuditRow } from "../session.store";
import type {
  AiNativeApprovalConsent,
  AiNativeComparability,
  AiNativeDispatchAttemptKind,
  AiNativeDispatchOutcomeKind,
  AiNativePlanBudget,
  AiNativePlanMissing,
  AiNativePlanRefusal,
  AiNativeProbeSpec,
  AiNativeReconcileAnswer,
  AiNativeReconcileMethod,
} from "./experiments.contract";

/** DI token of the experiments persistence port: PostgreSQL in the app, an in-memory fake in tests. */
export const AI_NATIVE_EXPERIMENTS_STORE = Symbol("AI_NATIVE_EXPERIMENTS_STORE");

export interface ExperimentRow {
  experiment_id: string;
  workspace_id: string;
  owner_user_id: string;
  session_id: string | null;
  question: string;
  hypothesis: string | null;
  origin: "USER" | "AGENT";
  created_by_task_id: string | null;
  created_by_turn_id: string | null;
  created_at_utc_ms: number;
}

export interface PlanRevisionRow {
  plan_revision_id: string;
  experiment_id: string;
  workspace_id: string;
  seq: number;
  parent_plan_revision_id: string | null;
  author: "USER" | "AGENT";
  author_user_id: string;
  task_id: string | null;
  turn_id: string | null;
  compilation_status: AiNativePlanCompilationStatus;
  spec: AiNativeProbeSpec;
  /** The canonical object the execution manifest digest covers (DX-144); null before a compile. */
  manifest: Record<string, unknown> | null;
  missing: AiNativePlanMissing[];
  refusals: AiNativePlanRefusal[];
  comparability: AiNativeComparability | null;
  comparability_absence_reason: "SINGLE_NODE_NO_COMPARATOR" | null;
  execution_manifest_digest: string | null;
  budget: AiNativePlanBudget;
  runtime: AiNativeExperimentRuntime;
  created_at_utc_ms: number;
}

export interface PlanNodeRow {
  node_id: string;
  plan_revision_id: string;
  workspace_id: string;
  node_key: "probe";
  operation: "NEW_QUANTBT_RUN";
  profile_id: string;
  /** `research.requested-spec.v1` verbatim (parsed by the upstream schema before it was stored). */
  requested_spec: Record<string, unknown>;
  requested_spec_digest: string;
  node_manifest_digest: string;
  created_at_utc_ms: number;
}

export interface ApprovalRow {
  approval_id: string;
  workspace_id: string;
  experiment_id: string;
  plan_revision_id: string;
  execution_manifest_digest: string;
  node_ids: string[];
  actor_user_id: string;
  session_id: string | null;
  budget: AiNativePlanBudget;
  consent: AiNativeApprovalConsent;
  policy_version: "ai_native.approval-policy.v1";
  issued_at_utc_ms: number;
  expires_at_utc_ms: number;
}

export interface CommandRow {
  command_id: string;
  workspace_id: string;
  approval_id: string;
  node_id: string;
  client_intent_id: string;
  requested_spec_digest: string;
  runtime: AiNativeExperimentRuntime;
  lease_owner: string | null;
  lease_expires_at_utc_ms: number | null;
  fencing_token: number;
  created_at_utc_ms: number;
}

/** One row of the append-only command state log; seq 1 is READY. A run id appears on one ADMITTED row at most (DX-150). */
export interface CommandStateRow {
  command_id: string;
  workspace_id: string;
  seq: number;
  state: AiNativeCommandState;
  reason_code: string | null;
  run_id: string | null;
  link_verified: boolean;
  retry_after_seconds: number | null;
  fencing_token: number;
  attempt_id: string | null;
  actor_user_id: string;
  at_utc_ms: number;
}

export interface DispatchAttemptRow {
  attempt_id: string;
  command_id: string;
  workspace_id: string;
  ordinal: number;
  kind: AiNativeDispatchAttemptKind;
  fencing_token: number;
  preflight_token: string | null;
  sent_at_utc_ms: number | null;
  actor_user_id: string;
  created_at_utc_ms: number;
}

export interface DispatchOutcomeRow {
  attempt_id: string;
  command_id: string;
  workspace_id: string;
  late: boolean;
  outcome: AiNativeDispatchOutcomeKind;
  native_status: number | null;
  native_code: string | null;
  native_message: string | null;
  upstream_body: Record<string, unknown> | null;
  retry_after_seconds: number | null;
  run_id: string | null;
  replayed: boolean | null;
  fencing_token: number;
  at_utc_ms: number;
}

export interface ReconcileRow {
  reconcile_id: string;
  command_id: string;
  workspace_id: string;
  method: AiNativeReconcileMethod;
  answer: AiNativeReconcileAnswer;
  created_on_reconcile: boolean;
  attempt_id: string | null;
  run_id: string | null;
  reason_code: string | null;
  upstream_refs: Record<string, unknown> | null;
  actor_user_id: string;
  at_utc_ms: number;
}

/** Keyset boundary of a newest-first list (`created_at_utc_ms DESC, id DESC`). */
export interface ExperimentsBoundary {
  createdAtUtcMs: number;
  id: string;
}

export interface ExperimentSessionFacts {
  session_id: string;
  workspace_id: string;
  owner_user_id: string;
}

export interface ExperimentsCommandReceiptRow {
  workspace_id: string;
  idempotency_key: string;
  operation_id: string;
  actor_user_id: string;
  request_digest: string;
  response: Record<string, unknown>;
  created_at_utc_ms: number;
}

/** The lease a command row holds after `casLease` (G:707-711). */
export interface CommandLease {
  lease_owner: string | null;
  lease_expires_at_utc_ms: number | null;
  fencing_token: number;
}

export interface AiNativeExperimentsTx {
  isMember(workspaceId: string, userId: string): Promise<boolean>;
  sessionFacts(sessionId: string): Promise<ExperimentSessionFacts | null>;
  /** Serializes plan head moves and approvals of one experiment for the rest of the transaction. */
  lockExperiment(experimentId: string): Promise<void>;
  /** Serializes lease moves and state appends of one command for the rest of the transaction (S5-B2). */
  lockCommand(commandId: string): Promise<void>;

  insertExperiment(row: ExperimentRow): Promise<void>;
  getExperiment(experimentId: string): Promise<ExperimentRow | null>;
  /** Newest first, strictly after `before`; optional session filter. */
  listExperiments(workspaceId: string, filter: { sessionId?: string }, before: ExperimentsBoundary | null, limit: number): Promise<ExperimentRow[]>;
  /** The newest experiment of a session of this workspace (Q-11), or null. */
  latestExperimentOfSession(workspaceId: string, sessionId: string): Promise<ExperimentRow | null>;

  insertPlanRevision(row: PlanRevisionRow): Promise<void>;
  getPlanRevision(planRevisionId: string): Promise<PlanRevisionRow | null>;
  headPlanRevision(experimentId: string): Promise<PlanRevisionRow | null>;
  /** Newest first (seq descending). */
  listPlanRevisions(experimentId: string, limit: number): Promise<PlanRevisionRow[]>;
  insertPlanNode(row: PlanNodeRow): Promise<void>;
  planNodes(planRevisionIds: readonly string[]): Promise<PlanNodeRow[]>;
  getPlanNode(nodeId: string): Promise<PlanNodeRow | null>;

  insertApproval(row: ApprovalRow): Promise<void>;
  getApproval(approvalId: string): Promise<ApprovalRow | null>;
  approvalOfPlanRevision(planRevisionId: string): Promise<ApprovalRow | null>;
  /** Newest first. */
  approvalsOfExperiment(experimentId: string, limit: number): Promise<ApprovalRow[]>;
  /**
   * DX-151 (b): approvals charged to a session's probe allowance. An approval
   * whose command's latest state is FAILED_BEFORE_ADMISSION and that never
   * sent an attempt is refunded; unknown outcomes stay charged.
   */
  sessionProbeUsage(workspaceId: string, sessionId: string): Promise<number>;

  insertCommand(row: CommandRow): Promise<void>;
  getCommand(commandId: string): Promise<CommandRow | null>;
  commandOfNode(nodeId: string): Promise<CommandRow | null>;
  commandsOfApprovals(approvalIds: readonly string[]): Promise<CommandRow[]>;
  /** B1-F1: the commands of every approval charged to a session (for settling expired, never-sent commands before an allowance check). */
  commandsOfSession(workspaceId: string, sessionId: string): Promise<CommandRow[]>;
  /** CAS on the fencing token: true when the row held `expectedToken` and now holds `next`. */
  casLease(commandId: string, expectedToken: number, next: CommandLease): Promise<boolean>;

  insertCommandState(row: CommandStateRow): Promise<void>;
  /** Every state row of these commands, by command then seq ascending. */
  commandStates(commandIds: readonly string[]): Promise<CommandStateRow[]>;
  insertAttempt(row: DispatchAttemptRow): Promise<void>;
  /** Ordinal ascending. */
  attemptsOfCommand(commandId: string): Promise<DispatchAttemptRow[]>;
  insertOutcome(row: DispatchOutcomeRow): Promise<void>;
  outcomesOfCommand(commandId: string): Promise<DispatchOutcomeRow[]>;
  insertReconcile(row: ReconcileRow): Promise<void>;
  /** Newest first. */
  reconcilesOfCommand(commandId: string, limit: number): Promise<ReconcileRow[]>;

  findCommandReceipt(workspaceId: string, idempotencyKey: string): Promise<ExperimentsCommandReceiptRow | null>;
  insertCommandReceipt(row: ExperimentsCommandReceiptRow): Promise<void>;
  insertAudit(row: AuditRow): Promise<void>;
}

export interface AiNativeExperimentsStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeExperimentsTx) => Promise<T>): Promise<T>;
}

/** A unique key or the parent guard refused a concurrent write (plan head, approval, receipt, run link); never retried by the store. */
export class AiNativeExperimentsConcurrentWrite extends AiNativeError {
  constructor() {
    super("PLAN_HEAD_CONFLICT", "The experiment changed concurrently; read it again and retry.", 409);
    this.name = "AiNativeExperimentsConcurrentWrite";
  }
}

/** The one neutral refusal of every experiments read and write (F-04). */
export function experimentNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("EXPERIMENT_NOT_READABLE", "AI Native resource was not found.", status);
}

export function planNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("PLAN_NOT_READABLE", "AI Native resource was not found.", status);
}

export function commandNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("COMMAND_NOT_READABLE", "AI Native resource was not found.", status);
}
