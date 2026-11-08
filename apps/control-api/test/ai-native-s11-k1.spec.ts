/**
 * S11-K1 · RAG / context / profile / budget audit fixes (wave 5), no database.
 *
 * - R1 (A: §4.2 / A:208 / A:212, audit 4.4 / 4.7): the reasoning pipeline is
 *   reached by a real path, the `research.diagnose` gateway tool (context v1
 *   ANALYSIS / EXPERIMENT / REVIEW), run through the real gateway with a
 *   scripted test adapter: scope → retrieval plan with failed / rejected /
 *   contradicting evidence → comparability → evidence packs → verdicts.
 * - R2 (audit 4.5): open hypotheses and rivals with sources and scope in the
 *   profile; pending is never a fact, a test not run is never "false"; a
 *   branch child reads the same hypotheses (nothing reset).
 * - R3 (audit 4.11): a versioned alpha / branch context block (brief, core,
 *   decisions, hypotheses, branch, scope) in the compiled plan and the ledger,
 *   under the causal rule, never another user's brief, rebuilt on an alpha
 *   switch, re-rendered by the materializer's rules.
 * - audit 5.3: the request's budget_ref names the recorded budget authorities.
 * - C-L8: the evidence cache reuses sealed reads only and honours the full-Hub
 *   ETag.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { AgentBridgePort, BridgeEvent, BridgeRequest, CancelReason, ContextDeliveryPlanV1, InteractionResult, ToolResult, TurnHandle } from "../src/ai-native/bridge/contract";
import { BRIDGE_REF_PATTERN } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { ALPHA_CONTEXT_REF_PREFIX, alphaContextBlock, alphaContextOfPlan, readAlphaContext } from "../src/ai-native/context/alpha-context";
import { ANX01_BUDGET_REF, budgetAuthorityOf, budgetRefOf, resolveBudgetRef } from "../src/ai-native/context/budget-ref";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import type { ContextLedger } from "../src/ai-native/context/context-ledger";
import type { ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { contextEvidence, diagnose, diagnoseHypothesis } from "../src/ai-native/context/diagnose";
import { AI_NATIVE_EVIDENCE_CACHE_LIMITS, CachedEvidenceReader, hubVersionOf, reusableHub } from "../src/ai-native/context/evidence-cache-reader";
import { AiNativeEvidenceReadError, type AiNativeEvidenceRead, type AiNativeEvidenceReader, type AiNativeEvidenceReadInput } from "../src/ai-native/context/evidence-reader";
import { DIAGNOSTIC_INTENTS, DIAGNOSTIC_QUESTIONS, comparabilityFromAxes } from "../src/ai-native/context/reasoning";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import {
  anx01ToolCandidates,
  checkToolCall,
  checkToolFlags,
  toolOfferedInTask,
  toolsForConfig,
  toolsForMode,
  toolsForTask,
} from "../src/ai-native/gateway/policy";
import { AI_NATIVE_READ_VIEWS_GATE, readViewsGateFor } from "../src/ai-native/gateway/read-gate";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import { AI_NATIVE_MEMORY_TOOL_SERVICES } from "../src/ai-native/memory/memory.tools";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { reviewFallbackTools } from "../src/ai-native/memory/reviews.service";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { hypothesisKey, projectHypotheses } from "../src/ai-native/profile/hypotheses";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import type { ProfileRecordRow } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { blockEgressClass, classesOfPlan, toolEgressClass } from "../src/ai-native/provider/egress-classes";
import { renderBlocks } from "../src/ai-native/provider/materialize/render";
import { canonicalJson } from "../src/ai-native/context/canonical";
import type { ResearchEvidenceHubResponse } from "../src/research/evidence.contract";
import { AiNativeAlphaProfileSchema, AiNativeEventSchema, AiNativeReadReceiptSchema, type AiNativeContextRef, type AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AttemptRow, TaskKind } from "../src/ai-native/session.store";
import { openApiValidator } from "./research-rf05-openapi";

const WS = "ws_s11k1_a";
const USER = { actorUserId: "usr_s11k1_a" };
const OTHER = { actorUserId: "usr_s11k1_b" };
const ALPHA = "alpha-k1";
const ALPHA_B = "alpha-k1-b";
const RUN_A = `rrun_${"a1".repeat(16)}`;
const RUN_B = `rrun_${"b2".repeat(16)}`;
const ON = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true",
  FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true",
  FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true",
  FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
  AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: 5, AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS: 300_000, AI_NATIVE_PREVIEW_ALLOWANCE: 30, AI_NATIVE_PROBE_ALLOWANCE: 3,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
};
type Flags = Record<string, string | number>;
const SCOPE = { lane: "HISTORICAL" as const, window: "w1", fold: null };
const OTHER_SCOPE = { lane: "HISTORICAL" as const, window: "w2", fold: null };

class StepClock extends AiNativeClock {
  t = 1_790_000_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

/** A hand-driven bridge (the gateway spec's pattern): one scripted step per stream call; it records each request. */
class ScriptedBridge implements AgentBridgePort {
  readonly submittedTools: ToolResult[][] = [];
  readonly requests: BridgeRequest[] = [];
  private step = 0;

  constructor(private readonly steps: Array<(handle: TurnHandle) => BridgeEvent[]>) {}

  async getCapabilities() {
    return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8"));
  }

  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    this.requests.push(req);
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }

  async *streamTurn(handle: TurnHandle): AsyncIterable<BridgeEvent> {
    const events = this.steps[this.step]?.(handle) ?? [];
    this.step += 1;
    for (const event of events) yield event;
  }

  async submitToolResults(_handle: TurnHandle, results: readonly ToolResult[]) {
    this.submittedTools.push([...results]);
    return { accepted: true as const, duplicate: false };
  }

  async submitInteractionResult(_handle: TurnHandle, _result: InteractionResult) {
    return { accepted: true as const, duplicate: false };
  }

  async cancelModelTurn(_handle: TurnHandle, reason: CancelReason) {
    return { requested_by: reason, provider_stop: "CONFIRMED" as const, quantbt_effect: "NONE_MODEL_TURN_ONLY" as const, partial_usage_receipt_id: null };
  }

  async getTurnStatus() {
    return { state: "UNKNOWN" as const, last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
  }

  async resumeTurn(req: BridgeRequest): Promise<TurnHandle> {
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
}

function ev<T extends BridgeEvent["type"]>(handle: TurnHandle, sequence: number, type: T, payload: Extract<BridgeEvent, { type: T }>["payload"], stepIndex = 0): BridgeEvent {
  return { schema_version: "ai_native.agent_bridge.event.v1", event_id: `evt_s11k1_${sequence}`, turn_id: handle.turnId, attempt_id: handle.attemptId,
    sequence, step_index: stepIndex, type, payload } as BridgeEvent;
}

const started = (handle: TurnHandle, sequence: number, stepIndex = 0, continuation: "NONE" | "TOOL_RESULTS" = "NONE") =>
  ev(handle, sequence, "turn.started", { model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
    provider_request_ref: `preq_${sequence}`, continuation_of: continuation }, stepIndex);

/** One attempt that calls `name` once (test adapter: scripted model events only) and completes after the tool result. */
function toolBridge(name: string, args: Record<string, unknown>) {
  return new ScriptedBridge([
    (h) => [started(h, 1), ev(h, 2, "tool.call.completed", { tool_call_id: "tc_s11k1_1", name, arguments: args, arguments_complete: true }),
      ev(h, 3, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_s11k1_1"], pending_interaction_id: null,
        final_usage_receipt_id: null, notices: [] })],
    (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null,
      final_usage_receipt_id: null, notices: [] }, 1)],
  ]);
}

function harness(options: { flags?: Flags; bridge?: AgentBridgePort } = {}) {
  const config: Flags = { ...ON, ...options.flags };
  const store = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const actor of [USER, OTHER]) {
    store.addMember(WS, actor.actorUserId);
    profiles.addMember(WS, actor.actorUserId);
    experiments.addMember(WS, actor.actorUserId);
  }
  const contextStore = new AiNativeContextMemoryStore(store, profiles, experiments);
  const planner = new AiNativeContextPlanner(contextStore, config as never);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const profileService = new AiNativeProfileService(profiles, clock, undefined, config as never);
  const tables = new AiNativeMemoryTablesMemoryStore(store, profiles, experiments);
  const services = {
    proposals: new AiNativeMemoryProposalsService(tables, clock, null, config as never),
    readouts: new AiNativeReadoutService(tables, clock, config as never),
    profiles: profileService,
  };
  const readers = { get: <T>(token: symbol): T | null => (token === AI_NATIVE_MEMORY_TOOL_SERVICES ? services as T
    : token === AI_NATIVE_READ_VIEWS_GATE ? readViewsGateFor(config as never) as T : null) };
  const tools = new AiNativeToolExecutor(null, readers);
  const bridge = options.bridge ?? toolBridge("research.read_session_context", {});
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, null, config as never);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, config as never);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, config as never, null, planner);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const session = async (pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA }], actor = USER) =>
    (await sessions.create(actor, { workspace_id: WS, mode: "ASK", initial_context: { refs: pins }, idempotency_key: key("create") }, WS)).session.session_id;
  const revision = async (sessionId: string, actor = USER) => (await sessions.snapshot(actor, sessionId, null)).body.context.revision;
  const send = async (sessionId: string, text: string, action?: string, actor = USER) => messages.send(actor, sessionId, {
    client_message_id: key("msg"), idempotency_key: key("send"), text, mode: "ASK", context_revision: await revision(sessionId, actor),
    ...(action ? { action_id: action as never } : {}),
  });
  const patch = async (sessionId: string, change: { pin?: AiNativeContextRef[]; unpin?: AiNativeContextRef[] }) =>
    sessions.patchContext(USER, sessionId, { expected_revision: await revision(sessionId), ...change });
  const attempt = (attemptId: string) => store.state.attempts[attemptId] as AttemptRow;
  const contextPlan = (attemptId: string) => attempt(attemptId).context_plan as Record<string, unknown> & { plan: ContextDeliveryPlanV1; context_ledger: ContextLedger };
  const activity = async (sessionId: string) => (await sessions.activity(USER, sessionId, { after_seq: 0, limit: 200 })).body.items as AiNativeEvent[];
  const prepare = async (sessionId: string, taskKind: TaskKind, actor = USER) => contextStore.withActor(actor, "read", async (unit) => {
    const row = (await unit.session.getSession(sessionId))!;
    const context = (await unit.session.getContext(sessionId, row.context_revision))!;
    return planner.prepare(unit, { session: row, context, taskKind, mode: "ASK", currentMessage: "question", currentTaskId: null, previousAttempt: null });
  });
  /** Profile rows written straight to the profile store (fixture rows; the service's own write rules are covered by the S2 / S10 specs). */
  const record = async (row: Omit<ProfileRecordRow, "workspace_id" | "author_user_id" | "author_source" | "created_at_utc_ms"> & Partial<ProfileRecordRow>) =>
    profiles.withActor({ actorUserId: USER.actorUserId, workspaceId: WS }, "write", async (tx) => {
      const full: ProfileRecordRow = { workspace_id: WS, author_user_id: USER.actorUserId, author_source: "USER", created_at_utc_ms: clock.now(), ...row };
      await tx.insertRecord(full);
      return full;
    });
  const brief = async (sessionId: string, fields: { question?: string | null; data?: string | null; keep_unchanged?: string | null; scope?: string | null }, owner = USER) =>
    store.withSystem(async (tx) => {
      const seq = ((await tx.briefRevisions!(sessionId, 1))[0]?.seq ?? 0) + 1;
      await tx.insertBriefRevision!({ brief_revision_id: newAiNativeId("sbr"), workspace_id: WS, session_id: sessionId, seq, question: fields.question ?? null,
        data: fields.data ?? null, keep_unchanged: fields.keep_unchanged ?? null, scope: fields.scope ?? null, author_user_id: owner.actorUserId, created_at_utc_ms: clock.now() });
    });
  return { config, store, profiles, experiments, contextStore, planner, clock, profileService, services, tools, bridge, gateway, worker, sessions, messages, key,
    session, revision, send, patch, attempt, contextPlan, activity, prepare, record, brief };
}
type Harness = ReturnType<typeof harness>;

const observationBody = (recordId: string, runId: string, scope = SCOPE, present = true) => ({
  kind: "OBSERVATION", record_id: recordId, workspace_id: WS, alpha_id: ALPHA, run_id: runId, session_id: null, assertion: `observed on ${runId}`,
  value: present ? { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.10", unit: "ratio", evidence_ref: `${runId}@p13r1_${"c".repeat(64)}#HISTORICAL/registry/sharpe` } : null,
  method: null, scope, refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: runId }, receipt_read_at_utc_ms: 1_790_000_000_000 }],
  author: { actor_user_id: USER.actorUserId, source: "USER" }, review_status: "RECORDED", created_at_utc_ms: 1,
  check: present ? { method: "HUB_REVISION_MATCH", revision: `p13r1_${"c".repeat(64)}`, checked_at_utc_ms: 1_790_000_000_000 } : null,
});
const assessmentBody = (recordId: string, hypothesis: string, status: string, observationIds: string[], over: Record<string, unknown> = {}) => ({
  kind: "ASSESSMENT", record_id: recordId, workspace_id: WS, alpha_id: ALPHA, hypothesis, rivals: ["the cost model explains it"], observation_ids: observationIds,
  evidence_status: status, review_status: "RECORDED", reasoning_summary: "stored for the test", scope: SCOPE, refs: [],
  author: { actor_user_id: USER.actorUserId, source: "USER" }, created_at_utc_ms: 1, ...over,
});
const row = (body: Record<string, unknown>, at: number, source: "USER" | "AGENT" = "USER"): ProfileRecordRow => ({
  record_id: String(body.record_id), workspace_id: WS, alpha_id: ALPHA, kind: body.kind as ProfileRecordRow["kind"], run_id: (body.run_id as string | undefined) ?? null,
  session_id: null, body, author_user_id: USER.actorUserId, author_source: source, created_at_utc_ms: at,
});

/** Seeds a hypothesis with one supporting and one contradicting RECORDED assessment, a pending proposal and a retracted observation. */
async function seedHypotheses(h: Harness) {
  const ids = { o1: newAiNativeId("obs"), o2: newAiNativeId("obs"), o3: newAiNativeId("obs"), sup: newAiNativeId("asm"), con: newAiNativeId("asm"), pen: newAiNativeId("asm") };
  for (const [id, run] of [[ids.o1, RUN_A], [ids.o2, RUN_B], [ids.o3, RUN_A]] as const) {
    await h.record({ record_id: id, alpha_id: ALPHA, kind: "OBSERVATION", run_id: run, session_id: null, body: observationBody(id, run) });
  }
  await h.record({ record_id: ids.sup, alpha_id: ALPHA, kind: "ASSESSMENT", run_id: null, session_id: null,
    body: assessmentBody(ids.sup, "the gate timing is the edge", "SUPPORTED_IN_SCOPE", [ids.o1]) });
  await h.record({ record_id: ids.con, alpha_id: ALPHA, kind: "ASSESSMENT", run_id: null, session_id: null,
    body: assessmentBody(ids.con, "The gate  timing is the edge", "CONTRADICTED_IN_SCOPE", [ids.o2, ids.o3]) });
  await h.record({ record_id: ids.pen, alpha_id: ALPHA, kind: "ASSESSMENT", run_id: null, session_id: null, author_source: "AGENT",
    body: assessmentBody(ids.pen, "fees eat the signal", "SUPPORTED_IN_SCOPE", [ids.o1], { review_status: "PROPOSED", author: { actor_user_id: USER.actorUserId, source: "AGENT" } }) });
  await h.profiles.withActor({ actorUserId: USER.actorUserId, workspaceId: WS }, "write", (tx) =>
    tx.insertRetraction({ retraction_id: newAiNativeId("rtr"), workspace_id: WS, record_id: ids.o3, actor_user_id: USER.actorUserId, reason: "wrong window", at_utc_ms: h.clock.now() }));
  return ids;
}

// ================================================================ R1 · the pipeline (pure)

describe("S11-K1 · R1 the research reasoning pipeline (A: §4.2, A:208, A:212)", () => {
  it("prepares the six diagnostic questions, never forced into one dimension (A3-H: + PRIOR_ATTEMPTS, A3 §8.6)", () => {
    expect([...DIAGNOSTIC_INTENTS]).toEqual(["VERSION_IMPROVEMENT_WHY", "COST_VS_SIGNAL", "NO_FILL_CAUSE", "PARAMETER_SENSITIVITY", "PRIOR_ATTEMPTS", "DISCRIMINATING_NEXT_TEST"]);
    for (const intent of DIAGNOSTIC_INTENTS) expect(DIAGNOSTIC_QUESTIONS[intent].length).toBeGreaterThan(10);
    expect(comparabilityFromAxes({ intended_differences: ["parameters"], uncontrolled_differences: ["costs"], missing_axes: [] }).verdict).toBe("NOT_COMPARABLE");
    expect(comparabilityFromAxes({ intended_differences: ["parameters"], uncontrolled_differences: [], missing_axes: ["window"] }).verdict).toBe("UNKNOWN");
    expect(comparabilityFromAxes({ intended_differences: ["parameters"], uncontrolled_differences: [], missing_axes: [] }).verdict).toBe("COMPARABLE");
  });

  it("uses contradicting, failed, rejected and budget-skipped evidence; a proposal stays pending; a retracted observation counts for nothing", () => {
    const o1 = observationBody("obs_aaaaaaaaaaaaaaaaaaaa", RUN_A);
    const o2 = observationBody("obs_bbbbbbbbbbbbbbbbbbbb", RUN_B);
    const out = observationBody("obs_cccccccccccccccccccc", RUN_B, OTHER_SCOPE);
    const sup = assessmentBody("asm_aaaaaaaaaaaaaaaaaaaa", "gate timing", "SUPPORTED_IN_SCOPE", [o1.record_id]);
    const con = assessmentBody("asm_bbbbbbbbbbbbbbbbbbbb", "Gate timing", "CONTRADICTED_IN_SCOPE", [o2.record_id, out.record_id, "obs_dddddddddddddddddddd"]);
    const proposal = assessmentBody("asm_cccccccccccccccccccc", "fees", "SUPPORTED_IN_SCOPE", [o1.record_id], { review_status: "PROPOSED" });
    const records = [o1, o2, out, { record_id: "obs_dddddddddddddddddddd", kind: "OBSERVATION", retracted: true }, sup, con, proposal,
      { kind: "DECISION", record_id: "dcn_aaaaaaaaaaaaaaaaaaaa", decision: "REVISE", state: "ACCEPTED" },
      { kind: "DECISION", record_id: "dcn_bbbbbbbbbbbbbbbbbbbb", decision: "DEPRIORITIZE", state: "ACCEPTED" },
      { kind: "DECISION", record_id: "dcn_cccccccccccccccccccc", decision: "PAUSE", state: "PROPOSED" }];
    const mixed = diagnoseHypothesis(sup.record_id, records)!;
    expect(mixed.verdict).toBe("MIXED");
    expect(mixed.counts).toMatchObject({ supports: 1, contradicts: 1, out_of_scope: 1 });
    expect(mixed.excluded).toEqual([{ ref: "obs_dddddddddddddddddddd", reason: "RETRACTED" }]);
    const pending = diagnoseHypothesis(proposal.record_id, records)!;
    expect([pending.verdict, pending.counts.pending, pending.counts.supports]).toEqual(["PENDING", 1, 0]);
    const readout = { nodes: [
      { node_id: "nod_aaaaaaaaaaaaaaaaaaaa", state: "FAILED_BEFORE_ADMISSION", run_id: null },
      { node_id: "nod_bbbbbbbbbbbbbbbbbbbb", state: "SKIPPED", run_id: null, skip_reason: "RUN_BUDGET_EXHAUSTED" },
      { node_id: "nod_cccccccccccccccccccc", state: "ADMITTED", run_id: RUN_A }],
    comparisons: [{ window_key: "w1", baseline_node_key: "a.w1", candidate_node_key: "b.w1",
      comparability: { status: "CONFOUNDED", intended_differences: ["parameters"], uncontrolled_differences: ["costs"], missing_axes: [] } }] };
    const context = contextEvidence(records, readout);
    // A3-H (§8.6): the REVISE is rejected; the DEPRIORITIZE is counted apart (not prioritised is not refuted).
    expect(context.counts).toMatchObject({ failed_runs: 1, untested_budget: 1, rejected_candidates: 1, deprioritised: 1 });
    // A test not run for budget never refutes: with nothing counted it reads UNTESTED, never CONTRADICTED.
    const lonely = assessmentBody("asm_dddddddddddddddddddd", "lonely", "PENDING", [o1.record_id]);
    expect(diagnoseHypothesis(lonely.record_id, [o1, lonely])!.verdict).toBe("PENDING");
    const document = diagnose({ intent: "COST_VS_SIGNAL", alphaId: ALPHA, runIds: [RUN_A, RUN_B], baselineRunId: null,
      pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_A }], taskKind: "REVIEW",
      offered: (tool) => toolOfferedInTask("REVIEW", tool), profile: { records, hypotheses: null, truncated: false }, readout, hypothesisId: sup.record_id });
    expect(document.scope.unresolved).toEqual([{ ref: RUN_B, reason: "RUN_NOT_PINNED" }]);
    expect(document.retrieval.include).toEqual(["FAILED_RUNS", "REJECTED_CANDIDATES", "CONTRADICTING_EVIDENCE"]);
    expect(document.retrieval.complete_history).toBe(false);
    // REVIEW's subset has no read_evidence_bundle: the step is planned, marked not offered (DX-S11-C1-4).
    expect(document.retrieval.steps.find((step) => step.tool === "research.read_evidence_bundle")).toMatchObject({ offered: false, reason: "NOT_IN_TASK_SUBSET" });
    expect(document.retrieval.steps.find((step) => step.tool === "research.read_evidence")).toMatchObject({ offered: true, run_ids: [RUN_A] });
    expect(document.comparability).toEqual({ pairs: [expect.objectContaining({ status: "CONFOUNDED", verdict: "NOT_COMPARABLE", uncontrolled: ["costs"] })] });
    expect(document.other_questions).toHaveLength(5);
    expect(diagnose({ ...{ intent: "NO_FILL_CAUSE" as const, alphaId: ALPHA, runIds: [], baselineRunId: null, pinnedRefs: [], taskKind: "ANALYSIS" as const,
      offered: () => true, profile: { records: [], hypotheses: null, truncated: false }, readout: null, hypothesisId: null } }).comparability).toEqual({ absence: "NO_EXPERIMENT" });
  });
});

// ================================================================ R1 · catalog and gateway gate

describe("S11-K1 · R1 research.diagnose in the catalog: task kinds, flags, ANX-01 lists", () => {
  it("is offered to context v1 ANALYSIS / EXPERIMENT / REVIEW subsets only, needs CONTEXT_V1 + READOUT, and never reaches an ANX-01 catalog", () => {
    for (const kind of ["ANALYSIS", "EXPERIMENT", "REVIEW"] as const) {
      expect(toolsForTask(kind, "ASK", ON as never).map((tool) => tool.name), kind).toContain("research.diagnose");
      expect(toolsForTask(kind, "ASK", { ...ON, FEATURE_AI_NATIVE_READOUT: "false" } as never).map((tool) => tool.name), kind).not.toContain("research.diagnose");
    }
    for (const kind of ["CHAT", "AUTHORING"] as const) expect(toolsForTask(kind, "BUILD", ON as never).map((tool) => tool.name), kind).not.toContain("research.diagnose");
    for (const mode of ["ASK", "BUILD"] as const) {
      expect(toolsForMode(mode).map((tool) => tool.name)).not.toContain("research.diagnose");
      expect(toolsForMode(mode, "REVIEW").map((tool) => tool.name)).not.toContain("research.diagnose");
      expect(toolsForConfig(mode, ON, "ANALYSIS").map((tool) => tool.name)).not.toContain("research.diagnose");
      for (const list of anx01ToolCandidates(mode, "REVIEW")) expect(list.map((tool) => tool.name)).not.toContain("research.diagnose");
      expect(reviewFallbackTools(mode, ON).map((tool) => tool.name)).not.toContain("research.diagnose");
    }
    const call = { name: "research.diagnose", arguments: { alpha_id: ALPHA, intent: "COST_VS_SIGNAL" }, arguments_complete: true };
    expect(checkToolCall(call, "ASK", "CHAT")).toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_KIND" });
    const ok = checkToolCall(call, "ASK", "ANALYSIS");
    expect(ok).toMatchObject({ ok: true });
    expect(checkToolFlags(ok, { ...ON, FEATURE_AI_NATIVE_READOUT: "false" })).toMatchObject({ ok: false, failure_code: "TOOL_NOT_ENABLED" });
    expect(checkToolFlags(ok, { ...ON, FEATURE_AI_NATIVE_CONTEXT_V1: "false" })).toMatchObject({ ok: false, failure_code: "TOOL_NOT_ENABLED" });
    expect(checkToolCall({ ...call, arguments: { alpha_id: ALPHA, intent: "COST_VS_SIGNAL", text: "free" } }, "ASK", "ANALYSIS")).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    expect(toolEgressClass("research.diagnose")).toBe("PRIVATE_NOTES");
  });
});

describe("S11-K1 · R1 research.diagnose through the real gateway (test adapter)", () => {
  it("an ANALYSIS task's model call runs the pipeline on the stored profile: verdicts, failed / contradicting evidence, a profile READ_RECEIPT", async () => {
    const bridge = toolBridge("research.diagnose", { alpha_id: ALPHA, intent: "VERSION_IMPROVEMENT_WHY", run_ids: [RUN_A] });
    const h = harness({ bridge });
    const ids = await seedHypotheses(h);
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session([{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_A }]);
    const sent = await h.send(sessionId, "why is v2 better?", "analysis.request");
    expect(sent.task.kind).toBe("ANALYSIS");
    expect((h.contextPlan(sent.attempt.attempt_id).tool_subset as { names: string[] }).names).toContain("research.diagnose");
    await h.worker.drain();
    expect(spy).toHaveBeenCalledWith("research.diagnose", expect.anything(), expect.objectContaining({ taskKind: "ANALYSIS" }));
    const events = await h.activity(sessionId);
    for (const event of events) expect(AiNativeEventSchema.safeParse(event).success).toBe(true);
    const completed = events.find((event) => event.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({ name: "research.diagnose", outcome: "SUCCEEDED" });
    expect((completed?.payload as { card?: unknown }).card).toMatchObject({ kind: "READ_RECEIPT", operation_id: "aiNativeProfileGetV1", group: "workspace_profile",
      ref: { alpha_id: ALPHA }, indirect_evidence: false });
    const submitted = bridge.submittedTools[0]![0]!;
    if (submitted.outcome !== "SUCCEEDED") throw new Error("the tool result was not submitted as SUCCEEDED");
    const receipt = AiNativeReadReceiptSchema.parse((completed?.payload as { card?: unknown }).card);
    const cited = JSON.parse(submitted.output.content as string) as { kind: string; citation: unknown; content: string };
    expect(cited.kind).toBe("CITED_READ_RESULT");
    expect(cited.citation).toEqual({ operation_id: receipt.operation_id, ref: receipt.ref, receipt_read_at_utc_ms: receipt.read_at_utc_ms,
      complete: receipt.complete, truncated: receipt.truncated, continuation: receipt.continuation });
    expect(submitted.output.content!.length).toBeLessThanOrEqual(32_768);
    expect(typeof cited.content).toBe("string");
    const result = JSON.parse(cited.content) as Record<string, unknown> & {
      hypotheses: Array<{ hypothesis_id: string; verdict: string; counts: Record<string, number> }>; retrieval: { include: string[]; steps: Array<{ tool: string; offered: boolean }> } };
    expect(result.intent).toBe("VERSION_IMPROVEMENT_WHY");
    expect(result.retrieval.include).toEqual(["FAILED_RUNS", "REJECTED_CANDIDATES", "CONTRADICTING_EVIDENCE"]);
    expect(result.retrieval.steps.every((step) => step.offered)).toBe(true);
    // The open hypotheses are classified: the pending proposal stays PENDING; the gate-timing pair is settled (newest is CONTRADICTED, recorded) so not open.
    expect(result.hypotheses.find((item) => item.hypothesis_id === ids.pen)).toMatchObject({ verdict: "PENDING" });
    expect(result.hypotheses.some((item) => item.hypothesis_id === ids.con || item.hypothesis_id === ids.sup)).toBe(false);
  });

  it("the same call is refused at the gateway in a CHAT task (task kind) and on an unpinned alpha (pin), nothing read", async () => {
    const chat = harness({ bridge: toolBridge("research.diagnose", { alpha_id: ALPHA, intent: "COST_VS_SIGNAL" }) });
    const chatSpy = vi.spyOn(chat.tools, "execute");
    const chatSession = await chat.session();
    await chat.send(chatSession, "plain question");
    await chat.worker.drain();
    expect((await chat.activity(chatSession)).find((event) => event.type === "tool.call.completed")?.payload)
      .toMatchObject({ outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_KIND" });
    expect(chatSpy).not.toHaveBeenCalled();
    const unpinned = harness({ bridge: toolBridge("research.diagnose", { alpha_id: ALPHA_B, intent: "COST_VS_SIGNAL" }) });
    const sessionId = await unpinned.session();
    await unpinned.send(sessionId, "cost or signal?", "analysis.request");
    await unpinned.worker.drain();
    expect((await unpinned.activity(sessionId)).find((event) => event.type === "tool.call.completed")?.payload)
      .toMatchObject({ outcome: "DENIED", failure_code: "TOOL_REF_NOT_PINNED" });
  });

  // S12-P2B (QE-T052): the other two task kinds the gateway offers the tool to reach it through the same real path, with guidance selected.
  it("QE-T052 an EXPERIMENT task's model call reaches research.diagnose through the gateway with the guiding skill in its plan; a REVIEW plan offers it with readout_reviewer 1.1.0", async () => {
    const bridge = toolBridge("research.diagnose", { alpha_id: ALPHA, intent: "COST_VS_SIGNAL", run_ids: [RUN_A] });
    const h = harness({ bridge });
    await seedHypotheses(h);
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session([{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_A }]);
    const sent = await h.send(sessionId, "is it the cost or the signal?", "experiment.request");
    expect(sent.task.kind).toBe("EXPERIMENT");
    const plan = h.contextPlan(sent.attempt.attempt_id);
    expect((plan.tool_subset as { names: string[] }).names).toContain("research.diagnose");
    expect(plan.plan.blocks.map((block) => block.ref)).toContain("skill:structured_retrieval:1.1.0");
    await h.worker.drain();
    expect(spy).toHaveBeenCalledWith("research.diagnose", expect.anything(), expect.objectContaining({ taskKind: "EXPERIMENT" }));
    expect((await h.activity(sessionId)).find((event) => event.type === "tool.call.completed")?.payload).toMatchObject({ name: "research.diagnose", outcome: "SUCCEEDED" });
    const review = await h.prepare(sessionId, "REVIEW");
    expect(review.tools.map((tool) => tool.name)).toContain("research.diagnose");
    expect(review.precompiled.compiled.plan.blocks.map((block) => block.ref)).toContain("skill:readout_reviewer:1.2.0"); // A3-H: 1.1.0 → 1.2.0 (sixth intent)
  });
});

// ================================================================ R2 · open hypotheses and rivals

describe("S11-K1 · R2 open hypotheses and rivals with sources and scope (A: §4.2)", () => {
  it("groups by text and scope; pending, inconclusive and unrecorded proposals are open; a recorded verdict settles; rivals stay untested", () => {
    const o = (id: string) => row(observationBody(id, RUN_A), 1);
    const a = (id: string, hypothesis: string, status: string, at: number, over: Record<string, unknown> = {}, source: "USER" | "AGENT" = "USER") =>
      row(assessmentBody(id, hypothesis, status, ["obs_aaaaaaaaaaaaaaaaaaaa"], over), at, source);
    const rows = [
      o("obs_aaaaaaaaaaaaaaaaaaaa"),
      a("asm_aaaaaaaaaaaaaaaaaaaa", "gate timing", "PENDING", 10),
      a("asm_bbbbbbbbbbbbbbbbbbbb", "Gate   timing", "INCONCLUSIVE", 20, { rivals: ["Volatility regime"] }),
      a("asm_cccccccccccccccccccc", "gate timing", "SUPPORTED_IN_SCOPE", 30, { scope: OTHER_SCOPE }),
      a("asm_dddddddddddddddddddd", "fees eat it", "SUPPORTED_IN_SCOPE", 40, { review_status: "PROPOSED" }, "AGENT"),
      a("asm_eeeeeeeeeeeeeeeeeeee", "accepted proposal", "CONTRADICTED_IN_SCOPE", 50, { review_status: "PROPOSED" }, "AGENT"),
      a("asm_ffffffffffffffffffff", "retracted one", "PENDING", 60),
      a("asm_gggggggggggggggggggg", "the cost model explains it", "PENDING", 70),
    ];
    const projection = projectHypotheses(rows, new Set(["asm_ffffffffffffffffffff"]), new Set(["asm_eeeeeeeeeeeeeeeeeeee"]));
    const open = Object.fromEntries(projection.open_hypotheses.map((item) => [item.hypothesis_id, item]));
    expect(Object.keys(open).sort()).toEqual(["asm_bbbbbbbbbbbbbbbbbbbb", "asm_dddddddddddddddddddd", "asm_gggggggggggggggggggg"]);
    expect(open.asm_bbbbbbbbbbbbbbbbbbbb).toMatchObject({ open_reason: "INCONCLUSIVE", scope: SCOPE,
      sources: { assessment_ids: ["asm_bbbbbbbbbbbbbbbbbbbb", "asm_aaaaaaaaaaaaaaaaaaaa"], observation_ids: ["obs_aaaaaaaaaaaaaaaaaaaa"] } });
    expect(open.asm_dddddddddddddddddddd).toMatchObject({ open_reason: "PROPOSAL_NOT_RECORDED", review_status: "PROPOSED", author_source: "AGENT" });
    // The other-scope SUPPORTED record settles only its own scope; the accepted proposal is RECORDED and settled.
    expect(projection.open_hypotheses.some((item) => item.hypothesis_id === "asm_cccccccccccccccccccc" || item.hypothesis_id === "asm_eeeeeeeeeeeeeeeeeeee")).toBe(false);
    const assessed = projection.rivals.find((item) => item.of_hypothesis_id === "asm_dddddddddddddddddddd" && hypothesisKey(item.rival) === "the cost model explains it");
    expect(assessed).toMatchObject({ state: "ASSESSED", assessed_hypothesis_id: "asm_gggggggggggggggggggg", assessed_evidence_status: "PENDING" });
    // A supported hypothesis never refutes its rivals: the rival of the SUPPORTED other-scope record stays UNTESTED there.
    expect(projection.rivals.find((item) => item.of_hypothesis_id === "asm_cccccccccccccccccccc")).toMatchObject({ state: "UNTESTED", assessed_hypothesis_id: null });
    expect(projection.rivals.find((item) => item.rival === "Volatility regime")).toMatchObject({ of_hypothesis_id: "asm_bbbbbbbbbbbbbbbbbbbb", state: "UNTESTED" });
  });

  it("the profile read carries them with the readout flag (schema-valid, in the ETag); off, the S2 body is unchanged", async () => {
    const h = harness();
    const ids = await seedHypotheses(h);
    const { body } = await h.profileService.profile(USER, WS, ALPHA, undefined);
    expect(AiNativeAlphaProfileSchema.safeParse(body).success).toBe(true);
    expect(body.open_hypotheses?.map((item) => item.hypothesis_id)).toEqual([ids.pen]);
    expect(body.rivals?.find((item) => item.of_hypothesis_id === ids.pen)).toMatchObject({ state: "UNTESTED", sources: { assessment_ids: [ids.pen] } });
    expect(body.hypotheses_truncated).toBe(false);
    const off = new AiNativeProfileService(h.profiles, h.clock, undefined, { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "false" } as never);
    const plain = (await off.profile(USER, WS, ALPHA, undefined)).body;
    expect(Object.keys(plain)).not.toEqual(expect.arrayContaining(["open_hypotheses"]));
    expect("rivals" in plain || "hypotheses_truncated" in plain).toBe(false);
  });
});

// ================================================================ R3 · alpha / branch context

describe("S11-K1 · R3 the versioned alpha / branch context block (A: §4.3, §4.4)", () => {
  async function seedCore(h: Harness) {
    const idea = await h.profileService.createCoreEntry(USER, WS, ALPHA, { kind: "CORE_IDEA", text: "RSI exhaustion after delta spikes", refs: [], session_id: null, idempotency_key: h.key("core") });
    const invariant = await h.profileService.createCoreEntry(USER, WS, ALPHA, { kind: "INVARIANT", text: "never trade the first bar", refs: [], session_id: null, idempotency_key: h.key("core") });
    await h.profileService.approveCore(USER, WS, ALPHA, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [invariant.entry_id], idempotency_key: h.key("approve") });
    const decision = await h.profileService.createDecision(USER, WS, { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait for the out of sample window", refs: [], assessment_ids: [] });
    await h.profileService.acceptDecision(USER, WS, decision.record_id, { expected_profile_revision: null });
    return { idea, invariant, decision };
  }

  it("carries the latest brief, the approved core, accepted decisions and open hypotheses after the manifest, ledgered with its revisions", async () => {
    const h = harness();
    const { idea, invariant, decision } = await seedCore(h);
    const ids = await seedHypotheses(h);
    const sessionId = await h.session();
    await h.brief(sessionId, { question: "does the gate help?" });
    await h.brief(sessionId, { question: "does the gate help out of sample?", keep_unchanged: "entry rule" });
    const sent = await h.send(sessionId, "start", "analysis.request");
    const plan = h.contextPlan(sent.attempt.attempt_id);
    const kinds = plan.plan.blocks.map((block) => block.ref.split(":")[0]);
    const at = plan.plan.blocks.findIndex((block) => block.ref.startsWith(ALPHA_CONTEXT_REF_PREFIX));
    expect(at).toBeGreaterThan(-1);
    expect(kinds[at - 1]).toBe("context_manifest");
    const block = plan.plan.blocks[at]!;
    expect(block).toMatchObject({ kind: "UNTRUSTED_REFERENCE_DATA", stability: "PINNED_REVISION", sensitivity: "USER_PRIVATE" });
    expect(BRIDGE_REF_PATTERN.test(block.ref)).toBe(true);
    const payload = alphaContextOfPlan(plan)!;
    expect(alphaContextBlock(payload)).toMatchObject({ ref: block.ref, digest: block.digest }); // the materializer re-renders exactly this
    expect(payload.brief).toMatchObject({ seq: 2, question: "does the gate help out of sample?", keep_unchanged: "entry rule", text: "ADMITTED" });
    expect(payload.alphas).toEqual([expect.objectContaining({ alpha_id: ALPHA, accepted_decision_ids: [decision.record_id], open_hypothesis_ids: [ids.pen],
      core: expect.objectContaining({ revision_seq: 1, core_idea: { entry_id: idea.entry_id, text: idea.text }, invariants: [{ entry_id: invariant.entry_id, text: invariant.text }] }) })]);
    expect(payload.scope).toEqual({ mode: "CAUSAL", scope_id: null, seq: 0 });
    const entry = plan.context_ledger.entries.find((item) => item.inclusion === "ALPHA_CONTEXT");
    expect(entry).toMatchObject({ ref: block.ref, trust: "UNTRUSTED_DATA", scope: "USER_PRIVATE", cutoff: "SCOPE_RULE",
      depends_on: { brief_seq: 2, scope_seq: 0, core_revisions: [expect.stringMatching(/^crv_/)], profile_revisions: [expect.any(String)], branch_id: null } });
    expect(entry!.token_estimate).toBeGreaterThan(0);
    expect(blockEgressClass(block)).toBe("PRIVATE_NOTES");
    expect(classesOfPlan(plan).unknown).toEqual([]);
    // The materializer re-renders every block from its source and re-digests it (and the prefix fingerprint): the alpha block too.
    const row = h.attempt(sent.attempt.attempt_id);
    const context = await h.store.withSystem((tx) => tx.getContext(sessionId, h.store.state.tasks[sent.task.task_id]!.binding.context_revision));
    const classes = plan.plan.blocks.map((item) => blockEgressClass(item)!);
    const rendered = renderBlocks({ plan: plan.plan, contextPlan: plan, mode: "ASK", taskKind: "ANALYSIS", context, retained: [], currentMessage: "start",
      compactions: new Map(), prefixFingerprint: row.prefix_fingerprint }, classes);
    expect(rendered.blocks[at]).toMatchObject({ ref: block.ref, data_class: "PRIVATE_NOTES", content: canonicalJson(payload) });
    // A tampered payload is a digest mismatch, never a silent re-render.
    expect(() => renderBlocks({ plan: plan.plan, contextPlan: { ...plan, alpha_context: { ...payload, brief: null } }, mode: "ASK", taskKind: "ANALYSIS", context,
      retained: [], currentMessage: "start", compactions: new Map(), prefixFingerprint: row.prefix_fingerprint }, classes)).toThrow();
  });

  it("never carries another user's brief; an alpha switch rebuilds the block from the new pins; nothing to carry → no block", async () => {
    const h = harness();
    await seedCore(h);
    const foreign = await h.session([{ ref_kind: "ALPHA", ref: ALPHA }], OTHER);
    await h.brief(foreign, { question: "OTHER's private question" }, OTHER);
    const own = await h.session([]);
    const bare = await h.prepare(own, "ANALYSIS");
    expect(bare.precompiled.compiled.plan.blocks.some((block) => block.ref.startsWith(ALPHA_CONTEXT_REF_PREFIX))).toBe(false);
    expect(JSON.stringify(bare.precompiled.extra)).not.toContain("OTHER's private question");
    expect("alpha_context" in bare.precompiled.extra).toBe(false);
    await h.patch(own, { pin: [{ ref_kind: "ALPHA", ref: ALPHA }] });
    const first = alphaContextOfPlan((await h.prepare(own, "ANALYSIS")).precompiled.extra)!;
    expect(first.alphas.map((item) => item.alpha_id)).toEqual([ALPHA]);
    expect(first.brief).toBeNull();
    expect(JSON.stringify(first)).not.toContain("OTHER's private question");
    await h.patch(own, { unpin: [{ ref_kind: "ALPHA", ref: ALPHA }], pin: [{ ref_kind: "ALPHA", ref: ALPHA_B }] });
    const switched = await h.prepare(own, "ANALYSIS");
    // ALPHA_B has no profile and the session no brief / branch: the previous alpha's context is gone, not carried.
    expect(alphaContextOfPlan(switched.precompiled.extra)).toBeNull();
    expect(switched.precompiled.compiled.plan.blocks.some((block) => block.ref.startsWith(ALPHA_CONTEXT_REF_PREFIX))).toBe(false);
  });

  it("one causal rule: a text without a data time is refused under a bound cutoff (ids stay); the readout flag gates the profile parts", async () => {
    const h = harness();
    await seedCore(h);
    const sessionId = await h.session();
    await h.brief(sessionId, { question: "q" });
    const read = (causal: { mode: "CAUSAL" | "RETROSPECTIVE"; causalTask: boolean; cutoffUtcMs: number | null }, profileEnabled = true) =>
      h.contextStore.withActor(USER, "read", async (unit) => {
        const session = (await unit.session.getSession(sessionId))!;
        const context = (await unit.session.getContext(sessionId, session.context_revision))!;
        return readAlphaContext(unit, { session, pins: context.pinned_refs, manifest: context.manifest, scope: { mode: causal.mode, scope_id: null, seq: 0, inherited_from_branch_id: null },
          branch: null, causal, profileEnabled });
      });
    const bound = (await read({ mode: "CAUSAL", causalTask: true, cutoffUtcMs: 1_700_000_000_000 }))!;
    expect(bound.payload.brief).toMatchObject({ text: "NOT_ADMITTED", question: null });
    expect(bound.payload.alphas[0]!.core.core_idea).toMatchObject({ text: null });
    expect(bound.exclusions.map((item) => item.reason)).toEqual(["CUTOFF_UNKNOWN", "CUTOFF_UNKNOWN", "CUTOFF_UNKNOWN"]);
    expect((await read({ mode: "RETROSPECTIVE", causalTask: true, cutoffUtcMs: 1_700_000_000_000 }))!.payload.brief).toMatchObject({ text: "ADMITTED", question: "q" });
    const noProfile = (await read({ mode: "CAUSAL", causalTask: false, cutoffUtcMs: null }, false))!;
    expect(noProfile.payload.alphas).toEqual([]);
    expect(noProfile.payload.brief).toMatchObject({ question: "q" });
  });

  it("S12-P16 (F29): the plan binds the earliest cutoff of the pinned MARKET bindings; a causal task's notes go, ids stay; other kinds and an unbound pin are untouched", async () => {
    const h = harness();
    await seedCore(h);
    const early = `mkt_${"b".repeat(20)}`;
    const late = `mkt_${"c".repeat(20)}`;
    const open = `mkt_${"d".repeat(20)}`;
    const missing = `mkt_${"e".repeat(20)}`;
    h.store.state.market_cutoffs = [{ workspace_id: WS, binding_ref: early, cutoff_utc_ms: 1_700_000_000_000 }, { workspace_id: WS, binding_ref: late, cutoff_utc_ms: 1_800_000_000_000 },
      { workspace_id: WS, binding_ref: open, cutoff_utc_ms: null }, { workspace_id: "ws_other", binding_ref: missing, cutoff_utc_ms: 1_900_000_000_000 }];
    const pins = (...refs: string[]): AiNativeContextRef[] => [{ ref_kind: "ALPHA", ref: ALPHA }, ...refs.map((ref) => ({ ref_kind: "MARKET" as const, ref }))];
    const plan = async (sessionPins: AiNativeContextRef[], taskKind: TaskKind) => {
      const sessionId = await h.session(sessionPins);
      await h.brief(sessionId, { question: "q" });
      const { extra } = (await h.prepare(sessionId, taskKind)).precompiled;
      return { payload: alphaContextOfPlan(extra)!, scope: extra.evaluation_scope as { cutoff_utc_ms?: number } | undefined,
        exclusions: (extra.context_ledger as ContextLedger).exclusions.filter((row) => row.source === "ITEM").map((row) => row.reason) };
    };
    const bound = await plan(pins(late, early, open), "AUTHORING");
    expect(bound.scope?.cutoff_utc_ms).toBe(1_700_000_000_000);
    expect(bound.payload.brief).toMatchObject({ text: "NOT_ADMITTED", question: null });
    expect(bound.payload.alphas[0]!.core.core_idea).toMatchObject({ text: null });
    expect(bound.exclusions).toEqual(["CUTOFF_UNKNOWN", "CUTOFF_UNKNOWN", "CUTOFF_UNKNOWN"]);
    // ANALYSIS is not a causal kind; a binding without a cutoff binds nothing; no MARKET pin plans byte for byte what it did.
    expect((await plan(pins(early), "ANALYSIS")).payload.brief).toMatchObject({ text: "ADMITTED", question: "q" });
    const unbound = await plan(pins(open), "AUTHORING");
    expect(unbound.payload.brief).toMatchObject({ text: "ADMITTED", question: "q" });
    expect(unbound.scope).not.toHaveProperty("cutoff_utc_ms");
    expect((await plan(pins(), "AUTHORING")).scope).not.toHaveProperty("cutoff_utc_ms");
    // A pinned binding this workspace cannot read is a cutoff of 0, never an open one (fail closed).
    const unreadable = await plan(pins(open, missing), "AUTHORING");
    expect(unreadable.scope?.cutoff_utc_ms).toBe(0);
    expect(unreadable.payload.brief).toMatchObject({ text: "NOT_ADMITTED", question: null });
  });

  it("S12-P16 (F29): profiles.read under a bound cutoff is a typed DENIED refusal in a causal task; a retrospective scope, an open binding and other kinds still read", async () => {
    const h = harness();
    await seedCore(h);
    const context = (scope: ToolExecutionContext["evaluationScope"]): ToolExecutionContext => ({ contextRevision: 1, manifest: {} as never, pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA }],
      actorUserId: USER.actorUserId, workspaceId: WS, nowUtcMs: Date.now(), sessionId: `ses_${"a".repeat(20)}`, attemptId: "att_abcdefghijklmnopqrst", toolCallId: `tc_${h.key("t")}`,
      taskKind: "AUTHORING", evaluationScope: scope });
    await expect(h.tools.execute("profiles.read", { alpha_id: ALPHA }, context({ mode: "CAUSAL", causal: true, cutoffUtcMs: 1_700_000_000_000 })))
      .rejects.toMatchObject({ outcome: "DENIED", failureCode: "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED" });
    for (const scope of [{ mode: "RETROSPECTIVE" as const, causal: false, cutoffUtcMs: 1_700_000_000_000 }, { mode: "CAUSAL" as const, causal: true, cutoffUtcMs: null },
      { mode: "CAUSAL" as const, causal: false, cutoffUtcMs: 1_700_000_000_000 }, null]) {
      expect((await h.tools.execute("profiles.read", { alpha_id: ALPHA }, context(scope))).summary).toContain("Read the profile of");
    }
  });

  it("a branch child carries its branch and reads the same open hypotheses (inherited, nothing reset)", async () => {
    const h = harness();
    const ids = await seedHypotheses(h);
    const parent = await h.session();
    const sent = await h.send(parent, "parent turn");
    const child = await h.session();
    const branchId = newAiNativeId("brn");
    await h.store.withSystem((tx) => tx.insertBranch!({ branch_id: branchId, workspace_id: WS, parent_session_id: parent, parent_turn_id: sent.turn.turn_id,
      parent_checkpoint_id: null, parent_context_revision: 1, parent_through_utc_ms: h.clock.now(), child_session_id: child, root_session_id: parent, depth: 1,
      created_by: USER.actorUserId, reason: null, created_at_utc_ms: h.clock.now() }));
    const parentContext = alphaContextOfPlan((await h.prepare(parent, "ANALYSIS")).precompiled.extra)!;
    const prepared = await h.prepare(child, "ANALYSIS");
    const childContext = alphaContextOfPlan(prepared.precompiled.extra)!;
    expect(childContext.branch).toEqual({ branch_id: branchId, parent_session_id: parent, depth: 1 });
    expect(childContext.alphas[0]!.open_hypothesis_ids).toEqual(parentContext.alphas[0]!.open_hypothesis_ids);
    expect(childContext.alphas[0]!.open_hypothesis_ids).toEqual([ids.pen]);
    const ledger = prepared.precompiled.extra.context_ledger as ContextLedger;
    expect(ledger.entries.find((item) => item.inclusion === "ALPHA_CONTEXT")?.depends_on.branch_id).toBe(branchId);
  });
});

// ================================================================ audit 5.3 · budget ref

describe("S11-K1 · audit 5.3 a resolvable, versioned budget_ref (DX-310: no second budget)", () => {
  it("names the service caps and the ledger budget; deterministic, versioned, verified on resolve", () => {
    const one = budgetAuthorityOf(ON, 32_000);
    expect(one.ref).toMatch(/^budget:v1:[0-9a-f]{16}$/);
    expect(BRIDGE_REF_PATTERN.test(one.ref)).toBe(true);
    expect(budgetAuthorityOf(ON, 32_000)).toEqual(one);
    expect(budgetAuthorityOf({ ...ON, AI_NATIVE_PROBE_ALLOWANCE: 4 }, 32_000).ref).not.toBe(one.ref);
    expect(one.authority.services.map((item) => item.budget)).toEqual(["ANALYSIS_ALLOWANCE", "PREVIEW_ALLOWANCE", "PROBE_ALLOWANCE", "BATCH_RUN_BUDGET", "REVIEW_ATTEMPTS"]);
    expect(one.authority.model_tokens).toEqual({ enforcement: "PROVIDER_NATIVE", owner: "P" });
    expect(budgetAuthorityOf({}, 32_000).authority.services[2]!.caps).toEqual({ probes: null });
    expect(resolveBudgetRef({ budget_authority: one })).toEqual({ state: "RESOLVED", ref: one.ref, authority: one.authority });
    const tampered = { ...one, authority: { ...one.authority, context: { ...one.authority.context, limit_tokens: 64_000 } } };
    expect(resolveBudgetRef({ budget_authority: tampered })).toEqual({ state: "DIGEST_MISMATCH", ref: ANX01_BUDGET_REF });
    expect(resolveBudgetRef({})).toEqual({ state: "ANX01_DEFAULT", ref: ANX01_BUDGET_REF });
    expect(budgetRefOf(tampered.authority)).not.toBe(one.ref);
  });

  it("a v1 attempt records the authority and sends its ref; an ANX-01 attempt keeps budget:anx01_default", async () => {
    const v1 = harness({ bridge: toolBridge("research.read_session_context", {}) });
    const sessionId = await v1.session([]);
    const sent = await v1.send(sessionId, "hello");
    await v1.worker.drain();
    const plan = v1.contextPlan(sent.attempt.attempt_id);
    const recorded = plan.budget_authority as { ref: string };
    expect(plan.context_ledger.budget.budget_ref).toBe(recorded.ref);
    expect((v1.bridge as ScriptedBridge).requests[0]!.budget_ref).toBe(recorded.ref);
    expect(resolveBudgetRef(plan)).toMatchObject({ state: "RESOLVED", ref: recorded.ref });
    const v0 = harness({ flags: { FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, bridge: toolBridge("research.read_session_context", {}) });
    const legacy = await v0.session([]);
    const legacySent = await v0.send(legacy, "hello");
    await v0.worker.drain();
    expect("budget_authority" in (v0.attempt(legacySent.attempt.attempt_id).context_plan as object)).toBe(false);
    expect((v0.bridge as ScriptedBridge).requests[0]!.budget_ref).toBe("budget:anx01_default");
  });
});

// ================================================================ C-L8 · evidence cache

const contractsRoot = resolve(__dirname, "../../../packages/contracts");
const FIXTURE_HUB = JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/bridge/evidence/research_evidence_hub.fixture.json"), "utf8")) as ResearchEvidenceHubResponse;
const REVISION = `p13r1_${"1".repeat(64)}`;
const ETAG_1 = `W/"p13h1_${"1".repeat(64)}"`;
const ETAG_2 = `W/"p13h1_${"2".repeat(64)}"`;

function hub(over: Partial<Pick<ResearchEvidenceHubResponse, "revision" | "etag" | "lifecycle">> = {}): ResearchEvidenceHubResponse {
  return { ...FIXTURE_HUB, run_id: RUN_A, revision: REVISION, etag: ETAG_1, readiness: "COMPLETE", ...over } as ResearchEvidenceHubResponse;
}

class CountingReader implements AiNativeEvidenceReader {
  readonly kind = "REAL" as const;
  calls = 0;
  next: () => ResearchEvidenceHubResponse = () => hub();

  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    this.calls += 1;
    if (input.workspaceId !== WS) throw new AiNativeEvidenceReadError("NOT_READABLE");
    return { source_kind: "REAL", hub: { ...this.next(), run_id: input.runId } };
  }
}

describe("S11-K1 · C-L8 the evidence cache reuses sealed reads only and honours the full-Hub ETag", () => {
  const facts = { sessionId: "ses_aaaaaaaaaaaaaaaaaaaa", scopeMode: "CAUSAL" as const, causal: false, cutoffUtcMs: null };
  const input = (cache = true): AiNativeEvidenceReadInput => ({ actorUserId: USER.actorUserId, workspaceId: WS, runId: RUN_A, ...(cache ? { cache: facts } : {}) });
  const cached = () => {
    const inner = new CountingReader();
    return { inner, reader: new CachedEvidenceReader(inner, async () => true, { maxEntries: 16, ttlMs: 60_000, now: () => 1_000 }) };
  };

  it("a COMPLETE hub of a run still in progress (or failed) is read live every time; a sealed COMPLETED one is reused", async () => {
    const running = { vocabulary: "research.run-status-vocabulary.v1", durable_status: "RUNNING", display_status: "RUNNING", phase: "IN_PROGRESS",
      terminal_outcome: null, availability: { state: "AVAILABLE", reason_code: null } } as ResearchEvidenceHubResponse["lifecycle"];
    expect(reusableHub(hub({ lifecycle: running }))).toBe(false);
    expect(reusableHub(hub({ etag: null }))).toBe(false);
    expect(reusableHub(hub())).toBe(true);
    const live = cached();
    live.inner.next = () => hub({ lifecycle: running });
    await live.reader.read(input());
    await live.reader.read(input());
    expect(live.inner.calls).toBe(2);
    const sealed = cached();
    await sealed.reader.read(input());
    await sealed.reader.read(input());
    expect(sealed.inner.calls).toBe(1);
    expect(sealed.reader.stats.HIT).toBe(1);
  });

  it("the same revision with a new full-Hub ETag, seen by any live read, invalidates the run; so does a read that loses the revision", async () => {
    const { inner, reader } = cached();
    await reader.read(input());
    inner.next = () => hub({ etag: ETAG_2 });
    await reader.read(input(false)); // a live read without cache facts (another caller) observes the new ETag
    expect(reader.stats.INVALIDATED).toBe(1);
    await reader.read(input());
    expect(inner.calls).toBe(3);
    expect(hubVersionOf(hub())).not.toBe(hubVersionOf(hub({ etag: ETAG_2 })));
    inner.next = () => hub({ revision: null });
    await reader.read(input(false));
    expect(reader.stats.INVALIDATED).toBe(2);
    inner.next = () => hub({ etag: ETAG_2 });
    await reader.read(input());
    expect(inner.calls).toBe(5);
    expect(AI_NATIVE_EVIDENCE_CACHE_LIMITS.ttlMs).toBe(120_000);
  });
});

// ================================================================ R2 · the published sample (zod + OpenAPI)

const DOCUMENT = "ai-native-session.openapi.json";
const SAMPLE_DIR = resolve(contractsRoot, "ai-native/hypotheses/samples");
type K1Sample = { schema_version: "ai_native.memory-sample.v1"; sample: string; runtime: "FIXTURE"; label: string; responses: Record<string, unknown> };

describe("S11-K1 · R2 sample (zod + OpenAPI)", () => {
  it("publishes the open hypotheses / rivals profile sample, valid against zod and the OpenAPI document", () => {
    expect(readdirSync(SAMPLE_DIR).filter((file) => file.endsWith(".json")).sort()).toEqual(["profile-open-hypotheses.json"]);
    const text = readFileSync(resolve(SAMPLE_DIR, "profile-open-hypotheses.json"), "utf8");
    expect(text.endsWith("}\n") && !text.endsWith("\n\n")).toBe(true);
    const item = JSON.parse(text) as K1Sample;
    expect([item.schema_version, item.sample, item.runtime]).toEqual(["ai_native.memory-sample.v1", "profile-open-hypotheses", "FIXTURE"]);
    const body = item.responses.aiNativeProfileGetV1 as { open_hypotheses: Array<{ open_reason: string }>; rivals: Array<{ state: string }> };
    openApiValidator(DOCUMENT, "AiNativeAlphaProfile").assert(body);
    const parsed = AiNativeAlphaProfileSchema.safeParse(body);
    expect(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues)).toBe(true);
    expect(body.open_hypotheses.map((entry) => entry.open_reason)).toEqual(["PROPOSAL_NOT_RECORDED"]);
    expect(body.rivals.map((entry) => entry.state)).toEqual(["UNTESTED", "UNTESTED"]);
  });

  it.runIf(process.env.S11K1_WRITE_SAMPLES === "1")("regenerates the sample from the profile service", async () => {
    const h = harness();
    await seedHypotheses(h);
    const { body } = await h.profileService.profile(USER, WS, ALPHA, undefined);
    const sample: K1Sample = { schema_version: "ai_native.memory-sample.v1", sample: "profile-open-hypotheses", runtime: "FIXTURE",
      label: "06 context: a recorded supported / contradicted pair settles its hypothesis in scope; an agent proposal stays open (PROPOSAL_NOT_RECORDED); rivals stay UNTESTED.",
      responses: { aiNativeProfileGetV1: body } };
    mkdirSync(SAMPLE_DIR, { recursive: true });
    writeFileSync(resolve(SAMPLE_DIR, "profile-open-hypotheses.json"), `${JSON.stringify(sample, null, 2)}\n`);
  });
});
