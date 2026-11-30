/**
 * S5-B2 · dispatch, outcome classification, reconcile, retry dispatch, run
 * link and command read without a database (DX-146…DX-150, DX-152, DX-155,
 * DX-156; lead answers Q-02, Q-03). Upstream services are stubbed through the
 * `AI_NATIVE_RUN_ADMISSION` port; the experiments store is B1's in-memory
 * fake. Unit level only: the crash-window and duplicate matrix is S5-D1's.
 *
 * Proves: approve → 202 with D0…D6 inside the request → ADMITTED with the run
 * id of the 202 body and the link verified; a JIT preflight quota → WAITING_
 * RESOURCE with `retry_after_seconds` verbatim and no attempt; `may_create_run:
 * false` → FAILED_BEFORE_ADMISSION and no create (spy); every DX-148 row;
 * a timeout → OUTCOME_UNKNOWN, then a late 202 → ADMITTED `late: true` under
 * the same token, and fenced out after a reconcile took a newer token;
 * reconcile FOUND on a known run, same-intent replay (`replayed: true` →
 * FOUND, `replayed: false` → `created_on_reconcile`), UNKNOWN on an expired
 * token / approval / dispatch flag off (no create), a 404 never
 * CONFIRMED_NOT_ACCEPTED; retry dispatch (RETRY_NOT_YET, APPROVAL_EXPIRED,
 * same client intent, new token); a stale token cannot write; STOP changes no
 * command row; FIXTURE never mixes REAL; the snapshot reads NOT_OBSERVED
 * beside a run; the PortalUser is never kept; routes 7–9 are gated.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createControlApiApp } from "../src/app";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { BridgeEvent, TurnHandle } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { compileProbePlan as _compile, type CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeExperimentAxis } from "../src/ai-native/experiments/experiments.axis";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AI_NATIVE_DISPATCHER } from "../src/ai-native/experiments/experiments.ports";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import {
  classifyPreflightRefusal,
  classifyRunCreate,
  deriveEvidenceState,
  RUN_CREATE_TABLE,
} from "../src/ai-native/experiments/dispatch/classify";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { commandsErrorDetails } from "../src/ai-native/experiments/dispatch/dispatch.errors";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { FixtureRunAdmission } from "../src/ai-native/experiments/dispatch/fixture-run-admission";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import {
  UnavailableCommandLookup,
  type AiNativeRunAdmission,
  type EvidenceAvailabilityBody,
  type PreflightBody,
  type UpstreamResult,
} from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import type { ResearchRunRequestedSpecResponse } from "../src/research/progress.service";
import type { ResearchRunCreateRequest, ResearchRunCreateResponse } from "../src/research/run-create.contract";
import { migrateTestDatabase, testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

void _compile;

const WS = "ws_dsp_a";
const USER = "usr_dsp_a";
const PEER = "usr_dsp_peer";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA = { alpha_id: "a_dsp_imported", alpha_version_id: "av_dsp_imported_1_0_0" };
const RUN = `rrun_${"4".repeat(32)}`;
let keySeq = 0;
const key = () => `dsp-key-${String(++keySeq).padStart(6, "0")}`;

const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as ExperimentsConfig & DispatchConfig;

/** A clock that only moves when the test moves it (real timers bound the dispatch). */
class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_900_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const spec = (): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${"c".repeat(64)}` },
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, windows, pins: { rsi_length: 14 }, random_seed: 7, baseline_run_id: null,
});
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const facts = (): CompileFacts => ({
  source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
  parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null,
});
const fakeCompiler = { facts: async () => facts() };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const createBody = (over: Partial<ResearchRunCreateResponse> = {}): ResearchRunCreateResponse => ({
  schema_version: "research.run-create.v1", run_id: RUN, status: "QUEUED", replayed: false,
  requested_spec_digest: "1".repeat(64), effective_spec_digest: "2".repeat(64), dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64),
  legacy: { strategy_id: ALPHA.alpha_id, dataset_id: "crypto-binance-1m", protocol: "three_window_decay" }, ...over,
});

/** The run authority, scripted per test; every call is recorded with the user object it got. */
class StubAdmission implements AiNativeRunAdmission {
  runtime: "REAL" | "FIXTURE" = "REAL";
  canCreate = true;
  digest = "";
  calls: Array<{ method: string; user?: PortalUser; body?: ResearchRunCreateRequest; scope?: unknown }> = [];
  preflightAnswer: () => UpstreamResult<PreflightBody> = () => ({ kind: "OK", status: 201, body: this.preflightBody() });
  getAnswer: () => UpstreamResult<PreflightBody> = () => ({ kind: "OK", status: 200, body: this.preflightBody({ expires_at_utc_ms: Number.MAX_SAFE_INTEGER }) });
  createAnswer: () => Promise<UpstreamResult<ResearchRunCreateResponse>> | UpstreamResult<ResearchRunCreateResponse> = () => ({ kind: "OK", status: 202, body: createBody() });
  specAnswer: () => UpstreamResult<ResearchRunRequestedSpecResponse> = () => ({ kind: "OK", status: 200, body: this.specBody() });
  progressAnswer: () => UpstreamResult<Record<string, unknown>> = () => ({ kind: "OK", status: 200, body: {
    schema_version: "research.progress-read.v1", run_id: RUN, availability: "PENDING_SOURCE_CALLBACK",
    current: { job_state: "QUEUED", effective_status: "QUEUED", terminal_resolution: "PENDING", terminal_materialization: "NOT_REQUIRED" },
    progress: { status: "QUEUED", readiness: { mandatory: "PENDING", optional: "NOT_APPLICABLE" }, source: { kind: "DURABLE_P10", coverage: "PENDING_SOURCE_CALLBACK", partial: true } },
  } });
  evidenceAnswer: () => UpstreamResult<EvidenceAvailabilityBody> = () => ({ kind: "OK", status: 200, body: {
    availability: { state: "PENDING_SOURCE_CALLBACK", reason_code: null }, readiness: "NOT_READY", revision: null, as_of_utc_ms: 1_790_900_000_000,
  } });

  preflightBody(over: Record<string, unknown> = {}): PreflightBody {
    return {
      schema_version: "research.preflight.v1", preflight_token: "rpft_dsp_0001", expires_at_utc_ms: 1_790_900_600_000, may_create_run: true,
      run_admission: { may_create_run: true, code: null, message: null, field_path: [] }, requested_spec_digest: this.digest, ...over,
    } as unknown as PreflightBody;
  }

  specBody(over: Partial<ResearchRunRequestedSpecResponse> = {}): ResearchRunRequestedSpecResponse {
    return {
      schema_version: "research.run-requested-spec.v1", run_id: RUN, requested_spec: {}, requested_spec_digest: this.digest, alpha_id: ALPHA.alpha_id,
      alpha_version_id: ALPHA.alpha_version_id, execution_profile_id: "p17.imported-signal-notional.v1", created_at_utc_ms: 1, clone: { intent_kind: "NEW", requires_fresh_preflight: true },
      ...over,
    };
  }

  count(method: string): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  async preflight(portalUser: PortalUser) { this.calls.push({ method: "preflight", user: portalUser }); return this.preflightAnswer(); }
  async preflightGet(scope: unknown) { this.calls.push({ method: "preflightGet", scope }); return this.getAnswer(); }
  async create(portalUser: PortalUser, _scope: unknown, body: ResearchRunCreateRequest) { this.calls.push({ method: "create", user: portalUser, body }); return this.createAnswer(); }
  async requestedSpec(scope: unknown) { this.calls.push({ method: "requestedSpec", scope }); return this.specAnswer(); }
  async progress(portalUser: PortalUser) { this.calls.push({ method: "progress", user: portalUser }); return this.progressAnswer(); }
  async evidenceAvailability(scope: unknown) { this.calls.push({ method: "evidenceAvailability", scope }); return this.evidenceAnswer(); }
}

/** A model turn that streams nothing and hangs until Stop aborts it. */
class HangingBridge extends FixtureBridge {
  readonly opened = deferred<void>();
  override async *streamTurn(_handle: TurnHandle, options: { signal?: AbortSignal } = {}): AsyncIterable<BridgeEvent> {
    this.opened.resolve();
    await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
  }
}

function harness(options: { config?: Partial<ExperimentsConfig & DispatchConfig>; admission?: AiNativeRunAdmission } = {}) {
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER);
  store.addMember(WS, PEER);
  store.addSession({ session_id: "ses_dspaaaaaaaaaaaaaaaaa", workspace_id: WS, owner_user_id: USER });
  const clock = new ManualClock();
  const config = { ...baseConfig, ...options.config } as ExperimentsConfig & DispatchConfig;
  const stub = new StubAdmission();
  const admission = options.admission ?? stub;
  const dispatcher = new AiNativeDispatcherService(store, clock, config, admission);
  const experiments = new AiNativeExperimentsService(store, clock, config, fakeCompiler as never, null, null, dispatcher);
  const commands = new AiNativeCommandsService(store, clock, dispatcher, new UnavailableCommandLookup(), experiments);
  const reads = new AiNativeCommandReadService(store, clock, admission);
  return { store, clock, config, stub, admission, dispatcher, experiments, commands, reads };
}
type Harness = ReturnType<typeof harness>;

const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

async function approved(h: Harness, options: { session?: boolean } = {}) {
  const { result } = await h.experiments.create(user, actor, {
    question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key(), ...(options.session ? { session_id: "ses_dspaaaaaaaaaaaaaaaaa" } : {}),
  });
  const plan = result.plan_revision!;
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  h.stub.digest = plan.nodes[0]!.requested_spec_digest;
  const { receipt } = await h.experiments.approve(user, actor, result.experiment.experiment_id, {
    plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id), consent,
    idempotency_key: key(),
  } as x.AiNativeApprovalCreateRequest, "req-dsp-approve");
  expect(x.AiNativeApprovalReceiptSchema.safeParse(receipt).success).toBe(true);
  expect(receipt.run).toBeNull();
  return { experimentId: result.experiment.experiment_id, plan, receipt, commandId: receipt.command.command_id };
}

const statesOf = (h: Harness, commandId: string) => h.store.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const attemptsOf = (h: Harness, commandId: string) => h.store.state.attempts.filter((row) => row.command_id === commandId);
const outcomesOf = (h: Harness, commandId: string) => h.store.state.outcomes.filter((row) => row.command_id === commandId);
const commandOf = (h: Harness, commandId: string) => h.store.state.commands.find((row) => row.command_id === commandId)!;
const latestSeq = (h: Harness, commandId: string) => statesOf(h, commandId).at(-1)!.seq;

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

/** No enumerable property graph of `root` (depth 4) holds the PortalUser object (the test's own call recorder excluded). */
function holdsUser(root: unknown, depth = 0, seen = new Set<unknown>()): boolean {
  if (root === user) return true;
  if (typeof root !== "object" || root === null || depth > 4 || seen.has(root) || root instanceof StubAdmission) return false;
  seen.add(root);
  return Object.values(root as Record<string, unknown>).some((value) => holdsUser(value, depth + 1, seen));
}

/** An OUTCOME_UNKNOWN command: the create answered 503 TRANSPORT_UNKNOWN (may follow the intent insert). */
async function unknownCommand(h: Harness) {
  h.stub.createAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_RUN_TRANSPORT_UNKNOWN", message: "The Research intent is durable, but dispatch outcome is unknown; retry with the same intent.", details: null });
  const out = await approved(h);
  expect(out.receipt.command.state).toBe("OUTCOME_UNKNOWN");
  return out;
}

// ------------------------------------------------------------------ classification

describe("S5-B2 · classification (DX-148, D2, DX-150)", () => {
  it("classifies every DX-148 row by status + code only; anything unlisted is OUTCOME_UNKNOWN, never a retry", () => {
    expect(classifyRunCreate({ status: 202, code: null }, 1)).toMatchObject({ outcome: "ADMITTED", state: "ADMITTED" });
    const expected: Record<string, string> = {
      "400 RESEARCH_RUN_CREATE_INVALID": "FAILED_BEFORE_ADMISSION",
      "403 RESEARCH_RUN_CREATE_FORBIDDEN": "FAILED_BEFORE_ADMISSION",
      "404 RESEARCH_RUN_NOT_FOUND": "FAILED_BEFORE_ADMISSION",
      "409 RESEARCH_RUN_ALPHA_NOT_ACTIVE": "FAILED_BEFORE_ADMISSION",
      "409 RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE": "FAILED_BEFORE_ADMISSION",
      "409 RESEARCH_RUN_PREFLIGHT_NOT_READY": "FAILED_BEFORE_ADMISSION",
      "409 RESEARCH_RUN_PREFLIGHT_STALE": "READY",
      "409 RESEARCH_RUN_CREATE_INVALID": "OUTCOME_UNKNOWN",
      // A3 U-R1 (BR-67): the typed intent conflict; a run may exist under the intent, so reconcile first.
      "409 RESEARCH_RUN_INTENT_CONFLICT": "OUTCOME_UNKNOWN",
      "502 RESEARCH_RUN_UPSTREAM_REJECTED": "OUTCOME_UNKNOWN",
      "503 RESEARCH_RUN_TRANSPORT_UNKNOWN": "OUTCOME_UNKNOWN",
      "503 RESEARCH_RUN_PRODUCER_UNAVAILABLE": "OUTCOME_UNKNOWN",
    };
    expect(RUN_CREATE_TABLE.map(([status, code]) => `${status} ${code}`).sort()).toEqual(Object.keys(expected).sort());
    for (const [pair, state] of Object.entries(expected)) {
      const [status, code] = pair.split(" ");
      expect(classifyRunCreate({ status: Number(status), code: code! }, 1).state, pair).toBe(state);
    }
    expect(classifyRunCreate({ status: 409, code: "RESEARCH_RUN_PREFLIGHT_STALE" }, 1).outcome).toBe("RETRYABLE_BEFORE_ADMISSION");
    expect(classifyRunCreate({ status: 409, code: "RESEARCH_RUN_PREFLIGHT_STALE" }, 2).state).toBe("OUTCOME_UNKNOWN");
    for (const unlisted of [{ status: 409, code: "RESEARCH_RUN_REPRODUCTION_CONFLICT" }, { status: 500, code: "RESEARCH_RUN_CREATE_INVALID" },
      { status: 403, code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" }, { status: null, code: null }, { status: 422, code: "SOMETHING_NEW" }]) {
      expect(classifyRunCreate(unlisted, 1), JSON.stringify(unlisted)).toMatchObject({ outcome: "OUTCOME_UNKNOWN", phase: "UNLISTED" });
    }
  });

  it("classifies every preflight refusal: 503 unavailable waits, a 4xx is terminal, anything else stays READY", () => {
    const codes4xx: Array<[number, string]> = [[400, "RESEARCH_PREFLIGHT_INVALID"], [409, "RESEARCH_PREFLIGHT_DATA_UNAVAILABLE"],
      [409, "RESEARCH_PREFLIGHT_REQUIRED_COLUMNS_UNAVAILABLE"], [409, "RESEARCH_PREFLIGHT_FUNDING_UNAVAILABLE"], [409, "RESEARCH_PREFLIGHT_WARMUP_UNAVAILABLE"],
      [409, "RESEARCH_PREFLIGHT_ROUTE_NOT_ADMITTED"], [400, "RESEARCH_PREFLIGHT_ROUTE_UNKNOWN"], [409, "RESEARCH_PREFLIGHT_RELEASE_STALE"],
      [409, "RESEARCH_PREFLIGHT_SCHEDULE_NOT_ADMITTED"], [400, "RESEARCH_PREFLIGHT_TOPOLOGY_INVALID"], [409, "RESEARCH_PREFLIGHT_TOPOLOGY_UNSUPPORTED"],
      [409, "RESEARCH_PREFLIGHT_RESOURCE_REFUSED"], [409, "RESEARCH_PREFLIGHT_SNAPSHOT_TOO_LARGE"], [409, "RESEARCH_PREFLIGHT_REJECTED"],
      [404, "RESEARCH_PREFLIGHT_NOT_FOUND"], [409, "RESEARCH_PREFLIGHT_EXPIRED"], [409, "RESEARCH_PREFLIGHT_STALE"]];
    for (const [status, code] of codes4xx) expect(classifyPreflightRefusal({ status, code }, null).state, code).toBe("FAILED_BEFORE_ADMISSION");
    expect(classifyPreflightRefusal({ status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE" }, { gate: "preflight_manifest_quota", retry_after_seconds: 412 }))
      .toEqual({ state: "WAITING_RESOURCE", retry_after_seconds: 412 });
    expect(classifyPreflightRefusal({ status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE" }, null)).toEqual({ state: "WAITING_RESOURCE", retry_after_seconds: null });
    expect(classifyPreflightRefusal({ status: 502, code: "RESEARCH_PREFLIGHT_UNAVAILABLE" }, null).state).toBe("READY");
    expect(classifyPreflightRefusal({ status: null, code: null }, null).state).toBe("READY");
  });

  it("derives evidence readiness from native fields and never answers UNBOUND for a linked run", () => {
    const progress = (availability: string, mandatory: string) => ({ availability, progress: { status: "RUNNING", readiness: { mandatory, optional: "NOT_APPLICABLE" } } });
    const hub = (state: string, readiness: string): EvidenceAvailabilityBody => ({ availability: { state, reason_code: null }, readiness, revision: null, as_of_utc_ms: 1 });
    expect(deriveEvidenceState(progress("AVAILABLE", "PENDING"), hub("AVAILABLE", "COMPLETE"))).toBe("PENDING");
    expect(deriveEvidenceState(progress("PENDING_SOURCE_CALLBACK", "SEALED"), null)).toBe("PENDING");
    expect(deriveEvidenceState(progress("AVAILABLE", "SEALED"), hub("AVAILABLE", "COMPLETE"))).toBe("AVAILABLE");
    expect(deriveEvidenceState(progress("AVAILABLE", "SEALED"), hub("AVAILABLE", "PARTIAL"))).toBe("PARTIAL");
    expect(deriveEvidenceState(progress("AVAILABLE", "SEALED"), hub("NOT_PUBLISHED", "NOT_READY"))).toBe("UNAVAILABLE_IN_LANE");
    expect(deriveEvidenceState(progress("CANCELLED_BEFORE_SOURCE", "PENDING"), null)).toBe("UNAVAILABLE_IN_LANE");
    expect(deriveEvidenceState(null, null)).toBe("NOT_READABLE");
    expect(deriveEvidenceState(progress("AVAILABLE", "SEALED"), null)).toBe("NOT_READABLE");
  });
});

// ------------------------------------------------------------------ dispatch

describe("S5-B2 · synchronous dispatch inside the approve request (DX-147, Q-02)", () => {
  it("approve → 202 → D0…D6 → ADMITTED with the run id of the 202 body and the link verified", async () => {
    const h = harness();
    const { receipt, commandId } = await approved(h);
    expect(receipt.label).toBe("202 · dispatch intent · not a run");
    expect(receipt.dispatch).toEqual({ outcome: "SETTLED", reason_code: null });
    expect(receipt.command).toMatchObject({ state: "ADMITTED", run_id: RUN, link_verified: true, retry_class: null, next_action_ids: ["navigation.resolve"] });
    expect(h.stub.calls.map((call) => call.method)).toEqual(["preflight", "create", "requestedSpec"]);
    const create = h.stub.calls.find((call) => call.method === "create")!;
    expect(create.user).toBe(user);
    expect(create.body).toMatchObject({ schema_version: "research.run-create.v1", client_intent_id: `ainl.${commandId}`, preflight_token: "rpft_dsp_0001", intent_kind: "NEW", workspace_id: WS });
    expect(statesOf(h, commandId).map((row) => row.state)).toEqual(["READY", "DISPATCHING", "ADMITTED"]);
    const [attempt] = attemptsOf(h, commandId);
    expect(attempt).toMatchObject({ ordinal: 1, kind: "SUBMIT", fencing_token: 1, preflight_token: "rpft_dsp_0001" });
    expect(attempt!.sent_at_utc_ms).not.toBeNull();
    expect(outcomesOf(h, commandId)).toEqual([expect.objectContaining({ outcome: "ADMITTED", native_status: 202, run_id: RUN, replayed: false, late: false, upstream_body: createBody() })]);
    expect(commandOf(h, commandId)).toMatchObject({ lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: 1 });
    expect(holdsUser(h.dispatcher)).toBe(false);
    expect(holdsUser(h.experiments)).toBe(false);
    expect(holdsUser(h.store.state)).toBe(false);
  });

  it("JIT preflight 503 quota → WAITING_RESOURCE with retry_after_seconds verbatim, no attempt row, no create", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: "Research preflight is temporarily unavailable.",
      details: { gate: "preflight_manifest_quota", retry_after_seconds: 412 } });
    const { receipt, commandId } = await approved(h);
    expect(receipt.command).toMatchObject({ state: "WAITING_RESOURCE", retry_after_seconds: 412, reason_code: "RESEARCH_PREFLIGHT_UNAVAILABLE", next_action_ids: ["commands.retry_dispatch"] });
    expect(attemptsOf(h, commandId)).toEqual([]);
    expect(h.stub.count("create")).toBe(0);
  });

  it("may_create_run false → FAILED_BEFORE_ADMISSION with the native code and no create call; the allowance is refunded", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "OK", status: 201, body: h.stub.preflightBody({
      may_create_run: false, run_admission: { may_create_run: false, code: "RESEARCH_RUN_CREATE_FORBIDDEN", message: "Only an active ADMIN can create runs.", field_path: [] } }) });
    const { receipt, commandId } = await approved(h, { session: true });
    expect(receipt.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN" });
    expect(h.stub.count("create")).toBe(0);
    expect(attemptsOf(h, commandId)).toEqual([]);
    const used = await h.store.withActor(actor, "read", (tx) => tx.sessionProbeUsage(WS, "ses_dspaaaaaaaaaaaaaaaaa"));
    expect(used).toBe(0);
  });

  it("a preflight digest that is not the node's → FAILED_BEFORE_ADMISSION PLAN_BINDING_DRIFTED (no create)", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "OK", status: 201, body: h.stub.preflightBody({ requested_spec_digest: "9".repeat(64) }) });
    const { receipt } = await approved(h);
    expect(receipt.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "PLAN_BINDING_DRIFTED", retry_class: "RECOMPILE_REQUIRED" });
    expect(h.stub.count("create")).toBe(0);
  });

  it("stores each create answer's native fields verbatim and moves the command per row (one create, no retry)", async () => {
    const rows: Array<[number, string, x.AiNativeCommandSummary["state"]]> = [
      [403, "RESEARCH_RUN_CREATE_FORBIDDEN", "FAILED_BEFORE_ADMISSION"],
      [409, "RESEARCH_RUN_PREFLIGHT_STALE", "READY"],
      [409, "RESEARCH_RUN_CREATE_INVALID", "OUTCOME_UNKNOWN"],
      [502, "RESEARCH_RUN_UPSTREAM_REJECTED", "OUTCOME_UNKNOWN"],
      [503, "RESEARCH_RUN_PRODUCER_UNAVAILABLE", "OUTCOME_UNKNOWN"],
    ];
    for (const [status, code, state] of rows) {
      const h = harness();
      h.stub.createAnswer = () => ({ kind: "REFUSED", status, code, message: `fixed message for ${code}`, details: null });
      const { receipt, commandId } = await approved(h);
      expect(receipt.command.state, code).toBe(state);
      expect(receipt.command.reason_code, code).toBe(code);
      expect(h.stub.count("create"), code).toBe(1);
      expect(outcomesOf(h, commandId)[0]).toMatchObject({ native_status: status, native_code: code, native_message: `fixed message for ${code}`, upstream_body: null });
      if (state === "OUTCOME_UNKNOWN") expect(receipt.command).toMatchObject({ retry_class: "RECONCILE_FIRST", next_action_ids: ["commands.reconcile", "navigation.resolve"] });
      if (state === "READY") expect(receipt.command.next_action_ids).toEqual(["commands.retry_dispatch"]);
    }
    const h = harness();
    h.stub.createAnswer = () => { throw new Error("socket hang up"); };
    const { receipt } = await approved(h);
    expect(receipt.command).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "UPSTREAM_FAILED_UNTYPED" });
  });

  it("a timeout → OUTCOME_UNKNOWN; a late 202 under the same token → ADMITTED late: true (no verify after the abort)", async () => {
    const h = harness({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 150 } });
    const late = deferred<UpstreamResult<ResearchRunCreateResponse>>();
    h.stub.createAnswer = () => late.promise;
    const { receipt, commandId } = await approved(h);
    expect(receipt.command.state).toBe("OUTCOME_UNKNOWN");
    expect(["TIMED_OUT", "SETTLED"]).toContain(receipt.dispatch.outcome);
    expect(statesOf(h, commandId).at(-1)).toMatchObject({ state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT" });
    late.resolve({ kind: "OK", status: 202, body: createBody() });
    await h.dispatcher.drainLate();
    expect(statesOf(h, commandId).map((row) => row.state)).toEqual(["READY", "DISPATCHING", "OUTCOME_UNKNOWN", "ADMITTED"]);
    expect(outcomesOf(h, commandId).map((row) => [row.outcome, row.late])).toEqual([["OUTCOME_UNKNOWN", false], ["ADMITTED", true]]);
    expect(h.stub.count("requestedSpec")).toBe(0);
    const read = await h.reads.read(user, actor, commandId);
    expect(read).toMatchObject({ state: "ADMITTED", run_id: RUN, link_verified: true });
    expect(read.attempts[0]!.outcome).toMatchObject({ outcome: "ADMITTED", late: true });
  });

  it("a stale fencing token cannot write: neither a second start nor a late answer after a reconcile took token + 1", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: null, details: { retry_after_seconds: 1 } });
    const { commandId } = await approved(h);
    const before = statesOf(h, commandId).length;
    const preflights = h.stub.count("preflight");
    const stale = await h.dispatcher.start(commandId, user, "req-stale", { actor, fencingToken: 0, deadlineUtcMs: h.clock.now() + 1_000, signal: new AbortController().signal });
    expect(stale).toEqual({ outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" });
    expect(statesOf(h, commandId)).toHaveLength(before);
    expect(h.stub.count("preflight")).toBe(preflights);

    const t = harness({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 150 } });
    const late = deferred<UpstreamResult<ResearchRunCreateResponse>>();
    t.stub.createAnswer = () => late.promise;
    t.stub.getAnswer = () => ({ kind: "OK", status: 200, body: t.stub.preflightBody({ expires_at_utc_ms: 0 }) });
    const out = await approved(t);
    const reconciled = await t.commands.reconcile(user, actor, out.commandId, { expected_command_seq: latestSeq(t, out.commandId), idempotency_key: key() }, "req-rcl");
    expect(reconciled.reconcile).toMatchObject({ method: "NONE", answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14" });
    expect(commandOf(t, out.commandId).fencing_token).toBe(2);
    late.resolve({ kind: "OK", status: 202, body: createBody() });
    await t.dispatcher.drainLate();
    expect(outcomesOf(t, out.commandId).some((row) => row.late)).toBe(false);
    expect(statesOf(t, out.commandId).at(-1)!.state).toBe("OUTCOME_UNKNOWN");
  });

  it("a live lease or a non-READY command is never dispatched twice (duplicate start)", async () => {
    const h = harness();
    const { commandId } = await approved(h);
    const again = await h.dispatcher.start(commandId, user, "req-dup", { actor, fencingToken: 1, deadlineUtcMs: h.clock.now() + 1_000, signal: new AbortController().signal });
    expect(again.outcome).toBe("NOT_STARTED");
    expect(h.stub.count("create")).toBe(1);
  });
});

// ------------------------------------------------------------------ reconcile

describe("S5-B2 · reconcile (DX-149, Q-03)", () => {
  it("a known run → RUN_ID_VERIFY FOUND; a mismatching requested spec appends RUN_LINK_MISMATCH", async () => {
    const h = harness();
    const { commandId } = await approved(h);
    const found = await h.commands.reconcile(user, actor, commandId, { expected_command_seq: latestSeq(h, commandId), idempotency_key: key() }, "req-1");
    expect(found.reconcile).toMatchObject({ method: "RUN_ID_VERIFY", answer: "FOUND", run_id: RUN });
    expect(found.command).toMatchObject({ state: "ADMITTED", link_verified: true });
    h.stub.specAnswer = () => ({ kind: "OK", status: 200, body: h.stub.specBody({ alpha_version_id: "av_other" }) });
    const mismatch = await h.commands.reconcile(user, actor, commandId, { expected_command_seq: latestSeq(h, commandId), idempotency_key: key() }, "req-2");
    expect(mismatch.reconcile).toMatchObject({ answer: "FOUND", reason_code: "RUN_LINK_MISMATCH" });
    expect(mismatch.command).toMatchObject({ state: "RUN_LINK_MISMATCH", run_id: RUN, link_verified: false });
  });

  it("lookup unavailable + token alive + approval VALID → replay: replayed true FOUND, replayed false created_on_reconcile", async () => {
    for (const replayed of [true, false]) {
      const h = harness();
      const { commandId } = await unknownCommand(h);
      h.stub.createAnswer = () => ({ kind: "OK", status: 202, body: createBody({ replayed }) });
      const result = await h.commands.reconcile(user, actor, commandId, { expected_command_seq: latestSeq(h, commandId), idempotency_key: key() }, "req-r");
      expect(result.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: !replayed, run_id: RUN });
      expect(result.command).toMatchObject({ state: "ADMITTED", run_id: RUN, link_verified: true });
      const creates = h.stub.calls.filter((call) => call.method === "create");
      expect(creates).toHaveLength(2);
      expect(creates[1]!.body).toEqual(creates[0]!.body);
      expect(creates[1]!.user).toBe(user);
      expect(attemptsOf(h, commandId).map((row) => [row.ordinal, row.kind, row.fencing_token])).toEqual([[1, "SUBMIT", 1], [2, "RECONCILE_REPLAY", 2]]);
      expect(h.store.state.reconciles.filter((row) => row.command_id === commandId)).toHaveLength(1);
      const replay = await h.commands.reconcile(user, actor, commandId, { expected_command_seq: 1, idempotency_key: h.store.state.receipts.at(-1)!.idempotency_key }, "req-r2")
        .catch((error: unknown) => error);
      // The same key with another body is a typed 409; the same key and body answers the stored receipt.
      expect((replay as AiNativeError).code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    }
  });

  it("token expired → UNKNOWN with no create; approval expired → UNKNOWN for reconcile; dispatch flag off → verify only, never replay", async () => {
    const expired = harness();
    const one = await unknownCommand(expired);
    expired.stub.getAnswer = () => ({ kind: "OK", status: 200, body: expired.stub.preflightBody({ expires_at_utc_ms: expired.clock.now() - 1 }) });
    const a = await expired.commands.reconcile(user, actor, one.commandId, { expected_command_seq: latestSeq(expired, one.commandId), idempotency_key: key() }, "req-e");
    expect(a.reconcile).toMatchObject({ method: "NONE", answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14" });
    expect(expired.store.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ lookup: "LOOKUP_UNAVAILABLE_BR14", replay_skipped: "PREFLIGHT_TOKEN_EXPIRED" });
    expect(expired.stub.count("create")).toBe(1);
    expect(a.command).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST" });

    const old = harness();
    const two = await unknownCommand(old);
    old.clock.t += 1_800_001;
    const b = await old.commands.reconcile(user, actor, two.commandId, { expected_command_seq: latestSeq(old, two.commandId), idempotency_key: key() }, "req-o");
    expect(b.reconcile.answer).toBe("UNKNOWN");
    expect(old.store.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ replay_skipped: "APPROVAL_EXPIRED" });
    expect(old.stub.count("create")).toBe(1);

    const off = harness();
    const three = await unknownCommand(off);
    (off.config as { FEATURE_AI_NATIVE_DISPATCH: string }).FEATURE_AI_NATIVE_DISPATCH = "false";
    const c = await off.commands.reconcile(user, actor, three.commandId, { expected_command_seq: latestSeq(off, three.commandId), idempotency_key: key() }, "req-f");
    expect(c.reconcile.answer).toBe("UNKNOWN");
    expect(off.store.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ replay_skipped: "AI_NATIVE_DISPATCH_NOT_ENABLED" });
    expect(off.stub.count("create")).toBe(1);
    expect(off.stub.count("preflightGet")).toBe(0);
  });

  it("a 404 from any read or replay is never CONFIRMED_NOT_ACCEPTED (UXB-T045)", async () => {
    const notFound = { kind: "REFUSED" as const, status: 404, code: "RESEARCH_RUN_NOT_FOUND", message: "Research run was not found.", details: null };
    const verify = harness();
    const v = await approved(verify);
    verify.stub.specAnswer = () => notFound;
    const r1 = await verify.commands.reconcile(user, actor, v.commandId, { expected_command_seq: latestSeq(verify, v.commandId), idempotency_key: key() }, "q1");
    expect(r1.reconcile).toMatchObject({ method: "RUN_ID_VERIFY", answer: "UNKNOWN", reason_code: "RESEARCH_RUN_NOT_FOUND" });
    expect(r1.command.state).toBe("ADMITTED");

    const token = harness();
    const t = await unknownCommand(token);
    token.stub.getAnswer = () => ({ kind: "REFUSED", status: 404, code: "RESEARCH_PREFLIGHT_NOT_FOUND", message: null, details: null });
    const r2 = await token.commands.reconcile(user, actor, t.commandId, { expected_command_seq: latestSeq(token, t.commandId), idempotency_key: key() }, "q2");
    expect(r2.reconcile.answer).toBe("UNKNOWN");

    const replay = harness();
    const p = await unknownCommand(replay);
    replay.stub.createAnswer = () => notFound;
    const r3 = await replay.commands.reconcile(user, actor, p.commandId, { expected_command_seq: latestSeq(replay, p.commandId), idempotency_key: key() }, "q3");
    expect(r3.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "TERMINAL_REJECTED", reason_code: "RESEARCH_RUN_NOT_FOUND" });
    expect(r3.command.state).toBe("OUTCOME_UNKNOWN");
    for (const h of [verify, token, replay]) expect(h.store.state.reconciles.some((row) => row.answer === "CONFIRMED_NOT_ACCEPTED")).toBe(false);
  });

  it("B2-F1: a replayed 202 naming a run already linked in the workspace is never linked twice and never answered FOUND", async () => {
    const h = harness();
    const first = await approved(h);
    expect(first.receipt.command).toMatchObject({ state: "ADMITTED", run_id: RUN });
    const second = await unknownCommand(h);
    h.stub.createAnswer = () => ({ kind: "OK", status: 202, body: createBody({ replayed: true }) });
    const result = await h.commands.reconcile(user, actor, second.commandId, { expected_command_seq: latestSeq(h, second.commandId), idempotency_key: key() }, "req-f1");
    expect(result.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "UNKNOWN", reason_code: "RUN_ALREADY_LINKED", run_id: null });
    expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", run_id: null, reason_code: "RUN_ALREADY_LINKED" });
    expect(h.store.state.states.filter((row) => row.run_id === RUN).map((row) => row.command_id)).toEqual([first.commandId]);
  });

  it("B2-F1: the memory store refuses a row carrying a fencing token the command never issued (PostgreSQL 23514 parity)", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: null, details: null });
    const { commandId } = await approved(h);
    const latest = statesOf(h, commandId).at(-1)!;
    const refused = await h.store.withActor(actor, "write", (tx) => tx.insertCommandState({ ...latest, seq: latest.seq + 1, state: "READY", fencing_token: 9 }))
      .then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(AiNativeError);
    expect(statesOf(h, commandId)).toHaveLength(latest.seq);
  });

  it("refuses a stale seq (409 + current seq), a command with nothing to reconcile and a non-owner", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: null, details: null });
    const { commandId } = await approved(h);
    const seq = await rejection(h.commands.reconcile(user, actor, commandId, { expected_command_seq: 1, idempotency_key: key() }, "s1"));
    expect(seq.code).toBe("COMMAND_SEQ_CONFLICT");
    expect(commandsErrorDetails(seq)).toEqual({ current_command_seq: 2 });
    expect((await rejection(h.commands.reconcile(user, actor, commandId, { expected_command_seq: 2, idempotency_key: key() }, "s2"))).code).toBe("RECONCILE_NOT_APPLICABLE");
    const peer = await rejection(h.commands.reconcile(user, { actorUserId: PEER, workspaceId: WS }, commandId, { expected_command_seq: 2, idempotency_key: key() }, "s3"));
    expect([peer.code, peer.status]).toEqual(["COMMAND_NOT_READABLE", 403]);
  });
});

// ------------------------------------------------------------------ retry dispatch

describe("S5-B2 · retry dispatch (route 9)", () => {
  it("WAITING_RESOURCE: 409 RETRY_NOT_YET before retry_after, then the same client intent under a new token", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: null, details: { retry_after_seconds: 412 } });
    const { commandId } = await approved(h);
    const early = await rejection(h.commands.retryDispatch(user, actor, commandId, { expected_command_seq: 2, idempotency_key: key() }, "w1"));
    expect(early.code).toBe("RETRY_NOT_YET");
    expect(commandsErrorDetails(early)).toEqual({ retry_after_seconds: 412 });
    h.clock.t += 412_000;
    h.stub.preflightAnswer = () => ({ kind: "OK", status: 201, body: h.stub.preflightBody() });
    const idem = key();
    const { result, replayed } = await h.commands.retryDispatch(user, actor, commandId, { expected_command_seq: 2, idempotency_key: idem }, "w2");
    expect(replayed).toBe(false);
    expect(result).toMatchObject({ label: "202 · dispatch intent · not a run", command: { state: "ADMITTED", run_id: RUN, client_intent_id: `ainl.${commandId}` } });
    expect(attemptsOf(h, commandId)).toEqual([expect.objectContaining({ ordinal: 1, kind: "SUBMIT", fencing_token: 2 })]);
    expect(statesOf(h, commandId).map((row) => row.state)).toEqual(["READY", "WAITING_RESOURCE", "READY", "DISPATCHING", "ADMITTED"]);
    const again = await h.commands.retryDispatch(user, actor, commandId, { expected_command_seq: 2, idempotency_key: idem }, "w3");
    expect(again).toMatchObject({ replayed: true, result: { dispatch: { outcome: "SKIPPED_REPLAY" } } });
    expect(h.stub.count("create")).toBe(1);
  });

  it("approval expired → 409 APPROVAL_EXPIRED; OUTCOME_UNKNOWN → 409 COMMAND_NOT_RETRYABLE; flags off → 409 DISPATCH_DEPENDENCY_REQUIRED", async () => {
    const h = harness();
    h.stub.preflightAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_PREFLIGHT_UNAVAILABLE", message: null, details: { retry_after_seconds: 1 } });
    const { commandId } = await approved(h);
    h.clock.t += 1_800_001;
    expect((await rejection(h.commands.retryDispatch(user, actor, commandId, { expected_command_seq: 2, idempotency_key: key() }, "x1"))).code).toBe("APPROVAL_EXPIRED");
    const u = harness();
    const unknown = await unknownCommand(u);
    expect((await rejection(u.commands.retryDispatch(user, actor, unknown.commandId, { expected_command_seq: latestSeq(u, unknown.commandId), idempotency_key: key() }, "x2"))).code)
      .toBe("COMMAND_NOT_RETRYABLE");
    (u.config as { FEATURE_RESEARCH_PROGRESS: string }).FEATURE_RESEARCH_PROGRESS = "false";
    const deps = await rejection(u.commands.retryDispatch(user, actor, unknown.commandId, { expected_command_seq: 1, idempotency_key: key() }, "x3"));
    expect(deps.code).toBe("DISPATCH_DEPENDENCY_REQUIRED");
    expect(commandsErrorDetails(deps)).toEqual({ flags: ["FEATURE_RESEARCH_PROGRESS"] });
  });
});

// ------------------------------------------------------------------ reads, runtime, snapshot, STOP

describe("S5-B2 · command read, runtime, snapshot and STOP (DX-150, DX-152, DX-156)", () => {
  it("reads a linked run live: progress verbatim, evidence PENDING, observed_at outside the ETag, nothing persisted", async () => {
    const h = harness();
    const { commandId } = await approved(h);
    const rows = JSON.stringify(h.store.state);
    const read = await h.reads.read(user, actor, commandId);
    expect(x.AiNativeCommandReadSchema.safeParse(read).success).toBe(true);
    expect(read.observation.progress).toMatchObject({ native: { availability: "PENDING_SOURCE_CALLBACK", progress: { readiness: { mandatory: "PENDING" } } } });
    expect(read.observation.evidence.state).toBe("PENDING");
    expect(h.stub.calls.filter((call) => call.method === "progress").at(-1)!.user).toBe(user);
    h.clock.t += 5_000;
    const again = await h.reads.read(user, actor, commandId);
    expect(again.observation.observed_at_utc_ms).not.toBe(read.observation.observed_at_utc_ms);
    expect(again.etag).toBe(read.etag);
    expect(JSON.stringify(h.store.state)).toBe(rows);
    h.stub.progressAnswer = () => ({ kind: "REFUSED", status: 404, code: "RESEARCH_PROGRESS_NOT_FOUND", message: null, details: null });
    h.stub.evidenceAnswer = () => ({ kind: "REFUSED", status: 404, code: "RESEARCH_EVIDENCE_NOT_FOUND", message: null, details: null });
    const missing = await h.reads.read(user, actor, commandId);
    expect(missing.observation.evidence.state).toBe("NOT_READABLE");
    expect(missing.observation.progress).toMatchObject({ absence: "NOT_READABLE" });
    expect(missing.run_id).toBe(RUN);
  });

  it("derives OUTCOME_UNKNOWN for DISPATCHING with an expired lease, and READY → retry_dispatch for an expired lease with no attempt", async () => {
    const h = harness({ config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 150 } });
    const hang = deferred<UpstreamResult<ResearchRunCreateResponse>>();
    h.stub.createAnswer = () => hang.promise;
    const { commandId } = await approved(h);
    // Simulate W2: rewind to DISPATCHING without an outcome by reading a copy of the rows before the timeout write.
    const command = commandOf(h, commandId);
    const dispatching = statesOf(h, commandId).filter((row) => row.state !== "OUTCOME_UNKNOWN");
    h.store.state.states = h.store.state.states.filter((row) => row.command_id !== commandId).concat(dispatching);
    h.store.state.outcomes = h.store.state.outcomes.filter((row) => row.command_id !== commandId);
    command.lease_owner = "approve:crashed";
    command.lease_expires_at_utc_ms = h.clock.now() - 1;
    const read = await h.reads.read(user, actor, commandId);
    expect(read).toMatchObject({ state: "OUTCOME_UNKNOWN", retry_class: "RECONCILE_FIRST" });

    const w = harness({ config: { FEATURE_AI_NATIVE_DISPATCH: "true" } });
    (w.dispatcher as unknown as { start: () => Promise<unknown> }).start = async () => ({ outcome: "NOT_STARTED", reason_code: "TEST_CRASH_W1" });
    const w1 = await approved(w);
    expect(w1.receipt.command.state).toBe("READY");
    w.clock.t += 60_001;
    const ready = await w.reads.read(user, actor, w1.commandId);
    expect(ready).toMatchObject({ state: "READY", retry_class: "IDEMPOTENT_COMMAND_RETRY", next_action_ids: ["commands.retry_dispatch"] });
    hang.resolve({ kind: "FAILED" });
    await h.dispatcher.drainLate();
  });

  it("a FIXTURE deployment never sends a REAL command, and a FIXTURE dispatch serves canonical bodies only", async () => {
    const mixed = harness({ admission: new FixtureRunAdmission() });
    const realCommand = await approved(mixed);
    expect(realCommand.receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "RUNTIME_MISMATCH" });
    expect(realCommand.receipt.command.state).toBe("READY");

    const fixture = harness({ config: { FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" }, admission: new FixtureRunAdmission() });
    const f = await approved(fixture);
    expect(f.plan.runtime).toBe("FIXTURE");
    expect(f.receipt.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "RUN_ADMISSION_NOT_ESTABLISHED", runtime: "FIXTURE" });
    expect(attemptsOf(fixture, f.commandId)).toEqual([]);

    const quota = harness({ config: { FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" }, admission: new FixtureRunAdmission({ preflight: "QUOTA" }) });
    const q = await approved(quota);
    expect(q.receipt.command).toMatchObject({ state: "WAITING_RESOURCE", retry_after_seconds: 600, reason_code: "RESEARCH_PREFLIGHT_UNAVAILABLE" });

    const fixtureRead = await quota.reads.read(user, actor, q.commandId);
    expect(fixtureRead.observation).toMatchObject({ progress: { absence: "NOT_BOUND" }, evidence: { state: "UNBOUND" } });
  });

  it("with a linked run the snapshot evidence axis reads NOT_OBSERVED, never UNBOUND (Q-14)", async () => {
    const h = harness();
    await approved(h, { session: true });
    const axis = new AiNativeExperimentAxis(h.store, h.experiments, h.clock);
    const read = await axis.read(USER, WS, "ses_dspaaaaaaaaaaaaaaaaa", 1);
    expect(read!.axes).toMatchObject({ run: { run_id: RUN, link_verified: true }, evidence: "NOT_OBSERVED", node: { state: "ADMITTED" } });
  });

  it("STOP during an in-flight dispatch changes no command row; the dispatch continues (UXB-T060)", async () => {
    const h = harness();
    const hold = deferred<UpstreamResult<ResearchRunCreateResponse>>();
    h.stub.createAnswer = () => hold.promise;
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    const clock = new ManualClock();
    const fanout = new AiNativeEventsFanout();
    const bridge = new HangingBridge();
    const gateway = new AgentGateway(sessions, bridge, fanout, clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessions, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    const sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
    const messages = new AiNativeMessageService(sessions, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
    const session = (await sessionService.create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS)).session;
    const snapshot = await sessionService.snapshot({ actorUserId: USER }, session.session_id, null);
    const sent = await messages.send({ actorUserId: USER }, session.session_id, {
      client_message_id: key(), idempotency_key: key(), text: "probe it", mode: "ASK", context_revision: snapshot.body.context.revision,
    });

    await bridge.opened.promise;
    const approving = approved(h);
    while (h.stub.count("create") === 0) await new Promise((resolve) => setTimeout(resolve, 2));
    const before = JSON.stringify({ c: h.store.state.commands, s: h.store.state.states, a: h.store.state.attempts, o: h.store.state.outcomes });
    const stop = await messages.control({ actorUserId: USER }, sent.task.task_id, { control: "STOP", idempotency_key: key() });
    expect(stop.task.state).toBe("STOPPED");
    expect(JSON.stringify({ c: h.store.state.commands, s: h.store.state.states, a: h.store.state.attempts, o: h.store.state.outcomes })).toBe(before);
    hold.resolve({ kind: "OK", status: 202, body: createBody() });
    const { receipt } = await approving;
    expect(receipt.command.state).toBe("ADMITTED");
  });
});

// ------------------------------------------------------------------ routes

async function boot(flags: Record<string, string>) {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

const CMD = "cmd_aaaaaaaaaaaaaaaaaaaa";
const ROUTES: Array<["GET" | "POST", string]> = [
  ["GET", `/api/v1/quantbt/ai-native/commands/${CMD}`],
  ["POST", `/api/v1/quantbt/ai-native/commands/${CMD}/reconcile`],
  ["POST", `/api/v1/quantbt/ai-native/commands/${CMD}/dispatch`],
];

describe("S5-B2 · routes 7–9 gating (DX-155) and the dispatcher binding", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let noDispatch: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "false" });
    noDispatch = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false" });
  });

  afterAll(async () => {
    for (const item of [off, noDispatch]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("404 with experiments off; with dispatch off route 9 is 404 and routes 7–8 reach the session guard (401)", async () => {
    for (const [method, url] of ROUTES) {
      const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-s5b2-1" }, payload: method === "GET" ? undefined : {} });
      expect(gated.statusCode, url).toBe(404);
      expect(gated.json().error.code).toBe("AI_NATIVE_EXPERIMENTS_NOT_ENABLED");
    }
    const [read, reconcile, dispatch] = await Promise.all(ROUTES.map(([method, url]) => noDispatch.app.inject({ method, url, payload: method === "GET" ? undefined : {} })));
    expect(read!.statusCode).toBe(401);
    expect(reconcile!.statusCode).toBe(401);
    expect(dispatch!.statusCode).toBe(404);
    expect(dispatch!.json().error.code).toBe("AI_NATIVE_DISPATCH_NOT_ENABLED");
  });

  it("binds AI_NATIVE_DISPATCHER to the S5-B2 dispatcher (B1's NotStartedDispatcher is replaced)", () => {
    expect(noDispatch.app.get(AI_NATIVE_DISPATCHER, { strict: false })).toBeInstanceOf(AiNativeDispatcherService);
  });
});

// ------------------------------------------------------------------ PostgreSQL (skips without TEST_DATABASE_URL)

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_dsp_${randomUUID().replaceAll("-", "")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

describe.skipIf(!baseUrl)("S5-B2 · dispatch and reconcile on disposable PostgreSQL (migration 151 lease + fencing)", () => {
  let database: Pool;
  const db = { actorUserId: "usr_dsp_db_a", workspaceId: "ws_dsp_db_a" };
  const dbUser = { ...w1Admin, userId: db.actorUserId } as PortalUser;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [db.actorUserId]);
    await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [db.workspaceId, db.actorUserId]);
    await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [db.workspaceId, db.actorUserId]);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  function pg() {
    const repository = new AiNativeExperimentsRepository(database);
    const clock = new ManualClock(Date.now() + 60_000);
    const stub = new StubAdmission();
    const dispatcher = new AiNativeDispatcherService(repository, clock, baseConfig, stub);
    const experiments = new AiNativeExperimentsService(repository, clock, baseConfig, fakeCompiler as never, null, null, dispatcher);
    const commands = new AiNativeCommandsService(repository, clock, dispatcher, new UnavailableCommandLookup(), experiments);
    return { repository, clock, stub, dispatcher, experiments, commands };
  }

  async function approve(p: ReturnType<typeof pg>) {
    const { result } = await p.experiments.create(dbUser, db, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key() });
    const plan = result.plan_revision!;
    p.stub.digest = plan.nodes[0]!.requested_spec_digest;
    const { receipt } = await p.experiments.approve(dbUser, db, result.experiment.experiment_id, {
      plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
      consent, idempotency_key: key(),
    } as x.AiNativeApprovalCreateRequest, "req-dsp-db");
    return receipt;
  }

  it("approve → ADMITTED through the repository; the lease is released under the same token; a stale token writes nothing", async () => {
    const p = pg();
    const receipt = await approve(p);
    expect(receipt.command).toMatchObject({ state: "ADMITTED", run_id: RUN, link_verified: true });
    const rows = await database.query("SELECT state FROM ai_native.command_states WHERE command_id = $1 ORDER BY seq", [receipt.command.command_id]);
    expect(rows.rows.map((row: { state: string }) => row.state)).toEqual(["READY", "DISPATCHING", "ADMITTED"]);
    const lease = await database.query("SELECT lease_owner, fencing_token FROM ai_native.dispatch_commands WHERE command_id = $1", [receipt.command.command_id]);
    expect(lease.rows[0]).toEqual({ lease_owner: null, fencing_token: 1 });
    const stale = await p.dispatcher.start(receipt.command.command_id, dbUser, "req-db-stale", { actor: db, fencingToken: 0, deadlineUtcMs: p.clock.now() + 1_000,
      signal: new AbortController().signal });
    expect(stale).toEqual({ outcome: "NOT_STARTED", reason_code: "FENCING_TOKEN_LOST" });
  });

  it("reconcile takes token + 1 and replays the same intent once; one rcl_ row per call", async () => {
    const p = pg();
    p.stub.createAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_RUN_TRANSPORT_UNKNOWN", message: null, details: null });
    const receipt = await approve(p);
    expect(receipt.command.state).toBe("OUTCOME_UNKNOWN");
    p.stub.createAnswer = () => ({ kind: "OK", status: 202, body: createBody({ run_id: `rrun_${"6".repeat(32)}`, replayed: true }) });
    p.stub.specAnswer = () => ({ kind: "OK", status: 200, body: p.stub.specBody({ run_id: `rrun_${"6".repeat(32)}` }) });
    const result = await p.commands.reconcile(dbUser, db, receipt.command.command_id, { expected_command_seq: receipt.command.seq, idempotency_key: key() }, "req-db-rcl");
    expect(result.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "FOUND", created_on_reconcile: false });
    const attempts = await database.query("SELECT ordinal, kind, fencing_token FROM ai_native.dispatch_attempts WHERE command_id = $1 ORDER BY ordinal", [receipt.command.command_id]);
    expect(attempts.rows).toEqual([{ ordinal: 1, kind: "SUBMIT", fencing_token: 1 }, { ordinal: 2, kind: "RECONCILE_REPLAY", fencing_token: 2 }]);
    const receipts = await database.query("SELECT count(*)::int AS n FROM ai_native.reconcile_receipts WHERE command_id = $1", [receipt.command.command_id]);
    expect(receipts.rows[0].n).toBe(1);
  });
});
