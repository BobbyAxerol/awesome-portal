/**
 * S6-B2 · the own dispatch gates of new work (DX-173, DX-174, DX-177…DX-179):
 * the approval effective with its revocation (EXPIRED / REVOKED), the
 * approval's revision still the head of its experiment (PLAN_SUPERSEDED) and
 * the experiment's dispatch control (DISPATCH_PAUSED). One predicate, read
 * inside the caller's transaction, used by dispatcher steps D0 and D3 (under
 * the experiment lock, then the command lock), by route 12 and by route 9;
 * the reconcile replay uses the approval and pause parts only (a replay
 * resends an intent that is already out, never new work).
 *
 * What it never does: write, call upstream, or decide anything the run
 * authority decides (it never sees this permit, BR-75).
 */

import { approvalEffectiveWithRevocation, dispatchControlOf } from "../batch.logic";
import type { AiNativeExperimentsTx, ApprovalRow } from "../experiments.store";

export type OwnGateReason = "APPROVAL_EXPIRED" | "APPROVAL_REVOKED" | "PLAN_SUPERSEDED" | "DISPATCH_PAUSED";

export interface DispatchGateFacts {
  approval: ApprovalRow;
  revokedAtUtcMs: number | null;
  paused: boolean;
  controlSeq: number;
  headPlanRevisionId: string | null;
}

/** The facts of the gate for one approval (inside the caller's transaction, after its locks). */
export async function readGateFacts(tx: AiNativeExperimentsTx, approval: ApprovalRow): Promise<DispatchGateFacts> {
  const revocation = (await tx.revocationsOfApprovals([approval.approval_id]))[0] ?? null;
  const control = dispatchControlOf(await tx.controlsOfExperiment(approval.experiment_id, 1));
  const head = await tx.headPlanRevision(approval.experiment_id);
  return { approval, revokedAtUtcMs: revocation?.at_utc_ms ?? null, paused: control.state === "PAUSED", controlSeq: control.seq,
    headPlanRevisionId: head?.plan_revision_id ?? null };
}

/** The first own gate that refuses new work now, or null. `scope: "REPLAY"` checks the approval and the pause only. */
export function dispatchGateRefusal(facts: DispatchGateFacts, nowUtcMs: number, scope: "NEW_WORK" | "REPLAY" = "NEW_WORK"): OwnGateReason | null {
  const effective = approvalEffectiveWithRevocation(facts.approval, nowUtcMs, facts.revokedAtUtcMs);
  if (effective === "REVOKED") return "APPROVAL_REVOKED";
  if (effective !== "VALID") return "APPROVAL_EXPIRED";
  if (scope === "NEW_WORK" && facts.headPlanRevisionId !== facts.approval.plan_revision_id) return "PLAN_SUPERSEDED";
  if (facts.paused) return "DISPATCH_PAUSED";
  return null;
}
