/**
 * A3 U-R1 + pacing (BR-14, BR-63, F36, DX-393) · reconciliation of an
 * OUTCOME_UNKNOWN command by its client intent, at the producer authority.
 *
 * `lookupVerdict` is the one decision route 8 (the user's Reconcile) and the
 * automatic path share: FOUND + the scope-only requested spec matching the
 * node → ADMITTED(run_id); FOUND with another request's spec, or a lookup
 * NOT_ADMITTED → NOT_ADMITTED with its proof; OPEN → still open until the
 * latest live preflight (a send may still be admitted: the deadline after
 * which the lookup is decisive); anything unreadable → UNREADABLE with its
 * reason (lost membership, refused, untyped). Unreadable is never "not
 * created".
 *
 * `AiNativeIntentResolver.resolve` is the automatic path: a command whose
 * last send is at least one preflight TTL old, OUTCOME_UNKNOWN (stored, or an
 * expired DISPATCHING) and without a live lease, of the reading actor's own
 * approval. It reads the fencing token and seq, asks the producer (no
 * PortalUser, no transaction open across the call), then writes only a
 * decisive verdict in one short transaction that still sees the same token,
 * the same seq and no live lease: the token moves to + 1 (a late answer of
 * the original dispatcher is fenced out, a stale writer cannot release the
 * new state), one state row (ADMITTED linked and verified, or
 * FAILED_BEFORE_ADMISSION `NOT_ADMITTED_<proof>`: the slot and the run budget
 * are released only on proof), one reconcile receipt (`COMMAND_LOOKUP`) and
 * one audit row (`AUTO:…`). An OPEN or UNREADABLE answer writes nothing: the
 * command stays OUTCOME_UNKNOWN and keeps its slot (a run may exist); so
 * does a FOUND run whose producer dispatch is still PENDING (the owner's
 * Reconcile finishes it with a same-intent replay).
 *
 * What it never does: re-submit, mint an intent, link a run by time or by a
 * candidate scan, settle on a 404 or a refusal, keep a PortalUser, or act on
 * a command of another person or of the other runtime.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeClock } from "../../clock";
import { newAiNativeId } from "../../ids";
import { effectiveCommandState, latestStateOf } from "../experiments.logic";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore, type CommandRow, type DispatchAttemptRow, type PlanNodeRow } from "../experiments.store";
import { STRANDED_DEFAULT_TTL_MS, lastSentAttempt } from "../stranded";
import { linkMatches } from "./classify";
import { AiNativeDispatcherService, leaseLive, scopeOf, settledCall, type DispatchActor } from "./dispatcher.service";
import { AI_NATIVE_RUN_COMMAND_LOOKUP, UnavailableCommandLookup, type AiNativeRunCommandLookup, type CommandLookupProof, type CommandLookupResult } from "./run-admission.port";

export type LookupVerdict =
  | { kind: "ADMITTED"; run_id: string }
  | { kind: "NOT_ADMITTED"; proof: CommandLookupProof }
  | { kind: "OPEN"; open_until_utc_ms: number | null }
  | { kind: "UNREADABLE"; reason_code: string };

/** The reason a NOT_ADMITTED settlement stores on its FAILED_BEFORE_ADMISSION row. */
export function notAdmittedReason(proof: CommandLookupProof): string {
  return `NOT_ADMITTED_${proof}`;
}

/** Every preflight token this command sent (attempt rows with `sent_at`), oldest first, distinct. */
export function sentTokensOf(attempts: readonly DispatchAttemptRow[]): string[] {
  return [...new Set([...attempts].sort((l, r) => l.ordinal - r.ordinal)
    .filter((row) => row.sent_at_utc_ms !== null && row.preflight_token !== null).map((row) => row.preflight_token as string))];
}

/**
 * The lookup and (for FOUND) the scope-only link verify of one command, decided. Pure apart from the two scope-only
 * reads; `lookup` failing to resolve is UNREADABLE `LOOKUP_FAILED`.
 */
export async function lookupVerdict(lookup: AiNativeRunCommandLookup, dispatcher: Pick<AiNativeDispatcherService, "admission">, actor: DispatchActor,
  command: Pick<CommandRow, "client_intent_id">, node: PlanNodeRow, attempts: readonly DispatchAttemptRow[]): Promise<{ verdict: LookupVerdict; lookup: CommandLookupResult }> {
  const scope = scopeOf(actor);
  const answer: CommandLookupResult = await lookup.byClientIntent(scope, command.client_intent_id, { preflightTokens: sentTokensOf(attempts) })
    .catch(() => ({ kind: "UNAVAILABLE" as const, reason_code: "LOOKUP_FAILED" }));
  switch (answer.kind) {
    case "FOUND": {
      const verify = await settledCall(() => dispatcher.admission.requestedSpec(scope, answer.run_id));
      if (verify.kind !== "OK") return { verdict: { kind: "UNREADABLE", reason_code: "LOOKUP_VERIFY_NOT_READABLE" }, lookup: answer };
      return { verdict: linkMatches(verify.body, node) ? { kind: "ADMITTED", run_id: answer.run_id } : { kind: "NOT_ADMITTED", proof: "INTENT_BOUND_ELSEWHERE" }, lookup: answer };
    }
    case "NOT_ADMITTED":
      return { verdict: { kind: "NOT_ADMITTED", proof: answer.proof }, lookup: answer };
    case "OPEN":
      return { verdict: { kind: "OPEN", open_until_utc_ms: answer.open_until_utc_ms }, lookup: answer };
    case "NOT_FOUND":
      return { verdict: { kind: "OPEN", open_until_utc_ms: null }, lookup: answer };
    case "UNAVAILABLE":
      return { verdict: { kind: "UNREADABLE", reason_code: answer.reason_code }, lookup: answer };
  }
}

/** Whether the automatic path may look at a command now (pure; the write re-checks under the lock). */
export function autoResolveCandidate(command: CommandRow, latest: { state: string } | null, attempts: readonly DispatchAttemptRow[], nowUtcMs: number, ttlMs: number): boolean {
  if (!latest || leaseLive(command, nowUtcMs)) return false;
  if (latest.state !== "OUTCOME_UNKNOWN" && latest.state !== "DISPATCHING") return false;
  const sent = lastSentAttempt(attempts);
  return sent !== null && (sent.sent_at_utc_ms as number) + ttlMs <= nowUtcMs;
}

/** Commands one automatic call resolves at most (each costs one producer read and at most one spec read). */
export const AUTO_RESOLVE_MAX = 4;

export type AutoResolveOutcome = { command_id: string; verdict: LookupVerdict["kind"]; written: boolean };

@Injectable()
export class AiNativeIntentResolver {
  private readonly lookup: AiNativeRunCommandLookup;

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AiNativeDispatcherService) private readonly dispatcher: AiNativeDispatcherService,
    @Optional() @Inject(AI_NATIVE_RUN_COMMAND_LOOKUP) lookup: AiNativeRunCommandLookup | null = null,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: Partial<Pick<ControlApiConfig, "RESEARCH_PREFLIGHT_TTL_SECONDS">> | null = null,
  ) {
    this.lookup = lookup ?? new UnavailableCommandLookup();
  }

  private get ttlMs(): number {
    return (this.config?.RESEARCH_PREFLIGHT_TTL_SECONDS ?? STRANDED_DEFAULT_TTL_MS / 1000) * 1000;
  }

  /** False when no producer lookup is bound (FIXTURE, tests without one): callers then skip the automatic path. */
  get bound(): boolean {
    return !(this.lookup instanceof UnavailableCommandLookup);
  }

  /** Best effort, bounded: the automatic path for up to `AUTO_RESOLVE_MAX` of `commandIds`; never throws into the caller. */
  async resolveMany(actor: DispatchActor, commandIds: readonly string[]): Promise<AutoResolveOutcome[]> {
    if (!this.bound) return [];
    const out: AutoResolveOutcome[] = [];
    for (const commandId of [...new Set(commandIds)].slice(0, AUTO_RESOLVE_MAX)) {
      try {
        const done = await this.resolve(actor, commandId);
        if (done) out.push(done);
      } catch {
        // A read never fails because the automatic path could not run; the command keeps its state and its slot.
      }
    }
    return out;
  }

  /** The automatic path for one command; null when it is not a candidate (nothing asked, nothing written). */
  async resolve(actor: DispatchActor, commandId: string): Promise<AutoResolveOutcome | null> {
    if (!this.bound) return null;
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId || command.runtime !== this.dispatcher.admission.runtime) return null;
      const approval = await tx.getApproval(command.approval_id);
      if (!approval || approval.actor_user_id !== actor.actorUserId) return null;
      const node = await tx.getPlanNode(command.node_id);
      const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
      const attempts = await tx.attemptsOfCommand(commandId);
      if (!node || !latest || !autoResolveCandidate(command, latest, attempts, this.clock.now(), this.ttlMs)) return null;
      return { command, node, latest, attempts };
    });
    if (!read) return null;
    const { verdict, lookup } = await lookupVerdict(this.lookup, this.dispatcher, actor, read.command, read.node, read.attempts);
    if (verdict.kind !== "ADMITTED" && verdict.kind !== "NOT_ADMITTED") return { command_id: commandId, verdict: verdict.kind, written: false };
    // A3 U-R1 (BR-63): a run whose dispatch is still PENDING at the producer is left to the owner's Reconcile, which can
    // finish that dispatch with a same-intent replay (it needs the request's PortalUser); linking it here would strand it.
    if (verdict.kind === "ADMITTED" && lookup.kind === "FOUND" && lookup.dispatch_state === "PENDING") return { command_id: commandId, verdict: verdict.kind, written: false };
    const token = read.command.fencing_token;
    const written = await this.dispatcher.fenced(actor, commandId, token, async (tx, command, latest, now) => {
      if (latest.seq !== read.latest.seq || leaseLive(command, now)) return false;
      const state = effectiveCommandState(command, latest, now);
      if (state !== "OUTCOME_UNKNOWN") return false;
      const next = token + 1;
      if (!await tx.casLease(commandId, token, { lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: next })) return false;
      const fencedCommand = { ...command, fencing_token: next };
      const reason = verdict.kind === "ADMITTED" ? null : notAdmittedReason(verdict.proof);
      if (verdict.kind === "ADMITTED") {
        await this.dispatcher.append(tx, fencedCommand, latest, { state: "ADMITTED", reason_code: null, run_id: verdict.run_id, link_verified: true }, next, actor, now);
      } else {
        await this.dispatcher.append(tx, fencedCommand, latest, { state: "FAILED_BEFORE_ADMISSION", reason_code: reason }, next, actor, now);
      }
      const answer = verdict.kind === "ADMITTED" ? "FOUND" as const : "CONFIRMED_NOT_ACCEPTED" as const;
      await tx.insertReconcile({
        reconcile_id: newAiNativeId("rcl"), command_id: commandId, workspace_id: actor.workspaceId, method: "COMMAND_LOOKUP", answer, created_on_reconcile: false,
        attempt_id: null, run_id: verdict.kind === "ADMITTED" ? verdict.run_id : null, reason_code: reason,
        upstream_refs: { lookup: lookup.kind, trigger: "AUTO", ...(lookup.kind === "FOUND" && lookup.dispatch_state ? { dispatch_state: lookup.dispatch_state } : {}) },
        actor_user_id: actor.actorUserId, at_utc_ms: now,
      });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: "aiNativeCommandReconcileV1",
        effect_class: "READ_AUTHORIZED", target_ref: commandId, outcome: "APPLIED", reason_code: `AUTO:COMMAND_LOOKUP:${answer}`, created_at: now });
      return true;
    });
    return { command_id: commandId, verdict: verdict.kind, written: written === true };
  }
}
