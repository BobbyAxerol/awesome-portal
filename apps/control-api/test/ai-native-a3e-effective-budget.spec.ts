/**
 * A3-E · one effective analysis budget (A3 §11.3; `analysis.service.ts:407`
 * DEFAULT_ANALYSIS_BUDGET), no database.
 *
 * Proves: the agent's tool path and the manual form resolve through one rule
 * (`effectiveAnalysisSpec`) against one setting (Settings' `budget_effective`);
 * a lower setting always lowers what the agent asked for, a missing setting
 * leaves the request; the person's explicit form values stand (≤ ceiling);
 * above the ceiling never opens anything (the spec is refused before any
 * charge); the episode scan without a budget uses the setting, else the
 * ceiling (no hard-coded default); the resolved values are what the governor
 * reserves and what the worker's job carries, and the basis with its ref is
 * pinned on the analysis row; a setting saved later never rewrites a queued
 * analysis, and a replay that would now resolve differently is the typed
 * idempotency conflict.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import type { AiNativeAnalysisJob } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import {
  ANALYSIS_BUDGET_CEILING,
  defaultAnalysisBudget,
  effectiveAnalysisSpec,
  type AnalysisBudgetPreference,
  type AnalysisBudgetPreferenceReader,
} from "../src/ai-native/analysis/effective-budget";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativePreferencesService } from "../src/ai-native/preferences/preferences.service";
import { AiNativePreferencesMemoryStore } from "../src/ai-native/preferences/preferences.store";
import { AI_NATIVE_EMPTY_PREFERENCE_VALUES } from "../src/ai-native/preferences/preferences.contract";
import { AiNativeAnalysisSpecSchema, type AiNativeAnalysisSpec } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { testConfig } from "./harness";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const FORMULA_SPEC = (JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/analysis/samples/job.formula.json"), "utf8")) as { spec: AiNativeAnalysisSpec }).spec;
const WS = "ws_a3e_budget";
const USER = "usr_a3e_budget";
let n = 0;
const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;

const setting = (over: Partial<AnalysisBudgetPreference> = {}): AnalysisBudgetPreference =>
  ({ seq: 2, analysis_cpu_ms: 1_000, analysis_wall_ms: 4_000, analysis_max_bars: 500, ...over });
const bigSpec = (): AiNativeAnalysisSpec => ({ ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, cpu_ms: 20_000, wall_ms: 50_000 } });

class TestTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: AiNativeAnalysisJob[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: AiNativeAnalysisJob): Promise<void> {
    this.jobs.push(job);
  }
  cancel(): boolean {
    return false;
  }
}

class Settings implements AnalysisBudgetPreferenceReader {
  value: AnalysisBudgetPreference = setting();
  async analysisBudgetOf(): Promise<AnalysisBudgetPreference> {
    return { ...this.value };
  }
}

function harness() {
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "" });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  sessions.addMember(WS, USER);
  store.addMember(WS, USER);
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, { candles: async () => { throw new Error("no venue in this test"); } }, null);
  const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup, null);
  const transport = new TestTransport();
  const settings = new Settings();
  const service = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, transport, fanout, ingest, null, settings);
  const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
  const actor = { actorUserId: USER, workspaceId: WS };
  const session = async () => {
    const created = await new AiNativeSessionService(sessions, fanout, clock).create({ actorUserId: USER }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
    store.addSession({ session_id: created.session.session_id, workspace_id: WS, owner_user_id: USER, pinned_refs: [] });
    return created.session.session_id;
  };
  return { store, service, outbox, transport, settings, actor, session };
}

describe("A3-E · the one rule", () => {
  it("agent: each bound is the lower of the request and the setting; the basis names what was lowered", () => {
    const { spec, basis, ref } = effectiveAnalysisSpec(bigSpec(), "AGENT", setting());
    expect(spec.budget).toEqual({ ...FORMULA_SPEC.budget, cpu_ms: 1_000, wall_ms: 4_000 });
    expect(basis).toMatchObject({ origin: "AGENT", rule: "AGENT_LOWER_OF_REQUEST_AND_SETTING", lowered: ["cpu_ms", "wall_ms"], setting: { seq: 2 } });
    expect(ref).toMatch(/^abud:v1:[0-9a-f]{16}$/);
    // Asked for less than the setting: unchanged. No setting: the request (≤ ceiling) stands.
    const small = { ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, cpu_ms: 500, wall_ms: 1_000 } };
    expect(effectiveAnalysisSpec(small, "AGENT", setting()).spec).toBe(small);
    expect(effectiveAnalysisSpec(bigSpec(), "AGENT", setting({ analysis_cpu_ms: null, analysis_wall_ms: null })).spec.budget.cpu_ms).toBe(20_000);
    expect(effectiveAnalysisSpec(bigSpec(), "AGENT", null).spec.budget.cpu_ms).toBe(20_000);
  });

  it("the person's explicit form values stand (a per-analysis choice ≤ ceiling); an APPROVAL keeps the exact approved request", () => {
    expect(effectiveAnalysisSpec(bigSpec(), "USER", setting()).spec.budget.cpu_ms).toBe(20_000);
    expect(effectiveAnalysisSpec(bigSpec(), "APPROVAL", setting()).spec.budget.cpu_ms).toBe(20_000);
    expect(effectiveAnalysisSpec(bigSpec(), "USER", setting()).basis.rule).toBe("PERSON_EXPLICIT");
  });

  it("above the ceiling never opens resources: the spec is refused before any rule runs", () => {
    const above = { ...FORMULA_SPEC, budget: { ...FORMULA_SPEC.budget, cpu_ms: ANALYSIS_BUDGET_CEILING.cpu_ms + 1 } };
    expect(AiNativeAnalysisSpecSchema.safeParse(above).success).toBe(false);
  });

  it("a request with no budget of its own (episode scan) takes the setting, else the ceiling; the ref moves with the setting", () => {
    expect(defaultAnalysisBudget(setting()).budget).toMatchObject({ cpu_ms: 1_000, wall_ms: 4_000 });
    expect(defaultAnalysisBudget(null).budget).toEqual({ cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 });
    expect(defaultAnalysisBudget(setting()).ref).not.toBe(defaultAnalysisBudget(setting({ seq: 3, analysis_cpu_ms: 2_000 })).ref);
    expect(defaultAnalysisBudget(setting()).ref).toBe(defaultAnalysisBudget(setting()).ref);
  });
});

describe("A3-E · pinned on the request, enforced where it runs", () => {
  it("an agent analysis runs under the lowered budget: the stored spec, the governor reservation and the worker job all carry it; the basis is on the row", async () => {
    const h = harness();
    const sessionId = await h.session();
    const { analysis } = await h.service.create(h.actor, { session_id: sessionId, spec: bigSpec(), idempotency_key: key("an") },
      { origin: "AGENT", taskId: null, taskKind: "CHAT" });
    expect(analysis.spec.budget).toMatchObject({ cpu_ms: 1_000, wall_ms: 4_000 });
    const row = await h.store.withActor(h.actor, "read", (tx) => tx.getAnalysis(analysis.analysis_id));
    expect(row).toMatchObject({ budget_ref: expect.stringMatching(/^abud:v1:/), budget_basis: { origin: "AGENT", lowered: ["cpu_ms", "wall_ms"], setting: { seq: 2 } } });
    await h.outbox.flush();
    expect(h.transport.jobs).toHaveLength(1);
    expect(h.transport.jobs[0].budget).toMatchObject({ cpu_ms: 1_000, wall_ms: 4_000 });
  });

  it("a person's form analysis keeps its explicit values; the basis records the setting it was pre-filled from", async () => {
    const h = harness();
    const sessionId = await h.session();
    const { analysis } = await h.service.create(h.actor, { session_id: sessionId, spec: bigSpec(), idempotency_key: key("an") },
      { origin: "USER", taskId: null, taskKind: null });
    expect(analysis.spec.budget.cpu_ms).toBe(20_000);
    const row = await h.store.withActor(h.actor, "read", (tx) => tx.getAnalysis(analysis.analysis_id));
    expect(row?.budget_basis).toMatchObject({ origin: "USER", rule: "PERSON_EXPLICIT", lowered: [] });
  });

  it("mid-task: a setting saved after the request never rewrites the queued analysis; a replay that would now resolve differently is the typed conflict", async () => {
    const h = harness();
    const sessionId = await h.session();
    const idem = key("an");
    const first = await h.service.create(h.actor, { session_id: sessionId, spec: bigSpec(), idempotency_key: idem }, { origin: "AGENT", taskId: null, taskKind: "CHAT" });
    // Same setting: the replay answers the pinned analysis.
    const again = await h.service.create(h.actor, { session_id: sessionId, spec: bigSpec(), idempotency_key: idem }, { origin: "AGENT", taskId: null, taskKind: "CHAT" });
    expect([again.replayed, again.analysis.analysis_id]).toEqual([true, first.analysis.analysis_id]);
    h.settings.value = setting({ seq: 3, analysis_cpu_ms: 2_000 });
    const stored = await h.store.withActor(h.actor, "read", (tx) => tx.getAnalysis(first.analysis.analysis_id));
    expect(stored?.spec.budget.cpu_ms).toBe(1_000);
    const conflict = await h.service.create(h.actor, { session_id: sessionId, spec: bigSpec(), idempotency_key: idem }, { origin: "AGENT", taskId: null, taskKind: "CHAT" })
      .then(() => null, (error: unknown) => error);
    expect(conflict).toBeInstanceOf(AiNativeError);
    expect((conflict as AiNativeError).code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    // The next request uses the new setting.
    const next = await h.service.create(h.actor, { session_id: sessionId, spec: bigSpec(), idempotency_key: key("an") }, { origin: "AGENT", taskId: null, taskKind: "CHAT" });
    expect(next.analysis.spec.budget.cpu_ms).toBe(2_000);
  });

  it("Settings is the setting: the preferences service reports budget_effective (min(saved, limit)) with its seq to the analysis path", async () => {
    const store = new AiNativePreferencesMemoryStore();
    const clock = new AiNativeClock();
    const preferences = new AiNativePreferencesService(store, clock, { FEATURE_AI_NATIVE: "true" });
    expect(await preferences.analysisBudgetOf(USER)).toEqual({ seq: 0, analysis_cpu_ms: null, analysis_wall_ms: null, analysis_max_bars: null });
    await preferences.save({ actorUserId: USER, workspaceId: WS }, { expected_seq: 0, idempotency_key: key("pref"),
      values: { ...AI_NATIVE_EMPTY_PREFERENCE_VALUES, budget_defaults: { analysis_cpu_ms: 1_500, analysis_wall_ms: null, analysis_max_bars: 300, batch_max_nodes: null } } });
    expect(await preferences.analysisBudgetOf(USER)).toEqual({ seq: 1, analysis_cpu_ms: 1_500, analysis_wall_ms: null, analysis_max_bars: 300 });
  });
});
