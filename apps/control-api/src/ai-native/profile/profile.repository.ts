/**
 * S2-B3 profile persistence port (`AiNativeProfileStore`) and its PostgreSQL
 * implementation over migration 147 (`ai_native.profile_records`,
 * `decision_states`, `profile_revisions`, read access to `exposure_events`).
 *
 * Every unit of work is one short transaction on the shared Control API pool,
 * admitted through its own `BoundedResearchReadAdmission`, run as the
 * least-privilege `portal_research_runtime` role (SELECT + INSERT only on the
 * new tables) with statement / lock / idle budgets, and it re-checks workspace
 * membership before the work runs (neutral `AI_NATIVE_NOT_READABLE`).
 *
 * What this repository never does: it never updates or deletes a record, a
 * decision state or a profile revision (the append-only triggers would
 * refuse; a state change is a new row, DX-80), never takes a column or
 * relation name from a caller, never reads `research.*`, never locks a row it
 * may not update (concurrent accepts are separated by the unique
 * `(workspace_id, alpha_id, revision_seq)` and `(decision_id, state)` keys),
 * and never puts database text into a public error.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import type { AiNativeContextRef, AiNativeDecisionState } from "../session.contract";
import type { AiNativeProfileRef } from "../session.contract"; // S10-B2
import { exposureFromDb } from "../session.repository";
import type { AuditRow, ExposureBoundary, ExposureRow } from "../session.store";
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";

/** DI token of the profile persistence port: PostgreSQL in the app, an in-memory fake in tests. */
export const AI_NATIVE_PROFILE_STORE = Symbol("AI_NATIVE_PROFILE_STORE");

export type ProfileRecordKind = "OBSERVATION" | "ASSESSMENT" | "DECISION";

/** One append-only record; `body` is the public record as written (a decision in its PROPOSED form). */
export interface ProfileRecordRow {
  record_id: string;
  workspace_id: string;
  alpha_id: string;
  kind: ProfileRecordKind;
  run_id: string | null;
  session_id: string | null;
  body: Record<string, unknown>;
  author_user_id: string;
  author_source: "USER" | "AGENT";
  created_at_utc_ms: number;
}

/** One row of the append-only decision state log; the projection takes the latest state. */
export interface DecisionStateRow {
  decision_id: string;
  state: AiNativeDecisionState;
  profile_revision: string | null;
  actor: string;
  at_utc_ms: number;
  /* S7-B1 (DX-207, migration 153): the optional reason of a REJECTED row; absent / null on every other state. */
  reason?: string | null;
}

/* S7-B1 (DX-208, migration 153): one tombstone per record. */
export interface RecordRetractionRow {
  retraction_id: string;
  workspace_id: string;
  record_id: string;
  actor_user_id: string;
  reason: string;
  at_utc_ms: number;
}

/* S7-B1 (DX-210, migration 153): a stated research motivation; derived edges are never stored. */
export interface ResearchRelationRow {
  relation_id: string;
  workspace_id: string;
  kind: "MOTIVATED_BY_DECISION" | "MOTIVATED_BY_OBSERVATION";
  from_kind: "DRAFT" | "OBSERVATION" | "ASSESSMENT" | "DECISION";
  from_id: string;
  to_kind: "DECISION" | "OBSERVATION";
  to_id: string;
  actor_user_id: string;
  author_source: "USER" | "AGENT";
  created_at_utc_ms: number;
}

/* S10-B2 (DX-295, migration 158): one user acceptance per AGENT proposal (observation or assessment). */
export interface RecordAcceptanceRow {
  acceptance_id: string;
  workspace_id: string;
  record_id: string;
  actor_user_id: string;
  at_utc_ms: number;
}

/* S10-B2 (BR-84, migration 158): one core idea / invariant entry (append-only; a draft until a core revision names it). */
export interface CoreEntryRow {
  entry_id: string;
  workspace_id: string;
  alpha_id: string;
  kind: "CORE_IDEA" | "INVARIANT";
  text: string;
  refs: AiNativeProfileRef[];
  author_user_id: string;
  author_source: "USER" | "AGENT";
  session_id: string | null;
  created_at_utc_ms: number;
}

/* S10-B2 (BR-84, DX-295, migration 158): one approved core set; `revision_seq` is gapless per (workspace, alpha), the CAS key. */
export interface CoreRevisionRow {
  core_revision_id: string;
  workspace_id: string;
  alpha_id: string;
  revision_seq: number;
  core_idea_entry_id: string | null;
  invariant_entry_ids: string[];
  actor_user_id: string;
  at_utc_ms: number;
}

/** One accepted decision moves the profile to a new revision; `revision_seq` is gapless per alpha. */
export interface ProfileRevisionRow {
  profile_revision: string;
  workspace_id: string;
  alpha_id: string;
  decision_id: string;
  revision_seq: number;
  created_at_utc_ms: number;
}

/** Keyset boundary of a record list (`created_at_utc_ms DESC, record_id DESC`). */
export interface ProfileBoundary {
  createdAtUtcMs: number;
  recordId: string;
}

/** The session a record names, with the pins of its current context revision. */
export interface ProfileSessionFacts {
  session_id: string;
  workspace_id: string;
  owner_user_id: string;
  pinned_refs: AiNativeContextRef[];
}

export interface ProfileCommandReceiptRow {
  workspace_id: string;
  idempotency_key: string;
  operation_id: string;
  actor_user_id: string;
  request_digest: string;
  response: Record<string, unknown>;
  created_at_utc_ms: number;
}

export interface AiNativeProfileTx {
  isMember(workspaceId: string, userId: string): Promise<boolean>;
  sessionFacts(sessionId: string): Promise<ProfileSessionFacts | null>;

  insertRecord(row: ProfileRecordRow): Promise<void>;
  getRecord(recordId: string): Promise<ProfileRecordRow | null>;
  /** Records of one kind of one alpha in one workspace among `ids` (ids of other alphas or kinds are not returned). */
  recordsByIds(workspaceId: string, alphaId: string, kind: ProfileRecordKind, ids: readonly string[]): Promise<ProfileRecordRow[]>;
  /** Newest first, strictly after `before` when given. */
  listRecords(workspaceId: string, alphaId: string, kind: ProfileRecordKind, before: ProfileBoundary | null, limit: number): Promise<ProfileRecordRow[]>;

  decisionStates(decisionIds: readonly string[]): Promise<DecisionStateRow[]>;
  insertDecisionState(row: DecisionStateRow): Promise<void>;

  currentRevision(workspaceId: string, alphaId: string): Promise<ProfileRevisionRow | null>;
  getRevision(workspaceId: string, alphaId: string, revisionId: string): Promise<ProfileRevisionRow | null>;
  /** Revisions with `revision_seq > afterSeq`, newest first. */
  revisionsAfter(workspaceId: string, alphaId: string, afterSeq: number, limit: number): Promise<ProfileRevisionRow[]>;
  insertRevision(row: ProfileRevisionRow): Promise<void>;

  /** Exposures of the actor's own sessions in the workspace that name this alpha or a run its records cite; newest first. */
  listAlphaExposures(workspaceId: string, alphaId: string, ownerUserId: string, before: ExposureBoundary | null, limit: number): Promise<ExposureRow[]>;

  findCommandReceipt(workspaceId: string, idempotencyKey: string): Promise<ProfileCommandReceiptRow | null>;
  insertCommandReceipt(row: ProfileCommandReceiptRow): Promise<void>;
  insertAudit(row: AuditRow): Promise<void>;

  /* S7-B1 (DX-200, DX-208, DX-210, DX-212): retractions, relations and the run-scoped reads of the readout (scope-only, append-only). */
  insertRetraction(row: RecordRetractionRow): Promise<void>;
  retractionsOf(recordIds: readonly string[]): Promise<RecordRetractionRow[]>;
  insertRelation(row: ResearchRelationRow): Promise<void>;
  /** Relations of the workspace that start at one of `fromIds`. */
  relationsFrom(workspaceId: string, fromIds: readonly string[]): Promise<ResearchRelationRow[]>;
  /** Records of one kind of the workspace (any alpha) whose run column or cited refs name one of `runIds`; newest first. */
  recordsOfRuns(workspaceId: string, kind: ProfileRecordKind, runIds: readonly string[], limit: number): Promise<ProfileRecordRow[]>;
  /** Exposures of the actor's own sessions in the workspace whose ref names one of `runIds`; newest first. */
  exposuresOfRuns(workspaceId: string, ownerUserId: string, runIds: readonly string[], limit: number): Promise<ExposureRow[]>;

  /* S9-F12 (BR-32, F5-28): read receipts persisted in the session's event log, read inside the record write transaction. */
  /** The `READ_RECEIPT` / `EVIDENCE` cards of the session's persisted `tool.call.completed` events whose `read_at_utc_ms` is one of `readAtUtcMs` (≤ 64, verbatim). */
  persistedReceiptCards(sessionId: string, readAtUtcMs: readonly number[]): Promise<Array<Record<string, unknown>>>;

  /* S10-B2 (DX-295, BR-84, migration 158): acceptances, core entries and core revisions (append-only, scope-only). */
  insertAcceptance(row: RecordAcceptanceRow): Promise<void>;
  acceptancesOf(recordIds: readonly string[]): Promise<RecordAcceptanceRow[]>;
  insertCoreEntry(row: CoreEntryRow): Promise<void>;
  /** Entries of one alpha in one workspace among `ids`. */
  coreEntriesByIds(workspaceId: string, alphaId: string, ids: readonly string[]): Promise<CoreEntryRow[]>;
  /** Entries of one alpha, newest first (bounded). */
  listCoreEntries(workspaceId: string, alphaId: string, limit: number): Promise<CoreEntryRow[]>;
  currentCoreRevision(workspaceId: string, alphaId: string): Promise<CoreRevisionRow | null>;
  insertCoreRevision(row: CoreRevisionRow): Promise<void>;
}

export interface AiNativeProfileStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeProfileTx) => Promise<T>): Promise<T>;
}

/** A unique key refused a concurrent write; the service retries the unit of work once, then answers 409. */
export class AiNativeProfileConcurrentWrite extends AiNativeError {
  constructor() {
    super("AI_NATIVE_REVISION_CONFLICT", "The profile changed concurrently; read it again and retry.", 409);
    this.name = "AiNativeProfileConcurrentWrite";
  }
}

export const AI_NATIVE_PROFILE_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 3_000,
});

const P = {
  records: "ai_native.profile_records",
  states: "ai_native.decision_states",
  revisions: "ai_native.profile_revisions",
  exposures: "ai_native.exposure_events",
  /* S7-B1 (migration 153) */
  retractions: "ai_native.record_retractions",
  relations: "ai_native.research_relations",
  sessions: "ai_native.sessions",
  context: "ai_native.session_context",
  events: "ai_native.events", // S9-F12 (BR-32): read only, the receipt cards of a cited session
  /* S10-B2 (migration 158) */
  acceptances: "ai_native.record_acceptances",
  coreEntries: "ai_native.profile_core_entries",
  coreRevisions: "ai_native.profile_core_revisions",
  receipts: "ai_native.command_receipts",
  audit: "ai_native.audit_log",
} as const;

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function recordFromDb(row: Record<string, unknown>): ProfileRecordRow {
  return {
    record_id: String(row.record_id),
    workspace_id: String(row.workspace_id),
    alpha_id: String(row.alpha_id),
    kind: row.kind as ProfileRecordKind,
    run_id: row.run_id === null ? null : String(row.run_id),
    session_id: row.session_id === null ? null : String(row.session_id),
    body: json<Record<string, unknown>>(row.body),
    author_user_id: String(row.author_user_id),
    author_source: row.author_source === "AGENT" ? "AGENT" : "USER",
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function stateFromDb(row: Record<string, unknown>): DecisionStateRow {
  return {
    decision_id: String(row.decision_id),
    state: row.state as AiNativeDecisionState,
    profile_revision: row.profile_revision === null ? null : String(row.profile_revision),
    actor: String(row.actor),
    at_utc_ms: Number(row.at_utc_ms),
    // S7-B1 (DX-207): the reason column of migration 153 (absent before it, null on every non-REJECTED row).
    ...(row.reason !== undefined ? { reason: row.reason === null ? null : String(row.reason) } : {}),
  };
}

/* S7-B1 (migration 153) */
/* S10-B2 (migration 158): bigint columns arrive as strings; jsonb as objects (or text from a fake). */
function coreEntryFromDb(row: Record<string, unknown>): CoreEntryRow {
  return {
    entry_id: String(row.entry_id),
    workspace_id: String(row.workspace_id),
    alpha_id: String(row.alpha_id),
    kind: row.kind === "INVARIANT" ? "INVARIANT" : "CORE_IDEA",
    text: String(row.text),
    refs: (typeof row.refs === "string" ? JSON.parse(row.refs) : row.refs) as AiNativeProfileRef[],
    author_user_id: String(row.author_user_id),
    author_source: row.author_source === "AGENT" ? "AGENT" : "USER",
    session_id: row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function coreRevisionFromDb(row: Record<string, unknown>): CoreRevisionRow {
  return {
    core_revision_id: String(row.core_revision_id),
    workspace_id: String(row.workspace_id),
    alpha_id: String(row.alpha_id),
    revision_seq: Number(row.revision_seq),
    core_idea_entry_id: row.core_idea_entry_id === null || row.core_idea_entry_id === undefined ? null : String(row.core_idea_entry_id),
    invariant_entry_ids: (typeof row.invariant_entry_ids === "string" ? JSON.parse(row.invariant_entry_ids) : row.invariant_entry_ids) as string[],
    actor_user_id: String(row.actor_user_id),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

function relationFromDb(row: Record<string, unknown>): ResearchRelationRow {
  return {
    relation_id: String(row.relation_id),
    workspace_id: String(row.workspace_id),
    kind: row.kind === "MOTIVATED_BY_OBSERVATION" ? "MOTIVATED_BY_OBSERVATION" : "MOTIVATED_BY_DECISION",
    from_kind: row.from_kind as ResearchRelationRow["from_kind"],
    from_id: String(row.from_id),
    to_kind: row.to_kind === "OBSERVATION" ? "OBSERVATION" : "DECISION",
    to_id: String(row.to_id),
    actor_user_id: String(row.actor_user_id),
    author_source: row.author_source === "AGENT" ? "AGENT" : "USER",
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function revisionFromDb(row: Record<string, unknown>): ProfileRevisionRow {
  return {
    profile_revision: String(row.profile_revision),
    workspace_id: String(row.workspace_id),
    alpha_id: String(row.alpha_id),
    decision_id: String(row.decision_id),
    revision_seq: Number(row.revision_seq),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

@Injectable()
export class AiNativeProfileRepository implements AiNativeProfileStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_PROFILE_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_PROFILE_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_PROFILE_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native profile storage is saturated; retry shortly."),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeProfileTx) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404));
    return this.run(mode, async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return work(tx);
    });
  }

  private async run<T>(mode: "read" | "write", work: (tx: AiNativeProfileTx) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_PROFILE_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_PROFILE_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_PROFILE_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_PROFILE_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.tx(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("profile", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const code = pgCode(error);
      const typed = code === "23505"
        ? new AiNativeProfileConcurrentWrite()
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

  private tx(client: PoolClient): AiNativeProfileTx {
    const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];

    return {
      isMember: async (workspaceId, userId) =>
        (await client.query("SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId])).rowCount === 1,

      sessionFacts: async (sessionId) => {
        const [row] = await many(
          `SELECT s.session_id, s.workspace_id, s.owner_user_id, c.pinned_refs
             FROM ${P.sessions} s
             LEFT JOIN ${P.context} c ON c.session_id = s.session_id AND c.context_revision = s.context_revision
            WHERE s.session_id = $1`, [sessionId]);
        if (!row) return null;
        return {
          session_id: String(row.session_id),
          workspace_id: String(row.workspace_id),
          owner_user_id: String(row.owner_user_id),
          pinned_refs: row.pinned_refs === null ? [] : json<AiNativeContextRef[]>(row.pinned_refs),
        };
      },

      insertRecord: async (row) => {
        await client.query(
          `INSERT INTO ${P.records} (record_id, workspace_id, alpha_id, kind, run_id, session_id, body, author_user_id, author_source, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
          [row.record_id, row.workspace_id, row.alpha_id, row.kind, row.run_id, row.session_id, JSON.stringify(row.body),
            row.author_user_id, row.author_source, row.created_at_utc_ms],
        );
      },
      getRecord: async (recordId) => {
        const [row] = await many(`SELECT * FROM ${P.records} WHERE record_id = $1`, [recordId]);
        return row ? recordFromDb(row) : null;
      },
      recordsByIds: async (workspaceId, alphaId, kind, ids) => {
        if (ids.length === 0) return [];
        return (await many(
          `SELECT * FROM ${P.records} WHERE workspace_id = $1 AND alpha_id = $2 AND kind = $3 AND record_id = ANY($4::text[])`,
          [workspaceId, alphaId, kind, [...ids]],
        )).map(recordFromDb);
      },
      listRecords: async (workspaceId, alphaId, kind, before, limit) => {
        const params: unknown[] = [workspaceId, alphaId, kind, limit];
        let boundary = "";
        if (before) {
          params.push(before.createdAtUtcMs, before.recordId);
          boundary = " AND (created_at_utc_ms < $5 OR (created_at_utc_ms = $5 AND record_id < $6))";
        }
        return (await many(
          `SELECT * FROM ${P.records} WHERE workspace_id = $1 AND alpha_id = $2 AND kind = $3${boundary}
            ORDER BY created_at_utc_ms DESC, record_id DESC LIMIT $4`, params)).map(recordFromDb);
      },

      decisionStates: async (decisionIds) => {
        if (decisionIds.length === 0) return [];
        return (await many(
          `SELECT * FROM ${P.states} WHERE decision_id = ANY($1::text[]) ORDER BY at_utc_ms ASC, decision_id ASC`,
          [[...decisionIds]],
        )).map(stateFromDb);
      },
      insertDecisionState: async (row) => {
        // S7-B1 (DX-207): the reason column is written only for a REJECTED row (the S2 statement stays as it was otherwise).
        if (row.state === "REJECTED") {
          await client.query(
            `INSERT INTO ${P.states} (decision_id, state, profile_revision, actor, at_utc_ms, reason) VALUES ($1, $2, $3, $4, $5, $6)`,
            [row.decision_id, row.state, row.profile_revision, row.actor, row.at_utc_ms, row.reason ?? null],
          );
          return;
        }
        await client.query(
          `INSERT INTO ${P.states} (decision_id, state, profile_revision, actor, at_utc_ms) VALUES ($1, $2, $3, $4, $5)`,
          [row.decision_id, row.state, row.profile_revision, row.actor, row.at_utc_ms],
        );
      },

      currentRevision: async (workspaceId, alphaId) => {
        const [row] = await many(
          `SELECT * FROM ${P.revisions} WHERE workspace_id = $1 AND alpha_id = $2 ORDER BY revision_seq DESC LIMIT 1`,
          [workspaceId, alphaId]);
        return row ? revisionFromDb(row) : null;
      },
      getRevision: async (workspaceId, alphaId, revisionId) => {
        const [row] = await many(
          `SELECT * FROM ${P.revisions} WHERE workspace_id = $1 AND alpha_id = $2 AND profile_revision = $3`,
          [workspaceId, alphaId, revisionId]);
        return row ? revisionFromDb(row) : null;
      },
      revisionsAfter: async (workspaceId, alphaId, afterSeq, limit) =>
        (await many(
          `SELECT * FROM ${P.revisions} WHERE workspace_id = $1 AND alpha_id = $2 AND revision_seq > $3
            ORDER BY revision_seq DESC LIMIT $4`, [workspaceId, alphaId, afterSeq, limit])).map(revisionFromDb),
      insertRevision: async (row) => {
        await client.query(
          `INSERT INTO ${P.revisions} (profile_revision, workspace_id, alpha_id, decision_id, revision_seq, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [row.profile_revision, row.workspace_id, row.alpha_id, row.decision_id, row.revision_seq, row.created_at_utc_ms],
        );
      },

      listAlphaExposures: async (workspaceId, alphaId, ownerUserId, before, limit) => {
        const params: unknown[] = [workspaceId, alphaId, ownerUserId, limit];
        let boundary = "";
        if (before) {
          params.push(before.deliveredAtUtcMs, before.exposureId);
          boundary = " AND (e.delivered_at_utc_ms < $5 OR (e.delivered_at_utc_ms = $5 AND e.exposure_id < $6))";
        }
        return (await many(
          `SELECT e.* FROM ${P.exposures} e
             JOIN ${P.sessions} s ON s.session_id = e.session_id
            WHERE e.workspace_id = $1 AND s.owner_user_id = $3
              AND (e.ref->>'alpha_id' = $2
                   OR e.ref->>'run_id' IN (
                        SELECT r.run_id FROM ${P.records} r
                         WHERE r.workspace_id = $1 AND r.alpha_id = $2 AND r.run_id IS NOT NULL
                        UNION
                        SELECT x.item->'ref'->>'run_id' FROM ${P.records} r, jsonb_array_elements(r.body->'refs') AS x(item)
                         WHERE r.workspace_id = $1 AND r.alpha_id = $2 AND x.item->'ref'->>'run_id' IS NOT NULL))${boundary}
            ORDER BY e.delivered_at_utc_ms DESC, e.exposure_id DESC LIMIT $4`, params)).map(exposureFromDb);
      },

      findCommandReceipt: async (workspaceId, key) => {
        const [row] = await many(`SELECT * FROM ${P.receipts} WHERE workspace_id = $1 AND idempotency_key = $2`, [workspaceId, key]);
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
          `INSERT INTO ${P.receipts} (workspace_id, idempotency_key, operation_id, actor_user_id, request_digest, response, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
          [row.workspace_id, row.idempotency_key, row.operation_id, row.actor_user_id, row.request_digest, JSON.stringify(row.response),
            new Date(row.created_at_utc_ms)],
        );
      },
      insertAudit: async (row) => {
        await client.query(
          `INSERT INTO ${P.audit} (audit_id, workspace_id, actor_user_id, operation_id, effect_class, target_ref, outcome, reason_code, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [row.audit_id, row.workspace_id, row.actor_user_id, row.operation_id, row.effect_class, row.target_ref, row.outcome,
            row.reason_code, new Date(row.created_at)],
        );
      },

      // S7-B1 (migration 153): retractions, relations and the run-scoped readout reads.
      insertRetraction: async (row) => {
        await client.query(
          `INSERT INTO ${P.retractions} (retraction_id, workspace_id, record_id, actor_user_id, reason, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6)`,
          [row.retraction_id, row.workspace_id, row.record_id, row.actor_user_id, row.reason, row.at_utc_ms],
        );
      },
      retractionsOf: async (recordIds) => {
        if (recordIds.length === 0) return [];
        return (await many(`SELECT * FROM ${P.retractions} WHERE record_id = ANY($1::text[])`, [[...recordIds]])).map((row) => ({
          retraction_id: String(row.retraction_id),
          workspace_id: String(row.workspace_id),
          record_id: String(row.record_id),
          actor_user_id: String(row.actor_user_id),
          reason: String(row.reason),
          at_utc_ms: Number(row.at_utc_ms),
        }));
      },
      insertRelation: async (row) => {
        await client.query(
          `INSERT INTO ${P.relations} (relation_id, workspace_id, kind, from_kind, from_id, to_kind, to_id, actor_user_id, author_source, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [row.relation_id, row.workspace_id, row.kind, row.from_kind, row.from_id, row.to_kind, row.to_id, row.actor_user_id, row.author_source,
            row.created_at_utc_ms],
        );
      },
      relationsFrom: async (workspaceId, fromIds) => {
        if (fromIds.length === 0) return [];
        return (await many(
          `SELECT * FROM ${P.relations} WHERE workspace_id = $1 AND from_id = ANY($2::text[]) ORDER BY created_at_utc_ms ASC, relation_id ASC LIMIT 256`,
          [workspaceId, [...fromIds]],
        )).map(relationFromDb);
      },
      recordsOfRuns: async (workspaceId, kind, runIds, limit) => {
        if (runIds.length === 0) return [];
        return (await many(
          `SELECT r.* FROM ${P.records} r
            WHERE r.workspace_id = $1 AND r.kind = $2
              AND (r.run_id = ANY($3::text[])
                   OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.body->'refs') AS x(item) WHERE x.item->'ref'->>'run_id' = ANY($3::text[])))
            ORDER BY r.created_at_utc_ms DESC, r.record_id DESC LIMIT $4`,
          [workspaceId, kind, [...runIds], limit],
        )).map(recordFromDb);
      },
      exposuresOfRuns: async (workspaceId, ownerUserId, runIds, limit) => {
        if (runIds.length === 0) return [];
        return (await many(
          `SELECT e.* FROM ${P.exposures} e
             JOIN ${P.sessions} s ON s.session_id = e.session_id
            WHERE e.workspace_id = $1 AND s.owner_user_id = $2 AND e.ref->>'run_id' = ANY($3::text[])
            ORDER BY e.delivered_at_utc_ms DESC, e.exposure_id DESC LIMIT $4`,
          [workspaceId, ownerUserId, [...runIds], limit],
        )).map(exposureFromDb);
      },

      // S9-F12 (BR-32, F5-28): JSON numbers compare as their text form, so no cast can fail on a stored payload.
      persistedReceiptCards: async (sessionId, readAtUtcMs) => {
        if (readAtUtcMs.length === 0) return [];
        return (await many(
          `SELECT payload->'card' AS card FROM ${P.events}
            WHERE session_id = $1 AND type = 'tool.call.completed'
              AND payload->'card'->>'kind' IN ('READ_RECEIPT', 'EVIDENCE')
              AND payload->'card'->>'read_at_utc_ms' = ANY($2::text[])
            ORDER BY sequence ASC LIMIT 64`,
          [sessionId, readAtUtcMs.map((value) => String(value))],
        )).map((row) => json<Record<string, unknown>>(row.card));
      },

      // S10-B2 (DX-295, BR-84, migration 158): acceptances, core entries, core revisions (append-only; the unique keys separate racers).
      insertAcceptance: async (row) => {
        await client.query(
          `INSERT INTO ${P.acceptances} (acceptance_id, workspace_id, record_id, actor_user_id, at_utc_ms) VALUES ($1, $2, $3, $4, $5)`,
          [row.acceptance_id, row.workspace_id, row.record_id, row.actor_user_id, row.at_utc_ms],
        );
      },
      acceptancesOf: async (recordIds) => {
        if (recordIds.length === 0) return [];
        return (await many(`SELECT * FROM ${P.acceptances} WHERE record_id = ANY($1::text[])`, [[...recordIds]])).map((row) => ({
          acceptance_id: String(row.acceptance_id),
          workspace_id: String(row.workspace_id),
          record_id: String(row.record_id),
          actor_user_id: String(row.actor_user_id),
          at_utc_ms: Number(row.at_utc_ms),
        }));
      },
      insertCoreEntry: async (row) => {
        await client.query(
          `INSERT INTO ${P.coreEntries} (entry_id, workspace_id, alpha_id, kind, text, refs, author_user_id, author_source, session_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
          [row.entry_id, row.workspace_id, row.alpha_id, row.kind, row.text, JSON.stringify(row.refs), row.author_user_id, row.author_source, row.session_id,
            row.created_at_utc_ms],
        );
      },
      coreEntriesByIds: async (workspaceId, alphaId, ids) => {
        if (ids.length === 0) return [];
        return (await many(`SELECT * FROM ${P.coreEntries} WHERE workspace_id = $1 AND alpha_id = $2 AND entry_id = ANY($3::text[])`,
          [workspaceId, alphaId, [...ids]])).map(coreEntryFromDb);
      },
      listCoreEntries: async (workspaceId, alphaId, limit) => (await many(
        `SELECT * FROM ${P.coreEntries} WHERE workspace_id = $1 AND alpha_id = $2 ORDER BY created_at_utc_ms DESC, entry_id DESC LIMIT $3`,
        [workspaceId, alphaId, limit],
      )).map(coreEntryFromDb),
      currentCoreRevision: async (workspaceId, alphaId) => {
        const [row] = await many(`SELECT * FROM ${P.coreRevisions} WHERE workspace_id = $1 AND alpha_id = $2 ORDER BY revision_seq DESC LIMIT 1`,
          [workspaceId, alphaId]);
        return row ? coreRevisionFromDb(row) : null;
      },
      insertCoreRevision: async (row) => {
        await client.query(
          `INSERT INTO ${P.coreRevisions} (core_revision_id, workspace_id, alpha_id, revision_seq, core_idea_entry_id, invariant_entry_ids, actor_user_id, at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
          [row.core_revision_id, row.workspace_id, row.alpha_id, row.revision_seq, row.core_idea_entry_id, JSON.stringify(row.invariant_entry_ids),
            row.actor_user_id, row.at_utc_ms],
        );
      },
    };
  }
}
