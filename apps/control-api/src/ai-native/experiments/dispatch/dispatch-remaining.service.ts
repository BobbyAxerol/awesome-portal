/**
 * S6-B2 · route 12 `POST experiments/{experimentId}/dispatch` (`Run the rest`,
 * `aiNativeExperimentDispatchRemainingV1`, DX-173; lead answers Q-01, Q-02).
 *
 * One node per user request, synchronous like approve:
 * 1. the upstream dependency flags (REAL, 409 `DISPATCH_DEPENDENCY_REQUIRED`);
 *    an idempotent replay answers the stored dispatch (200);
 * 2. eligibility, read before and again inside the transaction: the owner's
 *    experiment, the requested revision is the head (409 `PLAN_SUPERSEDED`),
 *    the head has an approval (else 409 `NOTHING_TO_DISPATCH`), the own gates
 *    (409 `APPROVAL_REVOKED` / `APPROVAL_EXPIRED` / `DISPATCH_PAUSED`), the
 *    first EXECUTE node of the approval in dispatch order with no command or
 *    a READY command never sent and no live lease (else 409
 *    `NOTHING_TO_DISPATCH`), the session run budget (409
 *    `RUN_BUDGET_EXHAUSTED`);
 * 3. the pacing verdict inside the request (`pacing.service.ts`), DEFER → 409
 *    `DISPATCH_PACING_ACTIVE` with the active run ids;
 * 4. one transaction under the experiment lock (then the command lock):
 *    eligibility again, the active command set re-read (a candidate the
 *    verdict never observed → 409 `DISPATCH_PACING_ACTIVE`), then the
 *    command minted (READY, lease, fencing token 1) or the deferred READY
 *    command's lease taken (token + 1), the `pcr_` DISPATCH receipt, the
 *    idempotency receipt and the audit row;
 * 5. after the commit one `snapshot.invalidated`, then the shared synchronous
 *    dispatch (`dispatch-now.ts`, the dispatcher re-checks the gates at D0
 *    and D3) → `202 · dispatch intent · not a run` with the command as it is.
 * A refusal writes nothing.
 *
 * S11-B5 (BR-76): with `continuation_id` the request is a step of the
 * approving person's consented continuation, sent by the page without a
 * click; step 2 then also requires that continuation to be the experiment's
 * ACTIVE one for this approval (409 `CONTROL_NOT_APPLICABLE` +
 * `details.continuation` otherwise, read again in the claim transaction),
 * and the answer carries the continuation after the step. Everything else
 * (gates, pacing, budget, one node, the node's own client intent) is the
 * same path as a click.
 *
 * What it never does: dispatch a second node, continue the batch after the
 * response, keep the PortalUser, mint a command for a REUSE / CARRIED /
 * SKIPPED node, read a manual run, or claim anything about other actors.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import type { PortalUser } from "../../../domain";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { requestDigest, type AiNativeOperationId } from "../../commands";
import { newAiNativeId } from "../../ids";
import { runBudgetOf } from "../batch.logic";
import { readBatchNodeFacts } from "../batch.read";
import {
  AI_NATIVE_APPROVAL_RECEIPT_LABEL,
  AI_NATIVE_EXPERIMENT_LIMITS,
  AiNativeDispatchRemainingResultSchema,
  type AiNativeDispatchRemainingRequest,
  type AiNativeDispatchRemainingResult,
  type AiNativeDispatchRequestOutcome,
} from "../experiments.contract";
import { DispatchDependencyRequired, RunBudgetExhausted } from "../experiments.errors";
import { latestStateOf, toApproval, toCommandSummary } from "../experiments.logic";
import { AI_NATIVE_DISPATCH_PACING, UnavailablePacing, type AiNativeDispatchPacing, type AiNativePacingVerdict } from "../experiments.ports";
import { AiNativeExperimentsService, writableExperiment } from "../experiments.service";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  AiNativeExperimentsConcurrentWrite,
  experimentNotReadable,
  planNotReadable,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type ApprovalRow,
  type CommandRow,
  type PlanNodeRow,
} from "../experiments.store";
import { dispatchWithinRequest } from "./dispatch-now";
import type { AiNativeAuthorityBinding } from "../../authority/session-authority"; // W2A
import { gateError, nothingToDispatch, pacingDeferred, pacingReceiptRow } from "./dispatch.errors";
import { ContinuationNotApplicable } from "./dispatch.errors"; // S11-B5
import { readContinuation } from "../continuation.read"; // S11-B5
import { AiNativeDispatcherService, leaseLive, type DispatchActor } from "./dispatcher.service";
import { dispatchGateRefusal, readGateFacts } from "./gates";
import { boundedPacingVerdict, type PacingConfig } from "./pacing.service";

const OPERATION: Extract<AiNativeOperationId, "aiNativeExperimentDispatchRemainingV1"> = "aiNativeExperimentDispatchRemainingV1";

export type DispatchRemainingConfig = PacingConfig & Partial<Pick<ControlApiConfig, "AI_NATIVE_BATCH_RUN_BUDGET">>;

/** The node route 12 dispatches now, with its approval and (when one was minted and deferred) its READY command. */
export interface EligibleNode {
  approval: ApprovalRow;
  node: PlanNodeRow;
  command: CommandRow | null;
  sessionId: string | null;
}

@Injectable()
export class AiNativeDispatchRemainingService {
  private readonly pacing: AiNativeDispatchPacing;

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: DispatchRemainingConfig,
    @Inject(AiNativeDispatcherService) private readonly dispatcher: AiNativeDispatcherService,
    @Optional() @Inject(AI_NATIVE_DISPATCH_PACING) pacing: AiNativeDispatchPacing | null = null,
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate"> | null = null,
  ) {
    this.pacing = pacing ?? new UnavailablePacing();
  }

  async dispatchRemaining(user: PortalUser, actor: DispatchActor, experimentId: string, request: AiNativeDispatchRemainingRequest, requestId: string,
    /* S12-P2A (QF-04-14): the background runner's lease fence, run in the claim transaction under the experiment lock before eligibility; it throws to refuse. */
    fence?: (tx: AiNativeExperimentsTx, nowUtcMs: number) => Promise<void>,
    /* W2A (A3-E §2): the runner's DURABLE_GRANT, re-checked by the dispatch permit at D0 and D3. */
    options: { authorityBinding?: AiNativeAuthorityBinding } = {})
    : Promise<{ result: AiNativeDispatchRemainingResult; replayed: boolean }> {
    const missing = this.dispatcher.missingDependencyFlags();
    if (missing.length > 0) throw new DispatchDependencyRequired(missing);
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(OPERATION, experimentId, body);

    const pre = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await this.prior(tx, actor, key, digest);
      if (prior) return { prior } as const;
      await this.eligible(tx, actor, experimentId, body.plan_revision_id, this.clock.now(), body.continuation_id /* S11-B5 */);
      return { prior: null } as const;
    });
    if (pre.prior) return { result: await this.replayAnswer(actor, experimentId, pre.prior, body.continuation_id), replayed: true };

    const verdict = await boundedPacingVerdict(this.pacing, user, actor, this.config, this.clock);
    if (verdict.decision === "DEFER") throw pacingDeferred(verdict);

    let claim: { prior: Record<string, unknown> } | { commandId: string; token: number; approvalId: string; pacingId: string; sessionId: string | null };
    try {
      claim = await this.store.withActor(actor, "write", async (tx) => {
        await tx.lockExperiment(experimentId);
        const prior = await this.prior(tx, actor, key, digest);
        if (prior) return { prior };
        const now = this.clock.now();
        if (fence) await fence(tx, now); // S12-P2A (QF-04-14): a runner whose lease moved on writes nothing
        const eligible = await this.eligible(tx, actor, experimentId, body.plan_revision_id, now, body.continuation_id /* S11-B5 */);
        // S12-P15 (F28): lock order experiment → command → actor pacing, as in reconcile (the later lockCommand re-enters).
        if (eligible.command !== null) await tx.lockCommand(eligible.command.command_id);
        await this.recheckPacing(tx, actor, verdict);
        const lease = { lease_owner: `dispatch:${requestId}`.slice(0, 200), lease_expires_at_utc_ms: now + this.dispatcher.leaseMs() };
        let commandId: string;
        let token: number;
        if (eligible.command === null) {
          commandId = newAiNativeId("cmd");
          token = 1;
          await tx.insertCommand({ command_id: commandId, workspace_id: actor.workspaceId, approval_id: eligible.approval.approval_id, node_id: eligible.node.node_id,
            client_intent_id: `ainl.${commandId}`, requested_spec_digest: eligible.node.requested_spec_digest, runtime: (await tx.getPlanRevision(eligible.node.plan_revision_id))!.runtime,
            ...lease, fencing_token: token, created_at_utc_ms: now });
          await tx.insertCommandState({ command_id: commandId, workspace_id: actor.workspaceId, seq: 1, state: "READY", reason_code: null, run_id: null, link_verified: false,
            retry_after_seconds: null, fencing_token: token, attempt_id: null, actor_user_id: actor.actorUserId, at_utc_ms: now });
        } else {
          commandId = eligible.command.command_id;
          await tx.lockCommand(commandId);
          const current = await tx.getCommand(commandId);
          const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
          if (!current || !latest || latest.state !== "READY" || leaseLive(current, now)) throw nothingToDispatch();
          token = current.fencing_token + 1;
          if (!(await tx.casLease(commandId, current.fencing_token, { ...lease, fencing_token: token }))) throw nothingToDispatch();
          // The pacing deferral is answered: one READY row without its reason, under the new token.
          if (latest.reason_code !== null) {
            await tx.insertCommandState({ ...latest, seq: latest.seq + 1, reason_code: null, retry_after_seconds: null, fencing_token: token, attempt_id: null,
              actor_user_id: actor.actorUserId, at_utc_ms: now });
          }
        }
        const pacing = pacingReceiptRow({ actor, experimentId, planRevisionId: eligible.node.plan_revision_id, nodeId: eligible.node.node_id, verdict, now });
        await tx.insertPacingReceipt(pacing);
        await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: OPERATION, actor_user_id: actor.actorUserId, request_digest: digest,
          response: { approval_id: eligible.approval.approval_id, command_id: commandId, pacing_id: pacing.pacing_id }, created_at_utc_ms: now });
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION,
          effect_class: "APPROVE_DISPATCH", target_ref: commandId, outcome: "APPLIED", reason_code: body.continuation_id ? "CONTINUATION_STEP" : null /* S11-B5 */, created_at: now });
        return { commandId, token, approvalId: eligible.approval.approval_id, pacingId: pacing.pacing_id, sessionId: eligible.sessionId };
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      // A concurrent request with the same key won the receipt: answer with it; otherwise another dispatch took the node.
      const prior = await this.store.withActor(actor, "read", (tx) => this.prior(tx, actor, key, digest));
      if (!prior) throw nothingToDispatch();
      claim = { prior };
    }
    if ("prior" in claim) return { result: await this.replayAnswer(actor, experimentId, claim.prior, body.continuation_id), replayed: true };

    if (claim.sessionId) await this.experiments?.invalidate(actor, claim.sessionId);
    const dispatch = await dispatchWithinRequest(this.dispatcher, this.clock, {
      user, actor, commandId: claim.commandId, requestId, fencingToken: claim.token, timeoutMs: this.dispatcher.timeoutMs(),
      ...(options.authorityBinding ? { authorityBinding: options.authorityBinding } : {}), // W2A
    });
    return { result: await this.answer(actor, experimentId, claim.approvalId, claim.commandId, claim.pacingId, dispatch, false, body.continuation_id), replayed: false };
  }

  /**
   * DX-173 eligibility (inside a unit of work; throws the typed 409 of the
   * first refusal): head, approval, own gates, the next eligible node, budget.
   */
  async eligible(tx: AiNativeExperimentsTx, actor: DispatchActor, experimentId: string, planRevisionId: string, now: number,
    /* S11-B5 (BR-76): a step of this continuation; it must be the experiment's ACTIVE continuation (re-checked in the claim transaction too). */
    continuationId?: string): Promise<EligibleNode> {
    const experiment = await writableExperiment(tx, actor, experimentId);
    const plan = await tx.getPlanRevision(planRevisionId);
    if (!plan || plan.experiment_id !== experimentId || plan.workspace_id !== actor.workspaceId) throw planNotReadable();
    const head = await tx.headPlanRevision(experimentId);
    if (!head || head.plan_revision_id !== plan.plan_revision_id) throw gateError("PLAN_SUPERSEDED");
    const approval = await tx.approvalOfPlanRevision(head.plan_revision_id);
    if (!approval) throw nothingToDispatch("The current plan has no approval yet; approve it first.");
    if (approval.actor_user_id !== actor.actorUserId) throw experimentNotReadable(403);
    const refusal = dispatchGateRefusal(await readGateFacts(tx, approval), now);
    if (refusal) throw gateError(refusal);
    // S11-B5 (BR-76, DX-304): a step without a click runs only inside the experiment's ACTIVE continuation of this approval.
    if (continuationId !== undefined) {
      const continuation = await readContinuation(tx, experiment, now, this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8);
      if (!continuation || continuation.continuation_id !== continuationId || continuation.approval_id !== approval.approval_id || continuation.state !== "ACTIVE") {
        throw new ContinuationNotApplicable(continuation ?? { continuation_id: null, experiment_id: experimentId, approval_id: null, plan_revision_id: null, seq: 0,
          state: "NONE", reason_code: null, next_node_id: null, started_at_utc_ms: null, stopped_at_utc_ms: null },
        "This continuation is not active; nothing was sent. Run the rest by hand or start the continuation again.");
      }
    }
    // end S11-B5
    const facts = await readBatchNodeFacts(tx, head);
    // A dispatch of this approval already in flight before its D3 (READY under a live lease) holds the serial slot: wait for it.
    const inFlight = [...facts.commandOfNode.values()].filter((command) => command.approval_id === approval.approval_id && leaseLive(command, now)
      && latestStateOf(command.command_id, facts.states)?.state === "READY");
    if (inFlight.length > 0) throw pacingDeferred({ active: [], reason_code: "PACING_RUN_ACTIVE" });
    const approved = new Set(approval.node_ids);
    let chosen: { node: PlanNodeRow; command: CommandRow | null } | null = null;
    for (const node of facts.nodes) {
      if (node.disposition !== "EXECUTE" || !approved.has(node.node_id)) continue;
      const command = facts.commandOfNode.get(node.node_id) ?? null;
      if (command === null) {
        chosen = { node, command: null };
        break;
      }
      const latest = latestStateOf(command.command_id, facts.states);
      if (latest?.state === "READY" && !facts.sent.has(command.command_id) && !leaseLive(command, now)) {
        chosen = { node, command };
        break;
      }
    }
    if (!chosen) throw nothingToDispatch();
    const budget = runBudgetOf(await tx.runBudgetFacts(actor.workspaceId, experiment.session_id ? { sessionId: experiment.session_id } : { experimentId }), now,
      this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8);
    // The chosen node is already reserved (approved, nothing sent): refuse only when the reserved + charged runs exceed the limit.
    if (budget.reserved + budget.charged > budget.limit) throw new RunBudgetExhausted(budget, 1);
    return { approval, node: chosen.node, command: chosen.command, sessionId: experiment.session_id };
  }

  /** DX-172: the transaction re-reads the candidate set; a candidate the verdict never observed defers (nothing written). */
  private async recheckPacing(tx: AiNativeExperimentsTx, actor: DispatchActor, verdict: AiNativePacingVerdict): Promise<void> {
    await tx.lockActorPacing?.(actor.workspaceId, actor.actorUserId); // S12-P15 (F28)
    // S12-P15 (F28): leased READY first, then the sent states (one forward move between the two reads is still seen).
    const leased = /* S6-B2-F1 (BR-79) */ await tx.leasedReadyAiCommandsOfActor(actor.workspaceId, actor.actorUserId, this.clock.now());
    const active = [...await tx.activeAiCommandsOfActor(actor.workspaceId, actor.actorUserId), ...leased];
    if (active.some((row) => !verdict.observed_command_ids.includes(row.command_id))) throw pacingDeferred({ active: verdict.active, reason_code: "PACING_RUN_ACTIVE" });
  }

  private async prior(tx: AiNativeExperimentsTx, actor: DispatchActor, key: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== OPERATION || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }

  private async replayAnswer(actor: DispatchActor, experimentId: string, prior: Record<string, unknown>, continuationId?: string): Promise<AiNativeDispatchRemainingResult> {
    return this.answer(actor, experimentId, String(prior.approval_id), String(prior.command_id), String(prior.pacing_id), { outcome: "SKIPPED_REPLAY", reason_code: null }, true,
      continuationId);
  }

  private async answer(actor: DispatchActor, experimentId: string, approvalId: string, commandId: string, pacingId: string,
    dispatch: { outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }, replayed: boolean,
    /* S11-B5 */ continuationId?: string): Promise<AiNativeDispatchRemainingResult> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const approval = await tx.getApproval(approvalId);
      const command = await tx.getCommand(commandId);
      if (!approval || !command || approval.workspace_id !== actor.workspaceId) throw experimentNotReadable();
      const pacing = (await tx.pacingReceiptsOfExperiment(experimentId, 200)).find((row) => row.pacing_id === pacingId) ?? null;
      if (!pacing) throw AiNativeError.unavailable("The pacing receipt could not be read; read the experiment again.");
      // S11-B5 (BR-76): the continuation after this step, when the request named one.
      const experiment = continuationId !== undefined ? await tx.getExperiment(experimentId) : null;
      const continuation = experiment ? await readContinuation(tx, experiment, now, this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8) : null;
      return { approval, command, pacing, revokedAt: (await tx.revocationsOfApprovals([approvalId]))[0]?.at_utc_ms ?? null,
        states: await tx.commandStates([commandId]), reconciles: await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax), continuation };
    });
    return AiNativeDispatchRemainingResultSchema.parse({
      schema_version: "ai_native.dispatch_remaining.v1",
      label: AI_NATIVE_APPROVAL_RECEIPT_LABEL,
      approval: toApproval(read.approval, now, read.revokedAt),
      command: toCommandSummary({ command: read.command, states: read.states, reconciles: read.reconciles, nowUtcMs: now, dispatchTimedOut: dispatch.outcome === "TIMED_OUT" }),
      dispatch,
      pacing: { pacing_id: read.pacing.pacing_id, experiment_id: read.pacing.experiment_id, plan_revision_id: read.pacing.plan_revision_id, node_id: read.pacing.node_id,
        decision: read.pacing.decision, reason_code: read.pacing.reason_code, limit: read.pacing.active_limit, active: read.pacing.active, at_utc_ms: read.pacing.at_utc_ms },
      replayed,
      ...(read.continuation ? { continuation: read.continuation } : {}), // S11-B5
    });
  }
}
