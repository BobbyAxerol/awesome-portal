/**
 * S11-B5 (BR-76) · route `POST experiments/{experimentId}/continuation`
 * (`aiNativeExperimentContinuationV1`, `experiments.start_continuation` /
 * `experiments.stop_continuation`): the approving person's consent to let the
 * remaining EXECUTE nodes of the approved head run one at a time without a
 * click, and the way to take it back.
 *
 * One transaction under the experiment lock: idempotent replay, the owner's
 * experiment, the head revision named by the request (409
 * `PLAN_SUPERSEDED`), a batch head with an approval of the reader (a probe
 * or no approval → 409 `CONTROL_NOT_APPLICABLE`; another approver → the
 * neutral 403), the expected seq (409 `CONTROL_SEQ_CONFLICT` with
 * `details.current_control_seq` = the continuation seq), then:
 * - START: the own gates (409 `APPROVAL_EXPIRED` / `APPROVAL_REVOKED` /
 *   `DISPATCH_PAUSED`), the upstream dependency flags (409
 *   `DISPATCH_DEPENDENCY_REQUIRED`), not already running (409
 *   `CONTROL_NOT_APPLICABLE` + `details.continuation`), a node still waiting
 *   (409 `NOTHING_TO_DISPATCH`) and the run budget (409
 *   `RUN_BUDGET_EXHAUSTED`) → one START row;
 * - STOP: a running continuation (else 409 `CONTROL_NOT_APPLICABLE`) → one
 *   STOP row `USER_STOPPED`.
 * After the commit one `snapshot.invalidated`; the receipt is the
 * continuation derived right after the write.
 *
 * What it never does: dispatch (each step is a route 12 request of the page
 * that holds the session, Q-02), cancel or touch a run or a command, approve,
 * extend an approval, keep a PortalUser, or call upstream.
 */

import { grantBindingOf, type AiNativeRequestAuthority } from "../../authority/session-authority"; // A3-E
import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { requestDigest, type AiNativeOperationId } from "../../commands";
import { newAiNativeId } from "../../ids";
import { isBatchSpec, runBudgetOf } from "../batch.logic";
import { CONTINUATION_USER_STOPPED, continuationRunning } from "../continuation.logic";
import { readContinuation } from "../continuation.read";
import {
  AiNativeBatchContinuationReceiptSchema,
  type AiNativeBatchContinuation,
  type AiNativeBatchContinuationReceipt,
  type AiNativeBatchContinuationRequest,
} from "../experiments.contract";
import { ControlSeqConflict, DispatchDependencyRequired, RunBudgetExhausted } from "../experiments.errors";
import { AiNativeExperimentsService, writableExperiment } from "../experiments.service";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  AiNativeExperimentsConcurrentWrite,
  experimentNotReadable,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type BatchContinuationRow,
} from "../experiments.store";
import { ContinuationNotApplicable, controlNotApplicable, gateError, nothingToDispatch } from "./dispatch.errors";
import type { DispatchActor } from "./dispatcher.service";
import { dispatchGateRefusal, readGateFacts } from "./gates";
import { AiNativeBatchRunnerService } from "./batch-runner.service"; // S12-P2A

const OPERATION: Extract<AiNativeOperationId, "aiNativeExperimentContinuationV1"> = "aiNativeExperimentContinuationV1";

@Injectable()
export class AiNativeBatchContinuationService {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Partial<Pick<ControlApiConfig, "AI_NATIVE_BATCH_RUN_BUDGET">>,
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate" | "missingDependencyFlags"> | null = null,
    /* S12-P2A (QF-04-14): the durable runner, kicked after a START commits (absent → the page-driven S11-B5 path only). */
    @Optional() @Inject(AiNativeBatchRunnerService) private readonly runner: Pick<AiNativeBatchRunnerService, "kick"> | null = null,
  ) {}

  private budgetLimit(): number {
    return this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8;
  }

  async continuation(actor: DispatchActor, experimentId: string, request: AiNativeBatchContinuationRequest,
    /* A3-E (A3 §10.2): the Portal session of the START request; its START pins a DURABLE_GRANT (absent → no grant row, DX-323 only). */
    authority?: AiNativeRequestAuthority)
    : Promise<{ receipt: AiNativeBatchContinuationReceipt; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(OPERATION, experimentId, body);
    let outcome: { replayed: boolean; sessionId: string | null };
    try {
      outcome = await this.store.withActor(actor, "write", async (tx) => {
        await tx.lockExperiment(experimentId);
        if (await this.prior(tx, actor, key, digest)) return { replayed: true, sessionId: null };
        const experiment = await writableExperiment(tx, actor, experimentId);
        const head = await tx.headPlanRevision(experimentId);
        if (!head || head.plan_revision_id !== body.plan_revision_id) throw gateError("PLAN_SUPERSEDED");
        if (!isBatchSpec(head.spec)) throw controlNotApplicable("A single probe has no remaining node to continue; nothing was changed.");
        const approval = await tx.approvalOfPlanRevision(head.plan_revision_id);
        if (!approval) throw controlNotApplicable("The current plan has no approval yet; approve it first. Nothing was changed.");
        if (approval.actor_user_id !== actor.actorUserId) throw experimentNotReadable(403);
        const now = this.clock.now();
        const current = await readContinuation(tx, experiment, now, this.budgetLimit());
        if (!current) throw controlNotApplicable("The current plan has no remaining node to continue; nothing was changed.");
        if (body.expected_continuation_seq !== current.seq) throw new ControlSeqConflict(current.seq);
        let row: BatchContinuationRow;
        if (body.action === "START") {
          const refusal = dispatchGateRefusal(await readGateFacts(tx, approval), now);
          if (refusal) throw gateError(refusal);
          const missing = this.experiments?.missingDependencyFlags() ?? [];
          if (missing.length > 0) throw new DispatchDependencyRequired(missing);
          if (continuationRunning(current) && current.approval_id === approval.approval_id) {
            throw new ContinuationNotApplicable(current, "This batch is already continuing; nothing was changed.");
          }
          const fresh = await this.preview(tx, experiment, approval.approval_id, head.plan_revision_id, now);
          if (fresh.state === "DONE") throw nothingToDispatch();
          if (fresh.state === "STOPPED" && fresh.reason_code === "RUN_BUDGET_EXHAUSTED") {
            const budget = await tx.runBudgetFacts(actor.workspaceId, experiment.session_id ? { sessionId: experiment.session_id } : { experimentId });
            throw new RunBudgetExhausted(runBudgetOf(budget, now, this.budgetLimit()), 1);
          }
          if (fresh.state !== "ACTIVE" && fresh.state !== "HELD") throw new ContinuationNotApplicable(fresh, "This batch cannot continue now; nothing was changed.");
          const continuationId = newAiNativeId("bcn");
          const grant = grantBindingOf({ authority, actorUserId: actor.actorUserId, workspaceId: actor.workspaceId, approvalId: approval.approval_id,
            continuationId, approvalExpiresAtUtcMs: approval.expires_at_utc_ms, nowUtcMs: now }); // A3-E
          row = { continuation_id: continuationId, workspace_id: actor.workspaceId, experiment_id: experimentId, approval_id: approval.approval_id,
            plan_revision_id: head.plan_revision_id, seq: current.seq + 1, action: "START", reason_code: null, actor_user_id: actor.actorUserId, at_utc_ms: now,
            ...(grant ? { authority_binding: grant } : {}) };
        } else {
          if (!continuationRunning(current) || current.approval_id !== approval.approval_id) {
            throw new ContinuationNotApplicable(current, "This batch is not continuing; nothing was changed.");
          }
          row = { continuation_id: newAiNativeId("bcn"), workspace_id: actor.workspaceId, experiment_id: experimentId, approval_id: approval.approval_id,
            plan_revision_id: head.plan_revision_id, seq: current.seq + 1, action: "STOP", reason_code: CONTINUATION_USER_STOPPED, actor_user_id: actor.actorUserId,
            at_utc_ms: now };
        }
        await tx.insertContinuation(row);
        await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: OPERATION, actor_user_id: actor.actorUserId,
          request_digest: digest, response: { continuation_id: row.continuation_id }, created_at_utc_ms: now });
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION,
          effect_class: body.action === "START" ? "APPROVE_DISPATCH" : "TASK_CONTROL", target_ref: experimentId, outcome: "APPLIED",
          reason_code: body.action === "START" ? "CONTINUATION_START" : "CONTINUATION_STOP", created_at: now });
        return { replayed: false, sessionId: experiment.session_id };
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      // A concurrent START / STOP won the seq (or the same key won the receipt): the receipt of that key, else the seq as it is now.
      const answer = await this.store.withActor(actor, "read", async (tx) => {
        const prior = await this.prior(tx, actor, key, digest);
        const experiment = await tx.getExperiment(experimentId);
        const current = experiment ? await readContinuation(tx, experiment, this.clock.now(), this.budgetLimit()) : null;
        return { prior, seq: current?.seq ?? 0 };
      });
      if (!answer.prior) throw new ControlSeqConflict(answer.seq);
      outcome = { replayed: true, sessionId: null };
    }
    if (outcome.sessionId) await this.experiments?.invalidate(actor, outcome.sessionId);
    if (!outcome.replayed && body.action === "START") this.runner?.kick(); // S12-P2A: the runner steps without waiting for its next tick
    return { receipt: await this.receipt(actor, experimentId, outcome.replayed), replayed: outcome.replayed };
  }

  /** What the continuation would read with a START of this approval now (no row is written). */
  private async preview(tx: AiNativeExperimentsTx, experiment: Parameters<typeof readContinuation>[1], approvalId: string, planRevisionId: string, now: number)
    : Promise<AiNativeBatchContinuation> {
    const start: BatchContinuationRow = { continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", workspace_id: experiment.workspace_id, experiment_id: experiment.experiment_id,
      approval_id: approvalId, plan_revision_id: planRevisionId, seq: 1, action: "START", reason_code: null, actor_user_id: "preview", at_utc_ms: now };
    const derived = await readContinuation(tx, experiment, now, this.budgetLimit(), [start]);
    if (!derived) throw AiNativeError.unavailable("The continuation could not be read; nothing was changed.");
    return derived;
  }

  private async prior(tx: AiNativeExperimentsTx, actor: DispatchActor, key: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== OPERATION || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }

  private async receipt(actor: DispatchActor, experimentId: string, replayed: boolean): Promise<AiNativeBatchContinuationReceipt> {
    const continuation = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await tx.getExperiment(experimentId);
      if (!experiment || experiment.workspace_id !== actor.workspaceId) throw experimentNotReadable();
      return readContinuation(tx, experiment, this.clock.now(), this.budgetLimit());
    });
    if (!continuation) throw AiNativeError.unavailable("The continuation could not be read; read the experiment again.");
    return AiNativeBatchContinuationReceiptSchema.parse({ schema_version: "ai_native.batch_continuation.v1", continuation, replayed });
  }
}
