/**
 * B1-F1 (lead decision: refund) · settle an approved command that can no
 * longer be dispatched and never sent anything.
 *
 * A READY command (crash window W1: the approve committed, the dispatcher
 * never ran) or a WAITING_RESOURCE command whose approval expired would
 * otherwise answer 409 APPROVAL_EXPIRED forever and keep the session probe
 * allowance charged. When such a command is touched (read, approved again,
 * reconciled or retried) after its approval expired, with no live lease and
 * no attempt ever marked sent, it is settled to FAILED_BEFORE_ADMISSION
 * `APPROVAL_EXPIRED` exactly as dispatcher step D0 does: one appended state
 * row under a new fencing token (token + 1, CAS, lease released), so a stale
 * dispatcher holding the old token is fenced out. `sessionProbeUsage` then
 * refunds it (FAILED_BEFORE_ADMISSION with nothing sent).
 *
 * What it never does: settle a command with a sent attempt (those stay
 * OUTCOME_UNKNOWN and go through reconcile), touch a live lease (a dispatch
 * in flight settles itself at D0), rewrite a row, or keep any PortalUser.
 */

import { approvalEffective, latestStateOf } from "./experiments.logic";
import type { AiNativeExperimentsStore, AiNativeExperimentsTx, ApprovalRow, CommandRow, CommandStateRow } from "./experiments.store";

export const APPROVAL_EXPIRED_REASON = "APPROVAL_EXPIRED" as const;

function leaseLive(command: CommandRow, nowUtcMs: number): boolean {
  return command.lease_owner !== null && command.lease_expires_at_utc_ms !== null && command.lease_expires_at_utc_ms > nowUtcMs;
}

/** Pure pre-check (attempts are checked under the lock): READY / WAITING_RESOURCE, approval expired, no live lease. */
export function expiredSettleCandidate(command: CommandRow, latest: CommandStateRow | null, approval: Pick<ApprovalRow, "expires_at_utc_ms"> | null, nowUtcMs: number): boolean {
  if (!latest || !approval) return false;
  if (latest.state !== "READY" && latest.state !== "WAITING_RESOURCE") return false;
  return approvalEffective(approval, nowUtcMs) === "EXPIRED" && !leaseLive(command, nowUtcMs);
}

/** Inside a write transaction: settle each eligible command; returns the ids that were settled. */
export async function settleExpiredUnsent(tx: AiNativeExperimentsTx, commandIds: readonly string[], actorUserId: string, nowUtcMs: number): Promise<string[]> {
  const settled: string[] = [];
  for (const commandId of [...new Set(commandIds)].sort()) {
    await tx.lockCommand(commandId);
    const command = await tx.getCommand(commandId);
    if (!command) continue;
    const approval = await tx.getApproval(command.approval_id);
    const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
    if (!expiredSettleCandidate(command, latest, approval, nowUtcMs) || !latest) continue;
    if ((await tx.attemptsOfCommand(commandId)).some((attempt) => attempt.sent_at_utc_ms !== null)) continue;
    const token = command.fencing_token + 1;
    if (!(await tx.casLease(commandId, command.fencing_token, { lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: token }))) continue;
    await tx.insertCommandState({
      command_id: commandId, workspace_id: command.workspace_id, seq: latest.seq + 1, state: "FAILED_BEFORE_ADMISSION", reason_code: APPROVAL_EXPIRED_REASON,
      run_id: null, link_verified: false, retry_after_seconds: null, fencing_token: token, attempt_id: null, actor_user_id: actorUserId, at_utc_ms: nowUtcMs,
    });
    settled.push(commandId);
  }
  return settled;
}

/**
 * Outside a transaction: a read first (no write when nothing is eligible),
 * then one short write that re-checks under the command lock. Best effort for
 * reads: a failure here never fails the caller. Returns the settled ids.
 */
export async function settleExpiredOnTouch(store: AiNativeExperimentsStore, actor: { actorUserId: string; workspaceId: string },
  commandIds: readonly string[], nowUtcMs: () => number): Promise<string[]> {
  if (commandIds.length === 0) return [];
  try {
    const candidates = await store.withActor(actor, "read", async (tx) => {
      const states = await tx.commandStates(commandIds);
      const out: string[] = [];
      for (const commandId of commandIds) {
        const command = await tx.getCommand(commandId);
        if (!command || command.workspace_id !== actor.workspaceId) continue;
        const approval = await tx.getApproval(command.approval_id);
        if (expiredSettleCandidate(command, latestStateOf(commandId, states), approval, nowUtcMs())) out.push(commandId);
      }
      return out;
    });
    if (candidates.length === 0) return [];
    return await store.withActor(actor, "write", (tx) => settleExpiredUnsent(tx, candidates, actor.actorUserId, nowUtcMs()));
  } catch {
    return [];
  }
}
