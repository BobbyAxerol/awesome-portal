/**
 * Conversation writes: send a message, retry a turn, control a task, reply
 * to an interaction. Each is one short transaction with an idempotent
 * receipt, an audit row and (for send / retry / reply) an outbox row; the
 * model exchange then runs asynchronously in `AiNativeTurnWorker` →
 * `AgentGateway`. One message is two turns (DX-35): the USER turn, persisted
 * with a `turn.accepted` event (DX-29), and the AGENT turn its attempts hang on.
 *
 * What this service never does: it never calls the bridge inside a request
 * transaction; never accepts a send against a stale context revision or while
 * another task is still running (`AI_NATIVE_TASK_BUSY`, DX-37); never re-sends
 * a failed turn as a new message — a retry is a new attempt of the same agent
 * turn that reuses the earlier attempt's tool receipts (DX-30); never lets an interaction answer grant
 * compute or approval (the answer is CONTEXT_ONLY and only resumes the model
 * attempt); never accepts an answer from a stale tab (revision CAS →
 * `AI_NATIVE_INTERACTION_SUPERSEDED`); and Stop never cancels a QuantBT run —
 * it stops the task and cancels the model attempt only. PAUSE / RESUME /
 * BRANCH / STEER have no effect to apply in ANX-01 and answer
 * `applied: false` with a reason.
 *
 * S7-B2 (DX-214…DX-218): with `FEATURE_AI_NATIVE_CONTEXT_V1` on, send and
 * retry run in the context unit of work and compile through the context v1
 * planner (packs, task tool subset, deterministic COMPACTION + SUMMARY rows in
 * the same transaction, cache hint, prefix diagnostics); off, the ANX-01
 * compile and the retry's stored-plan reuse stay byte for byte. Send opens its
 * turns through the shared `openAgentTurn` (S7-B1 DX-203). Interaction
 * continuation resumes the same attempt and its plan; nothing is compiled.
 *
 * S11-B2: a send's `action_id` refusal follows the replay lookup, so a replay
 * after a flag turned off returns its receipt (F14-03); the ANX-01 compile
 * offers `toolsForConfig`, which leaves the four analysis tools out while
 * `FEATURE_AI_NATIVE_ANALYSIS` is "false" (F6-06 / BR-41).
 *
 * S11-C2 (B4-F15-04, DX-S11-C2-1): `tasks.control BRANCH` stays NOT_APPLIED.
 * A branch is a person's Portal action with its own reason, parent turn and
 * idempotent receipt (`branches.create`, DX-S11-B4-1); a second write path
 * through task control would be a second branch model. With research
 * branches enabled the reason names that route (`BRANCH_USE_BRANCHES_CREATE`);
 * off, the S10 reason byte for byte.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import { AiNativeError } from "./ai-native.error";
import { AI_NATIVE_STORE } from "./ai-native.tokens";
import { fixtureDirective } from "./bridge/fixture-bridge";
import { AiNativeClock } from "./clock";
import { audit, ownedSession, priorReceipt, requestDigest, storeReceipt } from "./commands";
// S7-B2 (DX-214…DX-218): the shared turn opener and the context v1 planner.
import { openAgentTurn } from "./commands";
import { AI_NATIVE_CONTEXT_PLANNER, type AiNativeContextPlanner } from "./context/context-planner";
// S11-E1 (C1 leftover): the attachments a stored plan delivered (retry).
import { attachmentsOfPlan } from "./context/context-items";
import type { AiNativeContextUnit } from "./context/context.store";
import { AiNativeEventsFanout } from "./events.fanout";
import { AgentGateway } from "./gateway/agent-gateway";
import { toolsForConfig } from "./gateway/policy"; // S11-B2 (F6-06 / BR-41)
import { expireInteraction, interactionExpired, interactionTtlMs } from "./gateway/interaction-expiry"; // S11-K2 (A: 5.5)
import { classifySendAction } from "./gateway/policy"; // S10-C1 (BR-94)
import { AiNativeTurnWorker } from "./gateway/turn-worker";
import { newAiNativeId } from "./ids";
import { toPublicAttempt, toPublicEvent, toPublicInteraction, toPublicTask, toPublicTurn } from "./projection";
import { AI_NATIVE_APPROVAL_HANDLER, type AiNativeApprovalHandler } from "./analysis/analysis.ports";
import { AI_NATIVE_TASK_STOP_HOOK, type AiNativeTaskStopHook } from "./analysis/analysis.ports"; // S10-B1 (BR-43)
import type {
  AiNativeEvent,
  AiNativeInteraction,
  AiNativeInteractionAnswer,
  AiNativeInteractionReplyRequest,
  AiNativeInteractionReplyResult,
  AiNativeMessageSendRequest,
  AiNativeTaskControlRequest,
  AiNativeTaskControlResult,
  AiNativeTurnReceipt,
  AiNativeTurnRetryRequest,
} from "./session.contract";
import type { AiNativeActor } from "./session.service";
import type { AiNativeStore, AiNativeTx, AttemptRow, EventDraft, TaskRow } from "./session.store";

const BUSY_STATES = new Set(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
const TERMINAL_TASK_STATES = new Set(["STOPPED", "COMPLETED", "FAILED"]);
/** Last-attempt statuses a retry may follow (DX-30). */
const RETRYABLE_ATTEMPT_STATUSES = new Set(["FAILED", "CANCELLED"]);
/** Task states a retry is accepted from, the same set the affordance offers `turns.retry` in (DX-52, DX-54). */
const RETRYABLE_TASK_STATES = new Set(["WAITING_INPUT", "STOPPED"]);
const MAXIMUM_ATTEMPT_ORDINAL = 1_000;

const NOT_AVAILABLE_IN_ANX01: Record<Exclude<AiNativeTaskControlRequest["control"], "STOP">, string> = {
  PAUSE: "PAUSE_NO_DISPATCH_IN_SCOPE",
  RESUME: "RESUME_NOT_AVAILABLE",
  BRANCH: "BRANCH_NOT_AVAILABLE",
  STEER: "STEER_NOT_AVAILABLE",
};

@Injectable()
export class AiNativeMessageService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AgentGateway) private readonly gateway: AgentGateway,
    @Inject(AiNativeTurnWorker) private readonly worker: AiNativeTurnWorker,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_FIXTURE_BRIDGE">
      /* S10-C1 (BR-94): the flags a send action's task kind needs (absent = off). */
      & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1" | "FEATURE_AI_NATIVE_ANALYSIS" | "FEATURE_AI_NATIVE_DRAFTS" | "FEATURE_AI_NATIVE_EXPERIMENTS">>
      /* S11-C2 (B4-F15-04): the branch route's flag pair names the BRANCH reason (absent = off). */
      & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_BRANCHES">>,
    /** S3-B1 (DX-97): creates the one analysis an answered `approval` describes; absent → an approval grants nothing. */
    @Optional() @Inject(AI_NATIVE_APPROVAL_HANDLER) private readonly approvals: AiNativeApprovalHandler | null = null,
    /** S7-B2: the context v1 planner; absent or its flag off → the ANX-01 compile. */
    @Optional() @Inject(AI_NATIVE_CONTEXT_PLANNER) private readonly planner: AiNativeContextPlanner | null = null,
    /** S10-B1 (BR-43, DX-294): cancels the stopped task's live analyses after the STOP commits; absent → Stop ends the model attempt only. */
    @Optional() @Inject(AI_NATIVE_TASK_STOP_HOOK) private readonly taskStop: AiNativeTaskStopHook | null = null,
  ) {}

  /** S7-B2: one write unit — the context unit (v1) or the session store (ANX-01), same body. */
  private writeUnit<T>(actor: AiNativeActor, work: (tx: AiNativeTx, unit: AiNativeContextUnit | null) => Promise<T>): Promise<T> {
    const planner = this.planner?.enabled() ? this.planner : null;
    return planner
      ? planner.withUnit({ actorUserId: actor.actorUserId }, "write", (unit) => work(unit.session, unit))
      : this.store.withActor({ actorUserId: actor.actorUserId }, "write", (tx) => work(tx, null));
  }

  async send(actor: AiNativeActor, sessionId: string, request: AiNativeMessageSendRequest): Promise<AiNativeTurnReceipt> {
    const operationId = "aiNativeMessageSendV1" as const;
    const digest = requestDigest(operationId, sessionId, { ...request, idempotency_key: undefined });
    const fixture = this.config.FEATURE_AI_NATIVE_FIXTURE_BRIDGE === "true" ? fixtureDirective(request.text) : null;
    // S10-C1 (BR-94): the task kind of the user action (CHAT by default); a kind whose flags are off writes nothing.
    const verdict = classifySendAction(request.action_id, { ...this.config, FEATURE_AI_NATIVE_CONTEXT_V1: this.planner?.enabled() ? "true" : "false" });
    const outcome = await this.writeUnit(actor, async (tx, unit) => {
      const session = await ownedSession(tx, actor.actorUserId, sessionId, true);
      const prior = await priorReceipt(tx, session.workspace_id, request.idempotency_key, operationId, digest);
      if (prior) {
        await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
          effect_class: "CHAT", target_ref: sessionId, outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return { receipt: { ...(prior as AiNativeTurnReceipt), replayed: true }, events: [] as AiNativeEvent[], superseded: [] as string[] };
      }
      // S11-B2 (F14-03): the refusal comes after the replay lookup, so a replay after the flags turned off returns the original receipt;
      // a new send of a kind whose flags are off is still refused before anything is written.
      if (!verdict.ok) {
        throw new AiNativeError("AI_NATIVE_SEND_ACTION_NOT_ENABLED", `This kind of request is not enabled in this deployment (${verdict.missing.join(", ")} off); send it as a message instead.`, 409);
      }
      const taskKind = verdict.kind;
      if (await tx.findTurnByClientMessageId(sessionId, request.client_message_id)) {
        throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This message id was already sent with another idempotency key.", 409);
      }
      if (session.status !== "ACTIVE") {
        throw new AiNativeError("AI_NATIVE_REVISION_CONFLICT", "This session is archived; start a new conversation.", 409);
      }
      if (request.context_revision !== session.context_revision) {
        throw new AiNativeError("AI_NATIVE_REVISION_CONFLICT", "The context changed in another tab; reload the current revision.", 409);
      }
      const now = this.clock.now();
      const drafts: EventDraft[] = [];
      const superseded: string[] = [];
      for (const active of await tx.activeTasks(sessionId)) {
        if (BUSY_STATES.has(active.state)) {
          throw new AiNativeError("AI_NATIVE_TASK_BUSY", "A task is still running in this session; stop it or wait before sending.", 409);
        }
        // WAITING_INPUT: a new message supersedes the open question; that task stops (no run effect).
        drafts.push(...await this.supersedeWaitingTask(tx, active, now));
        const attempt = await tx.latestAttemptOfTask(active.task_id);
        if (attempt) superseded.push(attempt.attempt_id);
      }
      const context = await tx.getContext(sessionId, session.context_revision);
      if (!context) throw AiNativeError.unavailable("The session context is not readable right now.");

      // S7-B2 (DX-214…DX-218): the v1 plan (task kind CHAT, previous attempt, latest COMPACTION) or, flag off, the ANX-01 compile inside openAgentTurn.
      const previousTask = unit && this.planner ? await tx.latestTask(sessionId) : null;
      const prepared = unit && this.planner ? await this.planner.prepare(unit, {
        session, context, taskKind /* S10-C1 (BR-94) */, mode: request.mode, currentMessage: request.text, currentTaskId: null,
        previousAttempt: previousTask ? await tx.latestAttemptOfTask(previousTask.task_id) : null,
        attachments: request.attachments, // S11-E1 (C1 leftover): the send's attachments reach the v1 context item path
      }) : null;
      const opened = await openAgentTurn(tx, {
        sessionId,
        actorUserId: actor.actorUserId,
        kind: taskKind, // S10-C1 (BR-94)
        mode: request.mode,
        context,
        clientMessageId: request.client_message_id,
        text: request.text,
        // S11-B2 (F6-06 / BR-41): the ANX-01 catalog of this deployment (no analysis tools while FEATURE_AI_NATIVE_ANALYSIS is "false").
        tools: toolsForConfig(request.mode, this.config).map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref })),
        fixture,
        now,
        ...(prepared ? { precompiled: prepared.precompiled } : {}),
      });
      const { task, userTurn, attempt } = opened;
      if (unit && prepared && this.planner) {
        await this.planner.commit(unit, prepared, { session, taskId: task.task_id, turnId: opened.agentTurn.turn_id, attemptId: attempt.attempt_id, now });
      }
      // The USER turn as accepted (DX-29) and the task start: their text comes back after a reload through the Activity read.
      drafts.push(...opened.drafts);
      const appended = await tx.appendEvents(sessionId, drafts, now);
      const receipt: AiNativeTurnReceipt = {
        schema_version: "ai_native.turn_receipt.v1",
        turn: toPublicTurn(userTurn),
        task: toPublicTask(task),
        attempt: toPublicAttempt(attempt),
        replayed: false,
      };
      await storeReceipt(tx, { workspaceId: session.workspace_id, idempotencyKey: request.idempotency_key, operationId,
        actorUserId: actor.actorUserId, digest, response: receipt, at: now });
      await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "CHAT", target_ref: task.task_id, outcome: "APPLIED", reason_code: null, at: now });
      return { receipt, events: appended.map(toPublicEvent), superseded };
    });
    this.fanout.publish(sessionId, outcome.events);
    for (const attemptId of outcome.superseded) void this.gateway.stop(attemptId).catch(() => undefined);
    if (!outcome.receipt.replayed) this.worker.kick();
    return outcome.receipt;
  }

  /**
   * Retry (DX-30): a new attempt (next ordinal) of the same AGENT turn after a
   * FAILED or CANCELLED last attempt. The user turn, its text, the task
   * binding and the compiled context plan are reused as stored; the gateway
   * reuses the earlier attempt's tool receipts instead of running a tool
   * again. `turnId` names the agent turn; a user turn id resolves to the agent
   * turn of its task. The receipt's `turn` is the USER turn (DX-35).
   */
  async retry(actor: AiNativeActor, turnId: string, request: AiNativeTurnRetryRequest): Promise<AiNativeTurnReceipt> {
    const operationId = "aiNativeTurnRetryV1" as const;
    const digest = requestDigest(operationId, turnId, { ...request, idempotency_key: undefined });
    const outcome = await this.writeUnit(actor, async (tx, unit) => {
      const addressed = await tx.getTurn(turnId);
      if (!addressed) throw AiNativeError.notFound("AI_NATIVE_TURN_NOT_FOUND");
      const session = await ownedSession(tx, actor.actorUserId, addressed.session_id, true).catch((error: unknown) => {
        throw error instanceof AiNativeError && error.status === 404 ? AiNativeError.notFound("AI_NATIVE_TURN_NOT_FOUND") : error;
      });
      const prior = await priorReceipt(tx, session.workspace_id, request.idempotency_key, operationId, digest);
      if (prior) {
        await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
          effect_class: "CHAT", target_ref: turnId, outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return { receipt: { ...(prior as AiNativeTurnReceipt), replayed: true }, events: [] as AiNativeEvent[], sessionId: session.session_id };
      }
      const notRetryable = (message: string): never => {
        throw new AiNativeError("AI_NATIVE_TURN_NOT_RETRYABLE", message, 409);
      };
      if (session.status !== "ACTIVE") {
        throw new AiNativeError("AI_NATIVE_REVISION_CONFLICT", "This session is archived; start a new conversation.", 409);
      }
      const task = await tx.getTask(addressed.task_id);
      const agentTurn = addressed.role === "AGENT" ? addressed : await tx.agentTurnOfTask(addressed.task_id);
      const userTurn = addressed.role === "USER" ? addressed : await tx.userTurnOfTask(addressed.task_id);
      const last = await tx.latestAttemptOfTask(addressed.task_id);
      if (!task || !agentTurn || !userTurn || !last) throw AiNativeError.notFound("AI_NATIVE_TURN_NOT_FOUND");
      const latest = await tx.latestTask(session.session_id);
      for (const active of await tx.activeTasks(session.session_id)) {
        if (active.task_id !== task.task_id && BUSY_STATES.has(active.state)) {
          throw new AiNativeError("AI_NATIVE_TASK_BUSY", "Another task is still running in this session; stop it or wait before retrying.", 409);
        }
      }
      if (latest?.task_id !== task.task_id) notRetryable("A newer message replaced this turn; retry is offered on the latest turn only.");
      if (!RETRYABLE_TASK_STATES.has(task.state)) notRetryable(task.state === "FAILED"
        ? "This task failed and cannot be resumed; send a new message."
        : "This task is not waiting for a retry; there is nothing to retry.");
      if (!RETRYABLE_ATTEMPT_STATUSES.has(last.status)) notRetryable("The last attempt of this turn did not fail or stop; there is nothing to retry.");
      if (last.ordinal >= MAXIMUM_ATTEMPT_ORDINAL) notRetryable("This turn reached its attempt limit; send a new message.");

      const now = this.clock.now();
      // S7-B2 (DX-215, DX-218): with context v1 on, a retry is recompiled on the same binding and message (fresh packs and tool subset,
      // prefix change against the failed attempt, scope reset after a lost tool); off, the stored plan is reused as below (DX-30).
      const retryContext = unit && this.planner ? await tx.getContext(session.session_id, task.binding.context_revision) : null;
      if (unit && this.planner && !retryContext) throw AiNativeError.unavailable("The session context is not readable right now.");
      const prepared = unit && this.planner && retryContext ? await this.planner.prepare(unit, {
        session, context: retryContext, taskKind: task.kind, mode: task.binding.mode, currentMessage: userTurn.text ?? "", currentTaskId: task.task_id,
        previousAttempt: last,
        attachments: attachmentsOfPlan(last.context_plan), // S11-E1 (C1 leftover): the same message keeps its attachments
      }) : null;
      const attemptId = newAiNativeId("att");
      const attempt: AttemptRow = {
        attempt_id: attemptId,
        turn_id: agentTurn.turn_id,
        ordinal: last.ordinal + 1,
        bridge_version: null,
        request_key: `${agentTurn.turn_id}:${attemptId}`,
        status: "PENDING",
        terminal_reason: null,
        bridge_last_sequence: 0,
        started_at: null,
        ended_at: null,
        // Same binding, same message: the stored plan and its prefix are reused, not recompiled.
        prefix_fingerprint: last.prefix_fingerprint,
        context_plan: last.context_plan,
        // S7-B2: the v1 recompile replaces both (the fixture directive of the stored plan is kept).
        ...(prepared ? {
          prefix_fingerprint: prepared.precompiled.compiled.prefix_fingerprint,
          context_plan: {
            plan: prepared.precompiled.compiled.plan,
            token_estimates: prepared.precompiled.compiled.token_estimates,
            retained_turn_ids: prepared.precompiled.compiled.retained_turn_ids,
            fixture: (last.context_plan as { fixture?: unknown } | null)?.fixture ?? null,
            ...prepared.precompiled.extra,
          },
        } : {}),
      };
      await tx.insertAttempt(attempt);
      if (unit && prepared && this.planner) {
        await this.planner.commit(unit, prepared, { session, taskId: task.task_id, turnId: agentTurn.turn_id, attemptId, now });
      }
      await tx.updateTurn(agentTurn.turn_id, { status: "PENDING", text: null, completed_at: null });
      await tx.updateTask(task.task_id, { state: "RUNNING", state_reason: null, stopped_at: null, updated_at: now });
      const appended = await tx.appendEvents(session.session_id, [{
        task_id: task.task_id, turn_id: agentTurn.turn_id, attempt_id: attemptId,
        type: "task.state_changed",
        payload: { task_id: task.task_id, from: task.state, to: "RUNNING", reason_code: "USER_RETRY" },
      }], now);
      await tx.insertOutbox({
        outbox_id: newAiNativeId("obx"),
        session_id: session.session_id,
        kind: "TURN_START",
        payload: { attempt_id: attemptId },
        created_at: now,
        claimed_at: null,
        acked_at: null,
      });
      const current = (await tx.getTask(task.task_id)) as TaskRow;
      const receipt: AiNativeTurnReceipt = {
        schema_version: "ai_native.turn_receipt.v1",
        turn: toPublicTurn(userTurn),
        task: toPublicTask(current),
        attempt: toPublicAttempt(attempt),
        replayed: false,
      };
      await storeReceipt(tx, { workspaceId: session.workspace_id, idempotencyKey: request.idempotency_key, operationId,
        actorUserId: actor.actorUserId, digest, response: receipt, at: now });
      await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "CHAT", target_ref: agentTurn.turn_id, outcome: "APPLIED", reason_code: null, at: now });
      return { receipt, events: appended.map(toPublicEvent), sessionId: session.session_id };
    });
    this.fanout.publish(outcome.sessionId, outcome.events);
    if (!outcome.receipt.replayed) this.worker.kick();
    return outcome.receipt;
  }

  async control(actor: AiNativeActor, taskId: string, request: AiNativeTaskControlRequest): Promise<AiNativeTaskControlResult> {
    const operationId = "aiNativeTaskControlV1" as const;
    const digest = requestDigest(operationId, taskId, { ...request, idempotency_key: undefined });
    const outcome = await this.store.withActor({ actorUserId: actor.actorUserId }, "write", async (tx) => {
      const found = await tx.getTask(taskId);
      if (!found) throw AiNativeError.notFound("AI_NATIVE_TASK_NOT_FOUND");
      const session = await ownedSession(tx, actor.actorUserId, found.session_id, true).catch((error: unknown) => {
        throw error instanceof AiNativeError && error.status === 404 ? AiNativeError.notFound("AI_NATIVE_TASK_NOT_FOUND") : error;
      });
      const prior = await priorReceipt(tx, session.workspace_id, request.idempotency_key, operationId, digest);
      if (prior) {
        return { result: { ...(prior as AiNativeTaskControlResult), replayed: true }, events: [] as AiNativeEvent[], stopAttempt: null as string | null, sessionId: session.session_id,
          /* S10-B1 */ stopped: null as { workspaceId: string } | null };
      }
      const task = (await tx.getTask(taskId)) as TaskRow;
      const now = this.clock.now();
      let applied = false;
      let reason: string | null = null;
      let stopAttempt: string | null = null;
      const drafts: EventDraft[] = [];
      if (request.control !== "STOP") {
        reason = NOT_AVAILABLE_IN_ANX01[request.control];
        // S11-C2 (B4-F15-04): with research branches on, BRANCH points at the one branch write path; nothing is applied here.
        if (request.control === "BRANCH" && this.config.FEATURE_AI_NATIVE_BRANCHES === "true" && this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true") {
          reason = "BRANCH_USE_BRANCHES_CREATE";
        }
      } else if (TERMINAL_TASK_STATES.has(task.state)) {
        reason = "TASK_ALREADY_TERMINAL";
      } else {
        applied = true;
        const agentTurn = await tx.agentTurnOfTask(taskId);
        const attempt = await tx.latestAttemptOfTask(taskId);
        await tx.updateTask(taskId, { state: "STOPPED", state_reason: "USER_STOP", stopped_at: now, updated_at: now });
        if (agentTurn) {
          await tx.insertCheckpoint({
            checkpoint_id: newAiNativeId("chk"), task_id: taskId, turn_id: agentTurn.turn_id,
            attempt_id: attempt?.attempt_id ?? null, kind: "STOP", tool_call_id: null,
            payload: { control: "STOP", note_present: request.note !== undefined, effect: "MODEL_ATTEMPT_ONLY" }, created_at: now,
          });
        }
        for (const row of await tx.awaitingInteractions(session.session_id)) {
          if (row.task_id === taskId) await tx.updateInteraction(row.interaction_id, { status: "SUPERSEDED" });
        }
        drafts.push({
          task_id: taskId, turn_id: agentTurn?.turn_id ?? null, attempt_id: attempt?.attempt_id ?? null,
          type: "task.state_changed",
          payload: { task_id: taskId, from: task.state, to: "STOPPED", reason_code: "USER_STOP" },
        });
        stopAttempt = attempt && !["COMPLETED", "FAILED", "CANCELLED"].includes(attempt.status) ? attempt.attempt_id : null;
      }
      const appended = await tx.appendEvents(session.session_id, drafts, now);
      const current = (await tx.getTask(taskId)) as TaskRow;
      const result: AiNativeTaskControlResult = {
        schema_version: "ai_native.task_control.v1",
        task: toPublicTask(current),
        applied,
        reason_code: reason,
        replayed: false,
      };
      await storeReceipt(tx, { workspaceId: session.workspace_id, idempotencyKey: request.idempotency_key, operationId,
        actorUserId: actor.actorUserId, digest, response: result, at: now });
      await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "TASK_CONTROL", target_ref: taskId, outcome: applied ? "APPLIED" : "NOT_APPLIED", reason_code: reason, at: now });
      return { result, events: appended.map(toPublicEvent), stopAttempt, sessionId: session.session_id,
        /* S10-B1 */ stopped: applied ? { workspaceId: session.workspace_id } : null };
    });
    this.fanout.publish(outcome.sessionId, outcome.events);
    // The model attempt only. A QuantBT run is never touched by Stop (DX-05).
    if (outcome.stopAttempt) await this.gateway.stop(outcome.stopAttempt);
    // S10-B1 (BR-43, DX-294): the task's live analyses (never a QuantBT run); best effort, the STOP answer is unchanged.
    if (outcome.stopped && this.taskStop) {
      await this.taskStop.onTaskStopped({ actorUserId: actor.actorUserId, workspaceId: outcome.stopped.workspaceId, sessionId: outcome.sessionId, taskId })
        .catch(() => undefined);
    }
    return outcome.result;
  }

  async reply(actor: AiNativeActor, interactionId: string, request: AiNativeInteractionReplyRequest): Promise<AiNativeInteractionReplyResult> {
    const operationId = "aiNativeInteractionReplyV1" as const;
    const digest = requestDigest(operationId, interactionId, { ...request, idempotency_key: undefined });
    const outcome = await this.store.withActor({ actorUserId: actor.actorUserId }, "write", async (tx) => {
      const found = await tx.getInteraction(interactionId);
      if (!found) throw AiNativeError.notFound("AI_NATIVE_INTERACTION_NOT_FOUND");
      const session = await ownedSession(tx, actor.actorUserId, found.session_id, true).catch((error: unknown) => {
        throw error instanceof AiNativeError && error.status === 404 ? AiNativeError.notFound("AI_NATIVE_INTERACTION_NOT_FOUND") : error;
      });
      const prior = await priorReceipt(tx, session.workspace_id, request.idempotency_key, operationId, digest);
      if (prior) {
        return { result: { ...(prior as AiNativeInteractionReplyResult), replayed: true }, events: [] as AiNativeEvent[], continued: false, sessionId: session.session_id };
      }
      const interaction = await tx.lockInteraction(interactionId);
      const task = interaction ? await tx.getTask(interaction.task_id) : null;
      if (!interaction || !task) throw AiNativeError.notFound("AI_NATIVE_INTERACTION_NOT_FOUND");
      // S11-K2 (A: 5.5): an expired card is its own typed refusal; nothing is recorded.
      if (interaction.status === "EXPIRED") throw interactionExpiredError();
      if (interaction.status !== "AWAITING_USER" || request.revision !== interaction.revision || task.state !== "WAITING_INPUT") {
        throw new AiNativeError("AI_NATIVE_INTERACTION_SUPERSEDED", "This question was already answered or replaced; open the current one.", 409);
      }
      const now = this.clock.now(); // S11-K2 (A: 5.5): read before the TTL check (was after the answer validation)
      // S11-K2 (A: 5.5): past its TTL (the sweep has not run yet): expire it in this unit, then refuse 409 after the commit.
      const ttlMs = interactionTtlMs(this.config as unknown as Readonly<Record<string, unknown>>);
      if (interactionExpired(interaction, now, ttlMs)) {
        const expiredNow = await expireInteraction(tx, interaction, now, ttlMs);
        const appended = await tx.appendEvents(session.session_id, expiredNow.drafts, now);
        return { result: null, events: appended.map(toPublicEvent), continued: false, sessionId: session.session_id, expired: expiredNow.releaseAttemptId ?? "" };
      }
      const card = toPublicInteraction(interaction);
      validateAnswers(card, request.answers ?? [], request.skipped);
      const status = request.skipped ? "SKIPPED" as const : "ANSWERED" as const;
      if (interaction.kind === "APPROVAL") {
        // S3-B1 (DX-97): an approval answer grants (approve) or refuses (deny) exactly one analysis; no model continuation follows.
        await tx.updateInteraction(interactionId, {
          status,
          answer: { answers: request.skipped ? [] : request.answers ?? [], skipped: request.skipped },
          answered_by: actor.actorUserId,
          answered_at: now,
        });
        await tx.insertCheckpoint({
          checkpoint_id: newAiNativeId("chk"), task_id: task.task_id, turn_id: interaction.turn_id,
          attempt_id: interaction.attempt_id, kind: "INTERACTION", tool_call_id: null,
          payload: { interaction_id: interactionId, revision: interaction.revision, phase: status, effect: "GRANT_ONE_ANALYSIS" }, created_at: now,
        });
        await tx.updateTask(task.task_id, { state: "COMPLETED", state_reason: "ANALYSIS_APPROVAL_ANSWERED", updated_at: now });
        const appended = await tx.appendEvents(session.session_id, [
          {
            task_id: task.task_id, turn_id: interaction.turn_id, attempt_id: interaction.attempt_id,
            type: "interaction.answered",
            payload: { interaction_id: interactionId, revision: interaction.revision, status, answered_at_utc_ms: now },
          },
          {
            task_id: task.task_id, turn_id: interaction.turn_id, attempt_id: interaction.attempt_id,
            type: "task.state_changed",
            payload: { task_id: task.task_id, from: "WAITING_INPUT", to: "COMPLETED", reason_code: "ANALYSIS_APPROVAL_ANSWERED" },
          },
        ], now);
        const updated = await tx.getInteraction(interactionId);
        const agentTurn = await tx.getTurn(interaction.turn_id);
        const result: AiNativeInteractionReplyResult = {
          schema_version: "ai_native.interaction_reply.v1",
          interaction: toPublicInteraction(updated!),
          turn: agentTurn ? toPublicTurn(agentTurn) : null,
          replayed: false,
        };
        await storeReceipt(tx, { workspaceId: session.workspace_id, idempotencyKey: request.idempotency_key, operationId,
          actorUserId: actor.actorUserId, digest, response: result, at: now });
        await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
          effect_class: "ANALYZE_BOUNDED", target_ref: interactionId, outcome: "APPLIED", reason_code: null, at: now });
        return { result, events: appended.map(toPublicEvent), continued: false, approval: true, sessionId: session.session_id };
      }
      await tx.updateInteraction(interactionId, {
        status,
        answer: { answers: request.skipped ? [] : request.answers ?? [], skipped: request.skipped },
        answered_by: actor.actorUserId,
        answered_at: now,
      });
      await tx.insertCheckpoint({
        checkpoint_id: newAiNativeId("chk"), task_id: task.task_id, turn_id: interaction.turn_id,
        attempt_id: interaction.attempt_id, kind: "INTERACTION", tool_call_id: null,
        payload: { interaction_id: interactionId, revision: interaction.revision, phase: status, effect: "CONTEXT_ONLY" }, created_at: now,
      });
      // CONTEXT_ONLY: the task resumes conversation; no approval, plan, run or tool is granted.
      await tx.updateTask(task.task_id, { state: "RUNNING", state_reason: null, updated_at: now });
      const appended = await tx.appendEvents(session.session_id, [
        {
          task_id: task.task_id, turn_id: interaction.turn_id, attempt_id: interaction.attempt_id,
          type: "interaction.answered",
          payload: { interaction_id: interactionId, revision: interaction.revision, status, answered_at_utc_ms: now },
        },
        {
          task_id: task.task_id, turn_id: interaction.turn_id, attempt_id: interaction.attempt_id,
          type: "task.state_changed",
          payload: { task_id: task.task_id, from: "WAITING_INPUT", to: "RUNNING", reason_code: "USER_ANSWERED" },
        },
      ], now);
      await tx.insertOutbox({
        outbox_id: newAiNativeId("obx"),
        session_id: session.session_id,
        kind: "TURN_CONTINUE_INTERACTION",
        payload: { attempt_id: interaction.attempt_id, interaction_id: interactionId },
        created_at: now,
        claimed_at: null,
        acked_at: null,
      });
      const updated = await tx.getInteraction(interactionId);
      const agentTurn = await tx.getTurn(interaction.turn_id);
      const result: AiNativeInteractionReplyResult = {
        schema_version: "ai_native.interaction_reply.v1",
        interaction: toPublicInteraction(updated!),
        turn: agentTurn ? toPublicTurn(agentTurn) : null,
        replayed: false,
      };
      await storeReceipt(tx, { workspaceId: session.workspace_id, idempotencyKey: request.idempotency_key, operationId,
        actorUserId: actor.actorUserId, digest, response: result, at: now });
      await audit(tx, { workspace_id: session.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "CONTEXT_ONLY", target_ref: interactionId, outcome: "APPLIED", reason_code: null, at: now });
      return { result, events: appended.map(toPublicEvent), continued: true, approval: false, sessionId: session.session_id };
    });
    this.fanout.publish(outcome.sessionId, outcome.events);
    // S11-K2 (A: 5.5): the card expired in this unit (committed); release a held provider turn, then refuse typed.
    if ("expired" in outcome && typeof outcome.expired === "string") {
      if (outcome.expired !== "") await Promise.resolve((this.gateway as Partial<Pick<AgentGateway, "releaseExpired">>).releaseExpired?.(outcome.expired)).catch(() => undefined);
      throw interactionExpiredError();
    }
    if (outcome.continued) this.worker.kick();
    // S3-B1: after the approval answer committed, the handler creates the one approved analysis (deny creates nothing).
    if ("approval" in outcome && outcome.approval && this.approvals) await this.approvals.onApprovalAnswered(interactionId).catch(() => undefined);
    return outcome.result as AiNativeInteractionReplyResult; // S11-K2: null only on the expired path, which threw above
  }

  private async supersedeWaitingTask(tx: AiNativeTx, task: TaskRow, now: number): Promise<EventDraft[]> {
    for (const row of await tx.awaitingInteractions(task.session_id)) {
      if (row.task_id === task.task_id) await tx.updateInteraction(row.interaction_id, { status: "SUPERSEDED" });
    }
    await tx.updateTask(task.task_id, { state: "STOPPED", state_reason: "SUPERSEDED_BY_NEW_MESSAGE", stopped_at: now, updated_at: now });
    return [{
      task_id: task.task_id, turn_id: null, attempt_id: null,
      type: "task.state_changed",
      payload: { task_id: task.task_id, from: task.state, to: "STOPPED", reason_code: "SUPERSEDED_BY_NEW_MESSAGE" },
    }];
  }
}

/** Answers must fit the persisted card: known question and option ids, choice arity, free text only where allowed. */
export function validateAnswers(card: AiNativeInteraction, answers: readonly AiNativeInteractionAnswer[], skipped: boolean): void {
  const invalid = (message: string): never => {
    throw new AiNativeError("AI_NATIVE_INTERACTION_INVALID", message, 400);
  };
  if (skipped) {
    if (card.questions.some((question) => question.required)) invalid("A required question cannot be skipped.");
    return;
  }
  for (const answer of answers) {
    const question = card.questions.find((item) => item.id === answer.question_id);
    if (!question) return invalid("An answer names a question that is not on this card.");
    const optionIds = new Set(question.options.map((option) => option.id));
    if (answer.option_ids.some((id) => !optionIds.has(id))) invalid("An answer names an option that is not on this card.");
    if (question.type === "single_choice" && answer.option_ids.length > 1) invalid("A single-choice question takes one option.");
    if (question.type === "free_text" && answer.option_ids.length > 0) invalid("A free-text question takes no option.");
    if (answer.free_text !== null && !question.allow_free_text && question.type !== "free_text") invalid("This question does not take free text.");
  }
  for (const question of card.questions) {
    if (question.required && !answers.some((answer) => answer.question_id === question.id)) invalid("A required question has no answer.");
  }
}

/** S11-K2 (A: 5.5): the reply refusal of an expired question card. */
function interactionExpiredError(): AiNativeError {
  return new AiNativeError("AI_NATIVE_INTERACTION_EXPIRED", "This question expired without an answer; nothing was recorded. Send a new message to continue.", 409);
}
