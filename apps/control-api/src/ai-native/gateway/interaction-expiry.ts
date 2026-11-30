/**
 * S11-K2 (addendum A: §5.3, audit 5.5) · question card timeout.
 *
 * A question card (clarification, suggestion, or the server's analysis
 * approval) that stays AWAITING_USER for `AI_NATIVE_INTERACTION_TTL_MS`
 * (default 24 h, 0 = never) expires:
 * - the card becomes EXPIRED with `expiry_reason` INTERACTION_TTL_ELAPSED and
 *   its expiry time; no answer is recorded, nothing is granted (an approval
 *   that expires grants no analysis; no plan, run or approval follows);
 * - an INTERACTION checkpoint records phase EXPIRED, effect NONE;
 * - a task still WAITING_INPUT stops (`INTERACTION_EXPIRED`); a model attempt
 *   held at AWAITING_INTERACTION is cancelled by POLICY (its turn too), and
 *   after the commit the provider turn is released best effort; other cards
 *   still open on that task are superseded (as a Stop does);
 * - the append carries the existing vocabulary: `interaction.answered` with
 *   status EXPIRED, `turn.cancelled` when an attempt was held,
 *   `task.state_changed`, and the store's `snapshot.invalidated`
 *   (INTERACTION_CHANGED), published after the commit.
 *
 * Two entry points, no listener of their own: the turn worker's existing
 * tick sweeps the oldest candidates (`AiNativeInteractionExpiry.sweep`), and
 * a reply to a card past its TTL expires it in the reply's own unit and is
 * refused 409 `AI_NATIVE_INTERACTION_EXPIRED`. Locks follow the reply's
 * order (session row, then the card), so the two never deadlock.
 *
 * What it never does: answer a card, grant compute, touch a QuantBT run, or
 * read the injected clock on its own (the caller passes `now`).
 */

import { Inject, Injectable, Logger, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeEventsFanout } from "../events.fanout";
import { newAiNativeId } from "../ids";
import { toPublicEvent } from "../projection";
import type { AiNativeEvent } from "../session.contract";
import type { AiNativeStore, AiNativeTx, EventDraft, InteractionRow } from "../session.store";

/** The task `state_reason` and `task.state_changed` reason of an expiry. */
export const INTERACTION_EXPIRED_REASON = "INTERACTION_EXPIRED";
/** The card's `expiry_reason` (public `expiry.reason_code`). */
export const INTERACTION_TTL_ELAPSED = "INTERACTION_TTL_ELAPSED";
/** Cards expired per sweep (the oldest first); the next tick takes the rest. */
export const INTERACTION_EXPIRY_SWEEP_BATCH = 16;

/** The configured TTL in ms; 0 (or a wiring without the setting) = cards never expire. */
export function interactionTtlMs(config: Readonly<Record<string, unknown>> | null | undefined): number {
  const value = config?.AI_NATIVE_INTERACTION_TTL_MS;
  const ttl = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 0;
  return Number.isSafeInteger(ttl) && ttl > 0 ? ttl : 0;
}

/** True for an AWAITING_USER card whose TTL has elapsed at `now`. */
export function interactionExpired(row: Pick<InteractionRow, "status" | "created_at">, now: number, ttlMs: number): boolean {
  return ttlMs > 0 && row.status === "AWAITING_USER" && now - row.created_at >= ttlMs;
}

export interface InteractionExpiryOutcome {
  /** Event drafts for the caller's `appendEvents` (always at least `interaction.answered` EXPIRED). */
  drafts: EventDraft[];
  /** The model attempt cancelled by policy, whose provider turn the caller releases after the commit. */
  releaseAttemptId: string | null;
}

/**
 * Expire one card the caller has locked (session row first, then the card)
 * and found expired. Writes the card, the checkpoint and the task / attempt /
 * turn moves; returns the drafts the caller appends in the same unit.
 */
export async function expireInteraction(tx: AiNativeTx, interaction: InteractionRow, now: number, ttlMs: number): Promise<InteractionExpiryOutcome> {
  await tx.updateInteraction(interaction.interaction_id, { status: "EXPIRED", expired_at: now, expiry_reason: INTERACTION_TTL_ELAPSED });
  await tx.insertCheckpoint({
    checkpoint_id: newAiNativeId("chk"), task_id: interaction.task_id, turn_id: interaction.turn_id, attempt_id: interaction.attempt_id, kind: "INTERACTION",
    tool_call_id: null, payload: { interaction_id: interaction.interaction_id, revision: interaction.revision, phase: "EXPIRED", effect: "NONE", ttl_ms: ttlMs },
    created_at: now,
  });
  const envelope = { task_id: interaction.task_id, turn_id: interaction.turn_id, attempt_id: interaction.attempt_id };
  const drafts: EventDraft[] = [{ ...envelope, type: "interaction.answered",
    payload: { interaction_id: interaction.interaction_id, revision: interaction.revision, status: "EXPIRED", answered_at_utc_ms: now } }];
  let releaseAttemptId: string | null = null;
  const task = await tx.getTask(interaction.task_id);
  if (task && task.state === "WAITING_INPUT") {
    const attempt = interaction.kind === "APPROVAL" ? null : await tx.getAttempt(interaction.attempt_id);
    if (attempt && attempt.status === "AWAITING_INTERACTION") {
      await tx.updateAttempt(attempt.attempt_id, { status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY", ended_at: now });
      await tx.updateTurn(attempt.turn_id, { status: "CANCELLED", completed_at: now });
      drafts.push({ ...envelope, type: "turn.cancelled", payload: { requested_by: "POLICY", provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" } });
      releaseAttemptId = attempt.attempt_id;
    }
    for (const row of await tx.awaitingInteractions(interaction.session_id)) {
      if (row.task_id === task.task_id && row.interaction_id !== interaction.interaction_id) await tx.updateInteraction(row.interaction_id, { status: "SUPERSEDED" });
    }
    await tx.updateTask(task.task_id, { state: "STOPPED", state_reason: INTERACTION_EXPIRED_REASON, stopped_at: now, updated_at: now });
    drafts.push({ ...envelope, type: "task.state_changed", payload: { task_id: task.task_id, from: "WAITING_INPUT", to: "STOPPED", reason_code: INTERACTION_EXPIRED_REASON } });
  }
  return { drafts, releaseAttemptId };
}

/** The gateway hook that releases a provider turn after its attempt was cancelled by policy (no state change). */
export const AI_NATIVE_TURN_RELEASE = Symbol("AI_NATIVE_TURN_RELEASE");
export interface AiNativeTurnRelease {
  releaseExpired(attemptId: string): Promise<void>;
}

/** The sweep the turn worker runs on its existing tick (no timer, no listener of its own). */
@Injectable()
export class AiNativeInteractionExpiry {
  private readonly logger = new Logger("AiNativeInteractionExpiry");

  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout,
    @Inject(CONTROL_API_CONFIG) private readonly config: Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "AI_NATIVE_INTERACTION_TTL_MS">>,
    @Optional() @Inject(AI_NATIVE_TURN_RELEASE) private readonly release: AiNativeTurnRelease | null = null,
  ) {}

  ttlMs(): number {
    return this.config.FEATURE_AI_NATIVE === "true" ? interactionTtlMs(this.config) : 0;
  }

  /** Expire every card past its TTL at `now`, oldest first, at most one batch; returns how many expired. Never throws. */
  async sweep(now: number): Promise<number> {
    const ttl = this.ttlMs();
    if (ttl === 0) return 0;
    try {
      const candidates = await this.store.withSystem((tx) => (tx.expirableInteractions ? tx.expirableInteractions(now - ttl, INTERACTION_EXPIRY_SWEEP_BATCH) : Promise.resolve([])));
      let expired = 0;
      for (const candidate of candidates) {
        const outcome = await this.store.withSystem(async (tx) => {
          await tx.lockSession(candidate.session_id);
          const row = await tx.lockInteraction(candidate.interaction_id);
          if (!row || !interactionExpired(row, now, ttl)) return null;
          const result = await expireInteraction(tx, row, now, ttl);
          const appended = await tx.appendEvents(row.session_id, result.drafts, now);
          return { sessionId: row.session_id, events: appended.map(toPublicEvent) as AiNativeEvent[], release: result.releaseAttemptId };
        });
        if (!outcome) continue;
        expired += 1;
        this.fanout.publish(outcome.sessionId, outcome.events);
        if (outcome.release && this.release) await this.release.releaseExpired(outcome.release).catch(() => undefined);
      }
      return expired;
    } catch (error) {
      this.logger.warn(`interaction expiry sweep skipped: ${error instanceof Error ? error.name : "error"}`);
      return 0;
    }
  }
}
