/**
 * Shared write plumbing: idempotent command receipts keyed by
 * `(workspace_id, idempotency_key)` (API_AND_TOOL §1), audit rows, and the
 * owner check every id-addressed operation runs inside its transaction.
 *
 * A replay returns the stored receipt and re-runs nothing; the same key with a
 * different body or operation is a typed 409, never a silent overwrite. The
 * owner check answers foreign, missing and no-longer-member sessions with the
 * same neutral 404 (F-04).
 */

import { AiNativeError } from "./ai-native.error";
import { sha256Digest } from "./context/canonical";
import { newAiNativeId } from "./ids";
import type { AiNativeTx, AuditRow, SessionRow } from "./session.store";

export type AiNativeOperationId =
  | "aiNativeSessionCreateV1"
  | "aiNativeSessionContextPatchV1"
  | "aiNativeMessageSendV1"
  | "aiNativeTurnRetryV1"
  | "aiNativeTaskControlV1"
  | "aiNativeInteractionReplyV1"
  /* S4-B1 (DX-116): the five keyed writes of the drafts API (routes 1, 6, 7, 10, 11). */
  | "aiNativeDraftCreateV1"
  | "aiNativeDraftRevisionCreateV1"
  | "aiNativeDraftRestoreV1"
  | "aiNativeProposalApplyV1"
  | "aiNativeProposalRejectV1"
  /* S5-B1 (DX-142, DX-145): the keyed writes of the experiments API (routes 1, 4, 6); S5-B2 appends routes 8 and 9. */
  | "aiNativeExperimentCreateV1"
  | "aiNativePlanCompileV1"
  | "aiNativeExperimentApproveV1"
  /* S5-D1 (routes 8 and 9 of S5-B2, DX-149): reconcile and retry dispatch. */
  | "aiNativeCommandReconcileV1"
  | "aiNativeCommandRetryDispatchV1"
  /* S6-B1 (S6_COMMON routes 10–15): remaining plan, steer (S6-B1); dispatch remaining, controls, revoke, cancel run (S6-B2). */
  | "aiNativeRemainingPlanV1"
  | "aiNativePlanSteerV1"
  | "aiNativeExperimentDispatchRemainingV1"
  | "aiNativeExperimentControlV1"
  | "aiNativeApprovalRevokeV1"
  | "aiNativeCommandRunCancelV1";

export function requestDigest(operationId: AiNativeOperationId, target: string, body: unknown): string {
  return sha256Digest({ operation_id: operationId, target, body });
}

/** The stored response of an earlier identical command, or null when the key is new. */
export async function priorReceipt(
  tx: AiNativeTx,
  workspaceId: string,
  idempotencyKey: string,
  operationId: AiNativeOperationId,
  digest: string,
): Promise<Record<string, unknown> | null> {
  const prior = await tx.findCommandReceipt(workspaceId, idempotencyKey);
  if (!prior) return null;
  if (prior.operation_id !== operationId || prior.request_digest !== digest) {
    throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
  }
  return prior.response;
}

export async function storeReceipt(
  tx: AiNativeTx,
  row: { workspaceId: string; idempotencyKey: string; operationId: AiNativeOperationId; actorUserId: string; digest: string; response: object; at: number },
): Promise<void> {
  await tx.insertCommandReceipt({
    workspace_id: row.workspaceId,
    idempotency_key: row.idempotencyKey,
    operation_id: row.operationId,
    actor_user_id: row.actorUserId,
    request_digest: row.digest,
    response: row.response as Record<string, unknown>,
    created_at: row.at,
  });
}

export async function audit(
  tx: AiNativeTx,
  row: Omit<AuditRow, "audit_id" | "created_at"> & { at: number },
): Promise<void> {
  const { at, ...rest } = row;
  await tx.insertAudit({ audit_id: newAiNativeId("aud"), created_at: at, ...rest });
}

/** Owner + current membership, or the neutral 404. */
export async function ownedSession(tx: AiNativeTx, actorUserId: string, sessionId: string, lock = false): Promise<SessionRow> {
  const session = lock ? await tx.lockSession(sessionId) : await tx.getSession(sessionId);
  if (!session || session.owner_user_id !== actorUserId || !(await tx.isMember(session.workspace_id, actorUserId))) {
    throw AiNativeError.notFound();
  }
  return session;
}
