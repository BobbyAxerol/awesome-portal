/**
 * S12-P2B · the consumer half of the S11 contract gaps, without a database
 * (BR-14, BR-64, BR-65, BR-72, BR-80, BR-81, BR-89, F8-11, F8-12; DX-P2B-02,
 * DX-P2B-03, DX-P2B-07). Upstream services are stubbed through the
 * `AI_NATIVE_RUN_ADMISSION` port (the S5-B2 harness of
 * `ai-native-dispatch.spec.ts`, extended with the three scope-only reads);
 * the experiments store is the in-memory fake.
 *
 * Proves:
 * - BR-14: a same-intent replay refused STALE after the 600 s TTL, or answered
 *   with the collapsed 409 conflict, is OUTCOME_UNKNOWN with a typed reason
 *   (never PROCESSING, never a new intent: the replay carries the same body and
 *   client_intent_id); after the TTL the reconcile lists unproven candidates
 *   from one Run Library page + the scope-only requested spec, never links one
 *   and never creates; an unreadable page says NOT_READABLE;
 * - BR-80: pacing reads ADMITTED runs through one Run Library `ids` poll (no
 *   per-run progress, no PortalUser); a legacy recorded status or a run the
 *   poll did not answer falls back to the S6 progress read;
 * - BR-89 / BR-81: the readout EXECUTION and EVIDENCE rows read the run
 *   authority after the unit (failure → ISSUE, all COMPLETED → OK, running →
 *   NOT_EVALUATED, unreadable → unchanged; evidence ready at the authority →
 *   basis only, never a status), the ETag follows the facts;
 * - BR-72: a declared exact reuse is VERIFIED only by Run Library COMPLETED +
 *   Hub core digest equal + COMPLETE + AVAILABLE, scope-only, with the
 *   snapshot stated NOT_RE_RESOLVED; a Hub digest that differs is NOT_EXACT;
 * - BR-64 / BR-65: compile calls the Research route's own setup handler (the
 *   mirror and the catalog read are not used), a refusal keeps its native code,
 *   and the booted app binds the producer to the mounted controller;
 * - the RealRunAdmission reads parse the Run Library query exactly as the route
 *   does and copy the Hub core verbatim; DATASET bars are never substituted by
 *   venue klines (the typed refusal stays).
 */

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createControlApiApp } from "../src/app";
import type { PortalUser } from "../src/domain";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeExperimentCompileService } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { PlanSetupUnavailable } from "../src/ai-native/experiments/experiments.errors";
import { classifyRunCreate } from "../src/ai-native/experiments/dispatch/classify";
import { candidateRunIdsOf, toReconcile } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { RealRunAdmission, runLibraryFacts } from "../src/ai-native/experiments/dispatch/real-run-admission";
import { AiNativeCommandsService, replayAmbiguityOf, RECONCILE_CANDIDATE_SKEW_MS } from "../src/ai-native/experiments/dispatch/reconcile.service";
import {
  UnavailableCommandLookup,
  type AiNativeRunAdmission,
  type EvidenceAvailabilityBody,
  type HubCoreFacts,
  type PreflightBody,
  type RunLibraryStatusFact,
  type UpstreamResult,
} from "../src/ai-native/experiments/dispatch/run-admission.port";
import { AI_NATIVE_RUN_SETUP_PRODUCER, ResearchRouteRunSetupProducer } from "../src/ai-native/experiments/run-setup.producer";
import type { AiNativeReadout } from "../src/ai-native/memory/memory.contract";
import { withNativeRunFacts } from "../src/ai-native/memory/readout.logic";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { ResearchPreflightError } from "../src/research/preflight.error";
import type { ResearchRunRequestedSpecResponse } from "../src/research/progress.service";
import type { ResearchRunCreateRequest, ResearchRunCreateResponse } from "../src/research/run-create.contract";
import { ResearchRunLibraryService } from "../src/research/run-library.service";
import { ResearchRunSetupController } from "../src/research/run-setup.controller";
import { testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

const WS = "ws_p2bc_a";
const USER = "usr_p2bc_a";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA = { alpha_id: "alpha-p2bc-imported", alpha_version_id: "av_p2bc_imported_1_0_0" };
const RUN = `rrun_${"4".repeat(32)}`;
const RUN_B = `rrun_${"5".repeat(32)}`;
const RUN_C = `rrun_${"6".repeat(32)}`;
const RUN_D = `rrun_${"7".repeat(32)}`;
const RUN_E = `rrun_${"8".repeat(32)}`;
let keySeq = 0;
const key = () => `p2bc-key-${String(++keySeq).padStart(6, "0")}`;

const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as ExperimentsConfig & DispatchConfig;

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

const createBody = (over: Partial<ResearchRunCreateResponse> = {}): ResearchRunCreateResponse => ({
  schema_version: "research.run-create.v1", run_id: RUN, status: "QUEUED", replayed: false,
  requested_spec_digest: "1".repeat(64), effective_spec_digest: "2".repeat(64), dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64),
  legacy: { strategy_id: ALPHA.alpha_id, dataset_id: "crypto-binance-1m", protocol: "three_window_decay" }, ...over,
});

const libraryRow = (runId: string, status: string, over: Partial<RunLibraryStatusFact> = {}): RunLibraryStatusFact => ({
  run_id: runId, status, status_basis: "DURABLE_LIFECYCLE", alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, created_at_utc_ms: 1_790_900_000_000, ...over,
});

/** The S5-B2 stub plus the three S12-P2B scope-only reads; every call is recorded. */
class StubAdmission implements AiNativeRunAdmission {
  runtime: "REAL" | "FIXTURE" = "REAL";
  canCreate = true;
  digest = "";
  calls: Array<{ method: string; user?: PortalUser; body?: ResearchRunCreateRequest; scope?: unknown; args?: unknown }> = [];
  preflightAnswer: () => UpstreamResult<PreflightBody> = () => ({ kind: "OK", status: 201, body: this.preflightBody() });
  getAnswer: () => UpstreamResult<PreflightBody> = () => ({ kind: "OK", status: 200, body: this.preflightBody({ expires_at_utc_ms: Number.MAX_SAFE_INTEGER }) });
  createAnswer: () => UpstreamResult<ResearchRunCreateResponse> = () => ({ kind: "OK", status: 202, body: createBody() });
  specAnswer: (runId: string) => UpstreamResult<ResearchRunRequestedSpecResponse> = (runId) => ({ kind: "OK", status: 200, body: this.specBody({ run_id: runId }) });
  progressAnswer: () => UpstreamResult<Record<string, unknown>> = () => ({ kind: "OK", status: 200, body: {
    schema_version: "research.progress-read.v1", run_id: RUN, availability: "PENDING_SOURCE_CALLBACK",
    current: { job_state: "RUNNING", effective_status: "RUNNING", terminal_resolution: "PENDING", terminal_materialization: "NOT_REQUIRED" },
    progress: { status: "RUNNING", readiness: { mandatory: "PENDING", optional: "NOT_APPLICABLE" }, source: { kind: "DURABLE_P10", coverage: "PENDING_SOURCE_CALLBACK", partial: true } },
  } });
  evidenceAnswer: (runId: string) => UpstreamResult<EvidenceAvailabilityBody> = () => ({ kind: "OK", status: 200, body: {
    availability: { state: "PENDING_SOURCE_CALLBACK", reason_code: null }, readiness: "NOT_READY", revision: null, as_of_utc_ms: 1_790_900_000_000,
  } });
  statusesAnswer: (runIds: readonly string[]) => UpstreamResult<RunLibraryStatusFact[]> = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, "RUNNING")) });
  alphaPageAnswer: () => UpstreamResult<RunLibraryStatusFact[]> = () => ({ kind: "OK", status: 200, body: [] });
  hubAnswer: (runId: string) => UpstreamResult<HubCoreFacts> = (runId) => ({ kind: "OK", status: 200, body: this.hubBody(runId) });

  preflightBody(over: Record<string, unknown> = {}): PreflightBody {
    return {
      schema_version: "research.preflight.v1", preflight_token: "rpft_p2bc_0001", expires_at_utc_ms: 1_790_900_600_000, may_create_run: true,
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

  hubBody(runId: string, over: Partial<HubCoreFacts> = {}): HubCoreFacts {
    return {
      run_id: runId, revision: "hubrev_1", readiness: "COMPLETE", availability_state: "AVAILABLE", requested_spec_digest: this.digest.replace(/^sha256:/, ""),
      effective_spec_digest: "2".repeat(64), dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64), source_transform_digest: null,
      engine_version: "1.1.1", source_adapter_id: "imported-signal-notional", ...over,
    };
  }

  count(method: string): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  async preflight(portalUser: PortalUser) { this.calls.push({ method: "preflight", user: portalUser }); return this.preflightAnswer(); }
  async preflightGet(scope: unknown) { this.calls.push({ method: "preflightGet", scope }); return this.getAnswer(); }
  async create(portalUser: PortalUser, _scope: unknown, body: ResearchRunCreateRequest) { this.calls.push({ method: "create", user: portalUser, body }); return this.createAnswer(); }
  async requestedSpec(scope: unknown, runId: string) { this.calls.push({ method: "requestedSpec", scope, args: runId }); return this.specAnswer(runId); }
  async progress(portalUser: PortalUser) { this.calls.push({ method: "progress", user: portalUser }); return this.progressAnswer(); }
  async evidenceAvailability(scope: unknown, runId: string) { this.calls.push({ method: "evidenceAvailability", scope, args: runId }); return this.evidenceAnswer(runId); }
  async runStatuses(scope: unknown, runIds: readonly string[]) { this.calls.push({ method: "runStatuses", scope, args: [...runIds] }); return this.statusesAnswer(runIds); }
  async runsOfAlpha(scope: unknown, alphaId: string, limit: number) { this.calls.push({ method: "runsOfAlpha", scope, args: { alphaId, limit } }); return this.alphaPageAnswer(); }
  async hubCore(scope: unknown, runId: string) { this.calls.push({ method: "hubCore", scope, args: runId }); return this.hubAnswer(runId); }
}

function harness() {
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER);
  const clock = new ManualClock();
  const config = { ...baseConfig } as ExperimentsConfig & DispatchConfig;
  const stub = new StubAdmission();
  const dispatcher = new AiNativeDispatcherService(store, clock, config, stub);
  const experiments = new AiNativeExperimentsService(store, clock, config, fakeCompiler as never, null, null, dispatcher);
  const commands = new AiNativeCommandsService(store, clock, dispatcher, new UnavailableCommandLookup(), experiments);
  return { store, clock, config, stub, dispatcher, experiments, commands };
}
type Harness = ReturnType<typeof harness>;

const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

async function approved(h: Harness) {
  const { result } = await h.experiments.create(user, actor, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key() });
  const plan = result.plan_revision!;
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  h.stub.digest = plan.nodes[0]!.requested_spec_digest;
  const { receipt } = await h.experiments.approve(user, actor, result.experiment.experiment_id, {
    plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id), consent,
    idempotency_key: key(),
  } as x.AiNativeApprovalCreateRequest, "req-p2bc-approve");
  return { experimentId: result.experiment.experiment_id, plan, receipt, commandId: receipt.command.command_id };
}

async function unknownCommand(h: Harness) {
  h.stub.createAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_RUN_TRANSPORT_UNKNOWN", message: "The Research intent is durable, but dispatch outcome is unknown; retry with the same intent.", details: null });
  const out = await approved(h);
  expect(out.receipt.command.state).toBe("OUTCOME_UNKNOWN");
  return out;
}

const statesOf = (h: Harness, commandId: string) => h.store.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq);
const latestSeq = (h: Harness, commandId: string) => statesOf(h, commandId).at(-1)!.seq;
const reconcileOnce = (h: Harness, commandId: string) =>
  h.commands.reconcile(user, actor, commandId, { expected_command_seq: latestSeq(h, commandId), idempotency_key: key() }, "req-p2bc-rcl");

// ------------------------------------------------------------------ BR-14 consumer half

describe("S12-P2B · BR-14 consumer half: STALE after the TTL and the collapsed conflict are OUTCOME_UNKNOWN (DX-P2B-02)", () => {
  it("names the two ambiguous replay answers from status + code only; every other answer keeps its S5 class", () => {
    const of = (status: number, code: string, ordinal = 2) => {
      const classification = classifyRunCreate({ status, code }, ordinal);
      return replayAmbiguityOf({ classification, reason_code: code });
    };
    expect(of(409, "RESEARCH_RUN_PREFLIGHT_STALE")).toBe("PREFLIGHT_STALE_AFTER_TTL");
    expect(of(409, "RESEARCH_RUN_CREATE_INVALID")).toBe("INTENT_CONFLICT_COLLAPSED");
    // The first attempt's STALE is READY again (RETRYABLE_BEFORE_ADMISSION), not a replay ambiguity.
    expect(of(409, "RESEARCH_RUN_PREFLIGHT_STALE", 1)).toBeNull();
    expect(of(400, "RESEARCH_RUN_CREATE_INVALID")).toBeNull();
    expect(of(503, "RESEARCH_RUN_TRANSPORT_UNKNOWN")).toBeNull();
    expect(of(502, "RESEARCH_RUN_UPSTREAM_REJECTED")).toBeNull();
  });

  for (const [code, reason] of [["RESEARCH_RUN_PREFLIGHT_STALE", "PREFLIGHT_STALE_AFTER_TTL"], ["RESEARCH_RUN_CREATE_INVALID", "INTENT_CONFLICT_COLLAPSED"]] as const) {
    it(`a same-intent replay answered 409 ${code} → UNKNOWN ${reason}: the same body and client_intent_id, no new intent, never linked`, async () => {
      const h = harness();
      const { commandId } = await unknownCommand(h);
      h.stub.createAnswer = () => ({ kind: "REFUSED", status: 409, code, message: "refused", details: null });
      const result = await reconcileOnce(h, commandId);
      expect(result.reconcile).toMatchObject({ method: "SAME_INTENT_REPLAY", answer: "UNKNOWN", reason_code: reason, run_id: null, created_on_reconcile: false });
      expect(result.reconcile.candidate_run_ids).toBeUndefined();
      expect(x.AiNativeReconcileReceiptSchema.safeParse(result.reconcile).success).toBe(true);
      expect(h.store.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ native_code: code });
      expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", run_id: null, retry_class: "RECONCILE_FIRST" });
      const creates = h.stub.calls.filter((call) => call.method === "create");
      expect(creates).toHaveLength(2);
      expect(creates[1]!.body).toEqual(creates[0]!.body);
      expect((creates[1]!.body as { client_intent_id?: unknown }).client_intent_id).toBe((creates[0]!.body as { client_intent_id?: unknown }).client_intent_id);
      expect(h.store.state.states.some((row) => row.command_id === commandId && row.run_id !== null)).toBe(false);
    });
  }

  it("after the TTL: no replay and no create; unproven candidates from one Run Library page + the requested spec, never linked", async () => {
    const h = harness();
    const { commandId, experimentId } = await unknownCommand(h);
    const sentAt = h.store.state.attempts.find((row) => row.command_id === commandId)!.sent_at_utc_ms!;
    h.stub.getAnswer = () => ({ kind: "OK", status: 200, body: h.stub.preflightBody({ expires_at_utc_ms: h.clock.now() - 1 }) });
    h.clock.t += 601_000;
    h.stub.alphaPageAnswer = () => ({ kind: "OK", status: 200, body: [
      libraryRow(RUN, "QUEUED", { created_at_utc_ms: sentAt + 5 }), // matches → candidate
      libraryRow(RUN_B, "COMPLETED", { created_at_utc_ms: sentAt - RECONCILE_CANDIDATE_SKEW_MS - 1 }), // older than the first send
      libraryRow(RUN_C, "RUNNING", { created_at_utc_ms: sentAt + 6, alpha_version_id: "av_other" }), // another AlphaVersion
      libraryRow(RUN_D, "RUNNING", { created_at_utc_ms: sentAt + 7 }), // its requested spec differs
    ] });
    h.stub.specAnswer = (runId) => ({ kind: "OK", status: 200, body: h.stub.specBody({ run_id: runId, ...(runId === RUN_D ? { requested_spec_digest: "9".repeat(64) } : {}) }) });
    const result = await reconcileOnce(h, commandId);
    expect(result.reconcile).toMatchObject({ method: "NONE", answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14", run_id: null });
    expect(result.reconcile.candidate_run_ids).toEqual([RUN]);
    expect(x.AiNativeReconcileReceiptSchema.safeParse(result.reconcile).success).toBe(true);
    expect(h.store.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ replay_skipped: "PREFLIGHT_TOKEN_EXPIRED", candidate_scan: "SCANNED", candidates: [RUN] });
    expect(h.stub.count("create")).toBe(1);
    expect(h.stub.calls.find((call) => call.method === "runsOfAlpha")!.args).toEqual({ alphaId: ALPHA.alpha_id, limit: 50 });
    expect(h.stub.calls.filter((call) => call.method === "requestedSpec").map((call) => call.args).sort()).toEqual([RUN, RUN_D].sort());
    expect(result.command).toMatchObject({ state: "OUTCOME_UNKNOWN", run_id: null });
    expect(h.store.state.states.some((row) => row.command_id === commandId && row.run_id !== null)).toBe(false);
    void experimentId;
  });

  it("a run already linked in the experiment is never a candidate; an unreadable page is NOT_READABLE with no candidate list", async () => {
    const h = harness();
    const first = await approved(h);
    expect(first.receipt.command).toMatchObject({ state: "ADMITTED", run_id: RUN });
    const { commandId } = await unknownCommand(h);
    h.stub.getAnswer = () => ({ kind: "OK", status: 200, body: h.stub.preflightBody({ expires_at_utc_ms: h.clock.now() - 1 }) });
    h.stub.alphaPageAnswer = () => ({ kind: "OK", status: 200, body: [libraryRow(RUN, "QUEUED", { created_at_utc_ms: h.clock.now() })] });
    const linked = await reconcileOnce(h, commandId);
    // RUN is the first command's run, in another experiment of the same actor: listed unproven, still never linked here.
    expect(linked.reconcile.answer).toBe("UNKNOWN");
    expect(linked.command.run_id).toBeNull();

    const h2 = harness();
    const two = await unknownCommand(h2);
    h2.stub.getAnswer = () => ({ kind: "OK", status: 200, body: h2.stub.preflightBody({ expires_at_utc_ms: h2.clock.now() - 1 }) });
    h2.stub.alphaPageAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_RUN_LIBRARY_UNAVAILABLE", message: null, details: null });
    const unread = await reconcileOnce(h2, two.commandId);
    expect(unread.reconcile).toMatchObject({ answer: "UNKNOWN", reason_code: "LOOKUP_UNAVAILABLE_BR14" });
    expect(unread.reconcile.candidate_run_ids).toBeUndefined();
    expect(h2.store.state.reconciles.at(-1)!.upstream_refs).toMatchObject({ candidate_scan: "NOT_READABLE", candidates: [] });
    expect(h2.stub.count("create")).toBe(1);
  });

  it("the receipt's candidate list is read only from a SCANNED ref and only as well-formed run ids", () => {
    expect(candidateRunIdsOf(null)).toBeNull();
    expect(candidateRunIdsOf({ candidate_scan: "NOT_READABLE", candidates: [RUN] })).toBeNull();
    expect(candidateRunIdsOf({ candidate_scan: "SCANNED", candidates: [RUN, "bad id", 7, RUN_B] })).toEqual([RUN, RUN_B]);
    const row = { reconcile_id: "rcl_aaaaaaaaaaaaaaaaaaaa", command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", method: "NONE", answer: "UNKNOWN", created_on_reconcile: false,
      attempt_id: null, run_id: null, reason_code: "LOOKUP_UNAVAILABLE_BR14", at_utc_ms: 1, upstream_refs: { candidate_scan: "SCANNED", candidates: [] } } as never;
    expect(toReconcile(row).candidate_run_ids).toEqual([]);
  });
});

// ------------------------------------------------------------------ BR-80 pacing

describe("S12-P2B · BR-80 consumer: pacing reads the Run Library `ids` poll scope-only", () => {
  const pacingOf = (h: Harness) => new AiNativeDispatchPacingService(h.store, h.clock, { AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_PACING_READ_TIMEOUT_MS: 2_000 }, h.stub);

  it("RUNNING in the poll defers PACING_RUN_ACTIVE, COMPLETED releases the slot; no per-run progress read and no PortalUser", async () => {
    const h = harness();
    const { commandId } = await approved(h);
    h.stub.calls.length = 0;
    const running = await pacingOf(h).verdict(user, actor, new AbortController().signal);
    expect(running).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE" });
    expect(running.active).toEqual([expect.objectContaining({ command_id: commandId, run_id: RUN, native_status: "RUNNING" })]);
    expect(h.stub.calls.find((call) => call.method === "runStatuses")).toMatchObject({ scope: { workspaceId: WS, actorUserId: USER }, args: [RUN] });
    expect(h.stub.calls.find((call) => call.method === "runStatuses")!.user).toBeUndefined();
    expect(h.stub.count("progress")).toBe(0);

    h.stub.statusesAnswer = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, "COMPLETED")) });
    const done = await pacingOf(h).verdict(user, actor, new AbortController().signal);
    expect(done).toMatchObject({ decision: "DISPATCH", reason_code: null, active: [] });
    expect(h.stub.count("progress")).toBe(0);

    h.stub.statusesAnswer = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, "RECOVERY_REQUIRED")) });
    expect((await pacingOf(h).verdict(user, actor, new AbortController().signal)).reason_code).toBe("PACING_RUN_ACTIVE");
  });

  it("a legacy recorded status, a run the poll did not answer, or a refused poll falls back to the per-run progress read", async () => {
    for (const answer of [
      (runIds: readonly string[]) => ({ kind: "OK" as const, status: 200, body: runIds.map((runId) => libraryRow(runId, "COMPLETED", { status_basis: "LEGACY_RECORDED_STATUS" })) }),
      () => ({ kind: "OK" as const, status: 200, body: [] as RunLibraryStatusFact[] }),
      () => ({ kind: "REFUSED" as const, status: 503, code: "RESEARCH_RUN_LIBRARY_UNAVAILABLE", message: null, details: null }),
    ]) {
      const h = harness();
      await approved(h);
      h.stub.calls.length = 0;
      h.stub.statusesAnswer = answer;
      const verdict = await pacingOf(h).verdict(user, actor, new AbortController().signal);
      expect(h.stub.count("progress")).toBe(1);
      // The progress stub says RUNNING: the legacy COMPLETED never released the slot.
      expect(verdict).toMatchObject({ decision: "DEFER", reason_code: "PACING_RUN_ACTIVE" });
    }
  });
});

// ------------------------------------------------------------------ BR-89 / BR-81 readout

const NODE = (nodeKey: string, runId: string | null, linkKind: "NEW" | "REUSE" | null) => ({ node_key: nodeKey, run_id: runId, link_kind: linkKind });

function readoutOf(over: { nodes?: ReturnType<typeof NODE>[]; runIds?: string[]; evidenceBasis?: string; sourceKind?: "REAL" | "FIXTURE" | null } = {}): AiNativeReadout {
  const nodes = over.nodes ?? [NODE("probe", RUN, "NEW")];
  const runIds = over.runIds ?? nodes.filter((node) => node.run_id !== null).map((node) => node.run_id as string);
  return {
    schema_version: "ai_native.readout.v1",
    source_kind: over.sourceKind === undefined ? "REAL" : over.sourceKind,
    scope: { experiment_id: "exp_aaaaaaaaaaaaaaaaaaaa", node_id: null, run_ids: runIds, lane: runIds.length > 0 ? "HISTORICAL" : null }, // A3-C: the contract requires the lane
    ran: { nodes },
    diagnosis: [
      { check: "EXECUTION", status: "NOT_EVALUATED", basis: ["NODES_ADMITTED", "NATIVE_STATUS_NOT_READ"], refs: nodes.map((node) => node.node_key) },
      { check: "EVIDENCE", status: over.evidenceBasis === "EVIDENCE_PENDING" ? "ISSUE" : "NOT_EVALUATED", basis: [over.evidenceBasis ?? "EVIDENCE_NOT_READ"], refs: runIds },
      { check: "REUSE", status: "NOT_APPLICABLE", basis: [], refs: [] },
    ],
    etag: "\"stored\"",
    as_of_utc_ms: 1,
  } as unknown as AiNativeReadout;
}
const factsOf = (statuses: Record<string, string>, evidence: Record<string, { state: string; readiness: string }> = {}) =>
  ({ statuses: new Map(Object.entries(statuses)), evidence: new Map(Object.entries(evidence)) });
const rowOf = (readout: AiNativeReadout, check: string) => readout.diagnosis.find((row) => row.check === check)!;

describe("S12-P2B · BR-89 / BR-81: the readout reads the run authority after the unit", () => {
  it("EXECUTION: a failed / cancelled / recovery run is ISSUE (even beside an unreadable run), all COMPLETED is OK, running stays NOT_EVALUATED", () => {
    const two = [NODE("probe", RUN, "NEW"), NODE("grid.a", RUN_B, "NEW")];
    for (const [status, issue] of [["FAILED", "NATIVE_RUN_FAILED"], ["CANCELLED", "NATIVE_RUN_CANCELLED"], ["RECOVERY_REQUIRED", "NATIVE_RUN_RECOVERY_REQUIRED"]]) {
      expect(rowOf(withNativeRunFacts(readoutOf({ nodes: two }), factsOf({ [RUN]: status! })), "EXECUTION"))
        .toEqual({ check: "EXECUTION", status: "ISSUE", basis: [issue, "RUN_LIBRARY_STATUS"], refs: ["probe"] });
    }
    expect(rowOf(withNativeRunFacts(readoutOf({ nodes: two }), factsOf({ [RUN]: "COMPLETED", [RUN_B]: "COMPLETED" })), "EXECUTION"))
      .toEqual({ check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS"], refs: ["probe", "grid.a"] });
    expect(rowOf(withNativeRunFacts(readoutOf({ nodes: two }), factsOf({ [RUN]: "COMPLETED", [RUN_B]: "RUNNING" })), "EXECUTION"))
      .toMatchObject({ status: "NOT_EVALUATED", basis: ["NATIVE_RUNS_IN_PROGRESS", "RUN_LIBRARY_STATUS"] });
    // One run unreadable and no known failure: the stored row stays (never OK from a partial read).
    const partial = readoutOf({ nodes: two });
    expect(rowOf(withNativeRunFacts(partial, factsOf({ [RUN]: "COMPLETED" })), "EXECUTION")).toEqual(rowOf(partial, "EXECUTION"));
    // A reused run is not execution of this plan: not read.
    const reused = readoutOf({ nodes: [NODE("probe", RUN, "REUSE")] });
    expect(rowOf(withNativeRunFacts(reused, factsOf({ [RUN]: "FAILED" })), "EXECUTION")).toEqual(rowOf(reused, "EXECUTION"));
  });

  it("EVIDENCE: ready at the authority adds a basis only (the status never moves); anything short of every run AVAILABLE + COMPLETE leaves the row", () => {
    for (const basis of ["EVIDENCE_NOT_READ", "EVIDENCE_PENDING"]) {
      const stored = readoutOf({ evidenceBasis: basis });
      const ready = rowOf(withNativeRunFacts(stored, factsOf({}, { [RUN]: { state: "AVAILABLE", readiness: "COMPLETE" } })), "EVIDENCE");
      expect(ready).toEqual({ ...rowOf(stored, "EVIDENCE"), basis: [basis, "EVIDENCE_READY_AT_AUTHORITY"] });
      expect(rowOf(withNativeRunFacts(stored, factsOf({}, { [RUN]: { state: "AVAILABLE", readiness: "PARTIAL" } })), "EVIDENCE")).toEqual(rowOf(stored, "EVIDENCE"));
      expect(rowOf(withNativeRunFacts(stored, factsOf({})), "EVIDENCE")).toEqual(rowOf(stored, "EVIDENCE"));
    }
  });

  function readoutService(stored: AiNativeReadout, admission: StubAdmission | null) {
    const store = { withActor: async (_actor: unknown, _mode: unknown, fn: (unit: unknown) => unknown) => fn({}) };
    const service = new AiNativeReadoutService(store as never, new ManualClock(),
      { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3, AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 1_000 } as never, admission);
    vi.spyOn(service, "readIn").mockResolvedValue(stored);
    return service;
  }

  it("the read route refines after the unit through one ids poll + one Hub read per run, scope-only; the ETag follows the facts", async () => {
    const stub = new StubAdmission();
    stub.statusesAnswer = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, "FAILED")) });
    const failed = await readoutService(readoutOf(), stub).read({ actorUserId: USER }, WS, "ses_aaaaaaaaaaaaaaaaaaaa");
    expect(rowOf(failed.body, "EXECUTION")).toMatchObject({ status: "ISSUE", basis: ["NATIVE_RUN_FAILED", "RUN_LIBRARY_STATUS"] });
    expect(stub.calls.map((call) => call.method).sort()).toEqual(["evidenceAvailability", "runStatuses"]);
    expect(stub.calls.every((call) => call.user === undefined)).toBe(true);
    expect(stub.calls.find((call) => call.method === "runStatuses")).toMatchObject({ scope: { workspaceId: WS, actorUserId: USER }, args: [RUN] });

    stub.statusesAnswer = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, "COMPLETED")) });
    const completed = await readoutService(readoutOf(), stub).read({ actorUserId: USER }, WS, "ses_aaaaaaaaaaaaaaaaaaaa");
    expect(rowOf(completed.body, "EXECUTION").status).toBe("OK");
    expect(completed.etag).not.toBe(failed.etag);
    const again = await readoutService(readoutOf(), stub).read({ actorUserId: USER }, WS, "ses_aaaaaaaaaaaaaaaaaaaa");
    expect(again.etag).toBe(completed.etag);
  });

  it("no port, no run, or a FIXTURE readout on a REAL deployment: the stored readout and its ETag, nothing read", async () => {
    const stored = readoutOf();
    const none = await readoutService(stored, null).read({ actorUserId: USER }, WS, "ses_aaaaaaaaaaaaaaaaaaaa");
    expect(none).toEqual({ body: stored, etag: stored.etag });
    const stub = new StubAdmission();
    const fixture = readoutOf({ sourceKind: "FIXTURE" });
    expect((await readoutService(fixture, stub).read({ actorUserId: USER }, WS, "ses_aaaaaaaaaaaaaaaaaaaa")).body).toBe(fixture);
    const empty = readoutOf({ nodes: [NODE("probe", null, null)], runIds: [] });
    expect((await readoutService(empty, stub).read({ actorUserId: USER }, WS, "ses_aaaaaaaaaaaaaaaaaaaa")).body).toBe(empty);
    expect(stub.calls).toEqual([]);
  });
});

// ------------------------------------------------------------------ BR-72 reuse

describe("S12-P2B · BR-72: an exact reuse confirmed by Run Library status + Hub core, scope-only (DX-P2B-07)", () => {
  const DIGEST = `sha256:${"d".repeat(64)}`;
  const item = (runId: string) => ({ node_key: "probe", run_id: runId, requested_spec_digest: DIGEST, alpha_version_id: ALPHA.alpha_version_id });
  function compileWith(stub: StubAdmission) {
    return new AiNativeExperimentCompileService({} as never, {} as never, {} as never, {} as never, { FEATURE_AI_NATIVE_FIXTURE_RUNS: "false" } as never,
      null, null, stub, null);
  }

  it("VERIFIED only when the spec is exact, the run COMPLETED, and the Hub publishes the same digest COMPLETE + AVAILABLE; the snapshot says NOT_RE_RESOLVED", async () => {
    const stub = new StubAdmission();
    stub.digest = DIGEST;
    stub.statusesAnswer = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, runId === RUN_C ? "RUNNING" : "COMPLETED")) });
    stub.hubAnswer = (runId) => ({ kind: "OK", status: 200, body: stub.hubBody(runId, runId === RUN_B ? { requested_spec_digest: "e".repeat(64) }
      : runId === RUN_D ? { readiness: "PARTIAL" } : {}) });
    stub.specAnswer = (runId) => runId === RUN_E
      ? { kind: "REFUSED", status: 404, code: "RESEARCH_RUN_NOT_FOUND", message: null, details: null }
      : { kind: "OK", status: 200, body: stub.specBody({ run_id: runId }) };
    const out = await compileWith(stub).verifyReuse(user, actor, [item(RUN), item(RUN_B), item(RUN_C), item(RUN_D), item(RUN_E)]);
    expect(out.map((row) => [row.run_id, row.outcome])).toEqual([[RUN, "VERIFIED"], [RUN_B, "NOT_EXACT"], [RUN_C, "NOT_COMPLETED"], [RUN_D, "NOT_COMPLETED"], [RUN_E, "NOT_READABLE"]]);
    expect(out[0]!.native).toMatchObject({ status: "COMPLETED", readiness: "COMPLETE", authority: {
      basis: "RUN_LIBRARY_STATUS_AND_HUB_CORE", hub_requested_spec_digest: "d".repeat(64), hub_revision: "hubrev_1", engine_version: "1.1.1",
      dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64), snapshot: "NOT_RE_RESOLVED" } });
    expect(x.AiNativeReuseVerificationSchema.shape.native.safeParse(out[0]!.native).success).toBe(true);
    expect(stub.count("runStatuses")).toBe(1);
    expect(stub.count("progress")).toBe(0);
    expect(stub.calls.every((call) => call.user === undefined)).toBe(true);
  });

  it("an unanswered status poll or Hub read is NOT_READABLE, never VERIFIED; without the reads bound the S6 progress path stays", async () => {
    const stub = new StubAdmission();
    stub.digest = DIGEST;
    stub.statusesAnswer = () => ({ kind: "FAILED", reason_code: "TIMEOUT" } as never);
    expect((await compileWith(stub).verifyReuse(user, actor, [item(RUN)]))[0]!.outcome).toBe("NOT_READABLE");
    stub.statusesAnswer = (runIds) => ({ kind: "OK", status: 200, body: runIds.map((runId) => libraryRow(runId, "COMPLETED")) });
    stub.hubAnswer = () => ({ kind: "REFUSED", status: 503, code: "RESEARCH_EVIDENCE_UNAVAILABLE", message: null, details: null });
    expect((await compileWith(stub).verifyReuse(user, actor, [item(RUN)]))[0]!.outcome).toBe("NOT_READABLE");

    const legacy = new StubAdmission() as Partial<StubAdmission>;
    legacy.digest = DIGEST;
    delete (legacy as { runStatuses?: unknown }).runStatuses;
    const bare = Object.assign(Object.create(null), { requestedSpec: legacy.requestedSpec!.bind(legacy), progress: legacy.progress!.bind(legacy) });
    const out = await new AiNativeExperimentCompileService({} as never, {} as never, {} as never, {} as never, { FEATURE_AI_NATIVE_FIXTURE_RUNS: "false" } as never,
      null, null, bare, null).verifyReuse(user, actor, [item(RUN)]);
    expect(out[0]!.native.authority).toBeUndefined();
    expect(legacy.calls!.some((call) => call.method === "progress")).toBe(true);
  });
});

// ------------------------------------------------------------------ BR-64 / BR-65 setup producer

describe("S12-P2B · BR-64 / BR-65: compile calls the Research route's own setup handler (DX-P2B-03)", () => {
  const context = { alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
  const atlas = { selected_release_kind: "CURRENT", atlas: { current_release: { config_digest: "f".repeat(64) } }, portal_admission: {} };

  it("the producer hands the route handler the request's user, the bound workspace and a header-only reply; nothing else of a request", async () => {
    const seen: Array<{ request: Record<string, unknown>; query: Record<string, unknown> }> = [];
    const handler = { options: vi.fn(async (request: unknown, query: unknown, reply: { header: (k: string, v: string) => unknown }) => {
      seen.push({ request: request as Record<string, unknown>, query: query as Record<string, unknown> });
      reply.header("cache-control", "private, no-store");
      return { schema_version: "research.run-setup-options.v1", profiles: [] };
    }) };
    const producer = ResearchRouteRunSetupProducer.forHandler(handler as never);
    const answer = await producer.setupOptions(user, { workspaceId: WS, actorUserId: USER }, context);
    expect(answer).toEqual({ schema_version: "research.run-setup-options.v1", profiles: [] });
    expect(seen[0]!.request.portalUser).toBe(user);
    expect(seen[0]!.request.portalWorkspaceId).toBe(WS);
    expect(Object.keys(seen[0]!.request).sort()).toEqual(["headers", "portalUser", "portalWorkspaceId"]);
    expect(seen[0]!.query).toEqual({ ...context, workspace_id: WS });
    expect(producer).not.toHaveProperty("user");
  });

  it("compile uses the producer's answer (no mirror, no catalog read) and keeps a refusal's native code", async () => {
    const catalog = vi.fn(async () => { throw new Error("the mirror's catalog read must not run"); });
    const setup = { schema_version: "research.run-setup-options.v1", profiles: [p17()] };
    const producer = { setupOptions: vi.fn(async () => setup) };
    const service = new AiNativeExperimentCompileService({} as never, { atlas: async () => atlas } as never, { catalog } as never, {} as never,
      { FEATURE_AI_NATIVE_FIXTURE_RUNS: "false" } as never, null, null, null, producer as never);
    const out = await service.setupOptions(user, { workspaceId: WS, actorUserId: USER }, {} as never, context);
    expect(out).toEqual({ setup, configDigest: "f".repeat(64) });
    expect(producer.setupOptions).toHaveBeenCalledWith(user, { workspaceId: WS, actorUserId: USER }, context);
    expect(catalog).not.toHaveBeenCalled();

    producer.setupOptions.mockRejectedValueOnce(new ResearchPreflightError("RESEARCH_PREFLIGHT_NOT_FOUND", "Workspace or AlphaVersion not found.", 404));
    const refused = await service.setupOptions(user, { workspaceId: WS, actorUserId: USER }, {} as never, context).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(PlanSetupUnavailable);
    expect(refused).toMatchObject({ code: "PLAN_SETUP_UNAVAILABLE", nativeCode: "RESEARCH_PREFLIGHT_NOT_FOUND", nativeStatus: 404 });
  });

  describe("on the booted app", () => {
    let booted: { app: Awaited<ReturnType<typeof createControlApiApp>>; pool: Pool };
    beforeAll(async () => {
      const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true" } as Record<string, string>);
      const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
      booted = { app: await createControlApiApp(cfg, pool), pool };
    }, 180_000);
    afterAll(async () => {
      await booted?.app.close();
      await booted?.pool.end();
    });

    it("binds the producer to the mounted ResearchRunSetupController and the REAL admission to the Run Library service", () => {
      const producer = booted.app.get(AI_NATIVE_RUN_SETUP_PRODUCER, { strict: false });
      expect(producer).toBeInstanceOf(ResearchRouteRunSetupProducer);
      const route = (producer as unknown as { route(): unknown }).route();
      expect(route).toBe(booted.app.get(ResearchRunSetupController, { strict: false }));
      const admission = booted.app.get(RealRunAdmission, { strict: false }) as unknown as { library: unknown };
      expect(admission.library).toBe(booted.app.get(ResearchRunLibraryService, { strict: false }));
    });
  });
});

// ------------------------------------------------------------------ RealRunAdmission reads

describe("S12-P2B · RealRunAdmission: the Run Library and Hub reads, verbatim and scope-only", () => {
  const scope = { workspaceId: WS, actorUserId: USER };
  const page = (items: unknown[]) => ({ items }) as never;
  const item = (runId: string, status: string, kind = "DURABLE_LIFECYCLE") => ({ run_id: runId, status, status_basis: { kind }, created_at_utc_ms: 5,
    binding: { alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id } });
  const admissionWith = (library: unknown, hub: unknown = { hub: async () => { throw new Error("unused"); } }) =>
    new RealRunAdmission({} as never, {} as never, {} as never, {} as never, hub as never, library as never);

  it("ids poll and alpha page parse exactly as the route does; a missing library is ABSENT, over 50 ids is ABSENT", async () => {
    const list = vi.fn(async (_scope: unknown, _query: unknown) => page([item(RUN, "COMPLETED"), item(RUN_B, "COMPLETED", "LEGACY_RECORDED_STATUS")]));
    const admission = admissionWith({ list });
    const statuses = await admission.runStatuses(scope, [RUN_B, RUN, RUN]);
    expect(statuses).toEqual({ kind: "OK", status: 200, body: [
      { run_id: RUN, status: "COMPLETED", status_basis: "DURABLE_LIFECYCLE", alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, created_at_utc_ms: 5 },
      { run_id: RUN_B, status: "COMPLETED", status_basis: "LEGACY_RECORDED_STATUS", alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, created_at_utc_ms: 5 },
    ] });
    expect(list.mock.calls[0]![0]).toBe(scope);
    expect(list.mock.calls[0]![1]).toMatchObject({ ids: [RUN, RUN_B].sort(), limit: 50 });
    await admission.runsOfAlpha(scope, ALPHA.alpha_id, 50);
    expect(list.mock.calls[1]![1]).toMatchObject({ alpha: [ALPHA.alpha_id], ids: [], limit: 50 });
    expect(await admission.runsOfAlpha(scope, "Not_An_Alpha", 50)).toMatchObject({ kind: "REFUSED", status: 400, code: "RESEARCH_RUN_LIBRARY_INVALID" });
    expect(await admission.runStatuses(scope, Array.from({ length: 51 }, (_, i) => `rrun_${String(i).padStart(32, "0")}`))).toEqual({ kind: "ABSENT", reason_code: "RUN_LIBRARY_IDS_OVER_LIMIT" });
    expect(await admissionWith(null).runStatuses(scope, [RUN])).toEqual({ kind: "ABSENT", reason_code: "RUN_LIBRARY_NOT_BOUND" });
    expect(runLibraryFacts(page([{ ...item(RUN, "QUEUED"), binding: null }]))[0]).toMatchObject({ alpha_id: null, alpha_version_id: null });
  });

  it("hubCore copies the Hub core digests, readiness and availability verbatim; a refusal is mapped, never invented", async () => {
    const hub = vi.fn(async () => ({ run_id: RUN, revision: "r1", readiness: "COMPLETE", availability: { state: "AVAILABLE" }, core: {
      requested_spec_digest: "1".repeat(64), effective_spec_digest: "2".repeat(64), dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64),
      source_transform_digest: null, engine_version: "1.1.1", source_adapter_id: "imported-signal-notional" } }));
    const answer = await admissionWith(null, { hub }).hubCore(scope, RUN);
    expect(answer).toEqual({ kind: "OK", status: 200, body: { run_id: RUN, revision: "r1", readiness: "COMPLETE", availability_state: "AVAILABLE",
      requested_spec_digest: "1".repeat(64), effective_spec_digest: "2".repeat(64), dataset_binding_digest: "3".repeat(64), manifest_digest: "5".repeat(64),
      source_transform_digest: null, engine_version: "1.1.1", source_adapter_id: "imported-signal-notional" } });
    expect(hub).toHaveBeenCalledWith(scope, RUN);
    const failing = await admissionWith(null, { hub: async () => { throw new Error("boom"); } }).hubCore(scope, RUN);
    expect(failing.kind).not.toBe("OK");
  });
});

// ------------------------------------------------------------------ DATASET input (QE-T014 / BR-39)

describe("S12-P2B · DATASET analysis input stays a typed refusal; venue klines never substitute (QE-T014, BR-39)", () => {
  it("a DATASET binding reads no bar, names DATASET_BARS_NOT_READABLE_IN_CONTROL_API, and never calls the venue candles port", async () => {
    const candles = vi.fn(async () => { throw new Error("venue klines must never stand in for dataset bars"); });
    const market = new AiNativeMarketContextService({} as never, new ManualClock(), { FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" } as never, { candles } as never, null);
    const binding = { binding_ref: "mkb_aaaaaaaaaaaaaaaaaaaa", source_kind: "DATASET", symbol: "BTCUSDT", timeframe: "1h", interval_ms: 3_600_000,
      range: { start_inclusive_utc_ms: 1_780_000_000_000 - (1_780_000_000_000 % 3_600_000), end_exclusive_utc_ms: 1_780_000_000_000 - (1_780_000_000_000 % 3_600_000) + 48 * 3_600_000 } } as never;
    const page = await market.pageOf(binding, undefined, 24);
    expect(page).toMatchObject({ source_kind: "DATASET", bars: [], coverage: "PARTIAL", reason_code: "DATASET_BARS_NOT_READABLE_IN_CONTROL_API", next_cursor: null, gaps: [] });
    expect(candles).not.toHaveBeenCalled();
  });
});
