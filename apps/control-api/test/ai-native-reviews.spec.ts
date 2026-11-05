/**
 * S7-B1 (ANX-07) · review attempts (S7-1 / S7-2) and `reviews.submit`.
 *
 * Proves: a review needs an AVAILABLE evidence read (409 REVIEW_EVIDENCE_NOT_READY
 * with zero writes otherwise), the busy rule, the per-scope attempt cap, a
 * double click replays the stored receipt, a retry after FAILED_PROVIDER is
 * ordinal 2, a review never creates a QuantBT run, the readout is still
 * served when the provider failed, STALE after a newer evidence revision, and
 * `reviews.submit` is all-or-nothing (ref unresolvable, value mismatch) and
 * accepted once per attempt (409 REVIEW_ALREADY_SUBMITTED).
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEvidenceReadError, type AiNativeEvidenceReader } from "../src/ai-native/context/evidence-reader";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import type * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { toolsForMode } from "../src/ai-native/gateway/policy";
// S7-B2-F1 (BR-92)
import type { ContextDeliveryPlanV1 } from "../src/ai-native/bridge/contract";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { selectPacks } from "../src/ai-native/context/packs/select";
import { checkAttemptSubset, checkToolCall, toolsForTask } from "../src/ai-native/gateway/policy";
import { newAiNativeId } from "../src/ai-native/ids";
import * as memory from "../src/ai-native/memory/memory.contract";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import { AiNativeEvidenceFindingCheck } from "../src/ai-native/memory/memory.ports";
import type { MemoryObservationArgument } from "../src/ai-native/memory/memory.tools.args";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeProfileRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ResearchEvidenceHubResponse } from "../src/research/evidence.contract";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { w1Admin } from "./research-w1-wfo.fixture";

const WS = "ws_reviews_a";
const USER = "usr_reviews_a";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA_ID = "a-reviews";
const AV = "av_a-reviews_1_1_0";
const run = (digit: string) => `rrun_${digit.repeat(32)}`;
const RUN_A_W1 = run("1");
const RUN_A_W2 = run("2");
const RUN_A_W3 = run("3");
const RUN_B_W2 = run("5");
const RUN_FOREIGN = run("9");
const REV_1 = `p13r1_${"a".repeat(64)}`;
const REV_2 = `p13r1_${"b".repeat(64)}`;
let keySeq = 0;
const key = () => `reviews-key-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  constructor(public t = 1_792_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 7;
    return this.t;
  }
}

class ScriptedHub implements AiNativeEvidenceReader {
  readonly kind = "FIXTURE" as const;
  runs = new Map<string, { revision: string; value: string }>();
  calls: string[] = [];
  async read(input: { runId: string }) {
    this.calls.push(input.runId);
    const facts = this.runs.get(input.runId);
    if (!facts) throw new AiNativeEvidenceReadError("NOT_READABLE");
    const hub = { run_id: input.runId, revision: facts.revision, readiness: "COMPLETE", availability: { state: "AVAILABLE", reason_code: null },
      metrics: [{ key: "NET_RETURN_FRACTION", unit: "FRACTION", value: facts.value, availability: { state: "AVAILABLE", reason_code: null } }], oos_performance: null,
    } as unknown as ResearchEvidenceHubResponse;
    return { source_kind: "FIXTURE" as const, hub };
  }
}

// ---------------------------------------------------------------- experiments doubles (S6 batch pattern)

const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const windowSet = (key: string, month: string) => ({ window_key: key, windows: { is: interval(`2026-${month}-01T00:00:00Z`, `2026-${month}-08T00:00:00Z`),
  oos: interval(`2026-${month}-08T00:00:00Z`, `2026-${month}-15T00:00:00Z`), holdout: interval(`2026-${month}-15T00:00:00Z`, `2026-${month}-17T00:00:00Z`) } });
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, alpha_id: ALPHA_ID, alpha_version_id: AV, digest: `sha256:${"c".repeat(64)}` };
const batchSpec = (reuse: boolean): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH",
  data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
  random_seed: 7,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "RSI 9" }],
  window_sets: [windowSet("w1", "06"), windowSet("w2", "04"), windowSet("w3", "01")],
  baseline_config_key: "a",
  reuse: reuse ? [{ node_key: "a.w2", run_id: RUN_A_W2 }, { node_key: "a.w3", run_id: RUN_A_W3 }] : [],
  dispatch_order: null,
  derive_from: null,
});
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
class FakeCompiler {
  async facts(): Promise<CompileFacts> {
    return { source: { kind: "REGISTERED", alpha_id: ALPHA_ID, alpha_version_id: AV, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null };
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const,
      native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id, status: "COMPLETED", readiness: "SEALED" } }));
  }
}

function harness(over: { limit?: number; reviews?: boolean } = {}) {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  sessions.addMember(WS, USER);
  profiles.addMember(WS, USER);
  experiments.addMember(WS, USER);
  const store = new AiNativeMemoryTablesMemoryStore(sessions, profiles, experiments);
  const clock = new StepClock();
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
    FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true", AI_NATIVE_APPROVAL_TTL_MS: 1_800_000,
    AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000, FEATURE_AI_NATIVE_BATCH: "true",
    FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9, AI_NATIVE_BATCH_RUN_BUDGET: 8,
    AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000, FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: over.reviews === false ? "false" : "true",
    AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: over.limit ?? 3, AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 100,
  };
  const fanout = new AiNativeEventsFanout();
  const hub = new ScriptedHub();
  const findings = new AiNativeEvidenceFindingCheck(hub, config as never, clock);
  const worker = { kicks: 0, kick() { this.kicks += 1; } };
  const reviews = new AiNativeReviewsService(store, clock, findings, fanout, worker as never, config as never);
  const proposals = new AiNativeMemoryProposalsService(store, clock, findings, config as never);
  const readouts = new AiNativeReadoutService(store, clock, config as never);
  const sessionService = new AiNativeSessionService(sessions, fanout, clock);
  const experimentsService = new AiNativeExperimentsService(experiments, clock, config as unknown as ExperimentsConfig, new FakeCompiler() as never, sessions, fanout, null, null);
  return { sessions, profiles, experiments, store, clock, hub, worker, reviews, proposals, readouts, sessionService, experimentsService };
}
type Harness = ReturnType<typeof harness>;

async function newSession(h: Harness, pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA_ID }]) {
  const created = await h.sessionService.create({ actorUserId: USER }, { workspace_id: WS, mode: "BUILD", initial_context: { refs: pins }, idempotency_key: key() }, WS);
  const sessionId = created.session.session_id;
  h.profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: pins });
  h.experiments.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
  return sessionId;
}

/** A compiled batch on the session; with `reuse` a.w2 / a.w3 are reused runs (bound before any dispatch). */
async function batch(h: Harness, sessionId: string, reuse = true) {
  const { result } = await h.experimentsService.create(user, actor, { question: "Does RSI 9 beat RSI 14 on three windows?", session_id: sessionId, idempotency_key: key() });
  const { plan } = await h.experimentsService.compile(user, actor, result.experiment.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(reuse),
    idempotency_key: key() });
  return { xpt: result.experiment, plan };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError & { details?: Record<string, unknown> }> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const counts = (h: Harness) => ({ attempts: h.store.state.attempts.length, outputs: h.store.state.outputs.length, tasks: Object.keys(h.sessions.state.tasks).length,
  turns: Object.keys(h.sessions.state.turns).length, events: h.sessions.state.events.length, outbox: Object.keys(h.sessions.state.outbox).length,
  receipts: h.sessions.state.receipts.length, records: h.profiles.state.records.length, commands: h.experiments.state.commands.length,
  approvals: h.experiments.state.approvals.length });

const settleTurn = (h: Harness, turnId: string, status: "FAILED" | "COMPLETED") => {
  const turn = h.sessions.state.turns[turnId];
  turn.status = status;
  turn.completed_at = h.clock.now();
  const task = h.sessions.state.tasks[turn.task_id];
  task.state = status === "FAILED" ? "FAILED" : "COMPLETED";
};

// S10-B2 (BR-33): an agent ref states a read time only when it is a receipt the session persisted; a run the review request read has none.
const runRef = (runId: string): AiNativeProfileRef => ({ operation_id: "researchEvidenceHubGetV1", ref: { run_id: runId, lane: "HISTORICAL" }, receipt_read_at_utc_ms: null });
const observation = (runId: string, revision: string, value: string, window: string): MemoryObservationArgument => ({
  assertion: `${runId.slice(0, 9)} net return ${value}`, method: null, run_id: runId, scope: { lane: "HISTORICAL", window, fold: null }, refs: [runRef(runId)],
  value: { state: "PRESENT", metric_id: "NET_RETURN_FRACTION", value_decimal: value, unit: "FRACTION", evidence_ref: `${runId}@${revision}#HISTORICAL/metrics/NET_RETURN_FRACTION` },
});

describe("S7-B1 · review request (S7-1, DX-202, DX-203)", () => {
  it("refuses 409 REVIEW_EVIDENCE_NOT_READY with the reads and writes nothing when no scoped run has AVAILABLE evidence", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const { xpt } = await batch(h, sessionId);
    const before = counts(h);
    const refused = await rejection(h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope: { experiment_id: xpt.experiment_id }, idempotency_key: key() }));
    expect(refused).toMatchObject({ code: "REVIEW_EVIDENCE_NOT_READY", status: 409 });
    expect(refused.details?.evidence_read).toEqual([RUN_A_W2, RUN_A_W3].map((runId) => ({ run_id: runId, revision: null, readiness: "NOT_READABLE", availability_state: null })));
    expect(counts(h)).toEqual(before);
    expect(h.worker.kicks).toBe(0);
    // No run bound at all: refused before any read.
    const bare = await batch(h, sessionId, false);
    const calls = h.hub.calls.length;
    const none = await rejection(h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope: { experiment_id: bare.xpt.experiment_id }, idempotency_key: key() }));
    expect(none).toMatchObject({ code: "REVIEW_EVIDENCE_NOT_READY", details: { evidence_read: [] } });
    expect(h.hub.calls.length).toBe(calls);
  });

  it("opens one REVIEW task on the turn worker, never a QuantBT run, replays a double click and invalidates the snapshot (REVIEW_CHANGED)", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const { xpt } = await batch(h, sessionId);
    h.hub.runs.set(RUN_A_W2, { revision: REV_1, value: "0.020" });
    const body = { session_id: sessionId, scope: { experiment_id: xpt.experiment_id }, idempotency_key: key() };
    const before = counts(h);
    const receipt = await h.reviews.request({ actorUserId: USER }, WS, body);
    expect(memory.AiNativeReviewAttemptReceiptSchema.parse(receipt)).toMatchObject({ ordinal: 1, state: "GENERATING", quantbt_runs_created: 0, replayed: false });
    expect(counts(h)).toMatchObject({ attempts: 1, tasks: before.tasks + 1, turns: before.turns + 2, outbox: before.outbox + 1, commands: before.commands,
      approvals: before.approvals, records: 0 });
    const task = h.sessions.state.tasks[receipt.task_id];
    expect(task).toMatchObject({ kind: "REVIEW", state: "RUNNING" });
    const userTurn = Object.values(h.sessions.state.turns).find((turn) => turn.task_id === receipt.task_id && turn.role === "USER")!;
    expect(userTurn.client_message_id).toBe(`rvw.${receipt.review_id}`);
    // The current USER action carries executable review intent, never retained task data.
    expect(userTurn.text).toContain(`Request review · experiment ${xpt.experiment_id}`);
    for (const runId of h.store.state.attempts[0].scope.run_ids) expect(userTurn.text).toContain(runId);
    expect(userTurn.text).toContain("Read canonical evidence for this review scope, then use reviews.submit");
    expect(userTurn.text).toContain("After its committed receipt arrives");
    expect(userTurn.text).toContain("Do not approve, dispatch or rerun QuantBT");
    expect(userTurn.text).toContain("do not accept findings or upgrade claims");
    expect(userTurn.text).toContain("Missing evidence is an absence, never an invented value");
    // The compiled tool block of a REVIEW attempt is the REVIEW subset (reviews.submit included), so it differs from the mode subset.
    const attempt = Object.values(h.sessions.state.attempts).find((row) => row.turn_id === receipt.turn_id)!;
    const toolBlock = (attempt.context_plan as { plan: { blocks: Array<{ kind: string; digest: string }> } }).plan.blocks.find((block) => block.kind === "TRUSTED_RUNTIME_REFERENCE")!;
    const digestOf = (tools: ReturnType<typeof toolsForMode>) => sha256Digest(canonicalJson(tools.map((tool) => ({ name: tool.name, effect_class: tool.effect_class,
      arguments_schema_ref: tool.arguments_schema_ref })).sort((l, r) => (l.name < r.name ? -1 : l.name > r.name ? 1 : 0))));
    expect(toolBlock.digest).toBe(digestOf(toolsForMode("BUILD", "REVIEW")));
    expect(toolBlock.digest).not.toBe(digestOf(toolsForMode("BUILD")));
    const invalidated = h.sessions.state.events.filter((event) => event.type === "snapshot.invalidated").at(-1)!;
    expect(invalidated.payload).toMatchObject({ reason_code: "REVIEW_CHANGED" });
    expect(h.worker.kicks).toBe(1);
    expect(h.store.state.attempts[0]).toMatchObject({ scope_key: `experiment:${xpt.experiment_id}`, evidence_read: expect.arrayContaining([
      { run_id: RUN_A_W2, revision: REV_1, readiness: "COMPLETE", availability_state: "AVAILABLE" }]) });
    const again = await h.reviews.request({ actorUserId: USER }, WS, body);
    expect(again).toEqual({ ...receipt, replayed: true });
    expect(h.store.state.attempts).toHaveLength(1);
    expect(h.worker.kicks).toBe(1);
    expect((await h.reviews.get({ actorUserId: USER }, WS, receipt.review_id)).body).toMatchObject({ state: "GENERATING", output: null, ordinal: 1 });
    // Busy rule: the review task is running.
    expect((await rejection(h.reviews.request({ actorUserId: USER }, WS, { ...body, idempotency_key: key() }))).code).toBe("AI_NATIVE_TASK_BUSY");
  });

  it("shows FAILED_PROVIDER, still serves the readout, retries as ordinal 2 and stops at the per-scope cap", async () => {
    const h = harness({ limit: 2 });
    const sessionId = await newSession(h);
    const { xpt } = await batch(h, sessionId);
    h.hub.runs.set(RUN_A_W2, { revision: REV_1, value: "0.020" });
    const scope = { experiment_id: xpt.experiment_id };
    const first = await h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope, idempotency_key: key() });
    settleTurn(h, first.turn_id, "FAILED");
    expect((await h.reviews.get({ actorUserId: USER }, WS, first.review_id)).body).toMatchObject({ state: "FAILED_PROVIDER", state_reason_code: "REVIEW_TURN_FAILED" });
    const readout = (await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body;
    expect(readout.review).toMatchObject({ state: "FAILED_PROVIDER", review_id: first.review_id, budget: { used: 1, limit: 2 } });
    expect("counts" in readout.ran && readout.ran.counts).toMatchObject({ planned_nodes: 6, reused_nodes: 2 });
    const second = await h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope, idempotency_key: key() });
    expect(second.ordinal).toBe(2);
    const retryTurn = Object.values(h.sessions.state.turns).find((turn) => turn.task_id === second.task_id && turn.role === "USER")!;
    expect(retryTurn.text).toContain(`Retry review (attempt 2) · experiment ${xpt.experiment_id}`);
    expect(retryTurn.text).toContain("then use reviews.submit to store source-checked proposed findings");
    expect(retryTurn.text).toContain("Do not approve, dispatch or rerun QuantBT");
    settleTurn(h, second.turn_id, "FAILED");
    const before = counts(h);
    const capped = await rejection(h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope, idempotency_key: key() }));
    expect(capped).toMatchObject({ code: "REVIEW_BUDGET_EXHAUSTED", status: 409, details: { budget: { used: 2, limit: 2 } } });
    expect(counts(h)).toEqual(before);
    expect(h.experiments.state.commands).toHaveLength(0);
  });

  it("refuses a scope it cannot bind (422 REVIEW_SCOPE_INVALID), a foreign session (404) and answers 404 with the flag off", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const other = await newSession(h);
    const { xpt } = await batch(h, other);
    for (const scope of [{ run_ids: [RUN_FOREIGN] }, { experiment_id: xpt.experiment_id }, { node_id: newAiNativeId("nod") }, {}]) {
      expect((await rejection(h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope, idempotency_key: key() }))).code, JSON.stringify(scope))
        .toBe("REVIEW_SCOPE_INVALID");
    }
    expect((await rejection(h.reviews.request({ actorUserId: "usr_reviews_other" }, WS, { session_id: sessionId, scope: { run_ids: [RUN_A_W1] }, idempotency_key: key() }))).status)
      .toBe(404);
    const pinned = await newSession(h, [{ ref_kind: "ALPHA", ref: ALPHA_ID }, { ref_kind: "RUN", ref: RUN_A_W1 }]);
    h.hub.runs.set(RUN_A_W1, { revision: REV_1, value: "0.031" });
    const receipt = await h.reviews.request({ actorUserId: USER }, WS, { session_id: pinned, scope: { run_ids: [RUN_A_W1] }, idempotency_key: key() });
    expect(h.store.state.attempts.find((row) => row.review_id === receipt.review_id)?.scope_key).toBe(`runs:${RUN_A_W1}`);
    const off = harness({ reviews: false });
    expect((await rejection(off.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope: { run_ids: [RUN_A_W1] }, idempotency_key: key() }))))
      .toMatchObject({ code: "AI_NATIVE_REVIEWS_NOT_ENABLED", status: 404 });
  });
});

describe("S7-B1 · reviews.submit and derived state (S7-2, DX-204)", () => {
  async function reviewing(h: Harness) {
    const sessionId = await newSession(h);
    const { xpt } = await batch(h, sessionId);
    h.hub.runs.set(RUN_A_W2, { revision: REV_1, value: "0.020" });
    h.hub.runs.set(RUN_A_W3, { revision: REV_1, value: "0.011" });
    const receipt = await h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope: { experiment_id: xpt.experiment_id }, idempotency_key: key() });
    const scope = { actorUserId: USER, workspaceId: WS, sessionId, taskId: receipt.task_id, taskKind: "REVIEW" as const, turnId: receipt.turn_id,
      pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA_ID }] as AiNativeContextRef[] };
    return { sessionId, receipt, scope };
  }
  const args = (observations: MemoryObservationArgument[]) => ({ alpha_id: ALPHA_ID, observations, assessment: null, keep: [{ text: "a.w2 is positive", refs: ["new:0"] }],
    limits: [{ text: "two windows only", refs: [RUN_A_W3] }], next_test: null, decision: null });

  it("refuses the whole submission when one item fails (unresolvable ref, value mismatch) and writes nothing", async () => {
    const h = harness();
    const { scope } = await reviewing(h);
    const good = observation(RUN_A_W2, REV_1, "0.020", "w2");
    const unresolvable = await rejection(h.proposals.submitReview(scope, args([good, { ...observation(RUN_FOREIGN, REV_1, "0.1", "w1") }])));
    expect(unresolvable).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE", status: 422 });
    const mismatch = await rejection(h.proposals.submitReview(scope, args([good, observation(RUN_A_W3, REV_1, "0.5", "w3")])));
    expect(mismatch).toMatchObject({ code: "FINDING_VALUE_MISMATCH", details: { field_path: "observations[1].value", check: "VALUE_MATCH" } });
    const stale = await rejection(h.proposals.submitReview(scope, args([observation(RUN_A_W2, REV_2, "0.020", "w2")])));
    expect(stale.code).toBe("FINDING_REVISION_STALE");
    expect([h.profiles.state.records.length, h.store.state.outputs.length]).toEqual([0, 0]);
    expect((await rejection(h.proposals.submitReview({ ...scope, taskKind: "CHAT" }, args([good])))).code).toBe("REVIEW_SCOPE_INVALID");
  });

  it("accepts one submission per attempt (AGENT / PROPOSED rows, one output), READY once the turn completes, STALE after a newer revision", async () => {
    const h = harness();
    const { sessionId, receipt, scope } = await reviewing(h);
    const outcome = await h.proposals.submitReview(scope, args([observation(RUN_A_W2, REV_1, "0.020", "w2")]));
    expect(outcome.card).toMatchObject({ kind: "MEMORY_PROPOSAL", review_id: receipt.review_id, records: [{ kind: "OBSERVATION", review_status: "PROPOSED" }] });
    expect(h.profiles.state.records).toHaveLength(1);
    expect(h.profiles.state.records[0]).toMatchObject({ author_source: "AGENT", body: { review_status: "PROPOSED" } });
    expect(h.store.state.outputs).toHaveLength(1);
    expect((await rejection(h.proposals.submitReview(scope, args([observation(RUN_A_W2, REV_1, "0.020", "w2")])))).code).toBe("REVIEW_ALREADY_SUBMITTED");
    expect((await h.reviews.get({ actorUserId: USER }, WS, receipt.review_id)).body.state).toBe("GENERATING");
    settleTurn(h, receipt.turn_id, "COMPLETED");
    const ready = (await h.reviews.get({ actorUserId: USER }, WS, receipt.review_id)).body;
    expect(ready).toMatchObject({ state: "READY", output: { observation_ids: [h.profiles.state.records[0].record_id], prose: "UNVERIFIED",
      keep: [{ text: "a.w2 is positive", refs: [h.profiles.state.records[0].record_id] }] } });
    expect(memory.AiNativeReviewAttemptSchema.safeParse(ready).success).toBe(true);
    // A newer evidence revision persisted after the attempt read it.
    const card = contract.AiNativeEvidenceCardSchema.parse({ kind: "EVIDENCE", source_kind: "FIXTURE", run_id: RUN_A_W2, workspace_id: WS, revision: REV_2, etag: null,
      readiness: "COMPLETE", availability: { state: "AVAILABLE", reason_code: null }, as_of_utc_ms: h.clock.t + 1_000, read_at_utc_ms: h.clock.t + 1_000,
      data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null }, claims: "NOT_READ", open_path: `/research/quantbt/runs/${RUN_A_W2}/evidence` });
    await h.sessions.withActor({ actorUserId: USER }, "write", (tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
      payload: { tool_call_id: "tc_reviews01", outcome: "SUCCEEDED", summary: "evidence read", card } }], h.clock.now()));
    expect((await h.reviews.get({ actorUserId: USER }, WS, receipt.review_id)).body).toMatchObject({ state: "STALE", state_reason_code: "EVIDENCE_REVISION_CHANGED",
      output: { prose: "UNVERIFIED" } });
    expect((await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body.review).toMatchObject({ state: "STALE", stale_reason: "EVIDENCE_REVISION_CHANGED" });
  });
});

// S7-B2-F1 (BR-92): REVIEW packs and the REVIEW tool subset are live for reviews under context v1.
describe("S7-B2-F1 · review turns under FEATURE_AI_NATIVE_CONTEXT_V1 (BR-92)", () => {
  const contextConfig = (v1: boolean) => ({ FEATURE_AI_NATIVE_CONTEXT_V1: v1 ? "true" : "false", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
    FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true" });
  async function reviewTurn(v1: boolean) {
    const h = harness();
    const planner = new AiNativeContextPlanner(new AiNativeContextMemoryStore(h.sessions, h.profiles, h.experiments), contextConfig(v1) as never);
    const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
      AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 100 };
    const reviews = new AiNativeReviewsService(h.store, h.clock, new AiNativeEvidenceFindingCheck(h.hub, config as never, h.clock), new AiNativeEventsFanout(),
      { kick() {} } as never, config as never, planner);
    const sessionId = await newSession(h);
    const { xpt } = await batch(h, sessionId);
    h.hub.runs.set(RUN_A_W2, { revision: REV_1, value: "0.020" });
    const receipt = await reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope: { experiment_id: xpt.experiment_id }, idempotency_key: key() });
    const attempt = Object.values(h.sessions.state.attempts).find((row) => row.turn_id === receipt.turn_id)!;
    return { h, planner, sessionId, receipt, plan: attempt.context_plan as Record<string, unknown> & { plan: ContextDeliveryPlanV1 } };
  }
  const submit = (alphaId: string) => ({ name: "reviews.submit", arguments_complete: true, arguments: { alpha_id: alphaId, observations: [], assessment: null,
    keep: [{ text: "a.w2 is positive", refs: [RUN_A_W2] }], limits: [], next_test: null, decision: null } });

  it("a v1 review turn carries the REVIEW pack refs and subset; reviews.submit is offered there and refused TOOL_NOT_IN_TASK_SUBSET in a CHAT task", async () => {
    const { h, planner, sessionId, plan } = await reviewTurn(true);
    const reviewPacks = selectPacks({ contextV1: true, taskKind: "REVIEW", route: null, hasOutcomeUnknownCommand: false });
    expect(plan.plan.instruction_pack_ref).toBe("core-policy:0.2.0");
    expect(plan.plan.blocks.filter((block) => block.kind === "APPROVED_SKILL").map((block) => block.ref)).toEqual(reviewPacks.skills.map((pack) => pack.ref));
    expect(reviewPacks.skills.length).toBeGreaterThan(0);
    expect(plan).toMatchObject({ task_kind: "REVIEW", context: { skill_refs: reviewPacks.skills.map((pack) => pack.ref) },
      compaction: { state: "NONE", reason: "NOTHING_DROPPED" /* S10-B2 (F10-04): a review turn evaluates compaction like a chat turn */ } });
    const subset = plan.tool_subset as { ref: string; names: string[] };
    expect(subset.ref).toMatch(/^tool_catalog:review:[0-9a-f]{16}$/);
    expect(subset.names).toEqual(toolsForTask("REVIEW", "BUILD", contextConfig(true)).map((tool) => tool.name));
    expect(subset.names).toContain("reviews.submit");
    expect(h.sessions.state.checkpoints.filter((row) => row.kind === "COMPACTION")).toHaveLength(0);

    const check = checkToolCall(submit(ALPHA_ID), "BUILD");
    expect(check.ok).toBe(true);
    expect(checkAttemptSubset(check, plan)).toBe(check);
    const session = (await h.sessions.withSystem((tx) => tx.getSession(sessionId)))!;
    const context = (await h.sessions.withSystem((tx) => tx.getContext(sessionId, session.context_revision)))!;
    const chat = await planner.withUnit({ actorUserId: USER }, "read", (unit) => planner.prepare(unit, { session, context, taskKind: "CHAT", mode: "BUILD",
      currentMessage: "and now?", currentTaskId: null, previousAttempt: null }));
    expect(chat.tools.map((tool) => tool.name)).not.toContain("reviews.submit");
    expect(checkAttemptSubset(check, chat.precompiled.extra)).toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_SUBSET" });
  });

  it("flag off: the review turn keeps the ANX-01 compile (core-policy:0.1.0, the REVIEW mode tools, no recorded subset)", async () => {
    const { plan } = await reviewTurn(false);
    expect(Object.keys(plan).sort()).toEqual(["fixture", "plan", "retained_turn_ids", "token_estimates"]);
    expect(plan.plan.instruction_pack_ref).toBe("core-policy:0.1.0");
    expect(plan.plan.blocks.map((block) => block.kind)).not.toContain("APPROVED_SKILL");
    expect(plan.plan.blocks.find((block) => block.kind === "TRUSTED_RUNTIME_REFERENCE")!.ref).toBe("tool_catalog:anx01");
  });
});
