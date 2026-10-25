/**
 * S11-C2 · provider boundary completion, test adapter conformance and the
 * integration kit (addendum A: §5, §7.3, CA-20…CA-22), no database.
 *
 * Proves: every A: §5.3 scenario and the three A: §5.4 orchestrator rules run
 * through the provider test adapter (scripted model events only) → the
 * validating boundary → the real gateway → the real services and memory
 * stores, and pass; the gateway is the one orchestrator (a bridge with its
 * own SDK loop is refused before any turn); a revocation seen between events
 * ends the model turn at once (tool, question card) and a consent revoked
 * after a tool ran stops its result from leaving (F11-04, BR-104, BR-97);
 * AUTH_REVOKED follows the S7 retry rules and a reconnect after it is refused
 * typed; the capability cache has an explicit TTL, a bound and a shared
 * invalidation key so a second instance re-reads (F11-07, BR-100); every
 * send path applies one verdict and refuses an external profile without a
 * configured policy (BR-97); the content pull port and the connection
 * resolver are ready for a real adapter (BR-95, BR-103); `tasks.control
 * BRANCH` names the branch route (B4-F15-04) and a created branch
 * invalidates its parent's branch list (B4-F15-05).
 */

import { describe, expect, it, vi } from "vitest";

import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import type { AgentBridgePort, Capabilities } from "../src/ai-native/bridge/contract";
import { AiNativeBranchesService } from "../src/ai-native/branches/branches.service";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService, CAPABILITY_CACHE_MAX_ENTRIES, CAPABILITY_DEFAULT_CONNECTION_REF } from "../src/ai-native/provider/capability.service";
import { conformanceHarness, CONFORMANCE_WORKSPACE, ConformanceClock } from "../src/ai-native/provider/conformance/harness";
import { CONFORMANCE_SCENARIOS, formatSmokeSummary, runProviderSmoke } from "../src/ai-native/provider/conformance/scenarios";
import { bridgeFromModule, main as smokeMain } from "../src/ai-native/provider/conformance/smoke.cli";
import { ProviderTestAdapter, scriptUsage, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { materializeRefusalToBridgeError, pullContent } from "../src/ai-native/provider/content-port";
import { EGRESS_NOT_CONFIGURED_MESSAGE, EgressPolicy, egressSendVerdict } from "../src/ai-native/provider/egress";
import { AiNativeProviderGateway } from "../src/ai-native/provider/gateway-hooks";
import { AiNativeMaterializeRefusalError } from "../src/ai-native/provider/materialize/render";
import { AI_NATIVE_ORCHESTRATION, exchangeLoopIncompatibility } from "../src/ai-native/provider/orchestration";
import { AI_NATIVE_PROVIDER_ADAPTER } from "../src/ai-native/provider/provider.tokens";
import { AiNativeProviderMemoryStore } from "../src/ai-native/provider/provider.memory-store";
import { contractCompatibility } from "../src/ai-native/provider/validating-bridge";
import { AiNativeEventSchema } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import type { ControlApiConfig } from "../src/config";

const RUN_ID = "rrun_0a05000000000000000000000000beef";
const started = (payload: Record<string, unknown> = {}): ScriptItem => ({ event: "turn.started", payload });
const text = (value: string): ScriptItem => ({ event: "text.delta", payload: { block_index: 0, text: value } });
const tool = (id: string, name: string, args: Record<string, unknown>): ScriptItem => ({
  event: "tool.call.completed", payload: { tool_call_id: id, name, arguments: args, arguments_complete: true },
});
const awaitTools = (ids: string[]): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ids, pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});
const end = (): ScriptItem => ({
  event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] },
});
const question = (taskId: string): ScriptItem => ({
  event: "interaction.requested",
  payload: { schema_version: "ai_native.user_interaction.v1", interaction_id: "interaction_c2", task_id: taskId, revision: 1, kind: "clarification", status: "AWAITING_USER",
    title: "Pick one", questions: [{ id: "q", type: "single_choice", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], allow_free_text: false, required: true }],
    effect: "CONTEXT_ONLY" },
});
const authRevoked: ScriptItem = {
  event: "turn.failed",
  payload: { error: { schema_version: "ai_native.agent_bridge.error.v1", code: "AUTH_REVOKED", retryable: false, consumer_action: "RECONNECT_CONNECTION",
    side_effect_state: "NONE_DISPATCHED", auto_fallback: false, retry_after_seconds: null, message_safe: "scripted auth revoked" } },
};
const POLICY_METRICS_CONSENT = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "TEST_ADAPTER" }, classes: {
  CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "ALLOWED", AGGREGATE_METRICS: "CONSENT_REQUIRED", SOURCE: "ALLOWED", BAR_WINDOWS: "ALLOWED", PRIVATE_NOTES: "ALLOWED" } }] });
const REAL_POLICY = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "REAL_PROVIDER" }, classes: {
  CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "ALLOWED", AGGREGATE_METRICS: "ALLOWED", SOURCE: "ALLOWED", BAR_WINDOWS: "ALLOWED", PRIVATE_NOTES: "ALLOWED" } }] });

/** The canonical document with the test profile relabelled as a real provider on a real-looking connection (no secret, a handle only). */
const asReal = (doc: Capabilities): Capabilities => ({
  ...doc,
  connections: doc.connections.map((connection, index) => (index === 0 ? { ...connection, auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API" } : connection)),
  model_profiles: doc.model_profiles.map((profile, index) => (index === 0 ? { ...profile, runtime_label: "REAL_PROVIDER", auth_mode: "SERVER_HELD_API_KEY", billing_mode: "METERED_API" } : profile)),
});

describe("S11-C2 · conformance through the provider test adapter (A: §5.3, §5.4, CA-20, CA-21)", () => {
  it("lists the fifteen A: §5.3 scenarios and the three A: §5.4 rules, each with its addendum wording", () => {
    expect(CONFORMANCE_SCENARIOS.map((scenario) => scenario.id)).toEqual([
      "S01_TEXT_STREAMING", "S02_EVIDENCE_READ", "S03_QUESTION_REPLY_CONTINUATION", "S04_SOURCE_PROPOSAL", "S05_EXPERIMENT_PROPOSAL_AWAITS_APPROVAL",
      "S06_TOOL_REFUSED", "S07_BAD_SCHEMA", "S08_REPEATED_TOOL_AND_EVENT", "S09_STREAM_CUT_BEFORE_AND_AFTER_TOOL", "S10_STOP", "S11_PROVIDER_UNAVAILABLE",
      "S12_USAGE_PARTIAL_CUMULATIVE", "S13_COMPACTION_AND_REVIEW_REQUESTS", "S14_USER_REVOKED", "S15_LATE_RESPONSE",
      "O1_ONE_ORCHESTRATOR", "O2_RECEIPT_BEFORE_DEPENDENT_WORK", "O3_PROVIDER_RETRY_NEVER_RERUNS",
    ]);
    for (const scenario of CONFORMANCE_SCENARIOS) expect(scenario.addendum).toMatch(/^A: §5\.[34]/);
    expect(CONFORMANCE_SCENARIOS.filter((scenario) => scenario.lane === "LIVE_CAPABLE").map((scenario) => scenario.id)).toEqual(["S01_TEXT_STREAMING", "S10_STOP"]);
  });

  for (const scenario of CONFORMANCE_SCENARIOS) {
    it(`${scenario.id}: ${scenario.title}`, async () => {
      const summary = await runProviderSmoke({ only: [scenario.id] });
      const result = summary.results[0];
      expect(result.checks.filter((check) => !check.ok), result.reason ?? "").toEqual([]);
      expect(result.status).toBe("PASS");
      // S11-K2 (A: 5.9): S13's positive review branch reads the labelled FIXTURE evidence for the review readiness gate.
      expect(result.label).toBe(scenario.id === "S02_EVIDENCE_READ" || scenario.id === "S13_COMPACTION_AND_REVIEW_REQUESTS" ? "PASS · fixture" : "PASS · test adapter");
    }, 60_000);
  }

  it("the bridge lane never reports a scripted scenario PASS: NOT_RUN with its reason; no bridge → every row NOT_RUN", async () => {
    const none = await runProviderSmoke({ lane: "BRIDGE" });
    expect(none.totals).toEqual({ PASS: 0, FAIL: 0, NOT_RUN: 18 });
    expect(none.results.find((row) => row.id === "S02_EVIDENCE_READ")?.reason).toMatch(/test adapter/);
    // A registered bridge (here the canonical fixture bridge stands in, by configuration only) runs the two live-capable rows with looser checks.
    const live = await runProviderSmoke({ lane: "BRIDGE", bridge: () => new FixtureBridge(), only: ["S01_TEXT_STREAMING", "S02_EVIDENCE_READ"] });
    expect(live.results.map((row) => [row.id, row.status])).toEqual([["S01_TEXT_STREAMING", "PASS"], ["S02_EVIDENCE_READ", "NOT_RUN"]]);
    expect(live.results[0].label).toBe("PASS · live bridge (unscripted checks only)");
    expect(formatSmokeSummary(live)).toMatch(/totals: PASS 1 · FAIL 0 · NOT_RUN 1$/);
  }, 60_000);

  it("every event the scenarios persist is a valid public event", async () => {
    const adapter = new ProviderTestAdapter((context) => [started(), text("hi"), { event: "usage.updated", payload: scriptUsage(context, 0, 1, "FINAL", { ordinary: 1, read: 0, write: 0, output: 1 }) }, end()]);
    const h = conformanceHarness({ adapter });
    const session = await h.createSession();
    await h.send(session.session_id, "hi");
    await h.worker.drain();
    for (const event of await h.activity(session.session_id)) expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
  });
});

describe("S11-C2 · one orchestrator (A: §5.4)", () => {
  it("is written down once: the gateway issues every next step and runs every tool; a provider retry never re-runs a side effect; Stop is the model turn only", () => {
    expect(AI_NATIVE_ORCHESTRATION).toMatchObject({ exchange_loop_mode: "STEPWISE_CONTINUATION", next_step_issuer: "AI_NATIVE_GATEWAY", tool_executor: "AI_NATIVE_GATEWAY",
      model_turn_owner: "PROVIDER_BRIDGE", provider_retry_reruns_side_effects: false, stop_effect: "NONE_MODEL_TURN_ONLY" });
    expect(AI_NATIVE_ORCHESTRATION.receipts_before_dependent_work).toContain("TOOL_RESULT_CHECKPOINT_BEFORE_SUBMISSION");
    expect(exchangeLoopIncompatibility("STEPWISE_CONTINUATION")).toBeNull();
    expect(exchangeLoopIncompatibility("SDK_LOOP_WITH_GATEWAY_CALLBACK")).toMatch(/^EXCHANGE_LOOP_MODE SDK_LOOP_WITH_GATEWAY_CALLBACK/);
  });

  it("a capability document with an SDK loop is contract-incompatible (typed absence, projected, never admitted)", async () => {
    const adapter = new ProviderTestAdapter(() => [], { capabilities: (doc) => ({ ...doc, contract: { ...doc.contract, exchange_loop_mode: "SDK_LOOP_WITH_GATEWAY_CALLBACK" } }) });
    const doc = await adapter.getCapabilities({ connectionRef: "default", actorContextRef: "actor_context:c2" });
    expect(contractCompatibility(doc.contract)).toEqual({ compatible: false, incompatibility: expect.stringMatching(/^EXCHANGE_LOOP_MODE /) });
    const h = conformanceHarness({ adapter });
    const read = await h.capabilities.read(CONFORMANCE_WORKSPACE, h.actor.actorUserId);
    expect(read.absence).toBe("PROVIDER_CONTRACT_INCOMPATIBLE");
    expect(h.capabilities.project(read, null).contract).toMatchObject({ exchange_loop_mode: "SDK_LOOP_WITH_GATEWAY_CALLBACK", compatible: false });
  });
});

describe("S11-C2 · revocation at the gateway between events (F11-04, BR-104 consumer, A: §7.3)", () => {
  it("a tool after a lost membership ends the model turn at once: cancelled POLICY, nothing more streamed, dispatched or submitted", async () => {
    let revoke = () => undefined as void;
    const adapter = new ProviderTestAdapter(() => [started(), text("a"), { marker: "revoke" }, tool("tc_m_1", "research.read_session_context", {}), text("b"), tool("tc_m_2", "research.read_session_context", {}),
      awaitTools(["tc_m_1", "tc_m_2"])], { onMarker: () => revoke() });
    const h = conformanceHarness({ adapter });
    revoke = () => h.revokeMembership();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "read");
    await h.worker.drain();
    const toolEvents = h.store.state.events.filter((row) => row.type === "tool.call.completed");
    expect(toolEvents.map((row) => row.payload.tool_call_id)).toEqual(["tc_m_1"]);
    expect(adapter.cancels).toEqual(["POLICY"]);
    expect(adapter.submittedTools).toEqual([]);
    expect(h.store.state.turns[sent.attempt.turn_id]?.text).toBe("a");
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "MEMBERSHIP_REVOKED" });
    expect(h.providerStore.state.invalidations.map((row) => [row.reason, row.actor_user_id, row.attempt_id])).toEqual([["MEMBERSHIP_REVOKED", h.actor.actorUserId, sent.attempt.attempt_id]]);
  });

  it("a question card asked of a revoked member is never written; the model turn ends MEMBERSHIP_REVOKED", async () => {
    let revoke = () => undefined as void;
    const adapter = new ProviderTestAdapter((context) => [started(), { marker: "revoke" }, question(context.taskId), { event: "turn.completed", payload: {
      terminal_reason: "AWAITING_INTERACTION", pending_tool_call_ids: [], pending_interaction_id: "interaction_c2", final_usage_receipt_id: null, notices: [] } }], { onMarker: () => revoke() });
    const h = conformanceHarness({ adapter });
    revoke = () => h.revokeMembership();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "ask me");
    await h.worker.drain();
    expect(Object.values(h.store.state.interactions)).toEqual([]);
    expect(h.store.state.attempts[sent.attempt.attempt_id]).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(h.store.state.tasks[sent.task.task_id]?.state_reason).toBe("MEMBERSHIP_REVOKED");
  });

  it("BR-97 / BR-104: a consent revoked after the tool ran stops its result from leaving: cancelled POLICY, nothing submitted", async () => {
    let revoke = async () => undefined as void;
    const adapter = new ProviderTestAdapter(() => [started(), tool("tc_ev_1", "research.read_evidence", { run_id: RUN_ID, sections: ["summary"] }), { marker: "revoke-consent" },
      awaitTools(["tc_ev_1"]), started(), text("never"), end()], { onMarker: () => revoke() });
    const h = conformanceHarness({ adapter, policy: POLICY_METRICS_CONSENT });
    const session = await h.createSession("ASK", [{ ref_kind: "RUN", ref: RUN_ID }]);
    const consent = await h.provider.createConsent(h.actor, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["AGGREGATE_METRICS"],
      idempotency_key: h.key("consent") });
    revoke = async () => {
      await h.provider.revokeConsent(h.actor, consent.consent_id, { session_id: session.session_id, idempotency_key: h.key("revoke") });
    };
    const sent = await h.send(session.session_id, "read the evidence");
    await h.worker.drain();
    const completed = h.store.state.events.find((row) => row.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({ outcome: "SUCCEEDED" });
    expect(adapter.submittedTools).toEqual([]);
    expect(adapter.cancels).toEqual(["POLICY"]);
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "EGRESS_CONSENT_REQUIRED" });
  });

  it("AUTH_REVOKED: the task fails, retry is refused (S7 rules), the capability cache is invalidated on every instance, a reconnect on a revoked connection is refused typed with no turn call", async () => {
    let revoked = false;
    const adapter = new ProviderTestAdapter((context) => (context.attemptIndex === 0 ? [started(), authRevoked] : [started(), text("never"), end()]), {
      capabilities: (doc) => (revoked ? { ...doc, connections: doc.connections.map((connection, index) => (index === 0 ? { ...connection, state: "REVOKED" as never } : connection)) } : doc),
    });
    const h = conformanceHarness({ adapter });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    expect(h.store.state.tasks[sent.task.task_id]?.state).toBe("FAILED");
    const retry = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") }).then(() => null, (error: { code?: string; status?: number }) => error);
    expect([retry?.status, retry?.code]).toEqual([409, "AI_NATIVE_TURN_NOT_RETRYABLE"]);
    expect(h.providerStore.state.invalidations.map((row) => row.reason)).toEqual(["AUTH_REVOKED"]);
    revoked = true;
    const reads = adapter.capabilityQueries.length;
    const starts = adapter.turnCalls().filter((call) => call === "startTurn").length;
    const second = await h.send(session.session_id, "again");
    await h.worker.drain();
    expect(adapter.capabilityQueries.length).toBe(reads + 1);
    expect(adapter.turnCalls().filter((call) => call === "startTurn").length).toBe(starts);
    const failed = h.store.state.events.filter((row) => row.type === "turn.failed" && row.attempt_id === second.attempt.attempt_id).map((row) => row.payload);
    expect(failed).toEqual([expect.objectContaining({ code: "PROVIDER_UNAVAILABLE", side_effect_state: "NONE_DISPATCHED" })]);
  });

  it("a resume after a lost membership is cancelled before any bridge call (reconnect refused)", async () => {
    let revoke = () => undefined as void;
    const adapter = new ProviderTestAdapter(() => [started(), text("a"), { marker: "revoke" }, { cut: { replay: 0 } }, text("b"), end()], { onMarker: () => revoke() });
    const h = conformanceHarness({ adapter });
    revoke = () => h.revokeMembership();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "stream");
    await h.worker.drain();
    expect(adapter.calls).not.toContain("resumeTurn");
    expect(h.store.state.tasks[sent.task.task_id]?.state_reason).toBe("MEMBERSHIP_REVOKED");
  });
});

describe("S11-C2 · capability cache TTL, bound and shared invalidation key (F11-07, BR-100)", () => {
  function instances() {
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(CONFORMANCE_WORKSPACE, "usr_cache_a");
    const store = new AiNativeProviderMemoryStore(sessions);
    const bridge = new ProviderTestAdapter(() => []);
    const clock = new ConformanceClock();
    const config = { FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_EGRESS_POLICY: "", AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000 } as ControlApiConfig;
    const make = (withStore: boolean) => new AiNativeCapabilityService(bridge, new AiNativeActorContextService(store), clock, config, withStore ? store : null);
    return { store, bridge, clock, make };
  }

  it("two instances share the invalidation key: an AUTH_REVOKED seen by one makes the other read again before its TTL", async () => {
    const { store, bridge, make } = instances();
    const a = make(true);
    const b = make(true);
    await a.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    await b.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    await b.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    expect(bridge.capabilityQueries).toHaveLength(2);
    await a.invalidatePersisted({ workspaceId: CONFORMANCE_WORKSPACE, actorUserId: "usr_cache_a" }, "AUTH_REVOKED");
    expect(store.state.invalidations).toHaveLength(1);
    await b.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    expect(bridge.capabilityQueries).toHaveLength(3);
    await b.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    expect(bridge.capabilityQueries).toHaveLength(3);
  });

  it("without a store the S8 per-instance cache stands (no key, served until the TTL)", async () => {
    const { bridge, clock, make } = instances();
    const plain = make(false);
    await plain.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    await plain.invalidatePersisted({ workspaceId: CONFORMANCE_WORKSPACE, actorUserId: "usr_cache_b" }, "AUTH_REVOKED");
    await plain.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    expect(bridge.capabilityQueries).toHaveLength(1);
    clock.t += 60_001;
    await plain.read(CONFORMANCE_WORKSPACE, "usr_cache_a");
    expect(bridge.capabilityQueries).toHaveLength(2);
  });

  it("is bounded: past CAPABILITY_CACHE_MAX_ENTRIES the oldest entry is dropped and read again", async () => {
    const { bridge, make } = instances();
    const service = make(false);
    for (let index = 0; index <= CAPABILITY_CACHE_MAX_ENTRIES; index += 1) await service.read(CONFORMANCE_WORKSPACE, `usr_${index}`);
    expect(bridge.capabilityQueries).toHaveLength(CAPABILITY_CACHE_MAX_ENTRIES + 1);
    await service.read(CONFORMANCE_WORKSPACE, `usr_${CAPABILITY_CACHE_MAX_ENTRIES}`);
    expect(bridge.capabilityQueries).toHaveLength(CAPABILITY_CACHE_MAX_ENTRIES + 1);
    await service.read(CONFORMANCE_WORKSPACE, "usr_0");
    expect(bridge.capabilityQueries).toHaveLength(CAPABILITY_CACHE_MAX_ENTRIES + 2);
  });

  it("BR-100: a binding that names another actor than its session owner is an identity change: refused, both actors' caches invalidated", async () => {
    const adapter = new ProviderTestAdapter((context) => [started(), text("x"), end()]);
    const h = conformanceHarness({ adapter });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    const sessionRow = h.store.state.sessions[session.session_id];
    const attempt = h.store.state.attempts[sent.attempt.attempt_id];
    const binding = h.providerStore.state.bindings[0];
    // A corrupted / switched identity cannot be written through the guards; the row is replaced in place to reproduce the fact.
    h.providerStore.state.bindings[0] = { ...binding, actor_user_id: "usr_someone_else" };
    const outcome = await h.providerGateway.prepare({ session: sessionRow, attempt: { ...attempt, status: "STREAMING" } }, "CONTINUE");
    expect(outcome).toEqual({ ok: false, cancel: true, reason: "PROVIDER_ACTOR_MISMATCH" });
    expect(h.providerStore.state.invalidations.map((row) => [row.reason, row.actor_user_id]).sort()).toEqual([
      ["IDENTITY_CHANGED", "usr_conformance_a"], ["IDENTITY_CHANGED", "usr_someone_else"]]);
  });
});

describe("S11-C2 · one egress send verdict on every path (BR-97)", () => {
  it("an external profile without a configured rule is refused before any class rule; a test adapter is configured by construction", () => {
    const none = new EgressPolicy();
    const real = { model_profile_ref: "profile_real", runtime_label: "REAL_PROVIDER" as const, billing_mode: "METERED_API" };
    const test = { model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER" as const, billing_mode: "NONE_TEST" };
    expect([none.configuredFor(real), none.configuredFor(test), none.configuredFor({ ...test, runtime_label: "NOT_ENABLED" })]).toEqual([false, true, false]);
    const allowed = Object.fromEntries(Object.keys(none.rulesFor(test)).map((name) => [name, "ALLOWED"])) as ReturnType<EgressPolicy["rulesFor"]>;
    expect(egressSendVerdict(none, real, allowed, ["CONVERSATION"], new Set())).toEqual({ ok: false, gate: "EGRESS_POLICY_NOT_CONFIGURED", classes: ["CONVERSATION"] });
    const configured = EgressPolicy.fromSetting(REAL_POLICY);
    expect(configured.configuredFor(real)).toBe(true);
    expect(egressSendVerdict(configured, real, configured.rulesFor(real), ["CONVERSATION", "ATTACHMENTS"], new Set())).toEqual({ ok: false, gate: "EGRESS_POLICY_DENIED", classes: ["ATTACHMENTS"] });
    expect(egressSendVerdict(configured, real, configured.rulesFor(real), ["CONVERSATION"], new Set())).toEqual({ ok: true });
  });

  it("a deployment that loses its policy while an attempt is live: tool time and the content pull refuse the real profile (no egress policy configured)", async () => {
    const adapter = new ProviderTestAdapter((context) => [started(), text("x"), end()], { capabilities: asReal });
    const withPolicy = conformanceHarness({ adapter, policy: REAL_POLICY });
    const session = await withPolicy.createSession();
    const sent = await withPolicy.send(session.session_id, "hello");
    const attempt = withPolicy.store.state.attempts[sent.attempt.attempt_id];
    const prepared = await withPolicy.providerGateway.prepare({ session: withPolicy.store.state.sessions[session.session_id], attempt }, "START");
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    // The same stores, another instance booted without AI_NATIVE_EGRESS_POLICY.
    const capabilities = new AiNativeCapabilityService(withPolicy.bridge, withPolicy.actorContexts, withPolicy.clock,
      { ...withPolicy.config, AI_NATIVE_EGRESS_POLICY: "" } as ControlApiConfig, withPolicy.providerStore);
    const hooks = new AiNativeProviderGateway(capabilities, withPolicy.providerStore, withPolicy.clock);
    expect(await hooks.checkTool(prepared.binding, prepared.rules, "research.read_session_context", prepared.profile)).toMatchObject({
      ok: false, code: "EGRESS_POLICY_DENIED", message_safe: expect.stringMatching(/^No egress policy is configured for this real provider/) });
    expect(await withPolicy.providerGateway.checkTool(prepared.binding, prepared.rules, "research.read_session_context", prepared.profile)).toEqual({ ok: true });
    const { AiNativeContextMaterializerService } = await import("../src/ai-native/provider/materialize/materializer.service");
    const materializer = new AiNativeContextMaterializerService(withPolicy.actorContexts, withPolicy.contextStore, withPolicy.providerStore, capabilities);
    await withPolicy.store.withSystem((tx) => tx.updateAttempt(attempt.attempt_id, { status: "STREAMING" }));
    const pulled = await pullContent(materializer, { actor_context_ref: prepared.binding.binding_id, turn_id: attempt.turn_id, attempt_id: attempt.attempt_id, request_key: attempt.request_key });
    expect(pulled).toMatchObject({ ok: false, refusal: { code: "EGRESS_POLICY_DENIED", message_safe: EGRESS_NOT_CONFIGURED_MESSAGE.replace("nothing was sent", "nothing was returned") } });
    expect(EGRESS_NOT_CONFIGURED_MESSAGE).toMatch(/nothing was sent\.$/);
  });

  it("with no policy a real profile is never admitted: no binding, no turn call; a capsule for the provider stops at its gate", async () => {
    const adapter = new ProviderTestAdapter((context) => [started(), text("x"), end()], { capabilities: asReal });
    const h = conformanceHarness({ adapter });
    const session = await h.createSession();
    await h.send(session.session_id, "hello");
    await h.worker.drain();
    expect(adapter.turnCalls()).toEqual([]);
    expect(h.providerStore.state.bindings).toEqual([]);
    const read = await h.capabilities.read(CONFORMANCE_WORKSPACE, h.actor.actorUserId);
    expect(read.profiles[0]).toMatchObject({ admitted: false, reason: "EGRESS_NOT_ADMITTED" });
  });
});

describe("S11-C2 · content pull and connection handles for a real adapter (BR-95, BR-103 consumer prep)", () => {
  it("maps every pull refusal to the bridge error the adapter ends the turn with (nothing dispatched)", () => {
    expect(materializeRefusalToBridgeError("CONTEXT_TOO_LARGE", "too large")).toMatchObject({ code: "CONTEXT_TOO_LARGE", consumer_action: "SHRINK_CONTEXT", retryable: true, side_effect_state: "NONE_DISPATCHED" });
    expect(materializeRefusalToBridgeError("ACTOR_CONTEXT_NOT_LIVE", "x")).toMatchObject({ code: "CANCELLED", consumer_action: "NONE" });
    expect(materializeRefusalToBridgeError("EGRESS_CONSENT_REQUIRED", "x")).toMatchObject({ code: "CAPABILITY_UNSUPPORTED", consumer_action: "WAIT_USER" });
    for (const code of ["EGRESS_POLICY_DENIED", "CONTEXT_DIGEST_MISMATCH"] as const) expect(materializeRefusalToBridgeError(code, "x")).toMatchObject({ code: "CAPABILITY_UNSUPPORTED", consumer_action: "NONE", auto_fallback: false });
  });

  it("an adapter whose pull is refused ends the turn typed through the boundary; the task can retry after shrinking", async () => {
    const refusing = { materialize: async () => { throw new AiNativeMaterializeRefusalError("CONTEXT_TOO_LARGE", "The estimated context is too large; nothing was returned."); } };
    const adapter = new ProviderTestAdapter(() => [started(), text("never"), end()], { pull: refusing });
    const h = conformanceHarness({ adapter });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "hello");
    await h.worker.drain();
    expect(adapter.pulls.map((pull) => pull.ok)).toEqual([false]);
    const failed = h.store.state.events.find((row) => row.type === "turn.failed")?.payload;
    expect(failed).toMatchObject({ code: "CONTEXT_TOO_LARGE", consumer_action: "SHRINK_CONTEXT", retryable: true });
    expect(h.store.state.turns[sent.attempt.turn_id]?.text ?? null).toBeNull();
    expect(h.store.state.tasks[sent.task.task_id]?.state).toBe("WAITING_INPUT");
  });

  it("the real materializer answers the test adapter's pull with the attempt's content (refs only in the request)", async () => {
    let target: ReturnType<typeof conformanceHarness> | null = null;
    const adapter = new ProviderTestAdapter(() => [started(), text("ok"), end()], { pull: { materialize: (request, signal) => target!.materializer.materialize(request, signal) } });
    const h = conformanceHarness({ adapter });
    target = h;
    const session = await h.createSession();
    await h.send(session.session_id, "pull me");
    await h.worker.drain();
    const pull = adapter.pulls[0];
    expect(pull?.ok).toBe(true);
    if (pull?.ok) {
      expect(pull.content.messages[0]).toMatchObject({ role: "USER", content: "pull me", content_trust: "USER_TEXT" });
      expect(pull.content.request_key).toBe(adapter.requests[0].request_key);
    }
    expect(JSON.stringify(adapter.requests[0])).not.toContain("pull me");
  });

  it("BR-103: a bound connection resolver names the actor's handle; an invalid handle is a typed absence with no bridge call; unbound → \"default\"", async () => {
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(CONFORMANCE_WORKSPACE, "usr_conn_a");
    const store = new AiNativeProviderMemoryStore(sessions);
    const config = { FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_EGRESS_POLICY: "", AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000 } as ControlApiConfig;
    const service = (resolver: { connectionRefFor: () => Promise<string | null> } | null) => {
      const bridge = new ProviderTestAdapter(() => []);
      return { bridge, capabilities: new AiNativeCapabilityService(bridge as AgentBridgePort, new AiNativeActorContextService(store), new ConformanceClock(), config, store, resolver) };
    };
    const resolved = service({ connectionRefFor: async () => "conn_usr_conn_a" });
    await resolved.capabilities.read(CONFORMANCE_WORKSPACE, "usr_conn_a");
    expect(resolved.bridge.capabilityQueries[0]?.connectionRef).toBe("conn_usr_conn_a");
    const invalid = service({ connectionRefFor: async () => "not a handle!" });
    expect((await invalid.capabilities.read(CONFORMANCE_WORKSPACE, "usr_conn_a")).absence).toBe("PROVIDER_NOT_CONNECTED");
    expect(invalid.bridge.capabilityQueries).toEqual([]);
    const unbound = service(null);
    await unbound.capabilities.read(CONFORMANCE_WORKSPACE, "usr_conn_a");
    expect(unbound.bridge.capabilityQueries[0]?.connectionRef).toBe(CAPABILITY_DEFAULT_CONNECTION_REF);
  });
});

describe("S11-C2 · wave-1 follow-ups B4-F15-04 / B4-F15-05", () => {
  async function settledSession(flags: Record<string, string>) {
    const adapter = new ProviderTestAdapter(() => [started(), text("done"), end()]);
    const h = conformanceHarness({ adapter, contextV1: true, config: { FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8, ...flags } });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "first");
    await h.worker.drain();
    return { h, session, sent };
  }

  it("F15-04: tasks.control BRANCH is NOT_APPLIED; with branches on the reason names the branch route, off it is the S10 reason", async () => {
    const on = await settledSession({ FEATURE_AI_NATIVE_BRANCHES: "true" });
    const branchOn = await on.h.messages.control(on.h.actor, on.sent.task.task_id, { control: "BRANCH", idempotency_key: on.h.key("ctl") });
    expect([branchOn.applied, branchOn.reason_code]).toEqual([false, "BRANCH_USE_BRANCHES_CREATE"]);
    const off = await settledSession({});
    const branchOff = await off.h.messages.control(off.h.actor, off.sent.task.task_id, { control: "BRANCH", idempotency_key: off.h.key("ctl") });
    expect([branchOff.applied, branchOff.reason_code]).toEqual([false, "BRANCH_NOT_AVAILABLE"]);
  });

  it("F15-05: a created branch appends one BRANCH_CHANGED invalidation to its parent (subject BRANCH), published; a replay appends nothing", async () => {
    const { h, session } = await settledSession({ FEATURE_AI_NATIVE_BRANCHES: "true" });
    const branches = new AiNativeBranchesService(h.contextStore, h.clock, h.config, null, h.fanout);
    const published: string[] = [];
    h.fanout.subscribe(session.session_id, (event) => published.push(`${event.type}:${String((event.payload as { reason_code?: string }).reason_code ?? "")}`));
    const idem = h.key("branch");
    const created = await branches.create(h.actor, CONFORMANCE_WORKSPACE, session.session_id, { reason: "try a shorter lookback", idempotency_key: idem });
    const invalidations = h.store.state.events.filter((row) => row.session_id === session.session_id && row.type === "snapshot.invalidated"
      && row.payload.reason_code === "BRANCH_CHANGED");
    expect(invalidations.map((row) => row.payload.subject)).toEqual([{ kind: "BRANCH", id: created.branch.branch_id, parent_id: created.child_session.session_id, revision: null, state: "CREATED" }]);
    const announced = (await h.activity(session.session_id)).filter((event) => event.type === "snapshot.invalidated" && (event.payload as { reason_code: string }).reason_code === "BRANCH_CHANGED");
    expect(announced.map((event) => AiNativeEventSchema.safeParse(event).success)).toEqual([true]);
    expect(published).toContain("snapshot.invalidated:BRANCH_CHANGED");
    await branches.create(h.actor, CONFORMANCE_WORKSPACE, session.session_id, { reason: "try a shorter lookback", idempotency_key: idem });
    expect(h.store.state.events.filter((row) => row.payload.reason_code === "BRANCH_CHANGED")).toHaveLength(1);
    expect(newAiNativeId("pci")).toMatch(/^pci_[a-z2-7]{20}$/);
  });
});

describe("S11-C2 · smoke runner swaps the adapter by configuration only (A: §5.5, CA-22)", () => {
  async function captured(run: () => Promise<number>): Promise<{ code: number; out: string }> {
    const writes: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; }) as typeof process.stdout.write);
    try {
      const code = await run();
      return { code, out: writes.join("") };
    } finally {
      spy.mockRestore();
    }
  }

  it("accepts createSmokeBridge, a useValue, a dependency-free useFactory or useClass; reports anything else, never guesses", () => {
    const bridge = new FixtureBridge();
    class ZeroArg extends FixtureBridge {}
    class NeedsDeps { constructor(readonly dep: unknown) {} }
    expect(bridgeFromModule({ createSmokeBridge: () => bridge })).toMatchObject({ ok: true });
    const value = bridgeFromModule({ AI_NATIVE_PROVIDER_ADAPTERS: [{ provide: AI_NATIVE_PROVIDER_ADAPTER, useValue: bridge }] });
    expect(value.ok && value.make()).toBe(bridge);
    const factory = bridgeFromModule({ AI_NATIVE_PROVIDER_ADAPTERS: [{ provide: AI_NATIVE_PROVIDER_ADAPTER, useFactory: () => bridge }] });
    expect(factory.ok && factory.make()).toBe(bridge);
    const klass = bridgeFromModule({ AI_NATIVE_PROVIDER_ADAPTERS: [{ provide: AI_NATIVE_PROVIDER_ADAPTER, useClass: ZeroArg }] });
    expect(klass.ok && klass.make()).toBeInstanceOf(ZeroArg);
    expect(bridgeFromModule({})).toEqual({ ok: false, reason: "the module exports neither createSmokeBridge nor AI_NATIVE_PROVIDER_ADAPTERS" });
    expect(bridgeFromModule({ AI_NATIVE_PROVIDER_ADAPTERS: [{ provide: "OTHER", useValue: bridge }] })).toEqual({ ok: false, reason: "AI_NATIVE_PROVIDER_ADAPTERS binds no AI_NATIVE_PROVIDER_ADAPTER" });
    expect(bridgeFromModule({ AI_NATIVE_PROVIDER_ADAPTERS: [{ provide: AI_NATIVE_PROVIDER_ADAPTER, useClass: NeedsDeps }] })).toMatchObject({ ok: false });
    expect(bridgeFromModule({ AI_NATIVE_PROVIDER_ADAPTERS: [{ provide: AI_NATIVE_PROVIDER_ADAPTER, useFactory: () => bridge, inject: ["X"] }] })).toMatchObject({ ok: false });
  });

  it("the default lane is the test adapter (exit 0 on PASS); the bridge lane with no loadable module runs nothing and says why", async () => {
    const adapter = await captured(() => smokeMain(["--only=S01_TEXT_STREAMING,O1_ONE_ORCHESTRATOR"], {}));
    expect(adapter.code).toBe(0);
    expect(adapter.out).toContain("PASS 2");
    const bridge = await captured(() => smokeMain(["--json"], { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: "/nonexistent/s11c2/adapter.module.js" }));
    expect(bridge.code).toBe(3); // S11-K3 (C-L7): nothing ran → exit 3 (SMOKE_EXIT.NOTHING_RAN), unless --allow-not-run
    expect(bridge.out).toContain("bridge module not loadable");
    const summary = JSON.parse(bridge.out.slice(bridge.out.indexOf("{"))) as { lane: string; totals: Record<string, number> };
    // S11-K3 (CA-22): the bridge lane also lists the four live checks (NOT_RUN without a module).
    expect([summary.lane, summary.totals.PASS, summary.totals.FAIL, summary.totals.NOT_RUN]).toEqual(["BRIDGE", 0, 0, CONFORMANCE_SCENARIOS.length + 4]);
  });
});
