/**
 * S11-B5 (F8-10, BR-63 AI side; addendum A: §7.3, CA-13) · the stranded
 * intent sweep.
 *
 * After a 503 TRANSPORT_UNKNOWN, a 502 UPSTREAM_REJECTED, a timeout or a
 * crash after the send, the run authority may hold a QUEUED run whose id was
 * never returned. While the stored preflight token is fresh, reconcile can
 * recover it with a same-intent re-POST (S5 DX-149); once that window closed
 * the only honest state is "outcome unknown, reconcile reads the run source"
 * (`LOOKUP_UNAVAILABLE_BR14`, the authority has no lookup by intent: BR-14,
 * proposal in the S11-B5 as-built). This sweep records that fact as a stored
 * state instead of leaving it derived or implied:
 *
 * - a candidate is a command whose latest state is OUTCOME_UNKNOWN (without
 *   the stranded reason yet) or DISPATCHING with an expired lease, whose last
 *   sent attempt was sent at least `RESEARCH_PREFLIGHT_TTL_SECONDS` ago (a
 *   preflight is minted before the send, so its token expired by then: no
 *   upstream read is needed to know it) and that holds no live lease;
 * - the sweep appends ONE row OUTCOME_UNKNOWN `STRANDED_REPLAY_WINDOW_CLOSED`
 *   under the command lock, with the command's current fencing token and no
 *   lease change, so a late answer of the original dispatcher (same token)
 *   can still link its run (DX-147 W3);
 * - it is bounded (at most `STRANDED_SWEEP_MAX` commands per call), runs on
 *   touch (the command read, the experiment read) like the B1-F1 expiry
 *   settle, and is idempotent (a swept command is no longer a candidate).
 *
 * What it never does: re-submit, call upstream, settle a command as
 * not-accepted, link a run, move a lease or a fencing token, touch a command
 * with a live lease, or keep a Portal user.
 */

import { latestStateOf } from "./experiments.logic";
import type { AiNativeExperimentsStore, AiNativeExperimentsTx, CommandRow, CommandStateRow, DispatchAttemptRow } from "./experiments.store";

/** The reason the sweep stores; the command stays OUTCOME_UNKNOWN and reconcile is the next action. */
export const STRANDED_REASON = "STRANDED_REPLAY_WINDOW_CLOSED" as const;
/** Commands one call examines at most. */
export const STRANDED_SWEEP_MAX = 16;
/** `RESEARCH_PREFLIGHT_TTL_SECONDS` default (`config.ts`) when the caller has no config. */
export const STRANDED_DEFAULT_TTL_MS = 600_000;

function leaseLive(command: CommandRow, nowUtcMs: number): boolean {
  return command.lease_owner !== null && command.lease_expires_at_utc_ms !== null && command.lease_expires_at_utc_ms > nowUtcMs;
}

/** The last attempt marked sent, or null. */
export function lastSentAttempt(attempts: readonly DispatchAttemptRow[]): DispatchAttemptRow | null {
  return [...attempts].filter((row) => row.sent_at_utc_ms !== null).sort((left, right) => right.ordinal - left.ordinal)[0] ?? null;
}

/** Pure pre-check (attempts known): OUTCOME_UNKNOWN or an expired DISPATCHING, sent at least one preflight TTL ago, no live lease. */
export function strandedCandidate(command: CommandRow, latest: CommandStateRow | null, attempts: readonly DispatchAttemptRow[], nowUtcMs: number, ttlMs: number): boolean {
  if (!latest || leaseLive(command, nowUtcMs)) return false;
  if (latest.state === "OUTCOME_UNKNOWN" ? latest.reason_code === STRANDED_REASON : latest.state !== "DISPATCHING") return false;
  const sent = lastSentAttempt(attempts);
  return sent !== null && (sent.sent_at_utc_ms as number) + ttlMs <= nowUtcMs;
}

/** Inside a write transaction: one stored OUTCOME_UNKNOWN row per eligible command (re-checked under its lock); returns the swept ids. */
export async function sweepStrandedUnsent(tx: AiNativeExperimentsTx, commandIds: readonly string[], actorUserId: string, nowUtcMs: number, ttlMs: number): Promise<string[]> {
  const swept: string[] = [];
  for (const commandId of [...new Set(commandIds)].sort().slice(0, STRANDED_SWEEP_MAX)) {
    await tx.lockCommand(commandId);
    const command = await tx.getCommand(commandId);
    if (!command) continue;
    const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
    const attempts = await tx.attemptsOfCommand(commandId);
    if (!latest || !strandedCandidate(command, latest, attempts, nowUtcMs, ttlMs)) continue;
    await tx.insertCommandState({
      command_id: commandId, workspace_id: command.workspace_id, seq: latest.seq + 1, state: "OUTCOME_UNKNOWN", reason_code: STRANDED_REASON, run_id: null,
      link_verified: false, retry_after_seconds: null, fencing_token: command.fencing_token, attempt_id: lastSentAttempt(attempts)?.attempt_id ?? null,
      actor_user_id: actorUserId, at_utc_ms: nowUtcMs,
    });
    swept.push(commandId);
  }
  return swept;
}

/**
 * Outside a transaction: a read first (no write when nothing is eligible),
 * then one short write that re-checks under each command lock. Best effort
 * for reads: a failure never fails the caller. Returns the swept ids.
 */
export async function sweepStrandedOnTouch(store: AiNativeExperimentsStore, actor: { actorUserId: string; workspaceId: string },
  commandIds: readonly string[], nowUtcMs: () => number, ttlMs: number): Promise<string[]> {
  const bounded = [...new Set(commandIds)].slice(0, STRANDED_SWEEP_MAX);
  if (bounded.length === 0) return [];
  try {
    const candidates = await store.withActor(actor, "read", async (tx) => {
      const states = await tx.commandStates(bounded);
      const out: string[] = [];
      for (const commandId of bounded) {
        const command = await tx.getCommand(commandId);
        if (!command || command.workspace_id !== actor.workspaceId) continue;
        if (strandedCandidate(command, latestStateOf(commandId, states), await tx.attemptsOfCommand(commandId), nowUtcMs(), ttlMs)) out.push(commandId);
      }
      return out;
    });
    if (candidates.length === 0) return [];
    return await store.withActor(actor, "write", (tx) => sweepStrandedUnsent(tx, candidates, actor.actorUserId, nowUtcMs(), ttlMs));
  } catch {
    return [];
  }
}
