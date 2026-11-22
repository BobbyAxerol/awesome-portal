/**
 * S11-B4 · research branches (BR-85) and evaluation scopes (BR-112).
 *
 * A branch is a new session of the same owner started from a settled turn of
 * a parent session: one context unit writes the child session, its first
 * context revision (the parent's pins as the parent turn's task bound them,
 * refs only, re-checked through the ref access port), the branch row, an
 * inherited RETROSPECTIVE scope revision when the parent was retrospective,
 * the receipt and the audit row. Exposure is not copied: every read of the
 * child adds the parent's rows delivered at or before the parent turn
 * completed (`parent_through_utc_ms`), up the chain (≤ 8 levels).
 *
 * The evaluation scope of a session is CAUSAL until a user switches it to
 * RETROSPECTIVE (`evaluation_scope.switch_retrospective`): a gapless revision
 * with a reason, CAS on the revision the user read; nothing else changes and
 * no exposure is deleted. A switch back to CAUSAL is not offered (a new
 * independent evaluation is a new session).
 *
 * Every action is published with its affordance on the list / scope read and
 * re-checked here (DX-304).
 *
 * S11-C2 (B4-F15-05): a created branch appends one `snapshot.invalidated`
 * `BRANCH_CHANGED` to the parent session in the same unit (subject BRANCH:
 * id = the branch, parent_id = the child session, state CREATED), published
 * after the commit, so the parent's branch list re-reads with its ETag; a
 * replay appends nothing.
 *
 * What this service never does: branch someone
 * else's session, copy turn text or a value into the child, delete or move a
 * branch, reset an exposure, call a provider, or keep a Portal user.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { audit, ownedSession, priorReceipt, requestDigest, storeReceipt } from "../commands";
import { AI_NATIVE_CONTEXT_STORE, type AiNativeContextStore, type AiNativeContextUnit } from "../context/context.store";
import { AI_NATIVE_CUTOFF_RULE, type AiNativeEvaluationScopeReader, CAUSAL_TASK_KINDS, effectiveScope, EVALUATION_SCOPE_READ_LIMIT, type EffectiveScope } from "../context/cutoff";
import { buildManifest, normalizePins } from "../context/manifest";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS, type AiNativeRefAccess } from "../context/ref-access";
import { newAiNativeId } from "../ids";
import { AiNativeMemoryError } from "../memory/memory.http";
import { toPublicEvent, toPublicSession } from "../projection";
import { AiNativeEventsFanout } from "../events.fanout"; // S11-C2 (B4-F15-05)
import type { AiNativeEvent } from "../session.contract"; // S11-C2 (B4-F15-05)
import { etagOf } from "../session.service";
import type { AiNativeActionAffordance, AiNativeActionReasonCode, AiNativeContextRef } from "../session.contract";
import type { AiNativeTx, BranchRow, EvaluationScopeRow, SessionRow, TurnRow } from "../session.store";
import {
  AI_NATIVE_BRANCH_LIST_LIMIT,
  AI_NATIVE_BRANCH_MAX_DEPTH,
  type AiNativeBranch,
  type AiNativeBranchCreateRequest,
  type AiNativeBranchCreateResult,
  AiNativeBranchCreateResultSchema,
  type AiNativeBranchList,
  AiNativeBranchListSchema,
  type AiNativeEvaluationScope,
  AiNativeEvaluationScopeSchema,
  type AiNativeEvaluationScopeSwitchRequest,
  type AiNativeEvaluationScopeSwitchResult,
  AiNativeEvaluationScopeSwitchResultSchema,
} from "./branches.contract";
import { inheritedSessions, scopeIn, toPublicBranch } from "./branches.read";

const CREATE_OPERATION_ID = "aiNativeSessionBranchCreateV1" as const;
const SWITCH_OPERATION_ID = "aiNativeEvaluationScopeSwitchV1" as const;
/** Turns read to find the latest settled AGENT turn (newest first). */
const SETTLED_TURN_WINDOW = 40;
/** The task states a branch may start after (the message service's terminal set). */
const TERMINAL_TASK_STATES: ReadonlySet<string> = new Set(["STOPPED", "COMPLETED", "FAILED"]);
const INHERITED_SCOPE_REASON = "inherited from the branch parent: a branch never resets a retrospective scope";

export type BranchesConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_CONTEXT_V1" | "FEATURE_AI_NATIVE_BRANCHES">;

interface SettledTurn {
  turn: TurnRow;
  contextRevision: number;
  pinned: AiNativeContextRef[];
}

@Injectable()
export class AiNativeBranchesService implements AiNativeEvaluationScopeReader {
  private readonly access: AiNativeRefAccess;

  constructor(
    @Inject(AI_NATIVE_CONTEXT_STORE) private readonly store: AiNativeContextStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: BranchesConfig,
    @Optional() @Inject(AI_NATIVE_REF_ACCESS) access: AiNativeRefAccess | null = null,
    /* S11-C2 (B4-F15-05): publishes the parent's BRANCH_CHANGED after the commit; absent → the event is stored, nothing published. */
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
  ) {
    this.access = access ?? new AdmitAllRefAccess();
  }

  /** BR-85: branches need context v1 too (the proposal's flag pair). */
  branchesEnabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" && this.config.FEATURE_AI_NATIVE_BRANCHES === "true";
  }

  /** BR-112: the evaluation scope rides context v1 (leakage controls). */
  scopesEnabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true";
  }

  // ------------------------------------------------------------------ branches

  async create(actor: { actorUserId: string }, workspaceId: string, sessionId: string, request: AiNativeBranchCreateRequest): Promise<AiNativeBranchCreateResult> {
    if (!this.branchesEnabled()) throw new AiNativeError("AI_NATIVE_BRANCHES_NOT_ENABLED", "AI Native resource was not found.", 404);
    const digest = requestDigest(CREATE_OPERATION_ID, sessionId, { ...request, idempotency_key: undefined });
    // Pins are re-checked for the creator before the unit (the access port answers from in-process facts).
    // S11-K2 (C-L1): the read unit names the turn whose pins are checked; the write unit copies that same turn, never a newer one.
    const checked = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const parent = await ownedSession(unit.session, actor.actorUserId, sessionId);
      if (parent.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const turn = await this.settledTurn(unit.session, sessionId, request.parent_turn_id ?? null);
      return { turnId: turn?.turn.turn_id ?? null, pinned: turn?.pinned ?? [] };
    });
    const pinsOfParent = checked.pinned;
    const denied = await this.access.deniedRefs({ actorUserId: actor.actorUserId, workspaceId, refs: pinsOfParent });
    let announced: AiNativeEvent[] = []; // S11-C2 (B4-F15-05)
    const created = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (unit) => {
      const tx = unit.session;
      const parent = await ownedSession(tx, actor.actorUserId, sessionId, true);
      if (parent.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const prior = await priorReceipt(tx, workspaceId, request.idempotency_key, CREATE_OPERATION_ID, digest);
      if (prior) {
        await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: CREATE_OPERATION_ID, effect_class: "APPLY_WORKSPACE",
          target_ref: String((prior.branch as { branch_id?: unknown } | undefined)?.branch_id ?? sessionId), outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return AiNativeBranchCreateResultSchema.parse({ ...prior, replayed: true });
      }
      if (!tx.insertBranch || !tx.branchOfSession) throw AiNativeError.unavailable("Research branches are not available in this deployment; nothing was written.");
      // S11-K2 (C-L1): the turn the access check ran on (none settled then → refused, even if one settled since).
      const settled = checked.turnId === null ? null : await this.settledTurn(tx, sessionId, checked.turnId);
      if (!settled) {
        throw new AiNativeError("AI_NATIVE_BRANCH_PARENT_NOT_SETTLED",
          "A branch starts from a turn whose task has ended; wait for the task or pick an earlier turn. Nothing was written.", 409);
      }
      const above = await tx.branchOfSession(sessionId);
      const depth = (above?.depth ?? 0) + 1;
      if (depth > AI_NATIVE_BRANCH_MAX_DEPTH) {
        throw new AiNativeError("AI_NATIVE_BRANCH_DEPTH_EXCEEDED", `A branch chain is at most ${AI_NATIVE_BRANCH_MAX_DEPTH} levels deep; nothing was written.`, 409);
      }
      const now = this.clock.now();
      const through = settled.turn.completed_at as number;
      const parentContext = await tx.getContext(sessionId, settled.contextRevision);
      const checkpoints = await unit.context.compactionsOf(sessionId, null, 50);
      const checkpoint = checkpoints.find((row) => row.created_at <= through) ?? null;
      const pinned = normalizePins(settled.pinned);
      const child: SessionRow = {
        session_id: newAiNativeId("ses"),
        workspace_id: workspaceId,
        owner_user_id: actor.actorUserId,
        title: parent.title,
        mode: parent.mode,
        status: "ACTIVE",
        context_revision: 1,
        snapshot_revision: 1,
        created_at: now,
        updated_at: now,
        last_activity_at: now,
      };
      await tx.insertSession(child);
      const built = buildManifest({ actorUserId: actor.actorUserId, workspaceId, mode: parent.mode, pinnedRefs: pinned, deniedRefKeys: denied });
      await tx.insertContext({
        session_id: child.session_id,
        context_revision: 1,
        context_manifest_ref: newAiNativeId("ctx"),
        mode: parent.mode,
        // The child keeps the instruction pack the parent turn ran under (refs only; nothing of the parent's text is copied).
        manifest: parentContext ? { ...built, instruction: parentContext.manifest.instruction } : built,
        pinned_refs: pinned,
        created_by: actor.actorUserId,
        created_at: now,
      });
      const row: BranchRow = {
        branch_id: newAiNativeId("brn"),
        workspace_id: workspaceId,
        parent_session_id: sessionId,
        parent_turn_id: settled.turn.turn_id,
        parent_checkpoint_id: checkpoint?.checkpoint_id ?? null,
        parent_context_revision: settled.contextRevision,
        parent_through_utc_ms: through,
        child_session_id: child.session_id,
        root_session_id: above?.root_session_id ?? sessionId,
        depth,
        created_by: actor.actorUserId,
        reason: request.reason ?? null,
        created_at_utc_ms: now,
      };
      await tx.insertBranch(row);
      // A branch never resets a retrospective scope: the child starts where the parent is.
      const parentScope = await scopeIn(tx, sessionId);
      if (parentScope.mode === "RETROSPECTIVE" && tx.insertEvaluationScope) {
        await tx.insertEvaluationScope({ scope_id: newAiNativeId("esc"), workspace_id: workspaceId, session_id: child.session_id, seq: 1, mode: "RETROSPECTIVE",
          inherited_from_branch_id: row.branch_id, reason: INHERITED_SCOPE_REASON, actor_user_id: actor.actorUserId, created_at_utc_ms: now });
      }
      const result = AiNativeBranchCreateResultSchema.parse({
        schema_version: "ai_native.branch_create.v1",
        branch: toPublicBranch(row),
        child_session: toPublicSession(child, { turns: 0, tasks_active: 0, interactions_awaiting: 0, event_cursor: 0 }, null),
        replayed: false,
      });
      await storeReceipt(tx, { workspaceId, idempotencyKey: request.idempotency_key, operationId: CREATE_OPERATION_ID, actorUserId: actor.actorUserId,
        digest, response: result, at: now });
      await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: CREATE_OPERATION_ID, effect_class: "APPLY_WORKSPACE",
        target_ref: row.branch_id, outcome: "APPLIED", reason_code: null, at: now });
      // S11-C2 (B4-F15-05): the parent's branch list is out of date; facts for an ETag re-read only.
      const locked = await tx.lockSession(sessionId);
      if (locked) {
        const appended = await tx.appendEvents(sessionId, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: locked.snapshot_revision + 1, reason_code: "BRANCH_CHANGED",
            subject: { kind: "BRANCH", id: row.branch_id, parent_id: child.session_id, revision: null, state: "CREATED" } },
        }], now);
        announced = appended.map(toPublicEvent);
      }
      return result;
    });
    if (announced.length > 0) this.fanout?.publish(sessionId, announced);
    return created;
  }

  /** The branch this session is the child of, its lineage, its children and the `branches.create` affordance. */
  async list(actor: { actorUserId: string }, workspaceId: string, sessionId: string): Promise<{ body: AiNativeBranchList; etag: string }> {
    if (!this.branchesEnabled()) throw new AiNativeError("AI_NATIVE_BRANCHES_NOT_ENABLED", "AI Native resource was not found.", 404);
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const tx = unit.session;
      const session = await ownedSession(tx, actor.actorUserId, sessionId);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const parent = tx.branchOfSession ? await tx.branchOfSession(sessionId) : null;
      const chain = await inheritedSessions(tx, sessionId);
      const children = tx.branchesOfParent ? await tx.branchesOfParent(sessionId, AI_NATIVE_BRANCH_LIST_LIMIT + 1) : [];
      const settled = await this.settledTurn(tx, sessionId, null);
      return { session, parent, chain, children, settled };
    });
    const depth = read.parent?.depth ?? 0;
    const reason: { reason_code: AiNativeActionReasonCode; reason_detail?: string } = !read.settled
      ? { reason_code: "AI_NATIVE_REASON_NO_SETTLED_TURN", reason_detail: "no turn of this session has ended yet" }
      : depth + 1 > AI_NATIVE_BRANCH_MAX_DEPTH
        ? { reason_code: "AI_NATIVE_REASON_BRANCH_DEPTH_EXCEEDED", reason_detail: `a branch chain is at most ${AI_NATIVE_BRANCH_MAX_DEPTH} levels deep` }
        : { reason_code: "AI_NATIVE_REASON_NONE" };
    const action: AiNativeActionAffordance = {
      action_id: "branches.create",
      target_ref: read.settled?.turn.turn_id ?? null,
      context_revision: read.session.context_revision,
      enabled: reason.reason_code === "AI_NATIVE_REASON_NONE",
      reason_code: reason.reason_code,
      ...(reason.reason_detail ? { reason_detail: reason.reason_detail } : {}),
      required_inputs: ["parent_turn_id", "reason", "idempotency_key"],
      approval_requirement: "CONFIRMATION",
      effect_class: "APPLY_WORKSPACE",
      cost_summary: "a new session · exposure carried, never reset · no QuantBT run",
      navigation_target: null,
    };
    const items = read.children.slice(0, AI_NATIVE_BRANCH_LIST_LIMIT).map(toPublicBranch);
    const etag = etagOf("branches", [sessionId, actor.actorUserId, read.parent?.branch_id ?? null, items.map((item) => item.branch_id), action.target_ref,
      action.reason_code, read.session.context_revision]);
    const body = AiNativeBranchListSchema.parse({
      schema_version: "ai_native.branch_list.v1",
      session_id: sessionId,
      parent: read.parent ? toPublicBranch(read.parent) : null,
      lineage: [
        { session_id: sessionId, branch_id: read.parent?.branch_id ?? null, depth, through_utc_ms: null },
        ...read.chain.map((step, index) => ({ session_id: step.session_id, branch_id: read.chain[index + 1]?.branch_id ?? null, depth: step.depth - 1,
          through_utc_ms: step.through_utc_ms })),
      ],
      items,
      complete: read.children.length <= AI_NATIVE_BRANCH_LIST_LIMIT,
      inherited_exposure: { sessions: read.chain.length, holdout_touch: "EXPOSURE_REQUIRES_REVIEW" },
      available_actions: [action],
      etag,
      as_of_utc_ms: this.clock.now(),
    });
    return { body, etag };
  }

  // ------------------------------------------------------------------ evaluation scope

  async scope(actor: { actorUserId: string }, workspaceId: string, sessionId: string): Promise<{ body: AiNativeEvaluationScope; etag: string }> {
    if (!this.scopesEnabled()) throw new AiNativeError("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "AI Native resource was not found.", 404);
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, sessionId);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const rows = unit.session.evaluationScopes ? await unit.session.evaluationScopes(sessionId, EVALUATION_SCOPE_READ_LIMIT) : [];
      return { session, rows };
    });
    const current = effectiveScope(read.rows);
    const reason: { reason_code: AiNativeActionReasonCode; reason_detail?: string } = current.mode === "RETROSPECTIVE"
      ? { reason_code: "AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE", reason_detail: "a new independent causal evaluation is a new session" }
      : { reason_code: "AI_NATIVE_REASON_NONE" };
    const action: AiNativeActionAffordance = {
      action_id: "evaluation_scope.switch_retrospective",
      target_ref: sessionId,
      context_revision: read.session.context_revision,
      enabled: reason.reason_code === "AI_NATIVE_REASON_NONE",
      reason_code: reason.reason_code,
      ...(reason.reason_detail ? { reason_detail: reason.reason_detail } : {}),
      required_inputs: ["expected_seq", "reason", "idempotency_key"],
      approval_requirement: "CONFIRMATION",
      effect_class: "APPLY_WORKSPACE",
      cost_summary: "a new scope revision · exposure kept · no QuantBT run",
      navigation_target: null,
    };
    const etag = etagOf("evaluation-scope", [sessionId, actor.actorUserId, read.rows.map((row) => row.scope_id), read.session.context_revision]);
    const body = AiNativeEvaluationScopeSchema.parse({
      schema_version: "ai_native.evaluation_scope.v1",
      session_id: sessionId,
      mode: current.mode,
      scope_id: current.scope_id,
      seq: current.seq,
      cutoff_rule: AI_NATIVE_CUTOFF_RULE,
      causal_task_kinds: [...CAUSAL_TASK_KINDS],
      inherited_from_branch_id: current.inherited_from_branch_id,
      exposure: "KEPT",
      history: read.rows.map(revisionOf),
      available_actions: [action],
      etag,
      as_of_utc_ms: this.clock.now(),
    });
    return { body, etag };
  }

  async switchRetrospective(actor: { actorUserId: string }, workspaceId: string, sessionId: string, request: AiNativeEvaluationScopeSwitchRequest)
    : Promise<AiNativeEvaluationScopeSwitchResult> {
    if (!this.scopesEnabled()) throw new AiNativeError("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "AI Native resource was not found.", 404);
    const digest = requestDigest(SWITCH_OPERATION_ID, sessionId, { ...request, idempotency_key: undefined });
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (unit) => {
      const tx = unit.session;
      const session = await ownedSession(tx, actor.actorUserId, sessionId, true);
      if (session.workspace_id !== workspaceId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      const prior = await priorReceipt(tx, workspaceId, request.idempotency_key, SWITCH_OPERATION_ID, digest);
      if (prior) {
        await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: SWITCH_OPERATION_ID, effect_class: "APPLY_WORKSPACE",
          target_ref: sessionId, outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return AiNativeEvaluationScopeSwitchResultSchema.parse({ ...prior, replayed: true });
      }
      if (!tx.insertEvaluationScope) throw AiNativeError.unavailable("Evaluation scopes are not available in this deployment; nothing was written.");
      const current = await scopeIn(tx, sessionId);
      if (current.mode === "RETROSPECTIVE") {
        throw new AiNativeError("AI_NATIVE_SCOPE_NOT_SWITCHABLE", "This session is already retrospective; a new causal evaluation is a new session. Nothing was written.", 409);
      }
      if (current.seq !== request.expected_seq) {
        throw new AiNativeMemoryError("AI_NATIVE_SCOPE_REVISION_CONFLICT", "The evaluation scope changed since it was read; read it again. Nothing was written.", 409,
          { current_scope_seq: current.seq });
      }
      const now = this.clock.now();
      const row: EvaluationScopeRow = {
        scope_id: newAiNativeId("esc"),
        workspace_id: workspaceId,
        session_id: sessionId,
        seq: current.seq + 1,
        mode: "RETROSPECTIVE",
        inherited_from_branch_id: null,
        reason: request.reason,
        actor_user_id: actor.actorUserId,
        created_at_utc_ms: now,
      };
      await tx.insertEvaluationScope(row);
      const result = AiNativeEvaluationScopeSwitchResultSchema.parse({ schema_version: "ai_native.evaluation_scope_switch.v1", revision: revisionOf(row), replayed: false });
      await storeReceipt(tx, { workspaceId, idempotencyKey: request.idempotency_key, operationId: SWITCH_OPERATION_ID, actorUserId: actor.actorUserId,
        digest, response: result, at: now });
      await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: SWITCH_OPERATION_ID, effect_class: "APPLY_WORKSPACE",
        target_ref: row.scope_id, outcome: "APPLIED", reason_code: null, at: now });
      return result;
    });
  }

  /** The effective scope of a session for an execution-path check (CAUSAL when scopes are off or the session has none). */
  async effectiveScope(actor: { actorUserId: string; workspaceId: string }, sessionId: string): Promise<EffectiveScope> {
    if (!this.scopesEnabled()) return effectiveScope([]);
    return this.store.withActor(actor, "read", (unit) => scopeIn(unit.session, sessionId));
  }

  // ------------------------------------------------------------------ helpers

  /**
   * The named turn (a turn of the session whose task ended and which has
   * completed), or else the latest AGENT turn of a terminal task; null when
   * none qualifies. The pins are the ones the turn's task bound.
   */
  private async settledTurn(tx: AiNativeTx, sessionId: string, turnId: string | null): Promise<SettledTurn | null> {
    const candidates = turnId ? [await tx.getTurn(turnId)].filter((turn): turn is TurnRow => turn !== null && turn.session_id === sessionId)
      : (await tx.recentTurns(sessionId, SETTLED_TURN_WINDOW)).filter((turn) => turn.role === "AGENT");
    for (const turn of candidates) {
      if (turn.completed_at === null) continue;
      const task = await tx.getTask(turn.task_id);
      if (!task || !TERMINAL_TASK_STATES.has(task.state)) continue;
      return { turn, contextRevision: task.binding.context_revision, pinned: task.binding.pinned_refs };
    }
    return null;
  }
}

function revisionOf(row: EvaluationScopeRow) {
  return {
    scope_id: row.scope_id,
    seq: row.seq,
    mode: row.mode,
    inherited_from_branch_id: row.inherited_from_branch_id,
    reason: row.reason,
    actor_user_id: row.actor_user_id,
    created_at_utc_ms: row.created_at_utc_ms,
  };
}
