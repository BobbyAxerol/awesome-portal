/**
 * S5-B2 · route 8 `POST commands/{cid}/reconcile` (DX-149) and route 9
 * `POST commands/{cid}/dispatch` (retry dispatch), both user requests on the
 * request's own PortalUser (Q-02, Q-08); the owner of the approval only.
 *
 * Reconcile, after the seq check (409 `COMMAND_SEQ_CONFLICT`):
 * - ADMITTED / RUN_LINK_MISMATCH → RUN_ID_VERIFY through the scope-only
 *   requested spec → FOUND (a mismatch appends RUN_LINK_MISMATCH) or UNKNOWN;
 * - OUTCOME_UNKNOWN (stored, or derived from DISPATCHING with an expired
 *   lease) → take a new lease (fencing token + 1, CAS) so a late dispatcher
 *   answer is fenced out, then COMMAND_LOOKUP (`UnavailableCommandLookup`,
 *   `LOOKUP_UNAVAILABLE_BR14`) → SAME_INTENT_REPLAY only with the dispatch
 *   flag on, the approval VALID and the last sent attempt's preflight token
 *   unexpired (`preflightGet`, scope-only): the exact D4 body again as a
 *   `RECONCILE_REPLAY` attempt → 202 `replayed: true` FOUND, 202
 *   `replayed: false` FOUND `created_on_reconcile`, a may-follow-insert
 *   answer or a timeout PROCESSING, a pre-insert refusal TERMINAL_REJECTED on
 *   the receipt only (the command stays OUTCOME_UNKNOWN: admission runs
 *   before the upstream replay lookup, so it proves nothing about the
 *   original send) → otherwise UNKNOWN (`LOOKUP_UNAVAILABLE_BR14`, next action
 *   Open Run Library); never linked by time;
 * - any other state, or a live lease (a dispatch or reconcile in flight) →
 *   409 `RECONCILE_NOT_APPLICABLE`.
 * Exactly one `rcl_` receipt per call; a 404 is never CONFIRMED_NOT_ACCEPTED.
 *
 * Retry dispatch: READY with no live lease, or WAITING_RESOURCE once its
 * `retry_after_seconds` passed (409 `RETRY_NOT_YET` before); approval VALID
 * (409 `APPROVAL_EXPIRED`); upstream flags (409 `DISPATCH_DEPENDENCY_REQUIRED`);
 * new lease with token + 1, then the same dispatcher, same `client_intent_id`,
 * awaited inside the request and bounded by `AI_NATIVE_DISPATCH_TIMEOUT_MS`.
 *
 * What it never does: keep the PortalUser, retry an OUTCOME_UNKNOWN create,
 * re-implement the upstream `stableId` (Q-03), or answer "not accepted".
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { PortalUser } from "../../../domain";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { requestDigest, type AiNativeOperationId } from "../../commands";
import { newAiNativeId } from "../../ids";
import {
  AI_NATIVE_APPROVAL_RECEIPT_LABEL,
  AI_NATIVE_EXPERIMENT_LIMITS,
  AiNativeCommandReconcileResultSchema,
  AiNativeCommandRetryDispatchResultSchema,
  type AiNativeCommandReconcileRequest,
  type AiNativeCommandReconcileResult,
  type AiNativeCommandRetryDispatchRequest,
  type AiNativeCommandRetryDispatchResult,
  type AiNativeCommandSummary,
  type AiNativeDispatchRequestOutcome,
  type AiNativeReconcileAnswer,
  type AiNativeReconcileMethod,
} from "../experiments.contract";
import { DispatchDependencyRequired } from "../experiments.errors";
import { settleExpiredOnTouch } from "../experiments.expiry";
import { approvalEffective, effectiveCommandState, latestStateOf, toCommandSummary } from "../experiments.logic";
import { AiNativeExperimentsService } from "../experiments.service";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  commandNotReadable,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type ApprovalRow,
  type CommandRow,
  type CommandStateRow,
  type DispatchAttemptRow,
  type PlanNodeRow,
} from "../experiments.store";
import { linkMatches } from "./classify";
import { approvalExpired, CommandSeqConflict, commandNotRetryable, reconcileNotApplicable, RetryNotYet } from "./dispatch.errors";
import { AiNativeDispatcherService, leaseLive, raceDeadline, scopeOf, settledCall, type DispatchActor, type SettledCreate } from "./dispatcher.service";
import { AI_NATIVE_RUN_COMMAND_LOOKUP, UnavailableCommandLookup, type AiNativeRunCommandLookup } from "./run-admission.port";

/** The keyed writes of routes 8 and 9, members of `AiNativeOperationId` (`commands.ts`, appended by S5-D1). */
export type AiNativeCommandsOperationId = Extract<AiNativeOperationId, "aiNativeCommandReconcileV1" | "aiNativeCommandRetryDispatchV1">;

function digestOf(operationId: AiNativeCommandsOperationId, target: string, body: unknown): string {
  return requestDigest(operationId, target, body);
}

interface OwnedCommand {
  command: CommandRow;
  approval: ApprovalRow;
  node: PlanNodeRow;
  states: CommandStateRow[];
  latest: CommandStateRow;
}

interface ReceiptDraft {
  method: AiNativeReconcileMethod;
  answer: AiNativeReconcileAnswer;
  created_on_reconcile: boolean;
  attempt_id: string | null;
  run_id: string | null;
  reason_code: string | null;
  upstream_refs: Record<string, unknown> | null;
}

@Injectable()
export class AiNativeCommandsService {
  private readonly lookup: AiNativeRunCommandLookup;

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AiNativeDispatcherService) private readonly dispatcher: AiNativeDispatcherService,
    @Optional() @Inject(AI_NATIVE_RUN_COMMAND_LOOKUP) lookup: AiNativeRunCommandLookup | null = null,
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate"> | null = null,
  ) {
    this.lookup = lookup ?? new UnavailableCommandLookup();
  }

  private get timeoutMs(): number {
    return this.dispatcher.timeoutMs();
  }

  private get leaseMs(): number {
    return this.dispatcher.leaseMs();
  }

  // ------------------------------------------------------------------ route 8

  async reconcile(user: PortalUser, actor: DispatchActor, commandId: string, request: AiNativeCommandReconcileRequest, requestId: string)
    : Promise<AiNativeCommandReconcileResult> {
    const operationId: AiNativeCommandsOperationId = "aiNativeCommandReconcileV1";
    const { idempotency_key: key, ...body } = request;
    const digest = digestOf(operationId, commandId, body);
    const claim = await this.store.withActor(actor, "write", async (tx) => {
      const prior = await this.prior(tx, actor, key, operationId, digest);
      if (prior) return { path: "REPLAY", reconcileId: String(prior.reconcile_id) } as const;
      await tx.lockCommand(commandId);
      const owned = await this.owned(tx, actor, commandId);
      if (body.expected_command_seq !== owned.latest.seq) throw new CommandSeqConflict(owned.latest.seq);
      const now = this.clock.now();
      if (leaseLive(owned.command, now)) throw reconcileNotApplicable("in-flight");
      const state = effectiveCommandState(owned.command, owned.latest, now);
      const linked = owned.states.find((row) => row.run_id !== null) ?? null;
      if ((state === "ADMITTED" || state === "RUN_LINK_MISMATCH") && linked?.run_id) return { path: "VERIFY", owned, runId: linked.run_id } as const;
      if (state !== "OUTCOME_UNKNOWN") throw reconcileNotApplicable(state);
      const token = owned.command.fencing_token + 1;
      const taken = await tx.casLease(commandId, owned.command.fencing_token, {
        lease_owner: `reconcile:${requestId}`.slice(0, 200), lease_expires_at_utc_ms: now + this.leaseMs, fencing_token: token,
      });
      if (!taken) throw new CommandSeqConflict(owned.latest.seq);
      return { path: "CHAIN", owned: { ...owned, command: { ...owned.command, fencing_token: token } }, token, attempts: await tx.attemptsOfCommand(commandId) } as const;
    }).catch(async (error: unknown) => {
      // B1-F1: a refused reconcile of an expired, never-sent command settles it (refund); the refusal itself is unchanged.
      await settleExpiredOnTouch(this.store, actor, [commandId], () => this.clock.now());
      throw error;
    });
    if (claim.path === "REPLAY") return this.reconcileReplayAnswer(actor, claim.reconcileId, commandId);

    const scope = scopeOf(actor);
    if (claim.path === "VERIFY") {
      const verify = await settledCall(() => this.dispatcher.admission.requestedSpec(scope, claim.runId));
      const match = verify.kind === "OK" ? linkMatches(verify.body, claim.owned.node) : null;
      const draft: ReceiptDraft = {
        method: "RUN_ID_VERIFY", answer: match === null ? "UNKNOWN" : "FOUND", created_on_reconcile: false, attempt_id: null, run_id: claim.runId,
        reason_code: match === false ? "RUN_LINK_MISMATCH" : verify.kind === "REFUSED" ? verify.code : verify.kind === "ABSENT" ? verify.reason_code : verify.kind === "FAILED" ? "VERIFY_FAILED_UNTYPED" : null,
        upstream_refs: verify.kind === "OK" ? { requested_spec_digest: verify.body.requested_spec_digest, alpha_version_id: verify.body.alpha_version_id }
          : verify.kind === "REFUSED" ? { native_status: verify.status, native_code: verify.code } : null,
      };
      const id = await this.store.withActor(actor, "write", async (tx) => {
        await tx.lockCommand(commandId);
        const owned = await this.owned(tx, actor, commandId);
        if (match === false && owned.latest.state === "ADMITTED") {
          await this.dispatcher.append(tx, owned.command, owned.latest, { state: "RUN_LINK_MISMATCH", reason_code: "RUN_LINK_MISMATCH" }, owned.command.fencing_token, actor, this.clock.now());
        }
        return this.writeReceipt(tx, actor, commandId, draft, key, operationId, digest);
      });
      return this.reconcileAnswer(actor, id, commandId, false);
    }

    // CHAIN under our token.
    const { owned, token } = claim;
    const refs: Record<string, unknown> = {};
    const lookup = await this.lookup.byClientIntent(scope, owned.command.client_intent_id).catch(() => ({ kind: "UNAVAILABLE" as const, reason_code: "LOOKUP_FAILED" }));
    refs.lookup = lookup.kind === "UNAVAILABLE" ? lookup.reason_code : lookup.kind;
    if (lookup.kind === "FOUND") {
      const verify = await settledCall(() => this.dispatcher.admission.requestedSpec(scope, lookup.run_id));
      if (verify.kind === "OK" && linkMatches(verify.body, owned.node)) {
        const id = await this.finishChain(actor, commandId, token, {
          method: "COMMAND_LOOKUP", answer: "FOUND", created_on_reconcile: false, attempt_id: null, run_id: lookup.run_id, reason_code: null, upstream_refs: refs,
        }, key, operationId, digest, { state: "ADMITTED", run_id: lookup.run_id });
        return this.reconcileAnswer(actor, id, commandId, false);
      }
      refs.lookup_verify = verify.kind === "OK" ? "MISMATCH" : verify.kind;
    }

    const skip = await this.replaySkipReason(owned, claim.attempts);
    if (skip.reason !== null) {
      refs.replay_skipped = skip.reason;
      const id = await this.finishChain(actor, commandId, token, {
        method: "NONE", answer: "UNKNOWN", created_on_reconcile: false, attempt_id: null, run_id: null, reason_code: "LOOKUP_UNAVAILABLE_BR14", upstream_refs: refs,
      }, key, operationId, digest, owned.latest.state === "DISPATCHING" ? { state: "OUTCOME_UNKNOWN", run_id: null } : null);
      return this.reconcileAnswer(actor, id, commandId, false);
    }

    // SAME_INTENT_REPLAY, awaited and bounded like a dispatch.
    const controller = new AbortController();
    try {
      const deadline = this.clock.now() + this.timeoutMs;
      const sent = await this.dispatcher.sendCreate({
        actor, command: owned.command, node: owned.node, token, kind: "RECONCILE_REPLAY", preflightToken: skip.preflightToken as string,
        user, requestId, remainingMs: this.timeoutMs, signal: controller.signal, state: null,
      });
      if (!sent.sent) throw new CommandSeqConflict(owned.latest.seq);
      if (sent.result === null) {
        await this.dispatcher.timeoutAfterSend(actor, commandId, token, sent.attempt, owned.latest.state === "DISPATCHING" ? "OUTCOME_UNKNOWN" : null);
        this.dispatcher.trackLate(sent.pending.then((late) => this.dispatcher.settleCreate({
          actor, commandId, attempt: sent.attempt, node: owned.node, token, late: true, mode: "REPLAY", signal: null,
        }, late)));
        const id = await this.store.withActor(actor, "write", (tx) => this.writeReceipt(tx, actor, commandId, {
          method: "SAME_INTENT_REPLAY", answer: "PROCESSING", created_on_reconcile: false, attempt_id: sent.attempt.attempt_id, run_id: null,
          reason_code: "DISPATCH_TIMEOUT", upstream_refs: refs,
        }, key, operationId, digest));
        return this.reconcileAnswer(actor, id, commandId, false);
      }
      let receiptId = "";
      const settled = await this.dispatcher.settleCreate({
        actor, commandId, attempt: sent.attempt, node: owned.node, token, late: false, mode: "REPLAY", signal: controller.signal, deadlineUtcMs: deadline,
        extra: async (tx, done) => {
          receiptId = await this.writeReceipt(tx, actor, commandId, this.replayDraft(done, sent.attempt, refs), key, operationId, digest);
        },
      }, sent.result);
      if (!settled.written) throw new CommandSeqConflict(owned.latest.seq);
      return this.reconcileAnswer(actor, receiptId, commandId, false);
    } finally {
      controller.abort();
    }
  }

  private replayDraft(settled: SettledCreate, attempt: DispatchAttemptRow, refs: Record<string, unknown>): ReceiptDraft {
    const base = { method: "SAME_INTENT_REPLAY" as const, attempt_id: attempt.attempt_id, upstream_refs: refs };
    if (settled.link_conflict) return { ...base, answer: "UNKNOWN", created_on_reconcile: false, run_id: null, reason_code: "RUN_ALREADY_LINKED" };
    switch (settled.classification.outcome) {
      case "ADMITTED":
        return { ...base, answer: "FOUND", created_on_reconcile: settled.replayed === false, run_id: settled.run_id, reason_code: settled.reason_code };
      case "FAILED_BEFORE_ADMISSION":
        return { ...base, answer: "TERMINAL_REJECTED", created_on_reconcile: false, run_id: null, reason_code: settled.reason_code };
      default:
        return { ...base, answer: "PROCESSING", created_on_reconcile: false, run_id: null, reason_code: settled.reason_code };
    }
  }

  /** Why a same-intent replay is not allowed now (DX-149 step 3), or the stored preflight token to replay with. */
  private async replaySkipReason(owned: OwnedCommand, attempts: readonly DispatchAttemptRow[]): Promise<{ reason: string | null; preflightToken: string | null }> {
    if (!this.dispatcher.dispatchEnabled()) return { reason: "AI_NATIVE_DISPATCH_NOT_ENABLED", preflightToken: null };
    if (owned.command.runtime !== this.dispatcher.admission.runtime || !this.dispatcher.admission.canCreate) return { reason: "RUNTIME_CANNOT_REPLAY", preflightToken: null };
    if (approvalEffective(owned.approval, this.clock.now()) !== "VALID") return { reason: "APPROVAL_EXPIRED", preflightToken: null };
    const last = [...attempts].reverse().find((row) => row.sent_at_utc_ms !== null && row.preflight_token !== null) ?? null;
    if (!last?.preflight_token) return { reason: "NO_SENT_ATTEMPT", preflightToken: null };
    const stored = await settledCall(() => this.dispatcher.admission.preflightGet(scopeOf({ actorUserId: owned.approval.actor_user_id, workspaceId: owned.command.workspace_id }), last.preflight_token as string));
    if (stored.kind !== "OK") return { reason: stored.kind === "REFUSED" ? stored.code : "PREFLIGHT_TOKEN_NOT_READABLE", preflightToken: null };
    if (!(stored.body.expires_at_utc_ms > this.clock.now())) return { reason: "PREFLIGHT_TOKEN_EXPIRED", preflightToken: null };
    if (stored.body.preflight_token !== last.preflight_token) return { reason: "PREFLIGHT_TOKEN_NOT_READABLE", preflightToken: null };
    return { reason: null, preflightToken: last.preflight_token };
  }

  /** The end of a chain that sent nothing (or linked from a lookup): receipt (+ state), lease released, under our token. */
  private async finishChain(actor: DispatchActor, commandId: string, token: number, draft: ReceiptDraft, key: string, operationId: AiNativeCommandsOperationId,
    digest: string, move: { state: "OUTCOME_UNKNOWN" | "ADMITTED"; run_id: string | null } | null): Promise<string> {
    const id = await this.dispatcher.fenced(actor, commandId, token, async (tx, command, latest, now) => {
      if (move?.state === "ADMITTED") {
        await this.dispatcher.append(tx, command, latest, { state: "ADMITTED", reason_code: null, run_id: move.run_id, link_verified: true }, token, actor, now);
      } else if (move?.state === "OUTCOME_UNKNOWN") {
        await this.dispatcher.append(tx, command, latest, { state: "OUTCOME_UNKNOWN", reason_code: draft.reason_code }, token, actor, now);
      }
      await this.dispatcher.release(tx, command, token);
      return this.writeReceipt(tx, actor, commandId, draft, key, operationId, digest);
    });
    if (id === null) throw new AiNativeError("COMMAND_SEQ_CONFLICT", "The command changed; read it again and retry.", 409);
    return id;
  }

  private async writeReceipt(tx: AiNativeExperimentsTx, actor: DispatchActor, commandId: string, draft: ReceiptDraft, key: string,
    operationId: AiNativeCommandsOperationId, digest: string): Promise<string> {
    const now = this.clock.now();
    const reconcileId = newAiNativeId("rcl");
    await tx.insertReconcile({ reconcile_id: reconcileId, command_id: commandId, workspace_id: actor.workspaceId, ...draft, actor_user_id: actor.actorUserId, at_utc_ms: now });
    await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: operationId, actor_user_id: actor.actorUserId,
      request_digest: digest, response: { reconcile_id: reconcileId, command_id: commandId }, created_at_utc_ms: now });
    await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: operationId,
      effect_class: "READ_AUTHORIZED", target_ref: commandId, outcome: "APPLIED", reason_code: `${draft.method}:${draft.answer}`.slice(0, 160), created_at: now });
    return reconcileId;
  }

  private async reconcileReplayAnswer(actor: DispatchActor, reconcileId: string, commandId: string): Promise<AiNativeCommandReconcileResult> {
    return this.reconcileAnswer(actor, reconcileId, commandId, true);
  }

  private async reconcileAnswer(actor: DispatchActor, reconcileId: string, commandId: string, replayed: boolean): Promise<AiNativeCommandReconcileResult> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId) throw commandNotReadable();
      const reconciles = await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax);
      return { command, states: await tx.commandStates([commandId]), reconciles };
    });
    const row = read.reconciles.find((item) => item.reconcile_id === reconcileId);
    if (!row) throw AiNativeError.unavailable("The reconcile receipt could not be read; read the command again.");
    return AiNativeCommandReconcileResultSchema.parse({
      schema_version: "ai_native.command_reconcile.v1",
      reconcile: {
        reconcile_id: row.reconcile_id, command_id: row.command_id, method: row.method, answer: row.answer, created_on_reconcile: row.created_on_reconcile,
        attempt_id: row.attempt_id, run_id: row.run_id, reason_code: row.reason_code, at_utc_ms: row.at_utc_ms,
      },
      command: toCommandSummary({ command: read.command, states: read.states, reconciles: read.reconciles, nowUtcMs: now }),
      replayed,
    });
  }

  // ------------------------------------------------------------------ route 9

  async retryDispatch(user: PortalUser, actor: DispatchActor, commandId: string, request: AiNativeCommandRetryDispatchRequest, requestId: string)
    : Promise<{ result: AiNativeCommandRetryDispatchResult; replayed: boolean }> {
    const operationId: AiNativeCommandsOperationId = "aiNativeCommandRetryDispatchV1";
    const missing = this.dispatcher.missingDependencyFlags();
    if (missing.length > 0) throw new DispatchDependencyRequired(missing);
    const { idempotency_key: key, ...body } = request;
    const digest = digestOf(operationId, commandId, body);
    const claim = await this.store.withActor(actor, "write", async (tx) => {
      const prior = await this.prior(tx, actor, key, operationId, digest);
      if (prior) return { replay: true } as const;
      await tx.lockCommand(commandId);
      const owned = await this.owned(tx, actor, commandId);
      if (body.expected_command_seq !== owned.latest.seq) throw new CommandSeqConflict(owned.latest.seq);
      const now = this.clock.now();
      const state = effectiveCommandState(owned.command, owned.latest, now);
      if (state === "WAITING_RESOURCE") {
        const wait = owned.latest.retry_after_seconds;
        const notBefore = owned.latest.at_utc_ms + (wait ?? 0) * 1_000;
        if (notBefore > now) throw new RetryNotYet(Math.max(1, Math.ceil((notBefore - now) / 1_000)));
      } else if (state !== "READY" || leaseLive(owned.command, now)) {
        throw commandNotRetryable(state === "READY" ? "READY (dispatch in progress)" : state);
      }
      if (approvalEffective(owned.approval, now) !== "VALID") throw approvalExpired();
      const token = owned.command.fencing_token + 1;
      const taken = await tx.casLease(commandId, owned.command.fencing_token, {
        lease_owner: `retry:${requestId}`.slice(0, 200), lease_expires_at_utc_ms: now + this.leaseMs, fencing_token: token,
      });
      if (!taken) throw new CommandSeqConflict(owned.latest.seq);
      if (state === "WAITING_RESOURCE") {
        await this.dispatcher.append(tx, owned.command, owned.latest, { state: "READY", reason_code: "RETRY_REQUESTED" }, token, actor, now);
      }
      await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: operationId, actor_user_id: actor.actorUserId,
        request_digest: digest, response: { command_id: commandId }, created_at_utc_ms: now });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: operationId,
        effect_class: "APPROVE_DISPATCH", target_ref: commandId, outcome: "APPLIED", reason_code: null, created_at: now });
      return { token, sessionId: owned.approval.session_id } as const;
    }).catch(async (error: unknown) => {
      // B1-F1: 409 APPROVAL_EXPIRED (or any refusal) on an expired, never-sent command settles it to FAILED_BEFORE_ADMISSION and refunds it.
      await settleExpiredOnTouch(this.store, actor, [commandId], () => this.clock.now());
      throw error;
    });
    if ("replay" in claim) {
      return { result: await this.retryAnswer(actor, commandId, { outcome: "SKIPPED_REPLAY", reason_code: null }, true), replayed: true };
    }
    if (claim.sessionId) await this.experiments?.invalidate(actor, claim.sessionId);
    const dispatch = await this.dispatchNow(user, actor, commandId, requestId, claim.token);
    return { result: await this.retryAnswer(actor, commandId, dispatch, false), replayed: false };
  }

  /** Q-02, as the approve path: awaited inside the request, bounded, the signal aborted in `finally`. */
  private async dispatchNow(user: PortalUser, actor: DispatchActor, commandId: string, requestId: string, token: number)
    : Promise<{ outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }> {
    const controller = new AbortController();
    const timeoutMs = this.timeoutMs;
    try {
      const started = this.dispatcher.start(commandId, user, requestId, { actor, fencingToken: token, deadlineUtcMs: this.clock.now() + timeoutMs, signal: controller.signal });
      const raced = await raceDeadline(started.then((value) => ({ kind: "OK" as const, status: 200, body: value }), () => ({ kind: "FAILED" as const })), timeoutMs, null);
      if (!raced.done) return { outcome: "TIMED_OUT", reason_code: "DISPATCH_TIMEOUT" };
      if (raced.result.kind !== "OK") return { outcome: "SETTLED", reason_code: "DISPATCHER_FAILED" };
      return raced.result.body;
    } finally {
      controller.abort();
    }
  }

  private async retryAnswer(actor: DispatchActor, commandId: string, dispatch: { outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }, replayed: boolean)
    : Promise<AiNativeCommandRetryDispatchResult> {
    const now = this.clock.now();
    const command = await this.summary(actor, commandId, now, dispatch.outcome === "TIMED_OUT");
    return AiNativeCommandRetryDispatchResultSchema.parse({
      schema_version: "ai_native.command_dispatch.v1", label: AI_NATIVE_APPROVAL_RECEIPT_LABEL, command, dispatch, replayed,
    });
  }

  private async summary(actor: DispatchActor, commandId: string, now: number, dispatchTimedOut = false): Promise<AiNativeCommandSummary> {
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId) throw commandNotReadable();
      return { command, states: await tx.commandStates([commandId]), reconciles: await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax) };
    });
    return toCommandSummary({ ...read, nowUtcMs: now, dispatchTimedOut });
  }

  // ------------------------------------------------------------------ helpers

  /** The command of this workspace whose approval this actor gave (V1 writes: the owner only; one neutral 404 / 403). */
  private async owned(tx: AiNativeExperimentsTx, actor: DispatchActor, commandId: string): Promise<OwnedCommand> {
    const command = await tx.getCommand(commandId);
    if (!command || command.workspace_id !== actor.workspaceId) throw commandNotReadable();
    const approval = await tx.getApproval(command.approval_id);
    const node = await tx.getPlanNode(command.node_id);
    if (!approval || !node) throw commandNotReadable();
    if (approval.actor_user_id !== actor.actorUserId) throw commandNotReadable(403);
    const states = await tx.commandStates([commandId]);
    const latest = latestStateOf(commandId, states);
    if (!latest) throw AiNativeError.unavailable("The command state could not be read; nothing was changed.");
    return { command, approval, node, states, latest };
  }

  private async prior(tx: AiNativeExperimentsTx, actor: DispatchActor, key: string, operationId: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== operationId || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }
}
