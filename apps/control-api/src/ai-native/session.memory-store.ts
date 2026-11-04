/**
 * In-memory `AiNativeStore` for gateway / service tests and local reasoning.
 *
 * It is never registered in the Nest module and never used by a route. Units
 * of work are serialized and roll back on a throw (the state is cloned at the
 * start), so a test sees the same all-or-nothing behaviour as PostgreSQL. It
 * keeps the same append-only rule for events and usage receipts and the same
 * uniques as migration 145; it never deletes.
 */

import {
  ACTIVE_TASK_STATES,
  type AiNativeActorScope,
  type AiNativeStore,
  type AiNativeTx,
  type AttemptRow,
  type AuditRow,
  type CheckpointKind,
  type CheckpointRow,
  type CommandReceiptRow,
  type EventDraft,
  type EventRow,
  type InteractionRow,
  type OutboxRow,
  type SessionContextRow,
  type SessionListBoundary,
  type SessionListRow,
  type SessionRow,
  type SessionTallies,
  type SessionUsageRow,
  type TaskRow,
  type TurnRow,
  type UsageReceiptRow,
} from "./session.store";
import type { ExposureRow } from "./session.store";
// S8-D1 (DX-246, DX-248)
import { USAGE_V2_READ_LIMITS, type UsageAttemptRow, type UsageReceiptFactsRow, type UsageSessionReceiptRow } from "./session.store";
// S11-B4 (BR-85, BR-112; migration 161)
import type { BranchRow, EvaluationScopeRow } from "./session.store";
import type { BriefRevisionRow } from "./session.store"; // S11-F1 (migration 167)
import type { LoopSessionCounts, SteerNoteRow } from "./session.store"; // S12-P2A (migration 171)
import { AiNativeError } from "./ai-native.error";
import { newAiNativeId } from "./ids";
import { invalidationFor } from "./invalidation";

interface MemoryState {
  members: string[];
  sessions: Record<string, SessionRow>;
  contexts: SessionContextRow[];
  tasks: Record<string, TaskRow>;
  turns: Record<string, TurnRow>;
  attempts: Record<string, AttemptRow>;
  events: EventRow[];
  interactions: Record<string, InteractionRow>;
  checkpoints: CheckpointRow[];
  usage: UsageReceiptRow[];
  outbox: Record<string, OutboxRow>;
  audit: AuditRow[];
  receipts: CommandReceiptRow[];
  /** S2-B3 exposure ledger (append-only, DX-81). */
  exposures?: ExposureRow[];
  /** S8-D1 usage receipt facts (append-only, migration 156). */
  usage_facts?: UsageReceiptFactsRow[];
  /** S11-B4 research branches and evaluation scope revisions (append-only, migration 161). */
  branches?: BranchRow[];
  evaluation_scopes?: EvaluationScopeRow[];
  /* S12-P16 (F29): the MARKET binding cutoffs the context statements read (the bindings themselves live in the analysis store). */
  market_cutoffs?: Array<{ workspace_id: string; binding_ref: string; cutoff_utc_ms: number | null }>;
  /** S11-F1 session brief revisions (append-only, migration 167). */
  brief_revisions?: BriefRevisionRow[];
  /** S12-P2A STEER notes (migration 171: only the two delivery columns move, once). */
  steer_notes?: SteerNoteRow[];
}

function emptyState(): MemoryState {
  return {
    members: [],
    sessions: {},
    contexts: [],
    tasks: {},
    turns: {},
    attempts: {},
    events: [],
    interactions: {},
    checkpoints: [],
    usage: [],
    outbox: {},
    audit: [],
    receipts: [],
    exposures: [],
  };
}

const clone = <T>(value: T): T => structuredClone(value);

export class AiNativeMemoryStore implements AiNativeStore {
  state: MemoryState = emptyState();
  /** S8-D1 (DX-246): FEATURE_AI_NATIVE_USAGE_V2 for this store (default off: no facts row is written). */
  usageV2 = false;
  private queue: Promise<unknown> = Promise.resolve();

  addMember(workspaceId: string, userId: string): void {
    this.state.members.push(`${workspaceId}\u0000${userId}`);
  }

  removeMember(workspaceId: string, userId: string): void {
    this.state.members = this.state.members.filter((key) => key !== `${workspaceId}\u0000${userId}`);
  }

  withActor<T>(scope: AiNativeActorScope, _mode: "read" | "write", work: (tx: AiNativeTx) => Promise<T>): Promise<T> {
    return this.serialize(async (tx) => {
      if (scope.workspaceId !== undefined && !(await tx.isMember(scope.workspaceId, scope.actorUserId))) {
        throw AiNativeError.notFound();
      }
      return work(tx);
    });
  }

  withSystem<T>(work: (tx: AiNativeTx) => Promise<T>): Promise<T> {
    return this.serialize(work);
  }

  private serialize<T>(work: (tx: AiNativeTx) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const saved = clone(this.state);
      try {
        return await work(this.tx());
      } catch (error) {
        this.state = saved;
        throw error;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private tx(): AiNativeTx {
    const s = () => this.state;
    const tallies = (sessionId: string): SessionTallies => ({
      turns: Object.values(s().turns).filter((turn) => turn.session_id === sessionId).length,
      tasks_active: Object.values(s().tasks).filter((task) => task.session_id === sessionId && ACTIVE_TASK_STATES.includes(task.state)).length,
      interactions_awaiting: Object.values(s().interactions).filter((row) => row.session_id === sessionId && row.status === "AWAITING_USER").length,
      event_cursor: s().events.filter((event) => event.session_id === sessionId).reduce((max, event) => Math.max(max, event.sequence), 0),
    });
    const byNewest = <R extends { created_at: number }>(rows: R[], id: (row: R) => string) =>
      [...rows].sort((left, right) => right.created_at - left.created_at || (id(right) > id(left) ? 1 : -1));
    const tasksOf = (sessionId: string) => byNewest(Object.values(s().tasks).filter((task) => task.session_id === sessionId), (task) => task.task_id);
    /* F3 N3: an interaction row written in this transaction invalidates the next append. */
    let interactionChanged = false;
    /* S8-D1: receipts of sessions at or after a time, oldest first, with their session. */
    const receiptsOfSessions = (sessionIds: readonly string[], fromUtcMs: number): UsageSessionReceiptRow[] =>
      s().usage.flatMap((receipt): UsageSessionReceiptRow[] => {
        const attempt = s().attempts[receipt.attempt_id];
        const turn = attempt ? s().turns[attempt.turn_id] : undefined;
        return turn && sessionIds.includes(turn.session_id) && receipt.created_at >= fromUtcMs
          ? [{ ...clone(receipt), turn_id: turn.turn_id, task_id: turn.task_id, session_id: turn.session_id }]
          : [];
      });

    return {
      isMember: async (workspaceId, userId) => s().members.includes(`${workspaceId}\u0000${userId}`),

      getSession: async (id) => clone(s().sessions[id] ?? null),
      lockSession: async (id) => clone(s().sessions[id] ?? null),
      insertSession: async (row) => {
        if (s().sessions[row.session_id]) throw new Error("duplicate session");
        s().sessions[row.session_id] = clone(row);
      },
      updateSession: async (id, patch) => {
        Object.assign(s().sessions[id], clone(patch));
      },
      listSessions: async ({ workspaceId, ownerUserId, before, limit }) => {
        const after = (row: SessionRow, boundary: SessionListBoundary | null) =>
          boundary === null || row.last_activity_at < boundary.lastActivityAt
          || (row.last_activity_at === boundary.lastActivityAt && row.session_id < boundary.sessionId);
        return Object.values(s().sessions)
          .filter((row) => row.workspace_id === workspaceId && row.owner_user_id === ownerUserId && after(row, before))
          .sort((left, right) => right.last_activity_at - left.last_activity_at || (right.session_id > left.session_id ? 1 : -1))
          .slice(0, limit)
          .map((row): SessionListRow => ({ ...clone(row), ...tallies(row.session_id), task_state: tasksOf(row.session_id)[0]?.state ?? null,
            /* A3 §9.3 */ pinned_refs: clone(s().contexts.find((item) => item.session_id === row.session_id && item.context_revision === row.context_revision)?.pinned_refs ?? null) }));
      },
      sessionTallies: async (id) => tallies(id),

      insertContext: async (row) => {
        if (s().contexts.some((item) => item.session_id === row.session_id && item.context_revision === row.context_revision)) {
          throw new Error("duplicate context revision");
        }
        s().contexts.push(clone(row));
      },
      getContext: async (sessionId, revision) =>
        clone(s().contexts.find((item) => item.session_id === sessionId && item.context_revision === revision) ?? null),

      insertTask: async (row) => { s().tasks[row.task_id] = clone(row); },
      getTask: async (id) => clone(s().tasks[id] ?? null),
      updateTask: async (id, patch) => { Object.assign(s().tasks[id], clone(patch)); },
      latestTask: async (sessionId) => clone(tasksOf(sessionId)[0] ?? null),
      activeTasks: async (sessionId) => clone(tasksOf(sessionId).filter((task) => ACTIVE_TASK_STATES.includes(task.state))),

      insertTurn: async (row) => {
        if (row.client_message_id !== null && Object.values(s().turns).some((turn) =>
          turn.session_id === row.session_id && turn.client_message_id === row.client_message_id)) {
          throw new Error("duplicate client_message_id");
        }
        s().turns[row.turn_id] = clone(row);
      },
      getTurn: async (id) => clone(s().turns[id] ?? null),
      updateTurn: async (id, patch) => { Object.assign(s().turns[id], clone(patch)); },
      findTurnByClientMessageId: async (sessionId, clientMessageId) =>
        clone(Object.values(s().turns).find((turn) => turn.session_id === sessionId && turn.client_message_id === clientMessageId) ?? null),
      recentTurns: async (sessionId, limit) =>
        clone(byNewest(Object.values(s().turns).filter((turn) => turn.session_id === sessionId), (turn) => turn.turn_id).slice(0, limit)),
      agentTurnOfTask: async (taskId) =>
        clone(byNewest(Object.values(s().turns).filter((turn) => turn.task_id === taskId && turn.role === "AGENT"), (turn) => turn.turn_id)[0] ?? null),
      userTurnOfTask: async (taskId) =>
        clone(byNewest(Object.values(s().turns).filter((turn) => turn.task_id === taskId && turn.role === "USER"), (turn) => turn.turn_id)[0] ?? null),

      insertAttempt: async (row) => {
        if (Object.values(s().attempts).some((attempt) => attempt.request_key === row.request_key)) throw new Error("duplicate request_key");
        s().attempts[row.attempt_id] = clone(row);
      },
      getAttempt: async (id) => clone(s().attempts[id] ?? null),
      updateAttempt: async (id, patch) => { Object.assign(s().attempts[id], clone(patch)); },
      latestAttemptOfTask: async (taskId) => {
        const turnIds = new Set(Object.values(s().turns).filter((turn) => turn.task_id === taskId).map((turn) => turn.turn_id));
        const attempts = Object.values(s().attempts).filter((attempt) => turnIds.has(attempt.turn_id));
        attempts.sort((left, right) => right.ordinal - left.ordinal || (right.attempt_id > left.attempt_id ? 1 : -1));
        return clone(attempts[0] ?? null);
      },

      appendEvents: async (sessionId, drafts: readonly EventDraft[], at) => {
        const session = s().sessions[sessionId];
        if (!session) throw new Error("unknown session");
        let sequence = tallies(sessionId).event_cursor;
        const invalidation = invalidationFor(drafts, session.snapshot_revision + 1, interactionChanged);
        interactionChanged = false;
        const all = invalidation ? [...drafts, invalidation] : drafts;
        const rows = all.map((draft): EventRow => ({
          event_id: newAiNativeId("evt"),
          session_id: sessionId,
          sequence: ++sequence,
          task_id: draft.task_id,
          turn_id: draft.turn_id,
          attempt_id: draft.attempt_id,
          type: draft.type,
          payload: clone(draft.payload),
          schema_version: "ai_native.event.v1",
          created_at: at,
        }));
        s().events.push(...rows);
        if (rows.length > 0) {
          session.snapshot_revision += 1;
          session.updated_at = at;
          session.last_activity_at = at;
        }
        return clone(rows);
      },
      listEvents: async (sessionId, afterSequence, limit) =>
        clone(s().events
          .filter((event) => event.session_id === sessionId && event.sequence > afterSequence)
          .sort((left, right) => left.sequence - right.sequence)
          .slice(0, limit)),

      insertInteraction: async (row) => { s().interactions[row.interaction_id] = clone(row); interactionChanged = true; },
      getInteraction: async (id) => clone(s().interactions[id] ?? null),
      lockInteraction: async (id) => clone(s().interactions[id] ?? null),
      updateInteraction: async (id, patch) => { Object.assign(s().interactions[id], clone(patch)); interactionChanged = true; },
      awaitingInteractions: async (sessionId) =>
        clone(byNewest(Object.values(s().interactions).filter((row) => row.session_id === sessionId && row.status === "AWAITING_USER"), (row) => row.interaction_id)),
      // S11-K2 (A: 5.5): the expiry sweep's candidates (any session), oldest first.
      expirableInteractions: async (createdAtOrBefore, limit) =>
        clone(Object.values(s().interactions).filter((row) => row.status === "AWAITING_USER" && row.created_at <= createdAtOrBefore)
          .sort((left, right) => left.created_at - right.created_at || (left.interaction_id < right.interaction_id ? -1 : 1)).slice(0, limit)),

      insertCheckpoint: async (row) => {
        if (row.tool_call_id !== null && s().checkpoints.some((item) =>
          item.attempt_id === row.attempt_id && item.kind === row.kind && item.tool_call_id === row.tool_call_id)) {
          throw new Error("duplicate tool checkpoint");
        }
        s().checkpoints.push(clone(row));
      },
      findCheckpoint: async (attemptId, kind: CheckpointKind, toolCallId) =>
        clone(s().checkpoints.find((item) => item.attempt_id === attemptId && item.kind === kind && item.tool_call_id === toolCallId) ?? null),
      findTurnCheckpoint: async (turnId, kind: CheckpointKind, toolCallId) =>
        clone(byNewest(s().checkpoints.filter((item) => item.turn_id === turnId && item.kind === kind && item.tool_call_id === toolCallId),
          (item) => item.checkpoint_id)[0] ?? null),

      insertUsageReceipt: async (row) => {
        if (s().usage.some((item) => item.attempt_id === row.attempt_id && item.provider_request_ref === row.provider_request_ref
          && item.usage_revision === row.usage_revision)) {
          return false;
        }
        s().usage.push(clone(row));
        return true;
      },
      sessionUsage: async (sessionId) => {
        const rows: SessionUsageRow[] = [];
        for (const receipt of s().usage) {
          const attempt = s().attempts[receipt.attempt_id];
          const turn = attempt ? s().turns[attempt.turn_id] : undefined;
          if (turn?.session_id === sessionId) rows.push({ ...clone(receipt), turn_id: turn.turn_id, task_id: turn.task_id });
        }
        return rows;
      },

      sessionAttempts: async (sessionId) =>
        Object.values(s().attempts).flatMap((attempt) => {
          const turn = s().turns[attempt.turn_id];
          return turn?.session_id === sessionId ? [{ attempt_id: attempt.attempt_id, turn_id: turn.turn_id, task_id: turn.task_id }] : [];
        }),

      insertOutbox: async (row) => { s().outbox[row.outbox_id] = clone(row); },
      claimOutbox: async (limit, staleBefore, now) => {
        const claimable = Object.values(s().outbox)
          .filter((row) => row.acked_at === null && (row.claimed_at === null || row.claimed_at < staleBefore))
          .sort((left, right) => left.created_at - right.created_at || (left.outbox_id < right.outbox_id ? -1 : 1))
          .slice(0, limit);
        for (const row of claimable) row.claimed_at = now;
        return clone(claimable);
      },
      ackOutbox: async (id, now) => { s().outbox[id].acked_at = now; },

      insertAudit: async (row) => { s().audit.push(clone(row)); },

      findCommandReceipt: async (workspaceId, key) =>
        clone(s().receipts.find((row) => row.workspace_id === workspaceId && row.idempotency_key === key) ?? null),
      insertCommandReceipt: async (row) => {
        if (s().receipts.some((item) => item.workspace_id === row.workspace_id && item.idempotency_key === row.idempotency_key)) {
          throw new Error("duplicate idempotency key");
        }
        s().receipts.push(clone(row));
      },

      insertExposure: async (row) => {
        const ledger = (s().exposures ??= []);
        if (ledger.some((item) => item.exposure_id === row.exposure_id)) throw new Error("duplicate exposure id");
        ledger.push(clone(row));
      },
      listExposures: async (sessionId, before, limit) =>
        clone([...(s().exposures ?? [])]
          .filter((row) => row.session_id === sessionId)
          .filter((row) => !before || row.delivered_at_utc_ms < before.deliveredAtUtcMs
            || (row.delivered_at_utc_ms === before.deliveredAtUtcMs && row.exposure_id < before.exposureId))
          .sort((left, right) => right.delivered_at_utc_ms - left.delivered_at_utc_ms || (right.exposure_id > left.exposure_id ? 1 : -1))
          .slice(0, limit)),

      // S8-D1 (DX-246, DX-248): usage receipt facts and the bounded usage v2 reads; same FK / PK / append-only rules as migration 156.
      usageFactsEnabled: () => this.usageV2,
      insertUsageReceiptFacts: async (row) => {
        const facts = (s().usage_facts ??= []);
        if (!s().usage.some((item) => item.usage_id === row.usage_id)) throw new Error("usage receipt facts need their receipt");
        if (facts.some((item) => item.usage_id === row.usage_id)) throw new Error("duplicate usage receipt facts");
        facts.push(clone(row));
      },
      usageFactsByUsageIds: async (usageIds) => clone((s().usage_facts ?? []).filter((row) => usageIds.includes(row.usage_id))),
      usageFactsByAttempts: async (attemptIds) => {
        const usageIds = new Set(s().usage.filter((row) => attemptIds.includes(row.attempt_id)).map((row) => row.usage_id));
        return clone((s().usage_facts ?? []).filter((row) => usageIds.has(row.usage_id)));
      },
      usageFactsOfSessions: async (sessionIds, fromUtcMs) => {
        const usageIds = new Set(receiptsOfSessions(sessionIds, fromUtcMs).map((row) => row.usage_id));
        return clone((s().usage_facts ?? []).filter((row) => usageIds.has(row.usage_id)).slice(0, USAGE_V2_READ_LIMITS.receipts));
      },
      usageReceiptsOfSessions: async (sessionIds, fromUtcMs) => receiptsOfSessions(sessionIds, fromUtcMs).slice(0, USAGE_V2_READ_LIMITS.receipts),
      usageAttemptsOfSessions: async (sessionIds) =>
        Object.values(s().attempts).flatMap((attempt): UsageAttemptRow[] => {
          const turn = s().turns[attempt.turn_id];
          return turn && sessionIds.includes(turn.session_id)
            ? [{ attempt_id: attempt.attempt_id, turn_id: turn.turn_id, task_id: turn.task_id, session_id: turn.session_id,
              bridge_version: attempt.bridge_version, started_at: attempt.started_at }]
            : [];
        }).slice(0, USAGE_V2_READ_LIMITS.attempts),
      actorUsageSessions: async (workspaceId, ownerUserId, fromUtcMs, limit) =>
        Object.values(s().sessions)
          .filter((row) => row.workspace_id === workspaceId && row.owner_user_id === ownerUserId && row.last_activity_at >= fromUtcMs)
          .sort((left, right) => right.last_activity_at - left.last_activity_at || (right.session_id > left.session_id ? 1 : -1))
          .slice(0, limit)
          .map((row) => ({ session_id: row.session_id, last_activity_at: row.last_activity_at })),

      // S11-B4 (BR-85, BR-112, BR-101): migration 161 rules a test can observe (one branch per child, gapless scope seq, append-only).
      insertBranch: async (row) => {
        const branches = (s().branches ??= []);
        if (branches.some((item) => item.branch_id === row.branch_id || item.child_session_id === row.child_session_id)) throw new Error("duplicate branch");
        const parent = s().sessions[row.parent_session_id];
        const turn = s().turns[row.parent_turn_id];
        if (!parent || parent.workspace_id !== row.workspace_id || !turn || turn.session_id !== row.parent_session_id || row.depth < 1 || row.depth > 8) {
          throw new Error("branch outside the target guard");
        }
        // S11-K3 (C-L11): the rest of the 161 guard (parent and child owned by the creator) and the 170 checkpoint rule.
        const child = s().sessions[row.child_session_id];
        const checkpoint = row.parent_checkpoint_id === null ? null : s().checkpoints.find((item) => item.checkpoint_id === row.parent_checkpoint_id);
        if (parent.owner_user_id !== row.created_by || !child || child.workspace_id !== row.workspace_id || child.owner_user_id !== row.created_by
          || (row.parent_checkpoint_id !== null && (checkpoint?.kind !== "COMPACTION" || s().tasks[checkpoint.task_id]?.session_id !== row.parent_session_id))) {
          throw Object.assign(new Error("branch outside the target guard"), { code: "23514" });
        }
        branches.push(clone(row));
      },
      branchOfSession: async (sessionId) => clone((s().branches ?? []).find((row) => row.child_session_id === sessionId) ?? null),
      branchesOfParent: async (sessionId, limit) =>
        clone((s().branches ?? []).filter((row) => row.parent_session_id === sessionId)
          .sort((left, right) => right.created_at_utc_ms - left.created_at_utc_ms || (right.branch_id > left.branch_id ? 1 : -1))
          .slice(0, limit)),
      insertEvaluationScope: async (row) => {
        const scopes = (s().evaluation_scopes ??= []);
        if (scopes.some((item) => item.scope_id === row.scope_id || (item.session_id === row.session_id && item.seq === row.seq))) throw new Error("duplicate scope seq");
        // S11-K3 (C-L11): the 161 guard (same workspace, gapless, inherited from the own branch) and the 170 rules (owner, inherited = seq 1 RETROSPECTIVE).
        const scoped = s().sessions[row.session_id];
        const top = scopes.filter((item) => item.session_id === row.session_id).reduce((max, item) => Math.max(max, item.seq), 0);
        const inheritedFrom = row.inherited_from_branch_id === null ? null : (s().branches ?? []).find((item) => item.branch_id === row.inherited_from_branch_id);
        if (!scoped || scoped.workspace_id !== row.workspace_id || scoped.owner_user_id !== row.actor_user_id || row.seq !== top + 1
          || (row.inherited_from_branch_id !== null && (inheritedFrom?.child_session_id !== row.session_id || row.seq !== 1 || row.mode !== "RETROSPECTIVE"))) {
          throw Object.assign(new Error("evaluation scope outside the target guard"), { code: "23514" });
        }
        scopes.push(clone(row));
      },
      evaluationScopes: async (sessionId, limit) =>
        clone((s().evaluation_scopes ?? []).filter((row) => row.session_id === sessionId).sort((left, right) => right.seq - left.seq).slice(0, limit)),
      workspaceUsageSessions: async (workspaceId, fromUtcMs, limit) =>
        Object.values(s().sessions)
          .filter((row) => row.workspace_id === workspaceId && row.last_activity_at >= fromUtcMs)
          .sort((left, right) => right.last_activity_at - left.last_activity_at || (right.session_id > left.session_id ? 1 : -1))
          .slice(0, limit)
          .map((row) => ({ session_id: row.session_id, owner_user_id: row.owner_user_id, last_activity_at: row.last_activity_at })),
      // S11-F1 (migration 167 rules a test can observe: the author owns the session, gapless seq per session, append-only).
      insertBriefRevision: async (row) => {
        const briefs = (s().brief_revisions ??= []);
        const session = s().sessions[row.session_id];
        if (!session || session.workspace_id !== row.workspace_id || session.owner_user_id !== row.author_user_id) throw new Error("brief revision outside the target guard");
        if (briefs.some((item) => item.brief_revision_id === row.brief_revision_id || (item.session_id === row.session_id && item.seq === row.seq))) {
          throw new Error("duplicate brief seq");
        }
        const top = briefs.filter((item) => item.session_id === row.session_id).reduce((max, item) => Math.max(max, item.seq), 0);
        if (row.seq !== top + 1) throw new Error("brief revisions are gapless per session");
        briefs.push(clone(row));
      },
      briefRevisions: async (sessionId, limit) =>
        clone((s().brief_revisions ?? []).filter((row) => row.session_id === sessionId).sort((left, right) => right.seq - left.seq).slice(0, limit)),

      // S12-P2A (QF-SH-06..08, QF-00-07; migration 171)
      latestControlCheckpoint: async (taskId) =>
        clone(s().checkpoints.filter((item) => item.task_id === taskId && item.kind === "CONTROL").at(-1) ?? null),
      insertSteerNote: async (row) => {
        const notes = (s().steer_notes ??= []);
        if (notes.some((item) => item.steer_id === row.steer_id)) throw new Error("duplicate steer note");
        if (s().tasks[row.task_id]?.session_id !== row.session_id || row.note.length < 1 || row.note.length > 2_000) throw new Error("steer note outside its checks");
        notes.push(clone(row));
      },
      pendingSteerNotes: async (sessionId, limit) =>
        clone((s().steer_notes ?? []).filter((row) => row.session_id === sessionId && row.delivered_attempt_id === null).slice(0, limit)),
      markSteerNotesDelivered: async (steerIds, attemptId, atUtcMs) => {
        for (const row of s().steer_notes ?? []) {
          if (!steerIds.includes(row.steer_id) || row.delivered_attempt_id !== null) continue; // delivered once; a later mark leaves it as it is
          row.delivered_attempt_id = attemptId;
          row.delivered_at_utc_ms = atUtcMs;
        }
      },
      loopSessionCounts: async (workspaceId, actorUserId): Promise<LoopSessionCounts> => {
        const own = Object.values(s().sessions).filter((row) => row.workspace_id === workspaceId && row.owner_user_id === actorUserId);
        const ownIds = new Set(own.map((row) => row.session_id));
        const awaiting = Object.values(s().interactions).filter((row) => ownIds.has(row.session_id) && row.status === "AWAITING_USER");
        const latest = own.filter((row) => row.status === "ACTIVE").map((row) =>
          byNewest(Object.values(s().tasks).filter((task) => task.session_id === row.session_id), (task) => task.task_id)[0] ?? null);
        return {
          sessions_total: own.length,
          sessions_active: own.filter((row) => row.status === "ACTIVE").length,
          analysis_approvals: awaiting.filter((row) => row.kind === "APPROVAL").length,
          needs_action: awaiting.filter((row) => row.kind !== "APPROVAL").length,
          failed: latest.filter((task) => task?.state === "FAILED").length,
          expired: latest.filter((task) => task?.state === "STOPPED" && task.state_reason === "INTERACTION_EXPIRED").length,
        };
      },
    };
  }
}
