/**
 * S12 P3 · the configured provider test adapter itself (A2 §12.1, §12.5,
 * QE-T076): configuration and boot refusals, the module's adapter-slot
 * selection behind the validating boundary, the capability document (one
 * source of truth with the bridge fixture), the directive / pinned-ref /
 * tool-result reading, the scenario library (every A2 §12.2 group, events that
 * pass the boundary's event schema), and the static guarantees (no store, no
 * network, no secret, no environment read in the adapter package).
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { AI_NATIVE_PROVIDERS } from "../src/ai-native/ai-native.module";
import { AI_NATIVE_BRIDGE } from "../src/ai-native/ai-native.tokens";
import type { AgentBridgePort, BridgeEvent, BridgeRequest, ToolResult } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR } from "../src/ai-native/bridge/fixture-bridge";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { BridgeCapabilitiesSchema, BridgeEventSchema } from "../src/ai-native/provider/bridge.schemas";
import type { AiNativeContentPullPort } from "../src/ai-native/provider/content-port";
import type { AiNativeContextMaterialization } from "../src/ai-native/provider/materializer.contract";
import { AiNativeMaterializeRefusalError } from "../src/ai-native/provider/materialize/render";
import { AI_NATIVE_CONTEXT_MATERIALIZER } from "../src/ai-native/provider/provider.tokens";
import { ValidatingBridge } from "../src/ai-native/provider/validating-bridge";
import {
  AGENT_ACTION_GROUPS,
  AI_NATIVE_PROVIDER_TEST_ADAPTER,
  AI_NATIVE_PROVIDER_TEST_ADAPTER_PROVIDERS,
  createScriptedTestAdapter,
  parseScenarioDirective,
  pinnedRefsOf,
  providerAdapterFor,
  providerAdapterMode,
  scenariosByGroup,
  scriptedAdapterCapabilities,
  ScriptedTestAdapter,
  TEST_ADAPTER_SCENARIOS,
  toolResultsOf,
} from "../src/ai-native/provider-test-adapter";
import { testConfig } from "./harness";

const ADAPTER_ON = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true" };

// ---------------------------------------------------------------- configuration

describe("S12 P3 · AI_NATIVE_PROVIDER_ADAPTER_MODE (configuration only, never on by default)", () => {
  it("defaults to NATIVE: no deployment gets the test adapter without saying so", () => {
    expect(testConfig().AI_NATIVE_PROVIDER_ADAPTER_MODE).toBe("NATIVE");
    expect(providerAdapterMode(testConfig(ADAPTER_ON))).toBe("NATIVE");
    expect(providerAdapterMode({})).toBe("NATIVE");
  });

  it("TEST_ADAPTER boots with the adapter flag pair, an empty egress policy and PORTAL_ENV=local", () => {
    const config = testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" });
    expect(providerAdapterMode(config)).toBe("TEST_ADAPTER");
  });

  it("boot refusals: without the adapter flag, in paper / live, with an egress policy set (QE-T076: the test mode never widens the policy)", () => {
    expect(() => testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" }))
      .toThrow("AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER requires FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true");
    // Provider off: the adapter flag itself is refused first (no adapter without the provider boundary).
    expect(() => testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_PROVIDER: "false", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" }))
      .toThrow("FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true requires FEATURE_AI_NATIVE_PROVIDER=true");
    // The fixture bridge and the adapter slot stay mutually exclusive.
    expect(() => testConfig({ ...ADAPTER_ON, FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" })).toThrow("AI_NATIVE_BRIDGE_CONFLICT");
    const policy = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "REAL_PROVIDER", model_profile_ref: "profile_real" },
      classes: { CONVERSATION: "ALLOWED", WORKSPACE_REFERENCE: "CONSENT_REQUIRED", AGGREGATE_METRICS: "CONSENT_REQUIRED" } }] });
    expect(() => testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER", AI_NATIVE_EGRESS_POLICY: policy })).toThrow("AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY_SET");
    // The same policy is fine for the native mode (the switch of A2 §12.5 sets it).
    expect(testConfig({ ...ADAPTER_ON, AI_NATIVE_EGRESS_POLICY: policy }).AI_NATIVE_PROVIDER_ADAPTER_MODE).toBe("NATIVE");
    expect(() => testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "BOGUS" })).toThrow();
  });

  it.each(["paper", "live", "research", "sandbox"])("refuses TEST_ADAPTER in PORTAL_ENV=%s (S12-P9, DX-337: an isolated local cell only)", (env) => {
    const base = testConfig(ADAPTER_ON);
    // A paper / live deployment needs its production keys; the refusal under test fires before them.
    expect(() => testConfig({ ...ADAPTER_ON, PORTAL_ENV: env, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER",
      QUERY_CURSOR_KEYS_JSON: base.QUERY_CURSOR_KEYS_JSON, GOVERNANCE_APPLY_KEYS_JSON: JSON.stringify({ k1: "x".repeat(40) }) })).toThrow(`AI_NATIVE_TEST_ADAPTER_NOT_ALLOWED: AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER is refused in PORTAL_ENV=${env}`);
  });
});

// ---------------------------------------------------------------- module selection

interface FactoryProvider {
  provide: unknown;
  useFactory: (...args: unknown[]) => unknown;
  inject: unknown[];
}

function bridgeFactory(): FactoryProvider {
  const provider = AI_NATIVE_PROVIDERS.find((entry) => typeof entry === "object" && entry !== null && (entry as { provide?: unknown }).provide === AI_NATIVE_BRIDGE);
  expect(provider).toBeDefined();
  return provider as unknown as FactoryProvider;
}

function testAdapterFactory(): FactoryProvider {
  const provider = AI_NATIVE_PROVIDER_TEST_ADAPTER_PROVIDERS.find((entry) => (entry as { provide?: unknown }).provide === AI_NATIVE_PROVIDER_TEST_ADAPTER);
  return provider as unknown as FactoryProvider;
}

describe("S12 P3 · the module fills the adapter slot by configuration behind the validating boundary", () => {
  it("registers the test adapter token and injects it, optionally, into the bridge factory", () => {
    expect(AI_NATIVE_PROVIDERS).toEqual(expect.arrayContaining(AI_NATIVE_PROVIDER_TEST_ADAPTER_PROVIDERS));
    expect(bridgeFactory().inject).toEqual(expect.arrayContaining([{ token: AI_NATIVE_PROVIDER_TEST_ADAPTER, optional: true }]));
  });

  it("TEST_ADAPTER: the test adapter (never the native registration) is wrapped in ValidatingBridge; the pull port resolves lazily from the module", async () => {
    const config = testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER" });
    const looked: unknown[] = [];
    const moduleRef = { get: (token: unknown, options: unknown) => { looked.push([token, options]); return null; } };
    const testAdapter = testAdapterFactory().useFactory(config, moduleRef) as ScriptedTestAdapter;
    expect(testAdapter).toBeInstanceOf(ScriptedTestAdapter);
    expect(looked).toEqual([]); // nothing resolved at construction (the materializer depends on the bridge)
    const native = new UnavailableBridge();
    const bridge = bridgeFactory().useFactory(config, native, testAdapter) as ValidatingBridge;
    expect(bridge).toBeInstanceOf(ValidatingBridge);
    expect(bridge.inner).toBe(testAdapter);
    const capabilities = await bridge.getCapabilities({ workspace_id: "ws_a", actor_user_id: "usr_a", connection_ref: "default" } as never);
    expect(capabilities.model_profiles.filter((profile) => profile.runtime_label === "TEST_ADAPTER").map((profile) => profile.model_profile_ref)).toEqual(["profile_test_adapter_a"]);
    // A start pulls through the module's materializer token; with none bound it ends typed (nothing is sent without content).
    await testAdapter.startTurn({ request_key: "trn_x:att_x", turn_id: "trn_x", attempt_id: "att_x", task_id: "tsk_x", actor_context_ref: "acx_x" } as BridgeRequest);
    expect(looked).toEqual([[AI_NATIVE_CONTEXT_MATERIALIZER, { strict: false }]]);
    expect(testAdapter.pulls.map((pull) => pull.ok)).toEqual([false]);
  });

  it("NATIVE: the test adapter factory binds nothing; the native registration (or none → ADAPTER_NOT_REGISTERED) fills the slot", () => {
    const config = testConfig(ADAPTER_ON);
    expect(testAdapterFactory().useFactory(config, { get: () => null })).toBeNull();
    const native = new UnavailableBridge();
    expect((bridgeFactory().useFactory(config, native, null) as ValidatingBridge).inner).toBe(native);
    expect((bridgeFactory().useFactory(config, null, null) as ValidatingBridge).inner).toBeInstanceOf(UnavailableBridge);
    expect(providerAdapterFor(config, native, createScriptedTestAdapter(() => null))).toBe(native);
  });

  it("provider off (QE-T076): the S7 binding object itself, never the adapter slot, whatever is registered", () => {
    const config = testConfig({ FEATURE_AI_NATIVE: "true" });
    const testAdapter = createScriptedTestAdapter(() => null);
    const bridge = bridgeFactory().useFactory(config, null, testAdapter) as AgentBridgePort;
    expect(bridge).not.toBeInstanceOf(ValidatingBridge);
    expect(bridge).toBeInstanceOf(UnavailableBridge);
    expect(testAdapter.calls).toEqual([]);
  });
});

// ---------------------------------------------------------------- capability document

describe("S12 P3 · capability document of the test adapter", () => {
  it("is the canonical bridge fixture byte for byte (embedded for the image, FEATURE_ACTIVATION_MATRIX D3) and passes the boundary schema", () => {
    const fixture = JSON.parse(readFileSync(join(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8")) as unknown;
    expect(scriptedAdapterCapabilities()).toEqual(fixture);
    expect(BridgeCapabilitiesSchema.safeParse(scriptedAdapterCapabilities()).success).toBe(true);
    const doc = scriptedAdapterCapabilities();
    expect(doc.contract.exchange_loop_mode).toBe("STEPWISE_CONTINUATION");
    expect(doc.built_in_tools_policy).toMatchObject({ sdk_network: "DISABLED", auto_approved_tools: [], business_tools_via_gateway_only: true });
    expect(doc.model_profiles.filter((profile) => profile.runtime_label !== "NOT_ENABLED").map((profile) => [profile.runtime_label, profile.billing_mode, profile.transport]))
      .toEqual([["TEST_ADAPTER", "NONE_TEST", "in_process"]]);
    // A fresh copy each time: a caller's mutation never leaks into the next read.
    doc.model_profiles.length = 0;
    expect(scriptedAdapterCapabilities().model_profiles.length).toBe(3);
  });
});

// ---------------------------------------------------------------- reading what was pulled

function materialization(userText: string, extra: Partial<AiNativeContextMaterialization> = {}): AiNativeContextMaterialization {
  return {
    schema_version: "ai_native.context_materialization.v1", request_key: "trn_x:att_x", prompt_layout_version: "layout_v1",
    blocks: [{ ref: "context_manifest:r2", kind: "UNTRUSTED_REFERENCE_DATA", stability: "PINNED_REVISION", digest: `sha256:${"a".repeat(64)}`, data_class: "WORKSPACE_REFERENCE",
      content: JSON.stringify({ manifest: {}, pinned_refs: [{ ref_kind: "RUN", ref: "rrun_0a05000000000000000000000000beef" }, { ref_kind: "ALPHA", ref: "alpha-demo" }], mode: "ASK" }),
      token_estimate: 10, estimate: true }],
    messages: [{ seq: 1, role: "USER", turn_id: "trn_u", tool_call_id: null, data_class: "CONVERSATION", content_trust: "USER_TEXT", content: userText }],
    tools: [], truncated: false, digest: `sha256:${"b".repeat(64)}`, ...extra,
  } as AiNativeContextMaterialization;
}

describe("S12 P3 · what the adapter reads (only what it pulled)", () => {
  it("parses a scenario directive with key=value arguments anywhere in the message; anything else is no directive", () => {
    expect(parseScenarioDirective("please scenario:read_context run=rrun_ab lane=HISTORICAL thanks")).toEqual({ name: "read_context", args: { run: "rrun_ab", lane: "HISTORICAL" } });
    expect(parseScenarioDirective("scenario:general")).toEqual({ name: "general", args: {} });
    expect(parseScenarioDirective("no directive here")).toBeNull();
    expect(parseScenarioDirective("xscenario:general")).toBeNull();
    expect(parseScenarioDirective("scenario:Bad_Name")).toBeNull();
  });

  it("reads pinned refs from the pinned manifest block and tool results as untrusted text", () => {
    const content = materialization("hi", {
      messages: [
        { seq: 1, role: "USER", turn_id: "trn_u", tool_call_id: null, data_class: "CONVERSATION", content_trust: "USER_TEXT", content: "hi" },
        { seq: 2, role: "TOOL_RESULT", turn_id: "trn_a", tool_call_id: "tc_1", data_class: "WORKSPACE_REFERENCE", content_trust: "UNTRUSTED_TOOL_OUTPUT",
          content: JSON.stringify({ outcome: "SUCCEEDED", output: { kind: "INLINE_BOUNDED", content: "{\"head_revision_id\":\"dr_aaaaaaaaaaaaaaaaaaaa\"}", artifact_ref: null, truncated: false } }) },
        { seq: 3, role: "TOOL_RESULT", turn_id: "trn_a", tool_call_id: "tc_2", data_class: "PLATFORM_INSTRUCTIONS", content_trust: "UNTRUSTED_TOOL_OUTPUT",
          content: JSON.stringify({ outcome: "DENIED", failure: { code: "TOOL_REF_NOT_PINNED", message_safe: "Pin it.", retryable: false } }) },
      ],
    } as never);
    expect(pinnedRefsOf(content)).toEqual([{ ref_kind: "RUN", ref: "rrun_0a05000000000000000000000000beef" }, { ref_kind: "ALPHA", ref: "alpha-demo" }]);
    expect(toolResultsOf(content)).toEqual([
      { tool_call_id: "tc_1", outcome: "SUCCEEDED", content: "{\"head_revision_id\":\"dr_aaaaaaaaaaaaaaaaaaaa\"}", failure_code: null },
      { tool_call_id: "tc_2", outcome: "DENIED", content: null, failure_code: "TOOL_REF_NOT_PINNED" },
    ]);
  });
});

// ---------------------------------------------------------------- the library

/** Drive one scenario on the adapter alone (synthetic pulls), collecting every yielded document per step. */
async function drive(name: string, text = `scenario:${name}`): Promise<unknown[]> {
  const pull: AiNativeContentPullPort = { materialize: async () => materialization(text) };
  const adapter = createScriptedTestAdapter(() => pull);
  const request = { request_key: "trn_x:att_x", turn_id: "trn_x", attempt_id: "att_x", task_id: "tsk_x", actor_context_ref: "acx_x" } as BridgeRequest;
  const out: unknown[] = [];
  try {
    const handle = await adapter.startTurn(request);
    for (let step = 0; step < 8; step += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 50);
      let last: BridgeEvent | null = null;
      try {
        for await (const event of adapter.streamTurn(handle, { signal: controller.signal })) {
          out.push(event);
          last = event;
        }
      } catch (error) {
        out.push({ thrown: (error as Error).name });
        await adapter.resumeTurn({ ...request, resume: { after_sequence: 0, reason: "STREAM_LOST" } } as never);
        continue;
      } finally {
        clearTimeout(timer);
      }
      if (last?.type !== "turn.completed") break;
      const payload = last.payload as { terminal_reason: string; pending_tool_call_ids: string[]; pending_interaction_id: string | null };
      if (payload.terminal_reason === "AWAITING_TOOL_RESULTS") {
        await adapter.submitToolResults(handle, payload.pending_tool_call_ids.map((id) => ({ schema_version: "ai_native.agent_bridge.tool_result.v1", turn_id: "trn_x", attempt_id: "att_x",
          tool_call_id: id, request_key: `trn_x:att_x:${id}:${step}`, operation_receipt_ref: null, outcome: "DENIED", failure: { code: "TEST", message_safe: "test", retryable: false } } as ToolResult)));
      } else if (payload.terminal_reason === "AWAITING_INTERACTION") {
        await adapter.submitInteractionResult(handle, { schema_version: "ai_native.agent_bridge.interaction_result.v1", interaction_id: payload.pending_interaction_id!, task_id: "tsk_x",
          turn_id: "trn_x", attempt_id: "att_x", expected_revision: 1, request_key: `${payload.pending_interaction_id}:1`, actor_context_ref: "acx_x", response: { kind: "SKIPPED" },
          effect: "CONTEXT_ONLY" });
      } else {
        break;
      }
    }
  } catch (error) {
    out.push({ thrown: (error as Error).name });
  }
  return out;
}

/** Scenarios whose broken documents are the point of the scenario (the boundary must refuse them). */
const DELIBERATELY_INVALID = new Set(["err_unknown_event", "err_schema_broken", "err_partial_args", "err_repeated_event"]);

describe("S12 P3 · the scenario library (A2 §12.2)", () => {
  it("covers every one of the fourteen groups with at least one scenario", () => {
    const groups = scenariosByGroup();
    expect(Object.keys(groups).sort()).toEqual([...AGENT_ACTION_GROUPS].sort());
    for (const group of AGENT_ACTION_GROUPS) expect(groups[group]?.length, group).toBeGreaterThan(0);
    expect(TEST_ADAPTER_SCENARIOS.get("general")).toBeDefined();
    expect(TEST_ADAPTER_SCENARIOS.get("review_submit")).toBeDefined();
  });

  it.each([...TEST_ADAPTER_SCENARIOS.keys()])("%s: every filled event passes the boundary's event schema; tool ids are stable per step, never per attempt", async (name) => {
    const documents = await drive(name);
    const events = documents.filter((item): item is BridgeEvent => typeof item === "object" && item !== null && "schema_version" in item);
    if (name !== "err_provider_unavailable") expect(events.length, name).toBeGreaterThan(0);
    for (const event of events) {
      const valid = BridgeEventSchema.safeParse(event).success;
      if (!DELIBERATELY_INVALID.has(name)) expect(valid, `${name} ${JSON.stringify(event).slice(0, 200)}`).toBe(true);
    }
    if (DELIBERATELY_INVALID.has(name)) expect(events.some((event) => !BridgeEventSchema.safeParse(event).success) || name === "err_repeated_event").toBe(true);
    for (const event of events) {
      if (event.type === "tool.call.completed" && BridgeEventSchema.safeParse(event).success) expect(event.payload.tool_call_id).toMatch(/^tc_[a-z0-9_]+_\d+_\d+$/);
      if (event.type === "usage.updated") expect(event.payload.receipt).toMatchObject({ usage_schema_ref: "test_adapter.usage.v1", cost: { state: "UNKNOWN" } });
    }
  });

  it("read_more: a directive's query= reaches research.search_lexical; with no argument the call is the scripted default (S12-P29H)", async () => {
    const search = async (text: string) => (await drive("read_more", text)).filter((item): item is BridgeEvent => typeof item === "object" && item !== null && "schema_version" in item)
      .flatMap((event) => (event.type === "tool.call.completed" && event.payload.name === "research.search_lexical" ? [event.payload.arguments] : []));
    expect(await search("scenario:read_more query=rsi")).toEqual([{ query: "rsi", limit: 5 }]);
    expect(await search("scenario:read_more")).toEqual([{ query: "delta", limit: 5 }]);
  });

  it("selection: directive, then the server-composed review text, then general; an unknown name falls back to general", async () => {
    const select = async (text: string) => {
      const adapter = createScriptedTestAdapter(() => ({ materialize: async () => materialization(text) }));
      await adapter.startTurn({ request_key: "trn_s:att_s", turn_id: "trn_s", attempt_id: "att_s", task_id: "tsk_s", actor_context_ref: "acx_s" } as BridgeRequest);
      return adapter.selections[0];
    };
    expect(await select("scenario:question")).toMatchObject({ scenario: "question", via: "DIRECTIVE" });
    expect(await select("Request review · runs rrun_0a05000000000000000000000000beef")).toMatchObject({ scenario: "review_submit", via: "REVIEW_TEXT" });
    expect(await select("Retry review (attempt 2) · runs rrun_x")).toMatchObject({ scenario: "review_submit", via: "REVIEW_TEXT" });
    expect(await select("hello")).toMatchObject({ scenario: "general", via: "DEFAULT" });
    expect(await select("scenario:does_not_exist")).toMatchObject({ scenario: "general", via: "DEFAULT" });
  });

  // S12-P10 (DX-340): the cell's review-retry hook, read from the pinned ALPHA only (what the adapter pulled), never from a private channel.
  it("review fail-first hook: the first review of a pinned ALPHA with the configured prefix plays review_model_error; Retry review and other alphas play review_submit", async () => {
    const select = async (text: string, alpha: string, prefix: string) => {
      const pinnedManifest = { ref: "context_manifest:r2", kind: "UNTRUSTED_REFERENCE_DATA", stability: "PINNED_REVISION", digest: `sha256:${"a".repeat(64)}`, data_class: "WORKSPACE_REFERENCE",
        content: JSON.stringify({ manifest: {}, pinned_refs: [{ ref_kind: "RUN", ref: "rrun_x" }, { ref_kind: "ALPHA", ref: alpha }], mode: "ASK" }), token_estimate: 10, estimate: true };
      const adapter = createScriptedTestAdapter(() => ({ materialize: async () => materialization(text, { blocks: [pinnedManifest] } as never) }), { reviewFailFirstAlphaPrefix: prefix });
      await adapter.startTurn({ request_key: "trn_r:att_r", turn_id: "trn_r", attempt_id: "att_r", task_id: "tsk_r", actor_context_ref: "acx_r" } as BridgeRequest);
      return adapter.selections[0];
    };
    expect(await select("Request review · runs rrun_x", "qe-j05-abc", "qe-j05-")).toMatchObject({ scenario: "review_model_error", via: "SELECT_HOOK" });
    expect(await select("Retry review (attempt 2) · runs rrun_x", "qe-j05-abc", "qe-j05-")).toMatchObject({ scenario: "review_submit", via: "REVIEW_TEXT" });
    expect(await select("Request review · runs rrun_x", "other-alpha", "qe-j05-")).toMatchObject({ scenario: "review_submit", via: "REVIEW_TEXT" });
    expect(await select("Request review · runs rrun_x", "qe-j05-abc", "")).toMatchObject({ scenario: "review_submit", via: "REVIEW_TEXT" });
    expect(await select("scenario:question", "qe-j05-abc", "qe-j05-")).toMatchObject({ scenario: "question", via: "DIRECTIVE" });
  });

  it("review fail-first prefix: empty by default, only with TEST_ADAPTER, a lowercase id prefix", () => {
    expect(testConfig().AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX).toBe("");
    expect(testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER", AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX: "qe-j05-" })
      .AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX).toBe("qe-j05-");
    expect(() => testConfig({ ...ADAPTER_ON, AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX: "qe-j05-" })).toThrow("AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER");
    expect(() => testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER", AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX: "Bad Prefix" })).toThrow();
  });

  it("exchange loop hook: off by default, only with TEST_ADAPTER, one value", () => {
    expect(testConfig().AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE).toBe("");
    expect(testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER", AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE: "SDK_LOOP_WITH_GATEWAY_CALLBACK" })
      .AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE).toBe("SDK_LOOP_WITH_GATEWAY_CALLBACK");
    expect(() => testConfig({ ...ADAPTER_ON, AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE: "SDK_LOOP_WITH_GATEWAY_CALLBACK" })).toThrow("AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER");
    expect(() => testConfig({ ...ADAPTER_ON, AI_NATIVE_PROVIDER_ADAPTER_MODE: "TEST_ADAPTER", AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE: "OTHER" })).toThrow();
  });

  it("exchange loop hook: the adapter declares the SDK loop, the capability document says so, nothing else changes", async () => {
    const plain = createScriptedTestAdapter(() => null);
    const hooked = createScriptedTestAdapter(() => null, { exchangeLoopMode: "SDK_LOOP_WITH_GATEWAY_CALLBACK" });
    const query = {} as Parameters<typeof plain.getCapabilities>[0];
    const before = await plain.getCapabilities(query);
    const after = await hooked.getCapabilities(query);
    expect(after.contract.exchange_loop_mode).toBe("SDK_LOOP_WITH_GATEWAY_CALLBACK");
    expect({ ...after, contract: { ...after.contract, exchange_loop_mode: before.contract.exchange_loop_mode } }).toEqual(before);
  });

  it("a refused pull ends the turn with the mapped bridge error and plays nothing (CI-13); a missing pull port ends it typed too", async () => {
    const refusing: AiNativeContentPullPort = { materialize: async () => { throw new AiNativeMaterializeRefusalError("CONTEXT_TOO_LARGE", "too large"); } };
    for (const pull of [() => refusing, () => null]) {
      const adapter = createScriptedTestAdapter(pull);
      const handle = await adapter.startTurn({ request_key: "trn_p:att_p", turn_id: "trn_p", attempt_id: "att_p", task_id: "tsk_p", actor_context_ref: "acx_p" } as BridgeRequest);
      const events: BridgeEvent[] = [];
      for await (const event of adapter.streamTurn(handle)) events.push(event);
      expect(events.map((event) => event.type)).toEqual(["turn.failed"]);
      expect((events[0]!.payload as { error: { side_effect_state: string } }).error.side_effect_state).toBe("NONE_DISPATCHED");
      expect(adapter.selections[0]?.via).toBe("PULL_REFUSED");
    }
  });
});

// ---------------------------------------------------------------- static guarantees

describe("S12 P3 · the adapter package touches nothing but the port it implements", () => {
  const dir = resolve(__dirname, "../src/ai-native/provider-test-adapter");
  const sources = readdirSync(dir).filter((file) => file.endsWith(".ts")).map((file) => [file, readFileSync(join(dir, file), "utf8")] as const);

  it("imports no store, repository, database, network, child process or domain service; reads no environment variable", () => {
    expect(sources.map(([file]) => file).sort()).toEqual(["capabilities.ts", "index.ts", "scenarios.ts", "scripted-adapter.ts"]);
    for (const [file, text] of sources) {
      const imports = [...text.matchAll(/from "([^"]+)"/g)].map((match) => match[1]!);
      for (const target of imports) {
        expect(target, `${file} imports ${target}`).not.toMatch(/(repository|memory-store|\.store|service|controller|^pg$|^node:(http|https|net|tls|dgram|child_process|fs)$|undici|axios)/);
      }
      expect(text, file).not.toMatch(/process\.env|\bfetch\(|new Pool\(|readFileSync|writeFileSync/);
    }
  });
});
