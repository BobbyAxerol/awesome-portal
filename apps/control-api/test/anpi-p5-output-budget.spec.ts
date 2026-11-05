import { describe, expect, it } from "vitest";

import { NativeProviderBridge } from "../src/ai-native/bridge/provider/adapter";
import { AnthropicReadDecoder, nativeToolName } from "../src/ai-native/bridge/provider/anthropic-tools";
import { ConnectionSchema, ProviderConnections, type ProviderConnection } from "../src/ai-native/bridge/provider/connections";
import { nativeRequest, usageQuantities } from "../src/ai-native/bridge/provider/wire";
import type { AiNativeContextMaterialization } from "../src/ai-native/provider/materializer.contract";

const MODEL = "claude-haiku-5-5";
const alias = nativeToolName("reviews.submit");
function decoder() { return new AnthropicReadDecoder(MODEL, new Map([[alias, "reviews.submit"]])); }
function prefix(d: AnthropicReadDecoder, input: string, blockStopped = true) {
  const events = [
    { type: "message_start", message: { id: "msg_budget", model: MODEL, content: [], usage: { input_tokens: 100, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_budget", name: alias, input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: input } },
    { type: "content_block_stop", index: 0 },
  ];
  for (const e of blockStopped ? events : events.slice(0, -1)) d.decode(e.type, JSON.stringify(e));
}
function finish(d: AnthropicReadDecoder, reason: string) {
  const usage = d.decode("message_delta", JSON.stringify({ type: "message_delta", delta: { stop_reason: reason },
    usage: { output_tokens: 4096, output_tokens_details: { thinking_tokens: 2850 } } }));
  return [...usage, ...d.decode("message_stop", JSON.stringify({ type: "message_stop" }))];
}

describe("ANPI-P5 native output truncation", () => {
  it("recognizes the actual fine-grained max_tokens frame without content_block_stop", () => {
    const d = decoder(); prefix(d, '{"observations":[', false);
    expect(finish(d, "max_tokens").at(-1)).toMatchObject({ reason: "MAX_OUTPUT_TOKENS", blocks: [],
      usage: { output_tokens: 4096, output_tokens_details: { thinking_tokens: 2850 } } });
  });
  it.each(["tool_use", "end_turn"])("still refuses an open tool block at %s", reason => {
    const d = decoder(); prefix(d, "{}", false);
    expect(() => finish(d, reason)).toThrowError(expect.objectContaining({ code: "MALFORMED_TOOL_CALL" }));
  });
  it.each(['{"observations":[{"assertion":"cut', '{"observations":[]}'])("retains final usage and exposes no executable input at max_tokens: %s", input => {
    const d = decoder(); prefix(d, input);
    const parts = finish(d, "max_tokens");
    expect(parts.at(-1)).toMatchObject({ kind: "read-terminal", reason: "MAX_OUTPUT_TOKENS", blocks: [],
      usage: { output_tokens: 4096, output_tokens_details: { thinking_tokens: 2850 } } });
    expect(d.terminal).toBe(true);
  });
  it("accepts one complete tool only after the explicit tool_use terminal", () => {
    const d = decoder(); prefix(d, '{"observations":[]}');
    expect(d.terminal).toBe(false);
    expect(finish(d, "tool_use").at(-1)).toMatchObject({ reason: "AWAITING_TOOL_RESULTS",
      blocks: [{ type: "tool_use", input: { observations: [] } }] });
  });
  it.each(["tool_use", "end_turn"])("refuses malformed tool JSON on %s", reason => {
    const d = decoder(); prefix(d, '{"observations":[');
    expect(() => finish(d, reason)).toThrowError(expect.objectContaining({ code: "MALFORMED_TOOL_CALL" }));
    expect(d.terminal).toBe(false);
  });
  it("refuses an end_turn that still contains a tool call", () => {
    const d = decoder(); prefix(d, "{}");
    expect(() => finish(d, "end_turn")).toThrow();
  });
  it("does not manufacture completion or usage when the stream ends before message_stop", () => {
    const d = decoder(); prefix(d, '{"observations":[');
    expect(d.terminal).toBe(false);
  });
  it("keeps the tool argument byte bound before any terminal is known", () => {
    expect(() => prefix(decoder(), "x".repeat(32769))).toThrowError(expect.objectContaining({ code: "MALFORMED_TOOL_CALL" }));
  });
});

function connection(): ProviderConnection {
  return { connection_ref: "conn_1", workspace_id: "ws_1", actor_user_id: "actor_1", provider: "anthropic", model: MODEL,
    model_profile_ref: "profile_1", policy_revision: "policy_1", connection_owner: "USER", credential_owner_ref: "owner_1",
    billing_owner_ref: "billing_1", state: "CONNECTED", auth_mode: "SERVER_HELD_API_KEY", dispatch_grant: {
      revision: "grant_1", budget_ref: "budget_1", egress_policy_ref: "egress_1", max_spend_usd: "2", max_requests: 2,
      max_output_tokens: 4096, max_input_bytes: 65536, expires_at: "2026-11-06T01:00:00Z" } };
}
const content: AiNativeContextMaterialization = { schema_version: "ai_native.context_materialization.v1", request_key: "request_1",
  prompt_layout_version: "layout_1", digest: "test", blocks: [], messages: [{ seq: 1, role: "USER", turn_id: "turn_1",
    tool_call_id: null, data_class: "CONVERSATION", content_trust: "USER_TEXT", content: "Review source evidence." }], tools: [], truncated: false };

describe("ANPI-P5 explicit Haiku thinking configuration", () => {
  it("preserves provider defaults unless the server connection opts in", () => {
    const c = connection(); expect(nativeRequest(c, content)).not.toHaveProperty("thinking");
    c.anthropic_thinking = "disabled";
    expect(ConnectionSchema.safeParse(c).success).toBe(true);
    expect(nativeRequest(c, content)).toMatchObject({ thinking: { type: "disabled" }, max_tokens: 4096 });
    expect(c.read_tools_enabled).toBeUndefined(); expect(c.reviews_enabled).toBeUndefined();
  });
  it.each(["adaptive", "disabled"] as const)("accepts the explicit qualified mode %s", mode => {
    const c = { ...connection(), anthropic_thinking: mode };
    expect(ConnectionSchema.safeParse(c).success).toBe(true);
    expect(nativeRequest(c, content).thinking).toEqual({ type: mode });
  });
  it.each([{ provider: "openai" }, { provider: "deepseek" }, { model: "claude-opus-5-5" },
    { model: "claude-sonnet-5-5" }, { auth_mode: "OFFICIAL_ACCOUNT_CONNECTION" }, { anthropic_thinking: true }])("refuses an unqualified thinking setting %j", edit => {
    expect(ConnectionSchema.safeParse({ ...connection(), anthropic_thinking: "disabled", ...edit }).success).toBe(false);
  });
  it("changes capability revision for a changed thinking mode without granting tools", async () => {
    const capability = async (mode?: "adaptive" | "disabled") => {
      const c = { ...connection(), ...(mode ? { anthropic_thinking: mode } : {}) };
      const port = new NativeProviderBridge({ connections: new ProviderConnections([c], { resolve: async () => ({
        schema_version: "ai_native.actor_context.v1", actor_context_ref: "acx_1", kind: "ATTEMPT", workspace_id: "ws_1",
        actor_user_id: "actor_1", attempt_id: "att_1", model_profile_ref: "profile_1", live: true,
      }) }, { apiKey: async () => { throw new Error("Capability lookup cannot read a key"); } }),
      content: { materialize: async () => { throw new Error("Capability lookup cannot send context"); } } });
      return port.getCapabilities({ connectionRef: "conn_1", actorContextRef: "acx_1" });
    };
    const caps = await Promise.all([capability(), capability("adaptive"), capability("disabled")]);
    expect(new Set(caps.map(c => c.capability_revision)).size).toBe(3);
    expect(caps.every(c => !c.model_profiles[0].features.tool_calling)).toBe(true);
  });
});

describe("ANPI-P5 reported Anthropic thinking usage", () => {
  it("maps reported thinking without adding it twice to output", () => {
    const q = usageQuantities("anthropic", { input_tokens: 24483, output_tokens: 4096,
      output_tokens_details: { thinking_tokens: 2850 } });
    expect(q.reasoning_tokens_in_output).toBe(2850); expect(q.output_tokens).toBe(4096);
  });
  it("preserves a reported zero and an unknown as distinct values", () => {
    expect(usageQuantities("anthropic", { output_tokens: 5, output_tokens_details: { thinking_tokens: 0 } }).reasoning_tokens_in_output).toBe(0);
    expect(usageQuantities("anthropic", { output_tokens: 5 }).reasoning_tokens_in_output).toBeNull();
  });
  it.each([-1, 1.5, 11])("refuses invalid or inconsistent thinking usage %s", n => {
    expect(() => usageQuantities("anthropic", { output_tokens: 10, output_tokens_details: { thinking_tokens: n } })).toThrow();
  });
});
