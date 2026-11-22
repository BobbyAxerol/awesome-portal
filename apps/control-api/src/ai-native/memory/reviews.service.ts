/**
 * S7-B1 · review attempts (S7-1 `POST reviews`, S7-2 `GET reviews/{id}`;
 * DX-202, DX-203, Q-01, Q-16).
 *
 * A review request is a user request: membership, session ownership, scope
 * resolution, idempotent replay, the attempt cap per (session, scope) and the
 * busy rule are checked in a read unit; the evidence readiness of every
 * scoped run is read through the scope-only finding-check port (bounded,
 * outside any transaction); then one write unit (session row locked, every
 * check repeated) opens a REVIEW task with its turns, first attempt and
 * outbox `TURN_START` through the shared `openAgentTurn`, writes the
 * `review_attempts` row (next ordinal of the scope), the receipt, an
 * `ANALYZE_BOUNDED` audit and `snapshot.invalidated` (`REVIEW_CHANGED`). The
 * existing turn worker runs the model exchange later without a Portal user.
 * A retry is a new attempt (ordinal + 1), never a rerun: nothing here touches
 * an experiment, plan, approval, command or QuantBT run.
 *
 * State is derived on read (`readout.logic` `attemptState`), never stored.
 */

import { sessionBindingOf, type AiNativeRequestAuthority } from "../authority/session-authority"; // A3-E
import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { AI_NATIVE_CONTEXT_PLANNER, type AiNativeContextPlanner } from "../context/context-planner"; // S7-B2-F1
import { audit, openAgentTurn, ownedSession, priorReceipt, requestDigest, storeReceipt } from "../commands";
import { AiNativeEventsFanout } from "../events.fanout";
import { approvalWithRevocation, batchViewOf, readBatchNodeFacts } from "../experiments/batch.read";
import { toolsForMode } from "../gateway/policy";
// S11-E1 (B2 leftover): the ANX-01 review fallback catalog follows the deployment config like the chat catalog (F6-06).
import { toolsForConfig, type ToolDefinition } from "../gateway/policy";
import type { AiNativeSessionMode } from "../session.contract";
import { AiNativeTurnWorker } from "../gateway/turn-worker";
import { newAiNativeId } from "../ids";
import { toPublicEvent } from "../projection";
import type { AiNativeEvent } from "../session.contract";
import {
  AiNativeReviewAttemptReceiptSchema,
  AiNativeReviewAttemptSchema,
  type AiNativeReviewAttempt,
  type AiNativeReviewAttemptReceipt,
  type AiNativeReviewRequest,
  type AiNativeReviewScope,
} from "./memory.contract";
import { AiNativeMemoryError } from "./memory.http";
import { AI_NATIVE_FINDING_CHECK, type AiNativeFindingCheckPort } from "./memory.ports";
import { parseToolCard, recentSessionEvents } from "./memory.read";
import { AI_NATIVE_MEMORY_READ_LIMITS, AI_NATIVE_MEMORY_STORE, type AiNativeMemoryStore, type AiNativeMemoryUnit } from "./memory.store";
import { attemptState, evidenceFactsOfAttempts, evidenceFactsOfEvents, factsOfLane, isAvailable, nodeRun, REVIEW_EVIDENCE_LANE, reviewScopeKey } from "./readout.logic";

const BUSY_STATES = new Set(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
const OPERATION_ID = "aiNativeReviewRequestV1" as const;

function scopeInvalid(message = "The review scope is not readable in this session."): AiNativeError {
  return new AiNativeError("REVIEW_SCOPE_INVALID", message, 422);
}

/** The user turn text: the action label and scope ids, composed server-side (never model text). */
export function reviewTurnText(scope: AiNativeReviewScope, ordinal: number): string {
  const parts = [ordinal === 1 ? "Request review" : `Retry review (attempt ${ordinal})`];
  if (scope.experiment_id) parts.push(`experiment ${scope.experiment_id}`);
  if (scope.plan_revision_id) parts.push(`plan ${scope.plan_revision_id}`);
  if (scope.node_id) parts.push(`node ${scope.node_id}`);
  parts.push(`runs ${scope.run_ids.join(", ")}`);
  return `${parts.join(" · ")} · Read canonical evidence for this review scope, then use reviews.submit to store source-checked proposed findings. After its committed receipt arrives, acknowledge the proposal and end the turn. Do not approve, dispatch or rerun QuantBT, and do not accept findings or upgrade claims. Missing evidence is an absence, never an invented value.`;
}

@Injectable()
export class AiNativeReviewsService {
  constructor(
    @Inject(AI_NATIVE_MEMORY_STORE) private readonly store: AiNativeMemoryStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_FINDING_CHECK) private readonly findings: AiNativeFindingCheckPort | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
    @Optional() @Inject(AiNativeTurnWorker) private readonly worker: Pick<AiNativeTurnWorker, "kick"> | null = null,
    @Optional() @Inject(CONTROL_API_CONFIG)
    private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT" | "FEATURE_AI_NATIVE_REVIEWS" | "AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE"> | null = null,
    /* S7-B2-F1 (BR-92): the context v1 planner; absent or its flag off → the ANX-01 compile. */
    @Optional() @Inject(AI_NATIVE_CONTEXT_PLANNER) private readonly planner: AiNativeContextPlanner | null = null,
  ) {}

  enabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_READOUT === "true" && this.config.FEATURE_AI_NATIVE_REVIEWS === "true";
  }

  attemptLimit(): number {
    return this.config?.AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE ?? 3;
  }

  /** S7-1: 202 with a new attempt, or 200 with the stored receipt of an identical earlier request (`replayed`). */
  async request(actor: { actorUserId: string; authority?: AiNativeRequestAuthority }, workspaceId: string, request: AiNativeReviewRequest): Promise<AiNativeReviewAttemptReceipt> {
    if (!this.enabled()) throw new AiNativeError("AI_NATIVE_REVIEWS_NOT_ENABLED", "AI Native resource was not found.", 404);
    const unitScope = { actorUserId: actor.actorUserId, workspaceId };
    const digest = requestDigest(OPERATION_ID, request.session_id, { ...request, idempotency_key: undefined });
    const resolved = await this.store.withActor(unitScope, "read", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, request.session_id);
      if (session.workspace_id !== workspaceId) throw AiNativeError.notFound();
      const prior = await priorReceipt(unit.session, workspaceId, request.idempotency_key, OPERATION_ID, digest);
      if (prior) return { replay: AiNativeReviewAttemptReceiptSchema.parse({ ...prior, replayed: true }), scope: null };
      const scope = await this.resolveScope(unit, workspaceId, request);
      await this.assertAdmissible(unit, request.session_id, scope);
      return { replay: null, scope };
    });
    if (resolved.replay || !resolved.scope) return resolved.replay as AiNativeReviewAttemptReceipt;
    const { scope } = resolved;

    // Evidence readiness (DX-202): one bounded scope-only read per run, before the transaction; nothing written when none is AVAILABLE.
    if (!this.findings) throw AiNativeError.unavailable("The Evidence Hub readiness read is not available here; nothing was requested.");
    const evidenceRead = await this.findings.evidenceRead({ actorUserId: actor.actorUserId, workspaceId }, scope.run_ids);
    if (!evidenceRead.some((read) => isAvailable(read))) {
      throw new AiNativeMemoryError("REVIEW_EVIDENCE_NOT_READY", "No scoped run has evidence available yet; nothing was requested.", 409, { evidence_read: evidenceRead });
    }

    const outcome = await this.store.withActor(unitScope, "write", async (unit) => {
      const session = await ownedSession(unit.session, actor.actorUserId, request.session_id, true);
      const prior = await priorReceipt(unit.session, workspaceId, request.idempotency_key, OPERATION_ID, digest);
      if (prior) return { receipt: AiNativeReviewAttemptReceiptSchema.parse({ ...prior, replayed: true }), events: [] as AiNativeEvent[] };
      const ordinal = await this.assertAdmissible(unit, request.session_id, scope);
      const context = await unit.session.getContext(request.session_id, session.context_revision);
      if (!context) throw AiNativeError.unavailable("The session context is not readable right now.");
      const now = this.clock.now();
      const reviewId = newAiNativeId("rvw");
      // S7-B2-F1 (BR-92): under FEATURE_AI_NATIVE_CONTEXT_V1 the REVIEW packs and the REVIEW tool subset (compaction not evaluated here).
      const text = reviewTurnText(scope, ordinal);
      const previousTask = this.planner?.enabled() ? await unit.session.latestTask(request.session_id) : null;
      const prepared = this.planner?.enabled() ? await this.planner.prepare(unit, {
        session, context, taskKind: "REVIEW", mode: session.mode, currentMessage: text, currentTaskId: null,
        previousAttempt: previousTask ? await unit.session.latestAttemptOfTask(previousTask.task_id) : null,
      }) : null;
      const opened = await openAgentTurn(unit.session, {
        sessionId: request.session_id,
        actorUserId: actor.actorUserId,
        kind: "REVIEW",
        mode: session.mode,
        context,
        clientMessageId: `rvw.${reviewId}`,
        text,
        tools: prepared?.tools ?? reviewFallbackTools(session.mode, this.config).map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref })),
        fixture: null,
        now,
        ...(prepared ? { precompiled: prepared.precompiled } : {}),
        authorityBinding: sessionBindingOf(actor.authority, actor.actorUserId, workspaceId, now), // A3-E (A3 §10.1)
      });
      // S10-B2 (F10-04): the compaction this review turn's plan decided and its PROMPT rows, in this transaction (like a chat send).
      if (prepared && this.planner) {
        await this.planner.commit(unit, prepared, { session, taskId: opened.task.task_id, turnId: opened.agentTurn.turn_id, attemptId: opened.attempt.attempt_id, now });
      }
      await unit.memory.insertReviewAttempt({
        review_id: reviewId,
        workspace_id: workspaceId,
        session_id: request.session_id,
        task_id: opened.task.task_id,
        turn_id: opened.agentTurn.turn_id,
        scope,
        scope_key: reviewScopeKey(scope),
        ordinal,
        evidence_read: evidenceRead,
        actor_user_id: actor.actorUserId,
        created_at_utc_ms: now,
      });
      const appended = await unit.session.appendEvents(request.session_id, [
        ...opened.drafts,
        { task_id: opened.task.task_id, turn_id: opened.agentTurn.turn_id, attempt_id: opened.attempt.attempt_id, type: "snapshot.invalidated",
          payload: { snapshot_revision: session.snapshot_revision + 1, reason_code: "REVIEW_CHANGED" } },
      ], now);
      const receipt = AiNativeReviewAttemptReceiptSchema.parse({
        schema_version: "ai_native.review_attempt.v1",
        review_id: reviewId,
        ordinal,
        task_id: opened.task.task_id,
        turn_id: opened.agentTurn.turn_id,
        state: "GENERATING",
        quantbt_runs_created: 0,
        replayed: false,
      });
      await storeReceipt(unit.session, { workspaceId, idempotencyKey: request.idempotency_key, operationId: OPERATION_ID, actorUserId: actor.actorUserId, digest, response: receipt, at: now });
      await audit(unit.session, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION_ID, effect_class: "ANALYZE_BOUNDED",
        target_ref: reviewId, outcome: "APPLIED", reason_code: null, at: now });
      return { receipt, events: appended.map(toPublicEvent) };
    });
    if (outcome.events.length > 0) this.fanout?.publish(request.session_id, outcome.events);
    if (!outcome.receipt.replayed) this.worker?.kick();
    return outcome.receipt;
  }

  /** S7-2: one attempt with its derived state (neutral 404 for a foreign or missing attempt). */
  async get(actor: { actorUserId: string }, workspaceId: string, reviewId: string): Promise<{ body: AiNativeReviewAttempt; etag: string }> {
    if (!this.enabled()) throw new AiNativeError("AI_NATIVE_REVIEWS_NOT_ENABLED", "AI Native resource was not found.", 404);
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const attempt = await unit.memory.getReviewAttempt(reviewId);
      if (!attempt || attempt.workspace_id !== workspaceId) throw AiNativeError.notFound();
      await ownedSession(unit.session, actor.actorUserId, attempt.session_id);
      const { events } = await recentSessionEvents(unit.session, attempt.session_id);
      const attempts = await unit.memory.reviewAttemptsOfSession(attempt.session_id, AI_NATIVE_MEMORY_READ_LIMITS.attemptsPerSession);
      // A3-C (A3 §8.2): the attempt's lane only, so a current-source revision never makes a historical review STALE.
      const facts = factsOfLane([...evidenceFactsOfEvents(events, parseToolCard), ...evidenceFactsOfAttempts(attempts)], attempt.scope.lane ?? REVIEW_EVIDENCE_LANE);
      const output = (await unit.memory.reviewOutputsOf([reviewId]))[0] ?? null;
      const turn = await unit.session.getTurn(attempt.turn_id);
      const derived = attemptState({ attempt, output, turnStatus: turn?.status ?? null, facts });
      const body = AiNativeReviewAttemptSchema.parse({
        schema_version: "ai_native.review_attempt_detail.v1",
        review_id: attempt.review_id,
        session_id: attempt.session_id,
        task_id: attempt.task_id,
        turn_id: attempt.turn_id,
        ordinal: attempt.ordinal,
        scope: attempt.scope,
        evidence_read: attempt.evidence_read,
        state: derived.state,
        state_reason_code: derived.reason,
        output: derived.state === "READY" || derived.state === "STALE" ? output?.body ?? null : null,
        created_at_utc_ms: attempt.created_at_utc_ms,
      });
      return { body, etag: `"an-review-${attempt.review_id}-${derived.state}-${output ? 1 : 0}-${turn?.status ?? "NONE"}"` };
    });
  }

  /** Cap (409 `REVIEW_BUDGET_EXHAUSTED`, nothing written) and busy rule (409 `AI_NATIVE_TASK_BUSY`); the next ordinal of the scope. */
  private async assertAdmissible(unit: AiNativeMemoryUnit, sessionId: string, scope: AiNativeReviewScope): Promise<number> {
    const attempts = await unit.memory.reviewAttemptsOfScope(sessionId, reviewScopeKey(scope));
    const limit = this.attemptLimit();
    if (attempts.length >= limit) {
      throw new AiNativeMemoryError("REVIEW_BUDGET_EXHAUSTED", "This scope used every review attempt it has; nothing was requested.", 409, { budget: { used: attempts.length, limit } });
    }
    for (const active of await unit.session.activeTasks(sessionId)) {
      if (BUSY_STATES.has(active.state)) throw new AiNativeError("AI_NATIVE_TASK_BUSY", "A task is still running in this session; stop it or wait before requesting a review.", 409);
    }
    return (attempts[attempts.length - 1]?.ordinal ?? 0) + 1;
  }

  /** The server-side scope: an experiment of this session (its head, a node of it, its linked or reused runs), or readable runs. */
  private async resolveScope(unit: AiNativeMemoryUnit, workspaceId: string, request: AiNativeReviewRequest): Promise<AiNativeReviewScope> {
    const { experiment_id: experimentId, node_id: nodeId, run_ids: runIds } = request.scope;
    if (experimentId !== undefined) {
      const experiment = await unit.experiments.getExperiment(experimentId);
      if (!experiment || experiment.workspace_id !== workspaceId || experiment.session_id !== request.session_id) throw scopeInvalid();
      const head = await unit.experiments.headPlanRevision(experimentId);
      if (!head) throw scopeInvalid("The experiment has no plan revision to review.");
      const facts = await readBatchNodeFacts(unit.experiments, head);
      if (nodeId !== undefined && !facts.nodes.some((node) => node.node_id === nodeId)) throw scopeInvalid();
      const revoked = await approvalWithRevocation(unit.experiments, head.plan_revision_id);
      const controls = await unit.experiments.controlsOfExperiment(experimentId, 64);
      const view = batchViewOf({ plan: head, facts, approval: revoked.approval, revokedAtUtcMs: revoked.revokedAtUtcMs, controls, nowUtcMs: this.clock.now() });
      const bound = [...new Set(view.views.filter((item) => nodeId === undefined || item.node_id === nodeId).map((item) => nodeRun(item)?.run_id)
        .filter((id): id is string => typeof id === "string"))];
      const selected = runIds !== undefined ? runIds : bound;
      if (runIds !== undefined && runIds.some((id) => !bound.includes(id))) throw scopeInvalid("A named run is not a run of this experiment.");
      if (selected.length === 0) {
        throw new AiNativeMemoryError("REVIEW_EVIDENCE_NOT_READY", "No run of this scope exists yet; nothing was requested.", 409, { evidence_read: [] });
      }
      return { experiment_id: experimentId, plan_revision_id: head.plan_revision_id, node_id: nodeId ?? null, run_ids: [...new Set(selected)].slice(0, 9), lane: REVIEW_EVIDENCE_LANE };
    }
    if (nodeId !== undefined || runIds === undefined) throw scopeInvalid("Name an experiment or the runs to review.");
    const session = await unit.session.getSession(request.session_id);
    const context = session ? await unit.session.getContext(request.session_id, session.context_revision) : null;
    const pinned = new Set((context?.pinned_refs ?? []).filter((ref) => ref.ref_kind === "RUN").map((ref) => ref.ref));
    const commandIds = (await unit.experiments.commandsOfSession(workspaceId, request.session_id)).map((row) => row.command_id);
    const linked = new Set(commandIds.length > 0 ? (await unit.experiments.commandStates(commandIds)).flatMap((row) => (row.run_id ? [row.run_id] : [])) : []);
    if (runIds.some((id) => !pinned.has(id) && !linked.has(id))) throw scopeInvalid("A named run is not pinned or linked in this session.");
    return { experiment_id: null, plan_revision_id: null, node_id: null, run_ids: [...new Set(runIds)], lane: REVIEW_EVIDENCE_LANE };
  }
}

/**
 * S11-E1 (B2 leftover, F6-06 / BR-41): the catalog an ANX-01 review turn offers — `toolsForConfig` of the deployment
 * (no analysis tools while FEATURE_AI_NATIVE_ANALYSIS is "false"); no config (unit wirings) keeps `toolsForMode` byte for byte.
 * The materializer accepts both lists (`anx01ToolCandidates`).
 */
export function reviewFallbackTools(mode: AiNativeSessionMode, config: Readonly<Record<string, unknown>> | null): ToolDefinition[] {
  return config ? toolsForConfig(mode, config, "REVIEW") : toolsForMode(mode, "REVIEW");
}
