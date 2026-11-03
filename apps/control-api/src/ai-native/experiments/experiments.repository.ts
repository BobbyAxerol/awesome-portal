/**
 * S5-B1 PostgreSQL implementation of `AiNativeExperimentsStore` over
 * migration 151 (`ai_native.experiments`, `plan_revisions`, `plan_nodes`,
 * `approvals`, `dispatch_commands`, `command_states`, `dispatch_attempts`,
 * `dispatch_attempt_outcomes`, `reconcile_receipts`) and the shared
 * `command_receipts` / `audit_log` of migration 145.
 *
 * Every unit of work is one short transaction on the shared Control API pool,
 * admitted through its own `BoundedResearchReadAdmission`, run as the
 * least-privilege `portal_research_runtime` role (SELECT + INSERT; UPDATE
 * only of the three lease columns of a command) with statement / lock / idle
 * budgets, and it re-checks workspace membership before the work runs
 * (neutral `EXPERIMENT_NOT_READABLE`). A plan head move or an approval takes
 * `pg_advisory_xact_lock` on the experiment first; a lease move takes it on
 * the command and is a compare-and-set on the fencing token. Unique keys and
 * the parent-is-previous-head trigger (both 23505) surface as
 * `AiNativeExperimentsConcurrentWrite`.
 *
 * S6-B1 (migration 152): the batch node columns, `reuse_verifications`,
 * `experiment_controls`, `approval_revocations`, `dispatch_pacing_receipts`
 * and `run_cancel_receipts` (SELECT + INSERT only), and the S6-B2 reads.
 *
 * What this repository never does: delete a row or update anything but a
 * lease (the append-only and lease triggers would refuse), read `research.*`,
 * take a relation or column name from a caller, or put database text into a
 * public error.
 */

import { parseAuthorityBinding } from "../authority/session-authority"; // A3-E (migration 195)
import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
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
  type PlanNodeRow,
  type PlanRevisionRow,
  type ReconcileRow,
  type ApprovalRevocationRow,
  type ExperimentControlRow,
  type PacingReceiptRow,
  type ReuseVerificationRow,
  type RunCancelRow,
  type RunOriginRow, // A3-G (B1)
  type FullVerificationRow, // A3 W2D
  type PreflightRefusalRow, // A3-D F41
} from "./experiments.store";
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";
import { RunnerLeaseLost } from "./runner.logic";

export const AI_NATIVE_EXPERIMENTS_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 3_000,
});

const T = {
  experiments: "ai_native.experiments",
  revisions: "ai_native.plan_revisions",
  nodes: "ai_native.plan_nodes",
  approvals: "ai_native.approvals",
  commands: "ai_native.dispatch_commands",
  states: "ai_native.command_states",
  attempts: "ai_native.dispatch_attempts",
  outcomes: "ai_native.dispatch_attempt_outcomes",
  reconciles: "ai_native.reconcile_receipts",
  sessions: "ai_native.sessions",
  receipts: "ai_native.command_receipts",
  audit: "ai_native.audit_log",
  /* S6-B1 (migration 152). */
  verifications: "ai_native.reuse_verifications",
  controls: "ai_native.experiment_controls",
  revocations: "ai_native.approval_revocations",
  pacing: "ai_native.dispatch_pacing_receipts",
  cancels: "ai_native.run_cancel_receipts",
  refusals: "ai_native.preflight_refusals", // A3-D F41 (migration 193)
  /* S10-B1 (migration 157). */
  verificationOrder: "ai_native.reuse_verification_order",
  selections: "ai_native.view_selections",
  // S11-B5 (migration 162).
  continuations: "ai_native.batch_continuations",
  // A3 W2D (migration 204).
  fullVerifications: "ai_native.experiment_full_verifications",
} as const;

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const int = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const jsonOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : JSON.stringify(value));

function experimentFromDb(row: Record<string, unknown>): ExperimentRow {
  return {
    experiment_id: String(row.experiment_id),
    workspace_id: String(row.workspace_id),
    owner_user_id: String(row.owner_user_id),
    session_id: text(row.session_id),
    question: String(row.question),
    hypothesis: text(row.hypothesis),
    origin: row.origin === "AGENT" ? "AGENT" : "USER",
    created_by_task_id: text(row.created_by_task_id),
    created_by_turn_id: text(row.created_by_turn_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function revisionFromDb(row: Record<string, unknown>): PlanRevisionRow {
  return {
    plan_revision_id: String(row.plan_revision_id),
    experiment_id: String(row.experiment_id),
    workspace_id: String(row.workspace_id),
    seq: Number(row.seq),
    parent_plan_revision_id: text(row.parent_plan_revision_id),
    author: row.author === "AGENT" ? "AGENT" : "USER",
    author_user_id: String(row.author_user_id),
    task_id: text(row.task_id),
    turn_id: text(row.turn_id),
    compilation_status: row.compilation_status as PlanRevisionRow["compilation_status"],
    spec: json(row.spec),
    manifest: row.manifest === null ? null : json(row.manifest),
    missing: json(row.missing),
    refusals: json(row.refusals),
    comparability: row.comparability === null ? null : json(row.comparability),
    comparability_absence_reason: row.comparability_absence_reason === "SINGLE_NODE_NO_COMPARATOR" || row.comparability_absence_reason === "BATCH_SEE_COMPARISONS"
      ? row.comparability_absence_reason : null,
    execution_manifest_digest: text(row.execution_manifest_digest),
    budget: json(row.budget),
    runtime: row.runtime === "FIXTURE" ? "FIXTURE" : "REAL",
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function nodeFromDb(row: Record<string, unknown>): PlanNodeRow {
  return {
    node_id: String(row.node_id),
    plan_revision_id: String(row.plan_revision_id),
    workspace_id: String(row.workspace_id),
    node_key: String(row.node_key),
    operation: row.operation === "REUSE_RUN" ? "REUSE_RUN" : "NEW_QUANTBT_RUN",
    profile_id: String(row.profile_id),
    requested_spec: json(row.requested_spec),
    requested_spec_digest: String(row.requested_spec_digest),
    node_manifest_digest: String(row.node_manifest_digest),
    created_at_utc_ms: Number(row.created_at_utc_ms),
    // S6-B1 (migration 152): batch facts and the read-only joins of a CARRIED node.
    config_key: text(row.config_key),
    window_key: text(row.window_key),
    disposition: (row.disposition ?? "EXECUTE") as PlanNodeRow["disposition"],
    dispatch_order: row.dispatch_order === null || row.dispatch_order === undefined ? 1 : Number(row.dispatch_order),
    reuse_run_id: text(row.reuse_run_id),
    carried_from_node_id: text(row.carried_from_node_id),
    skip_reason: text(row.skip_reason),
    deliberate_rerun_of_run_id: text(row.deliberate_rerun_of_run_id),
    carried_from_plan_revision_id: text(row.carried_from_plan_revision_id),
    carried_from_command_id: text(row.carried_from_command_id),
  };
}

/** S6-B1: plan nodes with the origin revision and command of a CARRIED node (read-only joins). */
const NODES_SELECT = `SELECT n.*, origin.plan_revision_id AS carried_from_plan_revision_id, oc.command_id AS carried_from_command_id
  FROM ai_native.plan_nodes n
  LEFT JOIN ai_native.plan_nodes origin ON origin.node_id = n.carried_from_node_id
  LEFT JOIN ai_native.dispatch_commands oc ON oc.node_id = n.carried_from_node_id`;

function verificationFromDb(row: Record<string, unknown>): ReuseVerificationRow {
  return {
    verification_id: String(row.verification_id),
    workspace_id: String(row.workspace_id),
    experiment_id: String(row.experiment_id),
    plan_revision_id: String(row.plan_revision_id),
    node_key: String(row.node_key),
    run_id: String(row.run_id),
    expected_requested_spec_digest: String(row.expected_requested_spec_digest),
    expected_alpha_version_id: String(row.expected_alpha_version_id),
    outcome: row.outcome as ReuseVerificationRow["outcome"],
    basis: "REQUESTED_SPEC_DIGEST",
    native: json(row.native),
    checked_on: row.checked_on === "APPROVE" ? "APPROVE" : "COMPILE",
    actor_user_id: String(row.actor_user_id),
    checked_at_utc_ms: Number(row.checked_at_utc_ms),
  };
}

/** A3 W2D (migration 204). */
function fullVerificationFromDb(row: Record<string, unknown>): FullVerificationRow {
  return {
    verification_id: String(row.verification_id),
    workspace_id: String(row.workspace_id),
    experiment_id: String(row.experiment_id),
    plan_revision_id: String(row.plan_revision_id),
    node_id: String(row.node_id),
    command_id: String(row.command_id),
    parent_run_id: String(row.parent_run_id),
    run_id: String(row.run_id),
    relation: "CLONE_OF",
    alpha_version_id: String(row.alpha_version_id),
    lane: row.lane === "CURRENT_SOURCE" ? "CURRENT_SOURCE" : "HISTORICAL",
    protocol: json<FullVerificationRow["protocol"]>(row.protocol),
    actor_user_id: String(row.actor_user_id),
    recorded_at_utc_ms: Number(row.recorded_at_utc_ms),
  };
}

function controlFromDb(row: Record<string, unknown>): ExperimentControlRow {
  return {
    control_id: String(row.control_id),
    workspace_id: String(row.workspace_id),
    experiment_id: String(row.experiment_id),
    seq: Number(row.seq),
    control: row.control === "RESUME_DISPATCH" ? "RESUME_DISPATCH" : "PAUSE_DISPATCH",
    reason: text(row.reason),
    actor_user_id: String(row.actor_user_id),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function revocationFromDb(row: Record<string, unknown>): ApprovalRevocationRow {
  return {
    revocation_id: String(row.revocation_id),
    workspace_id: String(row.workspace_id),
    approval_id: String(row.approval_id),
    actor_user_id: String(row.actor_user_id),
    reason: text(row.reason),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function pacingFromDb(row: Record<string, unknown>): PacingReceiptRow {
  return {
    pacing_id: String(row.pacing_id),
    workspace_id: String(row.workspace_id),
    experiment_id: String(row.experiment_id),
    plan_revision_id: String(row.plan_revision_id),
    node_id: String(row.node_id),
    decision: row.decision === "DISPATCH" ? "DISPATCH" : "DEFER",
    reason_code: text(row.reason_code),
    active_limit: Number(row.active_limit),
    active: json(row.active),
    actor_user_id: String(row.actor_user_id),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

/** A3-D F41 (migration 193). */
function refusalFromDb(row: Record<string, unknown>): PreflightRefusalRow {
  return {
    refusal_id: String(row.refusal_id), command_id: String(row.command_id), workspace_id: String(row.workspace_id), plan_revision_id: String(row.plan_revision_id),
    fencing_token: Number(row.fencing_token), http_status: int(row.http_status), native_code: text(row.native_code), native_message: text(row.native_message),
    gate: text(row.gate), retry_after_seconds: int(row.retry_after_seconds), settled_state: row.settled_state as PreflightRefusalRow["settled_state"],
    reason_code: String(row.reason_code), correlation_id: String(row.correlation_id), actor_user_id: String(row.actor_user_id), at_utc_ms: Number(row.at_utc_ms),
  };
}

function cancelFromDb(row: Record<string, unknown>): RunCancelRow {
  return {
    cancel_id: String(row.cancel_id),
    workspace_id: String(row.workspace_id),
    command_id: String(row.command_id),
    run_id: String(row.run_id),
    outcome: row.outcome === "ACCEPTED" ? "ACCEPTED" : "REFUSED",
    native_status: int(row.native_status),
    native_code: text(row.native_code),
    upstream: row.upstream === null || row.upstream === undefined ? null : json(row.upstream),
    reason: String(row.reason),
    actor_user_id: String(row.actor_user_id),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function approvalFromDb(row: Record<string, unknown>): ApprovalRow {
  return {
    approval_id: String(row.approval_id),
    workspace_id: String(row.workspace_id),
    experiment_id: String(row.experiment_id),
    plan_revision_id: String(row.plan_revision_id),
    execution_manifest_digest: String(row.execution_manifest_digest),
    node_ids: json(row.node_ids),
    actor_user_id: String(row.actor_user_id),
    session_id: text(row.session_id),
    budget: json(row.budget),
    consent: json(row.consent),
    policy_version: "ai_native.approval-policy.v1",
    issued_at_utc_ms: Number(row.issued_at_utc_ms),
    expires_at_utc_ms: Number(row.expires_at_utc_ms),
  };
}

function commandFromDb(row: Record<string, unknown>): CommandRow {
  return {
    command_id: String(row.command_id),
    workspace_id: String(row.workspace_id),
    approval_id: String(row.approval_id),
    node_id: String(row.node_id),
    client_intent_id: String(row.client_intent_id),
    requested_spec_digest: String(row.requested_spec_digest),
    runtime: row.runtime === "FIXTURE" ? "FIXTURE" : "REAL",
    lease_owner: text(row.lease_owner),
    lease_expires_at_utc_ms: int(row.lease_expires_at_utc_ms),
    fencing_token: Number(row.fencing_token),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function stateFromDb(row: Record<string, unknown>): CommandStateRow {
  return {
    command_id: String(row.command_id),
    workspace_id: String(row.workspace_id),
    seq: Number(row.seq),
    state: row.state as CommandStateRow["state"],
    reason_code: text(row.reason_code),
    run_id: text(row.run_id),
    link_verified: row.link_verified === true,
    retry_after_seconds: int(row.retry_after_seconds),
    fencing_token: Number(row.fencing_token),
    attempt_id: text(row.attempt_id),
    actor_user_id: String(row.actor_user_id),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function attemptFromDb(row: Record<string, unknown>): DispatchAttemptRow {
  return {
    attempt_id: String(row.attempt_id),
    command_id: String(row.command_id),
    workspace_id: String(row.workspace_id),
    ordinal: Number(row.ordinal),
    kind: row.kind as DispatchAttemptRow["kind"],
    fencing_token: Number(row.fencing_token),
    preflight_token: text(row.preflight_token),
    sent_at_utc_ms: int(row.sent_at_utc_ms),
    actor_user_id: String(row.actor_user_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function outcomeFromDb(row: Record<string, unknown>): DispatchOutcomeRow {
  return {
    attempt_id: String(row.attempt_id),
    command_id: String(row.command_id),
    workspace_id: String(row.workspace_id),
    late: row.late === true,
    outcome: row.outcome as DispatchOutcomeRow["outcome"],
    native_status: int(row.native_status),
    native_code: text(row.native_code),
    native_message: text(row.native_message),
    upstream_body: row.upstream_body === null ? null : json(row.upstream_body),
    retry_after_seconds: int(row.retry_after_seconds),
    run_id: text(row.run_id),
    replayed: row.replayed === null || row.replayed === undefined ? null : row.replayed === true,
    fencing_token: Number(row.fencing_token),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function reconcileFromDb(row: Record<string, unknown>): ReconcileRow {
  return {
    reconcile_id: String(row.reconcile_id),
    command_id: String(row.command_id),
    workspace_id: String(row.workspace_id),
    method: row.method as ReconcileRow["method"],
    answer: row.answer as ReconcileRow["answer"],
    created_on_reconcile: row.created_on_reconcile === true,
    attempt_id: text(row.attempt_id),
    run_id: text(row.run_id),
    reason_code: text(row.reason_code),
    upstream_refs: row.upstream_refs === null ? null : json(row.upstream_refs),
    actor_user_id: String(row.actor_user_id),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

@Injectable()
export class AiNativeExperimentsRepository implements AiNativeExperimentsStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_EXPERIMENTS_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_EXPERIMENTS_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_EXPERIMENTS_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native experiment storage is saturated; retry shortly."),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeExperimentsTx) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(experimentNotReadable());
    return this.run(mode, async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) throw experimentNotReadable();
      return work(tx);
    });
  }

  private async run<T>(mode: "read" | "write", work: (tx: AiNativeExperimentsTx) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_EXPERIMENTS_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_EXPERIMENTS_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_EXPERIMENTS_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_EXPERIMENTS_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.tx(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("experiments", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      // The runner fence (S12-P2A) rolls the unit back and must reach the runner as LEASE_LOST, not as a storage outage.
      if (error instanceof AiNativeError || error instanceof RunnerLeaseLost) throw error;
      const code = pgCode(error);
      // 23505: a unique key (seq, approval per revision, node command, intent, run link, receipt key) or the parent guard.
      const typed = code === "23505"
        ? new AiNativeExperimentsConcurrentWrite()
        : AiNativeError.unavailable(code === "40001" || code === "40P01" || code === "55P03"
          ? "AI Native state changed concurrently; retry shortly."
          : "AI Native is temporarily unavailable; retry shortly.");
      // The cause stays server-side; it never reaches the envelope.
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
      release();
    }
  }

  private tx(client: PoolClient): AiNativeExperimentsTx {
    const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];
    const one = async (sql: string, params: unknown[]) => (await many(sql, params))[0] ?? null;

    return {
      isMember: async (workspaceId, userId) =>
        (await client.query("SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId])).rowCount === 1,
      // S11-F1 (Q1-OBS-3): the start of the current membership (the same table isMember reads; read-only).
      memberSince: async (workspaceId, userId) => {
        const row = await one("SELECT (EXTRACT(EPOCH FROM joined_at) * 1000)::bigint AS since FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
          [workspaceId, userId]);
        return row ? Number(row.since) : null;
      },
      sessionFacts: async (sessionId) => {
        const row = await one(`SELECT session_id, workspace_id, owner_user_id FROM ${T.sessions} WHERE session_id = $1`, [sessionId]);
        return row ? { session_id: String(row.session_id), workspace_id: String(row.workspace_id), owner_user_id: String(row.owner_user_id) } : null;
      },
      lockExperiment: async (experimentId) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 151))", [`ai_native.experiment:${experimentId}`]);
      },
      lockCommand: async (commandId) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 151))", [`ai_native.command:${commandId}`]);
      },
      // S12-P15 (F28): the actor's pacing slot, last lock of the unit.
      lockActorPacing: async (workspaceId, actorUserId) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 151))", [`ai_native.actor_pacing:${workspaceId}:${actorUserId}`]);
      },

      insertExperiment: async (row) => {
        await client.query(
          `INSERT INTO ${T.experiments} (experiment_id, workspace_id, owner_user_id, session_id, question, hypothesis, origin,
             created_by_task_id, created_by_turn_id, created_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [row.experiment_id, row.workspace_id, row.owner_user_id, row.session_id, row.question, row.hypothesis, row.origin,
            row.created_by_task_id, row.created_by_turn_id, row.created_at_utc_ms],
        );
      },
      getExperiment: async (experimentId) => {
        const row = await one(`SELECT * FROM ${T.experiments} WHERE experiment_id = $1`, [experimentId]);
        return row ? experimentFromDb(row) : null;
      },
      listExperiments: async (workspaceId, filter, before, limit) => {
        const params: unknown[] = [workspaceId, limit];
        const clauses: string[] = [];
        if (filter.sessionId !== undefined) {
          params.push(filter.sessionId);
          clauses.push(` AND session_id = $${params.length}`);
        }
        if (before) {
          params.push(before.createdAtUtcMs, before.id);
          clauses.push(` AND (created_at_utc_ms < $${params.length - 1} OR (created_at_utc_ms = $${params.length - 1} AND experiment_id < $${params.length}))`);
        }
        return (await many(`SELECT * FROM ${T.experiments} WHERE workspace_id = $1${clauses.join("")}
          ORDER BY created_at_utc_ms DESC, experiment_id DESC LIMIT $2`, params)).map(experimentFromDb);
      },
      latestExperimentOfSession: async (workspaceId, sessionId) => {
        const row = await one(`SELECT * FROM ${T.experiments} WHERE workspace_id = $1 AND session_id = $2
          ORDER BY created_at_utc_ms DESC, experiment_id DESC LIMIT 1`, [workspaceId, sessionId]);
        return row ? experimentFromDb(row) : null;
      },
      // A3 §9.3 (Resume summary): one statement each for a list page's sessions.
      latestExperimentsOfSessions: async (workspaceId, sessionIds) => {
        if (sessionIds.length === 0) return [];
        return (await many(`SELECT DISTINCT ON (session_id) * FROM ${T.experiments} WHERE workspace_id = $1 AND session_id = ANY($2::text[])
          ORDER BY session_id, created_at_utc_ms DESC, experiment_id DESC`, [workspaceId, [...sessionIds]])).map(experimentFromDb);
      },
      headPlanRevisionFacts: async (experimentIds) => {
        if (experimentIds.length === 0) return [];
        return (await many(`SELECT DISTINCT ON (experiment_id) experiment_id, plan_revision_id, seq, compilation_status FROM ${T.revisions}
            WHERE experiment_id = ANY($1::text[]) ORDER BY experiment_id, seq DESC`, [[...experimentIds]]))
          .map((row) => ({ experiment_id: String(row.experiment_id), plan_revision_id: String(row.plan_revision_id), seq: Number(row.seq),
            compilation_status: row.compilation_status as PlanRevisionRow["compilation_status"] }));
      },
      approvalsOfPlanRevisions: async (planRevisionIds) => {
        if (planRevisionIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.approvals} WHERE plan_revision_id = ANY($1::text[])`, [[...planRevisionIds]])).map(approvalFromDb);
      },

      insertPlanRevision: async (row) => {
        await client.query(
          `INSERT INTO ${T.revisions} (plan_revision_id, experiment_id, workspace_id, seq, parent_plan_revision_id, author, author_user_id, task_id, turn_id,
             compilation_status, spec, manifest, missing, refusals, comparability, comparability_absence_reason, execution_manifest_digest, budget, runtime,
             created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16, $17, $18::jsonb, $19, $20)`,
          [row.plan_revision_id, row.experiment_id, row.workspace_id, row.seq, row.parent_plan_revision_id, row.author, row.author_user_id, row.task_id,
            row.turn_id, row.compilation_status, JSON.stringify(row.spec), jsonOrNull(row.manifest), JSON.stringify(row.missing), JSON.stringify(row.refusals),
            jsonOrNull(row.comparability), row.comparability_absence_reason, row.execution_manifest_digest, JSON.stringify(row.budget), row.runtime,
            row.created_at_utc_ms],
        );
      },
      getPlanRevision: async (planRevisionId) => {
        const row = await one(`SELECT * FROM ${T.revisions} WHERE plan_revision_id = $1`, [planRevisionId]);
        return row ? revisionFromDb(row) : null;
      },
      headPlanRevision: async (experimentId) => {
        const row = await one(`SELECT * FROM ${T.revisions} WHERE experiment_id = $1 ORDER BY seq DESC LIMIT 1`, [experimentId]);
        return row ? revisionFromDb(row) : null;
      },
      listPlanRevisions: async (experimentId, limit) =>
        (await many(`SELECT * FROM ${T.revisions} WHERE experiment_id = $1 ORDER BY seq DESC LIMIT $2`, [experimentId, limit])).map(revisionFromDb),
      insertPlanNode: async (row) => {
        await client.query(
          `INSERT INTO ${T.nodes} (node_id, plan_revision_id, workspace_id, node_key, operation, profile_id, requested_spec, requested_spec_digest,
             node_manifest_digest, created_at_utc_ms, config_key, window_key, disposition, dispatch_order, reuse_run_id, carried_from_node_id, skip_reason,
             deliberate_rerun_of_run_id) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
          [row.node_id, row.plan_revision_id, row.workspace_id, row.node_key, row.operation, row.profile_id, JSON.stringify(row.requested_spec),
            row.requested_spec_digest, row.node_manifest_digest, row.created_at_utc_ms, row.config_key, row.window_key, row.disposition, row.dispatch_order,
            row.reuse_run_id, row.carried_from_node_id, row.skip_reason, row.deliberate_rerun_of_run_id],
        );
      },
      planNodes: async (planRevisionIds) => {
        if (planRevisionIds.length === 0) return [];
        return (await many(`${NODES_SELECT} WHERE n.plan_revision_id = ANY($1::text[]) ORDER BY n.plan_revision_id, n.dispatch_order`, [[...planRevisionIds]]))
          .map(nodeFromDb);
      },
      getPlanNode: async (nodeId) => {
        const row = await one(`${NODES_SELECT} WHERE n.node_id = $1`, [nodeId]);
        return row ? nodeFromDb(row) : null;
      },

      insertApproval: async (row) => {
        await client.query(
          `INSERT INTO ${T.approvals} (approval_id, workspace_id, experiment_id, plan_revision_id, execution_manifest_digest, node_ids, actor_user_id,
             session_id, budget, consent, policy_version, issued_at_utc_ms, expires_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13)`,
          [row.approval_id, row.workspace_id, row.experiment_id, row.plan_revision_id, row.execution_manifest_digest, JSON.stringify(row.node_ids),
            row.actor_user_id, row.session_id, JSON.stringify(row.budget), JSON.stringify(row.consent), row.policy_version, row.issued_at_utc_ms,
            row.expires_at_utc_ms],
        );
      },
      getApproval: async (approvalId) => {
        const row = await one(`SELECT * FROM ${T.approvals} WHERE approval_id = $1`, [approvalId]);
        return row ? approvalFromDb(row) : null;
      },
      approvalOfPlanRevision: async (planRevisionId) => {
        const row = await one(`SELECT * FROM ${T.approvals} WHERE plan_revision_id = $1`, [planRevisionId]);
        return row ? approvalFromDb(row) : null;
      },
      approvalsOfExperiment: async (experimentId, limit) =>
        (await many(`SELECT * FROM ${T.approvals} WHERE experiment_id = $1 ORDER BY issued_at_utc_ms DESC, approval_id DESC LIMIT $2`, [experimentId, limit]))
          .map(approvalFromDb),
      sessionProbeUsage: async (workspaceId, sessionId) => {
        const row = await one(`SELECT count(*)::int AS used FROM ${T.approvals} a
          WHERE a.workspace_id = $1 AND a.session_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM ${T.commands} c
                JOIN LATERAL (SELECT s.state FROM ${T.states} s WHERE s.command_id = c.command_id ORDER BY s.seq DESC LIMIT 1) last ON true
               WHERE c.approval_id = a.approval_id AND last.state = 'FAILED_BEFORE_ADMISSION'
                 AND NOT EXISTS (SELECT 1 FROM ${T.attempts} t WHERE t.command_id = c.command_id AND t.sent_at_utc_ms IS NOT NULL))`,
        [workspaceId, sessionId]);
        return row ? Number(row.used) : 0;
      },

      insertCommand: async (row) => {
        await client.query(
          `INSERT INTO ${T.commands} (command_id, workspace_id, approval_id, node_id, client_intent_id, requested_spec_digest, runtime, lease_owner,
             lease_expires_at_utc_ms, fencing_token, created_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [row.command_id, row.workspace_id, row.approval_id, row.node_id, row.client_intent_id, row.requested_spec_digest, row.runtime, row.lease_owner,
            row.lease_expires_at_utc_ms, row.fencing_token, row.created_at_utc_ms],
        );
      },
      getCommand: async (commandId) => {
        const row = await one(`SELECT * FROM ${T.commands} WHERE command_id = $1`, [commandId]);
        return row ? commandFromDb(row) : null;
      },
      commandOfNode: async (nodeId) => {
        const row = await one(`SELECT * FROM ${T.commands} WHERE node_id = $1`, [nodeId]);
        return row ? commandFromDb(row) : null;
      },
      commandsOfApprovals: async (approvalIds) => {
        if (approvalIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.commands} WHERE approval_id = ANY($1::text[]) ORDER BY created_at_utc_ms DESC, command_id DESC`,
          [[...approvalIds]])).map(commandFromDb);
      },
      commandsOfSession: async (workspaceId, sessionId) =>
        (await many(`SELECT c.* FROM ${T.commands} c JOIN ${T.approvals} a ON a.approval_id = c.approval_id
          WHERE a.workspace_id = $1 AND a.session_id = $2 ORDER BY c.created_at_utc_ms DESC, c.command_id DESC LIMIT 256`, [workspaceId, sessionId])).map(commandFromDb),
      casLease: async (commandId, expectedToken, next) => {
        const result = await client.query(
          `UPDATE ${T.commands} SET lease_owner = $3, lease_expires_at_utc_ms = $4, fencing_token = $5 WHERE command_id = $1 AND fencing_token = $2`,
          [commandId, expectedToken, next.lease_owner, next.lease_expires_at_utc_ms, next.fencing_token],
        );
        return result.rowCount === 1;
      },

      insertCommandState: async (row) => {
        await client.query(
          `INSERT INTO ${T.states} (command_id, workspace_id, seq, state, reason_code, run_id, link_verified, retry_after_seconds, fencing_token, attempt_id,
             actor_user_id, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [row.command_id, row.workspace_id, row.seq, row.state, row.reason_code, row.run_id, row.link_verified, row.retry_after_seconds, row.fencing_token,
            row.attempt_id, row.actor_user_id, row.at_utc_ms],
        );
      },
      commandStates: async (commandIds) => {
        if (commandIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.states} WHERE command_id = ANY($1::text[]) ORDER BY command_id, seq`, [[...commandIds]])).map(stateFromDb);
      },
      insertAttempt: async (row) => {
        await client.query(
          `INSERT INTO ${T.attempts} (attempt_id, command_id, workspace_id, ordinal, kind, fencing_token, preflight_token, sent_at_utc_ms, actor_user_id,
             created_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [row.attempt_id, row.command_id, row.workspace_id, row.ordinal, row.kind, row.fencing_token, row.preflight_token, row.sent_at_utc_ms,
            row.actor_user_id, row.created_at_utc_ms],
        );
      },
      attemptsOfCommand: async (commandId) =>
        (await many(`SELECT * FROM ${T.attempts} WHERE command_id = $1 ORDER BY ordinal`, [commandId])).map(attemptFromDb),
      insertOutcome: async (row) => {
        await client.query(
          `INSERT INTO ${T.outcomes} (attempt_id, command_id, workspace_id, late, outcome, native_status, native_code, native_message, upstream_body,
             retry_after_seconds, run_id, replayed, fencing_token, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14)`,
          [row.attempt_id, row.command_id, row.workspace_id, row.late, row.outcome, row.native_status, row.native_code, row.native_message,
            jsonOrNull(row.upstream_body), row.retry_after_seconds, row.run_id, row.replayed, row.fencing_token, row.at_utc_ms],
        );
      },
      outcomesOfCommand: async (commandId) =>
        (await many(`SELECT * FROM ${T.outcomes} WHERE command_id = $1 ORDER BY at_utc_ms, late`, [commandId])).map(outcomeFromDb),
      insertReconcile: async (row) => {
        await client.query(
          `INSERT INTO ${T.reconciles} (reconcile_id, command_id, workspace_id, method, answer, created_on_reconcile, attempt_id, run_id, reason_code,
             upstream_refs, actor_user_id, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)`,
          [row.reconcile_id, row.command_id, row.workspace_id, row.method, row.answer, row.created_on_reconcile, row.attempt_id, row.run_id, row.reason_code,
            jsonOrNull(row.upstream_refs), row.actor_user_id, row.at_utc_ms],
        );
      },
      reconcilesOfCommand: async (commandId, limit) =>
        (await many(`SELECT * FROM ${T.reconciles} WHERE command_id = $1 ORDER BY at_utc_ms DESC, reconcile_id DESC LIMIT $2`, [commandId, limit]))
          .map(reconcileFromDb),

      findCommandReceipt: async (workspaceId, key) => {
        const row = await one(`SELECT * FROM ${T.receipts} WHERE workspace_id = $1 AND idempotency_key = $2`, [workspaceId, key]);
        if (!row) return null;
        return {
          workspace_id: String(row.workspace_id),
          idempotency_key: String(row.idempotency_key),
          operation_id: String(row.operation_id),
          actor_user_id: String(row.actor_user_id),
          request_digest: String(row.request_digest),
          response: json<Record<string, unknown>>(row.response),
          created_at_utc_ms: row.created_at instanceof Date ? row.created_at.getTime() : Number(row.created_at),
        };
      },
      insertCommandReceipt: async (row) => {
        await client.query(
          `INSERT INTO ${T.receipts} (workspace_id, idempotency_key, operation_id, actor_user_id, request_digest, response, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
          [row.workspace_id, row.idempotency_key, row.operation_id, row.actor_user_id, row.request_digest, JSON.stringify(row.response),
            new Date(row.created_at_utc_ms)],
        );
      },
      insertAudit: async (row) => {
        await client.query(
          `INSERT INTO ${T.audit} (audit_id, workspace_id, actor_user_id, operation_id, effect_class, target_ref, outcome, reason_code, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [row.audit_id, row.workspace_id, row.actor_user_id, row.operation_id, row.effect_class, row.target_ref, row.outcome,
            row.reason_code, new Date(row.created_at)],
        );
      },

      // ------------------------------------------------------------ S6-B1 (migration 152)
      insertReuseVerification: async (row) => {
        await client.query(
          `INSERT INTO ${T.verifications} (verification_id, workspace_id, experiment_id, plan_revision_id, node_key, run_id, expected_requested_spec_digest,
             expected_alpha_version_id, outcome, basis, native, checked_on, actor_user_id, checked_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14)`,
          [row.verification_id, row.workspace_id, row.experiment_id, row.plan_revision_id, row.node_key, row.run_id, row.expected_requested_spec_digest,
            row.expected_alpha_version_id, row.outcome, row.basis, JSON.stringify(row.native), row.checked_on, row.actor_user_id, row.checked_at_utc_ms],
        );
        // S10-B1 (F9-03): the creation order of the check, in the same transaction (identity column).
        await client.query(`INSERT INTO ${T.verificationOrder} (verification_id) VALUES ($1)`, [row.verification_id]);
      },
      latestReuseVerifications: async (workspaceId, pairs) => {
        if (pairs.length === 0) return [];
        // S10-B1 (F9-03): a same-millisecond tie follows creation order; a row checked before migration 157 has none (NULLS LAST, then the id).
        return (await many(`SELECT DISTINCT ON (v.run_id, v.expected_requested_spec_digest) v.*
            FROM ${T.verifications} v
            JOIN unnest($2::text[], $3::text[]) AS p(run_id, digest) ON p.run_id = v.run_id AND p.digest = v.expected_requested_spec_digest
            LEFT JOIN ${T.verificationOrder} o ON o.verification_id = v.verification_id
           WHERE v.workspace_id = $1
           ORDER BY v.run_id, v.expected_requested_spec_digest, v.checked_at_utc_ms DESC, o.created_seq DESC NULLS LAST, v.verification_id DESC`,
        [workspaceId, pairs.map((pair) => pair.run_id), pairs.map((pair) => pair.requested_spec_digest)])).map(verificationFromDb);
      },
      insertControl: async (row) => {
        await client.query(
          `INSERT INTO ${T.controls} (control_id, workspace_id, experiment_id, seq, control, reason, actor_user_id, at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [row.control_id, row.workspace_id, row.experiment_id, row.seq, row.control, row.reason, row.actor_user_id, row.at_utc_ms],
        );
      },
      controlsOfExperiment: async (experimentId, limit) =>
        (await many(`SELECT * FROM ${T.controls} WHERE experiment_id = $1 ORDER BY seq DESC LIMIT $2`, [experimentId, limit])).map(controlFromDb),
      insertRevocation: async (row) => {
        await client.query(
          `INSERT INTO ${T.revocations} (revocation_id, workspace_id, approval_id, actor_user_id, reason, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6)`,
          [row.revocation_id, row.workspace_id, row.approval_id, row.actor_user_id, row.reason, row.at_utc_ms],
        );
      },
      revocationsOfApprovals: async (approvalIds) => {
        if (approvalIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.revocations} WHERE approval_id = ANY($1::text[]) ORDER BY at_utc_ms`, [[...approvalIds]])).map(revocationFromDb);
      },
      insertPacingReceipt: async (row) => {
        await client.query(
          `INSERT INTO ${T.pacing} (pacing_id, workspace_id, experiment_id, plan_revision_id, node_id, decision, reason_code, active_limit, active, actor_user_id,
             at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
          [row.pacing_id, row.workspace_id, row.experiment_id, row.plan_revision_id, row.node_id, row.decision, row.reason_code, row.active_limit,
            JSON.stringify(row.active), row.actor_user_id, row.at_utc_ms],
        );
      },
      pacingReceiptsOfExperiment: async (experimentId, limit) =>
        (await many(`SELECT * FROM ${T.pacing} WHERE experiment_id = $1 ORDER BY at_utc_ms DESC, pacing_id DESC LIMIT $2`, [experimentId, limit])).map(pacingFromDb),
      insertRunCancel: async (row) => {
        await client.query(
          `INSERT INTO ${T.cancels} (cancel_id, workspace_id, command_id, run_id, outcome, native_status, native_code, upstream, reason, actor_user_id, at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
          [row.cancel_id, row.workspace_id, row.command_id, row.run_id, row.outcome, row.native_status, row.native_code, jsonOrNull(row.upstream), row.reason,
            row.actor_user_id, row.at_utc_ms],
        );
      },
      // A3-D F41 (migration 193): one append-only refusal receipt per refused preflight.
      insertPreflightRefusal: async (row) => {
        await client.query(
          `INSERT INTO ${T.refusals} (refusal_id, command_id, workspace_id, plan_revision_id, fencing_token, http_status, native_code, native_message, gate,
             retry_after_seconds, settled_state, reason_code, correlation_id, actor_user_id, at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [row.refusal_id, row.command_id, row.workspace_id, row.plan_revision_id, row.fencing_token, row.http_status, row.native_code, row.native_message, row.gate,
            row.retry_after_seconds, row.settled_state, row.reason_code, row.correlation_id, row.actor_user_id, row.at_utc_ms],
        );
      },
      preflightRefusalsOfCommand: async (commandId, limit) =>
        (await many(`SELECT * FROM ${T.refusals} WHERE command_id = $1 ORDER BY at_utc_ms DESC, refusal_id DESC LIMIT $2`, [commandId, limit])).map(refusalFromDb),
      runCancelsOfCommands: async (commandIds) => {
        if (commandIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.cancels} WHERE command_id = ANY($1::text[]) ORDER BY at_utc_ms DESC, cancel_id DESC`, [[...commandIds]]))
          .map(cancelFromDb);
      },
      activeAiCommandsOfActor: async (workspaceId, actorUserId) =>
        (await many(`SELECT c.* FROM ${T.commands} c
            JOIN ${T.approvals} a ON a.approval_id = c.approval_id
            JOIN LATERAL (SELECT s.state FROM ${T.states} s WHERE s.command_id = c.command_id ORDER BY s.seq DESC LIMIT 1) last ON true
           WHERE a.workspace_id = $1 AND a.actor_user_id = $2 AND last.state IN ('DISPATCHING', 'OUTCOME_UNKNOWN', 'ADMITTED')
           ORDER BY c.created_at_utc_ms DESC, c.command_id DESC LIMIT 64`, [workspaceId, actorUserId])).map(commandFromDb),
      // S6-B2-F1 (BR-79): leased READY commands of the actor; the lease filter first keeps the lateral read to the few leased rows.
      leasedReadyAiCommandsOfActor: async (workspaceId, actorUserId, nowUtcMs) =>
        (await many(`SELECT c.* FROM ${T.commands} c
            JOIN ${T.approvals} a ON a.approval_id = c.approval_id
            JOIN LATERAL (SELECT s.state FROM ${T.states} s WHERE s.command_id = c.command_id ORDER BY s.seq DESC LIMIT 1) last ON true
           WHERE c.workspace_id = $1 AND a.actor_user_id = $2 AND c.lease_owner IS NOT NULL AND c.lease_expires_at_utc_ms > $3 AND last.state = 'READY'
           ORDER BY c.created_at_utc_ms DESC, c.command_id DESC LIMIT 64`, [workspaceId, actorUserId, nowUtcMs])).map(commandFromDb),
      commandsOfNodes: async (nodeIds) => {
        if (nodeIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.commands} WHERE node_id = ANY($1::text[])`, [[...nodeIds]])).map(commandFromDb);
      },
      sentCommandIds: async (commandIds) => {
        if (commandIds.length === 0) return [];
        return (await many(`SELECT DISTINCT command_id FROM ${T.attempts} WHERE command_id = ANY($1::text[]) AND sent_at_utc_ms IS NOT NULL`, [[...commandIds]]))
          .map((row) => String(row.command_id));
      },
      runBudgetFacts: async (workspaceId, scope) => {
        const bySession = "sessionId" in scope;
        const approvals = await many(`SELECT a.approval_id, a.plan_revision_id, a.node_ids, a.expires_at_utc_ms, r.at_utc_ms AS revoked_at_utc_ms,
              (a.plan_revision_id = (SELECT p.plan_revision_id FROM ${T.revisions} p WHERE p.experiment_id = a.experiment_id ORDER BY p.seq DESC LIMIT 1)) AS is_head,
              COALESCE((SELECT jsonb_agg(n.node_id) FROM ${T.nodes} n WHERE n.plan_revision_id = a.plan_revision_id AND n.disposition = 'EXECUTE'
                AND a.node_ids ? n.node_id), '[]'::jsonb) AS executable_node_ids
            FROM ${T.approvals} a LEFT JOIN ${T.revocations} r ON r.approval_id = a.approval_id
           WHERE a.workspace_id = $1 AND ${bySession ? "a.session_id" : "a.experiment_id"} = $2
           ORDER BY a.issued_at_utc_ms DESC LIMIT 256`, [workspaceId, bySession ? scope.sessionId : scope.experimentId]);
        const ids = approvals.map((row) => String(row.approval_id));
        const commands = ids.length === 0 ? [] : await many(`SELECT c.command_id, c.approval_id, c.node_id, last.state AS latest_state,
              EXISTS (SELECT 1 FROM ${T.attempts} t WHERE t.command_id = c.command_id AND t.sent_at_utc_ms IS NOT NULL) AS sent
            FROM ${T.commands} c
            JOIN LATERAL (SELECT s.state FROM ${T.states} s WHERE s.command_id = c.command_id ORDER BY s.seq DESC LIMIT 1) last ON true
           WHERE c.approval_id = ANY($1::text[])`, [ids]);
        return {
          approvals: approvals.map((row) => ({ approval_id: String(row.approval_id), plan_revision_id: String(row.plan_revision_id), node_ids: json<string[]>(row.node_ids),
            expires_at_utc_ms: Number(row.expires_at_utc_ms), revoked_at_utc_ms: int(row.revoked_at_utc_ms), is_head: row.is_head === true,
            executable_node_ids: json<string[]>(row.executable_node_ids) })),
          commands: commands.map((row) => ({ command_id: String(row.command_id), approval_id: String(row.approval_id), node_id: String(row.node_id),
            latest_state: row.latest_state as CommandStateRow["state"], sent: row.sent === true })),
        };
      },
      experimentOrdinal: async (workspaceId, experimentId) => {
        const row = await one(`SELECT (SELECT count(*)::int FROM ${T.experiments} o
              WHERE o.workspace_id = e.workspace_id AND o.session_id = e.session_id
                AND (o.created_at_utc_ms < e.created_at_utc_ms OR (o.created_at_utc_ms = e.created_at_utc_ms AND o.experiment_id <= e.experiment_id))) AS ordinal,
              e.session_id
            FROM ${T.experiments} e WHERE e.experiment_id = $1 AND e.workspace_id = $2`, [experimentId, workspaceId]);
        return row && row.session_id !== null ? Number(row.ordinal) : null;
      },
      linkedRunsOfExperiment: async (experimentId) =>
        (await many(`SELECT c.command_id, c.requested_spec_digest, s.run_id FROM ${T.commands} c
            JOIN ${T.approvals} a ON a.approval_id = c.approval_id
            JOIN ${T.states} s ON s.command_id = c.command_id AND s.run_id IS NOT NULL
           WHERE a.experiment_id = $1`, [experimentId]))
          .map((row) => ({ command_id: String(row.command_id), requested_spec_digest: String(row.requested_spec_digest), run_id: String(row.run_id) })),

      // ------------------------------------------------------------ S10-B1 (migration 157)
      insertViewSelection: async (row) => {
        await client.query(
          `INSERT INTO ${T.selections} (selection_id, workspace_id, session_id, view_context_id, seq, experiment_id, node_id, actor_user_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [row.selection_id, row.workspace_id, row.session_id, row.view_context_id, row.seq, row.experiment_id, row.node_id, row.actor_user_id, row.created_at_utc_ms],
        );
      },
      latestViewSelection: async (sessionId, viewContextId) => {
        const row = viewContextId === null
          ? await one(`SELECT * FROM ${T.selections} WHERE session_id = $1 ORDER BY created_at_utc_ms DESC, seq DESC, selection_id DESC LIMIT 1`, [sessionId])
          : await one(`SELECT * FROM ${T.selections} WHERE session_id = $1 AND view_context_id = $2 ORDER BY seq DESC LIMIT 1`, [sessionId, viewContextId]);
        return row ? {
          selection_id: String(row.selection_id), workspace_id: String(row.workspace_id), session_id: String(row.session_id), view_context_id: String(row.view_context_id),
          seq: Number(row.seq), experiment_id: row.experiment_id === null ? null : String(row.experiment_id), node_id: row.node_id === null ? null : String(row.node_id),
          actor_user_id: String(row.actor_user_id), created_at_utc_ms: Number(row.created_at_utc_ms),
        } : null;
      },

      // ------------------------------------------------------------ S11-B5 (migration 162)
      insertContinuation: async (row) => {
        await client.query(
          `INSERT INTO ${T.continuations} (continuation_id, workspace_id, experiment_id, approval_id, plan_revision_id, seq, action, reason_code, actor_user_id, at_utc_ms,
             authority_binding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [row.continuation_id, row.workspace_id, row.experiment_id, row.approval_id, row.plan_revision_id, row.seq, row.action, row.reason_code, row.actor_user_id,
            row.at_utc_ms, /* A3-E (migration 195) */ row.authority_binding ? JSON.stringify(row.authority_binding) : null],
        );
      },
      continuationsOfExperiment: async (experimentId, limit) =>
        (await many(`SELECT * FROM ${T.continuations} WHERE experiment_id = $1 ORDER BY seq DESC LIMIT $2`, [experimentId, limit])).map((row) => ({
          continuation_id: String(row.continuation_id), workspace_id: String(row.workspace_id), experiment_id: String(row.experiment_id),
          approval_id: String(row.approval_id), plan_revision_id: String(row.plan_revision_id), seq: Number(row.seq),
          action: row.action === "STOP" ? "STOP" as const : "START" as const, reason_code: text(row.reason_code), actor_user_id: String(row.actor_user_id),
          at_utc_ms: Number(row.at_utc_ms), authority_binding: parseAuthorityBinding(row.authority_binding), // A3-E
        })),

      // ------------------------------------------------------------ S12-P2A (migration 171)
      // The runner's fence: the lease row FOR UPDATE, so a takeover (INSERT … ON CONFLICT DO UPDATE) waits for this unit.
      runnerLeaseHolds: async (experimentId, runnerId, token, nowUtcMs) =>
        (await one(`SELECT 1 AS held FROM ai_native.batch_runner_leases
                     WHERE experiment_id = $1 AND runner_id = $2 AND fencing_token = $3 AND lease_expires_at_utc_ms > $4 FOR UPDATE`,
          [experimentId, runnerId, token, nowUtcMs])) !== null,
      // QF-00-07: the actor's own experiment counts (definitions in loop/loop-summary.service.ts; the memory store mirrors them).
      loopExperimentCounts: async (workspaceId, actorUserId, nowUtcMs) => {
        const row = await one(
          `WITH own_commands AS (
             SELECT c.command_id, a.plan_revision_id,
                    (SELECT s.state FROM ${T.states} s WHERE s.command_id = c.command_id ORDER BY s.seq DESC LIMIT 1) AS state,
                    (SELECT o.terminal FROM ai_native.run_status_observations o WHERE o.command_id = c.command_id ORDER BY o.seq DESC LIMIT 1) AS terminal
               FROM ${T.commands} c JOIN ${T.approvals} a ON a.approval_id = c.approval_id
              WHERE a.workspace_id = $1 AND a.actor_user_id = $2
           ), heads AS (
             SELECT DISTINCT ON (r.experiment_id) r.experiment_id, r.plan_revision_id, r.compilation_status
               FROM ${T.revisions} r WHERE r.workspace_id = $1 ORDER BY r.experiment_id, r.seq DESC
           )
           SELECT
             (SELECT count(*) FROM own_commands WHERE state = 'DISPATCHING' OR (state = 'ADMITTED' AND terminal IS DISTINCT FROM true)) AS experiment_nodes,
             (SELECT count(*) FROM own_commands WHERE state = 'ADMITTED' AND terminal IS NULL) AS experiment_nodes_unobserved,
             (SELECT count(*) FROM own_commands WHERE state = 'OUTCOME_UNKNOWN') AS needs_action,
             (SELECT count(*) FROM own_commands oc JOIN heads h ON h.plan_revision_id = oc.plan_revision_id
               WHERE oc.state IN ('FAILED_BEFORE_ADMISSION', 'RUN_LINK_MISMATCH')) AS failed,
             (SELECT count(*) FROM heads h JOIN ${T.experiments} e ON e.experiment_id = h.experiment_id
               WHERE e.owner_user_id = $2 AND h.compilation_status = 'READY_TO_APPROVE'
                 AND NOT EXISTS (SELECT 1 FROM ${T.approvals} a WHERE a.plan_revision_id = h.plan_revision_id)) AS plans_ready,
             (SELECT count(*) FROM heads h JOIN ${T.experiments} e ON e.experiment_id = h.experiment_id
                JOIN ${T.approvals} a ON a.plan_revision_id = h.plan_revision_id
               WHERE e.owner_user_id = $2 AND a.actor_user_id = $2 AND a.expires_at_utc_ms <= $3
                 AND NOT EXISTS (SELECT 1 FROM ${T.revocations} v WHERE v.approval_id = a.approval_id)
                 AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(a.node_ids) n(node_id)
                              WHERE NOT EXISTS (SELECT 1 FROM ${T.commands} c WHERE c.node_id = n.node_id))) AS expired`,
          [workspaceId, actorUserId, nowUtcMs]);
        const n = (key: string) => Number(row?.[key] ?? 0);
        return { experiment_nodes: n("experiment_nodes"), experiment_nodes_unobserved: n("experiment_nodes_unobserved"), plans_ready: n("plans_ready"),
          failed: n("failed"), expired: n("expired"), needs_action: n("needs_action") };
      },
      // A3-G (B1): one indexed lookup per page of runs (`ai_native_command_states_run_idx`), never one read per run.
      runOrigins: async (workspaceId, runIds) =>
        (await many(
          `SELECT s.run_id, c.command_id, e.experiment_id, e.session_id, ses.owner_user_id AS session_owner_user_id
             FROM ${T.states} s
             JOIN ${T.commands} c ON c.command_id = s.command_id AND c.runtime = 'REAL'
             JOIN ${T.approvals} a ON a.approval_id = c.approval_id
             JOIN ${T.experiments} e ON e.experiment_id = a.experiment_id
             LEFT JOIN ${T.sessions} ses ON ses.session_id = e.session_id
            WHERE s.workspace_id = $1 AND s.run_id = ANY($2::text[])`,
          [workspaceId, [...runIds]])).map((row): RunOriginRow => ({ run_id: String(row.run_id), command_id: String(row.command_id),
          experiment_id: String(row.experiment_id), session_id: row.session_id == null ? null : String(row.session_id),
          session_owner_user_id: row.session_owner_user_id == null ? null : String(row.session_owner_user_id) })),
      // A3 W2D (migration 204): append-only; `UNIQUE(experiment_id, run_id)` makes a concurrent second record a 23505.
      insertFullVerification: async (row) => {
        await client.query(
          `INSERT INTO ${T.fullVerifications} (verification_id, workspace_id, experiment_id, plan_revision_id, node_id, command_id, parent_run_id, run_id,
             relation, alpha_version_id, lane, protocol, actor_user_id, recorded_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14)`,
          [row.verification_id, row.workspace_id, row.experiment_id, row.plan_revision_id, row.node_id, row.command_id, row.parent_run_id, row.run_id,
            row.relation, row.alpha_version_id, row.lane, JSON.stringify(row.protocol), row.actor_user_id, row.recorded_at_utc_ms],
        );
      },
      fullVerificationsOfExperiments: async (experimentIds, limit) => {
        if (experimentIds.length === 0) return [];
        return (await many(
          `SELECT * FROM (SELECT v.*, row_number() OVER (PARTITION BY v.experiment_id ORDER BY v.recorded_at_utc_ms DESC, v.verification_id DESC) AS rank
             FROM ${T.fullVerifications} v WHERE v.experiment_id = ANY($1::text[])) ranked
            WHERE ranked.rank <= $2 ORDER BY ranked.experiment_id, ranked.rank`,
          [[...experimentIds], limit])).map(fullVerificationFromDb);
      },
    };
  }
}
