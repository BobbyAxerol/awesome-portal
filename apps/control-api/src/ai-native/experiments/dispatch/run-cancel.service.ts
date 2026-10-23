/**
 * S6-B2 · route 15 `POST commands/{commandId}/cancel-run`
 * (`aiNativeCommandRunCancelV1`, `research.cancel_run`, DX-180; lead answer
 * Q-05): behind `FEATURE_AI_NATIVE_RUN_CANCEL` (default off), REAL runtime
 * only, through `AI_NATIVE_RUN_ADMISSION.cancel` = the in-process
 * `ResearchProgressService.cancel(user, scope, …)` (requester or ADMIN).
 *
 * Order: flag, runtime and a cancel binding (else 404
 * `AI_NATIVE_RUN_CANCEL_NOT_ENABLED`: FIXTURE has no canonical cancel answer,
 * BR-77) → idempotent replay → the command of this workspace whose approval
 * this actor gave (neutral 404 / 403) → `expected_command_seq` (409
 * `COMMAND_SEQ_CONFLICT`) → a linked run of this runtime (else 409
 * `RUN_CANCEL_NOT_APPLICABLE`) → the upstream cancel on the request's
 * PortalUser, bounded by `AI_NATIVE_DISPATCH_TIMEOUT_MS`:
 * - 202 → one append-only `rcx_` ACCEPTED row with the
 *   `research.progress-cancel.v1` body verbatim, the receipt returned;
 * - a typed refusal → one `rcx_` REFUSED row with the native status and code,
 *   then 409 `RUN_CANCEL_REFUSED` carrying them;
 * - no answer (timeout, untyped failure) → 503, nothing written: the outcome
 *   is not known and Run Progress shows the run status.
 *
 * What it never does: change the command state (the run status is read on
 * Run Progress, never re-mapped), cancel a run no upstream 202 linked, call
 * cancel in FIXTURE runtime, retry, or keep the PortalUser.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import type { PortalUser } from "../../../domain";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { requestDigest, type AiNativeOperationId } from "../../commands";
import { newAiNativeId } from "../../ids";
import {
  AI_NATIVE_EXPERIMENT_LIMITS,
  AiNativeRunCancelReceiptSchema,
  type AiNativeCommandRunCancelRequest,
  type AiNativeRunCancelReceipt,
} from "../experiments.contract";
import { latestStateOf, toCommandSummary } from "../experiments.logic";
import { AiNativeExperimentsService } from "../experiments.service";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  AiNativeExperimentsConcurrentWrite,
  commandNotReadable,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type RunCancelRow,
} from "../experiments.store";
import { CommandSeqConflict, RunCancelRefused, runCancelNotApplicable, runCancelNotEnabled } from "./dispatch.errors";
import { raceDeadline, scopeOf, settledCall, type DispatchActor } from "./dispatcher.service";
import { AI_NATIVE_RUN_ADMISSION, type AiNativeRunAdmission } from "./run-admission.port";

const OPERATION: Extract<AiNativeOperationId, "aiNativeCommandRunCancelV1"> = "aiNativeCommandRunCancelV1";

export type RunCancelConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_EXPERIMENTS" | "AI_NATIVE_DISPATCH_TIMEOUT_MS">
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_RUN_CANCEL" | "FEATURE_AI_NATIVE_FIXTURE_RUNS">>;

function boundedBody(body: Record<string, unknown>): Record<string, unknown> | null {
  return Buffer.byteLength(JSON.stringify(body), "utf8") <= 16_000 ? { ...body } : null;
}

@Injectable()
export class AiNativeRunCancelService {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: RunCancelConfig,
    @Inject(AI_NATIVE_RUN_ADMISSION) private readonly admission: AiNativeRunAdmission,
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate"> | null = null,
  ) {}

  /** DX-180 / Q-05: flag on, REAL deployment, a REAL binding with a cancel method. */
  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_EXPERIMENTS === "true" && this.config.FEATURE_AI_NATIVE_RUN_CANCEL === "true"
      && this.config.FEATURE_AI_NATIVE_FIXTURE_RUNS !== "true" && this.admission.runtime === "REAL" && typeof this.admission.cancel === "function";
  }

  async cancel(user: PortalUser, actor: DispatchActor, commandId: string, request: AiNativeCommandRunCancelRequest, requestId: string)
    : Promise<{ receipt: AiNativeRunCancelReceipt; replayed: boolean }> {
    if (!this.enabled()) throw runCancelNotEnabled();
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(OPERATION, commandId, body);
    const pre = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await this.prior(tx, actor, key, digest);
      if (prior) return { prior } as const;
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId) throw commandNotReadable();
      const approval = await tx.getApproval(command.approval_id);
      if (!approval) throw commandNotReadable();
      if (approval.actor_user_id !== actor.actorUserId) throw commandNotReadable(403);
      const states = await tx.commandStates([commandId]);
      const latest = latestStateOf(commandId, states);
      if (!latest) throw AiNativeError.unavailable("The command state could not be read; nothing was changed.");
      if (body.expected_command_seq !== latest.seq) throw new CommandSeqConflict(latest.seq);
      const runId = states.find((row) => row.run_id !== null)?.run_id ?? null;
      if (runId === null) throw runCancelNotApplicable("No run is linked to this command; nothing was cancelled.");
      if (command.runtime !== this.admission.runtime) throw runCancelNotApplicable("This command belongs to another runtime; nothing was cancelled.");
      return { prior: null, runId, sessionId: approval.session_id } as const;
    });
    if (pre.prior) return { receipt: await this.receipt(actor, commandId, String(pre.prior.cancel_id), true), replayed: true };

    const cancel = this.admission.cancel;
    if (!cancel) throw runCancelNotEnabled();
    const timeoutMs = this.config.AI_NATIVE_DISPATCH_TIMEOUT_MS;
    const answer = await raceDeadline(settledCall(() => cancel.call(this.admission, user, scopeOf(actor), { runId: pre.runId, reason: body.reason, requestId })), timeoutMs, null);
    if (!answer.done || answer.result.kind === "FAILED") {
      throw AiNativeError.unavailable("The run authority did not answer the cancel; the outcome is not known. Open Run Progress for the run status.");
    }
    const result = answer.result;
    if (result.kind === "ABSENT") throw runCancelNotEnabled();
    const now = this.clock.now();
    const row: RunCancelRow = result.kind === "OK"
      ? { cancel_id: newAiNativeId("rcx"), workspace_id: actor.workspaceId, command_id: commandId, run_id: pre.runId, outcome: "ACCEPTED", native_status: result.status,
        native_code: null, upstream: boundedBody(result.body) ?? { schema_version: "research.progress-cancel.v1", run_id: pre.runId, truncated: true }, reason: body.reason,
        actor_user_id: actor.actorUserId, at_utc_ms: now }
      : { cancel_id: newAiNativeId("rcx"), workspace_id: actor.workspaceId, command_id: commandId, run_id: pre.runId, outcome: "REFUSED", native_status: result.status,
        native_code: result.code.slice(0, 160), upstream: null, reason: body.reason, actor_user_id: actor.actorUserId, at_utc_ms: now };
    let cancelId: string;
    try {
      cancelId = await this.store.withActor(actor, "write", async (tx) => {
        await tx.lockCommand(commandId);
        await tx.insertRunCancel(row);
        if (row.outcome === "ACCEPTED") {
          await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: OPERATION, actor_user_id: actor.actorUserId,
            request_digest: digest, response: { cancel_id: row.cancel_id }, created_at_utc_ms: now });
        }
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION,
          effect_class: "RUN_CONTROL", target_ref: commandId, outcome: "APPLIED", reason_code: row.outcome === "ACCEPTED" ? null : row.native_code, created_at: now });
        return row.cancel_id;
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      // The same key won the receipt concurrently: answer with it.
      const prior = await this.store.withActor(actor, "read", (tx) => this.prior(tx, actor, key, digest));
      if (!prior) throw error;
      return { receipt: await this.receipt(actor, commandId, String(prior.cancel_id), true), replayed: true };
    }
    if (pre.sessionId) await this.experiments?.invalidate(actor, pre.sessionId);
    if (row.outcome === "REFUSED") throw new RunCancelRefused(row.native_status, row.native_code);
    return { receipt: await this.receipt(actor, commandId, cancelId, false), replayed: false };
  }

  private async prior(tx: AiNativeExperimentsTx, actor: DispatchActor, key: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== OPERATION || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }

  private async receipt(actor: DispatchActor, commandId: string, cancelId: string, replayed: boolean): Promise<AiNativeRunCancelReceipt> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId) throw commandNotReadable();
      const cancel = (await tx.runCancelsOfCommands([commandId])).find((row) => row.cancel_id === cancelId) ?? null;
      if (!cancel || cancel.upstream === null) throw AiNativeError.unavailable("The cancel receipt could not be read; read the command again.");
      return { command, cancel, states: await tx.commandStates([commandId]), reconciles: await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax) };
    });
    return AiNativeRunCancelReceiptSchema.parse({
      schema_version: "ai_native.run_cancel.v1",
      cancel_id: read.cancel.cancel_id,
      command_id: commandId,
      run_id: read.cancel.run_id,
      upstream: read.cancel.upstream,
      command: toCommandSummary({ command: read.command, states: read.states, reconciles: read.reconciles, nowUtcMs: now }),
      replayed,
    });
  }
}
