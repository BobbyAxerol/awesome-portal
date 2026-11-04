/**
 * S8-B1 · provider boundary, capability, binding, egress, consent,
 * preference, failure mapping and snapshot axis without a database
 * (DX-233…DX-243, DX-251; HF-V1-10, -11, -14, -15, -16, -18, -20; UXB-T056,
 * T057, T074 egress / membership half, T093).
 *
 * Every service runs on the in-memory stores, wired as the module binds them
 * (`providerHarness`); bridges are FixtureBridge or the test-only
 * ScriptedBridge. Flag off is compared with the S7 wiring itself.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { providerBridge } from "../src/ai-native/ai-native.module";
import type { AgentBridgePort, BridgeRequest } from "../src/ai-native/bridge/contract";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AI_NATIVE_TOOL_CATALOG } from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { BridgeRequestSchema } from "../src/ai-native/provider/bridge.schemas";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { EGRESS_CLASSES, EgressPolicy, evaluateEgress, parseEgressPolicy } from "../src/ai-native/provider/egress";
import { blockEgressClass, TOOL_EGRESS_CLASSES, toolEgressClass } from "../src/ai-native/provider/egress-classes";
import {
  AiNativeActorContextSchema,
  AiNativeEgressConsentPageSchema,
  AiNativeEgressConsentSchema,
  AiNativeProviderBindingSchema,
  AiNativeProviderCapabilitiesSchema,
  AiNativeProviderPreferenceSchema,
} from "../src/ai-native/provider/provider.contract";
import { AiNativeProviderEnabledGuard } from "../src/ai-native/provider/provider.controller";
import { AiNativeProviderService } from "../src/ai-native/provider/provider.service";
import { ValidatingBridge } from "../src/ai-native/provider/validating-bridge";
import { AiNativeContextMaterializationSchema } from "../src/ai-native/provider/materializer.contract";
import { AiNativeActivityPageSchema, AiNativeEventSchema, AiNativeSessionSnapshotSchema, AiNativeUsageSummarySchema, type AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeActorUsageSummarySchema, AiNativePricingSnapshotSchema } from "../src/ai-native/usage/usage-v2.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import {
  ACTOR_A,
  ACTOR_B,
  loadBridgeFixture,
  loadProviderFixture,
  providerHarness,
  ScriptedBridge,
  StepClock,
  WS,
  type ProviderHarness,
  type TranscriptItem,
} from "./ai-native-bridge-conformance.harness";
import { testConfig } from "./harness";
// S8-D1-F1: the priced usage sample comes from D1's usage v2 service and pricing code.
import { ACTOR_A as USAGE_ACTOR, usageHarness } from "./ai-native-benchmark.harness";
import { attemptCost, loadPricingSnapshot, priceAttempt, priceReceipt } from "../src/ai-native/usage/pricing";
import { openApiValidator } from "./research-rf05-openapi";

// ---------------------------------------------------------------- fixtures

type Caps = ReturnType<typeof baseCaps>;
const baseCaps = () => loadBridgeFixture<Record<string, any>>("capabilities");

function twoAdmittedCaps(): Caps {
  const caps = baseCaps();
  const second = structuredClone(caps.model_profiles[0]);
  second.model_profile_ref = "profile_test_adapter_b";
  second.model = "deterministic_fixture_model_b";
  second.cache.resolved_for.model = "deterministic_fixture_model_b";
  caps.model_profiles.splice(1, 0, second);
  return caps;
}

function realCaps(): Caps {
  const caps = baseCaps();
  caps.connections[1].state = "CONNECTED";
  caps.model_profiles[1].runtime_label = "REAL_PROVIDER";
  return caps;
}

function disconnectedCaps(): Caps {
  const caps = baseCaps();
  caps.connections[0].state = "REVOKED";
  return caps;
}

function incompatibleCaps(): Caps {
  const caps = baseCaps();
  caps.contract.contract_version = "2.0.0";
  return caps;
}

/** The transcript a request names (`…:fixture.<name>`), else plain text; overrides by name. */
const byFixture = (overrides: Record<string, readonly unknown[]> = {}) => (request: BridgeRequest): readonly unknown[] => {
  const name = /:fixture\.([a-z_]+)$/.exec(request.message_bundle_ref)?.[1] ?? "plain_text";
  return overrides[name] ?? loadBridgeFixture(`transcript_${name}`);
};

const policyOf = (classes: Record<string, string>, match: Record<string, string> = { runtime_label: "TEST_ADAPTER" }) =>
  JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match, classes }] });

const CONSENT_WORKSPACE = policyOf({ CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "CONSENT_REQUIRED", AGGREGATE_METRICS: "ALLOWED" });
const CONSENT_BOTH = policyOf({ CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "CONSENT_REQUIRED", AGGREGATE_METRICS: "CONSENT_REQUIRED" });
const DENY_METRICS = policyOf({ CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "ALLOWED", AGGREGATE_METRICS: "DENIED" });

async function caught(promise: Promise<unknown>): Promise<AiNativeError> {
  const error = await promise.then(() => null, (value: unknown) => value);
  expect(error).toBeInstanceOf(AiNativeError);
  return error as AiNativeError;
}

const failedOf = (events: AiNativeEvent[]) => events.filter((event) => event.type === "turn.failed").map((event) => event.type === "turn.failed" ? event.payload : null);
const actionOf = (snapshot: { available_actions: Array<{ action_id: string }> }, id: string) => snapshot.available_actions.find((action) => action.action_id === id) as
  | { action_id: string; enabled: boolean; reason_code: string; target_ref: string | null } | undefined;

/** The S7 wiring exactly (no provider argument anywhere). */
function s7Harness(port: AgentBridgePort) {
  const store = new AiNativeMemoryStore();
  store.addMember(WS, ACTOR_A.actorUserId);
  store.addMember(WS, ACTOR_B.actorUserId);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const tools = new AiNativeToolExecutor(null);
  const gateway = new AgentGateway(store, port, fanout, clock, tools);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" } as never);
  const sessions = new AiNativeSessionService(store, fanout, clock);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  return { store, sessions, messages, worker };
}

/** Ids and digests replaced by order of appearance, so two runs compare byte for byte. */
function normalized(value: unknown): string {
  const seen = new Map<string, string>();
  return JSON.stringify(value).replace(/\b[a-z]{3}_[a-z2-7]{20}\b|sha256:[0-9a-f]{64}|"an-[a-z]+-[0-9a-f]{32}\\"/g, (match) => {
    if (!seen.has(match)) seen.set(match, `<${seen.size}>`);
    return seen.get(match)!;
  });
}

/** `normalized` without clock values (the provider path reads the clock for its binding row, so instants shift). */
const timeless = (value: unknown) => normalized(value).replace(/"([a-z_]*_utc_ms|[a-z_]*_at)":\d+/g, '"$1":<t>');

async function conversation(sessions: AiNativeSessionService, messages: AiNativeMessageService, worker: AiNativeTurnWorker, texts: string[]) {
  const session = (await sessions.create(ACTOR_A, { workspace_id: WS, mode: "ASK", idempotency_key: "create-00000001" }, WS)).session;
  let n = 0;
  for (const text of texts) {
    n += 1;
    const snap = await sessions.snapshot(ACTOR_A, session.session_id, null);
    await messages.send(ACTOR_A, session.session_id, { client_message_id: `msg-${String(n).padStart(8, "0")}`, idempotency_key: `send-${String(n).padStart(8, "0")}`,
      text, mode: "ASK", context_revision: snap.body.context.revision });
    await worker.drain();
  }
  const snapshot = (await sessions.snapshot(ACTOR_A, session.session_id, "view_main")).body;
  const events = (await sessions.activity(ACTOR_A, session.session_id, { after_seq: 0, limit: 200 })).body.items;
  const usage = (await sessions.usage(ACTOR_A, session.session_id)).body;
  return { snapshot, events, usage };
}

// ---------------------------------------------------------------- flag off and the adapter seam

describe("S8-B1 · flag off is S7 and the adapter seam (DX-233, DX-234)", () => {
  it("binds the S7 bridge instance itself while FEATURE_AI_NATIVE_PROVIDER is off; the boundary only when on", () => {
    const s7 = new FixtureBridge();
    const off = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000 } as const;
    expect(providerBridge(off, null, s7)).toBe(s7);
    expect(providerBridge({ ...off, FEATURE_AI_NATIVE: "false", FEATURE_AI_NATIVE_PROVIDER: "true" }, null, s7)).toBe(s7);
    const on = providerBridge({ ...off, FEATURE_AI_NATIVE_PROVIDER: "true" }, null, s7);
    expect(on).toBeInstanceOf(ValidatingBridge);
    expect((on as ValidatingBridge).inner).toBe(s7);
    expect((on as ValidatingBridge).origin).toBe("FIXTURE");
    const unavailable = providerBridge({ ...off, FEATURE_AI_NATIVE_PROVIDER: "true" }, null, new UnavailableBridge());
    expect((unavailable as ValidatingBridge).origin).toBe("UNAVAILABLE");
    const missing = providerBridge({ ...off, FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" }, null, s7);
    expect((missing as ValidatingBridge).origin).toBe("ADAPTER_NOT_REGISTERED");
    expect((missing as ValidatingBridge).inner).toBeInstanceOf(UnavailableBridge);
    const adapter = new ScriptedBridge([]);
    const registered = providerBridge({ ...off, FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" }, adapter, s7);
    expect((registered as ValidatingBridge).inner).toBe(adapter);
    expect((registered as ValidatingBridge).origin).toBe("ADAPTER");
  });

  it("defaults every S8 setting off or empty; refuses the adapter with the fixture bridge or without the provider flag", () => {
    const config = testConfig();
    expect(config).toMatchObject({
      FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false", FEATURE_AI_NATIVE_USAGE_V2: "false", AI_NATIVE_EGRESS_POLICY: "",
      AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60_000, AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000, AI_NATIVE_PRICING_SNAPSHOT_PATH: "",
    });
    expect(() => testConfig({ FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" })).toThrow(/AI_NATIVE_BRIDGE_CONFLICT/);
    expect(() => testConfig({ FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" })).toThrow(/requires FEATURE_AI_NATIVE_PROVIDER=true/);
    expect(() => testConfig({ AI_NATIVE_EGRESS_POLICY: "{\"schema_version\":\"ai_native.egress_policy.v1\",\"rules\":[{\"match\":{},\"classes\":{\"CONVERSATION\":\"MAYBE\"}}]}" }))
      .toThrow(/AI_NATIVE_EGRESS_POLICY invalid at \$\.rules\.0\.classes\.CONVERSATION/);
    expect(testConfig({ AI_NATIVE_EGRESS_POLICY: CONSENT_WORKSPACE }).AI_NATIVE_EGRESS_POLICY).toBe(CONSENT_WORKSPACE);
  });

  it("answers the neutral 404 AI_NATIVE_PROVIDER_NOT_ENABLED on every S8 route while the flag is off", () => {
    expect(() => new AiNativeProviderEnabledGuard({ FEATURE_AI_NATIVE_PROVIDER: "false" }).canActivate()).toThrow(AiNativeError);
    try {
      new AiNativeProviderEnabledGuard({ FEATURE_AI_NATIVE_PROVIDER: "false" }).canActivate();
    } catch (error) {
      expect(error).toMatchObject({ code: "AI_NATIVE_PROVIDER_NOT_ENABLED", status: 404 });
    }
    expect(new AiNativeProviderEnabledGuard({ FEATURE_AI_NATIVE_PROVIDER: "true" }).canActivate()).toBe(true);
  });

  it("keeps snapshot, events, usage and the bridge request byte for byte equal to the S7 wiring with the flag off", async () => {
    const s7Port = new ScriptedBridge(byFixture());
    const offPort = new ScriptedBridge(byFixture());
    const s7 = s7Harness(s7Port);
    const off = providerHarness({ provider: false, port: offPort });
    expect(off.bridge).toBe(offPort);
    const texts = ["Is gate timing different?", "fixture:read_tool please", "fixture:quota now"];
    const before = await conversation(s7.sessions, s7.messages, s7.worker, texts);
    const after = await conversation(off.sessions, off.messages, off.worker, texts);
    expect(normalized(after.snapshot)).toBe(normalized(before.snapshot));
    expect(normalized(after.events)).toBe(normalized(before.events));
    expect(normalized(after.usage)).toBe(normalized(before.usage));
    expect(normalized(offPort.requests)).toBe(normalized(s7Port.requests));
    expect(offPort.calls).toEqual(s7Port.calls);
    expect(after.snapshot.axes).not.toHaveProperty("provider");
    expect(after.snapshot.available_actions.some((action) => action.action_id.startsWith("provider."))).toBe(false);
    expect(off.providerStore.state.bindings).toEqual([]);
    expect(offPort.requests[0].actor_context_ref).toMatch(/^actor_context:ses_/);
    expect(off.capabilities.bridgeReads).toBe(0);
  });
});

// ---------------------------------------------------------------- capability read (DX-236)

describe("S8-B1 · capability read, cache and projection (DX-236, HF-V1-14, HF-V1-20)", () => {
  it("projects the fixture: TEST_ADAPTER admitted, paid / subscription NOT_ENABLED with reasons, no connection_ref, integrations NOT_ENABLED", async () => {
    const h = providerHarness();
    const session = await h.createSession();
    const { body } = await h.provider.capabilitiesOf(ACTOR_A, session.session_id);
    expect(AiNativeProviderCapabilitiesSchema.safeParse(body).success).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/connection_ref|approved_connection_ref|connection_paid_api_example/);
    expect(body).toMatchObject({ source: "BRIDGE", absence: null, bridge_version: "bridge_test_0.1.0", capability_revision: "cap_rev_0001",
      selected: { model_profile_ref: "profile_test_adapter_a", selection_source: "ONLY_ADMITTED" }, egress_policy_digest: h.capabilities.policy.digest });
    expect(body.profiles.map((profile) => [profile.model_profile_ref, profile.runtime_label, profile.admitted, profile.not_admitted_reason])).toEqual([
      ["profile_test_adapter_a", "TEST_ADAPTER", true, null],
      ["profile_paid_api_example", "NOT_ENABLED", false, "RUNTIME_NOT_ENABLED"],
      ["profile_subscription_example", "NOT_ENABLED", false, "RUNTIME_NOT_ENABLED"],
    ]);
    expect(body.connections.map((connection) => connection.index)).toEqual([0, 1, 2]);
    expect(body.optional_integrations.every((item) => item.state === "NOT_ENABLED")).toBe(true);
    expect(body.profiles[0].limits).toEqual({ max_context_tokens: null, max_output_tokens: null, max_tool_calls_per_step: 1 });
    // DX-238: no operator rule → a TEST_ADAPTER profile gets everything but ATTACHMENTS; NOT_ENABLED profiles get only the platform instructions.
    expect(body.profiles[0].egress).toEqual(Object.fromEntries(EGRESS_CLASSES.map((name) => [name, name === "ATTACHMENTS" ? "DENIED" : "ALLOWED"])));
    expect(Object.entries(body.profiles[1].egress).filter(([, rule]) => rule !== "DENIED")).toEqual([["PLATFORM_INSTRUCTIONS", "ALLOWED"]]);
  });

  it("caches per actor (A never sees B's read), expires by TTL and drops on invalidation; the context is transient and scope-only", async () => {
    const seen: unknown[] = [];
    let resolver: ProviderHarness["actorContexts"] | null = null;
    const port = new ScriptedBridge(byFixture());
    const original = port.getCapabilities.bind(port);
    port.getCapabilities = async (query) => {
      seen.push(await resolver!.resolve(query.actorContextRef));
      return original(query);
    };
    const h = providerHarness({ port, ttlMs: 1_000 });
    resolver = h.actorContexts;
    const a = await h.capabilities.read(WS, ACTOR_A.actorUserId);
    const b = await h.capabilities.read(WS, ACTOR_B.actorUserId);
    expect(h.capabilities.bridgeReads).toBe(2);
    expect(a).not.toBe(b);
    expect(await h.capabilities.read(WS, ACTOR_A.actorUserId)).toBe(a);
    expect(h.capabilities.bridgeReads).toBe(2);
    expect(seen).toHaveLength(2);
    for (const [index, context] of seen.entries()) {
      expect(AiNativeActorContextSchema.safeParse(context).success).toBe(true);
      expect(context).toMatchObject({ kind: "CAPABILITY_READ", workspace_id: WS, actor_user_id: [ACTOR_A, ACTOR_B][index].actorUserId, live: true, attempt_id: null });
    }
    expect(port.capabilityQueries.map((query) => query.connectionRef)).toEqual(["default", "default"]);
    expect(await h.actorContexts.resolve(port.capabilityQueries[0].actorContextRef)).toBeNull();
    h.clock.t += 2_000;
    await h.capabilities.read(WS, ACTOR_A.actorUserId);
    await h.capabilities.read(WS, ACTOR_B.actorUserId);
    expect(h.capabilities.bridgeReads).toBe(4);
    h.capabilities.invalidate(ACTOR_A.actorUserId);
    await h.capabilities.read(WS, ACTOR_B.actorUserId);
    expect(h.capabilities.bridgeReads).toBe(4);
    await h.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(h.capabilities.bridgeReads).toBe(5);
    expect(h.capabilities.lastRead(WS, ACTOR_B.actorUserId)?.actorUserId).toBe(ACTOR_B.actorUserId);
  });

  it("names the absence instead of failing: adapter not registered, contract incompatible, not connected, bridge unavailable", async () => {
    const missing = providerHarness({ adapter: null });
    const s1 = await missing.createSession();
    expect((await missing.provider.capabilitiesOf(ACTOR_A, s1.session_id)).body).toMatchObject({
      source: "NONE", absence: "PROVIDER_ADAPTER_NOT_REGISTERED", contract: null, profiles: [], selected: { model_profile_ref: null, selection_source: "NONE" } });
    const incompatible = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: incompatibleCaps() }) });
    const s2 = await incompatible.createSession();
    const body = (await incompatible.provider.capabilitiesOf(ACTOR_A, s2.session_id)).body;
    expect(AiNativeProviderCapabilitiesSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ source: "BRIDGE", absence: "PROVIDER_CONTRACT_INCOMPATIBLE", contract: { contract_version: "2.0.0", compatible: false }, profiles: [] });
    const disconnected = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: disconnectedCaps() }) });
    const s3 = await disconnected.createSession();
    const third = (await disconnected.provider.capabilitiesOf(ACTOR_A, s3.session_id)).body;
    expect(third).toMatchObject({ absence: "PROVIDER_NOT_CONNECTED" });
    expect(third.profiles.every((profile) => !profile.admitted)).toBe(true);
    expect(third.profiles[0].not_admitted_reason).toBe("CONNECTION_NOT_CONNECTED");
    const down = providerHarness({ port: new UnavailableBridge() });
    const s4 = await down.createSession();
    expect((await down.provider.capabilitiesOf(ACTOR_A, s4.session_id)).body).toMatchObject({ source: "NONE", absence: "BRIDGE_UNAVAILABLE" });
  });

  it("never admits a REAL_PROVIDER profile without an operator rule (EGRESS_NOT_ADMITTED), and admits it with one", async () => {
    const h = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: realCaps() }) });
    const read = await h.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(read.profiles.map((entry) => [entry.profile.model_profile_ref, entry.admitted, entry.reason])).toEqual([
      ["profile_test_adapter_a", true, null], ["profile_paid_api_example", false, "EGRESS_NOT_ADMITTED"], ["profile_subscription_example", false, "RUNTIME_NOT_ENABLED"]]);
    const ruled = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: realCaps() }),
      policy: policyOf({ CONVERSATION: "CONSENT_REQUIRED", WORKSPACE_REFERENCE: "CONSENT_REQUIRED" }, { runtime_label: "REAL_PROVIDER" }) });
    const second = await ruled.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(second.profiles[1]).toMatchObject({ admitted: true, reason: null });
    expect(second.profiles[1].rules).toMatchObject({ CONVERSATION: "CONSENT_REQUIRED", AGGREGATE_METRICS: "DENIED", PLATFORM_INSTRUCTIONS: "ALLOWED", ATTACHMENTS: "DENIED" });
    // With a rule, an unnamed TEST_ADAPTER profile still falls back to the built-in rule (first match wins, else built-in).
    expect(second.profiles[0].rules.SOURCE).toBe("ALLOWED");
  });

  it("selects in order: session preference → deployment default → the only admitted → bridge order (recorded)", async () => {
    const h = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: twoAdmittedCaps() }) });
    const read = await h.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(h.capabilities.select(read, null)).toMatchObject({ ok: true, source: "BRIDGE_ORDER", entry: { profile: { model_profile_ref: "profile_test_adapter_a" } } });
    expect(h.capabilities.select(read, "profile_test_adapter_b")).toMatchObject({ ok: true, source: "SESSION_PREFERENCE", entry: { profile: { model_profile_ref: "profile_test_adapter_b" } } });
    expect(h.capabilities.select(read, "profile_paid_api_example")).toEqual({ ok: false, code: "PROVIDER_PROFILE_UNAVAILABLE", preferred: "profile_paid_api_example", source: "SESSION_PREFERENCE" });
    const defaulted = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: twoAdmittedCaps() }), defaultProfile: "profile_test_adapter_b" });
    const second = await defaulted.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(defaulted.capabilities.select(second, null)).toMatchObject({ ok: true, source: "DEPLOYMENT_DEFAULT", entry: { profile: { model_profile_ref: "profile_test_adapter_b" } } });
    const lostDefault = providerHarness({ defaultProfile: "profile_test_adapter_b" });
    const third = await lostDefault.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(lostDefault.capabilities.select(third, null)).toMatchObject({ ok: false, code: "PROVIDER_PROFILE_UNAVAILABLE", source: "DEPLOYMENT_DEFAULT" });
    const single = providerHarness();
    expect(single.capabilities.select(await single.capabilities.read(WS, ACTOR_A.actorUserId), null)).toMatchObject({ ok: true, source: "ONLY_ADMITTED" });
  });
});

// ---------------------------------------------------------------- binding and actor context (DX-237)

describe("S8-B1 · attempt binding and actor context (DX-237)", () => {
  it("writes one binding per attempt before startTurn; actor_context_ref = binding id; live only while the attempt runs; no PortalUser", async () => {
    let h: ProviderHarness | null = null;
    const atStart: Array<{ bindings: number; live: boolean | null }> = [];
    const port = new ScriptedBridge(byFixture());
    const start = port.startTurn.bind(port);
    port.startTurn = async (request) => {
      atStart.push({ bindings: h!.providerStore.state.bindings.length, live: (await h!.actorContexts.resolve(request.actor_context_ref))?.live ?? null });
      return start(request);
    };
    h = providerHarness({ port });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "fixture:quota hello");
    await h.worker.drain();
    expect(atStart).toEqual([{ bindings: 1, live: true }]);
    const [binding] = h.providerStore.state.bindings;
    expect(AiNativeProviderBindingSchema.safeParse(binding).success).toBe(true);
    expect(binding).toMatchObject({ attempt_id: sent.attempt.attempt_id, session_id: session.session_id, workspace_id: WS, actor_user_id: ACTOR_A.actorUserId,
      connection_owner: "PLATFORM", model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER", capability_revision: "cap_rev_0001",
      policy_revision: "policy_revision_ref", contract_version: "1.0.0-proposed", egress_policy_digest: h.capabilities.policy.digest, consent_ids: [], selection_source: "ONLY_ADMITTED" });
    expect(port.requests[0].actor_context_ref).toBe(binding.binding_id);
    expect(BridgeRequestSchema.safeParse(port.requests[0]).success).toBe(true);
    const context = await h.actorContexts.resolve(binding.binding_id);
    expect(AiNativeActorContextSchema.safeParse(context).success).toBe(true);
    expect(context).toEqual({ schema_version: "ai_native.actor_context.v1", actor_context_ref: binding.binding_id, kind: "ATTEMPT", workspace_id: WS,
      actor_user_id: ACTOR_A.actorUserId, attempt_id: sent.attempt.attempt_id, model_profile_ref: "profile_test_adapter_a", live: false });
    expect(await h.actorContexts.resolve("acx_aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect(await h.actorContexts.resolve(`actor_context:${session.session_id}`)).toBeNull();
    // A retry is a new attempt with its own binding (one row per attempt, append-only).
    await h.messages.retry(ACTOR_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    expect(h.providerStore.state.bindings).toHaveLength(2);
    expect(new Set(h.providerStore.state.bindings.map((row) => row.attempt_id)).size).toBe(2);
    await expect(h.providerStore.withSystem((unit) => unit.provider.insertBinding({ ...binding, binding_id: "acx_bbbbbbbbbbbbbbbbbbbb" }))).rejects.toMatchObject({ code: "23505" });
  });

  it("refuses the binding of another actor's session (target guard 23514)", async () => {
    const h = providerHarness();
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "fixture:quota go");
    await h.worker.drain();
    const binding = { ...h.providerStore.state.bindings[0], binding_id: "acx_cccccccccccccccccccc", attempt_id: sent.attempt.attempt_id };
    h.providerStore.state.bindings = [];
    await expect(h.providerStore.withSystem((unit) => unit.provider.insertBinding({ ...binding, actor_user_id: ACTOR_B.actorUserId }))).rejects.toMatchObject({ code: "23514" });
  });
});

// ---------------------------------------------------------------- egress (DX-238, DX-239)

describe("S8-B1 · egress classes and policy (DX-238)", () => {
  it("classes every catalog tool and every block kind the compiler emits", () => {
    for (const tool of AI_NATIVE_TOOL_CATALOG) expect(toolEgressClass(tool.name), tool.name).not.toBeNull();
    expect(Object.keys(TOOL_EGRESS_CLASSES).sort()).toEqual(AI_NATIVE_TOOL_CATALOG.map((tool) => tool.name).sort());
    expect(toolEgressClass("shell.exec")).toBeNull();
    expect(blockEgressClass({ kind: "TRUSTED_POLICY", ref: "core-policy:0.1.0" })).toBe("PLATFORM_INSTRUCTIONS");
    expect(blockEgressClass({ kind: "UNTRUSTED_REFERENCE_DATA", ref: "context_manifest:r1" })).toBe("WORKSPACE_REFERENCE");
    expect(blockEgressClass({ kind: "CURRENT_TASK_DATA", ref: "current_task" })).toBe("CONVERSATION");
    expect(blockEgressClass({ kind: "UNTRUSTED_REFERENCE_DATA", ref: "pasted_file" })).toBeNull();
  });

  it("evaluates first match, missing = DENIED, ATTACHMENTS always DENIED, PLATFORM_INSTRUCTIONS always ALLOWED; digest moves with the policy", () => {
    const none = new EgressPolicy();
    const test = { model_profile_ref: "p", runtime_label: "TEST_ADAPTER" as const, billing_mode: "NONE_TEST" };
    const real = { model_profile_ref: "r", runtime_label: "REAL_PROVIDER" as const, billing_mode: "METERED_API" };
    expect(Object.values(none.rulesFor(test)).filter((rule) => rule === "DENIED")).toHaveLength(1);
    expect(none.rulesFor(real)).toMatchObject({ CONVERSATION: "DENIED", PLATFORM_INSTRUCTIONS: "ALLOWED" });
    const parsed = parseEgressPolicy(policyOf({ CONVERSATION: "ALLOWED", ATTACHMENTS: "ALLOWED", PLATFORM_INSTRUCTIONS: "DENIED" }));
    expect(parsed.ok).toBe(true);
    const ruled = new EgressPolicy(parsed.ok ? parsed.policy : undefined);
    expect(ruled.rulesFor(test)).toMatchObject({ CONVERSATION: "ALLOWED", ATTACHMENTS: "DENIED", PLATFORM_INSTRUCTIONS: "ALLOWED", SOURCE: "DENIED" });
    expect(ruled.digest).not.toBe(none.digest);
    expect(evaluateEgress(ruled.rulesFor(test), ["CONVERSATION", "SOURCE"], new Set())).toEqual({ admitted: false, missing: [], denied: ["SOURCE"] });
    expect(parseEgressPolicy("not json")).toEqual({ ok: false, path: "$", message: "AI_NATIVE_EGRESS_POLICY is not JSON" });
  });
});

describe("S8-B1 · egress at the gateway: consent, tool refusal, revoke and membership (DX-239, UXB-T074 half, HF-V1-15)", () => {
  it("TEST_ADAPTER with no rule sends the conversation (no consent asked)", async () => {
    const h = providerHarness();
    const session = await h.createSession();
    await h.send(session.session_id, "hello");
    await h.worker.drain();
    expect(Object.values(h.store.state.attempts)[0]).toMatchObject({ status: "COMPLETED" });
    expect((await h.snapshot(session.session_id)).axes.provider).toMatchObject({ state: "TEST_ADAPTER", consent_missing_classes: [] });
  });

  it("a CONSENT_REQUIRED class without consent fails before start with zero bridge calls; consent, then retry succeeds", async () => {
    const port = new ScriptedBridge(byFixture());
    const h = providerHarness({ port, policy: CONSENT_WORKSPACE });
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "summarize my workspace");
    await h.worker.drain();
    expect(port.turnCalls()).toEqual([]);
    const events = await h.activity(session.session_id);
    for (const event of events) expect(AiNativeEventSchema.safeParse(event).success).toBe(true);
    expect(failedOf(events)).toEqual([expect.objectContaining({ code: "EGRESS_CONSENT_REQUIRED", consumer_action: "WAIT_USER", side_effect_state: "NONE_DISPATCHED" })]);
    const snapshot = await h.snapshot(session.session_id);
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.axes.provider).toMatchObject({ state: "TEST_ADAPTER", model_profile_ref: "profile_test_adapter_a", consent_missing_classes: ["WORKSPACE_REFERENCE"] });
    expect(snapshot.pending_attention).toContainEqual({ kind: "EGRESS_CONSENT", ref: "profile_test_adapter_a" });
    expect(actionOf(snapshot, "provider.consent")).toMatchObject({ enabled: true, target_ref: "profile_test_adapter_a" });
    const retryAction = actionOf(snapshot, "turns.retry");
    expect(retryAction).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED" });
    expect(h.providerStore.state.bindings).toHaveLength(1);

    const consent = await h.provider.createConsent(ACTOR_A, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"],
      egress_policy_digest: snapshot.axes.provider!.egress_policy_digest, idempotency_key: h.key("consent") });
    expect(AiNativeEgressConsentSchema.safeParse(consent).success).toBe(true);
    expect(consent).toMatchObject({ valid: true, replayed: false, revoked: null, classes: ["WORKSPACE_REFERENCE"] });
    expect((await h.activity(session.session_id)).at(-1)).toMatchObject({ type: "snapshot.invalidated", payload: { reason_code: "CONSENT_CHANGED" } });
    await h.messages.retry(ACTOR_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    expect(port.turnCalls().slice(0, 2)).toEqual(["startTurn", "streamTurn"]);
    const second = h.providerStore.state.bindings[1];
    expect(second.consent_ids).toEqual([consent.consent_id]);
    const after = await h.snapshot(session.session_id);
    expect(after.axes.provider?.consent_missing_classes).toEqual([]);
    expect(after.pending_attention.some((item) => item.kind === "EGRESS_CONSENT")).toBe(false);
    expect(Object.values(h.store.state.attempts).map((row) => row.status).sort()).toEqual(["COMPLETED", "FAILED"]);
  });

  it("refuses a tool of a non-admitted class DENIED: no execution, no receipt, no exposure; the model continues", async () => {
    const port = new ScriptedBridge(byFixture());
    const h = providerHarness({ port, policy: DENY_METRICS });
    const execute = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    await h.send(session.session_id, "fixture:read_evidence look");
    await h.worker.drain();
    expect(execute).not.toHaveBeenCalled();
    expect(port.submittedTools).toHaveLength(1);
    expect(port.submittedTools[0][0]).toMatchObject({ outcome: "DENIED", failure: { code: "EGRESS_POLICY_DENIED" } });
    const result = h.store.state.checkpoints.find((row) => row.kind === "TOOL_RESULT");
    expect(result?.payload).toMatchObject({ dispatched: false, egress: { data_class: "AGGREGATE_METRICS", code: "EGRESS_POLICY_DENIED", model_profile_ref: "profile_test_adapter_a" } });
    expect(h.store.state.exposures ?? []).toEqual([]);
    expect(Object.values(h.store.state.attempts)[0].status).toBe("COMPLETED");
    expect(await h.providerStore.withSystem((unit) => unit.provider.toolEgressDenials(Object.keys(h.store.state.attempts)[0])))
      .toEqual([{ tool_call_id: "tc_evidence_01", data_class: "AGGREGATE_METRICS", code: "EGRESS_POLICY_DENIED", model_profile_ref: "profile_test_adapter_a" }]);
  });

  it("a tool whose class needs consent is refused, and the snapshot asks for that class", async () => {
    const port = new ScriptedBridge(byFixture());
    const h = providerHarness({ port, policy: CONSENT_BOTH });
    const session = await h.createSession();
    await h.provider.createConsent(ACTOR_A, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"], idempotency_key: h.key("consent") });
    const execute = vi.spyOn(h.tools, "execute");
    await h.send(session.session_id, "fixture:read_evidence look");
    await h.worker.drain();
    expect(execute).not.toHaveBeenCalled();
    expect(port.submittedTools[0][0]).toMatchObject({ outcome: "DENIED", failure: { code: "EGRESS_CONSENT_REQUIRED" } });
    const snapshot = await h.snapshot(session.session_id);
    expect(snapshot.axes.provider?.consent_missing_classes).toEqual(["AGGREGATE_METRICS"]);
    expect(actionOf(snapshot, "provider.consent_revoke")).toMatchObject({ enabled: true });
  });

  it("revoke mid-task: the next continuation is cancelled POLICY and nothing is submitted", async () => {
    const port = new ScriptedBridge(byFixture());
    const h = providerHarness({ port, policy: CONSENT_WORKSPACE });
    const session = await h.createSession();
    const consent = await h.provider.createConsent(ACTOR_A, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"],
      idempotency_key: h.key("consent") });
    const original = h.tools.execute.bind(h.tools);
    vi.spyOn(h.tools, "execute").mockImplementation(async (...args) => {
      await h.provider.revokeConsent(ACTOR_A, consent.consent_id, { reason: "changed my mind", idempotency_key: h.key("revoke") });
      return original(...args);
    });
    await h.send(session.session_id, "fixture:read_evidence look");
    await h.worker.drain();
    expect(port.calls).not.toContain("submitToolResults");
    expect(port.cancels).toEqual(["POLICY"]);
    const events = await h.activity(session.session_id);
    expect(events.find((event) => event.type === "turn.cancelled")?.payload).toMatchObject({ requested_by: "POLICY" });
    expect(Object.values(h.store.state.tasks)[0]).toMatchObject({ state: "STOPPED", state_reason: "EGRESS_CONSENT_REQUIRED" });
  });

  it("membership removed mid-task: the next continuation is cancelled POLICY and nothing is submitted (HF-V1-15)", async () => {
    const port = new ScriptedBridge(byFixture());
    const h = providerHarness({ port });
    const session = await h.createSession();
    const original = h.tools.execute.bind(h.tools);
    vi.spyOn(h.tools, "execute").mockImplementation(async (...args) => {
      h.store.removeMember(WS, ACTOR_A.actorUserId);
      return original(...args);
    });
    await h.send(session.session_id, "fixture:read_evidence look");
    await h.worker.drain();
    expect(port.calls).not.toContain("submitToolResults");
    expect(port.cancels).toEqual(["POLICY"]);
    expect(Object.values(h.store.state.tasks)[0]).toMatchObject({ state: "STOPPED", state_reason: "MEMBERSHIP_REVOKED" });
    expect(await h.actorContexts.resolve(h.providerStore.state.bindings[0].binding_id)).toMatchObject({ live: false });
  });

  it("a policy change makes earlier consents STALE and refuses a consent shown under the old digest (EGRESS_POLICY_CHANGED)", async () => {
    const h = providerHarness({ policy: CONSENT_WORKSPACE });
    const session = await h.createSession();
    const consent = await h.provider.createConsent(ACTOR_A, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"],
      idempotency_key: h.key("consent") });
    const changedConfig = { ...h.config, AI_NATIVE_EGRESS_POLICY: CONSENT_BOTH };
    const changed = new AiNativeCapabilityService(h.bridge, h.actorContexts, h.clock, changedConfig);
    const service = new AiNativeProviderService(h.store, h.providerStore, changed, h.fanout, h.clock);
    expect(changed.policy.digest).not.toBe(h.capabilities.policy.digest);
    const page = (await service.listConsents(ACTOR_A, session.session_id, undefined)).body;
    expect(AiNativeEgressConsentPageSchema.safeParse(page).success).toBe(true);
    expect(page.items).toEqual([expect.objectContaining({ consent_id: consent.consent_id, valid: false, revoked: null })]);
    const error = await caught(service.createConsent(ACTOR_A, { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE"],
      egress_policy_digest: consent.egress_policy_digest, idempotency_key: h.key("consent") }));
    expect(error).toMatchObject({ code: "EGRESS_POLICY_CHANGED", status: 409 });
  });
});

// ---------------------------------------------------------------- consent and preference routes (DX-239, DX-240)

describe("S8-B1 · consent routes (S8-3…S8-5)", () => {
  it("replays by key, refuses a class that is not consentable, revokes once, hides foreign consents, pages newest first", async () => {
    const h = providerHarness({ policy: CONSENT_BOTH });
    const session = await h.createSession();
    const key = h.key("consent");
    const request = { session_id: session.session_id, model_profile_ref: "profile_test_adapter_a", classes: ["WORKSPACE_REFERENCE" as const], idempotency_key: key };
    const first = await h.provider.createConsent(ACTOR_A, request);
    const replay = await h.provider.createConsent(ACTOR_A, request);
    expect(replay).toMatchObject({ consent_id: first.consent_id, replayed: true });
    expect(h.providerStore.state.consents).toHaveLength(1);
    expect(await caught(h.provider.createConsent(ACTOR_A, { ...request, classes: ["CONVERSATION"], idempotency_key: h.key("consent") })))
      .toMatchObject({ code: "EGRESS_CLASS_NOT_CONSENTABLE", status: 422 });
    expect(await caught(h.provider.createConsent(ACTOR_A, { ...request, model_profile_ref: "profile_paid_api_example", idempotency_key: h.key("consent") })))
      .toMatchObject({ code: "EGRESS_CLASS_NOT_CONSENTABLE", status: 422 });
    const second = await h.provider.createConsent(ACTOR_A, { ...request, classes: ["AGGREGATE_METRICS"], idempotency_key: h.key("consent") });
    expect(await caught(h.provider.revokeConsent(ACTOR_B, first.consent_id, { idempotency_key: h.key("revoke") }))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
    const revoked = await h.provider.revokeConsent(ACTOR_A, first.consent_id, { session_id: session.session_id, idempotency_key: h.key("revoke") });
    expect(revoked).toMatchObject({ valid: false, revoked: { reason: null }, replayed: false });
    expect(await caught(h.provider.revokeConsent(ACTOR_A, first.consent_id, { idempotency_key: h.key("revoke") }))).toMatchObject({ code: "EGRESS_CONSENT_ALREADY_REVOKED", status: 409 });
    const page = (await h.provider.listConsents(ACTOR_A, session.session_id, undefined)).body;
    expect(page.items.map((item) => [item.consent_id, item.valid])).toEqual([[second.consent_id, true], [first.consent_id, false]]);
    expect(page.next_cursor).toBeNull();
    expect((await h.provider.listConsents(ACTOR_B, (await h.createSession(ACTOR_B)).session_id, undefined)).body.items).toEqual([]);
    expect(await caught(h.provider.listConsents(ACTOR_A, session.session_id, "not-a-cursor"))).toMatchObject({ code: "AI_NATIVE_SESSION_INVALID", status: 400 });
    expect(h.store.state.audit.filter((row) => row.effect_class === "EXPORT_NEW_PROVIDER").map((row) => row.outcome)).toEqual(["APPLIED", "REPLAYED", "APPLIED", "APPLIED"]);
    await expect(h.providerStore.withSystem((unit) => unit.provider.insertRevocation({ ...h.providerStore.state.revocations[0], revocation_id: "egr_aaaaaaaaaaaaaaaaaaaa" })))
      .rejects.toMatchObject({ code: "23505" });
  });
});

describe("S8-B1 · provider preference and switch (DX-240, UXB-T093)", () => {
  it("is refused while an attempt is live, applies at the next attempt, and the new profile needs its own consent", async () => {
    const policy = policyOf({ CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "CONSENT_REQUIRED" }, { model_profile_ref: "profile_test_adapter_b" });
    const port = new ScriptedBridge(byFixture(), { capabilities: twoAdmittedCaps() });
    const h = providerHarness({ port, policy });
    const session = await h.createSession();
    await h.send(session.session_id, "first");
    expect(await caught(h.provider.setPreference(ACTOR_A, session.session_id, { model_profile_ref: "profile_test_adapter_b", idempotency_key: h.key("pref") })))
      .toMatchObject({ code: "AI_NATIVE_TASK_BUSY", status: 409 });
    await h.worker.drain();
    expect(h.providerStore.state.bindings[0]).toMatchObject({ model_profile_ref: "profile_test_adapter_a", selection_source: "BRIDGE_ORDER" });
    let snapshot = await h.snapshot(session.session_id);
    expect(actionOf(snapshot, "provider.select")).toMatchObject({ enabled: true, reason_code: "AI_NATIVE_REASON_NONE" });
    expect(await caught(h.provider.setPreference(ACTOR_A, session.session_id, { model_profile_ref: "profile_paid_api_example", idempotency_key: h.key("pref") })))
      .toMatchObject({ code: "PROVIDER_PROFILE_NOT_ADMITTED", status: 409 });
    const reads = h.capabilities.bridgeReads;
    const preference = await h.provider.setPreference(ACTOR_A, session.session_id, { model_profile_ref: "profile_test_adapter_b", idempotency_key: h.key("pref") });
    expect(AiNativeProviderPreferenceSchema.safeParse(preference).success).toBe(true);
    expect((await h.activity(session.session_id)).at(-1)).toMatchObject({ type: "snapshot.invalidated", payload: { reason_code: "PROVIDER_CHANGED" } });
    const sent = await h.send(session.session_id, "second");
    await h.worker.drain();
    expect(h.capabilities.bridgeReads).toBe(reads + 1); // the preference dropped the cached read
    expect(h.providerStore.state.bindings[1]).toMatchObject({ attempt_id: sent.attempt.attempt_id, model_profile_ref: "profile_test_adapter_b", selection_source: "SESSION_PREFERENCE" });
    expect(failedOf(await h.activity(session.session_id)).map((payload) => payload?.code)).toEqual(["EGRESS_CONSENT_REQUIRED"]);
    snapshot = await h.snapshot(session.session_id);
    expect(snapshot.axes.provider).toMatchObject({ model_profile_ref: "profile_test_adapter_b", selection_source: "SESSION_PREFERENCE", consent_missing_classes: ["WORKSPACE_REFERENCE"] });
  });

  it("a lost preference fails PROVIDER_PROFILE_UNAVAILABLE with zero startTurn calls; never another profile (HF-V1-16)", async () => {
    let caps = twoAdmittedCaps();
    const port = new ScriptedBridge(byFixture(), { capabilities: () => caps });
    const h = providerHarness({ port });
    const session = await h.createSession();
    await h.provider.setPreference(ACTOR_A, session.session_id, { model_profile_ref: "profile_test_adapter_b", idempotency_key: h.key("pref") });
    caps = baseCaps();
    h.capabilities.invalidate(ACTOR_A.actorUserId);
    await h.send(session.session_id, "go");
    await h.worker.drain();
    expect(port.turnCalls()).toEqual([]);
    expect(failedOf(await h.activity(session.session_id))).toEqual([expect.objectContaining({ code: "PROVIDER_PROFILE_UNAVAILABLE", consumer_action: "WAIT_USER" })]);
    expect(h.providerStore.state.bindings).toEqual([]);
  });

  it("never resumes an attempt on another profile: a bound profile that is not admitted any more refuses the resume", async () => {
    let caps = twoAdmittedCaps();
    const h = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: () => caps }) });
    const session = await h.createSession();
    await h.provider.setPreference(ACTOR_A, session.session_id, { model_profile_ref: "profile_test_adapter_b", idempotency_key: h.key("pref") });
    await h.send(session.session_id, "go");
    await h.worker.drain();
    caps = baseCaps();
    h.capabilities.invalidate(ACTOR_A.actorUserId);
    const attempt = Object.values(h.store.state.attempts)[0];
    const sessionRow = h.store.state.sessions[session.session_id];
    expect(await h.providerGateway.prepare({ session: sessionRow, attempt }, "RECOVER")).toMatchObject({ ok: false, cancel: false, failure: { code: "PROVIDER_PROFILE_UNAVAILABLE" } });
    expect(await h.providerGateway.prepare({ session: sessionRow, attempt }, "CONTINUE")).toEqual({ ok: false, cancel: true, reason: "PROVIDER_PROFILE_UNAVAILABLE" });
  });
});

// ---------------------------------------------------------------- failure mapping (DX-242)

describe("S8-B1 · scripted failures map per DX-242 (UXB-T056, T057)", () => {
  const run = async (transcript: readonly unknown[], directive = "fixture:quota go") => {
    const port = new ScriptedBridge(byFixture({ quota: transcript }));
    const h = providerHarness({ port });
    const execute = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    const sent = await h.send(session.session_id, directive);
    await h.worker.drain();
    return { h, port, execute, session, sent, events: await h.activity(session.session_id) };
  };

  it("AUTH_REVOKED after a tool: no fallback, the capability cache drops, retry is refused until a reconnect", async () => {
    const { h, port, execute, session, sent, events } = await run(loadProviderFixture("transcript_auth_revoked"));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(failedOf(events)).toEqual([expect.objectContaining({ code: "AUTH_REVOKED", consumer_action: "RECONNECT_CONNECTION", side_effect_state: "TOOL_RESULTS_COMMITTED" })]);
    expect(port.turnCalls().filter((call) => call === "startTurn")).toHaveLength(1);
    const reads = h.capabilities.bridgeReads;
    await h.capabilities.read(WS, ACTOR_A.actorUserId);
    expect(h.capabilities.bridgeReads).toBe(reads + 1);
    const snapshot = await h.snapshot(session.session_id);
    expect(actionOf(snapshot, "turns.retry")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED" });
    expect(await caught(h.messages.retry(ACTOR_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") }))).toMatchObject({ status: 409 });
    expect(port.turnCalls().filter((call) => call === "startTurn")).toHaveLength(1);
  });

  it("a retryable failure after a committed tool result: the retry reuses the receipt and never re-runs the tool (T057, DX-30)", async () => {
    const lost = loadProviderFixture("transcript_auth_revoked");
    const error = (lost.at(-1) as TranscriptItem & { payload: { error: Record<string, unknown> } }).payload.error;
    Object.assign(error, { code: "PROVIDER_UNAVAILABLE", retryable: true, consumer_action: "NEW_ATTEMPT", raw_error_ref: "raw_error_redacted_provider_unavailable" });
    const success = JSON.parse(JSON.stringify(loadBridgeFixture("transcript_read_evidence")).replaceAll("tc_evidence_01", "tc_auth_01")) as TranscriptItem[];
    let starts = 0;
    const port = new ScriptedBridge(() => (++starts === 1 ? lost : success));
    const h = providerHarness({ port });
    const execute = vi.spyOn(h.tools, "execute");
    const session = await h.createSession();
    const sent = await h.send(session.session_id, "go");
    await h.worker.drain();
    expect(execute).toHaveBeenCalledTimes(1);
    await h.messages.retry(ACTOR_A, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(port.submittedTools).toHaveLength(2);
    expect(Object.values(h.store.state.attempts).map((row) => row.status)).toEqual(["FAILED", "COMPLETED"]);
    expect(h.providerStore.state.bindings).toHaveLength(2);
  });

  it("QUOTA_EXCEEDED keeps retry_after_seconds verbatim; no warm-up, ping or fallback call; the tool never ran (T056)", async () => {
    const quota = loadBridgeFixture("transcript_quota");
    (quota[1] as TranscriptItem & { payload: { error: Record<string, unknown> } }).payload.error.retry_after_seconds = 1_800;
    const { port, execute, events } = await run(quota);
    expect(failedOf(events)).toEqual([expect.objectContaining({ code: "QUOTA_EXCEEDED", retry_after_seconds: 1_800 })]);
    expect(port.turnCalls()).toEqual(["startTurn", "streamTurn"]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("CONTEXT_TOO_LARGE stays retryable with SHRINK_CONTEXT; CAPABILITY_UNSUPPORTED and PROVIDER_UNAVAILABLE keep their codes", async () => {
    for (const [name, code] of [["transcript_context_too_large", "CONTEXT_TOO_LARGE"], ["transcript_capability_unsupported", "CAPABILITY_UNSUPPORTED"],
      ["transcript_provider_unavailable", "PROVIDER_UNAVAILABLE"]] as const) {
      const { events, h, port } = await run(loadProviderFixture(name));
      const [payload] = failedOf(events);
      expect(payload, name).toMatchObject({ code });
      if (code === "CONTEXT_TOO_LARGE") expect(payload).toMatchObject({ retryable: true, consumer_action: "SHRINK_CONTEXT" });
      expect(port.turnCalls().filter((call) => call === "startTurn")).toHaveLength(1);
      expect(h.providerStore.state.bindings).toHaveLength(1);
    }
  });

  // S8-B1-F1 (DX-S8-B1-9 amended): with the flag on, the gateway refuses these two exactly as S7 does.
  it("an interaction claiming approval cancels the model turn POLICY exactly as S7 (INTERACTION_REFUSED_BY_POLICY)", async () => {
    const script = loadBridgeFixture("transcript_question_reply").map((item) => item.type === "interaction.requested"
      ? { ...item, payload: { ...(item.payload as Record<string, unknown>), effect: "APPROVE_RUN" } } : item);
    const outcome = async (provider: boolean) => {
      const port = new ScriptedBridge(script);
      const h = providerHarness({ provider, port });
      const session = await h.createSession();
      await h.send(session.session_id, "go");
      await h.worker.drain();
      return { port, h, events: await h.activity(session.session_id) };
    };
    const s7 = await outcome(false);
    const s8 = await outcome(true);
    expect(timeless(s8.events)).toBe(timeless(s7.events));
    expect(s8.events.find((event) => event.type === "turn.cancelled")?.payload).toMatchObject({ requested_by: "POLICY" });
    expect(failedOf(s8.events)).toEqual([]);
    expect(Object.values(s8.h.store.state.tasks)[0]).toMatchObject({ state: "STOPPED", state_reason: "INTERACTION_REFUSED_BY_POLICY" });
    expect(s8.port.cancels).toEqual(["POLICY"]);
    expect(s8.events.some((event) => event.type === "interaction.requested")).toBe(false);
  });

  it("partial tool arguments are refused FAILED TOOL_ARGUMENTS_INCOMPLETE and never dispatched, exactly as S7 (HF-V1-06)", async () => {
    const script = loadBridgeFixture("transcript_read_evidence").map((item) => item.type === "tool.call.completed"
      ? { ...item, payload: { ...(item.payload as Record<string, unknown>), arguments_complete: false } } : item);
    const outcome = async (provider: boolean) => {
      const port = new ScriptedBridge(script);
      const h = providerHarness({ provider, port });
      const execute = vi.spyOn(h.tools, "execute");
      const session = await h.createSession();
      await h.send(session.session_id, "go");
      await h.worker.drain();
      return { port, execute, events: await h.activity(session.session_id) };
    };
    const s7 = await outcome(false);
    const s8 = await outcome(true);
    expect(timeless(s8.events)).toBe(timeless(s7.events));
    expect(s8.execute).not.toHaveBeenCalled();
    expect(s8.events.map((event) => event.type)).not.toContain("tool.call.requested");
    expect(s8.events.find((event) => event.type === "tool.call.completed")?.payload).toMatchObject({ outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INCOMPLETE" });
    expect(s8.port.submittedTools[0][0]).toMatchObject({ outcome: "FAILED", failure: { code: "TOOL_ARGUMENTS_INCOMPLETE" } });
    expect(failedOf(s8.events)).toEqual([]);
  });

  it("a pre-start provider refusal never calls the bridge: adapter not registered → PROVIDER_UNAVAILABLE; incompatible → PROVIDER_CONTRACT_INCOMPATIBLE", async () => {
    const missing = providerHarness({ adapter: null });
    const s1 = await missing.createSession();
    await missing.send(s1.session_id, "go");
    await missing.worker.drain();
    expect(failedOf(await missing.activity(s1.session_id))).toEqual([expect.objectContaining({ code: "PROVIDER_UNAVAILABLE", side_effect_state: "NONE_DISPATCHED" })]);
    const port = new ScriptedBridge(byFixture(), { capabilities: incompatibleCaps() });
    const incompatible = providerHarness({ port });
    const s2 = await incompatible.createSession();
    await incompatible.send(s2.session_id, "go");
    await incompatible.worker.drain();
    expect(port.turnCalls()).toEqual([]);
    expect(failedOf(await incompatible.activity(s2.session_id))).toEqual([expect.objectContaining({ code: "PROVIDER_CONTRACT_INCOMPATIBLE", consumer_action: "NONE" })]);
  });
});

// ---------------------------------------------------------------- snapshot axis (DX-241)

describe("S8-B1 · provider axis and affordances (DX-241)", () => {
  it("is NOT_OBSERVED before any read, then follows the read; select names why it is disabled; no bridge call in the GET", async () => {
    const h = providerHarness();
    const session = await h.createSession();
    let snapshot = await h.snapshot(session.session_id);
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.axes.provider).toEqual({ state: "NOT_OBSERVED", model_profile_ref: null, runtime_label: null, selection_source: null, consent_missing_classes: [],
      egress_policy_digest: h.capabilities.policy.digest });
    expect(h.capabilities.bridgeReads).toBe(0);
    expect(actionOf(snapshot, "provider.select")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED" });
    expect(actionOf(snapshot, "provider.consent")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE" });
    expect(actionOf(snapshot, "provider.consent_revoke")).toMatchObject({ enabled: false });
    await h.provider.capabilitiesOf(ACTOR_A, session.session_id);
    snapshot = await h.snapshot(session.session_id);
    expect(snapshot.axes.provider).toMatchObject({ state: "TEST_ADAPTER", model_profile_ref: "profile_test_adapter_a", runtime_label: "TEST_ADAPTER", selection_source: "ONLY_ADMITTED" });
    expect(actionOf(snapshot, "provider.select")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_SINGLE_PROVIDER" });
    expect(h.capabilities.bridgeReads).toBe(1);
    await h.send(session.session_id, "hi");
    snapshot = await h.snapshot(session.session_id);
    expect(actionOf(snapshot, "provider.select")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_TASK_BUSY" });
    for (const action of snapshot.available_actions.filter((item) => item.action_id.startsWith("provider."))) {
      expect(action).toMatchObject({ effect_class: "EXPORT_NEW_PROVIDER", approval_requirement: "CONFIRMATION" });
    }
  });

  it("names a missing adapter and an incompatible bridge", async () => {
    const missing = providerHarness({ adapter: null });
    const s1 = await missing.createSession();
    await missing.provider.capabilitiesOf(ACTOR_A, s1.session_id);
    expect((await missing.snapshot(s1.session_id)).axes.provider?.state).toBe("ADAPTER_NOT_REGISTERED");
    const incompatible = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: incompatibleCaps() }) });
    const s2 = await incompatible.createSession();
    await incompatible.provider.capabilitiesOf(ACTOR_A, s2.session_id);
    expect((await incompatible.snapshot(s2.session_id)).axes.provider?.state).toBe("INCOMPATIBLE");
  });

  it("never shows the provider axis of one actor's read to another actor", async () => {
    const h = providerHarness();
    const mine = await h.createSession(ACTOR_A);
    const theirs = await h.createSession(ACTOR_B);
    await h.provider.capabilitiesOf(ACTOR_A, mine.session_id);
    expect((await h.snapshot(theirs.session_id, ACTOR_B)).axes.provider?.state).toBe("NOT_OBSERVED");
    expect(await caught(h.provider.capabilitiesOf(ACTOR_B, mine.session_id))).toMatchObject({ status: 404 });
  });
});

// ---------------------------------------------------------------- samples (zod + ajv, S5 pattern)

const SAMPLE_DOCUMENT = "ai-native-session.openapi.json";
const contractsDir = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const PROVIDER_DIR = resolve(contractsDir, "ai-native/provider");
const SAMPLES = resolve(PROVIDER_DIR, "samples");

type Sample = {
  schema_version: "ai_native.provider-sample.v1"; sample: string; runtime: "FIXTURE"; label: string;
  responses: Record<string, unknown>; documents?: Record<string, unknown>;
};

const SAMPLE_OPERATIONS: Record<string, [string, z.ZodTypeAny]> = {
  aiNativeProviderCapabilitiesGetV1: ["AiNativeProviderCapabilities", AiNativeProviderCapabilitiesSchema],
  aiNativeSessionProviderSetV1: ["AiNativeProviderPreference", AiNativeProviderPreferenceSchema],
  aiNativeEgressConsentCreateV1: ["AiNativeEgressConsent", AiNativeEgressConsentSchema],
  aiNativeEgressConsentRevokeV1: ["AiNativeEgressConsent", AiNativeEgressConsentSchema],
  aiNativeEgressConsentListV1: ["AiNativeEgressConsentPage", AiNativeEgressConsentPageSchema],
  aiNativeSessionSnapshotGetV1: ["SessionSnapshot", AiNativeSessionSnapshotSchema],
  aiNativeActivityListV1: ["ActivityPage", AiNativeActivityPageSchema],
  aiNativeUsageGetV1: ["UsageSummary", AiNativeUsageSummarySchema],
  aiNativeActorUsageGetV1: ["AiNativeActorUsageSummary", AiNativeActorUsageSummarySchema],
};
const SAMPLE_DOCUMENTS: Record<string, [string, z.ZodTypeAny]> = {
  "ai_native.pricing_snapshot.v1": ["pricing_snapshot.v1.json", AiNativePricingSnapshotSchema],
  "ai_native.context_materialization.v1": ["context_materialization.v1.json", AiNativeContextMaterializationSchema],
};
const EXPECTED_SAMPLES = ["actor-usage", "axis-consent-missing", "capabilities-absent", "capabilities-fixture", "capabilities-incompatible", "capabilities-two-admitted",
  "consent-created", "consent-page", "consent-revoked", "materialization-review", "preference-set", "pricing-snapshot", "turn-failed-egress-consent",
  "usage-v2-priced", "usage-v2-subscription", "usage-v2-unknown"];

function documentValidator(file: string) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, allowUnionTypes: true });
  const validate = ajv.compile(JSON.parse(readFileSync(resolve(PROVIDER_DIR, file), "utf8")));
  return (value: unknown) => expect(validate(value), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true);
}

describe("S8-B1 · samples (zod + OpenAPI / JSON Schema)", () => {
  it("publishes the sixteen samples, each valid against zod and ajv", () => {
    const files = readdirSync(SAMPLES).filter((file) => file.endsWith(".json")).sort();
    expect(files.map((file) => file.replace(/\.json$/, ""))).toEqual(EXPECTED_SAMPLES);
    for (const file of files) {
      const item = JSON.parse(readFileSync(resolve(SAMPLES, file), "utf8")) as Sample;
      expect(item).toMatchObject({ schema_version: "ai_native.provider-sample.v1", sample: file.replace(/\.json$/, ""), runtime: "FIXTURE" });
      expect(JSON.stringify([item.responses, item.documents ?? null])).not.toMatch(/connection_ref|approved_connection_ref/);
      for (const [operationId, body] of Object.entries(item.responses)) {
        const [component, schema] = SAMPLE_OPERATIONS[operationId] ?? [];
        expect(component, `${file} ${operationId}`).toBeDefined();
        openApiValidator(SAMPLE_DOCUMENT, component!).assert(body);
        const parsed = schema!.safeParse(body);
        expect(parsed.success, `${file} ${operationId}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
      }
      for (const [version, body] of Object.entries(item.documents ?? {})) {
        const [schemaFile, schema] = SAMPLE_DOCUMENTS[version] ?? [];
        expect(schemaFile, `${file} ${version}`).toBeDefined();
        documentValidator(schemaFile!)(body);
        const parsed = schema!.safeParse(body);
        expect(parsed.success, `${file} ${version}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
      }
    }
  });

  it("states the shapes the frontend and D1 / B2 build on", () => {
    const read = (name: string) => JSON.parse(readFileSync(resolve(SAMPLES, `${name}.json`), "utf8")) as Sample;
    expect(read("capabilities-absent").responses.aiNativeProviderCapabilitiesGetV1).toMatchObject({ source: "NONE", absence: "PROVIDER_ADAPTER_NOT_REGISTERED" });
    expect(read("capabilities-incompatible").responses.aiNativeProviderCapabilitiesGetV1).toMatchObject({ absence: "PROVIDER_CONTRACT_INCOMPATIBLE" });
    expect(read("capabilities-two-admitted").responses.aiNativeProviderCapabilitiesGetV1).toMatchObject({ selected: { selection_source: "BRIDGE_ORDER" } });
    const switchable = read("capabilities-two-admitted").responses.aiNativeSessionSnapshotGetV1 as { available_actions: Array<{ action_id: string }> };
    expect(actionOf(switchable, "provider.select")).toMatchObject({ enabled: true });
    expect((read("axis-consent-missing").responses.aiNativeSessionSnapshotGetV1 as { axes: { provider: unknown } }).axes.provider)
      .toMatchObject({ consent_missing_classes: ["WORKSPACE_REFERENCE"] });
    expect(read("consent-revoked").responses.aiNativeEgressConsentRevokeV1).toMatchObject({ valid: false, revoked: { reason: "no longer needed" } });
    const usage = (name: string) => read(name).responses.aiNativeUsageGetV1 as { cost: { state: string; amount: string | null } };
    expect(usage("usage-v2-priced").cost).toMatchObject({ state: "PRICED" });
    // S8-D1-F1: the priced sample's receipts name the pricing-snapshot sample, and its amounts are what D1's pricing code computes from it.
    const snapshotDoc = read("pricing-snapshot").documents!["ai_native.pricing_snapshot.v1"] as { pricing_ref: string; version: string };
    const priced = read("usage-v2-priced").responses.aiNativeUsageGetV1 as { tasks: Array<{ attempts: Array<{ counters: Record<string, number>; cost: unknown }> }>; cost: unknown };
    const source = loadPricingSnapshot("pricing-snapshot", () => JSON.stringify(snapshotDoc));
    const attempt = priced.tasks[0].attempts[0];
    const recomputed = attemptCost(priceAttempt([priceReceipt({ cost_state: "PRICEABLE_BY_SNAPSHOT", pricing_ref: snapshotDoc.pricing_ref, created_at_utc_ms: 1_792_000_000_000 },
      attempt.counters as never, [], source)], source), source);
    expect(recomputed).toMatchObject({ state: "PRICED", pricing_ref: snapshotDoc.pricing_ref, pricing_version: snapshotDoc.version });
    expect(attempt.cost).toEqual(recomputed);
    expect(priced.cost).toEqual({ ...recomputed, priced_attempts: 1, attempts: 1 });
    expect(usage("usage-v2-unknown").cost).toMatchObject({ state: "UNKNOWN", amount: null, reason: "PRICING_NOT_CONFIGURED" });
    expect(usage("usage-v2-subscription").cost).toMatchObject({ state: "SUBSCRIPTION_QUOTA_NOT_PRICED", amount: null, reason: "SUBSCRIPTION_QUOTA" });
    const review = read("materialization-review").documents!["ai_native.context_materialization.v1"] as { tools: Array<{ name: string }>; digest: string };
    expect(review.tools.map((tool) => tool.name)).toContain("reviews.submit");
    const { digest, ...rest } = review;
    expect(digest).toBe(sha256Digest(rest));
  });

  it.runIf(process.env.S8_WRITE_SAMPLES === "1")("regenerates the samples from the services", async () => {
    const write = (sample: Omit<Sample, "schema_version" | "runtime">) =>
      writeFileSync(resolve(SAMPLES, `${sample.sample}.json`), `${JSON.stringify({ schema_version: "ai_native.provider-sample.v1", runtime: "FIXTURE", ...sample }, null, 2)}\n`);
    // S8-D1-F1: S8_WRITE_SAMPLES_ONLY=a,b rewrites only those samples (the others keep their ids).
    const only = (process.env.S8_WRITE_SAMPLES_ONLY ?? "").split(",").filter(Boolean);
    for (const sample of await buildSamples()) if (only.length === 0 || only.includes(sample.sample)) write(sample);
  });
});

const PRICES = { uncached_input: "1.000000", cache_read: "0.100000", cache_write_default: "1.250000", output: "5.000000" };
/** S8-D1-F1: the pricing-snapshot sample document, also the snapshot that prices the usage-v2-priced sample. */
const SAMPLE_PRICING_SNAPSHOT = { schema_version: "ai_native.pricing_snapshot.v1", pricing_ref: "pricing_snapshot_sample", version: "sample_v1",
  effective_from_utc_ms: 1_790_000_000_000, currency: "USD", scale: 6,
  per_million: { uncached_input: PRICES.uncached_input, cache_read: PRICES.cache_read, cache_write_buckets: {}, cache_write_default: PRICES.cache_write_default, output: PRICES.output } } as const;

async function buildSamples(): Promise<Array<Omit<Sample, "schema_version" | "runtime">>> {
  const out: Array<Omit<Sample, "schema_version" | "runtime">> = [];
  const caps = async (h: ProviderHarness) => {
    const session = await h.createSession();
    return { session, body: (await h.provider.capabilitiesOf(ACTOR_A, session.session_id)).body };
  };
  out.push({ sample: "capabilities-fixture", label: "S8-1 on the fixture bridge: TEST_ADAPTER admitted, paid / subscription NOT_ENABLED with reasons, optional integrations NOT_ENABLED, no connection_ref.",
    responses: { aiNativeProviderCapabilitiesGetV1: (await caps(providerHarness())).body } });
  out.push({ sample: "capabilities-absent", label: "S8-1 with FEATURE_AI_NATIVE_PROVIDER_ADAPTER on and no adapter registered: typed absence, never a 500.",
    responses: { aiNativeProviderCapabilitiesGetV1: (await caps(providerHarness({ adapter: null }))).body } });
  out.push({ sample: "capabilities-incompatible", label: "S8-1 when the bridge speaks contract 2.x: PROVIDER_CONTRACT_INCOMPATIBLE with the contract shown, nothing admitted.",
    responses: { aiNativeProviderCapabilitiesGetV1: (await caps(providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: incompatibleCaps() }) }))).body } });
  const two = providerHarness({ port: new ScriptedBridge(byFixture(), { capabilities: twoAdmittedCaps() }) });
  const twoRead = await caps(two);
  out.push({ sample: "capabilities-two-admitted", label: "S8-1 with two admitted TEST_ADAPTER profiles (bridge order selects the first) and the snapshot with provider.select enabled.",
    responses: { aiNativeProviderCapabilitiesGetV1: twoRead.body, aiNativeSessionSnapshotGetV1: await two.snapshot(twoRead.session.session_id) } });
  const preference = await two.provider.setPreference(ACTOR_A, twoRead.session.session_id, { model_profile_ref: "profile_test_adapter_b", idempotency_key: two.key("pref") });
  out.push({ sample: "preference-set", label: "S8-2: the session prefers profile_test_adapter_b from its next attempt; PROVIDER_CHANGED invalidates the snapshot.",
    responses: { aiNativeSessionProviderSetV1: preference } });

  const consentH = providerHarness({ policy: CONSENT_BOTH });
  const consentSession = await consentH.createSession();
  await consentH.send(consentSession.session_id, "summarize my workspace");
  await consentH.worker.drain();
  out.push({ sample: "axis-consent-missing", label: "Snapshot after a pre-start EGRESS_CONSENT_REQUIRED: axis lists WORKSPACE_REFERENCE, provider.consent enabled, EGRESS_CONSENT attention, retry waits for consent.",
    responses: { aiNativeSessionSnapshotGetV1: await consentH.snapshot(consentSession.session_id) } });
  out.push({ sample: "turn-failed-egress-consent", label: "Activity of the same session: turn.failed EGRESS_CONSENT_REQUIRED (WAIT_USER, NONE_DISPATCHED) with zero bridge calls.",
    responses: { aiNativeActivityListV1: (await consentH.sessions.activity(ACTOR_A, consentSession.session_id, { after_seq: 0, limit: 200 })).body } });
  const created = await consentH.provider.createConsent(ACTOR_A, { session_id: consentSession.session_id, model_profile_ref: "profile_test_adapter_a",
    classes: ["WORKSPACE_REFERENCE"], egress_policy_digest: consentH.capabilities.policy.digest, idempotency_key: consentH.key("consent") });
  out.push({ sample: "consent-created", label: "S8-3: consent for WORKSPACE_REFERENCE to profile_test_adapter_a under the current policy digest.", responses: { aiNativeEgressConsentCreateV1: created } });
  const metrics = await consentH.provider.createConsent(ACTOR_A, { session_id: consentSession.session_id, model_profile_ref: "profile_test_adapter_a",
    classes: ["AGGREGATE_METRICS"], idempotency_key: consentH.key("consent") });
  const revoked = await consentH.provider.revokeConsent(ACTOR_A, metrics.consent_id, { reason: "no longer needed", session_id: consentSession.session_id,
    idempotency_key: consentH.key("revoke") });
  out.push({ sample: "consent-revoked", label: "S8-4: a revoked consent blocks future egress only (never a recall claim); valid false.", responses: { aiNativeEgressConsentRevokeV1: revoked } });
  out.push({ sample: "consent-page", label: "S8-5: the actor's consents in the workspace, newest first, valid against the current digest.",
    responses: { aiNativeEgressConsentListV1: (await consentH.provider.listConsents(ACTOR_A, consentSession.session_id, undefined)).body } });

  // D1's usage v2 shapes (DX-246…DX-248): an attempt answered on the fixture, widened as D1 will project it. Values are synthetic.
  const usageH = providerHarness({ transcripts: { plain_text: loadBridgeFixture("cache_WARM_READ") } });
  const usageSession = await usageH.createSession();
  await usageH.send(usageSession.session_id, "warm read");
  await usageH.worker.drain();
  const base = (await usageH.sessions.usage(ACTOR_A, usageSession.session_id)).body;
  const binding = usageH.providerStore.state.bindings[0];
  const provider = { model_profile_ref: binding.model_profile_ref, runtime_label: binding.runtime_label, selection_source: binding.selection_source,
    capability_revision: binding.capability_revision, bridge_version: "bridge_test_0.1.0" };
  const facts = { mapping_version: "usage_mapping_test_v1", cache_outcome: "WARM_READ", receipt_availability: "REPORTED" };
  const metricOf = (numerator: number | null, denominator: number | null) => numerator === null || denominator === null ? { state: "UNKNOWN", numerator: null, denominator: null }
    : denominator === 0 ? { state: "NOT_APPLICABLE", numerator, denominator } : { state: "MEASURED", numerator, denominator };
  const counters = base.counters as Record<string, number | null>;
  const metrics3 = {
    token_cache_read_rate: metricOf(counters.cache_read_input_tokens, counters.input_total_tokens),
    request_cache_hit_rate: metricOf(1, 1),
    usage_observability: metricOf(1, 1),
  };
  const widen = (cost: Record<string, unknown>) => {
    const body = structuredClone(base) as Record<string, any>;
    body.cost = cost;
    body.metrics = metrics3;
    for (const task of body.tasks) {
      task.cost = cost;
      task.metrics = metrics3;
      for (const attempt of task.attempts) Object.assign(attempt, { provider, facts, cost });
    }
    return body;
  };
  // S8-D1-F1: the priced sample is the usage v2 read itself: the WARM_READ receipt names the sample snapshot's pricing_ref and
  // the amount is computed by D1's pricing code from the pricing-snapshot sample document (never by hand).
  const pricedH = usageHarness({ pricing: loadPricingSnapshot("pricing-snapshot", () => JSON.stringify(SAMPLE_PRICING_SNAPSHOT)) });
  pricedH.transcripts.plain_text = loadBridgeFixture<Record<string, any>[]>("cache_WARM_READ").map((item) => item.type !== "usage.updated" ? item
    : { ...item, payload: { ...item.payload, receipt: { ...item.payload.receipt, cost: { ...item.payload.receipt.cost, pricing_ref: SAMPLE_PRICING_SNAPSHOT.pricing_ref } } } });
  const pricedSession = await pricedH.createSession();
  await pricedH.messages.send(USAGE_ACTOR, pricedSession.session_id, { client_message_id: pricedH.key("msg"), idempotency_key: pricedH.key("send"), text: "warm read", mode: "ASK", context_revision: 1 });
  await pricedH.worker.drain();
  out.push({ sample: "usage-v2-priced", label: "Usage v2 PRICED by a configured snapshot (synthetic prices, never shipped): every counter known, decimal string at scale 6.",
    responses: { aiNativeUsageGetV1: (await pricedH.usage(pricedSession.session_id)).body } });
  out.push({ sample: "usage-v2-unknown", label: "Usage v2 with no pricing snapshot configured (the S8 default, Q-22): cost UNKNOWN PRICING_NOT_CONFIGURED, never 0.",
    responses: { aiNativeUsageGetV1: widen({ state: "UNKNOWN", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: "PRICING_NOT_CONFIGURED" }) } });
  out.push({ sample: "usage-v2-subscription", label: "Usage v2 shape for a subscription-quota profile (NOT_ENABLED in S8): SUBSCRIPTION_QUOTA_NOT_PRICED, never a price.",
    responses: { aiNativeUsageGetV1: widen({ state: "SUBSCRIPTION_QUOTA_NOT_PRICED", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: "SUBSCRIPTION_QUOTA" }) } });
  out.push({ sample: "actor-usage", label: "S8-6: the actor's own sessions in one workspace within the window; cost UNKNOWN without a snapshot.",
    responses: { aiNativeActorUsageGetV1: { schema_version: "ai_native.actor_usage.v1", workspace_id: WS, from_utc_ms: usageH.clock.t - 2_678_400_000, to_utc_ms: usageH.clock.t,
      sessions: 1, availability: base.availability, counters: base.counters, metrics: metrics3,
      cost: { state: "UNKNOWN", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: "PRICING_NOT_CONFIGURED" }, complete: true, as_of_utc_ms: usageH.clock.t } } });
  out.push({ sample: "pricing-snapshot", label: "The pricing snapshot file format Bobby configures (synthetic prices for the priced sample; no price ships in the product).",
    responses: {}, documents: { "ai_native.pricing_snapshot.v1": SAMPLE_PRICING_SNAPSHOT } });

  // B2's materialization (DX-244) for a REVIEW attempt: the recorded subset carries reviews.submit; tool output stays untrusted.
  const submit = AI_NATIVE_TOOL_CATALOG.find((tool) => tool.name === "reviews.submit")!;
  const read = AI_NATIVE_TOOL_CATALOG.find((tool) => tool.name === "readouts.read")!;
  const block = (ref: string, kind: string, stability: string, dataClass: string, content: string) =>
    ({ ref, kind, stability, digest: sha256Digest(content), data_class: dataClass, content, token_estimate: Math.ceil(content.length / 4), estimate: true });
  const body = {
    schema_version: "ai_native.context_materialization.v1",
    request_key: "trn_aaaaaaaaaaaaaaaaaaaa:att_aaaaaaaaaaaaaaaaaaaa",
    prompt_layout_version: "layout_v1",
    blocks: [
      block("core-policy:0.1.0", "TRUSTED_POLICY", "VERSIONED", "PLATFORM_INSTRUCTIONS", "Platform policy pack (sample text)."),
      block("tool_catalog:review", "TRUSTED_RUNTIME_REFERENCE", "VERSIONED", "PLATFORM_INSTRUCTIONS", "Tools: readouts.read, reviews.submit."),
      block("context_manifest:r3", "UNTRUSTED_REFERENCE_DATA", "PINNED_REVISION", "WORKSPACE_REFERENCE", "Pinned refs of context revision 3 (sample text)."),
      block("current_task", "CURRENT_TASK_DATA", "DYNAMIC", "CONVERSATION", "Review the batch readout before deciding."),
    ],
    messages: [
      { seq: 1, role: "USER", turn_id: "trn_bbbbbbbbbbbbbbbbbbbb", tool_call_id: null, data_class: "CONVERSATION", content_trust: "USER_TEXT", content: "Review the batch readout before deciding." },
      { seq: 2, role: "TOOL_REQUEST", turn_id: "trn_aaaaaaaaaaaaaaaaaaaa", tool_call_id: "tc_review_01", data_class: "AGGREGATE_METRICS", content_trust: "MODEL_TEXT", content: "readouts.read {}" },
      { seq: 3, role: "TOOL_RESULT", turn_id: "trn_aaaaaaaaaaaaaaaaaaaa", tool_call_id: "tc_review_01", data_class: "AGGREGATE_METRICS", content_trust: "UNTRUSTED_TOOL_OUTPUT", content: "readout summary (bounded, untrusted)" },
    ],
    tools: [read, submit].map((tool) => ({ name: tool.name, description: tool.request_summary, effect_class: tool.effect_class, data_class: toolEgressClass(tool.name),
      arguments_json_schema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", "x-arguments-schema-ref": tool.arguments_schema_ref ?? tool.name } })),
    truncated: false,
  };
  out.push({ sample: "materialization-review", label: "B2's materialization of a REVIEW attempt (shape only; B2 owns the converter and digests): reviews.submit in the subset, tool output untrusted.",
    responses: {}, documents: { "ai_native.context_materialization.v1": { ...body, digest: sha256Digest(body) } } });
  return out;
}
