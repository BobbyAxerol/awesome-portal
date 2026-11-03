/**
 * S5-D1 · TEST binding of `AI_NATIVE_RUN_ADMISSION` (DX-156 "TEST = scripted
 * fake used by D1 only, never product"). It is a scripted stand-in for the
 * run authority, not the authority: no upstream class is imported, extended
 * or patched. It mirrors only the two upstream rules the fault matrix needs:
 *
 * - the unique intent key `research.attempts UNIQUE (workspace_id,
 *   client_intent_id)` (`migrations/1723680000037_research-schema-foundation.sql:114`):
 *   an authority-side map `workspace + client_intent_id → run_id`;
 * - the replay rule (`RS/repository.ts:1906-1909`, `RS/run-create.service.ts:357-359`):
 *   same intent + same command digest → the same run with `replayed: true`
 *   (a PENDING intent is claimed again first); same intent + another digest
 *   (another preflight token) → 409 `RESEARCH_RUN_CREATE_INVALID`, the
 *   collapsed idempotency conflict (BR-67). Admission runs FIRST, so an
 *   expired or unknown preflight token is 409 `RESEARCH_RUN_PREFLIGHT_STALE`
 *   before any replay lookup (`:89-94`, the BR-63 trap).
 *
 * Fault hooks per create call (`script(...)`, consumed in order):
 * `beforeCommit` / `afterCommitBeforeReply` take a fault: `hang(ms)` (a real
 * delay, ≤ 50 ms in the specs), `hold` (a gate the test opens), `throw`
 * (a typed refusal), `fail` (an untyped exception) or `crash` (the process
 * simulator: `onCrash()` runs, then the call never settles, so the caller's
 * promise and its in-memory PortalUser are dropped with the "process");
 * `claim: "FAIL"` keeps a fresh intent PENDING and answers 503
 * `RESEARCH_RUN_TRANSPORT_UNKNOWN` (intent durable upstream). Preflight
 * answers are scripted the same way (`preflight503(retry_after_seconds)`).
 *
 * `ProcessStore` is the process side of the crash simulator: one handle per
 * "process" on the shared store; `kill()` freezes that process between
 * transactions (a unit already committed stays committed, nothing after it
 * runs), so a fresh process over the same rows takes the recovery action.
 *
 * The recorder keeps every PortalUser it was handed: it is the upstream side
 * of the boundary, and the specs exclude it when they prove that no AI Native
 * object kept a user after its request returned.
 */

import { createHash } from "node:crypto";
import type { PortalUser } from "../src/domain";
import type { AiNativeClock } from "../src/ai-native/clock";
import type { AiNativeExperimentsStore, AiNativeExperimentsTx } from "../src/ai-native/experiments/experiments.store";
import type {
  AiNativeRunAdmission,
  EvidenceAvailabilityBody,
  PreflightBody,
  UpstreamResult,
} from "../src/ai-native/experiments/dispatch/run-admission.port";
import type { ResearchScope } from "../src/research/contracts";
import type { ResearchRequestedSpec } from "../src/research/preflight.contract";
import { sha256ResearchJson } from "../src/research/preflight.service";
import type { ResearchRunRequestedSpecResponse } from "../src/research/progress.service";
import type { ResearchRunCreateRequest, ResearchRunCreateResponse } from "../src/research/run-create.contract";

export type Fault =
  | { kind: "hang"; ms: number }
  | { kind: "hold"; gate: Gate }
  | { kind: "throw"; status: number; code: string; message?: string; details?: Record<string, unknown> }
  | { kind: "fail" }
  | { kind: "crash" };

export interface CreateScript {
  beforeCommit?: Fault;
  afterCommitBeforeReply?: Fault;
  /** "FAIL": a fresh or PENDING intent cannot be claimed → 503 TRANSPORT_UNKNOWN, intent durable. */
  claim?: "OK" | "FAIL";
}

export type PreflightScript =
  | { kind: "OK"; advanceClockMs?: number }
  | { kind: "QUOTA"; retry_after_seconds: number }
  | { kind: "REFUSED"; status: number; code: string }
  | { kind: "FAULT"; fault: Fault };

/** A gate a `hold` fault waits on; `open()` lets the call continue. */
export class Gate {
  opened = false;
  reached = false;
  private release!: () => void;
  private arrived!: () => void;
  readonly promise = new Promise<void>((resolve) => { this.release = resolve; });
  /** Resolves once a call is parked at this gate. */
  readonly waiting = new Promise<void>((resolve) => { this.arrived = resolve; });
  open(): void {
    this.opened = true;
    this.release();
  }
  park(): Promise<void> {
    this.reached = true;
    this.arrived();
    return this.promise;
  }
}

export const hold = (gate = new Gate()): { kind: "hold"; gate: Gate } => ({ kind: "hold", gate });
export const hang = (ms: number): Fault => ({ kind: "hang", ms });
export const crash = (): Fault => ({ kind: "crash" });
export const throwing = (status: number, code: string, details?: Record<string, unknown>): Fault => ({ kind: "throw", status, code, details });

interface Intent {
  workspaceId: string;
  clientIntentId: string;
  payloadDigest: string;
  specDigest: string;
  runId: string;
  dispatched: boolean;
}

interface Preflight {
  token: string;
  workspaceId: string;
  digest: string;
  expiresAtUtcMs: number;
}

export interface Call {
  method: "preflight" | "preflightGet" | "create" | "requestedSpec" | "progress" | "evidenceAvailability";
  user?: PortalUser;
  clientIntentId?: string;
  preflightToken?: string;
  answer?: string;
}

const NEVER = new Promise<never>(() => undefined);
const never = <T>() => new Promise<T>(() => undefined);

/** One "process": its own handle on the shared rows; `kill()` freezes it between transactions (crash simulator). */
export class ProcessStore implements AiNativeExperimentsStore {
  dead = false;
  onUnitEnd: (() => void) | null = null;
  constructor(readonly inner: AiNativeExperimentsStore) {}
  kill(): void {
    this.dead = true;
  }
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeExperimentsTx) => Promise<T>): Promise<T> {
    if (this.dead) return never<T>();
    return this.inner.withActor(scope, mode, work).then((value) => {
      if (this.dead) return never<T>();
      this.onUnitEnd?.();
      return value;
    });
  }
}

export class ScriptedRunAuthority implements AiNativeRunAdmission {
  runtime: "REAL" | "FIXTURE" = "REAL";
  canCreate = true;
  /** The upstream preflight TTL (`RESEARCH_PREFLIGHT_TTL_SECONDS` default 600). */
  preflightTtlMs = 600_000;
  readonly calls: Call[] = [];
  readonly intents = new Map<string, Intent>();
  readonly preflights = new Map<string, Preflight>();
  private createScripts: CreateScript[] = [];
  private preflightScripts: PreflightScript[] = [];
  private tokenSeq = 0;
  /** Process-crash simulator, wired by the spec (kills the process store). */
  onCrash: (() => void) | null = null;
  /** Override of the scope-only requested-spec read (F9: a 404 during reconcile). */
  specOverride: ((runId: string) => UpstreamResult<ResearchRunRequestedSpecResponse> | null) | null = null;
  progressOverride: ((runId: string) => UpstreamResult<Record<string, unknown>> | null) | null = null;
  /** Hook run inside `create` after admission and before the scripted faults (F11, F13 flip a flag here). */
  onCreate: (() => void) | null = null;

  constructor(private readonly clock: AiNativeClock, private readonly alphaVersionId: string) {}

  script(...scripts: CreateScript[]): this {
    this.createScripts.push(...scripts);
    return this;
  }

  preflightScript(...scripts: PreflightScript[]): this {
    this.preflightScripts.push(...scripts);
    return this;
  }

  preflight503(retryAfterSeconds: number): this {
    return this.preflightScript({ kind: "QUOTA", retry_after_seconds: retryAfterSeconds });
  }

  count(method: Call["method"]): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  creates(clientIntentId?: string): Call[] {
    return this.calls.filter((call) => call.method === "create" && (clientIntentId === undefined || call.clientIntentId === clientIntentId));
  }

  /** Canonical runs the authority holds for one intent (0 or 1 by the unique key; the matrix asserts it is never 2). */
  runCount(clientIntentId?: string): number {
    return [...this.intents.values()].filter((intent) => clientIntentId === undefined || intent.clientIntentId === clientIntentId).length;
  }

  runOf(clientIntentId: string): string | null {
    return [...this.intents.values()].find((intent) => intent.clientIntentId === clientIntentId)?.runId ?? null;
  }

  /** Intents durable upstream but never claimed (BR-63: no AI Native command can learn their run id once the token expired). */
  strandedIntents(): Intent[] {
    return [...this.intents.values()].filter((intent) => !intent.dispatched);
  }

  /** Every PortalUser object the authority was handed (the upstream side of the boundary). */
  usersSeen(): PortalUser[] {
    return this.calls.flatMap((call) => (call.user ? [call.user] : []));
  }

  private async fault(fault: Fault | undefined): Promise<UpstreamResult<never> | null> {
    if (!fault) return null;
    switch (fault.kind) {
      case "hang":
        await new Promise((resolve) => setTimeout(resolve, Math.min(fault.ms, 50)));
        return null;
      case "hold":
        await fault.gate.park();
        return null;
      case "throw":
        return { kind: "REFUSED", status: fault.status, code: fault.code, message: fault.message ?? `scripted ${fault.code}`, details: fault.details ?? null };
      case "fail":
        throw new Error("scripted untyped failure");
      case "crash":
        this.onCrash?.();
        return NEVER;
    }
  }

  async preflight(user: PortalUser, scope: ResearchScope, requestedSpec: ResearchRequestedSpec): Promise<UpstreamResult<PreflightBody>> {
    this.calls.push({ method: "preflight", user });
    const script = this.preflightScripts.shift() ?? { kind: "OK" };
    if (script.kind === "QUOTA") {
      return { kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: "Research preflight is temporarily unavailable.",
        details: { gate: "preflight_manifest_quota", retry_after_seconds: script.retry_after_seconds } };
    }
    if (script.kind === "REFUSED") return { kind: "REFUSED", status: script.status, code: script.code, message: null, details: null };
    if (script.kind === "FAULT") {
      const refused = await this.fault(script.fault);
      if (refused) return refused;
    }
    if (script.kind === "OK" && script.advanceClockMs) (this.clock as unknown as { t: number }).t += script.advanceClockMs;
    const token = `rpft_scripted_${String(++this.tokenSeq).padStart(4, "0")}`;
    const digest = sha256ResearchJson(requestedSpec);
    const expiresAtUtcMs = this.clock.now() + this.preflightTtlMs;
    this.preflights.set(token, { token, workspaceId: scope.workspaceId, digest, expiresAtUtcMs });
    return { kind: "OK", status: 201, body: this.preflightBody(token, digest, expiresAtUtcMs) };
  }

  private preflightBody(token: string, digest: string, expiresAtUtcMs: number): PreflightBody {
    return {
      schema_version: "research.preflight.v1", preflight_token: token, expires_at_utc_ms: expiresAtUtcMs, may_create_run: true,
      run_admission: { may_create_run: true, code: null, message: null, field_path: [] }, requested_spec_digest: digest,
    } as unknown as PreflightBody;
  }

  async preflightGet(scope: ResearchScope, token: string): Promise<UpstreamResult<PreflightBody>> {
    this.calls.push({ method: "preflightGet", preflightToken: token });
    const stored = this.preflights.get(token);
    if (!stored || stored.workspaceId !== scope.workspaceId) return { kind: "REFUSED", status: 404, code: "RESEARCH_PREFLIGHT_NOT_FOUND", message: null, details: null };
    return { kind: "OK", status: 200, body: this.preflightBody(stored.token, stored.digest, stored.expiresAtUtcMs) };
  }

  async create(user: PortalUser, scope: ResearchScope, body: ResearchRunCreateRequest): Promise<UpstreamResult<ResearchRunCreateResponse>> {
    const call: Call = { method: "create", user, clientIntentId: body.client_intent_id, preflightToken: body.preflight_token };
    this.calls.push(call);
    // A3 U-R1 (BR-63): an intent already bound replays before the freshness check (same request → its result, a PENDING
    // dispatch finished; another request → the typed RESEARCH_RUN_INTENT_CONFLICT), as the producer does since A3-D.
    const boundKey = `${scope.workspaceId}\u0000${body.client_intent_id}`;
    const alreadyBound = this.intents.get(boundKey);
    const replayDigest = sha256ResearchJson({ schema_version: body.schema_version, client_intent_id: body.client_intent_id, preflight_token: body.preflight_token,
      requested_spec: body.requested_spec, intent_kind: body.intent_kind });
    if (alreadyBound && alreadyBound.payloadDigest !== replayDigest) {
      call.answer = "409 RESEARCH_RUN_INTENT_CONFLICT";
      return { kind: "REFUSED", status: 409, code: "RESEARCH_RUN_INTENT_CONFLICT", message: "That client intent is already bound to a different request.", details: null };
    }
    // Admission first for a new intent (`RS/run-create.service.ts`): the token must be live, of this workspace and pinned to these exact bytes.
    const stored = alreadyBound ? { digest: alreadyBound.specDigest } : this.preflights.get(body.preflight_token);
    if (!alreadyBound && (!stored || (stored as Preflight).workspaceId !== scope.workspaceId || this.clock.now() >= (stored as Preflight).expiresAtUtcMs
      || stored.digest !== sha256ResearchJson(body.requested_spec))) {
      call.answer = "409 RESEARCH_RUN_PREFLIGHT_STALE";
      return { kind: "REFUSED", status: 409, code: "RESEARCH_RUN_PREFLIGHT_STALE", message: "Research preflight is stale; run preflight again.", details: null };
    }
    if (!stored) return { kind: "FAILED" };
    this.onCreate?.();
    const script = this.createScripts.shift() ?? {};
    const before = await this.fault(script.beforeCommit);
    if (before) {
      call.answer = `${before.kind === "REFUSED" ? before.status : ""} before commit`;
      return before;
    }
    // The command digest over the exact body (`:106-113`): another token is another digest.
    const payloadDigest = sha256ResearchJson({ schema_version: body.schema_version, client_intent_id: body.client_intent_id, preflight_token: body.preflight_token,
      requested_spec: body.requested_spec, intent_kind: body.intent_kind });
    const key = `${scope.workspaceId}\u0000${body.client_intent_id}`;
    let intent = this.intents.get(key);
    let replayed = false;
    if (intent) {
      if (intent.payloadDigest !== payloadDigest) {
        call.answer = "409 RESEARCH_RUN_CREATE_INVALID (intent bound to another request)";
        return { kind: "REFUSED", status: 409, code: "RESEARCH_RUN_CREATE_INVALID", message: "That client intent is already bound to a different Research request.", details: null };
      }
      replayed = true;
    } else {
      intent = { workspaceId: scope.workspaceId, clientIntentId: body.client_intent_id, payloadDigest, specDigest: stored.digest, runId: `rrun_${createHash("sha256").update(`${scope.workspaceId}\u0000${body.client_intent_id}`).digest("hex").slice(0, 32)}`, dispatched: false };
      this.intents.set(key, intent);
    }
    if (!intent.dispatched) {
      if (script.claim === "FAIL") {
        call.answer = "503 RESEARCH_RUN_TRANSPORT_UNKNOWN (intent durable, PENDING)";
        return { kind: "REFUSED", status: 503, code: "RESEARCH_RUN_TRANSPORT_UNKNOWN",
          message: "The Research intent is durable but dispatch is waiting for queue capacity or lease recovery; retry with the same intent.", details: null };
      }
      intent.dispatched = true;
    }
    const after = await this.fault(script.afterCommitBeforeReply);
    if (after) {
      call.answer = `${after.kind === "REFUSED" ? after.status : ""} after commit`;
      return after;
    }
    call.answer = `202 ${intent.runId} replayed=${replayed}`;
    return { kind: "OK", status: 202, body: {
      schema_version: "research.run-create.v1", run_id: intent.runId, status: "QUEUED", replayed,
      requested_spec_digest: stored.digest, effective_spec_digest: "2".repeat(64), dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64),
      legacy: { strategy_id: "scripted", dataset_id: "crypto-binance-1m", protocol: "three_window_decay" },
    } as ResearchRunCreateResponse };
  }

  private runById(runId: string): { intent: Intent; digest: string } | null {
    const intent = [...this.intents.values()].find((row) => row.runId === runId);
    return intent ? { intent, digest: intent.specDigest } : null;
  }

  async requestedSpec(scope: ResearchScope, runId: string): Promise<UpstreamResult<ResearchRunRequestedSpecResponse>> {
    this.calls.push({ method: "requestedSpec" });
    const override = this.specOverride?.(runId);
    if (override) return override;
    const run = this.runById(runId);
    if (!run || run.intent.workspaceId !== scope.workspaceId) return { kind: "REFUSED", status: 404, code: "RESEARCH_RUN_NOT_FOUND", message: "Research run was not found.", details: null };
    return { kind: "OK", status: 200, body: {
      schema_version: "research.run-requested-spec.v1", run_id: runId, requested_spec: {}, requested_spec_digest: run.digest, alpha_id: "scripted",
      alpha_version_id: this.alphaVersionId, execution_profile_id: "p17.imported-signal-notional.v1", created_at_utc_ms: 1,
      clone: { intent_kind: "NEW", requires_fresh_preflight: true },
    } };
  }

  async progress(user: PortalUser, scope: ResearchScope, runId: string): Promise<UpstreamResult<Record<string, unknown>>> {
    this.calls.push({ method: "progress", user });
    const override = this.progressOverride?.(runId);
    if (override) return override;
    const run = this.runById(runId);
    if (!run || run.intent.workspaceId !== scope.workspaceId) return { kind: "REFUSED", status: 404, code: "RESEARCH_PROGRESS_NOT_FOUND", message: null, details: null };
    return { kind: "OK", status: 200, body: {
      schema_version: "research.progress-read.v1", run_id: runId, availability: "PENDING_SOURCE_CALLBACK",
      current: { job_state: "QUEUED", effective_status: "QUEUED", terminal_resolution: "PENDING", terminal_materialization: "NOT_REQUIRED" },
      progress: { status: "QUEUED", readiness: { mandatory: "PENDING", optional: "NOT_APPLICABLE" }, source: { kind: "DURABLE_P10", coverage: "PENDING_SOURCE_CALLBACK", partial: true } },
    } };
  }

  async evidenceAvailability(): Promise<UpstreamResult<EvidenceAvailabilityBody>> {
    this.calls.push({ method: "evidenceAvailability" });
    return { kind: "OK", status: 200, body: { availability: { state: "PENDING_SOURCE_CALLBACK", reason_code: null }, readiness: "NOT_READY", revision: null, as_of_utc_ms: this.clock.now() } };
  }
}

// ------------------------------------------------------------------ S6-B2 (batch fault matrix: COMPLETED progress, cancel answers, a second actor)

/** S6-B2: a second actor of the same workspace (its batch is paced on its own). */
export const SECOND_ACTOR = { actorUserId: "usr_flt_b", workspaceId: "ws_flt_a" } as const;

/** S6-B2: one scripted answer of the upstream cancel (`research.progress-cancel.v1` or a typed refusal). */
export type CancelScript =
  | { kind: "OK"; status: "CANCELLED" | "CANCEL_REQUESTED" | "ALREADY_TERMINAL" }
  | { kind: "REFUSED"; status: number; code: string }
  | { kind: "FAULT"; fault: Fault };

/**
 * S6-B2 · the scripted authority with the reads a batch needs: a run marked
 * COMPLETED (mandatory seal) or FAILED answers its progress read so; a
 * manual run (a New Run click, its own client intent) is held by the
 * authority and never visible to the AI side; `cancel` answers scripted
 * bodies (requester or ADMIN is the authority's rule, scripted as a 403).
 */
export class BatchScriptedRunAuthority extends ScriptedRunAuthority {
  readonly completed = new Set<string>();
  readonly failed = new Set<string>();
  readonly cancelCalls: Array<{ user: PortalUser; runId: string; reason: string }> = [];
  private cancelScripts: CancelScript[] = [];

  cancelScript(...scripts: CancelScript[]): this {
    this.cancelScripts.push(...scripts);
    return this;
  }

  /** A run the authority admitted for a manual New Run click (client intent outside `ainl.*`); returns its run id. */
  async manualRun(user: PortalUser, scope: ResearchScope, requestedSpec: ResearchRequestedSpec, clientIntentId = "manual.newrun.0001"): Promise<string> {
    const preflight = await this.preflight(user, scope, requestedSpec);
    if (preflight.kind !== "OK") throw new Error("scripted manual preflight failed");
    const created = await this.create(user, scope, { schema_version: "research.run-create.v1", workspace_id: scope.workspaceId, client_intent_id: clientIntentId,
      preflight_token: preflight.body.preflight_token, requested_spec: requestedSpec, intent_kind: "NEW" } as unknown as ResearchRunCreateRequest);
    if (created.kind !== "OK") throw new Error("scripted manual create failed");
    return created.body.run_id;
  }

  override async progress(user: PortalUser, scope: ResearchScope, runId: string): Promise<UpstreamResult<Record<string, unknown>>> {
    const terminal = this.completed.has(runId) ? "COMPLETED" : this.failed.has(runId) ? "FAILED" : null;
    if (terminal === null) return super.progress(user, scope, runId);
    this.calls.push({ method: "progress", user });
    const override = this.progressOverride?.(runId);
    if (override) return override;
    return { kind: "OK", status: 200, body: {
      schema_version: "research.progress-read.v1", run_id: runId, availability: "AVAILABLE",
      current: { job_state: terminal === "COMPLETED" ? "SUCCEEDED" : "FAILED", effective_status: terminal, terminal_resolution: "RESOLVED", terminal_materialization: "MATERIALIZED" },
      progress: { status: terminal, readiness: { mandatory: terminal === "COMPLETED" ? "SEALED" : "FAILED", optional: "NOT_APPLICABLE" },
        source: { kind: "DURABLE_P10", coverage: "ACTUAL_HOOKS", partial: false } },
    } };
  }

  async cancel(user: PortalUser, _scope: ResearchScope, input: { runId: string; reason: string; requestId: string }): Promise<UpstreamResult<Record<string, unknown>>> {
    this.cancelCalls.push({ user, runId: input.runId, reason: input.reason });
    const script = this.cancelScripts.shift() ?? { kind: "OK", status: "CANCEL_REQUESTED" };
    if (script.kind === "REFUSED") return { kind: "REFUSED", status: script.status, code: script.code, message: `scripted ${script.code}`, details: null };
    if (script.kind === "FAULT") {
      if (script.fault.kind === "fail") return { kind: "FAILED" };
      if (script.fault.kind === "hold") await script.fault.gate.park();
    }
    const status = script.kind === "OK" ? script.status : "CANCEL_REQUESTED";
    return { kind: "OK", status: 202, body: { schema_version: "research.progress-cancel.v1", run_id: input.runId, status,
      source_marker: status === "CANCEL_REQUESTED" ? "REQUESTED" : "NOT_REQUIRED" } };
  }

  override usersSeen(): PortalUser[] {
    return [...super.usersSeen(), ...this.cancelCalls.map((call) => call.user)];
  }
}

// ------------------------------------------------------------------ A3-D (U-R1): the producer's intent lookup, scripted

/**
 * A3-D · the producer's `intentOutcome` as the scripted authority knows it, behind the REAL lookup's mapping: BOUND (the
 * intent's run, any payload) → FOUND; no intent → NOT_ADMITTED `INTENT_CLOSED` once every named token is expired or
 * unknown (the scripted `create` refuses an expired token before it binds, like the producer's in-transaction check),
 * else OPEN with the latest live expiry. `refuseWith` scripts a typed refusal (403 = lost membership), `foreign` an
 * intent held by another actor. Every call is recorded.
 */
export class ScriptedCommandLookup {
  readonly calls: Array<{ clientIntentId: string; tokens: string[] }> = [];
  refuseWith: { status: number; code: string } | null = null;
  readonly foreign = new Set<string>();

  constructor(private readonly authority: ScriptedRunAuthority, private readonly clock: AiNativeClock) {}

  async byClientIntent(scope: ResearchScope, clientIntentId: string, sent?: { preflightTokens: readonly string[] }) {
    const tokens = [...(sent?.preflightTokens ?? [])];
    this.calls.push({ clientIntentId, tokens });
    if (this.refuseWith) return { kind: "UNAVAILABLE" as const, reason_code: this.refuseWith.status === 403 ? "LOOKUP_NOT_AUTHORIZED" : "LOOKUP_RETRY" };
    if (this.foreign.has(clientIntentId)) return { kind: "NOT_ADMITTED" as const, proof: "INTENT_BOUND_ELSEWHERE" as const };
    const intent = this.authority.intents.get(`${scope.workspaceId}\u0000${clientIntentId}`);
    if (intent) return { kind: "FOUND" as const, run_id: intent.runId, dispatch_state: intent.dispatched ? "DISPATCHED" as const : "PENDING" as const };
    const live = tokens.map((token) => this.authority.preflights.get(token)).filter((row) => row && row.workspaceId === scope.workspaceId && row.expiresAtUtcMs > this.clock.now())
      .map((row) => row!.expiresAtUtcMs);
    return live.length > 0 ? { kind: "OPEN" as const, open_until_utc_ms: Math.max(...live) } : { kind: "NOT_ADMITTED" as const, proof: "INTENT_CLOSED" as const };
  }
}
