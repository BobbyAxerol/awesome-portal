/**
 * S6-B2 · route 14 `POST approvals/{approvalId}/revoke`
 * (`aiNativeApprovalRevokeV1`, `approvals.revoke`, DX-179): revocation of a
 * VALID approval by the actor who gave it (`[SUY RA]`).
 *
 * One transaction under the experiment lock (then each command lock):
 * idempotent replay, the approval of this workspace given by this actor
 * (else the neutral 404 / 403 `APPROVAL_NOT_READABLE`), effective VALID and
 * never revoked (else 409 `APPROVAL_NOT_REVOCABLE`: one revocation per
 * approval, `UNIQUE(approval_id)`), one append-only `rvk_` row, then every
 * command of that approval that never sent an attempt and still waits (READY
 * or WAITING_RESOURCE) settles FAILED_BEFORE_ADMISSION `APPROVAL_REVOKED`
 * under fencing token + 1 (lease released: a dispatcher parked before its D3
 * is fenced out and sends nothing; refunded by the derived budget). Its
 * EXECUTE nodes without a command read PLANNED
 * `REMAINING_SCOPE_APPROVAL_REVOKED`.
 *
 * What it never does: cancel or touch an admitted run, settle a command
 * with a sent attempt (an intent already out stays tracked: UXB-T047 lists
 * it as maybe admitted before the boundary), revoke twice, or call upstream.
 * Revoke is not cancel (I09).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { requestDigest, type AiNativeOperationId } from "../../commands";
import { newAiNativeId } from "../../ids";
import { approvalEffectiveWithRevocation } from "../batch.logic";
import { AiNativeRevokeReceiptSchema, type AiNativeApprovalRevokeRequest, type AiNativeRevokeReceipt } from "../experiments.contract";
import { latestStateOf, toApproval } from "../experiments.logic";
import { AiNativeExperimentsService } from "../experiments.service";
import { AI_NATIVE_EXPERIMENTS_STORE, AiNativeExperimentsConcurrentWrite, type AiNativeExperimentsStore, type AiNativeExperimentsTx } from "../experiments.store";
import { approvalNotReadable, approvalNotRevocable } from "./dispatch.errors";
import type { DispatchActor } from "./dispatcher.service";

const OPERATION: Extract<AiNativeOperationId, "aiNativeApprovalRevokeV1"> = "aiNativeApprovalRevokeV1";
export const APPROVAL_REVOKED_REASON = "APPROVAL_REVOKED" as const;

@Injectable()
export class AiNativeApprovalRevokeService {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate"> | null = null,
  ) {}

  async revoke(actor: DispatchActor, approvalId: string, request: AiNativeApprovalRevokeRequest): Promise<{ receipt: AiNativeRevokeReceipt; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(OPERATION, approvalId, body);
    let outcome: { revocationId: string; settled: string[]; replayed: boolean; sessionId: string | null };
    try {
      outcome = await this.store.withActor(actor, "write", async (tx) => {
        const prior = await this.prior(tx, actor, key, digest);
        if (prior) return { revocationId: String(prior.revocation_id), settled: (prior.settled_command_ids as string[] | undefined) ?? [], replayed: true, sessionId: null };
        const pre = await tx.getApproval(approvalId);
        if (!pre || pre.workspace_id !== actor.workspaceId) throw approvalNotReadable();
        if (pre.actor_user_id !== actor.actorUserId) throw approvalNotReadable(403);
        await tx.lockExperiment(pre.experiment_id);
        const approval = (await tx.getApproval(approvalId))!;
        const now = this.clock.now();
        const existing = (await tx.revocationsOfApprovals([approvalId]))[0] ?? null;
        const effective = approvalEffectiveWithRevocation(approval, now, existing?.at_utc_ms ?? null);
        if (existing || effective !== "VALID") throw approvalNotRevocable(existing ? "REVOKED" : effective);
        const revocationId = newAiNativeId("rvk");
        await tx.insertRevocation({ revocation_id: revocationId, workspace_id: actor.workspaceId, approval_id: approvalId, actor_user_id: actor.actorUserId,
          reason: body.reason ?? null, at_utc_ms: now });
        const settled: string[] = [];
        for (const command of (await tx.commandsOfApprovals([approvalId])).sort((l, r) => (l.command_id < r.command_id ? -1 : 1))) {
          await tx.lockCommand(command.command_id);
          const current = await tx.getCommand(command.command_id);
          const latest = latestStateOf(command.command_id, await tx.commandStates([command.command_id]));
          if (!current || !latest || (latest.state !== "READY" && latest.state !== "WAITING_RESOURCE")) continue;
          if ((await tx.attemptsOfCommand(command.command_id)).some((attempt) => attempt.sent_at_utc_ms !== null)) continue;
          const token = current.fencing_token + 1;
          if (!(await tx.casLease(command.command_id, current.fencing_token, { lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: token }))) continue;
          await tx.insertCommandState({ command_id: command.command_id, workspace_id: command.workspace_id, seq: latest.seq + 1, state: "FAILED_BEFORE_ADMISSION",
            reason_code: APPROVAL_REVOKED_REASON, run_id: null, link_verified: false, retry_after_seconds: null, fencing_token: token, attempt_id: null,
            actor_user_id: actor.actorUserId, at_utc_ms: now });
          settled.push(command.command_id);
        }
        await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: OPERATION, actor_user_id: actor.actorUserId,
          request_digest: digest, response: { revocation_id: revocationId, settled_command_ids: settled }, created_at_utc_ms: now });
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION,
          effect_class: "APPROVE_DISPATCH", target_ref: approvalId, outcome: "APPLIED", reason_code: APPROVAL_REVOKED_REASON, created_at: now });
        return { revocationId, settled, replayed: false, sessionId: approval.session_id };
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      // UNIQUE(approval_id) or the key: the receipt of this key, else the approval is no longer revocable.
      const prior = await this.store.withActor(actor, "read", (tx) => this.prior(tx, actor, key, digest));
      if (!prior) throw approvalNotRevocable("REVOKED");
      outcome = { revocationId: String(prior.revocation_id), settled: (prior.settled_command_ids as string[] | undefined) ?? [], replayed: true, sessionId: null };
    }
    if (outcome.sessionId) await this.experiments?.invalidate(actor, outcome.sessionId);
    return { receipt: await this.receipt(actor, approvalId, outcome.revocationId, outcome.settled, outcome.replayed), replayed: outcome.replayed };
  }

  private async prior(tx: AiNativeExperimentsTx, actor: DispatchActor, key: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== OPERATION || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }

  private async receipt(actor: DispatchActor, approvalId: string, revocationId: string, settled: string[], replayed: boolean): Promise<AiNativeRevokeReceipt> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const approval = await tx.getApproval(approvalId);
      if (!approval || approval.workspace_id !== actor.workspaceId) throw approvalNotReadable();
      const revocation = (await tx.revocationsOfApprovals([approvalId])).find((row) => row.revocation_id === revocationId) ?? null;
      if (!revocation) throw AiNativeError.unavailable("The revocation could not be read; read the experiment again.");
      return { approval, revocation };
    });
    return AiNativeRevokeReceiptSchema.parse({
      schema_version: "ai_native.approval_revoke.v1",
      approval: toApproval(read.approval, now, read.revocation.at_utc_ms),
      revocation: { revocation_id: read.revocation.revocation_id, approval_id: read.revocation.approval_id, actor_user_id: read.revocation.actor_user_id,
        reason: read.revocation.reason, at_utc_ms: read.revocation.at_utc_ms },
      settled_command_ids: settled.slice(0, 9),
      replayed,
    });
  }
}
