/**
 * AI Native persistence port (`AiNativeStore`) and its row shapes.
 *
 * Services and the gateway hold their logic once and talk to this port only:
 * `AiNativeSessionRepository` implements it over PostgreSQL, the in-memory
 * fake (`session.memory-store.ts`) implements it for gateway tests. Every unit
 * of work is one short transaction; no transaction is ever held across a
 * provider call, a tool dispatch or a wait for the user.
 *
 * What this port never does: it never exposes SQL, a relation name or a
 * cursor to a caller, never deletes, never updates an event or a usage
 * receipt (append-only), and never decides authorization by itself beyond the
 * workspace membership check of a scoped unit of work.
 */

import type { AiNativeAuthorityBinding } from "./authority/session-authority"; // A3-E
import type {
  AiNativeContextManifest,
  AiNativeContextRef,
  AiNativeEventType,
  AiNativeSessionMode,
  AiNativeTaskState,
  AiNativeUsageAvailability,
} from "./session.contract";
import type { AiNativeProfileRefTarget, AiNativeReadGroup, AiNativeReadLaneState } from "./session.contract";
import type { AiNativeExposureFacts } from "./session.contract"; // S10-B2

/** All `*_at` fields are UTC epoch milliseconds; PostgreSQL stores timestamptz. */
export interface SessionRow {
  session_id: string;
  workspace_id: string;
  owner_user_id: string;
  title: string | null;
  mode: AiNativeSessionMode;
  status: "ACTIVE" | "ARCHIVED";
  context_revision: number;
  snapshot_revision: number;
  created_at: number;
  updated_at: number;
  last_activity_at: number;
}

export interface SessionListRow extends SessionRow {
  event_cursor: number;
  task_state: AiNativeTaskState | null;
  turns: number;
  tasks_active: number;
  interactions_awaiting: number;
  /** A3 §9.3 (Resume summary): the pins of the session's current context revision (null when that row is not readable). */
  pinned_refs: AiNativeContextRef[] | null;
}

export interface SessionContextRow {
  session_id: string;
  context_revision: number;
  context_manifest_ref: string;
  mode: AiNativeSessionMode;
  manifest: AiNativeContextManifest;
  pinned_refs: AiNativeContextRef[];
  created_by: string;
  created_at: number;
}

export interface TaskBindingRow {
  context_revision: number;
  context_manifest_id: string;
  mode: AiNativeSessionMode;
  pinned_refs: AiNativeContextRef[];
}

export type TaskKind = "CHAT" | "ANALYSIS" | "AUTHORING" | "EXPERIMENT" | "REVIEW";

export interface TaskRow {
  task_id: string;
  session_id: string;
  kind: TaskKind;
  state: AiNativeTaskState;
  state_reason: string | null;
  binding: TaskBindingRow;
  created_by: string;
  created_at: number;
  updated_at: number;
  stopped_at: number | null;
}

export type TurnStatus = "PENDING" | "STREAMING" | "COMPLETED" | "FAILED" | "CANCELLED";

export interface TurnRow {
  turn_id: string;
  task_id: string;
  session_id: string;
  role: "USER" | "AGENT";
  client_message_id: string | null;
  text: string | null;
  context_manifest_ref: string;
  status: TurnStatus;
  created_at: number;
  completed_at: number | null;
}

export type AttemptStatus =
  | "PENDING"
  | "STREAMING"
  | "AWAITING_TOOL_RESULTS"
  | "AWAITING_INTERACTION"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export const TERMINAL_ATTEMPT_STATUSES: ReadonlySet<AttemptStatus> = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export interface AttemptRow {
  attempt_id: string;
  turn_id: string;
  ordinal: number;
  bridge_version: string | null;
  request_key: string;
  status: AttemptStatus;
  terminal_reason: string | null;
  bridge_last_sequence: number;
  started_at: number | null;
  ended_at: number | null;
  prefix_fingerprint: string | null;
  context_plan: Record<string, unknown> | null;
  /* A3-E (migration 195): the Portal session binding of the request that opened the attempt; absent (memory, older rows) or null = none. */
  authority_binding?: AiNativeAuthorityBinding | null;
}

export interface EventRow {
  event_id: string;
  session_id: string;
  sequence: number;
  task_id: string | null;
  turn_id: string | null;
  attempt_id: string | null;
  type: AiNativeEventType;
  payload: Record<string, unknown>;
  schema_version: "ai_native.event.v1";
  created_at: number;
}

/** An event before the store assigns `event_id`, `sequence` and `created_at`. */
export interface EventDraft {
  task_id: string | null;
  turn_id: string | null;
  attempt_id: string | null;
  type: AiNativeEventType;
  payload: Record<string, unknown>;
}

export type InteractionStatus = "AWAITING_USER" | "ANSWERED" | "SKIPPED" | "SUPERSEDED" | /* S11-K2 (A: 5.5) */ "EXPIRED" | /* S12-P2A (QF-SH-13) */ "CANCELLED";

export interface InteractionRow {
  interaction_id: string;
  session_id: string;
  task_id: string;
  turn_id: string;
  attempt_id: string;
  bridge_interaction_ref: string;
  revision: number;
  context_revision: number;
  /* S3-B1 (DX-97): APPROVAL is server-authored (analysis allowance), never from the bridge. */
  kind: "CLARIFICATION" | "SUGGESTION" | "APPROVAL";
  status: InteractionStatus;
  card: Record<string, unknown>;
  answer: Record<string, unknown> | null;
  answered_by: string | null;
  answered_at: number | null;
  created_at: number;
  /* S11-K2 (A: 5.5, migration 169): set exactly on an EXPIRED card; absent (memory) or null (database) otherwise. */
  expired_at?: number | null;
  expiry_reason?: string | null;
  /* S12-P2A (QF-SH-13, migration 171): set exactly on a CANCELLED card; absent (memory) or null (database) otherwise. */
  cancelled_at?: number | null;
  cancelled_by?: string | null;
}

export type CheckpointKind = "TOOL_REQUEST" | "TOOL_RESULT" | "INTERACTION" | "STOP" | "COMPACTION" | /* S12-P2A (migration 171) */ "CONTROL";

export interface CheckpointRow {
  checkpoint_id: string;
  task_id: string;
  turn_id: string;
  attempt_id: string | null;
  kind: CheckpointKind;
  tool_call_id: string | null;
  payload: Record<string, unknown>;
  created_at: number;
}

export interface UsageReceiptRow {
  usage_id: string;
  attempt_id: string;
  provider_request_ref: string;
  receipt_ref: string;
  usage_revision: number;
  cumulative: boolean;
  final: boolean;
  ordinary_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  cache_write_input_tokens: number | null;
  output_tokens: number | null;
  availability: AiNativeUsageAvailability;
  pricing_ref: string | null;
  raw_ref: string | null;
  created_at: number;
}

export interface SessionUsageRow extends UsageReceiptRow {
  turn_id: string;
  task_id: string;
}

export interface SessionAttemptRef {
  attempt_id: string;
  turn_id: string;
  task_id: string;
}

export type OutboxKind = "TURN_START" | "TURN_CONTINUE_INTERACTION";

export interface OutboxRow {
  outbox_id: string;
  session_id: string;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  created_at: number;
  claimed_at: number | null;
  acked_at: number | null;
}

export interface AuditRow {
  audit_id: string;
  workspace_id: string;
  actor_user_id: string;
  operation_id: string;
  effect_class: string;
  target_ref: string | null;
  outcome: "APPLIED" | "REPLAYED" | "NOT_APPLIED";
  reason_code: string | null;
  created_at: number;
}

export interface CommandReceiptRow {
  workspace_id: string;
  idempotency_key: string;
  operation_id: string;
  actor_user_id: string;
  request_digest: string;
  response: Record<string, unknown>;
  created_at: number;
}

export interface SessionListBoundary {
  lastActivityAt: number;
  sessionId: string;
}

export interface SessionTallies {
  turns: number;
  tasks_active: number;
  interactions_awaiting: number;
  event_cursor: number;
}

/** Task states that still own the session's conversation. */
export const ACTIVE_TASK_STATES: readonly AiNativeTaskState[] = [
  "RUNNING",
  "WAITING_INPUT",
  "WAITING_APPROVAL",
  "WAITING_RESOURCE",
  "PAUSED",
];

/** One short transaction. `appendEvents` locks the session row itself. */
export interface AiNativeTx {
  isMember(workspaceId: string, userId: string): Promise<boolean>;

  getSession(sessionId: string): Promise<SessionRow | null>;
  lockSession(sessionId: string): Promise<SessionRow | null>;
  insertSession(row: SessionRow): Promise<void>;
  updateSession(sessionId: string, patch: Partial<Omit<SessionRow, "session_id" | "workspace_id" | "owner_user_id" | "created_at">>): Promise<void>;
  listSessions(query: { workspaceId: string; ownerUserId: string; before: SessionListBoundary | null; limit: number }): Promise<SessionListRow[]>;
  sessionTallies(sessionId: string): Promise<SessionTallies>;

  insertContext(row: SessionContextRow): Promise<void>;
  getContext(sessionId: string, revision: number): Promise<SessionContextRow | null>;

  insertTask(row: TaskRow): Promise<void>;
  getTask(taskId: string): Promise<TaskRow | null>;
  updateTask(taskId: string, patch: Partial<Pick<TaskRow, "state" | "state_reason" | "updated_at" | "stopped_at">>): Promise<void>;
  latestTask(sessionId: string): Promise<TaskRow | null>;
  activeTasks(sessionId: string): Promise<TaskRow[]>;

  insertTurn(row: TurnRow): Promise<void>;
  getTurn(turnId: string): Promise<TurnRow | null>;
  updateTurn(turnId: string, patch: Partial<Pick<TurnRow, "text" | "status" | "completed_at">>): Promise<void>;
  findTurnByClientMessageId(sessionId: string, clientMessageId: string): Promise<TurnRow | null>;
  /** Newest first. */
  recentTurns(sessionId: string, limit: number): Promise<TurnRow[]>;
  agentTurnOfTask(taskId: string): Promise<TurnRow | null>;
  /** The one USER turn of a task (one message = USER turn + AGENT turn, DX-35). */
  userTurnOfTask(taskId: string): Promise<TurnRow | null>;

  insertAttempt(row: AttemptRow): Promise<void>;
  getAttempt(attemptId: string): Promise<AttemptRow | null>;
  updateAttempt(attemptId: string, patch: Partial<Pick<AttemptRow, "bridge_version" | "status" | "terminal_reason" | "bridge_last_sequence" | "started_at" | "ended_at">>): Promise<void>;
  latestAttemptOfTask(taskId: string): Promise<AttemptRow | null>;

  /** Assigns `max(sequence)+1…` under the session row lock and bumps snapshot_revision once. */
  appendEvents(sessionId: string, drafts: readonly EventDraft[], at: number): Promise<EventRow[]>;
  listEvents(sessionId: string, afterSequence: number, limit: number): Promise<EventRow[]>;

  insertInteraction(row: InteractionRow): Promise<void>;
  getInteraction(interactionId: string): Promise<InteractionRow | null>;
  lockInteraction(interactionId: string): Promise<InteractionRow | null>;
  updateInteraction(interactionId: string, patch: Partial<Pick<InteractionRow, "status" | "answer" | "answered_by" | "answered_at" | /* S11-K2 */ "expired_at" | "expiry_reason"
    | /* S12-P2A */ "cancelled_at" | "cancelled_by">>): Promise<void>;
  awaitingInteractions(sessionId: string): Promise<InteractionRow[]>;
  /** S11-K2 (A: 5.5): AWAITING_USER cards created at or before `createdAtOrBefore`, oldest first, at most `limit` (any session; the expiry sweep). */
  expirableInteractions?(createdAtOrBefore: number, limit: number): Promise<InteractionRow[]>;

  insertCheckpoint(row: CheckpointRow): Promise<void>;
  findCheckpoint(attemptId: string, kind: CheckpointKind, toolCallId: string): Promise<CheckpointRow | null>;
  /** Newest checkpoint of any attempt of one turn (a retry reuses an earlier attempt's tool receipt, DX-30). */
  findTurnCheckpoint(turnId: string, kind: CheckpointKind, toolCallId: string): Promise<CheckpointRow | null>;

  /** Insert-if-absent on (attempt, provider request, revision); false when it already existed. */
  insertUsageReceipt(row: UsageReceiptRow): Promise<boolean>;
  sessionUsage(sessionId: string): Promise<SessionUsageRow[]>;
  /** Every attempt of the session with its task (bounded), for usage totals that include unreported attempts. */
  sessionAttempts(sessionId: string): Promise<SessionAttemptRef[]>;

  insertOutbox(row: OutboxRow): Promise<void>;
  /** System units of work only: claims unacked rows whose claim is absent or older than `staleBefore`. */
  claimOutbox(limit: number, staleBefore: number, now: number): Promise<OutboxRow[]>;
  ackOutbox(outboxId: string, now: number): Promise<void>;

  insertAudit(row: AuditRow): Promise<void>;

  findCommandReceipt(workspaceId: string, idempotencyKey: string): Promise<CommandReceiptRow | null>;
  insertCommandReceipt(row: CommandReceiptRow): Promise<void>;

  /** S2-B3 (DX-81): one exposure row per delivered card, in the transaction that persists its `tool.call.completed`. */
  insertExposure(row: ExposureRow): Promise<void>;
  /** Newest first (`delivered_at_utc_ms DESC, exposure_id DESC`), strictly after `before` when given. */
  listExposures(sessionId: string, before: ExposureBoundary | null, limit: number): Promise<ExposureRow[]>;

  // S8-D1 (DX-246, DX-248): usage receipt facts (migration 156) and the bounded reads of usage v2.
  /** True when FEATURE_AI_NATIVE_USAGE_V2 is on for this store: the usage consumer then writes one facts row per inserted receipt. */
  usageFactsEnabled(): boolean;
  /** Append-only; the receipt row must exist (FK) and a second row for one usage id is refused. */
  insertUsageReceiptFacts(row: UsageReceiptFactsRow): Promise<void>;
  usageFactsByUsageIds(usageIds: readonly string[]): Promise<UsageReceiptFactsRow[]>;
  usageFactsByAttempts(attemptIds: readonly string[]): Promise<UsageReceiptFactsRow[]>;
  /** Facts of the receipts of these sessions recorded at or after `fromUtcMs` (≤ USAGE_V2_READ_LIMITS.receipts). */
  usageFactsOfSessions(sessionIds: readonly string[], fromUtcMs: number): Promise<UsageReceiptFactsRow[]>;
  /** Receipts of these sessions recorded at or after `fromUtcMs`, oldest first (≤ USAGE_V2_READ_LIMITS.receipts). */
  usageReceiptsOfSessions(sessionIds: readonly string[], fromUtcMs: number): Promise<UsageSessionReceiptRow[]>;
  /** Attempts of these sessions with their start facts, oldest first (≤ USAGE_V2_READ_LIMITS.attempts). */
  usageAttemptsOfSessions(sessionIds: readonly string[]): Promise<UsageAttemptRow[]>;
  /** The owner's sessions in a workspace active at or after `fromUtcMs`, newest activity first. */
  actorUsageSessions(workspaceId: string, ownerUserId: string, fromUtcMs: number, limit: number): Promise<UsageSessionRef[]>;

  // S11-B4 (BR-85, BR-112, BR-101; migration 161): research branches, evaluation scope revisions and the workspace usage read.
  // Optional: a store without them answers the S10 behaviour (no branch, CAUSAL default, actor usage only).
  /** Append-only; one row per child session (UNIQUE), the parent turn of the parent session (target guard). */
  insertBranch?(row: BranchRow): Promise<void>;
  /** The branch whose child is `sessionId`, or null for a session that is no branch child. */
  branchOfSession?(sessionId: string): Promise<BranchRow | null>;
  /** Branches whose parent is `sessionId`, newest first. */
  branchesOfParent?(sessionId: string, limit: number): Promise<BranchRow[]>;
  /** Append-only; gapless `seq` per session (UNIQUE = the CAS of a switch). */
  insertEvaluationScope?(row: EvaluationScopeRow): Promise<void>;
  /** Scope revisions of a session, newest first (seq DESC). */
  evaluationScopes?(sessionId: string, limit: number): Promise<EvaluationScopeRow[]>;
  /** Every session of a workspace active at or after `fromUtcMs`, newest activity first (only for an actor holding the totals capability). */
  workspaceUsageSessions?(workspaceId: string, fromUtcMs: number, limit: number): Promise<Array<UsageSessionRef & { owner_user_id: string }>>;

  // S11-F1 (01 Edit brief; migration 167): the session brief revisions. Optional: a store without them answers "no brief route" (503 on save).
  /** Append-only; gapless `seq` per session (UNIQUE = the CAS of a save). */
  insertBriefRevision?(row: BriefRevisionRow): Promise<void>;
  /** Brief revisions of a session, newest first (seq DESC). */
  briefRevisions?(sessionId: string, limit: number): Promise<BriefRevisionRow[]>;

  // S12-P2A (QF-SH-06..08, QF-00-07; migration 171): task control records, STEER notes and the Loop Map's session counts. Optional:
  // a store without them answers PAUSE / RESUME / STEER `applied: false` with a reason and leaves the Loop Map session part absent.
  /** The newest CONTROL checkpoint of a task (a PAUSE request, a step HELD at a safe point, a RESUME, a STEER record), or null. */
  latestControlCheckpoint?(taskId: string): Promise<CheckpointRow | null>;
  insertSteerNote?(row: SteerNoteRow): Promise<void>;
  /** Notes of the session not yet delivered to an attempt, oldest first, at most `limit`. */
  pendingSteerNotes?(sessionId: string, limit: number): Promise<SteerNoteRow[]>;
  /** Record that these notes went to `attemptId` (once; a delivered note is never delivered again). */
  markSteerNotesDelivered?(steerIds: readonly string[], attemptId: string, atUtcMs: number): Promise<void>;
  /** The actor's own session / task / interaction counts in a workspace for the Loop Map summary. */
  loopSessionCounts?(workspaceId: string, actorUserId: string): Promise<LoopSessionCounts>;
}

/** S12-P2A (QF-SH-07, migration 171): a person's STEER note of a task; no side effect of its own. */
export interface SteerNoteRow {
  steer_id: string;
  session_id: string;
  task_id: string;
  note: string;
  note_digest: string;
  actor_user_id: string;
  created_at_utc_ms: number;
  delivered_attempt_id: string | null;
  delivered_at_utc_ms: number | null;
}

/** S12-P2A (QF-00-07): the session part of the Loop Map summary (definitions in `loop/loop-summary.service.ts`). */
export interface LoopSessionCounts {
  sessions_total: number;
  sessions_active: number;
  analysis_approvals: number;
  failed: number;
  expired: number;
  needs_action: number;
}

/**
 * S11-F1 (migration 167): one revision of a session's research brief. A save
 * replaces the four fields as a new gapless revision; a past revision and a
 * past turn are never edited.
 */
export interface BriefRevisionRow {
  brief_revision_id: string;
  workspace_id: string;
  session_id: string;
  seq: number;
  question: string | null;
  data: string | null;
  keep_unchanged: string | null;
  scope: string | null;
  author_user_id: string;
  created_at_utc_ms: number;
}

/**
 * S11-B4 (BR-85, migration 161): one research branch. A child session starts
 * from a settled turn of its parent; exposure of the parent up to
 * `parent_through_utc_ms` is inherited by every read of the child (never
 * copied, never reset). `depth` = 1 under a root session, ≤ 8.
 */
export interface BranchRow {
  branch_id: string;
  workspace_id: string;
  parent_session_id: string;
  parent_turn_id: string;
  parent_checkpoint_id: string | null;
  parent_context_revision: number;
  parent_through_utc_ms: number;
  child_session_id: string;
  root_session_id: string;
  depth: number;
  created_by: string;
  reason: string | null;
  created_at_utc_ms: number;
}

/**
 * S11-B4 (BR-112, migration 161): one evaluation scope revision of a session.
 * A session without a row is CAUSAL; a switch to RETROSPECTIVE appends a
 * revision and never deletes exposure. A branch child of a RETROSPECTIVE
 * parent starts with an inherited RETROSPECTIVE row (a branch never resets).
 */
export interface EvaluationScopeRow {
  scope_id: string;
  workspace_id: string;
  session_id: string;
  seq: number;
  mode: "CAUSAL" | "RETROSPECTIVE";
  inherited_from_branch_id: string | null;
  reason: string;
  actor_user_id: string;
  created_at_utc_ms: number;
}

/** S8-D1 (DX-246): one `usage_receipt_facts` row (migration 156); the shape of `AiNativeReceiptFactsRowSchema`. */
export interface UsageReceiptFactsRow {
  usage_id: string;
  model_profile_ref: string;
  mapping_version: string;
  usage_schema_ref: string;
  receipt_availability: "REPORTED" | "PARTIAL" | "NOT_REPORTED" | "ESTIMATED";
  cache_outcome: "NO_CACHE_SUPPORT" | "USAGE_NOT_REPORTED" | "COLD_WRITE" | "PARTIAL_READ" | "WARM_READ" | "CACHE_OPTION_REJECTED" | "NO_READ_NO_WRITE" | "UNKNOWN";
  category_basis: Record<"ordinary_input" | "cache_read" | "cache_write" | "output", "REPORTED" | "DERIVED" | "CONFIRMED_ABSENT" | "UNKNOWN">;
  cache_write_buckets: { bucket_ref: string; tokens: number }[];
  reasoning_tokens_in_output: number | null;
  cost_state: "UNKNOWN" | "SUBSCRIPTION_QUOTA_NOT_PRICED" | "PRICEABLE_BY_SNAPSHOT";
  pricing_ref: string | null;
  created_at_utc_ms: number;
}

/** S8-D1 (DX-248): an attempt with what usage v2 needs to know about its start (`bridge_version` set = the bridge started a turn). */
export interface UsageAttemptRow {
  attempt_id: string;
  turn_id: string;
  task_id: string;
  session_id: string;
  bridge_version: string | null;
  started_at: number | null;
}

export interface UsageSessionRef {
  session_id: string;
  last_activity_at: number;
}

export interface UsageSessionReceiptRow extends SessionUsageRow {
  session_id: string;
}

/** S8-D1: bounds of the usage v2 reads (a read past a bound reports `complete: false`). */
export const USAGE_V2_READ_LIMITS = Object.freeze({ sessions: 200, attempts: 10_000, receipts: 20_000 });

export interface AiNativeActorScope {
  actorUserId: string;
  /** When set, membership is checked before the work runs. */
  workspaceId?: string;
}

export interface AiNativeStore {
  /** A unit of work on behalf of an authenticated actor. */
  withActor<T>(scope: AiNativeActorScope, mode: "read" | "write", work: (tx: AiNativeTx) => Promise<T>): Promise<T>;
  /** A unit of work of the module itself (outbox worker); never reachable from a browser route. */
  withSystem<T>(work: (tx: AiNativeTx) => Promise<T>): Promise<T>;
}

/**
 * S2-B3 exposure ledger row (migration 147, V11 §17.6). Append-only; the same
 * keys as the public `AiNativeExposure`. Timestamps are UTC epoch ms stored as
 * bigint (`*_utc_ms`), never timestamptz.
 */
export interface ExposureRow {
  exposure_id: string;
  workspace_id: string;
  session_id: string;
  task_id: string | null;
  turn_id: string | null;
  tool_call_id: string | null;
  channel: "TOOL" | "PROMPT" | "CARD" | "SUMMARY";
  operation_id: string;
  group: AiNativeReadGroup;
  source_kind: "REAL" | "FIXTURE";
  ref: AiNativeProfileRefTarget;
  complete: boolean;
  truncated: boolean;
  lane_state: AiNativeReadLaneState | null;
  delivered_at_utc_ms: number;
  policy: "EXPOSED" | "EXPOSURE_REQUIRES_REVIEW";
  /** S10-B2 (BR-31, migration 158): the guide §17.6 facts of a row delivered under context v1; absent / null otherwise. */
  facts?: AiNativeExposureFacts | null;
}

/** Keyset boundary of an exposure page. */
export interface ExposureBoundary {
  deliveredAtUtcMs: number;
  exposureId: string;
}
