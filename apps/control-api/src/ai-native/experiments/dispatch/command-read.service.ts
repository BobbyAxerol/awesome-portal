/**
 * S5-B2 · route 7 `GET commands/{commandId}` (DX-150): the command, its
 * approval, attempts (with their outcome; a late answer supersedes the
 * timeout's OUTCOME_UNKNOWN on the same attempt) and reconcile receipts from
 * the store, plus a LIVE observation of a linked run: `progress(user, …)`
 * on the request's PortalUser, `evidenceAvailability(scope, …)` and the link
 * verify through `requestedSpec(scope, …)` (digest + AlphaVersion), each
 * answer's native fields verbatim with one `observed_at_utc_ms`.
 *
 * Projection: no run linked → progress `NOT_BOUND`, evidence `UNBOUND`; a
 * linked run → evidence derived (PENDING / AVAILABLE / PARTIAL /
 * UNAVAILABLE_IN_LANE / NOT_READABLE), never UNBOUND and never "no run"; a
 * verified link reads `link_verified: true`; a mismatch reads
 * `RUN_LINK_MISMATCH` (derived for this answer, attention only).
 *
 * S6-B2 (F8-02, F8-03): the progress observation adds `native_status`, the
 * native run status verbatim (`current.effective_status`, else the progress
 * snapshot status); each sent attempt adds `preflight { expires_at_utc_ms,
 * resource_estimate }` verbatim from the stored preflight manifest the
 * attempt used (`preflightGet(scope, token)`, the S5 port's scope-only read of
 * a stored preflight, one per distinct token; never a new preflight), or
 * null when it cannot be read.
 *
 * S11-B3 (F14-05): when the run status projector is bound, the live native
 * status is also stored as a projection (one row per change, announced on
 * the session; `run-status.projection.ts`) and the newest stored change is
 * published as `observation.projection` beside the live read. That row is
 * the only thing a GET writes; it is never run authority.
 * S11-B5 (F8-10): like the B1-F1 expiry settle, a read first runs the
 * bounded stranded sweep (`stranded.ts`): an unknown outcome past its
 * preflight window is stored OUTCOME_UNKNOWN `STRANDED_REPLAY_WINDOW_CLOSED`.
 *
 * What it never does: persist anything else on GET, re-map a native run status,
 * turn a 404 into absence of the run, read a run of the other runtime, or
 * keep the PortalUser.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { PortalUser } from "../../../domain";
import { AiNativeClock } from "../../clock";
import type { AiNativeCommandState } from "../../session.contract";
import {
  AI_NATIVE_EXPERIMENT_LIMITS,
  AI_NATIVE_PREFLIGHT_REFUSALS_MAX, // A3-D F41
  type AiNativePreflightRefusal,
  AiNativeCommandReadSchema,
  type AiNativeCommandRead,
  type AiNativeCommandSummary,
  type AiNativeDispatchAttempt,
  type AiNativeReconcileReceipt,
} from "../experiments.contract";
import { settleExpiredOnTouch } from "../experiments.expiry";
// S11-B5 (F8-10): the stranded intent sweep on touch.
import type { ControlApiConfig } from "../../../config";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { STRANDED_DEFAULT_TTL_MS, sweepStrandedOnTouch } from "../stranded";
import { etagOf, retryOf, toApproval, toCommandSummary } from "../experiments.logic";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  commandNotReadable,
  type AiNativeExperimentsStore,
  type DispatchAttemptRow,
  type DispatchOutcomeRow,
  type PreflightRefusalRow, // A3-D F41
  type ReconcileRow,
} from "../experiments.store";
import { deriveEvidenceState, linkMatches, progressNative } from "./classify";
// S6-B2 (F8-02): the native run status verbatim.
import { nativeRunStatus } from "../compile.service";
import { scopeOf, settledCall, type DispatchActor } from "./dispatcher.service";
import { AI_NATIVE_RUN_ADMISSION, type AiNativeRunAdmission, type UpstreamResult } from "./run-admission.port";
import { AiNativeRunStatusProjector } from "./run-status.projection"; // S11-B3 (F14-05)
import { AiNativeIntentResolver } from "./intent-resolve"; // A3 U-R1

/** S6-B2 (F8-03): the stored preflight facts of a token, verbatim. */
export type AttemptPreflight = { expires_at_utc_ms: number | null; resource_estimate: Record<string, unknown> | null };

export function toAttempts(attempts: readonly DispatchAttemptRow[], outcomes: readonly DispatchOutcomeRow[],
  /* S6-B2 (F8-03) */ preflights: ReadonlyMap<string, AttemptPreflight> | null = null): AiNativeDispatchAttempt[] {
  return attempts.slice(-AI_NATIVE_EXPERIMENT_LIMITS.attemptsMax).map((attempt) => {
    const own = outcomes.filter((row) => row.attempt_id === attempt.attempt_id);
    const outcome = own.find((row) => row.late) ?? own[0] ?? null;
    return {
      attempt_id: attempt.attempt_id,
      ordinal: attempt.ordinal,
      kind: attempt.kind,
      fencing_token: Math.max(1, attempt.fencing_token),
      preflight_token: attempt.preflight_token,
      sent_at_utc_ms: attempt.sent_at_utc_ms,
      outcome: outcome ? {
        outcome: outcome.outcome, native_status: outcome.native_status, native_code: outcome.native_code, native_message: outcome.native_message,
        retry_after_seconds: outcome.retry_after_seconds, late: outcome.late, run_id: outcome.run_id, replayed: outcome.replayed, upstream: outcome.upstream_body,
        at_utc_ms: outcome.at_utc_ms,
      } : null,
      ...(preflights ? { preflight: attempt.preflight_token !== null ? preflights.get(attempt.preflight_token) ?? null : null } : {}),
    };
  });
}

/** S6-B2 (F8-03): one scope-only read per distinct preflight token of a sent attempt; anything unreadable is absent (null), never invented. */
async function storedPreflights(admission: AiNativeRunAdmission, scope: ReturnType<typeof scopeOf>, attempts: readonly DispatchAttemptRow[])
  : Promise<Map<string, AttemptPreflight>> {
  const tokens = [...new Set(attempts.slice(-AI_NATIVE_EXPERIMENT_LIMITS.attemptsMax).filter((row) => row.sent_at_utc_ms !== null && row.preflight_token !== null)
    .map((row) => row.preflight_token as string))];
  const out = new Map<string, AttemptPreflight>();
  await Promise.all(tokens.map(async (token) => {
    const read = await settledCall(() => admission.preflightGet(scope, token));
    if (read.kind !== "OK" || read.body.preflight_token !== token) return;
    const expires = read.body.expires_at_utc_ms;
    const estimate = read.body.resource_estimate as unknown;
    out.set(token, {
      expires_at_utc_ms: typeof expires === "number" && Number.isSafeInteger(expires) && expires >= 0 ? expires : null,
      resource_estimate: typeof estimate === "object" && estimate !== null && !Array.isArray(estimate) ? { ...(estimate as Record<string, unknown>) } : null,
    });
  }));
  return out;
}

/** A3-D F41: a stored refusal receipt as the command read publishes it (verbatim fields; no ids of the store's own). */
export function toPreflightRefusal(row: PreflightRefusalRow): AiNativePreflightRefusal {
  return {
    refusal_id: row.refusal_id, at_utc_ms: row.at_utc_ms, plan_revision_id: row.plan_revision_id, http_status: row.http_status, native_code: row.native_code,
    native_message: row.native_message, gate: row.gate, retry_after_seconds: row.retry_after_seconds, settled_state: row.settled_state, reason_code: row.reason_code,
    correlation_id: row.correlation_id,
  };
}

export function toReconcile(row: ReconcileRow): AiNativeReconcileReceipt {
  // S12-P2B (BR-14 consumer half): unproven candidates of a stranded intent, when the reconcile scanned (never a link).
  const candidates = candidateRunIdsOf(row.upstream_refs);
  return {
    reconcile_id: row.reconcile_id, command_id: row.command_id, method: row.method, answer: row.answer, created_on_reconcile: row.created_on_reconcile,
    attempt_id: row.attempt_id, run_id: row.run_id, reason_code: row.reason_code, at_utc_ms: row.at_utc_ms,
    ...(candidates !== null ? { candidate_run_ids: candidates } : {}),
    // A3 U-R1: the deadline after which a lookup of this intent is decisive (stored with the UNKNOWN answer).
    ...(nextCheckOf(row) !== null ? { next_check_not_before_utc_ms: nextCheckOf(row) as number } : {}),
  };
}

/** A3 U-R1: `upstream_refs.next_check_not_before_utc_ms` of an UNKNOWN receipt, when a safe integer; null otherwise. */
export function nextCheckOf(row: Pick<ReconcileRow, "answer" | "upstream_refs">): number | null {
  const value = row.answer === "UNKNOWN" ? row.upstream_refs?.next_check_not_before_utc_ms : undefined;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** S12-P2B: the stored candidate list (`upstream_refs.candidates`) when a scan ran, filtered to well-formed run ids; null otherwise. */
export function candidateRunIdsOf(refs: Record<string, unknown> | null): string[] | null {
  if (!refs || refs.candidate_scan !== "SCANNED" || !Array.isArray(refs.candidates)) return null;
  return refs.candidates.filter((value): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)).slice(0, 8);
}

function reasonOf(result: UpstreamResult<unknown>, fallback: string): string {
  if (result.kind === "REFUSED") return `${result.code} · ${result.status}`.slice(0, 240);
  if (result.kind === "ABSENT") return result.reason_code;
  return fallback;
}

@Injectable()
export class AiNativeCommandReadService {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AI_NATIVE_RUN_ADMISSION) private readonly admission: AiNativeRunAdmission,
    /* S11-B3 (F14-05): absent → nothing is stored on GET and the body is the S10 body. */
    @Optional() @Inject(AiNativeRunStatusProjector) private readonly projector: AiNativeRunStatusProjector | null = null,
    /* S11-B5 (F8-10): the preflight TTL the stranded sweep waits after the last send. */
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: Partial<Pick<ControlApiConfig, "RESEARCH_PREFLIGHT_TTL_SECONDS">> | null = null,
    /* A3 U-R1 (F36): the automatic lookup of a stranded intent; absent → the S12 read (reconcile stays the user's). */
    @Optional() @Inject(AiNativeIntentResolver) private readonly resolver: Pick<AiNativeIntentResolver, "resolveMany"> | null = null,
  ) {}

  async read(user: PortalUser, actor: DispatchActor, commandId: string): Promise<AiNativeCommandRead> {
    // B1-F1: an expired, never-sent READY / WAITING_RESOURCE command is settled (FAILED_BEFORE_ADMISSION, refunded) when read.
    await settleExpiredOnTouch(this.store, actor, [commandId], () => this.clock.now());
    // S11-B5 (F8-10, BR-63): a stranded intent past its preflight window is stored OUTCOME_UNKNOWN `STRANDED_REPLAY_WINDOW_CLOSED` (idempotent).
    await sweepStrandedOnTouch(this.store, actor, [commandId], () => this.clock.now(),
      (this.config?.RESEARCH_PREFLIGHT_TTL_SECONDS ?? STRANDED_DEFAULT_TTL_MS / 1000) * 1000);
    // A3 U-R1 (F36): past its preflight window, the owner's read asks the producer by intent and settles a decisive answer.
    await this.resolver?.resolveMany(actor, [commandId]);
    const facts = await this.store.withActor(actor, "read", async (tx) => {
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId) throw commandNotReadable();
      const approval = await tx.getApproval(command.approval_id);
      const node = await tx.getPlanNode(command.node_id);
      if (!approval || !node) throw commandNotReadable();
      return {
        command, approval, node,
        states: await tx.commandStates([commandId]),
        attempts: await tx.attemptsOfCommand(commandId),
        outcomes: await tx.outcomesOfCommand(commandId),
        reconciles: await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax),
        /* S6-B2 (DX-179): a revoked approval reads REVOKED here too. */
        revokedAt: (await tx.revocationsOfApprovals([approval.approval_id]))[0]?.at_utc_ms ?? null,
        /* A3-D F41: the refused preflights of this command (a store without them answers null: field absent). */
        refusals: tx.preflightRefusalsOfCommand ? await tx.preflightRefusalsOfCommand(commandId, AI_NATIVE_PREFLIGHT_REFUSALS_MAX) : null,
      };
    });
    const now = this.clock.now();
    let summary: AiNativeCommandSummary = toCommandSummary({ command: facts.command, states: facts.states, reconciles: facts.reconciles, nowUtcMs: now });
    const runId = summary.run_id;
    let observation: AiNativeCommandRead["observation"];
    if (runId === null) {
      observation = { observed_at_utc_ms: now, progress: { absence: "NOT_BOUND", reason: "no run is linked to this command" }, evidence: { state: "UNBOUND", native: null } };
    } else if (facts.command.runtime !== this.admission.runtime) {
      observation = {
        observed_at_utc_ms: now, progress: { absence: "NOT_READABLE", reason: `RUNTIME_MISMATCH · ${facts.command.runtime} command in a ${this.admission.runtime} deployment` },
        evidence: { state: "NOT_READABLE", native: null },
      };
    } else {
      const scope = scopeOf(actor);
      const [progress, evidence, spec] = await Promise.all([
        settledCall(() => this.admission.progress(user, scope, runId)),
        settledCall(() => this.admission.evidenceAvailability(scope, runId)),
        settledCall(() => this.admission.requestedSpec(scope, runId)),
      ]);
      const observedAt = this.clock.now();
      const progressBody = progress.kind === "OK" ? progress.body : null;
      const evidenceBody = evidence.kind === "OK" ? evidence.body : null;
      observation = {
        observed_at_utc_ms: observedAt,
        progress: progressBody ? { native: progressNative(progressBody), /* S6-B2 (F8-02) */ native_status: nativeRunStatus(progressBody).status }
          : { absence: "NOT_READABLE", reason: reasonOf(progress, "progress read failed") },
        evidence: {
          state: deriveEvidenceState(progressBody, evidenceBody),
          native: evidenceBody ? { ...evidenceBody } : null,
        },
      };
      if (spec.kind === "OK") summary = this.withLink(summary, linkMatches(spec.body, facts.node) ? "MATCH" : "MISMATCH", facts.command, now);
      // S11-B3 (F14-05): the live status, stored when it changed (and announced); the newest stored change rides beside the live read.
      if (this.projector) {
        observation = { ...observation, projection: await this.projector.observe(actor, commandId, runId, progressBody ? nativeRunStatus(progressBody).status : null, observedAt) };
      }
    }
    if (this.projector && observation.projection === undefined) {
      observation = { ...observation, projection: (await this.projector.latestOf(actor.workspaceId, [commandId])).get(commandId) ?? null };
    }
    // S6-B2 (F8-03): the stored preflight facts of the sent attempts (same runtime only; a FIXTURE manifest is the canonical file).
    const preflights = facts.command.runtime === this.admission.runtime ? await storedPreflights(this.admission, scopeOf(actor), facts.attempts) : new Map<string, AttemptPreflight>();
    const body = {
      ...summary,
      schema_version: "ai_native.command_read.v1" as const,
      approval: toApproval(facts.approval, now, facts.revokedAt),
      attempts: toAttempts(facts.attempts, facts.outcomes, preflights),
      reconciles: facts.reconciles.map(toReconcile),
      ...(facts.refusals ? { preflight_refusals: facts.refusals.map(toPreflightRefusal) } : {}), // A3-D F41
    };
    const { observed_at_utc_ms: _observedAt, ...stable } = observation;
    return AiNativeCommandReadSchema.parse({ ...body, observation, etag: etagOf("command", [body, stable, actor.actorUserId]) });
  }

  /** A live link verdict for this answer only (nothing is written on GET). */
  private withLink(summary: AiNativeCommandSummary, verdict: "MATCH" | "MISMATCH", command: Parameters<typeof retryOf>[2], now: number): AiNativeCommandSummary {
    if (verdict === "MATCH") return summary.state === "ADMITTED" ? { ...summary, link_verified: true } : summary;
    if (summary.state !== "ADMITTED") return summary;
    const state: AiNativeCommandState = "RUN_LINK_MISMATCH";
    const retry = retryOf(state, "RUN_LINK_MISMATCH", command, now);
    return { ...summary, state, link_verified: false, reason_code: "RUN_LINK_MISMATCH", retry_class: retry.retry_class, next_action_ids: retry.next_action_ids };
  }
}
