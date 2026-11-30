/**
 * S11-F2 · `analysis.find_counterexamples` (audit A 3.4 / CA-10, C-M2):
 * 03 Refine and 01 Start drew `Find counterexamples` as an always-disabled
 * row with a client-side reason. The server now publishes the affordance on
 * the snapshot (analysis flag on only) and re-checks the same gate when the
 * episode scan names the analysis it negates (DX-304).
 *
 * Proves: the gate's four outcomes (no finished analysis, no market pin,
 * another binding, offered) with typed reasons; the snapshot row is absent
 * with the analysis flag off (snapshot and ETag as before); the scan that
 * names `counter_of_analysis_id` is admitted only as the exact negation on
 * the analysis's binding = the session's market pin, refused 409
 * `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED` otherwise, and another session's
 * analysis is the neutral 404; the zod contract and the OpenAPI document
 * carry the action id, the two reasons, the error code and the request field.
 * No database, no network (FIXTURE bars).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { ControlApiConfig } from "../src/config";
import { AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { testConfig } from "./harness";

const logicModule = () => import("../src/ai-native/analysis/counterexamples.logic");

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", "ai-native-session.openapi.json"), "utf8")) as {
  components: { schemas: Record<string, { enum?: string[]; properties?: Record<string, unknown> }> };
};

const WS = "ws_s11f2_a";
const USER = "usr_s11f2_a";
const OTHER = "usr_s11f2_b";
const H = 3_600_000;
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
const PREDICATE = { feature: "body_ratio", op: ">", value: "0.8" } as const;
const NEGATED = { feature: "body_ratio", op: "<=", value: "0.8" } as const;
const USER_ORIGIN = { origin: "USER" as const, taskId: null, taskKind: null };

let seq = 0;
const key = (prefix = "k") => `${prefix}-s11f2-${(seq += 1).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

class IdleTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  available(): boolean {
    return true;
  }
  async publish(): Promise<void> {}
}

function harness(over: Partial<Record<string, string>> = {}) {
  const cfg: ControlApiConfig = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "", ...over });
  const sessions = new AiNativeMemoryStore();
  const store = new AiNativeAnalysisMemoryStore();
  for (const member of [USER, OTHER]) {
    sessions.addMember(WS, member);
    store.addMember(WS, member);
  }
  const clock = new AiNativeClock();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
  const market = new AiNativeMarketContextService(store, clock, cfg, null, null);
  const analyses = new AiNativeAnalysisService(store, sessions, market, governor, clock, cfg, wakeup, new IdleTransport(), fanout);
  const withCompute = new AiNativeSessionService(sessions, fanout, clock, undefined, null, analyses);
  const plain = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
  return { cfg, sessions, store, clock, analyses, market, withCompute, plain };
}

type Harness = ReturnType<typeof harness>;

async function bind(h: Harness, actorUserId = USER, start = START) {
  const { binding } = await h.market.resolve({ actorUserId, workspaceId: WS }, {
    source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: END }, idempotency_key: key("bind"),
  }, null);
  return binding;
}

/** A session of `owner` in both stores; the analysis store reads its pins (the repository reads them from the context row). */
async function session(h: Harness, pins: AiNativeContextRef[], owner = USER) {
  const created = await h.plain.create({ actorUserId: owner }, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS);
  const sessionId = created.session.session_id;
  h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: owner, pinned_refs: pins });
  return sessionId;
}

function scan(bindingRef: string, sessionId: string | undefined, predicate: contract.AiNativeEpisodePredicate, counterOf?: string) {
  return contract.AiNativeEpisodeRequestSchema.parse({
    predicate, scan: { binding_ref: bindingRef }, horizon_bars: 4, labels_allowed: false,
    ...(sessionId ? { session_id: sessionId, idempotency_key: key("scan") } : {}),
    ...(counterOf ? { counter_of_analysis_id: counterOf } : {}),
  });
}

/** A finished EPISODES analysis of the session (the in-process scan persists SUCCEEDED). */
async function finished(h: Harness, bindingRef: string, sessionId: string, predicate: contract.AiNativeEpisodePredicate = PREDICATE, owner = USER) {
  const set = await h.analyses.episodes({ actorUserId: owner, workspaceId: WS }, bindingRef, scan(bindingRef, sessionId, predicate), USER_ORIGIN);
  expect(set.analysis_id).toMatch(/^an_/);
  return set.analysis_id as string;
}

// ================================================================ the gate

describe("S11-F2 · analysis.find_counterexamples gate (pure)", () => {
  it("says why it is not offered (no finished analysis, no market pin, another binding) and offers it on the negatable analysis", async () => {
    const { counterexampleAffordance, counterexampleCandidate, counterexampleGate, negatePredicate } = await logicModule();
    const spec = (predicate: contract.AiNativeEpisodePredicate) => ({ kind: "EPISODES", parameters: { predicate } }) as unknown as contract.AiNativeAnalysisSpec;
    const done = { analysis_id: "an_aaaaaaaaaaaaaaaaaaaa", binding_ref: "mkt_aaaaaaaaaaaaaaaaaaaa", status: "SUCCEEDED" as const, spec: spec(PREDICATE) };
    const running = { ...done, analysis_id: "an_bbbbbbbbbbbbbbbbbbbb", status: "RUNNING" as const };
    const equality = { ...done, analysis_id: "an_cccccccccccccccccccc", spec: spec({ feature: "body_ratio", op: "==", value: "1" }) };
    const market = (ref: string): AiNativeContextRef => ({ ref_kind: "MARKET", ref });

    expect(negatePredicate(PREDICATE)).toEqual(NEGATED);
    expect(negatePredicate({ feature: "body_ratio", op: "==", value: "1" })).toBeNull();
    expect(counterexampleCandidate([running, equality, done])).toBe(done);
    expect(counterexampleCandidate([running, equality])).toBeNull();

    const none = counterexampleGate(null, [market(done.binding_ref)]);
    expect(none).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS", target_ref: null });
    expect(counterexampleGate(running, [market(done.binding_ref)])).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS", reason_detail: expect.stringContaining("RUNNING") });
    expect(counterexampleGate(done, [])).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_MARKET_BINDING", target_ref: done.analysis_id });
    expect(counterexampleGate(done, [market("mkt_zzzzzzzzzzzzzzzzzzzz")])).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_COMPARABLE",
      reason_detail: expect.stringContaining("align the binding first") });
    // The last MARKET pin is the session's binding (as 02 / 03 read it).
    const offered = counterexampleGate(done, [market("mkt_zzzzzzzzzzzzzzzzzzzz"), market(done.binding_ref)]);
    expect(offered).toEqual({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: done.analysis_id });

    for (const gate of [none, offered]) expect(contract.AiNativeActionAffordanceSchema.safeParse(counterexampleAffordance(gate, 3)).success).toBe(true);
    expect(counterexampleAffordance(offered, 3)).toMatchObject({ action_id: "analysis.find_counterexamples", effect_class: "ANALYZE_BOUNDED", context_revision: 3 });
    expect(counterexampleAffordance(none, 3)).not.toHaveProperty("reason_detail", undefined);
  });
});

// ================================================================ snapshot

describe("S11-F2 · the snapshot publishes the row (analysis on) and nothing more with the flag off", () => {
  it("analysis on: the row says NO_EPISODE_ANALYSIS, then names the finished analysis once one exists; the ETag follows the row", async () => {
    const h = harness();
    const binding = await bind(h);
    const sessionId = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const before = await h.withCompute.snapshot({ actorUserId: USER }, sessionId, null);
    const row = () => before.body.available_actions.find((action) => action.action_id === "analysis.find_counterexamples");
    expect(row()).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS", target_ref: null });
    contract.AiNativeSessionSnapshotSchema.parse(before.body);

    const analysisId = await finished(h, binding.binding_ref, sessionId);
    // The snapshot passes its own pins (the session store's context: no MARKET pin here) → typed NO_MARKET_BINDING on that analysis.
    const after = await h.withCompute.snapshot({ actorUserId: USER }, sessionId, null);
    expect(after.body.available_actions.find((action) => action.action_id === "analysis.find_counterexamples"))
      .toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_MARKET_BINDING", target_ref: analysisId });
    expect(after.etag).not.toBe(before.etag);
    // The reader on the analysis store's pins (the repository's context row) offers it.
    expect(await h.analyses.counterexamples(USER, WS, sessionId, 1, [{ ref_kind: "MARKET", ref: binding.binding_ref }]))
      .toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE", target_ref: analysisId });
  });

  it("analysis off: no row, and the snapshot body and ETag equal those of a service without the analysis reader", async () => {
    const h = harness({ FEATURE_AI_NATIVE_ANALYSIS: "false" });
    const sessionId = await session(h, []);
    expect(await h.analyses.counterexamples(USER, WS, sessionId, 1, [])).toBeNull();
    const off = await h.withCompute.snapshot({ actorUserId: USER }, sessionId, null);
    const plain = await h.plain.snapshot({ actorUserId: USER }, sessionId, null);
    expect(off.body.available_actions.map((action) => action.action_id)).not.toContain("analysis.find_counterexamples");
    expect(off.body.available_actions).toEqual(plain.body.available_actions);
    expect(off.etag).toBe(plain.etag);
  });
});

// ================================================================ execution re-check

describe("S11-F2 · the scan that names counter_of_analysis_id re-checks the gate (DX-304)", () => {
  it("admits the exact negation on the analysis's binding = the session's market pin, and persists it as a new analysis", async () => {
    const h = harness();
    const binding = await bind(h);
    const sessionId = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const analysisId = await finished(h, binding.binding_ref, sessionId);
    const counter = await h.analyses.episodes({ actorUserId: USER, workspaceId: WS }, binding.binding_ref, scan(binding.binding_ref, sessionId, NEGATED, analysisId), USER_ORIGIN);
    expect(counter.analysis_id).toMatch(/^an_/);
    expect(counter.analysis_id).not.toBe(analysisId);
  });

  it("refuses 409 AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED when the scan is not the negation, the pin moved, or the analysis has `==`; nothing is persisted", async () => {
    const h = harness();
    const binding = await bind(h);
    const other = await bind(h, USER, START + 24 * H);
    const sessionId = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const analysisId = await finished(h, binding.binding_ref, sessionId);
    const equalityId = await finished(h, binding.binding_ref, sessionId, { feature: "body_ratio", op: "==", value: "1" });
    const actor = { actorUserId: USER, workspaceId: WS };
    const count = async () => (await h.analyses.list(actor, sessionId, undefined)).items.length;
    const persisted = await count();

    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, sessionId, PREDICATE, analysisId), USER_ORIGIN))
      .rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", status: 409, message: expect.stringContaining("AI_NATIVE_REASON_NOT_COMPARABLE") });
    await expect(h.analyses.episodes(actor, other.binding_ref, scan(other.binding_ref, sessionId, NEGATED, analysisId), USER_ORIGIN))
      .rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", status: 409 });
    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, sessionId, { feature: "body_ratio", op: "==", value: "1" }, equalityId), USER_ORIGIN))
      .rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", status: 409, message: expect.stringContaining("AI_NATIVE_REASON_NO_EPISODE_ANALYSIS") });
    h.store.setPins(sessionId, [{ ref_kind: "MARKET", ref: other.binding_ref }]);
    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, sessionId, NEGATED, analysisId), USER_ORIGIN))
      .rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", status: 409, message: expect.stringContaining("align the binding first") });
    h.store.setPins(sessionId, []);
    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, sessionId, NEGATED, analysisId), USER_ORIGIN))
      .rejects.toMatchObject({ code: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", status: 409, message: expect.stringContaining("AI_NATIVE_REASON_NO_MARKET_BINDING") });
    expect(await count()).toBe(persisted);
  });

  it("another session's analysis is the neutral 404; a counterexample scan without its session is 400", async () => {
    const h = harness();
    const binding = await bind(h);
    const mine = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const theirsBinding = await bind(h, OTHER);
    const theirs = await session(h, [{ ref_kind: "MARKET", ref: theirsBinding.binding_ref }], OTHER);
    const theirAnalysis = await finished(h, theirsBinding.binding_ref, theirs, PREDICATE, OTHER);
    const otherMine = await session(h, [{ ref_kind: "MARKET", ref: binding.binding_ref }]);
    const otherMineAnalysis = await finished(h, binding.binding_ref, otherMine);
    const actor = { actorUserId: USER, workspaceId: WS };
    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, mine, NEGATED, theirAnalysis), USER_ORIGIN))
      .rejects.toMatchObject({ status: 404, message: contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE });
    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, mine, NEGATED, otherMineAnalysis), USER_ORIGIN))
      .rejects.toMatchObject({ status: 404 });
    await expect(h.analyses.episodes(actor, binding.binding_ref, scan(binding.binding_ref, undefined, NEGATED, otherMineAnalysis), USER_ORIGIN))
      .rejects.toMatchObject({ code: "AI_NATIVE_ANALYSIS_INVALID", status: 400 });
  });

  it("a scan without counter_of_analysis_id is unchanged (no session needed, no gate)", async () => {
    const h = harness();
    const binding = await bind(h);
    const set = await h.analyses.episodes({ actorUserId: USER, workspaceId: WS }, binding.binding_ref, scan(binding.binding_ref, undefined, NEGATED), USER_ORIGIN);
    expect(set.analysis_id).toBeNull();
  });
});

// ================================================================ contract

describe("S11-F2 · additive contract", () => {
  it("zod and OpenAPI carry the action id, the two reasons, the error code and the request field", () => {
    expect(contract.AiNativeActionIdSchema.options).toContain("analysis.find_counterexamples");
    expect(openapi.components.schemas.ActionId!.enum).toContain("analysis.find_counterexamples");
    for (const reason of ["AI_NATIVE_REASON_NO_EPISODE_ANALYSIS", "AI_NATIVE_REASON_NOT_COMPARABLE"]) {
      expect(contract.AI_NATIVE_ACTION_REASON_CODES as readonly string[]).toContain(reason);
      expect(openapi.components.schemas.ActionReasonCode!.enum).toContain(reason);
    }
    expect(contract.AI_NATIVE_ERROR_CODES as readonly string[]).toContain("AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED");
    expect(openapi.components.schemas.AiNativeErrorCode!.enum).toContain("AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED");
    expect(Object.keys(openapi.components.schemas.AiNativeEpisodeRequest!.properties ?? {})).toContain("counter_of_analysis_id");
    const base = { predicate: PREDICATE, scan: { binding_ref: "mkt_aaaaaaaaaaaaaaaaaaaa" } };
    expect(contract.AiNativeEpisodeRequestSchema.safeParse({ ...base, counter_of_analysis_id: "an_aaaaaaaaaaaaaaaaaaaa" }).success).toBe(true);
    expect(contract.AiNativeEpisodeRequestSchema.safeParse({ ...base, counter_of_analysis_id: "run_1" }).success).toBe(false);
    expect(contract.AiNativeEpisodeRequestSchema.safeParse(base).success).toBe(true);
  });
});
