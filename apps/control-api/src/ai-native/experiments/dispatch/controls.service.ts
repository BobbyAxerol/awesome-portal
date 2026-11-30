/**
 * S6-B2 · route 13 `POST experiments/{experimentId}/controls`
 * (`aiNativeExperimentControlV1`, `experiments.pause_dispatch` /
 * `experiments.resume_dispatch`, DX-178): the backend acknowledgment of a
 * pause or resume of NEW dispatch (`G:547`, `G:551`).
 *
 * One transaction under the experiment lock: idempotent replay, the owner's
 * experiment, the `expected_control_seq` compare-and-set (409
 * `CONTROL_SEQ_CONFLICT` with the current seq), a pause while paused or a
 * resume while active (409 `CONTROL_NOT_APPLICABLE`), then one append-only
 * `ctl_` row (`UNIQUE(experiment_id, seq)`, gapless). The receipt lists the
 * commands that already sent an attempt and have no outcome (`in_flight`: a
 * pause cannot stop them, UXB-T047, T048) and, on resume, the checks the user
 * must see: the head approval as it is now, the run budget and the
 * unresolved commands (it never re-approves anything).
 *
 * What it never does: dispatch, cancel or touch a run, settle a command
 * (the dispatcher's D0 / D3 gates and route 12 read the control), act on the
 * agent task (`tasks.control PAUSE / RESUME` keep their refusals, D-7), or
 * call upstream.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { requestDigest, type AiNativeOperationId } from "../../commands";
import { newAiNativeId } from "../../ids";
import type { AiNativeApprovalAxis } from "../../session.contract";
import { approvalEffectiveWithRevocation, dispatchControlOf, runBudgetOf } from "../batch.logic";
import {
  AI_NATIVE_EXPERIMENT_LIMITS,
  AiNativeControlReceiptSchema,
  type AiNativeCommandSummary,
  type AiNativeControlReceipt,
  type AiNativeExperimentControlRequest,
} from "../experiments.contract";
import { ControlSeqConflict } from "../experiments.errors";
import { effectiveCommandState, latestStateOf, toCommandSummary } from "../experiments.logic";
import { AiNativeExperimentsService, readableExperiment, writableExperiment } from "../experiments.service";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  AiNativeExperimentsConcurrentWrite,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type ExperimentControlRow,
} from "../experiments.store";
import { controlNotApplicable } from "./dispatch.errors";
import type { DispatchActor } from "./dispatcher.service";

const OPERATION: Extract<AiNativeOperationId, "aiNativeExperimentControlV1"> = "aiNativeExperimentControlV1";

@Injectable()
export class AiNativeExperimentControlsService {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Partial<Pick<ControlApiConfig, "AI_NATIVE_BATCH_RUN_BUDGET">>,
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate"> | null = null,
  ) {}

  async control(actor: DispatchActor, experimentId: string, request: AiNativeExperimentControlRequest): Promise<{ receipt: AiNativeControlReceipt; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(OPERATION, experimentId, body);
    let outcome: { controlId: string; replayed: boolean; sessionId: string | null };
    try {
      outcome = await this.store.withActor(actor, "write", async (tx) => {
        await tx.lockExperiment(experimentId);
        const prior = await this.prior(tx, actor, key, digest);
        if (prior) return { controlId: String(prior.control_id), replayed: true, sessionId: null };
        const experiment = await writableExperiment(tx, actor, experimentId);
        const current = dispatchControlOf(await tx.controlsOfExperiment(experimentId, 1));
        if (body.expected_control_seq !== current.seq) throw new ControlSeqConflict(current.seq);
        if (body.control === "PAUSE_DISPATCH" && current.state === "PAUSED") throw controlNotApplicable("Dispatch is already paused; nothing was changed.");
        if (body.control === "RESUME_DISPATCH" && current.state === "ACTIVE") throw controlNotApplicable("Dispatch is not paused; nothing was changed.");
        const now = this.clock.now();
        const row: ExperimentControlRow = {
          control_id: newAiNativeId("ctl"), workspace_id: actor.workspaceId, experiment_id: experimentId, seq: current.seq + 1, control: body.control,
          reason: body.reason ?? null, actor_user_id: actor.actorUserId, at_utc_ms: now,
        };
        await tx.insertControl(row);
        await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: OPERATION, actor_user_id: actor.actorUserId,
          request_digest: digest, response: { control_id: row.control_id }, created_at_utc_ms: now });
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION,
          effect_class: "TASK_CONTROL", target_ref: experimentId, outcome: "APPLIED", reason_code: body.control, created_at: now });
        return { controlId: row.control_id, replayed: false, sessionId: experiment.session_id };
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      // A concurrent control won the seq (or the same key won the receipt): the receipt of that key, else the seq as it is now.
      const answer = await this.store.withActor(actor, "read", async (tx) => ({
        prior: await this.prior(tx, actor, key, digest),
        seq: dispatchControlOf(await tx.controlsOfExperiment(experimentId, 1)).seq,
      }));
      if (!answer.prior) throw new ControlSeqConflict(answer.seq);
      outcome = { controlId: String(answer.prior.control_id), replayed: true, sessionId: null };
    }
    if (outcome.sessionId) await this.experiments?.invalidate(actor, outcome.sessionId);
    return { receipt: await this.receipt(actor, experimentId, outcome.controlId, outcome.replayed), replayed: outcome.replayed };
  }

  private async prior(tx: AiNativeExperimentsTx, actor: DispatchActor, key: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== OPERATION || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }

  /** The acknowledgment: the control row, the effective control now, in-flight commands and (resume) the checks. */
  private async receipt(actor: DispatchActor, experimentId: string, controlId: string, replayed: boolean): Promise<AiNativeControlReceipt> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await readableExperiment(tx, actor.workspaceId, experimentId);
      const controls = await tx.controlsOfExperiment(experimentId, 64);
      const control = controls.find((row) => row.control_id === controlId) ?? null;
      if (!control) throw AiNativeError.unavailable("The control receipt could not be read; read the experiment again.");
      const approvals = await tx.approvalsOfExperiment(experimentId, AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax);
      const commands = approvals.length > 0 ? await tx.commandsOfApprovals(approvals.map((row) => row.approval_id)) : [];
      const ids = commands.map((row) => row.command_id);
      const states = ids.length > 0 ? await tx.commandStates(ids) : [];
      const inFlight: string[] = [];
      for (const command of commands) {
        const attempts = await tx.attemptsOfCommand(command.command_id);
        const outcomes = await tx.outcomesOfCommand(command.command_id);
        if (attempts.some((attempt) => attempt.sent_at_utc_ms !== null && !outcomes.some((row) => row.attempt_id === attempt.attempt_id))) inFlight.push(command.command_id);
      }
      const head = await tx.headPlanRevision(experimentId);
      const headApproval = head ? await tx.approvalOfPlanRevision(head.plan_revision_id) : null;
      const revokedAt = headApproval ? (await tx.revocationsOfApprovals([headApproval.approval_id]))[0]?.at_utc_ms ?? null : null;
      const budget = control.control === "RESUME_DISPATCH"
        ? await tx.runBudgetFacts(actor.workspaceId, experiment.session_id ? { sessionId: experiment.session_id } : { experimentId }) : null;
      return { control, latest: dispatchControlOf(controls), commands, states, inFlight, headApproval, revokedAt, budget };
    });
    const summaries = (ids: readonly string[]): AiNativeCommandSummary[] => read.commands.filter((row) => ids.includes(row.command_id))
      .map((command) => toCommandSummary({ command, states: read.states, nowUtcMs: now })).slice(0, AI_NATIVE_EXPERIMENT_LIMITS.nodesMax);
    let checks: AiNativeControlReceipt["checks"] = null;
    if (read.control.control === "RESUME_DISPATCH" && read.budget) {
      const approval: AiNativeApprovalAxis = read.headApproval ? approvalEffectiveWithRevocation(read.headApproval, now, read.revokedAt) : "NONE";
      const unresolved = read.commands.filter((command) => {
        const latest = latestStateOf(command.command_id, read.states);
        if (!latest) return false;
        const state = effectiveCommandState(command, latest, now);
        return state === "DISPATCHING" || state === "OUTCOME_UNKNOWN" || state === "RUN_LINK_MISMATCH";
      }).map((row) => row.command_id).slice(0, AI_NATIVE_EXPERIMENT_LIMITS.nodesMax);
      checks = { approval, run_budget: runBudgetOf(read.budget, now, this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8), unresolved_command_ids: unresolved };
    }
    const control = read.control;
    return AiNativeControlReceiptSchema.parse({
      schema_version: "ai_native.experiment_control.v1",
      control: { control_id: control.control_id, experiment_id: control.experiment_id, seq: control.seq, control: control.control, reason: control.reason,
        actor_user_id: control.actor_user_id, at_utc_ms: control.at_utc_ms },
      applied: true,
      effective: read.latest.state,
      in_flight: summaries(read.inFlight),
      checks,
      replayed,
    });
  }
}
