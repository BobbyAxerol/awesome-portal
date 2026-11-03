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
 * S6-B2 (DX-173, DX-174, DX-177…DX-179): the replay step also refuses while
 * the approval is revoked or the experiment paused (it already refused after
 * expiry); retry dispatch takes the experiment lock before the command lock
 * and gains the own gates (409 `APPROVAL_REVOKED`, `PLAN_SUPERSEDED`,
 * `DISPATCH_PAUSED`), and while `FEATURE_AI_NATIVE_BATCH` is on the pacing
 * verdict (409 `DISPATCH_PACING_ACTIVE`, nothing written; a dispatch appends
 * its `pcr_` receipt in the claim transaction). The synchronous dispatch is
 * the shared helper (`dispatch-now.ts`).
 *
 * A3 U-R1 (BR-14, BR-63): with the producer lookup bound (REAL), COMMAND_LOOKUP
 * names every token the command sent: FOUND + link verified → ADMITTED;
 * NOT_ADMITTED (proof: the intent is closed, or held by another request) →
 * CONFIRMED_NOT_ACCEPTED and FAILED_BEFORE_ADMISSION `NOT_ADMITTED_<proof>`;
 * OPEN → the replay step as before, else UNKNOWN with
 * `next_check_not_before_utc_ms`; not readable (lost membership, refused) →
 * UNKNOWN with that reason, never "not created" (`intent-resolve.ts`).
 *
 * What it never does: keep the PortalUser, retry an OUTCOME_UNKNOWN create,
 * re-implement the upstream `stableId` (Q-03), or answer "not accepted".
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { CONTROL_API_CONFIG } from "../../../tokens";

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
import { DispatchDependencyRequired, DispatchPacingActive } from "../experiments.errors";
import { AI_NATIVE_DISPATCH_PACING, UnavailablePacing, type AiNativeDispatchPacing, type AiNativePacingVerdict } from "../experiments.ports";
import { settleExpiredOnTouch } from "../experiments.expiry";
import { effectiveCommandState, latestStateOf, toCommandSummary } from "../experiments.logic";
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
import { toReconcile } from "./command-read.service"; // S12-P2B (BR-14 consumer half)
import { approvalExpired, CommandSeqConflict, commandNotRetryable, reconcileNotApplicable, RetryNotYet } from "./dispatch.errors";
import { AiNativeDispatcherService, leaseLive, scopeOf, settledCall, type DispatchActor, type SettledCreate } from "./dispatcher.service";
// S6-B2: shared synchronous dispatch, own gates and pacing.
import { dispatchWithinRequest } from "./dispatch-now";
import { gateError, pacingDeferred, pacingReceiptRow } from "./dispatch.errors";
import { dispatchGateRefusal, readGateFacts, type DispatchGateFacts } from "./gates";
import { boundedPacingVerdict, type PacingConfig } from "./pacing.service";
import { AI_NATIVE_RUN_COMMAND_LOOKUP, UnavailableCommandLookup, type AiNativeRunCommandLookup } from "./run-admission.port";
import { lookupVerdict, notAdmittedReason } from "./intent-resolve"; // A3 U-R1

/** S12-P2B (BR-14 consumer half): candidate scan bounds (one page, the newest few checked, a clock skew margin). */
export const RECONCILE_CANDIDATE_PAGE = 50;
export const RECONCILE_CANDIDATES_MAX = 8;
export const RECONCILE_CANDIDATE_SKEW_MS = 60_000;

/**
 * S12-P2B (BR-14 consumer half, DX-P2B-02): a replay answer that says nothing about the original intent.
 * `RESEARCH_RUN_PREFLIGHT_STALE` on a replay = freshness refused before the bind (the 600 s TTL passed) →
 * `PREFLIGHT_STALE_AFTER_TTL`; the 409 `RESEARCH_RUN_CREATE_INVALID` that collapses `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT`
 * (BR-67) → `INTENT_CONFLICT_COLLAPSED`. Both stay OUTCOME_UNKNOWN; neither is retried with a new intent.
 */
export function replayAmbiguityOf(settled: Pick<SettledCreate, "classification" | "reason_code">): "PREFLIGHT_STALE_AFTER_TTL" | "INTENT_CONFLICT_COLLAPSED" | null {
  if (settled.classification.outcome !== "OUTCOME_UNKNOWN") return null;
  if (settled.reason_code === "RESEARCH_RUN_PREFLIGHT_STALE") return "PREFLIGHT_STALE_AFTER_TTL";
  if (settled.reason_code === "RESEARCH_RUN_CREATE_INVALID" && settled.classification.phase === "MAY_FOLLOW_INSERT") return "INTENT_CONFLICT_COLLAPSED";
  if (settled.reason_code === "RESEARCH_RUN_INTENT_CONFLICT") return "INTENT_CONFLICT_COLLAPSED"; // A3 U-R1 (BR-67): typed, same meaning on a replay
  return null;
}

/** The store actor of a research scope. */
function scopeActor(scope: { workspaceId: string; actorUserId: string }): DispatchActor {
  return { workspaceId: scope.workspaceId, actorUserId: scope.actorUserId };
}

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
    @Optional() @Inject(AiNativeExperimentsService) private readonly experiments: (Pick<AiNativeExperimentsService, "invalidate">
      /* S6-B2 */ & Partial<Pick<AiNativeExperimentsService, "batchEnabled">>) | null = null,
    /* S6-B2 (DX-172): the pacing port and its settings, consulted by route 9 only while FEATURE_AI_NATIVE_BATCH is on. */
    @Optional() @Inject(AI_NATIVE_DISPATCH_PACING) pacing: AiNativeDispatchPacing | null = null,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly pacingConfig: PacingConfig | null = null,
  ) {
    this.lookup = lookup ?? new UnavailableCommandLookup();
    this.pacing = pacing ?? new UnavailablePacing();
  }

  private readonly pacing: AiNativeDispatchPacing;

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
      return { path: "CHAIN", owned: { ...owned, command: { ...owned.command, fencing_token: token } }, token, attempts: await tx.attemptsOfCommand(commandId),
        /* S6-B2 */ gate: await readGateFacts(tx, owned.approval) } as const;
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
    // A3 U-R1 (BR-14): the producer's intent lookup with every token this command sent, decided with the link verify.
    const { verdict, lookup } = await lookupVerdict(this.lookup, this.dispatcher, actor, owned.command, owned.node, claim.attempts);
    refs.lookup = lookup.kind === "UNAVAILABLE" ? lookup.reason_code : lookup.kind;
    // A3 U-R1 (BR-63): the producer holds the run but its dispatch is PENDING: a same-intent replay (accepted past the TTL
    // for a bound intent) finishes it when the replay gates allow; otherwise the run is linked and the state says PENDING.
    const redrive = verdict.kind === "ADMITTED" && lookup.kind === "FOUND" && lookup.dispatch_state === "PENDING" ? this.redriveToken(owned, claim.attempts, claim.gate) : null;
    if (verdict.kind === "ADMITTED" && redrive === null) {
      if (lookup.kind === "FOUND" && lookup.dispatch_state) refs.dispatch_state = lookup.dispatch_state;
      const id = await this.finishChain(actor, commandId, token, {
        method: "COMMAND_LOOKUP", answer: "FOUND", created_on_reconcile: false, attempt_id: null, run_id: verdict.run_id, reason_code: null, upstream_refs: refs,
      }, key, operationId, digest, { state: "ADMITTED", run_id: verdict.run_id });
      return this.reconcileAnswer(actor, id, commandId, false);
    }
    if (redrive !== null) refs.dispatch_state = "PENDING";
    if (verdict.kind === "NOT_ADMITTED") {
      // A3 U-R1: proof of non-admission at the producer: the command settles FAILED_BEFORE_ADMISSION (slot and budget released).
      const reason = notAdmittedReason(verdict.proof);
      const id = await this.finishChain(actor, commandId, token, {
        method: "COMMAND_LOOKUP", answer: "CONFIRMED_NOT_ACCEPTED", created_on_reconcile: false, attempt_id: null, run_id: null, reason_code: reason, upstream_refs: refs,
      }, key, operationId, digest, { state: "FAILED_BEFORE_ADMISSION", run_id: null });
      return this.reconcileAnswer(actor, id, commandId, false);
    }
    if (lookup.kind === "FOUND") refs.lookup_verify = "NOT_READABLE";
    // A3 U-R1: a send may still be admitted until the latest live preflight expires; after it the lookup is decisive.
    if (verdict.kind === "OPEN" && verdict.open_until_utc_ms !== null) refs.next_check_not_before_utc_ms = verdict.open_until_utc_ms;

    const skip = redrive !== null ? { reason: null, preflightToken: redrive } : await this.replaySkipReason(owned, claim.attempts, claim.gate);
    if (skip.reason !== null) {
      refs.replay_skipped = skip.reason;
      // S12-P2B (BR-14 consumer half): after the preflight TTL (or with nothing replayable) list unproven candidates from the
      // reads that exist (Run Library page of the node's alpha + scope-only requested spec); never linked, never re-created.
      const candidates = await this.unprovenCandidates(scope, owned, claim.attempts);
      if (candidates !== null) {
        refs.candidate_scan = candidates.state;
        refs.candidates = candidates.run_ids;
      }
      // A3 U-R1: with the producer lookup bound the reason is its own (open until a deadline, or not readable); BR-14 otherwise.
      const unknownReason = lookup.kind === "UNAVAILABLE" && lookup.reason_code === "LOOKUP_UNAVAILABLE_BR14" ? "LOOKUP_UNAVAILABLE_BR14"
        : verdict.kind === "OPEN" ? "INTENT_OPEN_UNTIL_PREFLIGHT_EXPIRY" : verdict.kind === "UNREADABLE" ? verdict.reason_code : "LOOKUP_UNAVAILABLE_BR14";
      const id = await this.finishChain(actor, commandId, token, {
        method: lookup.kind === "UNAVAILABLE" && lookup.reason_code === "LOOKUP_UNAVAILABLE_BR14" ? "NONE" : "COMMAND_LOOKUP", answer: "UNKNOWN", created_on_reconcile: false,
        attempt_id: null, run_id: null, reason_code: unknownReason, upstream_refs: refs,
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
    // S12-P2B (BR-14 consumer half): a replay refused STALE (the TTL passed before the bind) or answered the collapsed
    // conflict proves nothing about the original intent: UNKNOWN with a typed reason, never PROCESSING, never a new intent.
    const ambiguity = replayAmbiguityOf(settled);
    if (ambiguity !== null) {
      return { ...base, answer: "UNKNOWN", created_on_reconcile: false, run_id: null, reason_code: ambiguity, upstream_refs: { ...refs, native_code: settled.reason_code } };
    }
    switch (settled.classification.outcome) {
      case "ADMITTED":
        return { ...base, answer: "FOUND", created_on_reconcile: settled.replayed === false, run_id: settled.run_id, reason_code: settled.reason_code };
      case "FAILED_BEFORE_ADMISSION":
        return { ...base, answer: "TERMINAL_REJECTED", created_on_reconcile: false, run_id: null, reason_code: settled.reason_code };
      default:
        return { ...base, answer: "PROCESSING", created_on_reconcile: false, run_id: null, reason_code: settled.reason_code };
    }
  }

  /**
   * S12-P2B (BR-14 consumer half, DX-P2B-02): candidates for a stranded intent from the reads that exist. One Run Library
   * page of the node's alpha (scope-only, newest first, ≤ 50) narrowed to runs of the node's AlphaVersion created no
   * earlier than the first sent attempt (less a 60 s skew) and not linked to a command of this experiment; each of the
   * newest 8 is checked with the scope-only requested spec (`linkMatches`). The answer stays UNKNOWN: a matching run may
   * be another person's identical run, so a candidate is never linked and the user opens it from the Run Library.
   * Null when no scan was possible (no binding, no alpha, nothing sent).
   */
  private async unprovenCandidates(scope: ReturnType<typeof scopeOf>, owned: OwnedCommand, attempts: readonly DispatchAttemptRow[])
    : Promise<{ state: "SCANNED" | "NOT_READABLE"; run_ids: string[] } | null> {
    const admission = this.dispatcher.admission;
    const binding = owned.node.requested_spec.alpha_binding as { alpha_id?: unknown; alpha_version_id?: unknown } | undefined;
    const sentAt = attempts.filter((row) => row.sent_at_utc_ms !== null).map((row) => row.sent_at_utc_ms as number).sort((a, b) => a - b)[0];
    if (!admission.runsOfAlpha || owned.command.runtime !== admission.runtime || typeof binding?.alpha_id !== "string" || sentAt === undefined) return null;
    const page = await settledCall(() => admission.runsOfAlpha!(scope, binding.alpha_id as string, RECONCILE_CANDIDATE_PAGE));
    if (page.kind !== "OK") return { state: "NOT_READABLE", run_ids: [] };
    const linked = new Set((await this.store.withActor(scopeActor(scope), "read", (tx) => tx.linkedRunsOfExperiment(owned.approval.experiment_id))).map((row) => row.run_id));
    const recent = page.body
      .filter((row) => row.created_at_utc_ms >= sentAt - RECONCILE_CANDIDATE_SKEW_MS && !linked.has(row.run_id)
        && (row.alpha_version_id === null || row.alpha_version_id === binding.alpha_version_id))
      .sort((a, b) => b.created_at_utc_ms - a.created_at_utc_ms)
      .slice(0, RECONCILE_CANDIDATES_MAX);
    const checked = await Promise.all(recent.map(async (row) => {
      const spec = await settledCall(() => admission.requestedSpec(scope, row.run_id));
      return spec.kind === "OK" && linkMatches(spec.body, owned.node) ? row.run_id : null;
    }));
    return { state: "SCANNED", run_ids: checked.filter((runId): runId is string => runId !== null) };
  }

  /**
   * A3 U-R1 (BR-63): the token of the last sent attempt when a bound intent's PENDING dispatch may be finished by a
   * replay now (dispatch flag, runtime, approval and pause as for any replay; the token's own expiry does not apply:
   * the producer answers a bound intent before its freshness check). Null otherwise.
   */
  private redriveToken(owned: OwnedCommand, attempts: readonly DispatchAttemptRow[], gate: DispatchGateFacts): string | null {
    if (!this.dispatcher.dispatchEnabled()) return null;
    if (owned.command.runtime !== this.dispatcher.admission.runtime || !this.dispatcher.admission.canCreate) return null;
    if (dispatchGateRefusal(gate, this.clock.now(), "REPLAY")) return null;
    return [...attempts].reverse().find((row) => row.sent_at_utc_ms !== null && row.preflight_token !== null)?.preflight_token ?? null;
  }

  /** Why a same-intent replay is not allowed now (DX-149 step 3), or the stored preflight token to replay with. */
  private async replaySkipReason(owned: OwnedCommand, attempts: readonly DispatchAttemptRow[], gate: DispatchGateFacts)
    : Promise<{ reason: string | null; preflightToken: string | null }> {
    if (!this.dispatcher.dispatchEnabled()) return { reason: "AI_NATIVE_DISPATCH_NOT_ENABLED", preflightToken: null };
    if (owned.command.runtime !== this.dispatcher.admission.runtime || !this.dispatcher.admission.canCreate) return { reason: "RUNTIME_CANNOT_REPLAY", preflightToken: null };
    // S6-B2 (DX-177…DX-179): a replay is closed while the approval is expired or revoked, or the experiment paused; P29: a revocation that came first stays the reason past the expiry.
    const gated = dispatchGateRefusal(gate, this.clock.now(), "REPLAY");
    if (gated) return { reason: gated, preflightToken: null };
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
    digest: string, move: { state: "OUTCOME_UNKNOWN" | "ADMITTED" | /* A3 U-R1 */ "FAILED_BEFORE_ADMISSION"; run_id: string | null } | null): Promise<string> {
    const id = await this.dispatcher.fenced(actor, commandId, token, async (tx, command, latest, now) => {
      if (move?.state === "FAILED_BEFORE_ADMISSION") {
        await this.dispatcher.append(tx, command, latest, { state: "FAILED_BEFORE_ADMISSION", reason_code: draft.reason_code }, token, actor, now);
      } else if (move?.state === "ADMITTED") {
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
      reconcile: toReconcile(row), // S12-P2B: carries `candidate_run_ids` when the reconcile scanned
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
    // S6-B2 (DX-172): the pacing verdict before the transaction while the batch flag is on (nothing written on DEFER).
    const pacing = await this.retryPacing(user, actor, key, operationId, digest);
    const claim = await this.store.withActor(actor, "write", async (tx) => {
      const prior = await this.prior(tx, actor, key, operationId, digest);
      if (prior) return { replay: true } as const;
      // S6-B2 (DX-174): the experiment lock first, then the command lock.
      const pre = await tx.getCommand(commandId);
      const preApproval = pre && pre.workspace_id === actor.workspaceId ? await tx.getApproval(pre.approval_id) : null;
      if (preApproval) await tx.lockExperiment(preApproval.experiment_id);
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
      // S5: 409 APPROVAL_EXPIRED; S6-B2 (DX-173): the own gates of new work (revoked, superseded head, paused), then the pacing re-check.
      const gated = dispatchGateRefusal(await readGateFacts(tx, owned.approval), now);
      if (gated) throw gated === "APPROVAL_EXPIRED" ? approvalExpired() : gateError(gated);
      if (pacing) {
        await tx.lockActorPacing?.(actor.workspaceId, actor.actorUserId); // S12-P15 (F28)
        // S12-P15 (F28): leased READY first, then the sent states (one forward move between the two reads is still seen).
        const leased = /* S6-B2-F1 (BR-79) */ await tx.leasedReadyAiCommandsOfActor(actor.workspaceId, actor.actorUserId, now);
        const active = [...await tx.activeAiCommandsOfActor(actor.workspaceId, actor.actorUserId), ...leased];
        if (active.some((row) => !pacing.observed_command_ids.includes(row.command_id))) throw pacingDeferred({ active: pacing.active, reason_code: "PACING_RUN_ACTIVE" });
        const node = owned.node;
        await tx.insertPacingReceipt(pacingReceiptRow({ actor, experimentId: owned.approval.experiment_id, planRevisionId: node.plan_revision_id, nodeId: node.node_id,
          verdict: pacing, now }));
      }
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

  /** Q-02, as the approve path: awaited inside the request, bounded, the signal aborted in `finally` (S6-B2: the shared helper). */
  private async dispatchNow(user: PortalUser, actor: DispatchActor, commandId: string, requestId: string, token: number)
    : Promise<{ outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }> {
    return dispatchWithinRequest(this.dispatcher, this.clock, { user, actor, commandId, requestId, fencingToken: token, timeoutMs: this.timeoutMs });
  }

  /**
   * S6-B2 (DX-172): route 9 is a dispatch-capable request; while the batch
   * flag is on it takes the pacing verdict first (DEFER → 409, nothing
   * written). A replayed key skips it. Null = pacing does not apply.
   */
  private async retryPacing(user: PortalUser, actor: DispatchActor, key: string, operationId: string, digest: string): Promise<AiNativePacingVerdict | null> {
    if (!this.experiments?.batchEnabled?.()) return null;
    const replay = await this.store.withActor(actor, "read", (tx) => this.prior(tx, actor, key, operationId, digest));
    if (replay) return null;
    const verdict = await boundedPacingVerdict(this.pacing, user, actor, this.pacingConfig ?? {}, this.clock);
    if (verdict.decision === "DEFER") throw pacingDeferred(verdict);
    return verdict;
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
