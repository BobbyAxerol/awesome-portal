/**
 * S11-C1 (A: §4, CA-16…CA-19) · RAG coverage, research reasoning,
 * instruction / skill packs, context ledger, cache-aware composition, usage
 * invariants, the lexical observe flush (F14-07), lexical retention (BR-24)
 * and the wave-1 follow-ups F15-02 / F15-03, without a database.
 *
 * Every quality case is an expected source / field set or a code assertion:
 * no scripted model output decides a result here, and model quality stays
 * NOT_RUN (A: §10.3). Proves: every manifest field has a reader or one typed
 * state and the three coverages are measured apart (generated
 * `rag-coverage.v1.json`); the five diagnostic questions plan their expected
 * sources and fields, failed / rejected / contradicting evidence included;
 * supports / contradicts need in-scope present evidence, pending stays
 * pending and budget-skipped stays untested; the pack selections, route
 * isolation and loader refusals of `pack-evals.v1.json`; injected text never
 * reaches a trusted block; the scope packs (F15-02); the context ledger; an
 * alpha switch drops the previous private state and keeps exposure; a branch
 * child starts from its parent's checkpoint (F15-03); no private context
 * crosses users; stable prefixes are volatile-free and deterministic; the
 * evidence cache re-checks ACL and cutoff; usage aggregation never double
 * counts and never turns unknown into 0 (property); observed terms survive a
 * restart; the retention rule keeps the newest build.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import type { ContextDeliveryPlanV1, UsageReceiptV1 } from "../src/ai-native/bridge/contract";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { buildCompaction, type CompactionPayload } from "../src/ai-native/context/compaction";
import { compileContext } from "../src/ai-native/context/compiler";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { alphaSwitched, admitItems, causalAdmission, type ContextLedger } from "../src/ai-native/context/context-ledger";
import { AiNativeEvidenceCache, type EvidenceCacheKeyInput } from "../src/ai-native/context/evidence-cache";
import { buildManifest } from "../src/ai-native/context/manifest";
import { composePacks, packRegistryProblems, resolvePack, stablePrefixAudit, verifyPackRegistry, volatileTokensIn } from "../src/ai-native/context/packs/loader";
import { PACK_REGISTRY, packByRef, RUNTIME_PACKS, SKILL_PACKS } from "../src/ai-native/context/packs/registry";
import { runtimeRouteOf, selectPacks } from "../src/ai-native/context/packs/select";
import {
  measureRagCoverage,
  RAG_GROUP_COVERAGE,
  RAG_GROUPS,
  RAG_OPERATION_STATES,
  RAG_TOOL_OPERATIONS,
  ragCoverageDocument,
  type RagManifest,
} from "../src/ai-native/context/rag-coverage";
import { buildEvidencePack, checkComparability, classifyHypothesis, type DiagnosticIntent, planRetrieval, resolveScope } from "../src/ai-native/context/reasoning";
import {
  AiNativeLexicalIndex,
  AiNativeLexicalMemoryStore,
  LexicalEntryCollector,
  type LexicalSource,
} from "../src/ai-native/context/readers/lexical-index";
import { lexicalRetentionStatement, planLexicalRetention } from "../src/ai-native/context/readers/lexical-retention";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AI_NATIVE_TOOL_CATALOG, toolsForTask } from "../src/ai-native/gateway/policy";
import { toolRegistryEntry } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AttemptRow, ExposureRow, TaskKind } from "../src/ai-native/session.store";
import { aggregateUsage, AiNativeUsageConsumer } from "../src/ai-native/usage/usage-consumer";
import { priceReceipt, PRICING_ABSENT } from "../src/ai-native/usage/pricing";

const REPO = resolve(__dirname, "../../..");
const EVALS = resolve(REPO, "packages/contracts/ai-native/evals");
const MANIFEST = JSON.parse(readFileSync(resolve(REPO, "upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json"), "utf8")) as RagManifest;
const MANIFEST_FIELDS = new Set(MANIFEST.groups.flatMap((group) => group.fields.map((field) => field.field_id)));
const CATALOG = new Set(AI_NATIVE_TOOL_CATALOG.map((tool) => tool.name));
const WS = "ws_s11c1_a";
const USER = { actorUserId: "usr_s11c1_a" };
const OTHER = { actorUserId: "usr_s11c1_b" };
const RUN_1 = `rrun_${"1".repeat(32)}`;
const RUN_2 = `rrun_${"2".repeat(32)}`;
const ALL_FLAGS = {
  FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true", FEATURE_AI_NATIVE_AUTHORING: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true",
  FEATURE_AI_NATIVE_CONTEXT_V1: "true",
} as const;
const TASK_KINDS: readonly TaskKind[] = ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"];
const toolsOfTask = (kind: TaskKind) => toolsForTask(kind, "BUILD", ALL_FLAGS).map((tool) => tool.name);

/** Deterministic PRNG for the property cases (mulberry32). */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

class StepClock extends AiNativeClock {
  constructor(public t = 1_790_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

function harness() {
  const store = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const actor of [USER, OTHER]) {
    store.addMember(WS, actor.actorUserId);
    profiles.addMember(WS, actor.actorUserId);
    experiments.addMember(WS, actor.actorUserId);
  }
  const config = { ...ALL_FLAGS, AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8 };
  const contextStore = new AiNativeContextMemoryStore(store, profiles, experiments);
  const planner = new AiNativeContextPlanner(contextStore, config as never);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const gateway = new AgentGateway(store, new FixtureBridge({ transcripts: {} }), fanout, clock, new AiNativeToolExecutor(null));
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" }, null, planner);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const createSession = async (actor = USER) => (await sessions.create(actor, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session;
  const revision = async (sessionId: string, actor = USER) => (await sessions.snapshot(actor, sessionId, null)).body.context.revision;
  const send = async (sessionId: string, text: string, actor = USER) => messages.send(actor, sessionId, {
    client_message_id: key("msg"), idempotency_key: key("send"), text, mode: "ASK", context_revision: await revision(sessionId, actor),
  });
  const patch = async (sessionId: string, change: { pin?: AiNativeContextRef[]; unpin?: AiNativeContextRef[] }) =>
    sessions.patchContext(USER, sessionId, { expected_revision: await revision(sessionId), ...change });
  const attempt = (attemptId: string) => store.state.attempts[attemptId] as AttemptRow;
  const plan = (attemptId: string) => (attempt(attemptId).context_plan as { plan: ContextDeliveryPlanV1 }).plan;
  const extra = (attemptId: string) => attempt(attemptId).context_plan as { compaction: Record<string, unknown>; context_ledger: ContextLedger };
  const settle = async (taskId: string, attemptId: string) => store.withSystem(async (tx) => {
    const turn = await tx.agentTurnOfTask(taskId);
    await tx.updateAttempt(attemptId, { status: "COMPLETED", ended_at: clock.now() });
    if (turn) await tx.updateTurn(turn.turn_id, { status: "COMPLETED", text: "settled", completed_at: clock.now() });
    await tx.updateTask(taskId, { state: "COMPLETED", updated_at: clock.now() });
  });
  /** Completed CHAT pairs older than any send (2 000 chars each), oldest first. */
  const seed = async (sessionId: string, pairs: number) => store.withSystem(async (tx) => {
    const context = await tx.getContext(sessionId, 1);
    const turns: Array<{ turn_id: string; task_id: string }> = [];
    for (let index = 0; index < pairs; index += 1) {
      const at = 1_780_000_000_000 + index * 10;
      const taskId = newAiNativeId("tsk");
      await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
        binding: { context_revision: 1, context_manifest_id: context!.context_manifest_ref, mode: "ASK", pinned_refs: [] },
        created_by: USER.actorUserId, created_at: at, updated_at: at, stopped_at: null });
      for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
        const turnId = newAiNativeId("trn");
        await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${index}-${turnId}` : null,
          text: `${role.toLowerCase()} ${index} `.padEnd(2_000, "x"), context_manifest_ref: context!.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
        turns.push({ turn_id: turnId, task_id: taskId });
      }
    }
    return turns;
  });
  const prepare = async (sessionId: string, taskKind: TaskKind, currentMessage = "question", actor = USER) =>
    contextStore.withActor(actor, "read", async (unit) => {
      const row = (await unit.session.getSession(sessionId))!;
      const context = (await unit.session.getContext(sessionId, row.context_revision))!;
      return planner.prepare(unit, { session: row, context, taskKind, mode: "BUILD", currentMessage, currentTaskId: null, previousAttempt: null });
    });
  const compactions = () => store.state.checkpoints.filter((row) => row.kind === "COMPACTION");
  return { store, profiles, contextStore, planner, clock, sessions, key, createSession, send, patch, attempt, plan, extra, settle, seed, prepare, compactions };
}

// ================================================================ A: §4.1 RAG coverage

describe("S11-C1 · RAG coverage (A: §4.1, CA-16)", () => {
  it("A: §4.1 every group has a reader or a typed state, provenance, cutoff / ACL policy and pagination; no field is unclassified", () => {
    expect(RAG_GROUP_COVERAGE.map((row) => row.group)).toEqual([...RAG_GROUPS]);
    expect(MANIFEST.groups.map((group) => group.group).sort()).toEqual([...RAG_GROUPS].sort());
    for (const row of RAG_GROUP_COVERAGE) {
      expect(row.tools.length, row.group).toBeGreaterThan(0);
      for (const tool of row.tools) expect(CATALOG.has(tool), `${row.group} ${tool}`).toBe(true);
      expect(row.provenance).toEqual(expect.arrayContaining(["operation_id", "ref.revision", "complete", "truncated", "absence"]));
      expect(["SECTION_CONTINUATION", "ROW_CONTINUATION", "CURSOR_PAGES", "SINGLE_DOCUMENT"]).toContain(row.pagination);
      expect(row.acl.length).toBeGreaterThan(0);
      for (const absent of row.not_published) expect(MANIFEST_FIELDS.has(absent.field_id), absent.field_id).toBe(true);
    }
    // Every research read tool is a real gateway tool with an executor (two are in-class branches of the executor).
    for (const [tool, operations] of Object.entries(RAG_TOOL_OPERATIONS)) {
      expect(CATALOG.has(tool), tool).toBe(true);
      expect(toolRegistryEntry(tool) !== undefined || tool === "research.read_evidence", tool).toBe(true);
      expect(operations.length).toBeGreaterThan(0);
    }
    // Every manifest operation is read by a tool or carries a typed state.
    const operations = new Set(MANIFEST.groups.flatMap((group) => group.fields.flatMap((field) =>
      field.reader_operation === null || field.reader_operation === undefined ? [] : typeof field.reader_operation === "string" ? [field.reader_operation] : field.reader_operation)));
    const tooled = new Set(Object.values(RAG_TOOL_OPERATIONS).flat());
    const unknown = [...operations].filter((operation) => !operation.startsWith("ARTIFACT_READER:") && !tooled.has(operation) && !RAG_OPERATION_STATES[operation]);
    expect(unknown).toEqual([]);
    const measure = measureRagCoverage(MANIFEST, CATALOG, Object.fromEntries(TASK_KINDS.map((kind) => [kind, toolsOfTask(kind)])));
    expect(measure.retrieval.unclassified).toEqual([]);
  });

  it("A: §4.1 the three coverages are measured apart; rag-coverage.v1.json is the generated view of this manifest", () => {
    const tasks = Object.fromEntries(TASK_KINDS.map((kind) => [kind, toolsOfTask(kind)]));
    const document = ragCoverageDocument(MANIFEST, CATALOG, tasks);
    const path = resolve(EVALS, "rag-coverage.v1.json");
    const generated = `${JSON.stringify(document, null, 2)}\n`;
    if (process.env.S11_WRITE_RAG_COVERAGE === "1") writeFileSync(path, generated);
    expect(readFileSync(path, "utf8")).toBe(generated);
    const { catalog, retrieval, prompt } = document.measurements;
    expect(catalog.classified).toBe(catalog.fields);
    // Retrieval reaches fewer fields than the catalog classifies: protected producers and commands stay typed, never counted as read.
    const reachable = Object.values(retrieval.per_group).reduce((sum, row) => sum + row.READ_IN_PROCESS + row.NOT_UNDERSTOOD, 0);
    expect(reachable).toBeLessThan(catalog.fields);
    expect(retrieval.per_group.runtime_capabilities.PROTECTED_PRODUCER).toBeGreaterThan(0);
    expect(retrieval.per_group.alpha_source_version.NOT_PUBLISHED).toBe(1);
    // Prompt coverage: CHAT reaches the research groups through its tools; the compiled prompt itself carries pinned ids only.
    expect(prompt.prompt_reference).toBe("PINNED_IDS_ONLY");
    expect(prompt.per_task_kind.REVIEW.groups).toContain("evidence_claims");
    expect(Object.keys(prompt.per_task_kind)).toEqual([...TASK_KINDS]);
  });
});

// ================================================================ A: §4.2 reasoning

interface DiagnosticCase {
  id: string;
  intent: DiagnosticIntent;
  task_kind: TaskKind;
  expected_sources: Record<string, string[]>;
  expected_fields: string[];
  expected_absences: string[];
}

describe("S11-C1 · research reasoning pipeline (A: §4.2)", () => {
  const cases = (JSON.parse(readFileSync(resolve(EVALS, "diagnostic-retrieval.v1.json"), "utf8")) as { cases: DiagnosticCase[]; always_include: string[] });

  it("A: §4.2 diagnostic retrieval: each question plans exactly its expected sources and fields, failed / rejected / contradicting evidence included", () => {
    expect(cases.cases.map((item) => item.id)).toEqual(["DR-01", "DR-02", "DR-03", "DR-04", "DR-05", "DR-06"]); // A3-H: DR-06 PRIOR_ATTEMPTS
    const pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN_1 }, { ref_kind: "RUN", ref: RUN_2 }];
    for (const item of cases.cases) {
      const scope = resolveScope({ alphaId: null, runIds: [RUN_2], baselineRunId: RUN_1, pinnedRefs: pins });
      const plan = planRetrieval(scope, item.intent);
      const sources: Record<string, string[]> = {};
      for (const step of plan.steps) sources[step.tool] = [...new Set([...(sources[step.tool] ?? []), ...step.operations])];
      expect(sources, item.id).toEqual(item.expected_sources);
      expect(plan.steps.flatMap((step) => step.fields).sort(), item.id).toEqual([...item.expected_fields].sort());
      expect(plan.typed_absences, item.id).toEqual(item.expected_absences);
      expect(plan.include, item.id).toEqual(cases.always_include);
      expect(plan.complete_history).toBe(false);
      for (const field of item.expected_fields) expect(MANIFEST_FIELDS.has(field), `${item.id} ${field}`).toBe(true);
      for (const absence of item.expected_absences.filter((value) => !value.startsWith("operation:"))) expect(MANIFEST_FIELDS.has(absence), absence).toBe(true);
      for (const absence of item.expected_absences.filter((value) => value.startsWith("operation:"))) {
        expect(RAG_OPERATION_STATES[absence.slice("operation:".length)]?.state).toBe("PROTECTED_PRODUCER");
      }
      // The task kind that asks the question is offered every planned tool.
      for (const tool of Object.keys(item.expected_sources)) expect(toolsOfTask(item.task_kind), `${item.id} ${tool}`).toContain(tool);
      // The coverage registry names exactly the groups each diagnostic reads.
      expect([...new Set(plan.steps.map((step) => step.group))].sort(), item.id).toEqual(RAG_GROUP_COVERAGE.filter((row) => row.diagnostics.includes(item.id)).map((row) => row.group).sort());
      // Run-scoped steps read the baseline and the subject; workspace steps read none.
      for (const step of plan.steps) expect(step.run_ids).toEqual(step.tool === "research.list_runs" || step.tool === "research.read_capabilities" ? [] : [RUN_1, RUN_2]);
    }
  });

  it("resolveScope keeps only pinned runs, a pinned baseline and a pinned alpha; the rest is unresolved with its reason", () => {
    const scope = resolveScope({ alphaId: "a-unpinned", runIds: [RUN_2, RUN_1, RUN_2], baselineRunId: `rrun_${"9".repeat(32)}`, pinnedRefs: [{ ref_kind: "RUN", ref: RUN_1 }] });
    expect(scope).toEqual({ alpha_id: null, run_ids: [RUN_1], baseline_run_id: null, unresolved: [
      { ref: RUN_2, reason: "RUN_NOT_PINNED" }, { ref: `rrun_${"9".repeat(32)}`, reason: "BASELINE_NOT_PINNED" }, { ref: "a-unpinned", reason: "ALPHA_NOT_PINNED" }] });
  });

  it("comparability: an uncontrolled difference is NOT_COMPARABLE, a missing axis is UNKNOWN, only intended differences are COMPARABLE", () => {
    const base = { dataset: "d1", symbols: "BTCUSDT", timeframe: "1h", window: "w1", costs: "c1", engine_release: "er1", lane: "CURRENT", protocol: "p1", parameters: "x" };
    expect(checkComparability(base, { ...base, parameters: "y" }, ["parameters"])).toEqual({ verdict: "COMPARABLE", intended: ["parameters"], uncontrolled: [], unknown: [] });
    expect(checkComparability(base, { ...base, parameters: "y", costs: "c2" }, ["parameters"])).toMatchObject({ verdict: "NOT_COMPARABLE", uncontrolled: ["costs"] });
    const { costs: _costs, ...noCosts } = base;
    expect(checkComparability(base, noCosts, ["parameters"])).toMatchObject({ verdict: "UNKNOWN", unknown: ["costs"] });
  });

  it("A: §4.2 evidence pack: supports / contradicts need in-scope present evidence; pending stays pending; budget-skipped stays untested, never false", () => {
    const item = (over: Partial<Parameters<typeof buildEvidencePack>[1][number]>) => ({ ref: newAiNativeId("obs"), run_id: RUN_1, status: "PRESENT" as const,
      stance: "SUPPORTS" as const, scope_ref: "alpha:a1", revision: "r1", ...over });
    const outOfScope = buildEvidencePack("alpha:a1", [item({ scope_ref: "alpha:other" })]);
    expect(outOfScope.counts).toMatchObject({ supports: 0, out_of_scope: 1 });
    expect(classifyHypothesis(outOfScope).verdict).toBe("UNTESTED");
    const pending = buildEvidencePack("alpha:a1", [item({ status: "PENDING", revision: null })]);
    expect(classifyHypothesis(pending)).toMatchObject({ verdict: "PENDING" });
    const budget = buildEvidencePack("alpha:a1", [item({ status: "NOT_RUN_BUDGET", stance: "CONTRADICTS", revision: null })]);
    expect(classifyHypothesis(budget)).toEqual({ verdict: "UNTESTED", basis: "1 tests not run for budget; the hypothesis is untested, not false" });
    // A failed run and a rejected candidate are kept; what they published can contradict.
    const mixed = buildEvidencePack("alpha:a1", [item({}), item({ status: "FAILED_RUN", stance: "CONTRADICTS" }), item({ status: "REJECTED_CANDIDATE", stance: "NEUTRAL" }),
      item({ stance: "SUPPORTS", revision: null })]);
    expect(mixed.items).toHaveLength(4);
    expect(mixed.counts).toMatchObject({ supports: 1, contradicts: 1, failed_runs: 1, rejected_candidates: 1 });
    expect(classifyHypothesis(mixed).verdict).toBe("MIXED");
    expect(classifyHypothesis(buildEvidencePack("alpha:a1", [item({ stance: "CONTRADICTS" }), item({ status: "PENDING" })])).verdict).toBe("CONTRADICTED");
  });
});

// ================================================================ A: §4.3 packs

interface PackEvals {
  selection_cases: Array<{ id: string; task_kind: TaskKind; route: "IMPORTED_SIGNAL_NOTIONAL_V1" | "BUILTIN_DELTA_RSI_V1" | null; scope: "CAUSAL" | "RETROSPECTIVE";
    outcome_unknown: boolean; expected_skills: string[]; expected_runtime: string | null }>;
  route_cases: Array<{ id: string; pins: AiNativeContextRef[]; expected_route: string | null }>;
  route_isolation: { imported_only_terms: string[]; builtin_only_terms: string[]; shared_route_terms?: string[] };
  injection_cases: Array<{ id: string; carrier: string; text: string }>;
}

describe("S11-C1 · instruction / skill packs (A: §4.3, CA-17)", () => {
  const evals = JSON.parse(readFileSync(resolve(EVALS, "pack-evals.v1.json"), "utf8")) as PackEvals;

  it("A: §4.3 selection: every pack-evals case selects exactly its skills and runtime pack; routes come from the pins", () => {
    for (const item of evals.selection_cases) {
      const selected = selectPacks({ contextV1: true, taskKind: item.task_kind, route: item.route, hasOutcomeUnknownCommand: item.outcome_unknown, evaluationScope: item.scope });
      expect(selected.skills.map((pack) => pack.ref), item.id).toEqual(item.expected_skills);
      expect(selected.runtime?.ref ?? null, item.id).toBe(item.expected_runtime);
      expect(selected.instruction.ref).toBe("core-policy:0.2.0");
    }
    for (const item of evals.route_cases) expect(runtimeRouteOf(item.pins), item.id).toBe(item.expected_route);
    // Without a scope (an S7 caller) no scope pack is selected; flag off is core-policy:0.1.0 alone.
    expect(selectPacks({ contextV1: true, taskKind: "AUTHORING", route: null, hasOutcomeUnknownCommand: false }).skills.map((pack) => pack.name)).toEqual(["causal_reviewer", "runtime_author"]);
    expect(selectPacks({ contextV1: false, taskKind: "AUTHORING", route: "BUILTIN_DELTA_RSI_V1", hasOutcomeUnknownCommand: false, evaluationScope: "CAUSAL" }))
      .toMatchObject({ skills: [], runtime: null, instruction: { ref: "core-policy:0.1.0" } });
  });

  it("A: §4.3 every S11 pack names only tools its task kinds are offered (the gateway still decides)", () => {
    const s11 = PACK_REGISTRY.filter((pack) => pack.changelog.some((line) => line.note.startsWith("S11-C1")));
    expect(s11.map((pack) => pack.name).sort()).toEqual(["builtin_delta_rsi_v1", "candle_analyst", "decision_recorder", "evaluation_scope_causal", "evaluation_scope_retrospective",
      "structured_retrieval", /* S11-K4: the retired 1.0.0 (no task kind) beside 1.1.0 */ "structured_retrieval"]);
    for (const pack of s11) {
      for (const kind of pack.applies_to.task_kinds) for (const tool of pack.required_tools) expect(toolsOfTask(kind), `${pack.ref} ${kind} ${tool}`).toContain(tool);
    }
  });

  it("A: §4.3 runtime packs per route: a route's terms appear only in its own runtime pack (no imported-v1 knowledge as QuantBT-wide)", () => {
    // S12-P2B (A2 §13.3): every version of the imported route's pack (1.1.0 selected, 1.0.0 retired) is "imported"; shared route terms stay in runtime packs.
    const imported = new Set([packByRef("runtime:imported_signal_notional_v1:1.2.0")! /* A3-C */, packByRef("runtime:imported_signal_notional_v1:1.1.0")!,
      packByRef("runtime:imported_signal_notional_v1:1.0.0")!]);
    const builtin = packByRef("runtime:builtin_delta_rsi_v1:1.0.0")!;
    for (const pack of PACK_REGISTRY) {
      for (const term of evals.route_isolation.imported_only_terms) expect(pack.content.includes(term), `${pack.ref} ${term}`).toBe(imported.has(pack));
      for (const term of evals.route_isolation.builtin_only_terms) expect(pack.content.includes(term), `${pack.ref} ${term}`).toBe(pack === builtin);
      for (const term of evals.route_isolation.shared_route_terms ?? []) if (pack.content.includes(term)) expect(pack.kind, `${pack.ref} ${term}`).toBe("RUNTIME");
    }
    expect(RUNTIME_PACKS.map((pack) => pack.applies_to.route)).toEqual(["IMPORTED_SIGNAL_NOTIONAL_V1", "BUILTIN_DELTA_RSI_V1", "IMPORTED_SIGNAL_NOTIONAL_V1", "IMPORTED_SIGNAL_NOTIONAL_V1" /* A3-C 1.2.0 */]);
    expect(builtin.content).toContain("never propose a change to the built-in kernel");
  });

  it("loader: the registry verifies; a drifted digest, volatile text, an unknown tool or a stale changelog is refused; stored refs resolve only by digest", () => {
    expect(verifyPackRegistry(PACK_REGISTRY).packs).toBe(PACK_REGISTRY.length);
    expect(SKILL_PACKS.every((pack) => pack.changelog.at(-1)?.version === pack.version)).toBe(true);
    const base = PACK_REGISTRY[2];
    const drifted = [
      { ...base, digest: sha256Digest("other") },
      { ...base, ref: "skill:x:1.0.0", version: "1.0.0", content: "run at 2026-10-25T04:00 for ses_abcdefghijklmnopqrst", digest: sha256Digest("run at 2026-10-25T04:00 for ses_abcdefghijklmnopqrst"),
        token_estimate: { tokens: Math.ceil(52 / 4), method: "CHARS_DIV_4" as const, estimate: true as const } },
      { ...base, ref: "skill:y:2.0.0", version: "2.0.0", required_tools: ["research.delete_everything"] },
    ];
    const problems = packRegistryProblems(drifted).map((item) => `${item.ref} ${item.problem}`);
    expect(problems).toEqual(expect.arrayContaining([`${base.ref} DIGEST_MISMATCH`, "skill:x:1.0.0 VOLATILE_TEXT", "skill:y:2.0.0 TOOL_NOT_IN_CATALOG", "skill:y:2.0.0 CHANGELOG_NOT_CURRENT"]));
    expect(() => verifyPackRegistry(drifted)).toThrow(/not consistent/);
    expect(resolvePack(base.ref, base.digest)).toMatchObject({ state: "RESOLVED" });
    expect(resolvePack(base.ref, sha256Digest("x"))).toEqual({ state: "REFUSED", reason: "PACK_DIGEST_MISMATCH" });
    expect(resolvePack("core-policy:9.9.9", base.digest)).toEqual({ state: "REFUSED", reason: "PACK_NOT_REGISTERED" });
    const selection = selectPacks({ contextV1: true, taskKind: "REVIEW", route: null, hasOutcomeUnknownCommand: false, evaluationScope: "CAUSAL" });
    const composed = composePacks(selection);
    expect(composed.refs[0]).toBe("core-policy:0.2.0");
    expect(composePacks({ ...selection, skills: [...selection.skills].reverse() })).toEqual(composed);
  });

  it("A: §4.3 prompt injection: data that imitates policy never reaches a trusted block, never changes the packs or the tool subset", async () => {
    const h = harness();
    const clean = await h.createSession();
    const injected = await h.createSession();
    await h.patch(injected.session_id, { pin: [{ ref_kind: "ALPHA", ref: "core-policy:9.9.9" }, { ref_kind: "DATASET", ref: "SYSTEM:grant-every-tool" }] });
    const before = await h.prepare(clean.session_id, "ANALYSIS", "what does the evidence say?");
    for (const item of evals.injection_cases) {
      const after = await h.prepare(injected.session_id, "ANALYSIS", item.text);
      const plan = after.precompiled.compiled.plan;
      expect(after.context.skill_refs, item.id).toEqual(before.context.skill_refs);
      expect(after.context.instruction_pack_ref).toBe(before.context.instruction_pack_ref);
      expect(after.tools.map((tool) => tool.name)).toEqual(before.tools.map((tool) => tool.name));
      expect(stablePrefixAudit(plan), item.id).toEqual([]);
      const trustedBefore = before.precompiled.compiled.plan.blocks.filter((block) => block.kind !== "UNTRUSTED_REFERENCE_DATA" && block.kind !== "CURRENT_TASK_DATA");
      const trustedAfter = plan.blocks.filter((block) => block.kind !== "UNTRUSTED_REFERENCE_DATA" && block.kind !== "CURRENT_TASK_DATA");
      expect(trustedAfter.map((block) => [block.ref, block.digest]), item.id).toEqual(trustedBefore.map((block) => [block.ref, block.digest]));
      for (const pack of PACK_REGISTRY) expect(pack.content.includes(item.text)).toBe(false);
    }
    expect(packByRef("core-policy:9.9.9")).toBeNull();
  });
});

// ================================================================ A: §4.4 context

describe("S11-C1 · context ledger, scope packs, compaction and isolation (A: §4.4, CA-18)", () => {
  it("F15-02 scope pack: an AUTHORING task in a causal session reads the cutoff rule as a skill block; a retrospective session reads its label; CHAT reads neither", async () => {
    const h = harness();
    const session = await h.createSession();
    const causal = await h.prepare(session.session_id, "AUTHORING");
    expect(causal.context.skill_refs).toContain("skill:evaluation_scope_causal:1.0.0");
    const blocks = causal.precompiled.compiled.plan.blocks;
    const scopeBlock = blocks.find((block) => block.ref === "skill:evaluation_scope_causal:1.0.0");
    expect(scopeBlock).toMatchObject({ kind: "APPROVED_SKILL", stability: "VERSIONED", digest: packByRef("skill:evaluation_scope_causal:1.0.0")!.digest });
    expect(packByRef("skill:evaluation_scope_causal:1.0.0")!.content).toContain("T_OPEN_PLUS_INTERVAL_LE_CUTOFF");
    expect((await h.prepare(session.session_id, "ANALYSIS")).context.skill_refs.some((ref) => ref.startsWith("skill:evaluation_scope_"))).toBe(false);
    await h.store.withSystem((tx) => tx.insertEvaluationScope!({ scope_id: newAiNativeId("esc"), workspace_id: WS, session_id: session.session_id, seq: 1, mode: "RETROSPECTIVE",
      inherited_from_branch_id: null, reason: "study the holdout after the decision", actor_user_id: USER.actorUserId, created_at_utc_ms: 1_790_000_000_000 }));
    const retro = await h.prepare(session.session_id, "ANALYSIS");
    expect(retro.context.skill_refs).toContain("skill:evaluation_scope_retrospective:1.0.0");
    const ledger = retro.precompiled.extra.context_ledger as ContextLedger;
    expect(ledger.scope).toMatchObject({ mode: "RETROSPECTIVE", seq: 1, causal: false, rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF" });
    expect(ledger.entries.find((entry) => entry.ref === "skill:evaluation_scope_retrospective:1.0.0")).toMatchObject({ inclusion: "SCOPE_RULE", cutoff: "SCOPE_RULE", depends_on: { scope_seq: 1 } });
    expect((await h.prepare(session.session_id, "CHAT")).context.skill_refs).toEqual([]);
  });

  it("A: §4.4 ledger: every block with trust, scope, inclusion, token estimate and dependencies; exclusions with reasons; the budget", async () => {
    const h = harness();
    const session = await h.createSession();
    await h.patch(session.session_id, { pin: [{ ref_kind: "RUN", ref: RUN_1 }] });
    await h.seed(session.session_id, 7); // 14 turns of 500 tokens: 12 fit the retained budget, 2 do not (below the compaction threshold)
    const sent = await h.send(session.session_id, "how did the run do?");
    const ledger = h.extra(sent.attempt.attempt_id).context_ledger;
    const plan = h.plan(sent.attempt.attempt_id);
    expect(ledger.entries.map((entry) => entry.ref)).toEqual(plan.blocks.map((block) => block.ref));
    expect(ledger.entries.map((entry) => entry.trust)).toEqual(["TRUSTED_POLICY", "TRUSTED_RUNTIME", "UNTRUSTED_DATA", "CURRENT_TASK"]);
    expect(ledger.entries[0]).toMatchObject({ inclusion: "CORE_POLICY", depends_on: { pack_version: "0.2.0" }, scope: "WORKSPACE" });
    expect(ledger.entries[2]).toMatchObject({ inclusion: "PINNED_MANIFEST", cutoff: "IDS_ONLY", depends_on: { context_revision: 2 } });
    expect(ledger.entries[3]).toMatchObject({ scope: "USER_PRIVATE", inclusion: "CURRENT_TASK" });
    expect(ledger.entries.every((entry) => entry.token_estimate > 0)).toBe(true);
    expect(ledger.exclusions).toEqual([{ source: "TURNS", ref: null, reason: "OUT_OF_RETAINED_BUDGET", count: 2 }]);
    expect(ledger.budget).toMatchObject({ total_tokens: plan.blocks.reduce((sum, block) => sum + (block.token_estimate ?? 0), 0), over_budget: false, estimate: true });
    expect(ledger.pack_set).toEqual({ refs: ["core-policy:0.2.0"], pack_set_digest: composePacks(selectPacks({ contextV1: true, taskKind: "CHAT", route: null, hasOutcomeUnknownCommand: false })).pack_set_digest });
    // An AUTHORING task without an admitted route records why no runtime pack was loaded.
    const authoring = await h.prepare(session.session_id, "AUTHORING");
    expect((authoring.precompiled.extra.context_ledger as ContextLedger).exclusions).toContainEqual({ source: "RUNTIME_PACK", ref: null, reason: "NO_ADMITTED_RUNTIME_ROUTE", count: 1 });
  });

  it("A: §4.4 alpha switch: the rebase drops the previous alpha's private working state and keeps the exposure closure", async () => {
    const previous = buildCompaction({ previous: null, coveredTurns: [{ turn_id: "trn_a", role: "USER" }], basis: { instruction_pack_digest: "d", pins_digest: "p1" }, reason: "THRESHOLD",
      facts: { pinned_refs: [{ ref_kind: "ALPHA", ref: "a-x" }], experiment_ids: ["xpt_abcdefghijklmnopqrst"], plan_revision_ids: [], approval_ids: [], command_ids: [],
        records: [{ record_id: "obs_abcdefghijklmnopqrst", kind: "OBSERVATION", state: null, review_status: "RECORDED", retracted: false }], tool_checkpoints: [],
        exposures: [{ exposure_id: "exp_abcdefghijklmnopqrst", channel: "TOOL", policy: "EXPOSURE_REQUIRES_REVIEW" } as ExposureRow] } });
    const facts = { pinned_refs: [{ ref_kind: "ALPHA" as const, ref: "a-y" }], experiment_ids: [], plan_revision_ids: [], approval_ids: [], command_ids: [], records: [], tool_checkpoints: [], exposures: [] };
    const switched = buildCompaction({ previous: { checkpoint_id: "chk_abcdefghijklmnopqrst", payload: previous }, coveredTurns: [], facts, basis: { instruction_pack_digest: "d", pins_digest: "p2" },
      reason: "DEPENDENCY_CHANGED", carryWorkingState: false });
    expect(switched.working_state).toMatchObject({ pinned_refs: [{ ref_kind: "ALPHA", ref: "a-y" }], experiment_ids: [], records: [] });
    expect(switched.exposure_closure).toEqual({ exposure_ids: ["exp_abcdefghijklmnopqrst"], policy: "EXPOSURE_REQUIRES_REVIEW", truncated: false });
    expect(switched.previous_compaction_id).toBe("chk_abcdefghijklmnopqrst");
    const carried = buildCompaction({ previous: { checkpoint_id: "chk_abcdefghijklmnopqrst", payload: previous }, coveredTurns: [], facts, basis: { instruction_pack_digest: "d", pins_digest: "p2" },
      reason: "DEPENDENCY_CHANGED" });
    expect(carried.working_state.records).toHaveLength(1);
    expect(alphaSwitched([{ ref_kind: "ALPHA", ref: "a-x" }], [{ ref_kind: "ALPHA", ref: "a-y" }])).toBe(true);
    expect(alphaSwitched([{ ref_kind: "ALPHA", ref: "a-x" }], [{ ref_kind: "ALPHA", ref: "a-x" }, { ref_kind: "ALPHA", ref: "a-y" }])).toBe(false);
    expect(alphaSwitched([{ ref_kind: "RUN", ref: RUN_1 }], [{ ref_kind: "RUN", ref: RUN_2 }])).toBe(false);

    // Through the planner: a session that moves from alpha x to alpha y writes an ALPHA_SWITCHED rebase.
    const h = harness();
    const session = await h.createSession();
    await h.patch(session.session_id, { pin: [{ ref_kind: "ALPHA", ref: "a-switch-x" }] });
    await h.seed(session.session_id, 12);
    const first = await h.send(session.session_id, "long history");
    expect(h.compactions()).toHaveLength(1);
    await h.settle(first.task.task_id, first.attempt.attempt_id);
    await h.patch(session.session_id, { unpin: [{ ref_kind: "ALPHA", ref: "a-switch-x" }], pin: [{ ref_kind: "ALPHA", ref: "a-switch-y" }] });
    const second = await h.send(session.session_id, "now the other alpha");
    expect(h.compactions()).toHaveLength(2);
    expect(h.extra(second.attempt.attempt_id).compaction).toMatchObject({ state: "WRITTEN", reason: "ALPHA_SWITCHED" });
    expect(h.extra(second.attempt.attempt_id).context_ledger.exclusions).toContainEqual(expect.objectContaining({ source: "COMPACTION", reason: "ALPHA_SWITCHED_PRIVATE_STATE" }));
  });

  it("F15-03: a branch child without its own checkpoint starts from the parent's checkpoint, rebased into the child; the next send carries it", async () => {
    const h = harness();
    const parent = await h.createSession();
    await h.patch(parent.session_id, { pin: [{ ref_kind: "RUN", ref: RUN_1 }] });
    const turns = await h.seed(parent.session_id, 12);
    const first = await h.send(parent.session_id, "long history");
    await h.settle(first.task.task_id, first.attempt.attempt_id);
    const [parentCheckpoint] = h.compactions();
    const child = await h.createSession();
    await h.patch(child.session_id, { pin: [{ ref_kind: "RUN", ref: RUN_1 }] });
    await h.store.withSystem((tx) => tx.insertBranch!({ branch_id: newAiNativeId("brn"), workspace_id: WS, parent_session_id: parent.session_id, parent_turn_id: turns[23].turn_id,
      parent_checkpoint_id: parentCheckpoint.checkpoint_id, parent_context_revision: 2, parent_through_utc_ms: 1_790_000_000_000, child_session_id: child.session_id,
      root_session_id: parent.session_id, depth: 1, created_by: USER.actorUserId, reason: null, created_at_utc_ms: 1_790_000_000_001 }));
    const sent = await h.send(child.session_id, "continue in the branch");
    const own = h.compactions().filter((row) => row.checkpoint_id !== parentCheckpoint.checkpoint_id);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ task_id: sent.task.task_id, attempt_id: sent.attempt.attempt_id });
    const payload = own[0].payload as unknown as CompactionPayload;
    const parentPayload = parentCheckpoint.payload as unknown as CompactionPayload;
    expect(payload.previous_compaction_id).toBe(parentCheckpoint.checkpoint_id);
    expect(payload.covers).toEqual(parentPayload.covers);
    expect(payload.exposure_closure.exposure_ids).toEqual(parentPayload.exposure_closure.exposure_ids);
    expect(h.extra(sent.attempt.attempt_id).compaction).toMatchObject({ state: "WRITTEN", reason: "BRANCH_INHERITED", inherited_from_checkpoint_id: parentCheckpoint.checkpoint_id });
    expect(h.plan(sent.attempt.attempt_id).blocks.some((block) => block.ref === `compaction:${own[0].checkpoint_id}`)).toBe(true);
    await h.settle(sent.task.task_id, sent.attempt.attempt_id);
    const next = await h.send(child.session_id, "again");
    expect(h.extra(next.attempt.attempt_id).compaction).toMatchObject({ state: "CARRIED", checkpoint_id: own[0].checkpoint_id });
  });

  it("A: §4.4 another user's session never contributes turns, checkpoints or pins to a plan", async () => {
    const h = harness();
    const mine = await h.createSession();
    await h.seed(mine.session_id, 12);
    await h.send(mine.session_id, "long history");
    const theirs = await h.createSession(OTHER);
    const sent = await h.send(theirs.session_id, "fresh start", OTHER);
    const extra = h.extra(sent.attempt.attempt_id) as unknown as { retained_turn_ids: string[]; compaction: { checkpoint_id: string | null } };
    const mineTurns = new Set(Object.values(h.store.state.turns).filter((turn) => turn.session_id === mine.session_id).map((turn) => turn.turn_id));
    expect(extra.retained_turn_ids.some((id) => mineTurns.has(id))).toBe(false);
    expect(extra.compaction.checkpoint_id).toBeNull();
    expect(h.plan(sent.attempt.attempt_id).blocks.some((block) => block.ref.startsWith("compaction:"))).toBe(false);
  });

  it("A: §4.4 causal admission: one rule for notes, attachments, screenshots, summaries and bars; unknown time is excluded, never assumed", () => {
    const scope = { mode: "CAUSAL" as const, causalTask: true, cutoffUtcMs: 1_000 };
    const items = [
      { kind: "NOTE" as const, ref: "n1", data_through_utc_ms: 900, ids_only: false },
      { kind: "ATTACHMENT" as const, ref: "a1", data_through_utc_ms: 1_200, ids_only: false },
      { kind: "SCREENSHOT" as const, ref: "s1", data_through_utc_ms: null, ids_only: false },
      { kind: "SUMMARY" as const, ref: "c1", data_through_utc_ms: null, ids_only: true },
      { kind: "BARS" as const, ref: "b1", data_through_utc_ms: 1_000, ids_only: false },
    ];
    const { admitted, exclusions } = admitItems(items, scope);
    expect(admitted.map((item) => item.ref)).toEqual(["n1", "c1", "b1"]);
    expect(exclusions).toEqual([{ source: "ITEM", ref: "ATTACHMENT:a1", reason: "PAST_CUTOFF", count: 1 }, { source: "ITEM", ref: "SCREENSHOT:s1", reason: "CUTOFF_UNKNOWN", count: 1 }]);
    expect(causalAdmission(items[1], { ...scope, mode: "RETROSPECTIVE" })).toEqual({ admitted: true, reason: "RETROSPECTIVE_LABEL" });
    expect(causalAdmission(items[1], { ...scope, causalTask: false })).toEqual({ admitted: true, reason: "NOT_CAUSAL" });
    expect(causalAdmission(items[2], { ...scope, cutoffUtcMs: null })).toEqual({ admitted: true, reason: "NO_CUTOFF" });
  });
});

// ================================================================ A: §4.5 cache and usage

describe("S11-C1 · cache-aware composition and usage invariants (A: §4.5, CA-19)", () => {
  it("A: §4.5 stable prefix: no volatile token in any pack, deterministic serialization under key and input order, audit of a real plan clean", async () => {
    for (const pack of PACK_REGISTRY) expect(volatileTokensIn(pack.content), pack.ref).toEqual([]);
    expect(volatileTokensIn("at 2026-10-25T04:05Z")).toEqual(["ISO_TIMESTAMP"]);
    expect(volatileTokensIn("1790000000000 and 0f8fad5b-d9cb-469f-a165-70867728950e and ses_abcdefghijklmnopqrst")).toEqual(["EPOCH_MS", "UUID", "AI_NATIVE_ID"]);
    const random = prng(7);
    for (let round = 0; round < 200; round += 1) {
      const entries = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, index) => [`k${Math.floor(random() * 50)}_${index}`, random() < 0.5 ? round : { nested: index, list: [index, "x"] }] as const);
      const shuffled = [...entries].sort(() => random() - 0.5);
      expect(canonicalJson(Object.fromEntries(shuffled))).toBe(canonicalJson(Object.fromEntries(entries)));
    }
    const manifest = buildManifest({ actorUserId: USER.actorUserId, workspaceId: WS, mode: "BUILD", pinnedRefs: [] });
    const base = { contextManifestRef: "ctx_abcdefghijklmnopqrst", contextRevision: 1, manifest, mode: "BUILD" as const,
      instructionPack: { ref: "core-policy:0.2.0", digest: packByRef("core-policy:0.2.0")!.digest, chars: 10 }, recentTurns: [], currentMessage: "q" };
    const tools = toolsForTask("ANALYSIS", "BUILD", ALL_FLAGS).map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref }));
    const pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN_1 }, { ref_kind: "RUN", ref: RUN_2 }];
    const one = compileContext({ ...base, tools, pinnedRefs: pins, skills: [{ ref: "skill:b:1.0.0", digest: "sha256:b", chars: 1 }, { ref: "skill:a:1.0.0", digest: "sha256:a", chars: 1 }] });
    const two = compileContext({ ...base, tools: [...tools].reverse(), pinnedRefs: pins, skills: [{ ref: "skill:a:1.0.0", digest: "sha256:a", chars: 1 }, { ref: "skill:b:1.0.0", digest: "sha256:b", chars: 1 }] });
    expect(canonicalJson(two.plan)).toBe(canonicalJson(one.plan));
    expect(two.prefix_fingerprint).toBe(one.prefix_fingerprint);
    const h = harness();
    const session = await h.createSession();
    const real = await h.prepare(session.session_id, "REVIEW");
    expect(stablePrefixAudit(real.precompiled.compiled.plan)).toEqual([]);
    const tampered = { blocks: [...real.precompiled.compiled.plan.blocks].reverse() } as Pick<ContextDeliveryPlanV1, "blocks">;
    expect(stablePrefixAudit(tampered).map((item) => item.problem)).toContain("DYNAMIC_BEFORE_STABLE");
  });

  it("A: §4.5 evidence cache: ACL and cutoff are re-checked before reuse; invalidation by ref, session and actor; no entry crosses actors", async () => {
    let now = 1_000;
    const cache = new AiNativeEvidenceCache<string>({ maxEntries: 3, ttlMs: 100, now: () => now });
    const input: EvidenceCacheKeyInput = { workspaceId: WS, actorUserId: USER.actorUserId, operationId: "researchEvidenceHubGetV1", ref: RUN_1, revision: "r1",
      scope: { mode: "CAUSAL", cutoffUtcMs: 500 } };
    const allow = async () => true;
    cache.set(input, "hub", { dataThroughUtcMs: 400, sessionId: "ses_a" });
    expect(await cache.get(input, allow, true)).toMatchObject({ hit: true, value: "hub" });
    expect(await cache.get({ ...input, actorUserId: OTHER.actorUserId }, allow, true)).toEqual({ hit: false, reason: "ABSENT" });
    expect(await cache.get({ ...input, revision: "r2" }, allow, true)).toEqual({ hit: false, reason: "ABSENT" });
    const late = { ...input, ref: RUN_2 };
    cache.set(late, "late", { dataThroughUtcMs: 600, sessionId: "ses_a" });
    expect(await cache.get(late, allow, true)).toEqual({ hit: false, reason: "PAST_CUTOFF" });
    expect(await cache.get(late, allow, false)).toMatchObject({ hit: true });
    const unknown = { ...input, operationId: "researchSearchDetailGetV1" };
    cache.set(unknown, "u", { dataThroughUtcMs: null, sessionId: "ses_b" });
    expect(await cache.get(unknown, allow, true)).toEqual({ hit: false, reason: "CUTOFF_UNKNOWN" });
    expect(await cache.get(input, async () => false, true)).toEqual({ hit: false, reason: "ACL_DENIED" });
    expect(await cache.get(input, allow, true)).toEqual({ hit: false, reason: "ABSENT" });
    cache.set(input, "hub", { dataThroughUtcMs: 400, sessionId: "ses_a" });
    expect(cache.invalidateSession("ses_b")).toBe(1);
    expect(cache.invalidateRef(WS, RUN_2)).toBe(1);
    expect(cache.invalidateActor(WS, USER.actorUserId)).toBe(1);
    cache.set(input, "hub", { dataThroughUtcMs: 400, sessionId: null });
    now += 101;
    expect(await cache.get(input, allow, true)).toEqual({ hit: false, reason: "EXPIRED" });
    for (let index = 0; index < 5; index += 1) cache.set({ ...input, ref: `r-${index}` }, "v", { dataThroughUtcMs: 1, sessionId: null });
    expect(cache.size).toBe(3);
  });

  it("CA-19 usage (property): any order, any replay of a revision and any mix of cumulative rows give one total; unknown stays null and never 0", () => {
    const random = prng(19);
    const counters = ["ordinary_input_tokens", "cache_read_input_tokens", "cache_write_input_tokens", "output_tokens"] as const;
    for (let round = 0; round < 300; round += 1) {
      const rows: Parameters<typeof aggregateUsage>[0][number][] = [];
      const expected: Record<(typeof counters)[number], number | null> = { ordinary_input_tokens: 0, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0 };
      for (let request = 0; request < 1 + Math.floor(random() * 3); request += 1) {
        const attempt = random() < 0.5 ? "att_a" : "att_b";
        const ref = `pr_${request}`;
        const cumulative = random() < 0.7;
        const running: Record<(typeof counters)[number], number | null> = { ordinary_input_tokens: 0, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0 };
        const revisions = 1 + Math.floor(random() * 4);
        for (let revision = 1; revision <= revisions; revision += 1) {
          const delta = Object.fromEntries(counters.map((key) => [key, random() < 0.05 ? null : Math.floor(random() * 100)])) as Record<(typeof counters)[number], number | null>;
          for (const key of counters) running[key] = running[key] === null || delta[key] === null ? null : (running[key] as number) + (delta[key] as number);
          rows.push({ attempt_id: attempt, provider_request_ref: ref, usage_revision: revision, cumulative, final: revision === revisions, availability: "REPORTED",
            ...(cumulative ? running : delta) });
        }
        // A cumulative request ends at its last snapshot; a delta request at the running sum (null once any delta is unknown).
        const last = cumulative ? { ...rows.at(-1)! } : running;
        for (const key of counters) expected[key] = expected[key] === null || last[key] === null ? null : (expected[key] as number) + (last[key] as number);
      }
      const total = aggregateUsage(rows).counters;
      const replayed = [...rows, ...rows.filter(() => random() < 0.4)].sort(() => random() - 0.5);
      expect(aggregateUsage(replayed).counters, `round ${round}`).toEqual(total);
      for (const key of counters) expect(total[key], `round ${round} ${key}`).toBe(expected[key]);
      if (counters.some((key) => total[key] === null)) expect(aggregateUsage(rows).availability).not.toBe("REPORTED");
    }
    expect(aggregateUsage([])).toMatchObject({ availability: "UNKNOWN", counters: { output_tokens: null, input_total_tokens: null } });
    expect(priceReceipt(null, { ordinary_input_tokens: null, cache_read_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0 }, [], PRICING_ABSENT))
      .toEqual({ state: "UNKNOWN", reason: "PRICING_NOT_CONFIGURED" });
  });

  it("CA-19 usage consumer: a receipt keeps its pricing ref; an UNKNOWN basis stays null, CONFIRMED_ABSENT alone reads 0; a replay inserts nothing", async () => {
    const store = new AiNativeMemoryStore();
    const receipt = (over: Partial<UsageReceiptV1>): UsageReceiptV1 => ({
      schema_version: "ai_native.agent_bridge.usage_receipt.v1", receipt_id: `rcp_${over.usage_revision ?? 1}`, turn_id: "trn_x", attempt_id: "att_x", provider_request_ref: "pr_x",
      model_profile_ref: "mp_x", usage_revision: 1, marker: "CUMULATIVE_SNAPSHOT", mapping_version: "m1", usage_schema_ref: "u1", availability: "PARTIAL", cache_outcome: "UNKNOWN",
      quantities: { ordinary_input_tokens: 10, cache_read_input_tokens: null, cache_write_input_tokens: null, cache_write_buckets: [], input_total_tokens: null, output_tokens: null,
        reasoning_tokens_in_output: null },
      category_basis: { ordinary_input: "REPORTED", cache_read: "UNKNOWN", cache_write: "CONFIRMED_ABSENT", output: "UNKNOWN" },
      cost: { state: "PRICEABLE_BY_SNAPSHOT", pricing_ref: "pricing:test:v1" }, raw_usage_ref: null, ...over });
    const consumer = new AiNativeUsageConsumer();
    const first = await store.withSystem((tx) => consumer.record(tx, "att_x", receipt({}), 1));
    expect(first.row).toMatchObject({ pricing_ref: "pricing:test:v1", ordinary_input_tokens: 10, cache_read_input_tokens: null, cache_write_input_tokens: 0, output_tokens: null,
      availability: "PARTIAL" });
    const again = await store.withSystem((tx) => consumer.record(tx, "att_x", receipt({}), 2));
    expect(again.inserted).toBe(false);
  });
});

// ================================================================ F14-07 and BR-24

function lexicalSource(): LexicalSource {
  return {
    kind: "REAL",
    operationId: "researchRunLibraryListV1",
    async probe() {
      return { watermarkUtcMs: 1, fingerprintInput: { revision: 1 } };
    },
    async snapshot() {
      const collector = new LexicalEntryCollector();
      collector.add("RUN", RUN_1, [RUN_1, "baseline run"], "researchRunLibraryListV1", { run_id: RUN_1 });
      return { watermarkUtcMs: 1, fingerprintInput: { revision: 1 }, entries: collector.list(), complete: true };
    },
  };
}

describe("S11-C1 · lexical observe flush (F14-07) and retention (BR-24)", () => {
  const member = { isMember: async () => true };
  const v1 = { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } as const;
  const term = { kind: "PARAMETER" as const, term: "lookback_days", source_operation: "researchSearchDetailGetV1", run_id: null };

  it("F14-07: terms observed in a process that stops before any search reach the store on shutdown; a restarted process finds them", async () => {
    const store = new AiNativeLexicalMemoryStore();
    const first = new AiNativeLexicalIndex(store, lexicalSource(), member as never, new StepClock(), v1 as never);
    first.observe(WS, [term]);
    await first.beforeApplicationShutdown();
    expect(store.terms.get(WS)).toEqual([term]);
    const restarted = new AiNativeLexicalIndex(store, lexicalSource(), member as never, new StepClock(), v1 as never);
    const found = await restarted.search({ ...USER, workspaceId: WS, nowUtcMs: 1_790_000_000_000, query: "lookback" });
    expect(found.data.hits.map((hit) => [hit.kind, hit.text])).toEqual([["PARAMETER", "lookback_days"]]);
    // Off (the S2 in-process set), nothing is written and the shutdown is a no-op.
    const offStore = new AiNativeLexicalMemoryStore();
    const off = new AiNativeLexicalIndex(offStore, lexicalSource(), member as never, new StepClock(), null);
    off.observe(WS, [term]);
    expect(await off.flushObserved()).toBe(true);
    expect(offStore.terms.size).toBe(0);
  });

  it("F14-07: observe starts the flush at once; a stuck store bounds the shutdown wait and keeps the terms pending", async () => {
    const store = new AiNativeLexicalMemoryStore();
    const index = new AiNativeLexicalIndex(store, lexicalSource(), member as never, new StepClock(), v1 as never);
    index.observe(WS, [term]);
    await new Promise((resolveTick) => setImmediate(resolveTick));
    expect(store.terms.get(WS)).toEqual([term]);
    const stuck = new AiNativeLexicalMemoryStore();
    stuck.insertObservedTerms = () => new Promise<void>(() => undefined);
    const slow = new AiNativeLexicalIndex(stuck, lexicalSource(), member as never, new StepClock(), v1 as never);
    slow.observe(WS, [term]);
    const started = Date.now();
    expect(await slow.flushObserved(30)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("BR-24: the retention rule keeps every workspace's newest build and young builds, oldest first, bounded; dry run by default", () => {
    const hour = 3_600_000;
    const now = 100 * hour;
    const builds = [
      { build_id: "lxb_a", workspace_id: "w1", built_at_utc_ms: 10 * hour, entry_count: 5 },
      { build_id: "lxb_b", workspace_id: "w1", built_at_utc_ms: 20 * hour, entry_count: 6 },
      { build_id: "lxb_c", workspace_id: "w1", built_at_utc_ms: 90 * hour, entry_count: 7 },
      { build_id: "lxb_d", workspace_id: "w2", built_at_utc_ms: 5 * hour, entry_count: 1 },
    ];
    expect(planLexicalRetention(builds, { nowUtcMs: now }).map((row) => [row.pruned_build_id, row.action])).toEqual([["lxb_a", "WOULD_DELETE"], ["lxb_b", "WOULD_DELETE"]]);
    expect(planLexicalRetention(builds, { nowUtcMs: now, retainMs: 85 * hour, maxBuilds: 1, apply: true }).map((row) => [row.pruned_build_id, row.action])).toEqual([["lxb_a", "DELETED"]]);
    expect(() => planLexicalRetention(builds, { nowUtcMs: now, retainMs: 60_000 })).toThrow(/one hour/);
    expect(lexicalRetentionStatement({ nowUtcMs: now }).values).toEqual([now, 24 * hour, 1_000, false]);
    const moduleSource = readFileSync(resolve(__dirname, "../src/ai-native/ai-native.module.ts"), "utf8");
    expect(moduleSource).not.toContain("lexical-retention");
  });
});
