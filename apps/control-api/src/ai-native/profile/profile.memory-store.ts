/**
 * In-memory `AiNativeProfileStore` for profile service / controller tests.
 *
 * It is never registered in the Nest module and never used by a route. Units
 * of work are serialized and roll back on a throw (the state is cloned at the
 * start), like one PostgreSQL transaction. It keeps the migration 147 rules a
 * test can observe: records, decision states and revisions are append-only,
 * `(decision_id, state)` and `(workspace_id, alpha_id, revision_seq)` are
 * unique (a duplicate raises the same `AiNativeProfileConcurrentWrite` as the
 * PostgreSQL unique violation), and command receipts are unique per
 * `(workspace_id, idempotency_key)`. It never deletes.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeContextRef } from "../session.contract";
import type { AuditRow, ExposureRow } from "../session.store";
import {
  AiNativeProfileConcurrentWrite,
  type AiNativeProfileStore,
  type AiNativeProfileTx,
  type DecisionStateRow,
  type ProfileCommandReceiptRow,
  type RecordRetractionRow,
  type CoreEntryRow,
  type CoreRevisionRow,
  type RecordAcceptanceRow,
  type ResearchRelationRow,
  type ProfileRecordRow,
  type ProfileRevisionRow,
  type ProfileSessionFacts,
} from "./profile.repository";

interface ProfileMemoryState {
  members: string[];
  sessions: Record<string, ProfileSessionFacts>;
  records: ProfileRecordRow[];
  states: DecisionStateRow[];
  revisions: ProfileRevisionRow[];
  exposures: ExposureRow[];
  receipts: ProfileCommandReceiptRow[];
  audit: AuditRow[];
  /* S7-B1 (migration 153): one retraction per record; relations unique per (workspace, kind, from, to). */
  retractions?: RecordRetractionRow[];
  relations?: ResearchRelationRow[];
  /** Test seed of migration 153's relation target guard: draft ids per workspace (`workspace\u0000draft`). */
  drafts?: string[];
  /* S9-F12 (BR-32): the cards of persisted `tool.call.completed` events per session, in append order. */
  cards?: Array<{ session_id: string; card: Record<string, unknown> }>;
  /* S10-B2 (migration 158): one acceptance per record; core entries; core revisions unique per (workspace, alpha, revision_seq). */
  acceptances?: RecordAcceptanceRow[];
  coreEntries?: CoreEntryRow[];
  coreRevisions?: CoreRevisionRow[];
}

const clone = <T>(value: T): T => structuredClone(value);

export class AiNativeProfileMemoryStore implements AiNativeProfileStore {
  state: ProfileMemoryState = { members: [], sessions: {}, records: [], states: [], revisions: [], exposures: [], receipts: [], audit: [] };
  private queue: Promise<unknown> = Promise.resolve();

  addMember(workspaceId: string, userId: string): void {
    this.state.members.push(`${workspaceId}\u0000${userId}`);
  }

  removeMember(workspaceId: string, userId: string): void {
    this.state.members = this.state.members.filter((key) => key !== `${workspaceId}\u0000${userId}`);
  }

  addSession(facts: { session_id: string; workspace_id: string; owner_user_id: string; pinned_refs?: AiNativeContextRef[] }): void {
    this.state.sessions[facts.session_id] = { ...facts, pinned_refs: facts.pinned_refs ?? [] };
  }

  addExposure(row: ExposureRow): void {
    this.state.exposures.push(clone(row));
  }

  /** S9-F12 (BR-32): seed the card of a persisted `tool.call.completed` event of a session. */
  addSessionCard(sessionId: string, card: Record<string, unknown>): void {
    (this.state.cards ??= []).push({ session_id: sessionId, card: clone(card) });
  }

  /** S7-B1: seed a draft for migration 153's relation target guard. */
  addDraft(workspaceId: string, draftId: string): void {
    (this.state.drafts ??= []).push(`${workspaceId}\u0000${draftId}`);
  }

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, _mode: "read" | "write", work: (tx: AiNativeProfileTx) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const saved = clone(this.state);
      try {
        const tx = this.tx();
        if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) {
          throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
        }
        return await work(tx);
      } catch (error) {
        this.state = saved;
        throw error;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private tx(): AiNativeProfileTx {
    const s = () => this.state;
    const newestRecords = (rows: ProfileRecordRow[]) =>
      [...rows].sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (right.record_id > left.record_id ? 1 : -1));
    const runIdsOfAlpha = (workspaceId: string, alphaId: string): Set<string> => {
      const ids = new Set<string>();
      for (const record of s().records.filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId)) {
        if (record.run_id !== null) ids.add(record.run_id);
        for (const ref of (record.body.refs as Array<{ ref?: { run_id?: string } }> | undefined) ?? []) {
          if (typeof ref.ref?.run_id === "string") ids.add(ref.ref.run_id);
        }
      }
      return ids;
    };

    return {
      isMember: async (workspaceId, userId) => s().members.includes(`${workspaceId}\u0000${userId}`),
      sessionFacts: async (sessionId) => clone(s().sessions[sessionId] ?? null),

      insertRecord: async (row) => {
        if (s().records.some((item) => item.record_id === row.record_id)) throw new AiNativeProfileConcurrentWrite();
        s().records.push(clone(row));
      },
      getRecord: async (recordId) => clone(s().records.find((row) => row.record_id === recordId) ?? null),
      recordsByIds: async (workspaceId, alphaId, kind, ids) =>
        clone(s().records.filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId && row.kind === kind && ids.includes(row.record_id))),
      listRecords: async (workspaceId, alphaId, kind, before, limit) =>
        clone(newestRecords(s().records.filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId && row.kind === kind))
          .filter((row) => !before || row.created_at_utc_ms < before.createdAtUtcMs
            || (row.created_at_utc_ms === before.createdAtUtcMs && row.record_id < before.recordId))
          .slice(0, limit)),

      decisionStates: async (decisionIds) =>
        clone(s().states.filter((row) => decisionIds.includes(row.decision_id)).sort((left, right) => left.at_utc_ms - right.at_utc_ms)),
      insertDecisionState: async (row) => {
        if (s().states.some((item) => item.decision_id === row.decision_id && item.state === row.state)) throw new AiNativeProfileConcurrentWrite();
        // S7-B1 (migration 153 `ai_native_decision_states_outcome_idx`): ACCEPTED and REJECTED exclude each other.
        const outcome = (state: string) => state === "ACCEPTED" || state === "REJECTED";
        if (outcome(row.state) && s().states.some((item) => item.decision_id === row.decision_id && outcome(item.state))) throw new AiNativeProfileConcurrentWrite();
        s().states.push(clone(row));
      },

      currentRevision: async (workspaceId, alphaId) =>
        clone([...s().revisions].filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId)
          .sort((left, right) => right.revision_seq - left.revision_seq)[0] ?? null),
      getRevision: async (workspaceId, alphaId, revisionId) =>
        clone(s().revisions.find((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId && row.profile_revision === revisionId) ?? null),
      revisionsAfter: async (workspaceId, alphaId, afterSeq, limit) =>
        clone(s().revisions.filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId && row.revision_seq > afterSeq)
          .sort((left, right) => right.revision_seq - left.revision_seq)
          .slice(0, limit)),
      insertRevision: async (row) => {
        if (s().revisions.some((item) => item.profile_revision === row.profile_revision
          || (item.workspace_id === row.workspace_id && item.alpha_id === row.alpha_id && item.revision_seq === row.revision_seq))) {
          throw new AiNativeProfileConcurrentWrite();
        }
        s().revisions.push(clone(row));
      },

      listAlphaExposures: async (workspaceId, alphaId, ownerUserId, before, limit) => {
        const runs = runIdsOfAlpha(workspaceId, alphaId);
        return clone(s().exposures
          .filter((row) => row.workspace_id === workspaceId && s().sessions[row.session_id]?.owner_user_id === ownerUserId)
          .filter((row) => row.ref.alpha_id === alphaId || (row.ref.run_id !== undefined && runs.has(row.ref.run_id)))
          .filter((row) => !before || row.delivered_at_utc_ms < before.deliveredAtUtcMs
            || (row.delivered_at_utc_ms === before.deliveredAtUtcMs && row.exposure_id < before.exposureId))
          .sort((left, right) => right.delivered_at_utc_ms - left.delivered_at_utc_ms || (right.exposure_id > left.exposure_id ? 1 : -1))
          .slice(0, limit));
      },

      findCommandReceipt: async (workspaceId, key) =>
        clone(s().receipts.find((row) => row.workspace_id === workspaceId && row.idempotency_key === key) ?? null),
      insertCommandReceipt: async (row) => {
        if (s().receipts.some((item) => item.workspace_id === row.workspace_id && item.idempotency_key === row.idempotency_key)) {
          throw new AiNativeProfileConcurrentWrite();
        }
        s().receipts.push(clone(row));
      },
      insertAudit: async (row) => { s().audit.push(clone(row)); },

      // S7-B1 (migration 153 rules a test can observe: UNIQUE(record_id), UNIQUE(workspace, kind, from, to), target guards → 23514-like refusal).
      insertRetraction: async (row) => {
        const rows = (s().retractions ??= []);
        if (rows.some((item) => item.record_id === row.record_id || item.retraction_id === row.retraction_id)) throw new AiNativeProfileConcurrentWrite();
        if (!s().records.some((item) => item.record_id === row.record_id && item.workspace_id === row.workspace_id)) {
          throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
        }
        rows.push(clone(row));
      },
      retractionsOf: async (recordIds) => clone((s().retractions ?? []).filter((row) => recordIds.includes(row.record_id))),
      insertRelation: async (row) => {
        const rows = (s().relations ??= []);
        if (rows.some((item) => item.relation_id === row.relation_id
          || (item.workspace_id === row.workspace_id && item.kind === row.kind && item.from_id === row.from_id && item.to_id === row.to_id))) {
          throw new AiNativeProfileConcurrentWrite();
        }
        const target = s().records.find((item) => item.record_id === row.to_id && item.workspace_id === row.workspace_id && item.kind === row.to_kind);
        const origin = row.from_kind === "DRAFT"
          ? (s().drafts ?? []).includes(`${row.workspace_id}\u0000${row.from_id}`)
          : s().records.some((item) => item.record_id === row.from_id && item.workspace_id === row.workspace_id && item.kind === row.from_kind);
        if (!target || !origin) throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
        rows.push(clone(row));
      },
      relationsFrom: async (workspaceId, fromIds) =>
        clone((s().relations ?? []).filter((row) => row.workspace_id === workspaceId && fromIds.includes(row.from_id))),
      recordsOfRuns: async (workspaceId, kind, runIds, limit) =>
        clone(newestRecords(s().records.filter((row) => row.workspace_id === workspaceId && row.kind === kind
          && ((row.run_id !== null && runIds.includes(row.run_id))
            || ((row.body.refs as Array<{ ref?: { run_id?: string } }> | undefined) ?? []).some((ref) => typeof ref.ref?.run_id === "string" && runIds.includes(ref.ref.run_id)))))
          .slice(0, limit)),
      exposuresOfRuns: async (workspaceId, ownerUserId, runIds, limit) =>
        clone(s().exposures
          .filter((row) => row.workspace_id === workspaceId && s().sessions[row.session_id]?.owner_user_id === ownerUserId)
          .filter((row) => row.ref.run_id !== undefined && runIds.includes(row.ref.run_id))
          .sort((left, right) => right.delivered_at_utc_ms - left.delivered_at_utc_ms || (right.exposure_id > left.exposure_id ? 1 : -1))
          .slice(0, limit)),
      // S9-F12 (BR-32, F5-28): the same filter as the PostgreSQL statement.
      persistedReceiptCards: async (sessionId, readAtUtcMs) =>
        clone((s().cards ?? [])
          .filter((item) => item.session_id === sessionId)
          .map((item) => item.card)
          .filter((card) => (card.kind === "READ_RECEIPT" || card.kind === "EVIDENCE") && readAtUtcMs.includes(card.read_at_utc_ms as number))
          .slice(0, 64)),

      // S10-B2 (migration 158 rules a test can observe: UNIQUE(record_id), the acceptance target guard, UNIQUE(workspace, alpha, revision_seq)).
      insertAcceptance: async (row) => {
        const rows = (s().acceptances ??= []);
        if (rows.some((item) => item.record_id === row.record_id || item.acceptance_id === row.acceptance_id)) throw new AiNativeProfileConcurrentWrite();
        const record = s().records.find((item) => item.record_id === row.record_id && item.workspace_id === row.workspace_id);
        if (!record || record.kind === "DECISION" || record.author_source !== "AGENT" || record.body.review_status !== "PROPOSED") {
          throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
        }
        rows.push(clone(row));
      },
      acceptancesOf: async (recordIds) => clone((s().acceptances ?? []).filter((row) => recordIds.includes(row.record_id))),
      insertCoreEntry: async (row) => {
        const rows = (s().coreEntries ??= []);
        if (rows.some((item) => item.entry_id === row.entry_id)) throw new AiNativeProfileConcurrentWrite();
        rows.push(clone(row));
      },
      coreEntriesByIds: async (workspaceId, alphaId, ids) =>
        clone((s().coreEntries ?? []).filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId && ids.includes(row.entry_id))),
      listCoreEntries: async (workspaceId, alphaId, limit) =>
        clone((s().coreEntries ?? []).filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId)
          .sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (right.entry_id > left.entry_id ? 1 : -1)).slice(0, limit)),
      currentCoreRevision: async (workspaceId, alphaId) =>
        clone((s().coreRevisions ?? []).filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId)
          .sort((left, right) => right.revision_seq - left.revision_seq)[0] ?? null),
      insertCoreRevision: async (row) => {
        const rows = (s().coreRevisions ??= []);
        if (rows.some((item) => item.core_revision_id === row.core_revision_id
          || (item.workspace_id === row.workspace_id && item.alpha_id === row.alpha_id && item.revision_seq === row.revision_seq))) {
          throw new AiNativeProfileConcurrentWrite();
        }
        const entries = s().coreEntries ?? [];
        const named = [...(row.core_idea_entry_id ? [{ id: row.core_idea_entry_id, kind: "CORE_IDEA" }] : []),
          ...row.invariant_entry_ids.map((id) => ({ id, kind: "INVARIANT" }))];
        if (!named.every((item) => entries.some((entry) => entry.entry_id === item.id && entry.kind === item.kind
          && entry.workspace_id === row.workspace_id && entry.alpha_id === row.alpha_id))) {
          throw AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
        }
        rows.push(clone(row));
      },
    };
  }
}
