/**
 * S6-B1 · batch contract, batch compiler, comparisons, exact reuse, steer,
 * remaining plan, approve widening, detail / axis / selection and agent tools
 * without a database (DX-166…DX-171, DX-175…DX-177, DX-181…DX-187; B1 cases).
 *
 * Proves: the nine batch samples validate against zod and the OpenAPI
 * document; a batch compiles READY (6 nodes: 2 REUSE VERIFIED, 4 EXECUTE) or
 * INCOMPLETE (unregistered source, refusal verbatim per source, schema issue
 * paths per node, > node bound 422); the manifest digest is stable under
 * labels and key order and new under pins / window / reuse / order /
 * disposition change (UXB-T033, T034); comparisons separate the declared pin
 * from a confound and an absent baseline (T035, T036); reuse is VERIFIED only
 * on the exact digest + COMPLETED, NOT_EXACT / NOT_COMPLETED / NOT_READABLE
 * otherwise, and the approve re-check answers 409 REUSE_UNAVAILABLE with no
 * fresh node (T037, T038); counts sum to planned (T039, C05 6·2·1·3·0);
 * approve refuses a node set mismatch and an exhausted run budget with
 * nothing persisted, mints one command for the first EXECUTE node only,
 * keeps it READY on a pacing DEFER and sends nothing, and dedupes a double
 * click (T041); steer CHEAPEST_ONLY / FIRST / explicit, agent steer DRAFT and
 * steer of an INCOMPLETE head 409; the remaining plan carries a sent command
 * (same key, never a new command), re-plans gate-settled nodes as EXECUTE and
 * keeps a native refusal CARRIED (T049); the snapshot selection is explicit,
 * falls back and never discloses; task states; flags off → 404 while batch
 * history stays readable; cards carry no metric or link; the gateway refuses
 * every never-tool id.
 *
 * `S6_WRITE_SAMPLES=1` regenerates the samples from the service itself.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";

import { createControlApiApp } from "../src/app";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { deriveBatchNodes, windowSpanMs } from "../src/ai-native/experiments/batch-compiler";
import { countsOfNodes, experimentTaskState } from "../src/ai-native/experiments/batch.logic";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeExperimentAxis, batchAffordances, cancelAffordance, withTerminalRun } from "../src/ai-native/experiments/experiments.axis";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { experimentsErrorDetails } from "../src/ai-native/experiments/experiments.errors";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import type { AiNativeDispatcher, AiNativeDispatchPacing, AiNativePacingVerdict } from "../src/ai-native/experiments/experiments.ports";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES } from "../src/ai-native/experiments/experiments.tools";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, modelMayInvoke } from "../src/ai-native/gateway/policy";
import { aiNativeToolRegistry } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { newAiNativeId } from "../src/ai-native/ids";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const SAMPLES = resolve(contractsRoot, "ai-native/experiments/samples");

const WS = "ws_batch_a";
const USER = "usr_batch_a";
const PEER = "usr_batch_peer";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA = { alpha_id: "a_batch_imported", alpha_version_id: "av_batch_imported_1_0_0" };
const SOURCE_HEX = "c".repeat(64);
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
const RUN_ADMITTED = `rrun_${"a".repeat(32)}`;
/** A session id of the AI Native grammar (`ses_` + 20 base32 characters) named after a tag. */
const sid = (tag: string) => `ses_${`${tag}${"a".repeat(20)}`.slice(0, 20)}`;
let keySeq = 0;
const key = () => `batch-key-${String(++keySeq).padStart(6, "0")}`;

const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000,
} as ExperimentsConfig;

class StepClock extends AiNativeClock {
  constructor(public t = 1_790_900_000_000) {
    super();
  }
  override now(): number {
    this.t += 7;
    return this.t;
  }
}

const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const W1 = { window_key: "w1", windows: { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") } };
const W2 = { window_key: "w2", windows: { is: interval("2026-04-01T00:00:00Z", "2026-04-15T00:00:00Z"), oos: interval("2026-04-15T00:00:00Z", "2026-04-29T00:00:00Z"),
  holdout: interval("2026-04-29T00:00:00Z", "2026-05-03T00:00:00Z") } };
const W3 = { window_key: "w3", windows: { is: interval("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"), oos: interval("2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"),
  holdout: interval("2026-03-01T00:00:00Z", "2026-03-08T00:00:00Z") } };
const data = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${SOURCE_HEX}` };
const batchSpec = (over: Partial<x.AiNativeBatchSpecInput> = {}): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH",
  data,
  random_seed: 7,
  configs: [
    { config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" },
    { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" },
  ],
  window_sets: [W1, W2, W3],
  baseline_config_key: "a",
  reuse: [{ node_key: "a.w2", run_id: RUN_A_W2 }, { node_key: "a.w3", run_id: RUN_A_W3 }],
  dispatch_order: null,
  derive_from: null,
  ...over,
});

const parameterSpace = { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"];
const p17 = (refusals: { reason_code: string; field_path: string[] }[] = []) => ({
  profile_id: "p17.imported-signal-notional.v1", state: refusals.length ? "DISABLED" : "ENABLED", reason_code: refusals[0]?.reason_code ?? null, refusals,
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const facts = (over: Partial<CompileFacts> = {}): CompileFacts => ({
  source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never, parameterSpace, configDigest: "a".repeat(64), baseline: null, ...over,
});

/** Setup facts by source (S5 builder), reuse outcomes by run id (DX-170, native fields verbatim). */
class FakeCompiler {
  next: (probe: x.AiNativeProbeSpec) => CompileFacts = () => facts();
  reuse: Record<string, x.AiNativeReuseVerification["outcome"]> = {};
  factCalls = 0;
  reuseCalls: Array<{ user: PortalUser; items: unknown[] }> = [];
  async facts(_user: PortalUser, _actor: unknown, probe: x.AiNativeProbeSpec) {
    this.factCalls += 1;
    return this.next(probe);
  }
  async verifyReuse(portalUser: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    this.reuseCalls.push({ user: portalUser, items });
    return items.map((item) => {
      const outcome = this.reuse[item.run_id] ?? "VERIFIED";
      const exact = outcome !== "NOT_EXACT";
      return { ...item, outcome, native: {
        requested_spec_digest: outcome === "NOT_READABLE" ? null : exact ? item.requested_spec_digest : "9".repeat(64),
        alpha_version_id: outcome === "NOT_READABLE" ? null : item.alpha_version_id,
        status: outcome === "NOT_READABLE" ? null : outcome === "NOT_COMPLETED" ? "RUNNING" : "COMPLETED",
        readiness: outcome === "VERIFIED" ? "SEALED" : null,
      } };
    });
  }
}

class FakePacing implements AiNativeDispatchPacing {
  next: Omit<AiNativePacingVerdict, "observed_at_utc_ms"> = { decision: "DISPATCH", reason_code: null, active: [], limit: 1, observed_command_ids: [] };
  calls = 0;
  aborted: boolean[] = [];
  async verdict(_user: PortalUser, _actor: unknown, signal: AbortSignal): Promise<AiNativePacingVerdict> {
    this.calls += 1;
    signal.addEventListener("abort", () => this.aborted.push(true));
    return { ...this.next, observed_at_utc_ms: 1_790_900_000_000 };
  }
}

class RecordingDispatcher implements AiNativeDispatcher {
  calls: string[] = [];
  async start(commandId: string) {
    this.calls.push(commandId);
    return { outcome: "SETTLED" as const, reason_code: null };
  }
}

function harness(options: { config?: Partial<ExperimentsConfig> } = {}) {
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER);
  store.addMember(WS, PEER);
  const clock = new StepClock();
  const compiler = new FakeCompiler();
  const pacing = new FakePacing();
  const dispatcher = new RecordingDispatcher();
  const config = { ...baseConfig, ...options.config } as ExperimentsConfig;
  const service = new AiNativeExperimentsService(store, clock, config, compiler as never, null, null, dispatcher, pacing);
  return { store, clock, compiler, pacing, dispatcher, config, service };
}
type Harness = ReturnType<typeof harness>;

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;
const executeIds = (plan: x.AiNativePlanRevision) => plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id);
const approveBody = (plan: x.AiNativePlanRevision, over: Record<string, unknown> = {}) => ({
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: executeIds(plan), consent, idempotency_key: key(), ...over,
}) as x.AiNativeApprovalCreateRequest;

async function experiment(h: Harness, sessionId?: string) {
  if (sessionId) h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
  const { result } = await h.service.create(user, actor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key(),
    ...(sessionId ? { session_id: sessionId } : {}) });
  return result.experiment;
}

async function readyBatch(h: Harness, sessionId?: string, over: Partial<x.AiNativeBatchSpecInput> = {}) {
  const xpt = await experiment(h, sessionId);
  const { plan } = await h.service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(over), idempotency_key: key() });
  return { xpt, plan };
}

const nodeOf = (plan: x.AiNativePlanRevision, nodeKey: string) => plan.nodes.find((node) => node.node_key === nodeKey)!;

/** Writes the stored facts of a dispatch the run authority admitted (attempt sent, OUTCOME_UNKNOWN, then a RUN_ID_VERIFY FOUND reconcile → ADMITTED). */
async function admitAfterReconcile(h: Harness, commandId: string) {
  await h.store.withActor(actor, "write", async (tx) => {
    const now = h.clock.now();
    const attemptId = newAiNativeId("dsa");
    await tx.insertAttempt({ attempt_id: attemptId, command_id: commandId, workspace_id: WS, ordinal: 1, kind: "SUBMIT", fencing_token: 1,
      preflight_token: "rpft_sample_batch_0001", sent_at_utc_ms: now, actor_user_id: USER, created_at_utc_ms: now });
    await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 2, state: "DISPATCHING", reason_code: null, run_id: null, link_verified: false,
      retry_after_seconds: null, fencing_token: 1, attempt_id: attemptId, actor_user_id: USER, at_utc_ms: now });
    await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 3, state: "OUTCOME_UNKNOWN", reason_code: "DISPATCH_TIMEOUT", run_id: null, link_verified: false,
      retry_after_seconds: null, fencing_token: 1, attempt_id: attemptId, actor_user_id: USER, at_utc_ms: now + 1 });
    await tx.insertReconcile({ reconcile_id: newAiNativeId("rcl"), command_id: commandId, workspace_id: WS, method: "RUN_ID_VERIFY", answer: "FOUND",
      created_on_reconcile: false, attempt_id: attemptId, run_id: RUN_ADMITTED, reason_code: null, upstream_refs: null, actor_user_id: USER, at_utc_ms: now + 2 });
    await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 4, state: "ADMITTED", reason_code: null, run_id: RUN_ADMITTED, link_verified: true,
      retry_after_seconds: null, fencing_token: 1, attempt_id: attemptId, actor_user_id: USER, at_utc_ms: now + 3 });
  });
}

async function sendDispatching(h: Harness, commandId: string) {
  await h.store.withActor(actor, "write", async (tx) => {
    const now = h.clock.now();
    const attemptId = newAiNativeId("dsa");
    await tx.insertAttempt({ attempt_id: attemptId, command_id: commandId, workspace_id: WS, ordinal: 1, kind: "SUBMIT", fencing_token: 1,
      preflight_token: "rpft_sample_batch_0002", sent_at_utc_ms: now, actor_user_id: USER, created_at_utc_ms: now });
    await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 2, state: "DISPATCHING", reason_code: null, run_id: null, link_verified: false,
      retry_after_seconds: null, fencing_token: 1, attempt_id: attemptId, actor_user_id: USER, at_utc_ms: now });
  });
}

async function settleOwnGate(h: Harness, commandId: string, reason: string) {
  await h.store.withActor(actor, "write", async (tx) => {
    await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 2, state: "FAILED_BEFORE_ADMISSION", reason_code: reason, run_id: null, link_verified: false,
      retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
  });
}

// ---------------------------------------------------------------- samples

const SAMPLE_COMPONENTS: Record<string, [string, z.ZodTypeAny]> = {
  aiNativeExperimentGetV1: ["AiNativeExperimentDetail", x.AiNativeExperimentGetV1ResponseSchema],
  aiNativePlanGetV1: ["AiNativePlanRevision", x.AiNativePlanGetV1ResponseSchema],
  aiNativeRemainingPlanV1: ["AiNativePlanRevision", x.AiNativeRemainingPlanV1ResponseSchema],
  aiNativePlanSteerV1: ["AiNativePlanRevision", x.AiNativePlanSteerV1ResponseSchema],
  aiNativeExperimentApproveV1: ["AiNativeApprovalReceipt", x.AiNativeExperimentApproveV1ResponseSchema],
  aiNativeExperimentControlV1: ["AiNativeControlReceipt", x.AiNativeExperimentControlV1ResponseSchema],
  aiNativeApprovalRevokeV1: ["AiNativeRevokeReceipt", x.AiNativeApprovalRevokeV1ResponseSchema],
};
const BATCH_SAMPLES = ["batch-agent-waiting.json", "batch-paused.json", "batch-ready.json", "batch-recover.json", "batch-remaining.json", "batch-reuse-unavailable.json",
  "batch-revoked.json", "batch-run-budget-exhausted.json", "batch-steer-cheapest-only.json"];

type Sample = { schema_version: "ai_native.experiment-sample.v1"; sample: string; runtime: "REAL" | "FIXTURE"; label: string; responses: Record<string, unknown>;
  error?: { operation: string; status: number; body: unknown } };

function errorBody(error: AiNativeError, requestId: string) {
  const details = experimentsErrorDetails(error);
  return { error: { code: error.code, message: error.message }, request_id: requestId, ...(details ? { details } : {}) };
}

/** Builds every sample from the service (memory store, scripted upstream facts). */
async function buildSamples(): Promise<Sample[]> {
  const out: Sample[] = [];
  const sample = (name: string, label: string, responses: Record<string, unknown>, error?: Sample["error"]): Sample =>
    ({ schema_version: "ai_native.experiment-sample.v1", sample: name, runtime: "REAL", label, responses, ...(error ? { error } : {}) });

  { // batch-ready (C03): 6 nodes, 2 REUSE VERIFIED, 4 EXECUTE; counts 6·2·0·4·0.
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsample"));
    out.push(sample("batch-ready", "Six nodes, one trial each (not one p17 run with six trials): two declared reuses verified by requested-spec digest + COMPLETED, four new runs after one approval.",
      { aiNativePlanGetV1: await h.service.plan(actor, plan.plan_revision_id), aiNativeExperimentGetV1: await h.service.get(actor, xpt.experiment_id) }));
  }
  { // batch-agent-waiting: approved; pacing deferred the first node (READY PACING_RUN_ACTIVE, nothing sent).
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsampleb"));
    h.pacing.next = { decision: "DEFER", reason_code: "PACING_RUN_ACTIVE", limit: 1, observed_command_ids: [newAiNativeId("cmd")],
      active: [{ command_id: newAiNativeId("cmd"), run_id: `rrun_${"b".repeat(32)}`, state: "ADMITTED", native_status: "RUNNING", observed_at_utc_ms: 1_790_900_000_000 }] };
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req_sample_batch_waiting");
    out.push(sample("batch-agent-waiting", "Approved; another AI run of this actor is active, so the first node waits READY (PACING_RUN_ACTIVE) and nothing was sent. Run the rest dispatches one node per request.",
      { aiNativeExperimentApproveV1: receipt, aiNativeExperimentGetV1: await h.service.get(actor, xpt.experiment_id) }));
  }
  { // batch-recover (C05): a.w1 ADMITTED after reconcile, approval EXPIRED, 3 not started; counts 6·2·1·3·0.
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsamplec"));
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req_sample_batch_recover");
    await admitAfterReconcile(h, receipt.command.command_id);
    h.clock.t += 1_900_000;
    out.push(sample("batch-recover", "C05: the grant expired after node a.w1 was admitted (reconciled by run id). Three nodes never started: they read PLANNED with REMAINING_SCOPE_APPROVAL_EXPIRED; review the remaining plan and approve it again.",
      { aiNativeExperimentGetV1: await h.service.get(actor, xpt.experiment_id) }));
    // batch-remaining: the remaining plan carries a.w1 (same command key) and re-plans the three never-started nodes.
    const remaining = await h.service.remainingPlan(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key() });
    out.push(sample("batch-remaining", "Remaining plan: a.w1 is CARRIED with its command key (never re-executed); three never-started nodes run again under a new approval; the reuses are copied with their receipts.",
      { aiNativeRemainingPlanV1: remaining.plan }));
  }
  { // batch-steer-cheapest-only.
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsampled"));
    const steered = await h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() });
    out.push(sample("batch-steer-cheapest-only", "Cheapest check only: the node with the smallest total window span stays EXECUTE, the other never-started nodes are SKIPPED (STEER_DEFERRED). A new revision, a new digest, a new approval.",
      { aiNativePlanSteerV1: steered.plan }));
  }
  { // batch-paused: control receipt with the in-flight command a pause cannot stop.
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsamplee"));
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req_sample_batch_paused");
    await sendDispatching(h, receipt.command.command_id);
    const at = h.clock.now();
    const control = { control_id: newAiNativeId("ctl"), experiment_id: xpt.experiment_id, seq: 1, control: "PAUSE_DISPATCH" as const, reason: "check the first node first",
      actor_user_id: USER, at_utc_ms: at };
    await h.store.withActor(actor, "write", (tx) => tx.insertControl({ ...control, workspace_id: WS }));
    const detail = await h.service.get(actor, xpt.experiment_id);
    const inFlight = detail.commands.filter((row) => row.state === "DISPATCHING");
    out.push(sample("batch-paused", "Pause new dispatch: the command already sent stays in flight (a pause never cancels a run; maybe one run is admitted after the boundary). Resume re-checks; it never dispatches or approves.",
      { aiNativeExperimentControlV1: { schema_version: "ai_native.experiment_control.v1", control, applied: true, effective: "PAUSED", in_flight: inFlight, checks: null, replayed: false },
        aiNativeExperimentGetV1: detail }));
  }
  { // batch-revoked: the never-sent READY command settled FAILED_BEFORE_ADMISSION APPROVAL_REVOKED (refunded).
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsamplef"));
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req_sample_batch_revoked");
    const at = h.clock.now();
    const revocation = { revocation_id: newAiNativeId("rvk"), approval_id: receipt.approval.approval_id, actor_user_id: USER, reason: "wrong window set", at_utc_ms: at };
    await h.store.withActor(actor, "write", (tx) => tx.insertRevocation({ ...revocation, workspace_id: WS }));
    await settleOwnGate(h, receipt.command.command_id, "APPROVAL_REVOKED");
    const detail = await h.service.get(actor, xpt.experiment_id);
    out.push(sample("batch-revoked", "Revoked: the approval reads REVOKED; the never-sent command settled FAILED_BEFORE_ADMISSION APPROVAL_REVOKED (refunded); remaining nodes read PLANNED REMAINING_SCOPE_APPROVAL_REVOKED. Revoke is not cancel.",
      { aiNativeApprovalRevokeV1: { schema_version: "ai_native.approval_revoke.v1", approval: detail.approvals[0], revocation, settled_command_ids: [receipt.command.command_id], replayed: false },
        aiNativeExperimentGetV1: detail }));
  }
  { // batch-reuse-unavailable: the approve re-check failed; nothing approved, no fresh run replaces the reuse.
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchsampleg"));
    h.compiler.reuse[RUN_A_W3] = "NOT_COMPLETED";
    const error = await rejection(h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req_sample_batch_reuse"));
    out.push(sample("batch-reuse-unavailable", "409 REUSE_UNAVAILABLE: a declared reuse is no longer an exact completed run when re-checked before approve; nothing was approved and no fresh run replaces it (stop policy PAUSE_FOR_REVIEW).",
      {}, { operation: "aiNativeExperimentApproveV1", status: error.status, body: errorBody(error, "req_sample_batch_reuse") }));
  }
  { // batch-run-budget-exhausted: no partial approval, no fallback.
    const h = harness({ config: { AI_NATIVE_BATCH_RUN_BUDGET: 3 } });
    const { xpt, plan } = await readyBatch(h, sid("batchsampleh"));
    const error = await rejection(h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req_sample_batch_budget"));
    out.push(sample("batch-run-budget-exhausted", "409 RUN_BUDGET_EXHAUSTED: four new runs do not fit the session run budget (reserved + charged + new > limit); nothing was approved, no partial approval, no fallback to reuse or another profile.",
      {}, { operation: "aiNativeExperimentApproveV1", status: error.status, body: errorBody(error, "req_sample_batch_budget") }));
  }
  return out;
}

describe("S6-B1 · samples (zod + OpenAPI)", () => {
  it("publishes the nine batch samples, each valid against zod and the OpenAPI document", async () => {
    if (process.env.S6_WRITE_SAMPLES === "1") {
      for (const item of await buildSamples()) writeFileSync(resolve(SAMPLES, `${item.sample}.json`), `${JSON.stringify(item, null, 2)}\n`);
    }
    const files = readdirSync(SAMPLES).filter((file) => file.startsWith("batch-") && file.endsWith(".json")).sort();
    expect(files).toEqual(BATCH_SAMPLES);
    for (const file of files) {
      const item = JSON.parse(readFileSync(resolve(SAMPLES, file), "utf8")) as Sample;
      expect(item.schema_version, file).toBe("ai_native.experiment-sample.v1");
      for (const [op, body] of Object.entries(item.responses)) {
        const [name, schema] = SAMPLE_COMPONENTS[op]!;
        const parsed = schema.safeParse(body);
        expect(parsed.success, `${file} ${op}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
        openApiValidator(DOCUMENT, name).assert(body);
      }
      if (item.error) {
        expect(x.AiNativeExperimentsErrorSchema.safeParse(item.error.body).success, file).toBe(true);
        openApiValidator(DOCUMENT, "AiNativeExperimentsError").assert(item.error.body);
      }
      expect(JSON.stringify(item), file).not.toMatch(/https?:|href|sharpe|open_path/i);
    }
    const read = (file: string) => JSON.parse(readFileSync(resolve(SAMPLES, file), "utf8")) as Sample;
    const ready = read("batch-ready.json").responses;
    const plan = ready.aiNativePlanGetV1 as x.AiNativePlanRevision;
    expect(plan.nodes.map((node) => node.disposition)).toEqual(["EXECUTE", "REUSE", "REUSE", "EXECUTE", "EXECUTE", "EXECUTE"]);
    expect(plan.nodes.filter((node) => node.reuse?.verification.outcome === "VERIFIED")).toHaveLength(2);
    const counts = (detail: unknown) => (detail as x.AiNativeExperimentDetail).counts!;
    expect(counts(ready.aiNativeExperimentGetV1)).toMatchObject({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 0, not_started_nodes: 4, skipped_nodes: 0 });
    const waiting = read("batch-agent-waiting.json").responses;
    expect((waiting.aiNativeExperimentApproveV1 as x.AiNativeApprovalReceipt).command).toMatchObject({ state: "READY", reason_code: "PACING_RUN_ACTIVE" });
    expect((waiting.aiNativeExperimentApproveV1 as x.AiNativeApprovalReceipt).batch).toMatchObject({ executable_nodes: 4, dispatched_node_ids: [] });
    const recover = read("batch-recover.json").responses.aiNativeExperimentGetV1 as x.AiNativeExperimentDetail;
    expect(recover).toMatchObject({ task_state: "WAITING_APPROVAL", task_reason_code: "REMAINING_SCOPE_APPROVAL_EXPIRED" });
    expect(recover.approvals[0]!.effective).toBe("EXPIRED");
    expect(recover.counts).toMatchObject({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 1, not_started_nodes: 3, skipped_nodes: 0 });
    const remaining = read("batch-remaining.json").responses.aiNativeRemainingPlanV1 as x.AiNativePlanRevision;
    expect(remaining.nodes.map((node) => node.disposition).sort()).toEqual(["CARRIED", "EXECUTE", "EXECUTE", "EXECUTE", "REUSE", "REUSE"]);
    const steered = read("batch-steer-cheapest-only.json").responses.aiNativePlanSteerV1 as x.AiNativePlanRevision;
    expect(steered.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_key)).toEqual(["a.w1"]);
    expect((read("batch-paused.json").responses.aiNativeExperimentControlV1 as x.AiNativeControlReceipt).in_flight).toHaveLength(1);
    expect((read("batch-reuse-unavailable.json").error!.body as { error: { code: string } }).error.code).toBe("REUSE_UNAVAILABLE");
    expect((read("batch-run-budget-exhausted.json").error!.body as { details: { run_budget: unknown } }).details.run_budget).toEqual({ reserved: 0, charged: 0, limit: 3 });
  });
});

// ---------------------------------------------------------------- compile

describe("S6-B1 · batch compile (DX-166…DX-170)", () => {
  it("compiles READY: six nodes, two verified reuses, four EXECUTE nodes, v2 manifest, per-window comparisons", async () => {
    const h = harness();
    const { plan } = await readyBatch(h);
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    expect(plan.protocol.kind).toBe("FIXED_WINDOW_BATCH");
    expect(plan.nodes.map((node) => node.node_key)).toEqual(["a.w1", "a.w2", "a.w3", "b.w1", "b.w2", "b.w3"]);
    expect(plan.budget).toMatchObject({ new_runs: 4, reused_runs: 2, max_trials: 1 });
    expect(plan.comparability).toBeNull();
    expect(plan.comparability_absence_reason).toBe("BATCH_SEE_COMPARISONS");
    expect(plan.comparisons?.map((row) => [row.window_key, row.candidate_node_key, row.comparability.status])).toEqual([
      ["w1", "b.w1", "COMPARABLE_FOR_QUESTION"], ["w2", "b.w2", "COMPARABLE_FOR_QUESTION"], ["w3", "b.w3", "COMPARABLE_FOR_QUESTION"]]);
    expect(plan.interpretation_limits).toEqual(expect.arrayContaining(["reuse basis · requested spec digest · snapshot not re-resolved"]));
    expect(h.compiler.factCalls).toBe(1);
    expect(h.compiler.reuseCalls[0]!.user).toBe(user);
    expect(h.store.state.verifications.map((row) => [row.node_key, row.outcome, row.checked_on])).toEqual([["a.w2", "VERIFIED", "COMPILE"], ["a.w3", "VERIFIED", "COMPILE"]]);
  });

  it("stays INCOMPLETE for an unregistered source, a refusal per source verbatim, schema issues per node, and refuses > the node bound with 422", async () => {
    const h = harness();
    const xpt = await experiment(h);
    h.compiler.next = () => facts({ source: { kind: "UNREGISTERED_WORKSPACE_REVISION" } });
    const unregistered = await h.service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
    expect(unregistered.plan.compilation_status).toBe("INCOMPLETE");
    expect(unregistered.plan.missing.map((row) => row.field_path.join("."))).toEqual(expect.arrayContaining(["configs.a.source.registration", "configs.b.source.registration"]));
    h.compiler.next = () => facts({ setup: { profiles: [p17([{ reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN", field_path: ["alpha_binding"] }])] } as never });
    const refused = await h.service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: unregistered.plan.plan_revision_id, spec: batchSpec(), idempotency_key: key() });
    expect(refused.plan.refusals).toEqual(expect.arrayContaining([{ reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN", field_path: ["configs", "a", "alpha_binding"] }]));
    h.compiler.next = () => facts();
    const noData = await h.service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: refused.plan.plan_revision_id, spec: batchSpec({ data: null }), idempotency_key: key() });
    expect(noData.plan.compilation_status).toBe("INCOMPLETE");
    expect(noData.plan.missing.some((row) => row.field_path[0] === "data")).toBe(true);
    const small = harness({ config: { AI_NATIVE_BATCH_MAX_NODES: 4 } });
    const other = await experiment(small);
    const tooMany = await rejection(small.service.compile(user, actor, other.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() }));
    expect([tooMany.status, tooMany.code]).toEqual([422, "BATCH_SPEC_INVALID"]);
    expect(experimentsErrorDetails(tooMany)).toEqual({ field_paths: [["configs"], ["window_sets"]] });
    expect(small.store.state.revisions).toHaveLength(0);
  });

  it("keeps the digest under labels and key order; a new digest under pins, window, reuse, order or disposition change (UXB-T033, T034)", async () => {
    const digest = async (over: Partial<x.AiNativeBatchSpecInput>) => {
      const h = harness();
      const { plan } = await readyBatch(h, undefined, over);
      return { plan, nodes: plan.nodes.map((node) => [node.node_key, node.requested_spec_digest, node.disposition]) };
    };
    const base = await digest({});
    const relabelled = await digest({ configs: batchSpec().configs.map((row) => ({ ...row, label: `${row.config_key} renamed` })) });
    expect(relabelled.nodes).toEqual(base.nodes);
    const manifestOf = (plan: x.AiNativePlanRevision) => plan.nodes.map((node) => node.node_manifest_digest);
    expect(manifestOf(relabelled.plan)).toEqual(manifestOf(base.plan));
    const pins = await digest({ configs: [batchSpec().configs[0]!, { ...batchSpec().configs[1]!, pins: { rsi_length: 10 } }] });
    expect(pins.nodes.find((row) => row[0] === "b.w1")![1]).not.toBe(base.nodes.find((row) => row[0] === "b.w1")![1]);
    const window = await digest({ window_sets: [{ ...W1, windows: { ...W1.windows, holdout: interval("2026-06-15T00:00:00Z", "2026-06-18T00:00:00Z") } }, W2, W3] });
    expect(window.nodes.find((row) => row[0] === "a.w1")![1]).not.toBe(base.nodes.find((row) => row[0] === "a.w1")![1]);
    const reuse = await digest({ reuse: [{ node_key: "a.w2", run_id: RUN_A_W2 }] });
    expect(reuse.nodes.find((row) => row[0] === "a.w3")![2]).toBe("EXECUTE");
    const order = await digest({ dispatch_order: ["b.w1", "a.w1"] });
    expect(order.plan.nodes.slice(0, 2).map((node) => node.node_key)).toEqual(["b.w1", "a.w1"]);
    // The v2 execution manifest digest covers dispositions and dispatch order (presentation never enters it).
    const manifests = new Set([base, pins, window, reuse, order].map((item) => item.plan.execution_manifest_digest));
    expect(manifests.size).toBe(5);
  });

  it("separates the declared pin (intended) from an undeclared difference (CONFOUNDED) and an absent baseline node (INSUFFICIENT_BINDING) (T035, T036)", async () => {
    const h = harness();
    const { plan: intended } = await readyBatch(h);
    expect(intended.comparisons![0]!.comparability).toMatchObject({ status: "COMPARABLE_FOR_QUESTION", intended_differences: ["parameter_space_overrides.rsi_length"],
      uncontrolled_differences: [] });
    // Config b on another AlphaVersion whose atlas config digest differs: the source is intended, the client config digest is a confound.
    const h1 = harness();
    const v2 = { ...source, alpha_version_id: "av_batch_imported_2_0_0" };
    h1.compiler.next = (probe) => (probe.source.kind === "REGISTERED_ALPHA_VERSION" && probe.source.alpha_version_id === v2.alpha_version_id
      ? facts({ source: { kind: "REGISTERED", ...ALPHA, alpha_version_id: v2.alpha_version_id, built_in: false }, configDigest: "b".repeat(64) }) : facts());
    const { plan } = await readyBatch(h1, undefined, { reuse: [], configs: [batchSpec().configs[0]!, { ...batchSpec().configs[1]!, source: v2 }] });
    expect(plan.comparisons![0]!.comparability.status).toBe("CONFOUNDED");
    expect(plan.comparisons![0]!.comparability.uncontrolled_differences).toContain("client.config_digest");
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    expect(plan.comparisons![0]!.comparability.intended_differences).toContain("alpha_binding");
    const h2 = harness();
    const xpt = await experiment(h2);
    let call = 0;
    h2.compiler.next = () => (++call === 1 ? facts({ source: { kind: "UNREGISTERED_WORKSPACE_REVISION" } }) : facts());
    const other = { ...source, alpha_version_id: "av_batch_imported_2_0_0" };
    const split = await h2.service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: null, idempotency_key: key(),
      spec: batchSpec({ reuse: [], configs: [batchSpec().configs[0]!, { ...batchSpec().configs[1]!, source: other }] }) });
    expect(split.plan.compilation_status).toBe("INCOMPLETE");
    expect(split.plan.comparisons?.every((row) => row.comparability.status === "INSUFFICIENT_BINDING")).toBe(true);
  });

  it("verifies reuse only on the exact digest and COMPLETED: NOT_EXACT, NOT_COMPLETED, NOT_READABLE keep the plan INCOMPLETE (T037)", async () => {
    for (const outcome of ["NOT_EXACT", "NOT_COMPLETED", "NOT_READABLE"] as const) {
      const h = harness();
      h.compiler.reuse[RUN_A_W2] = outcome;
      const { plan } = await readyBatch(h);
      expect(plan.compilation_status, outcome).toBe("INCOMPLETE");
      expect(plan.missing.map((row) => row.reason_code), outcome).toContain(({ NOT_EXACT: "REUSE_NOT_EXACT", NOT_COMPLETED: "REUSE_RUN_NOT_COMPLETED",
        NOT_READABLE: "REUSE_RUN_NOT_READABLE" } as const)[outcome]);
      expect(nodeOf(plan, "a.w2").reuse?.verification).toMatchObject({ outcome, basis: "REQUESTED_SPEC_DIGEST" });
      expect(nodeOf(plan, "a.w2").disposition).toBe("REUSE");
    }
    const fixture = harness({ config: { FEATURE_AI_NATIVE_FIXTURE_RUNS: "true" } });
    (fixture.compiler as { verifyReuse?: unknown }).verifyReuse = undefined;
    const { plan } = await readyBatch(fixture);
    expect(plan.missing.map((row) => row.reason_code)).toContain("NOT_VERIFIED_FIXTURE");
  });
});

// ---------------------------------------------------------------- approve

describe("S6-B1 · approve a batch (DX-171, DX-182)", () => {
  it("re-checks reuse before the transaction: a failing check is 409 REUSE_UNAVAILABLE with no approval and no fresh node (T038)", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h);
    h.compiler.reuse[RUN_A_W3] = "NOT_COMPLETED";
    const error = await rejection(h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-b1"));
    expect([error.status, error.code]).toEqual([409, "REUSE_UNAVAILABLE"]);
    expect(experimentsErrorDetails(error)).toEqual({ node_keys: ["a.w3"] });
    expect([h.store.state.approvals.length, h.store.state.commands.length]).toEqual([0, 0]);
    expect(h.store.state.nodes.filter((row) => row.plan_revision_id === plan.plan_revision_id).map((row) => row.disposition).sort())
      .toEqual(["EXECUTE", "EXECUTE", "EXECUTE", "EXECUTE", "REUSE", "REUSE"]);
    expect(h.store.state.verifications.filter((row) => row.checked_on === "APPROVE").map((row) => row.outcome).sort()).toEqual(["NOT_COMPLETED", "VERIFIED"]);
    expect(h.dispatcher.calls).toHaveLength(0);
  });

  it("refuses a node set that is not the EXECUTE set; an exhausted run budget persists nothing (HF-V11-26)", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h);
    const all = await rejection(h.service.approve(user, actor, xpt.experiment_id, approveBody(plan, { node_ids: plan.nodes.map((node) => node.node_id) }), "req-b2"));
    expect(all.code).toBe("APPROVAL_NODE_MISMATCH");
    const one = await rejection(h.service.approve(user, actor, xpt.experiment_id, approveBody(plan, { node_ids: executeIds(plan).slice(0, 1) }), "req-b3"));
    expect(one.code).toBe("APPROVAL_NODE_MISMATCH");
    const tight = harness({ config: { AI_NATIVE_BATCH_RUN_BUDGET: 3 } });
    const ready = await readyBatch(tight, sid("batchbudget"));
    const exhausted = await rejection(tight.service.approve(user, actor, ready.xpt.experiment_id, approveBody(ready.plan), "req-b4"));
    expect([exhausted.status, exhausted.code]).toEqual([409, "RUN_BUDGET_EXHAUSTED"]);
    expect(experimentsErrorDetails(exhausted)).toEqual({ run_budget: { reserved: 0, charged: 0, limit: 3 } });
    expect([tight.store.state.approvals.length, tight.store.state.commands.length, tight.store.state.pacing.length]).toEqual([0, 0, 0]);
  });

  it("mints one command for the first EXECUTE node only, dispatches it on DISPATCH, and dedupes a double click into one approval (T041)", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchfirst"));
    const body = approveBody(plan);
    const [first, second] = await Promise.all([
      h.service.approve(user, actor, xpt.experiment_id, body, "req-b5"),
      h.service.approve(user, actor, xpt.experiment_id, { ...body, idempotency_key: key() }, "req-b6"),
    ]);
    expect(h.store.state.approvals).toHaveLength(1);
    expect(h.store.state.commands).toHaveLength(1);
    expect(h.store.state.commands[0]!.node_id).toBe(nodeOf(plan, "a.w1").node_id);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    const fresh = first.replayed ? second.receipt : first.receipt;
    expect(fresh).toMatchObject({ run: null, label: x.AI_NATIVE_APPROVAL_RECEIPT_LABEL, batch: { executable_nodes: 4, dispatched_node_ids: [nodeOf(plan, "a.w1").node_id], deferred: [] } });
    expect(h.store.state.approvals[0]!.node_ids).toEqual(executeIds(plan).sort());
    expect(h.dispatcher.calls).toEqual([h.store.state.commands[0]!.command_id]);
    expect(h.store.state.pacing.map((row) => row.decision)).toEqual(["DISPATCH"]);
    // Each request's pacing signal is aborted when it returns (the binding never keeps the user).
    expect(h.pacing.aborted).toHaveLength(h.pacing.calls);
  });

  it("DEFER keeps the command READY with the pacing reason, releases the lease and sends nothing", async () => {
    for (const reason of ["PACING_RUN_ACTIVE", "PACING_STATUS_NOT_READABLE"]) {
      const h = harness();
      const { xpt, plan } = await readyBatch(h);
      h.pacing.next = { decision: "DEFER", reason_code: reason, active: [], limit: 1, observed_command_ids: [] };
      const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-b7");
      expect(receipt.command).toMatchObject({ state: "READY", reason_code: reason });
      expect(receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: reason });
      expect(receipt.batch).toEqual({ executable_nodes: 4, dispatched_node_ids: [], deferred: [{ node_id: nodeOf(plan, "a.w1").node_id, reason_code: reason }] });
      expect(h.store.state.commands[0]).toMatchObject({ lease_owner: null, lease_expires_at_utc_ms: null });
      expect(h.dispatcher.calls).toHaveLength(0);
      expect(h.store.state.pacing.map((row) => [row.decision, row.reason_code])).toEqual([["DEFER", reason]]);
      const replay = await h.service.approve(user, actor, xpt.experiment_id, { ...approveBody(plan) }, "req-b8");
      expect(replay.receipt.batch?.deferred).toHaveLength(1);
    }
  });

  it("defers when the transaction sees an AI command the verdict never observed; the default pacing port defers everything", async () => {
    const h = harness();
    const first = await readyBatch(h);
    await h.service.approve(user, actor, first.xpt.experiment_id, approveBody(first.plan), "req-b9");
    await sendDispatching(h, h.store.state.commands[0]!.command_id);
    const second = await readyBatch(h);
    h.pacing.next = { decision: "DISPATCH", reason_code: null, active: [], limit: 1, observed_command_ids: [] };
    const { receipt } = await h.service.approve(user, actor, second.xpt.experiment_id, approveBody(second.plan), "req-b10");
    expect(receipt.command.reason_code).toBe("PACING_RUN_ACTIVE");
    const store = new AiNativeExperimentsMemoryStore();
    store.addMember(WS, USER);
    const compiler = new FakeCompiler();
    const service = new AiNativeExperimentsService(store, new StepClock(), baseConfig, compiler as never);
    const xpt = (await service.create(user, actor, { question: "q", idempotency_key: key() })).result.experiment;
    const { plan } = await service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
    const defaulted = await service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-b11");
    expect(defaulted.receipt.command.reason_code).toBe("PACING_STATUS_NOT_READABLE");
  });
});

// ---------------------------------------------------------------- steer and remaining

describe("S6-B1 · steer (DX-175) and remaining plan (DX-176)", () => {
  it("steers CHEAPEST_ONLY, CHEAPEST_FIRST and explicit ONLY / FIRST over the head; each is a new revision and digest", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h);
    expect(windowSpanMs(nodeOf(plan, "a.w1").requested_spec as never)).toBeLessThan(windowSpanMs(nodeOf(plan, "b.w2").requested_spec as never)!);
    const only = await h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() });
    expect(only.plan.nodes.map((node) => [node.node_key, node.disposition, node.skip_reason ?? null])).toEqual([
      ["a.w1", "EXECUTE", null], ["a.w2", "REUSE", null], ["a.w3", "REUSE", null], ["b.w1", "SKIPPED", "STEER_DEFERRED"], ["b.w2", "SKIPPED", "STEER_DEFERRED"],
      ["b.w3", "SKIPPED", "STEER_DEFERRED"]]);
    expect(only.plan.compilation_status).toBe("READY_TO_APPROVE");
    expect(only.plan.execution_manifest_digest).not.toBe(plan.execution_manifest_digest);
    expect(only.plan.parent_plan_revision_id).toBe(plan.plan_revision_id);
    expect(only.plan.nodes.find((node) => node.node_key === "a.w1")!.node_id).not.toBe(nodeOf(plan, "a.w1").node_id);
    const first = await h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: only.plan.plan_revision_id, steer: { kind: "FIRST", node_keys: ["b.w3"] },
      idempotency_key: key() });
    expect(first.plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_key)).toEqual(["b.w3", "a.w1", "b.w1", "b.w2"]);
    const explicit = await h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: first.plan.plan_revision_id, steer: { kind: "ONLY", node_keys: ["b.w1", "b.w2"] },
      idempotency_key: key() });
    expect(explicit.plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_key)).toEqual(["b.w1", "b.w2"]);
    const cheapestFirst = await h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: explicit.plan.plan_revision_id, steer: { kind: "CHEAPEST_FIRST" },
      idempotency_key: key() });
    // a.w1 and b.w1 share the smallest span; ties go by the parent's order (b.w1 runs first in that parent).
    expect(cheapestFirst.plan.nodes[0]!.node_key).toBe("b.w1");
    const bad = await rejection(h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: cheapestFirst.plan.plan_revision_id,
      steer: { kind: "ONLY", node_keys: ["a.w2"] }, idempotency_key: key() }));
    expect([bad.status, bad.code]).toEqual([422, "STEER_SELECTION_INVALID"]);
    const stale = await rejection(h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() }));
    expect(stale.code).toBe("PLAN_HEAD_CONFLICT");
    expect(h.compiler.factCalls).toBe(1);
  });

  it("refuses a steer of an INCOMPLETE head (409 STEER_NOT_APPLICABLE); the agent's steer is a DRAFT the user's Check plan compiles by the copy path", async () => {
    const h = harness();
    h.compiler.reuse[RUN_A_W2] = "NOT_EXACT";
    const { xpt, plan } = await readyBatch(h);
    const refused = await rejection(h.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() }));
    expect([refused.status, refused.code]).toEqual([409, "STEER_NOT_APPLICABLE"]);
    const ok = harness();
    const ready = await readyBatch(ok);
    const origin = { sessionId: null, taskId: newAiNativeId("tsk"), turnId: newAiNativeId("trn") };
    const { plan: draft } = await ok.service.deriveDraft(actor, origin, { experimentId: ready.xpt.experiment_id, supersedes: ready.plan.plan_revision_id, mode: "STEER_CHEAPEST_ONLY",
      nodeKeys: null });
    expect([draft.compilation_status, draft.nodes.length, draft.author.kind]).toEqual(["DRAFT", 0, "AGENT"]);
    const spec = draft.spec as x.AiNativeBatchSpec;
    expect(spec.derive_from).toEqual({ plan_revision_id: ready.plan.plan_revision_id, mode: "STEER_CHEAPEST_ONLY", node_keys: null });
    const checked = await ok.service.compile(user, actor, ready.xpt.experiment_id, { expected_head_plan_revision_id: draft.plan_revision_id, spec, idempotency_key: key() });
    expect(checked.plan.compilation_status).toBe("READY_TO_APPROVE");
    expect(checked.plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_key)).toEqual(["a.w1"]);
    expect(ok.compiler.factCalls).toBe(1);
    const changed = await rejection(ok.service.compile(user, actor, ready.xpt.experiment_id, { expected_head_plan_revision_id: checked.plan.plan_revision_id, idempotency_key: key(),
      spec: { ...spec, random_seed: 8 } }));
    expect(changed.code).toBe("STEER_NOT_APPLICABLE");
  });

  it("carries a sent command (same key, never a new command), re-plans gate-settled nodes as EXECUTE and keeps a native refusal CARRIED (T049)", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h, undefined, { reuse: [] });
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-r1");
    await admitAfterReconcile(h, receipt.command.command_id);
    const remaining = await h.service.remainingPlan(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key() });
    const carried = remaining.plan.nodes.find((node) => node.node_key === "a.w1")!;
    expect(carried).toMatchObject({ disposition: "CARRIED", carried_from: { plan_revision_id: plan.plan_revision_id, node_id: nodeOf(plan, "a.w1").node_id,
      command_id: receipt.command.command_id } });
    expect(remaining.plan.nodes.filter((node) => node.disposition === "EXECUTE")).toHaveLength(5);
    // Approving the remaining plan mints a command for its first EXECUTE node, never for the carried one.
    const next = await h.service.approve(user, actor, xpt.experiment_id, approveBody(remaining.plan), "req-r2");
    expect(next.receipt.command.node_id).not.toBe(carried.node_id);
    await expect(h.store.withActor(actor, "write", async (tx) => tx.insertCommand({ ...h.store.state.commands[0]!, command_id: newAiNativeId("cmd"),
      node_id: carried.node_id, client_intent_id: `ainl.${newAiNativeId("cmd")}` }))).rejects.toBeTruthy();

    // A node our own gate settled (nothing sent) runs again; a native refusal stays CARRIED.
    const g = harness();
    const ready = await readyBatch(g, undefined, { reuse: [] });
    const approved = await g.service.approve(user, actor, ready.xpt.experiment_id, approveBody(ready.plan), "req-r3");
    await settleOwnGate(g, approved.receipt.command.command_id, "APPROVAL_EXPIRED");
    const replanned = await g.service.remainingPlan(actor, ready.xpt.experiment_id, { expected_head_plan_revision_id: ready.plan.plan_revision_id, idempotency_key: key() });
    expect(replanned.plan.nodes.find((node) => node.node_key === "a.w1")!.disposition).toBe("EXECUTE");
    const n = harness();
    const nat = await readyBatch(n, undefined, { reuse: [] });
    const natApproved = await n.service.approve(user, actor, nat.xpt.experiment_id, approveBody(nat.plan), "req-r4");
    await n.store.withActor(actor, "write", async (tx) => {
      const now = n.clock.now();
      const attemptId = newAiNativeId("dsa");
      await tx.insertAttempt({ attempt_id: attemptId, command_id: natApproved.receipt.command.command_id, workspace_id: WS, ordinal: 1, kind: "SUBMIT", fencing_token: 1,
        preflight_token: "rpft_native_refusal", sent_at_utc_ms: now, actor_user_id: USER, created_at_utc_ms: now });
      await tx.insertCommandState({ command_id: natApproved.receipt.command.command_id, workspace_id: WS, seq: 2, state: "FAILED_BEFORE_ADMISSION",
        reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN", run_id: null, link_verified: false, retry_after_seconds: null, fencing_token: 1, attempt_id: attemptId, actor_user_id: USER,
        at_utc_ms: now });
    });
    const kept = await n.service.remainingPlan(actor, nat.xpt.experiment_id, { expected_head_plan_revision_id: nat.plan.plan_revision_id, idempotency_key: key() });
    expect(kept.plan.nodes.find((node) => node.node_key === "a.w1")!.disposition).toBe("CARRIED");
    const none = harness();
    const unapproved = await readyBatch(none);
    const refused = await rejection(none.service.remainingPlan(actor, unapproved.xpt.experiment_id, { expected_head_plan_revision_id: unapproved.plan.plan_revision_id,
      idempotency_key: key() }));
    expect([refused.status, refused.code]).toEqual([409, "REMAINING_NOT_APPLICABLE"]);
  });

  it("derives the copy path purely: nothing to run → NOT_APPLICABLE; unknown keys → SELECTION_INVALID", () => {
    const node = (key: string, disposition: x.AiNativeNodeDisposition, order: number) => ({ node_id: newAiNativeId("nod"), node_key: key, config_key: key.split(".")[0]!,
      window_key: key.split(".")[1]!, disposition, operation: "NEW_QUANTBT_RUN" as const, dispatch_order: order, requested_spec: {}, requested_spec_digest: "a".repeat(64),
      node_manifest_digest: `sha256:${"b".repeat(64)}`, reuse_run_id: null, carried_from_node_id: null, skip_reason: null, deliberate_rerun_of_run_id: null });
    const admitted = { command_id: newAiNativeId("cmd"), state: "ADMITTED" as const, reason_code: null, sent: true };
    expect(deriveBatchNodes([{ node: node("a.w1", "EXECUTE", 1), command: admitted }], { mode: "REMAINING", node_keys: null })).toMatchObject({ refusal: "NOT_APPLICABLE" });
    expect(deriveBatchNodes([{ node: node("a.w1", "EXECUTE", 1), command: null }], { mode: "STEER_ONLY", node_keys: ["b.w9"] })).toMatchObject({ refusal: "SELECTION_INVALID" });
    expect(deriveBatchNodes([{ node: node("a.w1", "EXECUTE", 1), command: null }], { mode: "STEER_CHEAPEST_ONLY", node_keys: null })).toMatchObject({ refusal: "SELECTION_INVALID" });
  });
});

// ---------------------------------------------------------------- read model

describe("S6-B1 · counts, task state and detail (DX-181…DX-183)", () => {
  it("counts sum to planned in every state mix (T039), with additive unresolved / failed parts", () => {
    const mixes: contract.AiNativeNodeState[][] = [
      ["REUSED", "REUSED", "PLANNED", "PLANNED", "PLANNED", "PLANNED"],
      ["ADMITTED", "REUSED", "REUSED", "PLANNED", "PLANNED", "PLANNED"],
      ["OUTCOME_UNKNOWN", "DISPATCHING", "RUN_LINK_MISMATCH", "FAILED_BEFORE_ADMISSION", "SKIPPED", "READY", "WAITING_RESOURCE"],
    ];
    for (const mix of mixes) {
      const counts = countsOfNodes(mix);
      const parts = counts.reused_nodes + counts.admitted_new_runs + counts.not_started_nodes + counts.skipped_nodes + counts.unresolved_nodes + counts.failed_nodes;
      expect(parts, mix.join(",")).toBe(counts.planned_nodes);
    }
    expect(countsOfNodes(mixes[1]!)).toMatchObject({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 1, not_started_nodes: 3, skipped_nodes: 0 });
  });

  it("derives the task state: RUNNING, PAUSED, WAITING_APPROVAL, WAITING_RESOURCE, COMPLETED, else null", () => {
    const state = (over: Partial<Parameters<typeof experimentTaskState>[0]>) => experimentTaskState({ compilation_status: "READY_TO_APPROVE", approval: "VALID", paused: false,
      nodes: [{ state: "READY", reason_code: null }], ...over }).task_state;
    expect(state({ nodes: [{ state: "DISPATCHING", reason_code: null }] })).toBe("RUNNING");
    expect(state({ paused: true })).toBe("PAUSED");
    expect(state({ approval: "NONE" })).toBe("WAITING_APPROVAL");
    expect(state({ approval: "EXPIRED", nodes: [{ state: "PLANNED", reason_code: "REMAINING_SCOPE_APPROVAL_EXPIRED" }] })).toBe("WAITING_APPROVAL");
    expect(state({ nodes: [{ state: "READY", reason_code: "PACING_RUN_ACTIVE" }] })).toBe("WAITING_RESOURCE");
    expect(state({ nodes: [{ state: "ADMITTED", reason_code: null }, { state: "REUSED", reason_code: null }] })).toBe("COMPLETED");
    expect(state({ compilation_status: "DRAFT" })).toBeNull();
    expect(state({})).toBeNull();
  });

  it("widens the detail: head nodes with states, counts, run budget, control, attention, ordinal; probe experiments keep the S5 shape with the flag off", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h, sid("batchdetail"));
    await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-d1");
    const detail = await h.service.get(actor, xpt.experiment_id);
    expect(detail.ordinal).toBe(1);
    expect(detail.head_nodes?.map((node) => [node.node_key, node.state])).toEqual([["a.w1", "READY"], ["a.w2", "REUSED"], ["a.w3", "REUSED"], ["b.w1", "READY"],
      ["b.w2", "READY"], ["b.w3", "READY"]]);
    expect(detail.run_budget).toEqual({ reserved: 4, charged: 0, limit: 8 });
    expect(detail.dispatch_control).toEqual({ state: "ACTIVE", seq: 0 });
    expect(detail.pacing).toHaveLength(1);
    const off = harness({ config: { FEATURE_AI_NATIVE_BATCH: "false" } });
    const probe = (await off.service.create(user, actor, { question: "probe", idempotency_key: key() })).result.experiment;
    expect(Object.keys(await off.service.get(actor, probe.experiment_id))).not.toContain("counts");
  });
});

// ---------------------------------------------------------------- snapshot axis

describe("S6-B1 · snapshot selection and affordances (DX-184, DX-186)", () => {
  const axisOf = (h: Harness) => new AiNativeExperimentAxis(h.store, h.service, h.clock);

  it("selects explicitly, falls back to the latest experiment and never discloses an unreadable selection", async () => {
    const h = harness();
    const session = sid("batchaxis");
    const first = await readyBatch(h, session);
    const second = await readyBatch(h);
    h.store.state.experiments.find((row) => row.experiment_id === second.xpt.experiment_id)!.session_id = session;
    const latest = await axisOf(h).read(USER, WS, session, 1);
    expect(latest?.selected).toMatchObject({ experiment_id: second.xpt.experiment_id, selection_source: "LATEST_EXPERIMENT", selection_absence: null });
    const explicit = await axisOf(h).read(USER, WS, session, 1, { experimentId: first.xpt.experiment_id, nodeId: nodeOf(first.plan, "b.w2").node_id });
    expect(explicit?.selected).toMatchObject({ experiment_id: first.xpt.experiment_id, node_id: nodeOf(first.plan, "b.w2").node_id, selection_source: "EXPLICIT" });
    expect(explicit?.axes.node).toMatchObject({ node_id: nodeOf(first.plan, "b.w2").node_id, state: "PLANNED" });
    const foreign = await axisOf(h).read(USER, WS, session, 1, { experimentId: newAiNativeId("xpt") });
    expect(foreign?.selected).toMatchObject({ experiment_id: second.xpt.experiment_id, selection_source: "LATEST_EXPERIMENT", selection_absence: "SELECTION_NOT_READABLE" });
    const badNode = await axisOf(h).read(USER, WS, session, 1, { experimentId: first.xpt.experiment_id, nodeId: newAiNativeId("nod") });
    expect(badNode?.selected).toMatchObject({ experiment_id: first.xpt.experiment_id, node_id: nodeOf(first.plan, "a.w1").node_id, selection_absence: "SELECTION_NOT_READABLE" });
    // A REUSE node shows its verified reused run (link_kind REUSE), never as a new run.
    const reuse = await axisOf(h).read(USER, WS, session, 1, { experimentId: first.xpt.experiment_id, nodeId: nodeOf(first.plan, "a.w2").node_id });
    expect(reuse?.axes.run).toEqual({ run_id: RUN_A_W2, link_verified: true, link_kind: "REUSE" });
    expect(reuse?.axes.experiment).toMatchObject({ counts: { planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 0, not_started_nodes: 4, skipped_nodes: 0 } });
    for (const action of reuse?.actions ?? []) expect(contract.AiNativeActionAffordanceSchema.safeParse(action).success, action.action_id).toBe(true);
  });

  it("F34: a batch head nobody approved reads approval NONE and not approved yet on the snapshot, never APPROVAL_EXPIRED", async () => {
    const h = harness();
    const session = sid("batchnever");
    await readyBatch(h, session);
    const read = await axisOf(h).read(USER, WS, session, 1);
    expect(read!.axes.approval).toBe("NONE");
    const rows = read!.actions.filter((action) => action.reason_code === "AI_NATIVE_REASON_APPROVAL_EXPIRED").map((action) => action.action_id);
    expect(rows).toEqual([]);
    const dispatch = read!.actions.find((action) => action.action_id === "experiments.dispatch_remaining");
    expect(dispatch).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "not approved yet" });
    expect(contract.AiNativeActionAffordanceSchema.safeParse(dispatch).success).toBe(true);
  });

  it("P29: a revoked batch approval reads REVOKED on every row of the snapshot, none of them APPROVAL_EXPIRED", async () => {
    const h = harness();
    const session = sid("batchrevoked");
    const { xpt, plan } = await readyBatch(h, session);
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-rv1");
    await new AiNativeApprovalRevokeService(h.store, h.clock).revoke(actor, receipt.approval.approval_id, { idempotency_key: key() });
    const read = await axisOf(h).read(USER, WS, session, 1);
    expect(read!.axes.approval).toBe("REVOKED");
    expect(read!.actions.filter((action) => action.reason_code === "AI_NATIVE_REASON_APPROVAL_EXPIRED").map((action) => action.action_id)).toEqual([]);
    const approveRow = read!.actions.find((action) => action.action_id === "experiments.approve");
    expect(approveRow).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", reason_detail: "approval REVOKED · recompile to approve again" });
    expect(contract.AiNativeActionAffordanceSchema.safeParse(approveRow).success).toBe(true);
  });

  it("offers review_remaining with NEW_APPROVAL_BEFORE_DISPATCH after expiry and disables dispatch_remaining; cancel says NOT_AVAILABLE with its flag off", async () => {
    const h = harness();
    const session = sid("batchaxisb");
    const { xpt, plan } = await readyBatch(h, session);
    const { receipt } = await h.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-x1");
    await admitAfterReconcile(h, receipt.command.command_id);
    h.clock.t += 1_900_000;
    const read = await axisOf(h).read(USER, WS, session, 1);
    const row = (id: string) => read!.actions.find((action) => action.action_id === id)!;
    expect(row("experiments.review_remaining")).toMatchObject({ enabled: true, approval_requirement: "NEW_APPROVAL_BEFORE_DISPATCH" });
    expect(row("experiments.dispatch_remaining")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_EXPIRED" });
    expect(row("research.cancel_run")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE", reason_detail: "cancel run · NOT_AVAILABLE · Run Progress only" });
    expect(read!.axes.experiment).toMatchObject({ task_state: "WAITING_APPROVAL", task_reason_code: "REMAINING_SCOPE_APPROVAL_EXPIRED" });
    expect((read as { attention?: unknown }).attention).toEqual([{ kind: "EXPERIMENT", ref: xpt.experiment_id }]);
    expect(read!.axes.node).toMatchObject({ state: "PLANNED" });
    const admitted = await axisOf(h).read(USER, WS, session, 1, { experimentId: xpt.experiment_id, nodeId: nodeOf(plan, "a.w1").node_id });
    expect(admitted!.axes.run).toEqual({ run_id: RUN_ADMITTED, link_verified: true, link_kind: "COMMAND" });
    expect(admitted!.axes.evidence).toBe("NOT_OBSERVED");
  });

  it("gates pause / resume / revoke / steer rows purely", () => {
    const base = { contextRevision: 1, dispatchEnabled: true, cancelEnabled: false, runtime: "REAL" as const, experimentId: newAiNativeId("xpt"),
      head: { plan_revision_id: newAiNativeId("pl"), compilation_status: "READY_TO_APPROVE" as const }, approval: "VALID" as const, approvalId: newAiNativeId("apv"),
      approvedByReader: true, paused: false, candidates: 3, dispatchable: 3, inFlight: false, runBudget: { reserved: 3, charged: 1, limit: 8 }, selectedCommand: null };
    const rows = (over: Partial<typeof base> | Record<string, unknown>) => Object.fromEntries(batchAffordances({ ...base, ...over } as never).map((row) => [row.action_id, row]));
    expect(rows({})["experiments.dispatch_remaining"]).toMatchObject({ enabled: true });
    expect(rows({ paused: true })["experiments.dispatch_remaining"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_DISPATCH_PAUSED" });
    expect(rows({ paused: true })["experiments.resume_dispatch"]).toMatchObject({ enabled: true });
    expect(rows({})["experiments.resume_dispatch"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_PAUSED" });
    expect(rows({ approval: "REVOKED" })["approvals.revoke"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED" });
    expect(rows({ approvedByReader: false })["approvals.revoke"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_PERMISSION" });
    expect(rows({ candidates: 0 })["experiments.steer"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_STEER_NOT_APPLICABLE" });
    expect(rows({ inFlight: true })["experiments.dispatch_remaining"]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_PACING_RUN_ACTIVE" });
    expect(cancelAffordance({ contextRevision: 1, cancelEnabled: true, runtime: "REAL", selectedCommand: { command_id: newAiNativeId("cmd"), state: "ADMITTED", run_id: RUN_ADMITTED } }))
      .toMatchObject({ enabled: true, effect_class: "RUN_CONTROL" });
  });


  it("S12-P11: a cancel row whose run the stored projection reads terminal is off with the native status; unobserved or running runs keep it", async () => {
    const commandId = newAiNativeId("cmd");
    const row = cancelAffordance({ contextRevision: 1, cancelEnabled: true, runtime: "REAL", selectedCommand: { command_id: commandId, state: "ADMITTED", run_id: RUN_ADMITTED } });
    expect(withTerminalRun(row, { native_status: "COMPLETED", terminal: true }))
      .toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "run COMPLETED · a finished run cannot be cancelled" });
    expect(withTerminalRun(row, { native_status: "RUNNING", terminal: false })).toMatchObject({ enabled: true });
    expect(withTerminalRun(row, undefined)).toMatchObject({ enabled: true });
    const off = cancelAffordance({ contextRevision: 1, cancelEnabled: false, runtime: "REAL", selectedCommand: null });
    expect(withTerminalRun(off, { native_status: "FAILED", terminal: true })).toEqual(off);
    // The axis asks the projection for the offered command only and maps the read through the same rule.
    const h = harness();
    const asked: string[][] = [];
    const axis = new AiNativeExperimentAxis(h.store, h.service, h.clock, { latestOf: async (_ws: string, ids: readonly string[]) => {
      asked.push([...ids]);
      return new Map([[commandId, { authority: "PROJECTION" as const, run_id: RUN_ADMITTED, native_status: "CANCELLED", terminal: true, seq: 2, source: "COMMAND_READ" as const, observed_at_utc_ms: 1 }]]);
    } });
    const result = await (axis as unknown as { finishedRunsOff: (ws: string, r: { actions: typeof row[] }) => Promise<{ actions: typeof row[] }> }).finishedRunsOff(WS, { actions: [row] });
    expect(asked).toEqual([[commandId]]);
    expect(result.actions[0]).toMatchObject({ enabled: false, reason_detail: "run CANCELLED · a finished run cannot be cancelled" });
  });
});

// ---------------------------------------------------------------- tools and policy

describe("S6-B1 · agent tools and policy (DX-185, HF-V1-09)", () => {
  const context = (pins: AiNativeContextRef[]): ToolExecutionContext => ({ contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS,
    nowUtcMs: 1_790_900_000_000, taskId: newAiNativeId("tsk"), turnId: newAiNativeId("trn"), attemptId: newAiNativeId("att"), toolCallId: "tc_batch01" });
  const tools = (h: Harness) => new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_EXPERIMENT_TOOL_SERVICES
    ? ({ experiments: h.service, sources: { agentSource: async (_a: unknown, ref: typeof ALPHA) => ({ kind: "REGISTERED_ALPHA_VERSION", ...ref, digest: `sha256:${SOURCE_HEX}` }) } } as T)
    : null) });
  const batchArgs = { question: "Does RSI 9 beat RSI 14 on three windows?", data, random_seed: 7, batch: {
    configs: [{ config_key: "a", source: ALPHA, pins: { rsi_length: 14 } }, { config_key: "b", source: ALPHA, pins: { rsi_length: 9 } }],
    window_sets: [W1, W2, W3], baseline_config_key: "a" } };

  it("adds steer and review_remaining (PREPARE_EXPERIMENT) and refuses every never-tool id at the gateway in both modes", () => {
    const rows = AI_NATIVE_TOOL_CATALOG.filter((tool) => tool.name.startsWith("experiments."));
    expect(rows.map((tool) => [tool.name, tool.effect_class])).toEqual([["experiments.prepare", "PREPARE_EXPERIMENT"], ["experiments.read", "READ_AUTHORIZED"],
      ["experiments.steer", "PREPARE_EXPERIMENT"], ["experiments.review_remaining", "PREPARE_EXPERIMENT"]]);
    for (const tool of rows) expect(aiNativeToolRegistry()[tool.name], tool.name).toBeDefined();
    for (const name of ["experiments.approve", "experiments.dispatch_remaining", "experiments.pause_dispatch", "experiments.resume_dispatch", "approvals.revoke",
      "research.cancel_run", "commands.reconcile", "commands.retry_dispatch"]) {
      for (const mode of ["ASK", "BUILD"] as const) {
        expect(checkToolCall({ name, arguments: { experiment_id: newAiNativeId("xpt") }, arguments_complete: true }, mode), `${name} ${mode}`)
          .toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_CATALOG" });
      }
    }
    for (const mode of ["ASK", "BUILD"] as const) expect(modelMayInvoke("RUN_CONTROL", mode)).toEqual({ allowed: false, reason_code: "NEVER_SELF_GRANTED" });
    expect(checkToolCall({ name: "experiments.prepare", arguments: batchArgs, arguments_complete: true }, "ASK")).toMatchObject({ ok: true });
    expect(checkToolCall({ name: "experiments.prepare", arguments: { ...batchArgs, source: ALPHA }, arguments_complete: true }, "ASK")).toMatchObject({ ok: false });
  });

  it("prepares a batch DRAFT and DRAFT steer / remaining revisions with BATCH cards that carry no metric or link", async () => {
    const h = harness();
    const executor = tools(h);
    const pins = [{ ref_kind: "ALPHA", ref: ALPHA.alpha_id } as AiNativeContextRef];
    const out = await executor.execute("experiments.prepare", batchArgs, context(pins));
    expect(out.card).toMatchObject({ kind: "EXPERIMENT_PLAN", compilation_status: "DRAFT", kind_detail: "BATCH", counts: { planned_nodes: 6, new_runs: 6, reused_runs: 0 } });
    expect(JSON.stringify(out.card)).not.toMatch(/https?:|href|sharpe|return|open_path/i);
    expect(h.compiler.factCalls).toBe(0);
    const card = out.card as contract.AiNativeExperimentPlanCard;
    const both = [...pins, { ref_kind: "EXPERIMENT", ref: card.experiment_id } as AiNativeContextRef];
    const draftSpec = h.store.state.revisions.find((row) => row.plan_revision_id === card.plan_revision_id)!.spec as x.AiNativeBatchSpec;
    const { plan } = await h.service.compile(user, actor, card.experiment_id, { expected_head_plan_revision_id: card.plan_revision_id, spec: draftSpec, idempotency_key: key() });
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    const steered = await executor.execute("experiments.steer", { experiment_id: card.experiment_id, supersedes_plan_revision_id: plan.plan_revision_id,
      steer: { kind: "CHEAPEST_ONLY" } }, context(both));
    expect(steered.card).toMatchObject({ kind_detail: "BATCH", compilation_status: "DRAFT", steer: { mode: "STEER_CHEAPEST_ONLY", from_plan_revision_id: plan.plan_revision_id } });
    expect(JSON.stringify(steered.card)).not.toMatch(/https?:|href|sharpe|open_path/i);
    await expect(executor.execute("experiments.review_remaining", { experiment_id: card.experiment_id, supersedes_plan_revision_id: plan.plan_revision_id }, context(both)))
      .rejects.toMatchObject({ failureCode: "PLAN_HEAD_CONFLICT" });
    await expect(executor.execute("experiments.steer", { experiment_id: card.experiment_id, supersedes_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" } },
      context(pins))).rejects.toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    const read = await executor.execute("experiments.read", { experiment_id: card.experiment_id, plan_revision_id: plan.plan_revision_id }, context(both));
    expect(read.content).toContain("\"counts\"");
    expect(read.content.length).toBeLessThanOrEqual(8_192);
    expect([h.store.state.approvals.length, h.store.state.commands.length]).toEqual([0, 0]);
  });

  it("fails typed with the batch flag off and keeps batch history readable", async () => {
    const h = harness();
    const { xpt, plan } = await readyBatch(h);
    const off = { ...h, service: new AiNativeExperimentsService(h.store, h.clock, { ...baseConfig, FEATURE_AI_NATIVE_BATCH: "false" } as ExperimentsConfig, h.compiler as never) };
    await expect(tools(off as Harness).execute("experiments.prepare", batchArgs, context([{ ref_kind: "ALPHA", ref: ALPHA.alpha_id } as AiNativeContextRef])))
      .rejects.toMatchObject({ failureCode: "AI_NATIVE_BATCH_NOT_ENABLED" });
    expect((await rejection(off.service.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, spec: batchSpec(), idempotency_key: key() }))).code)
      .toBe("AI_NATIVE_BATCH_NOT_ENABLED");
    expect((await rejection(off.service.approve(user, actor, xpt.experiment_id, approveBody(plan), "req-off"))).code).toBe("AI_NATIVE_BATCH_NOT_ENABLED");
    expect((await rejection(off.service.steer(actor, xpt.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, steer: { kind: "CHEAPEST_ONLY" }, idempotency_key: key() }))).code)
      .toBe("AI_NATIVE_BATCH_NOT_ENABLED");
    expect((await off.service.plan(actor, plan.plan_revision_id)).nodes).toHaveLength(6);
    expect((await off.service.get(actor, xpt.experiment_id)).counts).toMatchObject({ planned_nodes: 6 });
  });
});

// ---------------------------------------------------------------- routes

async function boot(flags: Record<string, string>) {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", ...flags } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

describe("S6-B1 · routes 10 and 11 are gated by FEATURE_AI_NATIVE_BATCH", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;
  const ROUTES = ["/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/remaining-plan", "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/steer"];

  beforeAll(async () => {
    off = await boot({ FEATURE_AI_NATIVE_BATCH: "false" });
    on = await boot({ FEATURE_AI_NATIVE_BATCH: "true" });
  });

  afterAll(async () => {
    for (const item of [off, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 AI_NATIVE_BATCH_NOT_ENABLED with the flag off and 401 without a Portal session with it on", async () => {
    for (const url of ROUTES) {
      const gated = await off.app.inject({ method: "POST", url, headers: { "x-request-id": "req-s6b1-1" }, payload: {} });
      expect(gated.statusCode, url).toBe(404);
      expect(gated.json()).toEqual({ error: { code: "AI_NATIVE_BATCH_NOT_ENABLED", message: contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE }, request_id: "req-s6b1-1" });
      const anonymous = await on.app.inject({ method: "POST", url, payload: {} });
      expect(anonymous.statusCode, url).toBe(401);
    }
  });
});
