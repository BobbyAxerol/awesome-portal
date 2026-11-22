/**
 * In-memory `AiNativeDraftsStore` for drafts service / controller / tool
 * tests. It is never registered in the Nest module and never used by a route.
 *
 * Units of work are serialized (the draft lock is therefore implicit) and
 * roll back on a throw (the state is cloned at the start), like one
 * PostgreSQL transaction. It keeps the migration 149 rules a test can
 * observe: drafts, revisions, proposals and proposal states are append-only;
 * `(draft_id, seq)` and `(proposal_id, state)` are unique and a revision's
 * parent is the previous head (a violation raises the same
 * `AiNativeDraftsConcurrentWrite` as the PostgreSQL unique key); command
 * receipts are unique per `(workspace_id, idempotency_key)`. It never deletes.
 * `interleave` lets a test run a unit's work between the lock and the insert
 * of another, to prove the unique key separates concurrent head moves.
 */

import { AiNativeError } from "../ai-native.error";
import type { AuditRow } from "../session.store";
import {
  AiNativeDraftsConcurrentWrite,
  type AiNativeDraftsStore,
  type AiNativeDraftsTx,
  type DraftRow,
  type DraftSessionFacts,
  type DraftsCommandReceiptRow,
  type ProposalRow,
  type ProposalStateRow,
  type RevisionHeaderRow,
  type RevisionRow,
} from "./drafts.store";
// S7-B1 (DX-211)
import type { DraftResearchContextRecord, DraftResearchRelationRow } from "./drafts.store";

interface DraftsMemoryState {
  members: string[];
  sessions: Record<string, DraftSessionFacts>;
  drafts: DraftRow[];
  revisions: RevisionRow[];
  proposals: ProposalRow[];
  states: ProposalStateRow[];
  receipts: DraftsCommandReceiptRow[];
  audit: AuditRow[];
  /** BR-56: registrations as `ai_native.registrations` would hold them (tests add them with `addRegistration`). */
  registrations: MemoryRegistrationRow[];
  /* S7-B1 (DX-211): profile records a research context may cite (tests add them) and the relations a create wrote. */
  researchRecords?: Array<DraftResearchContextRecord & { workspace_id: string }>;
  relations?: DraftResearchRelationRow[];
}

export interface MemoryRegistrationRow {
  registration_id: string;
  workspace_id: string;
  draft_id: string;
  source_digest: string;
  alpha_version_id: string;
}

const clone = <T>(value: T): T => structuredClone(value);

function header(row: RevisionRow): RevisionHeaderRow {
  const { source_text: _text, ...rest } = row;
  return clone(rest);
}

const newestFirst = <T extends { created_at_utc_ms: number }>(rows: T[], id: (row: T) => string) =>
  [...rows].sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (id(right) > id(left) ? 1 : id(right) < id(left) ? -1 : 0));

export class AiNativeDraftsMemoryStore implements AiNativeDraftsStore {
  state: DraftsMemoryState = { members: [], sessions: {}, drafts: [], revisions: [], proposals: [], states: [], receipts: [], audit: [], registrations: [] };
  private queue: Promise<unknown> = Promise.resolve();
  /** Test hook: when set, units of work are not serialized (to exercise the unique keys instead of the lock). */
  concurrent = false;

  addMember(workspaceId: string, userId: string): void {
    this.state.members.push(`${workspaceId}\u0000${userId}`);
  }

  removeMember(workspaceId: string, userId: string): void {
    this.state.members = this.state.members.filter((key) => key !== `${workspaceId}\u0000${userId}`);
  }

  /** Test hook (BR-56): a registration committed by S4-B2 under the draft lock. */
  addRegistration(row: MemoryRegistrationRow): void {
    this.state.registrations.push({ ...row });
  }

  addSession(facts: DraftSessionFacts): void {
    this.state.sessions[facts.session_id] = { ...facts };
  }

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, _mode: "read" | "write", work: (tx: AiNativeDraftsTx) => Promise<T>): Promise<T> {
    const unit = async () => {
      const saved = clone(this.state);
      try {
        const tx = this.tx();
        if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) {
          throw new AiNativeError("DRAFT_NOT_READABLE", "AI Native resource was not found.", 404);
        }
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

  private tx(): AiNativeDraftsTx {
    const s = () => this.state;
    return {
      isMember: async (workspaceId, userId) => s().members.includes(`${workspaceId}\u0000${userId}`),
      sessionFacts: async (sessionId) => clone(s().sessions[sessionId] ?? null),
      lockDraft: async () => undefined,
      registeredHead: async (workspaceId, draftId, sourceDigest) => {
        const row = s().registrations.find((item) => item.workspace_id === workspaceId && item.draft_id === draftId && item.source_digest === sourceDigest);
        return row ? { registration_id: row.registration_id, alpha_version_id: row.alpha_version_id } : null;
      },

      insertDraft: async (row) => {
        if (s().drafts.some((item) => item.draft_id === row.draft_id)) throw new AiNativeDraftsConcurrentWrite();
        s().drafts.push(clone(row));
      },
      getDraft: async (draftId) => clone(s().drafts.find((row) => row.draft_id === draftId) ?? null),
      listDrafts: async (workspaceId, filter, before, limit) =>
        clone(newestFirst(s().drafts.filter((row) => row.workspace_id === workspaceId
          && (filter.sessionId === undefined || row.session_id === filter.sessionId)
          && (filter.alphaId === undefined || row.alpha_id === filter.alphaId)), (row) => row.draft_id)
          .filter((row) => !before || row.created_at_utc_ms < before.createdAtUtcMs
            || (row.created_at_utc_ms === before.createdAtUtcMs && row.draft_id < before.id))
          .slice(0, limit)),
      latestDraftOfSession: async (workspaceId, sessionId) =>
        clone(newestFirst(s().drafts.filter((row) => row.workspace_id === workspaceId && row.session_id === sessionId), (row) => row.draft_id)[0] ?? null),
      getDrafts: async (draftIds) => clone(s().drafts.filter((row) => draftIds.includes(row.draft_id))), // A3 §9.3
      latestDraftsOfSessions: async (workspaceId, sessionIds) => // A3 §9.3
        clone(sessionIds.flatMap((sessionId) => newestFirst(s().drafts.filter((row) => row.workspace_id === workspaceId && row.session_id === sessionId), (row) => row.draft_id).slice(0, 1))),

      insertRevision: async (row) => {
        const own = s().revisions.filter((item) => item.draft_id === row.draft_id);
        if (s().revisions.some((item) => item.revision_id === row.revision_id) || own.some((item) => item.seq === row.seq)) {
          throw new AiNativeDraftsConcurrentWrite();
        }
        const previous = own.find((item) => item.seq === row.seq - 1);
        if (row.kind !== "CREATE" && (!previous || previous.revision_id !== row.parent_revision_id)) throw new AiNativeDraftsConcurrentWrite();
        s().revisions.push(clone(row));
      },
      getRevision: async (revisionId) => clone(s().revisions.find((row) => row.revision_id === revisionId) ?? null),
      headRevision: async (draftId) => {
        const own = s().revisions.filter((row) => row.draft_id === draftId).sort((left, right) => right.seq - left.seq);
        return own[0] ? header(own[0]) : null;
      },
      headRevisions: async (draftIds) => draftIds.flatMap((draftId) => {
        const own = s().revisions.filter((row) => row.draft_id === draftId).sort((left, right) => right.seq - left.seq);
        return own[0] ? [header(own[0])] : [];
      }),
      listRevisions: async (draftId, beforeSeq, limit) =>
        s().revisions.filter((row) => row.draft_id === draftId && (beforeSeq === null || row.seq < beforeSeq))
          .sort((left, right) => right.seq - left.seq).slice(0, limit).map(header),
      revisionByDigest: async (workspaceId, sourceDigest) =>
        clone([...s().revisions].filter((row) => row.workspace_id === workspaceId && row.source_digest === sourceDigest)
          .sort((left, right) => left.created_at_utc_ms - right.created_at_utc_ms)[0] ?? null),

      insertProposal: async (row) => {
        if (s().proposals.some((item) => item.proposal_id === row.proposal_id)) throw new AiNativeDraftsConcurrentWrite();
        s().proposals.push(clone(row));
      },
      getProposal: async (proposalId) => clone(s().proposals.find((row) => row.proposal_id === proposalId) ?? null),
      listProposals: async (draftId, before, limit) =>
        clone(newestFirst(s().proposals.filter((row) => row.draft_id === draftId), (row) => row.proposal_id)
          .filter((row) => !before || row.created_at_utc_ms < before.createdAtUtcMs
            || (row.created_at_utc_ms === before.createdAtUtcMs && row.proposal_id < before.id))
          .slice(0, limit)),
      proposalsByPayload: async (draftId, payloadDigest) =>
        clone(newestFirst(s().proposals.filter((row) => row.draft_id === draftId && row.payload_digest === payloadDigest), (row) => row.proposal_id)),
      proposalStates: async (proposalIds) =>
        clone(s().states.filter((row) => proposalIds.includes(row.proposal_id)).sort((left, right) => left.seq - right.seq)),
      insertProposalState: async (row) => {
        const own = s().states.filter((item) => item.proposal_id === row.proposal_id);
        const terminal = own.some((item) => item.state !== "PROPOSED");
        if (own.some((item) => item.seq === row.seq || item.state === row.state) || (row.state !== "PROPOSED" && terminal)) {
          throw new AiNativeDraftsConcurrentWrite();
        }
        s().states.push(clone(row));
      },

      findCommandReceipt: async (workspaceId, key) =>
        clone(s().receipts.find((row) => row.workspace_id === workspaceId && row.idempotency_key === key) ?? null),
      insertCommandReceipt: async (row) => {
        if (s().receipts.some((item) => item.workspace_id === row.workspace_id && item.idempotency_key === row.idempotency_key)) {
          throw new AiNativeDraftsConcurrentWrite();
        }
        s().receipts.push(clone(row));
      },
      insertAudit: async (row) => { s().audit.push(clone(row)); },
      // S7-B1 (DX-211)
      researchContextRecords: async (workspaceId, recordIds) =>
        clone((s().researchRecords ?? []).filter((row) => row.workspace_id === workspaceId && recordIds.includes(row.record_id))
          .map(({ workspace_id: _workspace, ...row }) => row)),
      insertResearchRelation: async (row) => {
        const relations = (s().relations ??= []);
        if (relations.some((item) => item.workspace_id === row.workspace_id && item.kind === row.kind && item.from_id === row.from_id && item.to_id === row.to_id)) {
          throw new AiNativeError("AI_NATIVE_SESSION_UNAVAILABLE", "AI Native is temporarily unavailable; retry shortly.", 503);
        }
        relations.push(clone(row));
      },
    };
  }
}
