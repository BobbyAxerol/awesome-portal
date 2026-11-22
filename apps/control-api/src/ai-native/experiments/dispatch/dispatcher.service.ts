/**
 * S5-B2 · `AI_NATIVE_DISPATCHER` (DX-147, DX-148, DX-150; lead answer Q-02:
 * synchronous inside the approve / retry request, bounded by
 * `AI_NATIVE_DISPATCH_TIMEOUT_MS`).
 *
 * Steps, each write one short transaction under the command lock that CASes
 * on the caller's fencing token (`G:707-711`):
 * - D0 the lease is ours and live, the latest state is READY, the command's
 *   runtime is this binding's (a session never mixes REAL and FIXTURE), the
 *   dispatch flag is on; then approval VALID and the upstream flags (REAL),
 *   else FAILED_BEFORE_ADMISSION with no upstream call;
 * - D1 JIT preflight on the request's PortalUser (no attempt row: a
 *   preflight is not a run intent);
 * - D2 503 quota → WAITING_RESOURCE with `retry_after_seconds` verbatim; a
 *   4xx or `may_create_run: false` → FAILED_BEFORE_ADMISSION with the native
 *   code; a digest that is not the node's → `PLAN_BINDING_DRIFTED`; any other
 *   failure → READY (nothing was sent);
 * - D3 attempt row (`sent_at`, token, preflight token) + DISPATCHING;
 * - D4 run create with `client_intent_id = ainl.<cmd>`, raced against the
 *   deadline (a little before the request's own, so the outcome is written
 *   before the approve answers) and the request signal;
 * - D5 outcome row + state per `classifyRunCreate`; on a 202, D6 link verify
 *   through the scope-only requested spec BEFORE the D5 write (the ADMITTED
 *   row carries `link_verified`; a mismatch appends RUN_LINK_MISMATCH).
 * On the deadline or an abort after D3: outcome OUTCOME_UNKNOWN
 * (`DISPATCH_TIMEOUT`), lease released under the same token; the create
 * promise may still settle, and that late answer is appended `late: true`
 * only while the token is unchanged (W3) — a reconcile that took token + 1
 * fences it out. The lease is released (same token) at every settled end.
 *
 * S6-B2 (DX-174, lock order experiment → command everywhere): D0 and the D3
 * transaction take the experiment lock, then the command lock, and re-check
 * the own gates (`gates.ts`): approval effective with its revocation, the
 * approval's revision still the head, the experiment not paused. A refusal
 * settles the command FAILED_BEFORE_ADMISSION with that reason
 * (`APPROVAL_EXPIRED` / `APPROVAL_REVOKED` / `PLAN_SUPERSEDED` /
 * `DISPATCH_PAUSED`), releases the lease and sends nothing (refunded by the
 * derived budget). After D3 commits the intent is out: a later pause, revoke
 * or expiry cannot stop it (UXB-T047, T048; the authority never sees our
 * permit, BR-75). A reconcile replay (`state: null`) keeps the S5 path.
 *
 * W2A (A3 §6.3, §11.2; A3-E §2): before the D0 and the D3 transactions the
 * dispatcher reads the permit's outside facts (`permitExtensions`, never
 * inside a transaction): the workspace's compute occupancy (`admission.
 * occupancy`, scope-only) and, for work with its own binding (the runner's
 * DURABLE_GRANT, `context.authorityBinding`), the binding's account facts
 * (`AI_NATIVE_AUTHORITY_FACTS`, read-only; the call's `user` when no reader
 * is wired). The `resource` and `authority` permit checks read them. A wait
 * refusal (`WAIT_PERMIT_REASONS`: no compute unit, occupancy unreadable or
 * stale, authority facts unreadable) leaves the command READY with that
 * reason and its lease released, nothing sent; an authority refusal settles
 * FAILED_BEFORE_ADMISSION like any own gate.
 *
 * What it never does: store, cache, log or schedule anything with the
 * PortalUser (an argument of this call; after the signal aborts no new
 * upstream call starts — an in-flight create keeps its own reference inside
 * the upstream service), retry a create, parse a message, write without the
 * current fencing token, or link a run that no upstream 202 named.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import type { PortalUser } from "../../../domain";
import type { ResearchScope } from "../../../research/contracts";
import type { ResearchRequestedSpec } from "../../../research/preflight.contract";
import type { ResearchRunCreateRequest, ResearchRunCreateResponse } from "../../../research/run-create.contract";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { newAiNativeId } from "../../ids";
import { AiNativeQuantbtRunIdSchema, type AiNativeCommandState } from "../../session.contract";
import { AI_NATIVE_EXPERIMENT_LIMITS, AiNativePreflightTokenSchema, type AiNativeDispatchAttemptKind } from "../experiments.contract";
import { latestStateOf } from "../experiments.logic";
import type { AiNativeDispatcher, AiNativeDispatchStartContext, AiNativeDispatchStartResult } from "../experiments.ports";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  AiNativeExperimentsConcurrentWrite,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type CommandRow,
  type CommandStateRow,
  type DispatchAttemptRow,
  type PlanNodeRow,
  type PreflightRefusalRow, // A3-D F41
} from "../experiments.store";
import { classifyPreflightRefusal, classifyRunCreate, linkMatches, nativeOf, type CreateClassification } from "./classify";
// S6-B2 (DX-174): the own gates re-checked at D0 and D3 (W2A: through the whole permit list).
import { dispatchPermitRefusal, readGateFacts, WAIT_PERMIT_REASONS, type DispatchGateFacts, type PermitAuthorityFact,
  type PermitResourceFact } from "./gates"; // W2A: dispatchPermitRefusal, the permit's outside facts
import { AI_NATIVE_AUTHORITY_FACTS, type AiNativeAuthorityFactsReader } from "../../authority/session-authority"; // W2A (A3-E §2)
import { AI_NATIVE_RUN_ADMISSION, type AiNativeRunAdmission, type UpstreamResult } from "./run-admission.port";
// S10-B1 (BR-68): a committed command state row is announced on the approval's session.
import { AiNativeExperimentEvents } from "../experiments.events";
import { AI_NATIVE_OPS_METRICS } from "../../metrics/ops-metrics"; // S11-C3 (BR-108)

export type DispatchConfig = Pick<ControlApiConfig,
  | "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_EXPERIMENTS" | "FEATURE_AI_NATIVE_DISPATCH" | "FEATURE_AI_NATIVE_FIXTURE_RUNS"
  | "FEATURE_RESEARCH_RUN_PRODUCER" | "FEATURE_RESEARCH_IMPORTED_EXECUTION" | "FEATURE_RESEARCH_PROGRESS"
  | "AI_NATIVE_DISPATCH_TIMEOUT_MS" | "AI_NATIVE_DISPATCH_LEASE_MS">;

const DEPENDENCY_FLAGS = ["FEATURE_RESEARCH_RUN_PRODUCER", "FEATURE_RESEARCH_IMPORTED_EXECUTION", "FEATURE_RESEARCH_PROGRESS"] as const;

export interface DispatchActor {
  actorUserId: string;
  workspaceId: string;
}

export type CreateResult = UpstreamResult<ResearchRunCreateResponse>;

/** What `settleCreate` wrote (or could not write: a newer fencing token owns the command). */
export interface SettledCreate {
  written: boolean;
  classification: CreateClassification;
  run_id: string | null;
  replayed: boolean | null;
  link: "MATCH" | "MISMATCH" | "NOT_VERIFIED";
  reason_code: string | null;
  /** B2-F1: the 202 named a run already linked to another command of the workspace; nothing was linked (OUTCOME_UNKNOWN `RUN_ALREADY_LINKED`). */
  link_conflict: boolean;
}

export function scopeOf(actor: DispatchActor): ResearchScope {
  return { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId };
}

export function leaseLive(command: Pick<CommandRow, "lease_owner" | "lease_expires_at_utc_ms">, nowUtcMs: number): boolean {
  return command.lease_owner !== null && command.lease_expires_at_utc_ms !== null && command.lease_expires_at_utc_ms > nowUtcMs;
}

/** Race an upstream call against a deadline and a signal; the call itself is never cancelled (upstream takes no signal). */
export function raceDeadline<T>(call: Promise<UpstreamResult<T>>, remainingMs: number, signal: AbortSignal | null): Promise<{ done: true; result: UpstreamResult<T> } | { done: false }> {
  return new Promise((resolve) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => finish({ done: false });
    function finish(value: { done: true; result: UpstreamResult<T> } | { done: false }) {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    }
    if (signal?.aborted || remainingMs <= 0) {
      finish({ done: false });
      return;
    }
    timer = setTimeout(() => finish({ done: false }), remainingMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    call.then((result) => finish({ done: true, result }), () => finish({ done: true, result: { kind: "FAILED" } }));
  });
}

/** An upstream promise that never rejects (a binding that throws is `FAILED`). */
export function settledCall<T>(call: () => Promise<UpstreamResult<T>>): Promise<UpstreamResult<T>> {
  try {
    return call().catch((): UpstreamResult<T> => ({ kind: "FAILED" }));
  } catch {
    return Promise.resolve({ kind: "FAILED" });
  }
}

/** The exact D4 body, identical on every send of one command (same `client_intent_id`, DX-147). */
export function createBodyOf(command: CommandRow, node: PlanNodeRow, preflightToken: string): ResearchRunCreateRequest {
  return {
    schema_version: "research.run-create.v1",
    workspace_id: command.workspace_id,
    client_intent_id: command.client_intent_id,
    preflight_token: preflightToken,
    requested_spec: node.requested_spec as unknown as ResearchRunCreateRequest["requested_spec"],
    intent_kind: "NEW",
  } as ResearchRunCreateRequest;
}

/** A3-D F41: the native facts of a refused preflight, before the ids and time of its transaction. */
export type PreflightRefusalFacts = Omit<PreflightRefusalRow, "refusal_id" | "command_id" | "workspace_id" | "fencing_token" | "actor_user_id" | "at_utc_ms">;

/**
 * A3-D F41: `details.gate` and `details.retry_after_seconds` verbatim only when the source gave them in range, the code
 * and the fixed message verbatim; an untyped failure (no refusal) has no status and no code. Pure.
 */
export function preflightRefusalFacts(refusal: { status: number; code: string | null; message: string | null; details: Record<string, unknown> | null } | null,
  context: { node: Pick<PlanNodeRow, "plan_revision_id">; requestId: string; state: PreflightRefusalRow["settled_state"]; reason: string }): PreflightRefusalFacts {
  const gate = refusal?.details?.gate;
  const retry = refusal?.details?.retry_after_seconds;
  const bounded = (value: string | null, max: number) => (value !== null && value.length > 0 ? value.slice(0, max) : null);
  return {
    plan_revision_id: context.node.plan_revision_id,
    http_status: refusal && Number.isInteger(refusal.status) && refusal.status >= 100 && refusal.status <= 599 ? refusal.status : null,
    native_code: refusal ? bounded(refusal.code, 160) : null,
    native_message: refusal ? bounded(refusal.message, 1_024) : null,
    gate: typeof gate === "string" ? bounded(gate, 160) : null,
    retry_after_seconds: typeof retry === "number" && Number.isInteger(retry) && retry >= 0 && retry <= 86_400 ? retry : null,
    settled_state: context.state,
    reason_code: context.reason.slice(0, 160),
    correlation_id: (context.requestId.length > 0 ? context.requestId : "request-id-not-published").slice(0, 200),
  };
}

function boundedBody(body: unknown): Record<string, unknown> | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  return Buffer.byteLength(JSON.stringify(body), "utf8") <= AI_NATIVE_EXPERIMENT_LIMITS.upstreamBodyBytesMax ? { ...(body as Record<string, unknown>) } : null;
}

@Injectable()
export class AiNativeDispatcherService implements AiNativeDispatcher {
  private readonly lateWrites = new Set<Promise<unknown>>();
  /* S10-B1 (BR-68): the units of work in which `append` wrote a state row (announced after their commit). */
  private readonly appendedIn = new WeakSet<object>();

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: DispatchConfig,
    @Inject(AI_NATIVE_RUN_ADMISSION) readonly admission: AiNativeRunAdmission,
    /* S10-B1 (BR-68): absent → no announcement (the S9 behaviour). */
    @Optional() @Inject(AiNativeExperimentEvents) private readonly events: AiNativeExperimentEvents | null = null,
    /* W2A (A3-E §2): absent → a binding's account facts are the call's `user` (the runner resolved it this step). */
    @Optional() @Inject(AI_NATIVE_AUTHORITY_FACTS) private readonly authorityFacts: AiNativeAuthorityFactsReader | null = null,
  ) {}

  /**
   * W2A (A3 §6.3, §11.2): the facts the `resource` and `authority` permit checks read, taken just before a gated
   * transaction (bounded by the dispatch deadline and the signal; never inside a transaction). Absent when the binding
   * has no occupancy read (FIXTURE) and the work carries no binding of its own (a page-driven dispatch).
   */
  async permitExtensions(actor: DispatchActor, user: PortalUser, context: Pick<AiNativeDispatchStartContext, "authorityBinding">,
    remainingMs: number, signal: AbortSignal | null): Promise<Record<string, unknown> | undefined> {
    const extensions: { resource?: PermitResourceFact; authority?: PermitAuthorityFact } = {};
    if (this.admission.occupancy) {
      const read = await raceDeadline(settledCall(() => this.admission.occupancy!(scopeOf(actor))), remainingMs, signal);
      if (!read.done) extensions.resource = { state: "NOT_READABLE", reason_code: "OCCUPANCY_READ_TIMEOUT" };
      else if (read.result.kind === "OK") extensions.resource = { state: "READ", occupancy: read.result.body };
      else if (read.result.kind !== "ABSENT") {
        extensions.resource = { state: "NOT_READABLE", reason_code: read.result.kind === "REFUSED" ? read.result.code : "OCCUPANCY_READ_FAILED" };
      }
    }
    const binding = context.authorityBinding;
    if (binding) {
      const expect = { actorUserId: actor.actorUserId, workspaceId: actor.workspaceId };
      try {
        const facts = this.authorityFacts ? await this.authorityFacts.facts(binding) : { user };
        extensions.authority = { state: "READ", binding, facts, expect };
      } catch {
        extensions.authority = { state: "NOT_READABLE" };
      }
    }
    return extensions.resource || extensions.authority ? extensions : undefined;
  }

  /** S10-B1 (BR-68): run one write unit and, when it appended a command state row, announce that command after the commit. */
  private async announcing<T>(actor: DispatchActor, commandId: string, work: (tx: AiNativeExperimentsTx) => Promise<T>): Promise<T> {
    const seen: { unit: object | null } = { unit: null };
    const result = await this.store.withActor(actor, "write", (tx) => {
      seen.unit = tx;
      return work(tx);
    });
    if (seen.unit !== null && this.appendedIn.has(seen.unit)) {
      this.appendedIn.delete(seen.unit);
      await this.events?.commandChanged(actor, commandId);
    }
    return result;
  }

  dispatchEnabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_EXPERIMENTS === "true" && this.config.FEATURE_AI_NATIVE_DISPATCH === "true";
  }

  timeoutMs(): number {
    return this.config.AI_NATIVE_DISPATCH_TIMEOUT_MS;
  }

  leaseMs(): number {
    return this.config.AI_NATIVE_DISPATCH_LEASE_MS;
  }

  /** DX-155: the upstream flags still off in REAL runtime (none for FIXTURE). */
  missingDependencyFlags(): string[] {
    if (this.admission.runtime === "FIXTURE") return [];
    return DEPENDENCY_FLAGS.filter((flag) => this.config[flag] !== "true");
  }

  /** Resolves when every late write started so far has finished (tests and graceful shutdown). */
  async drainLate(): Promise<void> {
    while (this.lateWrites.size > 0) await Promise.allSettled([...this.lateWrites]);
  }

  async start(commandId: string, user: PortalUser, requestId: string, context: AiNativeDispatchStartContext): Promise<AiNativeDispatchStartResult> {
    const actor = context.actor;
    const scope = scopeOf(actor);
    const token = context.fencingToken;
    const signal = context.signal;
    // Settle a little before the request's own deadline so its answer carries the outcome written here.
    const budget = context.deadlineUtcMs - this.clock.now();
    const deadline = context.deadlineUtcMs - Math.min(1_000, Math.max(0, Math.floor(budget / 10)));
    const remaining = () => deadline - this.clock.now();
    if (signal.aborted) return { outcome: "NOT_STARTED", reason_code: "REQUEST_ENDED" };

    // D0
    type D0 = { kind: "STOP"; stop: AiNativeDispatchStartResult } | { kind: "GO"; command: CommandRow; node: PlanNodeRow; attempts: DispatchAttemptRow[] };
    // S6-B2 (DX-174): under the experiment lock, then the command lock, with the own gates.
    const permit0 = await this.permitExtensions(actor, user, context, remaining(), signal); // W2A
    const d0 = await this.gated<D0>(actor, commandId, token, async (tx, command, latest, now, gate) => {
      if (!leaseLive(command, now)) return { kind: "STOP", stop: { outcome: "NOT_STARTED", reason_code: "LEASE_NOT_HELD" } as AiNativeDispatchStartResult };
      if (latest.state !== "READY") return { kind: "STOP", stop: { outcome: "NOT_STARTED", reason_code: `COMMAND_${latest.state}` } as AiNativeDispatchStartResult };
      if (command.runtime !== this.admission.runtime) return { kind: "STOP", stop: { outcome: "NOT_STARTED", reason_code: "RUNTIME_MISMATCH" } as AiNativeDispatchStartResult };
      if (!this.dispatchEnabled()) return { kind: "STOP", stop: { outcome: "NOT_STARTED", reason_code: "AI_NATIVE_DISPATCH_NOT_ENABLED" } as AiNativeDispatchStartResult };
      const node = await tx.getPlanNode(command.node_id);
      if (!node) throw AiNativeError.unavailable("The approved command could not be read; nothing was sent.");
      const refusal = dispatchPermitRefusal(gate, now) ?? (this.missingDependencyFlags().length > 0 ? "DEPENDENCY_REQUIRED" : null);
      if (refusal && WAIT_PERMIT_REASONS.has(refusal)) {
        // W2A: no compute unit (or its facts unreadable) is a wait: READY with the reason, lease released, nothing sent.
        await this.append(tx, command, latest, { state: "READY", reason_code: refusal }, token, actor, now);
        await this.release(tx, command, token);
        return { kind: "STOP", stop: { outcome: "NOT_STARTED", reason_code: refusal } as AiNativeDispatchStartResult };
      }
      if (refusal) {
        await this.append(tx, command, latest, { state: "FAILED_BEFORE_ADMISSION", reason_code: refusal }, token, actor, now);
        await this.release(tx, command, token);
        return { kind: "STOP", stop: { outcome: "SETTLED", reason_code: refusal } as AiNativeDispatchStartResult };
      }
      return { kind: "GO", command, node, attempts: await tx.attemptsOfCommand(commandId) };
    }, permit0);
    if (d0 === null) return { outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" };
    if (d0.kind === "STOP") return d0.stop;
    const { command, node } = d0;

    // D1
    const preflight = await raceDeadline(settledCall(() => this.admission.preflight(user, scope, node.requested_spec as unknown as ResearchRequestedSpec, requestId)),
      remaining(), signal);
    if (!preflight.done) return this.settleWithoutSend(actor, commandId, token, "READY", "DISPATCH_TIMEOUT_BEFORE_SEND", null);
    // D2
    const result = preflight.result;
    if (result.kind !== "OK") {
      const native = nativeOf(result);
      const cls = classifyPreflightRefusal(native, result.kind === "REFUSED" ? result.details : null);
      const reason = native.code ?? (result.kind === "ABSENT" ? result.reason_code : "PREFLIGHT_FAILED_UNTYPED");
      return this.settleWithoutSend(actor, commandId, token, cls.state, reason, cls.retry_after_seconds,
        /* A3-D F41 */ preflightRefusalFacts(result.kind === "REFUSED" ? result : null, { node, requestId, state: cls.state, reason }));
    }
    const admission = result.body.run_admission;
    const mayCreate = admission ? admission.may_create_run : result.body.may_create_run === true;
    if (!mayCreate) {
      const reason = admission?.code ?? "RUN_ADMISSION_NOT_ESTABLISHED";
      return this.settleWithoutSend(actor, commandId, token, "FAILED_BEFORE_ADMISSION", reason, null,
        /* A3-D F41: the preflight answered, its run admission said no (status of the preflight answer, admission code verbatim) */
        preflightRefusalFacts({ status: result.status, code: admission?.code ?? null, message: admission?.message ?? null, details: null },
          { node, requestId, state: "FAILED_BEFORE_ADMISSION", reason }));
    }
    if (result.body.requested_spec_digest !== node.requested_spec_digest.replace(/^sha256:/, "")) {
      return this.settleWithoutSend(actor, commandId, token, "FAILED_BEFORE_ADMISSION", "PLAN_BINDING_DRIFTED", null);
    }
    const preflightToken = AiNativePreflightTokenSchema.safeParse(result.body.preflight_token);
    if (!preflightToken.success) return this.settleWithoutSend(actor, commandId, token, "FAILED_BEFORE_ADMISSION", "PREFLIGHT_TOKEN_NOT_ACCEPTED", null);
    if (!this.admission.canCreate) return this.settleWithoutSend(actor, commandId, token, "FAILED_BEFORE_ADMISSION", "FIXTURE_BODY_NOT_PUBLISHED", null);
    if (signal.aborted || remaining() <= 0) return this.settleWithoutSend(actor, commandId, token, "READY", "DISPATCH_TIMEOUT_BEFORE_SEND", null);

    // D3 + D4
    const permit3 = await this.permitExtensions(actor, user, context, remaining(), signal); // W2A: just before the side effect
    if (signal.aborted || remaining() <= 0) return this.settleWithoutSend(actor, commandId, token, "READY", "DISPATCH_TIMEOUT_BEFORE_SEND", null);
    const sent = await this.sendCreate({
      actor, command, node, token, kind: d0.attempts.length === 0 ? "SUBMIT" : "RETRY_SUBMIT", preflightToken: preflightToken.data,
      user, requestId, remainingMs: remaining(), signal, state: "DISPATCHING", permit: permit3,
    });
    if (!sent.sent) return { outcome: sent.settled ? "SETTLED" : "NOT_STARTED", reason_code: sent.reason_code };
    if (sent.result === null) {
      await this.timeoutAfterSend(actor, commandId, token, sent.attempt, "OUTCOME_UNKNOWN");
      this.trackLate(sent.pending.then((late) => this.settleCreate({ actor, commandId, attempt: sent.attempt, node, token, late: true, mode: "DISPATCH", signal: null }, late)));
      return { outcome: "SETTLED", reason_code: "DISPATCH_TIMEOUT" };
    }
    // D6 (inside) + D5
    const settled = await this.settleCreate({ actor, commandId, attempt: sent.attempt, node, token, late: false, mode: "DISPATCH", signal, deadlineUtcMs: deadline }, sent.result);
    return { outcome: "SETTLED", reason_code: settled.written ? settled.reason_code : "FENCING_TOKEN_LOST" };
  }

  // ------------------------------------------------------------- shared steps (reconcile uses them too)

  /**
   * D3 + D4: record the attempt (and optionally a state) under the token,
   * then call run create raced against the deadline. `pending` is the create
   * promise itself, for a late answer.
   */
  async sendCreate(input: {
    actor: DispatchActor; command: CommandRow; node: PlanNodeRow; token: number; kind: AiNativeDispatchAttemptKind; preflightToken: string;
    user: PortalUser; requestId: string; remainingMs: number; signal: AbortSignal | null; state: "DISPATCHING" | null;
    /** W2A: the permit's outside facts read just before (D3 of a dispatch only). */
    permit?: Record<string, unknown>;
  }): Promise<{ sent: false; reason_code: string; settled?: boolean } | { sent: true; attempt: DispatchAttemptRow; result: CreateResult | null; pending: Promise<CreateResult> }> {
    const { actor, command, node, token } = input;
    // S6-B2 (DX-174): a dispatch (not a replay) re-checks the own gates in the D3 transaction; a refusal settles and sends nothing.
    type D3 = { kind: "SENT"; row: DispatchAttemptRow } | { kind: "GATED"; reason: string; wait?: boolean };
    const record = async (tx: AiNativeExperimentsTx, current: CommandRow, latest: CommandStateRow, now: number, gate: DispatchGateFacts | null): Promise<D3> => {
      const refusal = gate ? dispatchPermitRefusal(gate, now) : null;
      if (refusal && WAIT_PERMIT_REASONS.has(refusal)) {
        // W2A: the permit's wait refusals leave the command READY (nothing sent, no attempt row).
        await this.append(tx, current, latest, { state: "READY", reason_code: refusal }, token, actor, now);
        await this.release(tx, current, token);
        return { kind: "GATED", reason: refusal, wait: true };
      }
      if (refusal) {
        await this.append(tx, current, latest, { state: "FAILED_BEFORE_ADMISSION", reason_code: refusal }, token, actor, now);
        await this.release(tx, current, token);
        return { kind: "GATED", reason: refusal };
      }
      const attempts = await tx.attemptsOfCommand(current.command_id);
      const row: DispatchAttemptRow = {
        attempt_id: newAiNativeId("dsa"), command_id: current.command_id, workspace_id: current.workspace_id, ordinal: attempts.length + 1, kind: input.kind,
        fencing_token: token, preflight_token: input.preflightToken, sent_at_utc_ms: now, actor_user_id: actor.actorUserId, created_at_utc_ms: now,
      };
      await tx.insertAttempt(row);
      if (input.state) await this.append(tx, current, latest, { state: input.state, reason_code: null, attempt_id: row.attempt_id }, token, actor, now);
      return { kind: "SENT", row };
    };
    const d3 = input.state === "DISPATCHING"
      ? await this.gated(actor, command.command_id, token, (tx, current, latest, now, gate) => record(tx, current, latest, now, gate), input.permit)
      : await this.fenced(actor, command.command_id, token, (tx, current, latest, now) => record(tx, current, latest, now, null));
    if (d3 === null) return { sent: false, reason_code: "FENCING_TOKEN_LOST" };
    if (d3.kind === "GATED") return { sent: false, reason_code: d3.reason, settled: d3.wait !== true };
    const attempt = d3.row;
    const body = createBodyOf(command, node, input.preflightToken);
    const pending = settledCall(() => this.admission.create(input.user, scopeOf(actor), body, input.requestId));
    const raced = await raceDeadline(pending, input.remainingMs, input.signal);
    return { sent: true, attempt, result: raced.done ? raced.result : null, pending };
  }

  /**
   * D5 (+ D6 before it on a 202): one outcome row and the command state the
   * classification gives, under the same fencing token. `mode: "REPLAY"`
   * (reconcile, DX-149) moves the command only on a 202: a refusal of a
   * replay proves nothing about the original send (admission runs before the
   * replay lookup upstream, `RS/run-create.service.ts:89-94`). `extra` runs
   * in the same transaction (the reconcile receipt).
   */
  async settleCreate(
    input: {
      actor: DispatchActor; commandId: string; attempt: DispatchAttemptRow; node: PlanNodeRow; token: number; late: boolean; mode: "DISPATCH" | "REPLAY";
      signal: AbortSignal | null; deadlineUtcMs?: number;
      extra?: (tx: AiNativeExperimentsTx, settled: SettledCreate, now: number) => Promise<void>;
    },
    result: CreateResult,
  ): Promise<SettledCreate> {
    const native = nativeOf(result);
    let classification = classifyRunCreate(native, input.attempt.ordinal);
    let runId: string | null = null;
    let replayed: boolean | null = null;
    let reason: string | null = native.code ?? (result.kind === "FAILED" ? "UPSTREAM_FAILED_UNTYPED" : result.kind === "ABSENT" ? result.reason_code : null);
    if (classification.outcome === "ADMITTED") {
      const body = result.kind === "OK" ? result.body : null;
      const parsedRun = AiNativeQuantbtRunIdSchema.safeParse(body?.run_id);
      if (!body || !parsedRun.success || body.status !== "QUEUED" || typeof body.replayed !== "boolean") {
        classification = { outcome: "OUTCOME_UNKNOWN", state: "OUTCOME_UNKNOWN", phase: "UNLISTED" };
        reason = "RUN_CREATE_BODY_NOT_ACCEPTED";
      } else {
        runId = parsedRun.data;
        replayed = body.replayed;
      }
    }
    // D6: verify before the write, only while the request is alive (no new upstream call after an abort).
    let link: SettledCreate["link"] = "NOT_VERIFIED";
    if (runId !== null && !input.late && !input.signal?.aborted) {
      const remainingMs = input.deadlineUtcMs !== undefined ? Math.max(1, input.deadlineUtcMs - this.clock.now()) : this.config.AI_NATIVE_DISPATCH_TIMEOUT_MS;
      const verify = await raceDeadline(settledCall(() => this.admission.requestedSpec(scopeOf(input.actor), runId as string)), remainingMs, input.signal);
      if (verify.done && verify.result.kind === "OK") link = linkMatches(verify.result.body, input.node) ? "MATCH" : "MISMATCH";
      else if (verify.done && verify.result.kind === "ABSENT") reason = verify.result.reason_code;
    }
    if (classification.outcome === "ADMITTED") reason = link === "MISMATCH" ? "RUN_LINK_MISMATCH" : link === "MATCH" ? null : reason;

    const settled: SettledCreate = { written: false, classification, run_id: runId, replayed, link, reason_code: reason, link_conflict: false };
    let admittedAtUtcMs: number | null = null; // S11-C3 (BR-108): the ADMITTED row's own time, never an extra clock read
    const write = async (linkConflict: boolean) => this.fenced(input.actor, input.commandId, input.token, async (tx, command, latest, now) => {
      await tx.insertOutcome({
        attempt_id: input.attempt.attempt_id, command_id: command.command_id, workspace_id: command.workspace_id, late: input.late,
        outcome: classification.outcome, native_status: native.status, native_code: native.code,
        native_message: result.kind === "REFUSED" ? result.message : null, upstream_body: result.kind === "OK" ? boundedBody(result.body) : null,
        retry_after_seconds: null, run_id: runId, replayed, fencing_token: input.token, at_utc_ms: now,
      });
      const target = this.targetState(classification, input.mode, input.late, latest.state);
      if (linkConflict) {
        await this.append(tx, command, latest, { state: "OUTCOME_UNKNOWN", reason_code: "RUN_ALREADY_LINKED", attempt_id: input.attempt.attempt_id }, input.token, input.actor, now);
      } else if (target === "ADMITTED") {
        const admitted = await this.append(tx, command, latest, { state: "ADMITTED", reason_code: link === "MATCH" ? null : reason, run_id: runId, link_verified: link === "MATCH",
          attempt_id: input.attempt.attempt_id }, input.token, input.actor, now);
        admittedAtUtcMs = now; // S11-C3 (BR-108)
        if (link === "MISMATCH") await this.append(tx, command, admitted, { state: "RUN_LINK_MISMATCH", reason_code: "RUN_LINK_MISMATCH", attempt_id: input.attempt.attempt_id }, input.token, input.actor, now);
      } else if (target !== null) {
        await this.append(tx, command, latest, { state: target, reason_code: reason, attempt_id: input.attempt.attempt_id }, input.token, input.actor, now);
      }
      await this.release(tx, command, input.token);
      // The answer the caller sees (and the reconcile receipt `extra` writes) is what this transaction wrote, never the 202 alone.
      const done: SettledCreate = linkConflict
        ? { ...settled, written: true, classification: { outcome: "OUTCOME_UNKNOWN", state: "OUTCOME_UNKNOWN", phase: "UNLISTED" }, run_id: null, link: "NOT_VERIFIED",
          reason_code: "RUN_ALREADY_LINKED", link_conflict: true }
        : { ...settled, written: true };
      if (input.extra) await input.extra(tx, done, now);
      return done;
    });
    const linking = runId !== null && this.targetState(classification, input.mode, input.late, "OUTCOME_UNKNOWN") === "ADMITTED";
    try {
      return this.observeAdmission(input.attempt, (await write(false)) ?? settled, admittedAtUtcMs); // S11-C3 (BR-108)
    } catch (error) {
      // UNIQUE(workspace_id, run_id) (`ai_native_command_states_run_idx`): the run is already linked to another command; never link it twice.
      if (!(error instanceof AiNativeExperimentsConcurrentWrite) || !linking) throw error;
      return (await write(true)) ?? settled;
    }
  }

  /** S11-C3 (BR-108): run admission delay, D3 send → the ADMITTED row this process wrote (an unknown or refused outcome is not a delay). */
  private observeAdmission(attempt: DispatchAttemptRow, settled: SettledCreate, admittedAtUtcMs: number | null): SettledCreate {
    if (settled.written && settled.classification.outcome === "ADMITTED" && settled.run_id !== null && attempt.sent_at_utc_ms !== null && admittedAtUtcMs !== null) {
      const delay = admittedAtUtcMs - attempt.sent_at_utc_ms;
      if (delay >= 0) AI_NATIVE_OPS_METRICS.observe("run_admission_delay_ms", delay, { runtime: this.admission.runtime });
    }
    return settled;
  }

  /** The state a settled create moves the command to, or null (no state row). */
  private targetState(cls: CreateClassification, mode: "DISPATCH" | "REPLAY", late: boolean, current: AiNativeCommandState): AiNativeCommandState | null {
    if (cls.state === "ADMITTED") return current === "ADMITTED" || current === "RUN_LINK_MISMATCH" ? null : "ADMITTED";
    if (mode === "REPLAY") return current === "DISPATCHING" ? "OUTCOME_UNKNOWN" : null;
    if (late) return current === "OUTCOME_UNKNOWN" && cls.state !== "OUTCOME_UNKNOWN" ? cls.state : null;
    return cls.state;
  }

  /** The deadline or an abort hit after D3: OUTCOME_UNKNOWN (`DISPATCH_TIMEOUT`), lease released under the same token. */
  async timeoutAfterSend(actor: DispatchActor, commandId: string, token: number, attempt: DispatchAttemptRow, state: "OUTCOME_UNKNOWN" | null): Promise<boolean> {
    const written = await this.fenced(actor, commandId, token, async (tx, command, latest, now) => {
      await tx.insertOutcome({
        attempt_id: attempt.attempt_id, command_id: commandId, workspace_id: command.workspace_id, late: false, outcome: "OUTCOME_UNKNOWN",
        native_status: null, native_code: null, native_message: null, upstream_body: null, retry_after_seconds: null, run_id: null, replayed: null,
        fencing_token: token, at_utc_ms: now,
      });
      if (state) await this.append(tx, command, latest, { state, reason_code: "DISPATCH_TIMEOUT", attempt_id: attempt.attempt_id }, token, actor, now);
      await this.release(tx, command, token);
      return true;
    });
    return written === true;
  }

  /** Register a late write; it never throws into the request that started it. */
  trackLate(work: Promise<unknown>): void {
    const tracked = work.catch(() => undefined).finally(() => this.lateWrites.delete(tracked));
    this.lateWrites.add(tracked);
  }

  /** Nothing was sent: one state row (when it changes something) and the lease released; A3-D F41: a refused preflight's receipt with it. */
  private async settleWithoutSend(actor: DispatchActor, commandId: string, token: number, state: "READY" | "WAITING_RESOURCE" | "FAILED_BEFORE_ADMISSION",
    reason: string, retryAfterSeconds: number | null, refusal: PreflightRefusalFacts | null = null): Promise<AiNativeDispatchStartResult> {
    const written = await this.fenced(actor, commandId, token, async (tx, command, latest, now) => {
      await this.append(tx, command, latest, { state, reason_code: reason, retry_after_seconds: retryAfterSeconds }, token, actor, now);
      if (refusal && tx.insertPreflightRefusal) {
        await tx.insertPreflightRefusal({ ...refusal, refusal_id: newAiNativeId("pfr"), command_id: command.command_id, workspace_id: command.workspace_id,
          fencing_token: token, actor_user_id: actor.actorUserId, at_utc_ms: now });
      }
      await this.release(tx, command, token);
      return true;
    });
    if (written === null) return { outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" };
    return { outcome: state === "READY" ? "NOT_STARTED" : "SETTLED", reason_code: reason };
  }

  /**
   * S6-B2 (DX-174): `fenced` under the experiment lock first (then the
   * command lock, the order every writer keeps), with the gate facts of the
   * command's approval read after both locks.
   */
  async gated<T>(actor: DispatchActor, commandId: string, token: number,
    work: (tx: AiNativeExperimentsTx, command: CommandRow, latest: CommandStateRow, now: number, gate: DispatchGateFacts) => Promise<T>,
    /* W2A: the permit's outside facts (`permitExtensions`), read before this transaction */ extensions?: Record<string, unknown>): Promise<T | null> {
    return this.announcing(actor, commandId, async (tx) => { // S10-B1 (BR-68)
      const pre = await tx.getCommand(commandId);
      if (!pre || pre.workspace_id !== actor.workspaceId) throw new AiNativeError("COMMAND_NOT_READABLE", "AI Native resource was not found.", 404);
      const approval = await tx.getApproval(pre.approval_id);
      if (!approval) throw AiNativeError.unavailable("The approved command could not be read; nothing was sent.");
      await tx.lockExperiment(approval.experiment_id);
      await tx.lockCommand(commandId);
      const command = await tx.getCommand(commandId);
      if (!command) throw new AiNativeError("COMMAND_NOT_READABLE", "AI Native resource was not found.", 404);
      if (command.fencing_token !== token) return null;
      const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
      if (!latest) throw AiNativeError.unavailable("The command state could not be read; nothing was changed.");
      // A3-D (A3 §6.3): the permit also re-checks the approved binding of this command (manifest digest, node, requested spec).
      return work(tx, command, latest, this.clock.now(), await readGateFacts(tx, approval, { binding: { command, node: await tx.getPlanNode(command.node_id) },
        ...(extensions ? { extensions } : {}) }));
    });
  }

  /**
   * One write transaction under the command lock that runs `work` only while
   * the command still holds `token`; null when a newer token owns it.
   */
  async fenced<T>(actor: DispatchActor, commandId: string, token: number,
    work: (tx: AiNativeExperimentsTx, command: CommandRow, latest: CommandStateRow, now: number) => Promise<T>): Promise<T | null> {
    return this.announcing(actor, commandId, async (tx) => { // S10-B1 (BR-68)
      await tx.lockCommand(commandId);
      const command = await tx.getCommand(commandId);
      if (!command || command.workspace_id !== actor.workspaceId) throw new AiNativeError("COMMAND_NOT_READABLE", "AI Native resource was not found.", 404);
      if (command.fencing_token !== token) return null;
      const latest = latestStateOf(commandId, await tx.commandStates([commandId]));
      if (!latest) throw AiNativeError.unavailable("The command state could not be read; nothing was changed.");
      return work(tx, command, latest, this.clock.now());
    });
  }

  /** Append the next state row (seq + 1) under `token`; returns it. */
  async append(tx: AiNativeExperimentsTx, command: CommandRow, latest: CommandStateRow, next: {
    state: AiNativeCommandState; reason_code: string | null; run_id?: string | null; link_verified?: boolean; retry_after_seconds?: number | null; attempt_id?: string | null;
  }, token: number, actor: DispatchActor, now: number): Promise<CommandStateRow> {
    const row: CommandStateRow = {
      command_id: command.command_id, workspace_id: command.workspace_id, seq: latest.seq + 1, state: next.state,
      reason_code: next.reason_code === null ? null : next.reason_code.slice(0, 160), run_id: next.run_id ?? null, link_verified: next.link_verified ?? false,
      retry_after_seconds: next.retry_after_seconds ?? null, fencing_token: token, attempt_id: next.attempt_id ?? null, actor_user_id: actor.actorUserId, at_utc_ms: now,
    };
    await tx.insertCommandState(row);
    this.appendedIn.add(tx); // S10-B1 (BR-68)
    return row;
  }

  /** Release the lease under the same token (the token never goes back). */
  async release(tx: AiNativeExperimentsTx, command: CommandRow, token: number): Promise<void> {
    await tx.casLease(command.command_id, token, { lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: token });
  }
}
