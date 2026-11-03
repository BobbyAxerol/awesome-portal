/**
 * S4-B1 PostgreSQL implementation of `AiNativeDraftsStore` over migration 149
 * (`ai_native.drafts`, `draft_revisions`, `proposals`, `proposal_states`) and
 * the shared `command_receipts` / `audit_log` of migration 145.
 *
 * Every unit of work is one short transaction on the shared Control API pool,
 * admitted through its own `BoundedResearchReadAdmission`, run as the
 * least-privilege `portal_research_runtime` role (SELECT + INSERT only on the
 * new tables) with statement / lock / idle budgets, and it re-checks workspace
 * membership before the work runs (neutral `DRAFT_NOT_READABLE`). A head move
 * takes `pg_advisory_xact_lock` on the draft first; `UNIQUE(draft_id, seq)`
 * and the parent-is-previous-head trigger still refuse a concurrent insert,
 * surfaced as `AiNativeDraftsConcurrentWrite`.
 *
 * What this repository never does: update or delete any row (the append-only
 * triggers would refuse), lock a row it may not update (no `FOR UPDATE`;
 * the advisory lock needs no table privilege), read `research.*`, take a
 * relation or column name from a caller, or put database text into a public
 * error. Source bytes travel as `bytea` and come back as the same UTF-8 text.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import type { AiNativeDraftOrigin, AiNativePlotBinding, AiNativeProposalEdit, AiNativeProposalSummary } from "./drafts.contract";
import {
  AiNativeDraftsConcurrentWrite,
  type AiNativeDraftsStore,
  type AiNativeDraftsTx,
  type DraftRow,
  type ProposalRow,
  type ProposalStateRow,
  type RevisionHeaderRow,
  type RevisionRow,
  /* S11-B1 */ type RevisionContractSummary,
} from "./drafts.store";
// S11-E1 (C3 leftover): the db_write_rate counter.
import { countWriteStatements, recordCommittedWrites } from "../metrics/db-writes";

export const AI_NATIVE_DRAFTS_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 3_000,
});

const T = {
  drafts: "ai_native.drafts",
  revisions: "ai_native.draft_revisions",
  proposals: "ai_native.proposals",
  states: "ai_native.proposal_states",
  sessions: "ai_native.sessions",
  receipts: "ai_native.command_receipts",
  audit: "ai_native.audit_log",
  /* S7-B1 (DX-211, migration 147 / 153): read the cited records, write the child's stated relations. */
  records: "ai_native.profile_records",
  retractions: "ai_native.record_retractions",
  relations: "ai_native.research_relations",
} as const;

const HEADER_COLUMNS = `revision_id, draft_id, workspace_id, seq, kind, source_digest, byte_length, line_count, plot_binding, binding_digest,
  parent_revision_id, proposal_id, restored_from_revision_id, author, author_user_id, author_note, created_at_utc_ms,
  contract_summary`; // S11-B1 (BR-59, migration 159)

function pgCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
}

function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

function draftFromDb(row: Record<string, unknown>): DraftRow {
  return {
    draft_id: String(row.draft_id),
    workspace_id: String(row.workspace_id),
    owner_user_id: String(row.owner_user_id),
    alpha_id: text(row.alpha_id),
    origin: json<AiNativeDraftOrigin>(row.origin),
    session_id: text(row.session_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function headerFromDb(row: Record<string, unknown>): RevisionHeaderRow {
  return {
    revision_id: String(row.revision_id),
    draft_id: String(row.draft_id),
    workspace_id: String(row.workspace_id),
    seq: Number(row.seq),
    kind: row.kind as RevisionHeaderRow["kind"],
    source_digest: String(row.source_digest),
    byte_length: Number(row.byte_length),
    line_count: Number(row.line_count),
    plot_binding: json<AiNativePlotBinding>(row.plot_binding),
    binding_digest: String(row.binding_digest),
    parent_revision_id: text(row.parent_revision_id),
    proposal_id: text(row.proposal_id),
    restored_from_revision_id: text(row.restored_from_revision_id),
    author: row.author === "AGENT_PROPOSAL" ? "AGENT_PROPOSAL" : "USER",
    author_user_id: String(row.author_user_id),
    author_note: text(row.author_note),
    created_at_utc_ms: Number(row.created_at_utc_ms),
    // S11-B1 (BR-59): NULL on rows stored before migration 159.
    contract_summary: row.contract_summary === null || row.contract_summary === undefined ? null : json<RevisionContractSummary>(row.contract_summary),
  };
}

function revisionFromDb(row: Record<string, unknown>): RevisionRow {
  const bytes = row.source_bytes as Buffer;
  return { ...headerFromDb(row), source_text: Buffer.isBuffer(bytes) ? bytes.toString("utf8") : "" };
}

function proposalFromDb(row: Record<string, unknown>): ProposalRow {
  const bytes = row.candidate_bytes as Buffer;
  return {
    proposal_id: String(row.proposal_id),
    draft_id: String(row.draft_id),
    workspace_id: String(row.workspace_id),
    base_revision_id: String(row.base_revision_id),
    base_digest: String(row.base_digest),
    edits: json<AiNativeProposalEdit[]>(row.edits),
    candidate_text: Buffer.isBuffer(bytes) ? bytes.toString("utf8") : "",
    candidate_digest: String(row.candidate_digest),
    payload_digest: String(row.payload_digest),
    plot_binding_patch: row.plot_binding_patch === null ? null : json<AiNativePlotBinding>(row.plot_binding_patch),
    summary: json<AiNativeProposalSummary>(row.summary),
    supersedes_proposal_id: text(row.supersedes_proposal_id),
    created_by_kind: row.created_by_kind === "USER" ? "USER" : "AGENT",
    session_id: text(row.session_id),
    task_id: text(row.task_id),
    turn_id: text(row.turn_id),
    actor_user_id: String(row.actor_user_id),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

function stateFromDb(row: Record<string, unknown>): ProposalStateRow {
  return {
    proposal_id: String(row.proposal_id),
    seq: Number(row.seq),
    state: row.state as ProposalStateRow["state"],
    resulting_revision_id: text(row.resulting_revision_id),
    reason: text(row.reason),
    actor: String(row.actor),
    at_utc_ms: Number(row.at_utc_ms),
  };
}

@Injectable()
export class AiNativeDraftsRepository implements AiNativeDraftsStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeError>({
    maximumActive: AI_NATIVE_DRAFTS_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_DRAFTS_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_DRAFTS_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native draft storage is saturated; retry shortly."),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeDraftsTx) => Promise<T>): Promise<T> {
    if (!scope.actorUserId?.trim()) return Promise.reject(new AiNativeError("DRAFT_NOT_READABLE", "AI Native resource was not found.", 404));
    return this.run(mode, async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("DRAFT_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return work(tx);
    });
  }

  private async run<T>(mode: "read" | "write", work: (tx: AiNativeDraftsTx) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_DRAFTS_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_DRAFTS_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_DRAFTS_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_DRAFTS_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const counted = countWriteStatements(client); // S11-E1 (C3 leftover): committed write statements of this unit (db_write_rate)
      const result = await work(this.tx(counted.client));
      await client.query("COMMIT");
      recordCommittedWrites("drafts", counted.writes());
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const code = pgCode(error);
      // 23505: a unique key (seq, state, terminal state, receipt key) or the parent-is-previous-head guard (raised as 23505).
      const typed = code === "23505"
        ? new AiNativeDraftsConcurrentWrite()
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

  private tx(client: PoolClient): AiNativeDraftsTx {
    const many = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Record<string, unknown>[];

    return {
      isMember: async (workspaceId, userId) =>
        (await client.query("SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId])).rowCount === 1,
      sessionFacts: async (sessionId) => {
        const [row] = await many(`SELECT session_id, workspace_id, owner_user_id FROM ${T.sessions} WHERE session_id = $1`, [sessionId]);
        return row ? { session_id: String(row.session_id), workspace_id: String(row.workspace_id), owner_user_id: String(row.owner_user_id) } : null;
      },
      lockDraft: async (draftId) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 149))", [`ai_native.draft:${draftId}`]);
      },

      // BR-56: READ COMMITTED, so this statement (taken after the lock) sees a registration committed under the same lock.
      registeredHead: async (workspaceId, draftId, sourceDigest) => {
        const [row] = await many(`SELECT registration_id, alpha_version_id FROM ai_native.registrations
          WHERE workspace_id = $1 AND source_digest = $2 AND draft_id = $3 ORDER BY created_at_utc_ms ASC LIMIT 1`, [workspaceId, sourceDigest, draftId]);
        return row ? { registration_id: String(row.registration_id), alpha_version_id: String(row.alpha_version_id) } : null;
      },

      insertDraft: async (row) => {
        await client.query(
          `INSERT INTO ${T.drafts} (draft_id, workspace_id, owner_user_id, alpha_id, origin_kind, origin, session_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
          [row.draft_id, row.workspace_id, row.owner_user_id, row.alpha_id, row.origin.kind, JSON.stringify(row.origin), row.session_id, row.created_at_utc_ms],
        );
      },
      getDraft: async (draftId) => {
        const [row] = await many(`SELECT * FROM ${T.drafts} WHERE draft_id = $1`, [draftId]);
        return row ? draftFromDb(row) : null;
      },
      listDrafts: async (workspaceId, filter, before, limit) => {
        const params: unknown[] = [workspaceId, limit];
        const clauses: string[] = [];
        if (filter.sessionId !== undefined) {
          params.push(filter.sessionId);
          clauses.push(` AND session_id = $${params.length}`);
        }
        if (filter.alphaId !== undefined) {
          params.push(filter.alphaId);
          clauses.push(` AND alpha_id = $${params.length}`);
        }
        if (before) {
          params.push(before.createdAtUtcMs, before.id);
          clauses.push(` AND (created_at_utc_ms < $${params.length - 1} OR (created_at_utc_ms = $${params.length - 1} AND draft_id < $${params.length}))`);
        }
        return (await many(`SELECT * FROM ${T.drafts} WHERE workspace_id = $1${clauses.join("")}
          ORDER BY created_at_utc_ms DESC, draft_id DESC LIMIT $2`, params)).map(draftFromDb);
      },
      latestDraftOfSession: async (workspaceId, sessionId) => {
        const [row] = await many(`SELECT * FROM ${T.drafts} WHERE workspace_id = $1 AND session_id = $2
          ORDER BY created_at_utc_ms DESC, draft_id DESC LIMIT 1`, [workspaceId, sessionId]);
        return row ? draftFromDb(row) : null;
      },
      // A3 §9.3 (Resume summary): one statement each for a list page's sessions.
      getDrafts: async (draftIds) => {
        if (draftIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.drafts} WHERE draft_id = ANY($1::text[])`, [[...draftIds]])).map(draftFromDb);
      },
      latestDraftsOfSessions: async (workspaceId, sessionIds) => {
        if (sessionIds.length === 0) return [];
        return (await many(`SELECT DISTINCT ON (session_id) * FROM ${T.drafts} WHERE workspace_id = $1 AND session_id = ANY($2::text[])
          ORDER BY session_id, created_at_utc_ms DESC, draft_id DESC`, [workspaceId, [...sessionIds]])).map(draftFromDb);
      },

      insertRevision: async (row) => {
        await client.query(
          `INSERT INTO ${T.revisions} (revision_id, draft_id, workspace_id, seq, kind, source_bytes, source_digest, byte_length, line_count,
             plot_binding, binding_digest, parent_revision_id, proposal_id, restored_from_revision_id, author, author_user_id, author_note, created_at_utc_ms,
             contract_summary)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb)`,
          [row.revision_id, row.draft_id, row.workspace_id, row.seq, row.kind, Buffer.from(row.source_text, "utf8"), row.source_digest, row.byte_length,
            row.line_count, JSON.stringify(row.plot_binding), row.binding_digest, row.parent_revision_id, row.proposal_id, row.restored_from_revision_id,
            row.author, row.author_user_id, row.author_note, row.created_at_utc_ms,
            row.contract_summary ? JSON.stringify(row.contract_summary) : null], // S11-B1 (BR-59)
        );
      },
      getRevision: async (revisionId) => {
        const [row] = await many(`SELECT ${HEADER_COLUMNS}, source_bytes FROM ${T.revisions} WHERE revision_id = $1`, [revisionId]);
        return row ? revisionFromDb(row) : null;
      },
      headRevision: async (draftId) => {
        const [row] = await many(`SELECT ${HEADER_COLUMNS} FROM ${T.revisions} WHERE draft_id = $1 ORDER BY seq DESC LIMIT 1`, [draftId]);
        return row ? headerFromDb(row) : null;
      },
      headRevisions: async (draftIds) => {
        if (draftIds.length === 0) return [];
        return (await many(`SELECT DISTINCT ON (draft_id) ${HEADER_COLUMNS} FROM ${T.revisions}
          WHERE draft_id = ANY($1::text[]) ORDER BY draft_id, seq DESC`, [[...draftIds]])).map(headerFromDb);
      },
      listRevisions: async (draftId, beforeSeq, limit) => {
        const params: unknown[] = [draftId, limit];
        let boundary = "";
        if (beforeSeq !== null) {
          params.push(beforeSeq);
          boundary = " AND seq < $3";
        }
        return (await many(`SELECT ${HEADER_COLUMNS} FROM ${T.revisions} WHERE draft_id = $1${boundary} ORDER BY seq DESC LIMIT $2`, params)).map(headerFromDb);
      },
      revisionByDigest: async (workspaceId, sourceDigest) => {
        const [row] = await many(`SELECT ${HEADER_COLUMNS}, source_bytes FROM ${T.revisions} WHERE workspace_id = $1 AND source_digest = $2
          ORDER BY created_at_utc_ms ASC, revision_id ASC LIMIT 1`, [workspaceId, sourceDigest]);
        return row ? revisionFromDb(row) : null;
      },

      insertProposal: async (row) => {
        await client.query(
          `INSERT INTO ${T.proposals} (proposal_id, draft_id, workspace_id, base_revision_id, base_digest, edits, candidate_bytes, candidate_digest,
             payload_digest, plot_binding_patch, summary, supersedes_proposal_id, created_by_kind, session_id, task_id, turn_id, actor_user_id, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14, $15, $16, $17, $18)`,
          [row.proposal_id, row.draft_id, row.workspace_id, row.base_revision_id, row.base_digest, JSON.stringify(row.edits), Buffer.from(row.candidate_text, "utf8"),
            row.candidate_digest, row.payload_digest, row.plot_binding_patch === null ? null : JSON.stringify(row.plot_binding_patch), JSON.stringify(row.summary),
            row.supersedes_proposal_id, row.created_by_kind, row.session_id, row.task_id, row.turn_id, row.actor_user_id, row.created_at_utc_ms],
        );
      },
      getProposal: async (proposalId) => {
        const [row] = await many(`SELECT * FROM ${T.proposals} WHERE proposal_id = $1`, [proposalId]);
        return row ? proposalFromDb(row) : null;
      },
      listProposals: async (draftId, before, limit) => {
        const params: unknown[] = [draftId, limit];
        let boundary = "";
        if (before) {
          params.push(before.createdAtUtcMs, before.id);
          boundary = " AND (created_at_utc_ms < $3 OR (created_at_utc_ms = $3 AND proposal_id < $4))";
        }
        return (await many(`SELECT * FROM ${T.proposals} WHERE draft_id = $1${boundary} ORDER BY created_at_utc_ms DESC, proposal_id DESC LIMIT $2`, params))
          .map(proposalFromDb);
      },
      proposalsByPayload: async (draftId, payloadDigest) =>
        (await many(`SELECT * FROM ${T.proposals} WHERE draft_id = $1 AND payload_digest = $2 ORDER BY created_at_utc_ms DESC, proposal_id DESC LIMIT 8`,
          [draftId, payloadDigest])).map(proposalFromDb),
      proposalStates: async (proposalIds) => {
        if (proposalIds.length === 0) return [];
        return (await many(`SELECT * FROM ${T.states} WHERE proposal_id = ANY($1::text[]) ORDER BY proposal_id, seq`, [[...proposalIds]])).map(stateFromDb);
      },
      insertProposalState: async (row) => {
        await client.query(
          `INSERT INTO ${T.states} (proposal_id, seq, state, resulting_revision_id, reason, actor, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [row.proposal_id, row.seq, row.state, row.resulting_revision_id, row.reason, row.actor, row.at_utc_ms],
        );
      },

      findCommandReceipt: async (workspaceId, key) => {
        const [row] = await many(`SELECT * FROM ${T.receipts} WHERE workspace_id = $1 AND idempotency_key = $2`, [workspaceId, key]);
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
      // S7-B1 (DX-211)
      researchContextRecords: async (workspaceId, recordIds) => {
        if (recordIds.length === 0) return [];
        const result = await client.query(
          `SELECT r.record_id, r.kind, r.alpha_id, (x.record_id IS NOT NULL) AS retracted
             FROM ${T.records} r LEFT JOIN ${T.retractions} x ON x.record_id = r.record_id
            WHERE r.workspace_id = $1 AND r.record_id = ANY($2::text[])`,
          [workspaceId, [...recordIds]],
        );
        return (result.rows as Record<string, unknown>[]).map((row) => ({
          record_id: String(row.record_id),
          kind: String(row.kind) as "OBSERVATION" | "ASSESSMENT" | "DECISION",
          alpha_id: String(row.alpha_id),
          retracted: row.retracted === true,
        }));
      },
      insertResearchRelation: async (row) => {
        await client.query(
          `INSERT INTO ${T.relations} (relation_id, workspace_id, kind, from_kind, from_id, to_kind, to_id, actor_user_id, author_source, created_at_utc_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [row.relation_id, row.workspace_id, row.kind, row.from_kind, row.from_id, row.to_kind, row.to_id, row.actor_user_id, row.author_source, row.created_at_utc_ms],
        );
      },
    };
  }
}
