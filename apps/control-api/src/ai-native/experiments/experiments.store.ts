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
 * S6-B1 (migration 152): batch node facts, reuse verification receipts,
 * experiment controls, approval revocations, pacing receipts and run cancel
 * receipts (all append-only), plus the reads S6-B2 needs (controls by
 * experiment, revocation by approval, active AI commands of an actor, head
 * nodes with their commands, run budget facts). Every read is scoped by the
 * caller's workspace; a command is minted only for an EXECUTE node.
 *
 * What this port never does: update or delete anything but the three lease
 * columns of a command, store a Portal user, take a relation or column name
 * from a caller, or hold a transaction across a network call.
 */

import type { AiNativeAuthorityBinding } from "../authority/session-authority"; // A3-E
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
  AiNativeNodeDisposition,
  AiNativePacingActiveRun,
  AiNativePacingDecision,
  AiNativePlanNodeOperation,
  AiNativePlanRefusal,
  AiNativePlanSpec,
  AiNativeReconcileAnswer,
  AiNativeReuseOutcome,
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
  /* S6-B1 (DX-166): a probe spec or a batch spec. */
  spec: AiNativePlanSpec;
  /** The canonical object the execution manifest digest covers (DX-144); null before a compile. */
  manifest: Record<string, unknown> | null;
  missing: AiNativePlanMissing[];
  refusals: AiNativePlanRefusal[];
  comparability: AiNativeComparability | null;
  comparability_absence_reason: "SINGLE_NODE_NO_COMPARATOR" | "BATCH_SEE_COMPARISONS" | null;
  execution_manifest_digest: string | null;
  budget: AiNativePlanBudget;
  runtime: AiNativeExperimentRuntime;
  created_at_utc_ms: number;
}

export interface PlanNodeRow {
  node_id: string;
  plan_revision_id: string;
  workspace_id: string;
  /* S6-B1 (DX-167): `probe` or `<config_key>.<window_key>`. */
  node_key: string;
  operation: AiNativePlanNodeOperation;
  profile_id: string;
  /** `research.requested-spec.v1` verbatim (parsed by the upstream schema before it was stored). */
  requested_spec: Record<string, unknown>;
  requested_spec_digest: string;
  node_manifest_digest: string;
  created_at_utc_ms: number;
  /* S6-B1 (DX-166, DX-167): immutable batch facts (an S5 probe node: null keys, EXECUTE, order 1). */
  config_key: string | null;
  window_key: string | null;
  disposition: AiNativeNodeDisposition;
  dispatch_order: number;
  reuse_run_id: string | null;
  /** The EXECUTE node whose command a CARRIED node keeps. */
  carried_from_node_id: string | null;
  skip_reason: string | null;
  deliberate_rerun_of_run_id: string | null;
  /** Read-only joins (never inserted): the origin node's revision and its command. */
  carried_from_plan_revision_id?: string | null;
  carried_from_command_id?: string | null;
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

// ------------------------------------------------------------------ S6-B1 rows (migration 152)

/** DX-170: one append-only reuse check; the native fields verbatim. */
export interface ReuseVerificationRow {
  verification_id: string;
  workspace_id: string;
  experiment_id: string;
  plan_revision_id: string;
  node_key: string;
  run_id: string;
  expected_requested_spec_digest: string;
  expected_alpha_version_id: string;
  outcome: AiNativeReuseOutcome;
  basis: "REQUESTED_SPEC_DIGEST";
  native: { requested_spec_digest: string | null; alpha_version_id: string | null; status: string | null; readiness: string | null };
  checked_on: "COMPILE" | "APPROVE";
  actor_user_id: string;
  checked_at_utc_ms: number;
}

/** DX-178: one append-only experiment control (gapless seq per experiment). */
export interface ExperimentControlRow {
  control_id: string;
  workspace_id: string;
  experiment_id: string;
  seq: number;
  control: "PAUSE_DISPATCH" | "RESUME_DISPATCH";
  reason: string | null;
  actor_user_id: string;
  at_utc_ms: number;
}

/** DX-179: one revocation per approval ever. */
export interface ApprovalRevocationRow {
  revocation_id: string;
  workspace_id: string;
  approval_id: string;
  actor_user_id: string;
  reason: string | null;
  at_utc_ms: number;
}

/** DX-172: one pacing decision for one node (`active_limit` = the setting at decision time). */
export interface PacingReceiptRow {
  pacing_id: string;
  workspace_id: string;
  experiment_id: string;
  plan_revision_id: string;
  node_id: string;
  decision: AiNativePacingDecision;
  reason_code: string | null;
  active_limit: number;
  active: AiNativePacingActiveRun[];
  actor_user_id: string;
  at_utc_ms: number;
}

/** DX-180: the upstream cancel body (ACCEPTED) or its typed refusal (REFUSED), verbatim. */
export interface RunCancelRow {
  cancel_id: string;
  workspace_id: string;
  command_id: string;
  run_id: string;
  outcome: "ACCEPTED" | "REFUSED";
  native_status: number | null;
  native_code: string | null;
  upstream: Record<string, unknown> | null;
  reason: string;
  actor_user_id: string;
  at_utc_ms: number;
}

/**
 * A3-D F41 (migration 193): the native facts of one refused JIT preflight, a command-stage receipt (no run intent was
 * sent). `gate` / `retry_after_seconds` are what `details` gave, never derived; status and code are null on an untyped failure.
 */
export interface PreflightRefusalRow {
  refusal_id: string;
  command_id: string;
  workspace_id: string;
  plan_revision_id: string;
  fencing_token: number;
  http_status: number | null;
  native_code: string | null;
  native_message: string | null;
  gate: string | null;
  retry_after_seconds: number | null;
  settled_state: "WAITING_RESOURCE" | "FAILED_BEFORE_ADMISSION" | "READY";
  reason_code: string;
  correlation_id: string;
  actor_user_id: string;
  at_utc_ms: number;
}

/** DX-182: the rows a session (or experiment) run budget is derived from. */
export interface RunBudgetFacts {
  approvals: Array<{ approval_id: string; plan_revision_id: string; node_ids: string[]; expires_at_utc_ms: number; revoked_at_utc_ms: number | null; is_head: boolean;
    executable_node_ids: string[] }>;
  commands: Array<{ command_id: string; approval_id: string; node_id: string; latest_state: AiNativeCommandState; sent: boolean }>;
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
  /** S11-F1 (Q1-OBS-3): when the user's current membership of the workspace began (UTC ms), null for a non-member; optional (absent = not evaluated). */
  memberSince?(workspaceId: string, userId: string): Promise<number | null>;
  sessionFacts(sessionId: string): Promise<ExperimentSessionFacts | null>;
  /** Serializes plan head moves and approvals of one experiment for the rest of the transaction. */
  lockExperiment(experimentId: string): Promise<void>;
  /** Serializes lease moves and state appends of one command for the rest of the transaction (S5-B2). */
  lockCommand(commandId: string): Promise<void>;
  /**
   * S12-P15 (F28): serializes the pacing re-check and the dispatch write of one actor in one workspace for the rest of the
   * transaction, taken after the experiment / command locks, so two approvals of the actor on different experiments cannot both
   * read "nothing active" and both lease. Optional (absent = a store whose transactions are already serial).
   */
  lockActorPacing?(workspaceId: string, actorUserId: string): Promise<void>;

  insertExperiment(row: ExperimentRow): Promise<void>;
  getExperiment(experimentId: string): Promise<ExperimentRow | null>;
  /** Newest first, strictly after `before`; optional session filter. */
  listExperiments(workspaceId: string, filter: { sessionId?: string }, before: ExperimentsBoundary | null, limit: number): Promise<ExperimentRow[]>;
  /** The newest experiment of a session of this workspace (Q-11), or null. */
  latestExperimentOfSession(workspaceId: string, sessionId: string): Promise<ExperimentRow | null>;
  /** A3 §9.3 (Resume summary): the newest experiment of each of these sessions (a session with none is left out). */
  latestExperimentsOfSessions(workspaceId: string, sessionIds: readonly string[]): Promise<ExperimentRow[]>;
  /** A3 §9.3: the head revision of each of these experiments, its identity and status only (no spec read). */
  headPlanRevisionFacts(experimentIds: readonly string[]): Promise<Pick<PlanRevisionRow, "experiment_id" | "plan_revision_id" | "seq" | "compilation_status">[]>;
  /** A3 §9.3: the approval of each of these plan revisions (one per revision at most). */
  approvalsOfPlanRevisions(planRevisionIds: readonly string[]): Promise<ApprovalRow[]>;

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

  // ---------------------------------------------------------------- S6-B1 (migration 152)
  /** DX-170: append one reuse check. */
  insertReuseVerification(row: ReuseVerificationRow): Promise<void>;
  /** The newest check of each (run, expected digest) pair of this workspace (pairs without a check are absent). */
  latestReuseVerifications(workspaceId: string, pairs: ReadonlyArray<{ run_id: string; requested_spec_digest: string }>): Promise<ReuseVerificationRow[]>;
  /** DX-178: append one control (`UNIQUE(experiment_id, seq)`, gapless; a lost race is `AiNativeExperimentsConcurrentWrite`). */
  insertControl(row: ExperimentControlRow): Promise<void>;
  /** Newest first. */
  controlsOfExperiment(experimentId: string, limit: number): Promise<ExperimentControlRow[]>;
  /** DX-179: append the one revocation of an approval (`UNIQUE(approval_id)`). */
  insertRevocation(row: ApprovalRevocationRow): Promise<void>;
  revocationsOfApprovals(approvalIds: readonly string[]): Promise<ApprovalRevocationRow[]>;
  /** DX-172: append one pacing receipt. */
  insertPacingReceipt(row: PacingReceiptRow): Promise<void>;
  /** Newest first. */
  pacingReceiptsOfExperiment(experimentId: string, limit: number): Promise<PacingReceiptRow[]>;
  /** DX-180: append one cancel receipt. */
  insertRunCancel(row: RunCancelRow): Promise<void>;
  /** A3-D F41 (migration 193): append one preflight refusal receipt (optional: a store without it keeps the S12 behaviour). */
  insertPreflightRefusal?(row: PreflightRefusalRow): Promise<void>;
  /** A3-D F41: the newest `limit` refusal receipts of a command, newest first. */
  preflightRefusalsOfCommand?(commandId: string, limit: number): Promise<PreflightRefusalRow[]>;
  /** Newest first. */
  runCancelsOfCommands(commandIds: readonly string[]): Promise<RunCancelRow[]>;
  /**
   * DX-172: the pacing candidates of an actor in a workspace (any experiment,
   * probe or batch): commands of the actor's approvals whose latest state is
   * DISPATCHING, OUTCOME_UNKNOWN or ADMITTED (the caller reads ADMITTED runs live).
   */
  activeAiCommandsOfActor(workspaceId: string, actorUserId: string): Promise<CommandRow[]>;
  /**
   * S6-B2-F1 (BR-79): the actor's AI commands (any experiment of the workspace) whose latest state is READY under a live lease
   * (`lease_expires_at_utc_ms > nowUtcMs`): a dispatch between its commit and its D3 holds the pacing slot too.
   */
  leasedReadyAiCommandsOfActor(workspaceId: string, actorUserId: string, nowUtcMs: number): Promise<CommandRow[]>;
  /** The commands minted for these nodes (head nodes with their commands, S6-B2 route 12). */
  commandsOfNodes(nodeIds: readonly string[]): Promise<CommandRow[]>;
  /** Of these commands, the ones with an attempt marked sent. */
  sentCommandIds(commandIds: readonly string[]): Promise<string[]>;
  /** DX-182: the approvals and commands a run budget of a session (or of an experiment without a session) is derived from. */
  runBudgetFacts(workspaceId: string, scope: { sessionId: string } | { experimentId: string }): Promise<RunBudgetFacts>;
  /** F8-05: 1-based position of an experiment among the session's experiments by creation, or null without a session. */
  experimentOrdinal(workspaceId: string, experimentId: string): Promise<number | null>;
  /** Every command of any revision of an experiment that linked a run (deliberate rerun facts, UXB-T050). */
  linkedRunsOfExperiment(experimentId: string): Promise<Array<{ command_id: string; requested_spec_digest: string; run_id: string }>>;

  /* S10-B1 (BR-78, migration 157): persisted view-context selections, append-only, gapless seq per (session, view context). */
  insertViewSelection(row: ViewSelectionRow): Promise<void>;
  /** The newest selection of one view context of a session, or, with `viewContextId` null, of the whole session. */
  latestViewSelection(sessionId: string, viewContextId: string | null): Promise<ViewSelectionRow | null>;

  // S11-B5 (BR-76, migration 162): batch continuation rows, append-only, gapless seq per experiment.
  /** Append one START / STOP row (`UNIQUE(experiment_id, seq)`, gapless; a lost race is `AiNativeExperimentsConcurrentWrite`). */
  insertContinuation(row: BatchContinuationRow): Promise<void>;
  /** Newest first (seq descending). */
  continuationsOfExperiment(experimentId: string, limit: number): Promise<BatchContinuationRow[]>;

  // S12-P2A (QF-04-14, migration 171): the batch continuation runner's fence and the Loop Map's experiment counts.
  /**
   * True while `runnerId` holds the experiment's runner lease under `token` and the lease has not expired at `nowUtcMs`. The repository
   * reads the row FOR UPDATE, so a takeover waits for this unit. Optional (absent = no runner lease is ever held).
   */
  runnerLeaseHolds?(experimentId: string, runnerId: string, token: number, nowUtcMs: number): Promise<boolean>;
  /** The actor's own experiment counts for the Loop Map (QF-00-07); optional (absent = the part is not readable here). */
  loopExperimentCounts?(workspaceId: string, actorUserId: string, nowUtcMs: number): Promise<LoopExperimentCounts>;
  // A3-G (B1): the AI Native origin of runs a Research list shows; optional (absent = origins are not readable here).
  /** The REAL commands of `workspaceId` that admitted one of `runIds` (at most one per run, `command_states_run_idx`), with their experiment and session owner. */
  runOrigins?(workspaceId: string, runIds: readonly string[]): Promise<RunOriginRow[]>;
  // A3 W2D (A3 §7.1, §7.6, migration 204): full verifications of an experiment; optional (absent = not recordable or readable here).
  /** Append one row (`UNIQUE(experiment_id, run_id)`; a lost race is `AiNativeExperimentsConcurrentWrite`). */
  insertFullVerification?(row: FullVerificationRow): Promise<void>;
  /** Of these experiments, newest first per experiment (`recorded_at_utc_ms` descending), at most `limit` per experiment. */
  fullVerificationsOfExperiments?(experimentIds: readonly string[], limit: number): Promise<FullVerificationRow[]>;
}

/** A3 W2D (migration 204): one run recorded as the full verification of the probe run a command of the experiment linked. */
export interface FullVerificationRow {
  verification_id: string;
  workspace_id: string;
  experiment_id: string;
  plan_revision_id: string;
  node_id: string;
  command_id: string;
  parent_run_id: string;
  run_id: string;
  relation: "CLONE_OF";
  alpha_version_id: string;
  lane: "HISTORICAL" | "CURRENT_SOURCE";
  protocol: { protocol: "three_window_decay" | "advanced"; optimization_mode: string; optimization_schedule: string; execution_profile_id: string | null };
  actor_user_id: string;
  recorded_at_utc_ms: number;
}

/** A3-G (B1): one run an AI Native command of the workspace admitted; `session_owner_user_id` null when the experiment has no session. */
export interface RunOriginRow {
  run_id: string;
  command_id: string;
  experiment_id: string;
  session_id: string | null;
  session_owner_user_id: string | null;
}

/** S12-P2A (QF-00-07): the actor's experiment counts of the Loop Map summary (definitions in `loop/loop-summary.service.ts`). */
export interface LoopExperimentCounts {
  experiment_nodes: number;
  experiment_nodes_unobserved: number;
  plans_ready: number;
  failed: number;
  expired: number;
  needs_action: number;
}

/**
 * S11-B5 (BR-76): one continuation row. START is the approving person's consent to dispatch the remaining
 * EXECUTE nodes of that approval one at a time without a click; STOP (`reason_code` set) ends it. The state
 * itself is derived on read (`continuation.logic.ts`), never stored.
 */
export interface BatchContinuationRow {
  continuation_id: string;
  workspace_id: string;
  experiment_id: string;
  approval_id: string;
  plan_revision_id: string;
  seq: number;
  action: "START" | "STOP";
  reason_code: string | null;
  actor_user_id: string;
  at_utc_ms: number;
  /* A3-E (migration 195): the DURABLE_GRANT of a START written from a Portal session; absent (memory, older rows) or null = none. */
  authority_binding?: AiNativeAuthorityBinding | null;
}

/** S10-B1 (BR-78): one persisted view-context selection; both ids null = the selection was cleared. */
export interface ViewSelectionRow {
  selection_id: string;
  workspace_id: string;
  session_id: string;
  view_context_id: string;
  seq: number;
  experiment_id: string | null;
  node_id: string | null;
  actor_user_id: string;
  created_at_utc_ms: number;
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
